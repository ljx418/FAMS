// S1 增量装配的纯函数：批次闸门、已提交的最小差分表与固定摘要、8 项后端前后像的正逆核验。
// 不读工作区源码、不读期望文件、不联网、无副作用；只被 bplus-check.mjs 与本包自测引用。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const order = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0
const Q = String.fromCharCode(39)
const NL = String.fromCharCode(10)

// 显式独立选项：新三位批 >= 126；旧 --sealed-assembly 与旧 107 的分派不受影响。
export const S1_ASSEMBLY_OPTION = '--sealed-s1-assembly'
export const S1_ASSEMBLY_MIN_BATCH = 126

// 目标仅 C：分析服务 4 件替换、来源模块 4 件新增；声明与映射都在内。
export const S1_TARGETS = Object.freeze([
  { path: 'backend/dist/services/review/alipayTransitionAnalysis.d.ts',
    before: { sha256: '5d6db9badfbf0cd40ab708c6390557201fb9bfb42001fc5db29fcef720cd0e4f', bytes: 194 },
    after: { sha256: '767dfe371f2515fc66acc65bea1c9e215a51678c8447521e3ee4ea8364e10ba3', bytes: 552 } },
  { path: 'backend/dist/services/review/alipayTransitionAnalysis.d.ts.map',
    before: { sha256: '53c77d996047c99aa731df81804d4e6f7827dc0ae76e8ec2ffcae1a95188adc3', bytes: 213 },
    after: { sha256: '814a3dbb2bd8c588bdf23b396d4fbbc084c040755238c45aae8c59b07442553f', bytes: 364 } },
  { path: 'backend/dist/services/review/alipayTransitionAnalysis.js',
    before: { sha256: 'eb54e11b2228ad32d28bbb25038b9accd170b5a8bb9ab95c376897086e16c421', bytes: 6129 },
    after: { sha256: '49f815ffd379df1cef3def37c6b266ef521efe7efa983502630ed6e674d879ab', bytes: 14799 } },
  { path: 'backend/dist/services/review/alipayTransitionAnalysis.js.map',
    before: { sha256: '831f6b9582ab0450c5e542de7c821bd9fa433bc92408dd121783eab9274e24af', bytes: 5851 },
    after: { sha256: '0cbc20ab1b964382b1d51aed7647df4b992c0adfa3f6d901ead6ca8643852443', bytes: 12352 } },
  { path: 'backend/dist/services/review/alipayTransitionSource.d.ts', before: null,
    after: { sha256: '4117216979aec314fb8568cd0a1ca67100af9f41d8bc38f0f5a5d07d6ec04f25', bytes: 1024 } },
  { path: 'backend/dist/services/review/alipayTransitionSource.d.ts.map', before: null,
    after: { sha256: 'ae0a5842d2d8ef83b2e056251993f404678b9c64eb000bec71c123a0450178f5', bytes: 1137 } },
  { path: 'backend/dist/services/review/alipayTransitionSource.js', before: null,
    after: { sha256: '7b2c6617483dd3a2e6c6d57f13983324ba60d974399038d84d5c66fa4db34c21', bytes: 8657 } },
  { path: 'backend/dist/services/review/alipayTransitionSource.js.map', before: null,
    after: { sha256: '398764b1ab25e41f74899b8db2f159d7f0c107ef8806bb4e5fd6fb914c5ae261', bytes: 8678 } },
])

// 已提交的固定摘要与最小差分表；核验只拿真实产物与它比对，不以它生成任何产物。
export const S1_EXPECTED = Object.freeze({
  priorLedger: 'fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d',
  priorRows: 'be2eb13cec18b0a630376b90bc13d6256ef5dd9ffb3d8d5f582c7ddfcba82858',
  scope: '0d345571960a7c5ce2cc561b9c6985e7c78480c8acefec041f931478bd858a97',
  delta: Object.freeze({ remove: 24, replace: 97 }),
  rows: Object.freeze({ sha256: 'fd4db025207a6dd2c55701c0275f54b6cb0bb0c253583121f76b1487accc364e', bytes: 1117444, count: 3139 }),
  trees: Object.freeze({ N: 2759, C: 2121, R: 2761 }),
  legs: Object.freeze([
    Object.freeze({ from: 'N', to: 'C', digest: '24e83b0c21b4bb3266a6a155b011e4c548abc1ebf99ee86209c43c698074588a',
      actions: 1994, create: 379, replace: 637, remove: 978, reuse: 0, retain: 39, last: 'frontend/dist/index.html' }),
    Object.freeze({ from: 'C', to: 'R', digest: '85bea14592cf107642b7a48bbf56d8172187a5be5da40d990837b67da4677a4d',
      actions: 1951, create: 979, replace: 637, remove: 335, reuse: 39, retain: 43, last: 'frontend/dist/index.html' }),
    Object.freeze({ from: 'R', to: 'C', digest: 'f02fdcbdcafec228300ce35c7ef8122576bcef93182716f650b8b9eb5338a632',
      actions: 1951, create: 335, replace: 637, remove: 979, reuse: 43, retain: 39, last: 'frontend/dist/index.html' }),
  ]),
  budget: Object.freeze({ kib: 62320, consolidated: 574, retained: 43, moves: Object.freeze([574, 651, 617]) }),
  layers: Object.freeze({
    N: Object.freeze({ files: 2704, bytes: 27999649, digest: '396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c' }),
    C: Object.freeze({ files: 2058, bytes: 25142916, digest: 'a754c6363530d04dffa99773a60634c04779d4739a4f2b63c6aade5c0c05caa7' }),
    R: Object.freeze({ files: 2706, bytes: 28054611, digest: 'c9c73b4e1d306cd9ed011c0194a3ce85ac476d64184c4412c1363198f848a334' }),
  }),
  slots: Object.freeze({
    N: Object.freeze({ files: 2759, hash: '916293da656a46cb94e36733da0cdb3eed6a8e8292ec8ae14ff04123a283b5d2', kib4: 38528 }),
    C: Object.freeze({ files: 2160, hash: '34e62eb09ac1736892d7d6189855fae2a03e9aba6d47a950b54e3ee79ae0ed1b', kib4: 38652 }),
    R: Object.freeze({ files: 2804, hash: 'a1b9df940d569bd3635ed31a4e4efbfed5f5ece8220e8cd1141c4387db8b9fde', kib4: 41980 }),
    add: Object.freeze({ files: 61, hash: '89d2bb35153c68ba26521880ae4c7180bcc940bc2731282ae2fb9d61795e20da', kib4: 3944 }),
    save: Object.freeze({ files: 16, hash: '176125295891ea7523361a85471ea5ce18bd0c4f1f512d08a7ca02c721dd0d9c', kib4: 492 }),
  }),
})

// 已提交的 delta 摘要；其口径无法由本包现有原件复算，装配侧须以同一口径核。
export const S1_DELTA_SHA = 'a612db9b4a293754f0a5ae73eb602b509d6954ce517bf3eff058ab3d6656171d'

// S1 源码侧的两件后像与正式差分：已提交的固定摘要；真实字节由隔离侧逐件核验，不以期望生成产物。
export const S1_ANALYSIS_PREIMAGE = '820543f30a2a40247d3dda37a0c4dd38eb7e92817b27269b7527701196790e91'
export const S1_ANALYSIS_POSTIMAGE = '8d5b1a8a95374610805c1f64e974271f587cb50129d198c16a323efaad790ddb'
export const S1_ANALYSIS_POSTIMAGE_BYTES = 14572
export const S1_MODULE_SHA = '7b71b05654464667de28506c9c54f1df1585d29f85889b19f3b9a7d0f6f9fb34'
export const S1_MODULE_BYTES = 9101
export const S1_PATCH_SHA = '52c79ae9c3a688f3d8bdaf6455561c294c36aae58f878fc9ca6382666f69ad67'
export const S1_PATCH_BYTES = 12368
// 相对 bplus-check.mjs 所在 release 目录的取件路径；按固定摘要读入，不复制依赖树。
export const S1_PATCH_FILE = '../regression/position/s1-history/alipayTransitionAnalysis.patch'
export const S1_MODULE_FILE = '../regression/position/s1-history/alipayTransitionSource.ts'
export const S1_OVERLAY_EXTRA = 2

export function assertS1Batch(id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id),
    'S1 assembly batch id must be 100..999 without a leading zero: ' + id)
  const n = Number(id)
  assert(Number.isInteger(n) && n >= S1_ASSEMBLY_MIN_BATCH,
    'S1 assembly batch id must be >= ' + S1_ASSEMBLY_MIN_BATCH + ': ' + id)
  return id
}

// 只认显式独立选项；其它选项一律 legacy，旧 --sealed-assembly 的分派逐字节不变。
export function s1AssemblyMode(id, option) {
  if (option !== S1_ASSEMBLY_OPTION) return 'legacy'
  assertS1Batch(id)
  return 'relocated'
}

export function s1RowsDigest(rows) {
  assert(Array.isArray(rows), 'rows must be an array')
  const sorted = [...rows].sort(order)
  const bytes = Buffer.from(JSON.stringify(sorted))
  return { sha256: sha(bytes), bytes: bytes.length, count: sorted.length }
}

// 与原 deltaOf 同口径的计数（仅核验用，不生成任何产物）。
export function s1DeltaCounts(ledger, rows) {
  assert(Array.isArray(ledger) && Array.isArray(rows), 'delta check needs two row tables')
  const base = new Map(ledger.map(row => [row.path, row]))
  const remove = new Set(base.keys())
  let replace = 0
  for (const row of rows) {
    remove.delete(row.path)
    if (JSON.stringify(base.get(row.path)) !== JSON.stringify(row)) replace++
  }
  return { remove: remove.size, replace }
}

// 原 compare.mjs 的固定语义：都空 equal，缺 a create，缺 b remove，sha256 与 bytes 都相同 equal，否则 replace。
export function s1Classify(a, b) {
  if (a == null && b == null) return 'equal'
  if (a == null) return 'create'
  if (b == null) return 'remove'
  return a.sha256 === b.sha256 && a.bytes === b.bytes ? 'equal' : 'replace'
}

function assertImage(entry, expected, label) {
  assert(entry !== null && typeof entry === 'object', label + ' must be an object')
  assert.equal(entry.sha256, expected.sha256, label + ' digest')
  assert.equal(entry.bytes, expected.bytes, label + ' bytes')
}

// 逐字段严格核验：期望里的每个键都必须是 actual 的自有非空值，缺键、空值与错值一律拒绝。
function assertFields(actual, expected, label) {
  assert(actual !== null && typeof actual === 'object' && !Array.isArray(actual), label + ' must be an object')
  for (const [key, value] of Object.entries(expected)) {
    const name = label + '.' + key
    assert(Object.prototype.hasOwnProperty.call(actual, key), name + ' must be present')
    const got = actual[key]
    assert(got !== undefined && got !== null, name + ' must not be empty')
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) assertFields(got, value, name)
    else assert.deepEqual(got, value, name)
  }
  return actual
}

// 8 项前后像的正逆核验：目标仅 C，一换一增；N、R 与前端不变；无错件、无漏件。
export function verifyS1Images(prior, rows, targets = S1_TARGETS) {
  assert(Array.isArray(prior) && Array.isArray(rows), 'S1 image check needs two row tables')
  const before = new Map(prior.map(row => [row.path, row]))
  const after = new Map(rows.map(row => [row.path, row]))
  assert.equal(before.size, prior.length, 'duplicate path in the sealed 107 rows')
  assert.equal(after.size, rows.length, 'duplicate path in the S1 rows')
  const wanted = new Map(targets.map(t => [t.path, t]))
  assert.equal(wanted.size, targets.length, 'duplicate S1 target path')
  for (const t of targets) {
    const from = before.get(t.path)
    const to = after.get(t.path)
    if (t.before === null) {
      assert.equal(from, undefined, 'an added S1 file must not exist in the 107 rows: ' + t.path)
    } else {
      assert(from, 'missing 107 row: ' + t.path)
      assertImage(from.C, t.before, 'S1 pre-image ' + t.path)
    }
    assert(to, 'missing S1 row: ' + t.path)
    assertImage(to.C, t.after, 'S1 post-image ' + t.path)
    if (t.before === null) {
      assert.equal(to.N, null, 'an added S1 row must keep N null: ' + t.path)
      assert.equal(to.R, null, 'an added S1 row must keep R null: ' + t.path)
    }
  }
  for (const [path, from] of before) {
    const to = after.get(path)
    assert(to, 'a 107 path disappeared from the S1 rows: ' + path)
    assert.deepEqual(to.N, from.N, 'N must remain unchanged: ' + path)
    assert.deepEqual(to.R, from.R, 'R must remain unchanged: ' + path)
    if (path.startsWith('frontend/')) assert.deepEqual(to.C, from.C, 'frontend must remain unchanged: ' + path)
    else if (!wanted.has(path)) assert.deepEqual(to.C, from.C, 'unexpected C change outside the S1 targets: ' + path)
  }
  for (const path of after.keys()) {
    if (before.has(path)) continue
    const t = wanted.get(path)
    assert(t && t.before === null, 'unexpected new path outside the S1 targets: ' + path)
  }
  // 派生列必须与原 compare.mjs 的 classify 语义一致：不得硬拷旧值，也不得错派生。
  for (const [path, row] of after) {
    assert.equal(row.forward, s1Classify(row.N, row.C),
      'S1 forward action must follow the original classify: ' + path)
    assert.equal(row.rollback, s1Classify(row.C, row.R),
      'S1 rollback action must follow the original classify: ' + path)
  }
  // 逆向：还原 4 件 C 的前像、去掉 4 件新增，再按同一 classify 重算派生列；
  // 必须逐行还原 107 的全部原行，不跳过任何一行，也不沿用 S1 行的派生值。
  const restored = new Map()
  for (const [path, to] of after) {
    const t = wanted.get(path)
    if (t && t.before === null) continue
    const from = before.get(path)
    assert(from, 'reverse needs a sealed 107 row: ' + path)
    const C = t ? from.C : to.C
    restored.set(path, { ...to, C, forward: s1Classify(to.N, C), rollback: s1Classify(C, to.R) })
  }
  assert.equal(restored.size, before.size, 'reverse must cover every 107 row')
  for (const [path, from] of before) {
    const back = restored.get(path)
    assert(back, 'reverse must keep every 107 path: ' + path)
    assert.deepEqual(back, from, 'reverse must restore the 107 row: ' + path)
  }
  for (const path of restored.keys()) {
    assert(before.has(path), 'reverse must not leave an extra path: ' + path)
  }
  return { replaced: targets.filter(t => t.before !== null).length, added: targets.filter(t => t.before === null).length }
}

// 整份 S1 计划核验：账本与 107 身份、8 项正逆、行表、delta、作用域与三段摘要。
// 全字段必须真实具备：缺字段、空值、数组空洞与错值一律拒绝；不得以 undefined 跳过，也不得 forEach 跳洞。
export function verifyS1Plan(input, expected = S1_EXPECTED) {
  assert(input !== null && typeof input === 'object' && !Array.isArray(input), 'S1 plan input must be an object')
  for (const key of ['ledger', 'prior', 'rows', 'scope', 'trees', 'layers', 'slots', 'budget', 'legs']) {
    assert(Object.prototype.hasOwnProperty.call(input, key), 'S1 plan input must carry ' + key)
    assert(input[key] !== undefined && input[key] !== null, 'S1 plan input must not leave ' + key + ' empty')
  }
  const { ledger, prior, rows, scope, trees, layers, slots, budget, legs } = input
  assert.equal(s1RowsDigest(ledger).sha256, expected.priorLedger, 'prior ledger identity')
  assert.equal(s1RowsDigest(prior).sha256, expected.priorRows, 'sealed 107 rows identity')
  const images = verifyS1Images(prior, rows)
  assert.deepEqual(images, { replaced: 4, added: 4 }, 'S1 image counts')
  assert.deepEqual(s1RowsDigest(rows), { sha256: expected.rows.sha256, bytes: expected.rows.bytes, count: expected.rows.count },
    'S1 rows identity')
  assert.deepEqual(s1DeltaCounts(ledger, rows), { remove: expected.delta.remove, replace: expected.delta.replace },
    'S1 delta counts')
  assert.equal(scope, expected.scope, 'S1 source scope')
  assertFields(trees, expected.trees, 'S1 trees')
  assertFields(layers, expected.layers, 'S1 layers')
  assertFields(slots, expected.slots, 'S1 slots')
  assertFields(budget, expected.budget, 'S1 budget')
  assert(Array.isArray(legs), 'S1 legs must be an array')
  assert.equal(legs.length, expected.legs.length, 'S1 legs length')
  // 逐索引查自有非空值与全部期望值：空洞（new Array(3)、delete legs[1]）不得被跳过。
  for (let i = 0; i < expected.legs.length; i++) {
    assert(Object.prototype.hasOwnProperty.call(legs, i), 'S1 legs[' + i + '] must be present')
    assertFields(legs[i], expected.legs[i], 'S1 legs[' + i + ']')
  }
  return { rows: expected.rows.sha256, delta: expected.delta, images }
}

export function assertS1DeltaDigest(digest) {
  assert.equal(digest, S1_DELTA_SHA, 'S1 delta digest')
  return digest
}

// 626 的封存 scope 复算：621 个基线钉子、5 件新增、不删；相对 625 只有分析服务一件被改。
export const S1_BASELINE_FILES = 621
export const S1_PRIOR_FILES = 625
export const S1_SEALED_FILES = 626
export const S1_SEALED_ADDITIONS = 5
export const S1_SOURCE_NAME = /^(backend|frontend)\/src\/[\w/-]+\.tsx?$/
export const S1_ANALYSIS_SOURCE = 'backend/src/services/review/alipayTransitionAnalysis.ts'
export const S1_SOURCE_MODULE = 'backend/src/services/review/alipayTransitionSource.ts'
export const S1_ANALYSIS_PREIMAGE_PREFIX = '820543f3'

// 分析服务前像：625 整树里的那一份必须逐字节等于已提交的前像；626 作用域复算依赖它。
export function assertS1AnalysisPreimage(digest) {
  assert(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest), 'S1 analysis pre-image digest')
  assert(digest.startsWith(S1_ANALYSIS_PREIMAGE_PREFIX),
    'S1 analysis pre-image must start with ' + S1_ANALYSIS_PREIMAGE_PREFIX)
  assert.equal(digest, S1_ANALYSIS_PREIMAGE, 'S1 analysis pre-image must be the sealed 625 image')
  return digest
}

export function sealS1Scope({ pins, inputs, additions, prior }) {
  assert(pins instanceof Map && pins.size === S1_BASELINE_FILES, 'baseline pins must be ' + S1_BASELINE_FILES)
  assert(prior instanceof Map && prior.size === S1_PRIOR_FILES, 'prior sealed scope must be ' + S1_PRIOR_FILES)
  assert(additions instanceof Set && additions.size === S1_SEALED_ADDITIONS,
    'S1 additions must be exactly ' + S1_SEALED_ADDITIONS)
  assert(additions.has(S1_SOURCE_MODULE), 'S1 additions must contain ' + S1_SOURCE_MODULE)
  assert(inputs !== null && typeof inputs === 'object' && !Array.isArray(inputs), 'sealed inputs must be an object')
  assertS1AnalysisPreimage(prior.get(S1_ANALYSIS_SOURCE))
  const next = new Map(pins)
  const added = []
  const modified = []
  for (const [name, digest] of Object.entries(inputs)) {
    assert.match(name, S1_SOURCE_NAME, 'sealed input name')
    assert(/^[a-f0-9]{64}$/.test(digest), 'sealed input digest: ' + name)
    if (next.has(name)) {
      assert.notEqual(next.get(name), digest, 'unchanged sealed input: ' + name)
      modified.push(name)
    } else {
      assert(additions.has(name), 'unexpected new sealed input: ' + name)
      added.push(name)
    }
    next.set(name, digest)
  }
  assert.equal(added.length, S1_SEALED_ADDITIONS, 'S1 sealed additions must be ' + S1_SEALED_ADDITIONS)
  assert.equal(next.size, S1_SEALED_FILES, 'S1 sealed files must be ' + S1_SEALED_FILES)
  assert(added.includes(S1_SOURCE_MODULE), 'S1 scope must add ' + S1_SOURCE_MODULE)
  assert(modified.includes(S1_ANALYSIS_SOURCE), 'S1 scope must modify ' + S1_ANALYSIS_SOURCE)
  for (const [name, digest] of prior) {
    if (name === S1_ANALYSIS_SOURCE) continue
    assert.equal(next.get(name), digest, 'only the S1 analysis service may change: ' + name)
  }
  const scope = sha([...next.keys()].sort().map(name => next.get(name) + '  ' + name + '\n').join(''))
  return { scope, added, modified, names: next }
}

// 把 8 项真实后像套到已封存 107 行表上：替换件只许改 C，新增件 N 与 R 都必须为 null；
// forward / rollback 一律按原 classify 重算，不沿用 107 的旧派生值。
// 后像摘要必须与已提交的固定摘要一致；本函数只用真实条目生成行表，不读任何期望文件。
export function applyS1Images(prior, images) {
  assert(Array.isArray(prior) && Array.isArray(images), 'S1 images must be an array of rows')
  const wanted = new Map(S1_TARGETS.map(t => [t.path, t]))
  assert.equal(images.length, wanted.size, 'S1 images must cover exactly the eight targets')
  const byPath = new Map(prior.map(row => [row.path, row]))
  assert.equal(byPath.size, prior.length, 'duplicate path in the sealed 107 rows')
  const rows = prior.map(row => ({ ...row }))
  const seen = new Set()
  for (const image of images) {
    assert(image !== null && typeof image === 'object' && typeof image.path === 'string', 'S1 image must be a row')
    const t = wanted.get(image.path)
    assert(t, 'unexpected S1 image path: ' + image.path)
    assert(!seen.has(image.path), 'duplicate S1 image: ' + image.path)
    seen.add(image.path)
    assertImage(image.C, t.after, 'S1 image ' + image.path)
    const from = byPath.get(image.path)
    if (t.before === null) {
      assert.equal(from, undefined, 'an added S1 file must not exist in the 107 rows: ' + image.path)
      assert.equal(image.N, null, 'an added S1 row must keep N null: ' + image.path)
      assert.equal(image.R, null, 'an added S1 row must keep R null: ' + image.path)
      rows.push({ path: image.path, N: null, C: image.C, R: null,
        forward: s1Classify(null, image.C), rollback: s1Classify(image.C, null) })
    } else {
      assert(from, 'missing 107 row: ' + image.path)
      assert.deepEqual(image.N, from.N, 'N must remain unchanged: ' + image.path)
      assert.deepEqual(image.R, from.R, 'R must remain unchanged: ' + image.path)
      const at = rows.findIndex(row => row.path === image.path)
      rows[at] = { ...rows[at], C: image.C,
        forward: s1Classify(rows[at].N, image.C), rollback: s1Classify(image.C, rows[at].R) }
    }
  }
  return rows.sort(order)
}

export function assertS1Scope(sealed) {
  assert(sealed !== null && typeof sealed === 'object' && typeof sealed.scope === 'string',
    'S1 sealed scope must be an object')
  assert.equal(sealed.scope, S1_EXPECTED.scope, 'S1 sealed scope mismatch')
  return sealed
}

// 8 项后像的行条目：替换件沿用 107 的 N/R，新增件 N/R 皆为 null；只取已提交的固定摘要。
export function s1Images(prior) {
  assert(Array.isArray(prior), 'S1 images need the sealed 107 rows')
  const byPath = new Map(prior.map(row => [row.path, row]))
  assert.equal(byPath.size, prior.length, 'duplicate path in the sealed 107 rows')
  return S1_TARGETS.map(t => {
    const from = byPath.get(t.path)
    const C = { sha256: t.after.sha256, bytes: t.after.bytes }
    if (t.before === null) {
      assert.equal(from, undefined, 'an added S1 file must not exist in the 107 rows: ' + t.path)
      return { path: t.path, N: null, C, R: null }
    }
    assert(from, 'missing 107 row: ' + t.path)
    return { path: t.path, N: from.N, C, R: from.R }
  })
}

// 626 的 overlay：17 件封存输入之外叠加分析服务与来源模块（TS 覆盖与安装件计数都靠它）。
export function s1Overlay(overlay) {
  assert(overlay !== null && typeof overlay === 'object' && !Array.isArray(overlay), 'sealed overlay must be an object')
  const next = { ...overlay }
  next[S1_ANALYSIS_SOURCE] = { hash: S1_ANALYSIS_POSTIMAGE }
  next[S1_SOURCE_MODULE] = { hash: S1_MODULE_SHA }
  assert.equal(Object.keys(next).length, Object.keys(overlay).length + S1_OVERLAY_EXTRA, 'S1 overlay keys')
  return next
}

// 交给 phase-read-manifest 的 S1 输入：差分与来源模块以 base64 内嵌，暂存名闸门不放 .patch/.ts。
export function s1PlanInputs({ patch, module, priorScope }) {
  // 先核形状再核摘要：缺件、错长度与错作用域都能在隔离侧给出各自的拒绝原因。
  assert(Buffer.isBuffer(patch) && patch.length === S1_PATCH_BYTES, 'S1 patch bytes')
  assert(Buffer.isBuffer(module) && module.length === S1_MODULE_BYTES, 'S1 source module bytes')
  assert(typeof priorScope === 'string' && /^[a-f0-9]{64}$/.test(priorScope), 'S1 prior scope')
  assert.equal(sha(patch), S1_PATCH_SHA, 'S1 patch digest')
  assert.equal(sha(module), S1_MODULE_SHA, 'S1 source module digest')
  return {
    files: S1_SEALED_FILES,
    priorScope,
    analysis: {
      name: S1_ANALYSIS_SOURCE,
      preimage: S1_ANALYSIS_PREIMAGE,
      postimage: S1_ANALYSIS_POSTIMAGE,
      postimageBytes: S1_ANALYSIS_POSTIMAGE_BYTES,
      patchSha256: S1_PATCH_SHA,
      patchBytes: S1_PATCH_BYTES,
      patch: patch.toString('base64'),
    },
    module: {
      name: S1_SOURCE_MODULE,
      sha256: S1_MODULE_SHA,
      bytes: S1_MODULE_BYTES,
      content: module.toString('base64'),
    },
  }
}

// delta 摘要口径：sha(JSON.stringify(deltaOf(JSON.parse(priorBytes), rows)))，键序固定为 remove、replace。
export function s1DeltaDigest(delta) {
  assert(delta !== null && typeof delta === 'object' && !Array.isArray(delta), 'S1 delta must be an object')
  assert.deepEqual(Object.keys(delta), ['remove', 'replace'], 'S1 delta shape')
  assert(Array.isArray(delta.remove) && Array.isArray(delta.replace), 'S1 delta arrays')
  return sha(Buffer.from(JSON.stringify({ remove: delta.remove, replace: delta.replace })))
}

// 新模式专用增量：只在原 bplus-verify.mjs 的副本上按两处精确锚点改写，原件与旧 107 逐字节不变。
export const S1_VERIFY_ANCHOR_OVERLAY = '    assert.deepEqual(Object.keys(plan.overlay).sort(), Object.keys(source.inputs).sort(), ' + Q + 'sealed overlay keys' + Q + ')' + NL
export const S1_VERIFY_ANCHOR_TAIL = '    checkScope(plan.scope)' + NL + '  } else {' + NL

const S1_VERIFY_OVERLAY_BLOCK = `    // S1 模式在 17 件封存输入之外叠加分析服务与来源模块；其余模式保持原断言。
    if (plan.s1) {
      const sealedNames = Object.keys(source.inputs).sort()
      for (const name of sealedNames) assert(plan.overlay[name], 'sealed overlay must keep ' + name)
      assert.deepEqual(Object.keys(plan.overlay).sort(),
        [...sealedNames, plan.s1.analysis.name, plan.s1.module.name].sort(), 'S1 overlay keys')
      assert.equal(plan.overlay[plan.s1.analysis.name].hash, plan.s1.analysis.postimage, 'S1 analysis overlay digest')
      assert.equal(plan.overlay[plan.s1.module.name].hash, plan.s1.module.sha256, 'S1 module overlay digest')
    } else {
      assert.deepEqual(Object.keys(plan.overlay).sort(), Object.keys(source.inputs).sort(), 'sealed overlay keys')
    }
`

const S1_VERIFY_TAIL_BLOCK = `    checkScope(plan.s1 ? plan.s1.priorScope : plan.scope)
    if (plan.s1) {
      // 107 的 625 整树（source / display / binding）已逐件核完；这里只应用正式差分并新增来源模块。
      const s1 = plan.s1
      const analysisFile = 'C/' + s1.analysis.name
      const moduleFile = 'C/' + s1.module.name
      assert(names.has(analysisFile), 'S1 analysis pre-image must belong to the sealed 625 tree')
      assert(!names.has(moduleFile), 'S1 source module must not exist in the sealed 625 tree')
      const pre = fs.lstatSync(analysisFile)
      assert(pre.isFile() && !pre.isSymbolicLink() && pre.nlink === 1,
        'S1 analysis must be a single-link regular file')
      assert.equal(sha(fs.readFileSync(analysisFile)), s1.analysis.preimage, 'S1 analysis pre-image digest')
      fs.chmodSync(analysisFile, 0o600)
      const patchBytes = Buffer.from(s1.analysis.patch, 'base64')
      assert.equal(sha(patchBytes), s1.analysis.patchSha256, 'S1 patch digest')
      assert.equal(patchBytes.length, s1.analysis.patchBytes, 'S1 patch bytes')
      for (const args of [['--check'], []]) {
        const result = git(['--directory=C', ...args], patchBytes)
        assert(!result.error && !result.signal && result.status === 0,
          'S1 patch ' + (args[0] ?? 'apply') + ' failed')
      }
      const post = fs.lstatSync(analysisFile)
      assert(post.isFile() && !post.isSymbolicLink() && post.nlink === 1,
        'S1 analysis output must be a single-link regular file')
      assert.equal(fs.realpathSync(analysisFile), path.resolve(analysisFile), s1.analysis.name)
      const analysisBytes = fs.readFileSync(analysisFile)
      assert.equal(sha(analysisBytes), s1.analysis.postimage, 'S1 analysis post-image digest')
      assert.equal(analysisBytes.length, s1.analysis.postimageBytes, 'S1 analysis post-image bytes')
      const moduleBytes = Buffer.from(s1.module.content, 'base64')
      assert.equal(sha(moduleBytes), s1.module.sha256, 'S1 source module digest')
      assert.equal(moduleBytes.length, s1.module.bytes, 'S1 source module bytes')
      assert.equal(fs.realpathSync(path.dirname(moduleFile)), path.resolve(path.dirname(moduleFile)))
      fs.writeFileSync(moduleFile, moduleBytes, { flag: 'wx', mode: 0o400 })
      names.add(moduleFile)
      assert.equal(names.size, s1.files, 'S1 sealed files must be ' + s1.files)
      checkScope(plan.scope)
    }
  } else {
`

// 显式 --s1 模式的参数闸门：argv[2] 不是 --s1 时返回 null，调用方继续走原 parseArgs 的全部校验；
// 是 --s1 时只接受 [--changes] WORK，缺参、多参与未知参数一律拒绝。
export function s1CliArgs(argv, options = {}) {
  const allowChanges = options.changes !== false
  assert(Array.isArray(argv), 'S1 CLI args must be an array')
  if (argv[2] !== '--s1') return null
  const changes = argv[3] === '--changes'
  assert(allowChanges || !changes, 'UNKNOWN_ARGUMENT')
  assert.equal(argv.length, changes ? 5 : 4, 'node candidate-plan.mjs --s1 [--changes] WORK')
  const work = argv[changes ? 4 : 3]
  assert(typeof work === 'string' && work.length > 0 && !work.startsWith('-'), 'UNKNOWN_ARGUMENT')
  return { s1: true, changes, work }
}

export function s1VerifyVariant(original) {
  const text = Buffer.isBuffer(original) ? original.toString('utf8') : String(original)
  assert.equal(text.split(S1_VERIFY_ANCHOR_OVERLAY).length, 2, 'S1 overlay anchor must appear exactly once')
  assert.equal(text.split(S1_VERIFY_ANCHOR_TAIL).length, 2, 'S1 tail anchor must appear exactly once')
  const next = text
    .replace(S1_VERIFY_ANCHOR_OVERLAY, () => S1_VERIFY_OVERLAY_BLOCK)
    .replace(S1_VERIFY_ANCHOR_TAIL, () => S1_VERIFY_TAIL_BLOCK)
  assert(next.length > text.length, 'S1 variant must extend the original')
  return Buffer.from(next, 'utf8')
}
