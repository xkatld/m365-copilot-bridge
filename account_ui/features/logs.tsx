import { useState } from 'react'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { Choice, LoadState } from '@/components/common'
import { PageHeader } from '@/components/page_header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { use_resource } from '@/lib/http'

type LogRecord = {
  id: string; at: string; method: string; path: string; level: string; durationMs: number; status: number
  inputTokens: number | null; outputTokens: number | null; cacheHit: boolean | null
  client: unknown; upstream: unknown; gateway: unknown
}
const LEVELS: Record<string,string> = { all: '全部等级', error: '错误', warn: '警告', info: '信息' }
const COLORS: Record<string,string> = { error: 'border-rose-200 bg-rose-50 text-rose-800', warn: 'border-amber-200 bg-amber-50 text-amber-800', info: 'bg-muted text-zinc-700' }
const SECTIONS = { client: '客户端请求', upstream: '上游响应', gateway: '网关响应' } as const

function LogDetail({ record, back }: { record: LogRecord; back: () => void }) {
  return <>
    <div className='actions'><Button variant='outline' onClick={back}><ArrowLeft />返回列表</Button><code className='break-all'>{record.id}</code><Badge variant='outline'>{record.status}</Badge></div>
    {(Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]).map(key => <section className='field' key={key}>
      <h2>{SECTIONS[key]}</h2>
      <pre className='max-h-[30rem] overflow-auto rounded-md border bg-muted/40 p-4 text-[13px] break-all whitespace-pre-wrap'>{JSON.stringify(record[key] ?? null, null, 2)}</pre>
    </section>)}
  </>
}

export function Logs({ debug = false }: { debug?: boolean }) {
  const [level, set_level] = useState('all')
  const [current, set_current] = useState<LogRecord>()
  const resource = use_resource<{ records: LogRecord[] | null }>('/api/admin/debug/logs', debug ? 5000 : 0)
  const records = resource.data?.records || []
  const rows = records.filter(record => level === 'all' || level === record.level)
  const titles = debug ? ['时间','请求','状态','耗时','输入','输出','缓存','编号'] : ['等级','时间','请求','状态','耗时','编号']
  const total = (key: 'inputTokens' | 'outputTokens') => records.reduce((sum, row) => sum + (row[key] || 0), 0)
  return <>
    <PageHeader title={current ? '日志详情' : debug ? '调试日志' : '运行日志'} standalone={debug}>
      {!current && !debug && <Button variant='outline' disabled={resource.busy} onClick={resource.reload}><RefreshCw className={resource.busy ? 'animate-spin' : ''} />刷新日志</Button>}
    </PageHeader>
    {current ? <LogDetail record={current} back={() => set_current(undefined)} /> : <>
      {debug ? <div className='actions gap-x-6 text-muted-foreground'>
        <span>请求数 {records.length}</span><span>输入 {total('inputTokens')}</span><span>输出 {total('outputTokens')}</span><span>缓存命中 {records.filter(row => row.cacheHit).length}</span>
      </div> : <div className='actions justify-between'>
        <div className='w-36'><Choice label='日志等级' options={LEVELS} value={level} change={set_level} /></div>
        <span className='text-sm text-muted-foreground'>{rows.length} / {records.length} 条记录</span>
      </div>}
      {!resource.data || resource.error ? <LoadState {...resource} /> : <div className='frame'>
        <Table aria-label='日志列表'>
          <TableHeader><TableRow>{titles.map(title => <TableHead key={title}>{title}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{rows.length ? rows.map(record => <TableRow key={record.id} className='cursor-pointer' onClick={() => set_current(record)}>
            {!debug && <TableCell><Badge variant='outline' className={COLORS[record.level]}>{LEVELS[record.level] || record.level}</Badge></TableCell>}
            <TableCell>{new Date(record.at).toLocaleString('zh-CN')}</TableCell>
            <TableCell><button className='block max-w-80 truncate rounded text-left font-mono text-[13px]' title={record.path}>{record.method} {record.path}</button></TableCell>
            <TableCell className={record.status >= 400 ? 'text-destructive' : 'text-emerald-800'}>{record.status}</TableCell>
            <TableCell>{record.durationMs} ms</TableCell>
            {debug && <><TableCell>{record.inputTokens ?? '—'}</TableCell><TableCell>{record.outputTokens ?? '—'}</TableCell><TableCell>{record.cacheHit ? '命中' : '—'}</TableCell></>}
            <TableCell><code className='text-xs text-muted-foreground'>{record.id}</code></TableCell>
          </TableRow>) : <TableRow><TableCell colSpan={titles.length} className='text-center text-muted-foreground'>暂无日志记录</TableCell></TableRow>}</TableBody>
        </Table>
      </div>}
    </>}
  </>
}
