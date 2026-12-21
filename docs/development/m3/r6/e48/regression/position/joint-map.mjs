// Preserve the failed 47 driver; pin the extra declaration map and the unchanged declaration.
import { createHash } from 'node:crypto'

export const INPUT_SHA = '5720e570721a8928e7ef58def1d58987b51217e9caf7f15581dcb75d2bf69e44'
export const RESULT_SHA = '10622b516ff825eacbac651903a86a9a864a736c5e8c198c5b222fab236f8502'
export const UNCHANGED_COUNT = 1699
export const SOURCE_LINE_DELTA = 10
export const DECLARATION_BODY = {
  name: 'routes/position.d.ts',
  sha256: '4d9e41541a5a4ff121e96efef2cc9343038f6609c213bab9aa483afbd66db8b8',
}
export const DECLARATION_MAP_TAIL = { before: 'iBA2LxD', after: 'iBAqMxD' }
export const EXPECTED_CHANGES = {
  "services/investment-workflow/twoStrategyApplicationService.js": [
    "0d998b2f2310c52de295718c93d824474cbf0c3c830c407bc486e2fe1ce147d9",
    "cfd2cef03ee5d6e69e2961c05764f77173140c20c8634d92caa985a53c27c0fd"
  ],
  "services/investment-workflow/twoStrategyApplicationService.js.map": [
    "80822e985da5c8d506bbdc7cfb62d2166bb85240f282ab229c0f30bbed1c8619",
    "631e8cc1a6bf126c12cf8b15a48cc3bb0ef5e37217598ed5a1ee50854e9352aa"
  ],
  "routes/position.js": [
    "125087ae8e44432607d67c2478ab13d61eb0529344a106e85ecd12258845e980",
    "7cb8ccc716ac0fb15518f53b5d614060dfbc5a9dbebad8a92c4abfad4cd81d8a"
  ],
  "routes/position.js.map": [
    "38a7733b3f5d92d1b938978ca88918ff33b1710d07dab25f1bffb369e2c72092",
    "383ea10867b1ff21a141fb99a5037d0a4197e50c68ba1f31e17e230b021e9896"
  ],
  "routes/position.d.ts.map": [
    "2d7eb2b1e63fd907cd86e243de91c2934205d13c9fd70cb954e56f1d0648148f",
    "9fb8ad5e400b496d3057b46cc7c9443ec7466fea9a1ed335df7c16f0a64e91cb"
  ]
}

const HUNKS = [
  {
    "label": "1699 与五件变更",
    find: `  assert.equal(unchanged, 1700)
  assert.deepEqual(changed.map(row => row.name).sort(),
    [assignmentJsName, assignmentJsName + '.map', routeJsName, routeJsName + '.map'].sort())`,
    replace: String.raw`  const routeDeclarationName = routeJsName.replace(/\.js$/, '.d.ts')
  const routeDeclarationMapName = routeDeclarationName + '.map'
  assert.equal(routeDeclarationName, 'routes/position.d.ts')
  assert.equal(routeDeclarationMapName, 'routes/position.d.ts.map')
  // The real compile moves five outputs, not four: the declaration map follows the exported
  // function, whose end moved 10 source lines later. The declaration body itself must not move.
  console.log('E48_CHANGED_FILES ' + JSON.stringify(changed.map(row => row.name).sort()))
  assert.equal(unchanged, 1699)
  assert.deepEqual(changed.map(row => row.name).sort(), [
    assignmentJsName,
    assignmentJsName + '.map',
    routeJsName,
    routeJsName + '.map',
    routeDeclarationMapName,
  ].sort())`
  },
  {
    "label": "逐件全摘要与声明映射差分",
    find: `  assert.equal(conflict.onlyArgumentChanged(routeJsBefore.toString('utf8'), routeJsAfter.toString('utf8')), true)`,
    replace: String.raw`  assert.equal(conflict.onlyArgumentChanged(routeJsBefore.toString('utf8'), routeJsAfter.toString('utf8')), true)

  // Every changed output is pinned by its whole-file digest, before and after; the declaration body
  // must not move at all.
  const expectedChanges = {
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
  }
  assert.deepEqual(Object.keys(expectedChanges).sort(), changed.map(row => row.name).sort())
  for (const [name, [beforeSha, afterSha]] of Object.entries(expectedChanges)) {
    const diskBytes = read(path.join(distDir, name))
    const emittedBytes = outputs.get(name)
    assert.ok(diskBytes && emittedBytes, name)
    assert.equal(sha(diskBytes), beforeSha, name)
    assert.equal(sha(emittedBytes), afterSha, name)
  }
  const declarationBefore = read(path.join(distDir, routeDeclarationName))
  const declarationAfter = outputs.get(routeDeclarationName)
  assert.equal(sha(declarationBefore), '4d9e41541a5a4ff121e96efef2cc9343038f6609c213bab9aa483afbd66db8b8')
  assert.equal(sha(declarationAfter), '4d9e41541a5a4ff121e96efef2cc9343038f6609c213bab9aa483afbd66db8b8')
  // The declaration map moves only because the exported function ends 10 source lines later:
  // everything but the trailing coordinate stays byte-identical.
  const declarationMapBefore = JSON.parse(read(path.join(distDir, routeDeclarationMapName)).toString('utf8'))
  const declarationMapAfter = JSON.parse(outputs.get(routeDeclarationMapName).toString('utf8'))
  const { mappings: mappingsBefore, ...restBefore } = declarationMapBefore
  const { mappings: mappingsAfter, ...restAfter } = declarationMapAfter
  assert.deepEqual(restAfter, restBefore)
  const segmentsBefore = mappingsBefore.split(';')
  const segmentsAfter = mappingsAfter.split(';')
  assert.equal(segmentsBefore.length, segmentsAfter.length)
  assert.equal(segmentsBefore.slice(0, -1).join(';'), segmentsAfter.slice(0, -1).join(';'))
  const lastBefore = segmentsBefore[segmentsBefore.length - 1]
  const lastAfter = segmentsAfter[segmentsAfter.length - 1]
  assert.equal(lastBefore.endsWith('iBA2LxD'), true)
  assert.equal(lastAfter.endsWith('iBAqMxD'), true)
  assert.equal(lastBefore.slice(0, -'iBA2LxD'.length), lastAfter.slice(0, -'iBAqMxD'.length))
  const declarationMapDiff = {
    file: routeDeclarationMapName,
    nonMappingsIdentical: true,
    segments: segmentsBefore.length,
    lastSegment: { before: 'iBA2LxD', after: 'iBAqMxD' },
    sourceLines: { before: routeOriginal.toString('utf8').split('\n').length,
      after: routePatched.split('\n').length },
  }
  declarationMapDiff.sourceLineDelta = declarationMapDiff.sourceLines.after - declarationMapDiff.sourceLines.before
  assert.equal(declarationMapDiff.sourceLineDelta, 10)`
  },
  {
    "label": "差分并入 E48 输出",
    find: `    },
    diskUntouched: true,
  }))`,
    replace: `    },
    declarationMap: declarationMapDiff,
    declarationBody: { name: routeDeclarationName, sha256: sha(declarationBefore) },
    diskUntouched: true,
  }))`
  }
]

export const PATCH_ANCHORS = HUNKS.map(hunk => hunk.find)

const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex')

function replaceOnce(text, find, replacement, label) {
  const parts = text.split(find)
  if (parts.length === 1) throw new Error('withDeclarationMap: 锚点缺失 ' + label)
  if (parts.length > 2) throw new Error('withDeclarationMap: 锚点不唯一 ' + label + '（' + (parts.length - 1) + ' 处）')
  return parts[0] + replacement + parts[1]
}

// 只做锚点替换，不校验哈希；供单测复核定位与唯一性。
export function buildJointMap(text) {
  if (typeof text !== 'string' || text.length === 0) throw new Error('buildJointMap: 需要非空文本')
  let out = text
  for (const hunk of HUNKS) out = replaceOnce(out, hunk.find, hunk.replace, hunk.label)
  return out
}

export function withDeclarationMap(text) {
  if (typeof text !== 'string' || text.length === 0) throw new Error('withDeclarationMap: 需要非空文本')
  const digest = sha256(text)
  if (digest !== INPUT_SHA) {
    const hint = text.includes('const routeDeclarationName =') ? '（文本疑似已是纠偏后形态，禁止重复生成）' : ''
    throw new Error('withDeclarationMap: 原 SHA 不符，期望 ' + INPUT_SHA + '，实际 ' + digest + hint)
  }
  const out = buildJointMap(text)
  const after = sha256(out)
  if (after !== RESULT_SHA) throw new Error('withDeclarationMap: 生成结果 SHA 不符，期望 ' + RESULT_SHA + '，实际 ' + after)
  return out
}

// 与驱动内联断言同口径的纯校验：多改、缺件、伪摘要一律拒绝。
export function verifyChangeContract(input) {
  const { changedNames, before, after, declarationSha } = input ?? {}
  if (!Array.isArray(changedNames)) throw new Error('verifyChangeContract: changedNames 必须是数组')
  const expected = Object.keys(EXPECTED_CHANGES).sort()
  const actual = [...changedNames].sort()
  if (new Set(actual).size !== actual.length) throw new Error('verifyChangeContract: 重复条目')
  const extra = actual.filter(name => !expected.includes(name))
  const missing = expected.filter(name => !actual.includes(name))
  if (extra.length) throw new Error('verifyChangeContract: 多改 ' + extra.join(', '))
  if (missing.length) throw new Error('verifyChangeContract: 缺件 ' + missing.join(', '))
  for (const [name, [beforeSha, afterSha]] of Object.entries(EXPECTED_CHANGES)) {
    if (before?.[name] !== beforeSha) throw new Error('verifyChangeContract: 修前摘要不符 ' + name)
    if (after?.[name] !== afterSha) throw new Error('verifyChangeContract: 修后摘要不符 ' + name)
  }
  if (declarationSha !== DECLARATION_BODY.sha256) throw new Error('verifyChangeContract: 声明本体摘要不符')
  return true
}
