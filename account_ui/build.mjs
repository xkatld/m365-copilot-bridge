import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { compile, optimize } from '@tailwindcss/node'

const OUTPUT = process.argv.includes('--preview') ? 'node_modules/.preview' : '../web'
const ENTRIES = { index: 'main.tsx', login: 'login.tsx', debug: 'debug.tsx' }
const LICENSE = await readFile('LICENSE', 'utf8')
const THEME = await readFile('theme.css', 'utf8')

async function render(entry) {
  const compiler = await compile(THEME, { base: process.cwd(), onDependency() {} })
  const result = await build({
    entryPoints: [entry], bundle: true, minify: true, write: false,
    metafile: true, legalComments: 'inline', target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const inputs = Object.keys(result.metafile.inputs).filter(name => name.endsWith('.tsx'))
  const sources = await Promise.all(inputs.map(name => readFile(name, 'utf8')))
  const candidates = sources.flatMap(text => text.split(/[\s'"`]+/))
  const css = optimize(compiler.build(candidates), { minify: true }).code.replace(/<\/style/gi, '<\\/style')
  const script = `void ${JSON.stringify(LICENSE)};${result.outputFiles[0].text}`.replace(/<\/script/gi, '<\\/script')
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Copilot Bridge</title><style>${css}</style></head>
<body><div id="app"></div><script>${script}</script></body></html>\n`
}

await mkdir(OUTPUT, { recursive: true })
const files = await Promise.all(Object.entries(ENTRIES).map(async ([name, entry]) => {
  const file = `${OUTPUT}/${name}.html`
  const temp = `${file}.${process.pid}.new`
  await writeFile(temp, await render(entry))
  return { file, temp }
}))
for (const { file, temp } of files) await rename(temp, file)
