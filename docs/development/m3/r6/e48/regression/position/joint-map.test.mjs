import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { withAnalysisConflict } from './joint-build.mjs'
import {
  DECLARATION_BODY, DECLARATION_MAP_TAIL, EXPECTED_CHANGES, INPUT_SHA, PATCH_ANCHORS,
  RESULT_SHA, SOURCE_LINE_DELTA, UNCHANGED_COUNT, buildJointMap, verifyChangeContract, withDeclarationMap,
} from './joint-map.mjs'

const argInput = process.argv.find(value => value.startsWith('--input='))
const inputPath = argInput ? argInput.slice('--input='.length)
  : process.env.JOINT_MAP_INPUT ?? fileURLToPath(new URL('./assignment-build.mjs', import.meta.url))
const generatorPath = fileURLToPath(new URL('./joint-map.mjs', import.meta.url))

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')
const countOf = (text, needle) => text.split(needle).length - 1

const source = readFileSync(inputPath, 'utf8')
const upstream = withAnalysisConflict(source)
const result = withDeclarationMap(upstream)

test('纠偏生成器：上游 SHA、结果 SHA 固定，锚点唯一，输入只读', t => {
  assert.equal(sha256(upstream), INPUT_SHA)
  assert.equal(INPUT_SHA, '5720e570721a8928e7ef58def1d58987b51217e9caf7f15581dcb75d2bf69e44')
  assert.equal(sha256(result), RESULT_SHA)
  assert.equal(PATCH_ANCHORS.length, 3)
  for (const anchor of PATCH_ANCHORS) {
    assert.equal(countOf(upstream, anchor), 1, 'ANCHOR_NOT_UNIQUE_IN_UPSTREAM')
  }
  assert.equal(sha256(readFileSync(inputPath, 'utf8')), sha256(source))
  t.diagnostic(JSON.stringify({
    generator: sha256(readFileSync(generatorPath, 'utf8')),
    upstream: INPUT_SHA,
    result: RESULT_SHA,
    upstreamChars: upstream.length,
    resultChars: result.length,
  }))
})

test('五件变更：名称与修前/修后整文件摘要逐项核对', () => {
  assert.deepEqual(EXPECTED_CHANGES, {
    'services/investment-workflow/twoStrategyApplicationService.js': [
      '0d998b2f2310c52de295718c93d824474cbf0c3c830c407bc486e2fe1ce147d9',
      'cfd2cef03ee5d6e69e2961c05764f77173140c20c8634d92caa985a53c27c0fd',
    ],
    'services/investment-workflow/twoStrategyApplicationService.js.map': [
      '80822e985da5c8d506bbdc7cfb62d2166bb85240f282ab229c0f30bbed1c8619',
      '631e8cc1a6bf126c12cf8b15a48cc3bb0ef5e37217598ed5a1ee50854e9352aa',
    ],
    'routes/position.js': [
      '125087ae8e44432607d67c2478ab13d61eb0529344a106e85ecd12258845e980',
      '7cb8ccc716ac0fb15518f53b5d614060dfbc5a9dbebad8a92c4abfad4cd81d8a',
    ],
    'routes/position.js.map': [
      '38a7733b3f5d92d1b938978ca88918ff33b1710d07dab25f1bffb369e2c72092',
      '383ea10867b1ff21a141fb99a5037d0a4197e50c68ba1f31e17e230b021e9896',
    ],
    'routes/position.d.ts.map': [
      '2d7eb2b1e63fd907cd86e243de91c2934205d13c9fd70cb954e56f1d0648148f',
      '9fb8ad5e400b496d3057b46cc7c9443ec7466fea9a1ed335df7c16f0a64e91cb',
    ],
  })
  for (const [name, [beforeSha, afterSha]] of Object.entries(EXPECTED_CHANGES)) {
    assert.equal(countOf(result, "'" + name + "': ["), 1, name)
    assert.equal(countOf(result, "'" + beforeSha + "',"), 1, name)
    assert.equal(countOf(result, "'" + afterSha + "',"), 1, name)
  }
  // 先列出实际 changed，再与五件精确名称比对。
  assert.equal(countOf(result, "assert.deepEqual(Object.keys(expectedChanges).sort(), changed.map(row => row.name).sort())"), 1)
  assert.equal(countOf(result, '    assert.equal(sha(diskBytes), beforeSha, name)'), 1)
  assert.equal(countOf(result, '    assert.equal(sha(emittedBytes), afterSha, name)'), 1)
})

test('1699 不变与声明本体原样', () => {
  assert.equal(UNCHANGED_COUNT, 1699)
  assert.equal(countOf(result, '  assert.equal(unchanged, 1699)'), 1)
  assert.equal(countOf(result, 'unchanged, 1700'), 0)
  assert.equal(countOf(result, '  assert.equal(outputs.size, 1704)'), 1)
  assert.deepEqual(DECLARATION_BODY, {
    name: 'routes/position.d.ts',
    sha256: '4d9e41541a5a4ff121e96efef2cc9343038f6609c213bab9aa483afbd66db8b8',
  })
  assert.equal(countOf(result, "  assert.equal(routeDeclarationName, 'routes/position.d.ts')"), 1)
  assert.equal(countOf(result, "  assert.equal(routeDeclarationMapName, 'routes/position.d.ts.map')"), 1)
  assert.equal(countOf(result, "  assert.equal(sha(declarationBefore), '" + DECLARATION_BODY.sha256 + "')"), 1)
  assert.equal(countOf(result, "  assert.equal(sha(declarationAfter), '" + DECLARATION_BODY.sha256 + "')"), 1)
})

test('声明映射差分：非 mappings 字段相同、末段坐标 iBA2LxD → iBAqMxD、源行恰增 10', () => {
  assert.deepEqual(DECLARATION_MAP_TAIL, { before: 'iBA2LxD', after: 'iBAqMxD' })
  assert.equal(SOURCE_LINE_DELTA, 10)
  assert.equal(countOf(result, '  assert.deepEqual(restAfter, restBefore)'), 1)
  assert.equal(countOf(result, "  assert.equal(segmentsBefore.slice(0, -1).join(';'), segmentsAfter.slice(0, -1).join(';'))"), 1)
  assert.equal(countOf(result, "  assert.equal(lastBefore.endsWith('iBA2LxD'), true)"), 1)
  assert.equal(countOf(result, "  assert.equal(lastAfter.endsWith('iBAqMxD'), true)"), 1)
  assert.equal(countOf(result, "  assert.equal(lastBefore.slice(0, -'iBA2LxD'.length), lastAfter.slice(0, -'iBAqMxD'.length))"), 1)
  assert.equal(countOf(result, '  assert.equal(declarationMapDiff.sourceLineDelta, 10)'), 1)
  assert.equal(countOf(result, "    sourceLines: { before: routeOriginal.toString('utf8').split('\\n').length,"), 1)
})

test('差分并入 E48 输出，且 P7 的 JS/区域检查与隔离保护原样保留', () => {
  assert.equal(countOf(result, "console.log('E48_ASSIGNMENT_BUILD ' + JSON.stringify({"), 1)
  assert.equal(countOf(result, '    declarationMap: declarationMapDiff,'), 1)
  assert.equal(countOf(result, '    declarationBody: { name: routeDeclarationName, sha256: sha(declarationBefore) },'), 1)
  for (const kept of [
    "assert.equal(sha(routeJsBefore), '125087ae8e44432607d67c2478ab13d61eb0529344a106e85ecd12258845e980')",
    "assert.equal(sha(routeJsAfter), '7cb8ccc716ac0fb15518f53b5d614060dfbc5a9dbebad8a92c4abfad4cd81d8a')",
    "assert.equal(conflict.onlyArgumentChanged(routeJsBefore.toString('utf8'), routeJsAfter.toString('utf8')), true)",
    'const jsArgument = onlyArgumentChanged(read(path.join(distDir, assignmentJsName)).toString(\'utf8\'),',
    'assert.ok(routeOverrides > 0)',
    "assert.equal(sha(Buffer.from(routeSeen.text, 'utf8')), conflict.AFTER)",
    'assert.equal(pins[conflict.TARGET].sha256, conflict.BEFORE)',
    'assert.match(root, /^\\/tmp\\/k11-kit-\\w{6}\\/restored$/)',
    'assert.deepEqual(Object.keys(os.networkInterfaces()), [])',
    "assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')",
    'assert.equal(sha(read(target)), BEFORE)',
  ]) {
    assert.equal(countOf(result, kept), 1, kept)
  }
  assert.equal(countOf(result, 'assert.equal(read(routeTarget).equals(routeOriginal), true)'), 2)
})

test('合同校验：精确五项通过，多改、缺件、伪摘要与声明不符一律拒绝', () => {
  const names = Object.keys(EXPECTED_CHANGES)
  const before = Object.fromEntries(names.map(name => [name, EXPECTED_CHANGES[name][0]]))
  const after = Object.fromEntries(names.map(name => [name, EXPECTED_CHANGES[name][1]]))
  const good = { changedNames: names, before, after, declarationSha: DECLARATION_BODY.sha256 }
  assert.equal(verifyChangeContract(good), true)
  assert.throws(() => verifyChangeContract({ ...good, changedNames: [...names, names[0]] }), /重复条目/)
  const trace = result.indexOf('E48_CHANGED_FILES ')
  assert.ok(trace > 0 && trace < result.indexOf('assert.equal(unchanged, 1699)'))
  assert.throws(() => verifyChangeContract({ ...good, changedNames: [...names, 'routes/position.d.ts'] }), /多改/)
  assert.throws(() => verifyChangeContract({ ...good, changedNames: names.slice(0, 4) }), /缺件/)
  assert.throws(() => verifyChangeContract({ ...good, changedNames: names.filter(n => n !== 'routes/position.d.ts.map') }), /缺件/)
  assert.throws(() => verifyChangeContract({ ...good, before: { ...before, 'routes/position.js': 'deadbeef' } }), /修前摘要不符/)
  assert.throws(() => verifyChangeContract({ ...good, after: { ...after, 'routes/position.d.ts.map': 'deadbeef' } }), /修后摘要不符/)
  assert.throws(() => verifyChangeContract({ ...good, declarationSha: 'deadbeef' }), /声明本体摘要不符/)
  assert.throws(() => verifyChangeContract({}), /changedNames 必须是数组/)
})

test('生成结果：ESM 语法可解析（无落盘、无执行）', () => {
  const check = spawnSync('node', ['--input-type=module', '--check'], { input: result, encoding: 'utf8' })
  assert.equal(check.status, 0, check.stderr)
})

test('拒绝错输入：篡改、重复生成、空输入与锚点缺失/不唯一', () => {
  assert.throws(() => withDeclarationMap(upstream + '\n'), /原 SHA 不符/)
  assert.throws(() => withDeclarationMap(upstream.slice(0, -1)), /原 SHA 不符/)
  assert.throws(() => withDeclarationMap(result), /原 SHA 不符/)
  assert.throws(() => withDeclarationMap(result), /禁止重复生成/)
  assert.throws(() => withDeclarationMap(''), /需要非空文本/)
  assert.throws(() => withDeclarationMap(undefined), /需要非空文本/)
  const anchor = PATCH_ANCHORS[1]
  assert.throws(() => buildJointMap(upstream.replace(anchor, anchor + '\n' + anchor)), /锚点不唯一/)
  assert.throws(() => buildJointMap(upstream.replace(anchor, '')), /锚点缺失/)
})
