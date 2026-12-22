// Narrow recheck of E48: same K11LR assembly and fences as the regression matrix.
// Default: tests only. Targeted fixes use pinned read-only overlays in the private mount namespace.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { read, sha } from '../integration/plan.mjs'
import { assertMounts, matrixTools, recheck } from '../release/rollback-matrix.mjs'
import { seal, validate } from '../release/rollback-run.mjs'
import { checkArchive, identity, quiet, syncDir } from '../release/capture-archive.mjs'
import { stageTools } from '../release/stage-tools.mjs'
import { usedKiB, withStageLock } from '../release/stage-k11.mjs'
import { k11LimitKiB } from '../release/matrix.mjs'
import { fuseBoundPositionTest } from './position/r6boundPosition.mjs'
import { addConditionalProjection } from './position/r6conditionalProjection.mjs'
import { stageBoundaryTest } from './position/stage-boundary.mjs'
import * as noAction from './position/stage-no-action.mjs'
import { exposureBridge } from './position/r6exposureBridge.mjs'
import { reattach } from './position/r6policyReattach.mjs'
import { patchTest } from './position/analysis-conflict.mjs'
import { transitionFixture } from './position/transition-probe.mjs'
import { publishedAnalysis, readbackControls } from './position/published-analysis.mjs'
import { historyHot } from './research/history-hot.mjs'
import { profileStats } from './research/history-profile-stats.mjs'
import { withClock, clockStats } from './research/history-clock.mjs'
import { withEngineClock, engineStats } from './research/history-engine.mjs'
import { withPaired, readPaired } from './research/history-paired.mjs'
import { projectionProbe, projectionStats } from './research/history-projection.mjs'
import { boundProbe, boundStats } from './research/history-bound.mjs'
import * as detail from './research/history-detail.mjs'
import * as unique from './research/history-unique.mjs'
import { withDetailChecks } from './research/history-detail-checks.mjs'

const baseline = '9f04c9f66f1121e45357742223f25f4deb62cff7d239b7401e93f280c72694ed'
const originalSuite = '4316901734d6bb6674dc931832694accd0d0c8cecdb72f7a8139722eb622cdc4'
const targets = {
  '856': ['058', 'position/r6localSession.test.ts', 1, '74ff67405683dc06ae289e4985dd04ecdddb25d967d0eb9e61802c9105fbe4de', 'local-session'],
  '857': ['058', 'position/r6localSession.test.ts', 1, '3e7bb9576f740070e3fe5945058537023763743638117cc97768e766c57e029c', 'local-session'],
  '958': ['058', 'position/r6boundPosition.test.ts', 1, '9b307fd86b8f90f72f1bac307da19dd25da9747abb56440c373c6dc4b9b12e41', 'assignment'],
  '558': ['058', 'position/r6boundPosition.test.ts', 1, 'd228b209ee4aa5d6554904e4c5692442398502e590c0e49c15ead9f33d589fb1', 'assignment'],
  '858': ['058', 'position/r6localSession.test.ts', 1, '17851a02d3c56532a8306a2e256d87bb7d36aafb3e560fbb9815a311be8e24e3', 'local-session'],
  '758': ['058', 'position/r6localSession.test.ts', 1, 'd172d463dae90c289eafc18564b56ba141ac3c05d95a0f1ef2f214167744ffcb', 'local-session'],
  '658': ['058', 'position/r6alipayAnalysis.test.ts', 1, 'cc6dee47bc9b86fcd6bfe6a0c064b281ec02f58aafc9d0f5a3f19d692e7954ac', 'conflict'],
  '657': ['058', 'position/r6alipayAnalysis.test.ts', 1, '1aa4f088c8a21c5687794e3410b47f0a35602b3c8e4ab9f0b0988b208a39ca82', 'conflict'],
  '656': ['058', 'position/r6alipayAnalysis.test.ts', 1, '7981aff7d9370b817c9d6c7f914cbcce83c0e392ebd89ca0d33155d5c30d0e5a', 'conflict'],
  '458': ['058', 'position/r6boundPosition.test.ts', 1, '584c87d120e88caae38e04c82522c26436c0f24cd7764b7fe22b734922a6a9e2', 'assignment'],
  '358': ['058', 'position/r6alipayAnalysis.test.ts', 1, '034d7c52d4e13a83b2bbb4ebd70d4e0dfc50c90c3a5ad6a492b38cab8195bdeb', 'assignment'],
  '258': ['058', 'position/r6boundPosition.test.ts', 1, 'c4f7a0169204e14d9d10644761ae416369e717e42549c54bfc19018831197d1d', 'assignment'],
  '158': ['058', 'position/r6normalPosition.test.ts', 1, '3e6036798d010b4f2d97b9faedaf661c6b168642c25b4b5bd72bda39a1ec5fc2'],
  '160': ['058', 'position/r6normalPosition.test.ts', 6, 'f9e88686f243feedddc5b48690c8d6d2ee1bca3b8a22f9530ac3bccf4fbc8531'],
  '260': ['058', 'position/r6normalPosition.test.ts', 12, '2ed92f68d2723561cb8a9c8a01cd74ef6eab5c5537c1303b2fb5f5b69cd9b771'],
  '359': ['059', 'volatile/r6joinedVol.test.ts', 1, 'b13b8f8cd975e9a0fb29df7fea9b2c792c450be3fd90cd55967334c99e8dfb89'],
  '073': ['073', 'research/r6researchSuite.ts', 8, 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92'],
  '074': ['074', 'research/r6researchSuite.ts', 8, 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92'],
  '174': ['074', 'research/r6researchSuite.ts', 8, '593c6c4dbcdf8fd53b8673eab5ea8a793da6302a63938c93bd5c0397af3b642c'],
  '274': ['074', 'research/r6researchSuite.ts', 1, 'aa12663593db58efced971d9f2f54887cb1cf1f9b2348502f07a3368863afbf2'],
  '374': ['074', 'research/r6researchSuite.ts', 9, '78d3076944496133fbe680dd02f03d68506d5bade8a073536fc9606733802c91', 'history-detail'],
  '474': ['074', 'research/r6researchSuite.ts', 8, '4d9a350738f0c25588aa7c901fa17723473e4420f284ed86f726e9de67685122'],
  '574': ['074', 'research/r6researchSuite.ts', 8, '46988b9663e82bcf4d9219edc84aeb0e66bb1dd0b5b94b35e2aa790aee72ca49'],
  '674': ['074', 'research/r6researchSuite.ts', 10, '6ece86c4b09379c925176a99467d762c2646763361c335c4d0a9b59c01d0290a'],
  '774': ['074', 'research/r6researchSuite.ts', 8, 'b35ff31bf345059825fb8ddf2c7a4e88135b0cce46fdd89a1d5adbca575d483b'],
  '974': ['074', 'research/r6researchSuite.ts', 1, '21788d952d71565fc9a3a25d760f6e08dc90b3f553659dd5e14a87065def0592'],
  '259': ['059', 'volatile/r6normalVol.test.ts', 1, 'bdeb7bac51312ec55489db6f93f841998d133ff36c61369840a5f2bb89ca650d'],
  '159': ['059', 'volatile/r6normalVol.test.ts', 1, '4129e10d5e45a5a7c57e3c401b22c868fb099f0d1b43e51174923abab1d4c7b2'],
  '165': ['065', 'volatile/r6crossVol.test.ts', 2, 'd31ede1a0215eba00f32ffbbc9eb4d042efc40e9796aa9f2ddf8ca22d734a8ee'],
}

function once(text, marker, insertion) {
  assert.equal(text.split(marker).length, 2)
  return text.replace(marker, () => insertion + marker)
}

const assignmentBuild = '323a39b9a6087eec1e089c7a7b0d21ce6b9653884a88d5e23b39f64568616854'
const assignmentAfter = '4c6e611aa9e24ad5ad2adbb9cc776cc8c13376ca8ca183dad3c52b5fe239b993'

const analysisBuild = '2de9134d6d64a94351c12f3e82e147bf3963e4c5ef220dc9c7e77cf5dce1617a'
const analysisAfter = '68527786fed4fa37ba519090af8532ad7f8bf9013beaf3a4184a0cd1007b66fb'

const publication = [
  ['publication0', 'r4PositionProjection',
    'f0488c2d9a5267c268193515c2356eba71ebc2df5c7d52fe6c4b6ed178ca6888',
    '6e203cb883254e6986add320ad613ebcdcea3385c91eb4a0682935de7519a71a'],
  ['publication1', 'dailyReviewWorkflowService',
    'e7d595a95586534809dba1a22badb0020a1bc0cd45846f91391522a64207583b',
    'e048b3c70db8c4316b644ce0561ad4cb10a49045cb7edd5ba015319e436fbb3a'],
  ['publication2', 'dailyReviewHtmlService',
    '5849537714a403a35773b610f460948ed3a21700b73ab769be5030d439e89e0f',
    'd92ddfcc546cdf4e4dd6a737ef7ee3994f4b9b11e2e187a025a3517252b5fc8f'],
]

async function assembly(work, assignment, conflict, localSession, historyDetail, readback, num) {
  const inputs = await matrixTools(work)
  let sh = once(inputs['entry.sh'].toString(), 'timeout "$limit" unshare',
    'E48_FOCUS="$E48_FOCUS" E48_FOCUS_SHA="$E48_FOCUS_SHA" ')
  sh = once(sh, 'incled="$E48_G6/rows.json"', `[[ "$E48_FOCUS" =~ ^focus-[0-9]{3}$ && "$E48_FOCUS_SHA" =~ ^[0-9a-f]{64}$ ]] || exit 9
case "$5" in
  tests/r6researchCompatibility.test.ts|tests/r6researchBuild.test.ts)
    fixture=r6researchSuite.ts
    check_script "$r/work/C/backend/tests/$fixture" ${originalSuite} ;;
  ${localSession ? 'tests/r6localSession.test.ts' : 'tests/r6normalVol.test.ts|tests/r6crossVol.test.ts|tests/r6joinedVol.test.ts|tests/r6normalPosition.test.ts|tests/counter.test.mjs'})
    fixture="$(basename "$5")"
    [[ ! -e "$r/work/C/backend/tests/$fixture" && ! -L "$r/work/C/backend/tests/$fixture" ]] || exit 9 ;;
  *) exit 9 ;;
esac
dir="$(dirname "$suite")/$E48_FOCUS"
[[ "$(realpath -e "$dir")" = "$dir" ]] || exit 9
check_script "$dir/$fixture" "$E48_FOCUS_SHA"
install -m 400 "$dir/$fixture" "$r/work/C/backend/tests/$fixture"
check_script "$r/work/C/backend/tests/$fixture" "$E48_FOCUS_SHA"
echo "E48_FOCUSED $fixture $E48_FOCUS_SHA"
`)
  function overlaySource(id, tool, digest, target, before, after, guard, area = 'position') {
    inputs[tool] = read(fileURLToPath(new URL(area + '/' + tool, import.meta.url)), digest)
    const overlay = Buffer.from(`import fs from 'node:fs'
import { patchSource } from './${tool}'
const source = fs.readFileSync(process.argv[2], 'utf8')
fs.writeFileSync('/tmp/${id}.ts', patchSource(source), { mode: 0o400, flag: 'wx' })
`)
    inputs[id + '-overlay.mjs'] = overlay
    sh = once(sh, 'set +e\nif [[ $compile = capture ]]', `${guard}
check_script "$suite/${tool}" ${digest}
rel=/work/C/backend/src/${target}
check_script "$r$rel" ${before}
check_script "$suite/${id}-overlay.mjs" ${sha(overlay)}
node "$suite/${id}-overlay.mjs" "$r$rel"
check_script /tmp/${id}.ts ${after}
mount --bind /tmp/${id}.ts "$r$rel"
mount -o remount,bind,ro,nosuid,nodev,noexec "$r$rel"
[[ $(/usr/sbin/chroot "$r" /usr/bin/sha256sum "$rel" | cut -d" " -f1) = ${after} ]] || exit 9
echo "E48_${id.toUpperCase()}_SOURCE ${after}"
`)
  }
  if (readback) {
    const digest = 'cf602b699827478e8680f78d692349f10047827401896212de0e1a03c5c6099a'
    const guard = '[[ "$mode" = candidate && "$decision" = 0 && "$5" = tests/r6alipayAnalysis.test.ts && "$E48_FOCUS" = focus-656 ]] || exit 9'
    for (const [id, file, before, after] of publication)
      overlaySource(id, 'transition-readback.mjs', digest, 'services/review/' + file + '.ts', before, after, guard)
  }
  if (historyDetail) {
    const digest = '64a4fedd57b2fddd400fd239a8d1dcca4ec75f0ae64210c128db38fc4ad1b5bf'
    const guard = '[[ "$mode" = candidate && "$decision" = 0 && "$5" = tests/r6researchCompatibility.test.ts && "$E48_FOCUS" = focus-374 ]] || exit 9'
    for (const [id, target, before] of [['historysvc', detail.service, detail.base], ['historyroute', detail.route, detail.handler]]) {
      overlaySource(id, 'history-detail.mjs', digest, target, before, detail.results[before], guard, 'research')
    }
  }
  if (num === '260') {
    const guard = '[[ "$mode" = candidate && "$decision" = 0 && "$5" = tests/r6normalPosition.test.ts && "$E48_FOCUS" = focus-260 ]] || exit 9\n' +
      'check_script "$r/work/C/backend/src/services/allocation/portfolioDecisionKernel.ts" 6fade11f9edb2ccdc280a4e363cb39bc2fa4d5fe6e4143d817f945d1e0f97638'
    overlaySource('ppstage', 'stage-no-action.mjs', 'e6a4f344bcb28bf6a34661e8212fd62505804e81a6fe4992bc0401b660c67369',
      'platform/account-context/ppStageEvidence.ts', noAction.sourceBefore, noAction.sourceAfter, guard)
  }
  if (num === '674') {
    const tool = 'history-unique.mjs'
    const digest = '7aa8c80668273e8cb99045e79ef1d95bb332f465a8a9129f2d8411810d7731b4'
    const dependency = 'b48fdab217bdf6589e862fd569924699d2b02f14cb0b49f35789ea001dba131e'
    inputs['history-detail-checks.mjs'] = read(fileURLToPath(new URL('research/history-detail-checks.mjs', import.meta.url)), dependency)
    const guard = '[[ "$mode" = candidate && "$decision" = 0 && "$5" = tests/r6researchCompatibility.test.ts && "$E48_FOCUS" = focus-674 ]] || exit 9\n' +
      'check_script "$suite/history-detail-checks.mjs" ' + dependency
    for (const [id, target, before] of [['historysvc', detail.service, detail.base], ['historyroute', detail.route, detail.handler]]) {
      overlaySource(id, tool, digest, target, before, unique.after[before], guard, 'research')
    }
  }
  if (assignment) {
    overlaySource('assignment', 'assignment-build.mjs', assignmentBuild,
      'services/investment-workflow/twoStrategyApplicationService.ts',
      '1e24e1bc1a6aa707431d8903982f2559bf68573867be90e6d7fb8c2942fa9088', assignmentAfter,
      localSession ? '[[ "$mode" = candidate && "$decision" = 0 && "$5" = tests/r6localSession.test.ts ]] || exit 9'
        : '[[ "$mode" = candidate && "$decision" = 0 && ( "$5" = tests/r6boundPosition.test.ts || "$5" = tests/r6alipayAnalysis.test.ts ) ]] || exit 9')
    if (conflict) overlaySource('analysis', 'analysis-conflict.mjs', analysisBuild,
      'routes/position.ts',
      'd13e122b9bce643b427926482b3cd7e0ddc22e2931bfdd217c7bd338365a1460', analysisAfter,
      localSession ? '[[ "$5" = tests/r6localSession.test.ts ]] || exit 9'
        : '[[ "$5" = tests/r6alipayAnalysis.test.ts ]] || exit 9')
    if (!localSession) sh = sh.replace('tests/counter.test.mjs)', 'tests/counter.test.mjs|tests/r6boundPosition.test.ts|tests/r6alipayAnalysis.test.ts)')
  }
  execFileSync('/bin/bash', ['-n'], { input: sh })
  // The outer launcher passes one single-quoted script to the isolated bash.
  const parts = sh.split("'")
  assert.equal(parts.length, 3)
  assert.ok(parts[0].endsWith('bash -eu -c ') && parts[2].startsWith(' e48 '))
  execFileSync('/bin/bash', ['-n'], { input: parts[1] })
  inputs['entry.sh'] = Buffer.from(sh)
  return inputs
}

async function main(work, space, action, num) {
  if (num === '774') assert.equal(action, '--read', '774 is a sealed same-instance diagnostic only')
  if (num === '974') assert.equal(action, '--read', '974 is a sealed synthetic read diagnostic only')
  const ctx = await recheck(work, space)
  assert.equal(ctx.id, baseline)
  const localSession = targets[num]?.[4] === 'local-session'
  const conflict = localSession || targets[num]?.[4] === 'conflict'
  const assignment = conflict || targets[num]?.[4] === 'assignment'
  const historyDetail = targets[num]?.[4] === 'history-detail'
  const readback = num === '656'
  const tools = await assembly(work, assignment, conflict, localSession, historyDetail, readback, num)
  const setup = ['--check', '--stage'].includes(action)
  const batch = num === '260' ? 'replay-81' : num === '674' ? 'replay-80' : readback ? 'replay-55' :
    historyDetail ? 'replay-53' : localSession ? 'replay-52' : conflict ? 'replay-46' : assignment ? 'replay-45' : 'replay-43'
  await stageTools(work, space, batch, setup ? action : '--verify', () => tools, 'entry.sh')
  if (setup) return
  assert(Object.hasOwn(targets, num), 'unknown focused row')
  // Do not rerun or repack one-off diagnostics, rejected changes or the original session failure.
  if (['160', '174', '260', '274', '374', '474', '558', '574', '656', '657', '674', '758', '856', '857', '958'].includes(num)) assert.equal(action, '--read', num + ' is diagnostic evidence only')
  assert(['--plan', '--run', '--read', '--pack', '--pack-input'].includes(action))
  const [source, path, expected, digest] = targets[num]
  const fixture = path.split('/').at(-1)
  const { m, spec } = ctx
  const template = spec.rows.find(r => r.num === source)
  assert.deepEqual(template.flags, ['--candidate'])
  const row = { ...template, num, expected, test: fixture === 'r6researchSuite.ts' ? template.test : fixture }
  const name = 'focus-' + num
  const dir = spec.root + '/' + name
  const input = num === '073' ? 'focus-074' : name
  const file = spec.root + '/' + input + '/' + fixture
  function fixtureBytes() {
    const local = (name, hash) => read(fileURLToPath(new URL(name, import.meta.url)), hash)
    if (num === '160' || num === '260') {
      const original = stageBoundaryTest(read(work + '/d47/final/C/backend/tests/r4positionFixture.ts').toString())
      assert.equal(sha(original), targets['160'][3])
      const data = Buffer.from(num === '260' ? noAction.withChecks(original) : original)
      assert.equal(sha(data), digest)
      return data
    }
    if (num === '857' || num === '856') {
      const base = local(path, targets['858'][3]).toString()
      const helpers = local('position/r6proxySession.ts', '26c4c2c56e9b302a035b6e444538d6774e83a0ec7354abcd6659c4854446c0ca')
      // Preserve 858's initial confirmations and assertions. Only the rebuilt
      // reader takes the Vite path. No failed HTTP call falls back to inject.
      const src = base
        .replace("  app.inject({ method: 'GET'", "  app === reader ? wire(url, cookie) : app.inject({ method: 'GET'")
        .replace("  app.inject({ method: 'POST'", "  app === reader ? wire(url, cookie, true, extra) : app.inject({ method: 'POST'")
        .replace('    const rebuilt = await buildApp()\n    try {', `    const web = await viaPreview()
    const rebuilt = web.app
    const db = new DatabaseSync('/work/C/test.db', { readOnly: true })
    const rev = () => db.prepare('PRAGMA data_version').get()!.data_version
    try {
      const start = rev()
      assert.equal(await capabilities(rebuilt, null), 401)
      const missing = await wire('/session/local', null, true)
      assert.equal(missing.statusCode, 403)
      assert.equal(missing.json().code, 'LOCAL_SESSION_REFUSED')
      assert.equal(missing.headers['set-cookie'].length, 0)`)
        .replace('      const loggedOut =', '      await verifyObservations(cookie)\n      const loggedOut =')
        .replace('    } finally {\n      await rebuilt.close()', `      assert.deepEqual(statuses, [401,403,401,200,200,200,200,200,200,200,401])
      assert.equal(rev(), start)
    } finally {
      try { db.close() } finally { await web.close() }`)
        .replace('  t.diagnostic(JSON.stringify(summary))', "  t.diagnostic(JSON.stringify({ ...summary, statuses, proxy: true, dataVersionUnchanged: true }))")
      const control = Buffer.from(src + '\n' + helpers.toString())
      assert.equal(sha(control), targets['857'][3])
      const data = num === '857' ? control : transitionFixture(control,
        local('../navigation/transition-contract.mjs', 'c9bcce6e8c05760828e7e6e5e58d13bf4731e2d28634346af4a38ef3f57a153f'))
      assert.equal(sha(data), digest)
      return data
    }
    if (num === '958' || num === '558') {
      const data = Buffer.from((num === '558' ? reattach : exposureBridge)(
        local(targets['158'][1], targets['158'][3]).toString(),
        local(targets['358'][1], targets['358'][3]).toString()))
      assert.equal(sha(data), digest)
      return data
    }
    const generate = {
      '274': projectionProbe, '374': withDetailChecks, '474': withClock,
      '574': withEngineClock, '674': unique.withChecks, '774': withPaired,
      '974': boundProbe,
    }[num]
    if (generate) {
      const data = Buffer.from(generate(local(path, targets['074'][3]).toString()))
      assert.equal(sha(data), digest)
      return data
    }
    let data = fixture === 'r6boundPosition.test.ts'
      ? Buffer.from(fuseBoundPositionTest(
          local(targets['158'][1], targets['158'][3]).toString(),
          read(work + '/d47/final/C/backend/tests/r4positionFixture.ts',
            '49d632439fb35b46b77328af41ad8bab7233991a7323ba0c3006a129baadf9b4').toString()))
      : conflict && !localSession ? Buffer.from(patchTest(local(path, targets['358'][3]).toString())) : local(path, digest)
    if (num === '657' || readback) {
      assert.equal(sha(data), targets['658'][3])
      data = Buffer.from(publishedAnalysis(data.toString()))
    }
    if (readback) {
      assert.equal(sha(data), targets['657'][3])
      data = Buffer.from(readbackControls(data.toString()))
    }
    if (num === '458') {
      assert.equal(sha(data), targets['258'][3])
      data = Buffer.from(addConditionalProjection(data.toString()))
    }
    assert.equal(sha(data), digest)
    return data
  }
  if (action === '--plan' || action === '--run') {
    const data = fixtureBytes()
    if (input !== name) read(file, digest)
    await withStageLock(work, space, (root, check) => {
      assert.equal(root, spec.root)
      assert.equal(fs.lstatSync(dir, { throwIfNoEntry: false }), undefined)
      const kib = usedKiB(work, space)
      const size = 4 + (input !== name ? 0 : Math.ceil(data.length / 4096) * 4)
      assert(kib + size + 128 < k11LimitKiB)
      const disk = fs.statfsSync(root)
      assert(disk.bavail * disk.bsize > 1024 ** 3)
      console.log(JSON.stringify({ row, source, digest, kib, size }))
      if (action === '--plan') return
      check()
      fs.mkdirSync(dir, { mode: 0o700 })
      if (input === name) fs.writeFileSync(file, data, { flag: 'wx', mode: 0o400 })
      read(file, digest)
      assert(usedKiB(work, space) <= kib + size)
    })
    if (action === '--plan') return
    spec.variables = { ...spec.variables, TOOLS: spec.root + '/' + batch, FOCUS: input, FOCUS_SHA: digest }
    m.run(spec, dir, row)
  }
  if (fs.lstatSync(file, { throwIfNoEntry: false })) read(file, digest)
  else assert.equal(sha(gunzipSync(read(file + '.gz'), { maxOutputLength: 64 * 1024 })), digest)
  const { receipt, unit, state } = JSON.parse(read(dir + '/' + num + '.json'))
  assert.match(unit, new RegExp('^fams-d47f-e48-k11lr-' + num + '-[0-9]{8}T[0-9]{6}Z-[0-9]+$'))
  assert.match(state, /^MainPID=0$/m)
  assert.match(state, /^ControlGroup=$/m)
  assert.match(state, /^ActiveState=inactive$/m)
  const pipe = dir + '/' + unit + '.log.pipe'
  const bytes = fs.existsSync(pipe) ? read(pipe, receipt.raw) :
    gunzipSync(read(pipe + '.gz'), { maxOutputLength: 4 * 2**20 })
  assert.equal(sha(bytes), receipt.raw)
  assertMounts(bytes, row)
  assert.deepEqual(bytes.toString().split(/\r?\n/).filter(l => l.startsWith('E48_PPSTAGE_SOURCE ')),
    num === '260' ? ['E48_PPSTAGE_SOURCE ' + noAction.sourceAfter] : [])
  if (num === '260') {
    assert.equal(sha(fixtureBytes()), digest)
    assert.equal(receipt.raw, 'b1baa3f7c6da4aa11ee2de25024dba7178c3d56d711a372402a75a457c90cdfe')
    assert.deepEqual([receipt.ok, receipt.exit, receipt.pass, receipt.fail], [true, 0, 12, 0])
  }
  const historyImages = num === '674' ? unique.after : historyDetail ? detail.results : null
  assert.deepEqual(bytes.toString().split(/\r?\n/).filter(l => /^E48_HISTORY\w+_SOURCE /.test(l)),
    historyImages ? ['E48_HISTORYSVC_SOURCE ' + historyImages[detail.base], 'E48_HISTORYROUTE_SOURCE ' + historyImages[detail.handler]] : [])
  if (num === '674') {
    assert.equal(receipt.raw, '832749d77253b6447e1e0f0dabe7f9169069e3908b5855ceb30382fb3eda21c0')
    assert.equal(sha(fixtureBytes()), digest)
  }
  assert.deepEqual(bytes.toString().split(/\r?\n/).filter(l => l.startsWith('E48_ASSIGNMENT_SOURCE ')),
    assignment ? ['E48_ASSIGNMENT_SOURCE ' + assignmentAfter] : [])
  assert.deepEqual(bytes.toString().split(/\r?\n/).filter(l => l.startsWith('E48_ANALYSIS_SOURCE ')),
    conflict ? ['E48_ANALYSIS_SOURCE ' + analysisAfter] : [])
  assert.deepEqual(bytes.toString().split(/\r?\n/).filter(l => l.startsWith('E48_FOCUSED ')),
    ['E48_FOCUSED ' + fixture + ' ' + digest])
  assert.deepEqual(m.inspect(row, bytes, unit, receipt.exit, receipt.peak), receipt)
  assert.deepEqual(bytes.toString().split(/\r?\n/).filter(l => l.startsWith('E48_PUBLICATION')),
    readback ? publication.map(([id, , , after]) => 'E48_' + id.toUpperCase() + '_SOURCE ' + after) : [])
  if (num === '160') {
    assert.equal(receipt.raw, 'e981809f237d7e5466289638587039fe1d7029b14e3e8daf414325a4d79ea737')
    assert.deepEqual([receipt.ok, receipt.exit, receipt.pass, receipt.fail], [false, 1, 3, 3])
    assert.equal(sha(fixtureBytes()), digest)
  }
  if (num === '657') {
    assert.equal(receipt.raw, '318769deeb82bdda131acc209009a53ad8711fc43a6a726429d46cec433b6612')
    assert.equal(receipt.ok, false)
    assert.equal(sha(fixtureBytes()), digest)
  }
  if (readback) {
    assert.equal(receipt.raw, '60892c8b80cee9aaf1b5b2c687cadd7e4797fcc647cc6e5088ccfa731488040c')
    assert.equal(receipt.ok, true)
    assert.equal(sha(fixtureBytes()), digest)
    assert.match(bytes.toString(), /position-readback: stored evidence only/)
  }
  if (num === '856') {
    assert.equal(receipt.raw, 'bc5033b60fd3de7ada1e27789384c55310c6aec201f8749c4cabfbeefa66ec70')
    assert.deepEqual([receipt.ok,receipt.exit,receipt.pass,receipt.fail,receipt.skipped],[true,0,1,0,0])
    assert.equal(sha(fixtureBytes()), digest)
    const rows = bytes.toString().split(/\r?\n/).filter(s => s.startsWith('# {"accounts":'))
    assert.equal(rows.length, 1)
    assert.deepEqual(JSON.parse(rows[0].slice(2)), {
      accounts:2, unauthenticated:true, connected:true, cookieAttributes:true, capabilities:true,
      factsConfirmed:2, oldCookieRejected:true, rebuilt:true, snapshotsMatched:true, notCrossed:true,
      logoutRevoked:true, statuses:[401,403,401,...Array(11).fill(200),401], transitionPairs:2,
      proxy:true, dataVersionUnchanged:true,
    })
  }
  if (num === '857') {
    assert.equal(receipt.raw, 'cd51e7571b71d918530c3aab962d0e29b4540532e5e991e7c6d06b7da721dd63')
    assert.equal(sha(fixtureBytes()), digest)
  }
  if (num === '558') {
    assert.equal(receipt.raw, 'b8667f10b9e8a2768df795bbd1fd23c49eee0307bc843bc77754894a6353a986')
    assert.match(bytes.toString(), /reattach: same transition record, proposed scope, exposure and target; zero grants, no replay/)
    assert.equal(sha(fixtureBytes()), digest)
  }
  if (num === '958') {
    assert.equal(receipt.raw, '19fa5a42327093ee2608966d2872f00441ed7a589d37f84ef10d6169b26a4341')
    assert.match(bytes.toString(), /legacy exposure: confirmed capture, one mixed source, matching four buckets; same head, zero grants/)
    assert.equal(sha(fixtureBytes()), digest)
  }
  if (historyDetail) {
    assert.equal(receipt.raw, '8361b83ade79c5c522c0d34bd70ff181e98e5d0ff107523d94f1538c27022c65')
    assert.equal(sha(fixtureBytes()), digest)
  }
  if (receipt.ok) validate(ctx, dir, row, bytes)
  if (action === '--pack') {
    assert.equal(receipt.ok, true)
    await withStageLock(work, space, (_root, check) => {
      assert(usedKiB(work, space) + 64 < k11LimitKiB)
      quiet(dir)
      seal(ctx, dir, row, receipt, check)
      validate(ctx, dir, row)
    })
  }
  if (action === '--pack-input') {
    assert(receipt.ok && name === input)
    await withStageLock(work, space, (root, check) => {
      assert.equal(root, spec.root)
      quiet(dir)
      // Only compress a duplicate of a pinned fixture after its successful run is sealed.
      validate(ctx, dir, row)
      if (num === '074') validate(ctx, root + '/focus-073', spec.rows.find(r => r.num === '073'))
      const before = identity(dir, fixture)
      const data = read(file, digest)
      assert(data.length <= 64 * 1024)
      assert.deepEqual(fixtureBytes(), data)
      const gz = gzipSync(data, { level: 9 })
      const blocks = Math.ceil(gz.length / 4096) * 4
      assert(blocks < fs.statSync(file).blocks / 2 && usedKiB(work, space) + blocks + 4 < k11LimitKiB)
      check()
      fs.writeFileSync(file + '.gz', gz, { flag: 'wx', mode: 0o400, flush: true })
      syncDir(dir)
      quiet(dir)
      check()
      assert.deepEqual(checkArchive(read(file + '.gz'), { bytes: data.length, sha256: digest }), data)
      assert.deepEqual(identity(dir, fixture), before)
      assert.deepEqual(read(file, digest), data)
      fs.unlinkSync(file)
      syncDir(dir)
      checkArchive(read(file + '.gz'), { bytes: data.length, sha256: digest })
    })
  }
  // The original TAP receipt is functional evidence, not a latency verdict.
  const performance = receipt.ok && (historyImages || (action === '--read' && (num === '073' || num === '074')))
    ? historyHot(bytes) : undefined
  let diagnosticOnly
  if (num === '774') {
    assert.equal(receipt.raw, 'e687bd96d719e0d8181b96d10cca2e8b722ff93c880abc5079f82de88d77617e')
    assert.deepEqual([receipt.ok, receipt.exit, receipt.pass, receipt.fail], [true, 0, 8, 0])
    assert.equal(sha(fixtureBytes()), digest)
    const { profile, groups } = readPaired(bytes)
    diagnosticOnly = { profile, groups: Object.fromEntries(Object.entries(groups)
      .map(([name, { pairs, ...stats }]) => [name, stats])) }
  }
  if (num === '574' && receipt.ok) {
    assert.equal(receipt.raw, 'c29154301ac910faa450fb51fea350bc849039045a55f4880a98da99b3e0fc4a')
    assert.equal(sha(fixtureBytes()), digest)
    diagnosticOnly = { profile: 'engine', groups: engineStats(bytes) }
  }
  if (num === '474' && receipt.ok) {
    assert.equal(receipt.raw, '09c35149899f8df2e2d9eb02143fbc3256b777a94929b73a751bb21ab2709d89')
    assert.equal(sha(fixtureBytes()), digest)
    diagnosticOnly = { profile: 'clock', ...clockStats(bytes) }
  }
  if (num === '174' && receipt.ok) {
    diagnosticOnly = { profile: '074-v1', samplesPerGroup: 90, columns: ['totalMs','ormMs','serviceOtherMs','httpOtherMs'], groups: profileStats(bytes) }
  }
  if (num === '974') {
    assert.equal(receipt.raw, '5e068ce9b3ddf1596dd0da5191f2bf3bcd37ea08410a25320c0e995bff09d699')
    assert.deepEqual([receipt.ok, receipt.exit, receipt.pass, receipt.fail], [true, 0, 1, 0])
    assert.equal(sha(fixtureBytes()), digest)
    diagnosticOnly = { profile: 'bound-text', rounds: 90, groups: boundStats(bytes) }
  }
  if (num === '274' && receipt.ok) {
    assert.equal(receipt.raw, '3557c60c559ce09996206cee12afa7e44f97845c393bb1fb00a3f4303a17dad3')
    assert.equal(sha(fixtureBytes()), digest)
    diagnosticOnly = { profile: 'projection', pairsPerGroup: 90, columns: ['full','projected'], groups: projectionStats(bytes) }
  }
  console.log(JSON.stringify({ baseline, ...(assignment ? { assignmentAfter } : {}), digest, receipt, performance, diagnosticOnly, used: usedKiB(work, space) }))
  if (!receipt.ok || performance?.within === false) process.exitCode = 1
}

main(...process.argv.slice(2)).catch(error => {
  console.error(String(error.message).slice(0, 400))
  process.exitCode = 2
})
