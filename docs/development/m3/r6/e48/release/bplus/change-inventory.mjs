// Pure export-side checks for the B107 per-path change inventory. No planner, no I/O.
import assert from 'node:assert/strict'

// The three legs of the isolated plan, in order. Move counts are never hard coded.
const SEGMENTS = [['N', 'C'], ['C', 'R'], ['R', 'C']]
const MOVE_FIELDS = ['from', 'to', 'sha']

// node candidate-plan.mjs WORK  |  node candidate-plan.mjs --changes WORK
export function parseArgs(argv) {
  const changes = argv[2] === '--changes'
  assert.equal(argv.length, changes ? 4 : 3, 'node candidate-plan.mjs [--changes] WORK')
  const work = argv[changes ? 3 : 2]
  assert(typeof work === 'string' && work.length > 0 && !work.startsWith('-'), 'UNKNOWN_ARGUMENT')
  return { changes, work }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Re-checks the already verified plan at export time, then returns the inventory.
// Only scope plus manifest, rows, legs and moves leave this function.
export function changeInventory(plan, helpers) {
  const { deps, rows, legs, manifest } = plan
  const { pin, sha } = helpers
  assert(Array.isArray(rows) && Array.isArray(legs), 'MALFORMED_PLAN')
  assert.deepEqual(pin(Buffer.from(JSON.stringify(rows))), manifest.contract.rows)
  assert.equal(rows.length, manifest.contract.count)
  // Dense per-index review of the three legs; a hole must never skip a digest.
  assert.equal(legs.length, SEGMENTS.length)
  assert.equal(manifest.contract.legs.length, SEGMENTS.length)
  for (let i = 0; i < SEGMENTS.length; i += 1) {
    const leg = legs[i]
    assert(isRecord(leg), 'MISSING_LEG:' + i)
    assert.deepEqual([leg.from, leg.to], SEGMENTS[i], 'WRONG_SEGMENT:' + i)
    const entry = manifest.contract.legs[i]
    assert(isRecord(entry) && typeof entry.digest === 'string', 'MISSING_LEG_DIGEST:' + i)
    assert.equal(sha(JSON.stringify(leg)), entry.digest, 'LEG_DIGEST:' + i)
  }
  const layout = deps.layout(rows, deps.steps)
  assert.deepEqual(layout.summary, manifest.slots)
  const compact = deps.compact(layout)
  assert.deepEqual(compact.budget, manifest.budget)
  const { moves, budget } = compact
  assert(Array.isArray(moves) && isRecord(budget) && Array.isArray(budget.moves), 'MISSING_MOVES')
  assert.equal(moves.length, SEGMENTS.length)
  assert.equal(budget.moves.length, SEGMENTS.length)
  // Physical moves stay separate from logical changes; only shape and counts are checked.
  for (let i = 0; i < SEGMENTS.length; i += 1) {
    const segment = moves[i]
    const expected = budget.moves[i]
    assert(Array.isArray(segment), 'MISSING_SEGMENT:' + i)
    assert(Number.isInteger(expected) && expected >= 0, 'MISSING_MOVE_COUNT:' + i)
    assert.equal(segment.length, expected, 'MOVE_COUNT:' + i)
    for (let j = 0; j < segment.length; j += 1) {
      const move = segment[j]
      assert(isRecord(move), 'EMPTY_MOVE:' + i + ':' + j)
      for (const key of MOVE_FIELDS) {
        assert(typeof move[key] === 'string' && move[key].length > 0, 'MISSING_MOVE_FIELD:' + i + ':' + j + ':' + key)
      }
    }
  }
  return { scope: 'isolated-change-inventory', manifest, rows, legs, moves }
}
