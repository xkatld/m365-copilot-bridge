import { Separator } from '@/components/ui/separator'

type ContentSectionProps = {
  title: string
  children: React.JSX.Element
}

export function ContentSection({ title, children }: ContentSectionProps) {
  return (
    <section aria-label={title} className='flex min-w-0 flex-1 flex-col lg:max-w-xl'>
      <div className='hidden flex-none md:block'>
        <h2 className='text-lg font-medium'>{title}</h2>
        <Separator className='my-4' />
      </div>
      {children}
    </section>
  )
}
