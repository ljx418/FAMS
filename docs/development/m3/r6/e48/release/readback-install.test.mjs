import assert from 'node:assert/strict'
import test from 'node:test'
import { sha } from '../integration/plan.mjs'
import { contract60, replaceHtmlMaps } from './candidate60.mjs'
import { installation, installation60 } from './install48.mjs'
import { readbackTools } from './readback-build.mjs'

const inputs = async () => {
  const tools = await readbackTools({ typed: true })
  return {
    build: tools['assignment-build.mjs'].toString(),
    assemble: tools['source-assemble.mjs'].toString(),
    shell: tools['source-rebuild.sh'].toString(),
    contract: JSON.parse(contract60()),
  }
}

test('C60 installer binds all 15 outputs, original and replacement ledger sizes, and unchanged isolation', async () => {
  const installed = installation60(await inputs())
  assert.deepEqual(Object.fromEntries(Object.entries(installed).map(([k, v]) => [k, sha(v)])), {
    build: 'd3df6ade5bb9561e58ccd447408a77321bf0c37c2581dae19d122b1522c9947b',
    assemble: '19ad9a32c4d23bfcc591f3571421b50bd5f4a5d2625819f27dc1d5d82111d1ca',
    shell: '1ca1b4a6455afbef731cf655b3e80d71ff31f60ef8392b0bba15a8dba1553b26',
  })
  assert(installed.assemble.includes('assert.equal(ledgerBytes.length,1114787)'))
  assert(installed.assemble.includes('assert.equal(nextLedger.length,1114796)'))
  assert(installed.assemble.includes('assert.equal(pinned.size,15)'))
  assert(installed.build.includes('install(outputs, changed.concat(added))'))
  assert(installed.shell.includes('timeout 314 unshare -Urnm --fork --pid --kill-child'))
})

test('reject cross-generation, modified build or changed inputs before generating an installer', async () => {
  const input = await inputs()
  assert.throws(() => installation(input))
  for (const k of ['build', 'assemble', 'shell']) {
    assert.throws(() => installation60({ ...input, [k]: input[k] + ' ' }))
  }
  const other = structuredClone(input)
  other.contract.scope = 'K11L-R + C48'
  assert.throws(() => installation60(other))
  for (const role of ['N', 'C', 'R']) {
    const changed = structuredClone(input)
    changed.contract[role].bytes++
    assert.throws(() => installation60(changed))
  }
  input.contract.changes.pop()
  assert.throws(() => installation60(input))
})

test('only the two previously equal HTML maps become replacements in both directions', () => {
  const maps = JSON.parse(contract60()).changes.filter(c => c.name.includes('dailyReviewHtmlService.') && c.name.endsWith('.map'))
  const rows = maps.map(c => ({ path: 'backend/dist/' + c.name,
    N: c.before, C: c.after, R: c.before, forward: 'equal', rollback: 'equal' }))
  const other = { path: 'backend/dist/unrelated' }
  assert.throws(() => replaceHtmlMaps(structuredClone(rows.slice(0, 1))))
  assert.throws(() => replaceHtmlMaps(structuredClone([...rows, rows[0]])))
  const wrong = structuredClone(rows)
  wrong[0].R = wrong[0].C
  assert.throws(() => replaceHtmlMaps(wrong))
  replaceHtmlMaps([...rows, other])
  assert(rows.every(r => r.forward === 'replace' && r.rollback === 'replace'))
  assert.deepEqual(other, { path: 'backend/dist/unrelated' })
  assert.throws(() => replaceHtmlMaps(rows))
})
