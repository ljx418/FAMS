import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import * as conflict from './analysis-conflict.mjs'
import {
  CONFLICT_IMPORT, INPUT_SHA, PATCH_ANCHORS, RESULT_SHA,
  ROUTE_AFTER, ROUTE_BEFORE, ROUTE_JS_AFTER, ROUTE_JS_BEFORE, ROUTE_JS_NAME, ROUTE_TARGET,
  buildJointBuild, withAnalysisConflict,
} from './joint-build.mjs'

const argInput = process.argv.find(value => value.startsWith('--input='))
const inputPath = argInput ? argInput.slice('--input='.length)
  : process.env.JOINT_BUILD_INPUT ?? fileURLToPath(new URL('./assignment-build.mjs', import.meta.url))
const generatorPath = fileURLToPath(new URL('./joint-build.mjs', import.meta.url))

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')
const countOf = (text, needle) => text.split(needle).length - 1

const input = readFileSync(inputPath, 'utf8')
const result = withAnalysisConflict(input)

test('生成器：锚点唯一、原 SHA 与生成结果 SHA 固定', t => {
  assert.equal(sha256(input), INPUT_SHA)
  assert.equal(INPUT_SHA, '323a39b9a6087eec1e089c7a7b0d21ce6b9653884a88d5e23b39f64568616854')
  assert.equal(sha256(result), RESULT_SHA)
  assert.equal(PATCH_ANCHORS.length, 7)
  for (const anchor of PATCH_ANCHORS) {
    assert.equal(countOf(input, anchor), 1, 'ANCHOR_NOT_UNIQUE_IN_INPUT')
  }
  // 输入文件未被覆盖：生成是纯内存变换。
  assert.equal(sha256(readFileSync(inputPath, 'utf8')), INPUT_SHA)
  t.diagnostic(JSON.stringify({
    generator: sha256(readFileSync(generatorPath, 'utf8')),
    input: INPUT_SHA,
    result: RESULT_SHA,
    inputChars: input.length,
    resultChars: result.length,
  }))
})

test('生成结果：内置 conflict import，路由前像与双覆盖齐全', () => {
  assert.equal(countOf(result, CONFLICT_IMPORT), 1)
  assert.equal(countOf(result, "assert.equal(conflict.TARGET, '" + ROUTE_TARGET + "')"), 1)
  assert.equal(countOf(result, "assert.equal(conflict.BEFORE, '" + ROUTE_BEFORE + "')"), 1)
  assert.equal(countOf(result, "assert.equal(conflict.AFTER, '" + ROUTE_AFTER + "')"), 1)
  assert.equal(countOf(result, 'const routeTarget = path.resolve(conflict.TARGET)'), 1)
  assert.equal(countOf(result, 'assert.equal(sha(routeOriginal), conflict.BEFORE)'), 1)
  assert.equal(countOf(result, 'assert.equal(pins[conflict.TARGET].sha256, conflict.BEFORE)'), 1)
  assert.equal(countOf(result, 'const routePatched = conflict.patchSource(routeOriginal.toString(\'utf8\'))'), 1)
  assert.equal(countOf(result, 'assert.equal(sha(routePatchedBytes), conflict.AFTER)'), 1)
  // 前像与收尾各一次，与原 target 的两处磁盘核对同构。
  assert.equal(countOf(result, 'assert.equal(read(routeTarget).equals(routeOriginal), true)'), 2)
  assert.equal(countOf(result, '  let routeOverrides = 0'), 1)
  assert.equal(countOf(result, '    if (resolved === routeTarget) {'), 1)
  assert.equal(countOf(result, '      routeOverrides++'), 1)
  assert.equal(countOf(result, '  assert.ok(routeOverrides > 0)'), 1)
  assert.equal(countOf(result, '  assert.equal(sha(Buffer.from(routeSeen.text, \'utf8\')), conflict.AFTER)'), 1)
  // 编译器确实读两份修改：两个覆盖分支都在，且只有这两处被覆盖。
  assert.equal(countOf(result, '    if (resolved === target) {'), 1)
  assert.equal(countOf(result, '    return originalReadFile(fileName)'), 1)
})

test('生成结果：1704 产物仅两对 js + js.map 差异（1700 不变），产物名由目标源路径推导', () => {
  assert.equal(countOf(result, '  assert.equal(outputs.size, 1704)'), 1)
  assert.equal(countOf(result, '  assert.equal(unchanged, 1700)'), 1)
  assert.equal(countOf(result, '1702'), 0)
  assert.equal(countOf(result, "  const jsOf = source => path.relative('C/backend/src', source).replace(/\\.ts$/, '.js')"), 1)
  assert.equal(countOf(result, "  assert.equal(routeJsName, '" + ROUTE_JS_NAME + "')"), 1)
  assert.equal(countOf(result, "[assignmentJsName, assignmentJsName + '.map', routeJsName, routeJsName + '.map'].sort()"), 1)
  // 原 assignment 的 JS 形状核对仍在，未被删除。
  assert.equal(countOf(result, 'const jsArgument = onlyArgumentChanged(read(path.join(distDir, assignmentJsName)).toString(\'utf8\'),'), 1)
  assert.equal(countOf(result, 'outputs.get(assignmentJsName).toString(\'utf8\'))'), 1)
})

test('生成结果：路由 JS 以整文件摘要与形状锁放行，显式 assert.equal(..., true)', () => {
  assert.equal(countOf(result, "assert.equal(sha(routeJsBefore), '" + ROUTE_JS_BEFORE + "')"), 1)
  assert.equal(countOf(result, "assert.equal(sha(routeJsAfter), '" + ROUTE_JS_AFTER + "')"), 1)
  assert.equal(countOf(result, "assert.equal(conflict.onlyArgumentChanged(routeJsBefore.toString('utf8'), routeJsAfter.toString('utf8')), true)"), 1)
  assert.equal(ROUTE_JS_BEFORE, '125087ae8e44432607d67c2478ab13d61eb0529344a106e85ecd12258845e980')
  assert.equal(ROUTE_JS_AFTER, '7cb8ccc716ac0fb15518f53b5d614060dfbc5a9dbebad8a92c4abfad4cd81d8a')
  // 生成文本里固定的路由契约必须与 P6 模块实际常量一致。
  assert.equal(conflict.TARGET, ROUTE_TARGET)
  assert.equal(conflict.BEFORE, ROUTE_BEFORE)
  assert.equal(conflict.AFTER, ROUTE_AFTER)
  assert.equal(ROUTE_AFTER, '68527786fed4fa37ba519090af8532ad7f8bf9013beaf3a4184a0cd1007b66fb')
  assert.equal(typeof conflict.onlyArgumentChanged, 'function')
})

test('生成结果：路由前像/后像 SHA、字节与覆盖次数并列进同一个 E48_ASSIGNMENT_BUILD 输出', () => {
  assert.equal(countOf(result, "console.log('E48_ASSIGNMENT_BUILD ' + JSON.stringify({"), 1)
  assert.equal(countOf(result, '      before: { sha256: conflict.BEFORE, bytes: routeOriginal.length },'), 1)
  assert.equal(countOf(result, '      after: { sha256: conflict.AFTER, bytes: routePatchedBytes.length },'), 1)
  assert.equal(countOf(result, '      overrides: routeOverrides,'), 1)
  assert.equal(countOf(result, '        before: { sha256: sha(routeJsBefore), bytes: routeJsBefore.length },'), 1)
  assert.equal(countOf(result, '        after: { sha256: sha(routeJsAfter), bytes: routeJsAfter.length },'), 1)
  // 原输出字段一条不少。
  for (const field of ['file: TARGET,', 'roots: fileNames.length,', 'automatic: types.length,',
    'strictErrors: diagnostics.length,', 'emitted: outputs.size,', 'unchanged,', 'changed,', 'jsArgument,',
    'overrides,', 'diskUntouched: true,']) {
    assert.equal(countOf(result, field) >= 1, true, field)
  }
})

test('生成结果：原 change 验证与隔离保护未被删除', () => {
  for (const kept of [
    'assert.match(root, /^\\/tmp\\/k11-kit-\\w{6}\\/restored$/)',
    "assert.equal(fileURLToPath(import.meta.url), '/work/assignment-build.mjs')",
    'assert.deepEqual(Object.keys(os.networkInterfaces()), [])',
    "assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')",
    "assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')",
    'assert.equal(sha(original), BEFORE)',
    'assert.equal(sha(patchedBytes), AFTER)',
    'assert.equal(outputs.size, 1704)',
    'assert.equal(fileNames.length, 405)',
    'assert.equal(types.length, 21)',
    'assert.equal(diagnostics.length, 0',
    'assert.equal(sha(read(target)), BEFORE)',
  ]) {
    assert.equal(countOf(result, kept), 1, kept)
  }
  // 原稿除七个锚点外逐字节保留：把生成结果按锚点回退即可得到原稿。
  assert.equal(countOf(input, 'import * as conflict'), 0)
})

test('生成结果：ESM 语法可解析（无落盘、无执行）', () => {
  const check = spawnSync('node', ['--input-type=module', '--check'], { input: result, encoding: 'utf8' })
  assert.equal(check.status, 0, check.stderr)
})

test('拒绝错输入：篡改、重复生成、空输入与锚点缺失/不唯一', () => {
  assert.throws(() => withAnalysisConflict(input + '\n'), /原 SHA 不符/)
  assert.throws(() => withAnalysisConflict(input.slice(0, -1)), /原 SHA 不符/)
  assert.throws(() => withAnalysisConflict(input.replace('export const TARGET =', 'export const TARGET = ')), /原 SHA 不符/)
  assert.throws(() => withAnalysisConflict(result), /原 SHA 不符/)
  assert.throws(() => withAnalysisConflict(result), /禁止重复生成/)
  assert.throws(() => withAnalysisConflict(''), /需要非空文本/)
  assert.throws(() => withAnalysisConflict(undefined), /需要非空文本/)
  const anchor = PATCH_ANCHORS[2]
  assert.throws(() => buildJointBuild(input.replace(anchor, anchor + '\n' + anchor)), /锚点不唯一/)
  assert.throws(() => buildJointBuild(input.replace(anchor, '')), /锚点缺失/)
})
