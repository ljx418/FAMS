import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {copyFileSync,constants,readFileSync,realpathSync,mkdirSync,writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {verifyLeg} from '../scope/verify-leg.mjs'

const [work,ui,publisher]=process.argv.slice(2)
const run=execFileSync(process.execPath,[fileURLToPath(new URL('../scope/inspect.mjs',import.meta.url)),
  work,ui,publisher,'--plans'],{maxBuffer:4*1024*1024})
const plans=JSON.parse(run)
const pins=JSON.parse(readFileSync(new URL('../scope/summary.json',import.meta.url))).plans
const dir=work+'/C/backend/tests/retire19'
assert.equal(realpathSync(dir),dir)
assert.equal(plans.length,3)
for(const [i,plan] of plans.entries()){
  verifyLeg(plan,pins[i])
  const out=dir+'/leg'+i
  mkdirSync(out,{mode:0o700})
  writeFileSync(out+'/plan.json',JSON.stringify(plan),{flag:'wx',mode:0o400})
  const rows=plan.changes.filter(c=>!c.after)
  for(const {path,before} of rows){
    const src=path.startsWith('frontend/')?ui+'/ui6/Cguard/'+path.slice('frontend/'.length)
      :i===1?work+'/build.ready/'+path.slice('backend/dist/'.length)
      :work+(i===0?'/N/':'/check13/rollback/N/')+path
    assert.equal(realpathSync(src),src)
    const dst=out+'/target/'+path
    mkdirSync(dirname(dst),{recursive:true,mode:0o700})
    assert.equal(realpathSync(dirname(dst)),dirname(dst))
    copyFileSync(src,dst,constants.COPYFILE_EXCL)
    const bytes=readFileSync(dst)
    assert.equal(bytes.length,before.bytes)
    assert.equal(createHash('sha256').update(bytes).digest('hex'),before.sha256)
  }
  console.log(plan.from,plan.to,rows.length)
}
