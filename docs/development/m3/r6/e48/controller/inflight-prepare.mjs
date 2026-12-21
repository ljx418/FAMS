import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { reconcile } from '../release/slots-prepare.mjs'
import { compactInputs } from '../release/compact-prepare.mjs'
import { stageTools } from '../release/stage-tools.mjs'
import { routines } from './inflight.mjs'

const driver = 'e48-control-k11.mjs'
export const fixture = '00075b73260c9ac3779485a4555fe64eba69e18391a89c5068428cf362873033'

export function inflightInputs(work) {
  const inputs = compactInputs(work)
  const fixed = JSON.parse(read(fileURLToPath(new URL('../release/k11-compact.json',import.meta.url))))
  assert.deepEqual(Object.fromEntries(Object.entries(inputs).map(([name,b])=>[name,sha(b)])),fixed.tools)
  read(work+'/d47/final/C/backend/tests/retire19/drain.fixture',fixture)
  let code=inputs[driver].toString()
  const replace=(from,to)=>{
    const parts=code.split(from)
    assert.equal(parts.length,2,from)
    code=parts.join(to)
  }
  replace('import { pad } from','import { pad, drain } from')
  replace('const { probeGate, gatePath }','const { probeGate, gatePath, acquireGate }')
  replace("await postCommand(cookie, 'backend', 'restart', randomUUID())","await restartOnce(cookie,version)")
  replace("const cStop = await stopVersion(cookie, 'C-before-R')",
    'const cStop = await settleWithTraffic(cookie,cThs.id,KEY,afterCWrite,cStart.pid)')
  const point='async function startVersion(cookie, version) {'
  replace(point,routines+'\n\n'+point)
  const verify="assert.equal(createDigest('/work/C/backend/tests/r6transactionDrain.ts'),'"+fixture+"')"
  replace('const scriptDigests = buildLayout()',verify+'\nconst scriptDigests = buildLayout()')
  inputs[driver]=Buffer.from(code)
  execFileSync(process.execPath,['--input-type=module','--check'],{input:inputs[driver]})
  return inputs
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode]=process.argv
  assert.match(batch,/^inflight-\d{2}$/)
  console.log(JSON.stringify(await reconcile(work)))
  await stageTools(work,space,batch,mode,inflightInputs,driver)
}
