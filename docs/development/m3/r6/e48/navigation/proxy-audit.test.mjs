// 纯自测（不实跑）：只核 proxy-audit 的本版 web 选择与严格字段闸门。
// 布局自适应：只读同目录 proxy-audit.mjs 源码并抽取两个纯函数实跑，不加载任何运行时依赖。
// 不模拟任何真实代理日志、不声称任何真实批次通过；实物验收由总控用私有日志完成。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { S1_CONTROL_TARGET } from '../controller/s1-target.mjs'
import { CAPTURE_ORDER, HISTORY_CONTROL_TARGET, HISTORY_TABLE } from '../controller/history-target.mjs'

const source = readFileSync(fileURLToPath(new URL('./proxy-audit.mjs', import.meta.url)), 'utf8')

const grab = name => {
  const found = source.match(new RegExp('(?:export )?(?:async )?function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'))
  assert(found, name + ' must exist in proxy-audit.mjs')
  return found[0].replace(/^export /, '')
}

const { sealedWebTargets, sealedWebFields } = new Function('CAPTURE_ORDER', 'assert', 'S1_CONTROL_TARGET', 'HISTORY_CONTROL_TARGET',
  grab('sealedWebTargets') + '\n' + grab('sealedWebFields')
  + '\nreturn { sealedWebTargets, sealedWebFields }')(CAPTURE_ORDER, assert, S1_CONTROL_TARGET, HISTORY_CONTROL_TARGET)

// expected() 的 K11 缺省值：必须保持原样，且不得被当作任何本版目标的期望。
const K11_DEFAULT_INDEX_C = 'e68f56e615510a9874cb37e8b526104f19d710a97387a7235a58fa668c5b12b5'
const K11_DEFAULT_C = 9372225
const K11_DEFAULT_R = 8412382

const digest = ch => ch.repeat(64)
const manifest = (indexC, C, R) => ({ web: { indexC, C, R } })
const OLD_TARGETS = ['K11', 'K11L', 'K11LR', 'C48', 'C60', 'C65', 'C69', 'C73', 'C84']

test('本版 web 目标集合：只有 B107、S126、HIST、CAP137、CAP144、CAP151、CAP175、CAP185、CAP242，其余旧版逐字不改', () => {
  assert.equal(S1_CONTROL_TARGET, 'S126')
  assert.equal(HISTORY_CONTROL_TARGET, 'HIST')
  assert.deepEqual([...sealedWebTargets()].sort(), ['B107', 'CAP137', 'CAP144', 'CAP151', 'CAP175', 'CAP185', 'CAP242', 'HIST', 'S126'])
  for (const old of OLD_TARGETS) assert.equal(sealedWebTargets().has(old), false, old)
  // 接线恰好一处，且旧的「只认 B107」写法已消失。
  assert.equal(source.split(
    'sealedWebTargets().has(target) ? sealedWebFields(target, controlManifest(target)) : undefined').length - 1, 1)
  assert.equal(source.split("target === 'B107' ? controlManifest(target).web : undefined").length - 1, 0)
  assert.equal(source.split('function sealedWebFields(target, manifest) {').length - 1, 1)
})

test('正例：本版目标各按自己的已核 web 取值，互不串用', () => {
  const b107 = manifest(digest('a'), 9372225, 8412382)
  const s126 = manifest(digest('b'), 9398165, 8438384)
  const hist = manifest(digest('c'), 9500000, 8600000)
  assert.deepEqual(sealedWebFields('B107', b107), b107.web)
  assert.deepEqual(sealedWebFields(S1_CONTROL_TARGET, s126), s126.web)
  assert.deepEqual(sealedWebFields(HISTORY_CONTROL_TARGET, hist), hist.web)
  assert.deepEqual(sealedWebFields('CAP137', hist), hist.web)
  assert.deepEqual(sealedWebFields('CAP144', hist), hist.web)
  const channel = manifest(digest('d'), 9400559, 8440778)
  assert.deepEqual(sealedWebFields('CAP151', channel), channel.web)
  assert.notDeepEqual(sealedWebFields('CAP151', channel), hist.web)

  assert.deepEqual(sealedWebFields('CAP175', channel), channel.web)
  assert.notDeepEqual(sealedWebFields('CAP175', channel), hist.web)
  assert.deepEqual(sealedWebFields('CAP185', channel), channel.web)
  assert.deepEqual(sealedWebFields('CAP242', channel), channel.web)
  // 返回本版对象本身，不得回落成 K11 缺省。
  assert.notDeepEqual(sealedWebFields(HISTORY_CONTROL_TARGET, hist),
    { indexC: K11_DEFAULT_INDEX_C, C: K11_DEFAULT_C, R: K11_DEFAULT_R })
  assert.notDeepEqual(sealedWebFields(S1_CONTROL_TARGET, s126),
    { indexC: K11_DEFAULT_INDEX_C, C: K11_DEFAULT_C, R: K11_DEFAULT_R })
})

test('非本版目标不取 web：不触碰 manifest，保持原缺省行为', () => {
  for (const old of OLD_TARGETS) {
    assert.equal(sealedWebTargets().has(old), false, old)
    assert.throws(() => sealedWebFields(old, null), /not a sealed web target/, old)
    assert.throws(() => sealedWebFields(old, manifest(digest('a'), 1, 2)), /not a sealed web target/, old)
  }
  assert.throws(() => sealedWebFields(undefined, null), /not a sealed web target/)
  assert.throws(() => sealedWebFields('hist', null), /not a sealed web target/)
})

test('反例：缺字段、坏字段与非对象一律拒绝，不得降级到 K11 缺省', () => {
  const ok = manifest(digest('a'), 1, 2).web
  const bad = [
    ['no manifest', null],
    ['undefined manifest', undefined],
    ['array manifest', []],
    ['string manifest', 'x'],
    ['number manifest', 7],
    ['no web', {}],
    ['null web', { web: null }],
    ['array web', { web: [] }],
    ['string web', { web: 'x' }],
    ['number web', { web: 7 }],
    ['missing indexC', { web: { C: 1, R: 2 } }],
    ['missing C', { web: { indexC: digest('a'), R: 2 } }],
    ['missing R', { web: { indexC: digest('a'), C: 1 } }],
    ['short indexC', { web: { ...ok, indexC: 'a'.repeat(63) } }],
    ['long indexC', { web: { ...ok, indexC: 'a'.repeat(65) } }],
    ['upper indexC', { web: { ...ok, indexC: 'A'.repeat(64) } }],
    ['non-hex indexC', { web: { ...ok, indexC: 'z'.repeat(64) } }],
    ['numeric indexC', { web: { ...ok, indexC: 1 } }],
    ['null indexC', { web: { ...ok, indexC: null } }],
    ['float C', { web: { ...ok, C: 1.5 } }],
    ['zero C', { web: { ...ok, C: 0 } }],
    ['negative C', { web: { ...ok, C: -1 } }],
    ['string C', { web: { ...ok, C: '1' } }],
    ['NaN C', { web: { ...ok, C: NaN } }],
    ['unsafe R', { web: { ...ok, R: Number.MAX_SAFE_INTEGER + 2 } }],
    ['float R', { web: { ...ok, R: 2.5 } }],
    ['null R', { web: { ...ok, R: null } }],
  ]
  for (const [label, value] of bad) {
    assert.throws(() => sealedWebFields('CAP137', value), /sealed web/, label)
    assert.throws(() => sealedWebFields(HISTORY_CONTROL_TARGET, value), /sealed web/, label)
    assert.throws(() => sealedWebFields(S1_CONTROL_TARGET, value), /sealed web/, label)
    assert.throws(() => sealedWebFields('B107', value), /sealed web/, label)
  }
})

test('对照：K11 缺省保持原样，且与已核 127 的 web 不同，缺省不得被当作本版期望', () => {
  assert.ok(source.includes(K11_DEFAULT_INDEX_C), 'K11 indexC default must stay byte identical')
  assert.ok(source.includes('C = 9372225'), 'K11 C default must stay byte identical')
  assert.ok(source.includes('R = 8412382'), 'K11 R default must stay byte identical')
  const hist = HISTORY_TABLE.web
  assert.deepEqual(hist, { indexC: '254caf0d96572a2b0c01c7dc968850e009e91a0ec791eeaafbf22dd1280c3c65',
    C: 9398165, R: 8438384 })
  assert.notEqual(hist.indexC, K11_DEFAULT_INDEX_C)
  assert.notEqual(hist.C, K11_DEFAULT_C)
  assert.notEqual(hist.R, K11_DEFAULT_R)
  // 已核 127 的 web 必须逐字段通过本闸门。
  assert.deepEqual(sealedWebFields(HISTORY_CONTROL_TARGET, { web: hist }), hist)
})
