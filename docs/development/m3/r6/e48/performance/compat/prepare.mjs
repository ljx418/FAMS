import fs from 'node:fs'
import assert from 'node:assert/strict'
import { read, sha } from '../history/files.mjs'
import { replace } from '../reads/overlay.mjs'
import { detail, positions } from './diff.mjs'

const [work, name] = process.argv.slice(2)
const k11 = name.startsWith('k11-')
assert.match(name,k11 ? /^k11-(?:admission|snapshot|checks)-\d\d$/ : /^k10-(?:checks|snapshot|profile)-\d\d$/)
const check = name.startsWith('k11-admission-')
const id = k11 ? 'k11' : 'k10'
const profile = name.startsWith('k10-profile-')
const snapshot = name.startsWith(id+'-snapshot-')
const root = work+'/e48/plan-a-integration'
assert.equal(fs.realpathSync(root),root)
const src=root+'/'+id+'-run-01'
const out=root+'/'+name
const expected=read(src+'/receipt.json',k11
  ? '4c14678a46ed2b628c663597c7dec8a3a7ed22a62a8d52920167ae8762d8d228'
  : '8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1')
assert.deepEqual(JSON.parse(expected),JSON.parse(fs.readFileSync(new URL(k11?'admission.json':'candidate.json',import.meta.url))))
const known=JSON.parse(expected).runner
const index=read(work+'/d47/final/C/backend/src/index.ts','f78a8be843f4cc1decc7b31f6796c1c935baf0fbf73cdf5dc029e3d751244431').toString()
const code=index.slice(index.indexOf('function pinDatabase('),index.indexOf('async function start()'))
assert(code.includes('function bindWriterFence('))
let template=read(new URL('../parts.ts',import.meta.url),'b43ef23af8de73cb623eabe173294f8616b5cc037e5e3f031f162a7c0b6ea08b').toString()
const start = template.indexOf("    for (const tree of ['N', 'C']) {")
const end = template.lastIndexOf('  } finally {\n    witness.close()')
assert(start>0 && end>start)
function admissionChecks() {
  const seed = fs.readFileSync(new URL('profile.ts',import.meta.url),'utf8').split("    for (const tree of ['N','C']) {")
  assert.equal(seed.length,2)
  return seed[0]+fs.readFileSync(new URL('admission-checks.ts',import.meta.url),'utf8')
}
const body = check ? admissionChecks() : profile ? fs.readFileSync(new URL('profile.ts',import.meta.url),'utf8')
  : snapshot ? positions() : detail()
template=replace(template,template.slice(start,end),body+'\n')
if (check) {
  template=replace(template,"const endpoint = '/api/v1/daily-reviews/'","const endpoint = '/api/v1/positions/'")
  template += '\n'+fs.readFileSync(new URL('../history/checks.ts',import.meta.url),'utf8')
}
template=replace(template,'// @fences',code)
template=replace(template,'G6 isolated history list components',profile ? 'K10 positions component times' : snapshot
  ? 'K10 positions snapshot selection differential' : 'K10 scoped detail differential')
if (check) template=replace(template,'K10 scoped detail differential','K11 positions admission invalidation')
else if (k11) template=replace(template,"test('K10 ","test('K11 ")
const marker='incled="$E48_G6/rows.json"'
const script=replace(read(src+'/entry.sh',known['entry.sh']).toString(),marker,[
  'k9test="$r/work/C/backend/tests/'+id+'.test.ts"',
  '[[ ! -e $k9test ]] || exit 9',
  'cp "$E48_G6/'+id+'.test.ts" "$k9test"',
  '[[ $(sha256sum "$k9test" | cut -d" " -f1) = '+sha(template)+' ]] || exit 9',
  marker
].join('\n'))
fs.mkdirSync(out,{mode:0o700})
for(const [file,hash] of Object.entries(known)) {
  if (file==='entry.sh') continue
  read(src+'/'+file,hash)
  fs.linkSync(src+'/'+file,out+'/'+file)
}
for(const [file,data] of [['entry.sh',script],[id+'.test.ts',template]]) {
  fs.writeFileSync(out+'/'+file,data,{mode:0o400,flag:'wx'})
  known[file]=sha(read(out+'/'+file,sha(data)))
}
console.log(JSON.stringify(known))
