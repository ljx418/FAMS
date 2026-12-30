// Only for the disposable rehearsal. OperationTask must never change, even
// when a deliberate lost acknowledgement changes Operation and other tables.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dbSnapshot, fileIdentity } from './maintenance-reader.mjs'

const blockSize = 1024 * 1024
const lanes = 4

function taskLayout(db, pageSize, root) {
  const count = db.prepare('PRAGMA page_count').get().page_count
  const mask = Buffer.alloc(count)
  let cells = 0, pages = 0
  // Include internal nodes (all child pointers), leaves and entire overflow
  // chains. A root match alone would miss a change in a wide outputJson.
  const sql = "SELECT pageno,pgsize,pagetype,ncell FROM main.dbstat WHERE name='OperationTask'"
  for (const {pageno,pgsize,pagetype,ncell} of db.prepare(sql).iterate()) {
    assert(pageno>1 && pageno<=count && pgsize===pageSize && mask[pageno-1]===0,'TASK_PAGE')
    assert(['internal','leaf','overflow'].includes(pagetype),'TASK_PAGE_TYPE')
    mask[pageno-1]=1
    pages++
    if (pagetype==='leaf') cells+=ncell
  }
  assert.equal(mask[root-1],1,'TASK_ROOT')
  return {mask,cells,bytes:pages*pageSize}
}

async function taskBytes(file, pageSize, layout) {
  // Read adjacent pages in bounded blocks, even on DrvFS. The same four
  // ordered streams are compared separately, independent of completion order.
  const width = blockSize / pageSize
  const {mask} = layout
  async function scan(lane) {
    const buf=Buffer.allocUnsafe(blockSize)
    const digest=createHash('sha256')
    let bytes=0
    for (let at=lane*width; at<mask.length; at+=width*lanes) {
      const block=mask.subarray(at,at+width)
      if (!block.includes(1)) continue
      const size=block.length*pageSize
      const {bytesRead}=await file.read(buf,0,size,at*pageSize)
      assert.equal(bytesRead,size,'SHORT_TASK_READ')
      for (let first=block.indexOf(1); first!==-1;) {
        const zero=block.indexOf(0,first)
        const end=zero<0 ? block.length : zero
        digest.update(buf.subarray(first*pageSize,end*pageSize))
        bytes+=(end-first)*pageSize
        first=block.indexOf(1,end)
      }
    }
    return {bytes,hash:digest.digest('hex')}
  }
  // Drain every outstanding read before releasing the SQLite read lock.
  const all=await Promise.allSettled(Array.from({length:lanes},(_,i)=>scan(i)))
  const rows=all.map(row=>{
    if (row.status==='rejected') throw row.reason
    return row.value
  })
  assert.equal(rows.reduce((sum,row)=>sum+row.bytes,0),layout.bytes)
  return rows
}

export function rehearsalAccounting(database, addedRows) {
  assert(Number.isSafeInteger(addedRows) && addedRows>=0)
  let witness, latest
  const totals={full:0,verified:0,bytesPerCheck:0,shared:0}

  // Only the immediate successor of a checked, read-only operation can
  // consume its final snapshot as the next operation's starting point.
  function adjacent(receipt) {
    const prior=latest
    latest=undefined
    assert(prior && prior.receipt===receipt,'STALE_BOUNDARY')
    assert.equal(dbSnapshot(database),prior.snapshot,'BOUNDARY_DRIFT')
    totals.shared++
    return receipt
  }

  async function read({full=false}={}) {
    latest=undefined
    const snapshot=dbSnapshot(database)
    const db=new DatabaseSync(database,{readOnly:true})
    let file
    try {
      db.exec('BEGIN')
      const keys=db.prepare("SELECT name,rootpage,sql FROM main.sqlite_schema WHERE type='table' ORDER BY name").all()
      let task
      if (addedRows) {
        const schema=keys.find(r=>r.name==='OperationTask')
        const shadow=db.prepare("SELECT 1 FROM main.sqlite_schema WHERE name='dbstat' COLLATE NOCASE LIMIT 1").get()
        assert(schema && !shadow,'TASK_SCHEMA')
        assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'delete','TASK_JOURNAL')
        assert(!fs.existsSync(database+'-wal') && !fs.existsSync(database+'-journal'),'TASK_SIDECAR')
        const pageSize=db.prepare('PRAGMA page_size').get().page_size
        assert([4096,65536].includes(pageSize),'TASK_PAGE_SIZE')
        file=await fs.promises.open(database,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
        const st=await file.stat({bigint:true})
        const identity=[st.dev,st.ino,st.birthtimeNs].join(':')
        assert.equal(fileIdentity(database),[identity,st.size,st.ctimeNs,st.mtimeNs].join(':'))
        const binding={identity,schema,pageSize,encoding:db.prepare('PRAGMA encoding').get().encoding}
        if (witness) assert.deepEqual(binding,witness.binding,'TASK_BINDING')
        const layout=witness?.layout ?? taskLayout(db,pageSize,schema.rootpage)
        const streams=await taskBytes(file,pageSize,layout)
        if (witness) assert.deepEqual(streams,witness.streams,'TABLE_DRIFT:OperationTask')
        task={binding,layout,streams}
      }
      let updated
      const tables={}
      for (const {name} of keys) {
        assert(/^\w+$/.test(name))
        if (name==='OperationTask' && witness && !full) {
          // All bytes reachable from the same root were just rehashed inside
          // this snapshot. Only the JSON re-encoding is redundant.
          tables[name]=witness.rows
          continue
        }
        const digest=createHash('sha256').update('[')
        let rows=0
        for (const row of db.prepare('SELECT * FROM "'+name+'" ORDER BY rowid').iterate()) {
          if (name==='AnalysisWorkflowProfile' && row.userId==='default' &&
            row.workflowKey==='alipay_complete_research' && row.profileVersion==='1.6.0' && row.isActive===1) {
            assert.equal(updated,undefined)
            updated=row.updatedAt
            assert(Number.isSafeInteger(updated))
            delete row.updatedAt
          }
          if (rows++) digest.update(',')
          digest.update(JSON.stringify(row))
        }
        tables[name]=digest.update(']').digest('hex')
        if (name==='OperationTask' && task) {
          assert(rows>=addedRows && rows===task.layout.cells,'TASK_COUNT')
          if (witness) assert.equal(tables[name],witness.rows,'TASK_LOGICAL_DRIFT')
        }
      }
      assert(updated)
      assert(db.isTransaction && dbSnapshot(database)===snapshot,'ACCOUNTING_DRIFT')
      if (task) {
        if (!witness || full) totals.full++
        totals.verified++
        totals.bytesPerCheck=task.layout.bytes
        witness ??= {...task,rows:tables.OperationTask}
      }
      const receipt=Object.freeze({tables:Object.freeze(tables),updated})
      latest={receipt,snapshot}
      return receipt
    } finally {
      // Closing a second descriptor can drop this process's POSIX locks.
      try { db.close() } finally { await file?.close() }
    }
  }
  return {read,adjacent,summary:()=>({...totals})}
}
