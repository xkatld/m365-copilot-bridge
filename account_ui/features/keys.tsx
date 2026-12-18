import { useState } from 'react'
import { CalendarDays, Copy, Ellipsis, Eye, Plus, Ban } from 'lucide-react'
import { Confirm, LoadState, note } from '@/components/common'
import { PageHeader } from '@/components/page_header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown_menu'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, RequestError, use_resource } from '@/lib/http'

type KeyRecord = {
  id: string; name: string; prefix: string; createdAt: string; lastUsedAt?: string; expiresAt?: string; revoked: boolean
}
type KeyAction = 'create' | 'expiry' | 'reveal' | 'revoke'
type Selection = { action: KeyAction; item?: KeyRecord }
const ENDPOINT = '/api/admin/keys'
const ADDRESS = location.origin + '/v1/chat/completions'
const TITLES = { create: '创建密钥', expiry: '修改有效期', reveal: '查看密钥', revoke: '撤销密钥' }

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const field = document.createElement('textarea')
    field.value = text
    field.style.cssText = 'position:fixed;opacity:0'
    const parent = document.querySelector('[role=dialog]') || document.body
    parent.append(field)
    field.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    field.remove()
    if (!ok) { note('复制失败，请手动复制'); return }
  }
  note('已复制到剪贴板', 'success')
}

function KeyDialog({ selection, close, reload }: { selection: Selection; close: () => void; reload: () => void }) {
  const { item, action } = selection
  const [busy, set_busy] = useState(false)
  const [error, set_error] = useState('')
  const [custom, set_custom] = useState(false)
  const [secret, set_secret] = useState('')
  const [days, set_days] = useState('')
  const [name, set_name] = useState('default')
  const creating = action === 'create'
  async function submit() {
    if (busy) return
    set_busy(true)
    set_error('')
    try {
      const body = { ...(creating ? { name: name.trim() || 'default' } : { id: item?.id }), days: custom ? Number(days) : 0 }
      if (custom && (!Number.isSafeInteger(body.days) || body.days < 1)) throw Error('请输入有效天数')
      const result = await api<{ key?: string }>(ENDPOINT, { method: creating ? 'POST' : 'PATCH', body: JSON.stringify(body) })
      reload()
      if (creating && result.key) {
        set_secret(result.key)
        await copy(result.key)
      } else {
        close()
        note(creating ? '密钥已创建' : '有效期已更新', 'success')
      }
    } catch (e) { set_error((e as Error).message) }
    finally { set_busy(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close() }}>
    <DialogContent aria-describedby={undefined} showCloseButton={!busy} className='sm:max-w-md'>
      <DialogHeader className='text-start'><DialogTitle>{secret ? '密钥已创建' : TITLES[action]}</DialogTitle></DialogHeader>
      {secret ? <Secret value={secret} /> : <form className='space-y-5' onSubmit={event => { event.preventDefault(); submit() }}>
        {creating ? <label className='field'>名称<Input autoComplete='off' value={name} onChange={event => set_name(event.target.value)} /></label> : <p className='break-all text-muted-foreground'>{item?.name}</p>}
        <fieldset className='space-y-3'>
          <legend className='font-medium'>有效期</legend>
          <div className='actions gap-6'>
            <label className='actions'><input type='radio' name='expiry' checked={!custom} onChange={() => set_custom(false)} />永久有效</label>
            <label className='actions'><input type='radio' name='expiry' checked={custom} onChange={() => set_custom(true)} />自定义天数</label>
          </div>
          {custom && <Input aria-label='天数' type='number' min={1} required autoFocus placeholder='天数' value={days} onChange={event => set_days(event.target.value)} />}
        </fieldset>
        {error && <p role='alert' className='error'>{error}</p>}
        <DialogFooter className='flex-row justify-end'><Button variant='outline' disabled={busy} type='button' onClick={close}>取消</Button><Button disabled={busy}>{busy ? '提交中…' : creating ? '创建' : '保存'}</Button></DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>
}

function Secret({ value, id }: { value: string; id?: string }) {
  return <>
    {id && <p className='break-all text-muted-foreground'>编号：{id}</p>}
    <code className='rounded-md border bg-muted/60 p-3 text-sm break-all select-all'>{value}</code>
    <DialogFooter className='flex-row flex-wrap justify-end'><Button variant='outline' onClick={() => copy(ADDRESS)}>复制接口地址</Button><Button onClick={() => copy(value)}><Copy />复制密钥</Button></DialogFooter>
  </>
}

export function Keys() {
  const resource = use_resource<{ keys: KeyRecord[] | null }>(ENDPOINT)
  const [selection, set_selection] = useState<Selection>()
  const [secret, set_secret] = useState('')
  const [pending, set_pending] = useState(false)
  const rows = (resource.data?.keys || []).filter(item => !item.revoked)
  function close() { set_selection(undefined); set_secret('') }
  async function perform(item: KeyRecord, reveal: boolean) {
    if (pending) return
    set_pending(true)
    try {
      const query = '?id=' + encodeURIComponent(item.id)
      if (reveal) {
        const result = await api<{ key: string }>(ENDPOINT + '/reveal' + query)
        if (!result.key) throw Error('未取得完整密钥')
        set_secret(result.key)
        set_selection({ action: 'reveal', item })
        await copy(result.key)
      } else {
        await api(ENDPOINT + query, { method: 'DELETE' })
        resource.reload()
        note('密钥已撤销', 'success')
      }
    } catch (e) {
      note(reveal && e instanceof RequestError && e.status === 404 ? '完整密钥不可用，请重新创建' : (e as Error).message)
    } finally { set_pending(false) }
  }
  return <>
    <PageHeader title='访问配置'><Button onClick={() => set_selection({ action: 'create' })} disabled={pending}><Plus />新建密钥</Button></PageHeader>
    <div className='field'>
      <label htmlFor='endpoint'>接口地址</label>
      <div className='flex gap-2'><Input id='endpoint' className='max-w-lg bg-muted/40' readOnly value={ADDRESS} /><Button variant='outline' aria-label='复制接口地址' onClick={() => copy(ADDRESS)}><Copy /><span className='hidden sm:inline'>复制</span></Button></div>
    </div>
    {!resource.data || resource.error ? <LoadState {...resource} /> : <div className='frame'>
      <Table className='action_table' aria-label='密钥列表'>
        <TableHeader><TableRow>{['名称','前缀','创建时间','最近使用','有效期','状态','操作'].map(title => <TableHead key={title}>{title}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{rows.length ? rows.map(item => {
          const expired = item.expiresAt && Date.parse(item.expiresAt) <= Date.now()
          return <TableRow key={item.id}>
            <TableCell><div className='max-w-52 truncate font-medium' title={item.name}>{item.name}</div></TableCell>
            <TableCell><button className='actions rounded font-mono text-[13px]' title='查看并复制完整密钥' disabled={pending} onClick={() => perform(item, true)}>{item.prefix}…<Copy size={14} className='text-muted-foreground' /></button></TableCell>
            <TableCell>{new Date(item.createdAt).toLocaleString('zh-CN')}</TableCell>
            <TableCell>{item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString('zh-CN') : '未使用'}</TableCell>
            <TableCell>{item.expiresAt ? new Date(item.expiresAt).toLocaleString('zh-CN') : '永久有效'}</TableCell>
            <TableCell><Badge variant='outline' className={expired ? 'bg-muted text-muted-foreground' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}>{expired ? '已过期' : '有效'}</Badge></TableCell>
            <TableCell><DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild><Button disabled={pending} variant='ghost' className='size-8 p-0' aria-label='密钥操作'><Ellipsis /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align='end' className='w-40'>
                <DropdownMenuItem onSelect={() => perform(item, true)}><Eye />查看密钥</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => set_selection({ action: 'expiry', item })}><CalendarDays />修改有效期</DropdownMenuItem>
                <DropdownMenuSeparator /><DropdownMenuItem variant='destructive' onSelect={() => set_selection({ action: 'revoke', item })}><Ban />撤销密钥</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu></TableCell>
          </TableRow>
        }) : <TableRow><TableCell colSpan={7} className='text-center text-muted-foreground'>暂无密钥</TableCell></TableRow>}</TableBody>
      </Table>
    </div>}
    {selection && (selection.action === 'revoke' ? <Confirm title='撤销密钥' close={close} accept={() => perform(selection.item!, false)}>撤销后，使用「{selection.item?.name}」的请求将失效。</Confirm>
      : selection.action === 'reveal' ? <Dialog open onOpenChange={open => { if (!open) close() }}><DialogContent aria-describedby={undefined} className='sm:max-w-md'><DialogHeader className='text-start'><DialogTitle>完整密钥</DialogTitle></DialogHeader><Secret value={secret} id={selection.item?.id} /></DialogContent></Dialog>
      : <KeyDialog selection={selection} close={close} reload={resource.reload} />)}
  </>
}
