// 110 封存候选纯函数自测（不写盘、不联网、不跑真实 git）：批次与文件名闸门、清单绑定与 scope 复算。
// 只用本包模块；封存清单与补丁实物在总控端，这里只用合成钉子表覆盖判定与拒绝路径。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  BASELINE_FILES, BASELINE_SCOPE, SEALED_DRIVER, SEALED_FILES, SEALED_INPUTS, SEALED_JSON, SEALED_JSON_SHA,
  SEALED_PATCH, SEALED_PATCH_BYTES, SEALED_PATCH_SHA, SEALED_SCOPE, SEALED_STAGED_NAME,
  assertBatchAllowed, assertSealedDocument, assertSealedSource, assertStagedNameAllowed, parsePins, sealScope,
  sealedOverlay, checkBplusCapacity,
} from './sealed-candidate.mjs'

const digest = text => createHash('sha256').update(text).digest('hex')

const g1 = { 'inputs-108': 1192, 'inputs-109': 144, 'inputs-110': 68, 'inputs-111': 80 }
test('B+ charges four remaining G1 allocations and P43 before staging or verifying', () => {
  assert.equal(checkBplusCapacity(140456, g1, 84 + 8, 141384), 141208)
  assert.equal(checkBplusCapacity(140576, g1, 84 + 8, 141384), 141328)
  assert.throws(() => checkBplusCapacity(140696, g1, 56 + 8, 141384), /141420 KiB/)
  assert.throws(() => checkBplusCapacity(140788, g1, 56 + 8, 141384), /141512 KiB/)
  assert.equal(checkBplusCapacity(140723, g1, 0, 141384), 141383)
  assert.throws(() => checkBplusCapacity(140724, g1, 0, 141384), /below 141384/)
})

test('B+ rejects unknown or over-limit inputs; filling a booked slot does not change the peak', () => {
  for (const value of [undefined, NaN, 0, -1, 4.5, 80, 84])
    assert.throws(() => checkBplusCapacity(140456, { ...g1, 'inputs-110': value }, 92, 141384), /inputs-110/)
  assert.equal(checkBplusCapacity(140460, { ...g1, 'inputs-111': 84 }, 92, 141384), 141208)
  assert.throws(() => checkBplusCapacity(100, g1, 0, 141384), /inconsistent/)
})

// 合成 621 个基线钉子 + 17 件变化（13 改 4 增，不删）。
const pins = new Map()
for (let index = 0; index < BASELINE_FILES; index++) pins.set('backend/src/m' + index + '.ts', digest('base-' + index))
const additions = new Set(['backend/src/new1.ts', 'backend/src/new2.ts', 'frontend/src/new3.tsx', 'frontend/src/new4.ts'])
const inputs = {}
for (let index = 0; index < 13; index++) inputs['backend/src/m' + index + '.ts'] = digest('next-' + index)
for (const name of additions) inputs[name] = digest('next-' + name)

test('封存身份固定：清单、补丁、字节、件数与 scope', () => {
  assert.equal(SEALED_JSON, 'bplus/candidate-99.json')
  assert.equal(SEALED_JSON_SHA, '622502365af09b42ee67b51b1b74f65c6b52f4c6853edb6fd34b671439bd75c0')
  assert.equal(SEALED_PATCH, 'bplus/candidate.patch')
  assert.equal(SEALED_PATCH_SHA, '4047bb460c844cda78118dec8b846c20a9962e061b13875ae13d0ec2f561ee12')
  assert.equal(SEALED_PATCH_BYTES, 266476)
  assert.equal(SEALED_SCOPE, 'c1bdb288d8017f0cfc8aedb9d7d616eddcd9e4075f1191806ad0f03e9b2f089c')
  assert.equal(SEALED_FILES, 625)
  assert.equal(SEALED_INPUTS, 17)
  assert.equal(BASELINE_FILES, 621)
  assert.equal(BASELINE_SCOPE, 'f22766e133ecf06166828b50b68b4382702db44b9124667f3b5485c92381ddf8')
  assert.equal(SEALED_STAGED_NAME, 'candidate-99.patch')
  assert.equal(SEALED_DRIVER, 'bplus-check.sh')
  assert.equal(Object.keys(inputs).length, SEALED_INPUTS)
})

test('钉子表解析：格式与重复一律拒绝', () => {
  const text = [digest('a') + '  backend/src/a.ts', digest('b') + '  frontend/src/b.tsx'].join('\n')
  const map = parsePins(text)
  assert.equal(map.size, 2)
  assert.equal(map.get('backend/src/a.ts'), digest('a'))
  assert.equal(parsePins(text + '\n').size, 2)
  assert.throws(() => parsePins(text + '\n' + digest('a') + '  backend/src/a.ts'), /duplicate pin/)
  assert.throws(() => parsePins('short  backend/src/a.ts'), /pin line/)
  assert.throws(() => parsePins(digest('a') + ' backend/src/a.ts'), /pin line/)
})

test('scope 复算：621 钉子里 13 改 4 增、不删，总数 625', () => {
  const sealed = sealScope({ pins, inputs, additions })
  assert.equal(sealed.added.length, 4)
  assert.equal(sealed.modified.length, 13)
  assert.equal(sealed.names.size, SEALED_FILES)
  assert.match(sealed.scope, /^[a-f0-9]{64}$/)
  // 顺序无关，逐字节敏感。
  const reversed = Object.fromEntries(Object.entries(inputs).reverse())
  assert.equal(sealScope({ pins, inputs: reversed, additions }).scope, sealed.scope)
  const tampered = { ...inputs, 'backend/src/m0.ts': digest('other') }
  assert.notEqual(sealScope({ pins, inputs: tampered, additions }).scope, sealed.scope)
})

test('缺件、多件、未变化、未知新件与坏摘要一律拒绝', () => {
  const dropped = { ...inputs }
  delete dropped['backend/src/m0.ts']
  assert.throws(() => sealScope({ pins, inputs: dropped, additions }), /sealed inputs must be exactly 17/)
  assert.throws(() => sealScope({ pins, inputs: { ...inputs, 'backend/src/m13.ts': digest('x') }, additions }),
    /sealed inputs must be exactly 17/)
  const unchanged = { ...inputs, 'backend/src/m0.ts': pins.get('backend/src/m0.ts') }
  assert.throws(() => sealScope({ pins, inputs: unchanged, additions }), /unchanged sealed input/)
  const stranger = { ...inputs }
  delete stranger['backend/src/new1.ts']
  stranger['backend/src/stranger.ts'] = digest('x')
  assert.throws(() => sealScope({ pins, inputs: stranger, additions }), /unexpected new sealed input/)
  assert.throws(() => sealScope({ pins: new Map([...pins].slice(1)), inputs, additions }), /baseline pins must be 621/)
  assert.throws(() => sealScope({ pins, inputs: { ...inputs, 'backend/src/m0.ts': 'zz' }, additions }),
    /sealed input digest/)
  const badName = { ...inputs }
  delete badName['backend/src/m0.ts']
  badName['backend/src/bad name.ts'] = digest('x')
  assert.throws(() => sealScope({ pins, inputs: badName, additions }), /sealed input name/)
  assert.throws(() => sealScope({ pins, inputs: null, additions }), /sealed inputs must be an object/)
})

test('封存清单逐字段绑定：形状、件数、补丁身份与复算 scope', () => {
  const source = { scope: SEALED_SCOPE, files: SEALED_FILES, patch: SEALED_PATCH_SHA,
    patchBytes: SEALED_PATCH_BYTES, inputs }
  // 合成 inputs 复算不出封存 scope，必须拒绝（通过路径需要总控端的真实清单）。
  assert.throws(() => assertSealedSource(source, { pins, additions }), /sealed scope mismatch/)
  assert.throws(() => assertSealedSource({ ...source, files: 624 }, { pins, additions }), /sealed files/)
  assert.throws(() => assertSealedSource({ ...source, patch: 'a'.repeat(64) }, { pins, additions }),
    /sealed patch digest/)
  assert.throws(() => assertSealedSource({ ...source, patchBytes: 1 }, { pins, additions }), /sealed patch bytes/)
  assert.throws(() => assertSealedSource({ ...source, scope: 'b'.repeat(64) }, { pins, additions }), /sealed scope/)
  assert.throws(() => assertSealedSource({ ...source, extra: 1 }, { pins, additions }), /sealed source shape/)
  const { files, ...missingFiles } = source
  assert.throws(() => assertSealedSource(missingFiles, { pins, additions }), /sealed source shape/)
  assert.throws(() => assertSealedSource({ ...source, inputs: null }, { pins, additions }),
    /sealed inputs must be an object/)
})

test('封存清单外层对象与 17 键 overlay：外层形状与摘要一致', () => {
  const source = { scope: SEALED_SCOPE, files: SEALED_FILES, patch: SEALED_PATCH_SHA,
    patchBytes: SEALED_PATCH_BYTES, inputs }
  // 合成 inputs 复算不出封存 scope，必须拒绝（通过路径需要总控端的真实清单）。
  assert.throws(() => assertSealedDocument({ source }, { pins, additions }), /sealed scope mismatch/)
  assert.throws(() => assertSealedDocument(source, { pins, additions }),
    /sealed document must carry a source object/)
  assert.throws(() => assertSealedDocument(null, { pins, additions }), /sealed document must be an object/)
  assert.throws(() => assertSealedDocument({ source: null }, { pins, additions }),
    /sealed document must carry a source object/)
  const overlay = sealedOverlay(inputs)
  assert.equal(Object.keys(overlay).length, SEALED_INPUTS)
  assert.deepEqual(Object.keys(overlay).sort(), Object.keys(inputs).sort())
  for (const [name, value] of Object.entries(inputs)) assert.equal(overlay[name].hash, value)
  assert.throws(() => sealedOverlay({ ...inputs, 'backend/src/m13.ts': digest('x') }),
    /sealed overlay must have 17 keys/)
  assert.throws(() => sealedOverlay({ ...inputs, 'backend/src/m0.ts': 'zz' }), /sealed overlay digest/)
})

test('批号闸门：两位兼容；三位只给 bplus-check.sh 的 source 批 100–999', () => {
  for (const batch of ['source-86', 'source-99', 'webproxy-01', 'scope-07']) {
    assert.equal(assertBatchAllowed(batch, 'other.sh'), batch)
  }
  for (const batch of ['source-100', 'source-101', 'source-999']) {
    assert.equal(assertBatchAllowed(batch, SEALED_DRIVER), batch)
  }
  for (const batch of ['source-001', 'source-010', 'source-099', 'source-1000', 'source-1']) {
    assert.throws(() => assertBatchAllowed(batch, SEALED_DRIVER), /three-digit batch must be source-100\.\.999/)
  }
  assert.throws(() => assertBatchAllowed('source-100', 'other.sh'), /only allowed for bplus-check\.sh/)
  assert.throws(() => assertBatchAllowed('webproxy-100', SEALED_DRIVER), /three-digit batch must be source-100\.\.999/)
  assert.throws(() => assertBatchAllowed('', SEALED_DRIVER), /batch must be a string/)
})

test('暂存文件名闸门：原白名单不变；封存补丁只给 bplus-check.sh 的 source 批', () => {
  for (const name of ['bplus-verify.mjs', 'bplus-check.sh', 'phase-read-manifest.json',
    'scope-contract.json', 'retained-kernel.js', 'source-kit.py']) {
    assert.equal(assertStagedNameAllowed(name, 'source-99', 'other.sh'), name)
  }
  assert.equal(assertStagedNameAllowed(SEALED_STAGED_NAME, 'source-99', SEALED_DRIVER), SEALED_STAGED_NAME)
  assert.equal(assertStagedNameAllowed(SEALED_STAGED_NAME, 'source-100', SEALED_DRIVER), SEALED_STAGED_NAME)
  assert.throws(() => assertStagedNameAllowed(SEALED_STAGED_NAME, 'source-99', 'other.sh'),
    /only allowed for bplus-check\.sh/)
  assert.throws(() => assertStagedNameAllowed(SEALED_STAGED_NAME, 'webproxy-01', SEALED_DRIVER),
    /only allowed for source batches/)
  for (const name of ['candidate.patch', 'candidate-99.patch.bak', 'candidate.patches', 'evil.exe', '../candidate-99.patch']) {
    assert.throws(() => assertStagedNameAllowed(name, 'source-99', SEALED_DRIVER), /unexpected staged file/)
  }
})
