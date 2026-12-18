import { type ColumnDef } from '@tanstack/react-table'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { type User, health_text, proxy_label, result_text, tokens } from '@/lib/accounts'
import { DataTableRowActions } from './data_table_row_actions'
import { useUsers } from './users_provider'

function ProxyCell({ user }: { user: User }) {
  const result = useUsers().probes.get(user.id)
  const label = proxy_label(user.proxy)
  return (
    <div className='max-w-44 truncate' title={label}>
      {label}
      {result && <div title={result_text(result)} className={cn('truncate text-xs', result.ok ? 'text-emerald-700' : 'text-destructive')}>
        {result_text(result)}
      </div>}
    </div>
  )
}

const COLORS = {
  online: 'bg-emerald-50 text-emerald-800 border-emerald-200/70',
  offline: 'bg-muted text-muted-foreground',
  failed: 'bg-rose-50 text-rose-800 border-rose-200/70',
  cooling: 'bg-amber-50 text-amber-800 border-amber-200/70',
}

export const usersColumns: ColumnDef<User>[] = [
  {
    id: 'account', header: '账号',
    cell: ({ row: { original: user } }) => (
      <div className='max-w-60 truncate font-medium' title={user.displayName || user.id}>
        {user.displayName || user.email || user.id}
        {user.displayName && user.email && <div className='truncate text-xs font-normal text-muted-foreground' title={user.email}>{user.email}</div>}
      </div>
    ),
  },
  {
    accessorKey: 'status', header: '状态',
    cell: ({ row }) => {
      const online = row.original.status === 'online'
      return <Badge variant='outline' className={online ? COLORS.online : COLORS.offline}>
        <span className='size-1.5 rounded-full bg-current' />{online ? '在线' : '离线'}
      </Badge>
    },
  },
  { accessorKey: 'proxy', header: '代理', cell: ({ row }) => <ProxyCell user={row.original} /> },
  {
    accessorKey: 'health', header: '限流状态',
    cell: ({ row }) => {
      const health = row.original.health
      const badgeColor = health?.authFail ? COLORS.failed : health?.rateLimited ? COLORS.cooling : ''
      return <Badge variant='outline' className={badgeColor}>{health_text(health)}</Badge>
    },
  },
  { accessorKey: 'requestCount', header: '请求数', cell: ({ row }) => row.original.requestCount || 0 },
  {
    id: 'tokens', header: 'Token 发送 / 接收',
    cell: ({ row }) => <>{tokens(row.original.tokenIn)} <span className='px-1 text-zinc-400'>/</span> {tokens(row.original.tokenOut)}</>,
  },
  {
    id: 'actions', header: '操作',
    cell: DataTableRowActions,
  },
]
