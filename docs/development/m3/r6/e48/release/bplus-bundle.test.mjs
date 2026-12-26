// B+ 定向自测（只读纯函数）：差异增改删、每侧摘要、错前像、重复路径、越界路径、条目形状、重建树核对与输出行上限。
// 不落任何临时文件、不联网、不新建模拟环境；直接调用 bplus-bundle.mjs 导出的纯函数。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const bundle = await import('./bplus-bundle.mjs')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const entry = text => ({ sha256: sha(Buffer.from(text)), bytes: Buffer.byteLength(text) })

const oldTree = new Map([
  ['backend/dist/a.js', entry('a-old')],
  ['backend/dist/b.js', entry('b')],
  ['frontend/dist/index.html', entry('index-old')],
  ['frontend/dist/assets/keep.js', entry('keep')],
  ['frontend/dist/assets/gone.js', entry('gone')],
])
const newTree = new Map([
  ['backend/dist/c.js', entry('c')],
  ['backend/dist/a.js', entry('a-new')],
  ['backend/dist/b.js', entry('b')],
  ['frontend/dist/assets/keep.js', entry('keep')],
  ['frontend/dist/index.html', entry('index-new')],
])
const side = (tree, prefix) => new Map([...tree].filter(([name]) => name.startsWith(prefix)))
const backendTree = side(newTree, 'backend/dist/')
const frontendTree = side(newTree, 'frontend/dist/')

test('差异：增、改、删按完整路径排序，null 表示增删，未变件不进差异', () => {
  const changes = bundle.diffManifest(oldTree, newTree)
  assert.deepEqual(changes.map(change => change.path), [
    'backend/dist/a.js', 'backend/dist/c.js', 'frontend/dist/assets/gone.js', 'frontend/dist/index.html',
  ])
  assert.deepEqual(Object.keys(changes[0]).sort(), ['after', 'before', 'path'])
  assert.deepEqual(changes[0], { path: 'backend/dist/a.js', before: entry('a-old'), after: entry('a-new') })
  assert.equal(changes[1].before, null)
  assert.deepEqual(changes[1].after, entry('c'))
  assert.deepEqual(changes[2].before, entry('gone'))
  assert.equal(changes[2].after, null)
  assert.deepEqual(changes[3], { path: 'frontend/dist/index.html', before: entry('index-old'), after: entry('index-new') })
  // 旧清单里 C 为 null 的件与实物缺席都不产生差异。
  const withNull = new Map([['backend/dist/b.js', null]])
  assert.deepEqual(bundle.diffManifest(withNull, new Map()), [])
  assert.deepEqual(bundle.diffManifest(new Map(), new Map([['backend/dist/b.js', null]])), [])
})

test('每侧摘要：文件数、字节与按相对路径字典序的 sha256 两空格 路径 LF', () => {
  const summary = bundle.sideSummary(backendTree)
  const names = [...backendTree.keys()].sort()
  const lines = names.map(name => backendTree.get(name).sha256 + '  ' + name + '\n').join('')
  assert.equal(summary.files, names.length)
  assert.equal(summary.bytes, [...backendTree.values()].reduce((n, item) => n + item.bytes, 0))
  assert.equal(summary.digest, sha(lines))
  // 插入顺序不影响摘要；内容变化必然改变摘要。
  const reversed = new Map([...backendTree].reverse())
  assert.equal(bundle.sideSummary(reversed).digest, summary.digest)
  const changed = new Map(backendTree)
  changed.set('backend/dist/a.js', entry('a-other'))
  assert.notEqual(bundle.sideSummary(changed).digest, summary.digest)
  assert.equal(bundle.sideSummary(frontendTree).files, 2)
})

test('重建：把差异应用到旧清单副本后与实物完全一致，旧清单本身不被改写', () => {
  const changes = bundle.diffManifest(oldTree, newTree)
  const snapshot = JSON.stringify([...oldTree])
  const rebuilt = bundle.verifyRebuild(oldTree, changes, newTree)
  assert.deepEqual([...rebuilt.keys()].sort(), [...newTree.keys()].sort())
  for (const [name, item] of newTree) assert.deepEqual(rebuilt.get(name), item)
  assert.equal(JSON.stringify([...oldTree]), snapshot)
})

test('错前像：一律拒绝，不得据此重建', () => {
  const changes = bundle.diffManifest(oldTree, newTree)
  const wrongBytes = changes.map(change => change.path === 'backend/dist/a.js'
    ? { ...change, before: entry('not-the-old-bytes') } : change)
  assert.throws(() => bundle.applyChanges(oldTree, wrongBytes), /wrong preimage sha256/)
  const claimedAbsent = [...changes, { path: 'backend/dist/b.js', before: null, after: entry('b2') }]
  assert.throws(() => bundle.applyChanges(oldTree, claimedAbsent), /wrong preimage \(expected absent\)/)
  const claimedPresent = [...changes, { path: 'backend/dist/zz.js', before: entry('zz'), after: entry('zz2') }]
  assert.throws(() => bundle.applyChanges(oldTree, claimedPresent), /wrong preimage \(expected present\)/)
  const wrongAfter = changes.map(change => change.path === 'backend/dist/c.js'
    ? { ...change, after: entry('c-other') } : change)
  assert.throws(() => bundle.verifyRebuild(oldTree, wrongAfter, newTree), /rebuilt sha256/)
})

test('重复路径与旧清单形状：一律拒绝', () => {
  const changes = bundle.diffManifest(oldTree, newTree)
  assert.throws(() => bundle.applyChanges(oldTree, [...changes, changes[0]]), /duplicate path in changes/)
  const row = { path: 'backend/dist/a.js', N: null, C: entry('a-old'), R: null, forward: null, rollback: null }
  assert.throws(() => bundle.buildOldTree([row, row]), /duplicate path in rows.json/)
  assert.throws(() => bundle.buildOldTree([{ path: 'backend/dist/a.js', C: { sha256: 'x', bytes: 1 } }]), /entry sha256/)
  assert.throws(() => bundle.buildOldTree([{ path: 'backend/dist/a.js', C: { sha256: 'a'.repeat(64), bytes: 1, extra: 1 } }]), /entry shape/)
  assert.throws(() => bundle.buildOldTree([{ C: null }]), /row shape/)
  assert.throws(() => bundle.buildOldTree([]), /non-empty array/)
  const tree = bundle.buildOldTree([
    { path: 'backend/dist/a.js', C: entry('a-old') },
    { path: 'backend/dist/b.js', C: null },
    { path: 'backend/src/x.ts', C: entry('x') },
  ])
  assert.deepEqual([...tree.keys()], ['backend/dist/a.js', 'backend/dist/b.js'])
  assert.equal(tree.get('backend/dist/b.js'), null)
})

test('漏增删：差异不全时重建树与实物不一致即失败', () => {
  const changes = bundle.diffManifest(oldTree, newTree)
  // 漏掉一条修改：键集相同但值不符，必须按重建值失败。
  assert.throws(() => bundle.verifyRebuild(oldTree, changes.slice(1), newTree), /rebuilt sha256/)
  const noDelete = changes.filter(change => change.path !== 'frontend/dist/assets/gone.js')
  assert.throws(() => bundle.verifyRebuild(oldTree, noDelete, newTree), /rebuilt tree differs/)
  const extra = [...changes, { path: 'backend/dist/extra.js', before: null, after: entry('extra') }]
  assert.throws(() => bundle.verifyRebuild(oldTree, extra, newTree), /rebuilt tree differs/)
})

test('越界路径、非法条目与空变更：一律拒绝', () => {
  assert.equal(bundle.inScope('backend/dist/x.js'), true)
  assert.equal(bundle.inScope('frontend/dist/assets/x.js'), true)
  assert.equal(bundle.inScope('backend/src/x.ts'), false)
  assert.equal(bundle.inScope('frontend/src/pages/DailyReviews.tsx'), false)
  assert.equal(bundle.inScope('backend/distx/x.js'), false)
  assert.throws(() => bundle.diffManifest(oldTree, new Map([['backend/src/x.ts', entry('x')]])),
    /outside backend\/dist or frontend\/dist/)
  assert.throws(() => bundle.applyChanges(oldTree, [{ path: 'frontend/src/x.tsx', before: null, after: entry('x') }]),
    /outside backend\/dist or frontend\/dist/)
  assert.throws(() => bundle.assertEntry({ sha256: 'a'.repeat(64), bytes: 1, extra: true }, 'x'), /entry shape/)
  assert.throws(() => bundle.assertEntry({ sha256: 'a'.repeat(64) }, 'x'), /entry shape/)
  assert.throws(() => bundle.assertEntry({ sha256: 'zz', bytes: 1 }, 'x'), /entry sha256/)
  assert.throws(() => bundle.assertEntry({ sha256: 'a'.repeat(64), bytes: -1 }, 'x'), /entry bytes/)
  assert.throws(() => bundle.assertEntry({ sha256: 'a'.repeat(64), bytes: 1.5 }, 'x'), /entry bytes/)
  assert.throws(() => bundle.applyChanges(oldTree,
    [{ path: 'backend/dist/b.js', before: entry('b'), after: null, note: 'x' }]), /change shape/)
  assert.throws(() => bundle.applyChanges(oldTree,
    [{ path: 'backend/dist/zz.js', before: null, after: null }]), /empty change/)
})

test('输出行：单行、前缀固定、UTF-8 不超过 80 KiB，超限即失败而不截断', () => {
  const changes = bundle.diffManifest(oldTree, newTree)
  const args = {
    scope: 'a'.repeat(64), backend: backendTree, frontend: frontendTree, changes,
    backendBuild: { side: 'backend', diagnostics: 0 },
    ui6: { version: 'Cguard', entry: 'b'.repeat(64), inputs: 3, dependencies: { vite: '5.0.0' },
      diagnostics: 0, resources: { outputBytes: 1, treeBytes: 2, capBytes: bundle.UI6_CAP_BYTES } },
  }
  const payload = bundle.buildPayload(args)
  const line = bundle.formatBundleLine(payload)
  assert.equal(line.startsWith('BPLUS_BUNDLE {'), true)
  assert.equal(line.includes('\n'), false)
  assert(Buffer.byteLength(line, 'utf8') <= bundle.BUNDLE_LINE_LIMIT)
  const parsed = JSON.parse(line.slice('BPLUS_BUNDLE '.length))
  assert.equal(parsed.scope, args.scope)
  assert.deepEqual(parsed.sides.backend, bundle.sideSummary(backendTree))
  assert.deepEqual(parsed.sides.frontend, bundle.sideSummary(frontendTree))
  assert.equal(parsed.changes.length, changes.length)
  assert.equal(parsed.ui6.entry, args.ui6.entry)
  assert.throws(() => bundle.buildPayload({ ...args, changes: [...changes].reverse() }), /sorted by full path/)
  assert.throws(() => bundle.buildPayload({ ...args, scope: 'short' }), /scope must be a sha256/)
  const huge = { ...payload, changes: Array.from({ length: 2000 }, (_, i) => ({
    path: 'backend/dist/' + String(i).padStart(6, '0') + '.js', before: null, after: entry('x') })) }
  assert.throws(() => bundle.formatBundleLine(huge), /refusing to truncate or omit/)
})

test('封存身份与上限常量固定：旧清单、两份原件与 100 MiB UI6 上限', () => {
  assert.equal(bundle.ROWS_SHA, '2be785a91a17503cfef928bff392d3f173c81e5f13af46ca3bac7e22560bc9b6')
  assert.equal(bundle.SOURCE_BUILD_SHA, '9a78385b75243d6fd254e437f67c5185d6484b17002a198afb3e80f41aafb240')
  assert.equal(bundle.UI6_RUN_SHA, 'f1b138b352918959405dd6d3eed575ba98bbb2fcb4dbbce3c65771bb190e2747')
  assert.equal(bundle.BUNDLE_LINE_LIMIT, 80 * 1024)
  assert.equal(bundle.UI6_CAP_BYTES, 100 * 1024 * 1024)
  assert.deepEqual(bundle.SIDES, ['backend', 'frontend'])
  assert.equal(typeof bundle.runBundle, 'function')
})

test('null 占位：重建只保留实际存在的键；C 缺属性、假空与无变化条目一律拒绝', () => {
  const placeholderOld = new Map([
    ['frontend/dist/ok.js', entry('ok-old')],
    ['frontend/dist/stale.js', null],
  ])
  const placeholderNew = new Map([['frontend/dist/ok.js', entry('ok-new')]])
  const placeholderChanges = bundle.diffManifest(placeholderOld, placeholderNew)
  assert.deepEqual(placeholderChanges.map(change => change.path), ['frontend/dist/ok.js'])
  const rebuilt = bundle.verifyRebuild(placeholderOld, placeholderChanges, placeholderNew)
  assert.deepEqual([...rebuilt.keys()], ['frontend/dist/ok.js'])
  assert.equal(rebuilt.has('frontend/dist/stale.js'), false)
  assert.deepEqual(rebuilt.get('frontend/dist/ok.js'), entry('ok-new'))
  // 原件与 null 语义不改：旧清单仍带 null 占位键，重建只丢占位。
  assert.equal(placeholderOld.size, 2)
  assert.equal(placeholderOld.get('frontend/dist/stale.js'), null)
  assert.deepEqual([...bundle.dropPlaceholders(placeholderOld).keys()], ['frontend/dist/ok.js'])
  // C:null 到仍缺：不产生差异，重建里也不留这个键。
  assert.deepEqual(bundle.diffManifest(new Map([['frontend/dist/stale.js', null]]), new Map()), [])
  assert.deepEqual([...bundle.applyChanges(new Map([['frontend/dist/stale.js', null]]), []).keys()], [])
  // C:null 到新增：按「旧件不存在」的前像接受。
  const toAdded = new Map([['frontend/dist/stale.js', entry('stale')]])
  const addedChanges = bundle.diffManifest(new Map([['frontend/dist/stale.js', null]]), toAdded)
  assert.deepEqual(addedChanges, [{ path: 'frontend/dist/stale.js', before: null, after: entry('stale') }])
  assert.deepEqual([...bundle.verifyRebuild(new Map([['frontend/dist/stale.js', null]]), addedChanges, toAdded).keys()],
    ['frontend/dist/stale.js'])
  // 反向恢复：新增件删回「旧件不存在」，重建里不留键；占位键不会被复活。
  const rollbackChanges = bundle.diffManifest(toAdded, new Map())
  assert.deepEqual(rollbackChanges, [{ path: 'frontend/dist/stale.js', before: entry('stale'), after: null }])
  assert.deepEqual([...bundle.verifyRebuild(toAdded, rollbackChanges, new Map()).keys()], [])
  // 占位错配：旧清单里是 null 占位，却声称旧件存在，必须拒绝。
  assert.throws(() => bundle.applyChanges(placeholderOld,
    [{ path: 'frontend/dist/stale.js', before: entry('ghost'), after: entry('ghost2') }]),
  /wrong preimage \(expected present\)/)
  // C 缺属性必须拒绝，不得静默当成 null。
  const rowWithoutC = { path: 'backend/dist/a.js', N: null, R: null, forward: null, rollback: null }
  assert.equal(Object.prototype.hasOwnProperty.call(rowWithoutC, 'C'), false)
  assert.throws(() => bundle.buildOldTree([rowWithoutC]), /row C property missing/)
  // 非 dist 行不要求 C：照旧过滤，不报错。
  assert.deepEqual([...bundle.buildOldTree([{ path: 'backend/src/x.ts' }]).keys()], [])
  // 假空一律拒绝：undefined、空对象、缺键在旧行、树与差异里都不得被静默接受。
  assert.throws(() => bundle.buildOldTree([{ path: 'backend/dist/a.js', C: undefined }]), /entry must be an object/)
  assert.throws(() => bundle.buildOldTree([{ path: 'backend/dist/a.js', C: {} }]), /entry shape/)
  assert.throws(() => bundle.applyChanges(new Map([['backend/dist/a.js', undefined]]), []), /entry must be an object/)
  assert.throws(() => bundle.applyChanges(new Map([['backend/dist/a.js', {}]]), []), /entry shape/)
  assert.throws(() => bundle.applyChanges(new Map(),
    [{ path: 'backend/dist/a.js', before: null, after: {} }]), /entry shape/)
  assert.throws(() => bundle.verifyRebuild(new Map(),
    [{ path: 'backend/dist/a.js', before: null, after: undefined }], new Map([['backend/dist/a.js', entry('a')]])),
  /entry must be an object/)
  // 无变化条目不得静默接受：applyChanges 与 buildPayload 都拒绝。
  const noop = { path: 'backend/dist/b.js', before: entry('b'), after: entry('b') }
  assert.throws(() => bundle.applyChanges(oldTree, [noop]), /no-op change/)
  assert.throws(() => bundle.buildPayload({
    scope: 'a'.repeat(64), backend: backendTree, frontend: frontendTree, changes: [noop],
    backendBuild: { side: 'backend', diagnostics: 0 }, ui6: { version: 'Cguard' },
  }), /no-op change/)
  // 合法旧行照旧：null 占位保留键、非 dist 行过滤。
  const tree = bundle.buildOldTree([
    { path: 'backend/dist/a.js', C: entry('a-old') },
    { path: 'backend/dist/b.js', C: null },
    { path: 'scripts/fams-task-recovery-lifecycle.mjs', C: entry('script') },
  ])
  assert.deepEqual([...tree.keys()], ['backend/dist/a.js', 'backend/dist/b.js'])
  assert.equal(tree.get('backend/dist/b.js'), null)
})

test('路径规范：非规范相对文件在旧行、实物、差异与摘要处统一拒绝', () => {
  const nonCanonical = [
    'backend/dist/../outside',
    'backend/dist/../../outside.js',
    'backend/dist//a.js',
    'frontend/dist/./a.js',
    'frontend/dist/',
    'backend/dist/a.js/',
    '/backend/dist/a.js',
    'backend\\dist\\a.js',
    'backend/dist/a\\b.js',
    'backend/dist/a\u0000.js',
    'backend/dist/a\u001b[31m.js',
    'backend/dist/a\tb.js',
    'backend/dist/a\nb.js',
    'backend/dist/a b.js',
    'backend/dist/..',
    'backend/dist/.',
    'backend/dist/%2e%2e/outside.js',
    'backend/dist/中.js',
    'backend/dist/' + 'a'.repeat(5000) + '.js',
  ]
  for (const name of nonCanonical) {
    assert.equal(bundle.isCanonicalRelativePath(name), false, 'must not be canonical: ' + JSON.stringify(name))
    assert.equal(bundle.inScope(name), false, 'must not be in scope: ' + JSON.stringify(name))
    // 旧行：异常行必须报错，不得当成非 dist 行静默过滤。
    assert.throws(() => bundle.buildOldTree([{ path: name, C: null }]), /non-canonical row path/)
    // 实物（摘要与重建核对）。
    assert.throws(() => bundle.sideSummary(new Map([[name, entry('x')]])), /non-canonical path/)
    assert.throws(() => bundle.verifyRebuild(new Map(), [], new Map([[name, entry('x')]])), /non-canonical path/)
    // 差异（旧侧、新侧与变更项）。
    assert.throws(() => bundle.diffManifest(new Map([[name, entry('x')]]), new Map()), /non-canonical path/)
    assert.throws(() => bundle.diffManifest(new Map(), new Map([[name, entry('x')]])), /non-canonical path/)
    assert.throws(() => bundle.applyChanges(new Map(),
      [{ path: name, before: null, after: entry('x') }]), /non-canonical path/)
    assert.throws(() => bundle.buildPayload({
      scope: 'a'.repeat(64), backend: backendTree, frontend: frontendTree,
      changes: [{ path: name, before: null, after: entry('x') }],
      backendBuild: { side: 'backend', diagnostics: 0 }, ui6: { version: 'Cguard' },
    }), /non-canonical path/)
  }
  // 规范但越界：仍按范围拒绝，不算非规范。
  assert.equal(bundle.isCanonicalRelativePath('backend/dist'), true)
  assert.equal(bundle.inScope('backend/dist'), false)
  assert.equal(bundle.inScope('backend/distx/a.js'), false)
  assert.equal(bundle.inScope('backend/src/x.ts'), false)
  // 合法 ASCII 段（字母数字与 _ @ . + ~ -）照旧接受。
  const canonical = 'frontend/dist/assets/index-a1b2_c3@4.5+6~7.js'
  assert.equal(bundle.isCanonicalRelativePath(canonical), true)
  assert.equal(bundle.inScope(canonical), true)
  assert.equal(bundle.inScope('backend/dist/x.js'), true)
  // 合法非 dist 旧行照旧过滤，不报错。
  const tree = bundle.buildOldTree([
    { path: 'backend/src/x.ts', C: entry('x') },
    { path: 'scripts/fams-task-recovery-lifecycle.mjs', C: null },
    { path: 'frontend/dist/a.js', C: entry('a') },
  ])
  assert.deepEqual([...tree.keys()], ['frontend/dist/a.js'])
})

// 封存 ui6 模板 index.html 的字符串重建（与仓库 frontend/index.html 逐字节一致），仅供离线自测。
const SEALED_TEMPLATE = [
  '<!DOCTYPE html>',
  '<html lang="zh-CN">',
  '  <head>',
  '    <meta charset="UTF-8" />',
  '    <link rel="icon" type="image/svg+xml" href="/vite.svg" />',
  '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
  '    <title>金融资产管理系统 - FAMS</title>',
  '  </head>',
  '  <body>',
  '    <div id="root"></div>',
  '    <script type="module" src="/src/main.tsx"></script>',
  '  </body>',
  '</html>',
  '',
].join('\n')
const ICON_LINE = '    <link rel="icon" type="image/svg+xml" href="/vite.svg" />\n'

test('模板投影：只删整行 vite.svg 图标引用，前后摘要固定，其余逐项不变', () => {
  assert.equal(bundle.TEMPLATE_INDEX_KEY, 'index.html')
  assert.equal(bundle.TEMPLATE_INDEX_DROP_LINE, ICON_LINE)
  assert.equal(bundle.TEMPLATE_INDEX_SHA, '65426770bee507295b5ac7c1fdd6525b73978c7cfaf58809a9fc97695e71deac')
  assert.equal(bundle.TEMPLATE_INDEX_PROJECTED_SHA, 'a6fd057c4a48ca4a09cdb5d0fd0a3134651dd1d769eddd99b276c4b169d99051')
  const before = Buffer.from(SEALED_TEMPLATE, 'utf8')
  assert.equal(sha(before), bundle.TEMPLATE_INDEX_SHA)
  const projected = bundle.projectIndexTemplate(before)
  assert.equal(Buffer.isBuffer(projected), true)
  assert.equal(sha(projected), bundle.TEMPLATE_INDEX_PROJECTED_SHA)
  assert.equal(projected.length, before.length - ICON_LINE.length)
  assert.equal(projected.includes('vite.svg'), false)
  // 除被删整行外，其余行逐项不变。
  assert.deepEqual(projected.toString('utf8').split('\n'),
    SEALED_TEMPLATE.split('\n').filter(line => line !== ICON_LINE.slice(0, -1)))
  assert.equal(projected.toString('utf8').includes('<script type="module" src="/src/main.tsx"></script>'), true)
  // 纯函数与封装一致；投影件不可二次投影。
  assert.equal(bundle.dropIconLine(SEALED_TEMPLATE), projected.toString('utf8'))
  assert.throws(() => bundle.dropIconLine(projected.toString('utf8')), /icon line missing/)
})

test('模板投影错像：非封存原件、缺行、重复行、行内前缀、CRLF 与空白改动一律拒绝', () => {
  const projected = bundle.projectIndexTemplate(SEALED_TEMPLATE).toString('utf8')
  assert.throws(() => bundle.projectIndexTemplate(SEALED_TEMPLATE.replace('zh-CN', 'en')), /not the reviewed original/)
  assert.throws(() => bundle.projectIndexTemplate(projected), /not the reviewed original/)
  assert.throws(() => bundle.projectIndexTemplate(SEALED_TEMPLATE + '\n'), /not the reviewed original/)
  assert.throws(() => bundle.projectIndexTemplate(''), /not the reviewed original/)
  assert.throws(() => bundle.dropIconLine(Buffer.from(SEALED_TEMPLATE)), /must be a string/)
  assert.throws(() => bundle.dropIconLine(SEALED_TEMPLATE.replace(ICON_LINE, '')), /icon line missing/)
  assert.throws(() => bundle.dropIconLine(SEALED_TEMPLATE.replace('/vite.svg', '/favicon.ico')), /icon line missing/)
  assert.throws(() => bundle.dropIconLine(SEALED_TEMPLATE.replace('    <link rel="icon"', '  <link rel="icon"')),
    /icon line missing/)
  assert.throws(() => bundle.dropIconLine(SEALED_TEMPLATE.replace('href="/vite.svg" />', 'href="/vite.svg" /> ')),
    /icon line missing/)
  assert.throws(() => bundle.dropIconLine(SEALED_TEMPLATE + ICON_LINE), /exactly once/)
  // 行内前缀：图标行前面不再是行首（前一行的 LF 被换成空格），必须拒绝。
  assert.throws(() => bundle.dropIconLine(SEALED_TEMPLATE.replace('\n' + ICON_LINE, ' ' + ICON_LINE)),
    /line boundary/)
  assert.throws(() => bundle.dropIconLine(SEALED_TEMPLATE.replace(/\n/g, '\r\n')), /LF line endings/)
})
