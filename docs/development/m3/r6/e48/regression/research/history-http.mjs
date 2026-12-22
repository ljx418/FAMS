// Executed only in a fresh D47f namespace. Never import a live application on the host.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, statfsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { db, isolation, reserve, start, vacant } from './r6switchServer.ts'
import { historyRows, expected } from './history-input.mjs'

assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
assert.equal(process.env.FAMS_TEST_VOLUME, undefined)
assert.equal(process.env.FAMS_TEST_ROLLBACK, undefined)
const installed = isolation('installed')
assert.equal(db, '/work/C/test.db')
vacant()
const { hash } = await import('../dist/platform/account-context/contracts.js')
const { detailSha256 } = await import('../dist/services/portfolio-backtest/portfolioArchive.js')
const legacy = historyRows(detailSha256)
assert.deepEqual(legacy.map(x => x.id), ['classic','v3','v4'])
execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], {timeout:20000})
assert.equal(realpathSync(db), db)
const { prisma } = await import('/work/N/backend/dist/db/prisma.js')
try {
  await prisma.user.create({data:{id:'default',email:'default@example.invalid',name:'fixture',passwordHash:'disabled'}})
  for (const row of legacy) await prisma.operation.create({data:{
    ...row, userId:'default', requestedAt:new Date('2026-01-01'), completedAt:new Date('2026-01-01'),
  }})
} finally { await prisma.$disconnect() }

const seal = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const file = () => {
  const s = lstatSync(db)
  assert(s.isFile() && s.nlink === 1)
  return [s.dev, s.ino]
}
const id = file()
function inspect(fn) {
  assert.deepEqual(file(), id)
  const reader = new DatabaseSync(db,{readOnly:true})
  try { return fn(reader) } finally { reader.close() }
}

// A closed three-record display fixture, not a general maintenance admission policy.
function snapshot() {
  return inspect(reader => {
    const rows = reader.prepare('SELECT * FROM Operation ORDER BY id').all()
    assert.equal(rows.length, legacy.length)
    for (const [index, row] of rows.entries()) {
      const original = legacy[index]
      assert.equal(row.id, original.id)
      assert.equal(row.type, original.type)
      assert.equal(row.userId, 'default')
      assert.equal(row.status, original.status)
      assert.equal(row.resultJson, original.resultJson)
      assert(row.completedAt !== null && row.leaseToken === null && !row.cancelRequested)
    }
    for (const name of ['OperationTask','DailyReviewRun'])
      assert.equal(reader.prepare('SELECT id FROM '+name+' LIMIT 1').get(), undefined)
    return seal(rows)
  })
}
const original = snapshot()
const unchanged = () => assert.equal(snapshot(), original)
const report = data => console.log('E48_HISTORY_HTTP ' + JSON.stringify(data))
// N requires a verified recovery point even for the read-only template probe.
const backupDir = '/work/C/backups'
assert.equal(lstatSync(backupDir,{throwIfNoEntry:false}), undefined)
const free = () => {
  const s = statfsSync(db)
  return s.bavail * s.bsize
}
assert(free() > 2 * lstatSync(db).size + 16 * 1024 ** 2)
const { runVerifiedSqliteBackup } = await import('../dist/services/runtime/sqliteBackupService.js')
const { manifest } = await runVerifiedSqliteBackup({databasePath:db,backupDir,reason:'r6-isolated'})
assert.equal(manifest.databasePath,db)
assert(realpathSync(manifest.backupPath).startsWith(backupDir+'/'))
assert.equal(manifest.integrityCheck,'ok')
assert.equal(manifest.foreignKeyViolationCount,0)
assert.equal(createHash('sha256').update(readFileSync(manifest.backupPath)).digest('hex'),manifest.sha256)
assert(free() > 16 * 1024 ** 2)
unchanged()
report({installed, original, expected, backup:manifest.sha256, bytes:manifest.backupSizeBytes})

for (const order of ['NC','CN']) for (const tree of order) {
  const slot = await reserve()
  await slot.release()
  const t0 = process.hrtime.bigint()
  const elapsed = () => Number(process.hrtime.bigint() - t0)
  const live = await start(tree, slot.port, unchanged)
  const ready = elapsed()
  const samples = []
  try {
    unchanged()
    const reader = new DatabaseSync(db,{readOnly:true})
    try {
      const version = reader.prepare('PRAGMA data_version')
      const initial = version.get().data_version
      const paths = legacy.map(({id}) => '/api/v1/portfolio-backtest/' +
        (id === 'classic' ? 'runs/classic' : 'alipay-comparison/runs/' + id))
      for (let i = 0; i < 311; i++) for (let k = 0; k < paths.length; k++) {
        const j = (i+k) % paths.length
        const at = elapsed()
        const response = await live.api(paths[j])
        const end = elapsed()
        assert.equal(response.operationId, legacy[j].id)
        assert.equal(response.status, legacy[j].status)
        assert.equal(hash(response), expected[j].projection[tree === 'N' ? 0 : 1])
        samples.push([j,at,end-at])
      }
      assert.equal(version.get().data_version, initial, 'commit during history reads')
      assert.deepEqual(file(), id)
    } finally { reader.close() }
    await live.stop()
    vacant()
    unchanged()
    report({order,tree,ready,samples,original})
  } finally { await live.cleanup() }
}
vacant()
unchanged()
report({completed:4, reads:4*311*3, original})
