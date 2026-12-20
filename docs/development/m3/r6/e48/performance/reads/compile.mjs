import assert from 'node:assert/strict'
import fs from 'node:fs'
import { sha, read, inputs as history } from '../history/files.mjs'
import { overlay, inputs, replace, paths, oldReview, mountGraph, writeBundle } from './overlay.mjs'

const [work, space, name] = process.argv.slice(2)
assert.match(name,/^k9-src-\d\d$/)
const root = work + '/e48/plan-a-integration'
const host = work + '/e48/plan-a-host-codex'
const out = root + '/' + name
assert.equal(fs.realpathSync(root), root)
const files = history(host+'/host-src', '4db5bc4e07efe97c32771b10c4733bd08aeeb9dad60ba8ca4f203d06ae8660d8')
assert.equal(files.size, 19)
const hashes = overlay(work+'/d47/final', files)
assert.equal(files.size,21)

// Keep V3 baseline checks, the lease transform, existing compiler options and
// retained files. The sole new module has no preimage; required outputs are exact.
const driver = 'e48-compile-capture.mjs'
const entry = 'e48-reg-entry.sh'
let script = read(host+'/tools/'+driver, inputs[driver]).toString()
script = replace(script, oldReview, hashes.history)
script = replace(script, '  const changes = {}', [
  '  const changes = {}',
  '  const added = new Set([".js",".js.map",".d.ts",".d.ts.map"].map(ext=>"'+paths.module+'"+ext))',
  '  for (const [name,expected] of Object.entries('+JSON.stringify({
    [paths.module]:hashes.graph, [paths.task]:hashes.status
  })+')) assert.equal(sha(fs.readFileSync(cwd+"/src/"+name+".ts")),expected)',
].join('\n'))
script = replace(script, '    const pin = pending.get(name)', `    if (added.delete(name)) {
      assert(!pending.has(name) && !fs.existsSync('/work/inputs/C/'+name))
      const bytes = Buffer.from(code)
      fs.mkdirSync(path.dirname(path.join(outDir,name)),{recursive:true})
      fs.writeFileSync(path.join(outDir,name),bytes,{flag:'wx'})
      changes[name] = {sha256:sha(bytes),bytes:bytes.length,previousSha256:null}
      emitted++
      return
    }
    const pin = pending.get(name)`)
script = replace(script,'  assert(!result.emitSkipped)','  assert.equal(added.size,0)\n  assert(!result.emitSkipped)')
// TS changes the encounter order of two scalar keys in two inferred types.
// Require byte-for-byte V3 after precisely this permutation, never rewrite emit.
script = replace(script, "    if (entry.knownV3) assert.equal(codeSha, V3_KNOWN_DIST[name], 'v3 已知产物摘要不符：' + name)", [
  '    if (entry.knownV3 && name.endsWith(".d.ts")) {',
  '      let reordered=0',
  '      const restored=code.replace(/^( +)actionType: string;\\n\\1targetPositionPct: number \\| null;$/gm,(_,spaces)=>{',
  '        reordered++',
  '        return spaces+"targetPositionPct: number | null;\\n"+spaces+"actionType: string;"',
  '      })',
  '      assert.equal(reordered, name.includes("/dailyReviewService.")?3:2)',
  '      assert.equal(sha(restored),V3_KNOWN_DIST[name],name)',
  '    } else if(entry.knownV3 && !name.startsWith("'+paths.review+'.")) {',
  '      assert.equal(codeSha,V3_KNOWN_DIST[name],name)',
  '    }',
].join('\n'))
const digest = sha(script)
const move = '  cp "$r/work/e48-tools/$E48_COMPILE_DRIVER" "$r/work/C/backend/tests/retire19/frontend/$E48_COMPILE_DRIVER"'
const shell = replace(mountGraph(read(space+'/ui48/tools/'+entry,inputs[entry]).toString()),move,[
  '  [[ $compile = capture && $E48_COMPILE_DRIVER = k9-capture.mjs ]] || exit 9',
  '  dst="$r/work/C/backend/tests/retire19/frontend/$E48_COMPILE_DRIVER"',
  '  [[ ! -e $dst ]] || exit 9',
  '  cp "$E48_G5/k9-capture.mjs" "$dst"',
  '  [[ $(sha256sum "$dst" | cut -d" " -f1) = '+digest+' ]] || exit 9',
].join('\n'))
const payload = writeBundle(out, files, [root+'/k9-src-01',root+'/k9-src-02'])
fs.mkdirSync(out+'/capture',{mode:0o700})
for (const [file,data] of [['entry.sh',shell],['k9-capture.mjs',script]]) {
  fs.writeFileSync(out+'/'+file,data,{mode:0o400,flag:'wx'})
  read(out+'/'+file,sha(data))
}
console.log(JSON.stringify({ payload, driver:digest, entry:sha(shell), hashes }))
