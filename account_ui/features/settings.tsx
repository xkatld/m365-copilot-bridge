import { useState } from 'react'
import { Copy, FileText, KeyRound, Link2, LogOut, Server, SlidersHorizontal, UserRound } from 'lucide-react'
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
type SettingsData = { settings: Values; restartRequiredFields: string[] }

function validate(key: string, values: Values) {
  const limits = LIMITS[key]
  if (!limits) return ''
  const [min, max] = limits
  const value = Number(values[key])
  if (!Number.isSafeInteger(value) || value < min || (max && value > max)) {
    return max ? `请输入 ${min} 至 ${max} 之间的整数` : `请输入不小于 ${min} 的整数`
  }
  if (key === 'maxOutputTokens' && value >= Number(values.contextWindow)) return '最大输出必须小于上下文窗口'
  return ''
}

function Endpoint() {
  const address = location.origin + '/v1'
  async function copy() {
    try {
      await navigator.clipboard.writeText(address)
      note('接口地址已复制', 'success')
    } catch {
      const input = document.querySelector<HTMLInputElement>('#endpoint')!
      input.select()
      let copied = false
      try { copied = document.execCommand('copy') } catch { copied = false }
      if (copied) note('接口地址已复制', 'success')
      else note('地址已选中，请手动复制')
    }
  }
  return <div className='field'>
    <label htmlFor='endpoint'>OpenAI / Anthropic 兼容地址</label>
    <div className='flex gap-2'>
      <Input id='endpoint' readOnly value={address} className='bg-muted/40' />
      <Button variant='outline' onClick={copy}><Copy />复制</Button>
    </div>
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

export function Settings() {
  const resource = use_resource<SettingsData>('/api/admin/settings')
  const [active, set_active] = useState(CATEGORIES[0].title)
  const [saved, set_saved] = useState<Values>()
  const [drafts, set_drafts] = useState<Record<string, Values>>({})
  const [saving, set_saving] = useState(false)
  const [error, set_error] = useState('')
  const baseline = saved || resource.data?.settings
  const fields = GROUPS[active] || {}
  const values = { ...baseline, ...drafts[active] }
  const invalid = Object.keys(fields).filter(key => validate(key, values))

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
      const body = { ...baseline }
      for (const key of Object.keys(fields)) body[key] = LIMITS[key] ? Number(values[key]) : values[key] ?? ''
      const result = await api<{ settings: Values }>('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) })
      set_saved(result.settings || body)
      cancel()
      note('设置已保存', 'success')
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
                const limits = LIMITS[key]
                const message = validate(key, values)
                const seconds = key.endsWith('Seconds')
                return <div className='field' key={key}>
                  <label htmlFor={key} className='actions'>{label}{resource.data?.restartRequiredFields?.includes(key) && <span className='text-xs font-normal text-muted-foreground'>重启生效</span>}</label>
                  {key === 'logLevel' ? <Choice options={LEVELS} value={String(values[key])} label={label} disabled={saving} change={next => update(key, next)} /> :
                    <div className='relative'>
                      <Input id={key} type={limits ? 'number' : 'text'} required={!!limits} min={limits?.[0]} max={key === 'maxOutputTokens' ? Number(values.contextWindow) - 1 : limits?.[1]}
                        aria-invalid={!!message} aria-describedby={message ? key + '_error' : undefined} className={seconds ? 'pr-10' : ''}
                        value={values[key] ?? ''} onChange={event => update(key, event.target.value)} />
                      {seconds && <span className='pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground'>秒</span>}
                    </div>}
                  {message && <p id={key + '_error'} className='error text-sm' role='alert'>{message}</p>}
                </div>
              })}
            </fieldset>
            {error && <p role='alert' className='error'>{error}</p>}
            <div className='actions'>
              <Button disabled={saving || !dirty(active)}>{saving ? '保存中…' : '保存更改'}</Button>
              <Button type='button' variant='outline' disabled={saving || !dirty(active)} onClick={cancel}>取消</Button>
            </div>
          </form>}
      </ContentSection>
    </div>
  </>
}
