// One-time preparation of a private, disposable copy of the 316 synthetic
// ledger. This writer is never imported by the maintenance package.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const MiB = 2 ** 20
const originalPages = 1222173
const targetPages = 4780 * MiB / 4096
export const seedDigest = 'aaeededf7de6e573c37b1a8e5f94de679dda8a00302feb95c79c09ce795fe422'

function pad(id, length) {
  const padding = sha(id).repeat(Math.ceil(length / 64)).slice(0, length)
  return '{"synthetic":true,"padding":"' + padding + '"}'
}

export function distributeCopy(db, verifiedCopy, capacity) {
  assert.equal(verifiedCopy, seedDigest, 'DISTRIBUTION_SEED')
  assert(!db.isTransaction && typeof capacity === 'function')
  const get = sql => db.prepare(sql).get()
  const count = table => get('SELECT count(*) AS n FROM main.' + table).n
  const totals = () => ['Operation','DailyReviewRun','OperationTask'].map(count)
  const free = () => get('PRAGMA main.freelist_count').freelist_count
  const pages = () => get('PRAGMA main.page_count').page_count
  const schema = () => sha(JSON.stringify(db.prepare(
    'SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ORDER BY type,name').all()))
  const expected = '9cdc26eaa875fc4617fdbd27b7d3c46a34cc93df2d48b597a4ba0fe310176e86'
  capacity()
  assert.equal(pages(), originalPages)
  assert.equal(free(), 0)
  assert.equal(get('PRAGMA main.page_size').page_size, 4096)
  assert.equal(get('PRAGMA main.journal_mode').journal_mode, 'delete')
  assert.equal(get('PRAGMA main.auto_vacuum').auto_vacuum, 0)
  assert.equal(get('PRAGMA main.schema_version').schema_version, 345)
  assert.equal(schema(), expected)
  assert.equal(get('PRAGMA busy_timeout').timeout, 0)
  assert(get('PRAGMA main.synchronous').synchronous >= 2)
  assert.equal(get('PRAGMA foreign_keys').foreign_keys, 1)
  assert.equal(get("SELECT email FROM main.User WHERE id='default'")?.email, 'default@example.invalid')
  assert(get("SELECT id FROM main.DailyReviewRun WHERE id='history-bplus-saved'"))
  assert(get("SELECT id FROM main.Operation WHERE id='wide-tail' AND type='synthetic'"))
  assert.deepEqual(totals(), [1547,201,1536])
  assert.equal(get('PRAGMA main.max_page_count=' + originalPages).max_page_count, originalPages)

  // Keep the rollback journal bounded, and never resume a half-shaped file.
  function group(length, batch, change) {
    for (let i=0; i<length; i+=batch) {
      capacity()
      db.exec('BEGIN EXCLUSIVE')
      try {
        for (let j=i; j<Math.min(i+batch, length); j++) change(j)
        capacity()
        db.exec('COMMIT')
      } finally {
        if (db.isTransaction) db.exec('ROLLBACK')
      }
      capacity()
    }
  }
  const one = result => assert.equal(result.changes, 1)
  const body = db.prepare("UPDATE main.Operation SET resultJson=? WHERE id=? AND type='synthetic' AND status='completed'")
  const trim = db.prepare(`UPDATE main.Operation SET inputJson=?,resultJson=?,errorJson=?,recoveryJson=?,artifactRefsJson=?
    WHERE id=? AND type='synthetic' AND status='completed'`)
  const quality = db.prepare("UPDATE main.DailyReviewRun SET strategyVersionIdsJson=? WHERE id=? AND sessionType='synthetic'")
  const add = db.prepare(`INSERT INTO main.Operation
    (id,userId,type,status,requestedAt,startedAt,completedAt,inputJson,resultJson,createdAt,updatedAt)
    VALUES (?,'default','synthetic','completed',1,1,2,?,?,1,2)`)
  const task = db.prepare(`INSERT INTO main.OperationTask
    (id,operationId,name,status,inputJson,outputJson,warningsJson,metricsJson,errorJson,startedAt,completedAt,createdAt,updatedAt)
    VALUES (?,?,'synthetic','completed',?,?,?,?,?,1,2,1,2)`)

  // At zero free pages, even shrinking the first row while widening several
  // other columns can exhaust SQLite's allocator. Free its overflow first.
  group(560,24,i => {
    const id = 'wide-operation-' + i
    if (i === 0) {
      one(body.run('{"synthetic":true}', id))
      assert(free() > 400)
    }
    one(trim.run(pad(id, i<4 ? 524288 : i<56 ? 33792 : 4096), pad(id,230*1024),
      pad(id,1000), pad(id,290), '[' + pad(id,i<10 ? 56000 : i<30 ? 8000 : 2048) + ']', id))
  })
  group(48,8,i => one(quality.run('["' + sha('series'+i).repeat(4) + '"]','wide-review-'+i)))
  assert(free()*4092 > 1145*MiB)
  group(176,4,i => {
    const id = 'dist358-op-' + i
    const width = i<14 ? 20 : i<64 ? 13 : i<84 ? 6 : i<104 ? 3 : 0.25
    one(add.run(id, pad(id,8192), pad(id,width*MiB)))
    if (i<128) one(task.run('dist358-task-'+i, id, pad(id,i<5 ? 41984 : 4096),
      pad(id,i<8 ? 393216 : 32768), '[' + pad(id,2200) + ']', pad(id,6144), pad(id,280)))
  })

  // Consume the remaining free pages using real SQLite overflow chains.
  const spare = free()
  assert(spare>0 && spare*4092<144*MiB)
  let tails = 0
  while (free()>0) {
    assert(tails<48 && free()>4)
    group(1,1,() => {
      const id = 'dist358-body-' + tails++
      one(add.run(id, pad(id,32), pad(id,1024)))
      const n = free(), blocks = n<=824 ? n : 820
      one(body.run(pad(id,1024+4092*blocks), id))
      assert(free()<=n-blocks+1 && free()<n)
    })
  }
  assert.equal(pages(),originalPages)
  assert.equal(get('PRAGMA main.max_page_count=' + targetPages).max_page_count, targetPages)
  group(1,1,() => {
    const id = 'dist358-headroom'
    one(add.run(id,pad(id,32),pad(id,1024)))
    const left = targetPages - pages()
    assert(left>0)
    one(body.run(pad(id,1024+4092*left),id))
    assert.equal(pages(),targetPages)
    assert.equal(free(),0)
    assert.equal(schema(),expected)
    assert.deepEqual(totals(),[1547+176+tails+1,201,1664])
  })
  return {bytes:targetPages*4096, totals:totals(), tails, spare}
}
