import fs from 'node:fs'
import assert from 'node:assert/strict'
import { read, sha } from '../history/files.mjs'
import { replace } from './overlay.mjs'

const [work, name] = process.argv.slice(2)
assert.match(name,/^k9-(?:checks|snapshot)-\d\d$/)
const snapshot = name.startsWith('k9-snapshot-')
const root = work+'/e48/plan-a-integration'
assert.equal(fs.realpathSync(root),root)
const src=root+'/k9-run-01'
const out=root+'/'+name
const known={
  "entry.sh": "f02da26ab32bd1f42ff67f285dc8ff70647b1c65c41a16c62c2b8eda88d7cd5d",
  "r6journeyResearch.test.ts": "eaa57ad9ccb2f9d388e0dfc7ad7429eb42eadea0591b07131c9d15a4f3e01b60",
  "wall-clock.ts": "4b604e818ed8dce6c1b1c3510e16393b189bea10f4419f262b58b90123c54bfe",
  "rows.json": "57be8f241ec454f01ae7462842f5ae150bacd86f58f43b7932e290f60a3cd211"
}
const index=read(work+'/d47/final/C/backend/src/index.ts','f78a8be843f4cc1decc7b31f6796c1c935baf0fbf73cdf5dc029e3d751244431').toString()
const code=index.slice(index.indexOf('function pinDatabase('),index.indexOf('async function start()'))
assert(code.includes('function bindWriterFence('))
let template=read(new URL('../parts.ts',import.meta.url),'b43ef23af8de73cb623eabe173294f8616b5cc037e5e3f031f162a7c0b6ea08b').toString()
const start = template.indexOf("    for (const tree of ['N', 'C']) {")
const end = template.lastIndexOf('  } finally {\n    witness.close()')
assert(start>0 && end>start)
const body = fs.readFileSync(new URL(snapshot ? 'snapshot.ts' : 'checks.ts',import.meta.url),'utf8')
template=replace(template,template.slice(start,end),body+'\n')
template=replace(template,'// @fences',code)
template=replace(template,'G6 isolated history list components',snapshot
  ? 'K9 positions snapshot selection differential' : 'K9 scoped detail differential')
const marker='incled="$E48_G6/rows.json"'
const script=replace(read(src+'/entry.sh',known['entry.sh']).toString(),marker,[
  'k9test="$r/work/C/backend/tests/k9.test.ts"',
  '[[ ! -e $k9test ]] || exit 9',
  'cp "$E48_G6/k9.test.ts" "$k9test"',
  '[[ $(sha256sum "$k9test" | cut -d" " -f1) = '+sha(template)+' ]] || exit 9',
  marker
].join('\n'))
fs.mkdirSync(out,{mode:0o700})
for(const [file,hash] of Object.entries(known)) {
  if (file==='entry.sh') continue
  read(src+'/'+file,hash)
  fs.linkSync(src+'/'+file,out+'/'+file)
}
for(const [file,data] of [['entry.sh',script],['k9.test.ts',template]]) {
  fs.writeFileSync(out+'/'+file,data,{mode:0o400,flag:'wx'})
  known[file]=sha(read(out+'/'+file,sha(data)))
}
console.log(JSON.stringify(known))
