import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {healthFix} from './health-fix.mjs'

const paths=['normalServer.js','services/review/alipayResearchWorkflowService.js',
  'services/review/alipayResearchWorkflowScheduler.js'].map(name=>'backend/dist/'+name)
const sha=b=>createHash('sha256').update(b).digest('hex')
const identity=b=>({sha256:sha(b),bytes:b.length})

export function compose(input,original,read){
  assert.deepEqual([original.from,original.to],['C','R'])
  const rows=structuredClone(input),leg=structuredClone(original)
  const targets=paths.map(path=>{
    const matches=rows.filter(r=>r.path===path)
    const edits=leg.changes.filter(r=>r.path===path)
    assert.equal(matches.length,1,path)
    assert.equal(edits.length,1,path)
    const [row]=matches,[edit]=edits
    assert.deepEqual(row.C,edit.before,path)
    assert.deepEqual(row.R,edit.after,path)
    return {row,edit,path}
  })
  const files=new Map()
  for(const {row,edit,path} of targets){
    for(const version of ['C','R']){
      const bytes=read(version,path)
      assert.deepEqual(identity(bytes),row[version],path)
      const fixed=healthFix(version,path.slice(13),bytes)
      assert.notEqual(fixed,bytes)
      row[version]=edit[version==='C'?'before':'after']=identity(fixed)
      files.set(version+'/'+path,fixed)
    }
  }
  return {rows,leg,files,scope:sha(JSON.stringify(leg)),rowsSha:sha(JSON.stringify(rows))}
}
