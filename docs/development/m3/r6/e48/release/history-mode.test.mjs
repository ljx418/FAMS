// 窄测：--sealed-history-assembly 批号闸门、共同入口接线形状与 recovery 裸参数闸门。
// 布局自适应：正式 release 下还有其它兄弟件与已封存 delta，本文件不断言目录清单，也不假定 delta 缺席；
// 兄弟件缺席时相关条目显式跳过并标明「实跑留总控」。不伪造任何 delta、资格、正例或回执，也不硬编码成功值。
// 纯参数与形状核验不加载真实依赖；子进程负例只在依赖齐备时实跑。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
// 已核 127（HIST）目标模块：自足、只依赖 Node 内置、无副作用，加载它不触工作区、网络或任何真实输入。
import {
  HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION, assertHistoryHandoffBatch,
} from '../controller/history-target.mjs'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const recoveryPath = here('./bplus/candidate-recovery.mjs')
const recoverySource = readFileSync(recoveryPath, 'utf8')
const planPath = here('./bplus/candidate-plan.mjs')
const checkPath = here('./bplus-check.mjs')
const planSource = existsSync(planPath) ? readFileSync(planPath, 'utf8') : ''
const check = existsSync(checkPath) ? readFileSync(checkPath, 'utf8') : ''
const SKIP_PLAN = planSource ? false : 'bplus/candidate-plan.mjs 不在本目录，正式布局实跑留总控'
const SKIP_CHECK = check ? false : 'bplus-check.mjs 不在本目录，正式布局实跑留总控'
const SKIP_BOTH = planSource && check ? false : '共同入口与装配兄弟件不在本目录，正式布局实跑留总控'

const HISTORY_OPTION = '--sealed-history-assembly'
const DELTA_SHA = 'd2b8de196844eb7b0509bbc4e7fbd2d97ecad95682483612218edbd8a3a1f50f'

// 只抽取纯函数源码实跑：被抽函数只依赖 assert（buildHistoryPlan 另接三个桩），不触工作区、网络或任何真实输入。
const grab = (source, name, label) => {
  const found = source.match(new RegExp('(?:export )?(?:async )?function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'))
  assert(found, name + ' must exist in ' + label)
  return found[0].replace(/^export /, '')
}
const bareWork = new Function('assert',
  grab(recoverySource, 'bareWork', 'bplus/candidate-recovery.mjs') + '\nreturn bareWork')(assert)
const historyAssemblyMode = check
  ? new Function('assert', grab(check, 'historyAssemblyMode', 'bplus-check.mjs') + '\nreturn historyAssemblyMode')(assert)
  : null
const historyCliArgs = planSource
  ? new Function('assert', grab(planSource, 'historyCliArgs', 'bplus/candidate-plan.mjs') + '\nreturn historyCliArgs')(assert)
  : null

const recArgv = (...rest) => ['node', 'candidate-recovery.mjs', ...rest]

test('recovery 裸参数闸门：正常基线原样放行', () => {
  assert.equal(bareWork(recArgv('WORK')), 'WORK')
  assert.equal(bareWork(recArgv('/nonexistent-recovery-work')), '/nonexistent-recovery-work')
})

test('recovery 裸参数闸门：未知选项、空值与缺参一律 UNKNOWN_ARGUMENT', () => {
  const bad = [['--other'], [''], ['--changes'], ['-x'], ['--'], ['--other', '--other'], ['--other', 'WORK']]
  for (const rest of bad) {
    assert.throws(() => bareWork(recArgv(...rest)), /UNKNOWN_ARGUMENT/, rest.join(' '))
  }
  assert.throws(() => bareWork(recArgv()), /UNKNOWN_ARGUMENT/)
  assert.throws(() => bareWork('not-an-array'), /node candidate-recovery\.mjs/)
})

test('recovery 裸参数闸门：叠参按原长度文案拒绝', () => {
  for (const rest of [['WORK', '--other'], ['WORK', 'EXTRA'], ['/nonexistent-recovery-work', '--s1']]) {
    assert.throws(() => bareWork(recArgv(...rest)), /node candidate-recovery\.mjs/, rest.join(' '))
  }
})

test('recovery 闸门先于任何取件与复算，裸路径不得绕过闸门', () => {
  const at = needle => {
    const i = recoverySource.indexOf(needle)
    assert(i >= 0, 'missing: ' + needle)
    return i
  }
  const s1 = at('const s1 = s1CliArgs(process.argv, { changes: false })')
  const history = at('const history = historyCliArgs(process.argv, { changes: false })')
  const reanchor = at("option === '--reanchor' ? buildReanchorPlan")
  const sleeves = at("option === '--sleeves' ? buildSleevePlan")
  const channel = at("option === '--channel' ? buildChannelPlan")
  const capture = at("option === '--capture-row' ? buildCaptureRowPlan : option === '--capture' ? buildCapturePlan : null")
  const bare = at('bareWork(capture ? [node, script, ...args] : process.argv)')
  assert(s1 < history && history < reanchor && reanchor < sleeves && sleeves < channel && channel < capture && capture < bare, 'all selectors must precede the work check')
  for (const needle of ['await capture(work)', 'await buildPlan(work)', 'await buildS1Plan(work, S1_EXPECTED.scope)',
    'await buildHistoryPlan(work)', 'await reviewInputs(work)']) {
    assert(bare < at(needle), '裸参数闸门必须先于 ' + needle)
  }
  assert(recoverySource.includes('const work = s1 ? s1.work : history ? history.work : bareWork(capture ?'))
  assert(!recoverySource.includes('process.argv[2]'), '裸 work 不得绕过闸门直接读 argv')
})

test('recovery：走原全量 resumeAt / 拒绝 / undo 内核并复用 plan.deps', () => {
  const imported = recoverySource.match(/import\s*\{([^{}]+)\}\s*from '\.\/candidate-plan\.mjs'/)
  assert(imported, 'missing plan imports')
  assert.deepEqual(imported[1].split(',').map(name => name.trim()).sort(),
    ['buildCapturePlan', 'buildCaptureRowPlan', 'buildChannelPlan', 'buildHistoryPlan', 'buildPlan', 'buildReanchorPlan', 'buildS1Plan', 'buildSleevePlan', 'historyCliArgs'])
  assert(recoverySource.includes(': history ? await buildHistoryPlan(work) : await buildPlan(work)'))
  assert(recoverySource.includes('const { steps, layout, compact } = s1 || history || capture ? base.deps : await reviewInputs(work)'))
  assert(recoverySource.includes('for (const { path, after } of manifest.rollback)'))
  assert(!recoverySource.includes("'--changes'"), 'recovery must not gain a changes option')
  // 原内核逐字保留：resumeAt、逐 leg 拒绝、undo 核验与旧回执字段。
  assert(recoverySource.includes('import { inventory, resumeAt } from'))
  assert(recoverySource.includes('assert.throws(() => resumeAt(leg, changed, before), cause)'))
  assert(recoverySource.includes('/move missing or ambiguous/'))
  assert(recoverySource.includes('/non-contiguous move sequence/'))
  assert(recoverySource.includes('/preimage or inode changed/'))
  assert(recoverySource.includes("files.get('undo/' + path)"))
  assert(recoverySource.includes("scope: 'in-memory-ledger-only'"))
})

test('recovery 不得持有差分摘要，也不得经 argv 收摘要', () => {
  assert.equal(recoverySource.split(DELTA_SHA).length - 1, 0, 'recovery must not hold the delta digest')
  assert(!/process\.argv[^\n]*[a-f0-9]{64}/.test(recoverySource), 'no digest may arrive through argv')
})

const LEGACY_OPTIONS = [undefined, '--probes', '--position', '--bundle', '--sealed-bundle',
  '--sealed-clients', '--sealed-display', '--sealed-binding', '--sealed-assembly', '--sealed-handoff',
  '--sealed-receipts', '--sealed-prestart', '--sealed-start-fault', '--sealed-return-n',
  '--sealed-s1-assembly', '--sealed-s1-handoff', '--sealed-s1-receipts']
const LEGACY_IDS = ['07', '86', '99', '100', '107', '126', '127', '999']

test('旧入参一律走原模式', { skip: SKIP_CHECK }, () => {
  for (const option of LEGACY_OPTIONS) {
    for (const id of LEGACY_IDS) {
      assert.equal(historyAssemblyMode(id, option), 'legacy', String(option) + ' ' + id)
    }
  }
})

test('本选项只放行三位新批号 >=127', { skip: SKIP_CHECK }, () => {
  for (const id of ['127', '128', '999']) {
    assert.equal(historyAssemblyMode(id, HISTORY_OPTION), 'relocated', id)
  }
})

test('错批号一律拒绝：两位、126、前导零、四位、非数字与空串', { skip: SKIP_CHECK }, () => {
  for (const id of ['07', '99', '126', '0127', '1270', 'abc', '', '127 ']) {
    assert.throws(() => historyAssemblyMode(id, HISTORY_OPTION), id)
  }
})

test('差分摘要只许出现在共同入口一处：装配与恢复都不得持有', { skip: SKIP_BOTH }, () => {
  assert.equal(planSource.split(DELTA_SHA).length - 1, 1, 'delta digest must appear exactly once in candidate-plan.mjs')
  assert(planSource.includes("const HISTORY_DELTA_SHA = '" + DELTA_SHA + "'"), 'delta digest must be a local constant')
  assert.equal(check.split(DELTA_SHA).length - 1, 0, 'bplus-check must not hold the delta digest')
  assert.equal(recoverySource.split(DELTA_SHA).length - 1, 0, 'recovery must not hold the delta digest')
  for (const source of [check, planSource, recoverySource]) {
    assert(!/process\.argv[^\n]*[a-f0-9]{64}/.test(source), 'no digest may arrive through argv')
  }
})

test('共同入口：固定同目录 history-delta.json、固定摘要、只收 work、内部取 HISTORY_SCOPE', { skip: SKIP_PLAN }, () => {
  const signature = planSource.match(/export async function buildHistoryPlan\(([^)]*)\) \{/)
  assert(signature, 'buildHistoryPlan must be exported from candidate-plan.mjs')
  assert.equal(signature[1].trim(), 'work', 'buildHistoryPlan must take only the work root')
  const body = grab(planSource, 'buildHistoryPlan', 'bplus/candidate-plan.mjs')
  assert(body.includes("await import('./history-assembly.mjs')"), 'the entry must take the scope from the pinned module')
  assert(body.includes('deriveHistoryPlan(work, HISTORY_SCOPE'), 'the entry must reuse the existing kernel')
  assert(!body.includes('process.argv'), 'the entry must not read caller arguments')
  assert(planSource.includes("const HISTORY_DELTA_FILE = 'history-delta.json'"))
  assert(planSource.includes('const bytes = local(HISTORY_DELTA_FILE, HISTORY_DELTA_SHA)'))
  assert(planSource.includes('assert.equal(sha(bytes), HISTORY_DELTA_SHA'))
  assert(planSource.includes('const local = (file, hash) => read(fileURLToPath(new URL(file, import.meta.url)), hash)'))
  assert.equal(planSource.split('async function deriveHistoryPlan(').length - 1, 1, 'deriveHistoryPlan must not be re-implemented')
})

test('buildHistoryPlan 防外注：多余实参在取作用域、取差分与复算之前即被拒', { skip: SKIP_PLAN }, async () => {
  const body = grab(planSource, 'buildHistoryPlan', 'bplus/candidate-plan.mjs')
  const patched = body.replace("await import('./history-assembly.mjs')", 'historyModule')
  assert.notEqual(patched, body, 'the pinned scope import must be stubbed for this negative')
  const calls = []
  const buildHistoryPlan = new Function('assert', 'historyModule', 'deriveHistoryPlan', 'readHistoryDelta',
    patched + '\nreturn buildHistoryPlan')(
    assert,
    { HISTORY_SCOPE: 'pinned-scope-under-test' },
    (...args) => { calls.push(['kernel', ...args]); return { delegated: true } },
    () => { calls.push(['delta']); throw new Error('the delta must not be read before the guard') },
  )
  const injections = [['61f18adb'], [undefined], [null], [{ path: 'x', before: {}, after: {} }],
    ['b0fb8472', []], ['/tmp/history-delta.json'], ['scope', 'changes', 'path']]
  for (const extra of injections) {
    await assert.rejects(() => buildHistoryPlan('/nonexistent-recovery-work', ...extra), /takes only the work root/)
  }
  await assert.rejects(() => buildHistoryPlan(), /takes only the work root/)
  assert.deepEqual(calls, [], 'no scope import, delta read or kernel call may happen before the guard')
})

test('接线形状：独立选项、relocated 流水、历史装配控制三键与补丁取件路径', { skip: SKIP_CHECK }, () => {
  assert(check.includes("const sealedHistoryAssembly = option === '" + HISTORY_OPTION + "'"))
  assert(check.includes("'" + HISTORY_OPTION + "', S1_HANDOFF_OPTION"))
  assert(check.includes("|| historyAssemblyMode(id, option) === 'relocated'"))
  assert(check.includes('sealedHistoryAssembly ? await captureHistory(work, plan, checks)'))
  assert(check.includes('control: { plan: historyPlan, priorScope: s1.control.priorScope, history: true }'))
  assert(check.includes("read(local('../regression/position/s1-history/history-guard.patch'), HISTORY_PATCH_SHA)"))
  assert(check.includes('history: historyPlanInputs({ patch, s1: plan.s1 })'))
  assert(check.includes('overlay: historyOverlay(plan.overlay)'))
  assert(check.includes('verify: historyVerifyVariant(checks)'))
  assert(check.includes('const sealed = sealHistoryScope({ prior: s1.sealed.names, inputs: historyInputs() })'))
  assert(check.includes('assertHistoryScope(sealed)'))
})

test('bplus-check 只经共同入口取差分与计划，其余校验全部保留', { skip: SKIP_CHECK }, () => {
  assert(check.includes("const { buildHistoryPlan } = await import('./bplus/candidate-plan.mjs')"))
  assert(check.includes('const historyPlan = await buildHistoryPlan(work)'))
  assert(check.includes('const s1 = await captureS1(work, plan, checks)'), 'the 107 to 126 step must stay')
  assert(!check.includes('historyDeltaSha'), 'bplus-check must not keep a local delta pin')
  assert(!check.includes('history-delta.json'), 'bplus-check must not resolve the delta path itself')
  assert(!check.includes('deriveHistoryPlan'), 'bplus-check must not call the kernel with caller-supplied scope or changes')
  assert(!check.includes('HISTORY_SCOPE'), 'bplus-check must not take the scope itself')
})

const planArgv = (...rest) => ['node', 'candidate-plan.mjs', ...rest]
const GATE = /UNKNOWN_ARGUMENT|node candidate-plan\.mjs/

test('plan：--history WORK 与 --history --changes WORK 只这两种形状', { skip: SKIP_PLAN }, () => {
  assert.deepEqual(historyCliArgs(planArgv('--history', 'WORK')), { history: true, changes: false, work: 'WORK' })
  assert.deepEqual(historyCliArgs(planArgv('--history', '--changes', 'WORK')), { history: true, changes: true, work: 'WORK' })
})

test('plan：未知、缺参、错序与叠用一律由参数闸门拒绝', { skip: SKIP_PLAN }, () => {
  const bad = [
    ['--history'],
    ['--history', '--changes'],
    ['--history', 'WORK', 'EXTRA'],
    ['--history', '--changes', 'WORK', 'EXTRA'],
    ['--history', '--unknown', 'WORK'],
    ['--history', 'WORK', '--changes'],
    ['--history', '--changes', '--changes', 'WORK'],
    ['--history', '--history', 'WORK'],
    ['--history', '--s1', 'WORK'],
    ['--history', 'WORK', '--s1'],
    ['--history', '--changes', '--s1', 'WORK'],
    ['--history', '-x'],
    ['--history', ''],
    ['--history', '--changes', ''],
  ]
  for (const rest of bad) {
    assert.throws(() => historyCliArgs(planArgv(...rest)), GATE, rest.join(' '))
  }
  assert.throws(() => historyCliArgs('not-an-array'), /must be an array/)
})

test('plan：裸参数与旧模式不隐式转新版', { skip: SKIP_PLAN }, () => {
  for (const rest of [[], ['WORK'], ['--changes', 'WORK'], ['--s1', 'WORK'], ['--s1', '--changes', 'WORK']]) {
    assert.equal(historyCliArgs(planArgv(...rest)), null, rest.join(' '))
  }
})

test('recovery：只增 --history WORK，--changes 一律拒绝', { skip: SKIP_PLAN }, () => {
  const strict = { changes: false }
  assert.deepEqual(historyCliArgs(recArgv('--history', 'WORK'), strict), { history: true, changes: false, work: 'WORK' })
  assert.throws(() => historyCliArgs(recArgv('--history', '--changes', 'WORK'), strict), GATE)
  assert.throws(() => historyCliArgs(recArgv('--history'), strict), GATE)
  assert.throws(() => historyCliArgs(recArgv('--history', 'WORK', 'EXTRA'), strict), GATE)
  for (const rest of [[], ['WORK'], ['--s1', 'WORK']]) {
    assert.equal(historyCliArgs(recArgv(...rest), strict), null, rest.join(' '))
  }
})

// 子进程负例：只在 recovery 的静态依赖齐备时实跑；缺依赖时显式跳过，实跑留总控。
const bplusDir = new URL('./bplus/', import.meta.url)
const REQUIRED = ['./candidate-plan.mjs', './s1-assembly.mjs', '../candidate-review.mjs', '../compact.mjs',
  '../../integration/plan.mjs']
const missingDeps = REQUIRED.filter(name => !existsSync(new URL(name, bplusDir)))
const SKIP_SPAWN = missingDeps.length ? '依赖不足，子进程实跑留总控：' + missingDeps.join(' ') : false

test('子进程实跑：recovery 对裸 --other / 空 / 叠参在任何文件访问前拒绝', { skip: SKIP_SPAWN }, () => {
  const run = (...args) => spawnSync(process.execPath, [recoveryPath, ...args], { encoding: 'utf8' })
  const cases = [
    ...['--capture', '--capture-row'].flatMap(option => [
      [[option], /UNKNOWN_ARGUMENT/],
      [[option, ''], /UNKNOWN_ARGUMENT/],
      [[option, '--changes', 'WORK'], /UNKNOWN_ARGUMENT/],
      [[option, '--history', 'WORK'], /UNKNOWN_ARGUMENT/],
      [[option, 'WORK', 'extra'], /node candidate-recovery\.mjs/],
    ]),
    [['--capture-row', '--capture', 'WORK'], /UNKNOWN_ARGUMENT/],
    [['--capture', '--capture-row', 'WORK'], /UNKNOWN_ARGUMENT/],
    [['--other'], /UNKNOWN_ARGUMENT/],
    [[''], /UNKNOWN_ARGUMENT/],
    [['--changes', '/nonexistent-recovery-work'], /UNKNOWN_ARGUMENT/],
    [['--other', '--other'], /UNKNOWN_ARGUMENT/],
    [['/nonexistent-recovery-work', '--other'], /node candidate-recovery\.mjs/],
  ]
  for (const [args, pattern] of cases) {
    const result = run(...args)
    assert(!result.error, 'spawn failed: ' + args.join(' '))
    assert.notEqual(result.status, 0, 'must reject: ' + args.join(' '))
    assert.match(result.stderr, pattern, args.join(' '))
    assert(!/ENOENT|EACCES|ENOTDIR|EISDIR/.test(result.stderr),
      'no file access may happen before the gate: ' + args.join(' '))
  }
})

// R6 修订：移除主机空闲内存等待行，只作用于历史装配候选；旧模式逐字原样。
test('verified dependency reuse preserves the cold path and both checks, with no fallback', { skip: SKIP_CHECK }, () => {
  const adapt = new Function('assert', grab(check, 'withVerifiedCache', 'bplus-check.mjs') +
    '\nreturn withVerifiedCache')(assert)
  const lines = [
    "if [[ ${1:-} == outer ]]; then",
    "    /bin/bash \"$0\" inner \"$(readlink /proc/self/ns/net)\" \"$(readlink /proc/self/ns/mnt)\"",
    "[[ $# == 3 && $1 == inner && $(id -u) == 0 ]]",
    "node \"$audit\" stream-check \"$bundle\"",
    "for side in backend frontend; do",
    "for name in vendor-deps vendor-packages; do extract \"$name\" \"$root\"; done",
    "node \"$audit\" audit \"$root\"",
    "python3 -IS \"$stage/source-kit.py\" \"$bundle/payload\" --deps \"$deps\" \\",
    "rmdir \"$backend/frontend_modules\" \"$backend/interview_service\"",
    "node \"$audit\" audit \"$root\""
  ]
  const header = lines.join('\n')
  const revised = adapt(header)
  assert.equal(check.split('if (channelCache) head = withVerifiedCache(head)').length, 2)
  assert(revised.includes('== outer || ${1:-} == outer-cache'))
  assert(revised.includes('if [[ $4 == outer-cache ]]; then'))
  assert(revised.includes('== "$1" ]]'))
  assert(revised.includes('remount,bind,ro,nosuid,nodev'))
  assert.equal(revised.split('bind_dep "$cache/').length, 4)
  assert(revised.includes('else\n' + lines.slice(4, 6).join('\n') + '\nfi'))
  assert.equal(revised.split(lines[6]).length, 3)
  assert(revised.indexOf(lines[3]) < revised.indexOf('bind_dep "$cache/'))
  assert(revised.indexOf(lines[6]) < revised.indexOf(lines[7]))
  assert(revised.lastIndexOf(lines[6]) > revised.indexOf(lines[7]))
  assert(revised.indexOf('E48_DEPS_MODE') > revised.lastIndexOf(lines[6]))
  for (const i of [0, 1, 2, 4, 5, 8, 9]) {
    assert.throws(() => adapt(lines.filter((_, j) => i !== j).join('\n')), /dependency driver anchor/)
  }
  assert.throws(() => adapt(header + '\n' + lines[4]), /dependency driver anchor/)
})

const RAM_WAIT_LINE = "  [[ $(awk '/MemAvailable:/ {print $2}' /proc/meminfo) -ge 6291456 ]]\n"
const historyDriverHead = check
  ? new Function('assert', grab(check, 'historyDriverHead', 'bplus-check.mjs') + '\nreturn historyDriverHead')(assert)
  : null

test('R6 修订：唯一作用域，只在历史装配一处接线', { skip: SKIP_CHECK }, () => {
  assert.equal(check.split('function historyDriverHead(head, enabled) {').length - 1, 1,
    'the helper must be defined exactly once')
  assert.equal(check.split('let head = historyDriverHead(head0, sealedHistoryAssembly)').length - 1, 1,
    'the helper must be wired exactly once')
  assert.equal(check.split('let head = head0').length - 1, 0, 'the original assignment must be replaced')
  const helper = check.indexOf('function historyDriverHead(head, enabled) {')
  const prepare = check.indexOf('async function prepare(')
  assert(helper >= 0 && prepare > helper, 'the helper must sit before prepare')
})

test('R6 修订：enabled 严格 false 时逐字原样', { skip: SKIP_CHECK }, () => {
  for (const head of ['', RAM_WAIT_LINE, 'a\n' + RAM_WAIT_LINE + 'b\n', 'no probe here\n']) {
    assert.equal(historyDriverHead(head, false), head)
  }
})

test('R6 修订：enabled 严格 true 时只移除该整行', { skip: SKIP_CHECK }, () => {
  assert.equal(historyDriverHead(RAM_WAIT_LINE, true), '')
  assert.equal(historyDriverHead('before\n' + RAM_WAIT_LINE + 'after\n', true), 'before\nafter\n')
})

test('R6 修订：未命中、重复、边界不完整与残余探测一律失败', { skip: SKIP_CHECK }, () => {
  const bare = RAM_WAIT_LINE.trimEnd()
  const bad = [
    ['missing', 'before\nafter\n'],
    ['duplicated', 'before\n' + RAM_WAIT_LINE + RAM_WAIT_LINE + 'after\n'],
    ['no trailing newline', 'before\n' + bare],
    ['one leading space', 'before\n ' + bare.trimStart() + '\nafter\n'],
    ['trailing space', 'before\n' + bare + ' \nafter\n'],
    ['not at a line start', 'before ' + RAM_WAIT_LINE + 'after\n'],
    ['extra similar probe', 'before\n' + RAM_WAIT_LINE + '  [[ -f /proc/meminfo ]]\nafter\n'],
    ['residual MemAvailable', 'before\n' + RAM_WAIT_LINE + 'echo MemAvailable\nafter\n'],
  ]
  for (const [label, head] of bad) {
    assert.throws(() => historyDriverHead(head, true), /historyDriverHead|pinned|probe/, label)
  }
  for (const enabled of [undefined, null, 0, 1, 'true', 'false']) {
    assert.throws(() => historyDriverHead('x\n', enabled), /historyDriverHead/, String(enabled))
  }
})

test('R6 修订：其余保护逐字不变', { skip: SKIP_CHECK }, () => {
  for (const needle of [
    "const [head0, tail] = driver.split(",
    "assert(tail && head0.endsWith('ln -s /work/interview_service interview_service'))",
    "const anchor = 'tools=$(dirname \"$(realpath -e \"$0\")\")",
    "assert.equal(parts.length, 2, 'driver tools anchor must appear exactly once')",
    "head = parts[0] + assemblyBindCommands(names).join(",
    "const script = head.replace('export FAMS_RESEARCH_SANDBOX=',",
    "if (option === '--sealed-assembly' && id === SEALED_ASSEMBLY_BATCH && mode === '--verify') {",
  ]) {
    assert(check.includes(needle), 'must stay byte identical: ' + needle)
  }
  assert(!check.includes('historyDriverHead(head0, head0)'))
})

// HIST 交接/回执新选项（批号 128..999，仅三位）：旧选项与旧批号一律走原模式或被拒绝，接线只在新分支。
const HIST_HANDOFF_LITERAL = '--sealed-history-handoff'
const HIST_RECEIPTS_LITERAL = '--sealed-history-receipts'
const historyHandoffMode = check
  ? new Function('assert', 'HISTORY_HANDOFF_OPTION', 'HISTORY_RECEIPTS_OPTION', 'assertHistoryHandoffBatch',
    grab(check, 'historyHandoffMode', 'bplus-check.mjs') + '\nreturn historyHandoffMode')(
    assert, HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION, assertHistoryHandoffBatch)
  : null
const handoffPath = here('../controller/bplus-handoff.mjs')
const verifyPath = here('../controller/verify.mjs')
const handoff = existsSync(handoffPath) ? readFileSync(handoffPath, 'utf8') : ''
const verifySource = existsSync(verifyPath) ? readFileSync(verifyPath, 'utf8') : ''
const SKIP_HANDOFF = handoff ? false : 'controller/bplus-handoff.mjs 不在本目录，正式布局实跑留总控'
const SKIP_VERIFY = verifySource ? false : 'controller/verify.mjs 不在本目录，正式布局实跑留总控'

test('HIST 新选项常量：与派工字面量一致且互不相同', () => {
  assert.equal(HISTORY_HANDOFF_OPTION, HIST_HANDOFF_LITERAL)
  assert.equal(HISTORY_RECEIPTS_OPTION, HIST_RECEIPTS_LITERAL)
  assert.notEqual(HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION)
  assert.notEqual(HISTORY_HANDOFF_OPTION, '--sealed-history-assembly')
  assert.notEqual(HISTORY_RECEIPTS_OPTION, '--sealed-history-assembly')
})

test('HIST 新选项批号闸门：只放行三位、无前导零且 >= 128 的新批', { skip: SKIP_CHECK }, () => {
  for (const option of [HIST_HANDOFF_LITERAL, HIST_RECEIPTS_LITERAL]) {
    for (const id of ['128', '129', '500', '999']) {
      assert.equal(historyHandoffMode(id, option), 'relocated', option + ' ' + id)
    }
    for (const id of ['127', '126', '107', '100', '99', '0128', '1280', 'abc', '', 128, null, undefined]) {
      assert.throws(() => historyHandoffMode(id, option), /history handoff batch id/, option + ' ' + id)
    }
  }
})

test('HIST 新选项闸门：旧选项与旧模式逐字走原模式，不被新分支接管', { skip: SKIP_CHECK }, () => {
  for (const option of ['--sealed-history-assembly', '--sealed-assembly', '--sealed-handoff',
    '--sealed-receipts', '--sealed-s1-handoff', '--sealed-s1-receipts', '--probes', '--bundle',
    undefined, '']) {
    for (const id of ['107', '126', '127', '128', '999', '12']) {
      assert.equal(historyHandoffMode(id, option), 'legacy', String(option) + ' ' + id)
    }
  }
})

test('旧历史装配选项闸门逐字不变：仍只放行 >= 127，且不认新选项', { skip: SKIP_CHECK }, () => {
  for (const id of ['127', '128', '999']) {
    assert.equal(historyAssemblyMode(id, '--sealed-history-assembly'), 'relocated', id)
  }
  // 两类拒绝必须分开匹配：下限类与格式类报的是不同文案，混用同一匹配会把格式类误判为下限类。
  // 下限类：三位、无前导零但 < 127，报 history assembly batch id must be at least 127。
  for (const id of ['126', '107']) {
    assert.throws(() => historyAssemblyMode(id, '--sealed-history-assembly'),
      /history assembly batch id must be at least 127/, id)
  }
  // 格式类：非三位或带前导零，报 unexpected batch id；两条文案互不包含，匹配不得放宽。
  for (const id of ['99', '0127', '1270']) {
    assert.throws(() => historyAssemblyMode(id, '--sealed-history-assembly'), /unexpected batch id: /, id)
  }
  for (const option of [HIST_HANDOFF_LITERAL, HIST_RECEIPTS_LITERAL]) {
    for (const id of ['127', '128', '999']) assert.equal(historyAssemblyMode(id, option), 'legacy', option + ' ' + id)
  }
})

test('HIST 新选项接线：只在历史分支内，各处恰好一次', { skip: SKIP_CHECK }, () => {
  for (const [needle, times] of [
    ["function historyHandoffMode(id, option) {", 1],
    ["const sealedHistoryReceipts = option === HISTORY_RECEIPTS_OPTION", 1],
    ["const sealedHistoryHandoff = option === HISTORY_HANDOFF_OPTION || sealedHistoryReceipts", 1],
    ["const sealedHistoryAssembly = option === '--sealed-history-assembly' || sealedHistoryHandoff", 1],
    ["if (sealedHistoryHandoff) assertHistoryHandoffBatch(id)", 1],
    ["|| historyHandoffMode(id, option) === 'relocated'", 1],
    ["await mod.joinHistoryHandoff(work, space, files, sealedHistoryReceipts)", 1],
    ["id, work, sealedHandoff || sealedS1Handoff || sealedHistoryHandoff || captureHandoff)", 1],
    ["await joinCaptureHandoff(work, space, files)", 1],
    ["await joinCaptureReturnNHandoff(work, space, files, id)", 1],
    ["const captureReturnN = option === '--sealed-capture-return-n'", 1],
    ["const captureRowReturnN = option === '--sealed-capture-row-return-n'", 1],
    ["await joinCaptureRowHandoff(work, space, files)", 1],
    ["await joinCaptureRowReturnNHandoff(work, space, files, id)", 1],
    ["await joinChannelHandoff(work, space, files)", 1],
    ["await joinChannelReturnNHandoff(work, space, files, id)", 1],
    ["await joinSleeveHandoff(work, space, files)", 1],
    ["await joinSleeveReturnNHandoff(work, space, files, id)", 1],
    ["from '../controller/history-target.mjs'", 1],
    ["HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION, assertHistoryHandoffBatch", 1],
  ]) {
    assert.equal(check.split(needle).length - 1, times, 'must appear exactly ' + times + ' time(s): ' + needle)
  }
})

test('HIST 新选项接线：旧选项、旧闸门与旧交接入口逐字不变', { skip: SKIP_CHECK }, () => {
  for (const needle of [
    "function historyAssemblyMode(id, option) {",
    "if (option !== '--sealed-history-assembly') return 'legacy'",
    "assert(Number(id) >= 127, 'history assembly batch id must be at least 127: ' + id)",
    "const sealedS1Assembly = option === S1_ASSEMBLY_OPTION || sealedS1Handoff || sealedHistoryAssembly",
    "if (sealedS1Handoff) assertS1HandoffBatch(id)",
    "await mod.joinHandoff(work, space, files, sealedReceipts,",
    "await mod.joinS1Handoff(work, space, files, sealedS1Receipts)",
    "let head = historyDriverHead(head0, sealedHistoryAssembly)",
  ]) {
    assert.equal(check.split(needle).length - 1, 1, 'must stay byte identical: ' + needle)
  }
  // 新分支不得触发旧 107 交接或 S1 交接。
  assert(!check.includes('joinHandoff(work, space, files, sealedHistoryReceipts'))
  assert(!check.includes('joinS1Handoff(work, space, files, sealedHistoryReceipts'))
})

test('HIST 交接入口：同一内核、127 回执、禁 shareTools、拒旧标签', { skip: SKIP_HANDOFF }, () => {
  for (const [needle, times] of [
    ["export async function joinHistoryHandoff(work, space, files, withReceipts = false) {", 1],
    ["from './history-target.mjs'", 1],
    ["assertHistoryTableFile()", 1],
    ["identity: HISTORY_CONTROL_TARGET,", 1],
    ["target: historyControlTarget(),", 1],
    ["receiptPath: HISTORY_ASSEMBLY_RECEIPT,", 1],
    ["receiptSha: HISTORY_ASSEMBLY_RECEIPT_SHA,", 1],
    ["const { buildHistoryPlan } = await import('../release/bplus/candidate-plan.mjs')", 1],
    ["const plan = await buildHistoryPlan(root)", 1],
    ["shareToolsDir: null,", 3],
    ["allowPrestart: false, allowReturnN: false,", 3],
    ["identity, target: captureControlTarget(identity),", 1],
    ["const { receiptPath, receiptSha } = captureHandoffProfile(identity)", 1],
    ["plan: identity === 'CAP242' ? buildTransitionPlan", 1],
    [": identity === 'CAP185' ? buildReanchorPlan", 1],
    [": identity === 'CAP175' ? buildSleevePlan", 1],
    [": identity === 'CAP151' ? buildChannelPlan : identity === 'CAP144' ? buildCaptureRowPlan : buildCapturePlan,", 1],
    ["assertHistoryReceipt(receipt)", 1],
    ["assertHistoryToolDigests(digests, receipt.tools)", 2],
    ["assert(!text.includes('b107-')", 2],
    ["assert(!text.includes('s126-')", 1],
    ["return joinKernel(context, work, space, files, withReceipts, false, false, false)", 2],
  ]) {
    assert.equal(handoff.split(needle).length - 1, times, 'must appear exactly ' + times + ' time(s): ' + needle)
  }
  // 旧入口逐字不变。
  for (const needle of [
    "export async function joinHandoff(work, space, files,",
    "export async function joinS1Handoff(work, space, files, withReceipts = false) {",
    "identity: S1_CONTROL_TARGET,",
    "receiptPath: S1_ASSEMBLY_RECEIPT,",
    "return joinKernel(B107_CONTEXT, work, space, files, withReceipts, withPrestart, fault, returnN)",
  ]) {
    assert.equal(handoff.split(needle).length - 1, 1, 'must stay byte identical: ' + needle)
  }
})

test('HIST 与 CAP137 逐版核对，B107 / S126 保留相同的封存约束', { skip: SKIP_VERIFY }, () => {
  for (const [needle, times] of [
    ["from './history-target.mjs'", 1],
    ["  || target === S1_CONTROL_TARGET || target === HISTORY_CONTROL_TARGET\n", 1],
    ["  if (target === HISTORY_CONTROL_TARGET) {\n", 1],
    ["    assertHistoryTableFile()\n    return historyControlTarget()\n", 1],
    ["const sealedCandidate = target => Object.hasOwn(builds, target) || target === 'B107' || isCaptureTarget(target)\n", 1],
    ["    if (sealedCandidate(target)) assert.notEqual(base.layers.R, R.digest)\n", 1],
    ["export const buildPhases = target => !Object.hasOwn(builds, target) && sealedCandidate(target)\n", 1],
    ["    } else if (target === HISTORY_CONTROL_TARGET || isCaptureTarget(target)) {\n", 1],
    ["        assertCaptureAssemblyEvidence(observed, target)\n", 1],
    ["        assertHistoryAssemblyEvidence(assertHistoryReceipt(JSON.parse(build)), observed)\n", 1],
    ["      assertHistoryStreamCheck(phaseLines[0])\n", 1],
    ["        layers: readHistoryLayerRows(lines),\n", 1],
    ["        const label = isCaptureTarget(target) ? target.toLowerCase() + '-rollback-' + side : historyLayerLabel('R', side)\n", 1],
    ["  if (sealedCandidate(target)) {\n", 1],
    ["  if (sealedCandidate(target) && Object.hasOwn(confirmation, 'checkHash')) {\n", 1],
  ]) {
    assert.equal(verifySource.split(needle).length - 1, times, 'must appear exactly ' + times + ' time(s): ' + needle)
  }
  for (const needle of [
    "export const isCandidate = target => ['C48','C60','C65','C84'].includes(target) || sealedCandidate(target)\n",
    "  if (target === S1_CONTROL_TARGET) {\n",
    "    } else if (target === S1_CONTROL_TARGET) {\n",
    "      assertS1StreamCheck(phaseLines[0])\n",
    "        layers: readS1LayerRows(lines),\n",
    "        const label = s1LayerLabel('R', side)\n",
  ]) {
    assert.equal(verifySource.split(needle).length - 1, 1, 'must stay byte identical: ' + needle)
  }
})

// 历史版（已核 127）页面预检接线：独立入口、只走本批 HIST 交接一次、旧入口与 S1 入口逐字不变。
const proxyAuditPath = here('../navigation/proxy-audit.mjs')
const pagesPath = here('../navigation/bplus-pages.mjs')
const pageTargetPath = here('../navigation/history-page-target.mjs')
const kernelPath = here('../navigation/s1-page-kernel.mjs')
const proxyAudit = existsSync(proxyAuditPath) ? readFileSync(proxyAuditPath, 'utf8') : ''
const pages = existsSync(pagesPath) ? readFileSync(pagesPath, 'utf8') : ''
const pageTarget = existsSync(pageTargetPath) ? readFileSync(pageTargetPath, 'utf8') : ''
const kernel = existsSync(kernelPath) ? readFileSync(kernelPath, 'utf8') : ''
const SKIP_NAV = proxyAudit && pages && pageTarget && kernel
  ? false : 'navigation 兄弟件不在本目录，正式布局实跑留总控'
const historyPageBatch = kernel
  ? new Function('assert', 'HISTORY_PAGE_MIN_BATCH',
    grab(kernel, 'assertHistoryPageBatch', 'navigation/s1-page-kernel.mjs')
    + '\nreturn assertHistoryPageBatch')(assert, 129)
  : null

test('历史版页面批号闸门：只放行三位、无前导零且 >= 129 的新批', { skip: kernel ? false : '内核不在本目录' }, () => {
  for (const id of ['129', '130', '500', '999']) assert.equal(historyPageBatch(id), id)
  for (const id of ['128', '127', '126', '107', '100', '99', '0129', '1290', 'abc', '', 129, null, undefined]) {
    assert.throws(() => historyPageBatch(id), /history page batch id/, String(id))
  }
})

test('历史版页面入口：旧交接闸门不接管页面入口，页面入口走自己的批号闸门', { skip: SKIP_CHECK }, () => {
  for (const option of ['--sealed-history-page-check', '--sealed-history-intent-check']) {
    for (const id of ['128', '129', '999']) assert.equal(historyHandoffMode(id, option), 'legacy', option + ' ' + id)
  }
  assert.equal(check.split('if (historyPage) historyPageGate.assertHistoryPageBatch(id)').length - 1, 1)
})

test('报表分仓修正只接受固定增量，拒绝自定义计划或输入', { skip: SKIP_PLAN }, async () => {
  const { buildSleevePlan, captureInputFor } = await import(pathToFileURL(planPath))
  assert.equal(captureInputFor('sleeves'), '5c7946c9b6ee12e648ea4110a603425060ee72505d450265caaa127f96289d1a')
  assert.notEqual(captureInputFor('sleeves'), captureInputFor('channel'))
  assert.throws(() => captureInputFor('sleeves-custom'), /pinned plan/)
  await assert.rejects(buildSleevePlan('unused', {}), /only the work root/)
})

test('历史版页面接线：独立入口、本批交接恰好一次、未支持的 live 入口继续拒绝', { skip: SKIP_CHECK }, () => {
  for (const [needle, times] of [
    ["const historyPageGate = option && option.startsWith('--sealed-history-')", 1],
    ["const historyPageFlags = historyPageGate ? historyPageGate.resolveHistoryPageOptions(option) : null", 1],
    ["const historyPageCheck = !!historyPageFlags && historyPageFlags.historyPageCheck", 1],
    ["const historyIntentCheck = !!historyPageFlags && historyPageFlags.historyIntentCheck", 1],
    ["const historyPage = !!historyPageFlags && historyPageFlags.historyPage", 1],
    ["const historyLive = !!historyPageFlags && historyPageFlags.historyLive", 1],
    ["assert(!(historyPageCheck && historyIntentCheck), '本批页面入口互斥')", 1],
    ["if (historyLive && !historyLiveSupported) historyPageGate.refuseHistoryLive(option)", 1],
    ["const sealedHistoryReceipts = option === HISTORY_RECEIPTS_OPTION || historyPage", 1],
    ["if (historyPage) historyPageGate.assertHistoryPageBatch(id)", 1],
    ["|| historyHandoffMode(id, option) === 'relocated' || historyPage", 1],
    ["assert(pageMode || s1Page || historyPage || captureIntentCheck || captureLive || [undefined, '--probes', '--position',", 1],
    ["const captureIntentCheck = option === '--sealed-capture-intent-check'", 1],
    ["const captureRowHandoff = option === '--sealed-capture-row-receipts' || captureRowReturnN", 1],
    ["const reanchorCache = transitionCache || option === '--sealed-reanchor-verified-assembly' || reanchorHandoff", 1],
    ["const reanchorAssembly = transitionAssembly || option === '--sealed-reanchor-assembly' || reanchorCache", 1],
    ["const sameTab = option === '--sealed-transition-return' || option === '--sealed-reanchor-return'", 1],
    ["const navigation = transitionNav || option === '--sealed-reanchor-navigation' || sameTab", 1],
    ["const reanchorPosition = transitionPosition || option === '--sealed-reanchor-position-session' || navigation", 1],
    ["const reanchorMatrix = transitionMatrix || option === '--sealed-reanchor-matrix'", 1],
    ["const reanchorHandoff = transitionHandoff || nativeVolume !== null || rehearsal !== null || option === '--sealed-reanchor-receipts' || reanchorReturnN || reanchorIntentCheck || reanchorLive || reanchorMatrix", 1],
    ["await withInstalledMatrix(work, space, files, transitionHandoff ? 'CAP242' : 'CAP185')", 1],
    ["if (navigation) {", 1],
    ["withNavigation(work, files, sameTab, target)", 1],
    ["assertReanchorPageTools(files)", 1],
    ["withReanchorIntentCheck(work, files, id)", 1],
    ["const sleeveCache = reanchorCache || option === '--sealed-sleeves-verified-assembly' || sleeveHandoff", 1],
    ["const sleeveHandoff = option === '--sealed-sleeves-receipts' || sleeveReturnN || sleeveIntentCheck || sleeveLive", 1],
    ["const sleevePosition = option === '--sealed-sleeves-position-session'", 1],
    ["const sleeveLive = option === '--sealed-sleeves-intents' || sleevePosition", 1],
    ["const sleeveIntentCheck = option === '--sealed-sleeves-intent-check'", 1],
    ["assertSleevePageTools(files)", 1],
    ["withSleeveIntentCheck(work, files, id)", 1],
    ["const sleeveAssembly = reanchorAssembly || option === '--sealed-sleeves-assembly' || sleeveCache", 1],
    ["const channelAssembly = option === '--sealed-channel-assembly' || channelCache || sleeveAssembly", 1],
    ["const channelCache = option === '--sealed-channel-verified-assembly' || channelHandoff || sleeveCache", 1],
    ["const channelPosition = option === '--sealed-channel-position-session'", 1],
    ["const channelLive = option === '--sealed-channel-intents' || channelPosition", 1],
    ["const channelHandoff = option === '--sealed-channel-receipts' || channelReturnN || channelIntentCheck || channelLive", 1],
    ["assertChannelPageTools(files)", 1],
    ["withChannelIntentCheck(work, files, id)", 1],
    ["const captureRowAssembly = option === '--sealed-capture-row-assembly' || captureRowHandoff || channelAssembly", 1],
    ["const revision = transitionAssembly ? 'transition' : reanchorAssembly ? 'reanchor' : sleeveAssembly ? 'sleeves' : channelAssembly ? 'channel' : captureRowAssembly ? 'row' : true", 1],
    ["const sealedCaptureAssembly = option === '--sealed-capture-assembly' || captureHandoff || captureRowAssembly", 1],
    ["const captureRowPosition = option === '--sealed-capture-row-position-session'", 1],
    ["const captureRowLive = option === '--sealed-capture-row-intents' || captureRowPosition", 1],
    ["const firstCaptureBatch = transitionVolume ? 253 : transitionNav ? 251 : transitionMatrix ? 250 : transitionPosition ? 249 : transitionLive ? 248 : transitionIntentCheck ? 247 : transitionHandoff ? 244 : transitionCache ? 243 : transitionAssembly ? 240 : reanchorMatrix ? 192 : reanchorPosition ? 191 : reanchorLive ? 190", 1],
    ["  : reanchorIntentCheck ? 189 : reanchorHandoff ? 188 : reanchorAssembly ? 185 : sleevePosition ? 180 : sleeveLive ? 179", 1],
    ["  : sleeveIntentCheck ? 178 : sleeveReturnN ? 177 : sleeveHandoff ? 176", 1],
    ["  : sleeveAssembly ? 175 : channelPosition ? 156 : channelLive ? 155", 1],
    ["  : channelIntentCheck ? 154 : channelReturnN ? 153 : channelHandoff ? 152", 1],
    ["  : channelCache ? 151 : channelAssembly ? 150 : captureRowPosition ? 149 : captureRowLive ? 148", 1],
    ["  : captureRowIntentCheck ? 147 : captureRowReturnN ? 146 : captureRowHandoff ? 145 : captureRowAssembly ? 144", 1],
    ["const target = transitionHandoff ? 'CAP242' : reanchorHandoff ? 'CAP185' : sleeveHandoff ? 'CAP175' : channelHandoff ? 'CAP151' : captureRowHandoff ? 'CAP144' : 'CAP137'", 1],
    ["withCaptureLive(work, files, !position, target)", 1],
    ["withCapturePositionSession(work, files, id, target)", 1],
    ["assertCaptureRowPageTools(files)", 1],
    ["withCaptureRowIntentCheck(work, files, id)", 1],
    ["  : capturePosition ? 143 : captureLive ? 142 : captureIntentCheck ? 140 : captureReturnN ? 139 : captureHandoff ? 138 : 137", 1],
    ["assertCapturePageTools(files)", 1],
    ["withCaptureIntentCheck(work, files, id)", 1],
    ["'--sealed-history-page-check', '--sealed-history-intent-check',\n  '--sealed-history-intents', '--sealed-history-position-session']", 1],
    ["if (sealedHistoryHandoff && !historyPage && !historyLiveSupported) {", 1],
    ["async function runHistoryPages(work, space, files, option) {", 1],
    ["await joinHistoryHandoff(work, space, files, true)", 2],
    ["gate.assertHistoryPageTools(files)", 2],
    ["withHistoryPages(work, files, { intents: option === gate.HISTORY_INTENT_CHECK_OPTION })", 1],
    ["if (historyPage) await runHistoryPages(work, space, files, option)", 1],
    ["await mod.joinHistoryHandoff(work, space, files, sealedHistoryReceipts)", 1],
  ]) {
    assert.equal(check.split(needle).length - 1, times, 'must appear exactly ' + times + ' time(s): ' + needle)
  }
  // 本批交接恰好一次：非页面入口、页面入口与 live 入口三者互斥，三处调用各一处。
  assert.equal(check.split('joinHistoryHandoff(work, space, files').length - 1, 3)
  for (const needle of [
    "if (sealedS1Handoff && !s1Page) {",
    "await mod.joinS1Handoff(work, space, files, sealedS1Receipts)",
    "if (s1Page) await withS1Pages(work, space, files, option)",
    "const sealedHistoryAssembly = option === '--sealed-history-assembly' || sealedHistoryHandoff",
    "if (sealedHistoryHandoff) assertHistoryHandoffBatch(id)",
    "if (sealedS1Handoff) assertS1HandoffBatch(id)",
    "id, work, sealedHandoff || sealedS1Handoff || sealedHistoryHandoff || captureHandoff)",
  ]) {
    assert.equal(check.split(needle).length - 1, 1, 'must stay byte identical: ' + needle)
  }
  // 不得借 107/126 回执或旧预检：历史版页面入口自身（闸门块与 runHistoryPages）不得触碰旧版本目录与旧预检。
  // 旧 S1 入口的说明注释里本就列有这些字样，故只核历史版入口自身区域，不整文件断言。
  const gateAt = check.indexOf("const historyPageGate = option && option.startsWith('--sealed-history-')")
  const gateEnd = check.indexOf("const sealedS1Receipts = option === S1_RECEIPTS_OPTION || s1Page")
  const runAt = check.indexOf("async function runHistoryPages(work, space, files, option) {")
  const runEnd = check.indexOf('\n}\n', runAt)
  assert(gateAt >= 0 && gateEnd > gateAt && runAt >= 0 && runEnd > runAt)
  for (const region of [check.slice(gateAt, gateEnd), check.slice(runAt, runEnd + 3)]) {
    for (const forbidden of ['assembly-107', 'assembly-126', 'bpcheck116', 'bpcheck119',
      'source-109', 'source-114', 'source-116', 'source-119', 'browser-35']) {
      assert.equal(region.split(forbidden).length - 1, 0,
        'must not appear in the history page entry: ' + forbidden)
    }
  }
})

test('页面内核：新增历史版导出，旧导出与旧断言逐字不变', { skip: kernel ? false : '内核不在本目录' }, () => {
  for (const [needle, times] of [
    ["export const HISTORY_PAGE_CHECK_OPTION = '--sealed-history-page-check'", 1],
    ["export const HISTORY_INTENT_CHECK_OPTION = '--sealed-history-intent-check'", 1],
    ["export const HISTORY_PAGE_MIN_BATCH = 129", 1],
    ["export function assertBatchLabels(text, identity) {", 1],
    ["export function assertNoPreviousResidue(files, identity, table, previous) {", 1],
    ["export function resolveHistoryPageOptions(option) {", 1],
    ["export function refuseHistoryLive(option) {", 1],
    ["export function assertHistoryPageBatch(id) {", 1],
  ]) {
    assert.equal(kernel.split(needle).length - 1, times, 'must appear exactly ' + times + ' time(s): ' + needle)
  }
  for (const needle of [
    "export const S1_PAGE_CHECK_OPTION = '--sealed-s1-page-check'",
    "export const S1_INTENT_CHECK_OPTION = '--sealed-s1-intent-check'",
    "export function requiredPins(identity, table) {",
    "export function stalePins(previous) {",
    "export function assertTarget(target) {",
    "export function assertToolSet(files, target) {",
    "export function resolvePageOptions(option, names = {}) {",
    "export function refuseS1Live(option) {",
    "export const S1_PAGE_EXPECT = Object.freeze({ checks: 54, history: 3 })",
    "export const S1_INTENT_EXPECT = Object.freeze({ checks: 54, history: 3, lookupLegs: 3 })",
  ]) {
    assert.equal(kernel.split(needle).length - 1, 1, 'must stay byte identical: ' + needle)
  }
})

test('页面预检共用内核：126 入口逐字保持，HIST 只换已核身份、账本与工具名清单', { skip: SKIP_NAV }, () => {
  const gated = [['CaptureRow', 'CAP144'], ['Channel', 'CAP151'], ['Sleeve', 'CAP175']]
  for (const [needle, times] of [
    ["function withBatchPages(work, files, { intents, identity, ledger, toolNames, initialGate = false }) {", 1],
    ["export function withS126Pages(work, files, { intents = false } = {}) {", 1],
    ["export function withHistoryPages(work, files, { intents = false } = {}) {", 1],
    ["const identity = HISTORY_CONTROL_TARGET", 1],
    ["export function withCaptureIntentCheck(work, files, id) {", 1],
    ["const identity = 'CAP137'", 1],
    ["return withBatchPages(work, files, { intents: true, identity, initialGate: id !== '140',", 1],
    ...gated.flatMap(([name, target]) => [
      ["export function with" + name + "IntentCheck(work, files, id) {", 1],
      ["const identity = '" + target + "'", 1],
    ]),
    ["export function withReanchorIntentCheck(work, files, id) {", 1],
    ["export function withTransitionIntentCheck(work, files, id) {", 1],
    ["return withIntentGate(work, files, 'CAP185')", 1],
    ["return withIntentGate(work, files, 'CAP242')", 1],
    ["function withIntentGate(work, files, identity) {", 1],
    ["return withBatchPages(work, files, { intents: true, identity, initialGate: true,", gated.length + 1],
    // One shared gate for 185/242, plus HIST and the first capture.
    ["ledger: controlManifest(identity).contract.rows.sha256, toolNames: HISTORY_TOOL_NAMES })", gated.length + 3],
    ["toolNames: S1_TOOL_NAMES })", 1],
    ["for (const name of [...toolNames, ...S1_BATCH_CONTROL_TOOLS]) {", 1],
    ["import { HISTORY_CONTROL_TARGET, HISTORY_TOOL_NAMES } from '../controller/history-target.mjs'", 1],
  ]) {
    assert.equal(pages.split(needle).length - 1, times, 'must appear exactly ' + times + ' time(s): ' + needle)
  }
  // 本包不启动浏览器：预检只走 preflight。
  assert.equal(pages.split(
    'node /work/e48-tools/browser-watch.mjs preflight /work/e48-tools/e48-control-k11.mjs').length - 1, 1)
  for (const needle of [
    "export function withPages(work, files, mode, intents = false, plan = OLD_PLAN) {",
    "function s126PageTools(work, files, intents, ledger, identity, initialGate) {",
    "import { S1_CONTROL_TARGET, S1_TOOL_NAMES } from '../controller/s1-target.mjs'",
  ]) {
    assert.equal(pages.split(needle).length - 1, 1, 'must stay byte identical: ' + needle)
  }
  for (const forbidden of ['bpcheck116', 'bpcheck119', 'browser-35']) {
    assert.equal(pageTarget.split(forbidden).length - 1, 0, 'must not appear in history-page-target.mjs: ' + forbidden)
  }
})

test('代理读回：B107、S126、HIST 各按本版已核 web 严格比对，缺/坏字段拒绝而非降级', { skip: SKIP_NAV }, () => {
  for (const [needle, times] of [
    ["export function sealedWebTargets() {", 1],
    ["export function sealedWebFields(target, manifest) {", 1],
    ["['CAP323','CAP328','CAP331'].includes(target) || sealedWebTargets().has(target) ? sealedWebFields(target, controlManifest(target)) : undefined", 1],
    ["import { S1_CONTROL_TARGET } from '../controller/s1-target.mjs'", 1],
    ["import { CAPTURE_ORDER, HISTORY_CONTROL_TARGET } from '../controller/history-target.mjs'", 1],
  ]) {
    assert.equal(proxyAudit.split(needle).length - 1, times, 'must appear exactly ' + times + ' time(s): ' + needle)
  }
  assert.equal(proxyAudit.split("target === 'B107' ? controlManifest(target).web : undefined").length - 1, 0)
  // K11 缺省值逐字保持：只给 K11 与其余旧版用。
  for (const needle of ["const indexC = 'e68f56e615510a9874cb37e8b526104f19d710a97387a7235a58fa668c5b12b5'",
    "C = 9372225", "R = 8412382"]) {
    assert.equal(proxyAudit.split(needle).length - 1, 1, 'must stay byte identical: ' + needle)
  }
})

// ---- 冷构建双件：只收已还原 work 的导出，导入本模块无任何 CLI 副作用 ----
const checkUrl = pathToFileURL(checkPath).href
const CHECK_DEPS = ['../integration/plan.mjs', './stage-tools.mjs', './bplus-limit-152.mjs',
  './sealed-candidate.mjs', './bplus-clients.mjs', './bplus/s1-assembly.mjs',
  '../controller/s1-target.mjs', '../controller/history-target.mjs', './stage-k11.mjs', './matrix.mjs']
const missingCheckDeps = CHECK_DEPS.filter(name => !existsSync(new URL(name, import.meta.url)))
const SKIP_IMPORT = !check ? SKIP_CHECK
  : missingCheckDeps.length ? 'bplus-check.mjs 依赖不足，导入实跑留总控：' + missingCheckDeps.join(' ') : false

test('冷构建双件导出：只收 work、键严格两件、复用既有内核与原序列化顺序', { skip: SKIP_CHECK }, () => {
  assert.equal(check.split('export async function historyBuildInputs(work) {').length - 1, 1,
    'the export must be defined exactly once')
  const body = grab(check, 'historyBuildInputs', 'bplus-check.mjs')
  assert(body.includes('sealedPlan(true, true)'), 'display and binding must be explicit')
  assert(body.includes("const checks = read(local('bplus-verify.mjs'))"),
    'the verify source must come from the pinned reader')
  assert(body.includes('await captureHistory(work, plan, checks)'), 'the history kernel must be reused')
  assert(body.includes('Buffer.from(JSON.stringify(plan))'),
    'the manifest must keep the original stringify order')
  assert(body.includes("'phase-read-manifest.json'") && body.includes("'bplus-verify.mjs'"),
    'both pinned keys must be returned')
  for (const forbidden of ['process.argv', 'pkg', 'stageTools', 'execFileSync', 'writeFileSync',
    'mkdirSync', 'source-127', 'assembly-127', 'deriveHistoryPlan', 'HISTORY_SCOPE', 'history-delta.json']) {
    assert(!body.includes(forbidden), 'the export must not touch: ' + forbidden)
  }
})

test('共用内核与 CLI 闸门：无路径内核只建一份，CLI 段只在直接执行时进入', { skip: SKIP_CHECK }, () => {
  assert.equal(check.split('function sealedPlan(displayOn, bindingOn, overrides = {}) {').length - 1, 1,
    'the path-less kernel must exist exactly once')
  assert.equal(check.split('function captureSealed(pkg, displayOn, bindingOn, overrides = {}) {').length - 1, 1)
  assert(check.includes('return sealedPlan(displayOn, bindingOn, overrides)'),
    'the CLI wrapper must delegate to the shared kernel')
  assert.equal(check.split("assert.match(pkg, /^\\/home\\/[\\w.-]+\\/orca\\/workspaces").length - 1, 2,
    'the pkg gate must stay on the CLI paths')
  const guard = "if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {"
  assert.equal(check.split(guard).length - 1, 1, 'the CLI scope must be opened exactly once')
  const at = check.indexOf(guard)
  const exportAt = check.indexOf('export async function historyBuildInputs(work) {')
  assert(exportAt >= 0 && exportAt < at, 'the export must sit outside the CLI scope')
  for (const [label, needle] of [['prepare', 'async function prepare('], ['stageTools', 'await stageTools(']]) {
    assert(check.indexOf(needle) > at, label + ' must live inside the direct-execution scope')
  }
  // 模块级助手只收显式入参，不得再读 CLI 局部标识。
  for (const [label, head, flags] of [
    ['businessProbes', 'function businessProbes(driver, clients, only) {',
      ['sealedClients', 'positionOnly', 'sealedDisplay', 'sealedBinding', 'process.argv']],
    ['captureSealed', 'function captureSealed(pkg, displayOn, bindingOn, overrides = {}) {',
      ['sealedClients', 'positionOnly', 'sealedDisplay', 'sealedBinding', 'process.argv']],
    ['sealedPlan', 'function sealedPlan(displayOn, bindingOn, overrides = {}) {',
      ['sealedClients', 'sealedDisplay', 'sealedBinding', 'process.argv']],
  ]) {
    const from = check.indexOf(head)
    const to = check.indexOf('\n}\n', from)
    assert(from >= 0 && to > from, label + ' must be a module level function')
    const region = check.slice(from, to)
    for (const flag of flags) {
      assert(!region.includes(flag), label + ' must not read the CLI flag: ' + flag)
    }
  }
})

test('导入无 CLI 副作用：零 argv 导入不解析参数、不打印装配结果', { skip: SKIP_IMPORT }, () => {
  const script = "const mod = await import(" + JSON.stringify(checkUrl) + ")\n" +
    "console.log('EXPORTED ' + JSON.stringify(Object.keys(mod).sort()))"
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 120000 })
  assert(!result.error, 'spawn failed: ' + result.error)
  assert.equal(result.status, 0, 'import must not fail: ' + result.stderr)
  assert.equal(result.stdout.trim(), 'EXPORTED ' + JSON.stringify(['historyBuildInputs']))
  assert(!/peakKiB|"scope"|"changed"/.test(result.stdout + result.stderr),
    'no assembly output may be printed on import')
})

test('无效根：historyBuildInputs 直接拒绝，不落盘、不启动、不打印装配结果', { skip: SKIP_IMPORT }, () => {
  const script = "const mod = await import(" + JSON.stringify(checkUrl) + ")\n" +
    "try { await mod.historyBuildInputs('/nonexistent-buildpair-work'); console.log('NO_REJECT') }\n" +
    "catch (error) { console.log('REJECTED') }"
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 120000 })
  assert(!result.error, 'spawn failed: ' + result.error)
  assert.equal(result.status, 0, 'the rejection must stay catchable: ' + result.stderr)
  assert.equal(result.stdout.trim(), 'REJECTED')
  assert(!/peakKiB|"scope"|"changed"/.test(result.stdout + result.stderr),
    'no assembly output may be printed on an invalid root')
})
