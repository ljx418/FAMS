// 110 封存候选的纯函数：批次与文件名闸门、封存清单绑定、scope 复算。
// 不读工作区源码、不联网、无副作用；只被 bplus-check.mjs、stage-tools.mjs 与本包自测引用。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

// 封存身份：清单与补丁的固定摘要、字节与目标 scope；任一不符即失败，不得静默忽略。
export const SEALED_DRIVER = 'bplus-check.sh'
export const SEALED_JSON = 'bplus/candidate-99.json'
export const SEALED_JSON_SHA = '622502365af09b42ee67b51b1b74f65c6b52f4c6853edb6fd34b671439bd75c0'
export const SEALED_PATCH = 'bplus/candidate.patch'
export const SEALED_PATCH_SHA = '4047bb460c844cda78118dec8b846c20a9962e061b13875ae13d0ec2f561ee12'
export const SEALED_PATCH_BYTES = 266476
export const SEALED_SCOPE = 'c1bdb288d8017f0cfc8aedb9d7d616eddcd9e4075f1191806ad0f03e9b2f089c'
export const SEALED_FILES = 625
export const SEALED_INPUTS = 17
// 包内暂存名按约定用 candidate-99.patch；输入仍是工具模块旁的 bplus/candidate.patch。
export const SEALED_STAGED_NAME = 'candidate-99.patch'

export const REVIEW_LIMITS_KIB = Object.freeze({ 'inputs-108': 1200, 'inputs-109': 160, 'inputs-110': 80, 'inputs-111': 96 })

// G1 is already counted in used. Charge only its unspent allocation, plus P43 and this run.
export function checkBplusCapacity(used, sizes, staging, limit) {
  for (const n of [used, staging, limit]) assert(Number.isSafeInteger(n) && n >= 0)
  let headroom = 0
  let allocated = 0
  for (const [name, cap] of Object.entries(REVIEW_LIMITS_KIB)) {
    const kib = sizes[name]
    assert(Number.isSafeInteger(kib) && kib > 0 && kib < cap, 'missing or over-budget G1 directory: ' + name)
    headroom += cap - kib
    allocated += kib
  }
  assert(allocated <= used, 'G1 total is inconsistent with workspace use')
  const peakKiB = used + headroom + 416 + 192 + staging
  assert(Number.isSafeInteger(peakKiB) && peakKiB < limit,
    'R6a capacity: ' + peakKiB + ' KiB must be below ' + limit + ' KiB (G1 reserve ' + headroom + ', samples 416, logs 192)')
  return peakKiB
}
export const BASELINE_FILES = 621
export const BASELINE_SCOPE = 'f22766e133ecf06166828b50b68b4382702db44b9124667f3b5485c92381ddf8'

const BATCH_KINDS = 'controltrace|webproxy|image|slots|compact|inflight|ack|replay|source|browser|continuation|scope'
const TWO_DIGIT_BATCH = new RegExp('^(?:' + BATCH_KINDS + ')-\\d{2}$')
// 三位批号只给 bplus-check.sh 驱动的 source 批：100–999，禁止 001/010 之类的前导零写法。
const THREE_DIGIT_SOURCE_BATCH = /^source-[1-9]\d{2}$/
const STAGED_NAME = /^(?:[\w-]+\.(?:mjs|sh)|(?:phase-read-manifest|scope-contract)\.json|retained-kernel\.js|source-kit\.py)$/
const SOURCE_NAME = /^(backend|frontend)\/src\/[\w/-]+\.tsx?$/

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

// 基线钉子表：每行「sha256 两空格 名称」；重复或格式不符一律拒绝。
export function parsePins(text) {
  const pins = new Map()
  for (const line of String(text).trimEnd().split('\n')) {
    assert(/^[a-f0-9]{64} {2}\S+$/.test(line), 'pin line')
    const digest = line.slice(0, 64)
    const name = line.slice(66)
    assert(!pins.has(name), 'duplicate pin: ' + name)
    pins.set(name, digest)
  }
  return pins
}

// 用封存 inputs 复算 scope：621 个基线钉子里 13 件被改、4 件新增，不删；总数必须正好 625。
export function sealScope({ pins, inputs, additions }) {
  assert(pins instanceof Map && pins.size === BASELINE_FILES, 'baseline pins must be ' + BASELINE_FILES)
  assert(inputs !== null && typeof inputs === 'object' && !Array.isArray(inputs), 'sealed inputs must be an object')
  assert.equal(Object.keys(inputs).length, SEALED_INPUTS, 'sealed inputs must be exactly ' + SEALED_INPUTS)
  const next = new Map(pins)
  const added = []
  const modified = []
  for (const [name, digest] of Object.entries(inputs)) {
    assert.match(name, SOURCE_NAME, 'sealed input name')
    assert(/^[a-f0-9]{64}$/.test(digest), 'sealed input digest: ' + name)
    if (next.has(name)) {
      assert.notEqual(next.get(name), digest, 'unchanged sealed input: ' + name)
      modified.push(name)
    } else {
      assert(additions.has(name), 'unexpected new sealed input: ' + name)
      added.push(name)
    }
    next.set(name, digest)
  }
  assert.equal(added.length, 4, 'sealed additions must be 4')
  assert.equal(modified.length, 13, 'sealed modifications must be 13')
  assert.equal(next.size, SEALED_FILES, 'sealed files must be ' + SEALED_FILES)
  const scope = sha([...next.keys()].sort().map(name => next.get(name) + '  ' + name + '\n').join(''))
  return { scope, added, modified, names: next }
}

// 封存清单必须逐字段绑定：形状、件数、补丁身份与复算出的 scope 都要一致。
export function assertSealedSource(source, { pins, additions }) {
  assert(source !== null && typeof source === 'object' && !Array.isArray(source), 'sealed source must be an object')
  assert.deepEqual(Object.keys(source).sort(), ['files', 'inputs', 'patch', 'patchBytes', 'scope'], 'sealed source shape')
  assert.equal(source.files, SEALED_FILES, 'sealed files')
  assert.equal(source.patch, SEALED_PATCH_SHA, 'sealed patch digest')
  assert.equal(source.patchBytes, SEALED_PATCH_BYTES, 'sealed patch bytes')
  assert.equal(source.scope, SEALED_SCOPE, 'sealed scope')
  const sealed = sealScope({ pins, inputs: source.inputs, additions })
  assert.equal(sealed.scope, source.scope, 'sealed scope mismatch')
  return sealed
}

// 封存清单是外层对象：五个字段在 .source 里；外层不是对象或没有 source 一律拒绝。
export function assertSealedDocument(document, { pins, additions }) {
  assert(document !== null && typeof document === 'object' && !Array.isArray(document),
    'sealed document must be an object')
  assert(document.source !== null && typeof document.source === 'object' && !Array.isArray(document.source),
    'sealed document must carry a source object')
  return assertSealedSource(document.source, { pins, additions })
}

// 封存模式仍要给出含 17 键的 overlay：typecheck 与 bplus-bundle 靠 Object.keys(plan.overlay) 做覆盖断言。
// 摘要直接取自封存 inputs，不带工作区字节数；verify 侧再核键与摘要一致。
export function sealedOverlay(inputs) {
  assert(inputs !== null && typeof inputs === 'object' && !Array.isArray(inputs), 'sealed inputs must be an object')
  const overlay = {}
  for (const [name, digest] of Object.entries(inputs)) {
    assert.match(name, SOURCE_NAME, 'sealed overlay name')
    assert(/^[a-f0-9]{64}$/.test(digest), 'sealed overlay digest: ' + name)
    overlay[name] = { hash: digest }
  }
  assert.equal(Object.keys(overlay).length, SEALED_INPUTS, 'sealed overlay must have ' + SEALED_INPUTS + ' keys')
  return overlay
}

// 批号闸门：两位保持原兼容；三位只给 bplus-check.sh 驱动的 source 批，且必须是 100–999。
export function assertBatchAllowed(batch, driver) {
  assert(typeof batch === 'string' && batch.length > 0, 'batch must be a string')
  if (TWO_DIGIT_BATCH.test(batch)) return batch
  assert.equal(driver, SEALED_DRIVER, 'three-digit batch is only allowed for ' + SEALED_DRIVER)
  assert.match(batch, THREE_DIGIT_SOURCE_BATCH, 'three-digit batch must be source-100..999')
  return batch
}

// 暂存文件名闸门：原有白名单不变；封存补丁只允许 bplus-check.sh 驱动的 source 批带这一件精确文件名。
export function assertStagedNameAllowed(name, batch, driver) {
  if (STAGED_NAME.test(name)) return name
  assert.equal(name, SEALED_STAGED_NAME, 'unexpected staged file: ' + name)
  assert.equal(driver, SEALED_DRIVER, 'sealed patch is only allowed for ' + SEALED_DRIVER)
  assert.match(batch, /^source-/, 'sealed patch is only allowed for source batches')
  return name
}

// 换根装配：只有新批次的纯 --sealed-assembly 换根；旧 107 与其它模式保持原模式。
export const SEALED_ASSEMBLY_BATCH = '107'
export const SEALED_107_RECEIPT = 'bplus/assembly-107.json'
export const SEALED_107_RECEIPT_SHA = 'e771eac7d39425666207635348fc9898f99f8c7829aa6f982329de5559af6418'

// 分派只认批号与选项；三位限制只落在新装配路径上。
export function assemblyMode(id, option) {
  if (option !== '--sealed-assembly' || id === SEALED_ASSEMBLY_BATCH) return 'legacy'
  assert(/^[1-9]\d{2}$/.test(id), 'relocated assembly batch id must be 100..999')
  return 'relocated'
}

const refuse = (condition, message) => condition + ' || { echo "REFUSE: ' + message + '" >&2; exit 9; }'

// 绑定在挂载前 20 项与首次切目录之前：启动根取 pwd -P、驱动目录取 $0 的 realpath，须同根；
// 随后立即核审计件与全部暂存工具的本根规范路径，早于任何工具读取。
export function assemblyBindCommands(names) {
  return [
    'b107_root=$(pwd -P)',
    refuse('[[ -n "$b107_root" && -d "$b107_root" && ! -L "$b107_root" && "$(realpath -e "$b107_root")" == "$b107_root" ]]',
      'startup root is not canonical'),
    refuse('[[ -d "$b107_root/d47" && ! -L "$b107_root/d47" && -d "$b107_root/e48" && ! -L "$b107_root/e48" ]]',
      'startup root does not hold the pinned inputs'),
    'b107_tools=$(dirname "$(realpath -e "$0")")',
    refuse('[[ -d "$b107_tools" && ! -L "$b107_tools" && "$(realpath -e "$b107_tools")" == "$b107_tools" ]]',
      'driver directory is not canonical'),
    'b107_stage=$b107_root/e48/plan-a-integration',
    refuse('[[ -d "$b107_stage" && ! -L "$b107_stage" && "$(realpath -e "$b107_stage")" == "$b107_stage" ]]',
      'stage directory is not canonical'),
    refuse('[[ "$b107_tools" == "$b107_stage"/source-[1-9][0-9][0-9] ]]',
      'driver is not staged under the startup root'),
    ...relocatedToolGuards(names),
  ]
}

// 驱动 tools 行之后立即复核：早期工具读取前不得换根。
export function relocatedToolsPin() {
  return refuse('[[ "$tools" == "$b107_tools" ]]', 'driver tools do not come from the bound canonical root')
}

export function relocatedToolGuards(names) {
  assert(Array.isArray(names) && names.length > 0, 'relocated tools must be a non-empty array')
  return names.map(name => {
    assert.match(name, /^[A-Za-z0-9][\w.-]*$/, 'relocated tool name')
    const fixed = '$b107_tools/' + name
    return refuse('[[ -f "' + fixed + '" && ! -L "' + fixed + '" && "$(realpath -e "' + fixed + '")" == "' + fixed + '" ]]',
      name + ' is not a canonical tool file')
  })
}

export function relocatedRootGuards() {
  return [
    refuse('[[ -n "${b107_root:-}" && -n "${b107_tools:-}" && -n "${b107_stage:-}" ]]',
      'canonical root was not bound before the first directory change'),
    refuse('[[ -n "${inputs:-}" && -d "${inputs:-}" ]]', 'pinned inputs mount is missing'),
    refuse('[[ -d "$b107_stage" && ! -L "$b107_stage" && "$(realpath -e "$b107_stage")" == "$b107_stage" ]]',
      'stage directory changed after binding'),
    'b107_src=$b107_stage/source-100',
    refuse('[[ "$b107_src" != "$b107_tools" ]]', 'driver directory cannot be the source-100 directory'),
    refuse('[[ -d "$b107_src" && ! -L "$b107_src" && "$(realpath -e "$b107_src")" == "$b107_src" ]]',
      'source-100 is missing or not a canonical directory'),
  ]
}

export function relocatedSourceCommands(inputs) {
  assert(Array.isArray(inputs) && inputs.length > 0, 'relocated inputs must be a non-empty array')
  const lines = []
  for (const [name, digest, expected] of inputs) {
    assert.match(name, /^[A-Za-z0-9][\w.-]*$/, 'relocated input name')
    assert(/^[a-f0-9]{64}$/.test(digest), 'relocated input digest: ' + name)
    assert(Buffer.isBuffer(expected) && expected.length > 0, 'relocated input bytes: ' + name)
    assert.equal(sha(expected), digest, 'relocated input must match its digest: ' + name)
    const fixed = '$b107_src/' + name
    lines.push(
      refuse('[[ -f "' + fixed + '" && ! -L "' + fixed + '" && "$(realpath -e "' + fixed + '")" == "' + fixed + '" ]]',
        name + ' is missing or not a canonical file'),
      refuse('[[ "$(stat -c %h "' + fixed + '")" == 1 && $(( 8#$(stat -c %a "' + fixed + '") & 8#222 )) == 0 ]]',
        name + ' is not a read-only single-link file'),
      'head -c ' + (expected.length + 1) + ' "' + fixed + '" > "$r/work/bp/' + name + '"',
      refuse('[[ $(sha256sum "$r/work/bp/' + name + '" | cut -c1-64) == ' + digest + ' ]]',
        name + ' digest mismatch'))
  }
  return lines
}
// 新三位批号 >122 且 sealedHandoff：约束插在原头三行之后，外内两次最先运行；旧批与 F1 逐字节不变。
export function bindDriverPath(script, id, work, handoff) {
  if (!handoff || !/^[1-9][0-9]{2}$/.test(id) || Number(id) <= 122) {
    return script
  }
  const nl = String.fromCharCode(10), text = Buffer.from(script); let at = 0
  const parts = work.split('/')
  assert(parts[0] === '' && parts.slice(1).every(p => p !== '' &&
    p !== '.' && p !== '..' && /^[A-Za-z0-9._-]+$/.test(p)),
    'REFUSE: work path must be canonical')
  for (const line of ['#!/bin/bash',
    '# Isolated C84 assembly with ephemeral installed probes only.',
    'set -euo pipefail']) {
    const next = text.indexOf(nl, at)
    assert(next > 0 && text.toString('utf8', at, next) === line, 'REFUSE: head')
    at = next + 1
  }
  const bound = [
    "_bound_work='" + work + "'", "_bound_id='" + id + "'",
    refuse('[[ "$0" == /* ]]', 'driver path must be absolute'),
    refuse('[[ ! -L "$0" ]]', 'driver must not be a symlink'),
    refuse('[[ "$(pwd -P)" == "$_bound_work" ]]',
      'start root must equal the generated work root'),
    refuse('[[ "$(realpath -e "$0")" == ' +
      '"$_bound_work/e48/plan-a-integration/source-$_bound_id' +
      '/bplus-check.sh" ]]', 'driver must be the canonical path'),
  ].join(nl) + nl
  return Buffer.concat([text.subarray(0, at), Buffer.from(bound),
    text.subarray(at)])
}
