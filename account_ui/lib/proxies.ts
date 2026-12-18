import { post } from './http'
import type { Probe } from './accounts'

export const POOL_PATH = '/api/admin/proxies'
export const PROTOCOLS = { socks5: 'SOCKS5', http: 'HTTP', https: 'HTTPS' }
export const STATES = { ready: '可用', failed: '异常', retry: '待复检', new: '未检测', disabled: '已禁用' }

export type Policy = {
  auto: boolean
  capacity: number
  scheduled: boolean
  minutes: number
  failover: boolean
  threshold: number
}

export type Binding = { id: string; name: string; auto: boolean; pending: boolean }
export type ProxyNode = {
  id: string
  address: string
  protocol: string
  remark: string
  enabled: boolean
  ip: string
  latencyMs: number
  checked: number
  failures: number
  error?: string
  accounts: Binding[]
}
export type Pool = { nodes: ProxyNode[]; policy: Policy; free: Binding[] }
export type PoolResult = {
  ids: string[]
  duplicates: number
  issues: { line: number; reason: string }[]
  assigned: number
  remaining: number
}

export function proxy_state(node: ProxyNode, threshold: number) {
  if (!node.enabled) return 'disabled'
  if (!node.checked) return 'new'
  if (node.failures >= threshold) return 'failed'
  return node.failures ? 'retry' : 'ready'
}

export function proxy_name(node: ProxyNode) {
  return [node.remark, node.protocol.toUpperCase(), node.address].filter(Boolean).join(' · ')
}

export function manage(action: string, payload: object = {}) {
  return post<PoolResult>(POOL_PATH, { action, ...payload })
}

export function check_node(id: string) {
  return post<Probe>(POOL_PATH, { action: 'test', id })
}

export async function check_nodes(ids: string[], progress: (text: string) => void) {
  let index = 0
  let done = 0
  let passed = 0
  let reason = ''
  const update = () => progress(`检测 ${done}/${ids.length} · 成功 ${passed} · 失败 ${done - passed}`)
  update()
  async function worker() {
    while (index < ids.length) {
      const id = ids[index++]
      try {
        const result = await check_node(id)
        if (result.ok) passed++
        else reason = result.error || '连接失败'
      } catch (error) {
        reason = (error as Error).message
      }
      done++
      update()
    }
  }
  await Promise.all(Array.from({ length: Math.min(ids.length, 4) }, worker))
  if (reason) progress(`检测 ${done}/${ids.length} · 成功 ${passed} · 失败 ${done - passed} · ${reason}`)
}
