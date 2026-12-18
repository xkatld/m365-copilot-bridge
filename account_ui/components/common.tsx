import { type ReactNode, useEffect, useState } from 'react'
import { PanelsTopLeft, RefreshCw } from 'lucide-react'
import { Button } from './ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './ui/alert_dialog'

export function Brand() {
  return <div className='flex items-center gap-3'>
    <span className='grid size-8 place-items-center rounded-lg bg-primary text-white'><PanelsTopLeft size={18} /></span>
    <strong className='text-base font-semibold tracking-tight text-foreground'>Copilot Bridge</strong>
  </div>
}

export function LoadState({ error, reload }: { error: string; reload: () => void }) {
  return <div className='grid min-h-28 place-content-center justify-items-center gap-4 rounded-md border px-4 text-center text-muted-foreground' role='status'>
    {error ? <><span className='error'>{error}</span><Button variant='outline' onClick={reload}><RefreshCw />重试</Button></> : '加载中…'}
  </div>
}

export function Choice({ label, value, change, options, disabled }: {
  label: string; value: string; change: (next: string) => void; options: Record<string,string>; disabled?: boolean
}) {
  return <Select value={value} onValueChange={change} disabled={disabled}>
    <SelectTrigger aria-label={label} className='w-full'><SelectValue /></SelectTrigger>
    <SelectContent>{Object.entries(options).map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}</SelectContent>
  </Select>
}

export function note(message: string, kind = 'error') {
  window.dispatchEvent(new CustomEvent('notice', { detail: { message, kind } }))
}

export function Notice() {
  const [info, set_info] = useState<{ message: string; kind: string }>()
  useEffect(() => {
    let timer: number
    function receive(event: Event) {
      set_info((event as CustomEvent).detail)
      clearTimeout(timer)
      timer = window.setTimeout(() => set_info(undefined), 3500)
    }
    window.addEventListener('notice', receive)
    return () => { window.removeEventListener('notice', receive); clearTimeout(timer) }
  }, [])
  if (!info) return null
  return <div role='status' className={`fixed right-4 bottom-4 z-[80] max-w-[min(26rem,90vw)] rounded-lg border bg-white px-4 py-3 break-all shadow-sm ${info.kind === 'success' ? 'text-emerald-800' : 'text-destructive'}`}>{info.message}</div>
}

export function Confirm({ title, children, close, accept, danger = true }: {
  title: string; children: ReactNode; close: () => void; accept: () => void; danger?: boolean
}) {
  return <AlertDialog open onOpenChange={open => { if (!open) close() }}>
    <AlertDialogContent className='sm:max-w-md'>
      <AlertDialogHeader className='text-start'><AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription className='break-all'>{children}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter className='flex-row justify-end'>
        <AlertDialogCancel>取消</AlertDialogCancel>
        <AlertDialogAction className={danger ? 'bg-destructive hover:bg-destructive/90' : ''} onClick={accept}>确认{title}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}
