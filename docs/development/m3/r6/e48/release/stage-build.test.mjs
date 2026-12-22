// P19 离线单测：只对文本做断言，不启动任何变换后代码。
import assert from 'node:assert/strict'
import { sha } from '../integration/plan.mjs'
import { readbackTools } from './readback-build.mjs'
import test from 'node:test'
import {
  BUILD_BEFORE, NO_ACTION_AFTER, NO_ACTION_BEFORE, SHELL_BEFORE, buildAnchors, buildInserts,
  shellAnchor, shellReplacement, stageBuildTools, withStageBuild, withStageShell,
} from './stage-build.mjs'

const countOf = (text, needle) => text.split(needle).length - 1

const base = await readbackTools({ typed: true })
const build = base['assignment-build.mjs'].toString()
const shell = base['source-rebuild.sh'].toString()

test('两件输入即钉住前像，变换是纯插入且锚点原样保留', () => {
  assert.equal(sha(build), BUILD_BEFORE)
  assert.equal(sha(shell), SHELL_BEFORE)
  const out = withStageBuild(build)
  assert.notEqual(out, build)
  let stripped = out
  for (const add of buildInserts) {
    assert.equal(countOf(out, add), 1)
    stripped = stripped.replace(add, '')
  }
  assert.equal(stripped, build)
  for (const anchor of buildAnchors) assert.equal(countOf(out, anchor), 1)
  const shellOut = withStageShell(shell)
  assert.equal(shellOut.replace(shellReplacement, shellAnchor), shell)
})

test('异源与二次变换都被拒绝', () => {
  for (const foreign of ['', 'not a pinned source', build + '\n', shell]) {
    assert.throws(() => withStageBuild(foreign), /expected the pinned assignment-build source/)
  }
  assert.throws(() => withStageBuild(withStageBuild(build)), /expected the pinned assignment-build source/)
  for (const foreign of ['', 'not a pinned shell', shell + '\n', build]) {
    assert.throws(() => withStageShell(foreign), /expected the pinned source-rebuild shell/)
  }
  assert.throws(() => withStageShell(withStageShell(shell)), /expected the pinned source-rebuild shell/)
})

test('限定修改：只登记 P18 一件源码，并钉住读盘前像与内存后像', () => {
  const out = withStageBuild(build)
  assert.equal(countOf(out, "import * as noAction from './stage-no-action.mjs'"), 1)
  assert.equal(countOf(out, 'noAction.patchSource('), 1)
  assert.equal(countOf(out, 'publication.set(path.resolve(noActionTarget), noActionPatched)'), 1)
  assert.equal(countOf(out, "const noActionTarget = 'C/backend/src/platform/account-context/ppStageEvidence.ts'"), 1)
  assert.ok(out.includes('assert.equal(pins[noActionTarget].sha256, noActionBefore)'))
  assert.ok(out.includes('assert.equal(sha(noActionOriginal), noActionBefore)'))
  assert.ok(out.includes("assert.equal(sha(Buffer.from(noActionPatched, 'utf8')), noActionAfter)"))
  assert.ok(out.includes('assert.equal(sha(read(noActionTarget)), noActionBefore)'))
  assert.ok(out.includes('assert.equal(read(noActionTarget).equals(noActionOriginal), true)'))
  assert.ok(out.includes(NO_ACTION_BEFORE) && out.includes(NO_ACTION_AFTER))
  // 不得登记其它源码或改写既有三条 revised 记录
  assert.equal(countOf(out, 'publication.set('), countOf(build, 'publication.set(') + 1)
  assert.ok(out.includes('const revised = {"r4PositionProjection"'))
})

test('防扩大：只放行三件产物，声明正文不放行，计数与输出协议不变', () => {
  const out = withStageBuild(build)
  assert.ok(out.includes("for (const ext of ['.js', '.js.map', '.d.ts.map']) allowed.add(noActionStem + ext)"))
  assert.ok(!out.includes("['.js', '.js.map', '.d.ts', '.d.ts.map']) allowed.add(noActionStem + ext)"))
  assert.ok(out.includes("assert(!added.some(row => row.name === noActionStem + '.d.ts'), noActionStem + '.d.ts')"))
  assert.ok(out.includes("for (const ext of ['.js', '.js.map', '.d.ts.map'])"))
  // 计数关系与输出协议逐字保留
  for (const needle of [
    'assert.equal(outputs.size, 1704)',
    'assert.equal(unchanged + added.length, 1699)',
    'assert.equal(unchanged + added.length + changed.length, outputs.size)',
    "console.log('E48_CHANGED_FILES '",
    "console.log('E48_READBACK_EMIT '",
    "console.log('E48_ASSIGNMENT_BUILD '",
    'const expectedChanges = {',
  ]) assert.equal(countOf(out, needle), countOf(build, needle), needle)
  // 不得新增其它 import 或触碰编译、依赖、权限
  assert.equal(countOf(out, 'import * as '), countOf(build, 'import * as ') + 1)
  assert.equal(countOf(out, 'req.resolve('), countOf(build, 'req.resolve('))
  const shellOut = withStageShell(shell)
  assert.equal(countOf(shellOut, 'stage-no-action.mjs'), 1)
  assert.equal(shellOut.split('\n').length, shell.split('\n').length)
  const changed = shellOut.split('\n').filter((line, index) => line !== shell.split('\n')[index])
  assert.equal(changed.length, 1)
  for (const needle of ['mount ', 'chmod', 'unshare', 'timeout ', 'node --max-old-space-size']) {
    assert.equal(countOf(shellOut, needle), countOf(shell, needle), needle)
  }
})

test('82 keeps all other C60 tools byte-identical and verifies the P18 module', async () => {
  const tools = await stageBuildTools()
  assert.deepEqual(Object.keys(tools).sort(), [...Object.keys(base), 'stage-no-action.mjs'].sort())
  for (const [name, original] of Object.entries(base)) {
    if (name !== 'assignment-build.mjs' && name !== 'source-rebuild.sh') assert.deepEqual(tools[name], original)
  }
  assert.equal(sha(tools['stage-no-action.mjs']), 'e6a4f344bcb28bf6a34661e8212fd62505804e81a6fe4992bc0401b660c67369')
})
