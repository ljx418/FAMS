import assert from 'node:assert/strict'
import fs from 'node:fs'
import { inputs, read, sha } from '../history/files.mjs'
import { replace, writeBundle } from '../reads/overlay.mjs'

export const prior = {
  payload:'9740b3199e1cb0e90069cf6fb65f236afc3597968313bcc8c9751c891ae072ba',
  entry:'c62cab0b716f8718f4b10d4f0b09208bc1956f87f684bbf1640db09f89902ab6',
  driver:'7442842286162180f028b466bc47fcaf2467a337e1407c6acff6c934ea13551e',
  module:'5497522f9152a4a476703356c48377ed05a00338e42466b66878c2407bf58e37',
  position:'e552915b8fb8d2c97bb195bf43dced5452a54830b2da86f2fb958452609193f4',
  capture:'c4a784162d86251cc6595b1377e5b17fd67780c86aea3a2641fc83269811252d',
  receipt:'add382317db9717a4850a7b04c066b4ef02eaaadf6d047fc66784d454105a8ba',
}

export const names = ['db/detailReads','services/position/positionService']
export const sourceKey = name => 'root:C/backend/src/'+name+'.ts'

export function sources(work, files) {
  const [graph, position] = names.map(sourceKey)
  assert.equal(sha(files.get(graph)), prior.module)
  const original = read(work+'/d47/final/C/backend/src/'+names[1]+'.ts',prior.position).toString()
  // Do not approximate the ORM's decimal conversion. Return via the existing
  // whole-record compatibility branch, preserving fencing and authorization.
  const module = replace(files.get(graph).toString(),
    "else if (type === 'Float') requireShape(Number.isFinite(v))",
    "else if (type === 'Float') throw new LegacyEncoding('ORM numeric projection required')")
  const begin = original.indexOf('  private async readOpenPositionSnapshot(')
  const section = original.slice(begin,original.indexOf('    const totalValue',begin))
  assert(begin>0 && section.length>0 && section.length<1024)
  assert(!files.has(position))
  const from = section.indexOf('      include: {')
  const to = section.indexOf('\n    })',from)
  assert(from>0 && to>from && section.includes("where: { userId, status: 'open' }"))
  const select = `      select: {
        id:true, userId:true, quantity:true, avgCost:true, currentPrice:true,
        marketValue:true, costBasis:true, unrealizedPnl:true, realizedPnl:true,
        positionType:true, status:true, stopLoss:true, takeProfit:true,
        tags:true, labels:true, notes:true, openedAt:true, closedAt:true,
        createdAt:true, updatedAt:true,
        asset:{select:{
          id:true, symbol:true, name:true, type:true, currency:true, exchange:true,
          lastPrice:true, lastUpdated:true,
          assetTags:{select:{tag:{select:{name:true}}}},
          priceHistory:{orderBy:{timestamp:'desc'},take:1,select:{timestamp:true,source:true}},
        }},
      }`
  const patched = replace(original,section,replace(section,section.slice(from,to),select))
  files.set(position,Buffer.from(patched))
  files.set(graph,Buffer.from(module))
  return Object.fromEntries(names.map(name=>[name,sha(files.get(sourceKey(name)))]))
}

export function compile(work, name) {
  assert.match(name,/^k10-src-\d\d$/)
  const root = work+'/e48/plan-a-integration'
  assert.equal(fs.realpathSync(root),root)
  const out = root+'/'+name
  const src = root+'/k9-src-03'
  const files = inputs(src,prior.payload)
  assert.equal(files.size,21)
  const hashes = sources(work,files)
  const unchanged = JSON.parse(read(src+'/capture/capture-manifest.json',prior.capture)).changes
  const map = {}
  for(const [path,info] of Object.entries(unchanged)) {
    read(src+'/capture/'+path, info.sha256)
    map[path] = info.sha256
  }
  // Compile the full program. Previously captured identical bytes are verified
  // before and after, so only changed outputs need storage in the new stage.
  let script = read(src+'/k9-capture.mjs',prior.driver).toString()
  script = replace(script,prior.module,hashes[names[0]])
  script = replace(script,'  const changes = {}',[
    '  const changes = {}',
    '  const previousByName = '+JSON.stringify(map),
    '  assert.equal(sha(fs.readFileSync(cwd+"/src/'+names[1]+'.ts")),"'+hashes[names[1]]+'")',
  ].join('\n'))
  for (const [line, check] of [
    ["fs.writeFileSync(path.join(outDir,name),bytes,{flag:'wx'})",'sha(bytes)'],
    ['fs.writeFileSync(dst, buf)','codeSha'],
  ]) script = replace(script,line,'if (previousByName[name] !== '+check+') '+line)
  const driver = sha(script)
  const shell = replace(read(src+'/entry.sh',prior.entry).toString(),prior.driver,driver)
  const payload = writeBundle(out,files,[src])
  fs.mkdirSync(out+'/capture',{mode:0o700})
  for (const [key,value] of [['entry.sh',shell],['k9-capture.mjs',script]]) {
    fs.writeFileSync(out+'/'+key,value,{mode:0o400,flag:'wx'})
    read(out+'/'+key,sha(value))
  }
  return { payload, driver, entry:sha(shell), hashes }
}
