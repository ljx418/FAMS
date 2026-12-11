import { PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { open, readFile, readdir, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { prisma as defaultPrisma } from '../../db/prisma.js'
import { resolveDatabaseUrl } from '../../db/databaseUrl.js'

const execFileAsync = promisify(execFile)

export type RuntimeHealthStatus = 'healthy' | 'critical'

type RuntimeHealthOptions = {
  prisma?: PrismaClient
  includeOperations?: boolean
  includeProviderHealth?: boolean
  forceRefresh?: boolean
  lightweight?: boolean
}

function resolveSqlitePath() {
  const resolved = resolveDatabaseUrl()
  return {
    databaseUrlKind: resolved.kind,
    path: resolved.sqlitePath,
    raw: resolved.kind === 'sqlite' ? 'file:***REDACTED***' : resolved.raw,
  }
}

async function hasCommand(command: string, args: string[] = ['--version']) {
  try {
    await execFileAsync(command, args, { timeout: 3000 })
    return true
  } catch {
    return false
  }
}

async function runPragmaWithCli(dbPath: string, sql: string, timeout = 15000) {
  try {
    const { stdout } = await execFileAsync('sqlite3', ['-readonly', dbPath, sql], { timeout })
    return {
      status: 'completed',
      method: 'sqlite3_cli',
      rows: stdout.split('\n').map((value) => value.trim()).filter(Boolean).map((value) => ({ result: value })),
    }
  } catch (error) {
    return { status: 'failed', method: 'sqlite3_cli', error: error instanceof Error ? error.message : String(error), rows: [] as Array<Record<string, unknown>> }
  }
}

async function runPragmaWithNodeSqlite(dbPath: string, sql: string) {
  try {
    const nodeSqlite = await Function('return import("node:sqlite")')()
    const DatabaseSync = nodeSqlite.DatabaseSync
    const db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db.prepare(sql).all() as Array<Record<string, unknown>>
    db.close()
    return { status: 'completed', method: 'node_sqlite', rows }
  } catch (error) {
    return {
      status: 'failed',
      method: 'node_sqlite',
      error: error instanceof Error ? error.message : String(error),
      rows: [] as Array<Record<string, unknown>>,
    }
  }
}

async function runPragmaWithPrisma(client: PrismaClient, sql: string) {
  try {
    const rows = await client.$queryRawUnsafe<Array<Record<string, unknown>>>(sql)
    return { status: 'completed', method: 'prisma_query_raw', rows }
  } catch (error) {
    return {
      status: 'failed',
      method: 'prisma_query_raw',
      error: error instanceof Error ? error.message : String(error),
      rows: [] as Array<Record<string, unknown>>,
    }
  }
}

async function runSqlitePragma(client: PrismaClient, dbPath: string | null, sql: string) {
  if (!dbPath) return { status: 'not_applicable', rows: [] as Array<Record<string, unknown>> }

  let cliError: string | undefined
  if (await hasCommand('sqlite3')) {
    const cli = await runPragmaWithCli(dbPath, sql)
    if (cli.status === 'completed' && pragmaRowsContainOk(cli.rows)) return cli
    cliError = cli.error
  }

  const prismaResult = await runPragmaWithPrisma(client, sql)
  if (prismaResult.status === 'completed' && pragmaRowsContainOk(prismaResult.rows)) return prismaResult

  const nodeSqlite = process.env.FAMS_ENABLE_NODE_SQLITE_HEALTH_FALLBACK === '1'
    ? await runPragmaWithNodeSqlite(dbPath, sql)
    : {
      status: 'skipped',
      method: 'node_sqlite',
      error: 'node_sqlite_fallback_disabled_by_default',
      rows: [] as Array<Record<string, unknown>>,
    }
  if (nodeSqlite.status === 'completed' && pragmaRowsContainOk(nodeSqlite.rows)) return nodeSqlite

  return {
      status: 'unavailable',
      method: 'all_fallbacks_failed',
      reason: 'sqlite3_cli_prisma_and_optional_node_sqlite_pragma_failed',
      fallbackErrors: [cliError, prismaResult.error, nodeSqlite.error].filter(Boolean),
      rows: [] as Array<Record<string, unknown>>,
    }
}

async function lsof(path: string | null) {
  if (!path) return { status: 'not_applicable', rows: [] as string[] }
  if (!await hasCommand('lsof', ['-v'])) return { status: 'unavailable', reason: 'lsof_not_installed', rows: [] as string[] }
  try {
    const { stdout } = await execFileAsync('lsof', [path], { timeout: 5000 })
    return { status: 'completed', rows: stdout.split('\n').map((line) => line.trim()).filter(Boolean) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { status: message.includes('Command failed') ? 'completed' : 'failed', rows: [] as string[], error: message }
  }
}

async function recentBackups(dbPath: string | null) {
  if (!dbPath) return []
  const dir = dirname(dbPath)
  const base = basename(dbPath)
  try {
    const candidates: string[] = []
    const collect = async (root: string, depth: number) => {
      const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const fullPath = join(root, entry.name)
        if (entry.isDirectory() && depth > 0) {
          await collect(fullPath, depth - 1)
        } else if (entry.isFile()
          && fullPath !== dbPath
          && !entry.name.endsWith('.partial')
          && !entry.name.includes('.writer.lock')
          && !/(?:truncated|corrupt|failed-promoted)/i.test(entry.name)
          && !/-(?:wal|shm|journal)$/.test(entry.name)
          && !/\.(?:sha256|json|txt|tsv)$/.test(entry.name)
          && (entry.name.includes(base) || entry.name.endsWith('.db') || entry.name.endsWith('.sqlite'))) {
          candidates.push(fullPath)
        }
      }
    }
    await Promise.all([collect(dir, 0), collect(join(dir, 'backups'), 2)])
    const rows = await Promise.all([...new Set(candidates)].map(async (fullPath) => {
      const info = await stat(fullPath)
      let verification: Record<string, unknown> = { status: 'legacy_unverified' }
      try {
        const manifestPath = `${fullPath}.manifest.json`
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>
        const manifestInfo = await stat(manifestPath)
        if (manifest.schemaVersion === 'fams.sqlite-verified-backup.v1'
          && resolve(String(manifest.backupPath || '')) === resolve(fullPath)
          && Number(manifest.backupSizeBytes) === info.size
          && info.mtimeMs <= manifestInfo.mtimeMs + 2_000
          && /^[a-f0-9]{64}$/i.test(String(manifest.sha256 || ''))
          && manifest.integrityCheck === 'ok'
          && Number(manifest.foreignKeyViolationCount) === 0) {
          verification = {
            status: 'verified_manifest',
            sha256: manifest.sha256,
            integrityCheck: 'ok',
            foreignKeyViolationCount: 0,
            verificationBasis: 'manifest_created_after_backup_with_matching_size; restore_rehashes_before_use',
          }
        }
      } catch {
        try {
          const sha256 = (await readFile(`${fullPath}.sha256`, 'utf8')).trim().split(/\s+/)[0]
          if (/^[a-f0-9]{64}$/i.test(sha256 || '')) verification = { status: 'checksum_evidence', sha256 }
        } catch {
          // Legacy copies remain visible but are explicitly not represented as verified backups.
        }
      }
      return { file: fullPath.slice(dir.length + 1), path: resolve(fullPath), sizeBytes: info.size, modifiedAt: info.mtime.toISOString(), verification }
    }))
    return rows.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt)).slice(0, 10)
  } catch {
    return []
  }
}

export async function inspectSqliteFileShape(dbPath: string | null) {
  if (!dbPath) return { status: 'not_applicable', healthy: true }
  try {
    const info = await stat(dbPath)
    const handle = await open(dbPath, 'r')
    const header = Buffer.alloc(100)
    try {
      await handle.read(header, 0, header.length, 0)
    } finally {
      await handle.close()
    }
    const signature = header.subarray(0, 16).toString('binary')
    const rawPageSize = header.readUInt16BE(16)
    const pageSize = rawPageSize === 1 ? 65_536 : rawPageSize
    const declaredPageCount = header.readUInt32BE(28)
    const declaredSizeBytes = declaredPageCount * pageSize
    const healthy = signature === 'SQLite format 3\u0000'
      && pageSize >= 512
      && pageSize <= 65_536
      && (pageSize & (pageSize - 1)) === 0
      && declaredPageCount > 0
      && declaredSizeBytes === info.size
    return {
      status: 'completed',
      method: 'sqlite_header_page_count_vs_physical_size',
      healthy,
      pageSize,
      declaredPageCount,
      declaredSizeBytes,
      physicalSizeBytes: info.size,
      error: healthy ? undefined : 'sqlite_file_shape_mismatch',
    }
  } catch (error) {
    return {
      status: 'failed',
      method: 'sqlite_header_page_count_vs_physical_size',
      healthy: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function pragmaRowsContainOk(rows: Array<Record<string, unknown>>) {
  if (rows.length !== 1) return false
  const values = Object.values(rows[0])
  return values.length === 1 && String(values[0]).trim().toLowerCase() === 'ok'
}

export function hasCompleteSqliteValidationEvidence(input: {
  databaseUrlKind: string
  lightweight: boolean
  structuralCheck: { status?: string; healthy?: boolean }
  integrityCheck: { status?: string; rows: Array<Record<string, unknown>> }
  quickCheck: { status?: string; rows: Array<Record<string, unknown>> }
}) {
  return input.databaseUrlKind !== 'sqlite'
    || (!input.lightweight
      && input.structuralCheck.status === 'completed'
      && input.structuralCheck.healthy === true
      && input.integrityCheck.status === 'completed'
      && input.quickCheck.status === 'completed'
      && pragmaRowsContainOk(input.integrityCheck.rows)
      && pragmaRowsContainOk(input.quickCheck.rows))
}

export class RuntimeHealthService {
  private cachedBasicHealth: { expiresAt: number; value: Awaited<ReturnType<RuntimeHealthService['compute']>> } | null = null

  async check(options: RuntimeHealthOptions = {}) {
    // Only operational/lightweight health may be cached. A formal validation request
    // must never inherit a prior lightweight result or stale full-integrity evidence.
    const useBasicCache = !options.forceRefresh && Boolean(options.lightweight)
    if (useBasicCache && this.cachedBasicHealth && this.cachedBasicHealth.expiresAt > Date.now()) {
      return this.cachedBasicHealth.value
    }
    const value = await this.compute(options)
    if (useBasicCache) {
      this.cachedBasicHealth = { expiresAt: Date.now() + 60_000, value }
    }
    return value
  }

  private async compute(options: RuntimeHealthOptions = {}) {
    const generatedAt = new Date().toISOString()
    const client = options.prisma || defaultPrisma
    const db = resolveSqlitePath()
    const dbStat = db.path ? await stat(db.path).then((info) => ({
      exists: true,
      sizeBytes: info.size,
      modifiedAt: info.mtime.toISOString(),
      sha256Prefix: createHash('sha256').update(`${db.path}:${info.size}:${info.mtimeMs}`).digest('hex').slice(0, 16),
    })).catch((error) => ({
      exists: false,
      error: error instanceof Error ? error.message : String(error),
    })) : { exists: false, reason: 'not_sqlite_database_url' }

    const lightweight = Boolean(options.lightweight)
    const [integrityCheck, quickCheck, writers, backups, structuralCheck] = lightweight
      ? await Promise.all([
        Promise.resolve({ status: 'skipped_lightweight', reason: 'full_integrity_check_runs_during_verified_backup_or_explicit_audit', rows: [] as Array<Record<string, unknown>> }),
        Promise.resolve({ status: 'skipped_lightweight', reason: 'quick_check_runs_during_explicit_audit', rows: [] as Array<Record<string, unknown>> }),
        Promise.resolve({ status: 'skipped_lightweight', rows: [] as string[] }),
        recentBackups(db.path),
        inspectSqliteFileShape(db.path),
      ])
      : await Promise.all([
        db.databaseUrlKind === 'sqlite' ? runSqlitePragma(client, db.path, 'PRAGMA integrity_check;') : Promise.resolve({ status: 'not_applicable', rows: [] as Array<Record<string, unknown>> }),
        db.databaseUrlKind === 'sqlite' ? runSqlitePragma(client, db.path, 'PRAGMA quick_check;') : Promise.resolve({ status: 'not_applicable', rows: [] as Array<Record<string, unknown>> }),
        lsof(db.path),
        recentBackups(db.path),
        inspectSqliteFileShape(db.path),
      ])

    const sqliteHealthy = db.databaseUrlKind !== 'sqlite'
      || (lightweight
        ? dbStat.exists === true && structuralCheck.status === 'completed' && structuralCheck.healthy === true
        : structuralCheck.status === 'completed' && structuralCheck.healthy === true && integrityCheck.status === 'completed' && quickCheck.status === 'completed' && pragmaRowsContainOk(integrityCheck.rows) && pragmaRowsContainOk(quickCheck.rows))
    const dbQueriesEnabled = db.databaseUrlKind !== 'sqlite' || sqliteHealthy

    const [operations, providerHealth] = await Promise.all([
      this.recentOperations(client, Boolean(options.includeOperations) && dbQueriesEnabled),
      this.providerHealth(client, Boolean(options.includeProviderHealth) && dbQueriesEnabled),
    ])

    const activeWriterRows = writers.status === 'completed' ? writers.rows.slice(1) : []
    const recentVerifiedBackup = backups.find((backup) => backup.verification.status === 'verified_manifest'
      && Date.now() - Date.parse(backup.modifiedAt) <= 49 * 60 * 60 * 1_000) || null
    const recoveryReady = db.databaseUrlKind !== 'sqlite' || Boolean(recentVerifiedBackup)
    const status: RuntimeHealthStatus = sqliteHealthy && recoveryReady ? 'healthy' : 'critical'
    const fullValidationEvidenceComplete = hasCompleteSqliteValidationEvidence({
      databaseUrlKind: db.databaseUrlKind,
      lightweight,
      structuralCheck,
      integrityCheck,
      quickCheck,
    })
    const blockedActions = status === 'healthy'
      ? (fullValidationEvidenceComplete ? [] : ['formal_validation_promotion'])
      : [
        'full_a_persistent_scan',
        'persistence_heavy_backtest',
        'formal_validation_promotion',
      ]
    const requiredFollowup = status === 'healthy'
      ? (fullValidationEvidenceComplete
        ? []
        : ['Run an explicit non-lightweight full integrity and quick check before formal validation promotion.'])
      : [
        'Stop backend writers before repair or restore.',
        'Back up the current DB file before any repair attempt.',
        'Restore a known-good DB or migrate scan persistence to PostgreSQL staging.',
        'Do not run full-A dividend-low-vol scans or persistence-heavy backtests until health is restored.',
      ]

    return {
      schemaVersion: 'fams.runtime_health.v1',
      generatedAt,
      status,
      sqliteHealthy,
      notTradingAdvice: true,
      databaseUrlKind: db.databaseUrlKind,
      databaseUrl: db.raw,
      databaseFile: db.path,
      databaseFileStat: dbStat,
      structuralCheck,
      integrityCheck,
      quickCheck,
      activeWriters: writers,
      recentBackups: backups,
      recoveryReadiness: {
        ready: recoveryReady,
        requirement: db.databaseUrlKind === 'sqlite' ? 'verified_backup_younger_than_49_hours' : 'not_applicable',
        backupPath: recentVerifiedBackup?.path || null,
      },
      recentOperations: operations,
      providerHealth,
      decision: {
        largeDividendLowVolScanAllowed: status === 'healthy',
        largeBacktestPersistenceAllowed: status === 'healthy',
        validationPromotionAllowed: status === 'healthy' && fullValidationEvidenceComplete,
        fullValidationEvidenceComplete,
        blockedActions,
        allowedActions: status === 'healthy'
          ? ['research_scan', 'operation_backtest', 'audit_package']
          : ['small_non_persistent_research_dry_run', 'fixture_tests', 'audit_package'],
        reason: status === 'healthy'
          ? lightweight
            ? 'sqlite_operational_health_passed_formal_validation_promotion_requires_explicit_full_live_integrity_checks'
            : (activeWriterRows.length > 0 ? 'sqlite_health_checks_passed_active_writers_recorded_for_audit' : 'sqlite_health_checks_passed')
          : recoveryReady ? 'sqlite_health_unconfirmed_or_integrity_check_failed' : 'recent_verified_recovery_backup_missing',
        requiredFollowup,
      },
    }
  }

  private async recentOperations(client: PrismaClient, enabled: boolean) {
    if (!enabled) {
      return { status: 'skipped', reason: 'database_health_not_confirmed_or_not_requested', failedOperations: [], dividendLowVolOperations: [] }
    }
    try {
      const [failed, dividendLowVol] = await Promise.all([
        client.operation.findMany({
          where: { status: { in: ['failed', 'partial'] } },
          orderBy: { updatedAt: 'desc' },
          take: 10,
          select: { id: true, type: true, status: true, errorSummary: true, updatedAt: true },
        }),
        client.operation.findMany({
          where: { type: { contains: 'dividend_low_vol' } },
          orderBy: { updatedAt: 'desc' },
          take: 10,
          select: { id: true, type: true, status: true, progressPct: true, updatedAt: true },
        }),
      ])
      return {
        status: 'completed',
        failedOperations: failed.map((item) => ({ ...item, updatedAt: item.updatedAt.toISOString() })),
        dividendLowVolOperations: dividendLowVol.map((item) => ({ ...item, updatedAt: item.updatedAt.toISOString() })),
      }
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message : String(error), failedOperations: [], dividendLowVolOperations: [] }
    }
  }

  private async providerHealth(client: PrismaClient, enabled: boolean) {
    if (!enabled) return { status: 'skipped', reason: 'database_health_not_confirmed_or_not_requested', providers: [] }
    try {
      const rows = await client.providerHealth.findMany({ orderBy: { provider: 'asc' }, take: 30 })
      return {
        status: 'completed',
        providers: rows.map((row) => ({
          provider: row.provider,
          status: row.status,
          successCount: row.successCount,
          failureCount: row.failureCount,
          lastSuccessAt: row.lastSuccessAt?.toISOString() || null,
          lastFailureAt: row.lastFailureAt?.toISOString() || null,
        })),
      }
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message : String(error), providers: [] }
    }
  }
}

export const runtimeHealthService = new RuntimeHealthService()
