// P21 · 把已验的 P20 接入 C82 严格编译，输出可核的差分。
// 纯文本变换：只吃 .in 字符串并返回字符串；不执行驱动、不编译、不写盘、不发请求。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = (value) => createHash('sha256').update(value).digest('hex')

export const BUILD_BEFORE = '43fd1017209dab859707d2f9a99870ebcab4f913ad5b752e87a1db7ce8ab335c'
export const SHELL_BEFORE = 'a7c752f3d49e699594fef21a2fb0f4edce9ac3e44124e710d93d031db77bc952'
export const CORE_SCOPE_BEFORE = 'e4c36ace70253ceef50f1574d372a86e8320f11cd51ba9b63625c5faef33eb4c'
export const CORE_SCOPE_AFTER = '2b4dfe6cc94417aca7a9d6990a72d75c1d2875f326a675c592696d1ffa38567b'

function at(text, key) {
  const index = text.indexOf(key)
  assert(index >= 0 && index === text.lastIndexOf(key), 'anchor must occur exactly once: ' + key.slice(0, 48))
  return index
}

function insertAfter(text, anchor, addition) {
  const index = at(text, anchor)
  return text.slice(0, index + anchor.length) + addition + text.slice(index + anchor.length)
}

// ---- assignment-build.mjs：只加一件源码与三件产物 ----

const IMPORT_ANCHOR = "import * as noAction from './stage-no-action.mjs'"
const IMPORT_ADD = "\nimport * as coreScope from './core-scope.mjs'"

const PUBLICATION_ANCHOR = "  publication.set(path.resolve(noActionTarget), noActionPatched)\n  // 只放行 .js、.js.map、.d.ts.map；声明正文不放行，一旦变化即落入 changed 并失败。\n  for (const ext of ['.js', '.js.map', '.d.ts.map']) allowed.add(noActionStem + ext)"
const PUBLICATION_ADD = '\n' + [
  '  // P20 实例收敛补丁：与原 publication 同规则，只在内存中替换，磁盘保持前像。',
  "  const coreScopeTarget = 'C/backend/src/platform/account-context/planCoordination.ts'",
  "  const coreScopeStem = 'platform/account-context/planCoordination'",
  "  const coreScopeBefore = 'e4c36ace70253ceef50f1574d372a86e8320f11cd51ba9b63625c5faef33eb4c'",
  "  const coreScopeAfter = '2b4dfe6cc94417aca7a9d6990a72d75c1d2875f326a675c592696d1ffa38567b'",
  '  const coreScopeOriginal = read(coreScopeTarget)',
  '  assert.equal(sha(coreScopeOriginal), coreScopeBefore)',
  '  assert.equal(pins[coreScopeTarget].sha256, coreScopeBefore)',
  "  const coreScopePatched = coreScope.patchSource(coreScopeOriginal.toString('utf8'))",
  "  assert.equal(sha(Buffer.from(coreScopePatched, 'utf8')), coreScopeAfter)",
  '  publication.set(path.resolve(coreScopeTarget), coreScopePatched)',
  '  // 只放行三件产物；声明正文不放行，一旦变化即落入 changed 并失败。',
  "  for (const ext of ['.js', '.js.map', '.d.ts.map']) allowed.add(coreScopeStem + ext)",
].join('\n')

const ADDED_ANCHOR = "  for (const ext of ['.js', '.js.map', '.d.ts.map'])\n    assert(added.some(row => row.name === noActionStem + ext), noActionStem + ext)\n  assert(!added.some(row => row.name === noActionStem + '.d.ts'), noActionStem + '.d.ts')"
const ADDED_ADD = '\n' + [
  "  for (const ext of ['.js', '.js.map', '.d.ts.map'])",
  '    assert(added.some(row => row.name === coreScopeStem + ext), coreScopeStem + ext)',
  "  assert(!added.some(row => row.name === coreScopeStem + '.d.ts'), coreScopeStem + '.d.ts')",
].join('\n')

const DISK_ANCHOR = "  assert.equal(sha(read(noActionTarget)), noActionBefore)\n  assert.equal(read(noActionTarget).equals(noActionOriginal), true)"
const DISK_ADD = '\n' + [
  '  assert.equal(sha(read(coreScopeTarget)), coreScopeBefore)',
  '  assert.equal(read(coreScopeTarget).equals(coreScopeOriginal), true)',
].join('\n')

export const buildAnchors = Object.freeze([IMPORT_ANCHOR, PUBLICATION_ANCHOR, ADDED_ANCHOR, DISK_ANCHOR])
export const buildInserts = Object.freeze([IMPORT_ADD, PUBLICATION_ADD, ADDED_ADD, DISK_ADD])

export function withCoreBuild(text) {
  assert.equal(typeof text, 'string')
  for (const anchor of buildAnchors) at(text, anchor)
  assert.equal(sha(text), BUILD_BEFORE, 'expected the pinned C82 assignment-build source')
  let out = text
  for (let i = 0; i < buildAnchors.length; i++) out = insertAfter(out, buildAnchors[i], buildInserts[i])
  return out
}

// ---- source-rebuild.sh：只在 cp 列表 stage-no-action.mjs 后加一件 ----

const SHELL_ANCHOR = 'cp "$stage"/{source-assemble.mjs,scope-contract.json,assignment-build.mjs,analysis-conflict.mjs,transition-readback.mjs,stage-no-action.mjs} "$r/work/"'
const SHELL_NEW = 'cp "$stage"/{source-assemble.mjs,scope-contract.json,assignment-build.mjs,analysis-conflict.mjs,transition-readback.mjs,stage-no-action.mjs,core-scope.mjs} "$r/work/"'

export const shellAnchor = SHELL_ANCHOR
export const shellReplacement = SHELL_NEW

export function withCoreShell(text) {
  assert.equal(typeof text, 'string')
  const index = at(text, SHELL_ANCHOR)
  assert.equal(sha(text), SHELL_BEFORE, 'expected the pinned C82 source-rebuild shell')
  return text.slice(0, index) + SHELL_NEW + text.slice(index + SHELL_ANCHOR.length)
}
