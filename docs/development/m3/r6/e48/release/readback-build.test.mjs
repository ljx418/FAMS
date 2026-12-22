// Harness-only controls. These never start FAMS or open a database.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { patchTest } from '../regression/position/analysis-conflict.mjs'
import { publishedAnalysis, readbackControls } from '../regression/position/published-analysis.mjs'
import { patchSource } from '../regression/position/transition-readback.mjs'
import { readbackTools, withReadback } from './readback-build.mjs'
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
