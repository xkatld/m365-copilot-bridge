import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

type SidebarNavProps = {
  items: { title: string; icon: LucideIcon }[]
  active: string
  change: (title: string) => void
  dirty: (title: string) => boolean
  disabled: boolean
}

export function SidebarNav({ items, active, change, dirty, disabled }: SidebarNavProps) {
  function indicator(title: string) {
    return dirty(title) && <span aria-hidden='true' title='尚未保存' className='ml-auto size-1.5 rounded-full bg-amber-600' />
  }
  return (
    <>
      <div className='md:hidden'>
        <Select value={active} onValueChange={change} disabled={disabled}>
          <SelectTrigger aria-label='设置分类' className='w-full'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map(({ title, icon: Icon }) => (
              <SelectItem key={title} value={title} aria-description={dirty(title) ? '尚未保存' : undefined}>
                <div className='flex items-center gap-3'>
                  <Icon size={16} /><span>{title}</span>{indicator(title)}
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <nav aria-label='设置分类' className='hidden gap-1 md:flex md:flex-wrap lg:flex-col'>
        {items.map(({ title, icon: Icon }) => (
          <Button
            key={title}
            type='button'
            variant='ghost'
            aria-description={dirty(title) ? '尚未保存' : undefined}
            aria-current={title === active ? 'page' : undefined}
            disabled={disabled}
            onClick={() => change(title)}
            className='justify-start gap-3 text-muted-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground'
          >
            <Icon size={16} />{title}{indicator(title)}
          </Button>
        ))}
      </nav>
    </>
  )
}
