import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { changeWideIndexes, growWideFixture, operationIndex, reviewIndex } from './wide-fixture.mjs'

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'fams-wide-'))
  const file = join(directory, 'synthetic.db')
  const db = new DatabaseSync(file)
  const handles = [db]
  t.after(() => {
    for (const handle of handles) if (handle.isOpen) handle.close()
    rmSync(directory, { recursive:true, force:true })
  })
  db.exec(`
    PRAGMA page_size=4096;
    CREATE TABLE User (id TEXT PRIMARY KEY,email TEXT);
    INSERT INTO User VALUES ('default','default@example.invalid');
    CREATE TABLE Operation (id TEXT PRIMARY KEY,userId,type,status,requestedAt,startedAt,
      completedAt,resultJson,createdAt,updatedAt);
    CREATE TABLE OperationTask (id TEXT PRIMARY KEY,operationId REFERENCES Operation(id),
      name,status,outputJson,startedAt,completedAt,createdAt,updatedAt);
    CREATE TABLE DailyReviewRun (id TEXT PRIMARY KEY,userId,operationId UNIQUE REFERENCES Operation(id),
      sessionType,triggerSource,status,generatedAt,completedAt,reportJson,createdAt,updatedAt);
    INSERT INTO DailyReviewRun (id) VALUES ('history-bplus-saved');
  `)
  return { db, file, handles }
}

for (const indexes of [[],[operationIndex],[operationIndex,reviewIndex]]) {
  test('wide synthetic ledger, narrow time indexes: ' + indexes.length, t => {
    const { db, file } = fixture(t)
    let boundary = 0
    const bytes = 6 * 1024 ** 2
    const rows = growWideFixture(db, bytes, step => {
      assert.equal(step, boundary++)
      assert(!db.isTransaction)
    }, indexes)
    assert.equal(rows.reviews, boundary - 1)
    assert.equal(rows.operations, 8 * rows.reviews + 1)
    assert.equal(rows.tasks, 8 * rows.reviews)
    assert.equal(statSync(file).size, bytes)
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined)
    for (const [table, column, count] of [
      ['Operation','resultJson',rows.operations],
      ['DailyReviewRun','reportJson',rows.reviews],
      ['OperationTask','outputJson',rows.tasks],
    ]) {
      const info = db.prepare(`SELECT COUNT(*) n, SUM(length(${column})) size FROM ${table}
        WHERE status='completed' AND completedAt=2 AND updatedAt=2 AND json_valid(${column})`).get()
      assert.equal(info.n, count)
      assert(info.size > (table === 'OperationTask' ? 0 : bytes / 10))
    }
    const ddl = db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND sql IS NOT NULL ORDER BY rowid").all()
    assert.deepEqual(ddl.map(row => row.sql), indexes)
  })
}

test('capacity loss stops on a committed boundary; no implicit DDL on invalid scope', t => {
  const { db } = fixture(t)
  const bytes = 4 * 1024 ** 2
  assert.throws(() => growWideFixture(db,bytes,()=>{},[reviewIndex]), assert.AssertionError)
  assert.throws(() => growWideFixture(db,bytes,n => { if (n === 1) throw Error('capacity') }), /capacity/)
  assert(!db.isTransaction)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM Operation').get().n, 8)
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name LIKE '%updatedAt_idx'").get().n, 0)
  db.exec("UPDATE User SET email='other@example.invalid'")
  assert.throws(() => growWideFixture(db,bytes,()=>{},[operationIndex]), assert.AssertionError)
})

function sample(t) {
  const f = fixture(t)
  growWideFixture(f.db, 4 * 1024 ** 2, () => {})
  // The construction handle has a hard page cap. The offline change uses
  // a newly opened handle after the fixture producer releases the ledger.
  f.db.close()
  f.db = new DatabaseSync(f.file)
  f.handles.push(f.db)
  const version = () => f.db.prepare('PRAGMA schema_version').get().schema_version
  const names = () => f.db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND name LIKE '%updatedAt_idx' ORDER BY name").all().map(r=>r.name)
  return {...f, version, names}
}

test('the construction page cap rejects growth without leaving a partial index', t => {
  const {db} = fixture(t)
  growWideFixture(db,4 * 1024 ** 2,()=>{})
  const v=db.prepare('PRAGMA schema_version').get().schema_version
  assert.throws(() => changeWideIndexes(db,'create',v,()=>{}), e=>e.errcode===13)
  assert(!db.isTransaction)
  assert.equal(db.prepare('PRAGMA schema_version').get().schema_version,v)
})

test('offline wide pair excludes a second reader, never waits behind a holder and returns to the same schema', t => {
  const {db,file,version,names,handles} = sample(t)
  const other = new DatabaseSync(file)
  handles.push(other)
  const v = version()
  other.exec('BEGIN IMMEDIATE')
  assert.throws(() => changeWideIndexes(db,'create',v,()=>{}), /locked/)
  assert(!db.isTransaction)
  other.exec('ROLLBACK')
  const added = changeWideIndexes(db,'create',v,()=>assert.throws(()=>other.prepare('SELECT * FROM User').get(),/locked/))
  assert.equal(added.after.version, v+2)
  assert.deepEqual(names(),['DailyReviewRun_updatedAt_idx','Operation_updatedAt_idx'])
  assert.throws(() => changeWideIndexes(db,'create',version(),()=>{}), /INDEX_OWNERSHIP/)
  assert.throws(() => changeWideIndexes(db,'drop',null,()=>{}), /INDEX_OWNER/)
  const dropped = changeWideIndexes(db,'drop',added,()=>{})
  assert.deepEqual(names(),[])
  assert.equal(dropped.after.hash, added.before.hash)
  assert.equal(version(),v+4)
  changeWideIndexes(db,'create',version(),()=>{})
  assert.throws(() => changeWideIndexes(db,'drop',added,()=>{}), /INDEX_OWNER/)
  assert.equal(names().length,2)
})

test('refuses schema drift, partial and foreign definitions or the wrong fixture', t => {
  const {db,version,names} = sample(t)
  const run = (v=version()) => changeWideIndexes(db,'create',v,()=>{})
  assert.throws(() => run(version()+1), /INDEX_VERSION/)
  db.exec('CREATE INDEX Operation_updatedAt_idx ON Operation(createdAt)')
  assert.throws(() => run(), /INDEX_OWNERSHIP/)
  assert.throws(() => changeWideIndexes(db,'drop',{},()=>{}), /INDEX_OWNERSHIP/)
  assert.deepEqual(names(),['Operation_updatedAt_idx'])
  db.exec('DROP INDEX Operation_updatedAt_idx')
  db.exec(reviewIndex)
  assert.throws(() => run(), /INDEX_OWNERSHIP/)
  db.exec("DROP INDEX DailyReviewRun_updatedAt_idx; UPDATE User SET email='other@example.invalid'")
  assert.throws(() => run(), assert.AssertionError)
  assert.deepEqual(names(),[])
  assert(!db.isTransaction)
})

for (const step of ['locked','Operation_updatedAt_idx','DailyReviewRun_updatedAt_idx','commit']) {
  test('no partial creation or removal on stop at ' + step, t => {
    const {db,version,names} = sample(t)
    const guard = s => { if (s===step) throw Error('admission') }
    const v = version()
    assert.throws(() => changeWideIndexes(db,'create',v,guard), /admission/)
    assert.deepEqual(names(),[])
    assert.equal(version(),v)
    const added = changeWideIndexes(db,'create',v,()=>{})
    assert.throws(() => changeWideIndexes(db,'drop',added,guard), /admission/)
    assert.equal(names().length,2)
    assert.equal(version(),v+2)
    assert(!db.isTransaction)
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  })
}
