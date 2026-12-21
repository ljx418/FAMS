// runtime-layer.check.mjs —— P12 自测：只测生成文本，不执行壳、不挂载、不跑业务。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { withRuntimeLayer, pinned, layer } from './runtime-layer.mjs'
import { installationTools } from './source-delta.mjs'
import { targetedInputs } from './targeted-inputs.mjs'
import { withProbes, pinned as p10 } from './installed-probes.mjs'

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
const count = (text, needle) => text.split(needle).length - 1
const list = text => text.split('\n')

const fixtures = targetedInputs(process.env.FAMS_R6_RESTORED)
const p9 = { shell: (await installationTools())['source-rebuild.sh'].toString() }
const original = withProbes({ shell: p9.shell, fixtures }).shell
const out = withRuntimeLayer(original)

test('P10 原 shell 全摘要：重建一致，错误壳一律拒绝', () => {
  assert.equal(sha(original), pinned.p10Shell)
  assert.throws(() => withRuntimeLayer(), /shell 必须是字符串/)
  assert.throws(() => withRuntimeLayer(1), /shell 必须是字符串/)
  assert.throws(() => withRuntimeLayer(p9.shell), /P10 原 shell 摘要/)
  assert.throws(() => withRuntimeLayer(original + '\n'), /P10 原 shell 摘要/)
  assert.throws(() => withRuntimeLayer(original.replace('probe_setup() {', 'probe_setup(){')), /P10 原 shell 摘要/)
  assert.throws(() => withRuntimeLayer(out), /P10 原 shell 摘要/)
})

test('原控制、runner、timeout 与计数一行不改，不新增 tmpfs', () => {
  const before = list(original)
  const after = list(out)
  let cursor = 0
  for (const line of before) {
    const at = after.indexOf(line, cursor)
    assert.ok(at >= cursor, '原行缺失或乱序')
    cursor = at + 1
  }
  assert.equal(after.length, before.length + layer.head.length + layer.case.length + pinned.order.length)
  assert.equal(count(out, 'mount -t tmpfs'), 1)
  assert.equal(count(out, 'timeout 35'), count(original, 'timeout 35'))
  assert.equal(count(out, 'E48_PROBE_BEGIN'), 4)
  assert.equal(count(out, 'E48_PROBE_END'), 4)
  assert.equal(count(out, '.ps1'), count(original, '.ps1'))
  for (const kept of [
    'cp "$stage/installed-probes.mjs" "$r/work/installed-probes.mjs"',
    '  mkdir "$dir"',
    '  mount --bind "$dir" "$r/work/C"',
    '  bind "$r/work/kit/C/backend/dist" C/backend/dist',
    '  bind "$deps/node_modules" C/backend/node_modules',
    '  bind "$root/C/backend/config" C/backend/config',
    'echo E48_PROBE_VERIFY_BEGIN',
    'echo E48_PROBE_VERIFY_END',
  ]) assert.ok(out.includes(kept), kept)
  for (const id of pinned.order) {
    const expect = p10.cases[id].expect
    for (const label of ['fail 0', 'skipped 0', 'cancelled 0', 'todo 0', 'tests ' + expect, 'pass ' + expect]) {
      assert.ok(out.includes('grep -Eq \'^# ' + label + '$\' "$r/work/C/probe-' + id + '.tap"'), id + ' ' + label)
    }
  }
})

test('原件路径、九件复制与逐件对原件校验', () => {
  for (const kept of [
    'shared_names=(' + pinned.shared.join(' ') + ')',
    'src="$root/C/scripts/$name"',
    'src="$r/work/kit/$role/scripts/fams-task-recovery-lifecycle.mjs"',
    'src="$root/build/preimage/scripts/mainline-publication-safety.mjs"',
    'src="$root/C/scripts/mainline-publication-safety.mjs"',
    '[[ -f "$src" && ! -L "$src" ]]',
    'cp "$src" "$dir/$name"',
    '[[ "$(sha256sum "$dir/$name" | cut -c1-64)" == "$(sha256sum "$src" | cut -c1-64)" ]]',
    'mkdir /tmp/role-N',
    'mkdir /tmp/role-C',
    'role_layer N ' + pinned.lifecycleN + ' ' + pinned.mainlineN,
    'role_layer C ' + pinned.lifecycleC + ' ' + pinned.mainlineC,
  ]) assert.ok(out.includes(kept), kept)
  assert.equal(out.includes('mkdir -p /tmp/role-'), false)
  assert.equal(count(out, '[[ -f "$src" && ! -L "$src" ]]'), 3)
  for (const name of pinned.roleNames) assert.ok(out.includes(name), name)
})

test('四例挂载次序与 E48_RUNTIME_LAYER 标签', () => {
  const after = list(out)
  const open = after.indexOf('probe_setup() {')
  const nBind = after.indexOf('bind /tmp/role-N N/scripts')
  const cBind = after.indexOf('  bind /tmp/role-C C/scripts')
  assert.ok(nBind >= 0 && nBind < open, 'N scripts 应只挂一次且在 probe_setup 之前')
  assert.ok(cBind > open && cBind < after.indexOf('probe_setup /tmp/probe-359'), 'C scripts 应在 probe_setup 体内')
  assert.equal(count(out, 'bind /tmp/role-N N/scripts'), 1)
  assert.equal(count(out, '  bind /tmp/role-C C/scripts'), 1)
  assert.deepEqual([...out.matchAll(/echo E48_RUNTIME_LAYER (\w+)/g)].map(item => item[1]), [...pinned.order])
  for (const id of pinned.order) {
    const setup = after.indexOf('probe_setup /tmp/probe-' + id)
    const tag = after.indexOf('echo E48_RUNTIME_LAYER ' + id)
    const begin = after.indexOf('echo E48_PROBE_BEGIN ' + id)
    const end = after.indexOf('echo E48_PROBE_END ' + id)
    assert.ok(setup < tag && tag < begin && begin < end, id)
  }
})

test('三处关键摘要、prisma 与可见路径核对', () => {
  for (const kept of [
    '== ' + pinned.environment + ' ]]',
    '== "$lifecycle" ]]',
    '== "$mainline" ]]',
    'bind "$root/C/backend/config" N/backend/config',
    'bind "$root/C/backend/prisma" N/backend/prisma',
    '  bind "$root/C/backend/prisma" C/backend/prisma',
    'role_visible "$r/work/N/scripts"',
    '  role_visible "$r/work/C/scripts"',
    '[[ ! -e "$r/work/N/scripts" ]]',
    '[[ ! -e "$r/work/N/backend/config" ]]',
    '[[ ! -e "$r/work/N/backend/prisma" ]]',
    '  [[ ! -e "$r/work/C/scripts" ]]',
    '  [[ ! -e "$r/work/C/backend/prisma" ]]',
  ]) assert.ok(out.includes(kept), kept)
  assert.equal(count(out, pinned.environment), 1)
  for (const digest of [pinned.lifecycleN, pinned.lifecycleC, pinned.mainlineN, pinned.mainlineC]) {
    assert.equal(count(out, digest), 1, digest)
  }
  assert.equal(count(out, pinned.prisma), 2)
  assert.equal(count(out, 'mount --bind /tmp/role-'), 0)
})

test('生成壳语法可解析（bash -n）', () => {
  const result = spawnSync('bash', ['-n'], { input: out, encoding: 'utf8' })
  assert.equal(result.status, 0, String(result.stderr))
})
