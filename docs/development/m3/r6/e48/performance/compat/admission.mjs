import fs from 'node:fs'
import assert from 'node:assert/strict'
import { read, sha, file, sourceSha, inputs } from '../history/files.mjs'
import { replace, writeBundle } from '../reads/overlay.mjs'
import { sourceKey } from './source.mjs'

const input = {
  "payload": "df9d9de5ebd81744179564490de155f0259671174663b9c37a2b63cce8225b39",
  "driver": "19d5c5db4b25c28fcb20d7538c37d622d0e6e114534be170ed08da72d63f54c7",
  "entry": "eb6a090232ced1ba850a53ba273303b338fbab905165b7953743b8be0b301425",
  "hashes": {
    "db/detailReads": "5a56e0ead9f89a7232966d45fdf38f20729a83fb24e28546017ad0285be5ef12",
    "services/position/positionService": "7e2e4601c16aa1a6637127782bbd93f2e125df2aaec4ee8a414511b19dbf2756"
  }
}
export const baseCapture = '181e512b6ac20a5fef38dfc54dfe414a8f688a002cd1457ec71706d455595384'
export const baseReceipt = '8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1'


export const names = [file]

export function sources(work, files) {
  const key = sourceKey(file)
  const original = files.get(key)
  assert.equal(sha(original),sourceSha)
  let next = original.toString()
  for (const [before,after] of [
    ['Only the proved read-only history index may reuse a successful schema read.',
     'Only the read-only history and positions lists share a successful schema read.'],
    ['function historySchema(', 'function listSchema('],
    ['const historyReadable = historySchema(', 'const listReadable = listSchema('],
    ["&& req.routeOptions.url === '/api/v1/daily-reviews/'",
     "&&\n      (req.routeOptions.url === '/api/v1/daily-reviews/' || req.routeOptions.url === '/api/v1/positions/')"],
    ['? historyReadable : schemaReadable', '? listReadable : schemaReadable']
  ]) next = replace(next,before,after)
  files.set(key,Buffer.from(next))
  return { [file]:sha(next) }
}

export function compile(work, name) {
  assert.match(name,/^k11-src-\d\d$/)
  const root = work+'/e48/plan-a-integration'
  assert.equal(fs.realpathSync(root),root)
  const out = root+'/'+name
  const src = root+'/k10-src-01'
  const files = inputs(src,input.payload)
  assert.equal(files.size,22)
  const hashes = sources(work,files)
  const unchanged = JSON.parse(read(src+'/capture/capture-manifest.json',baseCapture)).changes
  const map = {}
  for(const [path,info] of Object.entries(unchanged)) {
    const loc = src+'/capture/'+path
    read(fs.existsSync(loc) ? loc : root+'/k9-src-03/capture/'+path, info.sha256)
    map[path] = info.sha256
  }
  const original = read(src+'/k9-capture.mjs',input.driver).toString()
  const [line] = original.match(/^  const previousByName = .*$/m)
  const script = replace(original,line,[
    '  const previousByName = '+JSON.stringify(map),
    '  assert.equal(sha(fs.readFileSync(cwd+"/src/'+file+'.ts")),"'+hashes[file]+'")',
  ].join('\n'))
  const driver = sha(script)
  const shell = replace(read(src+'/entry.sh',input.entry).toString(),input.driver,driver)
  const payload = writeBundle(out,files,[src])
  fs.mkdirSync(out+'/capture',{mode:0o700})
  for (const [key,value] of [['entry.sh',shell],['k9-capture.mjs',script]]) {
    fs.writeFileSync(out+'/'+key,value,{mode:0o400,flag:'wx'})
    read(out+'/'+key,sha(value))
  }
  return { payload, driver, entry:sha(shell), hashes }
}
