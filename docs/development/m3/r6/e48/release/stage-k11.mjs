// Prepare immutable test inputs only. Never execute a runner or install into a service.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { buildParts } from './k11.mjs'
import { k11LimitKiB, matrixInputs } from './matrix.mjs'
import { controllerInputs } from '../controller/prepare.mjs'
import { read, sha, pin } from '../integration/plan.mjs'

const controls = { inputs:1792, install:3456, matrix:3072 }

export function capacity(used, inputs) {
  assert(Number.isSafeInteger(used) && used>0)
  assert(Number.isSafeInteger(inputs) && inputs>0 && inputs<=controls.inputs)
  const end = used+controls.inputs+controls.install+controls.matrix
  return {used,inputs,projected:end,exclusiveLimit:k11LimitKiB,ready:end<k11LimitKiB}
}

export function inventory(groups) {
  const dirs = new Set()
  let kib = 0
  for (const [name,files] of groups) {
    assert(/^(?:k11pack|k11suite|controller)-\d{2}$/.test(name))
    for (const [file,bytes] of files) {
      assert(file.split('/').every(s=>/^[a-zA-Z0-9][\w.-]*$/.test(s)))
      const parts = (name+'/'+file).split('/')
      parts.pop()
      while(parts.length) {
        dirs.add(parts.join('/'))
        parts.pop()
      }
      kib += Math.ceil(bytes.length/4096)*4
    }
  }
  return kib+4*dirs.size
}

async function inputs(work,space,root,id) {
  const local = file=>fileURLToPath(new URL(file,import.meta.url))
  // Recompute the full inheritance chain, not just the supplied final ledger.
  execFileSync(process.execPath,[local('check-inputs.mjs'),work,space],{timeout:60000})
  const plan = JSON.parse(read(local('k11-plan.json'),'c42d813803a8a5a6b0fa11408ff6e3fa10119ab88ff25b5b3c916cbdfb2dc42b'))
  const pins = JSON.parse(read(local('k11-inputs.json'),'6491c1b5223c0aef6438c22fcc1208bc06a3dceb1ac6a5211bde019565c6959f'))
  const files = buildParts(root,plan.contract)
  assert.deepEqual(Object.fromEntries([...files].map(([name,data])=>[name,pin(data)])),plan.parts)
  const {report,scripts} = await matrixInputs(work,space,'--plan-k11')
  assert.deepEqual(report,pins.matrix)
  const controller = controllerInputs(work,'K11')
  assert.deepEqual(Object.fromEntries(Object.entries(controller).map(([k,v])=>[k,sha(v)])),pins.controller)
  const suite = new Map(Object.entries(scripts).map(([k,v])=>[k,Buffer.from(v)]))
  return new Map([['k11pack-'+id,files],['k11suite-'+id,suite],
    ['controller-'+id,new Map(Object.entries(controller))]])
}

export function usedKiB(work,space) {
  const paths = [space+'/ui48',work+'/e48']
  for (const dir of paths) assert.equal(fs.realpathSync(dir),dir)
  const out = execFileSync('/usr/bin/du',['-sk',...paths],{encoding:'utf8',timeout:15000})
  const lines = out.trimEnd().split('\n')
  assert.equal(lines.length,paths.length)
  return lines.reduce((n,line,i)=>{
    const [size,dir] = line.split('\t')
    assert.equal(paths[i],dir)
    assert.match(size,/^[1-9]\d*$/)
    return n+Number(size)
  },0)
}

export async function withStageLock(work,space,run) {
  assert.match(path.basename(work),/^r2-replay\.[A-Za-z0-9]{8}$/)
  assert.equal(path.dirname(space),work)
  const root = work+'/e48/plan-a-integration'
  for (const dir of [work,space,root]) assert.equal(fs.realpathSync(dir),dir)
  const status = fs.statSync(root)
  assert.equal(status.uid,process.getuid())
  assert.equal(status.mode & 0o777,0o700)
  assert.equal(fs.statfsSync(root).bsize,4096)
  const lock = fs.openSync(work+'/.serial',fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
  try {
    const file = fs.fstatSync(lock)
    assert(file.isFile() && file.uid===process.getuid() && file.nlink===1)
    execFileSync('/usr/bin/flock',['-n','3'],{stdio:['ignore','ignore','pipe',lock]})
    return await run(root,()=>assert.equal(fs.lstatSync(work+'/.serial').ino,file.ino))
  } finally { fs.closeSync(lock) }
}

async function main(work,space,id,mode) {
  assert.equal(process.argv.length,6)
  assert(mode==='--check' || mode==='--stage')
  assert.match(id,/^\d{2}$/)
  await withStageLock(work,space,async (root,checkLock)=>{
    const groups = await inputs(work,space,root,id)
    for (const key of groups.keys()) assert.equal(fs.lstatSync(root+'/'+key,{throwIfNoEntry:false}),undefined)
    const summary = capacity(usedKiB(work,space),inventory(groups))
    const count = [...groups.values()].reduce((n,group)=>n+group.size,0)
    if (mode==='--check' || !summary.ready) {
      console.log(JSON.stringify({staged:false,count,...summary}))
      if (!summary.ready) process.exitCode = 2
      return
    }
    const stat = fs.statfsSync(root)
    assert(stat.bsize*stat.bavail>1024**3)
    checkLock()
    for (const [folder,parts] of groups) {
      const base = root+'/'+folder
      fs.mkdirSync(base,{mode:0o700})
      for(const [name,data] of parts) {
        const dest = base+'/'+name
        fs.mkdirSync(path.dirname(dest),{mode:0o700,recursive:true})
        fs.writeFileSync(dest,data,{flag:'wx',mode:0o400})
        read(dest,sha(data))
      }
    }
    const after = usedKiB(work,space)
    assert(after<=summary.used+controls.inputs)
    console.log(JSON.stringify({staged:true,count,after,folders:[...groups.keys()]}))
  })
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  await main(...process.argv.slice(2))
