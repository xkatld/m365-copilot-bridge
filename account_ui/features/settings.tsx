import { useState } from 'react'
import { LogOut, Save } from 'lucide-react'
import { Choice, Confirm, LoadState, note } from '@/components/common'
import { PageHeader } from '@/components/page_header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, post, use_resource } from '@/lib/http'

const LEVELS = { silent: '静默', error: '错误', warn: '警告', info: '信息', debug: '调试' }
const GROUPS: Record<string, Record<string, string>> = {
  '运行参数': { maxToolCallsPerTurn: '每轮最大工具调用数', maxToolRounds: '最大工具轮次', contextWindow: '上下文窗口', maxOutputTokens: '最大输出 Token', chatTimeoutSeconds: '聊天超时秒数', imageTimeoutSeconds: '图片超时秒数' },
  '日志': { logLevel: '日志等级', debugLogPath: '调试日志路径' },
  '服务与存储': { listenAddress: '监听地址', configPath: '账号配置路径', tokenCachePath: '令牌缓存路径', sessionCachePath: '会话缓存路径' },
  '授权': { clientId: '客户端编号', authority: '授权地址', redirectUri: '回调地址', scope: '授权范围' },
}
const LIMITS: Record<string, [number, number?]> = {
  maxToolCallsPerTurn: [1, 64], maxToolRounds: [1, 512], contextWindow: [1024], maxOutputTokens: [1],
  chatTimeoutSeconds: [5, 3600], imageTimeoutSeconds: [5, 3600],
}
type Values = Record<string, string | number>
type SettingsData = { settings: Values; restartRequiredFields: string[] }

function SettingsForm({ settings, restartRequiredFields }: SettingsData) {
  const [values, set_values] = useState(settings)
  const [saving, set_saving] = useState(false)
  const [error, set_error] = useState('')
  function update(key: string, value: string) {
    set_values(previous => ({ ...previous, [key]: value }))
  }
  async function save() {
    if (saving) return
    set_error('')
    set_saving(true)
    try {
      const body: Values = {}
      for (const group of Object.values(GROUPS)) {
        for (const key of Object.keys(group)) body[key] = LIMITS[key] ? Number(values[key]) : values[key] ?? ''
      }
      const result = await api<{ settings: Values }>('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) })
      set_values(result.settings || body)
      note('设置已保存', 'success')
    } catch (e) { set_error((e as Error).message) }
    finally { set_saving(false) }
  }
  return <form id='settings_form' className='flex flex-col gap-6' onSubmit={event => { event.preventDefault(); save() }}>
    <PageHeader title='系统设置'><Button disabled={saving}><Save />{saving ? '保存中…' : '保存设置'}</Button></PageHeader>
    {error && <p role='alert' className='error'>{error}</p>}
    <section className='grid gap-4 sm:grid-cols-2'>
      {['OpenAI', 'Anthropic'].map(name => <label key={name} className='field'>{name} 兼容地址<Input readOnly className='bg-muted/40' value={location.origin + '/v1'} /></label>)}
    </section>
    {Object.entries(GROUPS).map(([title, fields]) => <fieldset key={title} className='min-w-0 space-y-4 border-t pt-5' disabled={saving}>
      <h2>{title}</h2>
      <div className='grid gap-x-6 gap-y-4 sm:grid-cols-2'>
        {Object.entries(fields).map(([key, label]) => {
          const limits = LIMITS[key]
          const max = key === 'maxOutputTokens' ? Number(values.contextWindow) - 1 : limits?.[1]
          return <div className='field' key={key}>
            <label htmlFor={key} className='actions'>{label}{restartRequiredFields?.includes(key) && <span className='text-xs font-normal text-muted-foreground'>重启生效</span>}</label>
            {key === 'logLevel' ? <Choice options={LEVELS} value={String(values[key])} label={label} disabled={saving} change={next => update(key, next)} />
              : <Input id={key} type={limits ? 'number' : 'text'} required={!!limits} min={limits?.[0]} max={max} value={values[key] ?? ''} onChange={event => update(key, event.target.value)} />}
          </div>
        })}
      </div>
    </fieldset>)}
  </form>
}

export function Settings() {
  const resource = use_resource<SettingsData>('/api/admin/settings')
  const [confirming, set_confirming] = useState(false)
  const [leaving, set_leaving] = useState(false)
  async function logout() {
    set_leaving(true)
    try { await post('/api/admin/logout'); location.replace('/') }
    catch (e) { set_leaving(false); note((e as Error).message) }
  }
  return <>
    {resource.data ? <SettingsForm {...resource.data} /> : <><PageHeader title='系统设置' /><LoadState {...resource} /></>}
    <section className='actions justify-between border-t pt-5'><h2>会话</h2>
      <Button variant='outline' disabled={leaving} onClick={() => set_confirming(true)}><LogOut />退出登录</Button>
    </section>
    {confirming && <Confirm title='退出登录' danger={false} close={() => set_confirming(false)} accept={logout}>结束当前管理员会话？</Confirm>}
  </>
}
