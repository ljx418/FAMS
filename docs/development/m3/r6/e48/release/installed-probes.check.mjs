// installed-probes.check.mjs —— P10 自测：生成语法、前后像错误/缺失/重复与隔离保障；
// 不执行真实隔离、不挂载、不跑业务，真实执行与验收由 L0 负责。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { withProbes, pinned } from './installed-probes.mjs'
import { installationTools, sourceTools } from './source-delta.mjs'
import { targetedInputs } from './targeted-inputs.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const fixtures = targetedInputs(process.env.FAMS_R6_RESTORED)
const original = (await sourceTools('source-48'))['source-rebuild.sh'].toString()
const inputs = await installationTools()
const shell = inputs['source-rebuild.sh'].toString()
const base = { shell, fixtures }
const out = withProbes(base)
const copy = value => structuredClone(value)
const ROOTS_CHECK = '[[ $' + '{#roots[@]} == 1 && -d $' + '{roots[0]} ]]'
const ROOT_ONE = 'root=$' + '{roots[0]}'
const tap = (id, label) => 'grep -Eq \'^# ' + label + '$\' "$r/work/C/probe-' + id + '.tap"'
const fails = (run, text) => {
  try {
    run()
  } catch (error) {
    assert.ok(String(error.message).includes(text), 'got: ' + error.message)
    return
  }
  assert.fail('未拒绝: ' + text)
}
const syntax = (command, args, text) => {
  const result = spawnSync(command, args, { input: text, encoding: 'utf8' })
  return result.status === 0 ? '' : String(result.stderr)
}

test('按原始输入重建清单，核对脚本和例序', () => {
  const real = Object.fromEntries(Object.entries(fixtures).map(([name, text]) => [name, {
    source: sha(text), loads: text.split('../src/').length - 1,
    compiled: sha(text.replaceAll('../src/', '../dist/')), dist: text.split('../dist/').length - 1,
  }]))
  assert.equal(sha(JSON.stringify(real, null, 2) + '\n'), pinned.pinsFile)
  assert.deepEqual(Object.keys(pinned.files).sort(), Object.keys(real).sort())
  for (const [name, pin] of Object.entries(real)) assert.deepEqual(pinned.files[name], pin)
  assert.equal(sha(inputs['scope-contract.json']), pinned.contractFile)
  assert.deepEqual(pinned.order.map(id => pinned.cases[id].expect), [1, 1, 1, 8])
})

test('生成结果语法可解析（node --check 与 bash -n）', () => {
  assert.equal(syntax(process.execPath, ['--input-type=module', '--check'], out.runner), '')
  assert.equal(syntax('bash', ['-n'], out.shell), '')
})

test('九件只把 ../src/ 改成 ../dist/ 且内嵌进 runner', () => {
  for (const [name, pin] of Object.entries(pinned.files)) {
    const next = fixtures[name].split('../src/').join('../dist/')
    assert.equal(sha(Buffer.from(next, 'utf8')), pin.compiled)
    assert.equal(next.includes('../src/'), false)
    assert.equal(next.split('../dist/').length - 1, pin.loads + pin.dist)
    assert.ok(out.runner.includes(JSON.stringify(next)), name)
  }
  assert.equal(out.runner.split('const FILES = ').length, 2)
})

test('runner 核环境、设备与余量并输出三槽', () => {
  for (const kept of [
    "assert.equal(process.cwd(), '/work/C/backend')",
    "assert.equal(fs.existsSync('/work/C/test.db'), false)",
    "assert.equal(fs.existsSync('/work/C/backend/src'), false)",
    "assert.equal(fs.existsSync('/work/N/backend/src'), false)",
    'assert.equal(stat.type, 0x01021994)',
    "assert.equal(dev, fs.statSync('/work/kit').dev, '设备不一致')",
    'assert.deepEqual(Object.keys(os.networkInterfaces()), [])',
    'for (const name of [plan.main, ...plan.fixtures]) {',
    "fs.writeFileSync(target, Buffer.from(FILES[name], 'utf8'), { mode: 0o400, flag: 'wx' })",
    "assert.equal(sha(contractBytes), '" + pinned.contractFile + "', 'scope-contract 摘要')",
    'actual.push({ role, ...slot })',
    'E48_PROBE_READY',
    'E48_PROBE_VERIFY',
  ]) assert.ok(out.runner.includes(kept), kept)
  assert.ok(out.runner.includes('fixtures: plan.fixtures, dev, free }'))
})

test('shell 只有原 tmpfs、私有目录 bind、runner 由 stage 复制', () => {
  const text = out.shell
  const lines = text.split('\n')
  assert.ok(text.startsWith(shell.replace('exec /usr/sbin/chroot', '/usr/sbin/chroot')))
  assert.equal(text.includes('exec /usr/sbin/chroot'), false)
  assert.equal(text.split('mount -t tmpfs').length - 1, 1)
  assert.equal(text.includes('cat >'), false)
  assert.equal(text.split('probe_setup /tmp/probe-').length - 1, 4)
  assert.deepEqual([...text.matchAll(/echo E48_PROBE_BEGIN (\w+)/g)].map(item => item[1]), [...pinned.order])
  assert.deepEqual([...text.matchAll(/probe_setup (\/tmp\/probe-\w+)/g)].map(item => item[1]),
    pinned.order.map(id => '/tmp/probe-' + id))
  for (const id of pinned.order) {
    const plan = pinned.cases[id]
    assert.ok(lines.indexOf('probe_setup /tmp/probe-' + id) < lines.indexOf('echo E48_PROBE_BEGIN ' + id))
    assert.ok(lines.indexOf(tap(id, 'fail 0')) > lines.indexOf('echo E48_PROBE_BEGIN ' + id))
    for (const label of ['fail 0', 'skipped 0', 'cancelled 0', 'todo 0', 'tests ' + plan.expect, 'pass ' + plan.expect]) {
      assert.ok(lines.includes(tap(id, label)), id + ' ' + label)
    }
    assert.ok(lines.indexOf(tap(id, 'pass ' + plan.expect)) < lines.indexOf('echo E48_PROBE_END ' + id))
  }
  for (const kept of [
    'export FAMS_DAILY_REVIEW_LLM_ENABLED=false TSX_DISABLE_CACHE=1',
    'roots=("$r"/tmp/k11-kit-??????/restored)',
    ROOTS_CHECK,
    ROOT_ONE,
    'bind "$r/work/kit/N/backend/dist" N/backend/dist',
    'ln -s /work/C/backend/node_modules "$r/work/N/backend/node_modules"',
    '[[ -f "$stage/installed-probes.mjs" ]]',
    '[[ $(sha256sum "$stage/installed-probes.mjs" | cut -c1-64) == ' + sha(Buffer.from(out.runner, 'utf8')) + ' ]]',
    '[[ ! -e "$r/work/installed-probes.mjs" ]]',
    'cp "$stage/installed-probes.mjs" "$r/work/installed-probes.mjs"',
    'mkdir "$dir"',
    'mount --bind "$dir" "$r/work/C"',
    'bind "$r/work/kit/C/backend/dist" C/backend/dist',
    'bind "$deps/node_modules" C/backend/node_modules',
    'bind "$root/C/backend/config" C/backend/config',
    'chmod 0400 "$r/work/C/backend/package.json"',
    'timeout 35 /usr/sbin/chroot "$r" bash -euo pipefail -c \'cd /work && /usr/bin/node /work/installed-probes.mjs verify\'',
  ]) assert.ok(text.includes(kept), kept)
  assert.equal(text.includes('mkdir -p "$dir"'), false)
  assert.equal(text.split('/usr/sbin/chroot "$r" bash -euo pipefail -c').length - 1, 6)
})

test('变异反例：前后像错误、缺失、重复、锚点与 tmpfs', () => {
  fails(() => withProbes(), '输入必须是对象')
  fails(() => withProbes({ ...base, shell: 1 }), 'shell 必须是字符串')
  fails(() => withProbes({ ...base, fixtures: null }), 'fixtures 必须是对象')

  const edited = copy(fixtures)
  edited['r6positionDb.ts'] += '\n'
  fails(() => withProbes({ ...base, fixtures: edited }), '夹具前像: r6positionDb.ts')
  const loads = copy(fixtures)
  loads['r4volFixture.ts'] = loads['r4volFixture.ts'].replace('../src/', '../dist/')
  fails(() => withProbes({ ...base, fixtures: loads }), '夹具前像: r4volFixture.ts')
  const missing = copy(fixtures)
  delete missing['r6researchSuite.ts']
  fails(() => withProbes({ ...base, fixtures: missing }), '夹具名称不符')
  fails(() => withProbes({ ...base, fixtures: { ...copy(fixtures), 'extra.ts': 'x' } }), '夹具名称不符')
  const swapped = copy(fixtures)
  swapped['r6positionDb.ts'] = swapped['r4volFixture.ts']
  fails(() => withProbes({ ...base, fixtures: swapped }), '夹具前像: r6positionDb.ts')

  fails(() => withProbes({ ...base, shell: shell + shell }), '锚点')
  fails(() => withProbes({ ...base, shell: shell.replace('exec /usr/sbin/chroot', '/usr/sbin/chroot') }), '锚点: chroot')
  fails(() => withProbes({ ...base, shell: shell.replace('mount -t tmpfs -o size=256m tmpfs /tmp', 'mount -t tmpfs -o size=256m tmpfs /tmp\nmount -t tmpfs -o size=256m tmpfs /tmp') }), '锚点: mount -t tmpfs')
  fails(() => withProbes({ ...base, shell: shell.replace('mount -t tmpfs -o size=256m tmpfs /tmp', 'mount -t tmpfs -o size=256m tmpfs /tmp\nmount -t tmpfs -o size=64m tmpfs /tmp/extra') }), '原 tmpfs 数量异常')
  fails(() => withProbes({ ...base, shell: original }), 'shell 不是 P9 生成结果')
  fails(() => withProbes({ ...base, shell: shell.slice(0, -2) + '\'\necho \'x\'\n' }), 'chroot 体内出现单引号')
})
