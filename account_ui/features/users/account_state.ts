import { useCallback, useEffect, useRef, useState } from 'react'
import { type AccountList, type Action, type Probe, type User, post, test_proxy } from '@/lib/accounts'

const CONFIRM = {
  refresh: '立即刷新这个账号的令牌？',
  delete: '确定删除这个账号？此操作不可撤销。',
  reset: '确定重置所有账号的请求数与 Token 统计？此操作不可撤销。',
}

export function use_accounts() {
  const [data, set_data] = useState<AccountList>()
  const [health, set_health] = useState('检查中')
  const [error, set_error] = useState('')
  const [updated, set_updated] = useState('')
  const [pending, set_pending] = useState('')
  const [probes, set_probes] = useState(new Map<string, Probe>())
  const [summary, set_summary] = useState('')
  const request = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    set_error('')
    set_pending('load')
    try {
      const result = await api<AccountList>('/api/accounts', { signal })
      if (signal.aborted) return
      if (!Array.isArray(result.accounts)) throw Error('账号数据格式错误')
      set_data(result)
      set_updated(new Date().toLocaleTimeString('zh-CN', { hour12: false }))
      set_probes(new Map())
      set_summary('')
      set_health('检查中')
      api('/api/health', { signal }).then(
        () => { if (!signal.aborted) set_health('正常') },
        () => { if (!signal.aborted) set_health('待验证') },
      )
    } catch (err) {
      if (signal.aborted) return
      set_data(undefined)
      set_updated('')
      set_health('待验证')
      set_error((err as Error).message)
    } finally {
      if (!signal.aborted) set_pending('')
    }
  }, [])

  useEffect(() => {
    load()
    return () => request.current?.abort()
  }, [load])

  async function batch() {
    set_summary('')
    set_probes(new Map())
    const response = await post<{ results: (Probe & { accountId: string })[] | null }>('/api/admin/test-all-proxies')
    const results = response.results || []
    const passed = results.filter(result => result.ok).length
    set_probes(new Map(results.map(result => [result.accountId, result])))
    set_summary(results.length ? `检测 ${results.length} 个代理 · 成功 ${passed} · 失败 ${results.length - passed}` : '暂无已配置的代理')
  }

  async function run(action: Action | 'batch' | 'reset', user?: User) {
    if (pending) return
    if (action !== 'batch' && action !== 'test' && !confirm(CONFIRM[action])) return
    set_pending(action)
    try {
      if (action === 'batch') return await batch()
      if (action === 'reset') {
        await post('/api/admin/reset-stats')
        note('统计已重置', 'success')
      } else if (user) {
        if (action === 'test') {
          const result = await test_proxy(user.proxy || '')
          set_probes(previous => new Map(previous).set(user.id, result))
          set_summary('')
          return
        }
        const response = await post<{ account: { expiresAt: string } }>(`/api/accounts/${action}`, { id: user.id })
        note(action === 'delete' ? '账号已删除' : `令牌已刷新，有效期至 ${new Date(response.account.expiresAt).toLocaleString()}`, 'success')
      }
      await load()
    } catch (err) {
      note((err as Error).message)
    } finally {
      set_pending('')
    }
  }

  return { data, error, pending, updated, health, probes, summary, load, run }
}
