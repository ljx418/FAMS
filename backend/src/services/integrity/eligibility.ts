/**
 * FSI-6A Codex final: the ONE semantic predicate for repair eligibility, derived from RAW FACTS.
 *
 * The rule of this module: a stored boolean is never authority. The evidence record is a
 * SET OF OBSERVATIONS, and the eligibility is MECHANICALLY DERIVED from them:
 *
 *   - the database identity before and after the capture must be structurally valid and
 *     mechanically EQUAL (exact decimal-string device/inode, size, and a non-null SHA256 on
 *     every present component);
 *   - the top-level claimed device/inode, the caller-supplied identity and the before/after
 *     main identities must all agree EXACTLY;
 *   - `changedDuringInspection` must be false AND must agree with that comparison;
 *   - the writer lock must have been observed, before AND after, as absent;
 *   - a production-eligible capture needs a RAW HOLDER OBSERVATION before and after: zero
 *     holders, from an observation that can actually see outside this namespace. An
 *     advisory lock's absence never proves global quiescence;
 *   - the snapshot classification is RECOMPUTED from the raw integrity output and the
 *     declared index names, and must agree with every stored field;
 *   - the capture must prove the backup completed and is readable, from raw capture results;
 *   - the record must not be older than the maximum age.
 *
 * The stored `trust` object is a REDUNDANT ASSERTION: it must equal the derived facts, and
 * it can never grant eligibility. A caller that flips the stored booleans to true while the
 * raw facts say otherwise is refused, not obeyed.
 */
import { classifyIntegrityOutput, digestOf } from './databaseIntegrity.js'

export const INTEGRITY_EVIDENCE_SCHEMA = 'fams.fsi6a-integrity-evidence.v4'
export const INDEX_REPAIR_PLAN_SCHEMA = 'fams.fsi6a-index-repair-plan.v4'
/** A device or inode is a canonical DECIMAL STRING. A number is not an exact identity. */
export const CANONICAL_DECIMAL = /^(0|[1-9][0-9]*)$/
export const SHA256_HEX = /^[a-f0-9]{64}$/

export interface DeviceInodeStrings {
  device: string
  inode: string
}

/** A raw observation of the application writer lock. */
export interface LockObservation {
  present: boolean
  ownership: string
  pid: number | null
  pidVisible: boolean
  acquiredAt: string | null
  nonce: string | null
  /** When the observation was made. */
  observedAt: string
}

/** A raw observation of the OS-level holders of the database file. */
export interface HolderObservation {
  /** How many holders the observation COULD see. */
  holderCount: number
  /** HOW the observation was made. */
  method: string
  /** The platform the observation covers. */
  platform: string
  /**
   * Whether the observation can see holders OUTSIDE this namespace. On WSL a Windows-side
   * writer is invisible, so an observation there is INCONCLUSIVE and never proves quiescence.
   */
  namespaceComplete: boolean
  observedAt: string
  /** The database the observation inspected. */
  databaseIdentity: DeviceInodeStrings
}

/** The raw capture results, as opposed to a boolean about them. */
export interface CaptureFacts {
  /** The online backup API returned successfully. */
  backupCompleted: boolean
  /** The copy was opened and answered a query. */
  backupReadable: boolean
  /** The API that produced the copy. */
  backupApi: string
  /** The size of the copy, in bytes. */
  backupBytes: number
}

export interface EligibilityInput {
  /** The parsed evidence record. Untrusted until the checks below pass. */
  evidence: unknown
  /** The physical SHA256 of the evidence FILE, computed by the caller. */
  evidenceFileSha256: string | null
  /** The physical SHA256 the caller expects (the plan's record). Null when unknown. */
  expectedEvidenceFileSha256?: string | null
  /** The identity the caller believes the evidence describes. */
  claimedDatabaseIdentity: DeviceInodeStrings | null
  /** The identity of the live (or target) database. */
  liveDatabaseIdentity: DeviceInodeStrings | null
  /** Whether the database under consideration is the production database. */
  targetIsProduction: boolean
  /** The current time, for the freshness rule. */
  now: Date
  /** The maximum age of the record. */
  maxEvidenceAgeMs: number
}

export interface DerivedTrustFacts {
  /** The identity did not move while the copy was taken. */
  sourceIdentityStable: boolean
  /** No application writer lock and no visible holder, before or after. */
  sourceQuiescent: boolean
  /** The holder observation saw zero holders from a namespace-complete viewpoint. */
  holderObservationConclusive: boolean
  /** The snapshot's own classification is one this module understands. */
  snapshotClassificationTrustworthy: boolean
  /** The backup completed and is readable, per the raw capture results. */
  backupCompleted: boolean
  backupReadable: boolean
}

export interface EligibilityVerdict {
  schemaAccepted: boolean
  bodyDigestOk: boolean
  fileDigestOk: boolean
  identityExact: boolean
  identityStable: boolean
  hashesComplete: boolean
  /** The stored trust block agrees with the derived facts. */
  storedTrustAgrees: boolean
  trust: DerivedTrustFacts
  trustComplete: boolean
  classification: string
  defectIndexNames: string[]
  exactlyOneIndexOnlyDefect: boolean
  /** Does the evidence describe the database under consideration? */
  describesTarget: boolean
  /** The record is not older than the maximum age. */
  fresh: boolean
  ageMs: number | null
  /** The SHAPE is repairable (one understood index-only defect). */
  repairCandidate: boolean
  /** The evidence TRUSTS this database and was captured in a quiescent window. */
  productionIndexRepairEligibility: boolean
  reasons: string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function isCanonicalDecimal(value: unknown): boolean {
  return typeof value === 'string' && CANONICAL_DECIMAL.test(value)
}

export function isExactIdentity(value: unknown): value is DeviceInodeStrings {
  return isRecord(value)
    && isCanonicalDecimal(value.device)
    && isCanonicalDecimal(value.inode)
}

/**
 * One file identity is structurally valid when:
 *   - it is a record;
 *   - `present === false` means it does not exist, and then no hash is expected;
 *   - `present === true` means it exists, and then device/inode are canonical decimal
 *     strings, the SHA256 is a non-null 64-hex string, and the size is a number.
 */
export function validateFileIdentity(value: unknown): { ok: boolean; reason?: string } {
  if (!isRecord(value)) return { ok: false, reason: 'identity_not_an_object' }
  if (value.present === false) {
    if (value.sha256 !== null && value.sha256 !== undefined) return { ok: false, reason: 'absent_file_carries_a_hash' }
    return { ok: true }
  }
  if (value.present !== true) return { ok: false, reason: 'present_flag_missing' }
  if (!isCanonicalDecimal(value.device) || !isCanonicalDecimal(value.inode)) {
    return { ok: false, reason: 'device_or_inode_is_not_a_canonical_decimal_string' }
  }
  if (typeof value.sha256 !== 'string' || !SHA256_HEX.test(value.sha256)) {
    // A present file with no hash is not evidence: a hash failure is not equality.
    return { ok: false, reason: 'present_file_without_a_sha256' }
  }
  if (typeof value.size !== 'number' || !Number.isFinite(value.size) || value.size < 0) {
    return { ok: false, reason: 'present_file_without_a_valid_size' }
  }
  return { ok: true }
}

/** A main/WAL/SHM set is structurally valid when every part is. */
export function validateIdentitySet(value: unknown): { ok: boolean; reason?: string } {
  if (!isRecord(value)) return { ok: false, reason: 'identity_set_not_an_object' }
  for (const part of ['main', 'wal', 'shm']) {
    const checked = validateFileIdentity(value[part])
    if (!checked.ok) return { ok: false, reason: `${part}:${checked.reason}` }
  }
  return { ok: true }
}

/** Two file identities are mechanically equal. A missing hash is never equality. */
export function mechanicallyEqualFileIdentity(left: unknown, right: unknown): boolean {
  if (!isRecord(left) || !isRecord(right)) return false
  if (left.present !== right.present) return false
  if (left.present !== true) return true
  if (typeof left.sha256 !== 'string' || typeof right.sha256 !== 'string') return false
  return left.device === right.device
    && left.inode === right.inode
    && left.size === right.size
    && left.sha256 === right.sha256
}

/** Two main/WAL/SHM sets are mechanically equal, part by part. */
export function mechanicallyEqualIdentitySet(left: unknown, right: unknown): boolean {
  if (!isRecord(left) || !isRecord(right)) return false
  return mechanicallyEqualFileIdentity(left.main, right.main)
    && mechanicallyEqualFileIdentity(left.wal, right.wal)
    && mechanicallyEqualFileIdentity(left.shm, right.shm)
}

/** A lock observation is well formed when it says WHAT it saw and WHEN. */
export function validateLockObservation(value: unknown): { ok: boolean; reason?: string } {
  if (!isRecord(value)) return { ok: false, reason: 'lock_observation_not_an_object' }
  if (typeof value.present !== 'boolean') return { ok: false, reason: 'lock_observation_present_missing' }
  if (typeof value.ownership !== 'string' || !value.ownership) return { ok: false, reason: 'lock_observation_ownership_missing' }
  if (typeof value.observedAt !== 'string' || !Number.isFinite(Date.parse(value.observedAt))) return { ok: false, reason: 'lock_observation_observed_at_invalid' }
  if (value.present === true && value.ownership === 'no_lock_present') return { ok: false, reason: 'lock_observation_contradicts_itself' }
  if (value.present === false && value.ownership !== 'no_lock_present') return { ok: false, reason: 'lock_observation_contradicts_itself' }
  if (value.present === false && (value.pid !== null || value.pidVisible !== false || value.acquiredAt !== null || value.nonce !== null)) {
    return { ok: false, reason: 'absent_lock_carries_owner_metadata' }
  }
  return { ok: true }
}

/** A holder observation is well formed when it says WHAT it could see and WHEN. */
export function validateHolderObservation(value: unknown): { ok: boolean; reason?: string } {
  if (!isRecord(value)) return { ok: false, reason: 'holder_observation_not_an_object' }
  if (typeof value.holderCount !== 'number' || !Number.isInteger(value.holderCount) || value.holderCount < 0) {
    return { ok: false, reason: 'holder_observation_count_invalid' }
  }
  if (typeof value.method !== 'string' || !value.method) return { ok: false, reason: 'holder_observation_method_missing' }
  if (typeof value.platform !== 'string' || !value.platform) return { ok: false, reason: 'holder_observation_platform_missing' }
  if (typeof value.namespaceComplete !== 'boolean') return { ok: false, reason: 'holder_observation_namespace_flag_missing' }
  if (typeof value.scanComplete !== 'boolean') return { ok: false, reason: 'holder_observation_scan_complete_missing' }
  if (typeof value.observedAt !== 'string' || !Number.isFinite(Date.parse(value.observedAt))) return { ok: false, reason: 'holder_observation_observed_at_invalid' }
  if (!isExactIdentity(value.databaseIdentity)) return { ok: false, reason: 'holder_observation_identity_not_exact' }
  return { ok: true }
}

/** Whether a holder scan can make a global quiescence claim for the resolved target. */
export function holderNamespaceComplete(input: {
  method: string
  scanComplete: boolean
  resolvedPath: string
  platform: string
}): boolean {
  return input.platform === 'linux' && input.method === 'proc_fd_scan' && input.scanComplete
    && !/^\/mnt\/[a-z]\//i.test(input.resolvedPath)
}

/** ENOENT is a normal /proc race; every other fd-stat failure leaves a blind spot. */
export function holderStatErrorMakesScanIncomplete(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT'
}

/** Classify a raw integrity output against the declared index names. */
export function classifyIntegrityOutputFromFacts(
  output: unknown,
  declaredIndexes: string[],
): { classification: string; indexNames: string[]; repairEligible: boolean } {
  const lines = Array.isArray(output) ? (output as unknown[]).map(String) : []
  const classified = classifyIntegrityOutput(lines, declaredIndexes)
  return {
    classification: classified.classification,
    indexNames: classified.indexNames,
    repairEligible: classified.repairEligible,
  }
}

/** The raw facts derived from an evidence record, without the caller's own claims. */
export interface RawFacts {
  record: Record<string, unknown>
  claimed: DeviceInodeStrings | null
  identityExact: boolean
  identityStable: boolean
  hashesComplete: boolean
  changedFlag: unknown
  lockAbsent: boolean
  holderConclusive: boolean
  backupCompleted: boolean
  backupReadable: boolean
  snapshotOk: boolean
  classificationAgrees: boolean
  noUnreadableTables: boolean
  exactlyOneIndexOnlyDefect: boolean
  classification: string
  defectIndexNames: string[]
  trust: DerivedTrustFacts
  storedTrust: Record<string, unknown> | null
  storedTrustAgrees: boolean
  capturedAtMs: number
  ageMs: number | null
}

/**
 * Derive the raw facts from an evidence record. This is the ONLY place that reads the
 * record's observations; the caller-supplied claims are checked against it separately.
 */
export function deriveRawFacts(evidence: unknown): RawFacts {
  const record = isRecord(evidence) ? evidence : {}

  const database = isRecord(record.database) ? record.database : {}
  const before = database.identityBefore
  const after = database.identityAfter
  const beforeChecked = validateIdentitySet(before)
  const afterChecked = validateIdentitySet(after)
  const identityStable = beforeChecked.ok && afterChecked.ok && mechanicallyEqualIdentitySet(before, after)

  const claimed = isExactIdentity({ device: database.device, inode: database.inode })
    ? { device: database.device as string, inode: database.inode as string }
    : null
  const mainBefore = isRecord(before) && isRecord(before.main) ? before.main : null
  const mainAfter = isRecord(after) && isRecord(after.main) ? after.main : null
  const beforeMainIdentity = isExactIdentity({ device: mainBefore?.device, inode: mainBefore?.inode })
    ? { device: mainBefore!.device as string, inode: mainBefore!.inode as string }
    : null
  const afterMainIdentity = isExactIdentity({ device: mainAfter?.device, inode: mainAfter?.inode })
    ? { device: mainAfter!.device as string, inode: mainAfter!.inode as string }
    : null
  const identityExact = claimed !== null && beforeMainIdentity !== null && afterMainIdentity !== null
    && claimed.device === beforeMainIdentity.device && claimed.inode === beforeMainIdentity.inode
    && claimed.device === afterMainIdentity.device && claimed.inode === afterMainIdentity.inode

  const hashesComplete = beforeChecked.ok && afterChecked.ok
  const changedFlag = database.changedDuringInspection

  const writerLock: Record<string, unknown> = isRecord(record.writerLock) ? record.writerLock : {}
  const lockBefore = validateLockObservation(writerLock.before)
  const lockAfter = validateLockObservation(writerLock.after)
  const lockBeforeFact = isRecord(writerLock.before) ? writerLock.before : {}
  const lockAfterFact = isRecord(writerLock.after) ? writerLock.after : {}
  const lockAbsent = lockBefore.ok && lockAfter.ok
    && lockBeforeFact.present === false && lockAfterFact.present === false
    && lockBeforeFact.ownership === 'no_lock_present' && lockAfterFact.ownership === 'no_lock_present'

  const holderBefore = validateHolderObservation(writerLock.holderBefore)
  const holderAfter = validateHolderObservation(writerLock.holderAfter)
  const holderBeforeFact = isRecord(writerLock.holderBefore) ? writerLock.holderBefore : {}
  const holderAfterFact = isRecord(writerLock.holderAfter) ? writerLock.holderAfter : {}
  const holderConclusive = holderBefore.ok && holderAfter.ok
    && holderBeforeFact.holderCount === 0 && holderAfterFact.holderCount === 0
    && holderBeforeFact.namespaceComplete === true
    && holderAfterFact.namespaceComplete === true
    && holderBeforeFact.scanComplete === true && holderAfterFact.scanComplete === true
    && holderBeforeFact.method === 'proc_fd_scan' && holderAfterFact.method === 'proc_fd_scan'
    && claimed !== null
    && isRecord(holderBeforeFact.databaseIdentity) && isRecord(holderAfterFact.databaseIdentity)
    && holderBeforeFact.databaseIdentity.device === claimed.device && holderBeforeFact.databaseIdentity.inode === claimed.inode
    && holderAfterFact.databaseIdentity.device === claimed.device && holderAfterFact.databaseIdentity.inode === claimed.inode

  const capture = isRecord(record.capture) ? record.capture : {}
  const captureStartedAtMs = Date.parse(String(capture.startedAt ?? ''))
  const captureCompletedAtMs = Date.parse(String(capture.completedAt ?? ''))
  const capturedAtMs = Date.parse(String(record.capturedAt ?? ''))
  const beforeTimes = [lockBeforeFact.observedAt, holderBeforeFact.observedAt].map((value) => Date.parse(String(value ?? '')))
  const afterTimes = [lockAfterFact.observedAt, holderAfterFact.observedAt].map((value) => Date.parse(String(value ?? '')))
  const captureTimelineValid = Number.isFinite(captureStartedAtMs) && Number.isFinite(captureCompletedAtMs)
    && Number.isFinite(capturedAtMs) && captureStartedAtMs <= captureCompletedAtMs && captureCompletedAtMs <= capturedAtMs
    && beforeTimes.every((value) => Number.isFinite(value) && value <= captureStartedAtMs)
    && afterTimes.every((value) => Number.isFinite(value) && value >= captureCompletedAtMs && value <= capturedAtMs)
  const backupCompleted = capture.backupCompleted === true && typeof capture.backupApi === 'string' && capture.backupApi.length > 0
  const backupReadable = capture.backupReadable === true && typeof capture.backupBytes === 'number' && capture.backupBytes > 0

  const snapshot = isRecord(record.snapshot) ? record.snapshot : {}
  const snapshotChecked = validateFileIdentity({ ...snapshot, present: true })
  const snapshotOk = snapshotChecked.ok && typeof snapshot.size === 'number' && snapshot.size > 0
    && capture.backupBytes === snapshot.size

  const declaredIndexes = Array.isArray(record.indexSchema)
    ? (record.indexSchema as Array<{ name?: unknown }>).map((entry) => String(entry?.name ?? '')).filter(Boolean)
    : []
  const integrity = isRecord(record.integrity) ? record.integrity : {}
  const storedClassification = isRecord(integrity.classification) ? integrity.classification : {}
  const recomputed = classifyIntegrityOutputFromFacts(integrity.output, declaredIndexes)
  const classificationAgrees = storedClassification.classification === recomputed.classification
    && Array.isArray(storedClassification.indexNames)
    && JSON.stringify([...(storedClassification.indexNames as string[])].sort()) === JSON.stringify([...recomputed.indexNames].sort())
    && storedClassification.repairEligible === recomputed.repairEligible
    && integrity.status === (recomputed.classification === 'integrity_ok' ? 'ok' : 'failed')
    && integrity.messageCount === (Array.isArray(integrity.output) ? integrity.output.length : -1)
  const unreadableTables = Array.isArray(integrity.unreadableTables) ? integrity.unreadableTables : null
  const noUnreadableTables = unreadableTables !== null && unreadableTables.length === 0
  const exactlyOneIndexOnlyDefect = recomputed.classification === 'index_only_defect'
    && recomputed.repairEligible
    && recomputed.indexNames.length === 1

  const trust: DerivedTrustFacts = {
    sourceIdentityStable: identityStable && changedFlag === false,
    sourceQuiescent: lockAbsent && holderConclusive && captureTimelineValid,
    holderObservationConclusive: holderConclusive,
    snapshotClassificationTrustworthy: classificationAgrees && noUnreadableTables
      && (recomputed.classification === 'integrity_ok' || recomputed.classification === 'index_only_defect'),
    backupCompleted,
    backupReadable,
  }

  const storedTrust = isRecord(record.trust) ? record.trust : null
  const storedTrustAgrees = storedTrust !== null
    && storedTrust.sourceIdentityStable === trust.sourceIdentityStable
    && storedTrust.sourceQuiescent === trust.sourceQuiescent
    && storedTrust.holderObservationConclusive === trust.holderObservationConclusive
    && storedTrust.snapshotClassificationTrustworthy === trust.snapshotClassificationTrustworthy
    && storedTrust.backupCompleted === trust.backupCompleted
    && storedTrust.backupReadable === trust.backupReadable

  return {
    record,
    claimed,
    identityExact,
    identityStable,
    hashesComplete,
    changedFlag,
    lockAbsent,
    holderConclusive,
    backupCompleted,
    backupReadable,
    snapshotOk,
    classificationAgrees,
    noUnreadableTables,
    exactlyOneIndexOnlyDefect,
    classification: recomputed.classification,
    defectIndexNames: recomputed.indexNames,
    trust,
    storedTrust,
    storedTrustAgrees,
    capturedAtMs,
    ageMs: Number.isFinite(capturedAtMs) ? Date.now() - capturedAtMs : null,
  }
}

/**
 * Re-derive the eligibility from the evidence chain's RAW facts.
 */
export function deriveEligibility(input: EligibilityInput): EligibilityVerdict {
  const reasons: string[] = []
  const record = isRecord(input.evidence) ? input.evidence : {}
  const facts = deriveRawFacts(input.evidence)
  const {
    claimed, identityExact, identityStable, hashesComplete, changedFlag, lockAbsent, holderConclusive,
    backupCompleted, backupReadable, snapshotOk, classificationAgrees, noUnreadableTables,
    exactlyOneIndexOnlyDefect, trust, storedTrust, storedTrustAgrees,
  } = facts

  const schemaAccepted = record.schemaVersion === INTEGRITY_EVIDENCE_SCHEMA
  if (!schemaAccepted) reasons.push('evidence_schema_not_accepted')

  const body = Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'evidenceBodySha256'))
  const bodyDigestOk = typeof record.evidenceBodySha256 === 'string'
    && digestOf(body) === record.evidenceBodySha256
  if (!bodyDigestOk) reasons.push('evidence_body_digest_mismatch')

  const fileDigestOk = typeof input.evidenceFileSha256 === 'string'
    && SHA256_HEX.test(input.evidenceFileSha256)
    && (input.expectedEvidenceFileSha256 === undefined
      || input.expectedEvidenceFileSha256 === null
      || input.evidenceFileSha256 === input.expectedEvidenceFileSha256)
  if (!fileDigestOk) reasons.push('evidence_file_digest_mismatch')

  if (!identityStable) reasons.push('evidence_identity_moved_or_is_invalid')
  if (!identityExact) reasons.push('evidence_claimed_identity_does_not_match_before_after')

  const claimedAgrees = input.claimedDatabaseIdentity === null || claimed === null
    ? false
    : input.claimedDatabaseIdentity.device === claimed.device && input.claimedDatabaseIdentity.inode === claimed.inode
  if (!claimedAgrees) reasons.push('claimed_identity_does_not_match_the_evidence')

  if (!hashesComplete) reasons.push('evidence_identity_hashes_incomplete')
  if (changedFlag !== false) reasons.push('evidence_records_movement_during_inspection')
  if (changedFlag === false && !identityStable) reasons.push('changed_during_inspection_flag_contradicts_the_identities')
  if (!lockAbsent) reasons.push('writer_lock_facts_missing_or_contradictory')
  if (!holderConclusive) reasons.push('holder_observation_inconclusive_or_not_quiet')
  if (!facts.trust.sourceQuiescent && facts.lockAbsent && facts.holderConclusive) reasons.push('capture_timeline_invalid_or_not_bracketed')
  if (!backupCompleted || !backupReadable) reasons.push('capture_results_do_not_prove_a_readable_backup')
  if (!snapshotOk) reasons.push('snapshot_identity_invalid')
  if (!classificationAgrees) reasons.push('stored_classification_does_not_match_the_recomputed_one')
  if (!noUnreadableTables) reasons.push('integrity_records_unreadable_tables')
  if (!exactlyOneIndexOnlyDefect) {
    reasons.push(`evidence_defect_not_exactly_one_index_only:${facts.classification}:${facts.defectIndexNames.length}`)
  }
  if (storedTrust !== null && !storedTrustAgrees) reasons.push('stored_trust_disagrees_with_the_derived_facts')

  const trustComplete = trust.sourceIdentityStable && trust.sourceQuiescent
    && trust.snapshotClassificationTrustworthy && trust.backupCompleted && trust.backupReadable

  const live = input.liveDatabaseIdentity
  const describesTarget = claimed !== null && live !== null
    && claimed.device === live.device && claimed.inode === live.inode
  if (!describesTarget) reasons.push('evidence_does_not_describe_this_database')

  // --- freshness ---------------------------------------------------------------------
  const ageMs = facts.ageMs === null ? null : input.now.getTime() - facts.capturedAtMs
  const fresh = ageMs !== null && ageMs >= 0 && ageMs <= input.maxEvidenceAgeMs
  if (!fresh) reasons.push('evidence_is_missing_stale_or_unreadable_timestamp')

  const repairCandidate = schemaAccepted && bodyDigestOk && identityExact && hashesComplete
    && identityStable && changedFlag === false && lockAbsent && exactlyOneIndexOnlyDefect
    && classificationAgrees && noUnreadableTables && snapshotOk && backupCompleted && backupReadable
  if (!repairCandidate) reasons.push('evidence_is_not_a_repair_candidate')

  const productionIndexRepairEligibility = repairCandidate
    && trustComplete
    && storedTrustAgrees
    && fileDigestOk
    && claimedAgrees
    && describesTarget
    && fresh
    && input.targetIsProduction
    && record.database !== null
    && isRecord(record.database)
    && record.database.isProduction === true
    && record.database.productionFlag === true
  if (!productionIndexRepairEligibility) reasons.push('not_trusted_for_production_repair')

  return {
    schemaAccepted,
    bodyDigestOk,
    fileDigestOk,
    identityExact,
    identityStable,
    hashesComplete,
    storedTrustAgrees,
    trust,
    trustComplete,
    classification: facts.classification,
    defectIndexNames: facts.defectIndexNames,
    exactlyOneIndexOnlyDefect,
    describesTarget,
    fresh,
    ageMs,
    repairCandidate,
    productionIndexRepairEligibility,
    reasons,
  }
}

/** The reasons a verdict is not a production repair, as one stable string. */
export function eligibilityReason(verdict: EligibilityVerdict): string {
  if (verdict.productionIndexRepairEligibility) return 'trusted_single_index_quiescent_capture'
  if (!verdict.repairCandidate) return 'evidence_is_not_a_repair_candidate'
  if (!verdict.trustComplete) return 'evidence_raw_facts_do_not_trust_the_capture'
  if (!verdict.fresh) return 'evidence_is_stale'
  if (!verdict.describesTarget) return 'evidence_does_not_describe_this_database'
  if (!verdict.fileDigestOk) return 'evidence_file_digest_mismatch'
  return 'not_a_production_target'
}
