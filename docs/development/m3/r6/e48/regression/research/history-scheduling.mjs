// history-scheduling.mjs —— P24：873 装后线程与请求诊断片段生成器与 TAP 读取器。
// withScheduling(block)：钉住 profile-block.ts.in 的原件 SHA256 与唯一锚点，返回新增的 TS 测试片段（无 imports）。
// readScheduling(bytes)：严格解析 TAP 中唯一的 "# { ... }" sched873 诊断，返回原二维数组。
// 本模块不读外部路径、不联网、不执行生成的片段。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')

export const pinned = Object.freeze({
  block: '90c6c7649bbcfef756e17574f028a2d2e2bc8a0aa8937b3a5edd51a68a262594',
  title: '873 installed thread and request diagnostic',
  probe: 'sched873',
  rows: 360,
  pairs: 90,
  width: 7,
  maxBytes: 15 * 1024,
  live: Object.freeze(['/alipay-comparison/runs/v3', '/alipay-comparison/runs/v4']),
})

const ANCHORS = Object.freeze({
  title: [
    "  test('post-seal old links stay pinned; local Fastify hot-read matrix only', async t => {",
    "",
  ].join('\n'),
  skip: [
    "    for (const [path,digest] of legacyDigests) {",
    "",
  ].join('\n'),
  decl: [
    "      const hotReadsPerTree = 90",
    "",
  ].join('\n'),
  loop: [
    "      for (let i = 0; i <= hotReadsPerTree; i++) {",
    "",
  ].join('\n'),
  verdict: [
    "      const p95 = (s:number[]) => s.sort((a,b) => a-b)[Math.ceil(s.length*0.95)-1]",
    "      const batches = [0,30,60].map(start => samples.map(s => p95(s.slice(start,start+30))))",
    "      const [nMs,cMs] = samples.map(p95)",
    "      t.diagnostic(JSON.stringify({ path, hotReadsPerTree, batches, nMs,cMs,ratio:cMs/nMs,",
    "        relativeGate:cMs <= 1.2*nMs ? 'WITHIN' : 'BLOCK' }))",
    "",
  ].join('\n'),
  sample: [
    "          const started = performance.now()",
    "          const response = await get(apps[side],path)",
    "          const profileTotal = performance.now()-started",
    "",
  ].join('\n'),
  intervals: [
    "            intervals.push([side, i, born, settled, idle])",
    "",
  ].join('\n'),
  engine: [
    "    t.diagnostic(JSON.stringify({ probe: 'engine', intervals }))",
    "",
  ].join('\n')
})

const NEXT = Object.freeze({
  title: [
    "  test('873 installed thread and request diagnostic', async t => {",
    "    assert.equal(mode, 'dist', '873 仅在 dist 模式运行')",
    "    const schedSamples: number[][] = []",
    "    const schedProc = process as unknown as { threadCpuUsage: () => { user: number; system: number } }",
    "    const schedRead = (): { runnable: number; switches: number; cpu: number; idle: number } => {",
    "      const schedRaw = readFileSync('/proc/thread-self/schedstat', 'utf8')",
    "      const schedCols = schedRaw.trim().split(/\\s+/)",
    "      assert.equal(schedCols.length, 3, 'sched873 schedstat 列数')",
    "      assert(schedCols.every(col => /^\\d+$/.test(col)), 'sched873 十进制列')",
    "      const schedNums = schedCols.map(schedCol => Number(schedCol))",
    "      for (const schedNum of schedNums) {",
    "        assert(Number.isSafeInteger(schedNum) && schedNum >= 0, 'sched873 schedstat 非负整数')",
    "      }",
    "      assert.equal(typeof schedProc.threadCpuUsage, 'function', 'sched873 需要 process.threadCpuUsage')",
    "      const schedUsage = schedProc.threadCpuUsage()",
    "      assert(schedUsage !== null && typeof schedUsage === 'object', 'sched873 threadCpuUsage 结构')",
    "      const schedUser = (schedUsage as { user: number }).user",
    "      const schedSystem = (schedUsage as { system: number }).system",
    "      assert(typeof schedUser === 'number' && typeof schedSystem === 'number', 'sched873 threadCpuUsage 字段')",
    "      assert(Number.isFinite(schedUser) && Number.isFinite(schedSystem) && schedUser >= 0 && schedSystem >= 0, 'sched873 threadCpuUsage 非负')",
    "      const schedIdle = nodeClock.nodeTiming.idleTime",
    "      assert(Number.isFinite(schedIdle) && schedIdle >= 0, 'sched873 idleTime 读数')",
    "      return { runnable: schedNums[1], switches: schedNums[2], cpu: schedUser + schedSystem, idle: schedIdle }",
    "    }",
    "    const schedDelta = (schedFrom: number, schedTo: number, schedLabel: string): number => {",
    "      assert(Number.isFinite(schedFrom) && Number.isFinite(schedTo), 'sched873 读数缺失: ' + schedLabel)",
    "      const schedGap = schedTo - schedFrom",
    "      assert(schedGap >= 0, 'sched873 计数回退: ' + schedLabel)",
    "      return schedGap",
    "    }",
    "",
  ].join('\n'),
  skip: [
    "    for (const [path,digest] of legacyDigests) {",
    "      if (path !== '/alipay-comparison/runs/v3' && path !== '/alipay-comparison/runs/v4') continue",
    "",
  ].join('\n'),
  decl: [
    "      const diagnosticReads = 90",
    "",
  ].join('\n'),
  loop: [
    "      for (let i = 0; i <= diagnosticReads; i++) {",
    "",
  ].join('\n'),
  verdict: [
    "      t.diagnostic(JSON.stringify({ path, diagnosticReads }))",
    "",
  ].join('\n'),
  sample: [
    "          const schedSpanStart = profileLive ? performance.now() : 0",
    "          const schedBefore = profileLive ? schedRead() : undefined",
    "          const started = performance.now()",
    "          const response = await get(apps[side],path)",
    "          const profileTotal = performance.now()-started",
    "          const schedAfter = profileLive ? schedRead() : undefined",
    "          const schedSpan = profileLive ? performance.now()-schedSpanStart : 0",
    "",
  ].join('\n'),
  intervals: [
    "            intervals.push([side, i, born, settled, idle])",
    "            assert(schedBefore !== undefined && schedAfter !== undefined, 'sched873 采样缺失')",
    "            const schedFrom = schedBefore as { runnable: number; switches: number; cpu: number; idle: number }",
    "            const schedTo = schedAfter as { runnable: number; switches: number; cpu: number; idle: number }",
    "            const schedRow = [",
    "              side,",
    "              i,",
    "              Math.round(schedSpan * 1000),",
    "              Math.round(schedDelta(schedFrom.cpu, schedTo.cpu, 'cpu')),",
    "              Math.round(schedDelta(schedFrom.idle, schedTo.idle, 'idle') * 1000),",
    "              schedDelta(schedFrom.runnable, schedTo.runnable, 'runnable'),",
    "              schedDelta(schedFrom.switches, schedTo.switches, 'switches'),",
    "            ]",
    "            assert.equal(schedRow.length, 7, 'sched873 行宽')",
    "            for (const schedCell of schedRow) {",
    "              assert(Number.isSafeInteger(schedCell) && schedCell >= 0, 'sched873 非负整数')",
    "            }",
    "            assert(schedRow[2] > 0, 'sched873 span 正数')",
    "            schedSamples.push(schedRow)",
    "",
  ].join('\n'),
  engine: [
    "    t.diagnostic(JSON.stringify({ probe: 'engine', intervals }))",
    "    assert.equal(schedSamples.length, 360, 'sched873 样本数')",
    "    t.diagnostic(JSON.stringify({ probe: 'sched873', samples: schedSamples }))",
    "",
  ].join('\n')
})

const ORDER = ["title","skip","decl","loop","verdict","sample","intervals","engine"]

const swap = (text, anchor, next, label) => {
  const parts = text.split(anchor)
  assert.equal(parts.length, 2, '锚点: ' + label)
  return parts[0] + next + parts[1]
}

export function withScheduling(block) {
  assert.equal(typeof block, 'string', '片段必须是字符串')
  assert.equal(sha(block), pinned.block, '片段前像不符')
  let next = block
  for (const label of ORDER) {
    next = swap(next, ANCHORS[label], NEXT[label], label)
  }
  assert(!/^\s*import\s/m.test(next), '片段不得含 imports')
  assert(!next.includes('require('), '片段不得含 require')
  assert.equal(next.split("probe: 'sched873'").length - 1, 1, 'sched873 诊断必须唯一')
  assert(Buffer.byteLength(next, 'utf8') < pinned.maxBytes, '片段超过 15 KiB')
  return next
}

const toText = bytes => {
  if (typeof bytes === 'string') return bytes
  assert(bytes instanceof Uint8Array || bytes instanceof ArrayBuffer, 'TAP 必须是 Buffer、Uint8Array、ArrayBuffer 或字符串')
  return Buffer.from(bytes).toString('utf8')
}

export function readScheduling(bytes) {
  const text = toText(bytes)
  const hits = []
  for (const line of text.split('\n')) {
    const match = /^\s*#\s*(\{.*\})\s*$/.exec(line)
    if (!match) {
      assert(!/^\s*#\s*\{.*sched873/.test(line), 'sched873 诊断截断')
      continue
    }
    let value
    try {
      value = JSON.parse(match[1])
    } catch {
      assert.fail('sched873 诊断不是合法 JSON')
    }
    if (value && typeof value === 'object' && !Array.isArray(value) && value.probe === pinned.probe) {
      hits.push(value)
    }
  }
  assert.equal(hits.length, 1, 'sched873 诊断必须唯一')
  const entry = hits[0]
  assert.deepEqual(Object.keys(entry).sort(), ['probe', 'samples'], 'sched873 诊断只含 probe 与 samples')
  const samples = entry.samples
  assert(Array.isArray(samples), 'sched873 samples 必须是数组')
  assert.equal(samples.length, pinned.rows, 'sched873 样本行数')
  const span = pinned.pairs * 2
  for (let index = 0; index < samples.length; index += 1) {
    const row = samples[index]
    assert(Array.isArray(row), 'sched873 行必须是数组')
    assert.equal(row.length, pinned.width, 'sched873 行宽')
    for (const cell of row) {
      assert(Number.isSafeInteger(cell) && cell >= 0, 'sched873 行值必须是非负安全整数')
    }
    assert(row[2] > 0, 'sched873 span 必须为正')
    const offset = index % span
    const round = Math.floor(offset / 2) + 1
    const position = offset % 2
    const order = round % 2 ? [1, 0] : [0, 1]
    assert.equal(row[0], order[position], 'sched873 side 次序')
    assert.equal(row[1], round, 'sched873 i 次序')
  }
  return samples
}
