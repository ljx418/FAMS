// Harness-only controls. These never start FAMS or open a database.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { patchTest } from '../regression/position/analysis-conflict.mjs'
import { publishedAnalysis, readbackControls } from '../regression/position/published-analysis.mjs'
import { patchSource } from '../regression/position/transition-readback.mjs'
import { readbackTools, withReadback } from './readback-build.mjs'
import { diagnosticTools } from './declaration-compare.mjs'
import { typedReadback } from '../regression/position/transition-shape.mjs'
import { orderedBuild, orderedTools, appendImport } from './readback-order.mjs'

test('reconstruct the original conflict, failing publication and extended controls in order', () => {
  const base = patchTest(read(fileURLToPath(new URL('../regression/position/r6alipayAnalysis.test.ts', import.meta.url))).toString())
  const failed = publishedAnalysis(base)
  const corrected = readbackControls(failed)
  assert.equal(sha(base), 'cc6dee47bc9b86fcd6bfe6a0c064b281ec02f58aafc9d0f5a3f19d692e7954ac')
  assert.equal(sha(failed), '1aa4f088c8a21c5687794e3410b47f0a35602b3c8e4ab9f0b0988b208a39ca82')
  assert.equal(sha(corrected), '7981aff7d9370b817c9d6c7f914cbcce83c0e392ebd89ca0d33155d5c30d0e5a')
  assert.throws(() => publishedAnalysis(''))
  assert.throws(() => patchSource(''))
})

test('preserve strict compiler and five prior pins, reject wrong build inputs', async () => {
  const tools = await readbackTools()
  const build = tools['assignment-build.mjs']
  assert.equal(sha(build), 'd7ef17e925be647b311294f4e3d4b30151cc58b1b0d4e287ca2b10c9fc6ae651')
  assert.throws(() => withReadback(build))
  assert.throws(() => orderedBuild(Buffer.concat([build, Buffer.from(' ')])))
  const comparison = await orderedTools()
  assert.equal(sha(comparison['assignment-build.mjs']), '07bc62279da6137d15ee44c08ed66e5d620d88d1394714b8f5fd9ec96f3237c5')
  assert.match(comparison['assignment-build.mjs'].toString(), /E48_IMPORT_ORDER_CONTROL_ONLY/)
  const normal = orderedBuild(build, false).toString()
  assert.doesNotMatch(normal, /--order-diagnostic|E48_IMPORT_ORDER_CONTROL_ONLY/)
  assert.match(normal, /assert.equal\(unchanged \+ added.length, 1699\)/)
  assert.match(normal, /options.strict && options.noEmitOnError/)
})

test('only the new import moves, exactly once', () => {
  const added = "import { transitionReadback } from './r4PositionProjection.js'\n"
  const prior = "import { existing } from './existing.js'\n"
  const body = '\nexport const f = existing\n'
  const out = appendImport(added + prior + body)
  assert.equal(out, prior + added + body)
  assert.throws(() => appendImport(out))
  assert.throws(() => appendImport(added + 'const other = 0\n' + body))
})

test('declaration probes remain reproducible, typed build changes only its projection input', async () => {
  for (const [shape, digest] of [
    [false, 'a4fa0369d45611534ba9d3371ef0f7ee9444b44ee12cd9b9a675f132f13d4be3'],
    [true, '1efcbecba8584c2c0b7e8ce76e5f94f5c79ee640ee4a827bb76454d9fa189892'],
  ]) {
    const tools = await diagnosticTools(shape)
    assert.equal(sha(tools['assignment-build.mjs']), digest)
  }
  const prior = await readbackTools()
  const tools = await readbackTools({ typed: true })
  const changed = Object.keys(tools).filter(k => !tools[k].equals(prior[k])).sort()
  assert.deepEqual(changed, ['assignment-build.mjs', 'transition-readback.mjs'])
  assert.equal(sha(tools['assignment-build.mjs']), 'd6c78b9019e27bdd2396959f981bf43b0710fae2f6e61557364c6c923aac20c5')
  const before = prior['transition-readback.mjs'].toString()
  const after = tools['transition-readback.mjs'].toString()
  assert.equal(typedReadback(before), after)
  assert.throws(() => typedReadback(before + before))
  assert.throws(() => typedReadback(after))
  assert.equal(after.replace(/report as \{[^]*?\} : \{\}/, 'report as Record<string, any> : {}'), before)
})
