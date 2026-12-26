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

const pins = {
  'bplus-check.sh': '01909a5259adb3a959a6bf8d85f28b130b6b986836705549a742f16cc5ebc868',
  'e48-control-k11.mjs': 'fc093e7d5950daaea22003749562d8c4a97c39840d87450f76c223d7583627c3',
  'handoff.sh': '1244e8f74cc6b2ff37f68f27c0f7b1eb61bd8ab660936c72a87d1869d7c81d06',
  'e48-h2.mjs': '722c0bc8af6ac871a307c15de60331eb8d06fe9835f24a5cf125f4ff6a9ee8f2',
}

function once(source, before, after) {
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

function adapt(sources, ledger) {
  let guard = sources['guard.mjs'].toString()
  assert(guard.includes('const k11Identity = () => ('))
  const start = guard.indexOf('const k11Identity')
  const end = guard.indexOf('export const origin')
  assert(start > 0 && end > start)
  // The rest of the original URL, method, asset and account policy is unchanged.
  guard = guard.slice(0,start) + `export function navigationBuild(target) {
  assert.equal(target, 'B107')
  return { folder: null, ledger: '${ledger}' }
}
` + guard.slice(end)
  sources['guard.mjs'] = Buffer.from(guard)
  for (const name of ['read-profile.mjs','guide-profile.mjs']) {
    if (sources[name]) sources[name] = Buffer.from(once(sources[name].toString(), "target:'K11'", "target:'B107'"))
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

const shared = {
  'guard.mjs': '76c411f4cf30fab02154491b7fc37bc9621a07582739d5893375d9777cef5a07',
  'proxy-scope.mjs': 'a47c17bfd05895680722c57d4fb486e41829afe84f39c9508a2b9655bd223e9b',
  'read-profile.mjs': '5f06965277a63cc09fab8da32265a83551ee58809c6fcc1f8fc52e1f6ac3e1f7',
  'slots.mjs': '703497974eadeb2a6e9c45814b69e7878b11b10ff69dd51e150d11a808979397',
}

function checkPreflight(work) {
  const root = work + '/e48/'
  const files = readdirSync(root).filter(f=>f.includes('bpcheck116-') && f.endsWith('.log.pipe'))
  assert.equal(files.length,1)
  const result = checkPages(read(root + files[0],'da340e7c15ee12ea8447b1e93761a7ad16e5b4648fc49359d317c53234bfea52'),'pre')
  assert.equal(result.reads,52)
}

function pageTools(work, files, live, intents) {
  const batch = live ? 'browser-35' : 'browser-31'
  const root = work + '/e48/plan-a-integration/'
  const sources = profileInputs(work,batch)
  delete sources['entry.sh']
  if (!live) sources['browser-watch.mjs'] = browserInputs(work,'browser-30')['browser-watch.mjs']
  sources['slots.mjs'] = read(root+'source-109/slots.mjs','e2832269cb4397ce19758b0d1807ed84b0e42aa70c783aea0cb61b6012182dc2')
  const origins = {}
  for (const [name,data] of Object.entries(sources)) {
    assert.match(name,/^[a-z-]+\.mjs$/)
    const folder = name === 'slots.mjs' ? 'source-109' : !live && name === 'browser-watch.mjs' ? 'browser-30' : batch
    read(root + folder + '/' + name, sha(data))
    origins[name] = [folder,sha(data)]
  }
  adapt(sources,controlManifest('B107').contract.rows.sha256)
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
  const lines = intents ? addIntents({work,sources,files,live,once,pins}) : []
  for (const [name,data] of Object.entries(sources)) {
    if (live && intents && name === 'proxy-scope.mjs') {
      const digest = sha(data)
      read(root + 'source-119/' + name,digest)
      origins[name] = ['source-119',digest]
    } else if (live && Object.hasOwn(shared,name)) {
      assert.equal(sha(data),shared[name],name)
      read(root + 'source-116/' + name,shared[name])
      origins[name] = ['source-116',shared[name]]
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

export function withPages(work, files, mode, intents = false) {
  assert(['pre','live'].includes(mode))
  const live = mode === 'live'
  if (live) checkPreflight(work)
  const original = work + '/e48/plan-a-integration/source-114'
  assert.match(original,/^\/[A-Za-z0-9/_.-]+$/)
  assert.deepEqual(Object.keys(files).sort(), Object.keys(pins).sort())
  for (const [name,pin] of Object.entries(pins)) {
    assert.equal(sha(files[name]),pin,name)
    read(original + '/' + name,pin)
  }
  for (const name of ['e48-control-k11.mjs','e48-h2.mjs']) delete files[name]
  const mounts = read(work + '/browser45.sh','c454f2893ffa650b50d0ba4ab0f08c0d5cec39f63dcc59b684e4a8875157cfa2')
    .toString().split('\n').slice(177,186).join('\n')
  let inner = files['handoff.sh'].toString()
  inner = once(inner,'E48_PROBE="$E48_PROBE"','E48_PROBE="$E48_PROBE" E48_PAGES="$E48_PAGES"')
  inner = once(inner,'r=/tmp/root',pageTools(work,files,live,intents) + '\nr=/tmp/root')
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
  let outer = once(files['bplus-check.sh'].toString(), pins['handoff.sh'], sha(inner))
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
