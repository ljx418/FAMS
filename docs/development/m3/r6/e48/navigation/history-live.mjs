// HIST 127、CAP137、CAP144、CAP151、CAP175、CAP185、CAP242 复用浏览器动作；每版只接受自己实测的预检，
// 不读任何版本目录、不借旧票据、不回退旧预检。
// 派生控制副本按限定名暂存，copy 到临时 tools 原名时再验摘要；本批十一件原工具必须保留。
// 打包、布局、预算、浏览器配置与首事件保护与页面预检底座逐字同形，只把 profile 换成 chromium。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { read, sha } from '../integration/plan.mjs'
import { controlManifest } from '../controller/verify.mjs'
import { HISTORY_CONTROL_TARGET, HISTORY_TOOL_NAMES, isCaptureTarget } from '../controller/history-target.mjs'
import { profileInputs } from './profile-prepare.mjs'
import { addIntents } from './bplus-intents.mjs'
import { adapt, once } from './bplus-pages.mjs'
import { checkIntentDetails } from './intent-audit.mjs'
import {
  HISTORY_LIVE_MATERIAL, HISTORY_LIVE_PREFLIGHT, S1_BATCH_CONTROL_TOOLS, S1_INTENT_EXPECT, S1_STAGE_NAMES,
  assertHistoryLivePreflight, assertHistoryLiveResult, assertHistoryLiveTabCalls, pendingReadTotals,
} from './s1-page-kernel.mjs'

// Keep the actual raw preflight pinned to its own assembly, never to a caller's hash.
const capturePreflights = Object.freeze({
  CAP137: Object.freeze({
    tag: 'bpcheck141-', sha: '0f30b5b1974fe726ccf9dc4550aeccab2387552fd55c0734f22ef19b7d4ba2ce', bytes: 126103,
    result: HISTORY_LIVE_PREFLIGHT.result,
  }),
  CAP144: Object.freeze({
    tag: 'bpcheck147-', sha: '43ffbda400a33a17ac73944919b7cc996aba4e3a72951a76c755907880b08914', bytes: 126103,
    result: HISTORY_LIVE_PREFLIGHT.result,
  }),
  CAP151: Object.freeze({
    tag: 'bpcheck154-', sha: 'a84298042c1a9095006cecafb88f4a16a6e026d63e76d3ae30d0ae47a10b2bfc', bytes: 126226,
    result: HISTORY_LIVE_PREFLIGHT.result,
  }),
  CAP175: Object.freeze({
    tag: 'bpcheck178-', sha: '9ae38e9e6d0342b746a64573dd9e1ef1a5c7e26b82f5938f2d4c3257ff6b94ec', bytes: 126311,
    result: HISTORY_LIVE_PREFLIGHT.result,
  }),
  CAP185: Object.freeze({
    tag: 'bpcheck189-', sha: '6239ee30c2a21f3c6d1644d52fb155e321fade8a798ce7c6262aa80566dbe44e', bytes: 128294,
    result: HISTORY_LIVE_PREFLIGHT.result,
  }),
  CAP242: Object.freeze({
    tag: 'bpcheck247-', sha: '32415f13a4f41a24bd1223d9ad5bc202d15d93f9d402a525f9db89aab3c4e69c', bytes: 127317,
    result: HISTORY_LIVE_PREFLIGHT.result,
  }),
})

function intentPlan(preflight) {
  return Object.freeze({
    preflight: Object.freeze({ tag: preflight.tag, sha: preflight.sha,
      lookupLegs: preflight.result.lookupLegs, result: preflight.result }),
    originals: null, live: null, expect: S1_INTENT_EXPECT,
  })
}
export const HISTORY_LIVE_INTENT_PLAN = intentPlan(HISTORY_LIVE_PREFLIGHT)

function checkPreflight(work, target, pin) {
  const root = work + '/e48/'
  const logs = readdirSync(root).filter(name => name.includes(pin.tag) && name.endsWith('.log.pipe'))
  assert.equal(logs.length, 1, '本批预检必须唯一: ' + pin.tag)
  const bytes = read(root + logs[0], pin.sha)
  assert.equal(bytes.length, pin.bytes, '本批预检字节数必须等于已核字节数')
  const result = checkIntentDetails(bytes, 'pre', target, S1_INTENT_EXPECT)
  assertHistoryLivePreflight(result)
  return { file: logs[0], sha: pin.sha, bytes: bytes.length, result }
}

export function checkHistoryLivePreflight(work) {
  return checkPreflight(work, HISTORY_CONTROL_TARGET, HISTORY_LIVE_PREFLIGHT)
}

export function checkCaptureLivePreflight(work, target = 'CAP137') {
  assert(isCaptureTarget(target) && Object.hasOwn(capturePreflights, target), 'unknown capture preflight')
  return checkPreflight(work, target, capturePreflights[target])
}

// live 复判：完整期望 + 未决读取统计，任何偏差一律拒绝。
export function checkHistoryLive(bytes) {
  return checkLive(bytes, HISTORY_CONTROL_TARGET)
}

export function checkCaptureLive(bytes, target = 'CAP137') {
  assert(isCaptureTarget(target), 'unknown capture live target')
  return checkLive(bytes, target)
}

function checkLive(bytes, target) {
  const result = checkIntentDetails(bytes, 'live', target, S1_INTENT_EXPECT)
  assertHistoryLiveResult(result, pendingReadTotals(bytes))
  // 普通页面读取按次序逐次精确核：只验访问次数或读取总数会漏掉加一、减一与等和错位。
  assertHistoryLiveTabCalls(bytes)
  return result
}

// A retained SPA tab can still report the previous document's networkidle
// before the new route issues any reads. Drain this visit, not just the queue.
export function bindVisitReads(tab) {
  tab = once(tab, 'async function flush() {', 'async function flush(calls = []) {')
  tab = once(tab, 'if (!seen.size && !tasks.size) return',
    'if (!seen.size && !tasks.size && calls.every(n => n > 0)) return')
  tab = once(tab, "throw Error('unresolved responses: '+seen.size+' / '+tasks.size)",
    "throw Error('unresolved responses: '+seen.size+' / '+tasks.size+' calls='+JSON.stringify(calls))")
  return once(tab, 'await flush()\n    assert(visit.calls.every',
    'await flush(visit.calls)\n    assert(visit.calls.every')
}

function livePageTools(work, files, intents, ledger, identity) {
  const root = work + '/e48/plan-a-integration/'
  // live 共用底料：明确选 browser-35；不取任何 source-* 版本目录，slots 一律取本批内存字节。
  const sources = profileInputs(work, HISTORY_LIVE_MATERIAL.live)
  delete sources['entry.sh']
  sources['slots.mjs'] = files['slots.mjs']
  const origins = {}
  for (const [name, data] of Object.entries(sources)) {
    assert.match(name, /^[a-z-]+\.mjs$/)
    if (name === 'slots.mjs') { origins[name] = null; continue }
    read(root + HISTORY_LIVE_MATERIAL.live + '/' + name, sha(data))
    origins[name] = [HISTORY_LIVE_MATERIAL.live, sha(data)]
  }
  adapt(sources, ledger, identity)
  // 沿用已核 live 调整：旧 buy 夹具是过期人工复核而非新建议；C 端锁定执行边界。
  const tab = sources['live-tab.mjs'].toString()
  const old = (identity === 'CAP151' || identity === 'CAP175' || identity === 'CAP185' || identity === 'CAP242') && intents ? bindVisitReads(tab) : tab
  const card = once(old, "await advice.getByText('复盘状态待核',{exact:true}).waitFor()",
    "await advice.getByText(client==='C'?'本轮已记录，但未放行可核对草案':'复盘状态待核',{exact:true}).waitFor()")
  sources['live-tab.mjs'] = Buffer.from(once(card,
    "if (client==='C') await advice.getByText('执行边界已锁定',{exact:true}).waitFor()", [
      "if (client==='C') {",
      "        await advice.getByText('执行边界已锁定：不创建订单、不自动交易。',{exact:true}).waitFor()",
      "        assert.match(await advice.innerText(), /当前不提供可用草案；解释：/)",
      "        assert.equal(await advice.getByRole('button').count(),0)",
      "      }",
    ].join('\n')))
  const lines = []
  if (intents) {
    lines.push(...addIntents({
      work, sources, files, live: true, once,
      originals: {
        'e48-control-k11.mjs': files['e48-control-k11.mjs'],
        'e48-h2.mjs': files['e48-h2.mjs'],
      },
      target: identity, stage: S1_STAGE_NAMES, sealed: true,
      plan: isCaptureTarget(identity) ? intentPlan(capturePreflights[identity]) : HISTORY_LIVE_INTENT_PLAN,
      initialGate: isCaptureTarget(identity),
    }))
  }
  for (const [name, data] of Object.entries(sources)) {
    const digest = sha(data)
    const origin = origins[name]
    if (origin === null || digest !== origin[1]) {
      execFileSync(process.execPath, ['--input-type=module', '--check'], { input: data })
    }
    const staged = Object.hasOwn(S1_STAGE_NAMES, name) ? S1_STAGE_NAMES[name] : name
    assert(!Object.hasOwn(files, staged), '派生件不得覆盖本批原工具: ' + staged)
    files[staged] = data
    lines.push(
      'src="$E48_PAGES/' + staged + '"',
      '[[ -f "$src" && ! -L "$src" && "$(realpath -e "$src")" = "$src" ]]',
      'cp "$src" "$tools/' + name + '"',
      '[[ "$(sha256sum "$tools/' + name + '" | cut -d" " -f1)" = "' + digest + '" ]]')
  }
  return lines.join('\n')
}

// 本批 live 底座：与页面预检共用同一生成逻辑，只换 live 底料、chromium 档与封存 intent 派生件。
export function withHistoryLive(work, files, { intents = false } = {}) {
  checkHistoryLivePreflight(work)
  return withLive(work, files, HISTORY_CONTROL_TARGET, intents)
}

export function withCaptureLive(work, files, intents, target = 'CAP137') {
  checkCaptureLivePreflight(work, target)
  return withLive(work, files, target, intents)
}

function withLive(work, files, identity, intents) {
  assert.equal(typeof intents, 'boolean', 'intents 必须是布尔')
  const ledger = controlManifest(identity).contract.rows.sha256
  for (const name of [...HISTORY_TOOL_NAMES, ...S1_BATCH_CONTROL_TOOLS]) {
    const value = files[name]
    assert(Buffer.isBuffer(value) && value.length > 0, '本批工具缺失或为空: ' + name)
  }
  const controllerDigest = sha(files['handoff.sh'])
  const lines = livePageTools(work, files, intents, ledger, identity)
  const mounts = read(work + '/browser45.sh', HISTORY_LIVE_MATERIAL.browser45)
    .toString().split('\n').slice(HISTORY_LIVE_MATERIAL.mounts[0], HISTORY_LIVE_MATERIAL.mounts[1]).join('\n')
  let inner = files['handoff.sh'].toString()
  inner = once(inner, 'E48_PROBE="$E48_PROBE"', 'E48_PROBE="$E48_PROBE" E48_PAGES="$E48_PAGES"')
  inner = once(inner, 'r=/tmp/root', lines + '\nr=/tmp/root')
  inner = once(inner, 'size=256m,nosuid', 'size=176m,nosuid')
  inner = once(inner, '= 65536 ]]', '= 45056 ]]')
  // The rollback route and row file must remain on /tmp (scope-install).
  assert.equal(inner.split('$e/build.ready').length, 8)
  inner = inner.replaceAll('$e/build.ready', '$e/stage/build.ready')
  inner = once(inner, 'e=/tmp/e48\n', [
    'e=/tmp/e48',
    'mkdir -p -m 700 "$e/stage"',
    'mount -t tmpfs -o size=80m,nosuid,nodev tmpfs "$e/stage"',
    '[[ $(stat -f -c "%b" "$e/stage") = 20480 ]]',
    '[[ $(stat -c "%d" "$e") = $(stat -c "%d" /tmp) ]]',
    '[[ $(stat -c "%d" "$e/stage") != $(stat -c "%d" /tmp) ]]',
    '',
  ].join('\n'))
  inner = once(inner, 'node "$tools/scope-install.mjs" route', [
    '[[ $(stat -c "%d" "$e/rollback/N/backend/dist/routes/tradeLedger.js") = $(stat -c "%d" /tmp) ]]',
    'node "$tools/scope-install.mjs" route',
  ].join('\n'))
  inner = once(inner, 'mount -t proc proc "$r/proc"', mounts)
  // 真实浏览器档：进 chromium，产生 live 证据；浏览器标志与页面预检底座一致。
  inner = once(inner, '[[ $# = 5 && $1 = node && $2 = --import && $3 = tsx && $4 = /work/e48-tools/e48-control-k11.mjs && $5 = diagnose ]]',
    '[[ $# = 4 && $1 = node && $2 = /work/e48-tools/browser-watch.mjs && $3 = chromium && $4 = /work/e48-tools/e48-control-k11.mjs ]]')
  let outer = once(files['bplus-check.sh'].toString(), controllerDigest, sha(inner))
  outer = once(outer, 'size=1536m,', 'size=1440m,')
  outer = once(outer, '== 1610612736 ]]', '== 1509949440 ]]')
  // 本批原工具就在 $dispatch：E48_PROBE 保持 $dispatch，派生页面工具同样由 $dispatch 供给。
  outer = once(outer, 'E48_PROBE="$dispatch"', 'E48_PROBE="$dispatch" E48_PAGES="$dispatch"')
  outer = once(outer, 'node --import tsx /work/e48-tools/e48-control-k11.mjs diagnose',
    'node /work/e48-tools/browser-watch.mjs chromium /work/e48-tools/e48-control-k11.mjs')
  for (const [name, script] of [['handoff.sh', inner], ['bplus-check.sh', outer]]) {
    execFileSync('/bin/bash', ['-n'], { input: script })
    files[name] = Buffer.from(script)
  }
  return { identity, ledger, intents, live: true }
}
