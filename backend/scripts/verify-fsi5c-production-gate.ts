import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { acquireSqliteWriterLock } from '../src/db/sqliteWriterLock.js'

const root = resolve(import.meta.dirname, '..')
const tsx = join(root, 'node_modules/tsx/dist/cli.mjs')
const applyScript = join(root, 'scripts/fsi5c-apply-qfq-bridge.ts')
const planScript = join(root, 'scripts/verify-fsi5c-qfq-bridge.ts')
const evidence = join(root, 'prisma/backups/fsi5c-evidence')
const production = join(root, 'prisma/dev.db')
const manifestPath = join(evidence, 'manifest.json')
const reportPath = join(evidence, 'report.json')
const envelopePath = join(evidence, 'baostock-envelope.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as any[]
const report = JSON.parse(readFileSync(reportPath, 'utf8')) as any
const work = mkdtempSync(join(tmpdir(), 'fsi5c-production-gate-'))
let passed = 0
const check = (name: string, condition: unknown) => {
  assert.ok(condition, name)
  passed += 1
  process.stdout.write(`ok ${passed} - ${name}\n`)
}
const args = (database: string, extra: string[] = []) => [
  tsx, applyScript,
  '--database', database,
  '--manifest', manifestPath,
  '--report', reportPath,
  '--provider-envelope', envelopePath,
  ...extra,
]
const run = (database: string, extra: string[] = []) => spawnSync(process.execPath, args(database, extra), {
  cwd: root,
  encoding: 'utf8',
})
const json = (stdout: string) => JSON.parse(stdout.trim())

const productionDb = new DatabaseSync(production, { readOnly: true })
const targetDigest = () => createHash('sha256').update(JSON.stringify(productionDb.prepare(`
  SELECT symbol, tradeDate, openPrice, highPrice, lowPrice, closePrice, volume, dataVersion
  FROM MarketBarCanonical
  WHERE market = 'CN' AND adjustType = 'qfq' AND dataVersion = ? AND tradeDate = ?
  ORDER BY symbol
`).all(report.signalVersion, new Date(`${report.targetDate}T00:00:00.000Z`).getTime()))).digest('hex')
const beforeDigest = targetDigest()
const productionValidation = run(production, ['--production', '--validate-only'])
check('production validate-only succeeds', productionValidation.status === 0)
const validation = json(productionValidation.stdout)
check('production evidence is ready with no drift', validation.status === 'ready_to_apply' && validation.drift.length === 0)
check('all 100 symbols are accounted for', validation.missing + validation.matching === report.expectedSymbols)
check('validate-only changes no target qfq row', targetDigest() === beforeDigest)
productionDb.close()

const createFixture = (path: string) => {
  const db = new DatabaseSync(path)
  db.exec(`
    CREATE TABLE MarketBarCanonical (
      id TEXT PRIMARY KEY, symbol TEXT NOT NULL, market TEXT NOT NULL, timeframe TEXT NOT NULL,
      tradeDate INTEGER NOT NULL, adjustType TEXT NOT NULL, openPrice REAL NOT NULL,
      highPrice REAL NOT NULL, lowPrice REAL NOT NULL, closePrice REAL NOT NULL, volume REAL NOT NULL,
      primaryProvider TEXT NOT NULL, sourceRefsJson TEXT NOT NULL, consensusScore REAL NOT NULL,
      confidence REAL NOT NULL, validationStatus TEXT NOT NULL, dataVersion TEXT NOT NULL,
      qualityFlagsJson TEXT NOT NULL, updatedAt INTEGER NOT NULL, createdAt INTEGER NOT NULL,
      UNIQUE(symbol, market, timeframe, tradeDate, adjustType, dataVersion)
    );
  `)
  const source = new DatabaseSync(production, { readOnly: true })
  for (const reused of report.reusedRows) {
    const columns = [
      'id', 'symbol', 'market', 'timeframe', 'tradeDate', 'adjustType', 'openPrice', 'highPrice', 'lowPrice',
      'closePrice', 'volume', 'primaryProvider', 'sourceRefsJson', 'consensusScore', 'confidence',
      'validationStatus', 'dataVersion', 'qualityFlagsJson', 'updatedAt', 'createdAt',
    ]
    const row = source.prepare(`SELECT ${columns.join(',')} FROM MarketBarCanonical WHERE symbol = ? AND market = 'CN' AND tradeDate = ? AND adjustType = 'qfq' AND dataVersion = ?`)
      .get(reused.symbol, new Date(`${reused.tradeDate}T00:00:00.000Z`).getTime(), report.signalVersion) as any
    db.prepare(`INSERT INTO MarketBarCanonical (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map((column) => row[column]))
  }
  source.close()
  db.close()
}

const candidate = join(work, 'candidate.db')
createFixture(candidate)
const first = run(candidate)
check('isolated first apply inserts exactly the missing rows', first.status === 0 && json(first.stdout).inserted === manifest.length)
const second = run(candidate)
const secondResult = json(second.stdout)
check('isolated second apply is idempotent', second.status === 0 && secondResult.status === 'already_applied' && secondResult.reused === report.expectedSymbols)

const drift = join(work, 'drift.db')
createFixture(drift)
const driftDb = new DatabaseSync(drift)
const last = manifest.at(-1)
driftDb.prepare(`
  INSERT INTO MarketBarCanonical VALUES (?, ?, 'CN', '1d', ?, 'qfq', ?, ?, ?, ?, ?, 'test', '[]', 1, 1, 'valid', ?, '[]', ?, ?)
`).run('drift', last.row.symbol, new Date(`${last.row.tradeDate}T00:00:00.000Z`).getTime(), last.row.open + 1, last.row.high + 1, last.row.low + 1, last.row.close + 1, last.row.volume, report.signalVersion, Date.now(), Date.now())
const driftBefore = Number(driftDb.prepare('SELECT count(*) AS n FROM MarketBarCanonical').get().n)
driftDb.close()
const rejectedDrift = run(drift)
const driftAfterDb = new DatabaseSync(drift, { readOnly: true })
const driftAfter = Number(driftAfterDb.prepare('SELECT count(*) AS n FROM MarketBarCanonical').get().n)
driftAfterDb.close()
check('existing row drift rejects and rolls back the whole manifest', rejectedDrift.status !== 0 && driftAfter === driftBefore)

const tamperedManifest = join(work, 'tampered-manifest.json')
const tamperedReport = join(work, 'tampered-report.json')
const altered = structuredClone(manifest)
altered[0].row.close += 1
writeFileSync(tamperedManifest, JSON.stringify(altered))
const alteredReport = structuredClone(report)
alteredReport.manifestAggregateSha256 = createHash('sha256').update(JSON.stringify(altered)).digest('hex')
writeFileSync(tamperedReport, JSON.stringify(alteredReport))
const tampered = spawnSync(process.execPath, [tsx, applyScript, '--database', candidate, '--manifest', tamperedManifest, '--report', tamperedReport, '--provider-envelope', envelopePath], { cwd: root, encoding: 'utf8' })
check('row tampering is rejected even when report aggregate is also changed', tampered.status !== 0)

const fakeReplayReport = join(work, 'fake-replay-report.json')
const fakeReplay = structuredClone(report)
fakeReplay.productionEquivalentReplay.candidate.recomputedDecisionInputHash = '0'.repeat(64)
writeFileSync(fakeReplayReport, JSON.stringify(fakeReplay))
const fakeReplayResult = spawnSync(process.execPath, [tsx, applyScript, '--database', candidate, '--manifest', manifestPath, '--report', fakeReplayReport, '--provider-envelope', envelopePath], { cwd: root, encoding: 'utf8' })
check('replay whose stored and recomputed identities differ is rejected', fakeReplayResult.status !== 0)

const mismatchedContinuityManifest = join(work, 'mismatched-continuity-manifest.json')
const mismatchedContinuityReport = join(work, 'mismatched-continuity-report.json')
const mismatchedContinuity = structuredClone(manifest)
const adjustment = mismatchedContinuity.find((item: any) => item.sourceEvidence.method.startsWith('adjustment_event_'))
adjustment.sourceEvidence.continuity.model = adjustment.sourceEvidence.continuity.model === 'identity' ? 'additive' : 'identity'
writeFileSync(mismatchedContinuityManifest, JSON.stringify(mismatchedContinuity))
const mismatchedReport = structuredClone(report)
mismatchedReport.manifestAggregateSha256 = createHash('sha256').update(JSON.stringify(mismatchedContinuity)).digest('hex')
writeFileSync(mismatchedContinuityReport, JSON.stringify(mismatchedReport))
const mismatchedContinuityResult = spawnSync(process.execPath, [tsx, applyScript, '--database', candidate, '--manifest', mismatchedContinuityManifest, '--report', mismatchedContinuityReport, '--provider-envelope', envelopePath], { cwd: root, encoding: 'utf8' })
check('adjustment method and continuity model mismatch is rejected', mismatchedContinuityResult.status !== 0)

const tamperedEnvelope = join(work, 'tampered-envelope.json')
cpSync(envelopePath, tamperedEnvelope)
const envelope = JSON.parse(readFileSync(tamperedEnvelope, 'utf8'))
envelope.symbols[manifest[0].row.symbol].qfq[0].close += 0.01
writeFileSync(tamperedEnvelope, JSON.stringify(envelope))
const tamperedEnvelopeResult = spawnSync(process.execPath, [tsx, applyScript, '--database', candidate, '--manifest', manifestPath, '--report', reportPath, '--provider-envelope', tamperedEnvelope], { cwd: root, encoding: 'utf8' })
check('provider envelope tampering is rejected', tamperedEnvelopeResult.status !== 0)

const deterministicA = join(work, 'deterministic-a')
const deterministicB = join(work, 'deterministic-b')
const generate = (output: string) => spawnSync(process.execPath, [
  tsx, planScript, '--target=2026-10-20', `--provider-envelope=${envelopePath}`, `--output-dir=${output}`,
], { cwd: root, encoding: 'utf8' })
const generatedA = generate(deterministicA)
const generatedB = generate(deterministicB)
check('same provider envelope can be regenerated twice', generatedA.status === 0 && generatedB.status === 0)
check('same provider envelope produces byte-identical manifests', readFileSync(join(deterministicA, 'manifest.json')).equals(readFileSync(join(deterministicB, 'manifest.json'))))

check('production flag cannot point at an isolated database', run(candidate, ['--production']).status !== 0)
check('production database requires an explicit production flag', run(production, ['--validate-only']).status !== 0)

const locked = join(work, 'locked.db')
createFixture(locked)
const lock = await acquireSqliteWriterLock(locked)
const lockedResult = run(locked)
await lock.release()
check('a live writer lock blocks apply', lockedResult.status !== 0)

const concurrent = join(work, 'concurrent.db')
createFixture(concurrent)
const launch = () => new Promise<{ code: number | null; stdout: string }>((resolvePromise) => {
  const child = spawn(process.execPath, args(concurrent), { cwd: root })
  let stdout = ''
  child.stdout.on('data', (chunk) => { stdout += String(chunk) })
  child.on('close', (code) => resolvePromise({ code, stdout }))
})
const concurrentResults = await Promise.all([launch(), launch()])
const successfulReports = concurrentResults.filter((result) => result.code === 0).map((result) => json(result.stdout))
check('two concurrent applies have exactly one manifest writer', successfulReports.filter((result) => result.status === 'applied').length === 1)
check('the other concurrent apply either observes completion or fails closed on the lock',
  successfulReports.some((result) => result.status === 'already_applied') || concurrentResults.some((result) => result.code !== 0))
const concurrentDb = new DatabaseSync(concurrent, { readOnly: true })
const concurrentCount = Number(concurrentDb.prepare('SELECT count(*) AS n FROM MarketBarCanonical').get().n)
concurrentDb.close()
check('concurrent apply produces exactly one 100-symbol target set', concurrentCount === report.expectedSymbols)

process.stdout.write(`${JSON.stringify({ status: 'passed', testsPassed: passed, testsFailed: 0, work }, null, 2)}\n`)
