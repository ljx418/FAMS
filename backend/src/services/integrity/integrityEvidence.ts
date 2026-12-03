/**
 * FSI-6A Codex final: the persisted database-integrity evidence, as the readiness view consumes
 * it.
 *
 * Readiness NEVER runs an integrity scan inline. A full `PRAGMA integrity_check` on a
 * multi-gigabyte database takes minutes; a REST or MCP request must not do that. Instead
 * the collector writes a signed evidence record, and this module READS it.
 *
 * The eligibility of a record is NOT decided here: it is decided by the ONE shared
 * predicate in `./eligibility.ts`, from the record's RAW FACTS, so the readiness view, the
 * plan builder and the executor cannot drift apart. This module adds only what the
 * readiness view owns: the FRESHNESS of the record and the INDEX SET it was taken against.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  deriveEligibility, eligibilityReason, INTEGRITY_EVIDENCE_SCHEMA, type DeviceInodeStrings, type EligibilityVerdict,
} from './eligibility.js'
import { deviceInodeOf, sha256OfFile } from './identity.js'

export { INTEGRITY_EVIDENCE_SCHEMA }

/**
 * How old an integrity record may be before the readiness view stops trusting it.
 *
 * Conservative by default: the production database is written continuously, so an index
 * record that is many hours old says little about the database as it is now. The value is
 * configurable for operators who collect evidence on a different cadence.
 */
export const DEFAULT_MAX_EVIDENCE_AGE_MS = 6 * 60 * 60 * 1000

export function maxEvidenceAgeMs(): number {
  const raw = process.env.FAMS_INTEGRITY_EVIDENCE_MAX_AGE_MS
  if (!raw || !raw.trim()) return DEFAULT_MAX_EVIDENCE_AGE_MS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_EVIDENCE_AGE_MS
  return parsed
}

export type IntegrityEvidenceStatus =
  | 'integrity_ok'
  | 'evidence_missing'
  | 'evidence_invalid'
  | 'evidence_stale'
  | 'evidence_expired'
  | 'evidence_database_mismatch'
  | 'evidence_untrusted'
  | 'defect_not_repair_eligible'
  | 'index_repair_required'

export interface IntegrityEvidenceState {
  status: IntegrityEvidenceStatus
  /** The single reason that blocks the production run, or null. */
  blockingReason: string | null
  classification: string | null
  indexNames: string[]
  repairEligible: boolean
  /** The SHAPE is repairable (one understood index-only defect). */
  repairCandidate: boolean
  /** The evidence TRUSTS this database and was captured in a quiescent window. */
  productionIndexRepairEligibility: boolean
  /** Why the eligibility is what it is, from the shared predicate. */
  eligibilityReason: string | null
  capturedAt: string | null
  /** The canonical JSON body digest of the record. */
  evidenceBodySha256: string | null
  /** The physical SHA256 of the evidence FILE. A different thing. */
  evidenceFileSha256: string | null
  messageCount: number | null
  evidencePath: string | null
  /** The configured maximum age. A CONSTANT: the readiness payload must not carry a
   *  time-derived value, or two reads in the same second would differ from each other. */
  evidenceMaxAgeMs: number
  trust: Record<string, unknown> | null
  details: Record<string, unknown>
}

const emptyState = (
  status: IntegrityEvidenceStatus,
  blockingReason: string | null,
  details: Record<string, unknown> = {},
): IntegrityEvidenceState => ({
  status,
  blockingReason,
  classification: null,
  indexNames: [],
  repairEligible: false,
  repairCandidate: false,
  productionIndexRepairEligibility: false,
  eligibilityReason: null,
  capturedAt: null,
  evidenceBodySha256: null,
  evidenceFileSha256: null,
  messageCount: null,
  evidencePath: null,
  evidenceMaxAgeMs: DEFAULT_MAX_EVIDENCE_AGE_MS,
  trust: null,
  details,
})

/** Where the collector writes the production evidence record. */
export function integrityEvidencePath(backendRoot: string): string {
  // The override is a deployment/test seam: it selects WHICH evidence record the readiness
  // view reads. It never changes what the evidence means.
  const override = process.env.FAMS_INTEGRITY_EVIDENCE_PATH
  if (override && override.trim()) return resolve(override.trim())
  return resolve(backendRoot, 'data/integrity-evidence/production-integrity-evidence.json')
}

export interface IntegrityEvidenceInputs {
  /** The live database path the evidence must describe. */
  databasePath: string | null
  /** The live database identity, exact: device and inode as decimal strings. */
  databaseIdentity: DeviceInodeStrings | null
  /** The live schema digest, computed by the caller with a cheap query. */
  currentSchemaDigest: string | null
  /** The live index-schema digest, computed by the caller with a cheap query. */
  currentIndexSchemaDigest?: string | null
  /** The backend root, used to locate the evidence record. */
  backendRoot: string
  /** Optional override, used by the acceptance tests. */
  evidencePath?: string | null
  /** The current time, injectable for the tests. */
  now?: Date
  /** The maximum age of the record. */
  maxEvidenceAgeMs?: number
}

/**
 * Read the persisted evidence and decide what it means for the production run.
 */
export function readIntegrityEvidenceState(inputs: IntegrityEvidenceInputs): IntegrityEvidenceState {
  const path = inputs.evidencePath ?? integrityEvidencePath(inputs.backendRoot)
  const now = inputs.now ?? new Date()
  const maxAge = inputs.maxEvidenceAgeMs ?? maxEvidenceAgeMs()
  if (!existsSync(path)) {
    return emptyState('evidence_missing', 'database_integrity_evidence_missing', { evidencePath: path })
  }
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    return emptyState('evidence_invalid', 'database_integrity_evidence_invalid', { evidencePath: path, reason: String(error) })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return emptyState('evidence_invalid', 'database_integrity_evidence_invalid', { evidencePath: path, reason: String(error) })
  }

  let evidenceFileSha256: string | null = null
  try { evidenceFileSha256 = sha256OfFile(path) } catch { evidenceFileSha256 = null }

  const record = (parsed ?? {}) as Record<string, unknown>
  const claimed = record.database && typeof record.database === 'object'
    ? (record.database as Record<string, unknown>)
    : null
  const claimedIdentity: DeviceInodeStrings | null = claimed
    && typeof claimed.device === 'string' && typeof claimed.inode === 'string'
    ? { device: claimed.device, inode: claimed.inode }
    : null

  // ONE shared predicate decides the eligibility, from the RAW facts.
  const verdict: EligibilityVerdict = deriveEligibility({
    evidence: parsed,
    evidenceFileSha256,
    expectedEvidenceFileSha256: null,
    claimedDatabaseIdentity: claimedIdentity,
    liveDatabaseIdentity: inputs.databaseIdentity,
    targetIsProduction: true,
    now,
    maxEvidenceAgeMs: maxAge,
  })

  const base = {
    classification: verdict.classification,
    indexNames: verdict.defectIndexNames,
    repairEligible: verdict.repairCandidate,
    repairCandidate: verdict.repairCandidate,
    productionIndexRepairEligibility: verdict.productionIndexRepairEligibility,
    eligibilityReason: eligibilityReason(verdict),
    capturedAt: typeof record.capturedAt === 'string' ? record.capturedAt : null,
    evidenceBodySha256: typeof record.evidenceBodySha256 === 'string' ? record.evidenceBodySha256 : null,
    evidenceFileSha256,
    messageCount: record.integrity && typeof record.integrity === 'object'
      ? Number((record.integrity as Record<string, unknown>).messageCount ?? 0)
      : null,
    evidencePath: path,
    evidenceMaxAgeMs: maxAge,
    trust: (record.trust ?? null) as Record<string, unknown> | null,
  }

  if (!verdict.schemaAccepted) {
    return {
      ...emptyState('evidence_invalid', 'database_integrity_evidence_invalid', {
        evidencePath: path,
        reason: `unexpected_schema:${String(record.schemaVersion)}`,
        expectedSchema: INTEGRITY_EVIDENCE_SCHEMA,
      }),
      ...base,
    }
  }
  if (!verdict.bodyDigestOk) {
    return {
      ...emptyState('evidence_invalid', 'database_integrity_evidence_invalid', {
        evidencePath: path, reason: 'evidence_body_digest_mismatch',
      }),
      ...base,
    }
  }
  if (!verdict.identityExact) {
    return {
      ...emptyState('evidence_invalid', 'database_integrity_evidence_invalid', {
        evidencePath: path, reason: 'evidence_identity_not_exact',
      }),
      ...base,
    }
  }
  if (!verdict.hashesComplete) {
    return {
      ...emptyState('evidence_untrusted', 'database_integrity_evidence_untrusted', {
        evidencePath: path, reason: 'evidence_identity_hashes_incomplete', verdictReasons: verdict.reasons,
      }),
      ...base,
    }
  }
  if (!verdict.describesTarget) {
    return {
      ...emptyState('evidence_database_mismatch', 'database_integrity_evidence_database_mismatch', {
        evidencePath: path,
        evidenceDatabase: claimed?.path ?? null,
        liveDatabase: inputs.databasePath,
        evidenceIdentity: claimedIdentity,
        liveIdentity: inputs.databaseIdentity,
      }),
      ...base,
    }
  }
  if (!verdict.trustComplete || !verdict.storedTrustAgrees) {
    return {
      ...emptyState('evidence_untrusted', 'database_integrity_evidence_untrusted', {
        evidencePath: path,
        trust: record.trust ?? null,
        derivedTrust: verdict.trust,
        verdictReasons: verdict.reasons,
      }),
      ...base,
    }
  }

  // FRESHNESS. A record that says "ok" is not valid forever because the index DDL did not
  // change: the data moved on.
  if (!verdict.fresh) {
    return {
      ...emptyState('evidence_expired', 'database_integrity_evidence_stale', {
        evidencePath: path,
        maxEvidenceAgeMs: maxAge,
        reason: verdict.ageMs === null || verdict.ageMs < 0 ? 'evidence_timestamp_invalid' : 'evidence_older_than_max_age',
      }),
      ...base,
    }
  }

  // The INDEXES it spoke about must still be exactly the indexes this database has.
  if (inputs.currentIndexSchemaDigest && record.indexSchemaDigest
    && inputs.currentIndexSchemaDigest !== record.indexSchemaDigest) {
    return {
      ...emptyState('evidence_stale', 'database_integrity_evidence_stale', {
        evidencePath: path,
        evidenceIndexSchemaDigest: record.indexSchemaDigest,
        currentIndexSchemaDigest: inputs.currentIndexSchemaDigest,
      }),
      ...base,
    }
  }
  if (!record.indexSchemaDigest && inputs.currentSchemaDigest && record.schemaDigest !== inputs.currentSchemaDigest) {
    return {
      ...emptyState('evidence_stale', 'database_integrity_evidence_stale', {
        evidencePath: path,
        evidenceSchemaDigest: record.schemaDigest,
        currentSchemaDigest: inputs.currentSchemaDigest,
      }),
      ...base,
    }
  }

  if (verdict.classification === 'integrity_ok') {
    return { ...emptyState('integrity_ok', null, { evidencePath: path, trust: record.trust }), ...base }
  }
  if (verdict.exactlyOneIndexOnlyDefect) {
    const index = verdict.defectIndexNames[0] ?? 'unknown'
    return {
      ...emptyState('index_repair_required', `database_integrity_index_repair_required:${index}`, {
        evidencePath: path, verdictReasons: verdict.reasons, trust: record.trust,
      }),
      ...base,
    }
  }
  return {
    ...emptyState('defect_not_repair_eligible', 'database_integrity_defect_not_repair_eligible', {
      evidencePath: path, verdictReasons: verdict.reasons, classification: verdict.classification, trust: record.trust,
    }),
    ...base,
  }
}

/** The exact identity of a path, for the readiness view to compare with the evidence. */
export function liveDatabaseIdentity(path: string | null): DeviceInodeStrings | null {
  if (!path) return null
  const identity = deviceInodeOf(path)
  return identity ? { device: identity.device, inode: identity.inode } : null
}
