import { api, post } from '@/lib/http'
import { note } from '@/components/common'
import { useState } from 'react'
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
        const result = await test_proxy(input)
        set_feedback({ text: result_text(result), error: !result.ok })
        return
      }
      if (currentRow) {
        await post('/api/accounts/proxy', { id: currentRow.id, proxy: input.trim() })
      } else {
        await api(callback_path(input.trim(), state))
      }
      note(isEdit ? '代理已保存' : '账号已添加', 'success')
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
            <label htmlFor='account_input' className='font-medium'>{isEdit ? '代理地址' : '回调地址或授权码'}</label>
            <Input id='account_input' value={input} autoComplete='off' disabled={!!pending}
              placeholder={isEdit ? '留空使用直连' : '粘贴回调地址或 code=…&state=…'}
              onChange={event => { set_input(event.target.value); set_feedback({ text: '', error: false }) }} />
            {feedback.text && <p role='status' className={`break-all text-sm ${feedback.error ? 'text-destructive' : 'text-emerald-700'}`}>{feedback.text}</p>}
          </div>
          <DialogFooter className='flex-row justify-end gap-2'>
            {isEdit && <Button className='mr-auto' type='button' variant='outline' disabled={!!pending} onClick={() => perform('test')}>
              {pending === 'test' ? '测试中…' : '测试代理'}
            </Button>}
            <Button type='button' variant='ghost' disabled={!!pending} onClick={() => onOpenChange(false)}>取消</Button>
            <Button disabled={!!pending}>{pending === 'submit' ? '提交中…' : isEdit ? '保存' : '添加账号'}</Button>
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
