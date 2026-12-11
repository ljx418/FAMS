import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runVerifiedSqliteBackup, sqliteBackupService } from '../src/services/runtime/sqliteBackupService.js'
import { inspectSqliteRestore, restoreVerifiedSqliteBackup } from '../src/services/runtime/sqliteRestoreService.js'
import { acquireSqliteWriterLock } from '../src/db/sqliteWriterLock.js'

const dir = await mkdtemp(join(tmpdir(), 'fams-sqlite-backup-test-'))
try {
  const databasePath = join(dir, 'fixture.db')
  const backupDir = join(dir, 'automatic')
  execFileSync('sqlite3', [databasePath, 'PRAGMA foreign_keys=ON; CREATE TABLE sample(id INTEGER PRIMARY KEY, value TEXT NOT NULL); INSERT INTO sample(value) VALUES ("original");'])

  const first = await runVerifiedSqliteBackup({
    databasePath,
    backupDir,
    reason: 'fixture-1',
    retention: 2,
    now: new Date('2026-10-25T00:00:00.000Z'),
  })
  await assert.rejects(
    () => runVerifiedSqliteBackup({
      databasePath,
      backupDir,
      reason: 'duplicate-destination',
      retention: 2,
      now: new Date('2026-10-25T00:00:00.000Z'),
    }),
    /sqlite_backup_destination_exists/,
  )
  assert.equal(execFileSync('sqlite3', ['-readonly', first.manifest.backupPath, 'SELECT value FROM sample;'], { encoding: 'utf8' }).trim(), 'original')
  execFileSync('sqlite3', [databasePath, 'UPDATE sample SET value="mutated";'])
  const inspection = await inspectSqliteRestore({ backupPath: first.manifest.backupPath, databasePath })
  assert.equal(inspection.status, 'validated')
  assert.equal(inspection.integrityCheck, 'ok')

  const alternateDatabasePath = join(dir, 'alternate-target.db')
  await copyFile(databasePath, alternateDatabasePath)
  await assert.rejects(
    () => inspectSqliteRestore({
      backupPath: first.manifest.backupPath,
      databasePath: alternateDatabasePath,
    }),
    /sqlite_restore_manifest_database_target_mismatch/,
  )
  const alternateInspection = await inspectSqliteRestore({
    backupPath: first.manifest.backupPath,
    databasePath: alternateDatabasePath,
    allowAlternateDatabaseTarget: true,
  })
  assert.equal(alternateInspection.alternateDatabaseTargetAllowed, true)

  const restored = await restoreVerifiedSqliteBackup({
    backupPath: first.manifest.backupPath,
    databasePath,
    restoreArchiveRoot: join(dir, 'pre-restore'),
    now: new Date('2026-10-25T00:01:00.000Z'),
  })
  assert.equal(restored.status, 'completed')
  assert.equal(execFileSync('sqlite3', ['-readonly', databasePath, 'SELECT value FROM sample;'], { encoding: 'utf8' }).trim(), 'original')
  assert.equal(execFileSync('sqlite3', ['-readonly', restored.originalDatabasePath, 'SELECT value FROM sample;'], { encoding: 'utf8' }).trim(), 'mutated')
  assert.equal(JSON.parse(await readFile(restored.receiptPath, 'utf8')).sha256, first.manifest.sha256)

  const missingDatabasePath = join(dir, 'completely-missing.db')
  const missingInspection = await inspectSqliteRestore({
    backupPath: first.manifest.backupPath,
    databasePath: missingDatabasePath,
    allowAlternateDatabaseTarget: true,
  })
  assert.equal(missingInspection.databaseExistedBeforeRestore, false)
  assert.equal(missingInspection.currentDatabaseSizeBytes, null)
  const restoredMissing = await restoreVerifiedSqliteBackup({
    backupPath: first.manifest.backupPath,
    databasePath: missingDatabasePath,
    allowAlternateDatabaseTarget: true,
    restoreArchiveRoot: join(dir, 'missing-database-restore'),
    now: new Date('2026-10-25T00:02:00.000Z'),
  })
  assert.equal(execFileSync('sqlite3', ['-readonly', restoredMissing.databasePath, 'SELECT value FROM sample;'], { encoding: 'utf8' }).trim(), 'original')

  const competingWriter = await acquireSqliteWriterLock(databasePath)
  try {
    await assert.rejects(
      () => restoreVerifiedSqliteBackup({
        backupPath: first.manifest.backupPath,
        databasePath,
        restoreArchiveRoot: join(dir, 'must-not-exist'),
      }),
      /SQLite writer lock present and not recoverable/,
    )
  } finally {
    await competingWriter.release()
  }

  for (const [index, day] of [2, 3, 4].entries()) {
    await runVerifiedSqliteBackup({
      databasePath,
      backupDir,
      reason: `fixture-${index + 2}`,
      retention: 2,
      now: new Date(`2026-10-${25 + day}T00:00:00.000Z`),
    })
  }
  const manifests = (await readdir(backupDir)).filter((file) => file.endsWith('.manifest.json'))
  assert.equal(manifests.length, 2, 'retention must keep exactly the requested number of verified backups')
  const published = await Promise.all(manifests.map(async (file) => JSON.parse(await readFile(join(backupDir, file), 'utf8'))))
  published.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))
  const corruptedLatest = published[0]
  const corruptedBytes = await readFile(corruptedLatest.backupPath)
  corruptedBytes[Math.max(0, corruptedBytes.length - 1)] ^= 1
  await writeFile(corruptedLatest.backupPath, corruptedBytes)
  const latestAfterSameSizeCorruption = await (sqliteBackupService as any).latestVerifiedManifest(databasePath)
  assert.notEqual(latestAfterSameSizeCorruption?.backupPath || null, corruptedLatest.backupPath, 'same-size corrupted latest backup must be rejected after SHA-256 revalidation')

  console.log(JSON.stringify({
    status: 'PASS',
    checks: {
      onlineBackup: true,
      integrityAndForeignKeys: true,
      checksumManifest: true,
      startupManifestSha256Revalidation: true,
      manifestTargetBinding: true,
      existingVerifiedBackupCannotBeOverwritten: true,
      dryRunInspection: true,
      exclusiveAtomicRestore: true,
      completelyMissingDatabaseRestore: true,
      activeWriterRestoreRefused: true,
      preRestoreArchive: true,
      retention: true,
    },
  }, null, 2))
} finally {
  await rm(dir, { recursive: true, force: true })
}
