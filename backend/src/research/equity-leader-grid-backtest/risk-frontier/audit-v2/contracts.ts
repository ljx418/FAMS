/**
 * ELG-E1V — the frozen type contracts of the session-boundary verifier.
 *
 * Every shape in this file is CLOSED: the published artifacts carry exactly these fields,
 * with no missing field and no extra field. The two limitation literals are the frozen
 * scope boundary of the whole Stage and they are published verbatim.
 */

import { ELG_E1_PERMISSIONS } from '../engine/types.js';

/** The contract version of this Stage. */
export const E1V_CONTRACT_VERSION = 'fams.elg-e1v.session-boundary-verifier.v1.0';

/** The schema version of the E1V root artifact. */
export const E1V_ARTIFACT_SCHEMA_VERSION = 'fams.elg-e1v.session-boundary-audit.v1';

/** The schema version of the E1V candidate report. */
export const E1V_REPORT_SCHEMA_VERSION = 'fams.elg-e1v.candidate-report.v1';

/** The stage identity of every E1V record. */
export const E1V_STAGE_ID = 'ELG-E1V';

/** The twenty closed acceptance check identifiers. */
export const E1V_CHECK_IDS = Object.freeze([
  'E1V-01',
  'E1V-02',
  'E1V-03',
  'E1V-04',
  'E1V-05',
  'E1V-06',
  'E1V-07',
  'E1V-08',
  'E1V-09',
  'E1V-10',
  'E1V-11',
  'E1V-12',
  'E1V-13',
  'E1V-14',
  'E1V-15',
  'E1V-16',
  'E1V-17',
  'E1V-18',
  'E1V-19',
  'E1V-20',
] as const);

/** One acceptance check identifier. */
export type ElgE1vCheckId = (typeof E1V_CHECK_IDS)[number];

/** The frozen limitation literal of the absent per-fill engine observer. */
export const E1V_LIMITATION_NO_PER_FILL_OBSERVER = 'NO_PER_FILL_ENGINE_OBSERVER';

/** The frozen limitation literal of the declared chain membership. */
export const E1V_LIMITATION_CHAIN_DECLARED_CONTEXT = 'CHAIN_MEMBERSHIP_IS_DECLARED_CONTEXT';

/** The frozen provenance literal of a predicted sell transition. */
export const E1V_PREDICTION_PROVENANCE =
  'INDEPENDENT_VERIFIER_PREDICTION_NOT_ENGINE_OBSERVATION';

/** The frozen result literal of the M07 non-observability demonstration. */
export const E1V_M07_RESULT = 'NOT_OBSERVABLE_WITH_IMMUTABLE_ENGINE';

/** The frozen permission block: every permission is false. */
export const E1V_PERMISSIONS = ELG_E1_PERMISSIONS;

/** One observed or predicted lot, in the exact contract shape. */
export interface ElgE1vLotContext {
  readonly lotId: string;
  readonly symbol: string;
  readonly sleeve: string;
  readonly chainId: string | null;
  readonly qty: number;
  readonly settledQty: number;
  readonly acquiredSessionIndex: number;
  readonly settlesAtSessionIndex: number | null;
  readonly rawCostBasisFen: number;
  readonly allocatedBuyCostFen: number;
  readonly signalCostFen: number;
  readonly realizedPnlFen: number;
}

/** One observed chain context, in the exact contract shape. */
export interface ElgE1vChainContext {
  readonly chainId: string;
  readonly symbol: string;
  readonly kind: string;
  readonly parentChainId: string | null;
  readonly parentOrderId: string | null;
  readonly childOrderId: string | null;
  readonly rebuyOrderId: string | null;
  readonly boundLotIds: string[];
  readonly parentFilledQty: number;
  readonly soldQty: number;
  readonly parentBasisFen: number;
  readonly parentNotionalFen: number;
  readonly realizedPnlFen: number;
  readonly state: string;
}

/** One predicted lot allocation of a sell transition. */
export interface ElgE1vSellAllocation {
  readonly lotId: string;
  readonly preQty: number;
  readonly preSettledQty: number;
  readonly consumedQty: number;
  readonly postQty: number;
  readonly postSettledQty: number;
  readonly rawBasisAllocatedFen: number;
  readonly buyCostAllocatedFen: number;
  readonly predictedRealizedPnlFen: number;
  readonly postRawBasisFen: number;
  readonly postBuyCostFen: number;
  readonly predictedPostRealizedPnlFen: number;
}

/** The selection mode of a predicted sell transition. */
export type ElgE1vSelectionMode = 'FULL_SLEEVE_FIFO' | 'DECLARED_CHAIN_FIFO';

/** One predicted sell transition. */
export interface ElgE1vPredictedSellTransition {
  readonly fillId: string;
  readonly orderId: string;
  readonly sessionIndex: number;
  readonly symbol: string;
  readonly sleeve: string;
  readonly declaredChainId: string | null;
  readonly selectionMode: ElgE1vSelectionMode;
  readonly orderedEligibleLotIds: string[];
  readonly reportedBoundLotIds: string[];
  readonly allocations: ElgE1vSellAllocation[];
  readonly totalQty: number;
  readonly totalRawBasisFen: number;
  readonly totalBuyCostFen: number;
  readonly totalRealizedPnlFen: number;
  readonly provenance: string;
}

/** One check result. */
export interface ElgE1vCheck {
  readonly checkId: ElgE1vCheckId;
  readonly passed: boolean;
  readonly sessionIndex: number | null;
  readonly detailCode: string;
}

/** One session boundary of the audit. */
export interface ElgE1vSessionBoundary {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly isCanonicalSession: boolean;
  readonly priorObservedLots: ElgE1vLotContext[];
  readonly priorObservedChains: ElgE1vChainContext[];
  readonly newEngineEvents: readonly Record<string, unknown>[];
  readonly observedLots: ElgE1vLotContext[];
  readonly observedChains: ElgE1vChainContext[];
  readonly predictedLots: ElgE1vLotContext[];
  readonly predictedSellTransitions: ElgE1vPredictedSellTransition[];
  readonly checks: ElgE1vCheck[];
}

/** The identity block of the root artifact. */
export interface ElgE1vInputIdentity {
  readonly engineSourceTreeSha256: string;
  readonly engineContractSha256: string;
  readonly fixtureSha256: string;
  readonly e1PayloadTreeSha256: string;
  readonly auditSourceTreeSha256: string;
  readonly contractSha256: string;
}

/** The final observed state block of the root artifact. */
export interface ElgE1vFinalObservedState {
  readonly lots: ElgE1vLotContext[];
  readonly chains: ElgE1vChainContext[];
  readonly totalFillRealizedPnlFen: number;
  readonly totalLotRealizedPnlFen: number;
}

/** The verification block of the root artifact. */
export interface ElgE1vVerificationBlock {
  readonly passed: boolean;
  readonly checkCount: number;
  readonly failedCheckIds: string[];
  readonly firstDivergentSessionIndex: number | null;
  readonly economicSha256: string;
}

/** The E1V root artifact of one fixture. */
export interface ElgE1vRootArtifact {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly fixtureId: string;
  readonly inputIdentity: ElgE1vInputIdentity;
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly engineEvents: readonly Record<string, unknown>[];
  readonly sessionBoundaries: ElgE1vSessionBoundary[];
  readonly finalObservedState: ElgE1vFinalObservedState;
  readonly verification: ElgE1vVerificationBlock;
  readonly limitations: readonly string[];
}

/** The command result record of the candidate report. */
export interface ElgE1vCommandRecord {
  readonly command: string;
  readonly phase: 'PRE_PUBLICATION' | 'PUBLICATION' | 'POST_PUBLICATION';
  readonly execution:
    | 'IN_PROCESS'
    | 'EXTERNAL_COMPLETED'
    | 'IN_PROCESS_EQUIVALENT_BEFORE_SEAL';
  readonly exitCode: number | null;
  readonly observedBy: string;
  readonly note: string;
}

/** The candidate report JSON of the E1V Stage. */
export interface ElgE1vCandidateReport {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly status: string;
  readonly changedFiles: string[];
  readonly commands: ElgE1vCommandRecord[];
  readonly counts: Record<string, number>;
  readonly hashes: Record<string, string>;
  readonly failedCheckIds: string[];
  readonly forbiddenActionCounters: Record<string, number>;
  readonly knownLimitations: string[];
  readonly nextGate: string;
}

/** The state of an attempt reservation. */
export type ElgE1vReservationState = 'RESERVED' | 'COMMITTED' | 'ABORTED';

/** The attempt reservation record. */
export interface ElgE1vReservation {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly targetRelativePath: string;
  readonly nonce: string;
  readonly createdAt: string;
  readonly contractSha256: string;
  readonly sourceTreeSha256: string;
  readonly state: ElgE1vReservationState;
}

/** The candidate seal record. */
export interface ElgE1vSeal {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly payloadTreeSha256: string;
  readonly sha256SumsSha256: string;
  readonly contractSha256: string;
  readonly sourceTreeSha256: string;
  readonly reservationSha256: string;
  readonly prePublicationPassed: boolean;
  readonly postPublicationPassed: boolean;
}

/** The frozen forbidden-action counters of the candidate report. */
export const E1V_FORBIDDEN_ACTION_COUNTERS: readonly string[] = Object.freeze([
  'networkAttempts',
  'credentialReads',
  'providerCalls',
  'd1ValueReads',
  'historicalReplaySessions',
  'performanceRows',
  'rf1Executions',
  'rf2Changes',
  'ux1Changes',
  'apiChanges',
  'frontendChanges',
  'productionDatabaseReads',
  'productionServiceCalls',
  'prismaCalls',
  'migrations',
  'schedulerChanges',
  'mcpChanges',
  'brokerCalls',
  'orderTransmissions',
  'capitalAllocations',
  'deployments',
  'holdOutReads',
  'engineEdits',
  'packageAliasChanges',
  'previousAttemptMutations',
  'temporaryWritesOutsideTheAllowlist',
]);

/**
 * The historical C0 write-boundary violation.
 *
 * R1 (review 58 F9): the consumed C0 execution wrote FIFTEEN temporary debug and log
 * files under the OS temporary directory, outside the frozen allowlist. The violation is
 * DISCLOSED and counted; it is never zeroed. The R1 execution writes every temporary
 * artifact under `work/ELG-E1V/**`.
 */
export const E1V_HISTORICAL_C0_TEMPORARY_WRITES = 15;

/**
 * The minimum directly observed historical R1 write-boundary violations.
 *
 * Final review 62 records nine retained `/tmp` logs and one observed deleted debug file.
 * The count is deliberately a lower bound: historical evidence is disclosed, never erased
 * or represented as a clean current-attempt counter.
 */
export const E1V_HISTORICAL_R1_TEMPORARY_WRITES = 10;
