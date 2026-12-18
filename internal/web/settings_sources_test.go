package web

import (
	"encoding/json"
	"m365-native/internal/auth"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func settings_fixture(t *testing.T, content string) *settingsStore {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	t.Setenv("M365_SETTINGS_FILE", filepath.Join(dir, "settings.json"))
	if content != "" {
		if err := os.WriteFile(settingsPath(), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	return load_settings(settingsPath())
}

func settings_request(t *testing.T, s *settingsStore, body string, status int) map[string]any {
	t.Helper()
	method := http.MethodPatch
	if body == "" {
		method = http.MethodGet
	}
	req := httptest.NewRequest(method, "/api/admin/settings", strings.NewReader(body))
	response := httptest.NewRecorder()
	server := Server{settings: s}
	server.adminSettings(response, req)
	if response.Code != status {
		t.Fatalf("%s: %d, expected %d: %s", method, response.Code, status, response.Body.String())
	}
	var data map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	return data
}

func TestSettingsAuthorizationDefaults(t *testing.T) {
	s := settings_fixture(t, `{"clientId":"","redirectUri":"","authority":"","scope":"","debugLogPath":""}`)
	reply := settings_request(t, s, "", 200)
	values := reply["settings"].(map[string]any)
	if len(values) != 16 {
		t.Fatal("missing settings")
	}
	for key, value := range map[string]string{"clientId": auth.DefaultClientID, "redirectUri": auth.DefaultRedirectURI, "authority": auth.DefaultAuthority, "scope": auth.DefaultScope, "debugLogPath": DEFAULT_LOG_PATH} {
		if values[key] != value || reply["defaults"].(map[string]any)[key] != value || reply["sources"].(map[string]any)[key] != "default" {
			t.Errorf("default missing: %s", key)
		}
	}
}

func TestSettingsPartialResetAndRestart(t *testing.T) {
	s := settings_fixture(t, "")
	reply := settings_request(t, s, `{"scope":"openid\n profile", "chatTimeoutSeconds":45}`, 200)
	active := reply["activeSettings"].(map[string]any)
	if active["chatTimeoutSeconds"] != float64(45) || active["scope"] != auth.DefaultScope || s.get().Scope != "openid profile" {
		t.Fatal("incorrect active values")
	}
	pending := reply["pendingRestartFields"].([]any)
	if len(pending) != 1 || pending[0] != "scope" {
		t.Fatal(pending)
	}
	settings_request(t, s, `{"logLevel":"warn"}`, 200)
	s = load_settings(s.path)
	reply = settings_request(t, s, "", 200)
	if len(reply["pendingRestartFields"].([]any)) != 0 || s.get().ChatTimeoutSeconds != 45 || s.get().LogLevel != "warn" || s.get().Scope != "openid profile" {
		t.Fatal("unexpected state after reload")
	}
	reply = settings_request(t, s, `{"scope":null,"logLevel":"info"}`, 200)
	if s.get().Scope != auth.DefaultScope || reply["sources"].(map[string]any)["scope"] != "default" {
		t.Fatal("reset failed")
	}
	raw, err := os.ReadFile(s.path)
	if err != nil {
		t.Fatal(err)
	}
	var disk SettingsFields
	if json.Unmarshal(raw, &disk) != nil || len(disk) != 1 || string(disk["chatTimeoutSeconds"]) != "45" {
		t.Fatal("not sparse")
	}
}

func TestSettingsPrecedence(t *testing.T) {
	t.Setenv("M365_LISTEN", ":4100")
	t.Setenv("M365_MAX_TOOL_ROUNDS", "7")
	t.Setenv("M365_LOG_LEVEL", "silent")
	s := settings_fixture(t, `{"listenAddress":":4101","maxToolRounds":8,"logLevel":"warn"}`)
	if s.get().ListenAddress != ":4100" || s.get().MaxToolRounds != 7 || s.get().LogLevel != "warn" {
		t.Fatal("precedence mismatch")
	}
	settings_request(t, s, `{"listenAddress":":4102","maxToolCallsPerTurn":4}`, 400)
	if s.get().MaxToolCallsPerTurn != 1 {
		t.Fatal("partial write on rejection")
	}
	reply := settings_request(t, s, `{"logLevel":null}`, 200)
	sources := reply["sources"].(map[string]any)
	if sources["listenAddress"] != "locked" || sources["logLevel"] != "startup" || s.get().LogLevel != "silent" {
		t.Fatal("incorrect sources")
	}
}

func TestSettingsValidationAndCorruptStore(t *testing.T) {
	s := settings_fixture(t, "")
	original := s.get()
	for _, body := range []string{`{"listenAddress":":70000"}`, `{"authority":"http://example.com"}`, `{"redirectUri":"https://example.com:70000/test"}`, `{"debugLogPath":"/data/"}`, `{"sessionCachePath":".."}`, `{"unknown":2}`, `{"clientId":"bad id"}`, `{"maxOutputTokens":128000}`, `{"maxToolRounds":1.1}`, `{} {}`} {
		settings_request(t, s, body, 400)
	}
	if s.get() != original {
		t.Fatal("invalid input changed settings")
	}
	settings_request(t, s, `{"redirectUri":"http://127.0.0.1:5000/callback"}`, 200)
	broken := settings_fixture(t, `{"broken":`)
	settings_request(t, broken, "", 500)
	if broken.save(original) == nil {
		t.Fatal("overwrote unreadable settings")
	}
}

func TestSettingsStorageLocation(t *testing.T) {
	home := t.TempDir()
	t.Setenv("M365_SETTINGS_FILE", "")
	t.Setenv("HOME", home)
	t.Setenv("M365_CONFIG", filepath.Join(home, "data", "accounts.json"))
	legacy := filepath.Join(home, ".config", "m365-native", "settings.json")
	if err := os.MkdirAll(filepath.Dir(legacy), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(legacy, []byte(`{"maxToolRounds":25}`), 0600); err != nil {
		t.Fatal(err)
	}
	s := load_settings(settingsPath())
	if s.path != filepath.Join(home, "data", "settings.json") || s.get().MaxToolRounds != 25 {
		t.Fatal("legacy fallback failed")
	}
	settings_request(t, s, `{"chatTimeoutSeconds":90}`, 200)
	if v := load_settings(settingsPath()).get(); v.MaxToolRounds != 25 || v.ChatTimeoutSeconds != 90 {
		t.Fatal("persisted settings not loaded")
	}
}
