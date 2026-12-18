import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Network, Plus, RefreshCw, RotateCcw, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { UsersActionDialog } from '@/features/users/components/users_action_dialog'
import { UsersProvider, useUsers } from '@/features/users/components/users_provider'
import { UsersTable } from '@/features/users/components/users_table'
import { use_accounts } from '@/features/users/account_state'
import { Navigation } from '@/features/users/navigation'
import { type AccountList, matches, tokens } from '@/lib/accounts'

const HOST = document.getElementById('page-pool')!
const ROOT = createRoot(HOST)
const STYLE = document.createElement('style')
STYLE.textContent = ACCOUNT_CSS
const SEARCH = document.querySelector<HTMLInputElement>('#q')!
const STATUS: Record<string, string> = { test: '代理测试中…', batch: '批量检测中…', reset: '重置中…', refresh: '刷新令牌中…', delete: '删除中…' }

function Summary({ data }: { data: AccountList }) {
  const numbers = [
    ['在线账号', `${data.accounts.filter(user => user.status === 'online').length} / ${data.accounts.length}`],
    ['请求总数', data.totalRequestCount || 0],
    ['发送', tokens(data.totalTokenIn)], ['接收', tokens(data.totalTokenOut)],
    ['Token 合计', tokens((data.totalTokenIn || 0) + (data.totalTokenOut || 0))],
  ]
  return (
    <dl className='flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-muted-foreground'>
      {numbers.map(([name, value]) => <div key={name} className='flex items-center gap-2'>
        <dt>{name}</dt><dd className='font-medium text-foreground'>{value}</dd>
      </div>)}
    </dl>
  )
}

function Accounts({ add }: { add: number }) {
  const state = use_accounts()
  const { pending, health, probes, run, load } = state
  useEffect(() => {
    const refresh = () => { if (!pending) load() }
    HOST.addEventListener('refresh', refresh)
    return () => HOST.removeEventListener('refresh', refresh)
  }, [load, pending])
  useEffect(() => {
    document.getElementById('serviceStatus')!.textContent = '服务' + health
  }, [health])
  return (
    <UsersProvider busy={!!pending} probes={probes} run={run}>
      <SidebarProvider>
        <Navigation health={health} />
        <AccountListView state={state} add={add} />
      </SidebarProvider>
    </UsersProvider>
  )
}

function AccountListView({ state, add }: { state: ReturnType<typeof use_accounts>; add: number }) {
  const { data, pending, updated, summary, error, load, run } = state
  const { busy, open, currentRow, setOpen, setCurrentRow } = useUsers()
  const [query, set_query] = useState(SEARCH.value)
  useEffect(() => {
    if (add) setOpen('add')
  }, [add, setOpen])
  const rows = data?.accounts || []
  const filtered = query ? rows.filter(user => matches(user, query)) : rows
  const feedback = STATUS[pending] || summary
  return (
    <main className='mx-auto flex min-w-0 max-w-[1480px] flex-1 flex-col gap-6 px-4 py-5 tabular-nums md:p-8 lg:px-10'>
      <div className='space-y-3'>
        <div className='flex items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            <SidebarTrigger className='-ml-1 md:hidden' />
            <h1 className='text-2xl font-bold tracking-tight'>账号列表</h1>
          </div>
          <Button onClick={() => showPage('add')}><Plus />添加账号</Button>
        </div>
        {data && <Summary data={data} />}
      </div>
      <div className='flex min-w-0 flex-col gap-4'>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='relative mr-auto w-full sm:w-64'>
            <Search className='absolute top-2.5 left-3 size-4 text-muted-foreground' />
            <Input className='pl-9' type='search' aria-label='搜索账号或邮箱' placeholder='搜索账号或邮箱' value={query}
              onChange={event => { SEARCH.value = event.target.value; set_query(event.target.value) }} />
          </div>
          <Button variant='outline' disabled={busy || !rows.length} onClick={() => run('batch')}><Network />检测全部代理</Button>
          <Button variant='outline' disabled={busy || !data} onClick={() => run('reset')}><RotateCcw />重置统计</Button>
          <Button variant='outline' disabled={busy} onClick={load} title='刷新' aria-label='刷新'>
            <RefreshCw className={pending === 'load' ? 'animate-spin' : ''} />
            <span className='hidden sm:inline'>刷新</span>
          </Button>
        </div>
        {feedback && data && <p role='status' className='text-sm text-muted-foreground'>{feedback}</p>}
        {error ? <div role='alert' className='grid justify-items-center gap-4 rounded-md border p-8 text-center'>
          <p className='break-all text-destructive'>加载失败：{error}</p>
          <Button variant='outline' onClick={load}>重试</Button>
        </div> : <UsersTable data={filtered} empty={!data ? '加载中…' : rows.length ? '没有匹配的账号' : '暂无账号'} />}
        {updated && <div role='status' className='text-right text-xs text-muted-foreground'>
          {pending === 'load' ? '刷新中…' : `更新于 ${updated}`}
        </div>}
      </div>
      {open && <UsersActionDialog open currentRow={open === 'edit' ? currentRow || undefined : undefined}
        saved={load} onOpenChange={next => {
          if (next) return
          sessionStorage.setItem('m365.currentPage', 'pool')
          setOpen(null)
          setCurrentRow(null)
        }} />}
    </main>
  )
}

let add_request = 0
const account_ui = {
  show(page: string) {
    if (page !== 'pool' && page !== 'add') {
      ROOT.render(null)
      STYLE.remove()
      return
    }
    if (!STYLE.isConnected) document.head.append(STYLE)
    ROOT.render(<Accounts add={page === 'add' ? ++add_request : 0} />)
  },
  refresh() {
    if (HOST.hidden) showPage('pool')
    else HOST.dispatchEvent(new Event('refresh'))
  },
}
Object.assign(window, { account_ui })
