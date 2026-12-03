import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, open, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { acquireSqliteWriterLock } from '../../db/sqliteWriterLock.js'
import type { SqliteBackupManifest } from './sqliteBackupService.js'

const execFileAsync = promisify(execFile)
const BACKUP_SCHEMA_VERSION = 'fams.sqlite-verified-backup.v1'
const RESTORE_SCHEMA_VERSION = 'fams.sqlite-verified-restore.v1'

const compactTimestamp = (date: Date) => date.toISOString().replace(/[-:.]/g, '')

const hashFile = (path: string) => new Promise<string>((resolveHash, reject) => {
  const digest = createHash('sha256')
  const stream = createReadStream(path)
  stream.on('data', (chunk) => digest.update(chunk))
  stream.on('error', reject)
  stream.on('end', () => resolveHash(digest.digest('hex')))
})

async function sqlite(databasePath: string, sql: string, timeout = 30 * 60 * 1_000) {
  const { stdout } = await execFileAsync('sqlite3', ['-readonly', databasePath, sql], {
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  })
  return stdout.trim()
}

async function expectedChecksum(backupPath: string, manifestPath?: string) {
  const selectedManifestPath = resolve(manifestPath || `${backupPath}.manifest.json`)
  try {
    const manifest = JSON.parse(await readFile(selectedManifestPath, 'utf8')) as SqliteBackupManifest
    if (manifest.schemaVersion !== BACKUP_SCHEMA_VERSION) throw new Error('sqlite_restore_manifest_schema_unsupported')
    if (await realpath(resolve(manifest.backupPath)) !== backupPath) throw new Error('sqlite_restore_manifest_path_mismatch')
    if (!manifest.databasePath) throw new Error('sqlite_restore_manifest_database_path_missing')
    if (!/^[a-f0-9]{64}$/i.test(manifest.sha256)) throw new Error('sqlite_restore_manifest_checksum_invalid')
    return {
      sha256: manifest.sha256.toLowerCase(),
      source: selectedManifestPath,
      // The original database may be completely missing, which is precisely a
      // restore scenario.  Canonicalize lexically instead of requiring it to exist.
      manifestDatabasePath: resolve(manifest.databasePath),
    }
  } catch (error: any) {
    if (manifestPath || error?.code !== 'ENOENT') throw error
  }

  const checksumPath = `${backupPath}.sha256`
  const checksum = (await readFile(checksumPath, 'utf8')).trim().split(/\s+/)[0]?.toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(checksum || '')) throw new Error('sqlite_restore_checksum_file_invalid')
  return { sha256: checksum, source: checksumPath, manifestDatabasePath: null }
}

async function validateDatabase(path: string) {
  const integrity = await sqlite(path, 'PRAGMA integrity_check(1000000);')
  if (integrity !== 'ok') throw new Error(`sqlite_restore_integrity_failed:${integrity.slice(0, 240)}`)
  const foreignKeys = await sqlite(path, 'PRAGMA foreign_key_check;')
  if (foreignKeys.length > 0) throw new Error('sqlite_restore_foreign_key_check_failed')
  return { integrityCheck: 'ok' as const, foreignKeyViolationCount: 0 as const }
}

async function syncPath(path: string) {
  const handle = await open(path, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function assertNoOpenDatabaseHandles(databasePath: string) {
  try {
    const { stdout } = await execFileAsync('lsof', ['-t', '--', databasePath], { timeout: 10_000 })
    const pids = [...new Set(stdout.split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid))]
    if (pids.length > 0) throw new Error(`sqlite_restore_database_has_open_handles:${pids.join(',')}`)
  } catch (error: any) {
    if (String(error?.message || '').startsWith('sqlite_restore_database_has_open_handles:')) throw error
    if (error?.code === 1 && !String(error?.stdout || '').trim()) return
    if (error?.code === 'ENOENT') throw new Error('sqlite_restore_open_handle_check_unavailable')
    throw new Error(`sqlite_restore_open_handle_check_failed:${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function inspectSqliteRestore(input: {
  backupPath: string
  databasePath: string
  manifestPath?: string
  allowAlternateDatabaseTarget?: boolean
}) {
  const backupPath = await realpath(resolve(input.backupPath))
  const databasePath = resolve(input.databasePath)
  if (backupPath === databasePath) throw new Error('sqlite_restore_backup_must_differ_from_database')
  const [backupStat, databaseStat, checksum] = await Promise.all([
    stat(backupPath),
    stat(databasePath).catch((error: any) => {
      if (error?.code === 'ENOENT') return null
      throw error
    }),
    expectedChecksum(backupPath, input.manifestPath),
  ])
  if (!backupStat.isFile() || (databaseStat && !databaseStat.isFile())) throw new Error('sqlite_restore_requires_regular_files')
  if (checksum.manifestDatabasePath
    && checksum.manifestDatabasePath !== databasePath
    && !input.allowAlternateDatabaseTarget) {
    throw new Error('sqlite_restore_manifest_database_target_mismatch')
  }
  const actualSha256 = await hashFile(backupPath)
  if (actualSha256 !== checksum.sha256) throw new Error('sqlite_restore_checksum_mismatch')
  const checks = await validateDatabase(backupPath)
  return {
    schemaVersion: RESTORE_SCHEMA_VERSION,
    status: 'validated' as const,
    backupPath,
    databasePath,
    backupSizeBytes: backupStat.size,
    currentDatabaseSizeBytes: databaseStat?.size ?? null,
    databaseExistedBeforeRestore: Boolean(databaseStat),
    sha256: actualSha256,
    checksumSource: checksum.source,
    manifestDatabasePath: checksum.manifestDatabasePath,
    alternateDatabaseTargetAllowed: Boolean(input.allowAlternateDatabaseTarget),
    ...checks,
  }
}

export async function restoreVerifiedSqliteBackup(input: {
  backupPath: string
  databasePath: string
  manifestPath?: string
  allowAlternateDatabaseTarget?: boolean
  restoreArchiveRoot?: string
  now?: Date
}) {
  const inspection = await inspectSqliteRestore(input)
  const databasePath = inspection.databasePath
  const lock = await acquireSqliteWriterLock(databasePath, { allowStaleRecovery: false })
  const now = input.now ?? new Date()
  const archiveDir = resolve(input.restoreArchiveRoot || join(dirname(databasePath), 'backups', `pre-restore-${compactTimestamp(now)}`))
  const originalPath = join(archiveDir, basename(databasePath))
  const stagingPath = join(dirname(databasePath), `.${basename(databasePath)}.restore-${randomUUID()}.partial`)
  const sidecars = [`${databasePath}-wal`, `${databasePath}-shm`, `${databasePath}-journal`]
  const archivedSidecars: string[] = []
  let originalMoved = false
  let promoted = false

  const restoreArchivedSidecars = async () => {
    for (const archived of archivedSidecars) {
      await rename(archived, join(dirname(databasePath), basename(archived))).catch(() => undefined)
    }
  }

  try {
    await assertNoOpenDatabaseHandles(databasePath)
    await mkdir(dirname(archiveDir), { recursive: true })
    await mkdir(archiveDir, { recursive: false })
    await syncPath(dirname(archiveDir))
    await copyFile(inspection.backupPath, stagingPath)
    const stagedSha256 = await hashFile(stagingPath)
    if (stagedSha256 !== inspection.sha256) throw new Error('sqlite_restore_staging_checksum_mismatch')
    await validateDatabase(stagingPath)
    await syncPath(stagingPath)
    if (inspection.databaseExistedBeforeRestore) {
      await syncPath(databasePath)
      await rename(databasePath, originalPath)
      originalMoved = true
      await syncPath(archiveDir)
      await syncPath(dirname(databasePath))
      for (const sidecar of sidecars) {
        const destination = join(archiveDir, basename(sidecar))
        try {
          await rename(sidecar, destination)
          archivedSidecars.push(destination)
        } catch (error: any) {
          if (error?.code !== 'ENOENT') throw error
        }
      }
    }
    await syncPath(archiveDir)
    await syncPath(dirname(databasePath))
    await rename(stagingPath, databasePath)
    promoted = true
    await syncPath(databasePath)
    await syncPath(dirname(databasePath))
    await validateDatabase(databasePath)
    const promotedSha256 = await hashFile(databasePath)
    if (promotedSha256 !== inspection.sha256) throw new Error('sqlite_restore_promoted_checksum_mismatch')

    const receipt = {
      schemaVersion: RESTORE_SCHEMA_VERSION,
      status: 'completed',
      restoredAt: now.toISOString(),
      databasePath,
      backupPath: inspection.backupPath,
      checksumSource: inspection.checksumSource,
      sha256: promotedSha256,
      originalDatabasePath: originalPath,
      archivedSidecars,
      integrityCheck: 'ok',
      foreignKeyViolationCount: 0,
    }
    const receiptPath = join(archiveDir, 'restore-receipt.json')
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8')
    await syncPath(receiptPath)
    await syncPath(archiveDir)
    return { ...receipt, receiptPath }
  } catch (error) {
    await unlink(stagingPath).catch(() => undefined)
    if (originalMoved && !promoted) {
      await rename(originalPath, databasePath).catch(() => undefined)
      await restoreArchivedSidecars()
      await syncPath(databasePath).catch(() => undefined)
      await syncPath(dirname(databasePath)).catch(() => undefined)
    }
    if (originalMoved && promoted) {
      const failedPromotedPath = join(archiveDir, `${basename(databasePath)}.failed-promoted`)
      await rename(databasePath, failedPromotedPath).catch(() => undefined)
      await rename(originalPath, databasePath).catch(() => undefined)
      await restoreArchivedSidecars()
      await syncPath(databasePath).catch(() => undefined)
      await syncPath(dirname(databasePath)).catch(() => undefined)
    }
    if (!originalMoved && promoted) {
      const failedPromotedPath = join(archiveDir, `${basename(databasePath)}.failed-promoted`)
      await rename(databasePath, failedPromotedPath).catch(() => undefined)
      await syncPath(archiveDir).catch(() => undefined)
      await syncPath(dirname(databasePath)).catch(() => undefined)
    }
    throw error
  } finally {
    await lock.release()
  }
}
