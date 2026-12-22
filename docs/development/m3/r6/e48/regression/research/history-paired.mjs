// P22 · 历史详情 v4 同实现与新旧差异的判别对照（074）。
// 纯文本变换 + TAP 诊断只读解析；不执行驱动、不写盘、不发请求。
import { createHash } from 'node:crypto'

export const PINNED = 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92'
export const PROFILE = '074-paired-v1'
export const GROUPS = Object.freeze(['NN', 'CC', 'NC'])
export const PAIRS = 90
export const WINDOW = 30

const sha = (value) => createHash('sha256').update(value).digest('hex')

function fail(code) {
  const error = new Error(code)
  error.code = code
  throw error
}

// 唯一锚点：post-seal old links 测试内的 legacyDigests 热读循环本身。
export const LOOP_ANCHOR = `    for (const [path,digest] of legacyDigests) {
      const samples = [[],[]] as number[][]
      const apps = [oldApp,newApp]
      const hotReadsPerTree = 90
      for (let i = 0; i <= hotReadsPerTree; i++) {
        const observed: Record<string,unknown>[] = []
        for (const side of i % 2 ? [1,0] : [0,1]) {
          const started = performance.now()
          const response = await get(apps[side],path)
          if (i) samples[side].push(performance.now()-started)
          assert.equal(response.statusCode,200)
          observed[side] = response.json()
          assert.equal(hash(observed[side]),digest[side])
        }
        compareHistory(path,observed[0],observed[1])
      }
      const p95 = (s:number[]) => s.sort((a,b) => a-b)[Math.ceil(s.length*0.95)-1]
      const batches = [0,30,60].map(start => samples.map(s => p95(s.slice(start,start+30))))
      const [nMs,cMs] = samples.map(p95)
      t.diagnostic(JSON.stringify({ path, hotReadsPerTree, batches, nMs,cMs,ratio:cMs/nMs,
        relativeGate:cMs <= 1.2*nMs ? 'WITHIN' : 'BLOCK' }))
    }
`

// 替换段：v4 三组判别对照。TS 兼容写法，控制脚本远小于 64 KiB。
export const PAIRED_BLOCK = `    const pairedPath = '/alipay-comparison/runs/v4'
    const pairedDigests = legacyDigests.get(pairedPath)
    assert.equal(mode, 'src')
    assert.equal(pairedDigests?.length, 2)
    assert.equal(pairedDigests?.[0], pairedDigests?.[1])
    const pairedOld = String(pairedDigests?.[0])
    const pairedNew = String(pairedDigests?.[1])
    const pairedSlots = [
      { group: 'NN', apps: [oldApp, oldApp], digests: [pairedOld, pairedOld] },
      { group: 'CC', apps: [newApp, newApp], digests: [pairedNew, pairedNew] },
      { group: 'NC', apps: [oldApp, newApp], digests: [pairedOld, pairedNew] },
    ]
    const pairedOrders = [['NN', 'CC', 'NC'], ['CC', 'NC', 'NN'], ['NC', 'NN', 'CC']]
    const pairedPairs: Record<string, number[][]> = { NN: [], CC: [], NC: [] }
    const pairedSlot = (name: string) => pairedSlots.find(slot => slot.group === name)!
    for (const slot of pairedSlots) {
      const observed: Record<string,unknown>[] = []
      for (const side of [0, 1]) {
        const response = await get(slot.apps[side], pairedPath)
        assert.equal(response.statusCode, 200)
        observed[side] = response.json()
        assert.equal(hash(observed[side]), slot.digests[side])
      }
      if (slot.group === 'NC') compareHistory(pairedPath, observed[0], observed[1])
      else assert.deepEqual(observed[1], observed[0])
    }
    for (let i = 1; i <= 90; i++) {
      for (const name of pairedOrders[(i - 1) % 3]) {
        const slot = pairedSlot(name)
        const observed: Record<string,unknown>[] = []
        const pair = [0, 0]
        for (const side of i % 2 ? [1,0] : [0,1]) {
          const started = performance.now()
          const response = await get(slot.apps[side], pairedPath)
          const elapsed = performance.now() - started
          pair[side] = elapsed
          assert.ok(Number.isFinite(elapsed) && elapsed > 0)
          assert.equal(response.statusCode, 200)
          observed[side] = response.json()
          assert.equal(hash(observed[side]), slot.digests[side])
        }
        if (slot.group === 'NC') compareHistory(pairedPath, observed[0], observed[1])
        else assert.deepEqual(observed[1], observed[0])
        pairedPairs[name].push(pair)
      }
    }
    for (const name of ['NN', 'CC', 'NC']) {
      t.diagnostic(JSON.stringify({ profile: '074-paired-v1', group: name, pairs: pairedPairs[name] }))
    }
`

export function withPaired(source) {
  if (typeof source !== 'string') fail('PAIRED_SOURCE_TYPE')
  const index = source.indexOf(LOOP_ANCHOR)
  if (index < 0 || index !== source.lastIndexOf(LOOP_ANCHOR)) fail('PAIRED_ANCHOR')
  if (sha(source) !== PINNED) fail('PAIRED_DIGEST')
  return source.slice(0, index) + PAIRED_BLOCK + source.slice(index + LOOP_ANCHOR.length)
}

const p95 = (values) => {
  const sorted = values.slice().sort((a, b) => a - b)
  if (!sorted.length) fail('PAIRED_EMPTY')
  return sorted[Math.ceil(sorted.length * 0.95) - 1]
}

const side = (pairs) => {
  const slot0 = p95(pairs.map((pair) => pair[0]))
  const slot1 = p95(pairs.map((pair) => pair[1]))
  return {
    count: pairs.length,
    p95: { slot0, slot1 },
    ratio: slot1 / slot0,
    spread: Math.max(slot0, slot1) / Math.min(slot0, slot1),
    slower: slot1 > slot0 ? 'slot1' : slot1 < slot0 ? 'slot0' : 'tie',
    faster: slot1 > slot0 ? 'slot0' : slot1 < slot0 ? 'slot1' : 'tie',
  }
}

const summarize = (group, pairs) => {
  const windows = []
  for (let start = 0; start < PAIRS; start += WINDOW) {
    windows.push({ from: start, to: start + WINDOW, ...side(pairs.slice(start, start + WINDOW)) })
  }
  // 热轮 i = 下标 + 1；奇数轮先跑槽1，偶数轮先跑槽0。
  const slot1First = pairs.filter((_, index) => index % 2 === 0)
  const slot0First = pairs.filter((_, index) => index % 2 === 1)
  return { group, pairs, ...side(pairs), windows, order: { slot1First: side(slot1First), slot0First: side(slot0First) } }
}

// 只读解析 TAP Buffer 的 # JSON 诊断；不删样、不合并取优、不给通过结论。
export function readPaired(bytes) {
  const text = Buffer.isBuffer(bytes) ? bytes.toString('utf8')
    : bytes instanceof Uint8Array ? Buffer.from(bytes).toString('utf8')
    : null
  if (text === null) fail('PAIRED_INPUT_TYPE')
  const found = new Map()
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\s*#\s?(.*)$/.exec(raw.replace(/\s+$/, ''))
    if (!match) continue
    const payload = match[1].trim()
    const marked = payload.includes(PROFILE)
    if (!payload.startsWith('{')) { if (marked) fail('PAIRED_MALFORMED'); continue }
    let value
    try { value = JSON.parse(payload) } catch { if (marked) fail('PAIRED_MALFORMED'); continue }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      if (marked) fail('PAIRED_MALFORMED')
      continue
    }
    if (value.profile !== PROFILE) continue
    if (Object.keys(value).sort().join(',') !== 'group,pairs,profile') fail('PAIRED_SHAPE')
    const group = value.group
    if (!GROUPS.includes(group)) fail('PAIRED_UNKNOWN_GROUP')
    if (found.has(group)) fail('PAIRED_DUPLICATE_GROUP')
    const pairs = value.pairs
    if (!Array.isArray(pairs) || pairs.length !== PAIRS) fail('PAIRED_PAIR_COUNT')
    const copy = []
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length !== 2) fail('PAIRED_PAIR_SHAPE')
      for (const ms of pair) {
        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) fail('PAIRED_VALUE_INVALID')
      }
      copy.push([pair[0], pair[1]])
    }
    found.set(group, copy)
  }
  for (const group of GROUPS) if (!found.has(group)) fail('PAIRED_GROUP_MISSING')
  const groups = {}
  for (const group of GROUPS) groups[group] = summarize(group, found.get(group))
  return { profile: PROFILE, groups }
}
