import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

// Diagnostic only. Keep values out of logs; the lifecycle's full hash remains authoritative.
export function watch(){
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  assert.equal(process.cwd(),'/work/C/backend')
  const capture=()=>{
    const db=new DatabaseSync('/work/C/test.db',{readOnly:true})
    try{
      db.exec('BEGIN')
      const result=new Map()
      for(const table of ['User','AnalysisWorkflowProfile','Operation','OperationTask','DailyReviewRun','Advice','AdviceAction',
        'AdviceExecution','GridPlan','GridOrderDraft','GridOrderDraftEvent','Alert','AlertEvent']){
        const rows=db.prepare('SELECT * FROM "'+table+'" ORDER BY rowid').all()
        result.set(table+'.count',rows.length)
        for(const key of Object.keys(rows[0]??{})){
          result.set(table+'.'+key,createHash('sha256').update(JSON.stringify(rows.map(r=>r[key]))).digest('hex'))
        }
      }
      return result
    }finally{db.close()}
  }
  const before=capture()
  return label=>{
    const after=capture()
    const keys=[...new Set([...before.keys(),...after.keys()])]
    const changed=keys.filter(key=>before.get(key)!==after.get(key))
    console.log(JSON.stringify({label,changed}))
  }
}
