/**
 * FSI-6A Codex final: build the repair plan for ONE index, bound to everything it depends on.
 *
 * The plan is DATA. It names an index; it never carries SQL. The executor derives the
 * `REINDEX` statement itself from the allowlisted identifier, so a tampered plan cannot
 * smuggle a statement into the database.
 *
 * Every fact in the plan is REBUILT from the referenced snapshot by the shared read-only
 * builder, so the plan and the snapshot can never drift apart.
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { canonicalJson, digestOf, reindexStatementFor, sha256 } from '../../src/services/integrity/databaseIntegrity.js'
import {
  deriveEligibility, eligibilityReason, INDEX_REPAIR_PLAN_SCHEMA, INTEGRITY_EVIDENCE_SCHEMA,
} from '../../src/services/integrity/eligibility.js'
import { exactFileIdentity, sha256OfFile } from '../../src/services/integrity/identity.js'
import { rebuildSnapshotFacts } from './snapshotFacts.js'

const valueAfter = (name: string) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const evidencePath = valueAfter('--evidence')
const outputPath = valueAfter('--output')
const maxAgeArgument = valueAfter('--max-age-ms')
if (!evidencePath || !outputPath) {
  console.error('usage: fsi6a/build-index-repair-plan.ts --evidence <evidence.json> --output <plan.json> [--max-age-ms <n>]')
  process.exit(2)
}
const maxEvidenceAgeMs = maxAgeArgument ? Number(maxAgeArgument) : 6 * 60 * 60 * 1000
if (!Number.isFinite(maxEvidenceAgeMs) || maxEvidenceAgeMs <= 0) {
  console.error('fsi6a_max_age_invalid')
  process.exit(2)
}

const main = () => {
  const evidenceFile = resolve(evidencePath)
  const raw = readFileSync(evidenceFile, 'utf8')
  const evidence = JSON.parse(raw) as any
  if (evidence.schemaVersion !== INTEGRITY_EVIDENCE_SCHEMA) {
    throw new Error(`fsi6a_evidence_schema_not_accepted:${evidence.schemaVersion}`)
  }
  const { evidenceBodySha256, ...evidenceCore } = evidence
  if (digestOf(evidenceCore) !== evidenceBodySha256) throw new Error('fsi6a_evidence_body_digest_mismatch')
  const evidenceFileSha256 = sha256OfFile(evidenceFile)

  // The eligibility is derived by the ONE shared predicate, from the RAW facts.
  const verdict = deriveEligibility({
    evidence,
    evidenceFileSha256,
    expectedEvidenceFileSha256: null,
    claimedDatabaseIdentity: { device: String(evidence.database.device), inode: String(evidence.database.inode) },
    liveDatabaseIdentity: { device: String(evidence.database.device), inode: String(evidence.database.inode) },
    targetIsProduction: evidence.database.isProduction === true,
    now: new Date(),
    maxEvidenceAgeMs,
  })
  if (!verdict.schemaAccepted) throw new Error('fsi6a_evidence_schema_not_accepted')
  if (!verdict.bodyDigestOk) throw new Error('fsi6a_evidence_body_digest_mismatch')
  if (!verdict.identityExact) throw new Error('fsi6a_evidence_identity_not_exact')
  if (!verdict.hashesComplete) throw new Error('fsi6a_evidence_identity_hashes_incomplete')
  if (!verdict.fileDigestOk) throw new Error('fsi6a_evidence_file_digest_missing_or_invalid')
  if (!verdict.fresh) throw new Error('fsi6a_evidence_is_stale')
  if (!verdict.trustComplete) throw new Error('fsi6a_evidence_trust_incomplete')
  if (!verdict.describesTarget) throw new Error('fsi6a_evidence_does_not_describe_this_database')
  if (!verdict.exactlyOneIndexOnlyDefect) {
    throw new Error(`fsi6a_defect_not_exactly_one_index_only:${verdict.classification}:${verdict.defectIndexNames.length}`)
  }
  if (verdict.storedTrustAgrees === false) throw new Error('fsi6a_stored_trust_disagrees_with_the_derived_facts')
  if (evidence.database.isProduction === true && !verdict.productionIndexRepairEligibility) {
    throw new Error('fsi6a_production_evidence_not_eligible_for_plan')
  }

  const indexName = verdict.defectIndexNames[0]!

  // The backup the evidence was taken from must still be the file that was inspected.
  const snapshotPath = resolve(evidence.snapshot.path)
  const snapshotStat = statSync(snapshotPath)
  const snapshotIdentity = exactFileIdentity(snapshotPath)
  const snapshotDigest = sha256OfFile(snapshotPath)
  if (snapshotIdentity.device !== String(evidence.snapshot.device)
    || snapshotIdentity.inode !== String(evidence.snapshot.inode)) {
    throw new Error('fsi6a_snapshot_exact_identity_mismatch')
  }
  if (snapshotDigest !== evidence.snapshot.sha256) throw new Error('fsi6a_snapshot_digest_mismatch')
  if (snapshotStat.size !== evidence.snapshot.size) throw new Error('fsi6a_snapshot_size_mismatch')

  // Every fact the plan carries is REBUILT from the snapshot.
  const facts = rebuildSnapshotFacts(snapshotPath)
  if (JSON.stringify(facts.integrityOutput) !== JSON.stringify(evidence.integrity.output)) {
    throw new Error('fsi6a_rebuilt_integrity_output_does_not_reproduce_the_evidence')
  }
  if (facts.schemaDigest !== evidence.schemaDigest || facts.indexSchemaDigest !== evidence.indexSchemaDigest) {
    throw new Error('fsi6a_rebuilt_schema_facts_do_not_match_the_evidence')
  }
  if (JSON.stringify(facts.tableDigests) !== JSON.stringify(evidence.tableDigests)) {
    throw new Error('fsi6a_rebuilt_protected_tables_do_not_match_the_evidence')
  }
  if (facts.classification.classification !== verdict.classification) {
    throw new Error(`fsi6a_rebuilt_classification_differs:${facts.classification.classification}`)
  }
  const rebuiltIndex = facts.indexes.find((entry) => entry.name === indexName)
  if (!rebuiltIndex) throw new Error(`fsi6a_index_not_declared_in_the_snapshot:${indexName}`)
  const targetTable = facts.tableDigests[rebuiltIndex.tableName]
  if (!targetTable) throw new Error(`fsi6a_target_table_missing_from_the_snapshot:${rebuiltIndex.tableName}`)

  const planBody = {
    schemaVersion: INDEX_REPAIR_PLAN_SCHEMA,
    createdAt: new Date().toISOString(),
    // The evidence must still be FRESH when the plan runs.
    maxEvidenceAgeMs,
    evidenceCapturedAt: evidence.capturedAt,
    indexes: [{
      name: rebuiltIndex.name,
      tableName: rebuiltIndex.tableName,
      ddl: rebuiltIndex.ddl,
      rootPage: rebuiltIndex.rootPage,
      tableDdl: facts.tableDdl[rebuiltIndex.tableName] ?? null,
      tableRowCount: targetTable.rowCount,
      tableEconomicDigest: targetTable.digest,
    }],
    expectedCommands: [reindexStatementFor(indexName)],
    mutation: { insert: 0, update: 0, delete: 0, statement: 'REINDEX' },
    source: {
      databasePath: evidence.database.path,
      device: evidence.database.device,
      inode: evidence.database.inode,
      isProduction: evidence.database.isProduction === true,
      // The identity the plan SIGNS. The executor requires the target to still be exactly
      // this database when it runs, BEFORE it opens it.
      signedIdentity: evidence.database.identityBefore,
      signedIdentityAfter: evidence.database.identityAfter,
      // Whether the signed identity was captured in a QUIESCENT window.
      quiescent: verdict.trustComplete,
      identityStable: verdict.trust.sourceIdentityStable,
    },
    backup: {
      path: snapshotPath,
      device: snapshotIdentity.device,
      inode: snapshotIdentity.inode,
      size: snapshotIdentity.size,
      sha256: snapshotDigest,
      method: evidence.snapshot.method,
    },
    evidence: {
      path: evidenceFile,
      // The canonical JSON body digest of the evidence and the physical SHA256 of the
      // evidence FILE. They are different things and are named differently on purpose.
      bodySha256: evidenceBodySha256,
      fileSha256: evidenceFileSha256,
      schemaVersion: evidence.schemaVersion,
      capturedAt: evidence.capturedAt,
      classification: verdict.classification,
      messageCount: evidence.integrity.messageCount,
      indexNames: verdict.defectIndexNames,
      trust: evidence.trust ?? null,
    },
    snapshotFacts: {
      integrityOutputSha256: sha256(JSON.stringify(facts.integrityOutput)),
      messageCount: facts.integrityOutput.length,
      indexSchemaDigest: facts.indexSchemaDigest,
      schemaDigest: facts.schemaDigest,
      contentFingerprint: facts.contentFingerprint,
      allTableDigests: facts.allTableDigests,
    },
    protectedTableDigests: facts.tableDigests,
    // The shape is repairable ...
    repairCandidate: verdict.repairCandidate,
    // ... but production eligibility needs a QUIESCENT capture, and only a human may open
    // that gate. Both values are DERIVED by the shared predicate; the executor re-derives
    // them and refuses a plan whose stored values disagree.
    productionIndexRepairEligibility: verdict.productionIndexRepairEligibility,
    productionIndexRepairEligibilityReason: eligibilityReason(verdict),
    eligibilityDerivation: {
      repairCandidate: verdict.repairCandidate,
      productionIndexRepairEligibility: verdict.productionIndexRepairEligibility,
      trustComplete: verdict.trustComplete,
      exactlyOneIndexOnlyDefect: verdict.exactlyOneIndexOnlyDefect,
      describesTarget: verdict.describesTarget,
      fresh: verdict.fresh,
      reasons: verdict.reasons,
    },
  }
  const planSha256 = digestOf(planBody)
  const plan = { ...planBody, planSha256 }
  writeFileSync(resolve(outputPath), `${JSON.stringify(plan, null, 2)}\n`)
  console.log(JSON.stringify({
    status: 'plan_created',
    outputPath: resolve(outputPath),
    indexNames: verdict.defectIndexNames,
    expectedCommands: plan.expectedCommands,
    tables: (plan.indexes as Array<{ tableName: string; tableRowCount: number }>).map((entry) => ({ table: entry.tableName, rows: entry.tableRowCount })),
    mutation: plan.mutation,
    repairCandidate: plan.repairCandidate,
    productionIndexRepairEligibility: plan.productionIndexRepairEligibility,
    productionIndexRepairEligibilityReason: plan.productionIndexRepairEligibilityReason,
    contentFingerprint: plan.snapshotFacts.contentFingerprint,
    maxEvidenceAgeMs: plan.maxEvidenceAgeMs,
    planSha256,
    canonicalPlanSha256: sha256(canonicalJson(planBody)),
  }, null, 2))
}

main()
