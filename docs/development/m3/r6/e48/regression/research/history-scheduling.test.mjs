// history-scheduling.test.mjs —— P24 验收测试（node:test ESM）。
// 只读仓库内封存的 TS 进行文字校验，不执行生成片段。
import { readFileSync } from 'node:fs'
import { profileBlock, scheduledHistory } from './installed-history.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { withScheduling, readScheduling } from './history-scheduling.mjs'

const TITLE = "  test('873 installed thread and request diagnostic', async t => {\n"
const MODE_LINE = "    assert.equal(mode, 'dist', '873 仅在 dist 模式运行')\n"

const EXPECT = [
  ["开头 dist 断言", "    assert.equal(mode, 'dist', '873 仅在 dist 模式运行')"],
  ["跳过 classic", "      if (path !== '/alipay-comparison/runs/v3' && path !== '/alipay-comparison/runs/v4') continue"],
  ["诊断读数改名", "const diagnosticReads = 90"],
  ["轮次循环保留", "for (let i = 0; i <= diagnosticReads; i++) {"],
  ["路径诊断精简", "t.diagnostic(JSON.stringify({ path, diagnosticReads }))"],
  ["每对次序保留", "for (const side of i % 2 ? [1,0] : [0,1]) {"],
  ["响应断言保留", "assert.equal(response.statusCode,200)"],
  ["摘要断言保留", "assert.equal(hash(observed[side]),digest[side])"],
  ["零写保留", "await assertNoWrites(t,before)"],
  ["GC 保留", "observer.observe({ entryTypes: ['gc'] })"],
  ["engine 诊断保留", "t.diagnostic(JSON.stringify({ probe: 'engine', intervals }))"],
  ["分段断言保留", "assert.ok(profileServiceOther >= 0, 'profile serviceOther 非负')"],
  ["分段断言保留", "assert.ok(profileHttpOther >= 0, 'profile httpOther 非负')"],
  ["orm 命中断言保留", "assert.equal(profile.ormHits, 1,"],
  ["schedstat 读取", "readFileSync('/proc/thread-self/schedstat', 'utf8')"],
  ["三列校验", "assert.equal(schedCols.length, 3"],
  ["非负整数校验", "assert(Number.isSafeInteger(schedNum) && schedNum >= 0, 'sched873 schedstat 非负整数')"],
  ["线程 CPU 显式结构断言", "process as unknown as { threadCpuUsage: () => { user: number; system: number } }"],
  ["线程 CPU 存在性", "assert.equal(typeof schedProc.threadCpuUsage, 'function', 'sched873 需要 process.threadCpuUsage')"],
  ["空闲读数", "nodeClock.nodeTiming.idleTime"],
  ["计数回退拒绝", "assert(schedGap >= 0, 'sched873 计数回退: ' + schedLabel)"],
  ["读数缺失拒绝", "assert(Number.isFinite(schedFrom) && Number.isFinite(schedTo), 'sched873 读数缺失: ' + schedLabel)"],
  ["span 起点", "const schedSpanStart = profileLive ? performance.now() : 0"],
  ["span 终点", "const schedSpan = profileLive ? performance.now()-schedSpanStart : 0"],
  ["开始采样仅 live", "const schedBefore = profileLive ? schedRead() : undefined"],
  ["完成采样仅 live", "const schedAfter = profileLive ? schedRead() : undefined"],
  ["profileTotal 不混入", "const profileTotal = performance.now()-started"],
  ["行宽断言", "assert.equal(schedRow.length, 7, 'sched873 行宽')"],
  ["span 正数断言", "assert(schedRow[2] > 0, 'sched873 span 正数')"],
  ["样本入表", "schedSamples.push(schedRow)"],
  ["样本数断言", "assert.equal(schedSamples.length, 360, 'sched873 样本数')"],
  ["新增唯一诊断", "t.diagnostic(JSON.stringify({ probe: 'sched873', samples: schedSamples }))"],
  ["整段微秒列", "Math.round(schedSpan * 1000)"],
  ["CPU 微秒列", "Math.round(schedDelta(schedFrom.cpu, schedTo.cpu, 'cpu'))"],
  ["空闲微秒列", "Math.round(schedDelta(schedFrom.idle, schedTo.idle, 'idle') * 1000)"],
  ["排队纳秒列", "schedDelta(schedFrom.runnable, schedTo.runnable, 'runnable')"],
  ["切换次数列", "schedDelta(schedFrom.switches, schedTo.switches, 'switches')"],
]

const ABSENT = [
  ["旧标题", "post-seal old links stay pinned"],
  ["旧属性名", "hotReadsPerTree"],
  ["验收结论", "relativeGate"],
  ["验收结论", "WITHIN"],
  ["p95 汇总", "const p95"],
  ["进程 CPU", "process.cpuUsage"],
  ["require", "require("],
]

const validSamples = () => {
  const rows = []
  for (let part = 0; part < 2; part += 1) {
    for (let i = 1; i <= 90; i += 1) {
      for (const side of i % 2 ? [1, 0] : [0, 1]) {
        rows.push([side, i, 1200 + rows.length, 640, 32, 4800, 6])
      }
    }
  }
  return rows
}

const tapOf = entries => ['TAP version 13', ...entries.map(entry => '# ' + JSON.stringify(entry)), 'ok 1 - 873'].join('\n') + '\n'

const schedTap = (samples, extra) => tapOf([
  { probe: 'clock', starts: [], gc: [] },
  extra ? { probe: 'sched873', samples, ...extra } : { probe: 'sched873', samples },
])

const rejected = (fn, label) => assert.throws(fn, { name: 'AssertionError' }, '应拒绝: ' + label)

export function registerTests(block) {
  assert.equal(typeof block, 'string', 'registerTests 需要 profile-block.ts.in 原文')
  const titles = []
  const add = (title, fn) => {
    titles.push(title)
    test(title, fn)
  }

  add('P24 文本变换：标题、dist 断言、跳过 classic、diagnosticReads 与 sched873 采样', () => {
    const out = withScheduling(block)
    assert.ok(out.startsWith(TITLE + MODE_LINE), '标题与开头 dist 断言')
    assert.ok(!/^\s*import\s/m.test(out), '片段无 imports')
    for (const [label, needle] of EXPECT) {
      assert.ok(out.includes(needle), '应包含: ' + label)
    }
    for (const [label, needle] of ABSENT) {
      assert.ok(!out.includes(needle), '不应出现: ' + label)
    }
    assert.equal(out.split("probe: 'sched873'").length - 1, 1, 'sched873 诊断唯一')
    assert.equal(out.split('t.diagnostic(').length - 1, block.split('t.diagnostic(').length - 1 + 1, '只增加一条诊断')
    assert.equal(out.split('await get(').length - 1, block.split('await get(').length - 1, '不改 get、不多发请求')
    const atInterval = out.indexOf('intervals.push([side, i, born, settled, idle])')
    const atSample = out.indexOf('schedSamples.push(schedRow)')
    assert.ok(atInterval >= 0 && atSample > atInterval, '样本紧随 intervals')
    assert.ok(Buffer.byteLength(out, 'utf8') < 15 * 1024, '片段小于 15 KiB')
  })

  add('P24 变换拒绝：片段被改动即拒绝', () => {
    rejected(() => withScheduling(undefined), 'undefined')
    rejected(() => withScheduling(null), 'null')
    rejected(() => withScheduling(42), '数字')
    rejected(() => withScheduling(''), '空串')
    rejected(() => withScheduling(block + '\n'), '尾部多换行')
    rejected(() => withScheduling(block.replace('post-seal old links stay pinned', 'post-seal old links stay pinned ')), '标题被改')
    rejected(() => withScheduling(block.replace('      const hotReadsPerTree = 90\n', '')), '缺声明锚点')
    rejected(() => withScheduling(block + '      const hotReadsPerTree = 90\n'), '锚点重复')
    rejected(() => withScheduling(block.replace('const started = performance.now()', 'const started = performance.now() ')), '采样锚点被改')
    rejected(() => withScheduling(block.replace('intervals.push([side, i, born, settled, idle])', 'intervals.push([side, i, born, settled, idle]) ')), '顺序锚点被改')
  })

  add('P24 readScheduling 正例：唯一 sched873 返回原二维数组', () => {
    const samples = validSamples()
    assert.equal(samples.length, 360)
    const tap = schedTap(samples)
    const bytes = Buffer.from(tap, 'utf8')
    assert.deepEqual(readScheduling(bytes), samples)
    assert.deepEqual(readScheduling(new Uint8Array(bytes)), samples)
    assert.deepEqual(readScheduling(tap), samples)
    const indented = 'TAP version 13\n    # ' + JSON.stringify({ probe: 'sched873', samples }) + '\nok 1 - 873\n'
    assert.deepEqual(readScheduling(indented), samples)
    assert.deepEqual(readScheduling(bytes)[0], [1, 1, 1200, 640, 32, 4800, 6])
  })

  add('P24 readScheduling 反例：重复、缺件、坏值、错序一律拒绝', () => {
    const samples = validSamples()
    const reject = (tap, label) => rejected(() => readScheduling(Buffer.from(tap, 'utf8')), label)
    reject(tapOf([{ probe: 'clock', starts: [], gc: [] }]), '缺 sched873')
    reject(tapOf([{ probe: 'sched873', samples }, { probe: 'sched873', samples }]), '重复 sched873')
    reject(schedTap(samples.slice(1)), '缺首行')
    reject(schedTap(samples.slice(0, 359)), '少一行')
    reject(schedTap(samples.concat([samples[0]])), '多一行')
    reject(schedTap(samples.map((row, index) => index === 5 ? row.slice(0, 6) : row)), '行宽不足')
    reject(schedTap(samples.map((row, index) => index === 5 ? [row[0], row[1], -1, row[3], row[4], row[5], row[6]] : row)), '负值')
    reject(schedTap(samples.map((row, index) => index === 5 ? [row[0], row[1], 1.5, row[3], row[4], row[5], row[6]] : row)), '非整数')
    reject(schedTap(samples.map((row, index) => index === 5 ? [row[0], row[1], 0, row[3], row[4], row[5], row[6]] : row)), 'span 为零')
    reject(schedTap(samples.map((row, index) => index === 5 ? ['1', row[1], row[2], row[3], row[4], row[5], row[6]] : row)), '字符串值')
    const swapped = samples.slice()
    const head = swapped[0]
    swapped[0] = swapped[1]
    swapped[1] = head
    reject(schedTap(swapped), 'side 次序错')
    reject(schedTap(samples.map((row, index) => index === 0 ? [row[0], 2, row[2], row[3], row[4], row[5], row[6]] : row)), 'i 次序错')
    reject(schedTap(samples, { path: '/alipay-comparison/runs/v3' }), '带私有路径')
    reject('TAP version 13\n# {oops}\nok 1 - 873\n', '坏 JSON')
    reject(tapOf([{ probe: 'sched873', samples: 'x' }]), 'samples 非数组')
    rejected(() => readScheduling(null), 'null')
    rejected(() => readScheduling(42), '数字')
    rejected(() => readScheduling({}), '对象')
  })

  return titles
}

const source = readFileSync(new URL('./r6researchSuite.ts', import.meta.url), 'utf8')
const block = profileBlock(source)
registerTests(block)

test('P24 原始热读逐字不变，新采样在其后，截断的重复诊断拒绝', () => {
  const next = scheduledHistory(source)
  const extra = withScheduling(block)
  assert.equal(next.split(extra).length, 2)
  assert.equal(next.replace('\n' + extra, '').split('\n').slice(3).join('\n'), source)
  assert(next.indexOf(TITLE) > next.indexOf('hotReadsPerTree, batches'))
  assert.throws(() => readScheduling(schedTap(validSamples()) + '# {"probe":"sched873","samples":['), /截断/)
})
