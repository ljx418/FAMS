import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'

// One sample per leg; exercise the publisher's reader, not a second verifier.
export function tamper(root,plan,planSha,recoveryPayload){
  const read=()=>recoveryPayload(root,plan,planSha)
  const row=plan.rows.find(r=>r.next===null)
  const file=root+'/code/prev-retired/'+createHash('sha256').update(row.path).digest('hex')
  const hold=file+'.hold'
  const saved=read().get(row.path)
  assert.equal(saved.next,null)
  assert.deepEqual(saved.previous,fs.readFileSync(file))
  assert(!fs.existsSync(hold))
  const changed=Buffer.from(saved.previous)
  assert(changed.length)
  changed[0]^=1
  const drift=/RETIRED_PREIMAGE_DRIFT/
  const cases=[
    [()=>fs.writeFileSync(file,changed,{flag:'wx'}),drift],
    [()=>{},drift],
    [()=>fs.linkSync(hold,file),drift],
    [()=>fs.symlinkSync(hold,file),/SYMLINK_REFUSED/],
  ]
  for(const [inject,reason] of cases){
    fs.renameSync(file,hold)
    try{
      inject()
      assert.throws(read,reason)
    }finally{
      // POSIX rename is a no-op when both names denote the same inode.
      fs.rmSync(file,{force:true})
      fs.renameSync(hold,file)
    }
    assert.deepEqual(read().get(row.path),saved)
  }
  return cases.length
}
