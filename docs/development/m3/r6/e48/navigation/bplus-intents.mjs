// Only the isolated test request keys change. N, C and R assets are immutable.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { checkIntentDetails } from './intent-audit.mjs'
import { isCaptureTarget } from '../controller/history-target.mjs'
import { read, sha } from '../integration/plan.mjs'

// Only in the fresh synthetic page layout. Write the header before the
// controller can probe it; never hold admission across launch.
function preparePageGate(lock) {
  assert.equal(isolation.chroot.hostPathsAbsent, true)
  assert.equal(isolation.tmpfs.workC, TMPFS)
  assert.equal(isolation.environment.sandbox, 'platform-candidate-v1')
  assert.equal(APP_DB, '/work/C/app/backend/prisma/dev.db')
  assert.deepEqual(isolation.syntheticDb, { path: APP_DB, absent: true, layoutAbsent: true })
  LIFECYCLE.fence(lock)
  assert.equal(LIFECYCLE.observe('backend'), null)
  assert.equal(LIFECYCLE.observe('controller'), null)
  assert.equal(writerRecord().present, false)
  assert.equal(gateState().stat, null)
  const h = acquireGate(APP_DB)
  try {
    h.verify()
    const owners = []
    assert.equal(probeGate(APP_DB).busy, true)
    assert.equal(probeGate(APP_DB, pid => { owners.push(pid); return pid === process.pid }).busy, false)
    assert.deepEqual(owners, [process.pid])
    lock.verify()
    h.verify()
  } finally { h.release() }
  LIFECYCLE.fence(lock)
  const { stat, probe } = gateState()
  assert.equal(probe.busy, false)
  assert.equal(stat.ino, h.inode)
  assert.equal(stat.nlink, '1')
  assert(Number(stat.size) > 0)
  console.log('E48_PAGE_GATE ' + JSON.stringify({ point: 'released', stat }))
  return stat
}

export function withInitialPageGate(driver, once) {
  const start = "  await LIFECYCLE.launch('controller', { fence: () => LIFECYCLE.fence(lock), timeout: 30000, effect: (v) => launched.push(v) })"
  const boot = 'async function bootController(holdId) {'
  driver = once(driver, boot, preparePageGate.toString() + '\nlet initialGate\n' + boot)
  driver = once(driver, start + '\n  lock.release()', [
    '  try {',
    '    initialGate = preparePageGate(lock)',
    '  ' + start,
    '  } finally { lock.release() }',
  ].join('\n'))
  const held = '  assert.equal(gate.probe.busy, true)'
  return once(driver, held, [
    held,
    "  if (leg === 'initial') {",
    '    assert.deepEqual(gate.stat, initialGate)',
    "    console.log('E48_PAGE_GATE ' + JSON.stringify({ point: 'reopened', stat: gate.stat, version }))",
    '  }',
  ].join('\n'))
}

function bindControls(original, once) {
  let h2 = once(original['e48-h2.mjs'], '    const cBefore = counts(dbPath)', [
    '    const cBefore = counts(dbPath)',
    '    if (version !== "C" || key !== "e48-v4-ths-C" || !/^[a-f0-9]{64}$/.test(checkHash)',
    '      || first.status !== 200 || pickId(first) !== null || cBefore.Operation !== before.Operation',
    '      || cBefore.DailyReviewRun !== before.DailyReviewRun) throw Error("unexpected unconfirmed request")',
    '    key = "broker-review:manual:" + checkHash + ":" + key',
    '    runBody.idempotencyKey = key',
  ].join('\n'))
  let driver = once(original['e48-control-k11.mjs'], "  const KEY = 'e48-v4-ths-C'", "  let KEY = 'e48-v4-ths-C'")
  const capture = '      confirmation: JSON.parse(confirmedPost.body).confirmation }'
  driver = once(driver, capture, [
    capture,
    "    KEY = 'broker-review:manual:' + original.confirmation.checkHash + ':' + KEY",
    '    assert.equal(original.runBody.idempotencyKey, KEY)',
  ].join('\n'))
  driver = once(driver, 'original: { idempotencyKey: original.runBody.idempotencyKey,',
    'original: { checkHash: original.confirmation.checkHash, idempotencyKey: original.runBody.idempotencyKey,')
  driver = once(driver, "'key-history-bplus-' + kind",
    "(kind === 'saved' ? 'alipay-one-click:manual:history-' : 'key-history-bplus-') + kind")
  return { 'e48-control-k11.mjs': driver, 'e48-h2.mjs': h2 }
}

// 计划参数化：缺省逐字保持旧行为（bpcheck119 预检、source-114 原件、source-119 运行期件）。
// 新批次必须显式传入自己的预检钉、原件目录、运行期目录与期望值，不得沿用旧预检摘要。
const OLD_PLAN = Object.freeze({
  preflight: Object.freeze({ tag: 'bpcheck119-',
    sha: '8993d1b74989b70585cb10d8737f592bd71fb1f5cae1836230d0970dcc42321b', lookupLegs: 3 }),
  originals: 'source-114',
  live: 'source-119',
  expect: Object.freeze({ checks: 54, history: 3, lookupLegs: 3 }),
})

export function addIntents({ work, sources, files, live, once, pins,
  target = 'B107', plan = OLD_PLAN, originals = null, stage = null, sealed = false, initialGate = false }) {
  // 本批内存原件只用于预检生成：不读任何版本目录，不消费旧预检回执，也不进 live。
  if (originals !== null && !sealed) {
    assert.equal(live, false, '本批内存原件只用于预检生成')
    for (const name of ['e48-control-k11.mjs', 'e48-h2.mjs']) {
      const value = originals[name]
      assert(Buffer.isBuffer(value) && value.length > 0, '本批控制件缺失或为空: ' + name)
    }
  }
  // 封存 live 派生件：原件只取本批内存字节、派生副本按限定名暂存，绝不读任何版本目录。
  if (sealed) {
    assert.equal(live, true, '封存派生件只用于 live 生成')
    assert(originals !== null, '封存派生件必须由本批内存原件生成')
    assert(stage !== null, '封存派生件必须使用限定暂存名')
    assert.equal(plan.originals, null, '封存派生件不得读版本目录原件')
    assert.equal(plan.live, null, '封存派生件不得读版本目录运行期件')
    for (const name of ['e48-control-k11.mjs', 'e48-h2.mjs']) {
      const value = originals[name]
      assert(Buffer.isBuffer(value) && value.length > 0, '本批控制件缺失或为空: ' + name)
    }
  }
  if (live) {
    const dir = work + '/e48/'
    const logs = readdirSync(dir).filter(n=>n.includes(plan.preflight.tag) && n.endsWith('.log.pipe'))
    assert.equal(logs.length,1)
    const bytes = read(dir+logs[0], plan.preflight.sha)
    const result = checkIntentDetails(bytes,'pre',target,plan.expect)
    assert.equal(result.lookupLegs, plan.preflight.lookupLegs)
    if (sealed) {
      assert.deepEqual({ groups: result.groups, reads: result.reads,
        identities: result.identities, lookupLegs: result.lookupLegs }, plan.preflight.result,
        '本批预检必须逐项等于固定期望')
    }
  }
  const root = work + '/e48/plan-a-integration/'
  const original = {}
  for (const name of ['e48-control-k11.mjs','e48-h2.mjs']) {
    original[name] = originals !== null
      ? originals[name].toString()
      : read(root + plan.originals + '/' + name, pins[name]).toString()
  }
  const lines = []
  const controls = bindControls(original, once)
  if (initialGate) {
    assert(isCaptureTarget(target))
    controls['e48-control-k11.mjs'] = withInitialPageGate(controls['e48-control-k11.mjs'], once)
  }
  for (const [name,script] of Object.entries(controls)) {
    execFileSync(process.execPath, ['--input-type=module','--check'],{input:script})
    // 派生控制副本按限定名暂存：本批原工具不得被同名覆盖，copy 到临时 tools 原名时再验摘要。
    const staged = stage !== null && Object.hasOwn(stage, name) ? stage[name] : name
    if (live && !sealed) read(root + plan.live + '/' + name, sha(script))
    else {
      assert(!Object.hasOwn(files, staged), '派生控制副本不得覆盖本批原工具: ' + staged)
      files[staged] = Buffer.from(script)
    }
    lines.push(
      'src="' + (live && !sealed ? '$(dirname "$E48_PROBE")/' + plan.live + '/' + name
        : '$E48_PAGES/' + staged) + '"',
      '[[ -f "$src" && ! -L "$src" && "$(realpath -e "$src")" = "$src" ]]',
      'cp "$src" "$tools/' + name + '"',
      '[[ "$(sha256sum "$tools/' + name + '" | cut -d" " -f1)" = "' + sha(script) + '" ]]')
  }
  // Resolve the two C identities independently of which list item the UI auto-selects.
  const proxy = 'proxy-scope.mjs'
  sources[proxy] = Buffer.from(once(sources[proxy].toString(), 'ui.online({seq,role,rows,committed:',
    'ui.online({seq,role,rows,expected,committed:'))
  const session = 'page-session.mjs'
  let ui = once(sources[session].toString(), 'online({seq,role,rows,committed}) {',
    'online({seq,role,rows,committed,expected}) {' + (live ? '' :
      '\n      if (seq) await intentDetails({seq,role,expected,committed})'))
  const checks = readFileSync(new URL('./intent-details.mjs',import.meta.url),'utf8')
  ui += '\n' + checks
  if (live) {
    let tab = once(sources['live-tab.mjs'].toString(), '  return {visit,still,close,guide}',`
  function pending() {
    function setScope(scope) {
      clean()
      assert.equal(seen.size,0)
      assert.equal(tasks.size,0)
      active = {scope, calls:scope.urls.map(()=>0), documents:0, badges:0, health:0, assets:0, trace:[]}
      return active
    }
    return {page,setScope,flush}
  }
  return {visit,still,close,guide,pending}`)
    tab = once(tab, "else if (kind === 'badge') visit.badges++",
      "else if (kind === 'badge' || kind === 'history') visit.badges++")
    sources['live-tab.mjs'] = Buffer.from(tab)
    ui = once(ui, '  let browser, held','  let browser, held, recovery')
    ui = once(ui,
      '    if (!browser) browser=await launch()', [
        '    if (!browser) browser=await launch()',
        '    if (!recovery) recovery=await pendingJourney(browser)',
        '    if (seq) {',
        '      const opts = {seq,role,rows,expected,committed}',
        '      await recovery.online(opts,await intentDetails(opts))',
        '    }',
      ].join('\n'))
    ui += '\n' + readFileSync(new URL('./intent-tab.mjs',import.meta.url),'utf8')
  }
  sources[session] = Buffer.from(ui)
  return lines
}
