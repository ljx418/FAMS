import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const sha = data => createHash('sha256').update(data).digest('hex')
export const layers = {
  N: '396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c',
  C: 'fdea0bf30f0343cd6063f6d58584562ec59a2c22551561fa9e35511ea7afc0a5',
  R: 'deeb4bb4b7afef2fe3c41ebe98e0a135010c7c7b0c00c23bbf72f3ba85e57e7b',
  config: 'bb0aadc06f635a15e19f27091d28d5441f86886246d72df448ade615e49dc6ab',
  none: 'baa23014e17df7fed7c977de40e3d28ce0b5c5d2a8dc227874fa0206c0520e96',
  control: '5c3a5e8f4314cdb6fccf0493ec2c811a34212c9771fd68984a9f38519a015b4f',
  uiN: '0186cb0d2cf38d422b253e7d0b484df653480e837dce6458c4bbb717ff9a0acc',
  uiC: '6091b67925781843f0b3d010dbe8353340fac26f60a1f3f0136d39fd62170c28',
  ledger: '5ab7a8626d00b48efdef452c680747ae9b475706243f354a508353430f8ddb73',
}
const controlRoot = 'ui47e/control-dist'

function verified(file, digest) {
  assert.equal(fs.realpathSync(file), file)
  assert(fs.lstatSync(file).isFile())
  const value = fs.readFileSync(file)
  assert.equal(sha(value), digest, path.basename(file))
  return value
}

export function plan(work, space) {
  for (const dir of [work, space, work + '/e48', space + '/ui48']) {
    assert.equal(fs.realpathSync(dir), dir)
    assert.match(dir, /^\/[a-zA-Z0-9._/-]+$/)
  }
  assert.equal(path.dirname(space), work)
  const host = work + '/e48/plan-a-host-codex'
  const root = work + '/e48/plan-a-integration'
  const runner = root + '/runner-02'
  const heavy = space + '/ui47f/tools/d47f-heavy.sh'
  const tools = host + '/tools'
  const manifest = fs.readdirSync(tools).sort().map(name => {
    const file = tools + '/' + name
    assert.equal(fs.realpathSync(file), file)
    assert(fs.lstatSync(file).isFile())
    return sha(fs.readFileSync(file)) + '  ' + name + '\n'
  }).join('')
  assert.equal(sha(manifest), '6f6df98da85870b30e791409036496f01bdec444d1d5208c119ceb305d0b5771')
  verified(heavy, '0b2990248f8c2841334857832d5228a3a551fbf1f295c51607832050acedaf77')
  verified(space + '/ui47f/tools/d47f-peak.sh', '31805aa5cceebd80963379c5f8194cefea24b39e6943db2dada979c2f13709fc')
  verified(space + '/ui47e/tools/d47e-layer.mjs', '1807a12c75ec12f1fee768f6976cdee001e693235abc9d986b346071cf5fb92c')
  verified(space + '/' + controlRoot + '/files.txt', '2ae6514688d8ff00d3f849b53301547d95288968d5db9bdc061b411fbc12a12f')
  verified(work + '/d47/release-tools/increment/files.txt', '3db8706a483c5d52a39670966b84ff6614a2cd8921cd85b9da9a203e96b8c740')
  verified(work + '/d47/final/C/backend/prisma/schema.prisma', '00cda8317398815efb1cd70350ce6fda989192f4454ace34cf779e20af97c164')
  verified(host + '/host-v1/files.txt', 'e2c512980cd08d7059c2c999585ec0388d7bf8ba5f14b763215d5dc6a75d20a0')
  verified(runner + '/entry.sh', 'c5cbf09e7bb062833370ccc5f88dfadabdcda0393117719d208256be051fc26f')
  verified(runner + '/r6journeyResearch.test.ts', 'eaa57ad9ccb2f9d388e0dfc7ad7429eb42eadea0591b07131c9d15a4f3e01b60')
  verified(runner + '/wall-clock.ts', '4b604e818ed8dce6c1b1c3510e16393b189bea10f4419f262b58b90123c54bfe')
  verified(runner + '/rows.json', layers.ledger)
  const config = JSON.parse(verified(tools + '/e48-reg-config.json',
    'f8ab174b9bc41cc70648523d1d4d838648211d92217402e73e9e923000f2bbdf'))
  const prior = JSON.parse(verified(space + '/engineering-inputs/L0-E48-A-REGRESSION-REVIEW-20261220.json',
    'bdd3e48206f88008b014ebd6021aae7e30128c7edcdd4e97be738f24cf403c08')).original.findings
  assert.equal(prior.length, 108)

  // The old review specifies test identities and case counts, never today's verdict.
  const rows = []
  for (const [suite, spec] of Object.entries(config.suites)) {
    for (const test of spec.tests) {
      const num = String(rows.length + 1).padStart(3, '0')
      const flags = (spec.modes?.[test] ?? spec.mode).split(' ')
      const decision = spec.decisionTests?.includes(test) ?? false
      if (decision) flags.push('--decision')
      const variant = ['none', 'control'].includes(spec.patch) ? spec.patch : null
      if (variant) flags.push('--variant', variant)
      const cls = variant ?? (flags.includes('--rollback') ? 'rollback'
        : flags.includes('--lifecycle') ? 'life' : flags.includes('--source-check') ? 'src-only' : 'primary')
      const ref = prior[rows.length]
      assert.deepEqual([num, test, cls], [ref.num, ref.test, ref.cls])
      assert(Number.isSafeInteger(ref.tap) && ref.tap > 0)
      rows.push({ num, suite, test, cls, expected: ref.tap, flags, decision, variant })
    }
  }
  assert.equal(rows.length, prior.length)
  const variables = {
    D47: work + '/d47/final', INC: work + '/d47/release-tools/increment',
    TOOLS: tools, D47E: space + '/ui47e/tools', ASM: work + '/d47/verification/assembled',
    G5: host + '/host-v1', G5_DIGEST: layers.C, G5_FILES: 2042, G5_BYTES: 24950865,
    EXP_N: layers.N, EXP_C: layers.C, EXP_R: layers.R, EXP_CFG: layers.config,
    G6: runner, STAGE: root + '/stage-01',
  }
  return { work, space, root, heavy, runner, variables, rows }
}

function one(lines, prefix) {
  const values = lines.filter(s => s.startsWith(prefix))
  assert.equal(values.length, 1, 'missing or duplicated: ' + prefix)
  return values[0].slice(prefix.length)
}
const count = (lines, prefix) => {
  const value = one(lines, prefix)
  assert.match(value, /^\d+$/)
  return Number(value)
}

// A broken fence or an unknown exit is not an ordinary assertion failure.
export function inspect(row, bytes, unit, exit, peak) {
  const lines = bytes.toString('utf8').split(/\r?\n/)
  const probe = JSON.parse('{"phase":"e48-cgroup-probe",' + one(lines, '{"phase":"e48-cgroup-probe",'))
  assert.equal(probe.available, true)
  assert(probe.cgroup.endsWith('/' + unit + '.service'))
  assert.equal(probe.memoryMaxBytes, 4294967296)
  assert(peak >= probe.memoryPeakBytes && probe.memoryPeakBytes > 0 && peak <= probe.memoryMaxBytes)
  for (const key of ['swapPeakBytes', 'swapMaxBytes', 'swapCurrentBytes']) assert.equal(probe[key], 0)
  for (const key of ['high', 'max', 'oom', 'oom_kill', 'oom_group_kill']) assert.equal(probe.memoryEvents[key], 0)
  assert.equal(count(lines, 'C_UNIT_MEMORY_PEAK_BYTES='), peak)
  assert(!lines.some(s => /ABORT_|REFUSE:|No space left on device|SQLITE_FULL|ENOSPC|out of memory/i.test(s)))
  const { num, test, cls, variant, decision, expected } = row
  const rollback = Number(cls === 'rollback')
  const source = Number(cls === 'src-only')
  const life = Number(cls === 'life')
  const iso = one(lines, 'D47E_ISOLATION_VERIFIED ')
  assert(iso.endsWith(' candidate=1 rollback=' + rollback + ' decision=' + Number(decision) +
    ' source=' + source + ' lifecycle=' + life + ' compile=none variant=' + (variant ?? 'none')))
  assert.equal(one(lines, 'E48_G6_LEDGER_INSTALLED '), layers.ledger)
  for (const leg of ['N', 'C', 'R']) {
    const prefix = '{"dir":"/tmp/root/work/' + leg + '/frontend/dist",'
    const ui = JSON.parse(prefix + one(lines, prefix))
    assert.equal(ui.digest, leg === 'C' ? layers.uiC : layers.uiN)
    assert.equal(ui.ok, true)
  }
  assert.equal(count(lines, 'D47E_PATCH_VERIFIED g5-src count='), 3)
  if (!source) {
    assert.equal(count(lines, 'D47E_PATCH_VERIFIED g5-dist count='), 14)
    assert(lines.includes('D47E_CANDIDATE_MOUNTED'))
  }
  if (variant) {
    assert.equal(count(lines, 'D47E_PATCH_VERIFIED variant-src-original count='), 1)
    assert.equal(count(lines, 'D47E_PATCH_VERIFIED variant-' + variant + ' count='), 4)
  }
  if (rollback) assert(lines.includes('D47E_ROLLBACK_MOUNTED'))
  if (life) assert(lines.includes('D47E_LIFECYCLE_MOUNTED'))
  if (!life && !source) {
    const actual = JSON.parse(one(lines, 'D47E_LAYERS '))
    assert.equal(actual.rollback, rollback)
    assert.equal(actual.n.digest, rollback ? layers.R : layers.N)
    assert.equal(actual.config.digest, layers.config)
    assert.equal(actual.c.digest, layers[variant ?? 'C'])
    assert.equal(actual.frozenDigest, actual.c.digest)
  }
  const counts = Object.fromEntries(['tests', 'pass', 'fail', 'skipped', 'todo', 'cancelled']
    .map(name => [name, count(lines, '# ' + name + ' ')]))
  const ok = exit === 0 && counts.tests === expected && counts.pass === expected &&
    counts.fail + counts.skipped + counts.todo + counts.cancelled === 0 &&
    !lines.some(line => /^\s*(not ok |Bail out!)/.test(line))
  return { num, test, cls, expected, ...counts, exit, peak, raw: sha(bytes), ok }
}

function run(spec, dir, row) {
  const { work, space, variables, heavy, runner } = spec
  const env = { PATH: '/usr/bin:/bin', D47F_WORKDIR: work, D47F_LOGDIR: dir }
  for (const name of ['HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) {
    assert(process.env[name])
    env[name] = process.env[name]
  }
  const options = { cwd: work, env, encoding: 'utf8', maxBuffer: 4194304 }
  const kib = execFileSync('du', ['-sk', space + '/ui48', work + '/e48'], options)
    .trim().split('\n').reduce((sum, s) => sum + parseInt(s, 10), 0)
  assert(kib < 125000, 'insufficient reserve')
  const vars = { ...variables }
  if (row.variant) vars.EXP_C_VARIANT = layers[row.variant]
  if (row.variant === 'control') vars.VARIANT_DIR = space + '/' + controlRoot
  const args = [heavy, 'e48-g6-' + row.num, 'env',
    ...Object.entries(vars).map(([k, v]) => 'E48_' + k + '=' + v),
    'bash', runner + '/entry.sh', ...row.flags, '--', 'node', '--import', 'tsx', '--test', 'tests/' + row.test]
  const result = spawnSync('bash', args, options)
  if (result.error) throw result.error
  const output = result.stdout + result.stderr
  const summary = output.match(/^UNIT=(fams-d47f-e48-g6-\d{3}-\d{8}T\d{6}Z-\d+) rc=(\d+) result=(\S+) mainTerm=code=exited\/status=(\d+) peak=(\d+) unitSwapPeak=0B /m)
  assert(summary, 'unit receipt missing for ' + row.num)
  const [, unit, rc, status, code, peak] = summary
  assert(unit.startsWith('fams-d47f-e48-g6-' + row.num + '-'))
  assert.equal(Number(rc), result.status)
  assert.equal(Number(code), result.status)
  assert([0, 1].includes(result.status) && status === (result.status === 0 ? 'success' : 'exit-code'))
  const state = execFileSync('systemctl', ['--user', 'show', unit + '.service',
    '-p', 'MainPID', '-p', 'LoadState', '-p', 'ActiveState', '-p', 'ControlGroup'], options)
  assert.match(state, /^MainPID=0$/m)
  assert.match(state, /^ControlGroup=$/m)
  assert.match(state, /^ActiveState=inactive$/m)
  execFileSync('flock', ['-n', '.serial', '/usr/bin/true'], options)
  const bytes = fs.readFileSync(dir + '/' + unit + '.log.pipe')
  const receipt = inspect(row, bytes, unit, result.status, Number(peak))
  fs.writeFileSync(dir + '/' + row.num + '.json', JSON.stringify({ receipt, unit, state, kib }) + '\n',
    { flag: 'wx', mode: 0o600 })
  return receipt
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, action, batch] = process.argv
  const spec = plan(work, space)
  const id = sha(JSON.stringify({ layers, rows: spec.rows }))
  console.log('plan', spec.rows.length, id)
  if (action === 'run') {
    assert.match(batch, /^matrix-\d{2}$/)
    const dir = spec.root + '/' + batch
    fs.mkdirSync(dir, { mode: 0o700 })
    const results = []
    for (const row of spec.rows) {
      const result = run(spec, dir, row)
      results.push(result)
      console.log(row.num, result.ok ? 'OK' : 'FAIL', result.pass + '/' + result.expected)
    }
    const ok = results.every(row => row.ok)
    fs.writeFileSync(dir + '/result.json', JSON.stringify({ id, layers, results, ok }) + '\n', { flag: 'wx' })
    if (!ok) process.exitCode = 1
  } else assert.equal(action, 'plan')
}
