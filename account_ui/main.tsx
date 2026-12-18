import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LoadState, Notice } from '@/components/common'
import { SidebarProvider } from '@/components/ui/sidebar'
import { Navigation } from '@/features/users/navigation'
import { Accounts } from '@/features/users/accounts'
import { Keys } from '@/features/keys'
import { Proxies } from '@/features/proxies'
import { Logs } from '@/features/logs'
import { Settings } from '@/features/settings'
import { type Session, use_resource } from '@/lib/http'

const PAGE_KEY = 'm365.currentPage'
const PAGES = ['pool', 'add', 'proxies', 'keys', 'logs', 'settings']

function Console() {
  const [page, set_page] = useState(() => {
    const name = sessionStorage.getItem(PAGE_KEY) || 'pool'
    return PAGES.includes(name) ? name : 'pool'
  })
  const [query, set_query] = useState('')
  const health = use_resource<object>('/api/health')
  const status = health.error ? '待验证' : health.data ? '正常' : '检查中'
  function navigate(next: string) {
    sessionStorage.setItem(PAGE_KEY, next)
    set_page(next)
    if (next !== 'add' && page !== 'add') window.scrollTo(0, 0)
    if (next === 'pool' && page !== 'add') health.reload()
  }
  return <SidebarProvider>
    <Navigation active={page === 'add' ? 'pool' : page} navigate={navigate} health={status} />
    <main className='page'>
      {(page === 'pool' || page === 'add') && <Accounts add={page === 'add'} navigate={navigate} query={query} set_query={set_query} />}
      {page === 'proxies' && <Proxies />}
      {page === 'keys' && <Keys />}
      {page === 'logs' && <Logs />}
      {page === 'settings' && <Settings />}
    </main>
    <Notice />
  </SidebarProvider>
}

function App() {
  const session = use_resource<Session>('/api/admin/session')
  const ready = session.data?.authenticated && !session.data.must_change_password
  useEffect(() => { if (session.data && !ready) location.replace('/') }, [session.data, ready])
  return ready ? <Console /> : <div className='mx-auto max-w-sm px-4 pt-24'><LoadState {...session} /></div>
}

createRoot(document.getElementById('app')!).render(<App />)
