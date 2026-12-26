import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { withPrestartEvidence } from './prestart-evidence.mjs'
const LF = String.fromCharCode(10)
const q = (s) => s.split('~').join(String.fromCharCode(39))
const src = ['function applyPrestartDelta(delta) { return delta }',
  'let wrote = false, mounted = null',
  'async function startVersion(cookie, version, leg) {',
  q('const start = await postCommand(cookie,~backend~,~restart~,key)'),
  'const command = await restartOnce(cookie,version)',
  'const fill1 = 1', 'const fill2 = 2',
  'const done = await settle(cookie, command.body.commandId)',
  q('assert.equal(done.body.status, ~succeeded~,' +
    ' JSON.stringify(done.body))'),
  '}',
  'async function stopVersion(cookie, label) {',
  'receipt.lifecycle.push(nStop)', '}'].join(LF)
const check = (s) => execFileSync(process.execPath,
  ['--input-type=module', '--check'], { input: s })
test('default and active products parse', () => {
  const base = withPrestartEvidence(src)
  const out = withPrestartEvidence(src, true)
  check(base)
  check(out)
  assert.ok(withPrestartEvidence(src, false) === base &&
    !base.includes('startFaultRestore'))
  assert.throws(() => withPrestartEvidence(src, 1))
})
test('restore after verification and before report', () => {
  const out = withPrestartEvidence(src, true)
  const a = out.indexOf('comparePrestart(prior, loaded, command,')
  const b = out.indexOf('startFaultRestore()')
  const c = out.indexOf('E48_PRESTART')
  assert.ok(a >= 0 && a < b && b < c)
  assert.ok(out.includes(q(
    'assert.equal(typeof startFaultRestore, ~function~)')))
  assert.ok(!out.includes('if (startFaultRestore)'))
  assert.ok(out.includes('E48_START_FAULT_UNEXPECTED'))
})
test('drift rejected', () => {
  const cut = (s) => withPrestartEvidence(src.replace(s, 'x'))
  assert.throws(() => cut('receipt.lifecycle.push(nStop)'))
})
