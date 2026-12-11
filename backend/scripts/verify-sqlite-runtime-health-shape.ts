import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat, truncate } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { hasCompleteSqliteValidationEvidence, inspectSqliteFileShape } from '../src/services/runtime/runtimeHealthService.js'

const execFileAsync = promisify(execFile)
const fixtureDir = await mkdtemp(join(tmpdir(), 'fams-sqlite-shape-'))
const databasePath = join(fixtureDir, 'fixture.db')

try {
  await execFileAsync('sqlite3', [databasePath, 'PRAGMA page_size=4096; CREATE TABLE evidence(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO evidence(value) VALUES (zeroblob(16384)); VACUUM;'])
  const healthy = await inspectSqliteFileShape(databasePath)
  assert.equal(healthy.status, 'completed')
  assert.equal(healthy.healthy, true)

  const before = await stat(databasePath)
  await truncate(databasePath, before.size - 4096)
  const truncated = await inspectSqliteFileShape(databasePath)
  assert.equal(truncated.status, 'completed')
  assert.equal(truncated.healthy, false)
  assert.equal(truncated.error, 'sqlite_file_shape_mismatch')

  const successfulPragma = { status: 'completed', rows: [{ result: 'ok' }] }
  assert.equal(hasCompleteSqliteValidationEvidence({
    databaseUrlKind: 'sqlite',
    lightweight: true,
    structuralCheck: healthy,
    integrityCheck: { status: 'skipped_lightweight', rows: [] },
    quickCheck: { status: 'skipped_lightweight', rows: [] },
  }), false)
  assert.equal(hasCompleteSqliteValidationEvidence({
    databaseUrlKind: 'sqlite',
    lightweight: false,
    structuralCheck: healthy,
    integrityCheck: successfulPragma,
    quickCheck: successfulPragma,
  }), true)

  console.log(JSON.stringify({
    status: 'PASS',
    checks: {
      validHeaderPageShapeAccepted: true,
      tailTruncationRejectedWithoutFullScan: true,
      lightweightHealthCannotPromoteFormalValidation: true,
      explicitFullChecksCanPromoteFormalValidation: true,
    },
  }, null, 2))
} finally {
  await rm(fixtureDir, { recursive: true, force: true })
}
