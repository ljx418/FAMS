// Disposable 4 KiB rehearsal only. This is a sizing model, not account data.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const page = 4096
export const operationIndex = 'CREATE INDEX Operation_updatedAt_idx ON Operation(updatedAt)'
export const reviewIndex = 'CREATE INDEX DailyReviewRun_updatedAt_idx ON DailyReviewRun(updatedAt)'

// The caller owns the offline file and recovery point. This rehearsal
// deliberately refuses other ledgers, partial installs and unbound drops.
export function changeWideIndexes(db, action, expected, checkpoint) {
  assert(['create','drop'].includes(action) && typeof checkpoint === 'function')
  assert(!db.isTransaction && db.prepare('PRAGMA busy_timeout').get().timeout === 0)
  const get = sql => db.prepare(sql).get()
  const schema = () => {
    const rows = db.prepare('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ORDER BY type,name').all()
    return {
      version:get('PRAGMA main.schema_version').schema_version,
      hash:createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
    }
  }
  const create = action === 'create'
  const pair = [['Operation_updatedAt_idx',operationIndex],['DailyReviewRun_updatedAt_idx',reviewIndex]]
  const definitions = db.prepare('SELECT sql FROM main.sqlite_schema WHERE name=? COLLATE NOCASE')
  const check = installed => {
    for (const [name,sql] of pair) {
      const rows = definitions.all(name).map(r => r.sql)
      assert.deepEqual(rows, installed ? [sql] : [], 'INDEX_OWNERSHIP:' + name)
    }
  }
  const started = performance.now()
  db.exec('BEGIN EXCLUSIVE')
  const locked = performance.now()
  try {
    assert.equal(get('PRAGMA main.page_size').page_size, page)
    assert.equal(get('PRAGMA main.journal_mode').journal_mode, 'delete')
    assert.equal(get('PRAGMA main.auto_vacuum').auto_vacuum, 0)
    assert(get('PRAGMA main.synchronous').synchronous >= 2)
    assert.equal(get("SELECT email FROM main.User WHERE id='default'")?.email, 'default@example.invalid')
    assert(get("SELECT id FROM main.DailyReviewRun WHERE id='history-bplus-saved'"))
    assert(get("SELECT id FROM main.Operation WHERE id='wide-tail' AND type='synthetic'"))
    check(!create)
    const before = schema()
    if (create) assert.equal(before.version, expected, 'INDEX_VERSION')
    else assert.deepEqual(before, expected?.after, 'INDEX_OWNER')
    checkpoint('locked')
    const statements = []
    for (const [name,sql] of create ? pair : pair.reverse()) {
      const start = performance.now()
      db.exec(create ? sql : 'DROP INDEX main.' + name)
      statements.push({name,ms:performance.now()-start})
      checkpoint(name)
    }
    check(create)
    const after = schema()
    assert.equal(after.version, before.version+2, 'INDEX_SCHEMA')
    if (!create) assert.equal(after.hash, expected.before.hash, 'INDEX_RESTORE')
    checkpoint('commit')
    const ready = performance.now()
    db.exec('COMMIT')
    const end = performance.now()
    return {action,before,after,statements,waitMs:locked-started,lockMs:end-locked,commitMs:end-ready}
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
  }
}

function payload(id, overflow) {
  const pattern = createHash('sha256').update(id).digest('hex')
  const length = 1024 + overflow * (page - 4)
  return '{"synthetic":true,"padding":"' + pattern.repeat(Math.ceil(length / 64)).slice(0, length) + '"}'
}

// Keep the old task-heavy case separate. Eight operations per review,
// twice as many overflow pages per report as per operation (about 80:20).
export function growWideFixture(db, bytes, capacity, indexes = []) {
  const get = sql => db.prepare(sql).get()
  assert.equal(get("SELECT email FROM User WHERE id='default'")?.email, 'default@example.invalid')
  assert(get("SELECT id FROM DailyReviewRun WHERE id='history-bplus-saved'"))
  assert.equal(get('PRAGMA page_size').page_size, page)
  assert.equal(get('PRAGMA auto_vacuum').auto_vacuum, 0)
  assert.equal(get('PRAGMA journal_mode').journal_mode, 'delete')
  assert.equal(get('PRAGMA freelist_count').freelist_count, 0)
  assert.deepEqual(indexes, [operationIndex, reviewIndex].slice(0, indexes.length))
  const target = bytes / page
  assert(Number.isSafeInteger(target) && target <= 2 ** 21)
  const size = db.prepare('PRAGMA page_count')
  const left = () => target - size.get().page_count
  const batches = Math.min(192, Math.floor(left() / 128))
  assert(batches >= 2, 'WIDE_FIXTURE_TOO_SMALL')
  capacity(0)
  assert.equal(get('PRAGMA max_page_count=' + target).max_page_count, target)
  const op = db.prepare(`INSERT INTO Operation
    (id,userId,type,status,requestedAt,startedAt,completedAt,resultJson,createdAt,updatedAt)
    VALUES (?,'default','synthetic','completed',1,1,2,?,1,2)`)
  const task = db.prepare(`INSERT INTO OperationTask
    (id,operationId,name,status,outputJson,startedAt,completedAt,createdAt,updatedAt)
    VALUES (?,?,'synthetic','completed',?,1,2,1,2)`)
  const review = db.prepare(`INSERT INTO DailyReviewRun
    (id,userId,operationId,sessionType,triggerSource,status,generatedAt,completedAt,reportJson,createdAt,updatedAt)
    VALUES (?,'default',?,'synthetic','synthetic','completed',1,2,?,1,2)`)
  try {
    for (const sql of indexes) db.exec(sql)
    for (let batch = 0; batch < batches; batch++) {
      db.exec('BEGIN IMMEDIATE')
      const extra = Math.floor((left() - 48) / ((batches - batch) * 10))
      assert(extra >= 1)
      let id
      for (let i = 0; i < 8; i++) {
        id = 'wide-operation-' + (batch * 8 + i)
        op.run(id, payload(id, extra))
        task.run('task-' + id, id, payload(id, 0))
      }
      const report = 'wide-review-' + batch
      review.run(report, id, payload(report, extra * 2))
      if (batch + 1 === batches) {
        // Size the tail inside the final transaction. No update to a large
        // report, free pages, sparse file, or bytes beyond SQLite's image.
        const tail = 'wide-tail'
        op.run(tail, payload(tail, 0))
        assert(left() >= 0 && left() < 64)
        db.prepare('UPDATE Operation SET resultJson=? WHERE id=?').run(payload(tail, left()), tail)
        assert.equal(left(), 0, 'FIXTURE_SIZE_DRIFT')
        assert.equal(get('PRAGMA freelist_count').freelist_count, 0)
      }
      db.exec('COMMIT')
      capacity(batch + 1)
    }
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
  }
  return { operations:batches * 8 + 1, reviews:batches, tasks:batches * 8 }
}
