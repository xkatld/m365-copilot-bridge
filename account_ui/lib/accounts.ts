export type User = {
  id: string
  email: string
  displayName?: string
  status: string
  proxy?: string
  requestCount: number
  tokenIn: number
  tokenOut: number
  health?: { authFail?: boolean; rateLimited?: boolean; cooldownUntil?: string }
}

export type AccountList = {
  accounts: User[]
  totalRequestCount: number
  totalTokenIn: number
  totalTokenOut: number
}

export type Probe = {
  ok: boolean
  error?: string
  direct?: boolean
  ip?: string
  latencyMs?: number
}

export type Action = 'test' | 'refresh' | 'delete'

declare global {
  function api<T>(path: string, options?: RequestInit): Promise<T>
  function note(message: string, kind?: string): void
  function showPage(page: string): void
  const ACCOUNT_CSS: string
}

export function post<T>(path: string, data?: object) {
  return api<T>(path, { method: 'POST', body: JSON.stringify(data) })
}

export function test_proxy(proxy: string) {
  return post<Probe>('/api/admin/test-proxy', { proxy: proxy.trim() })
}

export function result_text(result: Probe) {
  if (!result.ok) return result.error || '连接失败'
  if (result.direct) return '直连'
  return `${result.ip || '连接成功'} · ${result.latencyMs ?? 0} ms`
}

export function tokens(n = 0) {
  if (n < 1000) return String(n)
  const unit = n < 1e6 ? 1000 : 1e6
  return (n / unit).toFixed(n < 10 * unit ? 1 : 0) + (unit === 1000 ? 'k' : 'M')
}

export function health_text(health: User['health']) {
  if (health?.authFail) return '鉴权失败'
  if (!health?.rateLimited) return '正常'
  const seconds = Math.ceil((Date.parse(health.cooldownUntil || '') - Date.now()) / 1000)
  return seconds > 0 ? `限流冷却 ${seconds}s` : '限流冷却'
}

export function proxy_label(proxy?: string) {
  if (!proxy) return '直连'
  try {
    const url = new URL(proxy.includes('://') ? proxy : `http://${proxy}`)
    return url.host || '已配置'
  } catch {
    return '已配置'
  }
}

export function matches(user: User, query: string) {
  const fields = [user.displayName, user.email || user.id, user.status === 'online' ? '在线' : '离线',
    health_text(user.health), proxy_label(user.proxy), user.requestCount, tokens(user.tokenIn), tokens(user.tokenOut)]
  return fields.join(' ').toLowerCase().includes(query.trim().toLowerCase())
}
