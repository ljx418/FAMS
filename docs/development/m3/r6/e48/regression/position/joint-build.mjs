// Extend the pinned 44 build in memory. Neither the old driver nor its sealed output changes.
import { createHash } from 'node:crypto'

export const INPUT_SHA = '323a39b9a6087eec1e089c7a7b0d21ce6b9653884a88d5e23b39f64568616854'
export const RESULT_SHA = '5720e570721a8928e7ef58def1d58987b51217e9caf7f15581dcb75d2bf69e44'
export const CONFLICT_IMPORT = "import * as conflict from './analysis-conflict.mjs'"

// 生成文本内固定的路由契约（L0 已用同版 TypeScript 独立对照路由全文）。
export const ROUTE_TARGET = 'C/backend/src/routes/position.ts'
export const ROUTE_BEFORE = 'd13e122b9bce643b427926482b3cd7e0ddc22e2931bfdd217c7bd338365a1460'
export const ROUTE_AFTER = '68527786fed4fa37ba519090af8532ad7f8bf9013beaf3a4184a0cd1007b66fb'
export const ROUTE_JS_BEFORE = '125087ae8e44432607d67c2478ab13d61eb0529344a106e85ecd12258845e980'
export const ROUTE_JS_AFTER = '7cb8ccc716ac0fb15518f53b5d614060dfbc5a9dbebad8a92c4abfad4cd81d8a'
export const ROUTE_JS_NAME = 'routes/position.js'

const HUNKS = [
  {
    "label": "conflict import",
    find: `import { fileURLToPath } from 'node:url'`,
    replace: `import { fileURLToPath } from 'node:url'
import * as conflict from './analysis-conflict.mjs'`
  },
  {
    "label": "route 前像",
    find: `  const patched = patchSource(original.toString('utf8'))
  const patchedBytes = Buffer.from(patched, 'utf8')
  assert.equal(sha(patchedBytes), AFTER)
  assert.equal(read(target).equals(original), true)`,
    replace: `  const patched = patchSource(original.toString('utf8'))
  const patchedBytes = Buffer.from(patched, 'utf8')
  assert.equal(sha(patchedBytes), AFTER)
  assert.equal(read(target).equals(original), true)

  // Route pre-image under the same rules: pinned constants, unique anchor, patched only in memory.
  assert.equal(conflict.TARGET, 'C/backend/src/routes/position.ts')
  assert.equal(conflict.BEFORE, 'd13e122b9bce643b427926482b3cd7e0ddc22e2931bfdd217c7bd338365a1460')
  assert.equal(conflict.AFTER, '68527786fed4fa37ba519090af8532ad7f8bf9013beaf3a4184a0cd1007b66fb')
  const routeTarget = path.resolve(conflict.TARGET)
  const routeOriginal = read(routeTarget)
  assert.equal(sha(routeOriginal), conflict.BEFORE)
  assert.equal(pins[conflict.TARGET].sha256, conflict.BEFORE)
  // Anchor uniqueness on top of the check inside conflict.patchSource.
  assert.equal(routeOriginal.toString('utf8').split("app.post('/allocation-plan/default/review'").length - 1, 1)
  const routePatched = conflict.patchSource(routeOriginal.toString('utf8'))
  const routePatchedBytes = Buffer.from(routePatched, 'utf8')
  assert.equal(sha(routePatchedBytes), conflict.AFTER)
  assert.equal(read(routeTarget).equals(routeOriginal), true)`
  },
  {
    "label": "编译器双覆盖",
    find: `  // Only this one file is overridden, in memory. No file is written at any point.
  const host = ts.createCompilerHost(options)
  const originalReadFile = host.readFile
  let overrides = 0
  host.readFile = fileName => {
    if (path.resolve(fileName) !== target) return originalReadFile(fileName)
    overrides++
    return patched
  }`,
    replace: `  // Only these two files are overridden, in memory. No file is written at any point.
  const host = ts.createCompilerHost(options)
  const originalReadFile = host.readFile
  let overrides = 0
  let routeOverrides = 0
  host.readFile = fileName => {
    const resolved = path.resolve(fileName)
    if (resolved === target) {
      overrides++
      return patched
    }
    if (resolved === routeTarget) {
      routeOverrides++
      return routePatched
    }
    return originalReadFile(fileName)
  }`
  },
  {
    "label": "route 覆盖计数与读回",
    find: `  assert.ok(overrides > 0)
  const seen = program.getSourceFiles().find(file => path.resolve(file.fileName) === target)
  assert.ok(seen)
  assert.equal(sha(Buffer.from(seen.text, 'utf8')), AFTER)`,
    replace: `  assert.ok(overrides > 0)
  const seen = program.getSourceFiles().find(file => path.resolve(file.fileName) === target)
  assert.ok(seen)
  assert.equal(sha(Buffer.from(seen.text, 'utf8')), AFTER)

  assert.ok(routeOverrides > 0)
  const routeSeen = program.getSourceFiles().find(file => path.resolve(file.fileName) === routeTarget)
  assert.ok(routeSeen)
  assert.equal(sha(Buffer.from(routeSeen.text, 'utf8')), conflict.AFTER)`
  },
  {
    "label": "1700 与两对产物",
    find: `  assert.equal(unchanged, 1702)
  assert.deepEqual(changed.map(row => row.name).sort(), [
    'services/investment-workflow/twoStrategyApplicationService.js',
    'services/investment-workflow/twoStrategyApplicationService.js.map',
  ])
  const jsName = 'services/investment-workflow/twoStrategyApplicationService.js'
  const jsArgument = onlyArgumentChanged(read(path.join(distDir, jsName)).toString('utf8'), outputs.get(jsName).toString('utf8'))`,
    replace: String.raw`  const jsOf = source => path.relative('C/backend/src', source).replace(/\.ts$/, '.js')
  const assignmentJsName = jsOf(TARGET)
  const routeJsName = jsOf(conflict.TARGET)
  assert.equal(assignmentJsName, 'services/investment-workflow/twoStrategyApplicationService.js')
  assert.equal(routeJsName, 'routes/position.js')
  assert.equal(unchanged, 1700)
  assert.deepEqual(changed.map(row => row.name).sort(),
    [assignmentJsName, assignmentJsName + '.map', routeJsName, routeJsName + '.map'].sort())
  const jsArgument = onlyArgumentChanged(read(path.join(distDir, assignmentJsName)).toString('utf8'),
    outputs.get(assignmentJsName).toString('utf8'))
  // The route JS is accepted as a whole, never by fragment: both full digests are pinned and the
  // P6 shape lock must accept the compiled pair.
  const routeJsBefore = read(path.join(distDir, routeJsName))
  const routeJsAfter = outputs.get(routeJsName)
  assert.equal(sha(routeJsBefore), '125087ae8e44432607d67c2478ab13d61eb0529344a106e85ecd12258845e980')
  assert.equal(sha(routeJsAfter), '7cb8ccc716ac0fb15518f53b5d614060dfbc5a9dbebad8a92c4abfad4cd81d8a')
  assert.equal(conflict.onlyArgumentChanged(routeJsBefore.toString('utf8'), routeJsAfter.toString('utf8')), true)`
  },
  {
    "label": "route 原磁盘",
    find: `  assert.equal(sha(read(target)), BEFORE)
  assert.equal(read(target).equals(original), true)`,
    replace: `  assert.equal(sha(read(target)), BEFORE)
  assert.equal(read(target).equals(original), true)

  assert.equal(sha(read(routeTarget)), conflict.BEFORE)
  assert.equal(read(routeTarget).equals(routeOriginal), true)`
  },
  {
    "label": "E48 输出并列",
    find: `    diskUntouched: true,
  }))`,
    replace: `    route: {
      file: conflict.TARGET,
      before: { sha256: conflict.BEFORE, bytes: routeOriginal.length },
      after: { sha256: conflict.AFTER, bytes: routePatchedBytes.length },
      overrides: routeOverrides,
      js: {
        name: routeJsName,
        before: { sha256: sha(routeJsBefore), bytes: routeJsBefore.length },
        after: { sha256: sha(routeJsAfter), bytes: routeJsAfter.length },
        onlyArgumentChanged: true,
      },
      diskUntouched: true,
    },
    diskUntouched: true,
  }))`
  }
]

export const PATCH_ANCHORS = HUNKS.map(hunk => hunk.find)

const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex')

function replaceOnce(text, find, replacement, label) {
  const parts = text.split(find)
  if (parts.length === 1) throw new Error('withAnalysisConflict: 锚点缺失 ' + label)
  if (parts.length > 2) throw new Error('withAnalysisConflict: 锚点不唯一 ' + label + '（' + (parts.length - 1) + ' 处）')
  return parts[0] + replacement + parts[1]
}

// 只做锚点替换，不校验哈希；供单测复核定位与唯一性。
export function buildJointBuild(text) {
  if (typeof text !== 'string' || text.length === 0) throw new Error('buildJointBuild: 需要非空文本')
  let out = text
  for (const hunk of HUNKS) out = replaceOnce(out, hunk.find, hunk.replace, hunk.label)
  return out
}

export function withAnalysisConflict(text) {
  if (typeof text !== 'string' || text.length === 0) throw new Error('withAnalysisConflict: 需要非空文本')
  const digest = sha256(text)
  if (digest !== INPUT_SHA) {
    const hint = text.includes(CONFLICT_IMPORT) ? '（文本疑似已是增强后形态，禁止重复生成）' : ''
    throw new Error('withAnalysisConflict: 原 SHA 不符，期望 ' + INPUT_SHA + '，实际 ' + digest + hint)
  }
  const out = buildJointBuild(text)
  const after = sha256(out)
  if (after !== RESULT_SHA) throw new Error('withAnalysisConflict: 生成结果 SHA 不符，期望 ' + RESULT_SHA + '，实际 ' + after)
  return out
}
