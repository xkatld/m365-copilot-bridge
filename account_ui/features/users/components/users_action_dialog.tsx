import { api, post } from '@/lib/http'
import { note } from '@/components/common'
import { useEffect, useState } from 'react'
import { check_node, manage, POOL_PATH, proxy_name, proxy_state, STATES, type Pool } from '@/lib/proxies'
import { type User, result_text, test_proxy } from '@/lib/accounts'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

type UserActionDialogProps = {
  currentRow?: User
  open: boolean
  saved: () => void
  onOpenChange: (open: boolean) => void
}

export function UsersActionDialog({
  currentRow,
  saved,
  open,
  onOpenChange,
}: UserActionDialogProps) {
  const isEdit = !!currentRow
  const [input, set_input] = useState(currentRow?.proxy || '')
  const [state, set_state] = useState('')
  const [pool, set_pool] = useState<Pool>()
  const [pool_error, set_pool_error] = useState('')
  const [selection, set_selection] = useState('')
  const bound = pool?.nodes.find(node => node.accounts.some(a => a.id === currentRow?.id))
  const selected = selection || bound?.id || 'custom'
  const from_pool = selected !== 'custom' && selected !== 'direct'
  useEffect(() => {
    if (!currentRow || !open) return
    const controller = new AbortController()
    api<Pool>(POOL_PATH, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) set_pool(data)
    }).catch(error => {
      if (!controller.signal.aborted) set_pool_error((error as Error).message)
    })
    return () => controller.abort()
  }, [currentRow, open])
  const [pending, set_pending] = useState('')
  const [feedback, set_feedback] = useState({ text: '', error: false })

  async function perform(action: 'start' | 'test' | 'submit') {
    if (pending) return
    set_pending(action)
    set_feedback({ text: '', error: false })
    try {
      if (action === 'start') {
        const data = await api<{ url: string; state: string }>('/api/auth/start')
        if (!data.url) throw Error('授权链接生成失败')
        set_state(data.state)
        window.open(data.url, '_blank', 'noopener')
        return
      }
      if (action === 'test') {
        const result = from_pool ? await check_node(selected) : await test_proxy(selected === 'direct' ? '' : input)
        set_feedback({ text: result_text(result), error: !result.ok })
        return
      }
      let message = isEdit ? '代理已保存' : '账号已添加'
      if (currentRow) {
        if (from_pool) {
          await manage('bind', { id: selected, account: currentRow.id, previous: bound?.id || '' })
        } else if (selected === 'direct' && bound) {
          await manage('unbind', { id: bound.id, account: currentRow.id })
        } else {
          await post('/api/accounts/proxy', { id: currentRow.id, proxy: selected === 'direct' ? '' : input.trim() })
        }
      } else {
        const response = await api<{ proxyPending?: boolean }>(callback_path(input.trim(), state))
        if (response.proxyPending) message = '账号已添加，代理待分配'
      }
      note(message, 'success')
      onOpenChange(false)
      saved()
    } catch (error) {
      set_feedback({ text: (error as Error).message, error: true })
    } finally {
      set_pending('')
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!pending) onOpenChange(next) }}>
      <DialogContent className='max-h-[90dvh] gap-6 overflow-y-auto sm:max-w-md' showCloseButton={!pending}>
        <DialogHeader className='min-w-0 text-start'>
          <DialogTitle>{isEdit ? '编辑代理' : '添加账号'}</DialogTitle>
          <DialogDescription className={isEdit ? 'break-all' : 'sr-only'}>
            {currentRow ? [currentRow.displayName, currentRow.email].filter(Boolean).join(' · ') || currentRow.id : '微软账号授权'}
          </DialogDescription>
        </DialogHeader>
        <form className='min-w-0 space-y-5' onSubmit={event => { event.preventDefault(); perform('submit') }}>
          {!isEdit && <Button type='button' variant='outline' className='w-full' disabled={!!pending} onClick={() => perform('start')}>
            {pending === 'start' ? '正在生成授权链接…' : state ? '重新打开微软授权' : '打开微软授权'}
          </Button>}
          <div className='space-y-2'>
            {isEdit && <>
              <label htmlFor='pool_selection' className='font-medium'>代理池</label>
              <select id='pool_selection' value={selected} disabled={!!pending || (!pool && !pool_error)}
                className='h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm'
                onChange={e => { set_selection(e.target.value); set_feedback({ text: '', error: false }) }}>
                <option value='custom'>自定义地址</option>
                <option value='direct'>直连</option>
                {pool?.nodes.map(node => <option key={node.id} value={node.id}
                  disabled={node.id !== bound?.id && (!node.enabled || node.accounts.length >= pool.policy.capacity)}>
                  {proxy_name(node)} · {STATES[proxy_state(node, pool.policy.threshold)]} · {node.accounts.length}/{pool.policy.capacity}
                </option>)}
              </select>
              {pool_error && <p role='alert' className='text-sm text-destructive'>{pool_error}</p>}
            </>}
            {(!isEdit || selected === 'custom') && <>
              <label htmlFor='account_input' className='block font-medium'>{isEdit ? '代理地址' : '回调地址或授权码'}</label>
              <Input id='account_input' value={input} autoComplete='off' disabled={!!pending || (isEdit && !pool && !pool_error)}
                placeholder={isEdit ? '留空使用直连' : '粘贴回调地址或 code=…&state=…'}
                onChange={event => { set_input(event.target.value); set_feedback({ text: '', error: false }) }} />
            </>}
            {feedback.text && <p role='status' className={`break-all text-sm ${feedback.error ? 'text-destructive' : 'text-emerald-700'}`}>{feedback.text}</p>}
          </div>
          <DialogFooter className='flex-row justify-end gap-2'>
            {isEdit && <Button className='mr-auto' type='button' variant='outline' disabled={!!pending || (!pool && !pool_error)} onClick={() => perform('test')}>
              {pending === 'test' ? '测试中…' : '测试代理'}
            </Button>}
            <Button type='button' variant='ghost' disabled={!!pending} onClick={() => onOpenChange(false)}>取消</Button>
            <Button disabled={!!pending || (isEdit && !pool && !pool_error)}>{pending === 'submit' ? '提交中…' : isEdit ? '保存' : '添加账号'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function callback_path(raw: string, state: string) {
  if (!raw) throw Error('请粘贴回调地址或授权码')
  const path = '/api/auth/callback?'
  if (raw.includes('://')) return path + 'url=' + encodeURIComponent(raw)
  const params = new URLSearchParams(raw.includes('=') ? raw : { code: raw })
  if (!params.has('state') && state) params.set('state', state)
  return path + params.toString()
}
