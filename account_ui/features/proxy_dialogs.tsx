import { useState, type ReactNode } from 'react'
import { Choice, Confirm, note } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { check_nodes, manage, PROTOCOLS, proxy_name, type Pool, type PoolResult, type ProxyNode } from '@/lib/proxies'

type DialogProps = { close: () => void; reload: () => void }
type NodeProps = DialogProps & { node: ProxyNode }

function Panel({ title, busy, close, children }: {
  title: string; busy: boolean; close: () => void; children: ReactNode
}) {
  return <Dialog open onOpenChange={open => { if (!open && !busy) close() }}>
    <DialogContent aria-describedby={undefined} showCloseButton={!busy} className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
      <DialogHeader className='text-start'><DialogTitle>{title}</DialogTitle></DialogHeader>
      {children}
    </DialogContent>
  </Dialog>
}

function Toggle({ label, value, change }: { label: string; value: boolean; change: (next: boolean) => void }) {
  return <label className='flex cursor-pointer items-center justify-between gap-3 text-sm font-medium'>
    {label}<input type='checkbox' className='size-4 accent-primary' checked={value} onChange={e => change(e.target.checked)} />
  </label>
}

function use_action() {
  const [busy, set_busy] = useState(false)
  const [error, set_error] = useState('')
  async function run(action: () => Promise<void>) {
    if (busy) return
    set_busy(true)
    set_error('')
    try { await action() } catch (e) { set_error((e as Error).message) } finally { set_busy(false) }
  }
  const feedback = error && <p role='alert' className='text-sm break-all text-destructive'>{error}</p>
  return { busy, run, feedback }
}

export function ImportDialog({ close, reload }: DialogProps) {
  const [input, set_input] = useState('')
  const [protocol, set_protocol] = useState('socks5')
  const [remark, set_remark] = useState('')
  const [test, set_test] = useState(false)
  const [result, set_result] = useState<PoolResult>()
  const [progress, set_progress] = useState('')
  const { busy, run, feedback } = use_action()
  const count = input.split('\n').filter(line => line.trim()).length
  function submit() {
    run(async () => {
      const imported = await manage('import', { input, protocol, remark })
      set_result(imported)
      set_input('')
      reload()
      if (test && imported.ids.length) {
        await check_nodes(imported.ids, set_progress)
        reload()
      }
    })
  }
  return <Panel title='批量添加' busy={busy} close={close}>
    {result ? <div className='space-y-3 text-sm'>
      <p role='status'>成功 {result.ids.length} · 重复 {result.duplicates} · 失败 {result.issues.length}</p>
      {progress && <p role='status'>{progress}</p>}
      {!!result.issues.length && <ul className='max-h-48 space-y-1 overflow-y-auto rounded-md border p-3 text-destructive'>
        {result.issues.map(issue => <li key={issue.line}>第 {issue.line} 行：{issue.reason}</li>)}
      </ul>}
    </div> : <fieldset disabled={busy} className='min-w-0 space-y-4'>
      <div className='grid grid-cols-[8rem_minmax(0,1fr)] gap-3'>
        <div className='space-y-2'><span>默认协议</span><Choice label='默认协议' value={protocol} change={set_protocol} options={PROTOCOLS} disabled={busy} /></div>
        <label className='grid gap-2'>备注<Input maxLength={100} value={remark} onChange={e => set_remark(e.target.value)} /></label>
      </div>
      <label className='grid gap-2'>
        <span className='flex justify-between'>代理地址<span className='text-muted-foreground'>{count} / 1000</span></span>
        <textarea autoFocus spellCheck={false} autoComplete='off' placeholder='每行一个代理地址' rows={8} value={input}
          className='w-full resize-y rounded-md border border-input bg-transparent p-3 font-mono text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
          onChange={e => set_input(e.target.value)} />
      </label>
      <Toggle label='添加后立即检测' value={test} change={set_test} />
    </fieldset>}
    {feedback}
    <DialogFooter className='flex-row justify-end'>
      {result ? <><Button variant='outline' disabled={busy} onClick={() => { set_result(undefined); set_progress('') }}>继续添加</Button>
        <Button disabled={busy} onClick={close}>完成</Button></> : <>
        <Button variant='ghost' disabled={busy} onClick={close}>取消</Button>
        <Button disabled={busy || !count || count > 1000} onClick={submit}>{busy ? '添加中…' : '添加'}</Button></>}
    </DialogFooter>
  </Panel>
}

export function EditDialog({ node, close, reload }: NodeProps) {
  const [remark, set_remark] = useState(node.remark)
  const [input, set_input] = useState('')
  const [confirm, set_confirm] = useState(false)
  const { busy, run, feedback } = use_action()
  function save(confirmed: boolean) {
    run(async () => {
      await manage('edit', { id: node.id, input, remark, confirmed })
      reload()
      close()
      note('代理已保存', 'success')
    })
  }
  return <Panel title='编辑代理' busy={busy} close={close}>
    <p className='break-all text-muted-foreground'>{node.protocol.toUpperCase()} · {node.address}</p>
    <label className='grid gap-2'>备注<Input disabled={busy} maxLength={100} value={remark} onChange={e => set_remark(e.target.value)} /></label>
    <label className='grid gap-2'>替换地址<Input disabled={busy} autoComplete='off' placeholder='留空保留原地址' value={input} onChange={e => set_input(e.target.value)} /></label>
    {feedback}
    <DialogFooter className='flex-row justify-end'>
      <Button variant='ghost' disabled={busy} onClick={close}>取消</Button>
      <Button disabled={busy || (!input.trim() && remark === node.remark)} onClick={() => input.trim() && node.accounts.length ? set_confirm(true) : save(false)}>保存</Button>
    </DialogFooter>
    {confirm && <Confirm title='更换代理' close={() => set_confirm(false)} accept={() => save(true)} danger={false}>
      将同步更换 {node.accounts.length} 个已绑定账号的代理地址。
    </Confirm>}
  </Panel>
}

export function BindDialog({ node, pool, close, reload }: NodeProps & { pool: Pool }) {
  const { busy, run, feedback } = use_action()
  const [account, set_account] = useState('')
  const [remove, set_remove] = useState('')
  const target = node.accounts.find(a => a.id === remove)
  const available = node.enabled && node.accounts.length < pool.policy.capacity && !!pool.free.length
  function update(action: 'bind' | 'unbind', id: string) {
    run(async () => {
      await manage(action, { id: node.id, account: id })
      set_account('')
      reload()
    })
  }
  return <Panel title='绑定账号' busy={busy} close={close}>
    <div className='flex items-start justify-between gap-3 text-sm'>
      <span className='break-all'>{proxy_name(node)}</span><span className='shrink-0 text-muted-foreground'>{node.accounts.length} / {pool.policy.capacity}</span>
    </div>
    <div className='flex gap-2'>
      <select aria-label='待绑定账号' disabled={busy || !available} value={account} onChange={e => set_account(e.target.value)}
        className='h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm disabled:opacity-60'>
        <option value=''>{!node.enabled ? '代理已禁用' : node.accounts.length >= pool.policy.capacity ? '已达绑定上限' : !pool.free.length ? '暂无空闲账号' : '选择账号'}</option>
        {pool.free.map(a => <option key={a.id} value={a.id}>{a.name}{a.pending ? ' · 待分配' : ''}</option>)}
      </select>
      <Button disabled={!available || busy || !account} onClick={() => update('bind', account)}>绑定</Button>
    </div>
    <ul className='max-h-72 divide-y overflow-auto'>
      {node.accounts.map(a => <li key={a.id} className='flex items-center gap-3 py-2 text-sm'>
        <span className='min-w-0 flex-1 break-all'>{a.name}</span><span className='text-muted-foreground'>{a.auto ? '自动' : '手动'}</span>
        <Button size='sm' variant='outline' disabled={busy} onClick={() => set_remove(a.id)}>解绑</Button>
      </li>)}
    </ul>
    {feedback}
    {target && <Confirm title='解绑' close={() => set_remove('')} accept={() => update('unbind', target.id)}>{target.name} 将改为直连。</Confirm>}
  </Panel>
}

export function PolicyDialog({ pool, close, reload }: DialogProps & { pool: Pool }) {
  const [policy, set_policy] = useState(pool.policy)
  const [result, set_result] = useState('')
  const { busy, run, feedback } = use_action()
  const dirty = JSON.stringify(policy) !== JSON.stringify(pool.policy)
  function save(assign: boolean) {
    run(async () => {
      set_result('')
      if (dirty) {
        await manage('settings', { policy })
        reload()
      }
      if (assign) {
        const res = await manage('assign')
        set_result(`已分配 ${res.assigned} · 未分配 ${res.remaining}`)
        reload()
      } else {
        note('分配策略已保存', 'success')
        close()
      }
    })
  }
  function number_field(key: 'capacity' | 'minutes' | 'threshold', label: string, max: number) {
    return <label className='flex items-center justify-between gap-3 text-sm'>{label}
      <Input type='number' className='w-28' min={1} max={max} required value={policy[key] || ''}
        onChange={e => set_policy({ ...policy, [key]: Number(e.target.value) })} />
    </label>
  }
  return <Panel title='自动分配' busy={busy} close={close}>
    <form className='space-y-5' onSubmit={e => {
      e.preventDefault()
      save((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'assign')
    }}>
      <fieldset disabled={busy} className='space-y-4'>
        <Toggle label='新增账号自动分配' value={policy.auto} change={auto => set_policy({ ...policy, auto })} />
        {number_field('capacity', '单代理绑定上限', 10000)}
        <div className='space-y-4 border-t pt-4'>
          <Toggle label='定时检测' value={policy.scheduled} change={scheduled => set_policy({ ...policy, scheduled })} />
          {policy.scheduled && number_field('minutes', '检测间隔 · 分钟', 1440)}
          {number_field('threshold', '连续失败阈值', 100)}
          <Toggle label='自动绑定账号故障切换' value={policy.failover} change={failover => set_policy({ ...policy, failover })} />
        </div>
      </fieldset>
      {feedback}
      {result && <p role='status' className='text-sm'>{result}</p>}
      <DialogFooter className='flex-row flex-wrap items-center justify-end'>
        <Button type='submit' value='assign' className='mr-auto' variant='outline' disabled={busy || !pool.free.length}>
          {dirty ? '保存并分配' : '一键分配'} · {pool.free.length}
        </Button>
        <Button type='submit' value='save' disabled={busy || !dirty}>保存策略</Button>
      </DialogFooter>
    </form>
  </Panel>
}
