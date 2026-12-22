import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { sha } from '../../integration/plan.mjs'
import { readbackTools } from '../../release/readback-build.mjs'
import { stageTools } from '../../release/stage-tools.mjs'

export const unit = 'services/runtime/serverAdmission'
export const before = '3207d8e29395779d7104bbc6d57ba4b90e661b7bd181a93b28986100954e8d2d'
export const after = '34a49ae6d5a3d8bd7c5dae3a460fa976b6e760e987498fde9e242466ca6046c2'

// Apply to the sealed K11 admission unit, not the runtime of the live service.
export function historicalReads(original) {
  const routes = "req.routeOptions.url === '/api/v1/positions/'"
  const comment = 'Only the read-only history and positions lists share a successful schema read.'
  if (original.split(routes).length !== 2 || original.split(comment).length !== 2)
    throw new Error('history admission input mismatch')
  return original.replace(comment,'Reuse schema checks only for these exact read routes, never the response.')
    .replace(routes, routes +
      " ||\n       req.routeOptions.url === '/api/v1/portfolio-backtest/runs/:operationId'" +
      " ||\n       req.routeOptions.url === '/api/v1/portfolio-backtest/alipay-comparison/runs/:operationId'")
}

export const localAfter = 'a3f66a515b68387c504b2ef378c4923d3b8d8ee3bae5f0c29da88c81d8577597'

export function localHistory(source) {
  const anchor = "import { stat } from 'node:fs/promises'"
  const head = 'export async function databaseFence(path: string) {'
  const ready = '  const sameDatabase = await databaseFence(path)'
  const begin = "    const schema = (req.method === 'GET' || req.method === 'HEAD') &&"
  const end = '    if (!ok) return reply.code(503)'
  for (const token of [anchor,head,ready,begin,end]) {
    if (source.split(token).length !== 2) throw Error('unexpected admission input')
  }
  const read = source.slice(source.indexOf(begin), source.indexOf(end))
  return source.replace(anchor,anchor+"\nimport { statSync } from 'node:fs'")
    .replace(head,head+'\n  const check = await fileIdentity(path)\n  return () => check(false)\n}\n\nasync function fileIdentity(path: string) {')
    .replace('return async () => {\n    const now = await stat(path, { bigint: true })',
      'return async (local: boolean) => {\n    const now = local ? statSync(path, { bigint: true }) : await stat(path, { bigint: true })')
    .replace(ready,'  const checkFile = await fileIdentity(path)\n  const sameDatabase = () => checkFile(false)')
    .replace(read, `    const read = req.method === 'GET' || req.method === 'HEAD'
    const url = req.routeOptions.url
    const detail = read && (url === '/api/v1/portfolio-backtest/runs/:operationId' ||
      url === '/api/v1/portfolio-backtest/alipay-comparison/runs/:operationId')
    const list = read && (url === '/api/v1/daily-reviews/' || url === '/api/v1/positions/')
    const schema = detail || list ? listReadable : schemaReadable
    // The local writer already checks the file inline. Repeat the full identity
    // check for these two read-only routes without a second thread-pool hop.
    const ok = canAdmit() && await checkFile(detail).catch(() => false) && await schema().catch(() => false)
`)
}

export const schedulerAfter = 'c6e9e51aa808a4b21b3a7dac22d31e9f35b2a8d433e221ae3bb56cb438fb6322'

export function withScheduler(source) {
  const line = '    const schema = detail || list ? listReadable : schemaReadable'
  const check = 'await checkFile(detail).catch'
  const note = 'check for these two read-only routes'
  for (const token of [line,check,note])
    if (source.split(token).length !== 2) throw Error('unexpected scheduler admission input')
  return source.replace(line,
    "    const scheduler = read && url === '/api/v1/operations/schedulers/factset-refresh'\n" +
    "    const schema = detail || list || scheduler ? listReadable : schemaReadable")
    .replace(note,'check for detail and scheduler reads')
    .replace(check,'await checkFile(detail || scheduler).catch')
}

// Extend C60's in-memory compiler overlay. Keep all original output checks;
// declaration bodies and any unexpected output drift must still fail.
export function withHistory(input,local=false,scheduler=false) {
  assert(!scheduler || local)
  const anchor = '  const allowed = new Set()'
  assert.equal(input.split(anchor).length,2)
  let source = '('+historicalReads.toString()+')(read(historyFile).toString())'
  if (local) source = '('+localHistory.toString()+')('+source+')'
  if (scheduler) source = '('+withScheduler.toString()+')('+source+')'
  return input.replace(anchor,()=>[
    anchor,
    '  const historyFile = "C/backend/src/'+unit+'.ts"',
    '  assert.equal(sha(read(historyFile)), '+JSON.stringify(before)+')',
    '  const historySource = '+source,
    '  assert.equal(sha(Buffer.from(historySource)), '+JSON.stringify(scheduler?schedulerAfter:local?localAfter:after)+')',
    '  publication.set(path.resolve(historyFile), historySource)',
    "  for (const ext of ['.js','.js.map','.d.ts.map']) allowed.add('"+unit+"'+ext)",
  ].join('\n'))
}

export async function tools65(local=false,scheduler=false) {
  const tools = await readbackTools({typed:true})
  const name = 'assignment-build.mjs'
  tools[name] = Buffer.from(withHistory(tools[name].toString(),local,scheduler))
  execFileSync(process.execPath,['--check','--input-type=module'],{input:tools[name]})
  return tools
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,,work,space,mode,local] = process.argv
  assert(process.argv.length===5 || (process.argv.length===6 && ['--local','--scheduler'].includes(local)))
  const scheduler = local === '--scheduler'
  const data = await tools65(!!local,scheduler)
  await stageTools(work,space,scheduler?'source-73':local?'source-69':'source-65',mode,()=>data,'source-rebuild.sh')
}
