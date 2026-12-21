import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read } from '../integration/plan.mjs'
import { stageTools } from '../release/stage-tools.mjs'

export const pins = {
  "r6vol.test.ts": "908e021a7d6f76269403e8bdcaeceda45415234dc3a77b8ddd2b880139fc201c",
  "r4volFixture.ts": "62531eebb328f0a5ea7bad330e7983c4c58ee289f4328c310636bbb3ee4afc52",
  "r6journeyPositionObserved.test.ts": "89c38e69ca80941b242e6d9c67c19953e14904ca38d91c456a0a709b56fa0c21",
  "r6positionWrite.test.ts": "aa49f6253f2d3c4850b04a195f450bc4c94f78d1f5746d53141ad964f9dc0c30",
  "r6positionProofSources.ts": "c7a51511825872d35654fcccf94675f4c812188f90e145fff6a890b9f891944d",
  "r6positionProofReference.ts": "f8a8f7b3be3fc0a38b7c53f80e46daa6a331836de3422c59508e82936a12a10e",
  "r6positionDb.ts": "91cec3d712e79fdf7155a137f590006fd8fac7ebf62f1f9cb3fa72a4aa0452aa",
  "r4positionFixture.ts": "49d632439fb35b46b77328af41ad8bab7233991a7323ba0c3006a129baadf9b4"
}
const driver = 'replay.mjs'
const local = name => read(fileURLToPath(new URL(name, import.meta.url)))

export function replayInputs(work) {
  const {controller} = JSON.parse(local('../release/k11-inputs.json'))
  const inputs = {}
  for (const [name, hash] of Object.entries(controller)) {
    assert.match(name, /^e48-[\w-]+\.(?:mjs|sh)$/)
    inputs[name] = read(work + '/e48/plan-a-integration/controller-11/' + name, hash)
  }
  for (const [name, hash] of Object.entries(pins))
    read(work + '/d47/final/C/backend/tests/' + name, hash)
  inputs['replay-pins.mjs'] = Buffer.from('export const pins=' + JSON.stringify(pins) + '\n')
  inputs[driver] = local(driver)
  return inputs
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, batch, mode] = process.argv
  assert.match(batch, /^replay-\d{2}$/)
  console.log(JSON.stringify({ fixtures: Object.keys(pins).length }))
  await stageTools(work, space, batch, mode, replayInputs, driver)
}
