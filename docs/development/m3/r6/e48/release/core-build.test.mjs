// P21 定向返修：两个函数都是先核锚点、后核全文摘要，拒绝原因必须按情形区分。
// 空文本与无关文本缺锚点，报 anchor must occur exactly once；锚点齐全但全文不同才报摘要。
// 只对文本与字节做断言，绝不执行变换后的代码。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { stageBuildTools } from './stage-build.mjs'
import test from 'node:test'
import {
  BUILD_BEFORE, CORE_SCOPE_AFTER, CORE_SCOPE_BEFORE, SHELL_BEFORE,
  buildAnchors, buildInserts, shellAnchor, shellReplacement, withCoreBuild, withCoreShell,
} from './core-build.mjs'

const sha = (value) => createHash('sha256').update(value).digest('hex')
const countOf = (text, needle) => text.split(needle).length - 1
const BUILD_DIGEST = 'expected the pinned C82 assignment-build source'
const SHELL_DIGEST = 'expected the pinned C82 source-rebuild shell'
// 精确到具体锚点与具体消息，不放宽匹配。
const anchorReason = (key) => (error) => typeof error.message === 'string'
  && error.message.startsWith('anchor must occur exactly once: ' + key.slice(0, 48))
// Node can append a platform-dependent actual/expected diff to the first line.
const digestReason = (expected, original, supplied) => (error) =>
  error.code === 'ERR_ASSERTION' && error.operator === 'strictEqual'
  && error.message.split('\n', 1)[0] === expected
  && error.expected === original && error.actual === sha(supplied)

export function registerTests(buildBuffer, shellBuffer) {
  assert.ok(Buffer.isBuffer(buildBuffer) && Buffer.isBuffer(shellBuffer), 'registerTests takes two Buffers')
  const build = buildBuffer.toString('utf8')
  const shell = shellBuffer.toString('utf8')
  const buildOut = withCoreBuild(build)
  const shellOut = withCoreShell(shell)

  test('输入即钉住原件，反向移除插入复原原字节', () => {
    assert.equal(sha(build), BUILD_BEFORE)
    assert.equal(sha(shell), SHELL_BEFORE)
    assert.notEqual(buildOut, build)
    let stripped = buildOut
    for (const add of buildInserts) {
      assert.equal(countOf(buildOut, add), 1)
      stripped = stripped.replace(add, () => '')
    }
    assert.ok(Buffer.from(stripped, 'utf8').equals(buildBuffer))
    for (const anchor of buildAnchors) assert.equal(countOf(buildOut, anchor), 1)
    const restored = shellOut.replace(shellReplacement, () => shellAnchor)
    assert.ok(Buffer.from(restored, 'utf8').equals(shellBuffer))
  })

  test('原检查、协议与 P18 原块逐字保留', () => {
    for (const needle of [
      'assert.equal(outputs.size, 1704)',
      'assert.equal(unchanged + added.length, 1699)',
      'assert.equal(unchanged + added.length + changed.length, outputs.size)',
      "console.log('E48_CHANGED_FILES '",
      "console.log('E48_READBACK_EMIT '",
      "console.log('E48_ASSIGNMENT_BUILD '",
      'const expectedChanges = {',
      'req.resolve(',
    ]) assert.equal(countOf(buildOut, needle), countOf(build, needle), needle)
    assert.equal(countOf(buildOut, 'import * as '), countOf(build, 'import * as ') + 1)
    assert.equal(countOf(buildOut, 'publication.set('), countOf(build, 'publication.set(') + 1)
    assert.equal(countOf(buildOut, 'noAction'), countOf(build, 'noAction'))
    assert.ok(buildOut.includes("const noActionTarget = 'C/backend/src/platform/account-context/ppStageEvidence.ts'"))
  })

  test('拒绝原因按情形区分：无锚点、重复锚点、保留锚点但全文异源、二次变换', () => {
    // withCoreBuild：缺件与重复报具体锚点；锚点齐全但全文不同才报摘要。
    const buildMissing = build.replace(buildAnchors[0], () => '')
    assert.throws(() => withCoreBuild(buildMissing), anchorReason(buildAnchors[0]))
    for (const value of ['', 'not a pinned source', shell]) {
      assert.throws(() => withCoreBuild(value), anchorReason(buildAnchors[0]))
    }
    assert.throws(() => withCoreBuild(build + '\n' + buildAnchors[1]), anchorReason(buildAnchors[1]))
    for (const value of [build + '\n', build.replace('kept as they were', () => 'kept as they are')]) {
      assert.notEqual(value, build)
      assert.ok(buildAnchors.every((anchor) => countOf(value, anchor) === 1))
      assert.throws(() => withCoreBuild(value), digestReason(BUILD_DIGEST, BUILD_BEFORE, value))
    }
    assert.ok(buildAnchors.every((anchor) => countOf(buildOut, anchor) === 1))
    assert.throws(() => withCoreBuild(buildOut), digestReason(BUILD_DIGEST, BUILD_BEFORE, buildOut))

    // withCoreShell：同序；二次变换因 cp 锚点已被替换而报锚点，不是摘要。
    const shellMissing = shell.replace(shellAnchor, () => '')
    assert.throws(() => withCoreShell(shellMissing), anchorReason(shellAnchor))
    for (const value of ['', 'not a pinned shell', build]) {
      assert.throws(() => withCoreShell(value), anchorReason(shellAnchor))
    }
    assert.throws(() => withCoreShell(shell + '\n' + shellAnchor), anchorReason(shellAnchor))
    for (const value of [shell + '\n', shell.replace('set -euo pipefail', () => 'set -euo pipefail ')]) {
      assert.notEqual(value, shell)
      assert.equal(countOf(value, shellAnchor), 1)
      assert.throws(() => withCoreShell(value), digestReason(SHELL_DIGEST, SHELL_BEFORE, value))
    }
    assert.equal(countOf(shellOut, shellAnchor), 0)
    assert.throws(() => withCoreShell(shellOut), anchorReason(shellAnchor))
  })

  test('严格产物范围：只放行三件，声明正文不放行，三件都必须实际变化', () => {
    assert.equal(countOf(buildOut, "import * as coreScope from './core-scope.mjs'"), 1)
    assert.equal(countOf(buildOut, 'coreScope.patchSource('), 1)
    assert.equal(countOf(buildOut, 'publication.set(path.resolve(coreScopeTarget), coreScopePatched)'), 1)
    assert.equal(countOf(buildOut, "const coreScopeTarget = 'C/backend/src/platform/account-context/planCoordination.ts'"), 1)
    assert.ok(buildOut.includes('assert.equal(sha(coreScopeOriginal), coreScopeBefore)'))
    assert.ok(buildOut.includes('assert.equal(pins[coreScopeTarget].sha256, coreScopeBefore)'))
    assert.ok(buildOut.includes("assert.equal(sha(Buffer.from(coreScopePatched, 'utf8')), coreScopeAfter)"))
    assert.ok(buildOut.includes('assert.equal(sha(read(coreScopeTarget)), coreScopeBefore)'))
    assert.ok(buildOut.includes('assert.equal(read(coreScopeTarget).equals(coreScopeOriginal), true)'))
    assert.ok(buildOut.includes(CORE_SCOPE_BEFORE) && buildOut.includes(CORE_SCOPE_AFTER))
    assert.ok(buildOut.includes("for (const ext of ['.js', '.js.map', '.d.ts.map']) allowed.add(coreScopeStem + ext)"))
    assert.ok(!buildOut.includes("['.js', '.js.map', '.d.ts', '.d.ts.map']) allowed.add(coreScopeStem + ext)"))
    assert.ok(buildOut.includes("for (const ext of ['.js', '.js.map', '.d.ts.map'])\n    assert(added.some(row => row.name === coreScopeStem + ext), coreScopeStem + ext)"))
    assert.ok(buildOut.includes("assert(!added.some(row => row.name === coreScopeStem + '.d.ts'), coreScopeStem + '.d.ts')"))
    assert.equal(countOf(buildOut, 'allowed.add('), countOf(build, 'allowed.add(') + 1)
  })

  test('shell 只在 cp 列表加一件，其余逐字不动', () => {
    assert.equal(countOf(shellOut, 'core-scope.mjs'), 1)
    assert.equal(countOf(shellOut, 'stage-no-action.mjs'), 1)
    assert.equal(shellOut.split('\n').length, shell.split('\n').length)
    const before = shell.split('\n')
    assert.equal(shellOut.split('\n').filter((line, index) => line !== before[index]).length, 1)
    for (const needle of ['mount ', 'chmod', 'unshare', 'timeout ', 'node --max-old-space-size']) {
      assert.equal(countOf(shellOut, needle), countOf(shell, needle), needle)
    }
  })
}

const tools = await stageBuildTools()
registerTests(tools['assignment-build.mjs'], tools['source-rebuild.sh'])
