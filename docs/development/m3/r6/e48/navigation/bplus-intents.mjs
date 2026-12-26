// Only the isolated test request keys change. N, C and R assets are immutable.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { checkIntentDetails } from './intent-audit.mjs'
import { read, sha } from '../integration/plan.mjs'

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

export function addIntents({ work, sources, files, live, once, pins }) {
  if (live) {
    const dir = work + '/e48/'
    const logs = readdirSync(dir).filter(n=>n.includes('bpcheck119-') && n.endsWith('.log.pipe'))
    assert.equal(logs.length,1)
    const bytes = read(dir+logs[0],'8993d1b74989b70585cb10d8737f592bd71fb1f5cae1836230d0970dcc42321b')
    assert.equal(checkIntentDetails(bytes,'pre').lookupLegs,3)
  }
  const root = work + '/e48/plan-a-integration/'
  const original = {}
  for (const name of ['e48-control-k11.mjs','e48-h2.mjs']) {
    original[name] = read(root + 'source-114/' + name, pins[name]).toString()
  }
  const lines = []
  const controls = bindControls(original, once)
  for (const [name,script] of Object.entries(controls)) {
    execFileSync(process.execPath, ['--input-type=module','--check'],{input:script})
    if (live) read(root+'source-119/'+name,sha(script))
    else files[name] = Buffer.from(script)
    lines.push(
      'src="' + (live?'$(dirname "$E48_PROBE")/source-119':'$E48_PAGES') + '/' + name + '"',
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
