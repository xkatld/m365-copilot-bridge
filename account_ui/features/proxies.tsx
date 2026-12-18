import { useState } from 'react'
import { ChevronLeft, ChevronRight, Ellipsis, Network, Plus, RefreshCw, Search, Shuffle } from 'lucide-react'
import { Choice, Confirm, LoadState, note } from '@/components/common'
import { PageHeader } from '@/components/page_header'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown_menu'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { use_resource } from '@/lib/http'
import { check_nodes, manage, POOL_PATH, PROTOCOLS, proxy_state, STATES, type Pool, type ProxyNode } from '@/lib/proxies'
import { BindDialog, EditDialog, ImportDialog, PolicyDialog } from './proxy_dialogs'

const COLORS = { ready: 'text-emerald-700', failed: 'text-destructive', retry: 'text-amber-700', new: 'text-muted-foreground', disabled: 'text-muted-foreground' }
const PAGE_SIZE = 20

type Modal = { kind: 'import' | 'policy' | 'edit' | 'bind'; id?: string }

function checked_at(node: ProxyNode) {
  return node.checked ? new Date(node.checked).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—'
}

export function Proxies() {
  const resource = use_resource<Pool>(POOL_PATH, 60000)
  if (!resource.data) return <><PageHeader title='代理池' /><LoadState {...resource} /></>
  return <PoolView pool={resource.data} reload={resource.reload} loading={resource.busy} error={resource.error} />
}

function PoolView({ pool, reload, loading, error }: { pool: Pool; reload: () => void; loading: boolean; error: string }) {
  const [query, set_query] = useState('')
  const [protocol, set_protocol] = useState('all')
  const [status, set_status] = useState('all')
  const [page, set_page] = useState(0)
  const [selected, set_selected] = useState(new Set<string>())
  const [modal, set_modal] = useState<Modal>()
  const [deleting, set_deleting] = useState<ProxyNode[]>([])
  const [pending, set_pending] = useState('')
  const [progress, set_progress] = useState('')
  const busy = !!pending || loading
  const { nodes, policy } = pool
  const target = nodes.find(node => node.id === modal?.id)
  const dialog = { close: () => set_modal(undefined), reload }
  const state = (node: ProxyNode) => proxy_state(node, policy.threshold)
  const summary = [
    ['代理总数', nodes.length], ['可用', nodes.filter(n => state(n) === 'ready').length],
    ['异常', nodes.filter(n => state(n) === 'failed').length], ['未检测', nodes.filter(n => state(n) === 'new').length],
    ['已分配', nodes.filter(n => n.accounts.length).length],
  ]
  const search = query.trim().toLowerCase()
  const filtered = nodes.filter(n => (protocol === 'all' || n.protocol === protocol) && (status === 'all' || state(n) === status) &&
    (!search || [n.address, n.remark, n.ip, ...n.accounts.map(a => a.name)].join(' ').toLowerCase().includes(search)))
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  const rows = filtered.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)
  const chosen = nodes.filter(node => selected.has(node.id))
  const all_checked = !!rows.length && rows.every(n => selected.has(n.id))
  function filter(change: (value: string) => void, value: string) {
    change(value)
    set_page(0)
    set_selected(new Set())
  }
  function toggle(items: ProxyNode[], checked: boolean) {
    const next = new Set(selected)
    for (const item of items) {
      if (checked) next.add(item.id)
      else next.delete(item.id)
    }
    set_selected(next)
  }
  async function run(action: 'test' | 'enable' | 'disable' | 'delete', items: ProxyNode[]) {
    if (pending || !items.length) return
    set_pending(action)
    set_progress('')
    const ids = items.map(n => n.id)
    try {
      if (action === 'test') {
        await check_nodes(ids, set_progress)
      } else {
        const label = { enable: '启用', disable: '禁用', delete: '删除' }[action]
        await manage(action, { ids, confirmed: action === 'delete' })
        toggle(items, false)
        note(`已${label} ${ids.length} 个代理`, 'success')
      }
      reload()
    } catch (e) { note((e as Error).message) } finally { set_pending('') }
  }
  function remove(items: ProxyNode[]) {
    if (items.some(n => n.accounts.length)) return note('请先解绑已关联的账号')
    set_deleting(items)
  }
  function checkbox(node?: ProxyNode) {
    return <input type='checkbox' className='size-4 shrink-0 cursor-pointer align-middle accent-primary' disabled={busy || !rows.length}
      aria-label={node ? `选择 ${node.address}` : '全选本页'} checked={node ? selected.has(node.id) : all_checked}
      ref={input => { if (input && !node) input.indeterminate = !all_checked && rows.some(n => selected.has(n.id)) }}
      onChange={e => toggle(node ? [node] : rows, e.target.checked)} />
  }
  function actions(node: ProxyNode) {
    return <div className='flex items-center justify-end gap-1'>
      <Button variant='ghost' size='sm' disabled={busy} onClick={() => run('test', [node])}>检测</Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button variant='ghost' size='icon' className='size-8' disabled={busy} aria-label={`管理 ${node.address}`}><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuItem onSelect={() => set_modal({ kind: 'edit', id: node.id })}>编辑代理</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => set_modal({ kind: 'bind', id: node.id })}>绑定账号</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(node.enabled ? 'disable' : 'enable', [node])}>{node.enabled ? '禁用' : '启用'}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className='text-destructive' onSelect={() => remove([node])}>删除</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  }
  function badge(node: ProxyNode) {
    const key = state(node)
    return <span title={node.error} className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${COLORS[key]}`}>
      <span className='size-1.5 rounded-full bg-current' />{STATES[key]}{node.failures > 0 && node.enabled ? ` · ${node.failures}` : ''}
    </span>
  }
  function binding(node: ProxyNode) {
    return <Button variant='ghost' size='sm' disabled={busy} className='tabular-nums' aria-label={`绑定账号 ${node.address}`}
      onClick={() => set_modal({ kind: 'bind', id: node.id })}>{node.accounts.length} / {policy.capacity}</Button>
  }
  function address(node: ProxyNode) {
    return <div className='min-w-0'>
      <div className='max-w-64 truncate font-medium' title={node.address}>{node.address}</div>
      {node.remark && <div className='max-w-56 truncate text-xs text-muted-foreground' title={node.remark}>{node.remark}</div>}
    </div>
  }
  const latency = (n: ProxyNode) => n.checked && !n.failures ? `${n.latencyMs} 毫秒` : '—'
  return <>
    <div className='space-y-3'>
      <PageHeader title='代理池'>
        <div className='flex flex-wrap gap-2'>
          <Button variant='outline' disabled={busy} onClick={() => set_modal({ kind: 'policy' })}><Shuffle />自动分配{policy.auto && <span className='size-2 rounded-full bg-emerald-500' aria-label='已开启' />}</Button>
          <Button disabled={busy} onClick={() => set_modal({ kind: 'import' })}><Plus />批量添加</Button>
        </div>
      </PageHeader>
      <dl className='flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-muted-foreground'>
        {summary.map(([label, count]) => <div key={label} className='flex items-center gap-2'><dt>{label}</dt><dd className='font-medium text-foreground'>{count}</dd></div>)}
      </dl>
    </div>
    <div className='min-w-0 space-y-4'>
      <div className='flex flex-wrap items-center gap-2'>
        <div className='relative w-full sm:w-64'>
          <Search className='absolute top-2.5 left-3 size-4 text-muted-foreground' />
          <Input type='search' className='pl-9' placeholder='搜索地址、备注或账号' aria-label='搜索代理' value={query} onChange={e => filter(set_query, e.target.value)} />
        </div>
        <div className='w-28'><Choice label='协议' value={protocol} change={v => filter(set_protocol, v)} options={{ all: '全部协议', ...PROTOCOLS }} /></div>
        <div className='mr-auto w-28'><Choice label='状态' value={status} change={v => filter(set_status, v)} options={{ all: '全部状态', ...STATES }} /></div>
        <Button variant='outline' disabled={busy || !filtered.length} onClick={() => run('test', chosen.length ? chosen : filtered)}>
          <Network />{chosen.length ? '检测选中' : filtered.length === nodes.length ? '检测全部' : '检测筛选结果'}
        </Button>
        <Button variant='outline' size='icon' disabled={busy} onClick={reload} aria-label='刷新'><RefreshCw className={loading ? 'animate-spin' : ''} /></Button>
      </div>
      {!!chosen.length && <div className='flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm'>
        <span>已选 {chosen.length}</span>
        <Button size='sm' variant='ghost' className='mr-auto' disabled={busy} onClick={() => set_selected(new Set())}>清除选择</Button>
        <Button size='sm' variant='outline' disabled={busy} onClick={() => run('enable', chosen)}>启用</Button>
        <Button size='sm' variant='outline' disabled={busy} onClick={() => run('disable', chosen)}>禁用</Button>
        <Button size='sm' variant='destructive' disabled={busy} onClick={() => remove(chosen)}>删除</Button>
      </div>}
      {progress && <p role='status' className='text-sm text-muted-foreground'>{progress}</p>}
      {error && <p role='alert' className='text-sm text-destructive'>{error}</p>}
      {!rows.length ? <div className='rounded-md border py-14 text-center text-sm text-muted-foreground'>{nodes.length ? '没有匹配的代理' : '暂无代理'}</div> : <>
        <div className='hidden overflow-hidden rounded-md border lg:block'>
          <Table>
            <TableHeader><TableRow>
              <TableHead className='w-10 pl-3'>{checkbox()}</TableHead>
              {['代理地址', '协议', '出口地址', '延迟', '状态', '绑定账号', '最近检测'].map(label => <TableHead key={label}>{label}</TableHead>)}
              <TableHead className='pr-4 text-right'>操作</TableHead>
            </TableRow></TableHeader>
            <TableBody>{rows.map(node => <TableRow key={node.id} data-state={selected.has(node.id) ? 'selected' : undefined}>
              <TableCell className='pl-3'>{checkbox(node)}</TableCell><TableCell>{address(node)}</TableCell>
              <TableCell>{node.protocol.toUpperCase() || '—'}</TableCell><TableCell>{node.ip || '—'}</TableCell>
              <TableCell>{latency(node)}</TableCell><TableCell>{badge(node)}</TableCell><TableCell>{binding(node)}</TableCell>
              <TableCell className='text-muted-foreground'>{checked_at(node)}</TableCell><TableCell>{actions(node)}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </div>
        <div className='space-y-3 lg:hidden'>
          <label className='flex items-center gap-2 text-sm'>{checkbox()}全选本页</label>
          {rows.map(node => <article key={node.id} className='space-y-3 rounded-md border p-3 text-sm'>
            <div className='flex items-center gap-3'>{checkbox(node)}{address(node)}<div className='ml-auto'>{badge(node)}</div></div>
            <div className='flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground'>
              <span>{node.protocol.toUpperCase() || '—'}</span><span className='break-all'>出口 {node.ip || '—'}</span><span>{latency(node)}</span><span>{checked_at(node)}</span>
            </div>
            <div className='flex items-center'><span>绑定账号</span>{binding(node)}<div className='ml-auto'>{actions(node)}</div></div>
          </article>)}
        </div>
        <div className='flex items-center justify-end gap-3 text-sm'>
          <span className='mr-auto text-muted-foreground'>共 {filtered.length} 条</span>
          <Button variant='outline' size='icon' aria-label='上一页' disabled={!current} onClick={() => set_page(current - 1)}><ChevronLeft /></Button>
          <span>{current + 1} / {pages}</span>
          <Button variant='outline' size='icon' aria-label='下一页' disabled={current + 1 >= pages} onClick={() => set_page(current + 1)}><ChevronRight /></Button>
        </div>
      </>}
    </div>
    {modal?.kind === 'import' && <ImportDialog {...dialog} />}
    {modal?.kind === 'policy' && <PolicyDialog {...dialog} pool={pool} />}
    {modal?.kind === 'edit' && target && <EditDialog {...dialog} node={target} />}
    {modal?.kind === 'bind' && target && <BindDialog {...dialog} node={target} pool={pool} />}
    {!!deleting.length && <Confirm title='删除代理' close={() => set_deleting([])} accept={() => run('delete', deleting)}>
      {deleting.length === 1 ? `删除 ${deleting[0].address}？` : `删除选中的 ${deleting.length} 个代理？`}
    </Confirm>}
  </>
}
