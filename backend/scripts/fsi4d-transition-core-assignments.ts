/** Audited, exact-row transition of the three user-authorized core holdings to C4. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = resolve(BACKEND, '..')
const database = realpathSync(join(BACKEND, 'prisma/dev.db'))
const lock = JSON.parse(readFileSync(join(BACKEND, 'config/asset-strategies/c4-signal-backfill-lock.json'), 'utf8')) as any
const expected = lock.authorizedAssignmentTransition as Array<{ id: string; positionId: string; symbol: string; fromStrategyFamily: string }>
const TARGET = 'a_share_industry_leader_c4_shadow'
const APPROVAL = 'APPLY_AUTHORIZED_CORE_ASSIGNMENTS_TO_C4'
const apply = process.argv.includes('--apply')
const approvalIndex = process.argv.indexOf('--approval')
const approval = approvalIndex >= 0 ? process.argv[approvalIndex + 1] : undefined
if (apply && approval !== APPROVAL) throw new Error('exact assignment-transition approval token required')

const prisma = new PrismaClient({ datasources: { db: { url: `file:${database}?connection_limit=1` } } })
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
try {
  const before = await prisma.positionStrategyAssignment.findMany({
    where: { id: { in: expected.map((row) => row.id) } },
    include: { position: { include: { asset: true } } },
    orderBy: { id: 'asc' },
  })
  assert.equal(before.length, expected.length, 'one or more authorized legacy rows are missing')
  for (const target of expected) {
    const row = before.find((entry) => entry.id === target.id)
    assert.ok(row, `${target.symbol}: authorized row missing`)
    assert.equal(row.positionId, target.positionId, `${target.symbol}: position identity drifted`)
    assert.equal(row.position.asset.symbol, target.symbol, `${target.symbol}: asset identity drifted`)
    assert.equal(row.strategyFamily, target.fromStrategyFamily, `${target.symbol}: source strategy drifted`)
    assert.equal(row.status, 'confirmed', `${target.symbol}: source assignment is no longer confirmed`)
  }

  if (!apply) {
    console.log(JSON.stringify({ status: 'verified_preview', database, beforeHash: sha(before), rows: expected, targetStrategyFamily: TARGET }, null, 2))
    process.exit(0)
  }

  const changedAt = new Date()
  await prisma.$transaction(async (tx) => {
    for (const target of expected) {
      const prior = before.find((entry) => entry.id === target.id)!
      const priorReasons = (() => { try { return JSON.parse(prior.reasonsJson) } catch { return [] } })()
      const result = await tx.positionStrategyAssignment.updateMany({
        where: { id: target.id, positionId: target.positionId, strategyFamily: target.fromStrategyFamily, status: 'confirmed' },
        data: {
          strategyFamily: TARGET,
          source: 'user_confirmation',
          confirmedAt: changedAt,
          confirmedBy: 'user_authorized_via_codex_2026-10-19',
          reasonsJson: JSON.stringify([
            ...Array.isArray(priorReasons) ? priorReasons : [],
            { type: 'authorized_strategy_transition', from: target.fromStrategyFamily, to: TARGET, authorizedAt: changedAt.toISOString() },
          ]),
        },
      })
      if (result.count !== 1) throw new Error(`${target.symbol}: compare-and-set transition failed`)
    }
  }, { maxWait: 30_000, timeout: 120_000 })

  const after = await prisma.positionStrategyAssignment.findMany({
    where: { id: { in: expected.map((row) => row.id) } },
    include: { position: { include: { asset: true } } },
    orderBy: { id: 'asc' },
  })
  assert.ok(after.every((row) => row.strategyFamily === TARGET && row.status === 'confirmed'), 'post-transition verification failed')

  const auditDir = join(REPO, '.equity-agent-staging/research-orchestrator-2026-10-14/production-audits')
  mkdirSync(auditDir, { recursive: true })
  const auditPath = join(auditDir, 'fsi4d-core-assignment-transition-20261019.json')
  const building = `${auditPath}.building`
  const audit = {
    schema: 'fams.fsi4d-assignment-transition-audit.v1',
    authorizedAt: changedAt.toISOString(), database,
    beforeHash: sha(before), afterHash: sha(after), targetStrategyFamily: TARGET,
    before, after,
  }
  writeFileSync(building, `${JSON.stringify(audit, null, 2)}\n`)
  renameSync(building, auditPath)
  console.log(JSON.stringify({ status: 'applied', changedCount: after.length, auditPath, beforeHash: audit.beforeHash, afterHash: audit.afterHash }, null, 2))
} finally {
  await prisma.$disconnect()
}
