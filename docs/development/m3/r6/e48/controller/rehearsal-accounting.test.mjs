import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { rehearsalAccounting } from './rehearsal-accounting.mjs'

function fixture(t, pageSize=4096) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'e48-accounting-'))
  const file=path.join(dir,'fixture.db')
  t.after(()=>fs.rmSync(dir,{recursive:true}))
  const run=fn=>{
    const db=new DatabaseSync(file)
    try { return fn(db) } finally { db.close() }
  }
  run(db=>{
    db.exec(`PRAGMA page_size=${pageSize};
      CREATE TABLE OperationTask(id TEXT PRIMARY KEY,outputJson TEXT,updatedAt INT);
      CREATE TABLE Advice(message TEXT);
      CREATE TABLE AnalysisWorkflowProfile(userId TEXT,workflowKey TEXT,profileVersion TEXT,isActive INT,updatedAt INT);
      INSERT INTO AnalysisWorkflowProfile VALUES('default','alipay_complete_research','1.6.0',1,55);
      INSERT INTO Advice VALUES('original');
      BEGIN`)
    const add=db.prepare("INSERT INTO OperationTask VALUES(?,?,17)")
    const pad='a'.repeat(73000)
    for (let i=0;i<80;i++) add.run(String(i),pad+i)
    db.exec('COMMIT')
  })
  return {file,run,...rehearsalAccounting(file,80)}
}

for (const pageSize of [4096,65536]) {
  test('all task bytes are verified, including overflow, at '+pageSize,async t=>{
    const {run,read,summary}=fixture(t,pageSize)
    const base=await read()
    const rows=run(db=>db.prepare('SELECT * FROM OperationTask ORDER BY rowid').all())
    assert.equal(base.tables.OperationTask,createHash('sha256').update(JSON.stringify(rows)).digest('hex'))
    assert.deepEqual(await read(),base)
    run(db=>db.exec("UPDATE Advice SET message='new'; UPDATE AnalysisWorkflowProfile SET updatedAt=60"))
    const next=await read()
    assert.equal(next.updated,60)
    assert.notEqual(next.tables.Advice,base.tables.Advice)
    assert.equal(next.tables.AnalysisWorkflowProfile,base.tables.AnalysisWorkflowProfile)
    assert.equal(next.tables.OperationTask,base.tables.OperationTask)
    assert.deepEqual(await read({full:true}),next)
    assert.equal(summary().full,2)
    assert.equal(summary().verified,4)
    assert(summary().bytesPerCheck>=80*73000)
    // Same file size, row count, timestamp, root and key. Only payload differs.
    const stats=()=>run(db=>db.prepare('PRAGMA page_count').get())
    const before=stats()
    run(db=>db.exec("UPDATE OperationTask SET outputJson=substr(outputJson,1,70000)||'b'||substr(outputJson,70002) WHERE id='78'"))
    assert.deepEqual(stats(),before)
    await assert.rejects(read(),/TABLE_DRIFT:OperationTask/)
    assert.equal(summary().verified,4)
  })
}

test('ledger effects require fresh pairs, including profile time and same-count replacements',async t=>{
  const names=['AnalysisWorkflowProfile','OperationTask','Advice']
  const {effects,read,run}=fixture(t)
  await assert.rejects(effects('before',names),/STALE_BOUNDARY/)
  await read()
  await assert.rejects(effects('after',names),/EFFECT_ORDER/)
  const before=await effects('before',names)
  await assert.rejects(effects('before',names),/EFFECT_ORDER/)
  assert.equal(await effects('after',names),before)
  assert.equal(await effects('before',names),before)
  run(db=>db.exec('UPDATE AnalysisWorkflowProfile SET updatedAt=56'))
  const profile=await effects('after',names)
  assert.notEqual(profile,before)
  assert.equal(await effects('before',names),profile)
  run(db=>db.exec("UPDATE Advice SET message='corrupt!'"))
  assert.notEqual(await effects('after',names),profile)
  await assert.rejects(effects('before',[...names,'FakeTable']),/EFFECT_TABLE/)
})

test('cannot reuse the task witness after file replacement',async t=>{
  const {file,read}=fixture(t)
  await read()
  fs.copyFileSync(file,file+'.new',fs.constants.COPYFILE_EXCL)
  fs.renameSync(file+'.new',file)
  await assert.rejects(read(),/TASK_BINDING/)
})

test('a shared boundary is the most recent full observation and is single use',async t=>{
  const {read,adjacent,summary}=fixture(t)
  const first=await read()
  assert.equal(adjacent(first),first)
  assert.throws(()=>adjacent(first),/STALE_BOUNDARY/)
  await read()
  assert.throws(()=>adjacent(first),/STALE_BOUNDARY/)
  const next=await read()
  assert.throws(()=>adjacent(structuredClone(next)),/STALE_BOUNDARY/)
  assert.equal(summary().verified,3)
  assert.equal(summary().shared,1)
})

test('no shared boundary after a same-size commit, file swap or failed walk',async t=>{
  for(const change of ['commit','swap','failed']) {
    const {file,run,read,adjacent}=fixture(t)
    const first=await read()
    if(change==='swap') {
      fs.copyFileSync(file,file+'.other',fs.constants.COPYFILE_EXCL)
      fs.renameSync(file+'.other',file)
    } else if(change==='commit') {
      const size=fs.statSync(file).size
      run(db=>db.exec("UPDATE Advice SET message='changed!'"))
      assert.equal(fs.statSync(file).size,size)
    } else {
      run(db=>db.exec('UPDATE AnalysisWorkflowProfile SET isActive=0'))
      await assert.rejects(read(),/updated/)
    }
    assert.throws(()=>adjacent(first),change==='failed'?/STALE_BOUNDARY/:/BOUNDARY_DRIFT/)
  }
})

test('a missing active profile does not establish a baseline',async t=>{
  const {run,read,summary}=fixture(t)
  run(db=>db.exec('UPDATE AnalysisWorkflowProfile SET isActive=0'))
  await assert.rejects(read(),/updated/)
  assert.equal(summary().verified,0)
})

test('rejects a view shadowing the dbstat page inventory before or after binding',async t=>{
  const {read,run,summary}=fixture(t)
  const create=()=>run(db=>db.exec("CREATE VIEW DbStat AS SELECT 1 AS pageno"))
  create()
  await assert.rejects(read(),/TASK_SCHEMA/)
  assert.equal(summary().verified,0)
  run(db=>db.exec('DROP VIEW DbStat'))
  await read()
  create()
  await assert.rejects(read(),/TASK_SCHEMA/)
  assert.equal(summary().verified,1)
})

test('rejects schema drift and non-rollback journals',async t=>{
  const {run,read}=fixture(t)
  await read()
  run(db=>db.exec('ALTER TABLE OperationTask ADD COLUMN newColumn TEXT'))
  await assert.rejects(read(),/TASK_BINDING/)
  run(db=>db.exec('PRAGMA journal_mode=WAL'))
  await assert.rejects(read(),/TASK_JOURNAL/)
})
