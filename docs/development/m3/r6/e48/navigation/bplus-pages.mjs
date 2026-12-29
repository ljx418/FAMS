// Acceptance harness only. The service, UI bundle and controller remain the 114 inputs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { checkPages } from './bplus-audit.mjs'
import { read, sha } from '../integration/plan.mjs'
import { controlManifest } from '../controller/verify.mjs'
import { browserInputs } from './browser-prepare.mjs'
import { profileInputs } from './profile-prepare.mjs'
import { addIntents } from './bplus-intents.mjs'
import { S1_CONTROL_TARGET, S1_TOOL_NAMES } from '../controller/s1-target.mjs'
import { HISTORY_CONTROL_TARGET, HISTORY_TOOL_NAMES } from '../controller/history-target.mjs'
import { S1_BATCH_CONTROL_TOOLS, S1_SHARED_MATERIAL, S1_STAGE_NAMES } from './s1-page-kernel.mjs'

// 计划参数化：缺省逐字保持旧行为（source-114 原件、source-109 槽、browser-30/31/35、
// source-116 共享件、source-119 intent 件与 bpcheck116 预检）。新批次必须显式提供本批自己的
// 页面来源、预检钉与期望值；沿用旧版本目录或旧预检一律拒绝。
const OLD_PLAN = Object.freeze({
  identity: 'B107',
  pins: Object.freeze({
    'bplus-check.sh': '01909a5259adb3a959a6bf8d85f28b130b6b986836705549a742f16cc5ebc868',
    'e48-control-k11.mjs': 'fc093e7d5950daaea22003749562d8c4a97c39840d87450f76c223d7583627c3',
    'handoff.sh': '1244e8f74cc6b2ff37f68f27c0f7b1eb61bd8ab660936c72a87d1869d7c81d06',
    'e48-h2.mjs': '722c0bc8af6ac871a307c15de60331eb8d06fe9835f24a5cf125f4ff6a9ee8f2',
  }),
  original: 'source-114',
  slots: Object.freeze({ folder: 'source-109',
    sha: 'e2832269cb4397ce19758b0d1807ed84b0e42aa70c783aea0cb61b6012182dc2' }),
  browser: Object.freeze({ live: 'browser-35', pre: 'browser-31', watch: 'browser-30' }),
  shared: Object.freeze({
    folder: 'source-116',
    pins: Object.freeze({
      'guard.mjs': '76c411f4cf30fab02154491b7fc37bc9621a07582739d5893375d9777cef5a07',
      'proxy-scope.mjs': 'a47c17bfd05895680722c57d4fb486e41829afe84f39c9508a2b9655bd223e9b',
      'read-profile.mjs': '5f06965277a63cc09fab8da32265a83551ee58809c6fcc1f8fc52e1f6ac3e1f7',
      'slots.mjs': '703497974eadeb2a6e9c45814b69e7878b11b10ff69dd51e150d11a808979397',
    }),
  }),
  intentsFolder: 'source-119',
  preflight: Object.freeze({ tag: 'bpcheck116-',
    sha: 'da340e7c15ee12ea8447b1e93761a7ad16e5b4648fc49359d317c53234bfea52', reads: 52 }),
  browser45: 'c454f2893ffa650b50d0ba4ab0f08c0d5cec39f63dcc59b684e4a8875157cfa2',
  mounts: Object.freeze([177, 186]),
  expect: undefined,
  intents: undefined,
})

function assertPagePlan(plan) {
  assert(plan !== null && typeof plan === 'object' && !Array.isArray(plan), '页面计划必须是对象')
  if (plan.identity === 'B107') return plan
  const folders = [plan.original, plan.slots && plan.slots.folder, plan.browser && plan.browser.live,
    plan.browser && plan.browser.pre, plan.browser && plan.browser.watch,
    plan.shared && plan.shared.folder, plan.intentsFolder]
  assert(folders.every(folder => typeof folder === 'string' && folder
    && !/^source-(109|114|116|119)$/.test(folder) && !/^browser-(30|31|35)$/.test(folder)),
    '新目标必须提供本批自己的页面来源目录，不得沿用旧版本目录')
  assert(plan.preflight && typeof plan.preflight.tag === 'string' && plan.preflight.tag
    && !/bpcheck(116|119)/.test(plan.preflight.tag) && typeof plan.preflight.sha === 'string'
    && /^[0-9a-f]{64}$/.test(plan.preflight.sha) && Number.isSafeInteger(plan.preflight.reads),
    '新目标必须提供本批自己的页面预检钉，不得沿用旧预检')
  assert(plan.expect !== undefined, '新目标必须显式提供页面期望值')
  assert(plan.intents !== undefined, '新目标必须显式提供 intent 计划')
  return plan
}

export function once(source, before, after) {
  assert(before.length > 0)
  const parts = source.split(before)
  assert.equal(parts.length, 2, 'unexpected page driver preimage: ' + before)
  return parts.join(after)
}

// C writes the THS review and then commits a separate request whose reply is
// dropped. The UI selects this second record. Keep the original THS HTTP checks.
function showLatest(reader, seq, expected) {
  if (!seq) return undefined
  const rows = reader.prepare(`SELECT d.id AS reviewId, o.id AS operationId
    FROM DailyReviewRun d JOIN Operation o ON d.operationId = o.id
    WHERE d.userId = 'default' AND o.userId = d.userId
      AND d.status = 'completed' AND o.status = 'completed'
      AND o.idempotencyKey = ?`).all('round-no-ack')
  assert.equal(rows.length, 1)
  assert.notEqual(rows[0].reviewId, expected.reviewId)
  assert.notEqual(rows[0].operationId, expected.operationId)
  return rows[0]
}

export function adapt(sources, ledger, identity) {
  let guard = sources['guard.mjs'].toString()
  assert(guard.includes('const k11Identity = () => ('))
  const start = guard.indexOf('const k11Identity')
  const end = guard.indexOf('export const origin')
  assert(start > 0 && end > start)
  // The rest of the original URL, method, asset and account policy is unchanged.
  guard = guard.slice(0,start) + `export function navigationBuild(target) {
  assert.equal(target, '${identity}')
  return { folder: null, ledger: '${ledger}' }
}
` + guard.slice(end)
  sources['guard.mjs'] = Buffer.from(guard)
  for (const name of ['read-profile.mjs','guide-profile.mjs']) {
    if (sources[name]) sources[name] = Buffer.from(once(sources[name].toString(), "target:'K11'", "target:'" + identity + "'"))
  }
  let scope = once(sources['proxy-scope.mjs'].toString(), 'retained: keep.length, reused, requests,',
    'retained: keep.length, matchingBytes: reused, requests,')
  scope = once(scope, 'committed:expected', 'committed:showLatest(reader,seq,expected)')
  sources['proxy-scope.mjs'] = Buffer.from(scope + '\n' + showLatest.toString() + '\n')
  const slots = once(sources['slots.mjs'].toString(), '  assert.equal(process.env.R6_BROWSER, undefined)', [
    "  assert.equal(process.env.R6_BROWSER, '1')",
    "  assert.equal(process.env.R6_B_PARTITION, '1')",
    '  assertPartition({exact:true})',
  ].join('\n'))
  sources['slots.mjs'] = Buffer.from(
    "import { assertPartition } from '/work/C/backend/tests/retire19/frontend/b-monitor.mjs'\n" + slots)
}

function checkPreflight(work, plan) {
  const root = work + '/e48/'
  const files = readdirSync(root).filter(f=>f.includes(plan.preflight.tag) && f.endsWith('.log.pipe'))
  assert.equal(files.length,1)
  const result = checkPages(read(root + files[0], plan.preflight.sha),'pre', plan.identity, plan.expect)
  assert.equal(result.reads, plan.preflight.reads)
}

function pageTools(work, files, live, intents, plan) {
  const batch = live ? plan.browser.live : plan.browser.pre
  const root = work + '/e48/plan-a-integration/'
  const sources = profileInputs(work,batch)
  delete sources['entry.sh']
  if (!live) sources['browser-watch.mjs'] = browserInputs(work, plan.browser.watch)['browser-watch.mjs']
  sources['slots.mjs'] = read(root + plan.slots.folder + '/slots.mjs', plan.slots.sha)
  const origins = {}
  for (const [name,data] of Object.entries(sources)) {
    assert.match(name,/^[a-z-]+\.mjs$/)
    const folder = name === 'slots.mjs' ? plan.slots.folder
      : !live && name === 'browser-watch.mjs' ? plan.browser.watch : batch
    read(root + folder + '/' + name, sha(data))
    origins[name] = [folder,sha(data)]
  }
  adapt(sources, controlManifest(plan.identity).contract.rows.sha256, plan.identity)
  if (live) {
    // The legacy "buy" fixture has an expired manual review, not a new advice.
    const old = sources['live-tab.mjs'].toString()
    const card = once(old,"await advice.getByText('复盘状态待核',{exact:true}).waitFor()",
      "await advice.getByText(client==='C'?'本轮已记录，但未放行可核对草案':'复盘状态待核',{exact:true}).waitFor()")
    sources['live-tab.mjs'] = Buffer.from(once(card,
      "if (client==='C') await advice.getByText('执行边界已锁定',{exact:true}).waitFor()", [
        "if (client==='C') {",
        "        await advice.getByText('执行边界已锁定：不创建订单、不自动交易。',{exact:true}).waitFor()",
        "        assert.match(await advice.innerText(), /当前不提供可用草案；解释：/)",
        "        assert.equal(await advice.getByRole('button').count(),0)",
        "      }"
      ].join('\n')))
  }
  const lines = intents ? addIntents({work,sources,files,live,once,pins:plan.pins,
    target:plan.identity, plan:plan.intents}) : []
  for (const [name,data] of Object.entries(sources)) {
    if (live && intents && name === 'proxy-scope.mjs') {
      const digest = sha(data)
      read(root + plan.intentsFolder + '/' + name, digest)
      origins[name] = [plan.intentsFolder, digest]
    } else if (live && Object.hasOwn(plan.shared.pins,name)) {
      assert.equal(sha(data), plan.shared.pins[name], name)
      read(root + plan.shared.folder + '/' + name, plan.shared.pins[name])
      origins[name] = [plan.shared.folder, plan.shared.pins[name]]
    }
    const [folder,pin] = origins[name]
    const digest = sha(data)
    if (digest !== pin) {
      execFileSync(process.execPath,['--input-type=module','--check'],{input:data})
      files[name] = data
    }
    const src = (digest === pin ? '$(dirname "$E48_PROBE")/' + folder : '$E48_PAGES') + '/' + name
    lines.push(
      'src="' + src + '"',
      '[[ -f "$src" && ! -L "$src" && "$(realpath -e "$src")" = "$src" ]]',
      'cp "$src" "$tools/' + name + '"',
      '[[ "$(sha256sum "$tools/' + name + '" | cut -d" " -f1)" = "' + digest + '" ]]')
  }
  return lines.join('\n')
}

export function withPages(work, files, mode, intents = false, plan = OLD_PLAN) {
  assert(['pre','live'].includes(mode))
  assertPagePlan(plan)
  const live = mode === 'live'
  if (live) checkPreflight(work, plan)
  const original = work + '/e48/plan-a-integration/' + plan.original
  assert.match(original,/^\/[A-Za-z0-9/_.-]+$/)
  assert.deepEqual(Object.keys(files).sort(), Object.keys(plan.pins).sort())
  for (const [name,pin] of Object.entries(plan.pins)) {
    assert.equal(sha(files[name]),pin,name)
    read(original + '/' + name,pin)
  }
  for (const name of ['e48-control-k11.mjs','e48-h2.mjs']) delete files[name]
  const mounts = read(work + '/browser45.sh', plan.browser45)
    .toString().split('\n').slice(plan.mounts[0], plan.mounts[1]).join('\n')
  let inner = files['handoff.sh'].toString()
  inner = once(inner,'E48_PROBE="$E48_PROBE"','E48_PROBE="$E48_PROBE" E48_PAGES="$E48_PAGES"')
  inner = once(inner,'r=/tmp/root',pageTools(work, files, live, intents, plan) + '\nr=/tmp/root')
  // 1440 build + 80 intermediate layers + 176 install + 96 profile = 1792 MiB.
  inner = once(inner,'size=256m,nosuid','size=176m,nosuid')
  inner = once(inner,'= 65536 ]]','= 45056 ]]')
  // The rollback route and row file must remain on /tmp (scope-install).
  assert.equal(inner.split('$e/build.ready').length,8)
  inner = inner.replaceAll('$e/build.ready','$e/stage/build.ready')
  inner = once(inner,'e=/tmp/e48\n',[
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
  inner = once(inner,'mount -t proc proc "$r/proc"',mounts)
  const profile = live ? 'chromium' : 'preflight'
  inner = once(inner,'[[ $# = 5 && $1 = node && $2 = --import && $3 = tsx && $4 = /work/e48-tools/e48-control-k11.mjs && $5 = diagnose ]]',
    '[[ $# = 4 && $1 = node && $2 = /work/e48-tools/browser-watch.mjs && $3 = ' + profile + ' && $4 = /work/e48-tools/e48-control-k11.mjs ]]')
  let outer = once(files['bplus-check.sh'].toString(), plan.pins['handoff.sh'], sha(inner))
  outer = once(outer,'size=1536m,','size=1440m,')
  outer = once(outer,'== 1610612736 ]]','== 1509949440 ]]')
  outer = once(outer,'E48_PROBE="$dispatch"', 'E48_PROBE=' + original + ' E48_PAGES="$dispatch"')
  outer = once(outer,'node --import tsx /work/e48-tools/e48-control-k11.mjs diagnose',
    'node /work/e48-tools/browser-watch.mjs ' + profile + ' /work/e48-tools/e48-control-k11.mjs')
  for (const [name,script] of [['handoff.sh',inner],['bplus-check.sh',outer]]) {
    execFileSync('/bin/bash',['-n'],{input:script})
    files[name] = Buffer.from(script)
  }
}

// 126 本批页面预检（唯一新入口）：预检由本批工具现场生成，不消费任何旧预检回执、
// 不依赖 live、不依赖 profile 成功日志、不依赖旧票 116/119，也不依赖尚未生成的 intent 票。
// 控制器、h2 与 slots 一律取本批内存字节；派生副本按限定名暂存，copy 到临时 tools 原名时验摘要。
function s126PageTools(work, files, intents, ledger, identity, initialGate) {
  const root = work + '/e48/plan-a-integration/'
  // 固定共用脚本底料：逐件核验后使用（不是旧通过证明）；不取 browser-35，不取任何 source-* 版本目录。
  const sources = profileInputs(work, S1_SHARED_MATERIAL.profile)
  delete sources['entry.sh']
  sources['browser-watch.mjs'] = browserInputs(work, S1_SHARED_MATERIAL.watch)['browser-watch.mjs']
  // slots 一律取本批内存字节，不读任何版本目录。
  sources['slots.mjs'] = files['slots.mjs']
  const origins = {}
  for (const [name, data] of Object.entries(sources)) {
    assert.match(name, /^[a-z-]+\.mjs$/)
    if (name === 'slots.mjs') { origins[name] = null; continue }
    const folder = name === 'browser-watch.mjs' ? S1_SHARED_MATERIAL.watch : S1_SHARED_MATERIAL.profile
    read(root + folder + '/' + name, sha(data))
    origins[name] = [folder, sha(data)]
  }
  adapt(sources, ledger, identity)
  const lines = []
  if (intents) {
    lines.push(...addIntents({
      work, sources, files, live: false, once,
      originals: {
        'e48-control-k11.mjs': files['e48-control-k11.mjs'],
        'e48-h2.mjs': files['e48-h2.mjs'],
      },
      target: identity, initialGate, stage: S1_STAGE_NAMES,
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

// 本批页面预检共用内核：S126 与 HIST 只换已核身份、账本与工具名清单，其余生成逻辑逐字相同。
function withBatchPages(work, files, { intents, identity, ledger, toolNames, initialGate = false }) {
  assert.equal(typeof intents, 'boolean', 'intents 必须是布尔')
  // 交接与构建非空：本批十一件必须齐全，缺件或空件即拒绝。
  for (const name of [...toolNames, ...S1_BATCH_CONTROL_TOOLS]) {
    const value = files[name]
    assert(Buffer.isBuffer(value) && value.length > 0, '本批工具缺失或为空: ' + name)
  }
  const controllerDigest = sha(files['handoff.sh'])
  const lines = s126PageTools(work, files, intents, ledger, identity, initialGate)
  const mounts = read(work + '/browser45.sh', S1_SHARED_MATERIAL.browser45)
    .toString().split('\n').slice(S1_SHARED_MATERIAL.mounts[0], S1_SHARED_MATERIAL.mounts[1]).join('\n')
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
  // 正常浏览器前置的 preflight 模式：不进 chromium，不产生任何 live 证据。
  inner = once(inner, '[[ $# = 5 && $1 = node && $2 = --import && $3 = tsx && $4 = /work/e48-tools/e48-control-k11.mjs && $5 = diagnose ]]',
    '[[ $# = 4 && $1 = node && $2 = /work/e48-tools/browser-watch.mjs && $3 = preflight && $4 = /work/e48-tools/e48-control-k11.mjs ]]')
  let outer = once(files['bplus-check.sh'].toString(), controllerDigest, sha(inner))
  outer = once(outer, 'size=1536m,', 'size=1440m,')
  outer = once(outer, '== 1610612736 ]]', '== 1509949440 ]]')
  // 本批原工具就在 $dispatch：E48_PROBE 保持 $dispatch，派生页面工具同样由 $dispatch 供给。
  outer = once(outer, 'E48_PROBE="$dispatch"', 'E48_PROBE="$dispatch" E48_PAGES="$dispatch"')
  outer = once(outer, 'node --import tsx /work/e48-tools/e48-control-k11.mjs diagnose',
    'node /work/e48-tools/browser-watch.mjs preflight /work/e48-tools/e48-control-k11.mjs')
  for (const [name, script] of [['handoff.sh', inner], ['bplus-check.sh', outer]]) {
    execFileSync('/bin/bash', ['-n'], { input: script })
    files[name] = Buffer.from(script)
  }
  return { identity, ledger, intents }
}

// 126 入口逐字保持：本批页面预检只换已核身份、账本与工具名清单。
export function withS126Pages(work, files, { intents = false } = {}) {
  const identity = S1_CONTROL_TARGET
  return withBatchPages(work, files, { intents, identity,
    ledger: controlManifest(identity).contract.rows.sha256, toolNames: S1_TOOL_NAMES })
}

// 127（HIST）本批页面预检：与 126 入口共用同一内核，只换已核身份、账本与工具名清单；
// 不读任何版本目录、不消费旧预检回执、不进 chromium。
export function withHistoryPages(work, files, { intents = false } = {}) {
  const identity = HISTORY_CONTROL_TARGET
  return withBatchPages(work, files, { intents, identity,
    ledger: controlManifest(identity).contract.rows.sha256, toolNames: HISTORY_TOOL_NAMES })
}

export function withCaptureRowIntentCheck(work, files, id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id) && Number(id) >= 147, 'CAPTURE_ROW_PAGE_ID')
  const identity = 'CAP144'
  return withBatchPages(work, files, { intents: true, identity, initialGate: true,
    ledger: controlManifest(identity).contract.rows.sha256, toolNames: HISTORY_TOOL_NAMES })
}

export function withChannelIntentCheck(work, files, id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id) && Number(id) >= 154, 'CHANNEL_PAGE_ID')
  const identity = 'CAP151'
  return withBatchPages(work, files, { intents: true, identity, initialGate: true,
    ledger: controlManifest(identity).contract.rows.sha256, toolNames: HISTORY_TOOL_NAMES })
}

export function withSleeveIntentCheck(work, files, id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id) && Number(id) >= 178, 'SLEEVE_PAGE_ID')
  const identity = 'CAP175'
  return withBatchPages(work, files, { intents: true, identity, initialGate: true,
    ledger: controlManifest(identity).contract.rows.sha256, toolNames: HISTORY_TOOL_NAMES })
}

export function withReanchorIntentCheck(work, files, id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id) && Number(id) >= 189, 'REANCHOR_PAGE_ID')
  return withIntentGate(work, files, 'CAP185')
}
export function withTransitionIntentCheck(work, files, id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id) && Number(id) >= 247, 'TRANSITION_PAGE_ID')
  return withIntentGate(work, files, 'CAP242')
}
function withIntentGate(work, files, identity) {
  return withBatchPages(work, files, { intents: true, identity, initialGate: true,
    ledger: controlManifest(identity).contract.rows.sha256, toolNames: HISTORY_TOOL_NAMES })
}

export function withCaptureIntentCheck(work, files, id) {
  assert(/^[1-9]\d{2}$/.test(id) && Number(id) >= 140)
  const identity = 'CAP137'
  return withBatchPages(work, files, { intents: true, identity, initialGate: id !== '140',
    ledger: controlManifest(identity).contract.rows.sha256, toolNames: HISTORY_TOOL_NAMES })
}
