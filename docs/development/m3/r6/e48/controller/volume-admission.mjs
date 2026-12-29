// Read-only accounting. A capacity result never authorizes a launch or retirement.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const old = new URL('../../retirement/transaction/chain-results.json',import.meta.url)
const receipt = 'a2080bdd3d0b10d96e655cd33276de233cb4f9e4721ec34499446e30170ce3a7'
// E48 Windows synthetic roots only. The amendment does not increase the
// per-run peak, release existing roots or change the WSL accounting pool.
const capKiB = 343 * 1024
const peakKiB = 89 * 1024
const retainedHeadroomKiB = 91848 - peakKiB
const prefix = /^fams-r6-[0-9a-f]{8}$/
const total = xs => xs.reduce((s,x) => s+x,0)

export function evidence() {
  const bytes = fs.readFileSync(old)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),receipt)
  const {host:{checks}} = JSON.parse(bytes)
  const last = checks.at(-1)
  assert.deepEqual(last,checks.at(-2))
  assert(prefix.test(last.name))
  assert.deepEqual(last.counts,{files:4958,dirs:241})
  return last
}

// Never coerce a v9fs file index to a JS Number. Adjacent Windows IDs can
// round to the same Number while referring to different objects.
// A RAM rehearsal uses an empty private directory prepared by the operator.
// Never accept an arbitrary mount path or promote this to deployment timing.
export function rehearsalRoot(id, name) {
  assert(typeof id === 'string' && /^[1-9]\d\d$/.test(id) && Number(id) >= 199, 'VOLUME_BATCH')
  assert(typeof name === 'string' && /^fams-r6-e48-\d{3}-[A-Za-z0-9]{6}$/.test(name) &&
    name.startsWith('fams-r6-e48-' + id + '-'), 'VOLUME_NAME')
  return '/dev/shm/' + name
}

export function identity(st) {
  assert.equal(typeof st.dev,'bigint')
  assert.equal(typeof st.ino,'bigint')
  assert(st.dev>0n && st.ino>0n && st.isDirectory() && !st.isSymbolicLink())
  return [String(st.dev),String(st.ino)]
}

export function assess(before, after, blocks) {
  assert.deepEqual(after,before,'changed volume roots')
  const pin = evidence()
  assert(Array.isArray(before) && before.length > 0 && before.length === blocks.length)
  const names = new Set(), ids = new Set()
  for (const {name,id} of before) {
    assert.equal(typeof name,'string')
    assert(prefix.test(name) && !names.has(name))
    assert(Array.isArray(id) && id.length===2 &&
      id.every(x => typeof x==='string' && /^[1-9][0-9]*$/.test(x)))
    assert(!ids.has(id.join(':')),'duplicate root')
    ids.add(id.join(':'))
    names.add(name)
  }
  assert(blocks.every(b => Number.isSafeInteger(b) && b >= 0))
  assert(Number.isSafeInteger(total(blocks)))
  const at = before.findIndex(x=>x.name===pin.name)
  const id = before[at]?.id
  const usedKiB = Math.ceil(total(blocks) / 2)
  const freeKiB = capKiB - usedKiB
  const shortageKiB = Math.max(0,peakKiB + retainedHeadroomKiB - freeKiB)
  return {
    scope:'metadata-only', historicalReceipt:receipt, roots:before.length,
    originalDevice:pin.id[0], observedDevice:id?.[0]??null,
    matchesOriginalIndex:id?.[1]===pin.id[1],
    matchesOriginalIdentity:id?.[0]===pin.id[0] && id[1]===pin.id[1],
    historicalKiB:at<0?null:Math.ceil(blocks[at]/2),
    capKiB, usedKiB, freeKiB, peakKiB, retainedHeadroomKiB, shortageKiB,
    minimumWholeMiB:Math.ceil((usedKiB+peakKiB+retainedHeadroomKiB)/1024),
    capacity:shortageKiB?'INSUFFICIENT':'FITS_ONLY',
    retirement:'NOT_AUTHORIZED', launch:'NOT_AUTHORIZED',
  }
}

export function observe() {
  const temp = '/mnt/c/Users/Administrator/AppData/Local/Temp'
  assert.equal(fs.realpathSync(temp),temp)
  const dev = fs.lstatSync(temp,{bigint:true}).dev
  assert.equal(fs.statfsSync(temp).type,0x01021997)
  const roots = () => fs.readdirSync(temp).filter(s=>prefix.test(s)).sort().map(name=>{
    const p = temp+'/'+name
    const st = fs.lstatSync(p,{bigint:true})
    assert.equal(st.dev,dev)
    assert.equal(fs.realpathSync(p),p)
    return {name,id:identity(st)}
  })
  const first = roots()
  assert(first.length,'no isolated roots')
  const paths = first.map(r=>temp+'/'+r.name)
  // Never follow links or descend onto another filesystem. One invocation
  // accounts hard links once. No paths, file bytes or account data exported.
  const rows = execFileSync('/usr/bin/du',['-B512','-sxP','--',...paths],
    {encoding:'utf8',timeout:60000}).trimEnd().split('\n')
  const blocks = rows.map((line,i) => {
    const [count,path,...extra] = line.split('\t')
    assert.equal(extra.length,0)
    assert.equal(path,paths[i])
    assert(/^\d+$/.test(count))
    return Number(count)
  })
  return assess(first, roots(), blocks)
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  assert.deepEqual(process.argv.slice(2),['--observe'])
  const report = observe()
  console.log(JSON.stringify(report,null,2))
  if(report.shortageKiB) process.exitCode=2
}
