import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { resolveDatabaseUrl } from '../../db/databaseUrl.js'

const execFileAsync = promisify(execFile)
const BACKUP_SCHEMA_VERSION = 'fams.sqlite-verified-backup.v1'
const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1_000
const DEFAULT_INITIAL_DELAY_MS = 10 * 60 * 1_000

type BackupLogger = {
  info: (details: unknown, message?: string) => void
  warn: (details: unknown, message?: string) => void
  error: (details: unknown, message?: string) => void
}

export type SqliteBackupManifest = {
  schemaVersion: typeof BACKUP_SCHEMA_VERSION
  createdAt: string
  reason: string
  databasePath: string
  backupPath: string
  sourceSizeBytes: number
  backupSizeBytes: number
  sha256: string
  integrityCheck: 'ok'
  foreignKeyViolationCount: 0
  method: 'sqlite_online_backup_cli'
}

const positiveInteger = (value: string | undefined, fallback: number) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

const compactTimestamp = (date: Date) => date.toISOString().replace(/[-:.]/g, '').replace('Z', 'Z')

const hashFile = (path: string) => new Promise<string>((resolveHash, reject) => {
  const digest = createHash('sha256')
  const stream = createReadStream(path)
  stream.on('data', (chunk) => digest.update(chunk))
  stream.on('error', reject)
  stream.on('end', () => resolveHash(digest.digest('hex')))
})

const sqlitePathForDotCommand = (path: string) => path.replaceAll("'", "''")

async function sqlite(databasePath: string, sql: string, timeout = 30 * 60 * 1_000) {
  const { stdout } = await execFileAsync('sqlite3', ['-readonly', '-cmd', '.timeout 60000', databasePath, sql], {
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  })
  return stdout.trim()
}

async function syncPath(path: string) {
  const handle = await open(path, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function enforceRetention(backupDir: string, keep: number) {
  const files = await readdir(backupDir)
  const manifests: Array<{ path: string; manifest: SqliteBackupManifest }> = []
  for (const file of files.filter((entry) => entry.endsWith('.manifest.json'))) {
    try {
      const path = join(backupDir, file)
      const manifest = JSON.parse(await readFile(path, 'utf8')) as SqliteBackupManifest
      if (manifest.schemaVersion === BACKUP_SCHEMA_VERSION) manifests.push({ path, manifest })
    } catch {
      // An unreadable manifest is retained for manual investigation.
    }
  }
  manifests.sort((left, right) => right.manifest.createdAt.localeCompare(left.manifest.createdAt))
  const removed: string[] = []
  for (const old of manifests.slice(keep)) {
    const backupPath = resolve(old.manifest.backupPath)
    if (dirname(backupPath) !== resolve(backupDir)) continue
    await unlink(backupPath).catch(() => undefined)
    await unlink(old.path).catch(() => undefined)
    removed.push(backupPath)
  }
  if (removed.length > 0) await syncPath(backupDir)
  return removed
}

export async function runVerifiedSqliteBackup(input: {
  databasePath: string
  backupDir: string
  reason: string
  retention?: number
  now?: Date
}) {
  const databasePath = resolve(input.databasePath)
  const backupDir = resolve(input.backupDir)
  const createdAt = input.now ?? new Date()
  await mkdir(backupDir, { recursive: true })
  const source = await stat(databasePath)
  const stem = `${basename(databasePath).replace(/\.(?:db|sqlite)$/i, '')}-${compactTimestamp(createdAt)}`
  const backupPath = join(backupDir, `${stem}.db`)
  const partialPath = `${backupPath}.partial`
  const manifestPath = `${backupPath}.manifest.json`
  const partialManifestPath = `${manifestPath}.partial`
  const transientPaths = [partialPath, `${partialPath}-journal`, `${partialPath}-wal`, `${partialPath}-shm`, partialManifestPath]
  await Promise.all(transientPaths.map((path) => unlink(path).catch(() => undefined)))
  await stat(backupPath).then(() => {
    throw new Error(`sqlite_backup_destination_exists:${backupPath}`)
  }).catch((error: any) => {
    if (error?.code !== 'ENOENT') throw error
  })
  let backupPublished = false
  try {
    await execFileAsync('sqlite3', ['-cmd', '.timeout 60000', `file:${databasePath}?mode=ro`, `.backup '${sqlitePathForDotCommand(partialPath)}'`], {
      timeout: 30 * 60 * 1_000,
      maxBuffer: 1024 * 1024,
    })
    const integrity = await sqlite(partialPath, 'PRAGMA integrity_check(1000000);')
    if (integrity !== 'ok') throw new Error(`sqlite_backup_integrity_failed:${integrity.slice(0, 240)}`)
    const foreignKeys = await sqlite(partialPath, 'PRAGMA foreign_key_check;')
    if (foreignKeys.length > 0) throw new Error('sqlite_backup_foreign_key_check_failed')
    const backup = await stat(partialPath)
    const sha256 = await hashFile(partialPath)
    const manifest: SqliteBackupManifest = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      createdAt: createdAt.toISOString(),
      reason: input.reason,
      databasePath,
      backupPath,
      sourceSizeBytes: source.size,
      backupSizeBytes: backup.size,
      sha256,
      integrityCheck: 'ok',
      foreignKeyViolationCount: 0,
      method: 'sqlite_online_backup_cli',
    }
    await writeFile(partialManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    await syncPath(partialPath)
    await syncPath(partialManifestPath)
    await syncPath(backupDir)
    await rename(partialPath, backupPath)
    backupPublished = true
    await syncPath(backupPath)
    await syncPath(backupDir)
    await rename(partialManifestPath, manifestPath)
    await syncPath(manifestPath)
    await syncPath(backupDir)
    const removed = await enforceRetention(backupDir, Math.min(30, Math.max(2, input.retention ?? 3)))
    return { status: 'completed' as const, manifest, manifestPath, removed }
  } catch (error) {
    await Promise.all(transientPaths.map((path) => unlink(path).catch(() => undefined)))
    if (backupPublished) await unlink(backupPath).catch(() => undefined)
    await syncPath(backupDir).catch(() => undefined)
    throw error
  }
}

class SqliteBackupService {
  private timer: NodeJS.Timeout | null = null
  private running: Promise<unknown> | null = null
  private logger: BackupLogger | null = null
  private stopped = false
  private state: Record<string, unknown> = { status: 'stopped', enabled: false }

  start(logger: BackupLogger) {
    this.logger = logger
    this.stopped = false
    const database = resolveDatabaseUrl()
    const enabled = database.kind === 'sqlite' && Boolean(database.sqlitePath)
      && process.env.FAMS_SQLITE_BACKUP_ENABLED !== 'false'
    if (!enabled || !database.sqlitePath) {
      this.state = { status: 'disabled', enabled: false, reason: database.kind === 'sqlite' ? 'disabled_by_configuration' : 'not_sqlite' }
      return
    }
    this.state = {
      status: 'initializing',
      enabled: true,
      databasePath: database.sqlitePath,
      backupDir: this.backupDir(database.sqlitePath),
    }
    void this.initializeSchedule(database.sqlitePath)
  }

  async stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.running?.catch(() => undefined)
    this.state = { ...this.state, status: 'stopped', nextRunAt: null }
  }

  getStatus() {
    return { schemaVersion: 'fams.sqlite-backup-scheduler.v1', ...this.state }
  }

  async runNow(reason = 'manual') {
    if (this.running) return this.running
    const database = resolveDatabaseUrl()
    if (database.kind !== 'sqlite' || !database.sqlitePath) {
      return { status: 'skipped' as const, reason: 'not_sqlite' }
    }
    const run = (async () => {
      this.state = { ...this.state, status: 'running', startedAt: new Date().toISOString(), reason }
      try {
        const result = await runVerifiedSqliteBackup({
          databasePath: database.sqlitePath!,
          backupDir: this.backupDir(database.sqlitePath!),
          reason,
          retention: positiveInteger(process.env.FAMS_SQLITE_BACKUP_RETENTION, 3),
        })
        this.state = {
          ...this.state,
          status: 'healthy',
          lastCompletedAt: result.manifest.createdAt,
          lastBackupPath: result.manifest.backupPath,
          lastBackupSha256: result.manifest.sha256,
          lastError: null,
        }
        this.logger?.info({ backupPath: result.manifest.backupPath, removed: result.removed }, 'Verified SQLite backup completed')
        return result
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.state = { ...this.state, status: 'failed', lastFailedAt: new Date().toISOString(), lastError: message }
        this.logger?.error({ error: message }, 'Verified SQLite backup failed')
        throw error
      } finally {
        this.running = null
      }
    })()
    this.running = run
    return run
  }

  private backupDir(databasePath: string) {
    return resolve(process.env.FAMS_SQLITE_BACKUP_DIR?.trim() || join(dirname(databasePath), 'backups', 'automatic'))
  }

  private async latestVerifiedManifest(databasePath: string) {
    const backupDir = this.backupDir(databasePath)
    const files = await readdir(backupDir).catch(() => [])
    const candidates: SqliteBackupManifest[] = []
    for (const file of files.filter((entry) => entry.endsWith('.manifest.json'))) {
      try {
        const manifestPath = join(backupDir, file)
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as SqliteBackupManifest
        if (manifest.schemaVersion !== BACKUP_SCHEMA_VERSION || resolve(manifest.databasePath) !== resolve(databasePath)) continue
        const [backupStat, manifestStat] = await Promise.all([stat(manifest.backupPath), stat(manifestPath)])
        if (!backupStat.isFile()
          || backupStat.size !== Number(manifest.backupSizeBytes)
          || backupStat.mtimeMs > manifestStat.mtimeMs + 2_000) continue
        if (!/^[a-f0-9]{64}$/i.test(manifest.sha256)) continue
        // A manifest is scheduling evidence only after its bytes are re-hashed.
        // Size/mtime checks alone cannot detect a same-size replacement or bit rot.
        const actualSha256 = await hashFile(manifest.backupPath)
        if (actualSha256.toLowerCase() !== manifest.sha256.toLowerCase()) continue
        candidates.push(manifest)
      } catch {
        // Only fully readable, published manifest/file pairs affect scheduling.
      }
    }
    return candidates.sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0] || null
  }

  private async initializeSchedule(databasePath: string) {
    const initialDelay = positiveInteger(process.env.FAMS_SQLITE_BACKUP_INITIAL_DELAY_MS, DEFAULT_INITIAL_DELAY_MS)
    const interval = positiveInteger(process.env.FAMS_SQLITE_BACKUP_INTERVAL_MS, DEFAULT_INTERVAL_MS)
    const latest = await this.latestVerifiedManifest(databasePath).catch(() => null)
    if (this.stopped) return
    const completedAtMs = latest ? Date.parse(latest.createdAt) : Number.NaN
    const remaining = Number.isFinite(completedAtMs) ? interval - (Date.now() - completedAtMs) : 0
    const delay = remaining > 1_000 ? remaining : initialDelay
    this.state = {
      ...this.state,
      status: 'scheduled',
      lastCompletedAt: latest?.createdAt || null,
      lastBackupPath: latest?.backupPath || null,
      lastBackupSha256: latest?.sha256 || null,
      nextRunAt: new Date(Date.now() + delay).toISOString(),
    }
    this.schedule(delay)
  }

  private schedule(delay: number) {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (this.stopped) return
      void this.runNow('scheduled').catch(() => undefined).finally(() => {
        if (this.stopped) return
        const interval = positiveInteger(process.env.FAMS_SQLITE_BACKUP_INTERVAL_MS, DEFAULT_INTERVAL_MS)
        this.state = { ...this.state, nextRunAt: new Date(Date.now() + interval).toISOString() }
        this.schedule(interval)
      })
    }, delay)
    this.timer.unref()
  }
}

export const sqliteBackupService = new SqliteBackupService()
