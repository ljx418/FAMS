// Small private tool sets use the same serial lock, capacity reserve and
// exclusive new-directory policy as the K11 controller.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { sha } from '../integration/plan.mjs'
import { usedKiB, withStageLock } from './stage-k11.mjs'
import { assertBatchAllowed, assertStagedNameAllowed } from './sealed-candidate.mjs'
import { k11LimitKiB } from './matrix.mjs'
import { BPLUS_LIMIT_KIB, bplusFullCharge } from './bplus-limit-152.mjs'

// A new entry may promote the parent directory from one block to an index.
// Account for its measured growth separately; never extend the child budget.
export const parentReserveKiB = 8
export function verifyAllocation({ before, after, size, child, parentGrowth }) {
  assert(parentGrowth >= 0 && parentGrowth <= parentReserveKiB)
  assert(child <= size)
  assert.equal(after - before, child + parentGrowth)
}

export async function stageTools(work, space, batch, mode, prepare, driver) {
  // 两位批号保持原兼容；三位只给 bplus-check.sh 驱动的 source 批（100–999），其它种类与旧驱动不放行。
  assertBatchAllowed(batch, driver)
  assert(['--check', '--stage', '--verify'].includes(mode))
  await withStageLock(work, space, async (root, checkLock) => {
    const dir = root + '/' + batch
    const inputs = await prepare(work)
    checkLock()
    const files = Object.keys(inputs)
    for (const name of files) {
      // 原白名单不变；封存补丁只允许 bplus-check.sh 驱动的 source 批带这一件精确文件名。
      assertStagedNameAllowed(name, batch, driver)
      assert(Buffer.isBuffer(inputs[name]))
    }
    const used = usedKiB(work, space)
    const size = files.reduce((total, name) => total + 4 * Math.ceil(inputs[name].length / 4096), 4)
    const info = { used, size, driver: sha(inputs[driver]),
      files: Object.fromEntries(files.map(name => [name, sha(inputs[name])])) }
    if (mode !== '--verify') {
      assert.equal(fs.lstatSync(dir, { throwIfNoEntry: false }), undefined)
      assert(used + size + parentReserveKiB + 192 < (bplusFullCharge(batch, driver) ? BPLUS_LIMIT_KIB : k11LimitKiB), 'insufficient reserve for controller and receipts')
      if (mode === '--check') return console.log(JSON.stringify(info))
      const disk = fs.statfsSync(root)
      assert(disk.bavail * disk.bsize > 1024 ** 3)
      checkLock()
      const blocks = name => fs.lstatSync(name).blocks / 2
      const parent = blocks(root)
      fs.mkdirSync(dir, { mode: 0o700 })
      for (const name of files)
        fs.writeFileSync(dir + '/' + name, inputs[name], { flag: 'wx', mode: 0o400 })
      verifyAllocation({ before: used, after: usedKiB(work, space), size,
        child: files.reduce((sum, name) => sum + blocks(dir + '/' + name), blocks(dir)),
        parentGrowth: blocks(root) - parent })
    }
    assert.equal(fs.realpathSync(dir), dir)
    assert.deepEqual(fs.readdirSync(dir).sort(), files.sort())
    for (const name of files) {
      const file = dir + '/' + name
      assert.equal(fs.realpathSync(file), file)
      assert(fs.lstatSync(file).isFile())
      assert.equal(sha(fs.readFileSync(file)), sha(inputs[name]))
    }
    console.log(JSON.stringify(info))
  })
}
