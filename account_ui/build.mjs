import { readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { compile, optimize } from '@tailwindcss/node'

const HTML = '../web/index.html'
const MARKER = /(<script id="account_bundle">)[\s\S]*?(<\/script>)/
const source = await readFile(HTML, 'utf8')
if (!MARKER.test(source)) throw Error('缺少账号模块入口')
const compiler = await compile(await readFile('theme.css', 'utf8'), {
  base: process.cwd(), onDependency() {},
})
const result = await build({
  entryPoints: ['main.tsx'], bundle: true, minify: true, write: false,
  metafile: true, legalComments: 'inline', target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const inputs = Object.keys(result.metafile.inputs).filter(name => name.endsWith('.tsx'))
const sources = await Promise.all(inputs.map(name => readFile(name, 'utf8')))
const candidates = sources.flatMap(text => text.split(/[\s'"`]+/))
const css = optimize(compiler.build(candidates), { minify: true }).code
const license = await readFile('LICENSE', 'utf8')
const script = `void ${JSON.stringify(license)};const ACCOUNT_CSS=${JSON.stringify(css)};${result.outputFiles[0].text}`
const html = source.replace(MARKER, (_, start, end) => start + script.replace(/<\/script/gi, '<\\/script') + end)
await writeFile(HTML, html)
