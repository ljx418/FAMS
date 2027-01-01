import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { checkBackupLoad, checkDistribution, measureBackup } from './field-load.mjs'

const root = process.env.E48_PACKAGED_RUNS_340_ROOT
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function baseline() {
  const raw = fs.readFileSync(root + '/handover-358-proof-6f7df7de/load-baseline.json')
  assert.equal(sha(raw), 'f13b7bf584065c51c2b340a8ab33cce81afe7330ab9a0ba15b58d5d6ce85929a')
  return JSON.parse(raw)
}

test('the offline counter refuses writable sessions and unrelated schemas', () => {
  const db = new DatabaseSync(':memory:')
  try {
    assert.throws(() => measureBackup(db), /FIELD_LOAD_READ_ONLY/)
    db.exec('PRAGMA query_only=ON')
    assert.throws(() => measureBackup(db), /FIELD_LOAD_LAYOUT/)
  } finally { db.close() }
})

test('verified snapshot fits the pinned synthetic envelope, missing or wider inputs fail closed',
  { skip:!root }, () => {
    const { official, envelope } = baseline()
    assert.match(checkDistribution(official, envelope), /^[a-f0-9]{64}$/)
    assert.match(checkDistribution({...official, shape:envelope}, envelope), /^[a-f0-9]{64}$/)
    assert.throws(() => checkDistribution(official, official.shape), /FIELD_LOAD_ENVELOPE/)
    for (const invalid of [
      o => { o.structure = sha('other') },
      o => { o.shape.bins.pop() },
      o => { delete o.shape.out.OperationTask },
      o => { o.shape.out.Operation.blanks = 1 },
      o => { o.shape.out.Operation.count = 1762 },
      o => { o.shape.out.OperationTask.count = 0 },
      o => { delete o.shape.out.DailyReviewRun.metrics.dataQualityJson },
      o => { o.shape.out.Operation.metrics.resultJson.max = 20971552 },
      o => { o.shape.out.Operation.metrics.resultJson.greater[19] = 85 },
      o => { o.shape.out.Operation.metrics.resultJson.greater[2] = 710 },
      o => { o.shape.out.Operation.metrics.resultJson.greater.pop() },
      o => { o.shape.out.Operation.metrics.resultJson.sum = -1 },
      o => { o.shape.out.OperationTask.metrics.outputJson.sum++ },
      o => { o.shape.out.DailyReviewRun.metrics.reportJson.max = 1 },
    ]) {
      const o = structuredClone(official)
      invalid(o)
      assert.throws(() => checkDistribution(o, envelope), /FIELD_LOAD_/)
    }
  })

test('the selected aggregate must belong to the latest automatic copy', { skip:!root }, t => {
  const { official, envelope } = baseline()
  const dir = fs.mkdtempSync('/dev/shm/e48-load-')
  t.after(() => fs.rmSync(dir, {recursive:true}))
  const make = i => {
    const name = 'dev-2027010' + i + 'T041223456Z.db', backupPath = dir + '/' + name
    const raw = Buffer.alloc(4096,i)
    const manifest = JSON.stringify({backupPath, backupSizeBytes:raw.length, sha256:sha(raw),
      integrityCheck:'ok', foreignKeyViolationCount:0})
    fs.writeFileSync(backupPath, raw)
    fs.writeFileSync(backupPath + '.manifest.json', manifest)
    return {...official, bytes:raw.length, name, manifest:sha(manifest), sha256:sha(raw)}
  }
  const [old, , current] = [1,2,3].map(make)
  assert.match(checkBackupLoad(dir, current, envelope), /^[a-f0-9]{64}$/)
  assert.throws(() => checkBackupLoad(dir, old, envelope), /FIELD_LOAD_NEWEST/)
  for (const patch of [{manifest:old.manifest}, {sha256:old.sha256}, {bytes:8192}])
    assert.throws(() => checkBackupLoad(dir, {...current,...patch}, envelope), /FIELD_LOAD_RECEIPT/)
  fs.appendFileSync(dir + '/' + current.name + '.manifest.json',' ')
  assert.throws(() => checkBackupLoad(dir, current, envelope), /FIELD_LOAD_RECEIPT/)
  fs.appendFileSync(dir + '/' + old.name,'x')
  assert.throws(() => checkBackupLoad(dir, current, envelope), /FIELD_LOAD_FILE/)
})
