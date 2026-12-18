import { Brand } from '@/components/common'
import { KeyRound, Logs, Network, Settings, Users } from 'lucide-react'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar,
} from '@/components/ui/sidebar'

const GROUPS = [
  { title: '主菜单', items: [
    { page: 'pool', label: '账号池', icon: Users },
    { page: 'proxies', label: '代理池', icon: Network },
    { page: 'keys', label: '访问配置', icon: KeyRound },
    { page: 'logs', label: '运行日志', icon: Logs },
  ] },
  { title: '系统', items: [{ page: 'settings', label: '设置', icon: Settings }] },
]

export function Navigation({ health, active, navigate }: { health: string; active: string; navigate: (page: string) => void }) {
  const { setOpenMobile } = useSidebar()
  return (
    <Sidebar>
      <SidebarHeader className='flex-row items-center gap-3 px-5 py-6'>
        <Brand />
      </SidebarHeader>
      <SidebarContent>
        {GROUPS.map(group => <SidebarGroup key={group.title} className='px-3'>
          <SidebarGroupLabel>{group.title}</SidebarGroupLabel>
          <SidebarMenu>
            {group.items.map(({ page, label, icon: Icon }) => <SidebarMenuItem key={page}>
              <SidebarMenuButton className='h-9 gap-3 px-3' isActive={page === active} onClick={() => {
                setOpenMobile(false)
                navigate(page)
              }}><Icon />{label}</SidebarMenuButton>
            </SidebarMenuItem>)}
          </SidebarMenu>
        </SidebarGroup>)}
      </SidebarContent>
      <SidebarFooter className='flex-row items-center gap-2 border-t px-6 py-4 text-xs text-muted-foreground'>
        <span className={`size-2 rounded-full ${health === '正常' ? 'bg-emerald-500' : 'bg-zinc-400'}`} />服务{health}
      </SidebarFooter>
    </Sidebar>
  )
}
