// Use the original planner for N -> C -> R -> C. Verify retained assets across legs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export const pin = bytes => ({ sha256: sha(bytes), bytes: bytes.length })
export function read(file, hash) {
  const stat = fs.lstatSync(file)
  assert(stat.isFile() && fs.realpathSync(file) === file, path.basename(file))
  const bytes = fs.readFileSync(file)
  if (hash) assert.equal(sha(bytes), hash, path.basename(file))
  return bytes
}

export async function plan(tools, trees) {
  const compareFile = path.join(tools, 'compare.mjs')
  const stepsFile = path.join(tools, 'steps.mjs')
  read(compareFile, '1e08eb0315faba19aa91ec9d963844f3b106f1d5af8048f1e8375ce1b223c4a5')
  read(stepsFile, '186a75a8e5b1f3f34fe2c228ed7336ad649c5e0a7e2ca107ad9c3b2f33e64086')
  const { compare } = await import(pathToFileURL(compareFile))
  const { steps } = await import(pathToFileURL(stepsFile))
  const rows = compare(trees)
  const state = new Map(trees.N)
  const legs = []
  for (const [from, to] of [['N', 'C'], ['C', 'R'], ['R', 'C']]) {
    const { actions, retain } = steps(rows, from, to)
    const changes = [], reuse = []
    for (const op of actions) {
      const existing = state.get(op.path) ?? null
      if (!op.before && existing && op.path.startsWith('frontend/dist/assets/')) {
        assert.deepEqual(existing, op.after, 'retained asset changed: ' + op.path)
        reuse.push(op.path)
        continue
      }
      assert.deepEqual(existing, op.before, op.path)
      if (op.after) state.set(op.path, op.after)
      else state.delete(op.path)
      changes.push(op)
    }
    assert.equal(changes.at(-1).path, 'frontend/dist/index.html')
    for (const [name, wanted] of trees[to]) assert.deepEqual(state.get(name), wanted, name)
    for (const name of state.keys()) assert(trees[to].has(name) || retain.includes(name), name)
    for (const name of retain) assert.deepEqual(state.get(name), trees[from].get(name), name)
    legs.push({ from, to, changes, reuse, retain })
  }
  return { rows, legs, summary: {
    rows: pin(Buffer.from(JSON.stringify(rows))),
    count: rows.length,
    trees: Object.fromEntries(Object.entries(trees).map(([name, map]) => [name, map.size])),
    legs: legs.map(leg => ({
      from: leg.from, to: leg.to, digest: sha(JSON.stringify(leg)),
      actions: leg.changes.length, create: leg.changes.filter(a => !a.before).length,
      replace: leg.changes.filter(a => a.before && a.after).length,
      remove: leg.changes.filter(a => !a.after).length, reuse: leg.reuse.length, retain: leg.retain.length,
      last: leg.changes.at(-1).path
    }))
  } }
}
