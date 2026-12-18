import { useCallback, useEffect, useState } from 'react'

export type Session = { authenticated: boolean; must_change_password: boolean }

export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin', ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  })
  const raw = await response.text()
  let data
  try { data = JSON.parse(raw || '{}') } catch { data = null }
  if (!response.ok) {
    if (!['/api/admin/login', '/api/admin/change-password','/api/admin/session'].includes(path) &&
      (response.status === 401 || data?.error?.type === 'password_change_required')) location.replace('/')
    throw new RequestError(response.status, data?.error?.message || raw || `请求失败 ${response.status}`)
  }
  if (!data) throw Error('响应格式错误')
  return data
}

export function post<T>(path: string, data?: object) {
  return api<T>(path, { method: 'POST', body: JSON.stringify(data) })
}

export function use_resource<T>(path: string, interval = 0) {
  const [data, set_data] = useState<T>()
  const [error, set_error] = useState('')
  const [busy, set_busy] = useState(true)
  const [version, set_version] = useState(0)
  const reload = useCallback(() => set_version(n => n + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    async function load() {
      set_busy(true)
      set_error('')
      try {
        const result = await api<T>(path, { signal })
        if (!signal.aborted) set_data(result)
      } catch (e) {
        if (!signal.aborted) set_error((e as Error).message)
      } finally {
        if (!signal.aborted) {
          set_busy(false)
          if (interval) timer = window.setTimeout(load, interval)
        }
      }
    }
    load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, version, interval])
  return { data, busy, error, reload }
}
