// Offline input from the publisher's already verified, read-only backup.
// Never open the live ledger, keep business values, or add a scan to t0.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { fileIdentity } from '../controller/maintenance-reader.mjs'
import { distributedBytes, distributedFixture } from '../controller/windows.mjs'

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const schema = '9973215120618f2651713cbd45139db391563aedc7cd7f62a83de8d378acaf3c'
const columns = {
  Operation:['inputJson','resultJson','errorJson','recoveryJson','artifactRefsJson'],
  DailyReviewRun:['strategyVersionIdsJson','reportJson','dataQualityJson'],
  OperationTask:['inputJson','outputJson','warningsJson','metricsJson','errorJson'],
}
const rowCaps = { Operation:1761, DailyReviewRun:201, OperationTask:1664 }
const bins = [0,1,4,16,64,128,256,384,512,640,768,1024,1536,1792,2048,2560,
  3072,4096,5120,6144,7168,8192,10240,12288,14336,16384,18432,20480,24576,32768,65536,131072]

function schemaOf(db) {
  // The historical review has another physical column order. Compare names,
  // key order, collation and flags, not the table's column ordinals.
  const withoutId = ({cid, ...rest}) => rest
  return digest([...Object.keys(columns), 'SchedulerLease', 'PortfolioBacktestDefaultRun'].map(table => {
    const fields = db.prepare("PRAGMA main.table_xinfo('" + table + "')").all()
    const indexes = db.prepare("PRAGMA main.index_list('" + table + "')").all()
    const keys = db.prepare('SELECT seqno,cid,name,desc,coll,key FROM pragma_index_xinfo(?) ORDER BY seqno')
    assert.equal(db.prepare("SELECT count(*) AS n FROM main.sqlite_schema WHERE type='trigger' AND tbl_name=?")
      .get(table).n, 0, 'FIELD_LOAD_TRIGGER')
    return [table, digest(fields.map(withoutId).sort((a,b) => a.name.localeCompare(b.name))),
      digest(indexes.map(i => [i.name,i.unique,i.origin,i.partial,keys.all(i.name).map(withoutId)])
        .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0))]
  }))
}

export function measureBackup(db) {
  const stamp = () => {
    assert.equal(db.prepare('PRAGMA query_only').get().query_only, 1, 'FIELD_LOAD_READ_ONLY')
    assert.equal(db.prepare('SELECT total_changes() AS n').get().n, 0, 'FIELD_LOAD_WRITES')
    return db.prepare('PRAGMA main.data_version').get().data_version
  }
  const before = stamp()
  for (const [key, value] of Object.entries({page_size:4096, journal_mode:'delete', auto_vacuum:0}))
    assert.equal(db.prepare('PRAGMA main.' + key).get()[key], value, 'FIELD_LOAD_LAYOUT')
  const bytes = db.prepare('PRAGMA main.page_count').get().page_count * 4096
  within(bytes, distributedBytes, 'backupBytes')
  const structure = schemaOf(db)
  assert.equal(structure, schema, 'FIELD_LOAD_SCHEMA')
  const out = {}
  for (const [table, names] of Object.entries(columns)) {
    const count = db.prepare('SELECT count(*) AS n FROM main.' + table).get().n
    within(count, rowCaps[table], table)
    const terms = names.map(f => 'coalesce(octet_length("' + f + '"),0)')
    const values = db.prepare('SELECT completedAt IS NULL AS pending, typeof(updatedAt) AS ts, ' +
      terms.map((s,i) => s + ' AS w' + i).join(',') + ' FROM main.' + table + ' LIMIT ?').all(count + 1)
    assert.equal(values.length, count, 'FIELD_LOAD_DRIFT')
    assert(values.every(row => row.ts === 'integer'), 'FIELD_LOAD_TIMESTAMP')
    const metrics = {}
    for (const [i, name] of [...names, 'all'].entries()) {
      const widths = values.map(row => name === 'all'
        ? terms.reduce((n, _, j) => n + row['w' + j], 0) : row['w' + i])
      metrics[name] = { sum:widths.reduce((n, w) => n + w, 0), max:Math.max(0, ...widths),
        greater:bins.map(k => widths.filter(w => w > k * 1024).length) }
    }
    out[table] = { count:values.length, blanks:values.filter(row => row.pending).length, metrics }
  }
  assert.equal(stamp(), before, 'FIELD_LOAD_DRIFT')
  return { bytes, structure, shape:{out, bins:[...bins]} }
}

function within(value, limit, key) {
  assert(Number.isSafeInteger(value) && value >= 0 && value <= limit, 'FIELD_LOAD_RANGE:' + key)
}

// The bound is measured on the pinned image, never chosen by the caller.
export function checkDistribution(observed, envelope) {
  assert.equal(digest(envelope), distributedFixture.widths, 'FIELD_LOAD_ENVELOPE')
  assert.equal(observed?.structure, schema, 'FIELD_LOAD_SCHEMA')
  assert.deepEqual(observed.shape?.bins, bins, 'FIELD_LOAD_BINS')
  const actual = observed.shape.out
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(columns).sort(), 'FIELD_LOAD_TABLES')
  for (const [name, bound] of Object.entries(envelope.out)) {
    const row = actual[name]
    assert.equal(bound.count, rowCaps[name], 'FIELD_LOAD_LIMITS')
    within(row.count, bound.count, name)
    assert(row.count > 0 && row.blanks === 0, 'FIELD_LOAD_INCOMPLETE:' + name)
    assert.deepEqual(Object.keys(row.metrics).sort(), Object.keys(bound.metrics).sort(), 'FIELD_LOAD_COLUMNS')
    let total = 0
    for (const [field, cap] of Object.entries(bound.metrics)) {
      const m = row.metrics[field], key = name + '.' + field
      within(m.sum, cap.sum, key)
      within(m.max, Math.min(cap.max, m.sum), key)
      assert(Array.isArray(m.greater) && m.greater.length === bins.length, 'FIELD_LOAD_BINS')
      let previous = row.count
      for (const [j, k] of bins.entries()) {
        const count = m.greater[j]
        within(count, Math.min(previous, cap.greater[j]), key + '>' + k)
        assert((count > 0) === (m.max > k * 1024), 'FIELD_LOAD_MAX:' + key)
        previous = count
      }
      assert(m.sum <= m.greater[0] * m.max, 'FIELD_LOAD_SUM:' + key)
      if (field !== 'all') total += m.sum
    }
    assert.equal(row.metrics.all.sum, total, 'FIELD_LOAD_TOTAL:' + name)
  }
  return digest(observed)
}

// The caller also pins the full inventory via fieldFiles. This links the
// measurements to its newest verified copy rather than an arbitrary archive.
export function checkBackupLoad(backupDir, observed, envelope) {
  const names = fs.readdirSync(backupDir).filter(n => n.endsWith('.db')).sort()
  assert(names.length === 3 && names.every(n => /^dev-\d{8}T\d{9}Z\.db$/.test(n)), 'FIELD_LOAD_NAMES')
  for (const name of names) {
    const file = backupDir + '/' + name
    const stat = fs.lstatSync(file)
    assert(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= distributedBytes &&
      stat.size % 4096 === 0, 'FIELD_LOAD_FILE')
  }
  assert.equal(observed?.name, names.at(-1), 'FIELD_LOAD_NEWEST')
  const copy = backupDir + '/' + observed.name
  const manifest = copy + '.manifest.json'
  const stamp = fileIdentity(manifest)
  assert(fs.statSync(manifest).size <= 65536, 'FIELD_LOAD_RECEIPT')
  const raw = fs.readFileSync(manifest)
  const m = JSON.parse(raw)
  assert(stamp === fileIdentity(manifest) && createHash('sha256').update(raw).digest('hex') === observed.manifest &&
    m.backupPath === copy && m.sha256 === observed.sha256 && m.backupSizeBytes === observed.bytes &&
    observed.bytes === fs.statSync(copy).size && m.integrityCheck === 'ok' && m.foreignKeyViolationCount === 0,
    'FIELD_LOAD_RECEIPT')
  return checkDistribution(observed, envelope)
}
