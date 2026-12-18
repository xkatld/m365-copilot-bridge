import { copy } from '@/lib/clipboard'
import { useState } from 'react'
import { Copy, RotateCcw, FileText, KeyRound, Link2, LogOut, Server, SlidersHorizontal, UserRound } from 'lucide-react'
import { Choice, Confirm, LoadState, note } from '@/components/common'
import { ContentSection } from '@/components/content_section'
import { SidebarNav } from '@/components/sidebar_nav'
import { Separator } from '@/components/ui/separator'
import { PageHeader } from '@/components/page_header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, post, use_resource } from '@/lib/http'

const LEVELS = { silent: '静默', error: '错误', warn: '警告', info: '信息', debug: '调试' }
const CATEGORIES = [
  { title: '运行参数', icon: SlidersHorizontal },
  { title: '接口配置', icon: Link2 },
  { title: '日志设置', icon: FileText },
  { title: '服务与存储', icon: Server },
  { title: '授权设置', icon: KeyRound },
  { title: '会话管理', icon: UserRound },
]
const GROUPS: Record<string, Record<string, string>> = {
  '运行参数': { maxToolCallsPerTurn: '每轮最大工具调用数', maxToolRounds: '最大工具轮次', contextWindow: '上下文窗口', maxOutputTokens: '最大输出 Token', chatTimeoutSeconds: '聊天超时', imageTimeoutSeconds: '图片超时' },
  '日志设置': { logLevel: '日志等级', debugLogPath: '调试日志路径' },
  '服务与存储': { listenAddress: '监听地址', configPath: '账号配置路径', tokenCachePath: '令牌缓存路径', sessionCachePath: '会话缓存路径' },
  '授权设置': { clientId: '客户端编号', authority: '授权地址', redirectUri: '回调地址', scope: '授权范围' },
}
const LIMITS: Record<string, [number, number?]> = {
  maxToolCallsPerTurn: [1, 64], maxToolRounds: [1, 512], contextWindow: [1024], maxOutputTokens: [1],
  chatTimeoutSeconds: [5, 3600], imageTimeoutSeconds: [5, 3600],
}
type Values = Record<string, string | number>
type SettingsData = {
  settings: Values
  restartRequiredFields: string[]
  defaults?: Values
  activeSettings?: Values
  sources?: Record<string, string>
  pendingRestartFields?: string[]
}
const SOURCES: Record<string, string> = { default: '系统默认', custom: '自定义', startup: '启动默认', locked: '启动指定 · 只读' }
const ENDPOINTS = [
  ['OpenAI / Anthropic 兼容地址', '/v1'],
  ['聊天接口', '/v1/chat/completions'],
  ['Responses 接口', '/v1/responses'],
  ['Messages 接口', '/v1/messages'],
  ['模型列表', '/v1/models'],
]

function validate_text(key: string, raw: string) {
  const value = raw.trim()
  if (!value) return '请填写配置值或恢复默认'
  if (key === 'authority' || key === 'redirectUri') {
    try {
      const url = new URL(value)
      const local = key === 'redirectUri' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return '请输入有效的安全地址'
      if (url.username || url.password || url.hash || (key === 'authority' && url.search)) return '地址格式不正确'
    } catch { return '请输入完整地址' }
  }
  if (key === 'clientId' && /\s/.test(value)) return '客户端编号不能包含空白字符'
  if (key.endsWith('Path') && /(?:\/|(?:^|\/)\.{1,2})$/.test(value)) return '路径必须包含文件名'
  if (key === 'listenAddress') {
    const match = /^(?:[^:\s/]*|\[[^\]]+\]):(\d+)$/.exec(value)
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535) return '请输入监听地址和有效端口'
  }
  return ''
}

function validate(key: string, values: Values) {
  const limits = LIMITS[key]
  if (!limits) return validate_text(key, String(values[key] ?? ''))
  const [min, max] = limits
  const value = Number(values[key])
  if (!Number.isSafeInteger(value) || value < min || (max && value > max)) {
    return max ? `请输入 ${min} 至 ${max} 之间的整数` : `请输入不小于 ${min} 的整数`
  }
  if (key === 'maxOutputTokens' && value >= Number(values.contextWindow)) return '最大输出必须小于上下文窗口'
  return ''
}

function Endpoint() {
  return <div className='grid gap-5'>
    {ENDPOINTS.map(([label, path]) => {
      const address = location.origin + path
      return <div className='field' key={path}>
        <label htmlFor={path}>{label}</label>
        <div className='flex min-w-0 gap-2'>
          <Input id={path} readOnly value={address} className='bg-muted/40' onFocus={event => event.target.select()} />
          <Button variant='outline' size='icon' aria-label={`复制${label}`} title='复制' onClick={() => copy(address, '接口地址已复制')}><Copy /></Button>
        </div>
      </div>
    })}
  </div>
}

function Session() {
  const [confirming, set_confirming] = useState(false)
  const [leaving, set_leaving] = useState(false)
  async function logout() {
    set_leaving(true)
    try { await post('/api/admin/logout'); location.replace('/') }
    catch (e) { set_leaving(false); note((e as Error).message) }
  }
  return <div className='actions justify-between'>
    <span>当前管理员会话</span>
    <Button variant='outline' disabled={leaving} onClick={() => set_confirming(true)}><LogOut />退出登录</Button>
    {confirming && <Confirm title='退出登录' danger={false} close={() => set_confirming(false)} accept={logout}>结束当前管理员会话？</Confirm>}
  </div>
}

type InputProps = {
  name: string; label: string; values: Values; locked: boolean; saving: boolean; invalid: boolean
  update: (key: string, value: string) => void
}

function SettingInput({ name, label, values, locked, saving, invalid, update }: InputProps) {
  const value = String(values[name] ?? '')
  const change = (next: string) => update(name, next)
  if (name === 'logLevel') return <Choice options={LEVELS} value={value} label={label} disabled={saving || locked} change={change} />
  const props = { id: name, readOnly: locked, value, 'aria-invalid': invalid, 'aria-describedby': invalid ? name + '_error' : undefined }
  if (name === 'scope') return <textarea {...props} rows={4} spellCheck={false} className='w-full resize-y rounded-md border border-input px-3 py-2 text-sm break-all outline-none read-only:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 aria-invalid:border-destructive' onChange={event => change(event.target.value)} />
  const limits = LIMITS[name]
  const seconds = name.endsWith('Seconds')
  return <div className='relative'>
    <Input {...props} type={limits ? 'number' : 'text'} required={!!limits} min={limits?.[0]} max={name === 'maxOutputTokens' ? Number(values.contextWindow) - 1 : limits?.[1]}
      className={locked ? 'bg-muted/50' : seconds ? 'pr-10' : ''} onChange={event => change(event.target.value)} />
    {seconds && <span className='pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground'>秒</span>}
  </div>
}

export function Settings() {
  const resource = use_resource<SettingsData>('/api/admin/settings')
  const [active, set_active] = useState(CATEGORIES[0].title)
  const [saved, set_saved] = useState<SettingsData>()
  const [drafts, set_drafts] = useState<Record<string, Values>>({})
  const [saving, set_saving] = useState(false)
  const [error, set_error] = useState('')
  const data = saved || resource.data
  const baseline = data?.settings
  const fields = GROUPS[active] || {}
  const values = { ...baseline, ...drafts[active] }
  const invalid = Object.keys(fields).filter(key => changed(key) && validate(key, values))
  if (changed('contextWindow') && !changed('maxOutputTokens') && validate('maxOutputTokens', values)) invalid.push('maxOutputTokens')
  const resettable = Object.keys(fields).filter(key => data?.defaults?.[key] !== undefined && data.sources?.[key] !== 'locked' && String(values[key]) !== String(data.defaults[key]))

  function changed(key: string) {
    return String(values[key] ?? '') !== String(baseline?.[key] ?? '')
  }
  function reset(keys: string[]) {
    const defaults = data?.defaults
    if (!defaults) return
    const patch = Object.fromEntries(keys.map(key => [key, defaults[key]]))
    set_error('')
    set_drafts(previous => ({ ...previous, [active]: { ...previous[active], ...patch } }))
  }

  function dirty(title: string) {
    return Object.entries(drafts[title] || {}).some(([key, value]) => String(value) !== String(baseline?.[key] ?? ''))
  }
  function update(key: string, value: string) {
    set_error('')
    set_drafts(previous => ({ ...previous, [active]: { ...previous[active], [key]: value } }))
  }
  function cancel() {
    set_error('')
    set_drafts(previous => ({ ...previous, [active]: {} }))
  }
  async function save() {
    if (saving || !dirty(active) || !baseline) return
    if (invalid.length) {
      document.getElementById(invalid[0])?.focus()
      return
    }
    set_error('')
    set_saving(true)
    try {
      const partial = !!data.defaults
      const body: Values = partial ? {} : { ...baseline }
      for (const key of Object.keys(fields).filter(changed)) {
        body[key] = LIMITS[key] ? Number(values[key]) : String(values[key]).trim()
      }
      const result = await api<SettingsData>('/api/admin/settings', { method: partial ? 'PATCH' : 'PUT', body: JSON.stringify(body) })
      set_saved({ ...data, ...result })
      cancel()
      note(result.pendingRestartFields?.some(key => key in body) ? '已保存，重启后生效' : '设置已保存', 'success')
    } catch (e) { set_error((e as Error).message) }
    finally { set_saving(false) }
  }
  return <>
    <PageHeader title='系统设置' />
    <Separator />
    <div className='flex min-w-0 flex-col gap-5 lg:flex-row lg:gap-12'>
      <aside className='lg:w-48 lg:shrink-0'>
        <SidebarNav items={CATEGORIES} active={active} dirty={dirty} disabled={saving} change={title => { set_active(title); set_error('') }} />
      </aside>
      <ContentSection title={active}>
        {active === '接口配置' ? <Endpoint /> : active === '会话管理' ? <Session /> : !baseline || resource.error ? <LoadState {...resource} /> :
          <form key={active} className='space-y-6' noValidate onSubmit={event => { event.preventDefault(); save() }}>
            <fieldset className={active === '运行参数' ? 'grid min-w-0 gap-5 sm:grid-cols-2' : 'grid min-w-0 gap-5'} disabled={saving}>
              {Object.entries(fields).map(([key, label]) => {
                const source = data.sources?.[key]
                const locked = source === 'locked'
                const pending = data.pendingRestartFields?.includes(key)
                const restart = !locked && data.restartRequiredFields?.includes(key)
                const message = invalid.includes(key) ? validate(key, values) : ''
                return <div className='field' key={key}>
                  <div className='flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1'>
                    <label htmlFor={key}>{label}</label>
                    {source && <span className='text-xs text-muted-foreground'>{SOURCES[source]}</span>}
                    {restart && <span className={pending ? 'text-xs text-amber-800' : 'text-xs text-muted-foreground'}>{pending ? '等待重启' : '重启生效'}</span>}
                    {resettable.includes(key) && <Button type='button' variant='ghost' size='icon' className='ml-auto size-6 text-muted-foreground' aria-label={`恢复${label}默认值`} title='恢复默认' onClick={() => reset([key])}><RotateCcw className='size-3.5' /></Button>}
                  </div>
                  <SettingInput name={key} label={label} values={values} locked={locked} saving={saving} invalid={!!message} update={update} />
                  {pending && <p className='text-xs break-all text-muted-foreground'>当前生效：{data.activeSettings?.[key]}</p>}
                  {message && <p id={key + '_error'} className='error text-sm' role='alert'>{message}</p>}
                </div>
              })}
            </fieldset>
            {error && <p role='alert' className='error'>{error}</p>}
            {Object.keys(fields).some(key => data.sources?.[key] !== 'locked') && <div className='actions'>
              <Button disabled={saving || !dirty(active)}>{saving ? '保存中…' : '保存更改'}</Button>
              <Button type='button' variant='outline' disabled={saving || !dirty(active)} onClick={cancel}>取消</Button>
              {data.defaults && <Button type='button' variant='ghost' className='ml-auto px-2' disabled={saving || !resettable.length} onClick={() => reset(resettable)}>恢复本组默认</Button>}
            </div>}
          </form>}
      </ContentSection>
    </div>
  </>
}
