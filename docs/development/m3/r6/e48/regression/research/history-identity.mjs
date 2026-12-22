// D47f test only. Time one file-system request between admission and Prisma;
// no replacement of the installed handler, file API or query client.
import assert from 'node:assert/strict'
import { createHook } from 'node:async_hooks'
import { renameSync, statSync, writeFileSync } from 'node:fs'
import { databaseFence } from '../dist/services/runtime/serverAdmission.js'

export function fileWindow() {
  const windows = []
  let active
  const hook = createHook({
    init(id,type) {
      if (active && type === 'FSREQPROMISE')
        active.push({id,begin:process.hrtime.bigint()})
    },
    before(id) {
      const file = active?.find(f=>f.id === id)
      if (file) file.end = process.hrtime.bigint()
    },
  })
  return {
    begin() {
      assert.equal(active,undefined)
      active = []
      hook.enable()
    },
    end() {
      hook.disable()
      const files = active
      active = undefined
      assert.equal(files.length,1)
      windows.push(files[0])
    },
    take(start,stop,writer) {
      const file = windows.shift()
      assert(file && file.begin >= start + BigInt(writer))
      assert(file.end > file.begin && file.end <= stop)
      return Number(file.end-file.begin)
    },
    close() {
      hook.disable()
      assert.equal(active,undefined)
      assert.equal(windows.length,0)
    },
  }
}

// Only the polling implementation differs. Keep dev/ino and bigint identical.
async function directProbe(path) {
  const start = statSync(path, {bigint:true})
  return async () => {
    const now = statSync(path, {bigint:true})
    return now.isFile() && now.dev === start.dev && now.ino === start.ino
  }
}

export async function probePairs(db) {
  assert.equal(db,'/work/C/test.db')
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
  const probes = [databaseFence,directProbe]
  const marker = '/tmp/identity-only'
  writeFileSync(marker,'pin',{flag:'wx'})
  const controls = await Promise.all(probes.map(p=>p(marker)))
  const check = async expected=>{
    for (const current of controls)
      assert.equal(await current().catch(e=>{assert.equal(e.code,'ENOENT');return 'missing'}),expected)
  }
  await check(true)
  renameSync(marker,marker+'.old')
  await check('missing')
  writeFileSync(marker,'pin',{flag:'wx'})
  await check(false)
  renameSync(marker,marker+'.new')
  renameSync(marker+'.old',marker)
  await check(true)

  const checks = await Promise.all(probes.map(p=>p(db)))
  const pairs = []
  for (let i=0;i<110;i++) {
    const row = [i%2]
    for (const j of [i%2,1-i%2]) {
      const start = process.hrtime.bigint()
      const ok = await checks[j]()
      row[j+1] = Number(process.hrtime.bigint()-start)
      assert.equal(ok,true)
    }
    pairs.push(row)
  }
  console.log('E48_HISTORY_FENCE '+JSON.stringify({controls:[true,'missing',false,true],pairs}))
}
