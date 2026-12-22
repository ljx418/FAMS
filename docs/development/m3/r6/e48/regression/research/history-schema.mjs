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

// Extend C60's in-memory compiler overlay. Keep all original output checks;
// declaration bodies and any unexpected output drift must still fail.
export function withHistory(input) {
  const anchor = '  const allowed = new Set()'
  assert.equal(input.split(anchor).length,2)
  return input.replace(anchor,()=>[
    anchor,
    '  const historyFile = "C/backend/src/'+unit+'.ts"',
    '  assert.equal(sha(read(historyFile)), '+JSON.stringify(before)+')',
    '  const historySource = ('+historicalReads.toString()+')(read(historyFile).toString())',
    '  assert.equal(sha(Buffer.from(historySource)), '+JSON.stringify(after)+')',
    '  publication.set(path.resolve(historyFile), historySource)',
    "  for (const ext of ['.js','.js.map','.d.ts.map']) allowed.add('"+unit+"'+ext)",
  ].join('\n'))
}

export async function tools65() {
  const tools = await readbackTools({typed:true})
  const name = 'assignment-build.mjs'
  tools[name] = Buffer.from(withHistory(tools[name].toString()))
  execFileSync(process.execPath,['--check','--input-type=module'],{input:tools[name]})
  return tools
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,,work,space,mode] = process.argv
  assert.equal(process.argv.length,5)
  const data = await tools65()
  await stageTools(work,space,'source-65',mode,()=>data,'source-rebuild.sh')
}
