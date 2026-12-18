#!/usr/bin/env python3
"""
M365 Copilot browser PKCE auth gateway (NO device code).

Uses the Office web Copilot first-party client from m365-copilot-proxy:
  client_id: c0ab8ce9-e9a0-42e7-b064-33d422df41f1
  redirect:  https://login.microsoftonline.com/common/oauth2/nativeclient
  scopes:    substrate.office.com/sydney M365Chat.Read + sydney.readwrite

Flow:
  1) Gateway prints/serves a login URL
  2) User signs in with a real browser
  3) Browser lands on nativeclient URL containing ?code=...
     (often briefly, then bounces to /common/wrongplace)
  4) User pastes the callback URL into the gateway page / CLI
     OR posts it to /callback?url=...
  5) Gateway exchanges code for tokens and saves them

Also supports:
  - CLI: python pkce_auth_gateway.py --serve
  - CLI: python pkce_auth_gateway.py --exchange 'https://login.microsoftonline.com/common/oauth2/nativeclient?code=...'
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import secrets
import sys
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional

# Office web Copilot client (m365-copilot-proxy)
CLIENT_ID = "c0ab8ce9-e9a0-42e7-b064-33d422df41f1"
AUTHORITY = "https://login.microsoftonline.com/common"
REDIRECT_URI = "https://login.microsoftonline.com/common/oauth2/nativeclient"
TOKEN_URL = f"{AUTHORITY}/oauth2/v2.0/token"
AUTHORIZE_URL = f"{AUTHORITY}/oauth2/v2.0/authorize"
SCOPES = [
    "https://substrate.office.com/sydney/M365Chat.Read",
    "https://substrate.office.com/sydney/sydney.readwrite",
    "offline_access",
    "openid",
    "profile",
]

DEFAULT_STATE_DIR = Path(os.environ.get("M365_STATE_DIR", "/tmp/m365-pkce"))
TOKEN_FILE = Path(os.path.expanduser(os.environ.get("M365_TOKEN_FILE", "~/.config/m365-native/accounts.json")))
DEFAULT_HOST = os.environ.get("M365_AUTH_HOST", "0.0.0.0")
DEFAULT_PORT = int(os.environ.get("M365_AUTH_PORT", "8765"))


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def decode_jwt_payload(token: str) -> dict[str, Any]:
    part = token.split(".")[1]
    pad = "=" * ((4 - len(part) % 4) % 4)
    return json.loads(base64.urlsafe_b64decode(part + pad))


def pkce_pair() -> tuple[str, str]:
    verifier = b64url(secrets.token_bytes(64))
    challenge = b64url(hashlib.sha256(verifier.encode("ascii")).digest())
    return verifier, challenge


class AuthSession:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.reset()

    def reset(self) -> None:
        verifier, challenge = pkce_pair()
        self.verifier = verifier
        self.challenge = challenge
        self.state = secrets.token_urlsafe(24)
        self.created_at = time.time()
        self.auth_url = self._build_auth_url()
        self.result: Optional[dict[str, Any]] = None
        self.error: Optional[str] = None
        self.done = threading.Event()

    def _build_auth_url(self) -> str:
        q = {
            "client_id": CLIENT_ID,
            "response_type": "code",
            "redirect_uri": REDIRECT_URI,
            "response_mode": "query",
            "scope": " ".join(SCOPES),
            "state": self.state,
            "code_challenge": self.challenge,
            "code_challenge_method": "S256",
            "prompt": "select_account",
        }
        return f"{AUTHORIZE_URL}?{urllib.parse.urlencode(q)}"

    def status(self) -> dict[str, Any]:
        with self.lock:
            return {
                "ready": True,
                "client_id": CLIENT_ID,
                "redirect_uri": REDIRECT_URI,
                "scopes": SCOPES,
                "state": self.state,
                "auth_url": self.auth_url,
                "created_at": self.created_at,
                "completed": self.result is not None,
                "error": self.error,
                "result_summary": None
                if not self.result
                else {
                    "email": self.result.get("email"),
                    "appid": self.result.get("appid"),
                    "aud": self.result.get("aud"),
                    "expires_at": self.result.get("expiresAt"),
                    "token_file": str(TOKEN_FILE),
                },
            }


SESSION = AuthSession()


def extract_code_from_callback(callback: str) -> tuple[str, Optional[str]]:
    """Accept either a full URL or a bare code."""
    callback = callback.strip().strip('"').strip("'")
    if not callback:
        raise ValueError("empty callback")

    # bare code
    if "://" not in callback and "code=" not in callback and "&" not in callback:
        return callback, None

    # maybe user pasted only query string
    if callback.startswith("?"):
        callback = REDIRECT_URI + callback
    elif callback.startswith("code="):
        callback = REDIRECT_URI + "?" + callback

    # sometimes users paste wrongplace URL; try to recover if code still present
    parsed = urllib.parse.urlparse(callback)
    qs = urllib.parse.parse_qs(parsed.query)
    if "code" not in qs and "#" in callback:
        # fragment form
        frag = urllib.parse.parse_qs(parsed.fragment)
        qs = frag

    if "code" not in qs:
        raise ValueError(
            "callback URL has no code= parameter. "
            "Copy the URL that contains oauth2/nativeclient?code=... "
            "(it may flash before /common/wrongplace)."
        )
    code = qs["code"][0]
    state = qs.get("state", [None])[0]
    return code, state


def exchange_code(code: str, verifier: str) -> dict[str, Any]:
    data = urllib.parse.urlencode(
        {
            "client_id": CLIENT_ID,
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": REDIRECT_URI,
            "code_verifier": verifier,
            "scope": " ".join(SCOPES),
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        TOKEN_URL,
        data=data,
        headers={
            # Native/public client PKCE exchange — do NOT send Origin,
            # or AAD returns AADSTS9002326 (SPA-only cross-origin redemption).
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"token exchange HTTP {e.code}: {err_body}") from e

    if "access_token" not in body:
        raise RuntimeError(f"token response missing access_token: {body}")
    return body


def persist_tokens(token_response: dict[str, Any], token_file: Path = TOKEN_FILE) -> dict[str, Any]:
    access = token_response["access_token"]
    claims = decode_jwt_payload(access)
    expires_in = int(token_response.get("expires_in", 3600))
    expires_at = datetime.fromtimestamp(time.time() + expires_in, tz=timezone.utc).isoformat().replace("+00:00", "Z")

    account = {
        "id": claims.get("oid") or claims.get("sub"),
        "email": claims.get("preferred_username") or claims.get("upn") or claims.get("unique_name") or claims.get("email"),
        "displayName": claims.get("name"),
        "status": "online",
        "accessToken": access,
        "refreshToken": token_response.get("refresh_token"),
        "idToken": token_response.get("id_token"),
        "expiresAt": expires_at,
        "updatedAt": now_iso(),
        "clientId": CLIENT_ID,
        "scopes": SCOPES,
        "aud": claims.get("aud"),
        "appid": claims.get("appid") or claims.get("azp"),
        "tid": claims.get("tid"),
        "oid": claims.get("oid"),
        "rawTokenResponseKeys": sorted(token_response.keys()),
    }

    payload = {
        "source": "pkce-browser-gateway",
        "clientId": CLIENT_ID,
        "redirectUri": REDIRECT_URI,
        "updatedAt": now_iso(),
        "accounts": [account],
    }

    token_file.parent.mkdir(parents=True, exist_ok=True)
    token_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    # also mirror to the path our earlier scripts used, if different
    mirror = Path("/tmp/m365-native-tokens.json")
    if token_file.resolve() != mirror.resolve():
        try:
            mirror.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        except Exception:
            pass

    # keep session state for debugging
    DEFAULT_STATE_DIR.mkdir(parents=True, exist_ok=True)
    (DEFAULT_STATE_DIR / "last-result.json").write_text(
        json.dumps(
            {
                "email": account["email"],
                "appid": account["appid"],
                "aud": account["aud"],
                "oid": account["oid"],
                "tid": account["tid"],
                "expiresAt": account["expiresAt"],
                "tokenFile": str(token_file),
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    return account


def complete_with_callback(callback: str, expect_state: Optional[str] = None) -> dict[str, Any]:
    code, state = extract_code_from_callback(callback)
    with SESSION.lock:
        verifier = SESSION.verifier
        current_state = SESSION.state
    if expect_state is None:
        expect_state = current_state
    if state and expect_state and state != expect_state:
        # soft warning only; some pastes may lose state
        print(f"[warn] state mismatch: got={state} expected={expect_state}", file=sys.stderr)

    token_response = exchange_code(code, verifier)
    account = persist_tokens(token_response)
    with SESSION.lock:
        SESSION.result = account
        SESSION.error = None
        SESSION.done.set()
    return account


GATEWAY_HEAD = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Copilot Bridge</title>
<style>
*{box-sizing:border-box;margin:0}
body{background:#fafafa;color:#18181b;font:14px/1.5 system-ui,"PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(100% - 32px,720px);margin:clamp(20px,8vh,80px) auto;border:1px solid #e4e4e7;border-radius:8px;background:white;padding:clamp(20px,4vw,32px);display:grid;gap:24px;grid-template-columns:minmax(0,1fr)}
header,.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header{font-weight:600;font-size:16px;gap:12px}
svg{background:#18181b;color:white;border-radius:8px;padding:7px}
h1{font-size:24px;letter-spacing:-.025em}h2{font-size:16px}
form,section{display:grid;gap:12px;min-width:0;border-top:1px solid #e4e4e7;padding-top:20px}
button,a,textarea{border:1px solid #e0e0e4;border-radius:6px;background:white;font:inherit;color:inherit}
button,a{display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:6px 12px;cursor:pointer;text-decoration:none;font-weight:500}
button:hover,a:hover{background:#f4f4f5}.primary{color:white;background:#18181b;border-color:#18181b}.primary:hover{background:#333}
a:not([href]),button:disabled{opacity:.5;pointer-events:none}textarea{width:100%;padding:10px 12px;resize:vertical;min-height:100px}
:focus-visible{outline:2px solid #a1a1aa;outline-offset:2px}
dl{display:grid;gap:12px 16px;grid-template-columns:auto minmax(0,1fr)}dt{color:#686870}dd,p{overflow-wrap:anywhere}dd{max-height:120px;overflow:auto}
.ok{color:#047857}.error{color:#be123c}p:empty{display:none}label{font-weight:500}
@media(max-width:480px){.row>*{flex:auto}dl{grid-template-columns:minmax(0,1fr);gap:4px}dd{margin-bottom:8px}}
</style></head><body><main><header><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12"/></svg>Copilot Bridge</header>"""

HTML_PAGE = GATEWAY_HEAD + """
<h1>浏览器授权</h1>
<div class="row"><a id="login" target="_blank" rel="noreferrer" class="primary">打开微软登录</a><button id="refresh">刷新状态</button><button id="reset" class="error">重置会话</button></div>
<form id="exchange">
<label for="callback">回调地址或授权码</label>
<textarea id="callback" placeholder="粘贴登录后的回调地址或授权码" required></textarea>
<div class="row"><button class="primary" id="submit">提交授权</button></div>
<p id="message" role="status"></p>
</form>
<section><h2 id="status" aria-live="polite">加载中…</h2><dl id="details"></dl></section></main>
<script>
const get = id => document.getElementById(id)
let loading = false
async function request(path, body) {
  const response = await fetch(path, body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {})
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '请求失败')
  return data
}
function render(data) {
  const result = data.result_summary || {}
  const fields = data.completed ? {'邮箱':result.email,'应用编号':result.appid,'受众':result.aud,'到期时间':result.expires_at,'令牌文件':result.token_file}
    : {'客户端编号':data.client_id,'回调地址':data.redirect_uri,'授权状态码':data.state,'登录地址':data.auth_url}
  const status = get('status')
  status.textContent = data.completed ? '授权已完成' : data.error || '等待回调'
  status.className = data.completed ? 'ok' : data.error ? 'error' : ''
  if (data.auth_url && new URL(data.auth_url, location.href).protocol === 'https:') get('login').href = data.auth_url
  else get('login').removeAttribute('href')
  get('details').replaceChildren(...Object.entries(fields).flatMap(([key,value]) => {
    const label = document.createElement('dt')
    const text = document.createElement('dd')
    label.textContent = key
    text.textContent = value || '—'
    return [label,text]
  }))
}
async function update(action) {
  if (loading) return
  loading = true
  const feedback = get('message')
  const buttons = document.querySelectorAll('button')
  buttons.forEach(button => button.disabled = true)
  try {
    if (action === 'submit') {
      const callback = get('callback').value.trim()
      if (!callback) throw Error('请输入回调地址或授权码')
      await request('/api/exchange', {callback})
      get('callback').value = ''
    }
    if (action === 'reset') {
      await request('/api/reset', {})
      get('callback').value = ''
    }
    if (action) feedback.textContent = ''
    render(await request('/api/status'))
  } catch (error) {
    const target = action ? feedback : get('status')
    target.className = 'error'
    target.textContent = error.message
  } finally {
    loading = false
    buttons.forEach(button => button.disabled = false)
  }
}
get('exchange').onsubmit = event => { event.preventDefault(); update('submit') }
get('refresh').onclick = () => update('refresh')
get('reset').onclick = () => update('reset')
update()
setInterval(update,3000)
</script></body></html>"""


def success_page(account, token_file):
    fields = {"邮箱": account.get("email"), "应用编号": account.get("appid"), "受众": account.get("aud"), "令牌文件": token_file}
    rows = "".join(f"<dt>{key}</dt><dd>{escape(str(value or '—'))}</dd>" for key, value in fields.items())
    return GATEWAY_HEAD + f'<h1>授权已完成</h1><dl>{rows}</dl></main></body></html>'


class Handler(BaseHTTPRequestHandler):
    server_version = "M365PkceAuthGateway/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stderr.write("[http] " + (fmt % args) + "\n")

    def _send(self, code: int, body: bytes, content_type: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, obj: Any) -> None:
        raw = json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8")
        self._send(code, raw, "application/json; charset=utf-8")

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path in ("/", "/index.html"):
            self._send(200, HTML_PAGE.encode("utf-8"), "text/html; charset=utf-8")
            return

        if path == "/api/status":
            self._json(200, SESSION.status())
            return

        if path == "/api/auth-url":
            self._json(200, {"auth_url": SESSION.status()["auth_url"], "state": SESSION.status()["state"]})
            return

        # direct callback capture if someone points a custom redirect here later
        if path in ("/callback", "/auth/callback"):
            # support ?code=... or ?url=full-callback
            if "url" in qs:
                callback = qs["url"][0]
            else:
                callback = REDIRECT_URI + "?" + parsed.query
            try:
                account = complete_with_callback(callback)
                html = success_page(account, TOKEN_FILE)
                self._send(200, html.encode("utf-8"), "text/html; charset=utf-8")
            except Exception as e:
                self._send(400, f"callback failed: {e}".encode("utf-8"), "text/plain; charset=utf-8")
            return

        self._json(404, {"error": "not found", "paths": ["/", "/api/status", "/api/auth-url", "/api/exchange", "/callback"]})

    def do_POST(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            body = {}

        if path == "/api/reset":
            with SESSION.lock:
                SESSION.reset()
            self._json(200, {"ok": True, **SESSION.status()})
            return

        if path == "/api/exchange":
            callback = body.get("callback") or body.get("url") or body.get("code")
            if not callback:
                self._json(400, {"error": "missing callback/url/code"})
                return
            try:
                account = complete_with_callback(str(callback))
                self._json(
                    200,
                    {
                        "ok": True,
                        "email": account.get("email"),
                        "appid": account.get("appid"),
                        "aud": account.get("aud"),
                        "oid": account.get("oid"),
                        "tid": account.get("tid"),
                        "expiresAt": account.get("expiresAt"),
                        "tokenFile": str(TOKEN_FILE),
                    },
                )
            except Exception as e:
                with SESSION.lock:
                    SESSION.error = str(e)
                self._json(400, {"error": str(e)})
            return

        self._json(404, {"error": "not found"})


def print_banner(host: str, port: int) -> None:
    st = SESSION.status()
    print("=" * 72)
    print("M365 Copilot PKCE Auth Gateway  (NO device code)")
    print("=" * 72)
    print(f"client_id : {CLIENT_ID}")
    print(f"redirect  : {REDIRECT_URI}")
    print(f"scopes    : {' '.join(SCOPES)}")
    print(f"token file: {TOKEN_FILE}")
    print()
    print(f"Gateway UI: http://127.0.0.1:{port}/")
    if host not in ("127.0.0.1", "localhost"):
        print(f"          : http://{host}:{port}/  (if reachable)")
    print()
    print("Login URL:")
    print(st["auth_url"])
    print()
    print("After browser login, paste callback URL containing code= into the UI,")
    print("or run:")
    print(f"  python {Path(__file__).name} --exchange 'https://login.microsoftonline.com/common/oauth2/nativeclient?code=...'")
    print("=" * 72)


def serve(host: str, port: int) -> None:
    DEFAULT_STATE_DIR.mkdir(parents=True, exist_ok=True)
    (DEFAULT_STATE_DIR / "auth-url.txt").write_text(SESSION.status()["auth_url"], encoding="utf-8")
    httpd = ThreadingHTTPServer((host, port), Handler)
    print_banner(host, port)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")
    finally:
        httpd.server_close()


def main() -> int:
    global TOKEN_FILE

    parser = argparse.ArgumentParser(description="M365 Copilot browser PKCE auth gateway")
    parser.add_argument("--serve", action="store_true", help="start local auth gateway")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--exchange", metavar="CALLBACK", help="exchange a pasted callback URL / code and exit")
    parser.add_argument("--print-url", action="store_true", help="print auth URL and exit")
    parser.add_argument(
        "--token-file",
        default=str(Path(os.path.expanduser(os.environ.get("M365_TOKEN_FILE", "~/.config/m365-native/accounts.json")))),
    )
    args = parser.parse_args()
    TOKEN_FILE = Path(args.token_file)

    if args.print_url:
        print(SESSION.status()["auth_url"])
        return 0

    if args.exchange:
        try:
            account = complete_with_callback(args.exchange)
        except Exception as e:
            print(f"ERROR: {e}", file=sys.stderr)
            return 1
        print(json.dumps({
            "ok": True,
            "email": account.get("email"),
            "appid": account.get("appid"),
            "aud": account.get("aud"),
            "expiresAt": account.get("expiresAt"),
            "tokenFile": str(TOKEN_FILE),
        }, ensure_ascii=False, indent=2))
        return 0

    # default: serve
    serve(args.host, args.port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
