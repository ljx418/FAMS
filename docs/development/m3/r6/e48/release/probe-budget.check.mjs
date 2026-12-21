// probe-budget.check.mjs —— 只测生成文本，不执行壳、不挂载、不启动应用。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { withProbeBudget, pinned } from './probe-budget.mjs'
import { withRuntimeLayer } from './runtime-layer.mjs'
import { installationTools } from './source-delta.mjs'
import { targetedInputs } from './targeted-inputs.mjs'
import { withProbes } from './installed-probes.mjs'

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
const count = (text, needle) => text.split(needle).length - 1
const BEGIN = /^echo E48_PROBE_BEGIN (\w+)$/

const fixtures = targetedInputs(process.env.FAMS_R6_RESTORED)
const p9 = { shell: (await installationTools())['source-rebuild.sh'].toString() }
const p12 = withRuntimeLayer(withProbes({ shell: p9.shell, fixtures }).shell)
const out = withProbeBudget(p12)

test('P12 输出摘要与变异拒绝', () => {
  assert.equal(sha(p12), pinned.p12Shell)
  assert.throws(() => withProbeBudget(), /shell 必须是字符串/)
  assert.throws(() => withProbeBudget(1), /shell 必须是字符串/)
  assert.throws(() => withProbeBudget(p12 + '\n'), /P12 输出摘要/)
  assert.throws(() => withProbeBudget(p12.replace('timeout 35 /usr/sbin/chroot', 'timeout 36 /usr/sbin/chroot')), /P12 输出摘要/)
  assert.throws(() => withProbeBudget(p12.replace('E48_PROBE_BEGIN 359', 'E48_PROBE_BEGIN 358')), /P12 输出摘要/)
  assert.throws(() => withProbeBudget(out), /P12 输出摘要/)
})

test('只改四行且只改开头的 timeout 数字', () => {
  const before = p12.split('\n')
  const after = out.split('\n')
  assert.equal(after.length, before.length)
  const changed = []
  after.forEach((line, index) => { if (line !== before[index]) changed.push(index) })
  assert.equal(changed.length, 4)
  for (const index of changed) {
    assert.match(after[index], /^timeout \d+ \/usr\/sbin\/chroot /)
    assert.equal(after[index].replace(/^timeout \d+/, ''), before[index].replace(/^timeout \d+/, ''))
  }
})

test('四例次序、75/20/20/25 与总和 140', () => {
  const after = out.split('\n')
  const seen = []
  for (let index = 0; index < after.length - 1; index += 1) {
    const begin = BEGIN.exec(after[index])
    if (!begin) continue
    const seconds = /^timeout (\d+) /.exec(after[index + 1])
    assert.ok(seconds, begin[1])
    assert.ok(after[index + 1].includes('/work/installed-probes.mjs ' + begin[1] + ' && '), begin[1])
    seen.push([begin[1], Number(seconds[1])])
  }
  assert.deepEqual(seen, [['359', 75], ['658', 20], ['458', 20], ['073', 25]])
  assert.deepEqual(seen, pinned.order.map(id => [id, pinned.budget[id]]))
  assert.equal(seen.reduce((total, item) => total + item[1], 0), 140)
  assert.equal(pinned.total, 140)
})

test('verify 35、外层 314、构建与其余命令不变', () => {
  assert.equal(count(p12, 'timeout 35 '), 5)
  assert.equal(count(out, 'timeout 35 '), 1)
  assert.ok(out.includes("timeout 35 /usr/sbin/chroot \"$r\" bash -euo pipefail -c 'cd /work && /usr/bin/node /work/installed-probes.mjs verify'"))
  assert.equal(count(out, 'timeout 314'), count(p12, 'timeout 314'))
  assert.equal(count(out, 'timeout 135'), count(p12, 'timeout 135'))
  assert.equal(count(out, 'E48_PROBE_BEGIN'), 4)
  assert.equal(count(out, 'E48_PROBE_END'), 4)
  assert.equal(count(out, 'E48_RUNTIME_LAYER'), 4)
  assert.equal(count(out, 'mount -t tmpfs'), 1)
  assert.equal(count(out, 'grep -Eq'), count(p12, 'grep -Eq'))
})

test('生成壳语法可解析（bash -n）', () => {
  const result = spawnSync('bash', ['-n'], { input: out, encoding: 'utf8' })
  assert.equal(result.status, 0, String(result.stderr))
})

test('生成壳摘要', t => {
  t.diagnostic('E48_PROBE_BUDGET_SHELL ' + sha(out))
  assert.equal(sha(out), 'a3db255b884eab74fd85529d25f69daddde9e6e9cecf380182a4834676809337')
})
