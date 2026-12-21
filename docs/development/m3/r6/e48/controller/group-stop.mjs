// Build the isolated maintenance script from one known preimage. Nothing in
// this module can signal a process or modify the installed or rollback tree.
import assert from 'node:assert/strict'
import { sha } from '../integration/plan.mjs'

export const script = 'mainline-publication-safety.mjs'
export const original = '6b317c92f43aa57275438bd5555284305af0bda1463f89648d9cdca33b8c29ce'
export const amended = '11a6b61da958f50fce83e82bccd081899246b5fd0026d1b65fe2c262628c5356'
export const oldSet = '7a25a087c086ef0956c3e2e6e9a343ef547e0b073dd46ab8e63b18e29b859c1b'

export function patchGroupStop(bytes) {
  assert.equal(sha(bytes), original)
  let source = bytes.toString()
  function edit(before, after) {
    const parts = source.split(before)
    assert.equal(parts.length, 2)
    source = parts.join(after)
  }
  edit('  const current = processIdentity(expected.pid);', [
    '  return checkSnapshot(expected, processIdentity(expected.pid));',
    '}',
    '',
    'function checkSnapshot(expected, current) {',
  ].join('\n'))
  edit('  const verifyRemaining = () => {', '  const verifyRemaining = (afterTerm = false) => {')
  edit('      assertProcessIdentity(pinned);', [
    '      checkSnapshot(pinned, member);',
    '      // Before TERM a second live identity is mandatory. After TERM an',
    '      // exiting member can vanish between reads. Keep this pass nonempty',
    '      // and require a new group scan before reporting a completed stop.',
    '      const refreshed = processIdentity(pinned.pid);',
    '      if (!afterTerm || refreshed !== null) checkSnapshot(pinned, refreshed);',
  ].join('\n'))
  edit('    if (!verifyRemaining().length) return;', '    if (!verifyRemaining(true).length) return;')
  assert.equal(sha(source), amended)
  return Buffer.from(source)
}

export function verifySet(digests, target) {
  assert([original, amended].includes(target))
  assert.equal(Object.keys(digests).length, 9)
  assert.equal(digests[script], target)
  const base = { ...digests, [script]: original }
  assert.equal(sha(JSON.stringify(Object.entries(base).sort())), oldSet)
}
