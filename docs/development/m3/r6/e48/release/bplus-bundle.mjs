// B+ 实包与三段差异（仅隔离候选）：在原 chroot 内生成真实 backend dist 与真实 UI6 前端成品，
// 再对 build/rows.json 的旧 C 做可核差异。纯函数部分不碰文件系统，可在离线只读自测中直接调用。
// 不改旧清单、不复用旧 dist、不写公开路径；一切失败都必须显式抛出，不得静默忽略。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// 本次原件（ref/ 即原 kit 内文件）与旧清单的固定身份；任一不符即失败，不得静默忽略。
export const SOURCE_BUILD_SHA = '9a78385b75243d6fd254e437f67c5185d6484b17002a198afb3e80f41aafb240'
export const UI6_RUN_SHA = 'f1b138b352918959405dd6d3eed575ba98bbb2fcb4dbbce3c65771bb190e2747'
export const ROWS_SHA = '2be785a91a17503cfef928bff392d3f173c81e5f13af46ca3bac7e22560bc9b6'
export const BUNDLE_LINE_LIMIT = 80 * 1024
export const UI6_CAP_BYTES = 100 * 1024 * 1024
export const SIDES = ['backend', 'frontend']
const DEPENDENCY_ANCHORS = ['typescript', 'vite', '@vitejs/plugin-react', 'react', 'react-dom', 'antd', 'echarts',
  'echarts-for-react', 'postcss', 'tailwindcss', 'autoprefixer', 'esbuild', 'rollup']
const TEMPLATE_KEYS = ['index.html', 'postcss.config.js', 'tailwind.config.js']
// 本次候选模板投影：封存 ui6 模板 index.html 只删整行 vite.svg 图标引用（含尾 LF），其余字节逐项不变。
// 旧清单 C 与仓库都没有 vite.svg，故不放宽引用校验、不引入外部图标，只做这一处精确投影。
export const TEMPLATE_INDEX_KEY = 'index.html'
export const TEMPLATE_INDEX_SHA = '65426770bee507295b5ac7c1fdd6525b73978c7cfaf58809a9fc97695e71deac'
export const TEMPLATE_INDEX_PROJECTED_SHA = 'a6fd057c4a48ca4a09cdb5d0fd0a3134651dd1d769eddd99b276c4b169d99051'
export const TEMPLATE_INDEX_DROP_LINE = '    <link rel="icon" type="image/svg+xml" href="/vite.svg" />\n'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = file => fs.readFileSync(file)

// 只删那一整行：必须恰好出现一次、位于行首、LF 换行；
// 缺行、重复行、行内前缀、CRLF 或空白被改动的错像一律拒绝，绝不删别的东西。
export function dropIconLine(text) {
  assert(typeof text === 'string', 'template text must be a string')
  assert(!text.includes('\r'), 'template must use LF line endings')
  const at = text.indexOf(TEMPLATE_INDEX_DROP_LINE)
  assert(at >= 0, 'vite.svg icon line missing from the template')
  assert.equal(text.indexOf(TEMPLATE_INDEX_DROP_LINE, at + 1), -1, 'vite.svg icon line must appear exactly once')
  assert(at === 0 || text[at - 1] === '\n', 'icon line must start at a line boundary')
  return text.slice(0, at) + text.slice(at + TEMPLATE_INDEX_DROP_LINE.length)
}

// 封存原件 -> 投影件：先核原件摘要，再核投影摘要与字节差，缺一不可。
export function projectIndexTemplate(input) {
  const before = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8')
  assert.equal(sha(before), TEMPLATE_INDEX_SHA, 'sealed ui6 template index.html is not the reviewed original')
  const text = before.toString('utf8')
  assert.equal(Buffer.from(text, 'utf8').equals(before), true, 'template must round-trip as UTF-8')
  const after = Buffer.from(dropIconLine(text), 'utf8')
  assert.equal(after.length, before.length - TEMPLATE_INDEX_DROP_LINE.length,
    'projection must remove exactly one whole line')
  assert.equal(sha(after), TEMPLATE_INDEX_PROJECTED_SHA, 'projected template digest mismatch')
  return after
}

// 规范相对文件：非空、无首尾斜杠、无空段、无 . 或 .. 段、无反斜杠与控制字符，
// 段内只允许 ASCII 字母数字与 _ @ . + ~ -（与实际旧清单一致）。
const CANONICAL_SEGMENT = /^[A-Za-z0-9_@.+~-]+$/
export function isCanonicalRelativePath(name) {
  if (typeof name !== 'string' || name.length === 0 || name.length > 4096) return false
  if (name.includes('\\')) return false
  for (let index = 0; index < name.length; index++) {
    const code = name.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return false
  }
  if (name.startsWith('/') || name.endsWith('/')) return false
  for (const segment of name.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return false
    if (!CANONICAL_SEGMENT.test(segment)) return false
  }
  return true
}

// 只认 backend/dist 与 frontend/dist 下的规范相对文件；其余一律不算在范围内。
export function inScope(name) {
  if (!isCanonicalRelativePath(name)) return false
  return SIDES.some(side => name.startsWith(side + '/dist/') && name.length > (side + '/dist/').length)
}

// null 占位表示旧 C 不存在该件：重建实物时不得把它当成存在的键。
// 其余条目必须严格是 { sha256, bytes }；undefined、空对象与非规范/越界路径一律拒绝，
// 不得静默丢弃，也不得当成「假空」接受。
export function dropPlaceholders(tree) {
  const kept = new Map()
  for (const [name, entry] of tree) {
    assert(isCanonicalRelativePath(name), 'non-canonical path: ' + JSON.stringify(name))
    assert(inScope(name), 'path outside backend/dist or frontend/dist: ' + name)
    if (entry === null) continue
    kept.set(name, { ...assertEntry(entry, name) })
  }
  return kept
}

// 条目必须严格是 { sha256, bytes }，不得多键、不得缺键、不得非整数。
export function assertEntry(entry, label) {
  assert(entry !== null && typeof entry === 'object' && !Array.isArray(entry), 'entry must be an object: ' + label)
  assert.deepEqual(Object.keys(entry).sort(), ['bytes', 'sha256'], 'entry shape: ' + label)
  assert(/^[a-f0-9]{64}$/.test(entry.sha256), 'entry sha256: ' + label)
  assert(Number.isSafeInteger(entry.bytes) && entry.bytes >= 0, 'entry bytes: ' + label)
  return entry
}

// 每侧：文件数、总字节，以及按相对路径字典序排列的「sha256 两空格 路径 LF」摘要。
export function sideSummary(tree) {
  const names = [...tree.keys()].sort()
  let bytes = 0
  const lines = []
  for (const name of names) {
    assert(isCanonicalRelativePath(name), 'non-canonical path: ' + JSON.stringify(name))
    assert(inScope(name), 'path outside backend/dist or frontend/dist: ' + name)
    const entry = assertEntry(tree.get(name), name)
    bytes += entry.bytes
    lines.push(entry.sha256 + '  ' + name + '\n')
  }
  return { files: names.length, bytes, digest: sha(lines.join('')) }
}

// 旧清单（值可为 null 表示旧 C 不存在该件）与本次实物的差异，按完整路径排序；null 表示增删。
export function diffManifest(oldTree, newTree) {
  const names = [...new Set([...oldTree.keys(), ...newTree.keys()])].sort()
  const changes = []
  for (const name of names) {
    assert(isCanonicalRelativePath(name), 'non-canonical path: ' + JSON.stringify(name))
    assert(inScope(name), 'path outside backend/dist or frontend/dist: ' + name)
    const before = oldTree.has(name) ? (oldTree.get(name) ?? null) : null
    const after = newTree.has(name) ? (newTree.get(name) ?? null) : null
    if (before !== null) assertEntry(before, name)
    if (after !== null) assertEntry(after, name)
    if (before === null && after === null) continue
    if (before !== null && after !== null && before.sha256 === after.sha256 && before.bytes === after.bytes) continue
    changes.push({ path: name, before, after })
  }
  return changes
}

// 把差异应用到旧清单的副本上：错前像、重复路径、越界路径与空变更一律拒绝；旧清单本身不被改写。
export function applyChanges(oldTree, changes) {
  // 重建只保留实际存在的键：旧清单里的 null 占位不是实物，不得留在重建树里。
  const rebuilt = dropPlaceholders(oldTree)
  const seen = new Set()
  for (const change of changes) {
    assert(change !== null && typeof change === 'object' && !Array.isArray(change), 'change must be an object')
    assert.deepEqual(Object.keys(change).sort(), ['after', 'before', 'path'], 'change shape')
    const name = change.path
    assert(isCanonicalRelativePath(name), 'non-canonical path: ' + JSON.stringify(name))
    assert(inScope(name), 'change outside backend/dist or frontend/dist: ' + name)
    assert(!seen.has(name), 'duplicate path in changes: ' + name)
    seen.add(name)
    assert(!(change.before === null && change.after === null), 'empty change: ' + name)
    if (change.before !== null && change.after !== null) {
      assertEntry(change.before, name)
      assertEntry(change.after, name)
      // 无变化条目不得静默接受。
      assert(!(change.before.sha256 === change.after.sha256 && change.before.bytes === change.after.bytes),
        'no-op change: ' + name)
    }
    const current = rebuilt.has(name) ? (rebuilt.get(name) ?? null) : null
    if (change.before === null) {
      assert(current === null, 'wrong preimage (expected absent): ' + name)
    } else {
      assertEntry(change.before, name)
      assert(current !== null, 'wrong preimage (expected present): ' + name)
      assert.equal(current.sha256, change.before.sha256, 'wrong preimage sha256: ' + name)
      assert.equal(current.bytes, change.before.bytes, 'wrong preimage bytes: ' + name)
    }
    if (change.after === null) rebuilt.delete(name)
    else rebuilt.set(name, { ...assertEntry(change.after, name) })
  }
  return rebuilt
}

// 反应用差异后的重建树必须与本次实物完全一致：漏增、漏删、错值都会失败。
export function verifyRebuild(oldTree, changes, actualTree) {
  const rebuilt = applyChanges(oldTree, changes)
  // 实物先整体校验：非规范、越界或形状不符的键必须报错，不能被「重建树不一致」掩盖。
  for (const [name, entry] of actualTree) {
    assert(isCanonicalRelativePath(name), 'non-canonical path: ' + JSON.stringify(name))
    assert(inScope(name), 'path outside backend/dist or frontend/dist: ' + name)
    assertEntry(entry, name)
  }
  assert.deepEqual([...rebuilt.keys()].sort(), [...actualTree.keys()].sort(), 'rebuilt tree differs from the actual bundle')
  for (const [name, entry] of actualTree) {
    const got = rebuilt.get(name) ?? null
    assert(got !== null, 'missing entry after applying changes: ' + name)
    assert.equal(got.sha256, entry.sha256, 'rebuilt sha256: ' + name)
    assert.equal(got.bytes, entry.bytes, 'rebuilt bytes: ' + name)
  }
  return rebuilt
}

export function buildPayload({ scope, backend, frontend, changes, backendBuild, ui6 }) {
  assert(/^[a-f0-9]{64}$/.test(scope), 'scope must be a sha256')
  for (const change of changes) {
    assert(change !== null && typeof change === 'object' && !Array.isArray(change), 'change must be an object')
    assert.deepEqual(Object.keys(change).sort(), ['after', 'before', 'path'], 'change shape')
    assert(isCanonicalRelativePath(change.path), 'non-canonical path: ' + JSON.stringify(change.path))
    assert(inScope(change.path), 'change outside backend/dist or frontend/dist: ' + change.path)
    assert(!(change.before === null && change.after === null), 'empty change: ' + change.path)
    if (change.before !== null && change.after !== null) {
      assertEntry(change.before, change.path)
      assertEntry(change.after, change.path)
      assert(!(change.before.sha256 === change.after.sha256 && change.before.bytes === change.after.bytes),
        'no-op change: ' + change.path)
    }
  }
  for (let i = 1; i < changes.length; i++) {
    assert(changes[i - 1].path < changes[i].path, 'changes must be sorted by full path')
  }
  return {
    scope,
    sides: { backend: sideSummary(backend), frontend: sideSummary(frontend) },
    changes,
    backend: backendBuild,
    ui6,
  }
}

// 单行输出，UTF-8 不超过 80 KiB；超限即失败，绝不截断或静默省略。
export function formatBundleLine(payload) {
  const line = 'BPLUS_BUNDLE ' + JSON.stringify(payload)
  assert(!line.includes('\n'), 'bundle line must stay on one line')
  const bytes = Buffer.byteLength(line, 'utf8')
  assert(bytes <= BUNDLE_LINE_LIMIT, 'BPLUS_BUNDLE line is ' + bytes + ' bytes; refusing to truncate or omit')
  return line
}

// 采集实物：拒绝符号链接、非常规文件、重复与越界路径；每件按实际字节算 sha256 与大小。
function collectTree(baseDir, prefix) {
  const base = path.resolve(baseDir)
  assert(fs.existsSync(base) && fs.realpathSync(base) === base, 'bundle root must be a real directory: ' + base)
  const tree = new Map()
  const walk = dir => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name)
      const stat = fs.lstatSync(file)
      assert(!stat.isSymbolicLink(), 'symlink in bundle output: ' + file)
      if (stat.isDirectory()) { walk(file); continue }
      assert(stat.isFile(), 'unexpected entry in bundle output: ' + file)
      const rel = path.relative(base, file).split(path.sep).join('/')
      assert(isCanonicalRelativePath(rel), 'non-canonical output path: ' + JSON.stringify(rel))
      const name = prefix + rel
      assert(inScope(name), 'unexpected output path: ' + name)
      assert(!tree.has(name), 'duplicate output path: ' + name)
      const bytes = fs.readFileSync(file)
      assert.equal(bytes.length, stat.size, name)
      tree.set(name, { sha256: sha(bytes), bytes: bytes.length })
    }
  }
  walk(base)
  return tree
}

function treeBytes(dir) {
  let total = 0
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name)
    if (item.isSymbolicLink()) continue
    if (item.isDirectory()) { total += treeBytes(file); continue }
    if (item.isFile()) total += fs.statSync(file).size
  }
  return total
}

// 旧清单只取 backend/dist 与 frontend/dist；C 必须为 null 或严格 { sha256, bytes }；重复路径一律拒绝。
export function buildOldTree(rows) {
  assert(Array.isArray(rows) && rows.length > 0, 'rows.json must be a non-empty array')
  const seen = new Set()
  const oldTree = new Map()
  for (const row of rows) {
    assert(row !== null && typeof row === 'object' && typeof row.path === 'string', 'row shape')
    // 非规范相对文件一律报错，不得当成非 dist 行静默过滤。
    assert(isCanonicalRelativePath(row.path), 'non-canonical row path: ' + JSON.stringify(row.path))
    assert(!seen.has(row.path), 'duplicate path in rows.json: ' + row.path)
    seen.add(row.path)
    if (!inScope(row.path)) continue
    // C 必须显式存在：缺属性或假空（undefined）一律拒绝，不得静默当成 null。
    assert(Object.prototype.hasOwnProperty.call(row, 'C'), 'row C property missing: ' + row.path)
    const entry = row.C
    if (entry !== null) assertEntry(entry, row.path)
    oldTree.set(row.path, entry)
  }
  return oldTree
}

function readOldTree(rowsBytes) {
  assert.equal(sha(rowsBytes), ROWS_SHA, 'build/rows.json is not the sealed manifest')
  return buildOldTree(JSON.parse(rowsBytes))
}

function lastJsonLine(text) {
  const lines = text.trimEnd().split('\n').filter(line => line.startsWith('{') && line.endsWith('}'))
  assert(lines.length > 0, 'child process did not report a JSON line')
  return JSON.parse(lines.at(-1))
}

// 前端实包：按原 source-build.frontend() 还原临时 web/ 环境，由原 UI6 驱动做真实严格构建。
async function buildFrontend() {
  const root = process.cwd()
  assert.match(root, /^\/tmp\/k11-kit-\w{6}\/restored$/)
  assert.equal(fileURLToPath(import.meta.url), '/work/bp/bplus-bundle.mjs')
  assert.deepEqual(Object.keys(os.networkInterfaces()), [])
  assert.equal(sha(read('build/source-build.mjs')), SOURCE_BUILD_SHA, 'kit build/source-build.mjs is not the reviewed original')
  assert.equal(sha(read('ui6/run.mjs')), UI6_RUN_SHA, 'kit ui6/run.mjs is not the reviewed original')
  const plan = JSON.parse(read('/work/bp/phase-read-manifest.json'))
  const file = 'ui6/supplement.mjs'
  const original = read(file).toString()
  const once = (input, key, next) => {
    assert.equal(input.split(key).length, 2, 'expected exactly one occurrence of ' + key)
    return input.replace(key, next)
  }
  const host = original.match(/^const host = '[^']+'$/m)
  assert(host, 'supplement host anchor missing')
  let text = once(original, host[0], "const host = path.resolve('presentation')")
  text = once(text, "'R3/frontend/' + source", "'presentation/frontend/' + source")
  text = once(text, "host + '/frontend/public/'", "'C/frontend/public/'")
  assert(!text.includes('/mnt/'))
  // 源码归档保持不可变：只在临时树里复现原 runner。
  const tmp = path.resolve('web')
  assert(!fs.existsSync(tmp), 'web scratch tree must be fresh')
  fs.mkdirSync(tmp)
  for (const item of ['C', 'presentation', 'frontend_modules']) fs.symlinkSync(path.resolve(item), tmp + '/' + item)
  const fromVite = createRequire(tmp + '/frontend_modules/vite/package.json')
  assert.throws(() => fromVite.resolve('typescript'), { code: 'MODULE_NOT_FOUND' })
  fs.symlinkSync(path.resolve('frontend_modules'), tmp + '/node_modules')
  const approved = fs.realpathSync('frontend_modules') + '/'
  for (const pkg of DEPENDENCY_ANCHORS) {
    const resolved = fromVite.resolve(pkg)
    assert(fs.realpathSync(resolved).startsWith(approved + pkg + '/'), pkg)
  }
  fs.mkdirSync(tmp + '/ui6')
  for (const name of ['run.mjs', 'manualChunks.mjs']) {
    fs.cpSync('ui6/' + name, tmp + '/ui6/' + name, { recursive: true, errorOnExist: true, force: false })
  }
  // 模板原件只读且可能不可写：index.html 不参与复制，避免写穿硬链接或改动原件；
  // 投影件在本次临时树里独占新建（wx），原 run.mjs 读到的就是这份投影。
  const templateSrcIndex = path.resolve('ui6/templates', TEMPLATE_INDEX_KEY)
  fs.cpSync('ui6/templates', tmp + '/ui6/templates', {
    recursive: true, errorOnExist: true, force: false,
    filter: src => path.resolve(src) !== templateSrcIndex,
  })
  const templateDestIndex = tmp + '/ui6/templates/' + TEMPLATE_INDEX_KEY
  assert(!fs.existsSync(templateDestIndex), 'projected template slot must be fresh')
  const templateBefore = sha(read(templateSrcIndex))
  assert.equal(templateBefore, TEMPLATE_INDEX_SHA, 'sealed ui6 template index.html is not the reviewed original')
  const projected = projectIndexTemplate(read(templateSrcIndex))
  fs.writeFileSync(templateDestIndex, projected, { flag: 'wx', mode: 0o400 })
  const templateAfter = sha(read(templateDestIndex))
  assert.equal(templateAfter, TEMPLATE_INDEX_PROJECTED_SHA, 'projected template digest mismatch')
  // 原件必须未被改动，且投影件是独占新文件：非符号链接、非硬链接、不同 inode。
  assert.equal(sha(read(templateSrcIndex)), templateBefore, 'sealed template must stay unchanged')
  const srcStat = fs.lstatSync(templateSrcIndex)
  const destStat = fs.lstatSync(templateDestIndex)
  assert(destStat.isFile() && !destStat.isSymbolicLink(), 'projected template must be a regular file')
  assert.equal(destStat.nlink, 1, 'projected template must not be a hardlink')
  assert.notEqual(destStat.ino, srcStat.ino, 'projected template must not share the original inode')
  fs.writeFileSync(tmp + '/' + file, text, { flag: 'wx', mode: 0o400 })
  execFileSync(process.execPath, ['--max-old-space-size=2500', 'ui6/run.mjs', 'build', 'Cguard'],
    { cwd: tmp, timeout: 110000, stdio: ['ignore', 'pipe', 'inherit'] })
  const out = tmp + '/ui6/Cguard'
  const dist = out + '/dist'
  const receipt = JSON.parse(read(out + '/receipt.json'))
  assert.equal(receipt.version, 'Cguard')
  assert.equal(receipt.strictErrors, 0)
  // 逐项核新输入与实际文件匹配（C/frontend/src、package/tsconfig 与 templates）；不伪造旧摘要。
  const inputKeys = Object.keys(receipt.input)
  assert(inputKeys.length > 0, 'receipt has no inputs')
  for (const key of TEMPLATE_KEYS) {
    assert(Object.prototype.hasOwnProperty.call(receipt.input, key), 'template input missing: ' + key)
  }
  for (const key of inputKeys) {
    assert(!key.includes('..') && !path.isAbsolute(key), 'input key: ' + key)
    // index.html 必须核真实投影件；其余模板件与覆盖源码仍逐项比对原件。
    const from = key === TEMPLATE_INDEX_KEY ? tmp + '/ui6/templates'
      : TEMPLATE_KEYS.includes(key) ? 'ui6/templates' : 'C/frontend'
    assert.equal(sha(read(path.join(from, key))), receipt.input[key], 'input digest mismatch: ' + key)
  }
  // receipt.input.index.html 必须是本次投影；投影可复现，原件在构建前后都未被改动。
  assert.equal(receipt.input[TEMPLATE_INDEX_KEY], templateAfter, 'receipt.input.index.html must be the projected template')
  assert.equal(receipt.input[TEMPLATE_INDEX_KEY], TEMPLATE_INDEX_PROJECTED_SHA, 'receipt.input.index.html digest mismatch')
  assert.equal(sha(read(templateSrcIndex)), TEMPLATE_INDEX_SHA, 'sealed template changed during build')
  assert(read(templateDestIndex).equals(projectIndexTemplate(read(templateSrcIndex))), 'projection is not reproducible')
  // 本次覆盖源码必须全部在实际输入里。
  for (const name of Object.keys(plan.overlay).filter(item => item.startsWith('frontend/'))) {
    assert(Object.prototype.hasOwnProperty.call(receipt.input, name.slice('frontend/'.length)),
      'overlay source missing from actual inputs: ' + name)
  }
  assert(inputKeys.includes('src/pages/DailyReviews.tsx'), 'DailyReviews source missing from actual inputs')
  // 实际 dist 与 receipt.hashes 核对：缺件、多件、重复与错哈希一律失败。
  const tree = collectTree(dist, 'frontend/dist/')
  assert.deepEqual([...tree.keys()].map(name => name.slice('frontend/dist/'.length)).sort(),
    Object.keys(receipt.hashes).sort(), 'actual dist differs from receipt.hashes')
  for (const [name, entry] of tree) {
    assert.equal(entry.sha256, receipt.hashes[name.slice('frontend/dist/'.length)], name)
  }
  assert(tree.has('frontend/dist/index.html'), 'missing index.html in the built bundle')
  const html = read(dist + '/index.html').toString()
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1])
    .filter(ref => !/^(?:[a-z]+:)?\/\//i.test(ref) && !ref.startsWith('data:') && !ref.startsWith('#'))
  assert(refs.length > 0, 'index.html has no local references')
  for (const ref of refs) {
    const key = decodeURIComponent(ref.split('?')[0].split('#')[0]).replace(/^\//, '')
    assert(tree.has('frontend/dist/' + key), 'index.html references a missing file: ' + ref)
  }
  // 同类判据：成品里不得再出现 vite.svg，也不得凭空多出该件；产物与账本事后一律不改。
  assert(!tree.has('frontend/dist/vite.svg'), 'vite.svg must not appear in the built bundle')
  for (const [name] of tree) {
    if (!name.endsWith('.html')) continue
    const html = read(path.join(dist, name.slice('frontend/dist/'.length))).toString()
    assert(!html.includes('vite.svg'), 'built html still references vite.svg: ' + name)
  }
  // 成品里必须仍能引用到复盘页面：入口名或内容至少命中一处。
  let referenced = false
  for (const [name] of tree) {
    const rel = name.slice('frontend/dist/'.length)
    if (rel.includes('DailyReviews')) { referenced = true; break }
    const bytes = read(path.join(dist, rel))
    if (bytes.includes('DailyReviews') || bytes.includes('daily-review')) { referenced = true; break }
  }
  assert(referenced, 'built bundle does not reference the DailyReviews page')
  const total = treeBytes(tmp + '/ui6')
  assert(total + 1024 * 1024 < UI6_CAP_BYTES, 'original 100 MiB UI6 cap exceeded')
  console.log(JSON.stringify({
    version: receipt.version,
    entry: receipt.hashes['index.html'],
    inputs: inputKeys.length,
    dependencies: receipt.dependencies,
    diagnostics: receipt.strictErrors,
    resources: { outputBytes: receipt.size, treeBytes: total, capBytes: UI6_CAP_BYTES },
    templateBefore,
    templateAfter,
  }))
}

// 父进程编排：全部串行，上一个重型子进程退出后再起下一个；输出仅一行 BPLUS_BUNDLE。
export async function runBundle({ plan, self, completeRuntime }) {
  const root = process.cwd()
  assert.equal(path.basename(root), 'restored')
  assert.equal(fileURLToPath(import.meta.url), '/work/bp/bplus-bundle.mjs')
  assert(plan.bundle === true, 'runBundle requires the --bundle plan')
  assert.equal(sha(read('build/source-build.mjs')), SOURCE_BUILD_SHA, 'kit build/source-build.mjs is not the reviewed original')
  assert.equal(sha(read('ui6/run.mjs')), UI6_RUN_SHA, 'kit ui6/run.mjs is not the reviewed original')
  const oldTree = readOldTree(read('build/rows.json'))
  assert(!fs.existsSync('C/backend/dist'), 'must not reuse an existing backend dist')
  // 后端实包：复用 bplus-verify 的真实 emit（保留声明与映射），不是 noEmit。
  const backend = spawnSync(process.execPath, ['--max-old-space-size=2600', self, 'backend'],
    { cwd: 'C/backend', stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', timeout: 115000 })
  if (backend.error) throw backend.error
  assert(!backend.signal && backend.status === 0, 'backend emit did not finish cleanly')
  const backendBuild = lastJsonLine(backend.stdout)
  assert.equal(backendBuild.side, 'backend')
  assert.equal(backendBuild.diagnostics, 0)
  completeRuntime()
  const frontend = spawnSync(process.execPath, ['--max-old-space-size=2500', fileURLToPath(import.meta.url), 'frontend'],
    { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', timeout: 115000 })
  if (frontend.error) throw frontend.error
  assert(!frontend.signal && frontend.status === 0, 'frontend bundle did not finish cleanly')
  const ui6 = lastJsonLine(frontend.stdout)
  const backendTree = collectTree('C/backend/dist', 'backend/dist/')
  const frontendTree = collectTree('web/ui6/Cguard/dist', 'frontend/dist/')
  const actual = new Map([...backendTree, ...frontendTree])
  const changes = diffManifest(oldTree, actual)
  verifyRebuild(oldTree, changes, actual)
  console.log(formatBundleLine(buildPayload({ scope: plan.scope, backend: backendTree, frontend: frontendTree, changes, backendBuild, ui6 })))
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  assert.equal(process.argv.length, 3)
  assert.equal(process.argv[2], 'frontend')
  await buildFrontend()
}
