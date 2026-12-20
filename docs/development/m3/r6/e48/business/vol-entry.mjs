// Instrument exactly one synthetic H6 scenario. This is not a replacement
// for the three-cell H6 verification, or a provider for V.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'

const [prepared, tests, output] = process.argv.slice(2)
assert.equal(process.argv.length, 5, 'expected: H6-prepared C-tests empty-output-name')
const dir = fileURLToPath(new URL('.', import.meta.url))
const probe = read(path.join(dir, 'inspect-vol.mjs'),
  'af38eda660c0448e5da58a1a12fa66ccc05c44e1d61cd086af189fc350d73f34')
const original = read(path.join(prepared, 'plan-a-attached-g6.mjs'),
  'e9d02a1276fe06fa3a6fda1a5c6b680cfe938afcde982a0cb1ae6ae440967f75')
let newBody = "import { inspectVol } from './inspect-vol-g6.mjs'\n" + original
function change(from, to) {
  const chunks = newBody.split(from)
  assert.equal(chunks.length, 2)
  newBody = chunks.join(to)
}
change('for (const cell of CELLS) {', "assert.equal(CELLS[0].id, 'bound-both')\n  for (const cell of CELLS.slice(0, 1)) {")
const mark = '          result.projectionReadChange = measureChange(beforeReads, snapshot(obs))'
change(mark, '          result.volDiagnosis = inspectVol(obs, ths.id, proj.detail)\n' + mark)
change("console.log('E48_PLAN_A_RECEIPT '", "console.log('E48_VOL_DIAGNOSTIC '")
// Reuse only the literal state construction, not the test's grants, calendar,
// reader, clock overrides, data manipulation or order fixtures.
const source = read(tests + '/r6vol.test.ts',
  '908e021a7d6f76269403e8bdcaeceda45415234dc3a77b8ddd2b880139fc201c').toString()
const fixture = read(tests + '/r4volFixture.ts',
  '62531eebb328f0a5ea7bad330e7983c4c58ee289f4328c310636bbb3ee4afc52').toString()
const construction = [
  fixture.split('\n').find(row => row.startsWith('export const now =')).replace(/^export /, ''),
  ...source.split('\n').slice(23, 27),
  ...source.split('\n').slice(28, 31)
].join('\n')
const markSettings = '    const settings = {'
change(markSettings, `    const mode = process.argv[3]
    assert(['absent', 'fixed'].includes(mode))
    let strategyEnv = {}
    if (mode === 'fixed') {
      ${construction}
      assert.equal(path, '/tmp/r6vol-state.json')
      assert(Date.parse(asOf) > Date.now(), 'fixed test policy is a future negative control only')
      fs.writeFileSync(path, state, { mode: 0o400, flag: 'wx' })
      assert.equal(mountReadOnly(path)?.split(',')[0], 'ro')
      assert.equal(sha(fs.readFileSync(path)), sha(state))
      strategyEnv = { FAMS_BROKER_STRATEGY_STATE_PATH: path }
      log({ phase: 'fixed-state', sha256: sha(state), syntheticOnly: true })
    }
${markSettings}`)
const markEnv = "      FAMS_PLATFORM_MODE: 'attached',"
change(markEnv, markEnv + '\n      ...strategyEnv,')
fs.mkdirSync(output, { mode: 0o700 })
const pins = {}
for (const [file, bytes] of Object.entries({ 'inspect-vol-g6.mjs': probe, 'vol-state-g6.mjs': newBody })) {
  fs.writeFileSync(output + '/' + file, bytes, { flag: 'wx', mode: 0o400 })
  pins[file] = { sha256: sha(read(output + '/' + file, sha(bytes))) }
}
console.log(JSON.stringify(pins))
