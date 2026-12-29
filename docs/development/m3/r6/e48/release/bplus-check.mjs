// Diagnostic only. Share C84's sealed restore; never build from the live checkout.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { sequence as switchCases } from '../controller/windows.mjs'
import { parentReserveKiB, stageTools } from './stage-tools.mjs'
import { BPLUS_DRIVER, BPLUS_LIMIT_KIB, bplusFullCharge } from './bplus-limit-152.mjs'
import { REVIEW_LIMITS_KIB, checkBplusCapacity, SEALED_JSON, SEALED_JSON_SHA, SEALED_PATCH, SEALED_PATCH_SHA, SEALED_PATCH_BYTES, SEALED_STAGED_NAME, SEALED_107_RECEIPT, SEALED_107_RECEIPT_SHA, SEALED_ASSEMBLY_BATCH, assemblyBindCommands, assemblyMode, assertSealedDocument, parsePins, relocatedRootGuards, relocatedSourceCommands, relocatedToolGuards, relocatedToolsPin, sealScope, sealedOverlay } from './sealed-candidate.mjs'
import { clientsCopyCommands, diagnosticLine } from './bplus-clients.mjs'
import {
  S1_ANALYSIS_POSTIMAGE, S1_ANALYSIS_SOURCE, S1_ASSEMBLY_OPTION, S1_MODULE_FILE, S1_MODULE_SHA,
  S1_PATCH_FILE, S1_PATCH_SHA, S1_SOURCE_MODULE, assertS1Scope, s1AssemblyMode, s1Overlay,
  s1PlanInputs, s1VerifyVariant, sealS1Scope,
} from './bplus/s1-assembly.mjs'
import {
  S1_HANDOFF_OPTION, S1_RECEIPTS_OPTION, assertS1HandoffBatch,
} from '../controller/s1-target.mjs'
import {
  HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION, assertHistoryHandoffBatch,
} from '../controller/history-target.mjs'
import { usedKiB } from './stage-k11.mjs'
import { k11LimitKiB } from './matrix.mjs'

const local = name => fileURLToPath(new URL(name, import.meta.url))
const baseline = 'f22766e133ecf06166828b50b68b4382702db44b9124667f3b5485c92381ddf8'
const additions = new Set([
  'backend/src/services/review/reviewKernel.ts',
  'backend/src/services/review/reviewExplanation.ts',
  'frontend/src/components/review/reviewContractView.ts',
  'frontend/src/lib/alipayResultView.ts',
])

function capture(pkg) {
  const root = pkg + '/work'
  assert.match(pkg, /^\/home\/[\w.-]+\/orca\/workspaces\/financial-asset-manager\/fams-platform-g1\/docs\/development\/m3\/r6\/e48\/release\/review\/inputs-108$/)
  assert.equal(fs.realpathSync(root), root)
  const pins = new Map(read(local('c84-source-scope.sha256'), baseline).toString().trimEnd()
    .split('\n').map(line => [line.slice(66), line.slice(0, 64)]))
  const overlay = {}
  const walk = dir => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = dir + '/' + item.name
      if (item.isDirectory()) { walk(file); continue }
      const name = path.relative(root, file)
      assert.match(name, /^(backend|frontend)\/src\/[\w/-]+\.tsx?$/)
      assert(item.isFile() && (pins.has(name) || additions.has(name)), name)
      const stat = fs.lstatSync(file)
      assert(stat.nlink === 1 && stat.size > 0 && stat.size < 512 * 1024, name)
      const hash = sha(read(file))
      if (pins.get(name) === hash) continue
      overlay[name] = { bytes: stat.size, hash }
      pins.set(name, hash)
    }
  }
  walk(root)
  const scope = sha([...pins.keys()].sort().map(name => pins.get(name) + '  ' + name + '\n').join(''))
  assert.notEqual(scope, baseline)
  return { baseline, scope, overlay }
}

// 无路径共用内核：显式 display 与 binding，不认 pkg、不认 argv；CLI 与冷构建入口共用同一份构建。
function sealedPlan(displayOn, bindingOn, overrides = {}) {
  const pins = parsePins(read(local('c84-source-scope.sha256'), baseline).toString())
  const document = JSON.parse(read(local(SEALED_JSON), SEALED_JSON_SHA).toString())
  const patch = read(local(SEALED_PATCH), SEALED_PATCH_SHA)
  assert.equal(patch.length, SEALED_PATCH_BYTES, 'sealed patch bytes')
  const sealed = assertSealedDocument(document, { pins, additions })
  const source = document.source
  // The display fix is a separate, build-only delta. Keep the full 99 preimage and its identity.
  const display = displayOn ? {
    patch: read(local('bplus/current-review-display.patch'),
      'b5de4506dcef5db647721885d4bd4688038418a898dce321f4574ce157e566e7').toString(),
    inputs: {
      'frontend/src/pages/DailyReviews.tsx': '791843084f12f854bcefec5eda038dd008cbd185b970c19de69a04399c264b0d',
      'frontend/src/components/review/currentReview.ts': 'e6daa610d6058bbbc194923c17a74ac234c27e6ff5c2fd9c0e50c0c28fece017',
    },
  } : undefined
  if (bindingOn) {
    display.binding = read(local('bplus/current-review-binding.patch'),
      '6500de21707d6995df805593fd1da6b2f96d190db3dfad2aefa36b5f8c361231').toString()
    display.inputs['frontend/src/components/review/currentReview.ts'] = 'ae5d04df7b1dec9ca8803cb57606dc0f911199a3e29ca4eccbfa255db51020ab'
  }
  const inputs = { ...source.inputs, ...display?.inputs }
  const { scope } = display ? sealScope({ pins, inputs, additions }) : sealed
  return {
    plan: {
      baseline, scope, overlay: sealedOverlay(inputs), display, probes: false, positionOnly: false,
      bundle: true, sealedBundle: true,
      source: { scope: sealed.scope, files: source.files, patch: source.patch,
        patchBytes: source.patchBytes, inputs: source.inputs },
      ...overrides,
    },
    patch,
  }
}

// --sealed-bundle：只用封存清单与补丁重建，不再读工作区源码；pkg 只做原路径校验与 G1 容量统计。
function captureSealed(pkg, displayOn, bindingOn, overrides = {}) {
  assert.match(pkg, /^\/home\/[\w.-]+\/orca\/workspaces\/financial-asset-manager\/fams-platform-g1\/docs\/development\/m3\/r6\/e48\/release\/review\/inputs-108$/)
  return sealedPlan(displayOn, bindingOn, overrides)
}

// Reuse the original isolated installed probes without running the frozen N/C/R verifier.
// These are targeted tests of freshly emitted JS, not a release or a switch rehearsal.
function businessProbes(driver, clients, only) {
  function section(start, end) {
    const i = driver.indexOf(start), j = driver.indexOf(end, i + start.length)
    assert(i >= 0 && j > i && driver.lastIndexOf(start) === i, start)
    return driver.slice(i, j)
  }
  const runtime = section('export FAMS_DAILY_REVIEW_LLM_ENABLED=false', 'mkdir -p "$r/work/N/backend"')
  const probes = section('[[ -f "$stage/installed-probes.mjs" ]]', '# P12')
  let setup = section('probe_setup() {', 'probe_setup /tmp/probe-073')
    .replace('bind "$r/work/kit/C/backend/dist"', 'bind "$root/C/backend/dist"')
    .replace('bind /tmp/role-C C/scripts', 'bind "$root/C/scripts" C/scripts')
    .replace('  role_visible "$r/work/C/scripts"', '  [[ $(find "$r/work/C/scripts" -maxdepth 1 -name "*.mjs" | wc -l) == 9 ]]')
    .replace(/installed-probes\.mjs (359|458|658) && \/usr\/bin\/node --import tsx --test tests\/(\w+\.test\.ts)/g,
      (match, id, file) => 'installed-probes.mjs ' + id + ' && /usr/bin/node /work/bp/bplus-verify.mjs case-' + id +
        (clients && id !== '458' ? ' && /usr/bin/node /work/bp/bplus-clients.mjs case-' + id : '') +
        ' && /usr/bin/node --import tsx --test tests/bplus-' + file)
  assert(setup.includes('tests/bplus-r6joinedVol.test.ts') && setup.includes('tests/bplus-r6boundPosition.test.ts'))
  assert(setup.includes('tests/bplus-r6alipayAnalysis.test.ts'))
  assert(!setup.includes('kit/C/backend/dist') && !setup.includes('role_visible'))
  if (clients) {
    for (const id of [359, 658]) {
      assert.equal(setup.split('/work/bp/bplus-clients.mjs case-' + id).length, 2)
      const end = 'echo E48_PROBE_END ' + id
      const tap = '"$r/work/C/probe-' + id + '.tap"'
      const marker = '# ' + diagnosticLine('case-' + id)
      assert(!/['\r\n]/.test(marker))
      assert.equal(setup.split(end).length, 2)
      // probe_setup remounts the working tree. Check this TAP before the next mount.
      setup = setup.replace(end, [
        '[[ -f ' + tap + ' && ! -L ' + tap + ' ]]',
        "[[ $(grep -Fxc -- '" + marker + "' " + tap + ') == 1 ]]',
        end,
      ].join('\n'))
    }
    assert(!setup.includes('/work/bp/bplus-clients.mjs case-458'))
    setup = setup.replaceAll('tests/bplus-r6joinedVol.test.ts', 'tests/clients-r6joinedVol.test.ts')
      .replaceAll('tests/bplus-r6alipayAnalysis.test.ts', 'tests/clients-r6alipayAnalysis.test.ts')
  }
  if (only) {
    const start = setup.indexOf('probe_setup /tmp/probe-359')
    const end = setup.indexOf('probe_setup /tmp/probe-458')
    assert(start > 0 && end > start)
    return runtime + probes + setup.slice(0, start) + setup.slice(end)
  }
  return runtime + probes + setup
}


// --sealed-s1-assembly：先按 107 复算 625 整树作用域，再单独绑定 626 作用域与叠加输入；
// 差分与来源模块按固定摘要从 s1-history 读入并以 base64 随清单下发，暂存名闸门不放 .patch/.ts。
async function captureS1(work, plan, checks) {
  assert.equal(sha(checks), 'e2d491e9670f707860ad34d2979ed68570ce99ae0be1567cde915eee40b5aff7',
    'sealed bplus-verify.mjs')
  const pins = parsePins(read(local('c84-source-scope.sha256'), baseline).toString())
  const inputs = { ...plan.source.inputs, ...plan.display.inputs }
  const prior = sealScope({ pins, inputs, additions })
  assert.equal(prior.scope, plan.scope, 'sealed 107 scope must be reproduced before S1')
  const patch = read(local(S1_PATCH_FILE), S1_PATCH_SHA)
  const module = read(local(S1_MODULE_FILE), S1_MODULE_SHA)
  const sealed = sealS1Scope({
    pins,
    inputs: { ...inputs, [S1_ANALYSIS_SOURCE]: S1_ANALYSIS_POSTIMAGE, [S1_SOURCE_MODULE]: S1_MODULE_SHA },
    additions: new Set([...additions, S1_SOURCE_MODULE]),
    prior: prior.names,
  })
  assertS1Scope(sealed)
  const { buildS1Plan } = await import('./bplus/candidate-plan.mjs')
  const s1Plan = await buildS1Plan(work, sealed.scope)
  Object.assign(plan, {
    scope: sealed.scope,
    overlay: s1Overlay(plan.overlay),
    s1: s1PlanInputs({ patch, module, priorScope: prior.scope }),
  })
  // sealed 只给历史一步复用已核 126 的整树；旧模式不读该字段，生成字节不变。
  return { verify: s1VerifyVariant(checks), control: { priorScope: prior.scope, plan: s1Plan }, sealed }
}

// --sealed-history-assembly：先复用 captureS1 复算 107→126，再叠加历史修订（已核 126 → 修订后）：
// 626 整树换三源终像并核作用域，19 键 overlay 换终像，原 plan.s1 保留，plan.history 追加在尾。
// 差分实表与计划由 candidate-plan.mjs 的共同入口 buildHistoryPlan(work) 受信自取（固定同目录实表、
// 固定摘要、内部钉死作用域）；本文件不再持有摘要、作用域、变化行或路径；
// 补丁仍按模块钉固验；不签任何 126 控制器、收件或页面。
async function captureHistory(work, plan, checks) {
  const s1 = await captureS1(work, plan, checks)
  const {
    HISTORY_PATCH_SHA, assertHistoryScope, historyInputs, historyOverlay,
    historyPlanInputs, historyVerifyVariant, sealHistoryScope,
  } = await import('./bplus/history-assembly.mjs')
  const sealed = sealHistoryScope({ prior: s1.sealed.names, inputs: historyInputs() })
  assertHistoryScope(sealed)
  // 补丁取件路径以派工为准（release 同级的 regression/position/s1-history）；摘要仍取模块钉。
  const patch = read(local('../regression/position/s1-history/history-guard.patch'), HISTORY_PATCH_SHA)
  const { buildHistoryPlan } = await import('./bplus/candidate-plan.mjs')
  const historyPlan = await buildHistoryPlan(work)
  Object.assign(plan, {
    scope: sealed.scope,
    overlay: historyOverlay(plan.overlay),
    history: historyPlanInputs({ patch, s1: plan.s1 }),
  })
  return {
    verify: historyVerifyVariant(checks),
    control: { plan: historyPlan, priorScope: s1.control.priorScope, history: true },
  }
}

// 历史模式只给三位新批号（≥127，禁止前导零）；旧选项、两位批号与 126 一律走原模式或被拒绝。
function historyAssemblyMode(id, option) {
  if (option !== '--sealed-history-assembly') return 'legacy'
  assert(/^[1-9]\d{2}$/.test(id), 'unexpected batch id: ' + id)
  assert(Number(id) >= 127, 'history assembly batch id must be at least 127: ' + id)
  return 'relocated'
}

// HIST 写前失败回退：唯一新显式选项；不与页面、live、原 return-n、常规诊断共用任何开关。
// 批号规则与纯函数在 controller/bplus-handoff.mjs；本模块只在解析处按新 flag 动态取用，不新增导出。
const HISTORY_RETURN_N_OPTION = '--sealed-history-return-n'

// 历史交接与回执只给三位新批（>= 128，禁止前导零）；旧选项、127 与两位批号一律走原模式或被拒绝。
function historyHandoffMode(id, option) {
  if (option !== HISTORY_HANDOFF_OPTION && option !== HISTORY_RECEIPTS_OPTION) return 'legacy'
  assertHistoryHandoffBatch(id)
  return 'relocated'
}

// --sealed-s1-page-check / --sealed-s1-intent-check：在同一受信函数内取 joinS1Handoff(..., true)
// 的结果与真实目标（回执驱动必须存在，bindControls 依赖），核完本批十一件后现场生成
// 含页面与意图脚本的预检工具集。预检由本批工具生成，不消费任何旧预检回执，
// 绝不读 source-109/114/116/119、browser-35 与 bpcheck116/119，也不借用旧预检摘要。
// 127（HIST）本批页面预检：与 S1 入口同一形状，本批交接只调用一次。
async function runHistoryPages(work, space, files, option) {
  const gate = await import('../navigation/history-page-target.mjs')
  const { joinHistoryHandoff } = await import('../controller/bplus-handoff.mjs')
  await joinHistoryHandoff(work, space, files, true)
  // 只接收工具字节：目标、哈希与期望数一律由受信入口自取。
  gate.assertHistoryPageTools(files)
  const { withHistoryPages } = await import('../navigation/bplus-pages.mjs')
  withHistoryPages(work, files, { intents: option === gate.HISTORY_INTENT_CHECK_OPTION })
}

// HIST（已核 127）live 入口：本批交接恰好一次，随后先核 130 预检再生成本批 live 底座；
// 持仓入口在同一底座上再接两次普通重启，全程不读任何旧版本目录。
async function runHistoryLive(work, space, files, option, id) {
  const gate = await import('../navigation/history-page-target.mjs')
  const { joinHistoryHandoff } = await import('../controller/bplus-handoff.mjs')
  await joinHistoryHandoff(work, space, files, true)
  // 只接收工具字节：目标、哈希与期望数一律由受信入口自取。
  gate.assertHistoryPageTools(files)
  const live = await import('../navigation/history-live.mjs')
  live.withHistoryLive(work, files, { intents: option === '--sealed-history-intents' })
  if (option === '--sealed-history-position-session') {
    const { withHistoryPositionSession } = await import('../navigation/bplus-position.mjs')
    withHistoryPositionSession(work, files, id)
  }
}

async function withS1Pages(work, space, files, option) {
  const gate = await import('../navigation/s1-page-target.mjs')
  const { joinS1Handoff } = await import('../controller/bplus-handoff.mjs')
  await joinS1Handoff(work, space, files, true)
  // 只接收工具字节：目标、哈希与期望数一律由受信入口自取。
  gate.assertS126Tools(files)
  const { withS126Pages } = await import('../navigation/bplus-pages.mjs')
  withS126Pages(work, files, { intents: option === gate.S1_INTENT_CHECK_OPTION })
}
function historyDriverHead(head, enabled) {
  // R6 修订：仅在历史装配候选下移除主机空闲内存等待行；旧模式逐字原样。
  if (enabled === false) return head
  assert(enabled === true, 'historyDriverHead: enabled must be strictly true or false')
  assert(typeof head === 'string', 'historyDriverHead: head must be a string')
  const line = "  [[ $(awk '/MemAvailable:/ {print $2}' /proc/meminfo) -ge 6291456 ]]\n"
  const at = head.indexOf(line)
  assert(at >= 0, 'the pinned MemAvailable wait line is missing or is not byte exact')
  assert(head.indexOf(line, at + 1) < 0, 'the pinned MemAvailable wait line must appear exactly once')
  assert(at === 0 || head[at - 1] === '\n', 'the pinned line must start at a line boundary')
  const rest = head.slice(0, at) + head.slice(at + line.length)
  assert(!rest.includes('MemAvailable') && !rest.includes('/proc/meminfo'),
    'no additional memory probe may remain')
  return rest
}

// Keep the original cold path. The explicitly selected cache is mounted at
// the same depth and still goes through both link audits and source-kit.
function withVerifiedCache(head) {
  const replace = (anchor, text) => {
    const parts = head.split(anchor)
    assert.equal(parts.length, 2, 'dependency driver anchor: ' + anchor)
    head = parts.join(text)
  }
  replace("if [[ ${1:-} == outer ]]; then",
    "if [[ ${1:-} == outer || ${1:-} == outer-cache ]]; then")
  replace("    /bin/bash \"$0\" inner \"$(readlink /proc/self/ns/net)\" \"$(readlink /proc/self/ns/mnt)\"",
    "    /bin/bash \"$0\" inner \"$(readlink /proc/self/ns/net)\" \"$(readlink /proc/self/ns/mnt)\" \"$1\"")
  replace("[[ $# == 3 && $1 == inner && $(id -u) == 0 ]]",
    '[[ $# == 4 && $1 == inner && $(id -u) == 0 && ( $4 == outer || $4 == outer-cache ) ]]')
  const start = 'for side in backend frontend; do'
  const end = 'for name in vendor-deps vendor-packages; do extract "$name" "$root"; done'
  replace(start, [
    'if [[ $4 == outer-cache ]]; then',
    '  cache=$b107_root/d47/final',
    '  bind_dep() {',
    '    [[ -d "$1" && ! -L "$1" && "$(realpath -e "$1")" == "$1" ]]',
    '    mount --bind "$1" "$2"',
    '    mount -o remount,bind,ro,nosuid,nodev "$2"',
    '    [[ ,$(findmnt -n -o OPTIONS --mountpoint "$2"), == *,ro,* ]]',
    '  }',
    '  mkdir "$root/interview_service"',
    '  bind_dep "$cache/node_modules" "$backend/node_modules"',
    '  bind_dep "$cache/frontend_modules" "$frontend/node_modules"',
    '  bind_dep "$cache/interview_service" "$root/interview_service"',
    'else',
    start,
  ].join('\n'))
  replace(end, end + '\nfi')
  const finalAudit = 'rmdir "$backend/frontend_modules" "$backend/interview_service"\nnode "$audit" audit "$root"'
  replace(finalAudit, finalAudit + '\necho "E48_DEPS_MODE $4"')
  return head
}

// 冷构建双件：调用者只给已还原的 work；不取 pkg、不读 argv、不写主机、不启动任何东西。
export async function historyBuildInputs(work) {
  const { plan } = sealedPlan(true, true)
  const checks = read(local('bplus-verify.mjs'))
  const history = await captureHistory(work, plan, checks)
  return { 'phase-read-manifest.json': Buffer.from(JSON.stringify(plan)),
    'bplus-verify.mjs': history.verify }
}

// CLI 段只在直接执行时进入词法范围：导入本模块不得解析 argv、不得触发任何装配副作用。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
async function prepare(work, space, pkg, mode) {
  const old = work + '/e48/plan-a-integration/source-86/'
  const driver = read(old + 'detached-build.sh', 'a613a4319434a907b9f0a43a7bc02a882914dbf12ee2162ee3d9ae1ebd5c7b52').toString()
  const audit = read(old + 'd47f-linkaudit.mjs', '53889607cae7b2950e43ec5ffc375112638ea8f8d138db24f3df539e6c7e6c70')
  const sealed = sealedBundle || sealedClients
    ? captureSealed(pkg, sealedDisplay, sealedBinding, sealedClients ? { probes: true, bundle: false } : {}) : null
  const plan = sealed ? sealed.plan : { ...capture(pkg), probes, positionOnly, bundle }
  const checks = read(local('bplus-verify.mjs'))
  // S1 只在独立选项下接线：107 的封存清单、display 与 binding 全部照旧，这里叠加 626 作用域、
  // 19 键 overlay、S1 输入与新模式专用 verify 增量；旧 --sealed-assembly 与旧 107 不受影响。
  const s1 = sealedHistoryAssembly ? await captureHistory(work, plan, checks)
    : sealedS1Assembly ? await captureS1(work, plan, checks) : null
  if (sealedCaptureAssembly) {
    const { capturePhase, captureVerifyVariant } = await import('./bplus/candidate-plan.mjs')
    const revision = transitionAssembly ? 'transition' : reanchorAssembly ? 'reanchor' : sleeveAssembly ? 'sleeves' : channelAssembly ? 'channel' : captureRowAssembly ? 'row' : true
    Object.assign(plan, JSON.parse(capturePhase(Buffer.from(JSON.stringify(plan)), revision)))
    s1.verify = captureVerifyVariant(s1.verify, revision)
    s1.control = { capture: revision }
  }
  const inputs = Buffer.from(JSON.stringify(plan))
  const extra = { 'bplus-verify.mjs': s1 ? s1.verify : checks, 'phase-read-manifest.json': inputs }
  if (sealedAssembly) {
    assert.equal(sha(checks), 'e2d491e9670f707860ad34d2979ed68570ce99ae0be1567cde915eee40b5aff7')
    const { assembly } = await import('./bplus/slot-assembly.mjs')
    extra['bplus-assemble.mjs'] = await assembly(work, plan.scope, sha(inputs))
  }
  if (s1) {
    const { assembly } = await import('./bplus/slot-assembly.mjs')
    extra['bplus-assemble.mjs'] = await assembly(work, plan.scope, sha(inputs), s1.control)
  }
  if (probes) extra['bplus-release.mjs'] = read(local('bplus-release.mjs'))
  if (bundle || (sealedBundle && !sealedBinding)) extra['bplus-bundle.mjs'] = read(local('bplus-bundle.mjs'))
  const reusePatch = sealedClients || sealedDisplay
  if (sealed && !reusePatch) extra[SEALED_STAGED_NAME] = sealed.patch
  if (sealedClients) extra['bplus-clients.mjs'] = read(local('bplus-clients.mjs'))
  const copy = Object.entries(extra).map(([name, bytes]) =>
    'cp "$tools/' + name + '" "$r/work/bp/' + name + '"\n' +
    '[[ $(sha256sum "$r/work/bp/' + name + '" | cut -c1-64) == ' + sha(bytes) + ' ]]')
  // Only bounded copies of the reviewed sources enter tmpfs. No workspace mount.
  // 封存模式不从 pkg/work 取任何应用源码：overlay 只作覆盖断言，源码由封存补丁重建。
  if (!sealed) for (const [name, { bytes, hash }] of Object.entries(plan.overlay)) {
    const file = pkg + '/work/' + name
    copy.push('[[ -f ' + file + ' && $(realpath -e ' + file + ') == ' + file + ' ]]',
      'head -c ' + (bytes + 1) + ' ' + file + ' > "$r/work/bp/' + hash + '"',
      '[[ $(sha256sum "$r/work/bp/' + hash + '" | cut -c1-64) == ' + hash + ' ]]')
  }
  if (reusePatch) {
    // Reuse the same bounded, read-only inputs from the sealed 100 build.
    const inputs = [[SEALED_STAGED_NAME, SEALED_PATCH_SHA, sealed.patch]]
    if (sealedBinding) inputs.push(['bplus-bundle.mjs',
      '0a499feca16d8751374b53069f9c182b7ddd8fc6692314702e0a8368ae3d03ab', read(local('bplus-bundle.mjs'))])
    const verified = []
    for (const [name, digest, expected] of inputs) {
      const fixed = work + '/e48/plan-a-integration/source-100/' + name
      assert.equal(fs.realpathSync(fixed), fixed, 'not a canonical path: ' + name)
      const stat = fs.lstatSync(fixed)
      assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && (stat.mode & 0o222) === 0,
        'expected a read-only single-link file: ' + name)
      assert.equal(stat.size, expected.length, name)
      assert.equal(sha(expected), digest, name)
      read(fixed, digest)
      verified.push([name, digest, expected])
      // 换根装配改发运行期取件片段；其余模式逐字节保持既有生成机绝对路径行。
      if (relocated) continue
      copy.push('[[ -f ' + fixed + ' && $(realpath -e ' + fixed + ') == ' + fixed + ' ]]',
        'head -c ' + (stat.size + 1) + ' ' + fixed + ' > "$r/work/bp/' + name + '"',
        '[[ $(sha256sum "$r/work/bp/' + name + '" | cut -c1-64) == ' + digest + ' ]]')
    }
    if (relocated) copy.push(...relocatedSourceCommands(verified))
    // 两件读器原件：只读挂载源，只写 $r/work/bp，逐个核摘要。
    if (sealedClients) copy.push(...clientsCopyCommands())
    if (relocated) copy.unshift(...relocatedRootGuards())
  }
  const [head0, tail] = driver.split('\nside=frontend\n')
  assert(tail && head0.endsWith('ln -s /work/interview_service interview_service'))
  let head = historyDriverHead(head0, sealedHistoryAssembly)
  if (channelCache) head = withVerifiedCache(head)
  if (relocated) {
    // 绑定与工具规范路径核验必须早于首次工具读取：插在驱动自身 tools 行之前，其后立即复核 tools。
    const anchor = 'tools=$(dirname "$(realpath -e "$0")")\n'
    const parts = head.split(anchor)
    assert.equal(parts.length, 2, 'driver tools anchor must appear exactly once')
    const names = ['d47f-linkaudit.mjs', ...Object.keys(extra)]
    head = parts[0] + assemblyBindCommands(names).join('\n') + '\n' + anchor + relocatedToolsPin() + '\n' + parts[1]
  }
  const script = head.replace('export FAMS_RESEARCH_SANDBOX=',
    'mkdir "$r/work/bp"\n' + copy.join('\n') + '\nexport FAMS_RESEARCH_SANDBOX=') +
    '\nln -s /work/C/frontend/node_modules C/frontend/node_modules\n' +
    '[[ $(df -k --output=avail /tmp | tail -1) -gt 65536 ]]\n' +
    (bundle || sealedBundle ? '[[ $(df -k --output=avail /tmp | tail -1) -gt 102400 ]]\n' : '') +
    'timeout 260 node --max-old-space-size=256 /work/bp/bplus-verify.mjs\n' +
    (sealedAssembly || sealedS1Assembly ? 'timeout 25 node --max-old-space-size=192 /work/bp/bplus-assemble.mjs\n' : '') +
    (probes && !positionOnly ? 'timeout 15 node --max-old-space-size=128 /work/bp/bplus-release.mjs C\n' : '') +
    "'\n[[ ! -e \"$r/work/C/test.db\" ]]\n" + (probes ? businessProbes(driver, sealedClients, positionOnly) : '')
  if (relocated) {
    // 本次已校验的规范输入根必须是驱动同级目录；输出不得含生成机绝对路径。
    const stageRoot = work + '/e48/plan-a-integration'
    assert.equal(fs.realpathSync(stageRoot), stageRoot)
    assert.equal(fs.realpathSync(stageRoot + '/source-100'), stageRoot + '/source-100')
    assert(!script.includes(work) && !script.includes(pkg), 'relocated driver must not embed the generator root')
  }
  execFileSync('/bin/bash', ['-n'], { input: script })
  const files = { ...extra, 'd47f-linkaudit.mjs': audit, 'bplus-check.sh': Buffer.from(script) }
  if (option === '--sealed-assembly' && id === SEALED_ASSEMBLY_BATCH && mode === '--verify') {
    // 已封存 107 按原模式逐字节复验：与回执 tools 逐件比对，不与新脚本比较。
    const receipt = JSON.parse(read(local(SEALED_107_RECEIPT), SEALED_107_RECEIPT_SHA).toString())
    assert.deepEqual(Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha(bytes)])), receipt.tools,
      'sealed 107 must reproduce its receipt byte for byte')
  }
  if (sealedHandoff) {
    const mod = await import('../controller/bplus-handoff.mjs')
    await mod.joinHandoff(work, space, files, sealedReceipts,
      sealedPrestart, sealedFault, sealedReturnN)
  }
  if (sealedS1Handoff && !s1Page) {
    const mod = await import('../controller/bplus-handoff.mjs')
    await mod.joinS1Handoff(work, space, files, sealedS1Receipts)
  }
  if (nativeVolume) {
    const { joinReanchorWindows, joinTransitionWindows } = await import('../controller/bplus-handoff.mjs')
    const joinVolume = transitionVolume ? joinTransitionWindows : joinReanchorWindows
    await joinVolume(work, space, files, nativeVolume, id, process.argv[8], switchScene)
  } else if (rehearsal) {
    const { joinReanchorRehearsal } = await import('../controller/bplus-handoff.mjs')
    await joinReanchorRehearsal(work, space, files, rehearsal, id, process.argv[8])
  } else if (transitionReturnN) {
    const { joinTransitionReturnNHandoff } = await import('../controller/bplus-handoff.mjs')
    await joinTransitionReturnNHandoff(work, space, files, id)
  } else if (reanchorReturnN) {
    const { joinReanchorReturnNHandoff } = await import('../controller/bplus-handoff.mjs')
    await joinReanchorReturnNHandoff(work, space, files, id)
  } else if (sleeveReturnN) {
    const { joinSleeveReturnNHandoff } = await import('../controller/bplus-handoff.mjs')
    await joinSleeveReturnNHandoff(work, space, files, id)
  } else if (channelReturnN) {
    const { joinChannelReturnNHandoff } = await import('../controller/bplus-handoff.mjs')
    await joinChannelReturnNHandoff(work, space, files, id)
  } else if (captureRowReturnN) {
    const { joinCaptureRowReturnNHandoff } = await import('../controller/bplus-handoff.mjs')
    await joinCaptureRowReturnNHandoff(work, space, files, id)
  } else if (captureReturnN) {
    const { joinCaptureReturnNHandoff } = await import('../controller/bplus-handoff.mjs')
    await joinCaptureReturnNHandoff(work, space, files, id)
  } else if (captureHandoff) {
    const { joinCaptureHandoff, joinCaptureRowHandoff, joinChannelHandoff, joinSleeveHandoff, joinReanchorHandoff, joinTransitionHandoff } = await import('../controller/bplus-handoff.mjs')
    if (reanchorHandoff) {
      if (transitionHandoff) await joinTransitionHandoff(work, space, files)
      else await joinReanchorHandoff(work, space, files)
      if (reanchorMatrix) {
        const { withInstalledMatrix } = await import('../regression/installed-matrix.mjs')
        await withInstalledMatrix(work, space, files, transitionHandoff ? 'CAP242' : 'CAP185')
      }
    }
    else if (sleeveHandoff) await joinSleeveHandoff(work, space, files)
    else if (channelHandoff) await joinChannelHandoff(work, space, files)
    else if (captureRowHandoff) await joinCaptureRowHandoff(work, space, files)
    else await joinCaptureHandoff(work, space, files)
    if (reanchorIntentCheck || reanchorLive || sleeveIntentCheck || sleeveLive || channelIntentCheck || channelLive || captureIntentCheck || captureRowIntentCheck || captureLive || captureRowLive) {
      const { assertCapturePageTools, assertCaptureRowPageTools, assertChannelPageTools, assertSleevePageTools, assertReanchorPageTools, assertTransitionPageTools } = await import('../navigation/history-page-target.mjs')
      if (transitionHandoff) assertTransitionPageTools(files)
      else if (reanchorHandoff) assertReanchorPageTools(files)
      else if (sleeveHandoff) assertSleevePageTools(files)
      else if (channelHandoff) assertChannelPageTools(files)
      else if (captureRowHandoff) assertCaptureRowPageTools(files)
      else assertCapturePageTools(files)
      if (reanchorLive || sleeveLive || channelLive || captureLive || captureRowLive) {
        const { withCaptureLive } = await import('../navigation/history-live.mjs')
        const target = transitionHandoff ? 'CAP242' : reanchorHandoff ? 'CAP185' : sleeveHandoff ? 'CAP175' : channelHandoff ? 'CAP151' : captureRowHandoff ? 'CAP144' : 'CAP137'
        const position = capturePosition || captureRowPosition || channelPosition || sleevePosition || reanchorPosition
        withCaptureLive(work, files, !position, target)
        if (position) {
          const { withCapturePositionSession } = await import('../navigation/bplus-position.mjs')
          withCapturePositionSession(work, files, id, target)
          if (navigation) {
            const { withNavigation } = await import('../navigation/paired-prepare.mjs')
            withNavigation(work, files, sameTab, target)
          }
        }
      } else {
        const { withCaptureIntentCheck, withCaptureRowIntentCheck, withChannelIntentCheck, withSleeveIntentCheck, withReanchorIntentCheck, withTransitionIntentCheck } = await import('../navigation/bplus-pages.mjs')
        if (transitionIntentCheck) withTransitionIntentCheck(work, files, id)
        else if (reanchorIntentCheck) withReanchorIntentCheck(work, files, id)
        else if (sleeveIntentCheck) withSleeveIntentCheck(work, files, id)
        else if (channelIntentCheck) withChannelIntentCheck(work, files, id)
        else if (captureRowIntentCheck) withCaptureRowIntentCheck(work, files, id)
        else withCaptureIntentCheck(work, files, id)
      }
    }
  }
  // HIST（已核 127）交接与回执：同一内核、同一 127 回执与同一五件，只放行 >= 128 的新批。
  // 写前失败回退只走唯一受限具名入口，四开关固定全 true；与普通 HIST 互斥，只交接一次。
  if (historyReturnN) {
    const mod = await import('../controller/bplus-handoff.mjs')
    await mod.joinHistoryReturnNHandoff(work, space, files, id)
  } else if (sealedHistoryHandoff && !historyPage && !historyLiveSupported) {
    const mod = await import('../controller/bplus-handoff.mjs')
    await mod.joinHistoryHandoff(work, space, files, sealedHistoryReceipts)
  }
  // 本批页面预检在自己的受信入口内取交接结果与目标。
  if (s1Page) await withS1Pages(work, space, files, option)
  if (historyPage) await runHistoryPages(work, space, files, option)
  if (historyLiveSupported) await runHistoryLive(work, space, files, option, id)
  if (pageMode) (await import('../navigation/bplus-pages.mjs')).withPages(work, files, pageMode, intents)
  if (positionSession) (await import('../navigation/bplus-position.mjs')).withPositionSession(work, files)
  const { bindDriverPath } = await import('./sealed-candidate.mjs')
  files['bplus-check.sh'] = bindDriverPath(files['bplus-check.sh'],
    id, work, sealedHandoff || sealedS1Handoff || sealedHistoryHandoff || captureHandoff)
  const root = path.dirname(pkg)
  const size = file => {
    assert.equal(fs.realpathSync(file), file)
    assert(fs.lstatSync(file).isDirectory(), file)
    const [blocks, actual] = execFileSync('/usr/bin/du', ['-sk', '--', file], { encoding: 'utf8', timeout: 15000 })
      .trimEnd().split('\t')
    assert(actual === file && /^[1-9]\d*$/.test(blocks), file)
    return Number(blocks)
  }
  const sizes = Object.fromEntries(Object.keys(REVIEW_LIMITS_KIB).map(name => [name, size(path.join(root, name))]))
  const used = usedKiB(work, space) + size(root)
  const charge = Object.values(files).reduce((n, b) => n + Math.ceil(b.length / 4096) * 4, 4)
  const peak = checkBplusCapacity(used, sizes, mode === '--verify' ? 0 : charge + parentReserveKiB, bplusFullCharge('source-' + id, BPLUS_DRIVER) ? BPLUS_LIMIT_KIB : k11LimitKiB)
  console.log(JSON.stringify({ scope: plan.scope, changed: Object.keys(plan.overlay).length, peakKiB: peak }))
  return files
}

const [, , work, space, pkg, id, mode, option] = process.argv
const positionOnly = option === '--position'
const positionSession = option === '--sealed-position-session'
const intents = option === '--sealed-intent-check' || option === '--sealed-intents'
const pageMode = option === '--sealed-page-check' || option === '--sealed-intent-check' ? 'pre'
  : option === '--sealed-pages' || option === '--sealed-intents' || positionSession ? 'live' : undefined
const sealedReturnN = option === '--sealed-return-n'
const sealedFault = option === '--sealed-start-fault' || sealedReturnN
const sealedPrestart = option === '--sealed-prestart' || sealedFault
const sealedReceipts = option === '--sealed-receipts' ||
  sealedPrestart || !!pageMode
const sealedHandoff = option === '--sealed-handoff' || sealedReceipts
if (sealedPrestart) {
  const n = Number(id)
  assert.ok(Number.isInteger(n) && n >= 123 && n <= 999)
  assert.equal(String(n), id)
  assert.ok(!pageMode)
}
const sealedAssembly = option === '--sealed-assembly' || sealedHandoff
// HIST 写前失败回退：唯一新显式入口，普通 HIST、S1、页面、live 与原 return-n 一律不触发。
const historyReturnN = option === HISTORY_RETURN_N_OPTION
// 新批号只在解析处严格校验，且仅在新 flag 下动态取已允许的控制器纯函数；不静态导入控制器。
if (historyReturnN) {
  const { historyReturnNMode } = await import('../controller/bplus-handoff.mjs')
  assert.equal(historyReturnNMode(id, option), 'relocated')
}
// 新分支：S1 交接与回执只走同一装配/交接/解码内核，自行装配 S1 五件，不触发旧 107 分支、不重复组装。
// 本批页面预检只走本批交接：目标由 s1-page-target 解析，旧页面模式与旧交接一律不触发。
const s1PageGate = option && option.startsWith('--sealed-s1-')
  && option !== S1_ASSEMBLY_OPTION && option !== S1_HANDOFF_OPTION && option !== S1_RECEIPTS_OPTION
  ? await import('../navigation/s1-page-target.mjs') : null
const s1PageFlags = s1PageGate ? s1PageGate.resolvePageOptions(option, {
  assembly: S1_ASSEMBLY_OPTION, handoff: S1_HANDOFF_OPTION, receipts: S1_RECEIPTS_OPTION,
}) : null
const s1PageCheck = !!s1PageFlags && s1PageFlags.s1PageCheck
const s1IntentCheck = !!s1PageFlags && s1PageFlags.s1IntentCheck
const s1Page = !!s1PageFlags && s1PageFlags.s1Page
const s1Live = !!s1PageFlags && s1PageFlags.s1Live
assert(!(s1PageCheck && s1IntentCheck), '本批页面入口互斥')
// 未具实物前任何 live 入口明确拒绝并列出缺件。
if (s1Live) s1PageGate.refuseS1Live(option)
// 历史版页面预检：独立入口，只走本批 HIST 交接；旧页面模式、旧交接与 S1 入口一律不触发。
const historyPageGate = option && option.startsWith('--sealed-history-')
  && option !== '--sealed-history-assembly' && option !== HISTORY_HANDOFF_OPTION
  && option !== HISTORY_RECEIPTS_OPTION && option !== HISTORY_RETURN_N_OPTION
  ? await import('../navigation/history-page-target.mjs') : null
const historyPageFlags = historyPageGate ? historyPageGate.resolveHistoryPageOptions(option) : null
const historyPageCheck = !!historyPageFlags && historyPageFlags.historyPageCheck
const historyIntentCheck = !!historyPageFlags && historyPageFlags.historyIntentCheck
const historyPage = !!historyPageFlags && historyPageFlags.historyPage
const historyLive = !!historyPageFlags && historyPageFlags.historyLive
assert(!(historyPageCheck && historyIntentCheck), '本批页面入口互斥')
// 本次真实支持的两个 live 入口；--sealed-history-pages 仍未支持，继续明确拒绝。
const historyLiveSupported = historyLive && historyPageGate.HISTORY_LIVE_SUPPORTED_OPTIONS.includes(option)
assert(!(historyPage && historyLive), '本批页面预检与 live 入口互斥')
if (historyLive && !historyLiveSupported) historyPageGate.refuseHistoryLive(option)
// 本批页面预检必须带本批回执驱动：joinS1Handoff(..., true)。
const sealedS1Receipts = option === S1_RECEIPTS_OPTION || s1Page
const sealedS1Handoff = option === S1_HANDOFF_OPTION || sealedS1Receipts || s1Page
// 独立选项：S1 增量装配只走同一 F1 新根；旧 --sealed-assembly 与旧 107 不受任何影响。
// 历史修订装配：独立选项，复用同一 126 装配内核；不触发任何页面、收件或控制器入口。
const sealedHistoryReceipts = option === HISTORY_RECEIPTS_OPTION || historyPage || historyLiveSupported
const sealedHistoryHandoff = option === HISTORY_HANDOFF_OPTION || sealedHistoryReceipts || historyReturnN
// 新分支复用已核 127 的整条历史装配链；移除主机等待仍只作用于历史分支，旧选项一字不改。
const captureReturnN = option === '--sealed-capture-return-n'
const captureIntentCheck = option === '--sealed-capture-intent-check'
const capturePosition = option === '--sealed-capture-position-session'
const captureLive = option === '--sealed-capture-intents' || capturePosition
const captureRowReturnN = option === '--sealed-capture-row-return-n'
const captureRowIntentCheck = option === '--sealed-capture-row-intent-check'
const captureRowPosition = option === '--sealed-capture-row-position-session'
const captureRowLive = option === '--sealed-capture-row-intents' || captureRowPosition
const captureRowHandoff = option === '--sealed-capture-row-receipts' || captureRowReturnN || captureRowIntentCheck || captureRowLive
const channelReturnN = option === '--sealed-channel-return-n'
const channelIntentCheck = option === '--sealed-channel-intent-check'
const channelPosition = option === '--sealed-channel-position-session'
const channelLive = option === '--sealed-channel-intents' || channelPosition
const channelHandoff = option === '--sealed-channel-receipts' || channelReturnN || channelIntentCheck || channelLive
const sleeveReturnN = option === '--sealed-sleeves-return-n'
const sleeveIntentCheck = option === '--sealed-sleeves-intent-check'
const sleevePosition = option === '--sealed-sleeves-position-session'
const sleeveLive = option === '--sealed-sleeves-intents' || sleevePosition
const sleeveHandoff = option === '--sealed-sleeves-receipts' || sleeveReturnN || sleeveIntentCheck || sleeveLive
const volumeCases = switchCases.map(name=>'--sealed-reanchor-volume-'+name)
const transitionVolumes = ['--sealed-reanchor-volume', '--sealed-reanchor-volume-return-n', ...volumeCases]
  .map(name => name.replace('reanchor', 'transition'))
const transitionVolume = transitionVolumes.includes(option)
const switchOption = transitionVolume ? option.replace('transition', 'reanchor') : option
const switchScene = switchOption === '--sealed-reanchor-volume' ? 'calibration-r'
  : switchOption === '--sealed-reanchor-volume-return-n' ? 'calibration-n'
  : switchCases[volumeCases.indexOf(switchOption)]
const nativeVolume = !switchScene ? null
  : ['calibration-n','startup-failure'].includes(switchScene) ? 'return' : 'normal'
const rehearsal = option === '--sealed-reanchor-ram' ? 'normal'
  : option === '--sealed-reanchor-ram-return-n' ? 'return' : null
const reanchorReturnN = option === '--sealed-reanchor-return-n'
const transitionPosition = option === '--sealed-transition-position-session'
const transitionLive = transitionPosition || option === '--sealed-transition-intents'
const transitionIntentCheck = option === '--sealed-transition-intent-check'
const reanchorIntentCheck = transitionIntentCheck || option === '--sealed-reanchor-intent-check'
const transitionNav = option === '--sealed-transition-navigation' || option === '--sealed-transition-return'
const sameTab = option === '--sealed-transition-return' || option === '--sealed-reanchor-return'
const navigation = transitionNav || option === '--sealed-reanchor-navigation' || sameTab
const reanchorPosition = transitionPosition || option === '--sealed-reanchor-position-session' || navigation
const reanchorLive = transitionLive || option === '--sealed-reanchor-intents' || reanchorPosition
const transitionMatrix = option === '--sealed-transition-matrix'
const reanchorMatrix = transitionMatrix || option === '--sealed-reanchor-matrix'
const transitionReturnN = option === '--sealed-transition-return-n'
const transitionHandoff = transitionVolume || transitionNav || transitionMatrix || transitionLive || transitionReturnN || transitionIntentCheck || option === '--sealed-transition-receipts'
const reanchorHandoff = transitionHandoff || nativeVolume !== null || rehearsal !== null || option === '--sealed-reanchor-receipts' || reanchorReturnN || reanchorIntentCheck || reanchorLive || reanchorMatrix
const transitionCache = transitionHandoff || option === '--sealed-transition-verified-assembly'
const reanchorCache = transitionCache || option === '--sealed-reanchor-verified-assembly' || reanchorHandoff
const transitionAssembly = transitionCache || option === '--sealed-transition-assembly'
const reanchorAssembly = transitionAssembly || option === '--sealed-reanchor-assembly' || reanchorCache
const sleeveCache = reanchorCache || option === '--sealed-sleeves-verified-assembly' || sleeveHandoff
const sleeveAssembly = reanchorAssembly || option === '--sealed-sleeves-assembly' || sleeveCache
const channelCache = option === '--sealed-channel-verified-assembly' || channelHandoff || sleeveCache
const channelAssembly = option === '--sealed-channel-assembly' || channelCache || sleeveAssembly
const captureHandoff = option === '--sealed-capture-receipts' || captureReturnN || captureIntentCheck || captureLive || captureRowHandoff || channelHandoff || sleeveHandoff || reanchorHandoff
const captureRowAssembly = option === '--sealed-capture-row-assembly' || captureRowHandoff || channelAssembly
const sealedCaptureAssembly = option === '--sealed-capture-assembly' || captureHandoff || captureRowAssembly
const firstCaptureBatch = transitionVolume ? 253 : transitionNav ? 251 : transitionMatrix ? 250 : transitionPosition ? 249 : transitionLive ? 248 : transitionIntentCheck ? 247 : transitionHandoff ? 244 : transitionCache ? 243 : transitionAssembly ? 240 : reanchorMatrix ? 192 : reanchorPosition ? 191 : reanchorLive ? 190
  : reanchorIntentCheck ? 189 : reanchorHandoff ? 188 : reanchorAssembly ? 185 : sleevePosition ? 180 : sleeveLive ? 179
  : sleeveIntentCheck ? 178 : sleeveReturnN ? 177 : sleeveHandoff ? 176
  : sleeveAssembly ? 175 : channelPosition ? 156 : channelLive ? 155
  : channelIntentCheck ? 154 : channelReturnN ? 153 : channelHandoff ? 152
  : channelCache ? 151 : channelAssembly ? 150 : captureRowPosition ? 149 : captureRowLive ? 148
  : captureRowIntentCheck ? 147 : captureRowReturnN ? 146 : captureRowHandoff ? 145 : captureRowAssembly ? 144
  : capturePosition ? 143 : captureLive ? 142 : captureIntentCheck ? 140 : captureReturnN ? 139 : captureHandoff ? 138 : 137
if (sealedCaptureAssembly) assert(/^[1-9]\d{2}$/.test(id) && Number(id) >= firstCaptureBatch,
  'capture requires a fresh batch >= ' + firstCaptureBatch)
const sealedHistoryAssembly = option === '--sealed-history-assembly' || sealedHistoryHandoff || sealedCaptureAssembly
const sealedS1Assembly = option === S1_ASSEMBLY_OPTION || sealedS1Handoff || sealedHistoryAssembly
if (sealedS1Handoff) assertS1HandoffBatch(id)
if (sealedHistoryHandoff) assertHistoryHandoffBatch(id)
if (historyPage) historyPageGate.assertHistoryPageBatch(id)
if (historyLiveSupported) historyPageGate.assertHistoryLiveBatch(id)
// 换根只给新批次的纯 --sealed-assembly；旧 107、两位批号与其它模式保持原模式。
const relocated = assemblyMode(id, option) === 'relocated' || s1AssemblyMode(id, option) === 'relocated'
  || historyAssemblyMode(id, option) === 'relocated' || sealedS1Handoff
  || historyHandoffMode(id, option) === 'relocated' || historyPage || historyLiveSupported
  || historyReturnN || sealedCaptureAssembly
const sealedBinding = option === '--sealed-binding' || sealedAssembly || sealedS1Assembly
const sealedDisplay = option === '--sealed-display' || sealedBinding
const sealedBundle = option === '--sealed-bundle' || sealedDisplay
const sealedClients = option === '--sealed-clients'
const probes = positionOnly || option === '--probes' || sealedClients
const bundle = option === '--bundle'
assert(pageMode || s1Page || historyPage || captureIntentCheck || captureLive || [undefined, '--probes', '--position',
  '--bundle', '--sealed-bundle', '--sealed-clients',
  '--sealed-display', '--sealed-binding', '--sealed-assembly',
  '--sealed-handoff', '--sealed-receipts', '--sealed-prestart',
  '--sealed-start-fault', '--sealed-return-n', S1_ASSEMBLY_OPTION,
  '--sealed-transition-assembly', '--sealed-transition-verified-assembly',
  '--sealed-transition-receipts', '--sealed-transition-return-n', '--sealed-transition-intent-check',
  '--sealed-transition-intents', '--sealed-transition-position-session', '--sealed-transition-matrix',
  '--sealed-transition-navigation', '--sealed-transition-return', ...transitionVolumes,
  '--sealed-reanchor-assembly', '--sealed-reanchor-verified-assembly',
  '--sealed-reanchor-ram', '--sealed-reanchor-ram-return-n',
  '--sealed-reanchor-volume', '--sealed-reanchor-volume-return-n', ...volumeCases,
  '--sealed-reanchor-receipts', '--sealed-reanchor-return-n', '--sealed-reanchor-intent-check',
  '--sealed-reanchor-intents', '--sealed-reanchor-position-session', '--sealed-reanchor-matrix', '--sealed-reanchor-navigation',
  '--sealed-reanchor-return',
  '--sealed-sleeves-assembly', '--sealed-sleeves-verified-assembly',
  '--sealed-sleeves-receipts', '--sealed-sleeves-return-n', '--sealed-sleeves-intent-check',
  '--sealed-sleeves-intents', '--sealed-sleeves-position-session',
  '--sealed-channel-assembly', '--sealed-channel-verified-assembly',
  '--sealed-channel-receipts', '--sealed-channel-return-n', '--sealed-channel-intent-check',
  '--sealed-channel-intents', '--sealed-channel-position-session',
  '--sealed-capture-assembly', '--sealed-capture-row-assembly', '--sealed-capture-receipts', '--sealed-capture-return-n',
  '--sealed-capture-row-receipts', '--sealed-capture-row-return-n', '--sealed-capture-row-intent-check',
  '--sealed-capture-row-intents', '--sealed-capture-row-position-session',
  '--sealed-history-assembly', S1_HANDOFF_OPTION, S1_RECEIPTS_OPTION,
  HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION,
  '--sealed-history-page-check', '--sealed-history-intent-check',
  '--sealed-history-intents', '--sealed-history-position-session']
  .includes(option) || historyReturnN,
  'unknown option: ' + option)
assert.equal(process.argv.length, (nativeVolume || rehearsal) ? 9 : probes || bundle || sealedBundle || sealedClients ? 8 : 7)
// 三位批号只在封存模式放开（100–999，禁止前导零）；其它模式维持两位。
assert(sealedS1Assembly || sealedClients || sealedDisplay ? /^[1-9]\d{2}$/.test(id) : sealedBundle ? /^(?:\d{2}|[1-9]\d{2})$/.test(id) : /^\d{2}$/.test(id),
  'unexpected batch id: ' + id)
await stageTools(work, space, 'source-' + id, mode, () => prepare(work, space, pkg, mode), 'bplus-check.sh')
}
