import fs from 'node:fs'
import assert from 'node:assert/strict'
import { read, sha } from '../history/files.mjs'
import { replace } from '../reads/overlay.mjs'
import { detail, positions } from './diff.mjs'

const [work, name] = process.argv.slice(2)
assert.match(name,/^k10-(?:checks|snapshot)-\d\d$/)
const snapshot = name.startsWith('k10-snapshot-')
const root = work+'/e48/plan-a-integration'
assert.equal(fs.realpathSync(root),root)
const src=root+'/k10-run-01'
const out=root+'/'+name
const expected=read(src+'/receipt.json','8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1')
assert.deepEqual(JSON.parse(expected),JSON.parse(fs.readFileSync(new URL('candidate.json',import.meta.url))))
const known=JSON.parse(expected).runner
const index=read(work+'/d47/final/C/backend/src/index.ts','f78a8be843f4cc1decc7b31f6796c1c935baf0fbf73cdf5dc029e3d751244431').toString()
const code=index.slice(index.indexOf('function pinDatabase('),index.indexOf('async function start()'))
assert(code.includes('function bindWriterFence('))
let template=read(new URL('../parts.ts',import.meta.url),'b43ef23af8de73cb623eabe173294f8616b5cc037e5e3f031f162a7c0b6ea08b').toString()
const start = template.indexOf("    for (const tree of ['N', 'C']) {")
const end = template.lastIndexOf('  } finally {\n    witness.close()')
assert(start>0 && end>start)
const body = snapshot ? positions() : detail()
template=replace(template,template.slice(start,end),body+'\n')
template=replace(template,'// @fences',code)
template=replace(template,'G6 isolated history list components',snapshot
  ? 'K10 positions snapshot selection differential' : 'K10 scoped detail differential')
const marker='incled="$E48_G6/rows.json"'
const script=replace(read(src+'/entry.sh',known['entry.sh']).toString(),marker,[
  'k9test="$r/work/C/backend/tests/k10.test.ts"',
  '[[ ! -e $k9test ]] || exit 9',
  'cp "$E48_G6/k10.test.ts" "$k9test"',
  '[[ $(sha256sum "$k9test" | cut -d" " -f1) = '+sha(template)+' ]] || exit 9',
  marker
].join('\n'))
fs.mkdirSync(out,{mode:0o700})
for(const [file,hash] of Object.entries(known)) {
  if (file==='entry.sh') continue
  read(src+'/'+file,hash)
  fs.linkSync(src+'/'+file,out+'/'+file)
}
for(const [file,data] of [['entry.sh',script],['k10.test.ts',template]]) {
  fs.writeFileSync(out+'/'+file,data,{mode:0o400,flag:'wx'})
  known[file]=sha(read(out+'/'+file,sha(data)))
}
console.log(JSON.stringify(known))
