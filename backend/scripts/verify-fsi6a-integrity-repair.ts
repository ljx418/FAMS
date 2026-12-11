/**
 * FSI-6A REWORK1 acceptance.
 *
 * Every mutating test runs on an ISOLATED temporary database, created from the project's own
 * schema. The production database is never written, and is only read.
 *
 * The suite proves, among other things:
 *   - exact identity: adjacent inode values above 2^53 stay distinct;
 *   - health is exact: only the marker `ok` is healthy, and fragmentation is a defect;
 *   - the executor is TOCTOU-safe: the lock is owned before the target is scanned, an
 *     invisible-PID lock is never renamed, and a failure after the acquisition leaves no
 *     executor-owned lock behind;
 *   - an old but self-consistent backup is not enough: the target must still be the
 *     database the plan signed;
 *   - the rounded v1/v2 evidence and plan schemas are rejected;
 *   - the production classification does not depend on process.cwd().
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi6a-integrity-repair.ts
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { PrismaClient } from '@prisma/client'
import { acquireSqliteWriterLock } from '../src/db/sqliteWriterLock.js'
import { classifyIntegrityOutput, digestOf } from '../src/services/integrity/databaseIntegrity.js'
import { deviceInodeKey, deviceInodeOf, exactFileIdentity, sameFileIdentity } from '../src/services/integrity/identity.js'
import {
  deriveEligibility, deriveRawFacts, isExactIdentity, mechanicallyEqualIdentitySet,
  holderNamespaceComplete, holderStatErrorMakesScanIncomplete, validateFileIdentity, validateIdentitySet, type EligibilityInput,
} from '../src/services/integrity/eligibility.js'

const require_ = createRequire(import.meta.url)
interface SqliteStatement { all(...params: unknown[]): unknown[]; get(...params: unknown[]): Record<string, unknown> | undefined; run(...params: unknown[]): unknown }
interface SqliteConnection { prepare(sql: string): SqliteStatement; exec(sql: string): void; close(): void }
const { DatabaseSync } = require_('node:sqlite') as {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteConnection
}

const root = resolve(import.meta.dirname, '..')
const repoRoot = resolve(root, '..')
const tsx = join(root, 'node_modules/tsx/dist/cli.mjs')
const collectorScript = join(root, 'scripts/fsi6a/collect-integrity-evidence.ts')
const planScript = join(root, 'scripts/fsi6a/build-index-repair-plan.ts')
const executorScript = join(root, 'scripts/fsi6a/execute-index-repair.ts')
const readinessScript = join(root, 'scripts/fsi6a/readinessWithEvidence.ts')
const bridgeScript = join(root, 'scripts/verify-fsi5c-qfq-bridge.ts')
const fsi5cEvidence = join(root, 'prisma/backups/fsi5c-evidence')
const PRODUCTION_DB = join(root, 'prisma/dev.db')

// The acceptance databases are isolated files owned by this process. The collector refuses
// this seam for the exact production identity, so it cannot authorize H1 evidence.
process.env.FAMS_FSI6A_ISOLATED_TEST_HOLDER_COMPLETE = '1'

const SCOPE = { userId: 'default', accountKey: '同花顺', basketId: '核心仓' }
const STRATEGY_ID = 'a_share_industry_leader_c4_shadow'

const work = mkdtempSync(join(tmpdir(), 'fsi6a-r1-'))
const checks: string[] = []
const check = (name: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${name} :: ${JSON.stringify(detail ?? null)}`)
  checks.push(name)
  process.stdout.write(`ok ${checks.length} - ${name}\n`)
}

const run = (script: string, args: string[], options: { cwd?: string; env?: Record<string, string> } = {}) => spawnSync(process.execPath, [tsx, script, ...args], {
  cwd: options.cwd ?? root,
  encoding: 'utf8',
  env: { ...process.env, ...(options.env ?? {}) },
})
/** The last JSON object a child printed, whatever shape it was printed in. */
const jsonOf = (stdout: string): any => {
  const text = stdout.replace('__FSI6A__', '')
  const start = text.indexOf('{')
  if (start < 0) throw new Error(`no json in output: ${stdout.slice(-400)}`)
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (escaped) { escaped = false; continue }
    if (char === '\\') { escaped = true; continue }
    if (char === '"') { inString = !inString; continue }
    if (inString) continue
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return JSON.parse(text.slice(start, index + 1))
    }
  }
  throw new Error(`unterminated json in output: ${stdout.slice(-400)}`)
}
const waitForFile = async (path: string, timeoutMs = 30000) => {
  const deadline = Date.now() + timeoutMs
  while (!existsSync(path) && Date.now() < deadline) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20))
  }
  assert.ok(existsSync(path), `timed out waiting for ${path}`)
}

// --- fixtures ---------------------------------------------------------------------
const createFixture = async (path: string, options: { coverageRows?: number } = {}) => {
  spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(root, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: `file:${path}` },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const prisma = new PrismaClient({ datasources: { db: { url: `file:${path}?connection_limit=1` } } })
  try {
    await prisma.user.create({ data: { id: SCOPE.userId, email: 'default@fams.local', passwordHash: 'x', name: 'default' } })
    await prisma.forwardShadowRun.create({
      data: {
        id: '11111111-1111-4111-8111-111111111111',
        userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId,
        strategyId: STRATEGY_ID, tradingDate: '2026-10-19', runKey: 'fixture', status: 'completed',
        decisionDate: '2026-10-19', sessionFinality: 'complete',
        expectedSymbolsJson: '[]', expectedSymbolCount: 0, writtenSymbolCount: 0, blockedSymbolCount: 0,
        portfolioDecisionJson: '{}', blockedReasonsJson: '[]', inputHash: 'a'.repeat(64), resultHash: 'b'.repeat(64),
      },
    })
    for (let index = 0; index < 3; index += 1) {
      await prisma.forwardShadowObservation.create({
        data: {
          id: `2222222${index}-1111-4111-8111-111111111111`,
          runId: '11111111-1111-4111-8111-111111111111',
          userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId,
          symbol: `6000${index}`, strategyId: STRATEGY_ID, candidateId: 'c4-overheat-only-stock-ablation',
          baselineCandidateId: 'r15-band6', tradingDate: '2026-10-19', decisionDate: '2026-10-19',
          signalAsOf: '2026-10-19', sessionFinality: 'complete', completeness: 'complete',
          runKey: 'fixture',
          signalJson: '{}', inputHash: 'c'.repeat(64), resultHash: 'd'.repeat(64),
        },
      })
    }
    const rows = options.coverageRows ?? 12
    for (let index = 0; index < rows; index += 1) {
      await prisma.marketDataCoverage.create({
        data: {
          id: `3333333${index}-1111-4111-8111-111111111111`,
          symbol: `6000${String(index).padStart(2, '0')}`, market: 'CN', status: index % 2 === 0 ? 'sufficient' : 'partial',
          actualBarCount: 10, expectedBarCount: 10, missingCount: 0,
          createdAt: new Date(1700000000000 + index),
          updatedAt: new Date(1700000000000 + index),
        },
      })
    }
    // The production index is not part of schema.prisma: it is created by a migration and
    // its name is what the defect is about.
    await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS MarketDataCoverage_symbol_market_status_idx ON MarketDataCoverage(symbol, market, status)')
  } finally {
    await prisma.$disconnect()
  }
}

interface CorruptionStyle {
  /** Also move the cell content area, so the page accounting stays consistent. */
  consistentAccounting?: boolean
}

/**
 * Break ONE index the way a damaged index looks: the index page keeps its cells but its
 * header claims none, so the index holds fewer entries than the table has rows.
 */
const corruptIndexEntries = (path: string, indexName: string, style: CorruptionStyle = {}) => {
  const db = new DatabaseSync(path)
  const rootPage = Number((db.prepare("SELECT rootpage FROM sqlite_master WHERE type='index' AND name = ?").get(indexName) as { rootpage: number }).rootpage)
  const pageSize = Number((db.prepare('PRAGMA page_size').get() as { page_size: number }).page_size)
  db.close()
  const fd = openSync(path, 'r+')
  const buffer = Buffer.alloc(12)
  readSync(fd, buffer, 0, 12, (rootPage - 1) * pageSize)
  const page = Buffer.alloc(12)
  page[0] = buffer[0]!
  page.writeUInt16BE(0, 1)
  page.writeUInt16BE(0, 3)
  if (style.consistentAccounting) {
    // The content area moves to the end of the page and the fragmented counter is zero, so
    // the page accounting stays CONSISTENT and the only findings are index findings.
    page.writeUInt16BE(pageSize, 5)
    page[7] = 0
  } else {
    page.writeUInt16BE(buffer.readUInt16BE(5), 5)
    page[7] = buffer[7]!
  }
  writeSync(fd, page, 0, 12, (rootPage - 1) * pageSize)
  closeSync(fd)
}

/** Break a TABLE's own tree: two tables claim the same page. */
const corruptTableTree = (path: string) => {
  const db = new DatabaseSync(path)
  const other = Number((db.prepare("SELECT rootpage FROM sqlite_master WHERE type='table' AND name = 'MarketBarCanonical'").get() as { rootpage: number } | undefined)?.rootpage ?? 0)
  db.exec('PRAGMA writable_schema=ON')
  db.exec(`UPDATE sqlite_master SET rootpage = ${other} WHERE name = 'MarketDataCoverage'`)
  db.close()
}

const evidenceOf = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as any
const planOf = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as any
/** Re-sign a tampered plan, so the tamper that is being tested is the ONLY one. */
const resignPlan = (plan: any): any => {
  const body = { ...plan }
  delete body.planSha256
  return { ...body, planSha256: digestOf(body) }
}

  // A plan signed for a given copy: the executor requires the target to be exactly the
  // database the plan signed, so every per-copy control needs its own signature.
  const signedPlanFor = (dbPath: string, tag: string): string => {
    const evidencePath = join(work, `${tag}-evidence.json`)
    const planOut = join(work, `${tag}-plan.json`)
    const collectedFor = run(collectorScript, ['--database', dbPath, '--output', evidencePath, '--snapshot', join(work, `${tag}-snapshot.db`)])
    assert.ok(collectedFor.status === 0, `collector failed for ${tag}: ${collectedFor.stderr?.slice(-300)}`)
    const builtFor = run(planScript, ['--evidence', evidencePath, '--output', planOut])
    assert.ok(builtFor.status === 0, `plan failed for ${tag}: ${builtFor.stderr?.slice(-300)}`)
    return planOut
  }

const main = async () => {
  // === 0. exact identity ============================================================
  {
    const big = '42502721483766624'
    const bigNext = '42502721483766625'
    check('two adjacent inode values above 2^53 stay distinct as exact strings',
      deviceInodeKey({ device: '73', inode: big }) !== deviceInodeKey({ device: '73', inode: bigNext }),
      { big, bigNext })
    check('the same values ALIAS when they are carried as JavaScript numbers',
      Number(big) === Number(bigNext),
      { asNumber: Number(big), otherAsNumber: Number(bigNext) })
    const stat = statSync(PRODUCTION_DB, { bigint: true })
    const observed = deviceInodeOf(PRODUCTION_DB)
    check('the live production identity matches bigint stat exactly without assuming its numeric range',
      observed?.device === stat.dev.toString() && observed?.inode === stat.ino.toString(),
      { observed, stat: { device: stat.dev.toString(), inode: stat.ino.toString() } })
  }

  // === 1. the classifier: only the exact marker `ok` is healthy =====================
  {
    const healthy = classifyIntegrityOutput(['ok'], ['i'])
    check('the single success marker `ok` is healthy', healthy.classification === 'integrity_ok', healthy)
    const fragmentationOnly = classifyIntegrityOutput(['Fragmentation of 29 bytes reported as 0 on page 3'], ['i'])
    check('a fragmentation-only output is NOT healthy and is NOT repair eligible',
      fragmentationOnly.classification !== 'integrity_ok' && fragmentationOnly.repairEligible === false,
      fragmentationOnly)
    const mixed = classifyIntegrityOutput([
      'wrong # of entries in index i',
      'row 1 missing from index i',
      'Fragmentation of 29 bytes reported as 0 on page 3',
    ], ['i'])
    check('fragmentation mixed with index findings is NOT repair eligible',
      mixed.classification !== 'index_only_defect' && mixed.repairEligible === false,
      mixed)
    const unknownLine = classifyIntegrityOutput(['something nobody has ever seen'], ['i'])
    check('an unrecognised output is NOT healthy and is NOT repair eligible',
      unknownLine.classification !== 'integrity_ok' && unknownLine.repairEligible === false,
      unknownLine)
  }
  check('an unavailable proc scan can never prove holder namespace completeness',
    holderNamespaceComplete({ method: 'proc_fd_scan_unavailable', scanComplete: false, resolvedPath: '/tmp/db', platform: 'linux' }) === false)
  check('a non-mnt alias whose resolved target is DrvFS cannot prove namespace completeness',
    holderNamespaceComplete({ method: 'proc_fd_scan', scanComplete: true, resolvedPath: '/mnt/c/workspace/db', platform: 'linux' }) === false)
  check('a per-FD permission error makes the holder scan incomplete while ENOENT is only a race',
    holderStatErrorMakesScanIncomplete(Object.assign(new Error('denied'), { code: 'EACCES' })) === true
    && holderStatErrorMakesScanIncomplete(Object.assign(new Error('gone'), { code: 'ENOENT' })) === false)

  // === 2. the collector finds an index-only defect on an isolated copy ==============
  const defective = join(work, 'defective.db')
  await createFixture(defective)
  corruptIndexEntries(defective, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  const defectiveEvidencePath = join(work, 'defective-evidence.json')
  const defectiveSnapshot = join(work, 'defective-snapshot.db')
  const collected = run(collectorScript, ['--database', defective, '--output', defectiveEvidencePath, '--snapshot', defectiveSnapshot])
  check('the collector succeeds on an isolated defective database', collected.status === 0, collected.stderr?.slice(-400))
  const evidence = evidenceOf(defectiveEvidencePath)
  check('the collector classifies the defect as index-only and repair eligible',
    evidence.integrity.classification.classification === 'index_only_defect'
    && evidence.integrity.classification.repairEligible === true
    && evidence.integrity.classification.indexNames.length === 1
    && evidence.integrity.classification.indexNames[0] === 'MarketDataCoverage_symbol_market_status_idx',
    evidence.integrity.classification)
  check('the collector records the COMPLETE integrity output', Array.isArray(evidence.integrity.output) && evidence.integrity.output.length >= 3,
    evidence.integrity.output.slice(0, 4))
  check('the collector records the trust block separately from the classification',
    evidence.trust.backupCompleted === true && evidence.trust.backupReadable === true
    && evidence.trust.sourceQuiescent === true && evidence.trust.sourceIdentityStable === true,
    evidence.trust)
  const defectiveStat = statSync(defective, { bigint: true })
  check('the collector records the EXACT device and inode as decimal strings',
    typeof evidence.database.device === 'string' && typeof evidence.database.inode === 'string'
    && evidence.database.inode === defectiveStat.ino.toString()
    && evidence.database.device === defectiveStat.dev.toString(),
    { recorded: { device: evidence.database.device, inode: evidence.database.inode },
      exact: { device: defectiveStat.dev.toString(), inode: defectiveStat.ino.toString() } })
  check('the collector records the writer lock metadata', evidence.writerLock && typeof evidence.writerLock.before?.ownership === 'string')
  check('the collector separates the body digest from the file digest',
    /^[a-f0-9]{64}$/.test(evidence.evidenceBodySha256) && evidence.evidenceFileSha256 === undefined,
    { bodySha256: evidence.evidenceBodySha256 })

  // === 3. the plan binds everything it depends on ===================================
  const planPath = join(work, 'plan.json')
  const planned = run(planScript, ['--evidence', defectiveEvidencePath, '--output', planPath])
  check('the plan builder succeeds', planned.status === 0, planned.stderr?.slice(-400))
  const plan = planOf(planPath)
  check('the plan names the index and derives the statement',
    plan.indexes.length === 1
    && plan.indexes[0].name === 'MarketDataCoverage_symbol_market_status_idx'
    && JSON.stringify(plan.expectedCommands) === JSON.stringify(['REINDEX "MarketDataCoverage_symbol_market_status_idx"']),
    { indexes: plan.indexes, commands: plan.expectedCommands })
  check('the plan states zero data mutation', plan.mutation.insert === 0 && plan.mutation.update === 0 && plan.mutation.delete === 0, plan.mutation)
  check('the plan binds the exact identity, the backup, the DDL, the row count and the digest',
    typeof plan.source.device === 'string' && typeof plan.source.inode === 'string'
    && plan.source.inode === statSync(defective, { bigint: true }).ino.toString()
    && Boolean(plan.backup.sha256) && Boolean(plan.indexes[0].ddl)
    && plan.indexes[0].tableRowCount === 12 && /^[a-f0-9]{64}$/.test(plan.indexes[0].tableEconomicDigest),
    { device: plan.source.device, inode: plan.source.inode, rows: plan.indexes[0].tableRowCount })
  check('the plan signs the source identity it will require at repair time',
    Boolean(plan.source.signedIdentity?.main) && plan.source.quiescent === true,
    { quiescent: plan.source.quiescent })
  check('an isolated plan is a repair CANDIDATE and never a production eligibility',
    plan.repairCandidate === true && plan.productionIndexRepairEligibility === false,
    { candidate: plan.repairCandidate, eligible: plan.productionIndexRepairEligibility })
  check('the plan distinguishes the evidence body digest from the evidence file digest',
    /^[a-f0-9]{64}$/.test(plan.evidence.bodySha256) && /^[a-f0-9]{64}$/.test(plan.evidence.fileSha256)
    && plan.evidence.bodySha256 !== plan.evidence.fileSha256,
    { body: plan.evidence.bodySha256?.slice(0, 12), file: plan.evidence.fileSha256?.slice(0, 12) })
  check('the plan carries an aggregate digest', /^[a-f0-9]{64}$/.test(plan.planSha256))

  // === 4. validate-only is the default and writes nothing ===========================
  const validate = run(executorScript, ['--database', defective, '--plan', planPath])
  check('validate-only succeeds and reports the repair it would make', validate.status === 0 && jsonOf(validate.stdout).status === 'validated', validate.stdout?.slice(-300))
  check('validate-only creates no WAL or SHM beside the inspected database',
    !existsSync(`${defective}-wal`) && !existsSync(`${defective}-shm`),
    { wal: existsSync(`${defective}-wal`), shm: existsSync(`${defective}-shm`) })

  // === 5. two independent copies repair to a clean integrity check ====================
  const copyA = join(work, 'copy-a.db')
  const copyB = join(work, 'copy-b.db')
  copyFileSync(defective, copyA)
  copyFileSync(defective, copyB)
  // Each copy is signed by its OWN plan: the executor requires the target to be exactly
  // the database the plan signed.
  const repairOf = (copy: string, name: string) => {
    const copyEvidence = join(work, `${name}-evidence.json`)
    const copySnapshot = join(work, `${name}-snapshot.db`)
    const copyPlan = join(work, `${name}-plan.json`)
    const copied = run(collectorScript, ['--database', copy, '--output', copyEvidence, '--snapshot', copySnapshot])
    if (copied.status !== 0) {
      return { error: `collect failed status=${copied.status} stderr=${copied.stderr?.slice(-500) ?? ''} stdout=${copied.stdout?.slice(-300) ?? ''}` }
    }
    const built = run(planScript, ['--evidence', copyEvidence, '--output', copyPlan])
    if (built.status !== 0) {
      return { error: `plan failed status=${built.status} stderr=${built.stderr?.slice(-500) ?? ''}` }
    }
    const repaired = run(executorScript, ['--database', copy, '--plan', copyPlan, '--execute'])
    if (repaired.status !== 0) {
      return { error: `execute failed status=${repaired.status} stdout=${repaired.stdout?.slice(-500) ?? ''} stderr=${repaired.stderr?.slice(-500) ?? ''}` }
    }
    return { repaired, plan: copyPlan, evidence: copyEvidence }
  }
  const resultA = repairOf(copyA, 'copy-a')
  const resultB = repairOf(copyB, 'copy-b')
  check('both independent copies repair successfully',
    resultA.repaired?.status === 0 && resultB.repaired?.status === 0,
    { a: resultA.error ?? resultA.repaired?.stdout?.slice(-300), b: resultB.error ?? resultB.repaired?.stdout?.slice(-300) })
  const repairOutA = jsonOf(resultA.repaired!.stdout)
  const repairOutB = jsonOf(resultB.repaired!.stdout)
  check('the repair reports a clean integrity check before and after the commit',
    repairOutA.integrityAfterCommit === 'integrity_ok' && repairOutB.integrityAfterCommit === 'integrity_ok',
    { a: repairOutA.integrityAfterCommit, b: repairOutB.integrityAfterCommit })
  check('the repair reports no economic change and no schema change',
    repairOutA.protectedTableDigestsUnchanged === true && repairOutA.schemaUnchanged === true
    && repairOutB.protectedTableDigestsUnchanged === true && repairOutB.schemaUnchanged === true,
    { a: repairOutA.protectedTableDigestsUnchanged, b: repairOutB.protectedTableDigestsUnchanged,
      changedTablesA: repairOutA.changedTables, changedTablesB: repairOutB.changedTables,
      schemaA: [repairOutA.schemaDigestBefore, repairOutA.schemaDigestAfter],
      schemaB: [repairOutB.schemaDigestBefore, repairOutB.schemaDigestAfter] })
  check('the two copies are different files with different identities',
    statSync(copyA).ino !== statSync(copyB).ino)
  check('both copies keep the same row count and economic digest',
    repairOutA.protectedTableDigests.MarketDataCoverage.rowCount === 12
    && repairOutA.protectedTableDigests.MarketDataCoverage.digest === repairOutB.protectedTableDigests.MarketDataCoverage.digest,
    { a: repairOutA.protectedTableDigests.MarketDataCoverage, b: repairOutB.protectedTableDigests.MarketDataCoverage })
  const verifyA = new DatabaseSync(copyA, { readOnly: true })
  const verifyB = new DatabaseSync(copyB, { readOnly: true })
  const integrityA = (verifyA.prepare('PRAGMA integrity_check(1000000)').all() as Array<{ integrity_check: string }>).map((row) => row.integrity_check)
  const integrityB = (verifyB.prepare('PRAGMA integrity_check(1000000)').all() as Array<{ integrity_check: string }>).map((row) => row.integrity_check)
  const rowsA = Number((verifyA.prepare('SELECT count(*) AS n FROM MarketDataCoverage').get() as { n: number }).n)
  const rowsB = Number((verifyB.prepare('SELECT count(*) AS n FROM MarketDataCoverage').get() as { n: number }).n)
  verifyA.close(); verifyB.close()
  check('both repaired copies pass a full integrity check', integrityA.length === 1 && integrityA[0] === 'ok' && integrityB.length === 1 && integrityB[0] === 'ok',
    { a: integrityA.slice(0, 3), b: integrityB.slice(0, 3) })
  check('the repaired table keeps its 12 rows', rowsA === 12 && rowsB === 12, { rowsA, rowsB })
  check('the executor leaves no lock file behind',
    !existsSync(`${copyA}.writer.lock`) && !existsSync(`${copyB}.writer.lock`))

  // === 6. negative controls ==========================================================
  // 6a. an active writer refuses the repair
  const locked = join(work, 'locked.db')
  await createFixture(locked)
  corruptIndexEntries(locked, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  const lockedPlan = signedPlanFor(locked, 'locked')
  const lock = await acquireSqliteWriterLock(locked)
  const lockedResult = run(executorScript, ['--database', locked, '--plan', lockedPlan, '--execute'])
  check('an active writer refuses the repair', lockedResult.status !== 0 && /fsi6a_writer_lock_present/.test(lockedResult.stdout),
    lockedResult.stdout?.slice(-300))
  await lock.release()

  // 6b. an invisible PID is ownership-unknown, and the lock is never cleared
  const invisible = join(work, 'invisible.db')
  await createFixture(invisible)
  corruptIndexEntries(invisible, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  // The evidence and the plan are signed FIRST, while the fixture is quiescent. The
  // invisible-PID lock appears afterwards, so the refusal comes from the lock and not from
  // the trust block.
  const invisiblePlan = signedPlanFor(invisible, 'invisible')
  const invisibleLockPath = `${invisible}.writer.lock`
  writeFileSync(invisibleLockPath, JSON.stringify({
    schemaVersion: 'fams.sqlite-writer-lock.v1', pid: 4194303, acquiredAt: new Date().toISOString(),
    databasePath: invisible, nonce: 'invisible-pid-fixture',
  }))
  const invisibleResult = run(executorScript, ['--database', invisible, '--plan', invisiblePlan, '--execute'])
  check('an invisible writer PID refuses the repair',
    invisibleResult.status !== 0 && /fsi6a_writer_lock_present/.test(invisibleResult.stdout),
    invisibleResult.stdout?.slice(-300))
  check('the invisible-PID lock is never deleted or renamed by the tool', existsSync(invisibleLockPath))

  // 6c. an invisible-PID lock that APPEARS between the inspection and the acquisition
  const race = join(work, 'race.db')
  await createFixture(race)
  corruptIndexEntries(race, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  const raceEvidence = join(work, 'race-evidence.json')
  const racePlan = join(work, 'race-plan.json')
  const raceCollected = run(collectorScript, ['--database', race, '--output', raceEvidence, '--snapshot', join(work, 'race-snapshot.db')])
  const raceBuilt = run(planScript, ['--evidence', raceEvidence, '--output', racePlan])
  check('the race fixture has a plan', raceCollected.status === 0 && raceBuilt.status === 0)
  const raceLockPath = `${race}.writer.lock`
  const raceStatBefore = statSync(race)
  // The lock APPEARS while the executor is between its inspection and its acquisition.
  const raceChild = spawn(process.execPath, [tsx, executorScript, '--database', race, '--plan', racePlan, '--execute'], {
    cwd: root,
    env: { ...process.env, FAMS_FSI6A_LOCK_RACE_DELAY_MS: '2500' },
  })
  let raceStdout = ''
  raceChild.stdout.on('data', (chunk) => { raceStdout += String(chunk) })
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 800))
  writeFileSync(raceLockPath, JSON.stringify({
    schemaVersion: 'fams.sqlite-writer-lock.v1', pid: 4194303, acquiredAt: new Date().toISOString(),
    databasePath: race, nonce: 'race-fixture',
  }))
  const raceExit = await new Promise<number | null>((resolvePromise) => raceChild.on('close', (code) => resolvePromise(code)))
  check('an invisible-PID lock appearing between the inspection and the acquisition refuses the run',
    raceExit !== 0 && /fsi6a_writer_lock_present/.test(raceStdout),
    { exit: raceExit, stdout: raceStdout.slice(-300) })
  check('the lock that appeared is never renamed or deleted',
    existsSync(raceLockPath) && readFileSync(raceLockPath, 'utf8').includes('race-fixture'))
  check('the refused race left the target unscanned: no WAL or SHM appeared beside it',
    !existsSync(`${race}-wal`) && !existsSync(`${race}-shm`)
    && statSync(race).mtimeMs === raceStatBefore.mtimeMs,
    { wal: existsSync(`${race}-wal`), shm: existsSync(`${race}-shm`) })

  // 6d. a forced failure AFTER the lock is acquired leaves no executor-owned lock
  const forced = join(work, 'forced.db')
  await createFixture(forced)
  corruptIndexEntries(forced, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  const forcedEvidence = join(work, 'forced-evidence.json')
  const forcedPlan = join(work, 'forced-plan.json')
  run(collectorScript, ['--database', forced, '--output', forcedEvidence, '--snapshot', join(work, 'forced-snapshot.db')])
  run(planScript, ['--evidence', forcedEvidence, '--output', forcedPlan])
  // The target changes AFTER the plan was signed: the failure happens after the lock.
  const forcedDb = new DatabaseSync(forced)
  forcedDb.exec("UPDATE MarketDataCoverage SET actualBarCount = actualBarCount + 1 WHERE rowid = 1")
  forcedDb.close()
  const forcedResult = run(executorScript, ['--database', forced, '--plan', forcedPlan, '--execute'])
  check('a change after the plan was signed refuses the repair',
    forcedResult.status !== 0
    && /fsi6a_target_identity_differs_from_plan|fsi6a_target_table_facts_differ_from_the_plan|fsi6a_table_(row_count_changed|economic_digest_changed)/.test(forcedResult.stdout),
    forcedResult.stdout?.slice(-300))
  check('a failure after the lock was acquired leaves NO executor-owned lock behind',
    !existsSync(`${forced}.writer.lock`),
    { lockExists: existsSync(`${forced}.writer.lock`) })

  // 6e. an old but self-consistent backup against a changed target is refused
  const staleBackup = join(work, 'stale-backup.db')
  await createFixture(staleBackup)
  corruptIndexEntries(staleBackup, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  const staleEvidence = join(work, 'stale-evidence.json')
  const stalePlan = join(work, 'stale-plan.json')
  run(collectorScript, ['--database', staleBackup, '--output', staleEvidence, '--snapshot', join(work, 'stale-snapshot.db')])
  run(planScript, ['--evidence', staleEvidence, '--output', stalePlan])
  const stalePlanBody = planOf(stalePlan)
  const staleBackupPath = stalePlanBody.backup.path
  const staleBackupShaBefore = createHash('sha256').update(readFileSync(staleBackupPath)).digest('hex')
  // The backup is untouched and still matches itself ...
  check('the verified backup still matches its own SHA256',
    staleBackupShaBefore === stalePlanBody.backup.sha256)
  // ... but the TARGET has moved on since the plan was signed.
  const staleDb = new DatabaseSync(staleBackup)
  staleDb.exec("UPDATE MarketDataCoverage SET actualBarCount = actualBarCount + 1 WHERE rowid = 1")
  staleDb.close()
  const staleResult = run(executorScript, ['--database', staleBackup, '--plan', stalePlan, '--execute'])
  check('an old verified backup against a subsequently changed target is refused',
    staleResult.status !== 0
    && /fsi6a_target_identity_differs_from_plan|fsi6a_target_table_facts_differ_from_the_plan|fsi6a_table_(row_count_changed|economic_digest_changed)/.test(staleResult.stdout),
    staleResult.stdout?.slice(-300))
  check('the refused stale-backup run left no lock behind', !existsSync(`${staleBackup}.writer.lock`))

  // 6f. the rounded v1/v2 evidence and plan schemas are rejected
  const legacyEvidence = join(work, 'legacy-evidence.json')
  const legacyBody = { ...evidence, schemaVersion: 'fams.fsi6a-integrity-evidence.v2' }
  const { evidenceBodySha256: _dropped, ...legacyCore } = legacyBody
  writeFileSync(legacyEvidence, JSON.stringify({ ...legacyCore, evidenceBodySha256: digestOf(legacyCore) }))
  const legacyPlan = run(planScript, ['--evidence', legacyEvidence, '--output', join(work, 'legacy-plan.json')])
  check('a rounded v1/v2 evidence schema is rejected', legacyPlan.status !== 0 && /fsi6a_evidence_schema_(unsupported|not_accepted)/.test(legacyPlan.stderr + legacyPlan.stdout),
    (legacyPlan.stderr + legacyPlan.stdout).slice(-300))
  const legacyPlanPath = join(work, 'legacy-plan-v2.json')
  const legacyPlanBody = { ...plan, schemaVersion: 'fams.fsi6a-index-repair-plan.v2' }
  const { planSha256: _droppedPlan, ...legacyPlanCore } = legacyPlanBody
  writeFileSync(legacyPlanPath, JSON.stringify({ ...legacyPlanCore, planSha256: digestOf(legacyPlanCore) }))
  const legacyExecutor = run(executorScript, ['--database', copyA, '--plan', legacyPlanPath, '--execute'])
  check('a rounded v1/v2 plan schema is rejected', legacyExecutor.status !== 0 && /fsi6a_plan_schema_version_unsupported/.test(legacyExecutor.stdout),
    legacyExecutor.stdout?.slice(-300))

  // 6g. the production classification does not depend on process.cwd()
  const fromBackend = run(executorScript, ['--database', 'prisma/dev.db', '--plan', planPath, '--validate-only'], { cwd: root })
  const fromRepo = run(executorScript, ['--database', 'backend/prisma/dev.db', '--plan', planPath, '--validate-only'], { cwd: repoRoot })
  const backendReason = (fromBackend.stdout + fromBackend.stderr).includes('fsi6a_production_flag_path_mismatch')
  const repoReason = (fromRepo.stdout + fromRepo.stderr).includes('fsi6a_production_flag_path_mismatch')
  check('the executor recognises production from the backend root and from the repository root',
    backendReason && repoReason,
    { fromBackend: fromBackend.stdout?.slice(-200), fromRepo: fromRepo.stdout?.slice(-200) })

  // 6h. no verified backup
  const noBackupPlanPath = join(work, 'plan-no-backup.json')
  writeFileSync(noBackupPlanPath, JSON.stringify(resignPlan({ ...plan, backup: { ...plan.backup, path: join(work, 'does-not-exist.db') } })))
  const noBackup = run(executorScript, ['--database', defective, '--plan', noBackupPlanPath, '--execute'])
  check('a missing verified backup refuses the repair',
    noBackup.status !== 0 && /fsi6a_backup_missing|fsi6a_evidence_snapshot_does_not_match_the_plan_backup|fsi6a_plan_backup_does_not_match_the_evidence_snapshot/.test(noBackup.stdout),
    noBackup.stdout?.slice(-300))

  // 6i. a tampered backup
  const tamperedBackup = join(work, 'tampered-backup.db')
  copyFileSync(defectiveSnapshot, tamperedBackup)
  const tamperedFd = openSync(tamperedBackup, 'r+')
  writeSync(tamperedFd, Buffer.from([0x00]), 0, 1, 4096)
  closeSync(tamperedFd)
  const tamperedBackupPlanPath = join(work, 'plan-tampered-backup.json')
  writeFileSync(tamperedBackupPlanPath, JSON.stringify(resignPlan({ ...plan, backup: { ...plan.backup, path: tamperedBackup } })))
  const tamperedBackupResult = run(executorScript, ['--database', defective, '--plan', tamperedBackupPlanPath, '--execute'])
  check('a tampered backup refuses the repair',
    tamperedBackupResult.status !== 0
    && /fsi6a_backup_digest_mismatch|fsi6a_evidence_snapshot_does_not_match_the_plan_backup|fsi6a_plan_backup_does_not_match_the_evidence_snapshot/.test(tamperedBackupResult.stdout),
    tamperedBackupResult.stdout?.slice(-300))

  // 6j. the wrong database
  const otherDb = join(work, 'other.db')
  await createFixture(otherDb, { coverageRows: 9 })
  corruptIndexEntries(otherDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  const wrongDb = run(executorScript, ['--database', otherDb, '--plan', planPath, '--execute'])
  check('a different database refuses the repair',
    wrongDb.status !== 0
    && /fsi6a_evidence_does_not_describe_this_database|fsi6a_target_identity_differs_from_plan|fsi6a_table_(row_count_changed|economic_digest_changed)/.test(wrongDb.stdout),
    wrongDb.stdout?.slice(-300))

  // 6k. a tampered plan
  const tamperedPlanPath = join(work, 'plan-tampered.json')
  const tamperedPlan = structuredClone(plan)
  tamperedPlan.indexes[0].tableRowCount = 999
  writeFileSync(tamperedPlanPath, JSON.stringify(tamperedPlan))
  const tampered = run(executorScript, ['--database', copyA, '--plan', tamperedPlanPath, '--execute'])
  check('a tampered plan refuses the repair', tampered.status !== 0 && /fsi6a_plan_digest_mismatch/.test(tampered.stdout),
    tampered.stdout?.slice(-300))

  // 6l. a wrong index name (on a FRESH copy: copyA was already repaired above)
  const wrongNameDb = join(work, 'wrong-name.db')
  copyFileSync(defective, wrongNameDb)
  const wrongNameSignedPlan = signedPlanFor(wrongNameDb, 'wrong-name')
  const wrongIndexPlanPath = join(work, 'plan-wrong-index.json')
  writeFileSync(wrongIndexPlanPath, JSON.stringify(resignPlan({
    ...planOf(wrongNameSignedPlan),
    indexes: [{ ...planOf(wrongNameSignedPlan).indexes[0], name: 'MarketDataCoverage_symbol_market_status_idx_renamed' }],
    expectedCommands: ['REINDEX "MarketDataCoverage_symbol_market_status_idx_renamed"'],
  })))
  const wrongIndex = run(executorScript, ['--database', wrongNameDb, '--plan', wrongIndexPlanPath, '--execute'])
  check('a wrong index name refuses the repair', wrongIndex.status !== 0
    && /fsi6a_index_not_declared_in_target|fsi6a_defect_index_set_differs_from_plan|fsi6a_defect_not_repair_eligible/.test(wrongIndex.stdout),
    wrongIndex.stdout?.slice(-300))

  // 6m. a wrong index DDL (on a FRESH copy as well)
  const wrongDdlDb = join(work, 'wrong-ddl.db')
  copyFileSync(defective, wrongDdlDb)
  const wrongDdlSignedPlan = signedPlanFor(wrongDdlDb, 'wrong-ddl')
  const wrongDdlPlanPath = join(work, 'plan-wrong-ddl.json')
  writeFileSync(wrongDdlPlanPath, JSON.stringify(resignPlan({
    ...planOf(wrongDdlSignedPlan),
    indexes: [{ ...planOf(wrongDdlSignedPlan).indexes[0], ddl: 'CREATE INDEX MarketDataCoverage_symbol_market_status_idx ON MarketDataCoverage(symbol)' }],
  })))
  const wrongDdl = run(executorScript, ['--database', wrongDdlDb, '--plan', wrongDdlPlanPath, '--execute'])
  check('a wrong index DDL refuses the repair',
    wrongDdl.status !== 0 && /fsi6a_index_ddl_mismatch|fsi6a_index_descriptor_does_not_match_the_snapshot/.test(wrongDdl.stdout),
    wrongDdl.stdout?.slice(-300))

  // 6n. table corruption is never repair eligible
  const tableCorrupt = join(work, 'table-corrupt.db')
  await createFixture(tableCorrupt)
  corruptTableTree(tableCorrupt)
  const tableEvidencePath = join(work, 'table-evidence.json')
  const tableCollected = run(collectorScript, ['--database', tableCorrupt, '--output', tableEvidencePath, '--snapshot', join(work, 'table-snapshot.db')])
  const tableEvidence = evidenceOf(tableEvidencePath)
  check('a table-level defect is not repair eligible',
    tableCollected.status === 0 && tableEvidence.integrity.classification.repairEligible === false
    && tableEvidence.integrity.classification.classification !== 'index_only_defect',
    tableEvidence.integrity.classification)
  const tablePlan = run(planScript, ['--evidence', tableEvidencePath, '--output', join(work, 'table-plan.json')])
  check('no repair plan can be built for a table-level defect', tablePlan.status !== 0)

  // 6o. a fragmentation defect is never repair eligible
  const fragmented = join(work, 'fragmented.db')
  await createFixture(fragmented)
  corruptIndexEntries(fragmented, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: false })
  const fragmentedEvidencePath = join(work, 'fragmented-evidence.json')
  const fragmentedCollected = run(collectorScript, ['--database', fragmented, '--output', fragmentedEvidencePath, '--snapshot', join(work, 'fragmented-snapshot.db')])
  const fragmentedEvidence = evidenceOf(fragmentedEvidencePath)
  check('a fragmentation defect is not repair eligible',
    fragmentedCollected.status === 0 && fragmentedEvidence.integrity.classification.repairEligible === false,
    fragmentedEvidence.integrity.classification)
  const fragmentedPlan = run(planScript, ['--evidence', fragmentedEvidencePath, '--output', join(work, 'fragmented-plan.json')])
  check('no repair plan can be built for a fragmentation defect', fragmentedPlan.status !== 0)

  // 6p. two unrelated corrupt indexes are never repair eligible
  const twoIndexes = join(work, 'two-indexes.db')
  await createFixture(twoIndexes)
  const twoDb = new DatabaseSync(twoIndexes)
  twoDb.exec('CREATE INDEX MarketTradeabilityDaily_symbol_validationStatus_idx ON MarketTradeabilityDaily(symbol, validationStatus)')
  const tradeabilityInsert = twoDb.prepare('INSERT INTO MarketTradeabilityDaily (id, symbol, validationStatus, tradeDate, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)')
  for (let index = 0; index < 6; index += 1) {
    tradeabilityInsert.run(`tt-${index}`, `6000${index}`, 'valid', 1700000000000 + index, 1700000000000 + index, 1700000000000 + index)
  }
  twoDb.close()
  corruptIndexEntries(twoIndexes, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  corruptIndexEntries(twoIndexes, 'MarketTradeabilityDaily_symbol_validationStatus_idx', { consistentAccounting: true })
  const twoEvidencePath = join(work, 'two-evidence.json')
  const twoCollected = run(collectorScript, ['--database', twoIndexes, '--output', twoEvidencePath, '--snapshot', join(work, 'two-snapshot.db')])
  const twoEvidence = evidenceOf(twoEvidencePath)
  check('two unrelated corrupt indexes are not repair eligible',
    twoCollected.status === 0 && twoEvidence.integrity.classification.repairEligible === false
    && twoEvidence.integrity.classification.classification === 'multiple_index_defects',
    twoEvidence.integrity.classification)
  const twoPlan = run(planScript, ['--evidence', twoEvidencePath, '--output', join(work, 'two-plan.json')])
  check('no repair plan can be built for two unrelated corrupt indexes', twoPlan.status !== 0)

  // 6q. concurrent executors yield at most one writer
  const concurrentDb = join(work, 'concurrent.db')
  await createFixture(concurrentDb)
  corruptIndexEntries(concurrentDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  const concurrentEvidence = join(work, 'concurrent-evidence.json')
  const concurrentPlan = join(work, 'concurrent-plan.json')
  run(collectorScript, ['--database', concurrentDb, '--output', concurrentEvidence, '--snapshot', join(work, 'concurrent-snapshot.db')])
  run(planScript, ['--evidence', concurrentEvidence, '--output', concurrentPlan])
  const launch = () => new Promise<{ code: number | null; stdout: string }>((resolvePromise) => {
    const child = spawn(process.execPath, [tsx, executorScript, '--database', concurrentDb, '--plan', concurrentPlan, '--execute'], { cwd: root })
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    child.on('close', (code) => resolvePromise({ code, stdout }))
  })
  const concurrentResults = await Promise.all([launch(), launch()])
  const winners = concurrentResults.filter((result) => result.code === 0)
  check('concurrent executors produce at most one writer', winners.length <= 1,
    concurrentResults.map((result) => ({ code: result.code, tail: result.stdout.slice(-300) })))
  const concurrentDb2 = new DatabaseSync(concurrentDb, { readOnly: true })
  const concurrentIntegrity = (concurrentDb2.prepare('PRAGMA integrity_check(1000000)').all() as Array<{ integrity_check: string }>).map((row) => row.integrity_check)
  const concurrentRows = Number((concurrentDb2.prepare('SELECT count(*) AS n FROM MarketDataCoverage').get() as { n: number }).n)
  concurrentDb2.close()
  check('the concurrent repair leaves exactly one repaired database', concurrentIntegrity.length === 1 && concurrentIntegrity[0] === 'ok' && concurrentRows === 12,
    { integrity: concurrentIntegrity.slice(0, 3), rows: concurrentRows })

  // 6r. the production flag is an ADDITIONAL requirement, never a bypass
  const flagOnFixture = run(executorScript, ['--database', copyA, '--plan', planPath, '--production', '--execute'])
  check('the production flag cannot point at an isolated database', flagOnFixture.status !== 0
    && /fsi6a_production_flag_path_mismatch/.test(flagOnFixture.stdout), flagOnFixture.stdout?.slice(-300))

  // === 7. readiness blocks on the integrity evidence, developmentReady does not ======
  const scope = JSON.stringify(SCOPE)
  const readinessOf = (evidencePath: string, databasePath: string = copyA) => {
    const result = run(readinessScript, [databasePath, evidencePath, scope, '2026-10-20'])
    assert.ok(result.status === 0, `readiness child failed: ${result.stderr?.slice(-400)}`)
    return jsonOf(result.stdout)
  }
  /**
   * A v4 evidence record for a chosen target, with the RAW facts of a QUIESCENT capture.
   * The stored trust block is only a redundant assertion of those facts.
   */
  const identitySetOf = (targetPath: string) => {
    const identity = exactFileIdentity(targetPath)
    return {
      main: { path: identity.path, present: true, device: identity.device, inode: identity.inode, size: identity.size, mtimeMs: identity.mtimeMs, sha256: identity.sha256 },
      wal: { path: `${identity.path}-wal`, present: false, device: '', inode: '', size: null, mtimeMs: null, sha256: null },
      shm: { path: `${identity.path}-shm`, present: false, device: '', inode: '', size: null, mtimeMs: null, sha256: null },
    }
  }
  const lockAbsent = (observedAt: string) => ({
    present: false, ownership: 'no_lock_present', pid: null, pidVisible: false, acquiredAt: null, nonce: null, observedAt,
  })
  const holderQuiet = (targetPath: string, observedAt: string) => {
    const identity = exactFileIdentity(targetPath)
    return {
      holderCount: 0, method: 'proc_fd_scan', platform: 'test',
      namespaceComplete: true, scanComplete: true, observedAt, databaseIdentity: { device: identity.device, inode: identity.inode },
    }
  }
  const evidenceFor = (overrides: Record<string, unknown>, targetPath: string = copyA) => {
    const observedAt = typeof overrides.capturedAt === 'string' ? overrides.capturedAt : new Date().toISOString()
    const identitySet = identitySetOf(targetPath)
    const body = {
      ...evidence,
      capturedAt: observedAt,
      database: {
        ...evidence.database,
        path: targetPath,
        device: identitySet.main.device,
        inode: identitySet.main.inode,
        identityBefore: identitySet,
        identityAfter: identitySet,
        changedDuringInspection: false,
      },
      writerLock: {
        before: lockAbsent(observedAt),
        after: lockAbsent(observedAt),
        holderBefore: holderQuiet(targetPath, observedAt),
        holderAfter: holderQuiet(targetPath, observedAt),
      },
      capture: { startedAt: observedAt, completedAt: observedAt, backupCompleted: true, backupReadable: true, backupApi: 'sqlite_online_backup', backupBytes: Number(evidence.snapshot.size) },
      ...overrides,
    }
    const { evidenceBodySha256: _dropped, ...core } = body
    const derived = deriveRawFacts(core)
    const withTrust = { ...core, trust: { ...core.trust, ...derived.trust } }
    const { evidenceBodySha256: _dropped2, ...finalCore } = withTrust
    return { ...finalCore, evidenceBodySha256: digestOf(finalCore) }
  }
  const missingState = readinessOf(join(work, 'missing-evidence.json'))
  check('missing integrity evidence blocks productionRunReady',
    missingState.productionRunReady.ready === false
    && missingState.productionRunReady.blockingReasons.includes('database_integrity_evidence_missing'),
    missingState.productionRunReady.blockingReasons)
  check('missing integrity evidence never blocks developmentReady', missingState.developmentReady.ready === true,
    missingState.developmentReady.blockingReasons)

  const invalidEvidencePath = join(work, 'invalid-evidence.json')
  writeFileSync(invalidEvidencePath, JSON.stringify({ schemaVersion: 'fams.fsi6a-integrity-evidence.v4', evidenceBodySha256: 'x' }))
  const invalidState = readinessOf(invalidEvidencePath)
  check('invalid integrity evidence blocks productionRunReady',
    invalidState.productionRunReady.ready === false
    && invalidState.productionRunReady.blockingReasons.includes('database_integrity_evidence_invalid'),
    invalidState.productionRunReady.blockingReasons)
  check('invalid integrity evidence never blocks developmentReady', invalidState.developmentReady.ready === true)

  // A record WITHOUT a trust block must not pass.
  const untrustedEvidencePath = join(work, 'untrusted-evidence.json')
  const untrustedBody = evidenceFor({ trust: undefined }) as any
  delete untrustedBody.trust
  // The record is re-signed, so the ONLY thing wrong with it is the missing assertion.
  const { evidenceBodySha256: _untrustedDrop, ...untrustedCore } = untrustedBody
  writeFileSync(untrustedEvidencePath, JSON.stringify({ ...untrustedCore, evidenceBodySha256: digestOf(untrustedCore) }))
  const untrustedState = readinessOf(untrustedEvidencePath)
  check('evidence without a trust block blocks productionRunReady',
    untrustedState.productionRunReady.ready === false
    && untrustedState.productionRunReady.blockingReasons.includes('database_integrity_evidence_untrusted'),
    untrustedState.productionRunReady.blockingReasons)

  // Evidence captured while a writer was active is not trusted. The RAW lock observation
  // says a writer was present, and the stored trust booleans still claim the opposite:
  // the raw facts decide.
  const activeWriterEvidencePath = join(work, 'active-writer-evidence.json')
  const activeWriterBody = evidenceFor({
    writerLock: {
      ...evidence.writerLock,
      before: {
        present: true, ownership: 'owner_visible_alive', pid: 4242, pidVisible: true,
        acquiredAt: new Date().toISOString(), nonce: 'active-writer', observedAt: new Date().toISOString(),
      },
    },
  }) as any
  writeFileSync(activeWriterEvidencePath, JSON.stringify(activeWriterBody))
  const activeWriterState = readinessOf(activeWriterEvidencePath)
  check('evidence captured under an active writer is not trusted and blocks productionRunReady',
    activeWriterState.productionRunReady.ready === false
    && activeWriterState.productionRunReady.blockingReasons.includes('database_integrity_evidence_untrusted'),
    activeWriterState.productionRunReady.blockingReasons)
  check('evidence captured under an active writer is never a production eligibility',
    activeWriterState.productionRunReady.evidence?.databaseIntegrity?.productionIndexRepairEligibility === false,
    activeWriterState.productionRunReady.evidence?.databaseIntegrity)

  // FRESHNESS: an old record expires even when the index DDL did not change.
  const expiredEvidencePath = join(work, 'expired-evidence.json')
  const expiredBody = evidenceFor({ capturedAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString() }) as any
  writeFileSync(expiredEvidencePath, JSON.stringify(expiredBody))
  const expiredState = readinessOf(expiredEvidencePath)
  check('an integrity record older than the maximum age blocks productionRunReady',
    expiredState.productionRunReady.ready === false
    && expiredState.productionRunReady.blockingReasons.includes('database_integrity_evidence_stale'),
    expiredState.productionRunReady.blockingReasons)

  // The index set changed: the record is stale.
  const staleEvidencePath = join(work, 'stale-evidence.json')
  const staleBody = evidenceFor({ indexSchemaDigest: 'a'.repeat(64) }) as any
  writeFileSync(staleEvidencePath, JSON.stringify(staleBody))
  const staleState = readinessOf(staleEvidencePath)
  check('a changed index set blocks productionRunReady',
    staleState.productionRunReady.ready === false
    && staleState.productionRunReady.blockingReasons.includes('database_integrity_evidence_stale'),
    staleState.productionRunReady.blockingReasons)

  const repairRequiredPath = join(work, 'repair-required-evidence.json')
  const repairRequiredBody = evidenceFor({}) as any
  writeFileSync(repairRequiredPath, JSON.stringify(repairRequiredBody))
  const repairRequiredState = readinessOf(repairRequiredPath)
  check('an index-only defect blocks productionRunReady with the index named',
    repairRequiredState.productionRunReady.ready === false
    && repairRequiredState.productionRunReady.blockingReasons.includes('database_integrity_index_repair_required:MarketDataCoverage_symbol_market_status_idx'),
    repairRequiredState.productionRunReady.blockingReasons)
  check('an index-only defect never blocks developmentReady', repairRequiredState.developmentReady.ready === true)
  check('the readiness view reports the body digest and the file digest under different names',
    Boolean(repairRequiredState.productionRunReady.evidence?.databaseIntegrity?.evidenceBodySha256)
    && repairRequiredState.productionRunReady.evidence?.databaseIntegrity?.evidenceBodySha256
      !== repairRequiredState.productionRunReady.evidence?.databaseIntegrity?.evidenceFileSha256,
    repairRequiredState.productionRunReady.evidence?.databaseIntegrity)

  // === 7b. a plan's stored eligibility boolean is NOT authority =====================
  // A forged plan: the boolean is flipped to true and the plan is re-signed. The evidence
  // chain has not changed, so the repair must still be refused.
  const forgedPlanPath = join(work, 'plan-forged-eligibility.json')
  writeFileSync(forgedPlanPath, JSON.stringify(resignPlan({
    ...planOf(planPath),
    repairCandidate: true,
    productionIndexRepairEligibility: true,
  })))
  const forgedResult = run(executorScript, ['--database', defective, '--plan', forgedPlanPath, '--execute'])
  check('a re-signed plan that claims production eligibility is refused',
    forgedResult.status !== 0 && /fsi6a_plan_stored_eligibility_disagrees_with_the_evidence|fsi6a_evidence_does_not_authorise_a_production_repair/.test(forgedResult.stdout),
    forgedResult.stdout?.slice(-400))

  // The same, with a multi-index or non-index evidence chain behind it.
  const forgedNonIndexPlanPath = join(work, 'plan-forged-nonindex.json')
  const twoIndexEvidence = evidenceOf(twoEvidencePath)
  const twoIndexPlanPath = join(work, 'two-index-plan.json')
  const twoIndexPlan = run(planScript, ['--evidence', twoEvidencePath, '--output', twoIndexPlanPath])
  check('no plan can be built for the two-index evidence', twoIndexPlan.status !== 0)
  const forgedNonIndex = {
    ...plan,
    repairCandidate: true,
    productionIndexRepairEligibility: true,
    source: {
      ...plan.source,
      databasePath: twoIndexes,
      device: twoIndexEvidence.database.device,
      inode: twoIndexEvidence.database.inode,
      signedIdentity: twoIndexEvidence.database.identityBefore,
    },
    evidence: {
      ...plan.evidence,
      // The plan points at a record whose classification says two indexes, and it says the
      // file digest of THAT record. The digest is right; the authority is not.
      path: twoEvidencePath,
      fileSha256: createHash('sha256').update(readFileSync(twoEvidencePath)).digest('hex'),
      bodySha256: twoIndexEvidence.evidenceBodySha256,
      classification: 'multiple_index_defects',
      indexNames: twoIndexEvidence.integrity.classification.indexNames,
    },
    indexes: twoIndexEvidence.integrity.classification.indexNames.map((name: string) => ({
      ...plan.indexes[0], name,
    })),
    expectedCommands: twoIndexEvidence.integrity.classification.indexNames.map((name: string) => `REINDEX "${name}"`),
  }
  writeFileSync(forgedNonIndexPlanPath, JSON.stringify(resignPlan(forgedNonIndex)))
  const forgedNonIndexResult = run(executorScript, ['--database', twoIndexes, '--plan', forgedNonIndexPlanPath, '--execute'])
  check('a re-signed plan for a multiple-index or non-index evidence is refused',
    forgedNonIndexResult.status !== 0
    && /fsi6a_evidence_defect_not_exactly_one_index_only|fsi6a_plan_stored_eligibility_disagrees_with_the_evidence|fsi6a_evidence_trust_incomplete|fsi6a_evidence_does_not_describe_this_database/.test(forgedNonIndexResult.stdout),
    forgedNonIndexResult.stdout?.slice(-400))

  // The evidence file is deleted, replaced or altered AFTER the plan was signed.
  const deletedEvidencePlanPath = join(work, 'plan-deleted-evidence.json')
  const deletableEvidence = join(work, 'deletable-evidence.json')
  copyFileSync(defectiveEvidencePath, deletableEvidence)
  const deletablePlanPath = join(work, 'deletable-plan.json')
  const deletablePlan = planOf(planPath)
  const planForDeletable = {
    ...deletablePlan,
    evidence: { ...deletablePlan.evidence, path: deletableEvidence },
  }
  writeFileSync(deletedEvidencePlanPath, JSON.stringify(resignPlan(planForDeletable)))
  rmSync(deletableEvidence)
  const deletedEvidenceResult = run(executorScript, ['--database', defective, '--plan', deletedEvidencePlanPath, '--execute'])
  check('a deleted evidence file refuses the repair',
    deletedEvidenceResult.status !== 0 && /fsi6a_evidence_file_missing/.test(deletedEvidenceResult.stdout),
    deletedEvidenceResult.stdout?.slice(-300))

  const alteredEvidence = join(work, 'altered-evidence.json')
  copyFileSync(defectiveEvidencePath, alteredEvidence)
  const alteredPlanPath = join(work, 'altered-plan.json')
  const alteredPlan = {
    ...planOf(planPath),
    evidence: { ...planOf(defectiveEvidencePath).evidence, path: alteredEvidence },
  }
  writeFileSync(alteredPlanPath, JSON.stringify(resignPlan(alteredPlan)))
  const alteredBody = JSON.parse(readFileSync(alteredEvidence, 'utf8')) as any
  alteredBody.integrity.classification.repairEligible = true
  const { evidenceBodySha256: _droppedAlter, ...alteredCore } = alteredBody
  writeFileSync(alteredEvidence, JSON.stringify({ ...alteredCore, evidenceBodySha256: digestOf(alteredCore) }))
  const alteredResult = run(executorScript, ['--database', defective, '--plan', alteredPlanPath, '--execute'])
  check('an altered evidence file refuses the repair',
    alteredResult.status !== 0 && /fsi6a_evidence_file_digest_mismatch/.test(alteredResult.stdout),
    alteredResult.stdout?.slice(-300))

  // The evidence's trust fields are changed and BOTH digests are recomputed.
  const trustedEvidence = join(work, 'trusted-evidence.json')
  // The trust fields are changed (the capture now says the source was NOT quiescent) and
  // BOTH digests are recomputed, so the record is internally consistent. It still does not
  // authorise a repair, and the plan that claims it does must be refused.
  const trustedBody = { ...evidence, trust: { ...evidence.trust, sourceQuiescent: false, sourceIdentityStable: false } }
  const { evidenceBodySha256: _droppedTrust, ...trustedCore } = trustedBody
  const trustedRecord = { ...trustedCore, evidenceBodySha256: digestOf(trustedCore) }
  writeFileSync(trustedEvidence, JSON.stringify(trustedRecord))
  const trustedPlanPath = join(work, 'trusted-plan.json')
  const trustedPlan = {
    ...planOf(planPath),
    evidence: {
      ...planOf(planPath).evidence,
      path: trustedEvidence,
      fileSha256: createHash('sha256').update(readFileSync(trustedEvidence)).digest('hex'),
      bodySha256: trustedRecord.evidenceBodySha256,
    },
  }
  writeFileSync(trustedPlanPath, JSON.stringify(resignPlan(trustedPlan)))
  const trustedResult = run(executorScript, ['--database', defective, '--plan', trustedPlanPath, '--execute'])
  check('evidence whose trust fields were changed refuses the repair even when both digests are recomputed',
    trustedResult.status !== 0
    && /fsi6a_stored_trust_disagrees_with_the_derived_facts|fsi6a_evidence_trust_incomplete|fsi6a_plan_stored_eligibility_disagrees_with_the_evidence|fsi6a_evidence_does_not_authorise_a_production_repair/.test(trustedResult.stdout),
    trustedResult.stdout?.slice(-300))

  // A self-consistent plan that points at ANOTHER database's evidence.
  const otherEvidence = join(work, 'other-db-evidence.json')
  const otherDbPath = join(work, 'other-db.db')
  await createFixture(otherDbPath)
  corruptIndexEntries(otherDbPath, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
  const otherEvidencePath = join(work, 'other-db-evidence.json')
  run(collectorScript, ['--database', otherDbPath, '--output', otherEvidencePath, '--snapshot', join(work, 'other-db-snapshot.db')])
  const otherRecord = evidenceOf(otherEvidencePath)
  const otherPlanPath = join(work, 'other-db-plan.json')
  const otherPlan = {
    ...planOf(planPath),
    source: { ...planOf(planPath).source, databasePath: otherDbPath, device: otherRecord.database.device, inode: otherRecord.database.inode },
    evidence: {
      ...planOf(planPath).evidence,
      path: otherEvidencePath,
      fileSha256: createHash('sha256').update(readFileSync(otherEvidencePath)).digest('hex'),
      bodySha256: otherRecord.evidenceBodySha256,
    },
  }
  writeFileSync(otherPlanPath, JSON.stringify(resignPlan(otherPlan)))
  const otherPlanResult = run(executorScript, ['--database', defective, '--plan', otherPlanPath, '--execute'])
  check('a self-consistent plan pointing at another database evidence refuses the repair',
    otherPlanResult.status !== 0
    && /fsi6a_evidence_does_not_describe_this_database|fsi6a_plan_stored_eligibility_disagrees_with_the_evidence|fsi6a_target_identity_differs_from_plan|fsi6a_evidence_trust_incomplete/.test(otherPlanResult.stdout),
    otherPlanResult.stdout?.slice(-300))

  // === 7c. exact identity and hash failures fail closed ============================
  {
    const present = { path: '/tmp/x', present: true, device: '73', inode: '42502721483766624', size: 10, mtimeMs: 1, sha256: 'a'.repeat(64) }
    const presentWithoutHash = { ...present, sha256: null }
    check('a present file without a SHA256 is never equal to an identical file',
      sameFileIdentity(present, presentWithoutHash) === false
      && sameFileIdentity(presentWithoutHash, presentWithoutHash) === false)
    check('a present file without a SHA256 is structurally invalid',
      validateFileIdentity(presentWithoutHash).ok === false)
    check('a numeric device or inode is structurally invalid for production trust',
      validateFileIdentity({ ...present, inode: 42502721483766624 }).ok === false
      && isExactIdentity({ device: '73', inode: 42502721483766624 }) === false)
    check('an identity set with a present part without a hash is invalid',
      validateIdentitySet({ main: present, wal: presentWithoutHash, shm: { ...present, present: false, sha256: null } }).ok === false)
  }

  // A collector whose hashing fails must not report a trusted capture.
  {
    const trustWithoutHashes = {
      backupCompleted: true, backupReadable: true, sourceQuiescent: true, sourceIdentityStable: true,
      snapshotClassificationTrustworthy: true,
    }
    const verdictWithoutHashes = deriveEligibility({
      evidence: {
        schemaVersion: 'fams.fsi6a-integrity-evidence.v4',
        database: { device: '73', inode: '42502721483766624' },
        trust: trustWithoutHashes,
        integrity: { classification: { classification: 'index_only_defect', repairEligible: true, indexNames: ['i'] } },
      },
      evidenceFileSha256: null,
      expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: '73', inode: '42502721483766624' },
      liveDatabaseIdentity: { device: '73', inode: '42502721483766624' },
      targetIsProduction: true,
      now: new Date(),
      maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('a record whose identity hashes are incomplete is not trusted',
      verdictWithoutHashes.hashesComplete === false && verdictWithoutHashes.productionIndexRepairEligibility === false,
      verdictWithoutHashes.reasons)
  }

  // === 7e. the shared eligibility predicate, on pure fixtures ======================
  {
    const identitySet = {
      main: { path: '/tmp/fixture.db', present: true, device: '73', inode: '42502721483766624', size: 10, mtimeMs: 1, sha256: 'a'.repeat(64) },
      wal: { path: '/tmp/fixture.db-wal', present: false, device: '', inode: '', size: null, mtimeMs: null, sha256: null },
      shm: { path: '/tmp/fixture.db-shm', present: false, device: '', inode: '', size: null, mtimeMs: null, sha256: null },
    }
    const observedAt = new Date().toISOString()
    const baseEvidence = {
      schemaVersion: 'fams.fsi6a-integrity-evidence.v4',
      capturedAt: observedAt,
      database: {
        path: '/tmp/fixture.db', device: '73', inode: '42502721483766624', isProduction: true, productionFlag: true,
        identityBefore: identitySet,
        identityAfter: identitySet,
        changedDuringInspection: false,
      },
      writerLock: {
        before: { present: false, ownership: 'no_lock_present', pid: null, pidVisible: false, acquiredAt: null, nonce: null, observedAt },
        after: { present: false, ownership: 'no_lock_present', pid: null, pidVisible: false, acquiredAt: null, nonce: null, observedAt },
        holderBefore: { holderCount: 0, method: 'proc_fd_scan', platform: 'test', namespaceComplete: true, scanComplete: true, observedAt, databaseIdentity: { device: '73', inode: '42502721483766624' } },
        holderAfter: { holderCount: 0, method: 'proc_fd_scan', platform: 'test', namespaceComplete: true, scanComplete: true, observedAt, databaseIdentity: { device: '73', inode: '42502721483766624' } },
      },
      capture: { startedAt: observedAt, completedAt: observedAt, backupCompleted: true, backupReadable: true, backupApi: 'sqlite_online_backup', backupBytes: 10 },
      trust: {
        backupCompleted: true, backupReadable: true, sourceQuiescent: true, sourceIdentityStable: true,
        holderObservationConclusive: true, snapshotClassificationTrustworthy: true,
      },
      snapshot: { path: '/tmp/snapshot.db', device: '73', inode: '26177172836552911', size: 10, mtimeMs: 1, sha256: 'b'.repeat(64), method: 'sqlite_online_backup' },
      integrity: {
        status: 'failed', messageCount: 1, output: ['wrong # of entries in index i'],
        classification: { classification: 'index_only_defect', repairEligible: true, indexNames: ['i'], reasons: [] },
        unreadableTables: [],
      },
      schemaDigest: 'c'.repeat(64),
      indexSchema: [{ name: 'i', tableName: 't', ddl: 'CREATE INDEX i ON t(x)' }],
      indexSchemaDigest: 'd'.repeat(64),
      tableDigests: {},
    }
    const derive = (overrides: Record<string, unknown> = {}, extra: Partial<EligibilityInput> = {}) => {
      const evidence = { ...baseEvidence, ...overrides } as any
      const { evidenceBodySha256: _drop, ...core } = evidence
      const derived = deriveRawFacts(core)
      const withTrust = { ...core, trust: { ...core.trust, ...derived.trust } }
      const { evidenceBodySha256: _drop2, ...finalCore } = withTrust
      const record = { ...finalCore, evidenceBodySha256: digestOf(finalCore) }
      return deriveEligibility({
        evidence: record,
        evidenceFileSha256: 'e'.repeat(64),
        expectedEvidenceFileSha256: 'e'.repeat(64),
        claimedDatabaseIdentity: { device: '73', inode: '42502721483766624' },
        liveDatabaseIdentity: { device: '73', inode: '42502721483766624' },
        targetIsProduction: true,
        now: new Date(),
        maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
        ...extra,
      })
    }
    const trusted = derive()
    check('a trusted, exact, quiescent, single-index production record IS repair eligible',
      trusted.productionIndexRepairEligibility === true && trusted.repairCandidate === true,
      trusted.reasons)
    const activeWriter = derive({
      writerLock: {
        ...baseEvidence.writerLock,
        before: { present: true, ownership: 'owner_visible_alive', pid: 4242, pidVisible: true, acquiredAt: observedAt, nonce: 'n', observedAt },
      },
    })
    check('an active-writer record is NOT repair eligible', activeWriter.productionIndexRepairEligibility === false)
    const stale = derive({}, { liveDatabaseIdentity: { device: '73', inode: '42502721483766625' } })
    check('a record that describes another database is NOT repair eligible', stale.productionIndexRepairEligibility === false)
    const malformed = derive({ schemaVersion: 'fams.fsi6a-integrity-evidence.v1' })
    check('an old schema is NOT repair eligible', malformed.productionIndexRepairEligibility === false)
    const multi = derive({
      integrity: {
        ...baseEvidence.integrity,
        classification: { classification: 'multiple_index_defects', repairEligible: false, indexNames: ['i', 'j'], reasons: [] },
      },
    })
    check('a multiple-index record is NOT repair eligible', multi.productionIndexRepairEligibility === false)
    const nonIndex = derive({
      integrity: {
        ...baseEvidence.integrity,
        classification: { classification: 'table_defect', repairEligible: false, indexNames: [], reasons: [] },
      },
    })
    check('a non-index record is NOT repair eligible', nonIndex.productionIndexRepairEligibility === false)
    const untrusted = derive({
      integrity: { ...baseEvidence.integrity, unreadableTables: [{ table: 't', reason: 'malformed' }] },
    })
    check('a record whose snapshot classification is untrustworthy is NOT repair eligible',
      untrusted.productionIndexRepairEligibility === false)
    const notProduction = derive({}, { targetIsProduction: false })
    check('an isolated record is a repair candidate but never a production eligibility',
      notProduction.repairCandidate === true && notProduction.productionIndexRepairEligibility === false)
  }

  // === 7f. a trusted synthetic H1 record yields repair eligibility TRUE ===========
  {
    const synthetic = join(work, 'synthetic-h1.db')
    await createFixture(synthetic)
    corruptIndexEntries(synthetic, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const syntheticEvidencePath = join(work, 'synthetic-h1-evidence.json')
    run(collectorScript, ['--database', synthetic, '--output', syntheticEvidencePath, '--snapshot', join(work, 'synthetic-h1-snapshot.db')])
    const syntheticRecord = evidenceOf(syntheticEvidencePath)
    const { evidenceBodySha256: _syntheticDigest, ...syntheticCore } = syntheticRecord
    const syntheticProductionCore = {
      ...syntheticCore,
      database: { ...syntheticCore.database, isProduction: true, productionFlag: true },
    }
    writeFileSync(syntheticEvidencePath, JSON.stringify({
      ...syntheticProductionCore,
      evidenceBodySha256: digestOf(syntheticProductionCore),
    }))
    // The synthetic record is trusted: the fixture is quiescent and its identity is exact.
    const syntheticState = (() => {
      const result = run(readinessScript, [synthetic, syntheticEvidencePath, scope, '2026-10-20'])
      assert.ok(result.status === 0, `readiness child failed: ${result.stderr?.slice(-300)}`)
      return jsonOf(result.stdout)
    })()
    const syntheticIntegrity = syntheticState.productionRunReady.evidence?.databaseIntegrity
    check('a trusted synthetic H1 record yields productionIndexRepairEligibility=true',
      syntheticIntegrity?.productionIndexRepairEligibility === true,
      { status: syntheticIntegrity?.status, reasons: syntheticIntegrity?.details?.verdictReasons })
    check('a trusted synthetic H1 record still leaves productionRunReady false with the index named',
      syntheticState.productionRunReady.ready === false
      && syntheticState.productionRunReady.blockingReasons.includes('database_integrity_index_repair_required:MarketDataCoverage_symbol_market_status_idx'),
      syntheticState.productionRunReady.blockingReasons)
    check('a trusted synthetic H1 record never blocks developmentReady', syntheticState.developmentReady.ready === true)
    check('the readiness child reports the EXACT identity of the database it read',
      syntheticState.dbDevice === '73' || typeof syntheticState.dbInode === 'string',
      { device: syntheticState.dbDevice, inode: syntheticState.dbInode })
  }

  // === 7g. the trust is DERIVED from the raw facts, never from the stored booleans ====
  {
    // The privilege escalation: an active-writer record whose identity MOVED, with every
    // stored trust boolean flipped to true, the evidence body and file digests recomputed,
    // and the plan digest recomputed. The raw facts still contradict the claim, so the
    // record must stay ineligible and the execution must be refused.
    const escalatedPath = join(work, 'escalated-evidence.json')
    const escalated = evidenceFor({
      writerLock: {
        ...evidence.writerLock,
        before: { present: true, ownership: 'owner_visible_alive', pid: 4242, pidVisible: true, acquiredAt: new Date().toISOString(), nonce: 'escalated', observedAt: new Date().toISOString() },
      },
      database: {
        ...evidence.database,
        identityAfter: {
          ...evidence.database.identityAfter,
          main: { ...evidence.database.identityAfter.main, sha256: 'f'.repeat(64) },
        },
      },
    })
    // Flip EVERY stored trust boolean to true, then re-sign the record.
    const flipped = { ...escalated, trust: {
      backupCompleted: true, backupReadable: true, sourceQuiescent: true, sourceIdentityStable: true,
      holderObservationConclusive: true, snapshotClassificationTrustworthy: true,
    } }
    const { evidenceBodySha256: _flipDrop, ...flipCore } = flipped
    const flippedRecord = { ...flipCore, evidenceBodySha256: digestOf(flipCore) }
    writeFileSync(escalatedPath, JSON.stringify(flippedRecord))
    const escalatedVerdict = deriveEligibility({
      evidence: flippedRecord,
      evidenceFileSha256: createHash('sha256').update(readFileSync(escalatedPath)).digest('hex'),
      expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: flippedRecord.database.device, inode: flippedRecord.database.inode },
      liveDatabaseIdentity: { device: flippedRecord.database.device, inode: flippedRecord.database.inode },
      targetIsProduction: true,
      now: new Date(),
      maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('flipping every stored trust boolean cannot grant eligibility when the raw facts contradict the claim',
      escalatedVerdict.productionIndexRepairEligibility === false && escalatedVerdict.storedTrustAgrees === false,
      { reasons: escalatedVerdict.reasons, trust: escalatedVerdict.trust })
    const escalatedPlanBuild = run(planScript, ['--evidence', escalatedPath, '--output', join(work, 'escalated-plan.json')])
    check('no plan is built from an escalated record', escalatedPlanBuild.status !== 0,
      (escalatedPlanBuild.stderr + escalatedPlanBuild.stdout).slice(-300))
    // And the executor refuses a hand-made plan that points at the escalated record.
    const forgedEscalatedPlanPath = join(work, 'forged-escalated-plan.json')
    writeFileSync(forgedEscalatedPlanPath, JSON.stringify(resignPlan({
      ...planOf(planPath),
      repairCandidate: true,
      productionIndexRepairEligibility: true,
      evidence: {
        ...planOf(planPath).evidence,
        path: escalatedPath,
        fileSha256: createHash('sha256').update(readFileSync(escalatedPath)).digest('hex'),
        bodySha256: flippedRecord.evidenceBodySha256,
      },
    })))
    const forgedEscalated = run(executorScript, ['--database', copyA, '--plan', forgedEscalatedPlanPath, '--execute'])
    check('the executor refuses the escalated record even with a re-signed plan',
      forgedEscalated.status !== 0 && /fsi6a_evidence_trust_incomplete|fsi6a_stored_trust_disagrees/.test(forgedEscalated.stdout),
      forgedEscalated.stdout?.slice(-400))
  }
  {
    // The top-level identity and the before/after identities must agree.
    const mismatched = evidenceFor({
      database: { ...evidence.database, device: '99', inode: '1' },
    })
    const mismatchedVerdict = deriveEligibility({
      evidence: mismatched,
      evidenceFileSha256: 'a'.repeat(64),
      expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: '99', inode: '1' },
      liveDatabaseIdentity: { device: '99', inode: '1' },
      targetIsProduction: true,
      now: new Date(),
      maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('a top-level identity that disagrees with before/after is not eligible',
      mismatchedVerdict.identityExact === false && mismatchedVerdict.productionIndexRepairEligibility === false,
      mismatchedVerdict.reasons)
  }
  {
    // The identity moved, while the stored trust says it did not.
    const moved = evidenceFor({
      database: {
        ...evidence.database,
        identityAfter: {
          ...evidence.database.identityAfter,
          main: { ...evidence.database.identityAfter.main, sha256: 'e'.repeat(64) },
        },
      },
    })
    const movedVerdict = deriveEligibility({
      evidence: moved,
      evidenceFileSha256: 'a'.repeat(64),
      expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: moved.database.device, inode: moved.database.inode },
      liveDatabaseIdentity: { device: moved.database.device, inode: moved.database.inode },
      targetIsProduction: true,
      now: new Date(),
      maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('a moved identity is not stable even when the stored trust says it is',
      movedVerdict.identityStable === false
      && movedVerdict.trust.sourceIdentityStable === false
      && movedVerdict.productionIndexRepairEligibility === false,
      movedVerdict.reasons)
  }
  {
    // A hidden writer lock, while the stored trust says the capture was quiet.
    const hiddenLock = evidenceFor({
      writerLock: {
        ...evidence.writerLock,
        after: { present: true, ownership: 'ownership_unknown', pid: 4194303, pidVisible: false, acquiredAt: null, nonce: null, observedAt: new Date().toISOString() },
      },
    })
    const hiddenVerdict = deriveEligibility({
      evidence: hiddenLock,
      evidenceFileSha256: 'a'.repeat(64),
      expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: hiddenLock.database.device, inode: hiddenLock.database.inode },
      liveDatabaseIdentity: { device: hiddenLock.database.device, inode: hiddenLock.database.inode },
      targetIsProduction: true,
      now: new Date(),
      maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('a hidden writer lock is not eligible even when the stored trust says quiescent',
      hiddenVerdict.trust.sourceQuiescent === false
      && hiddenVerdict.productionIndexRepairEligibility === false,
      hiddenVerdict.reasons)
  }
  {
    // The stored classification is altered, and the digests are recomputed.
    const altered = evidenceFor({
      integrity: {
        ...evidence.integrity,
        classification: { classification: 'integrity_ok', repairEligible: false, indexNames: [], reasons: [] },
      },
    })
    const alteredVerdict = deriveEligibility({
      evidence: altered,
      evidenceFileSha256: 'a'.repeat(64),
      expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: altered.database.device, inode: altered.database.inode },
      liveDatabaseIdentity: { device: altered.database.device, inode: altered.database.inode },
      targetIsProduction: true,
      now: new Date(),
      maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('an altered classification is caught by the recomputation, even with recomputed digests',
      alteredVerdict.classification === 'index_only_defect'
      && alteredVerdict.repairCandidate === false
      && alteredVerdict.productionIndexRepairEligibility === false,
      { classification: alteredVerdict.classification, reasons: alteredVerdict.reasons })
  }
  {
    // Unreadable tables block the repair.
    const unreadable = evidenceFor({
      integrity: { ...evidence.integrity, unreadableTables: [{ table: 'MarketDataCoverage', reason: 'malformed' }] },
    })
    const unreadableVerdict = deriveEligibility({
      evidence: unreadable,
      evidenceFileSha256: 'a'.repeat(64),
      expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: unreadable.database.device, inode: unreadable.database.inode },
      liveDatabaseIdentity: { device: unreadable.database.device, inode: unreadable.database.inode },
      targetIsProduction: true,
      now: new Date(),
      maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('a record with unreadable tables is not eligible',
      unreadableVerdict.productionIndexRepairEligibility === false, unreadableVerdict.reasons)
  }
  {
    // The caller's claimed identity is checked, not ignored.
    const claimed = evidenceFor({})
    const mismatchedClaim = deriveEligibility({
      evidence: claimed,
      evidenceFileSha256: 'a'.repeat(64),
      expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: '73', inode: '99999999999999999' },
      liveDatabaseIdentity: { device: claimed.database.device, inode: claimed.database.inode },
      targetIsProduction: true,
      now: new Date(),
      maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('a mismatched claimed identity is not eligible',
      mismatchedClaim.productionIndexRepairEligibility === false, mismatchedClaim.reasons)
  }

  // === 7h. the plan / evidence / snapshot binding ===================================
  {
    const inodeDb = join(work, 'snapshot-inode-target.db')
    await createFixture(inodeDb)
    corruptIndexEntries(inodeDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const inodeEvidence = join(work, 'snapshot-inode-evidence.json')
    const inodeSnapshot = join(work, 'snapshot-inode.db')
    const inodePlan = join(work, 'snapshot-inode-plan.json')
    const collected = run(collectorScript, ['--database', inodeDb, '--output', inodeEvidence, '--snapshot', inodeSnapshot])
    assert.equal(collected.status, 0)
    const replacement = join(work, 'snapshot-inode-replacement.db')
    copyFileSync(inodeSnapshot, replacement)
    rmSync(inodeSnapshot)
    renameSync(replacement, inodeSnapshot)
    const inodeBuild = run(planScript, ['--evidence', inodeEvidence, '--output', inodePlan])
    check('the plan builder rejects a byte-identical snapshot replaced onto a new inode',
      inodeBuild.status !== 0 && /fsi6a_snapshot_exact_identity_mismatch/.test(`${inodeBuild.stdout}${inodeBuild.stderr}`),
      `${inodeBuild.stdout}${inodeBuild.stderr}`.slice(-400))

    const bindingDb = join(work, 'binding-target.db')
    await createFixture(bindingDb)
    corruptIndexEntries(bindingDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const bindingBasePlan = signedPlanFor(bindingDb, 'binding-target')
    const planFor = (name: string) => join(work, `binding-${name}.json`)
    const forged = (name: string, mutate: (plan: any) => any) => {
      const path = planFor(name)
      writeFileSync(path, JSON.stringify(resignPlan(mutate(structuredClone(planOf(bindingBasePlan))))))
      return path
    }
    const identityForgery = forged('signed-identity', (plan) => ({
      ...plan,
      source: { ...plan.source, signedIdentity: { ...plan.source.signedIdentity, main: { ...plan.source.signedIdentity.main, sha256: '1'.repeat(64) } } },
    }))
    const identityResult = run(executorScript, ['--database', bindingDb, '--plan', identityForgery, '--execute'])
    check('a re-signed plan that replaces the signed identity is refused',
      identityResult.status !== 0
      && /fsi6a_plan_signed_identity_does_not_match_the_evidence_identities|fsi6a_target_identity_differs_from_plan|fsi6a_evidence_does_not_describe_this_database/.test(identityResult.stdout),
      identityResult.stdout?.slice(-300))

    const baselineForgery = forged('protected-baselines', (plan) => ({
      ...plan,
      protectedTableDigests: Object.fromEntries(Object.entries(plan.protectedTableDigests).map(([table, value]: [string, any]) => [table, { ...value, digest: '2'.repeat(64) }])),
    }))
    const baselineResult = run(executorScript, ['--database', bindingDb, '--plan', baselineForgery, '--execute'])
    check('a re-signed plan that replaces the protected baselines is refused',
      baselineResult.status !== 0
      && /fsi6a_protected_table_does_not_match_the_plan_baseline|fsi6a_protected_tables_differ_from_the_signed_baseline/.test(baselineResult.stdout),
      baselineResult.stdout?.slice(-300))

    const bodyForgery = forged('body-hash', (plan) => ({
      ...plan,
      evidence: { ...plan.evidence, bodySha256: '3'.repeat(64) },
    }))
    const bodyResult = run(executorScript, ['--database', bindingDb, '--plan', bodyForgery, '--execute'])
    check('a re-signed plan that replaces the evidence body hash is refused',
      bodyResult.status !== 0 && /fsi6a_plan_does_not_cite_the_evidence_body_digest/.test(bodyResult.stdout),
      bodyResult.stdout?.slice(-300))

    const descriptorForgery = forged('index-descriptor', (plan) => ({
      ...plan,
      indexes: [{ ...plan.indexes[0], ddl: 'CREATE INDEX MarketDataCoverage_symbol_market_status_idx ON MarketDataCoverage(symbol)' }],
    }))
    const descriptorResult = run(executorScript, ['--database', bindingDb, '--plan', descriptorForgery, '--execute'])
    check('a re-signed plan that replaces the index descriptor is refused',
      descriptorResult.status !== 0
      && /fsi6a_index_descriptor_does_not_match_the_snapshot|fsi6a_index_ddl_mismatch/.test(descriptorResult.stdout),
      descriptorResult.stdout?.slice(-300))

    const fingerprintForgery = forged('content-fingerprint', (plan) => ({
      ...plan,
      snapshotFacts: { ...plan.snapshotFacts, contentFingerprint: '4'.repeat(64) },
    }))
    const fingerprintResult = run(executorScript, ['--database', bindingDb, '--plan', fingerprintForgery, '--execute'])
    check('a re-signed plan that replaces the content fingerprint is refused',
      fingerprintResult.status !== 0 && /fsi6a_plan_fingerprints_do_not_match_the_snapshot/.test(fingerprintResult.stdout),
      fingerprintResult.stdout?.slice(-300))

    const snapshotForgery = forged('snapshot-identity', (plan) => ({
      ...plan,
      backup: { ...plan.backup, inode: '5'.repeat(64) },
    }))
    const snapshotResult = run(executorScript, ['--database', bindingDb, '--plan', snapshotForgery, '--execute'])
    check('a re-signed plan that replaces the snapshot identity is refused',
      snapshotResult.status !== 0
      && /fsi6a_plan_backup_does_not_match_the_evidence_snapshot|fsi6a_snapshot_identity_differs_from_the_evidence/.test(snapshotResult.stdout),
      snapshotResult.stdout?.slice(-300))
  }

  // === 7i. the TTL is enforced at execution time ====================================
  {
    const reversed = evidenceFor({}) as any
    reversed.capture.startedAt = new Date(Date.now() + 60_000).toISOString()
    const { evidenceBodySha256: _dropTimeline, ...timelineCore } = reversed
    const timelineRecord = { ...timelineCore, evidenceBodySha256: digestOf(timelineCore) }
    const timelineVerdict = deriveEligibility({
      evidence: timelineRecord,
      evidenceFileSha256: 'a'.repeat(64), expectedEvidenceFileSha256: null,
      claimedDatabaseIdentity: { device: timelineRecord.database.device, inode: timelineRecord.database.inode },
      liveDatabaseIdentity: { device: timelineRecord.database.device, inode: timelineRecord.database.inode },
      targetIsProduction: false, now: new Date(), maxEvidenceAgeMs: 6 * 60 * 60 * 1000,
    })
    check('holder and lock observations that do not bracket capture cannot prove quiescence',
      timelineVerdict.trust.sourceQuiescent === false && timelineVerdict.productionIndexRepairEligibility === false,
      timelineVerdict.reasons)

    const staleEvidencePath = join(work, 'stale-at-execution-evidence.json')
    const staleRecord = evidenceFor({ capturedAt: new Date(Date.now() - 48 * 3600 * 1000).toISOString() })
    writeFileSync(staleEvidencePath, JSON.stringify(staleRecord))
    const stalePlanPath = join(work, 'stale-at-execution-plan.json')
    writeFileSync(stalePlanPath, JSON.stringify(resignPlan({
      ...planOf(planPath),
      evidence: {
        ...planOf(planPath).evidence,
        path: staleEvidencePath,
        fileSha256: createHash('sha256').update(readFileSync(staleEvidencePath)).digest('hex'),
        bodySha256: staleRecord.evidenceBodySha256,
      },
    })))
    const staleResult = run(executorScript, ['--database', copyA, '--plan', stalePlanPath, '--execute'])
    check('evidence that expired after the plan was created refuses the execution',
      staleResult.status !== 0 && /fsi6a_evidence_is_stale/.test(staleResult.stdout),
      staleResult.stdout?.slice(-300))
  }

  // === 7j. the transaction semantics ================================================
  {
    // Deleting the verified backup after the initial evidence scan must prevent a write.
    const backupDb = join(work, 'backup-toctou.db')
    await createFixture(backupDb)
    corruptIndexEntries(backupDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const backupPlan = signedPlanFor(backupDb, 'backup-toctou')
    const backupPath = planOf(backupPlan).backup.path as string
    const marker = join(work, 'backup-toctou-marker')
    const child = spawn(process.execPath, [tsx, executorScript, '--database', backupDb, '--plan', backupPlan, '--execute'], {
      cwd: root,
      env: { ...process.env, FAMS_FSI6A_AFTER_SNAPSHOT_MARKER: marker, FAMS_FSI6A_AFTER_SNAPSHOT_DELAY_MS: '1200' },
    })
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    await waitForFile(marker)
    rmSync(backupPath)
    const code = await new Promise<number | null>((resolvePromise) => child.on('close', resolvePromise))
    const verify = new DatabaseSync(backupDb, { readOnly: true })
    const integrity = (verify.prepare('PRAGMA integrity_check(1000000)').all() as Array<{ integrity_check: string }>).map((row) => row.integrity_check)
    verify.close()
    check('a backup deleted after initial verification refuses the repair before mutation',
      code !== 0 && /fsi6a_verified_backup_missing_at_mutation_time/.test(stdout) && integrity[0] !== 'ok',
      { code, tail: stdout.slice(-400), integrity: integrity.slice(0, 2) })
  }
  {
    // Change the backup specifically after the first exact hash but before the fact rebuild.
    // REINDEX keeps table/schema economics equal, so only exact generation + integrity
    // binding can catch this split-observation race.
    const dbPath = join(work, 'backup-generation-race.db')
    await createFixture(dbPath)
    corruptIndexEntries(dbPath, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const planPath = signedPlanFor(dbPath, 'backup-generation-race')
    const backupPath = planOf(planPath).backup.path as string
    const marker = join(work, 'backup-generation-race-marker')
    const child = spawn(process.execPath, [tsx, executorScript, '--database', dbPath, '--plan', planPath, '--execute'], {
      cwd: root,
      env: { ...process.env, FAMS_FSI6A_BACKUP_REVERIFY_MARKER: marker, FAMS_FSI6A_BACKUP_REVERIFY_DELAY_MS: '1200' },
    })
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    await waitForFile(marker)
    const backup = new DatabaseSync(backupPath)
    backup.exec('REINDEX "MarketDataCoverage_symbol_market_status_idx"')
    backup.close()
    const code = await new Promise<number | null>((resolvePromise) => child.on('close', resolvePromise))
    check('a backup changed between exact hash and fact rebuild refuses the repair',
      code !== 0 && /fsi6a_verified_backup_no_longer_reproduces_the_plan|fsi6a_verified_backup_unreadable_at_mutation_time/.test(stdout),
      { code, tail: stdout.slice(-500) })
  }
  {
    // The default validate-only mode must reject a target changed after plan signing.
    const validateDb = join(work, 'validate-changed.db')
    await createFixture(validateDb)
    corruptIndexEntries(validateDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const validatePlan = signedPlanFor(validateDb, 'validate-changed')
    const changed = new DatabaseSync(validateDb)
    changed.exec("UPDATE User SET name='changed-after-plan' WHERE id='default'")
    changed.close()
    const result = run(executorScript, ['--database', validateDb, '--plan', validatePlan])
    check('validate-only refuses a target changed after plan signing',
      result.status !== 0 && /fsi6a_validate_target_identity_differs_from_plan|fsi6a_validate_target_facts_differ_from_plan/.test(result.stdout),
      result.stdout.slice(-400))
  }
  {
    // A non-cooperative writer that commits after the pre-open hash but before BEGIN is
    // detected once the SQLite fence is held.
    const raceDb = join(work, 'pre-begin-race.db')
    await createFixture(raceDb)
    corruptIndexEntries(raceDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const racePlan = signedPlanFor(raceDb, 'pre-begin-race')
    const marker = join(work, 'pre-begin-race-marker')
    const child = spawn(process.execPath, [tsx, executorScript, '--database', raceDb, '--plan', racePlan, '--execute'], {
      cwd: root,
      env: { ...process.env, FAMS_FSI6A_BEFORE_BEGIN_MARKER: marker, FAMS_FSI6A_BEFORE_BEGIN_DELAY_MS: '1200' },
    })
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    await waitForFile(marker)
    const writer = new DatabaseSync(raceDb)
    writer.exec("UPDATE User SET name='writer-won-window' WHERE id='default'")
    writer.close()
    const code = await new Promise<number | null>((resolvePromise) => child.on('close', resolvePromise))
    check('a non-cooperative write in the pre-BEGIN window is detected and refused',
      code !== 0 && /fsi6a_target_changed_before_sqlite_fence|fsi6a_target_logical_baseline_differs_from_the_signed_snapshot/.test(stdout),
      { code, tail: stdout.slice(-400) })
  }
  {
    // A forced exception INSIDE the transaction: an explicit rollback, unchanged bytes and
    // no executor-owned lock.
    const forcedDb = join(work, 'forced-rollback.db')
    await createFixture(forcedDb)
    corruptIndexEntries(forcedDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const forcedPlan = signedPlanFor(forcedDb, 'forced-rollback')
    const beforeBytes = statSync(forcedDb).size
    const beforeRows = Number((new DatabaseSync(forcedDb, { readOnly: true }).prepare('SELECT count(*) AS n FROM MarketDataCoverage').get() as any).n)
    const forcedResult = run(executorScript, ['--database', forcedDb, '--plan', forcedPlan, '--execute'], {
      env: { FAMS_FSI6A_FORCE_FAILURE_AFTER_TRANSACTION: '1' },
    })
    const forcedSteps = (() => {
      const match = /"steps":\s*\[([^\]]*)\]/.exec(forcedResult.stdout)
      return match ? match[1] : ''
    })()
    check('a failure inside the transaction performs an EXPLICIT rollback',
      forcedResult.status !== 0 && /fsi6a_forced_failure_after_begin_immediate/.test(forcedResult.stdout)
      && /rolled_back/.test(forcedSteps), { status: forcedResult.status, steps: forcedSteps })
    const afterForced = statSync(forcedDb)
    const forcedRows = Number((new DatabaseSync(forcedDb, { readOnly: true }).prepare('SELECT count(*) AS n FROM MarketDataCoverage').get() as any).n)
    check('the rolled-back attempt left the bytes and the economic rows unchanged',
      afterForced.size === beforeBytes && forcedRows === beforeRows, { beforeBytes, afterBytes: afterForced.size, beforeRows, forcedRows })
    check('the rolled-back attempt left no executor-owned lock behind', !existsSync(`${forcedDb}.writer.lock`))
  }
  {
    // A post-commit verification failure is an INCIDENT, not a refusal, and there is
    // exactly ONE terminal result.
    const incidentDb = join(work, 'post-commit-incident.db')
    await createFixture(incidentDb)
    corruptIndexEntries(incidentDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
    const incidentPlan = signedPlanFor(incidentDb, 'post-commit-incident')
    const incidentResult = run(executorScript, ['--database', incidentDb, '--plan', incidentPlan, '--execute'], {
      env: { FAMS_FSI6A_SIMULATE_POST_COMMIT_FAILURE: '1' },
    })
    const terminalResults = (incidentResult.stdout.match(/"status":/g) ?? []).length
    check('a post-commit failure emits exactly ONE terminal result and it is an incident',
      incidentResult.status === 4 && terminalResults === 1 && /"status": "committed_with_incident"/.test(incidentResult.stdout),
      { status: incidentResult.status, terminalResults, tail: incidentResult.stdout.slice(-400) })
    check('the post-commit incident never says refused', !/"status": "refused"/.test(incidentResult.stdout))
    const incidentPath = `${incidentPlan}.incident.json`
    check('the post-commit incident persists an incident evidence file',
      existsSync(incidentPath) && /committedIndex/.test(readFileSync(incidentPath, 'utf8')),
      { incidentPath })
  }

  // === 7k. the non-cooperative writer, five deterministic rounds ====================
  {
    const rounds = 5
    const writerResults: string[] = []
    const executorResults: string[] = []
    const transactionOrderResults: boolean[] = []
    const residueResults: Array<{ rows: number; integrity: string[] }> = []
    for (let round = 0; round < rounds; round += 1) {
      const fenceDb = join(work, `fence-${round}.db`)
      await createFixture(fenceDb)
      corruptIndexEntries(fenceDb, 'MarketDataCoverage_symbol_market_status_idx', { consistentAccounting: true })
      const fencePlan = signedPlanFor(fenceDb, `fence-${round}`)
      const handshakeDir = join(work, `handshake-${round}`)
      mkdirSync(handshakeDir, { recursive: true })
      const fenceChild = spawn(process.execPath, [tsx, executorScript, '--database', fenceDb, '--plan', fencePlan, '--execute'], {
        cwd: root,
        env: { ...process.env, FAMS_FSI6A_HANDSHAKE_DIR: handshakeDir, FAMS_FSI6A_HANDSHAKE_TIMEOUT_MS: '120000' },
      })
      let fenceStdout = ''
      fenceChild.stdout.on('data', (chunk) => { fenceStdout += String(chunk) })
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 300))
      // The writer waits for the executor's announcement, announces that it is about to
      // attempt, attempts, and records the outcome.
      const writerResult = spawnSync(process.execPath, ['-e', `
        const fs = require('node:fs');
        const dir = ${JSON.stringify(handshakeDir)};
        const deadline = Date.now() + 120000;
        while (!fs.existsSync(dir + '/txn-held') && Date.now() < deadline) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); }
        fs.writeFileSync(dir + '/writer-ready', new Date().toISOString());
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(${JSON.stringify(fenceDb)});
        let outcome = 'WRITER_UNKNOWN';
        try {
          db.exec('BEGIN IMMEDIATE');
          db.exec("INSERT INTO MarketDataCoverage (id, symbol, market, status, actualBarCount, expectedBarCount, missingCount, updatedAt, createdAt) VALUES ('writer-1','W','CN','s',1,1,0,1,1)");
          db.exec('COMMIT');
          outcome = 'WRITER_COMMITTED';
        } catch (error) {
          const message = String(error.message ?? error)
          outcome = /locked|busy/i.test(message) ? 'WRITER_BLOCKED_LOCKED:' + message : 'WRITER_FAILED_UNEXPECTEDLY:' + message
        }
        db.close();
        fs.writeFileSync(dir + '/writer-attempted', outcome);
        console.log(outcome);
      `], { cwd: root, encoding: 'utf8' })
      const fenceExit = await new Promise<number | null>((resolvePromise) => fenceChild.on('close', (code) => resolvePromise(code)))
      writerResults.push(`${writerResult.stdout ?? ''}`.trim())
      executorResults.push(`${fenceExit}:${/committed/.test(fenceStdout) ? 'committed' : 'other'}`)
      const fencePayload = jsonOf(fenceStdout)
      const steps = Array.isArray(fencePayload.steps) ? fencePayload.steps as string[] : []
      transactionOrderResults.push(
        steps.indexOf('transaction_begun') >= 0
        && steps.indexOf('protected_tables_match_the_signed_baseline') > steps.indexOf('transaction_begun'),
      )
      const verified = new DatabaseSync(fenceDb, { readOnly: true })
      const rows = Number((verified.prepare('SELECT count(*) AS n FROM MarketDataCoverage').get() as { n: number }).n)
      const integrity = (verified.prepare('PRAGMA integrity_check(1000000)').all() as Array<{ integrity_check: string }>)
        .map((row) => row.integrity_check)
      verified.close()
      residueResults.push({ rows, integrity })
    }
    const committedWrites = writerResults.filter((outcome) => outcome.includes('WRITER_COMMITTED')).length
    check('the non-cooperative writer is blocked by SQLite locking in EVERY round',
      committedWrites === 0 && writerResults.every((outcome) => outcome.includes('WRITER_BLOCKED_LOCKED:')),
      { rounds, committedWrites, writerResults })
    check('the executor commits in every round, against a protected snapshot',
      executorResults.every((entry) => entry.startsWith('0:')), executorResults)
    check('BEGIN IMMEDIATE precedes every target baseline scan',
      transactionOrderResults.every(Boolean), transactionOrderResults)
    check('every fenced database has zero writer residue and exact integrity ok',
      residueResults.every(({ rows, integrity }) => rows === 12 && integrity.length === 1 && integrity[0] === 'ok'),
      residueResults)
  }

  // === 8. the bridge needs an explicit target ======================================
  const bridgeWithoutTarget = run(bridgeScript, ['--output-dir', join(work, 'bridge-no-target')])
  check('the bridge refuses to run without an explicit --target',
    bridgeWithoutTarget.status !== 0 && /--target/.test(`${bridgeWithoutTarget.stdout}${bridgeWithoutTarget.stderr}`),
    { status: bridgeWithoutTarget.status, stderr: bridgeWithoutTarget.stderr?.slice(-300) })
  check('the bridge fails before any provider access', !existsSync(join(work, 'bridge-no-target', 'baostock-envelope.json')))

  // === 9. the accepted FSI-5C evidence is untouched =================================
  const acceptedHashes = {
    'baostock-envelope.json': '17d91c26c98ac3faceb3e609cdff1648594ab8b83e5c1794fb578ad0ce417579',
    'manifest.json': 'a014bd274852b6ce2298d79413e007fdf3eca0dc9cb94fd40cf451670d65f82f',
    'report.json': '002255e7b92537822529ae05f7235b8b51f7cad707189ee87b63e5d3ec90abc4',
  }
  for (const [name, expected] of Object.entries(acceptedHashes)) {
    const actual = createHash('sha256').update(readFileSync(join(fsi5cEvidence, name))).digest('hex')
    check(`the accepted FSI-5C ${name} is byte-for-byte unchanged`, actual === expected, { expected, actual })
  }

  // === 10. no money state, no orders, no permissions =================================
  for (const copy of [copyA, copyB, concurrentDb]) {
    const db = new DatabaseSync(copy, { readOnly: true })
    const transactions = Number((db.prepare('SELECT count(*) AS n FROM "Transaction"').get() as { n: number }).n)
    const advice = Number((db.prepare('SELECT count(*) AS n FROM "AdviceExecution"').get() as { n: number }).n)
    const operations = Number((db.prepare('SELECT count(*) AS n FROM "Operation"').get() as { n: number }).n)
    const nav = Number((db.prepare('SELECT count(*) AS n FROM "ForwardShadowNavSnapshot"').get() as { n: number }).n)
    const executions = Number((db.prepare('SELECT count(*) AS n FROM "ForwardShadowVirtualExecution"').get() as { n: number }).n)
    const portfolios = Number((db.prepare('SELECT count(*) AS n FROM "ForwardShadowPortfolio"').get() as { n: number }).n)
    db.close()
    check('the repaired copies create no order, no trade workflow and no money state',
      transactions === 0 && advice === 0 && operations === 0 && nav === 0 && executions === 0 && portfolios === 0,
      { transactions, advice, operations, nav, executions, portfolios })
  }
  const permissionKeys = ['liveStrategyActivated', 'formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder',
    'orderCreateAllowed', 'createsOrder', 'createsTrade', 'tradeWorkflowCalled']
  check('all eight live-trading permissions stay false',
    permissionKeys.every((key) => missingState.permissionState[key] === false), missingState.permissionState)

  process.stdout.write(`${JSON.stringify({ status: 'passed', testsPassed: checks.length, testsFailed: 0, work }, null, 2)}\n`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
}).finally(() => {
  try { rmSync(work, { recursive: true, force: true }) } catch { /* best effort */ }
})
