// Offline acceptance of two pinned source fragments, not a qualified run or a workflow.
import assert from 'node:assert/strict'
import { stripTypeScriptTypes } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { read, sha } from '../../integration/plan.mjs'
import { patchSource, PINNED } from './core-scope.mjs'

const file = process.env.FAMS_P20_INPUT ??
  fileURLToPath(new URL('../../../../../../../backend/src/platform/account-context/planCoordination.ts', import.meta.url))
const original = read(file, PINNED).toString()
const patched = patchSource(original)
assert.equal(sha(patched), '2b4dfe6cc94417aca7a9d6990a72d75c1d2875f326a675c592696d1ffa38567b')
const instances = read(join(dirname(file), 'instances.ts'),
  '571eb93dda53acb4ac2b091d7da200772cae68d2477f2a439cff3a69b262d0af').toString()
function between(text, from, to) {
  const start = text.indexOf(from), end = text.indexOf(to, start)
  assert(start >= 0 && end > start)
  return text.slice(start, end)
}
const view = between(instances, 'function instanceView(', 'export function instanceInputHash')
function evaluate(text, adjust) {
  const roleRows = ['a', 'b'].map(id => ({
    roleId: 'core' + id, holdingId: id, role: 'core', managementState: 'managed',
    managedSliceId: 'slice' + id, quantity: '100',
  }))
  const accountId = 'acct', strategyKey = 'industry_etf_rotation_cn'
  const allocations = roleRows.map(row => ({
    accountId, strategyKey, sliceId: row.managedSliceId, holdingId: row.holdingId,
    basketId: 'basket' + row.holdingId, allocatedQuantity: '100',
  }))
  const context = { assignment: { allocations },
    managedSlices: allocations.map(row => ({ ...row, instanceId: 'i' + row.holdingId })) }
  const instance = { instanceId: 'ia', basketId: 'basketa', strategyKey }
  const accepted = roleRows.map(({ holdingId }) => ({
    sourceKind: 'swing', sourceLegId: holdingId, leg: { holdingId, direction: 'buy' },
  }))
  const env = { accountId, instance, context, roleRows, accepted,
    evidenceByRun: new Map([['ra', {}]]), finalLegs: [], roleSell: new Map(),
    conflicts: [], legCodes: new Map(), blockers: [] }
  adjust(env)
  // Enter just after qualification. Both the view and the actual conflict branch come from source.
  const body = between(text, 'const directiveByHolding =', '// ------------------------------------------------------------------ cash and budget')
  const kept = runInNewContext(stripTypeScriptTypes(view + `
    const runs = [{ id: 'ra', instanceId: instance.instanceId, status: 'succeeded', advice: { legs: [] } }]
    const viewByRun = new Map([['ra', instanceView(context, instance)]])
    const units = BigInt, identityKey = leg => leg.sourceLegId, add = code => blockers.push(code)
    const roleById = new Map(roleRows.map(row => [row.roleId, row]))
    ${body}
    acceptedAfterConflict.map(leg => leg.sourceLegId).join('')
  `), env, { timeout: 250, contextCodeGeneration: { strings: false, wasm: false } })
  return [kept, ...env.conflicts.map(row => row.holdingId + ':' + row.code)]
}

const pending = ['','a:CORE_DIRECTIVE_PENDING','b:CORE_DIRECTIVE_PENDING']
const onlyA = ['a','b:CORE_DIRECTIVE_PENDING']
const both = ['ab']
const cases = [
  ['qualified A only', () => {}, both, onlyA],
  ['no evidence', e => e.evidenceByRun.clear(), pending, pending],
  ['ambiguous', ({ roleRows }) => {
    roleRows[0].quantity = '50'
    roleRows.push({ ...roleRows[0], roleId: 'extra' })
  }, both, pending],
  ['paused', e => { e.roleRows[0].managementState = 'paused' },
    ['b','a:CORE_SUSPEND_VS_SWING_BUY'], ['','a:CORE_SUSPEND_VS_SWING_BUY',onlyA[1]]],
  ['explicit sale', e => {
    e.finalLegs.push({ sourceKind: 'core', roleId: 'corea', sourceLegId: 'z', leg: { holdingId: 'a', direction: 'sell' } })
    e.roleSell.set('corea', 100n)
  }, ['b','a:CORE_SELL_VS_SWING_BUY'], ['','a:CORE_SELL_VS_SWING_BUY',onlyA[1]]],
  ['unbound', ({ roleRows }) => {
    roleRows[0].managedSliceId = null
    roleRows[0].managementState = 'legacy'
  }, both, pending],
  ['legacy view', e => {
    delete e.context.managedSlices
    e.instance.instanceId = 'legacy:aaaaaaaaaaaaaaaaaaaaaaaa'
  }, both, onlyA],
  ['two holdings of one instance', ({ context }) => {
    context.managedSlices[1].instanceId = 'ia'
    context.managedSlices[1].basketId = context.assignment.allocations[1].basketId = 'basketa'
  }, both, both],
  ['wrong holding', e => { e.roleRows[0].managedSliceId = 'sliceb' }, both, pending],
  ['foreign account', e => { e.context.assignment.allocations[0].accountId = 'other' }, both, pending],
]
for (const [name, adjust, before, after] of cases) test(name, () => {
  assert.deepEqual(evaluate(original, adjust), before)
  assert.deepEqual(evaluate(patched, adjust), after)
})
