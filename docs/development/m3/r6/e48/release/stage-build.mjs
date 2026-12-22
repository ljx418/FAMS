// P19 · 把 P18 纳入严格编译，输出可核的差分。
// The CLI only verifies the sealed tool set and receipt. It never runs a build.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { readbackTools } from './readback-build.mjs'
import { stageTools } from './stage-tools.mjs'

export const BUILD_BEFORE = 'd6c78b9019e27bdd2396959f981bf43b0710fae2f6e61557364c6c923aac20c5'
export const SHELL_BEFORE = '97830e9bd2c8b8db571666c0aae751a1ea81dfa24e19046e856ec4f1db1dfc4e'
export const NO_ACTION_BEFORE = '51f94b33cbacefb0a9c74ae3560986df16e41dc1b9cb0f2bae91515fbbc9e93e'
export const NO_ACTION_AFTER = '84c9f648ac42c0048ae727490d16f8890bb81183a150b11ac5d391f767167863'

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

const IMPORT_ANCHOR = "import * as conflict from './analysis-conflict.mjs'"
const IMPORT_ADD = "\nimport * as noAction from './stage-no-action.mjs'"

const PUBLICATION_ANCHOR = "    publication.set(path.resolve(file), updated)\n    for (const ext of ['.js', '.js.map', '.d.ts', '.d.ts.map']) allowed.add(stem + ext)\n  }"
const PUBLICATION_ADD = '\n' + [
  '  // P18 阶段读取器：与原 publication 同规则，只在内存中替换，磁盘保持前像。',
  "  const noActionTarget = 'C/backend/src/platform/account-context/ppStageEvidence.ts'",
  "  const noActionStem = 'platform/account-context/ppStageEvidence'",
  "  const noActionBefore = '51f94b33cbacefb0a9c74ae3560986df16e41dc1b9cb0f2bae91515fbbc9e93e'",
  "  const noActionAfter = '84c9f648ac42c0048ae727490d16f8890bb81183a150b11ac5d391f767167863'",
  '  const noActionOriginal = read(noActionTarget)',
  '  assert.equal(sha(noActionOriginal), noActionBefore)',
  '  assert.equal(pins[noActionTarget].sha256, noActionBefore)',
  "  const noActionPatched = noAction.patchSource(noActionOriginal.toString('utf8'))",
  "  assert.equal(sha(Buffer.from(noActionPatched, 'utf8')), noActionAfter)",
  '  publication.set(path.resolve(noActionTarget), noActionPatched)',
  '  // 只放行 .js、.js.map、.d.ts.map；声明正文不放行，一旦变化即落入 changed 并失败。',
  "  for (const ext of ['.js', '.js.map', '.d.ts.map']) allowed.add(noActionStem + ext)",
].join('\n')

const ADDED_ANCHOR = "  for (const name of Object.keys(revised)) {\n    for (const ext of ['.js', '.js.map'])\n      assert(added.some(row => row.name === 'services/review/' + name + ext), name + ext)\n    const file = 'C/backend/src/services/review/' + name + '.ts'\n    assert.equal(sha(read(file)), pub.inputs[name])\n  }"
const ADDED_ADD = '\n' + [
  "  for (const ext of ['.js', '.js.map', '.d.ts.map'])",
  '    assert(added.some(row => row.name === noActionStem + ext), noActionStem + ext)',
  "  assert(!added.some(row => row.name === noActionStem + '.d.ts'), noActionStem + '.d.ts')",
].join('\n')

const DISK_ANCHOR = "  // The disk source is still the pre-image and no emit reached the filesystem.\n  assert.equal(sha(read(target)), BEFORE)\n  assert.equal(read(target).equals(original), true)"
const DISK_ADD = '\n' + [
  '  assert.equal(sha(read(noActionTarget)), noActionBefore)',
  '  assert.equal(read(noActionTarget).equals(noActionOriginal), true)',
].join('\n')

export const buildAnchors = Object.freeze([IMPORT_ANCHOR, PUBLICATION_ANCHOR, ADDED_ANCHOR, DISK_ANCHOR])
export const buildInserts = Object.freeze([IMPORT_ADD, PUBLICATION_ADD, ADDED_ADD, DISK_ADD])

export function withStageBuild(text) {
  assert.equal(typeof text, 'string')
  assert.equal(sha(text), BUILD_BEFORE, 'expected the pinned assignment-build source')
  let out = text
  out = insertAfter(out, IMPORT_ANCHOR, IMPORT_ADD)
  out = insertAfter(out, PUBLICATION_ANCHOR, PUBLICATION_ADD)
  out = insertAfter(out, ADDED_ANCHOR, ADDED_ADD)
  out = insertAfter(out, DISK_ANCHOR, DISK_ADD)
  return out
}

// ---- source-rebuild.sh：只在 cp 工具名列表加一件 ----

const SHELL_ANCHOR = 'cp "$stage"/{source-assemble.mjs,scope-contract.json,assignment-build.mjs,analysis-conflict.mjs,transition-readback.mjs} "$r/work/"'
const SHELL_NEW = 'cp "$stage"/{source-assemble.mjs,scope-contract.json,assignment-build.mjs,analysis-conflict.mjs,transition-readback.mjs,stage-no-action.mjs} "$r/work/"'

export const shellAnchor = SHELL_ANCHOR
export const shellReplacement = SHELL_NEW

export function withStageShell(text) {
  assert.equal(typeof text, 'string')
  assert.equal(sha(text), SHELL_BEFORE, 'expected the pinned source-rebuild shell')
  const index = at(text, SHELL_ANCHOR)
  return text.slice(0, index) + SHELL_NEW + text.slice(index + SHELL_ANCHOR.length)
}

export async function stageBuildTools() {
  const tools = await readbackTools({ typed: true })
  const patch = fileURLToPath(new URL('../regression/position/stage-no-action.mjs', import.meta.url))
  tools['stage-no-action.mjs'] = read(patch, 'e6a4f344bcb28bf6a34661e8212fd62505804e81a6fe4992bc0401b660c67369')
  const build = Buffer.from(withStageBuild(tools['assignment-build.mjs'].toString()))
  const shell = Buffer.from(withStageShell(tools['source-rebuild.sh'].toString()))
  assert.equal(sha(build), '43fd1017209dab859707d2f9a99870ebcab4f913ad5b752e87a1db7ce8ab335c')
  assert.equal(sha(shell), 'a7c752f3d49e699594fef21a2fb0f4edce9ac3e44124e710d93d031db77bc952')
  for (const input of [build, tools['stage-no-action.mjs']])
    execFileSync(process.execPath, ['--check', '--input-type=module'], { input })
  execFileSync('/bin/bash', ['-n'], { input: shell })
  return { ...tools, 'assignment-build.mjs': build, 'source-rebuild.sh': shell }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, space, mode] = process.argv
  assert.equal(process.argv.length, 5)
  const tools = await stageBuildTools()
  assert(['--verify', '--receipt'].includes(mode), 'source-82 is sealed evidence only')
  await stageTools(work, space, 'source-82', '--verify', () => tools, 'source-rebuild.sh')
  if (mode === '--receipt') {
    const { review82 } = await import('./candidate65.mjs')
    const { scope, contract, slots, changes } = await review82(work)
    console.log(JSON.stringify({ scope, ledger: contract.rows, slots, changes: changes.length,
      actions: contract.legs.map(leg => leg.actions), installed: false }))
  }
}
