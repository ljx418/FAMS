import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { historyWitness, pageStreams } from './rehearsal-history.mjs'

const append = {id:'report',operationId:'new'}
const add = "INSERT INTO Operation VALUES ('new','ok'); INSERT INTO DailyReviewRun VALUES ('report','new','done')"

async function fixture(t,adjust) {
  const dir = await mkdtemp(join(tmpdir(),'r6-history-'))
  const path = join(dir,'ledger.db')
  const db = new DatabaseSync(path)
  const file = await open(path,'r')
  t.after(async () => {
    db.close()
    await file.close()
    await rm(dir,{recursive:true,force:true})
  })
  db.exec(`
    PRAGMA page_size=4096;
    CREATE TABLE Operation(id TEXT PRIMARY KEY, resultJson TEXT);
    CREATE TABLE DailyReviewRun(id TEXT PRIMARY KEY, operationId TEXT UNIQUE, reportJson TEXT);
    CREATE TABLE Other(id INTEGER PRIMARY KEY, value TEXT);
    INSERT INTO Other VALUES(1,'initial');
    INSERT INTO Operation VALUES('a',printf('%.*c',90000,'x'));
    INSERT INTO DailyReviewRun VALUES('b','a',printf('%.*c',90000,'q'));
  `)
  const inspect = historyWitness(adjust && (async (layout,digest)=>{
    assert(db.isTransaction)
    assert.equal(createHash('sha256').update(layout.mask).digest('hex'),digest)
    const lanes=await pageStreams(file,4096,layout,4*1024*1024)
    adjust(lanes)
    return lanes
  }))
  const check = async (options={}) => {
    db.exec('BEGIN')
    try {
      const keys=db.prepare("SELECT name,rootpage,sql FROM sqlite_schema WHERE type='table' ORDER BY name").all()
      const read=await inspect(db,file,keys,options)
      if (!options.abandon) read.commit()
      return read.tables
    } finally { db.exec('ROLLBACK') }
  }
  return {db,check,base:await check()}
}

test('volume witness requires a matching first and final read and all four lanes',async t=>{
  const change = lanes => { lanes[0].hash='0'.repeat(64) }
  await assert.rejects(fixture(t,change),/HISTORY_READER_DRIFT/)
  let alter
  const {check,base}=await fixture(t,lanes=>alter?.(lanes))
  alter=lanes=>{ lanes.pop() }
  await assert.rejects(check(),/HISTORY_LANES/)
  alter=lanes=>{ lanes[0].bytes-=4096 }
  await assert.rejects(check(),/HISTORY_LANE_BYTES/)
  alter=change
  await assert.rejects(check(),/HISTORY_PAGE_DRIFT/)
  await assert.rejects(check({full:true}),/HISTORY_READER_DRIFT/)
  alter=undefined
  assert.deepEqual(await check({full:true}),base)
})

test('volume path cannot excuse a same-count update',async t=>{
  const {db,check}=await fixture(t,()=>{})
  db.exec("UPDATE DailyReviewRun SET reportJson=replace(reportJson,'q','z') WHERE id='b'")
  await assert.rejects(check(),/HISTORY_PAGE_DRIFT/)
})

test('independent raw JSON, unrelated growth, lost reply and final full read agree',async t=>{
  const {db,check,base}=await fixture(t)
  db.exec("INSERT INTO Other VALUES(2,printf('%.*c',128500,'o'))")
  assert.deepEqual(await check(),base)
  db.exec(add)
  await assert.rejects(check(),/HISTORY_PAGE_DRIFT/)
  await check({append,abandon:true})
  const after=await check({append})
  assert.deepEqual(await check(),after)
  assert.deepEqual(await check({full:true}),after)
  for (const table of Object.keys(after)) {
    const rows=db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()
    assert.notEqual(after[table],base[table])
    assert.equal(after[table],createHash('sha256').update(JSON.stringify(rows)).digest('hex'))
  }
  await assert.rejects(check({append}),/HISTORY_APPEND_SCOPE/)
})

for (const [table,column] of [['Operation','resultJson'],['DailyReviewRun','reportJson']]) {
  test('unchanged row count and size do not mask changed '+table+' overflow bytes',async t=>{
    const {db,check}=await fixture(t)
    db.exec('UPDATE '+table+' SET '+column+'=substr('+column+",1,89999)||'!'")
    await assert.rejects(check(),/HISTORY_PAGE_DRIFT/)
  })
}

for (const [label,sql,code] of [
  ['second operation',add+"; INSERT INTO Operation VALUES('extra','x')",/HISTORY_EXTRA_ROW/],
  ['wrong parent',add.replace("'report','new'","'report','different'"),/HISTORY_PARENT/],
  ['wrong report',add.replace("'report'","'unexpected'"),/HISTORY_ID/],
  ['missing report',add.split(';')[0],/HISTORY_MISSING_ROW/],
  ['mutation instead of append',"UPDATE Other SET value='mutated'",/HISTORY_APPEND_ABSENT/],
  ['shadow page view','CREATE VIEW dbstat AS SELECT 1',/HISTORY_SHADOW/]
]) test('reject '+label,async t=>{
  const {db,check}=await fixture(t)
  db.exec(sql)
  await assert.rejects(check({append}),code)
})

test('final logical replay detects extra changes during the legitimate append',async t=>{
  const {db,check}=await fixture(t)
  db.exec("UPDATE Operation SET resultJson=substr(resultJson,1,89999)||'!';"+add)
  await check({append})
  await assert.rejects(check({full:true}),/HISTORY_LOGICAL_DRIFT/)
})
