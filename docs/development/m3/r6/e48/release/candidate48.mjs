// candidate48.mjs —— P8 可安装清单重算核心（纯函数；只用内置模块，不写文件、不联网、不碰库）。
//
// 真实 prior、注入的可信原模块与独立集成由 L0 负责；本文件只实现核心：
//   deriveCandidate({ priorBytes, changesObserved, tools, plan, steps, layout, compact, layer })
// priorBytes 是 rollback-scope.json 的 contract.rows.sha256（fa5d3fee…，1114787 字节）所钉的
// K11LR 完整 3127 行 JSON 缓冲，先核字节长度与摘要再解析；changesObserved 是联合编译实得的
// changed 数组（顺序无关，name 是 routes/position.js 这样的相对名）。五件变更的 name 与前后
// 元数据是模块内固定值，不信任 caller；行路径只由固定表拼一次 backend/dist/。
// 行数、三腿动作与保留、N/C/R 层、layout、compact 一律由传入的原模块重算，不猜动作；
// 旧清单不变量用同一批原模块对 prior 再算一遍后与新状态逐项比对，不复制老清单常量。

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const DIST = 'backend/dist/'
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

export const scope = 'K11L-R + C48'
export const prior = freeze({
  sha256: 'fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d',
  bytes: 1114787,
  count: 3127,
})

// 五件变更：name 与修前/修后整文件摘要、尺寸，模块内固定值。
export const changes = freeze([
  ['services/investment-workflow/twoStrategyApplicationService.js.map', '80822e985da5c8d506bbdc7cfb62d2166bb85240f282ab229c0f30bbed1c8619', 557098, '631e8cc1a6bf126c12cf8b15a48cc3bb0ef5e37217598ed5a1ee50854e9352aa', 557168],
  ['services/investment-workflow/twoStrategyApplicationService.js', '0d998b2f2310c52de295718c93d824474cbf0c3c830c407bc486e2fe1ce147d9', 561398, 'cfd2cef03ee5d6e69e2961c05764f77173140c20c8634d92caa985a53c27c0fd', 561468],
  ['routes/position.js.map', '38a7733b3f5d92d1b938978ca88918ff33b1710d07dab25f1bffb369e2c72092', 10160, '383ea10867b1ff21a141fb99a5037d0a4197e50c68ba1f31e17e230b021e9896', 10484],
  ['routes/position.js', '125087ae8e44432607d67c2478ab13d61eb0529344a106e85ecd12258845e980', 10168, '7cb8ccc716ac0fb15518f53b5d614060dfbc5a9dbebad8a92c4abfad4cd81d8a', 10753],
  ['routes/position.d.ts.map', '2d7eb2b1e63fd907cd86e243de91c2934205d13c9fd70cb954e56f1d0648148f', 206, '9fb8ad5e400b496d3057b46cc7c9443ec7466fea9a1ed335df7c16f0a64e91cb', 206],
].map(([name, beforeSha, beforeBytes, afterSha, afterBytes]) => ({
  name,
  before: { sha256: beforeSha, bytes: beforeBytes },
  after: { sha256: afterSha, bytes: afterBytes },
})))

const reorder = (current, next) => Object.fromEntries(Object.keys(current).map(key =>
  [key, key === 'sha256' ? next.sha256 : key === 'bytes' ? next.bytes : current[key]]))

// name 以相对名为准；带一次 backend/dist/ 前缀也只剥一次，其余一律越界或多余。
const safeName = name => typeof name === 'string' && name.length > 0 && !name.startsWith('/')
  && !name.includes('\\') && !name.includes('\0') && !/^[A-Za-z]:/.test(name)
  && !name.split('/').some(part => part === '' || part === '.' || part === '..')

// 变更验证：顺序无关；重复、多余、缺件、越界、前后值或尺寸不符一律拒绝。
export function validateChanges(observed) {
  assert(Array.isArray(observed), 'changesObserved 必须是数组')
  const seen = new Set()
  const picked = []
  for (const item of observed) {
    assert(item && typeof item === 'object' && !Array.isArray(item), '变更项必须是对象')
    const { name, before, after } = item
    assert(safeName(name), '越界: ' + name)
    const key = name.startsWith(DIST) ? name.slice(DIST.length) : name
    assert(!seen.has(key), '重复: ' + name)
    seen.add(key)
    const fixed = changes.find(change => change.name === key)
    assert(fixed, '多余: ' + name)
    for (const [side, value] of [['before', before], ['after', after]]) {
      assert(value && typeof value === 'object' && !Array.isArray(value), side + ' 必须是对象')
      assert(/^[a-f0-9]{64}$/.test(value.sha256), side + ' 摘要格式: ' + name)
      assert(Number.isSafeInteger(value.bytes) && value.bytes >= 0, side + ' 尺寸越界: ' + name)
      assert.equal(value.sha256, fixed[side].sha256, side + ' 值不符: ' + name)
      assert.equal(value.bytes, fixed[side].bytes, side + ' 值不符: ' + name)
    }
    picked.push(fixed)
  }
  for (const change of changes) assert(seen.has(change.name), '缺件: ' + change.name)
  return picked
}

const treesOf = list => Object.fromEntries(['N', 'C', 'R'].map(role =>
  [role, new Map(list.filter(row => row[role]).map(row => [row.path, row[role]]))]))

export const rebuild = async (deps, list) => {
  const trees = treesOf(list)
  const planned = await deps.plan(deps.tools, trees)
  assert.deepEqual(planned.rows, list, 'planner 重算结果与清单不一致')
  const slots = deps.layout(list, deps.steps)
  return {
    layers: { N: deps.layer(trees.N), C: deps.layer(trees.C), R: deps.layer(trees.R) },
    legs: planned.legs,
    summary: planned.summary,
    slots: slots.summary,
    budget: deps.compact(slots).budget,
  }
}

const signature = leg => JSON.stringify(leg.changes.map(op => [op.path, op.before ? 1 : 0, op.after ? 1 : 0]))

// 行级接口也必须核回原底账，不能用节选清单生成签收结果。
export async function deriveFromRows(input) {
  const { rows, changesObserved, tools, plan, steps, layout, compact, layer } = input ?? {}
  assert(Array.isArray(rows), 'rows 必须是数组')
  for (const [name, value] of Object.entries({ plan, steps, layout, compact, layer })) {
    assert.equal(typeof value, 'function', name + ' 必须是函数')
  }
  assert.equal(typeof tools, 'string', 'tools 必须是字符串')
  const paths = new Set()
  for (const row of rows) {
    assert(row && typeof row === 'object' && typeof row.path === 'string', '行必须是带 path 的对象')
    assert(!paths.has(row.path), '路径重复: ' + row.path)
    paths.add(row.path)
  }
  const picked = validateChanges(changesObserved)
  const was = structuredClone(rows)
  const next = structuredClone(rows)
  for (const change of picked) {
    const hits = next.filter(row => row.path === DIST + change.name)
    assert.equal(hits.length, 1, 'C 行不唯一: ' + change.name)
    assert.deepEqual(hits[0].C, change.before, '修前值与 C 不符: ' + change.name)
    hits[0].C = reorder(hits[0].C, change.after)
  }
  let moved = 0
  for (let index = 0; index < next.length; index += 1) {
    if (JSON.stringify(was[index]) === JSON.stringify(next[index])) continue
    moved += 1
    const { C: _was, ...restWas } = was[index]
    const { C: _now, ...restNow } = next[index]
    assert.deepEqual(restNow, restWas, 'N/R 或路径被改动: ' + next[index].path)
  }
  assert.equal(moved, picked.length, '变更行数不符')
  assert.equal(sha(JSON.stringify(was)), prior.sha256, '行级底账不符')
  const deps = { tools, plan, steps, layout, compact, layer }
  const old = await rebuild(deps, was)
  const now = await rebuild(deps, next)
  const delta = picked.reduce((sum, change) => sum + change.after.bytes - change.before.bytes, 0)
  assert.deepEqual(now.layers.N, old.layers.N, 'N 层变化')
  assert.deepEqual(now.layers.R, old.layers.R, 'R 层变化')
  assert.equal(now.layers.C.files, old.layers.C.files, 'C 层文件数变化')
  assert.equal(now.layers.C.bytes, old.layers.C.bytes + delta, 'C 层字节差不符')
  assert.notEqual(now.layers.C.digest, old.layers.C.digest, 'C 层摘要未变')
  assert.equal(now.summary.count, old.summary.count, '行数变化')
  assert.deepEqual(now.summary.trees, old.summary.trees, '树规模变化')
  assert.notEqual(now.summary.rows.sha256, old.summary.rows.sha256, '清单摘要未变')
  assert.equal(now.summary.rows.bytes, old.summary.rows.bytes, '清单字节数变化')
  assert.equal(now.legs.length, old.legs.length, '腿数变化')
  now.legs.forEach((leg, index) => {
    const before = old.legs[index]
    const s = now.summary.legs[index]
    const o = old.summary.legs[index]
    assert.deepEqual([s.from, s.to], [o.from, o.to], '腿方向变化')
    for (const key of ['actions', 'create', 'replace', 'remove', 'reuse', 'retain', 'last']) {
      assert.equal(s[key], o[key], key + ' 变化')
    }
    assert.deepEqual(leg.retain, before.retain, 'retain 变化')
    assert.deepEqual(leg.reuse, before.reuse, 'reuse 变化')
    assert.equal(signature(leg), signature(before), '动作集合变化')
    assert.notEqual(s.digest, o.digest, '腿摘要未变')
  })
  for (const key of ['N', 'R', 'add', 'save']) assert.deepEqual(now.slots[key], old.slots[key], key + ' 槽变化')
  assert.equal(now.slots.C.files, old.slots.C.files, 'C 槽文件数变化')
  assert.notEqual(now.slots.C.hash, old.slots.C.hash, 'C 槽摘要未变')
  assert.deepEqual(now.budget, old.budget, 'budget 变化')
  const manifest = {
    scope,
    ledgerBefore: prior.sha256,
    changes,
    N: now.layers.N,
    C: now.layers.C,
    R: now.layers.R,
    contract: now.summary,
    slots: now.slots,
    budget: now.budget,
  }
  assert.equal(JSON.stringify(manifest).includes('"/'), false, '清单含绝对路径')
  return { rows: next, manifest, was: old }
}

export async function deriveCandidate(input) {
  const { priorBytes } = input ?? {}
  assert(Buffer.isBuffer(priorBytes) || priorBytes instanceof Uint8Array, 'priorBytes 必须是字节缓冲')
  const bytes = Buffer.from(priorBytes)
  assert.equal(bytes.length, prior.bytes, '原字节长度不符')
  assert.equal(sha(bytes), prior.sha256, '错误底账')
  const rows = JSON.parse(bytes.toString('utf8'))
  assert(Array.isArray(rows) && rows.length === prior.count, '行数不符')
  const out = await deriveFromRows({ ...input, rows })
  assert.deepEqual(out.was.summary.rows, { sha256: prior.sha256, bytes: prior.bytes }, '旧底账与 planner 不一致')
  return { rows: out.rows, manifest: out.manifest }
}
