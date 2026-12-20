import assert from 'node:assert/strict'
import test from 'node:test'
import { waitForWall } from './wall-clock.ts'

test('already due or late: sample immediately; never backdate', async () => {
  for (const start of [50_025, 60_000]) {
    const receipt = await waitForWall(50_025, assert.fail, () => start, () => 0)
    assert.deepEqual(receipt, { start, target: 50_025, wakes: [] })
  }
})

test('early timeout consumes only the remaining wall time, not another request', async () => {
  let wall = 0, mono = 0
  const delays = []
  const receipt = await waitForWall(50_025, async ms => {
    delays.push(ms)
    mono += ms
    wall += ms - (delays.length === 1 ? 1_561 : 0)
  }, () => wall, () => mono)
  assert.deepEqual(delays, [50_025, 1_561])
  assert.deepEqual(receipt.wakes, [{ wall: 48_464, elapsed: 50_025 }, { wall: 50_025, elapsed: 51_586 }])
})

test('stall, overrun, invalid samples and cancelled delay reject', async () => {
  let count = 0
  await assert.rejects(waitForWall(10, async () => ++count, () => 0, () => 0), /did not advance/)
  assert.equal(count, 8)
  let wall = 0
  await assert.rejects(waitForWall(10, async () => { wall = 4_011 }, () => wall, () => wall), /out of budget/)
  await assert.rejects(waitForWall(NaN, assert.fail), /invalid clock/)
  await assert.rejects(waitForWall(10, async () => { throw Error('cancelled') }, () => 0), /cancelled/)
})
