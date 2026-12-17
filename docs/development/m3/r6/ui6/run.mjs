import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { manualChunks } from './manualChunks.mjs'

assert.deepEqual(Object.keys(os.networkInterfaces()), [])
const work = path.dirname(fileURLToPath(import.meta.url))
assert.equal(work, path.resolve('ui6'))
const [action, version = 'C'] = process.argv.slice(2)
assert.ok(['C', 'Cfull', 'Cguard', 'N', 'R3', 'Nbaseline'].includes(version))
const tree = version.startsWith('C') ? 'C' : version
const sha = data => createHash('sha256').update(data).digest('hex')
const modules = path.resolve('frontend_modules')
const req = createRequire(path.join(modules, 'vite/package.json'))
const root = path.join(work, version, 'frontend')
const source = path.resolve(tree, 'frontend')
const out = path.join(work, version, 'dist')
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? files(path.join(dir, entry.name)).map(k => path.join(entry.name, k))
    : entry.isFile() ? [entry.name] : []).sort()
const bytes = () => files(work).reduce((n, k) => n + fs.statSync(path.join(work, k)).size, 0)
const limit = 100 * 1024 * 1024

async function buildUI() {
  assert.ok(fs.existsSync(path.join(source, 'src/main.tsx')), 'Missing frozen source: ' + source)
  assert.ok(!fs.existsSync(out), 'Existing build retained; use a fresh output directory')
  fs.mkdirSync(root, { recursive: true })
  const input = {}
  for (const [from, names] of [
    [source, ['package.json', 'tsconfig.json', 'tsconfig.node.json', ...files(source + '/src').map(k => 'src/' + k)]],
    [work + '/templates', ['index.html', 'postcss.config.js', 'tailwind.config.js']],
  ]) {
    for (const key of names) {
      const data = fs.readFileSync(path.join(from, key))
      input[key] = sha(data)
      const dest = path.join(root, key)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, data)
    }
  }
  // Resolve existing dependencies without installing or modifying the source trees.
  for (const [link, target] of [[root + '/node_modules', modules],
    [path.dirname(root) + '/backend', path.resolve(tree, 'backend')]]) {
    if (!fs.existsSync(link)) fs.symlinkSync(target, link)
    assert.equal(fs.realpathSync(link), fs.realpathSync(target))
  }
  const ts = req('typescript')
  const config = ts.getParsedCommandLineOfConfigFile(root + '/tsconfig.json', {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw Error(String(d.messageText)) },
  })
  const program = ts.createProgram(config.fileNames, config.options)
  const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)]
  const message = ts.formatDiagnostics(diagnostics, ts.createCompilerHost(config.options))
  fs.writeFileSync(path.dirname(root) + '/strict.txt', message)
  console.log({ version, inputs: Object.keys(input).length, strictErrors: diagnostics.length })
  if (diagnostics.length) console.error(message.slice(0, 1600))
  const { build } = await import('../frontend_modules/vite/dist/node/index.js')
  const { default: react } = await import('../frontend_modules/@vitejs/plugin-react/dist/index.js')
  const extra = ['Cfull', 'Cguard'].includes(version) ? await (await import('./supplement.mjs')).supplement(work, sha) : null
  const result = await build({
    root, configFile: false, envFile: false, publicDir: false, cacheDir: work + '/vite-cache',
    plugins: [react(), extra?.normal], logLevel: 'warn', resolve: { alias: { '@': root + '/src' } },
    define: { 'import.meta.env.VITE_QQQ_APP_ISOLATED': '"0"' },
    build: { write: false, sourcemap: false, reportCompressedSize: false, outDir: out,
      rollupOptions: { output: { manualChunks } } },
  })
  const outputs = result.output.map(item => [item.fileName, Buffer.from(item.type === 'chunk' ? item.code : item.source)])
  if (extra) outputs.push(...extra.outputs)
  const size = outputs.reduce((n, [, data]) => n + data.length, 0)
  assert.ok(bytes() + size + 1024 * 1024 < limit, '100 MiB cap')
  const hashes = {}
  for (const [key, data] of outputs) {
    const dest = path.resolve(out, key)
    assert.ok(dest.startsWith(out + '/'))
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, data, { flag: 'wx' })
    hashes[key] = sha(data)
  }
  const dependencies = Object.fromEntries(['typescript', 'vite', '@vitejs/plugin-react', 'react', 'react-dom',
    'antd', 'echarts', 'echarts-for-react', 'postcss', 'tailwindcss', 'autoprefixer', 'esbuild', 'rollup']
    .map(name => [name, JSON.parse(fs.readFileSync(modules + '/' + name + '/package.json')).version]))
  fs.writeFileSync(path.dirname(root) + '/receipt.json', JSON.stringify({
    version, dependencies, input, hashes, strictErrors: diagnostics.length, size, presentation: extra?.receipt,
  }, null, 2))
  console.log({ version, size, files: outputs.length, total: bytes(), entry: hashes['index.html'] })
  if (diagnostics.length) process.exitCode = 1
}
if (action === 'extract' && version === 'Nbaseline') {
  const { extract } = await import('./frozen.mjs')
  extract(work, sha, limit - bytes())
} else if (action === 'build' && version !== 'Nbaseline') await buildUI()
else if (action === 'browser' || action === 'recheck') {
  const { navigate } = await import('./navigate.mjs')
  await navigate(version, work, sha, action === 'recheck')
  assert.ok(bytes() < limit)
} else if (action === 'compare' || action === 'compare-guard') {
  const { compare } = await import('./compare.mjs')
  compare(work, version, action === 'compare-guard')
} else throw Error('Usage: bash ui6/run.sh build|browser C|N|R3 or compare N|R3')
