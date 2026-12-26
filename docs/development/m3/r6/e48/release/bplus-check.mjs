// Diagnostic only. Share C84's sealed restore; never build from the live checkout.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { parentReserveKiB, stageTools } from './stage-tools.mjs'
import { SEALED_JSON, SEALED_JSON_SHA, SEALED_PATCH, SEALED_PATCH_SHA, SEALED_PATCH_BYTES, SEALED_STAGED_NAME, assertSealedDocument, parsePins, sealedOverlay } from './sealed-candidate.mjs'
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

// --sealed-bundle：只用封存清单与补丁重建，不再读工作区源码；pkg 只做原路径校验与 G1 容量统计。
function captureSealed(pkg) {
  assert.match(pkg, /^\/home\/[\w.-]+\/orca\/workspaces\/financial-asset-manager\/fams-platform-g1\/docs\/development\/m3\/r6\/e48\/release\/review\/inputs-108$/)
  const pins = parsePins(read(local('c84-source-scope.sha256'), baseline).toString())
  const document = JSON.parse(read(local(SEALED_JSON), SEALED_JSON_SHA).toString())
  const patch = read(local(SEALED_PATCH), SEALED_PATCH_SHA)
  assert.equal(patch.length, SEALED_PATCH_BYTES, 'sealed patch bytes')
  const sealed = assertSealedDocument(document, { pins, additions })
  const source = document.source
  return {
    plan: {
      baseline, scope: sealed.scope, overlay: sealedOverlay(source.inputs), probes: false, positionOnly: false,
      bundle: true, sealedBundle: true,
      source: { scope: sealed.scope, files: source.files, patch: source.patch,
        patchBytes: source.patchBytes, inputs: source.inputs },
    },
    patch,
  }
}

// Reuse the original isolated installed probes without running the frozen N/C/R verifier.
// These are targeted tests of freshly emitted JS, not a release or a switch rehearsal.
function businessProbes(driver) {
  function section(start, end) {
    const i = driver.indexOf(start), j = driver.indexOf(end, i + start.length)
    assert(i >= 0 && j > i && driver.lastIndexOf(start) === i, start)
    return driver.slice(i, j)
  }
  const runtime = section('export FAMS_DAILY_REVIEW_LLM_ENABLED=false', 'mkdir -p "$r/work/N/backend"')
  const probes = section('[[ -f "$stage/installed-probes.mjs" ]]', '# P12')
  const setup = section('probe_setup() {', 'probe_setup /tmp/probe-073')
    .replace('bind "$r/work/kit/C/backend/dist"', 'bind "$root/C/backend/dist"')
    .replace('bind /tmp/role-C C/scripts', 'bind "$root/C/scripts" C/scripts')
    .replace('  role_visible "$r/work/C/scripts"', '  [[ $(find "$r/work/C/scripts" -maxdepth 1 -name "*.mjs" | wc -l) == 9 ]]')
    .replace(/installed-probes\.mjs (359|458|658) && \/usr\/bin\/node --import tsx --test tests\/(\w+\.test\.ts)/g,
      'installed-probes.mjs $1 && /usr/bin/node /work/bp/bplus-verify.mjs case-$1 && /usr/bin/node --import tsx --test tests/bplus-$2')
  assert(setup.includes('tests/bplus-r6joinedVol.test.ts') && setup.includes('tests/bplus-r6boundPosition.test.ts'))
  assert(setup.includes('tests/bplus-r6alipayAnalysis.test.ts'))
  assert(!setup.includes('kit/C/backend/dist') && !setup.includes('role_visible'))
  if (positionOnly) {
    const start = setup.indexOf('probe_setup /tmp/probe-359')
    const end = setup.indexOf('probe_setup /tmp/probe-458')
    assert(start > 0 && end > start)
    return runtime + probes + setup.slice(0, start) + setup.slice(end)
  }
  return runtime + probes + setup
}

function prepare(work, space, pkg, mode) {
  const old = work + '/e48/plan-a-integration/source-86/'
  const driver = read(old + 'detached-build.sh', 'a613a4319434a907b9f0a43a7bc02a882914dbf12ee2162ee3d9ae1ebd5c7b52').toString()
  const audit = read(old + 'd47f-linkaudit.mjs', '53889607cae7b2950e43ec5ffc375112638ea8f8d138db24f3df539e6c7e6c70')
  const sealed = sealedBundle ? captureSealed(pkg) : null
  const plan = sealed ? sealed.plan : { ...capture(pkg), probes, positionOnly, bundle }
  const checks = read(local('bplus-verify.mjs'))
  const inputs = Buffer.from(JSON.stringify(plan))
  const extra = { 'bplus-verify.mjs': checks, 'phase-read-manifest.json': inputs }
  if (probes) extra['bplus-release.mjs'] = read(local('bplus-release.mjs'))
  if (bundle || sealedBundle) extra['bplus-bundle.mjs'] = read(local('bplus-bundle.mjs'))
  if (sealed) extra[SEALED_STAGED_NAME] = sealed.patch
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
  const [head, tail] = driver.split('\nside=frontend\n')
  assert(tail && head.endsWith('ln -s /work/interview_service interview_service'))
  const script = head.replace('export FAMS_RESEARCH_SANDBOX=',
    'mkdir "$r/work/bp"\n' + copy.join('\n') + '\nexport FAMS_RESEARCH_SANDBOX=') +
    '\nln -s /work/C/frontend/node_modules C/frontend/node_modules\n' +
    '[[ $(df -k --output=avail /tmp | tail -1) -gt 65536 ]]\n' +
    (bundle || sealedBundle ? '[[ $(df -k --output=avail /tmp | tail -1) -gt 102400 ]]\n' : '') +
    'timeout 260 node --max-old-space-size=256 /work/bp/bplus-verify.mjs\n' +
    (probes && !positionOnly ? 'timeout 15 node --max-old-space-size=128 /work/bp/bplus-release.mjs C\n' : '') +
    "'\n[[ ! -e \"$r/work/C/test.db\" ]]\n" + (probes ? businessProbes(driver) : '')
  execFileSync('/bin/bash', ['-n'], { input: script })
  const files = { ...extra, 'd47f-linkaudit.mjs': audit, 'bplus-check.sh': Buffer.from(script) }
  // Include the G1 writer's entire remaining allowance, not just today's allocation.
  const size = (...args) => Number(execFileSync('/usr/bin/du', ['-sk', ...args]).toString().split('\t')[0])
  const reserve = size('--exclude=inputs-108', path.dirname(pkg)) + 1200
  assert(size(pkg) < 1200)
  const charge = Object.values(files).reduce((n, b) => n + Math.ceil(b.length / 4096) * 4, 4)
  const peak = usedKiB(work, space) + reserve + 192 + (mode === '--verify' ? 0 : charge + parentReserveKiB)
  assert(peak < k11LimitKiB, 'G1 + diagnostic + log allowance exceeds E48 budget')
  console.log(JSON.stringify({ scope: plan.scope, changed: Object.keys(plan.overlay).length, peakKiB: peak }))
  return files
}

const [, , work, space, pkg, id, mode, option] = process.argv
const positionOnly = option === '--position'
const probes = positionOnly || option === '--probes'
const bundle = option === '--bundle'
const sealedBundle = option === '--sealed-bundle'
assert([undefined, '--probes', '--position', '--bundle', '--sealed-bundle'].includes(option), 'unknown option: ' + option)
assert.equal(process.argv.length, probes || bundle || sealedBundle ? 8 : 7)
// 三位批号只在封存模式放开（100–999，禁止前导零）；其它模式维持两位。
assert(sealedBundle ? /^(?:\d{2}|[1-9]\d{2})$/.test(id) : /^\d{2}$/.test(id), 'unexpected batch id: ' + id)
await stageTools(work, space, 'source-' + id, mode, () => prepare(work, space, pkg, mode), 'bplus-check.sh')
