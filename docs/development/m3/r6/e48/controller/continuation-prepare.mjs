import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { stageTools } from '../release/stage-tools.mjs'
import { reconcile } from '../release/slots-prepare.mjs'
import { ackInputs } from './inflight-prepare.mjs'

const local=name=>read(fileURLToPath(new URL(name,import.meta.url)))
const driver='e48-control-k11.mjs'
export function continuationInputs(work) {
  const inputs=ackInputs(work)
  const expected=JSON.parse(local('k11-ack.json'))
  assert.equal(sha(inputs[driver]),expected.driver)
  let source=inputs[driver].toString()
  for(const [point,replacement] of [
    ['seedHoldingsCaptures([holdId])',"seedHoldingsCaptures([holdId,holdId+'-next'])"],
    ['async function diagnose() {', "import { ledgerWalk } from './continuation-live.mjs'\nasync function diagnose() {\n  const ledger=ledgerWalk(APP_DB,BACKEND,http,effects)"],
    ["    const cStop = await settleWithTraffic(", "    await ledger.first()\n    const cStop = await settleWithTraffic("],
    ["    await web.online('R', projectionExpectation)","    await ledger.rollback()\n    await web.online('R', projectionExpectation)"],
    ['    const cHistoryBuy =','    await ledger.forward()\n    const cHistoryBuy ='],
  ]) {
    const parts=source.split(point)
    assert.equal(parts.length,2,point)
    source=parts.join(replacement)
  }
  inputs[driver]=Buffer.from(source)
  inputs['continuation-live.mjs']=local('continuation-live.mjs')
  for(const name of [driver,'continuation-live.mjs'])
    execFileSync(process.execPath,['--input-type=module','--check'],{input:inputs[name]})
  return inputs
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode]=process.argv
  assert.match(batch,/^continuation-\d{2}$/)
  console.log(JSON.stringify(await reconcile(work)))
  await stageTools(work,space,batch,mode,continuationInputs,driver)
}
