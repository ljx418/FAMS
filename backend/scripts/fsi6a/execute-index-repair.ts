/**
 * FSI-6A Codex final: the safe single-index repair executor.
 *
 * Default behaviour is VALIDATE-ONLY. Nothing is written unless `--execute` is given, and
 * `--execute` on production additionally requires the exact production database (compared
 * by EXACT device/inode), the explicit `--production` flag, an explicit plan, a verified
 * backup, and NO live writer.
 *
 * Three properties shape this file:
 *
 *   1. NO STORED FIELD IS AUTHORITY. The plan's eligibility booleans, trust block,
 *      classification, baselines and fingerprints are compared against facts REBUILT from
 *      the referenced snapshot and from the evidence record. A coordinated re-sign that
 *      changes the plan AND the evidence together still fails, because the facts are
 *      recomputed from the snapshot, which the plan cannot rewrite.
 *
 *   2. THE WRITE FENCE COMES FIRST. The application writer lock is advisory, and a
 *      non-cooperative SQLite writer can ignore it. The target is opened and IMMEDIATELY
 *      put into `BEGIN IMMEDIATE` before ANY target query, so the scans and the repair see
 *      ONE protected snapshot. Every exception before a successful commit performs an
 *      EXPLICIT ROLLBACK.
 *
 *   3. A COMMITTED REPAIR IS NOT A REFUSAL. Once COMMIT succeeds, a post-commit
 *      verification failure is a terminal `committed_with_incident` result with its own
 *      exit code and its own incident file. It is never reported as `refused`.
 *
 *   node scripts/fsi6a/execute-index-repair.ts --database <db> --plan <plan.json> [--production] [--execute]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import {
  classifyIntegrityOutput, declaredIndexNames, digestOf, indexIdentity, PROTECTED_TABLES,
  reindexStatementFor, schemaDigest, tableDigest,
} from '../../src/services/integrity/databaseIntegrity.js'
import {
  deriveEligibility, eligibilityReason, INDEX_REPAIR_PLAN_SCHEMA, INTEGRITY_EVIDENCE_SCHEMA,
  mechanicallyEqualIdentitySet, type EligibilityVerdict,
} from '../../src/services/integrity/eligibility.js'
import { deviceInodeOf, exactDatabaseIdentity, sameDatabaseIdentity, sameFileIdentity, sha256OfFile, type DatabaseIdentity } from '../../src/services/integrity/identity.js'
import { acquireSqliteWriterLock } from '../../src/db/sqliteWriterLock.js'
import { allUserTableDigests, fullIntegrityOutput, rebuildSnapshotFacts } from './snapshotFacts.js'

const require_ = createRequire(import.meta.url)
interface SqliteStatement { all(...params: unknown[]): unknown[]; get(...params: unknown[]): Record<string, unknown> | undefined }
interface SqliteConnection { prepare(sql: string): SqliteStatement; exec(sql: string): void; close(): void }
const { DatabaseSync } = require_('node:sqlite') as {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteConnection
}

/** The production database, resolved from THIS FILE's location, never from process.cwd(). */
export const PRODUCTION_DB = resolve(dirname(fileURLToPath(import.meta.url)), '../../prisma/dev.db')

const valueAfter = (name: string) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const databaseArgument = valueAfter('--database')
const planPath = valueAfter('--plan')
const execute = process.argv.includes('--execute')
const productionFlag = process.argv.includes('--production')
if (!databaseArgument || !planPath) {
  console.error('usage: fsi6a/execute-index-repair.ts --database <db> --plan <plan.json> [--production] [--execute]')
  process.exit(2)
}
const databasePath = resolve(databaseArgument)

/** A refusal is a VALUE, not an exit: the exit code is set at the outer boundary. */
class RepairRefusal extends Error {
  constructor(public readonly reason: string, public readonly detail: Record<string, unknown> = {}) {
    super(reason)
    this.name = 'RepairRefusal'
  }
}

/** A repair that COMMITTED and then failed verification. Not a refusal. */
class CommittedWithIncident extends Error {
  constructor(public readonly incident: Record<string, unknown>) {
    super('fsi6a_post_commit_integrity_incident')
    this.name = 'CommittedWithIncident'
  }
}

/** The write did not commit, but rollback itself failed so the outcome cannot be asserted. */
class OutcomeUnknownIncident extends Error {
  constructor(public readonly incident: Record<string, unknown>) {
    super('fsi6a_rollback_outcome_unknown')
    this.name = 'OutcomeUnknownIncident'
  }
}

function refuse(reason: string, detail: Record<string, unknown> = {}): never {
  throw new RepairRefusal(reason, detail)
}

const protectedDigests = (db: SqliteConnection): Record<string, { rowCount: number; digest: string }> => {
  const result: Record<string, { rowCount: number; digest: string }> = {}
  for (const table of PROTECTED_TABLES) {
    const present = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name = ?").get(table) as { n: number }
    if (Number(present.n) === 0) continue
    const digest = tableDigest(db, table)
    result[table] = { rowCount: digest.rowCount, digest: digest.digest }
  }
  return result
}

const wait = (ms: number) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

/**
 * Opening a WAL-mode database can create an empty WAL and its shared-memory file. That is
 * not an economic change. Any main-file change, change to a pre-existing sidecar, or a new
 * WAL containing frames means another connection committed before our SQLite fence.
 */
const unchangedAcrossOpenAndFence = (before: DatabaseIdentity, after: DatabaseIdentity): boolean => {
  if (!sameFileIdentity(before.main, after.main)) return false
  const walOk = before.wal.present ? sameFileIdentity(before.wal, after.wal)
    : (!after.wal.present || after.wal.size === 0)
  // SHM is lock coordination state: acquiring BEGIN IMMEDIATE can legitimately change its
  // bytes. A committed data change must change either main (rollback journal) or WAL.
  const shmOk = true
  return walOk && shmOk
}

/**
 * The two-way handshake with a non-cooperative writer.
 *
 * The executor announces that its transaction is held, and waits until the writer has
 * ATTEMPTED its write, so the attempt provably happens inside the fence.
 */
const handshake = async (steps: string[]) => {
  const directory = process.env.FAMS_FSI6A_HANDSHAKE_DIR
  if (!directory || !directory.trim()) return
  const timeout = Number(process.env.FAMS_FSI6A_HANDSHAKE_TIMEOUT_MS ?? '30000')
  const txn = resolve(directory, 'txn-held')
  const writerReady = resolve(directory, 'writer-ready')
  const writerAttempted = resolve(directory, 'writer-attempted')
  writeFileSync(txn, new Date().toISOString())
  steps.push('transaction_held_announced')
  const deadline = Date.now() + (Number.isFinite(timeout) ? timeout : 30000)
  while (!existsSync(writerReady) && Date.now() < deadline) await wait(20)
  if (!existsSync(writerReady)) refuse('fsi6a_handshake_writer_never_announced_itself')
  while (!existsSync(writerAttempted) && Date.now() < deadline) await wait(20)
  if (!existsSync(writerAttempted)) refuse('fsi6a_handshake_writer_never_attempted')
  steps.push('writer_attempt_observed')
}

const main = async () => {
  const steps: string[] = []
  let successResult: Record<string, unknown> | null = null
  const plan = JSON.parse(readFileSync(resolve(planPath), 'utf8')) as any

  // === 1. arguments, plan bytes and the full evidence chain, without a writable target ==
  steps.push('plan_loaded')
  if (plan.schemaVersion !== INDEX_REPAIR_PLAN_SCHEMA) {
    refuse('fsi6a_plan_schema_version_unsupported', { schemaVersion: plan.schemaVersion, expected: INDEX_REPAIR_PLAN_SCHEMA })
  }
  const { planSha256, ...planBody } = plan
  if (digestOf(planBody) !== planSha256) {
    refuse('fsi6a_plan_digest_mismatch', { expected: planSha256, recomputed: digestOf(planBody) })
  }
  const plannedIndexes = (plan.indexes ?? []) as Array<{ name: string; tableName: string; ddl: string; rootPage: number; tableDdl: string | null; tableRowCount: number; tableEconomicDigest: string }>
  if (!Array.isArray(plannedIndexes) || plannedIndexes.length === 0) refuse('fsi6a_plan_index_set_empty')
  const expectedCommands: string[] = (() => {
    try {
      return plannedIndexes.map((entry) => reindexStatementFor(entry.name))
    } catch (error) {
      return refuse('fsi6a_index_name_not_allowlisted', { reason: String(error) })
    }
  })()
  if (JSON.stringify(plan.expectedCommands) !== JSON.stringify(expectedCommands)) {
    refuse('fsi6a_plan_command_not_derivable', { planCommands: plan.expectedCommands, derived: expectedCommands })
  }
  if (!plan.mutation || plan.mutation.insert !== 0 || plan.mutation.update !== 0 || plan.mutation.delete !== 0) {
    refuse('fsi6a_plan_is_not_zero_mutation', { mutation: plan.mutation })
  }
  steps.push('plan_verified')

  // --- the evidence the plan points at ---------------------------------------------
  const evidencePath = resolve(plan.evidence?.path ?? '')
  if (!existsSync(evidencePath)) refuse('fsi6a_evidence_file_missing', { evidencePath })
  const evidenceFileSha256 = sha256OfFile(evidencePath)
  if (evidenceFileSha256 !== plan.evidence?.fileSha256) {
    refuse('fsi6a_evidence_file_digest_mismatch', { expected: plan.evidence?.fileSha256 ?? null, actual: evidenceFileSha256 })
  }
  let evidence: any
  try {
    evidence = JSON.parse(readFileSync(evidencePath, 'utf8'))
  } catch (error) {
    refuse('fsi6a_evidence_file_unparsable', { evidencePath, reason: String(error) })
  }
  if (evidence.schemaVersion !== INTEGRITY_EVIDENCE_SCHEMA) {
    refuse('fsi6a_evidence_schema_not_accepted', { schemaVersion: evidence.schemaVersion, expected: INTEGRITY_EVIDENCE_SCHEMA })
  }
  const { evidenceBodySha256: evidenceBodyDigest, ...evidenceCore } = evidence
  if (digestOf(evidenceCore) !== evidenceBodyDigest) refuse('fsi6a_evidence_body_digest_mismatch')
  if (plan.evidence?.bodySha256 !== evidenceBodyDigest) {
    refuse('fsi6a_plan_does_not_cite_the_evidence_body_digest', { plan: plan.evidence?.bodySha256 ?? null, evidence: evidenceBodyDigest })
  }
  steps.push('evidence_verified')

  // Production is recognised by EXACT identity, from the module's own location.
  const productionIdentity = deviceInodeOf(PRODUCTION_DB)
  const targetStatIdentity = deviceInodeOf(databasePath)
  const isProduction = Boolean(productionIdentity && targetStatIdentity
    && productionIdentity.device === targetStatIdentity.device
    && productionIdentity.inode === targetStatIdentity.inode)
  if (productionFlag !== isProduction) refuse('fsi6a_production_flag_path_mismatch', { isProduction, productionFlag })
  if (isProduction && !productionFlag) refuse('fsi6a_production_requires_explicit_flag')

  // --- the eligibility is RE-DERIVED, with the TTL of the plan ----------------------
  const maxEvidenceAgeMs = Number.isFinite(Number(plan.maxEvidenceAgeMs)) && Number(plan.maxEvidenceAgeMs) > 0
    ? Number(plan.maxEvidenceAgeMs)
    : 6 * 60 * 60 * 1000
  // The claimed identity is the one the PLAN asserts, not the one the evidence repeats:
  // a plan that claims a different database than its evidence is a contradiction.
  const claimedIdentity = plan.source && typeof plan.source === 'object'
    ? { device: String(plan.source.device ?? ''), inode: String(plan.source.inode ?? '') }
    : null
  const verdict: EligibilityVerdict = deriveEligibility({
    evidence,
    evidenceFileSha256,
    expectedEvidenceFileSha256: plan.evidence?.fileSha256 ?? null,
    claimedDatabaseIdentity: claimedIdentity,
    liveDatabaseIdentity: targetStatIdentity,
    targetIsProduction: isProduction,
    now: new Date(),
    maxEvidenceAgeMs,
  })
  steps.push('eligibility_rederived')

  if (!verdict.schemaAccepted) refuse('fsi6a_evidence_schema_not_accepted', { reasons: verdict.reasons })
  if (!verdict.bodyDigestOk) refuse('fsi6a_evidence_body_digest_mismatch', { reasons: verdict.reasons })
  if (!verdict.fileDigestOk) refuse('fsi6a_evidence_file_digest_mismatch', { reasons: verdict.reasons })
  if (!verdict.identityExact) refuse('fsi6a_evidence_identity_not_exact', { reasons: verdict.reasons })
  if (!verdict.hashesComplete) refuse('fsi6a_evidence_identity_hashes_incomplete', { reasons: verdict.reasons })
  if (!verdict.trustComplete) refuse('fsi6a_evidence_trust_incomplete', { reasons: verdict.reasons, trust: verdict.trust })
  if (!verdict.storedTrustAgrees) refuse('fsi6a_stored_trust_disagrees_with_the_derived_facts', { reasons: verdict.reasons })
  if (!verdict.fresh) refuse('fsi6a_evidence_is_stale', { ageMs: verdict.ageMs, maxEvidenceAgeMs, reasons: verdict.reasons })
  if (!verdict.exactlyOneIndexOnlyDefect) {
    refuse('fsi6a_evidence_defect_not_exactly_one_index_only', { reasons: verdict.reasons, classification: verdict.classification, indexNames: verdict.defectIndexNames })
  }
  if (!verdict.describesTarget) {
    refuse('fsi6a_evidence_does_not_describe_this_database', { reasons: verdict.reasons, evidenceIdentity: claimedIdentity })
  }
  const defectSet = [...verdict.defectIndexNames].sort()
  const planIndexSet = [...plannedIndexes.map((entry) => entry.name)].sort()
  if (JSON.stringify(planIndexSet) !== JSON.stringify(defectSet)) {
    refuse('fsi6a_defect_index_set_differs_from_plan', { plan: planIndexSet, actual: defectSet })
  }
  if (plan.repairCandidate !== verdict.repairCandidate
    || plan.productionIndexRepairEligibility !== verdict.productionIndexRepairEligibility) {
    refuse('fsi6a_plan_stored_eligibility_disagrees_with_the_evidence', {
      planRepairCandidate: plan.repairCandidate,
      planProductionEligibility: plan.productionIndexRepairEligibility,
      derivedRepairCandidate: verdict.repairCandidate,
      derivedProductionEligibility: verdict.productionIndexRepairEligibility,
      derivedReason: eligibilityReason(verdict),
    })
  }
  if (isProduction && !verdict.productionIndexRepairEligibility) {
    refuse('fsi6a_evidence_does_not_authorise_a_production_repair', { derivedReason: eligibilityReason(verdict), reasons: verdict.reasons })
  }
  steps.push('evidence_chain_verified')

  // === 2. rebuild the facts from the SNAPSHOT and require exact equality ============
  const snapshotPath = resolve(evidence.snapshot?.path ?? '')
  if (!existsSync(snapshotPath)) refuse('fsi6a_snapshot_missing', { snapshotPath })
  const snapshotIdentity = exactDatabaseIdentity(snapshotPath)
  if (snapshotIdentity.main.device !== String(evidence.snapshot.device)
    || snapshotIdentity.main.inode !== String(evidence.snapshot.inode)
    || snapshotIdentity.main.size !== evidence.snapshot.size
    || snapshotIdentity.main.sha256 !== evidence.snapshot.sha256) {
    refuse('fsi6a_snapshot_identity_differs_from_the_evidence', {
      evidence: { device: evidence.snapshot.device, inode: evidence.snapshot.inode, size: evidence.snapshot.size, sha256: evidence.snapshot.sha256 },
      actual: { device: snapshotIdentity.main.device, inode: snapshotIdentity.main.inode, size: snapshotIdentity.main.size, sha256: snapshotIdentity.main.sha256 },
    })
  }
  if (plan.backup?.device !== String(evidence.snapshot.device)
    || plan.backup?.inode !== String(evidence.snapshot.inode)
    || plan.backup?.size !== evidence.snapshot.size
    || plan.backup?.sha256 !== evidence.snapshot.sha256
    || resolve(plan.backup?.path ?? '') !== snapshotPath) {
    refuse('fsi6a_plan_backup_does_not_match_the_evidence_snapshot', { plan: plan.backup, evidence: evidence.snapshot })
  }
  if (plan.source?.databasePath !== evidence.database?.path
    || plan.source?.device !== String(evidence.database?.device)
    || plan.source?.inode !== String(evidence.database?.inode)
    || plan.source?.isProduction !== evidence.database?.isProduction) {
    refuse('fsi6a_plan_source_does_not_match_the_evidence', { plan: plan.source, evidence: evidence.database })
  }
  if (!mechanicallyEqualIdentitySet(plan.source?.signedIdentity, evidence.database?.identityBefore)
    || !mechanicallyEqualIdentitySet(plan.source?.signedIdentity, evidence.database?.identityAfter)) {
    refuse('fsi6a_plan_signed_identity_does_not_match_the_evidence_identities')
  }
  if (!mechanicallyEqualIdentitySet(evidence.database?.identityBefore, evidence.database?.identityAfter)) {
    refuse('fsi6a_evidence_identities_are_not_mechanically_equal')
  }

  // A FRESH full scan of the snapshot must reproduce the evidence output.
  const rebuilt = rebuildSnapshotFacts(snapshotPath)
  if (JSON.stringify(rebuilt.integrityOutput) !== JSON.stringify(evidence.integrity?.output)) {
    refuse('fsi6a_rebuilt_integrity_output_does_not_reproduce_the_evidence', {
      evidenceCount: evidence.integrity?.output?.length ?? null,
      rebuiltCount: rebuilt.integrityOutput.length,
    })
  }
  if (rebuilt.classification.classification !== 'index_only_defect'
    || rebuilt.classification.indexNames.length !== 1
    || !rebuilt.classification.repairEligible) {
    refuse('fsi6a_rebuilt_classification_is_not_a_single_index_only_defect', { classification: rebuilt.classification })
  }
  if (rebuilt.classification.indexNames[0] !== defectSet[0]) {
    refuse('fsi6a_rebuilt_defect_differs_from_the_evidence', { rebuilt: rebuilt.classification.indexNames, evidence: defectSet })
  }
  // The index descriptor and its table facts must be recomputed from the snapshot.
  const rebuiltIndex = rebuilt.indexes.find((entry) => entry.name === defectSet[0])
  if (!rebuiltIndex) refuse('fsi6a_index_not_declared_in_the_snapshot', { indexName: defectSet[0] })
  const plannedIndex = plannedIndexes[0]!
  if (plannedIndex.tableName !== rebuiltIndex.tableName
    || plannedIndex.ddl !== rebuiltIndex.ddl
    || plannedIndex.rootPage !== rebuiltIndex.rootPage) {
    refuse('fsi6a_index_descriptor_does_not_match_the_snapshot', { plan: plannedIndex, rebuilt: rebuiltIndex })
  }
  const rebuiltTable = rebuilt.tableDigests[rebuiltIndex.tableName]
  if (!rebuiltTable) refuse('fsi6a_target_table_missing_from_the_snapshot', { table: rebuiltIndex.tableName })
  if (plannedIndex.tableRowCount !== rebuiltTable.rowCount
    || plannedIndex.tableEconomicDigest !== rebuiltTable.digest) {
    refuse('fsi6a_target_table_facts_do_not_match_the_snapshot', { plan: plannedIndex, rebuilt: rebuiltTable })
  }
  // EVERY protected table must match, both against the evidence and against the plan.
  for (const [table, value] of Object.entries(rebuilt.tableDigests)) {
    const fromEvidence = evidence.tableDigests?.[table]
    const fromPlan = plan.protectedTableDigests?.[table]
    if (!fromEvidence || fromEvidence.digest !== value.digest || fromEvidence.rowCount !== value.rowCount) {
      refuse('fsi6a_protected_table_does_not_match_the_evidence', { table, evidence: fromEvidence ?? null, rebuilt: value })
    }
    if (!fromPlan || fromPlan.digest !== value.digest || fromPlan.rowCount !== value.rowCount) {
      refuse('fsi6a_protected_table_does_not_match_the_plan_baseline', { table, plan: fromPlan ?? null, rebuilt: value })
    }
  }
  if (plan.snapshotFacts?.contentFingerprint !== rebuilt.contentFingerprint
    || plan.snapshotFacts?.indexSchemaDigest !== rebuilt.indexSchemaDigest
    || plan.snapshotFacts?.schemaDigest !== rebuilt.schemaDigest) {
    refuse('fsi6a_plan_fingerprints_do_not_match_the_snapshot', { plan: plan.snapshotFacts, rebuilt: {
      contentFingerprint: rebuilt.contentFingerprint, indexSchemaDigest: rebuilt.indexSchemaDigest, schemaDigest: rebuilt.schemaDigest,
    } })
  }
  steps.push('snapshot_binding_verified')

  const assertBackupRecoverable = (phase: string) => {
    try {
      if (!existsSync(snapshotPath)) refuse('fsi6a_verified_backup_missing_at_mutation_time', { phase, snapshotPath })
      const identity = exactDatabaseIdentity(snapshotPath)
      if (identity.wal.present || identity.shm.present
        || identity.main.device !== String(plan.backup.device)
        || identity.main.inode !== String(plan.backup.inode)
        || identity.main.size !== plan.backup.size
        || identity.main.sha256 !== plan.backup.sha256) {
        refuse('fsi6a_verified_backup_changed_before_mutation', { phase, expected: plan.backup, observed: identity })
      }
      const marker = process.env.FAMS_FSI6A_BACKUP_REVERIFY_MARKER
      if (marker && phase === 'after_lock') {
        writeFileSync(resolve(marker), new Date().toISOString())
        const delay = Number(process.env.FAMS_FSI6A_BACKUP_REVERIFY_DELAY_MS ?? '0')
        if (delay > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay)
      }
      const facts = rebuildSnapshotFacts(snapshotPath)
      const finalIdentity = exactDatabaseIdentity(snapshotPath)
      if (facts.snapshot.device !== String(plan.backup.device)
        || facts.snapshot.inode !== String(plan.backup.inode)
        || facts.snapshot.size !== plan.backup.size
        || facts.snapshot.sha256 !== plan.backup.sha256
        || !sameDatabaseIdentity(finalIdentity, identity)
        || JSON.stringify(facts.integrityOutput) !== JSON.stringify(evidence.integrity.output)
        || facts.classification.classification !== evidence.integrity.classification.classification
        || facts.classification.repairEligible !== evidence.integrity.classification.repairEligible
        || JSON.stringify(facts.classification.indexNames) !== JSON.stringify(evidence.integrity.classification.indexNames)
        || facts.contentFingerprint !== plan.snapshotFacts.contentFingerprint
        || facts.schemaDigest !== plan.snapshotFacts.schemaDigest
        || facts.indexSchemaDigest !== plan.snapshotFacts.indexSchemaDigest
        || JSON.stringify(facts.tableDigests) !== JSON.stringify(plan.protectedTableDigests)
        || JSON.stringify(facts.allTableDigests) !== JSON.stringify(plan.snapshotFacts.allTableDigests)) {
        refuse('fsi6a_verified_backup_no_longer_reproduces_the_plan', { phase })
      }
      steps.push(`backup_reverified_${phase}`)
    } catch (error) {
      if (error instanceof RepairRefusal) throw error
      refuse('fsi6a_verified_backup_unreadable_at_mutation_time', { phase, reason: String(error) })
    }
  }

  // === 3. the lock, then the transaction ============================================
  const lockPath = `${databasePath}.writer.lock`
  const afterSnapshotMarker = process.env.FAMS_FSI6A_AFTER_SNAPSHOT_MARKER
  if (afterSnapshotMarker) {
    writeFileSync(resolve(afterSnapshotMarker), new Date().toISOString())
    const delay = Number(process.env.FAMS_FSI6A_AFTER_SNAPSHOT_DELAY_MS ?? '0')
    if (delay > 0) await wait(delay)
  }
  if (existsSync(lockPath)) {
    refuse('fsi6a_writer_lock_present', {
      lockPath,
      note: 'the lock file is never renamed and never deleted by this tool',
    })
  }
  steps.push('lock_inspected')

  // Deterministic test seam for the inspection-to-acquisition race. It performs no target
  // access and is inert unless an isolated acceptance fixture explicitly enables it.
  const lockRaceDelayMs = Number(process.env.FAMS_FSI6A_LOCK_RACE_DELAY_MS ?? '0')
  if (lockRaceDelayMs > 0) await wait(lockRaceDelayMs)

  if (!execute) {
    // Validate-only is a real preflight, not a plan echo. It proves the target still equals
    // the signed identity and baselines within one read transaction.
    const validateIdentityBefore = exactDatabaseIdentity(databasePath)
    if (!sameDatabaseIdentity(validateIdentityBefore, plan.source.signedIdentity)) {
      refuse('fsi6a_validate_target_identity_differs_from_plan')
    }
    const db = new DatabaseSync(databasePath, { readOnly: true })
    try {
      db.exec('BEGIN')
      const protectedBefore = protectedDigests(db)
      const allTablesBefore = allUserTableDigests(db)
      const schemaBefore = schemaDigest(db)
      const targetOutput = fullIntegrityOutput(db)
      const targetClassification = classifyIntegrityOutput(targetOutput, declaredIndexNames(db))
      if (JSON.stringify(protectedBefore) !== JSON.stringify(plan.protectedTableDigests)
        || JSON.stringify(allTablesBefore) !== JSON.stringify(plan.snapshotFacts.allTableDigests)
        || schemaBefore !== plan.snapshotFacts.schemaDigest
        || targetClassification.classification !== 'index_only_defect'
        || targetClassification.indexNames.length !== 1
        || targetClassification.indexNames[0] !== defectSet[0]) {
        refuse('fsi6a_validate_target_facts_differ_from_plan', { classification: targetClassification.classification })
      }
      db.exec('ROLLBACK')
      const validateIdentityAfter = exactDatabaseIdentity(databasePath)
      if (!unchangedAcrossOpenAndFence(validateIdentityBefore, validateIdentityAfter)) {
        refuse('fsi6a_validate_target_changed_during_validation')
      }
      console.log(JSON.stringify({
        status: 'validated',
        mode: 'validate-only',
        databasePath,
        isProduction,
        indexNames: planIndexSet,
        expectedCommands,
        integrityClassification: rebuilt.classification.classification,
        protectedTableDigests: protectedBefore,
        schemaDigest: schemaBefore,
        eligibility: {
          repairCandidate: verdict.repairCandidate,
          productionIndexRepairEligibility: verdict.productionIndexRepairEligibility,
          reason: eligibilityReason(verdict),
          fresh: verdict.fresh,
          ageMs: verdict.ageMs,
          maxEvidenceAgeMs,
        },
        steps,
      }, null, 2))
    } finally {
      db.close()
    }
    return
  }

  let lock: Awaited<ReturnType<typeof acquireSqliteWriterLock>>
  try {
    lock = await acquireSqliteWriterLock(databasePath, { allowStaleRecovery: false })
  } catch (lockError) {
    if (existsSync(lockPath)) {
      refuse('fsi6a_writer_lock_present', { lockPath, lockError: String(lockError), note: 'the lock file is never renamed and never deleted by this tool' })
    }
    throw lockError
  }
  let transactionOpen = false
  let committed = false
  let committedIndex: string | null = null
  try {
    steps.push('lock_acquired')

    // The backup was checked before the lock only to validate the evidence chain. Check it
    // again while the production writer fence is held, so a deleted/replaced backup can
    // never coexist with a committed repair.
    assertBackupRecoverable('after_lock')

    // The PRE-OPEN identity is the guard: opening a WAL database creates its sidecars, so
    // the comparison has to happen BEFORE the target is opened.
    const preOpenIdentity = exactDatabaseIdentity(databasePath)
    if (!sameDatabaseIdentity(preOpenIdentity, plan.source.signedIdentity)) {
      refuse('fsi6a_target_identity_differs_from_plan', {
        note: 'an older but self-consistent backup is not adequate; the target must still be the database the plan signed',
        plan: plan.source.signedIdentity,
        target: { main: preOpenIdentity.main, wal: preOpenIdentity.wal, shm: preOpenIdentity.shm },
      })
    }
    steps.push('pre_open_identity_verified')

    const beforeBeginMarker = process.env.FAMS_FSI6A_BEFORE_BEGIN_MARKER
    if (beforeBeginMarker) {
      writeFileSync(resolve(beforeBeginMarker), new Date().toISOString())
      const delay = Number(process.env.FAMS_FSI6A_BEFORE_BEGIN_DELAY_MS ?? '0')
      if (delay > 0) await wait(delay)
    }

    const db = new DatabaseSync(databasePath)
    try {
      // The target is opened and IMMEDIATELY reserved. No target query happens before this.
      db.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      steps.push('transaction_begun')

      await handshake(steps)

      // Test seam: a forced failure INSIDE the transaction. The executor must perform an
      // EXPLICIT rollback, leave the bytes untouched and release its lock.
      if (process.env.FAMS_FSI6A_FORCE_FAILURE_AFTER_TRANSACTION === '1') {
        refuse('fsi6a_forced_failure_after_begin_immediate', { forced: true })
      }

      // Inside the ONE transaction: the preconditions, the full integrity check, and the
      // comparison of EVERY protected table against the signed baseline.
      const targetIndex = indexIdentity(db, defectSet[0]!)
      if (!targetIndex) refuse('fsi6a_index_not_declared_in_target', { indexName: defectSet[0] })
      if (targetIndex.sql !== plannedIndex.ddl) refuse('fsi6a_index_ddl_mismatch', { indexName: defectSet[0] })
      if (targetIndex.tableName !== plannedIndex.tableName) refuse('fsi6a_index_table_mismatch', { plan: plannedIndex.tableName, target: targetIndex.tableName })
      const targetTableDdl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name = ?").get(targetIndex.tableName) as { sql: string | null } | undefined
      if (!targetTableDdl?.sql || targetTableDdl.sql !== plannedIndex.tableDdl) refuse('fsi6a_table_ddl_mismatch', { table: targetIndex.tableName })
      const targetDigest = tableDigest(db, targetIndex.tableName)
      if (targetDigest.rowCount !== plannedIndex.tableRowCount || targetDigest.digest !== plannedIndex.tableEconomicDigest) {
        refuse('fsi6a_target_table_facts_differ_from_the_plan', { plan: { rowCount: plannedIndex.tableRowCount, digest: plannedIndex.tableEconomicDigest }, target: targetDigest })
      }
      const targetOutput = fullIntegrityOutput(db)
      const targetClassification = classifyIntegrityOutput(targetOutput, declaredIndexNames(db))
      if (targetClassification.classification !== 'index_only_defect' || !targetClassification.repairEligible) {
        refuse('fsi6a_target_defect_is_not_repair_eligible', { classification: targetClassification.classification, reasons: targetClassification.reasons })
      }
      if (targetClassification.indexNames.length !== 1 || targetClassification.indexNames[0] !== defectSet[0]) {
        refuse('fsi6a_target_defect_differs_from_the_plan', { target: targetClassification.indexNames, plan: defectSet })
      }
      const protectedBefore = protectedDigests(db)
      const allTablesBefore = allUserTableDigests(db)
      const schemaBefore = schemaDigest(db)
      if (schemaBefore !== plan.snapshotFacts.schemaDigest
        || JSON.stringify(protectedBefore) !== JSON.stringify(plan.protectedTableDigests)
        || JSON.stringify(allTablesBefore) !== JSON.stringify(plan.snapshotFacts.allTableDigests)) {
        refuse('fsi6a_target_logical_baseline_differs_from_the_signed_snapshot')
      }
      for (const [table, value] of Object.entries(protectedBefore)) {
        const baseline = plan.protectedTableDigests?.[table]
        if (!baseline || baseline.digest !== value.digest || baseline.rowCount !== value.rowCount) {
          refuse('fsi6a_protected_tables_differ_from_the_signed_baseline', { table, baseline: baseline ?? null, observed: value })
        }
      }
      steps.push('protected_tables_match_the_signed_baseline')

      // The repair itself, in the SAME transaction, and the same checks again before the
      // commit. The scans and the repair see one protected snapshot.
      for (const command of expectedCommands) db.exec(command)
      const protectedAfter = protectedDigests(db)
      const schemaAfter = schemaDigest(db)
      const outputAfter = fullIntegrityOutput(db)
      const classificationAfter = classifyIntegrityOutput(outputAfter, declaredIndexNames(db))
      const changedTables = Object.keys({ ...protectedBefore, ...protectedAfter })
        .filter((table) => protectedBefore[table]?.digest !== protectedAfter[table]?.digest
          || protectedBefore[table]?.rowCount !== protectedAfter[table]?.rowCount)
      const economicUnchanged = changedTables.length === 0
      const schemaUnchanged = schemaBefore === schemaAfter
      const integrityOk = classificationAfter.classification === 'integrity_ok'
      if (!economicUnchanged || !schemaUnchanged || !integrityOk) {
        refuse('fsi6a_repair_rolled_back', {
          reason: !economicUnchanged ? 'protected_table_digest_changed'
            : !schemaUnchanged ? 'schema_object_changed' : 'integrity_not_ok_after_repair',
          changedTables,
          integrityAfter: classificationAfter.classification,
          integrityOutputAfter: outputAfter.slice(0, 20),
        })
      }
      // A recoverable backup is a commit-time invariant, not merely a planning fact.
      assertBackupRecoverable('before_commit')
      db.exec('COMMIT')
      transactionOpen = false
      committed = true
      committedIndex = defectSet[0]!
      steps.push('committed')

      // After the commit: a READ-ONLY full integrity check. A mismatch here is a hard
      // incident, NOT a refusal: the write already happened.
      const verify = new DatabaseSync(databasePath, { readOnly: true })
      let postCommitOutput: string[]
      let postCommitClassification: string
      try {
        postCommitOutput = fullIntegrityOutput(verify)
        postCommitClassification = classifyIntegrityOutput(postCommitOutput, declaredIndexNames(verify)).classification
      } finally {
        verify.close()
      }
      // Test seam: a simulated post-commit verification failure. The repair has ALREADY
      // committed, so this is an incident, never a refusal.
      if (process.env.FAMS_FSI6A_SIMULATE_POST_COMMIT_FAILURE === '1') {
        postCommitOutput = ['simulated_post_commit_verification_failure']
        postCommitClassification = 'index_only_defect'
      }
      const postCommitOk = postCommitClassification === 'integrity_ok'
      steps.push('post_commit_integrity_checked')
      if (!postCommitOk) {
        const incident = {
          status: 'committed_with_incident',
          databasePath,
          isProduction,
          committedIndex: committedIndex,
          planSha256,
          evidenceBodySha256: evidenceBodyDigest,
          evidenceFileSha256,
          databaseIdentity: {
            device: targetStatIdentity?.device ?? null, inode: targetStatIdentity?.inode ?? null,
          },
          postCommitIntegrityOutput: postCommitOutput,
          postCommitClassification,
          steps,
        }
        throw new CommittedWithIncident(incident)
      }
      successResult = {
        status: 'repaired',
        mode: 'execute',
        databasePath,
        isProduction,
        indexNames: planIndexSet,
        expectedCommands,
        protectedTableDigestsUnchanged: economicUnchanged,
        protectedTableDigests: protectedAfter,
        changedTables,
        schemaUnchanged,
        integrityBeforeCommit: classificationAfter.classification,
        integrityAfterCommit: postCommitClassification,
        eligibility: {
          repairCandidate: verdict.repairCandidate,
          productionIndexRepairEligibility: verdict.productionIndexRepairEligibility,
          reason: eligibilityReason(verdict),
        },
        steps,
      }
    } catch (error) {
      // EVERY exception before a successful commit performs an EXPLICIT rollback.
      if (transactionOpen) {
        try { db.exec('ROLLBACK'); steps.push('rolled_back') } catch (rollbackError) {
          throw new OutcomeUnknownIncident({
            status: 'outcome_unknown_incident', databasePath, isProduction, planSha256,
            originalFailure: String(error), rollbackFailure: String(rollbackError), steps,
          })
        }
        transactionOpen = false
      }
      if (committed && !(error instanceof CommittedWithIncident)) {
        throw new CommittedWithIncident({
          status: 'committed_with_incident',
          databasePath,
          isProduction,
          committedIndex,
          planSha256,
          evidenceBodySha256: evidenceBodyDigest,
          evidenceFileSha256,
          postCommitFailure: String(error),
          steps,
        })
      }
      if (error instanceof RepairRefusal) {
        throw new RepairRefusal(error.reason, { ...error.detail, steps })
      }
      throw error
    } finally {
      try { db.close() } catch (closeError) {
        if (committed) {
          throw new CommittedWithIncident({
            status: 'committed_with_incident', databasePath, isProduction, committedIndex,
            planSha256, postCommitFailure: `database_close_failed:${String(closeError)}`, steps,
          })
        }
        throw closeError
      }
    }
  } finally {
    // The lock is released on EVERY path, and only the executor's own lock is released.
    try {
      await lock.release()
      steps.push('lock_released')
    } catch (releaseError) {
      if (committed) {
        throw new CommittedWithIncident({
          status: 'committed_with_incident', databasePath, isProduction, committedIndex,
          planSha256, postCommitFailure: `writer_lock_release_failed:${String(releaseError)}`, steps,
        })
      }
      throw releaseError
    }
  }
  if (successResult) console.log(JSON.stringify(successResult, null, 2))
}

main().catch((error) => {
  if (error instanceof OutcomeUnknownIncident) {
    const incidentPath = resolve(`${planPath}.incident.json`)
    let persistenceError: string | null = null
    try { writeFileSync(incidentPath, `${JSON.stringify({ ...error.incident, incidentPath }, null, 2)}\n`) } catch (writeError) {
      persistenceError = String(writeError)
    }
    console.log(JSON.stringify({ ...error.incident, incidentPath: persistenceError ? null : incidentPath, incidentPersistenceError: persistenceError }, null, 2))
    process.exitCode = 5
    return
  }
  if (error instanceof CommittedWithIncident) {
    // A committed repair is never a refusal.
    const incidentPath = resolve(`${planPath}.incident.json`)
    let persistenceError: string | null = null
    try { writeFileSync(incidentPath, `${JSON.stringify({ ...error.incident, incidentPath }, null, 2)}\n`) } catch (writeError) {
      persistenceError = String(writeError)
    }
    console.log(JSON.stringify({ ...error.incident, incidentPath: persistenceError ? null : incidentPath, incidentPersistenceError: persistenceError }, null, 2))
    process.exitCode = 4
    return
  }
  if (error instanceof RepairRefusal) {
    console.log(JSON.stringify({ status: 'refused', reason: error.reason, ...error.detail }, null, 2))
    process.exitCode = 3
    return
  }
  console.error(error)
  process.exitCode = 1
})
