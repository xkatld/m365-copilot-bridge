import { useEffect } from 'react'
import { Confirm, LoadState } from '@/components/common'
import { Network, Plus, RefreshCw, RotateCcw, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/page_header'
import { UsersActionDialog } from '@/features/users/components/users_action_dialog'
import { UsersProvider, useUsers } from '@/features/users/components/users_provider'
import { UsersTable } from '@/features/users/components/users_table'
import { use_accounts } from '@/features/users/account_state'
import { type AccountList, matches, tokens } from '@/lib/accounts'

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

type AccountProps = { add: boolean; navigate: (page: string) => void; query: string; set_query: (next: string) => void }

export function Accounts(props: AccountProps) {
  const state = use_accounts()
  return <UsersProvider busy={!!state.pending} probes={state.probes} run={state.run}>
    <AccountListView state={state} {...props} />
  </UsersProvider>
}

function AccountListView({ state, add, navigate, query, set_query }: AccountProps & { state: ReturnType<typeof use_accounts> }) {
  const { data, pending, updated, summary, error, load, run } = state
  const { busy, open, currentRow, setOpen, setCurrentRow } = useUsers()
  useEffect(() => {
    if (add) setOpen('add')
  }, [add, setOpen])
  const rows = data?.accounts || []
  const filtered = query ? rows.filter(user => matches(user, query)) : rows
  const feedback = STATUS[pending] || summary
  return (
    <>
      <div className='space-y-3'>
        <PageHeader title='账号列表'>
          <Button onClick={() => navigate('add')}><Plus />添加账号</Button>
        </PageHeader>
        {data && <Summary data={data} />}
      </div>
      <div className='flex min-w-0 flex-col gap-4'>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='relative mr-auto w-full sm:w-64'>
            <Search className='absolute top-2.5 left-3 size-4 text-muted-foreground' />
            <Input className='pl-9' type='search' aria-label='搜索账号或邮箱' placeholder='搜索账号或邮箱' value={query}
              onChange={event => set_query(event.target.value)} />
          </div>
          <Button variant='outline' disabled={busy || !rows.length} onClick={() => run('batch')}><Network />检测全部代理</Button>
          <Button variant='outline' disabled={busy || !data} onClick={() => run('reset')}><RotateCcw />重置统计</Button>
          <Button variant='outline' disabled={busy} onClick={load} title='刷新' aria-label='刷新'>
            <RefreshCw className={pending === 'load' ? 'animate-spin' : ''} />
            <span className='hidden sm:inline'>刷新</span>
          </Button>
        </div>
        {feedback && data && <p role='status' className='text-sm text-muted-foreground'>{feedback}</p>}
        {error || !data ? <LoadState error={error} reload={load} /> : <UsersTable data={filtered} empty={rows.length ? '没有匹配的账号' : '暂无账号'} />}
        {updated && <div role='status' className='text-right text-xs text-muted-foreground'>
          {pending === 'load' ? '刷新中…' : `更新于 ${updated}`}
        </div>}
      </div>
      {open && <UsersActionDialog open currentRow={open === 'edit' ? currentRow || undefined : undefined}
        saved={load} onOpenChange={next => {
          if (next) return
          if (add) navigate('pool')
          setOpen(null)
          setCurrentRow(null)
        }} />}
      {state.confirmation && <Confirm title={state.confirmation.title} close={state.dismiss} accept={state.confirmation.accept} danger={state.confirmation.title !== '刷新令牌'}>{state.confirmation.detail}</Confirm>}
    </>
  )
}
