import { useCallback, useEffect, useRef, useState } from 'react'
import { type AccountList, type Action, type Probe, type User, test_proxy } from '@/lib/accounts'

import { api, post } from '@/lib/http'
import { note } from '@/components/common'

type Operation = Action | 'batch' | 'reset'
const TITLES = { refresh: '刷新令牌', delete: '删除账号', reset: '重置统计' }

export function use_accounts() {
  const [data, set_data] = useState<AccountList>()
  const [confirmation, set_confirmation] = useState<{ title: string; detail: string; accept: () => void }>()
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
    } catch (err) {
      if (signal.aborted) return
      set_data(undefined)
      set_updated('')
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

  function run(action: Operation, user?: User) {
    if (pending) return
    if (action === 'batch' || action === 'test') return execute(action, user)
    const name = user?.email || user?.displayName || user?.id
    const detail = action === 'reset' ? '所有账号的请求数和用量统计将清零，无法恢复。'
      : action === 'delete' ? `删除 ${name} 后无法恢复。` : `立即刷新 ${name} 的令牌？`
    set_confirmation({ title: TITLES[action], detail, accept: () => execute(action, user) })
  }

  async function execute(action: Operation, user?: User) {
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

  return { data, error, pending, updated, confirmation, dismiss: () => set_confirmation(undefined), probes, summary, load, run }
}
