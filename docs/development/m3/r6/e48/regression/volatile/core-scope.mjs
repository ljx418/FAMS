// P20 · 同花顺协调：空建议不得替其它实例背书。
// 纯文本变换：只吃原文文本并返回文本；不执行驱动、不编译、不写盘、不发请求。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export const PINNED = 'e4c36ace70253ceef50f1574d372a86e8320f11cd51ba9b63625c5faef33eb4c'

const sha = (value) => createHash('sha256').update(value).digest('hex')

// 唯一锚点一：替换后不再使用的账户级声明。
export const DECLARATION = "  const coreHoldings = new Set(roleRows.filter(row => row.role === 'core').map(row => row.holdingId))\n"

// 唯一锚点二：原空建议段，按账户级 coreHoldings 放行。
export const ORIGINAL_BLOCK = [
  '  // A qualified run whose advice is empty means "no adjustment in this round" for the',
  '  // core holdings of that instance, and only for such a run.',
  '  for (const run of runs) {',
  "    if (run.status !== 'succeeded' || !run.advice || run.advice.legs.length) continue",
  '    if (!evidenceByRun.has(run.id)) continue',
  '    for (const holdingId of coreHoldings) {',
  "      if (!directiveByHolding.has(holdingId)) directiveByHolding.set(holdingId, 'maintain')",
  '    }',
  '  }',
  '',
].join('\n')

// 替换段：只对该 run 自己实例的核心持仓放行；JS 兼容写法，无类型标注，便于内存执行片段。
export const SCOPED_BLOCK = [
  '  // A qualified run whose advice is empty means "no adjustment in this round" for the',
  '  // core holdings of that instance, and only for such a run. The scope comes from the',
  '  // re-verified view of the run: the slices of that instance, the same account and the',
  '  // same holding. An unbound, unmatched or ambiguous core role is never inferred.',
  '  for (const run of runs) {',
  "    if (run.status !== 'succeeded' || !run.advice || run.advice.legs.length) continue",
  '    if (!evidenceByRun.has(run.id)) continue',
  '    const view = viewByRun.get(run.id)',
  '    if (!view || view.instanceId !== run.instanceId) continue',
  '    const allocations = view.assignment?.allocations ?? []',
  "    for (const holdingId of new Set(roleRows.filter(row => row.role === 'core').map(row => row.holdingId))) {",
  "      const rows = roleRows.filter(row => row.role === 'core' && row.holdingId === holdingId)",
  '      if (rows.length !== 1) continue',
  '      const row = rows[0]',
  '      if (!row.managedSliceId) continue',
  '      const bound = allocations.filter(allocation => allocation.sliceId === row.managedSliceId',
  '        && allocation.holdingId === holdingId && allocation.accountId === accountId)',
  '      if (bound.length !== 1) continue',
  "      if (!directiveByHolding.has(holdingId)) directiveByHolding.set(holdingId, 'maintain')",
  '    }',
  '  }',
  '',
].join('\n')

function once(text, key) {
  const index = text.indexOf(key)
  assert(index >= 0 && index === text.lastIndexOf(key), 'anchor must occur exactly once')
  return index
}

export function patchSource(text) {
  assert.equal(typeof text, 'string')
  assert.equal(sha(text), PINNED, 'expected the pinned planCoordination source')
  once(text, DECLARATION)
  once(text, ORIGINAL_BLOCK)
  assert.equal(SCOPED_BLOCK.includes('coreHoldings'), false)
  return text.replace(DECLARATION, () => '').replace(ORIGINAL_BLOCK, () => SCOPED_BLOCK)
}
