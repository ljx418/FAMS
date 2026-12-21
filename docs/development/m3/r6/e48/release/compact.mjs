// Space is saved by renaming exact matches, not links or an overlay. A
// checkpoint reconstructs the preimage of every moved AND untouched file.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const kib = entry => 4 * Math.ceil(entry.bytes / 4096)
const asset = p => p.startsWith('frontend/dist/assets/')
const slot = (role,p) => role + '/' + p
const names = tree => Object.keys(tree).sort()
const blocks = tree => Object.values(tree).reduce((n,row)=>n+kib(row),0)

export function compact(plan) {
  const {N,C,R,add,save} = plan
  const common = names(N).filter(p => C[p]?.sha256 === N[p].sha256 && R[p]?.sha256 === N[p].sha256
    && (asset(p) || (p.startsWith('backend/dist/') && kib(N[p]) >= 8)))
  const shared = new Set(common)
  const retained = names(add).filter(asset)
  for (const p of retained) {
    assert(!N[p] && !save[p])
    assert.equal(C[p].sha256,R[p].sha256)
    assert.equal(C[p].bytes,R[p].bytes)
  }
  const filter = (tree,omit) => Object.fromEntries(Object.entries(tree).filter(([p])=>!omit(p)))
  const candidate = filter(C,p=>shared.has(p))
  const delta = filter(add,asset)
  const changes = []
  const op = (from,to,p,meta) => ({from:slot(from,p),to:slot(to,p),sha:meta.sha256})
  for (const p of names(delta)) {
    assert.equal(Boolean(N[p]),Boolean(save[p]))
    if (save[p]) changes.push(op('base','undo',p,save[p]))
    changes.push(op('delta','base',p,delta[p]))
  }
  const union = [...common,...retained]
  const moves = [
    common.map(p=>op('base','next',p,C[p])),
    [...changes,...union.map(p=>op('next','base',p,C[p]))],
    union.map(p=>op('base','next',p,C[p])),
  ]
  const trees = {base:N,next:candidate,delta,undo:{}}
  const budget = { kib:Object.values(trees).reduce((n,t)=>n+blocks(t),0),
    consolidated:common.length, retained:retained.length, moves:moves.map(list=>list.length) }
  return {trees,moves,budget}
}

export function inventory(files) {
  return digest([...files].sort(([a],[b])=>a<b?-1:a>b?1:0))
}

// A replacement shares a pathname with the old file but NOT its digest.
// Only a contiguous prefix of the sealed actions is a restartable state.
export function resumeAt(moves,actual,expected) {
  let count = 0
  for (const [i,m] of moves.entries()) {
    const source = actual.get(m.from)?.sha === m.sha
    const dest = actual.get(m.to)?.sha === m.sha
    assert.notEqual(source,dest,'move missing or ambiguous')
    if (dest) {
      assert.equal(count,i,'non-contiguous move sequence')
      count++
    }
  }
  const restored = new Map(actual)
  for (let i=count-1;i>=0;i--) {
    const m = moves[i]
    assert(!restored.has(m.from) && restored.get(m.to)?.sha === m.sha)
    restored.set(m.from,restored.get(m.to))
    restored.delete(m.to)
  }
  assert.equal(inventory(restored),expected,'preimage or inode changed')
  return count
}

export function direction(stage,pins,observed) {
  assert([1,2,3].includes(stage))
  const {base,next,delta,undo} = pins
  const ids = [base,next,delta,undo]
  assert.equal(new Set(ids).size,4)
  assert(ids.every(v=>typeof v==='string' && /^\d+:\d+$/.test(v)))
  assert.equal(new Set(ids.map(v=>v.split(':')[0])).size,1)
  assert.equal(observed.delta,delta)
  assert.equal(observed.undo,undo)
  const side = observed.active === base ? 'base' : observed.active === next ? 'next' : null
  if (!side) assert.equal(observed.active,null)
  for (const name of ['base','next']) assert.equal(observed[name],side===name?null:pins[name])
  const from = stage===2?'next':'base', to = stage===2?'base':'next'
  return {from,to,side}
}

export function phase(stage,pins,observed,moves,actual,expected) {
  const {from,to,side} = direction(stage,pins,observed)
  const offset = resumeAt(moves,actual,expected)
  if (side===from) assert.equal(offset,0)
  if (side===to) assert.equal(offset,moves.length)
  return {from,to,side,offset}
}
