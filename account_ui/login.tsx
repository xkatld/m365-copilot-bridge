import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Brand, LoadState } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { type Session, post, RequestError, use_resource } from '@/lib/http'

function LoginForm({ initial }: { initial: boolean }) {
  const [change, set_change] = useState(initial)
  const [current, set_current] = useState('')
  const [busy, set_busy] = useState(false)
  const [error, set_error] = useState('')
  const [changed, set_changed] = useState(false)
  async function submit(fields: FormData) {
    if (busy) return
    set_error('')
    set_changed(false)
    set_busy(true)
    try {
      if (change) {
        const next = fields.get('next')
        if (next !== fields.get('repeat')) throw Error('两次输入的新密码不一致')
        await post('/api/admin/change-password', { current_password: current, new_password: next })
        set_current('')
        set_change(false)
        set_changed(true)
      } else {
        const result = await post<Session>('/api/admin/login', { password: current })
        if (result.must_change_password) set_change(true)
        else location.replace('/')
      }
    } catch (e) {
      if (e instanceof RequestError && e.status === 429) set_error('尝试次数过多，请稍后重试')
      else if (e instanceof RequestError && e.status === 401) {
        if (change && e.message === 'administrator login required') location.replace('/')
        else set_error(change ? '当前密码错误' : '管理员密码错误')
      } else set_error((e as Error).message)
    } finally { set_busy(false) }
  }
  return <form key={String(change)} className='space-y-5' onSubmit={event => { event.preventDefault(); submit(new FormData(event.currentTarget)) }}>
    <h1>{change ? '首次登录修改密码' : '管理员登录'}</h1>
    {changed && <p role='status' className='text-emerald-800'>密码已修改，请重新登录</p>}
    <label className='field'>{change ? '当前密码' : '管理员密码'}<Input type='password' name='current' required autoFocus={!current} autoComplete='current-password' value={current} onChange={event => set_current(event.target.value)} /></label>
    {change && <>
      <label className='field'>新密码<Input name='next' type='password' autoFocus={!!current} autoComplete='new-password' minLength={12} required placeholder='至少 12 个字符' /></label>
      <label className='field'>确认新密码<Input name='repeat' type='password' autoComplete='new-password' minLength={12} required /></label>
    </>}
    {error && <p role='alert' className='error'>{error}</p>}
    <Button className='w-full' disabled={busy}>{busy ? '提交中…' : change ? '修改密码并重新登录' : '登录'}</Button>
  </form>
}

function Login() {
  const session = use_resource<Session>('/api/admin/session')
  const redirect = session.data?.authenticated && !session.data.must_change_password
  useEffect(() => { if (redirect) location.replace('/') }, [redirect])
  return <main className='grid min-h-svh place-items-center bg-zinc-50 px-4 py-8'>
    <div className='w-full max-w-sm space-y-7 rounded-lg border bg-white p-6 sm:p-8'>
      <Brand />
      {session.data && !redirect ? <LoginForm initial={session.data.must_change_password} /> : <LoadState {...session} />}
    </div>
  </main>
}

createRoot(document.getElementById('app')!).render(<Login />)
