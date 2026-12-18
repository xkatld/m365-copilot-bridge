import type { ReactNode } from 'react'
import { SidebarTrigger } from './ui/sidebar'

export function PageHeader({ title, children, standalone }: { title: string; children?: ReactNode; standalone?: boolean }) {
  return <header className='flex flex-wrap items-center justify-between gap-3'>
    <div className='flex items-center gap-2'>
      {!standalone && <SidebarTrigger className='-ml-1 md:hidden' />}
      <h1>{title}</h1>
    </div>
    {children}
  </header>
}
