// Pure export-side checks for the B107 per-path change inventory. No planner, no I/O.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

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

// Offline only. Bind the export to an independent receipt, not to its own
// manifest. Observations come from a stable regular-file walk (path, pin);
// files outside the ledger need names only. Never project physical moves.
export function reviewPreimage(inventory, expectedSha, observations) {
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
  assert.equal(digest(inventory), expectedSha, 'UNBOUND_INVENTORY')
  assert.equal(inventory.scope, 'isolated-change-inventory')
  const { rows, legs } = inventory
  const ledger = new Map(rows.map(row => [row.path, row]))
  const seen = new Map(observations)
  assert.equal(seen.size, observations.length, 'DUPLICATE_OBSERVATION')

  // On the target volume a parent can alias another directory or a file.
  const files = new Set([...ledger.keys(), ...seen.keys()])
  const spellings = new Map()
  for (const path of files) {
    let prefix = ''
    for (const part of path.split('/')) {
      assert(/^[\w@.-]+$/.test(part) && !part.endsWith('.') &&
        !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part), 'INVALID_PATH')
      assert(!files.has(prefix), 'FILE_AS_DIRECTORY')
      prefix = prefix ? prefix + '/' + part : part
      const key = prefix.toLowerCase()
      assert(!spellings.has(key) || spellings.get(key) === prefix, 'PATH_ALIAS')
      spellings.set(key, prefix)
    }
  }

  for (const row of rows) {
    if (row.N) assert.deepEqual(seen.get(row.path), row.N, 'N_PREIMAGE')
  }
  const keep = new Set(), outside = []
  for (const [path, pin] of seen) {
    const row = ledger.get(path)
    if (row?.N) continue
    assert(path.startsWith('frontend/dist/'), 'UNEXPECTED_EXECUTABLE')
    if (!row) { outside.push(path); continue }
    assert(row.C || row.R, 'NO_TARGET')
    for (const target of [row.C, row.R]) {
      if (target) assert.deepEqual(pin, target, 'COLLISION')
    }
    keep.add(path)
  }

  // A pre-existing file stays owned by the original installation even when
  // the clean-root ledger would remove it on rollback or reuse it on return.
  const owned = path => !keep.has(path)
  const stages = legs.map(({ from, to, changes, reuse, retain }) => {
    const applied = changes.filter(op => owned(op.path))
    for (const { path, before, after } of applied) {
      assert.deepEqual(seen.get(path) ?? null, before, 'BEFORE_IMAGE')
      if (after) seen.set(path, after)
      else seen.delete(path)
    }
    const retained = new Set(retain.filter(owned))
    for (const row of rows) {
      const wanted = row[to] ?? (keep.has(row.path) ? row.C ?? row.R : retained.has(row.path) ? row[from] : null)
      assert.deepEqual(seen.get(row.path) ?? null, wanted, 'AFTER_IMAGE')
    }
    assert.equal(applied.at(-1)?.path, 'frontend/dist/index.html', 'INDEX_LAST')
    return { from, to, changes: applied.length, digest: digest(applied),
      reuse: reuse.filter(owned).length, retain: retained.size }
  })
  return { scope: 'preimage-review-only', inventorySha: expectedSha, preserved: [...keep].sort(),
    outsideCount: outside.length, outsideNamesSha: digest(outside.sort()), stages }
}
