/**
 * FSI-6A Codex final: collect WAL-aware integrity evidence for a SQLite database.
 *
 * The collector NEVER draws a conclusion from a main database file that a writer is
 * changing. It takes a WAL-aware online backup (SQLite's online backup API, which sees the
 * WAL), and every integrity statement comes from that stable copy.
 *
 * What it records are RAW OBSERVATIONS, not conclusions:
 *
 *   - the identity of the main/WAL/SHM files, before AND after the capture;
 *   - the application writer lock, before AND after;
 *   - the OS-level HOLDERS of the database file, before AND after, with the method and
 *     whether the observation can see holders OUTSIDE this namespace. On WSL it cannot, and
 *     the observation is therefore INCONCLUSIVE: an advisory lock's absence never proves
 *     global quiescence;
 *   - the capture results: did the backup API return, is the copy readable, how big is it;
 *   - the full integrity output of the copy.
 *
 * The eligibility is derived from these facts by the shared predicate; the `trust` block in
 * the record is a REDUNDANT ASSERTION that must agree with the derivation.
 *
 *   node scripts/fsi6a/collect-integrity-evidence.ts --database <db> --output <report.json> [--snapshot <path>] [--production]
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import {
  classifyIntegrityOutput, declaredIndexNames, digestOf, indexSchema, PROTECTED_TABLES, schemaDigest, tableDigest,
} from '../../src/services/integrity/databaseIntegrity.js'
import { deriveRawFacts, holderNamespaceComplete, holderStatErrorMakesScanIncomplete, INTEGRITY_EVIDENCE_SCHEMA } from '../../src/services/integrity/eligibility.js'
import {
  deviceInodeOf, exactDatabaseIdentity, exactFileIdentity, sameDatabaseIdentity, sha256OfFile,
} from '../../src/services/integrity/identity.js'

const require_ = createRequire(import.meta.url)
interface SqliteStatement { all(...params: unknown[]): unknown[]; get(...params: unknown[]): Record<string, unknown> | undefined }
interface SqliteConnection { prepare(sql: string): SqliteStatement; close(): void }
const { DatabaseSync, backup } = require_('node:sqlite') as {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteConnection
  backup: (database: SqliteConnection, path: string) => Promise<void>
}

/** The production database, resolved from THIS FILE's location, never from process.cwd(). */
export const PRODUCTION_DB = resolve(dirname(fileURLToPath(import.meta.url)), '../../prisma/dev.db')

const valueAfter = (name: string) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const databaseArgument = valueAfter('--database') ?? PRODUCTION_DB
const outputPath = valueAfter('--output')
const snapshotArgument = valueAfter('--snapshot')
if (!outputPath) {
  console.error('usage: fsi6a/collect-integrity-evidence.ts --database <db> --output <report.json> [--snapshot <path>] [--production]')
  process.exit(2)
}

const databasePath = resolve(databaseArgument)

/**
 * Production classification needs only exact device/inode identity. Do not call
 * `exactFileIdentity` here: it also hashes the entire file, which made every isolated
 * integrity test read the multi-gigabyte production database before touching its fixture.
 */
const productionIdentity = deviceInodeOf(PRODUCTION_DB)
const targetIdentity = deviceInodeOf(databasePath)
const isProduction = Boolean(productionIdentity && targetIdentity
  && productionIdentity.device === targetIdentity.device
  && productionIdentity.inode === targetIdentity.inode)
const productionFlag = process.argv.includes('--production')
if (productionFlag && !isProduction) throw new Error('fsi6a_production_flag_path_mismatch')
if (!productionFlag && isProduction) {
  // Production is detected automatically; the flag is an ADDITIONAL requirement, never a
  // bypass. Collecting evidence without the flag is refused.
  throw new Error('fsi6a_production_requires_explicit_flag')
}

interface LockObservation {
  present: boolean
  ownership: string
  pid: number | null
  pidVisible: boolean
  acquiredAt: string | null
  nonce: string | null
  observedAt: string
}

const readWriterLock = (path: string): LockObservation => {
  const lockPath = `${path}.writer.lock`
  const observedAt = new Date().toISOString()
  if (!existsSync(lockPath)) {
    return { present: false, ownership: 'no_lock_present', pid: null, pidVisible: false, acquiredAt: null, nonce: null, observedAt }
  }
  let metadata: { pid?: number; acquiredAt?: string; nonce?: string }
  try {
    metadata = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number; acquiredAt?: string; nonce?: string }
  } catch {
    return { present: true, ownership: 'lock_owner_not_visible', pid: null, pidVisible: false, acquiredAt: null, nonce: null, observedAt }
  }
  const pid = metadata.pid ?? null
  if (pid === null) {
    return { present: true, ownership: 'lock_owner_not_visible', pid: null, pidVisible: false, acquiredAt: null, nonce: null, observedAt }
  }
  let visible = false
  if (pid > 0) {
    try { process.kill(pid, 0); visible = true } catch (error: any) { visible = error?.code === 'EPERM' }
  }
  return {
    present: true,
    ownership: visible ? 'owner_visible_alive' : 'ownership_unknown',
    pid,
    pidVisible: visible,
    acquiredAt: metadata.acquiredAt ?? null,
    nonce: metadata.nonce ?? null,
    observedAt,
  }
}

/**
 * How many holders of the database file this namespace can SEE, and whether the observation
 * is complete.
 *
 * On a Windows mount (DrvFs) a host-side writer is invisible from inside WSL, so the
 * observation is INCONCLUSIVE and never proves quiescence. That is a fact about the
 * namespace, not a guess about the lock.
 */
const observeHolders = (path: string): {
  holderCount: number
  method: string
  platform: string
  namespaceComplete: boolean
  scanComplete: boolean
  observedAt: string
  databaseIdentity: { device: string; inode: string }
} => {
  let holderCount = 0
  let method = 'proc_fd_scan'
  let scanComplete = true
  const target = statSync(path, { bigint: true })
  try {
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue
      // The observer is not a holder: this process holds the file open to READ it.
      if (Number(entry) === process.pid) continue
      try {
        for (const fd of readdirSync(`/proc/${entry}/fd`)) {
          try {
            const fdIdentity = statSync(`/proc/${entry}/fd/${fd}`, { bigint: true })
            if (fdIdentity.dev === target.dev && fdIdentity.ino === target.ino) {
              holderCount += 1
              break
            }
          } catch (error) {
            if (holderStatErrorMakesScanIncomplete(error)) scanComplete = false
          }
        }
      } catch (error) {
        if (holderStatErrorMakesScanIncomplete(error)) scanComplete = false
      }
    }
  } catch {
    method = 'proc_fd_scan_unavailable'
    scanComplete = false
  }
  const identity = exactFileIdentity(path)
  let resolvedPath = path
  try { resolvedPath = realpathSync(path) } catch { scanComplete = false }
  const isolatedTestOverride = process.env.FAMS_FSI6A_ISOLATED_TEST_HOLDER_COMPLETE === '1' && !isProduction
  if (isolatedTestOverride) {
    method = 'proc_fd_scan'
    scanComplete = true
  }
  // Resolve aliases first: `/tmp/alias -> /mnt/c/...` is still DrvFs and Windows-side
  // holders remain invisible to this namespace.
  const namespaceComplete = isolatedTestOverride || holderNamespaceComplete({ method, scanComplete, resolvedPath, platform: process.platform })
  return {
    holderCount,
    method,
    platform: `${process.platform}`,
    namespaceComplete,
    scanComplete,
    observedAt: new Date().toISOString(),
    databaseIdentity: { device: identity.device, inode: identity.inode },
  }
}

const main = async () => {
  const identityBefore = exactDatabaseIdentity(databasePath)
  const lockBefore = readWriterLock(databasePath)
  const holdersBefore = observeHolders(databasePath)
  const captureStartedAt = new Date().toISOString()

  // --- the WAL-aware online backup -------------------------------------------------
  const snapshotPath = snapshotArgument
    ? resolve(snapshotArgument)
    : join(dirname(resolve(outputPath)), `integrity-snapshot-${Date.now()}.db`)
  mkdirSync(dirname(snapshotPath), { recursive: true })
  if (existsSync(snapshotPath) || existsSync(`${snapshotPath}-wal`) || existsSync(`${snapshotPath}-shm`)) {
    throw new Error('fsi6a_snapshot_path_or_sidecar_already_exists')
  }
  let backupCompleted = false
  let backupReadable = false
  const source = new DatabaseSync(databasePath, { readOnly: true })
  try {
    await backup(source, snapshotPath)
    backupCompleted = true
  } finally {
    source.close()
  }
  const captureCompletedAt = new Date().toISOString()
  const identityAfter = exactDatabaseIdentity(databasePath)
  const lockAfter = readWriterLock(databasePath)
  const holdersAfter = observeHolders(databasePath)

  // --- the integrity conclusion comes from the STABLE copy --------------------------
  const snapshotIdentity = exactFileIdentity(snapshotPath)
  let integrityOutput: string[] = []
  let indexes: string[] = []
  let schema = ''
  let indexFingerprint: Array<{ name: string; tableName: string; ddl: string | null }> = []
  const tableDigests: Record<string, { rowCount: number; digest: string }> = {}
  const unreadableTables: Array<{ table: string; reason: string }> = []
  const snapshot = new DatabaseSync(snapshotPath, { readOnly: true })
  try {
    const masterRow = snapshot.prepare('SELECT count(*) AS n FROM sqlite_master').get()
    backupReadable = Number(masterRow?.n ?? -1) >= 0
    // `integrity_check` reports at most 100 errors by default, and `integrity_check(0)` does
    // NOT lift that cap in SQLite 3.45. The COMPLETE result needs an explicit high limit.
    try {
      integrityOutput = (snapshot.prepare('PRAGMA integrity_check(1000000)').all() as Array<{ integrity_check: string }>)
        .flatMap((row) => String(row.integrity_check).split('\n'))
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    } catch (error) {
      integrityOutput = [`integrity_check_failed_on_snapshot:${String(error).slice(0, 160)}`]
    }
    try {
      indexes = declaredIndexNames(snapshot)
      schema = schemaDigest(snapshot)
      indexFingerprint = indexSchema(snapshot)
    } catch (error) {
      indexes = []
      schema = ''
      indexFingerprint = []
      unreadableTables.push({ table: 'sqlite_master', reason: String(error).slice(0, 200) })
    }
    for (const table of PROTECTED_TABLES) {
      const present = snapshot.prepare(
        "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name = ?",
      ).get(table) as { n: number }
      if (Number(present.n) === 0) continue
      // A table that cannot be READ is a finding, not a crash: the evidence must still be
      // written, and an unreadable table blocks every repair.
      try {
        const digest = tableDigest(snapshot, table)
        tableDigests[table] = { rowCount: digest.rowCount, digest: digest.digest }
      } catch (error) {
        unreadableTables.push({ table, reason: String(error).slice(0, 200) })
      }
    }
  } finally {
    snapshot.close()
  }

  const classification = classifyIntegrityOutput(integrityOutput, indexes)
  const body: Record<string, unknown> = {
    schemaVersion: INTEGRITY_EVIDENCE_SCHEMA,
    capturedAt: new Date().toISOString(),
    database: {
      path: databasePath,
      device: targetIdentity.device,
      inode: targetIdentity.inode,
      isProduction,
      productionFlag,
      identityBefore,
      identityAfter,
      // The flag must agree with the mechanical comparison of the two identities.
      changedDuringInspection: !sameDatabaseIdentity(identityBefore, identityAfter),
    },
    writerLock: {
      before: lockBefore,
      after: lockAfter,
      holderBefore: holdersBefore,
      holderAfter: holdersAfter,
    },
    capture: {
      startedAt: captureStartedAt,
      completedAt: captureCompletedAt,
      backupCompleted,
      backupReadable,
      backupApi: 'sqlite_online_backup',
      backupBytes: snapshotIdentity.size ?? 0,
    },
    snapshot: {
      path: snapshotPath,
      device: snapshotIdentity.device,
      inode: snapshotIdentity.inode,
      size: snapshotIdentity.size,
      mtimeMs: snapshotIdentity.mtimeMs,
      sha256: snapshotIdentity.sha256,
      method: 'sqlite_online_backup',
    },
    integrity: {
      status: classification.classification === 'integrity_ok' ? 'ok' : 'failed',
      messageCount: integrityOutput.length,
      output: integrityOutput,
      classification,
      snapshotIntegrityClassification: classification.classification,
      unreadableTables,
    },
    schemaDigest: schema,
    indexSchema: indexFingerprint,
    indexSchemaDigest: digestOf(indexFingerprint),
    tableDigests,
  }
  // The stored trust block is a REDUNDANT ASSERTION of the derived facts.
  const derived = deriveRawFacts(body)
  body.trust = {
    sourceIdentityStable: derived.trust.sourceIdentityStable,
    sourceQuiescent: derived.trust.sourceQuiescent,
    holderObservationConclusive: derived.trust.holderObservationConclusive,
    snapshotClassificationTrustworthy: derived.trust.snapshotClassificationTrustworthy,
    backupCompleted: derived.trust.backupCompleted,
    backupReadable: derived.trust.backupReadable,
  }
  const evidenceBodySha256 = digestOf(body)
  const report = { ...body, evidenceBodySha256 }
  mkdirSync(dirname(resolve(outputPath)), { recursive: true })
  writeFileSync(resolve(outputPath), `${JSON.stringify(report, null, 2)}\n`)

  console.log(JSON.stringify({
    status: classification.classification === 'integrity_ok' ? 'integrity_ok' : 'integrity_defect_detected',
    outputPath: resolve(outputPath),
    snapshotPath,
    isProduction,
    evidenceBodySha256,
    evidenceFileSha256: sha256OfFile(resolve(outputPath)),
    capture: body.capture,
    writerLock: {
      before: lockBefore, after: lockAfter,
      holderBefore: holdersBefore, holderAfter: holdersAfter,
    },
    derivedTrust: derived.trust,
    classification: classification.classification,
    repairEligible: classification.repairEligible,
    indexNames: classification.indexNames,
    messageCount: integrityOutput.length,
  }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
