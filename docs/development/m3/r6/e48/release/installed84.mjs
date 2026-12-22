// Join the accepted P23 installer to the empty-root compiler and installed probes.
// The only writable destination of the staged tool pack is the private D47f tmpfs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import { scheduledHistory } from '../regression/research/installed-history.mjs'
import { usedKiB } from './stage-k11.mjs'
import { k11LimitKiB } from './matrix.mjs'
import { read, sha } from '../integration/plan.mjs'
import { contract84, digest, digest84 } from './candidate60.mjs'
import { coreBuildTools } from './core-tools.mjs'
import { accepted84 } from './core-review.mjs'
import { compileDriver } from './detached-build.mjs'
import { detached } from './detached-deps.mjs'
import { installation84 } from './install48.mjs'
import { upgradeProbes } from './readback-install.mjs'
import { installationTools } from './source-delta.mjs'
import { parentReserveKiB, stageTools } from './stage-tools.mjs'
import { targetedInputsFromBundle } from './targeted-inputs.mjs'

const oldRunner = 'c1f2ea16188fbd2822623a0e455ec0eabfcd7843d08c8bc5e012b4930ae070c6'
const priorList = 'c03d2ad406d6c94f2ea333958d0ad17a6fc19eaf483b31ee3120c68c71b9ed09'
const helpers = ',stage-no-action.mjs,core-scope.mjs}'
const packFile = 'c84-tools.mjs'
const driver = 'detached-build.sh'
const once = (s, old, value) => {
  assert.equal(s.split(old).length, 2, old.slice(0, 65))
  return s.replace(old, () => value)
}
const check = input => execFileSync(process.execPath, ['--check', '--input-type=module'], { input })

// Keep the payload convention of source-prepare.mjs. Brotli fits without
// consuming the log reserve; validate all members again after extraction.
export function toolPack(tools) {
  const names = Object.keys(tools).sort()
  assert.deepEqual(names, ['analysis-conflict.mjs', 'assignment-build.mjs', 'core-scope.mjs',
    'installed-probes.mjs', 'scope-contract.json', 'source-assemble.mjs', 'source-kit.py',
    'stage-no-action.mjs', 'transition-readback.mjs'])
  const hashes = names.map(name => sha(tools[name]))
  const contents = names.map(name => tools[name].toString())
  const payload = brotliCompressSync(JSON.stringify(contents), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 8 },
  })
  assert.deepEqual(JSON.parse(brotliDecompressSync(payload)).map(t => sha(t)), hashes)
  const source = Buffer.from(`import assert from 'node:assert/strict'
import fs from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { createHash } from 'node:crypto'
assert.equal(process.getuid(), 0)
assert.equal(process.cwd(), '/tmp/inputs')
assert.equal(fs.statfsSync('/tmp').type, 0x01021994)
const dir = '/tmp/c84-tools'
fs.mkdirSync(dir, { mode: 0o700 })
const names = ${JSON.stringify(names)}
const hashes = ${JSON.stringify(hashes)}
const members = JSON.parse(brotliDecompressSync(Buffer.from('${payload.toString('base64')}', 'base64'), {maxOutputLength: 512 * 1024}))
assert.equal(members.length, names.length)
for (const [i, name] of names.entries()) {
  const dest = dir + '/' + name
  fs.writeFileSync(dest, members[i], { mode: 0o400, flag: 'wx' })
  assert.equal(createHash('sha256').update(fs.readFileSync(dest)).digest('hex'), hashes[i])
}
assert.deepEqual(fs.readdirSync(dir).sort(), names)
console.log('E48_C84_TOOLS', names.length)
`)
  check(source)
  return source
}

function joinedDriver(probes, deps, pack, runner) {
  const original = compileDriver(probes.shell, deps).toString()
  assert.equal(sha(original), 'a6a18f1d20e907d56c8f7cb8f1721b3c6f2d21ccdb9ed029f88ee8ca024164dc')
  const pins = read(fileURLToPath(new URL('./c60-inputs.sha256', import.meta.url)), priorList).toString()
  const keep = pins.trimEnd().split('\n').filter(s => !s.includes('/source-61/'))
  assert.equal(keep.length, 19)
  const inputs = keep.concat(sha(pack) + '  e48/plan-a-integration/source-86/' + packFile).join('\n')
  let shell = once(original, pins.trimEnd(), inputs)
  shell = once(shell, priorList, sha(inputs + '\n'))
  shell = once(shell, '# Empty-root C60 compilation and assembly, via D47f. No server or database.',
    '# Isolated C84 assembly with ephemeral installed probes only.')
  shell = once(shell, 'stage=$delta/source-61', 'node "$delta/source-86/' + packFile + '"\nstage=/tmp/c84-tools')
  shell = once(shell, 'transition-readback.mjs}', 'transition-readback.mjs' + helpers)
  const start = 'export FAMS_DAILY_REVIEW_LLM_ENABLED=false TSX_DISABLE_CACHE=1'
  assert.equal(probes.shell.split(start).length, 2)
  const tail = probes.shell.slice(probes.shell.indexOf(start))
  shell += once(tail, oldRunner, sha(runner))
  // One diagnostic after the original intact hot reads; all prior test counts stay mandatory.
  for (const key of ['tests', 'pass']) {
    shell = once(shell, '# ' + key + ' 8$', '# ' + key + ' 9$')
  }
  assert(!shell.includes('source-61') && !shell.includes('d47/final'))
  execFileSync('/bin/bash', ['-n'], { input: shell })
  return Buffer.from(shell)
}

export async function joinedTools(work) {
  const contract = await accepted84(work)
  const kit = await coreBuildTools()
  const installed = installation84({
    build: kit['assignment-build.mjs'].toString(),
    assemble: kit['source-assemble.mjs'].toString(),
    shell: kit['source-rebuild.sh'].toString(),
    contract,
  })
  const fixtures = targetedInputsFromBundle(work + '/d47/bundle')
  const probes = upgradeProbes(await installationTools(), once(installed.shell, helpers, '}'), fixtures)
  assert.equal(sha(probes.runner), oldRunner)
  const source = fixtures['r6researchSuite.ts']
  const dist = s => JSON.stringify(s.replaceAll('../src/', '../dist/'))
  const runner = once(once(probes.runner, digest, digest84), dist(source), dist(scheduledHistory(source)))
  delete kit['source-rebuild.sh']
  const pack = toolPack({
    ...kit,
    'scope-contract.json': contract84(),
    'assignment-build.mjs': installed.build,
    'source-assemble.mjs': installed.assemble,
    'installed-probes.mjs': runner,
  })
  for (const s of [installed.build, installed.assemble, runner]) check(s)
  const deps = detached()
  return {
    [driver]: joinedDriver(probes, deps['detached-deps.sh'].toString(), pack, runner),
    'd47f-linkaudit.mjs': deps['d47f-linkaudit.mjs'],
    [packFile]: pack,
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, space, mode] = process.argv
  assert.equal(process.argv.length, 5)
  const tools = await joinedTools(work)
  await stageTools(work, space, 'source-86', mode, () => {
    if (mode !== '--verify') {
      const allocated = Object.values(tools).reduce((n, b) => n + Math.ceil(b.length / 4096) * 4, 4)
      // Also reserve the G1 inputs and deliveries (P23/24 included) outside S+E.
      const projected = usedKiB(work, space) + 844 + allocated + parentReserveKiB + 192
      assert(projected < k11LimitKiB, 'S+E and G1 projected ' + projected + ' KiB; exclusive limit ' + k11LimitKiB)
    }
    return tools
  }, driver)
}
