import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { acquireSqliteWriterLock } from '../src/db/sqliteWriterLock.js'

const require_ = createRequire(import.meta.url)
interface SqliteStatement { get(...params: unknown[]): Record<string, unknown>; all(...params: unknown[]): unknown[] }
interface SqliteConnection { exec(sql: string): void; prepare(sql: string): SqliteStatement; close(): void }
const { DatabaseSync } = require_('node:sqlite') as { DatabaseSync: new (path: string) => SqliteConnection }

const root = resolve(import.meta.dirname, '..')
const tsx = join(root, 'node_modules/tsx/dist/cli.mjs')
const applyScript = join(root, 'scripts/fsi5b-apply-nav-provenance.ts')
const verifyScript = join(root, 'scripts/fsi5b-verify-nav-provenance.ts')
const migration = join(root, 'prisma/manual-migrations/20261020_fsi5_nav_provenance.sql')
const work = mkdtempSync(join(tmpdir(), 'fsi5b-safety-'))
let passed = 0
const check = (name: string, condition: unknown) => {
  assert.ok(condition, name)
  passed += 1
  process.stdout.write(`ok ${passed} - ${name}\n`)
}

const makeFixture = (path: string) => {
  const db = new DatabaseSync(path)
  db.exec(`
    CREATE TABLE ForwardShadowNavSnapshot (
      id TEXT PRIMARY KEY, portfolioId TEXT, userId TEXT, accountKey TEXT, basketId TEXT,
      strategyId TEXT, candidateId TEXT, costScenarioBps INTEGER, tradingDate TEXT,
      cash REAL, marketValue REAL, equity REAL, peakEquity REAL, dailyReturn REAL,
      cumulativeReturn REAL, drawdown REAL, turnover REAL, feeAmount REAL,
      positionsJson TEXT, completeness TEXT, blockedReasonsJson TEXT, inputHash TEXT,
      resultHash TEXT, createdAt TEXT
    );
    CREATE TABLE ForwardShadowRun (id TEXT PRIMARY KEY);
    CREATE TABLE ForwardShadowObservation (id TEXT PRIMARY KEY);
    CREATE TABLE MarketBarCanonical (id TEXT PRIMARY KEY);
    CREATE TABLE MarketTradeabilityDaily (id TEXT PRIMARY KEY);
    CREATE TABLE Position (id TEXT PRIMARY KEY);
    CREATE TABLE "Transaction" (id TEXT PRIMARY KEY);
    CREATE TABLE AdviceExecution (id TEXT PRIMARY KEY);
    CREATE TABLE Operation (id TEXT PRIMARY KEY, status TEXT);
    CREATE TABLE OperationTask (id TEXT PRIMARY KEY, status TEXT);
  `)
  db.close()
}

const runApply = (db: string, sql = migration) => spawnSync(process.execPath, [tsx, applyScript, db, sql], {
  cwd: root,
  encoding: 'utf8',
})
const runVerify = (arguments_: string[]) => spawnSync(process.execPath, [tsx, verifyScript, ...arguments_], {
  cwd: root,
  encoding: 'utf8',
})

const before = join(work, 'before.db')
const candidate = join(work, 'candidate.db')
makeFixture(before)
copyFileSync(before, candidate)

const applied = runApply(candidate)
check('first migration succeeds', applied.status === 0)
const appliedReport = JSON.parse(applied.stdout)
check('first migration reports applied', appliedReport.status === 'applied')
check('migration lock is released', !existsSync(`${candidate}.writer.lock`))
writeFileSync(join(work, 'migration-report.json'), applied.stdout, 'utf8')

const repeated = runApply(candidate)
check('second migration safely stops', repeated.status === 0 && JSON.parse(repeated.stdout).status === 'already_applied')

const invalidDb = join(work, 'invalid.db')
const invalidSql = join(work, 'invalid.sql')
makeFixture(invalidDb)
writeFileSync(invalidSql, 'ALTER TABLE "ForwardShadowNavSnapshot" ADD COLUMN "wrong" TEXT;', 'utf8')
const invalid = runApply(invalidDb, invalidSql)
check('failed post-migration verification exits non-zero', invalid.status !== 0)
const invalidConnection = new DatabaseSync(invalidDb)
const invalidColumns = invalidConnection.prepare('PRAGMA table_info("ForwardShadowNavSnapshot")').all() as Array<{ name: string }>
invalidConnection.close()
check('failed verification rolls the schema change back', !invalidColumns.some((column) => column.name === 'wrong'))

const lockedDb = join(work, 'locked.db')
makeFixture(lockedDb)
const lock = await acquireSqliteWriterLock(lockedDb)
const locked = runApply(lockedDb)
check('live writer lock blocks migration without relying on --production', locked.status === 3)
await lock.release()

const concurrentDb = join(work, 'concurrent.db')
makeFixture(concurrentDb)
const launch = () => new Promise<{ code: number | null; stdout: string }>((resolvePromise) => {
  const child = spawn(process.execPath, [tsx, applyScript, concurrentDb, migration], { cwd: root })
  let stdout = ''
  child.stdout.on('data', (chunk) => { stdout += String(chunk) })
  child.on('close', (code) => resolvePromise({ code, stdout }))
})
const concurrent = await Promise.all([launch(), launch()])
const concurrentStatuses = concurrent.map((result) => JSON.parse(result.stdout).status)
check('two concurrent migrations have exactly one successful writer', concurrentStatuses.filter((status) => status === 'applied').length === 1)
check('the other concurrent migration fails closed or observes the applied column', concurrentStatuses.some((status) => status === 'blocked_migration' || status === 'already_applied'))

const beforeFiles = readdirSync(work).sort()
const diagnostic = runVerify([candidate])
const afterFiles = readdirSync(work).sort()
check('verifier without comparison evidence is diagnostic-only', diagnostic.status === 2 && JSON.parse(diagnostic.stdout).status === 'diagnostic_only')
check('read-only verifier creates no WAL or SHM sidecars', JSON.stringify(beforeFiles) === JSON.stringify(afterFiles))

const reportPath = join(work, 'verified.json')
const verified = runVerify([
  candidate,
  '--compare', join(work, 'migration-report.json'),
  '--backup', before,
  '--report', reportPath,
])
check('verifier passes with migration report and backup', verified.status === 0 && JSON.parse(verified.stdout).status === 'verified')
check('verified report is persisted', existsSync(reportPath))

const tampered = JSON.parse(readFileSync(join(work, 'migration-report.json'), 'utf8'))
tampered.before.economic.ForwardShadowRun.digest = 'tampered'
writeFileSync(join(work, 'tampered.json'), `${JSON.stringify(tampered)}\n`, 'utf8')
const rejected = runVerify([candidate, '--compare', join(work, 'tampered.json'), '--backup', before])
check('tampered migration evidence is rejected', rejected.status === 1)

process.stdout.write(`${JSON.stringify({ status: 'passed', testsPassed: passed, testsFailed: 0, work }, null, 2)}\n`)
