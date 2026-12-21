// Technical input checks only. No source module, test case or service is run.
import test from 'node:test'
import assert from 'node:assert/strict'
import { read, sha } from '../integration/plan.mjs'
import { historyInputs, targetedInputs, targetedInputsFromBundle } from './targeted-inputs.mjs'
import { installationTools } from './source-delta.mjs'
import { withProbes } from './installed-probes.mjs'

const { FAMS_R6_BUNDLE: bundle, FAMS_R6_RESTORED: restored } = process.env
const fixtures = targetedInputsFromBundle(bundle)
const shell = (await installationTools())['source-rebuild.sh'].toString()
const suite = 'r6researchSuite.ts'

test('sealed C volume plus Git corrections regenerate the nine inputs and exact installed runner', () => {
  assert.equal(Object.keys(fixtures).length, 9)
  assert.deepEqual(fixtures, targetedInputs(restored))
  assert.equal(sha(withProbes({ shell, fixtures }).runner),
    '8c0a77fcb234d97be1802dce2f76ca74245d91c52a5eff8041be13be855590c0')
})

test('073 and 074 use the same corrected suite with distinct original entry points', () => {
  for (const [id, mode, entry] of [['073', 'dist', 'r6researchBuild.test.ts'], ['074', 'src', 'r6researchCompatibility.test.ts']]) {
    const files = historyInputs(bundle, id)
    assert.deepEqual(Object.keys(files), [entry, suite])
    assert.equal(files[entry], read(restored + '/C/backend/tests/' + entry).toString())
    assert.equal(files[entry].trimEnd().split('\n').at(-1), "await runResearchMatrix('" + mode + "')")
    assert.equal(files[suite], fixtures[suite])
    assert.equal(sha(files[suite]), 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92')
  }
})

test('reject the original faulty suite, switched modes and diagnostic rows', () => {
  const original = read(restored + '/C/backend/tests/' + suite,
    '4316901734d6bb6674dc931832694accd0d0c8cecdb72f7a8139722eb622cdc4')
  const wrong = { ...fixtures, [suite]: original.toString() }
  assert.throws(() => withProbes({ shell, fixtures: wrong }), /r6researchSuite\.ts/)
  const entry = 'r6researchBuild.test.ts'
  const swapped = { ...fixtures, [entry]: fixtures[entry].replace("'dist'", "'src'") }
  assert.throws(() => withProbes({ shell, fixtures: swapped }), /r6researchBuild\.test\.ts/)
  for (const id of ['74', 74, '174', '374', '574', '']) assert.throws(() => historyInputs(bundle, id), /history row/)
  assert.throws(() => targetedInputsFromBundle('d47/bundle'), /absolute/)
})
