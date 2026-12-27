// Exercise the same capacity calculation used before staging and verification.
import test from 'node:test'
import assert from 'node:assert/strict'
import { checkBplusCapacity, SEALED_DRIVER } from './sealed-candidate.mjs'
import { k11LimitKiB as K11 } from './matrix.mjs'
import { BPLUS_DRIVER, BPLUS_LIMIT_KIB, BPLUS_RESERVE_KIB, BPLUS_TOTAL_KIB, bplusFullCharge } from './bplus-limit-152.mjs'

const G1 = { 'inputs-108': 1192, 'inputs-109': 144, 'inputs-110': 68, 'inputs-111': 80 }

const peakKiB = (used, sizes, staging) => checkBplusCapacity(used, sizes, staging, Number.MAX_SAFE_INTEGER)
const limitFor = (batch, driver) => bplusFullCharge(batch, driver) ? BPLUS_LIMIT_KIB : K11
const capacityOk = (used, sizes, staging, batch, driver) => {
  try {
    checkBplusCapacity(used, sizes, staging, limitFor(batch, driver))
    return true
  } catch (error) {
    if (error.code !== 'ERR_ASSERTION' || !error.message.startsWith('R6a capacity:')) throw error
    return false
  }
}

test('152 MiB 减 6072 余量得 149576 KiB 严格上限', () => {
  assert.equal(BPLUS_TOTAL_KIB, 155648)
  assert.equal(BPLUS_RESERVE_KIB, 6072)
  assert.equal(BPLUS_LIMIT_KIB, 149576)
  assert.equal(BPLUS_DRIVER, SEALED_DRIVER)
  assert.equal(K11, 141384)
})

test('只认 bplus-check.sh 驱动的 source-100..999', () => {
  for (const id of ['100', '107', '123', '999'])
    assert.equal(bplusFullCharge('source-' + id, BPLUS_DRIVER), true, id)
  for (const id of ['48', '99', '0100', '1000', '1e2', ''])
    assert.equal(bplusFullCharge('source-' + id, BPLUS_DRIVER), false, id)
  assert.equal(bplusFullCharge('source-107', 'other.sh'), false)
  assert.equal(bplusFullCharge('candidate-99', BPLUS_DRIVER), false)
  assert.equal(bplusFullCharge('source-107 ', BPLUS_DRIVER), false)
})

test('不接收调用方限额', () => {
  assert.equal(bplusFullCharge.length, 2)
  assert.throws(() => bplusFullCharge('source-107', BPLUS_DRIVER, 1), /no caller limit/)
})

test('两位批号与旧驱动保持 k11LimitKiB 旧例', () => {
  for (const [batch, driver] of [['source-99', BPLUS_DRIVER], ['source-107', 'other.sh']]) {
    assert.equal(peakKiB(140456, G1, 92), 141208)
    assert.equal(capacityOk(140456, G1, 92, batch, driver), true)
    assert.equal(capacityOk(140576, G1, 92, batch, driver), true)
    assert.equal(capacityOk(140696, G1, 64, batch, driver), false)
    assert.equal(capacityOk(140788, G1, 64, batch, driver), false)
    assert.equal(capacityOk(140723, G1, 0, batch, driver), true)
    assert.equal(capacityOk(140724, G1, 0, batch, driver), false)
  }
})

test('B+ 完整计费 149575 通过、149576 拒绝', () => {
  assert.equal(peakKiB(148915, G1, 0), 149575)
  assert.equal(capacityOk(148915, G1, 0, 'source-107', BPLUS_DRIVER), true)
  assert.equal(peakKiB(148916, G1, 0), 149576)
  assert.equal(capacityOk(148916, G1, 0, 'source-107', BPLUS_DRIVER), false)
  assert.equal(peakKiB(148823, G1, 92), 149575)
  assert.equal(capacityOk(148823, G1, 92, 'source-107', BPLUS_DRIVER), true)
  assert.equal(capacityOk(148824, G1, 92, 'source-107', BPLUS_DRIVER), false)
  assert.equal(capacityOk(148915, G1, 0, 'source-999', BPLUS_DRIVER), true)
})

test('非 B+ 不扩大：同一 149575 在旧上限下仍拒', () => {
  assert.equal(capacityOk(148915, G1, 0, 'source-107', 'other.sh'), false)
  assert.equal(capacityOk(148915, G1, 0, 'source-99', BPLUS_DRIVER), false)
})
