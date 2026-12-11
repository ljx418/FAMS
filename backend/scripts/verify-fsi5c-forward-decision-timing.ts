import assert from 'node:assert/strict'
import { classifyDecisionSessions } from '../src/services/investment-workflow/forwardSessionLedger.js'

const freezeDate = '2026-10-16'
const confirmed = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22']
const completed = (tradingDate: string, completedAt: string, inputHash = `hash-${tradingDate}`) => ({
  tradingDate,
  completedAt: new Date(completedAt),
  inputHash,
})

const result = classifyDecisionSessions([
  completed('2026-10-16', '2026-10-16T09:00:00.000Z'),
  completed('2026-10-19', '2026-10-20T01:29:59.999Z'),
  completed('2026-10-20', '2026-10-21T01:30:00.000Z'),
  completed('2026-10-21', '2026-10-21T12:00:00.000Z', 'revision-a'),
  completed('2026-10-21', '2026-10-21T12:01:00.000Z', 'revision-b'),
  completed('2026-10-22', '2026-10-22T12:00:00.000Z'),
], confirmed, freezeDate)

assert.deepEqual(result.decisionDates, ['2026-10-19'], 'completion before the next confirmed open is forward')
assert.deepEqual(result.delayedDecisionDates, ['2026-10-20'], 'completion at or after the next open is delayed')
assert.deepEqual(result.ambiguousDecisionDates, ['2026-10-21'], 'divergent completed revisions are ambiguous')
assert.deepEqual(result.pendingDecisionDates, ['2026-10-22'], 'no later confirmed session remains pending')

const missingCompletion = classifyDecisionSessions([
  { tradingDate: '2026-10-20', completedAt: null, inputHash: 'same' },
], confirmed, freezeDate)
assert.deepEqual(missingCompletion.pendingDecisionDates, ['2026-10-20'], 'missing completion time never becomes forward')

console.log(JSON.stringify({ status: 'passed', testsPassed: 5, testsFailed: 0, result }, null, 2))
