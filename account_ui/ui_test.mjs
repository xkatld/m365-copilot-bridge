import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const PAGES = Object.fromEntries(['index','login','debug'].map(key => [key, readFileSync(`node_modules/.preview/${key}.html`, 'utf8')]))
const PYTHON = `
import ast,json
from html import escape
from pathlib import Path
tree=ast.parse(Path('../pkce_auth_gateway.py').read_text())
tree.body=[node for node in tree.body if (isinstance(node,ast.Assign) and isinstance(node.targets[0],ast.Name) and node.targets[0].id in ('GATEWAY_HEAD','HTML_PAGE')) or (isinstance(node,ast.FunctionDef) and node.name=='success_page')]
scope={'escape':escape}
exec(compile(tree,'templates','exec'), scope)
account={'email':'user@example.com','appid':'example-app','aud':'example-resource'}
assert '&lt;img' in scope['success_page']({'email':'<img>'},'demo')
print(json.dumps({'gateway':scope['HTML_PAGE'],'success':scope['success_page'](account,'example/token.json')}))`
Object.assign(PAGES, JSON.parse(execFileSync('python3', ['-c', PYTHON], { encoding: 'utf8' })))
for (const [name, html] of Object.entries(PAGES)) {
  for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(script[1])
  if (name === 'login') assert.ok(!html.includes('/api/accounts') && !html.includes('/api/admin/keys'))
}
const FONT = readFileSync('node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2')
const ORIGIN = 'http://accounts.test'
const SETTINGS = {
  maxToolCallsPerTurn: 8, maxToolRounds: 16, contextWindow: 128000, maxOutputTokens: 8192,
  chatTimeoutSeconds: 120, imageTimeoutSeconds: 150, logLevel: 'info', debugLogPath: '/data/debug.jsonl',
  listenAddress: ':4141', configPath: '/data/accounts.json', tokenCachePath: '/data/tokens.json', sessionCachePath: '/data/sessions.json',
  clientId: 'example-client', authority: 'https://login.example.com', redirectUri: 'https://example.com/callback', scope: 'openid profile offline_access https://example.com/calendar.read https://example.com/chat.readwrite',
}
const NAMES = ['林知夏','周明远','沈青禾','顾言','宋雨桐','苏星河','陈一诺','陆云舟','徐清和','何景明']
const TIME = '2026-12-18T08:33:00Z'
const TOKEN = 'sample-only-not-a-real-key'
const browser = await chromium.launch({ executablePath: process.env.TMPDIR + '/chromium', headless: true })

async function run(name, width, height) {
  const directory = `../screenshots/configuration/${name}`
  mkdirSync(directory, { recursive: true })
  const context = await browser.newContext({ viewport: {width, height}, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const calls = [], errors = []
  const settings = { ...SETTINGS }
  const restart_fields = Object.keys(SETTINGS).slice(7)
  const locked = ['configPath','tokenCachePath','sessionCachePath']
  let session = { authenticated: false, must_change_password: false }
  let mode = '', completed = false, last_shot = '', count = 0
  const accounts = NAMES.map((displayName, i) => ({
    id:`user-${i}`, displayName, email:`member${String(i+1).padStart(2,'0')}@example.com`, proxy:i%3===1?'':`http://192.0.2.${i+10}:8080`,
    status:i===3 || i===8?'offline':'online', health:i===3?{authFail:true}:i===2?{rateLimited:true,cooldownUntil:new Date(Date.now()+90000).toISOString()}:{},
    requestCount:2100-i*173, tokenIn:851120-i*86000, tokenOut:212100-i*19503,
  }))
  const keys = ['运营后台','内部工具','编辑器','开发测试','归档服务'].map((label,i) => ({
    id:`example-${i}`, name:label, prefix:`demo-${i+1}0`, createdAt:TIME, lastUsedAt:i%2 ? null : TIME,
    expiresAt:i===2?'2021-01-01T00:00:00Z':i===1?'2099-01-01T00:00:00Z':null, revoked:i===4,
  }))
  const records = [200,200,429,200,500,200,200,200].map((status,i) => ({
    id:`example-0${i}`, at:new Date(Date.parse(TIME)-i*65700).toISOString(), method: i%3===1?'GET':'POST', path:['/v1/chat/completions','/v1/models','/v1/messages'][i%3],
    status, level:status===200?'info':status===429?'warn':'error', durationMs:181+i*91, inputTokens:140+i, outputTokens:45+i, cacheHit:i%3===1,
    client:{method:'POST',path:'/v1/chat/completions'},upstream:{status},gateway:{status,durationMs:181+i*91},
  }))
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',event=>{ if (['error','warning'].includes(event.type()) && !event.text().includes('Failed to load resource')) errors.push(event.text().slice(0,240)) })
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, method = req.method(), body = req.postDataJSON()
    const json = data => route.fulfill({json:data})
    const fail = (status, message) => route.fulfill({status,json:{error:{message}}})
    if (url.origin !== ORIGIN) { errors.push('意外外部请求'); return route.abort() }
    if (req.isNavigationRequest()) {
      const entry = path==='/' ? session.authenticated&&!session.must_change_password?'index':'login' : path.slice(1)
      if (PAGES[entry]) return route.fulfill({contentType:'text/html; charset=utf-8', body:PAGES[entry]})
    }
    if (path==='/font') return route.fulfill({contentType:'font/woff2',body:FONT})
    if (path==='/favicon.ico') return route.fulfill({status:204})
    calls.push({path,method,body,query:url.search})
    if (path==='/api/admin/session') return json(session)
    if (path==='/api/admin/login') {
      if (mode==='limit') return fail(429,'次数受限')
      session={authenticated:true,must_change_password:mode==='change'}
      return json(session)
    }
    if (path==='/api/admin/change-password' || path==='/api/admin/logout') {
      session={authenticated:false,must_change_password:false}
      return json({status:'ok'})
    }
    if (path==='/api/status') return json({ completed, client_id:'example-client', redirect_uri:'https://example.com/callback', state:'example-state', auth_url:'https://example.com/authorize', result_summary:{ email:'user@example.com', appid:'example-app', aud:'example-resource', expires_at:TIME, token_file:'example/token.json' } })
    if (path==='/api/exchange' || path==='/api/reset') { completed=path==='/api/exchange';return json({ok:true}) }
    if (!session.authenticated || session.must_change_password) errors.push('提前请求受保护数据')
    if (path==='/api/health') return json({ok:true})
    if (path==='/api/accounts') {
      if (mode==='failed') return fail(503,'服务暂不可用')
      if (mode==='expired') { session.authenticated=false;return fail(401,'请重新登录') }
      const list=mode==='empty'?[]:accounts
      const sum=key=>list.reduce((n,u)=>n+u[key],0)
      return json({accounts:list,totalRequestCount:sum('requestCount'),totalTokenIn:sum('tokenIn'),totalTokenOut:sum('tokenOut')})
    }
    if (path==='/api/admin/test-proxy') return json({ok:true,ip:'198.51.100.7',latencyMs:35})
    if (path==='/api/admin/test-all-proxies') return json({results:[{accountId:'user-0',ok:true,ip:'198.51.100.7',latencyMs:35},{accountId:'user-2',ok:false,error:'连接超时'}]})
    if (path==='/api/accounts/proxy') { accounts.find(item=>item.id===body.id).proxy=body.proxy;return json({status:'ok'}) }
    if (path==='/api/auth/callback') return json({status:'authenticated'})
    if (path==='/api/accounts/refresh') return json({account:{expiresAt:TIME}})
    if (path==='/api/admin/keys/reveal') return mode==='legacy'?fail(404,'key not found'):json({key:TOKEN})
    if (path==='/api/admin/keys') {
      if (method==='GET') return json({keys})
      if (method==='POST') { keys.push({...keys[0],name:body.name,id:'example-new'});return json({key:TOKEN}) }
      if (method==='PATCH') keys.find(item=>item.id===body.id).expiresAt='2098-10-18T00:00:00Z'
      if (method==='DELETE') keys.find(item=>item.id===url.searchParams.get('id')).revoked=true
      return json({status:'ok'})
    }
    if (path==='/api/admin/debug/logs') return json({records})
    if (path==='/api/admin/settings' && mode==='settings_error') return fail(503,'配置暂不可用')
    if (path==='/api/admin/settings') {
      if (method==='PATCH') Object.assign(settings,body)
      const sources=Object.fromEntries(Object.entries(settings).map(([key,value])=>[key,locked.includes(key)?'locked':value!==SETTINGS[key]?'custom':key==='logLevel'?'startup':'default']))
      const pendingRestartFields=restart_fields.filter(key=>settings[key]!==SETTINGS[key])
      const activeSettings={...settings,...Object.fromEntries(pendingRestartFields.map(key=>[key,SETTINGS[key]]))}
      return json({settings,defaults:SETTINGS,activeSettings,sources,restartRequiredFields:restart_fields,pendingRestartFields})
    }
    errors.push(path);return route.abort()
  })
  await page.addInitScript(()=>{
    document.addEventListener('DOMContentLoaded',()=>{
      const style=document.createElement('style')
      style.textContent=`@font-face{font-family:LocalSC;src:url('/font') format('woff2')} :root{--font:Arial,LocalSC,sans-serif} body{font-family:Arial,LocalSC,sans-serif}`
      document.head.append(style)
    })
  })
  const role=(kind,name)=>page.getByRole(kind,{name,exact:true})
  const button=name=>role('button',name).first()
  const click=name=>button(name).click()
  const text=value=>page.getByText(value,{exact:true}).filter({visible:true}).first().waitFor()
  const dialog=page.getByRole('dialog')
  const menu=async (name,action)=>{await click(name);await role('menuitem',action).click()}
  const navigate=async name=>{
    if(width<768){await click('切换导航');await dialog.getByRole('button',{name,exact:true}).click()}
    else await page.locator('[data-slot=sidebar-inner]').getByRole('button',{name,exact:true}).click()
  }
  const category=async title=>{
    if(width<768){await role('combobox','设置分类').click();await role('option',title).click()}
    else await role('navigation','设置分类').getByRole('button',{name:title,exact:true}).click()
    await role('region',title).waitFor()
  }
  const shot=async (key,fullPage=false)=>{
    last_shot=key
    await page.evaluate(async()=>{await document.fonts.load('14px LocalSC','登录');await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})
    const layout=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth])
    assert.equal(layout[0],layout[1],key+' 页面宽度超出视口')
    await page.mouse.move(0,0)
    await page.screenshot({path:`${directory}/${key}.png`,animations:'disabled',fullPage})
    count++
  }
  const first=()=>page.locator('tbody tr').filter({hasText:'member01@example.com'}).waitFor()
  const latest=path=>calls.filter(c=>c.path===path).at(-1)
  try {
    await page.goto(ORIGIN);await text('管理员登录');await shot('login')
    await page.locator('[name=current]').fill('demo-test-only')
    mode='limit';await click('登录');await text('尝试次数过多，请稍后重试')
    mode='change';await click('登录');await text('首次登录修改密码');await shot('password')
    await page.reload();await text('首次登录修改密码');await page.locator('[name=current]').fill('demo-test-only')
    await page.locator('[name=next]').fill('demo-new-0001');await page.locator('[name=repeat]').fill('demo-new-0002');await click('修改密码并重新登录');await text('两次输入的新密码不一致')
    await page.locator('[name=repeat]').fill('demo-new-0001');await click('修改密码并重新登录');await text('密码已修改，请重新登录')
    assert.deepEqual(latest('/api/admin/change-password').body,{current_password:'demo-test-only',new_password:'demo-new-0001'})
    mode='';await page.locator('[name=current]').fill('demo-new-0001');await click('登录');await first();await shot('accounts')
    assert.equal(await role('button','添加账号').count(),1)
    if(width<768){
      await click('切换导航');await dialog.waitFor()
      assert.equal(await dialog.getByRole('button',{name:'添加账号'}).count(),0)
      await shot('navigation');await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'})
    }
    if(width<768)assert.ok(await page.locator('[data-slot=table-container]').evaluate(el=>{el.scrollLeft=100;const valid=el.scrollLeft>0&&scrollX===0;el.scrollLeft=0;return valid}))
    await page.locator('main').getByRole('button',{name:'添加账号'}).click();await dialog.waitFor();await shot('add')
    await dialog.getByRole('button',{name:'添加账号'}).click();await text('请粘贴回调地址或授权码');await dialog.locator('input').fill('code=demo&state=local');await dialog.getByRole('button',{name:'添加账号'}).click();await dialog.waitFor({state:'hidden'});assert.equal(latest('/api/auth/callback').query,'?code=demo&state=local')
    await menu('账号操作','编辑代理');await dialog.waitFor();await shot('edit');await dialog.locator('input').fill('http://192.0.2.88:8080');await click('测试代理');await text('198.51.100.7 · 35 ms');await click('保存');await text('192.0.2.88:8080')
    await click('检测全部代理');await text('连接超时');await menu('账号操作','删除账号');await page.getByRole('alertdialog').waitFor();await shot('delete');await click('取消');await click('重置统计');await text('确认重置统计');await click('取消')
    await menu('账号操作','刷新令牌');await click('确认刷新令牌');await first()
    const search=page.getByRole('searchbox');await search.fill('MEMBER02');await click('刷新');await page.locator('tbody tr').filter({hasText:'member02'}).waitFor();assert.equal(await page.locator('tbody tr').count(),1)
    await search.fill('不存在');await text('没有匹配的账号');await search.fill('');mode='empty';await click('刷新');await text('暂无账号');mode='failed';await click('刷新');await text('服务暂不可用');mode='';await click('重试');await first()
    await navigate('访问配置');await text('运营后台');await shot('keys');assert.equal(await page.locator('tbody tr').count(),4)
    await click('新建密钥');await dialog.waitFor();await shot('create');await dialog.getByRole('textbox').fill('临时访问');await page.getByLabel('自定义天数').check();await page.getByLabel('天数',{exact:true}).fill('7');await click('创建');await text('密钥已创建');await shot('created');await click('关闭');await text('临时访问')
    assert.deepEqual(calls.find(c=>c.path==='/api/admin/keys'&&c.method==='POST').body,{name:'临时访问',days:7})
    await menu('密钥操作','查看密钥');await text('完整密钥');await text(TOKEN);await shot('reveal');await click('关闭');assert.equal(await page.getByText(TOKEN).count(),0)
    mode='legacy';await menu('密钥操作','查看密钥');await text('完整密钥不可用，请重新创建');mode=''
    await menu('密钥操作','修改有效期');await page.getByLabel('自定义天数').check();await page.getByLabel('天数',{exact:true}).fill('30');await shot('expiry');await click('保存');await text('有效期已更新');assert.deepEqual(calls.find(c=>c.method==='PATCH').body,{id:'example-0',days:30})
    await menu('密钥操作','撤销密钥');await text('确认撤销密钥');await shot('revoke');await click('确认撤销密钥');await text('密钥已撤销');assert.equal(calls.find(c=>c.method==='DELETE').query,'?id=example-0')
    await navigate('运行日志');await text('8 / 8 条记录');await shot('logs');await role('combobox','日志等级').click();await role('option','警告').click();await text('1 / 8 条记录');await click('刷新日志');await click('POST /v1/messages');await text('网关响应');await shot('detail');await click('返回列表')
    await navigate('设置');await page.locator('#maxToolRounds').waitFor()
    const section=title=>role('region',title)
    const save=()=>click('保存更改')
    const changes=()=>calls.filter(c=>c.path==='/api/admin/settings'&&c.method!=='GET')
    const rounds=page.locator('#maxToolRounds')
    await page.reload();await rounds.waitFor()
    assert.ok(await button('保存更改').isDisabled() && await button('取消').isDisabled())
    assert.equal(await role('button','退出登录').count(),0)
    const measures=await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth,document.documentElement.scrollHeight,document.querySelector('form').getBoundingClientRect().width])
    console.log('设置页宽度、内容宽度、页面高度与表单宽度',measures)
    assert.ok(measures[2]<=height && measures[3]<=576)
    await shot('settings',true)
    await rounds.fill('513');await save();await text('请输入 1 至 512 之间的整数');assert.equal(changes().length,0)
    await rounds.fill('42');await page.locator('#maxOutputTokens').fill('128000');await save();await text('最大输出必须小于上下文窗口');assert.equal(changes().length,0)
    await page.locator('#maxOutputTokens').fill('8192');await category('日志设置')
    await role('combobox','日志等级').click();await role('option','警告').click()
    await page.locator('#debugLogPath').fill('/data/example.jsonl')
    await category('运行参数');assert.equal(await rounds.inputValue(),'42')
    mode='settings_error';await save();await text('配置暂不可用');assert.equal(await rounds.inputValue(),'42')
    mode='';await save();await text('设置已保存');assert.equal(changes().at(-1).method,'PATCH');assert.deepEqual(changes().at(-1).body,{maxToolRounds:42});assert.deepEqual(settings,{...SETTINGS,maxToolRounds:42})
    assert.ok(await button('保存更改').isDisabled());await category('日志设置');await text('警告')
    assert.equal(await page.locator('#debugLogPath').inputValue(),'/data/example.jsonl')
    await click('取消');assert.equal(await page.locator('#debugLogPath').inputValue(),SETTINGS.debugLogPath)
    await role('combobox','日志等级').click();await role('option','调试').click();await save()
    await page.waitForFunction(()=>document.querySelector('form button:not([type])')?.disabled===true)
    assert.deepEqual(changes().at(-1).body,{logLevel:'debug'});assert.deepEqual(settings,{...SETTINGS,maxToolRounds:42,logLevel:'debug'})
    await page.getByRole('status').filter({hasText:'设置已保存'}).waitFor({state:'hidden'})
    await shot('logging');await category('接口配置');assert.deepEqual(await section('接口配置').getByRole('textbox').evaluateAll(fields=>fields.map(field=>field.value)),['/v1','/v1/chat/completions','/v1/responses','/v1/messages','/v1/models'].map(path=>ORIGIN+path))
    await shot('endpoint');await click('复制聊天接口');await text('接口地址已复制')
    await page.getByRole('status').filter({hasText:'接口地址已复制'}).waitFor({state:'hidden'})
    await category('服务与存储');await shot('storage');assert.equal(await section('服务与存储').getByText('重启生效').count(),1);assert.equal(await section('服务与存储').locator('input[readonly]').count(),3)
    await page.locator('#listenAddress').fill(':70000');await save();await text('请输入监听地址和有效端口')
    await page.locator('#listenAddress').fill(':5000');await category('授权设置');await shot('auth')
    for(const key of ['clientId','authority','redirectUri','scope']) assert.equal(await page.locator('#'+key).inputValue(),SETTINGS[key])
    assert.equal(await section('授权设置').getByText('系统默认').count(),4)
    await page.locator('#authority').fill('invalid');await save();await text('请输入完整地址');await click('取消')
    await page.locator('#scope').fill('openid profile');await page.locator('#clientId').fill('another-example');await save();await text('已保存，重启后生效')
    assert.deepEqual(changes().at(-1).body,{clientId:'another-example',scope:'openid profile'})
    await text('当前生效：example-client');await shot('pending')
    await click('恢复客户端编号默认值');assert.equal(await page.locator('#clientId').inputValue(),SETTINGS.clientId)
    await click('恢复本组默认');assert.equal(await page.locator('#scope').inputValue(),SETTINGS.scope)
    await save();await text('设置已保存');assert.equal(await section('授权设置').getByText('等待重启').count(),0)
    assert.deepEqual(settings,{...SETTINGS,maxToolRounds:42,logLevel:'debug'})
    await category('服务与存储');assert.equal(await page.locator('#listenAddress').inputValue(),':5000');await click('取消')
    await category('会话管理');await shot('session');await click('退出登录');await text('确认退出登录');await shot('logout');await click('取消')
    await page.goto(ORIGIN+'/debug');await text('example-00');await shot('debug');await click('POST /v1/chat/completions');await text('网关响应');await shot('debug_detail');await click('返回列表')
    await page.goto(ORIGIN+'/gateway');await text('等待回调');await shot('gateway');await page.locator('#callback').fill('demo-code');await click('提交授权');await text('授权已完成');await shot('gateway_result');await click('重置会话');await text('等待回调');assert.deepEqual(latest('/api/exchange').body,{callback:'demo-code'})
    await page.goto(ORIGIN+'/success');await text('授权已完成');await shot('callback')
    mode='settings_error';await page.goto(ORIGIN);await text('配置暂不可用');await category('会话管理');mode='';await click('退出登录');await click('确认退出登录');await text('管理员登录');assert.ok(!session.authenticated)
    session.authenticated=true;await page.goto(ORIGIN);await text('运行参数');await navigate('账号池');await first();mode='expired';await click('刷新');await text('管理员登录')
    assert.deepEqual(errors,[]);console.log(name,'通过',count,'张截图')
  } catch (error) {
    console.log(name,last_shot,errors,await page.locator('body').innerText().then(text=>text.slice(-220)))
    throw error
  } finally { await context.close() }
}
try {
  await run('desktop',1440,900)
  await run('mobile',390,844)
} finally { await browser.close() }
