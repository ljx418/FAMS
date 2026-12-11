/**
 * ELG-ER0 — the cumulative trial ledger.
 *
 * The ledger is the multiple-testing denominator of the campaign. It is FROZEN here and it
 * is CUMULATIVE: a later Stage APPENDS its rows and never replaces or removes a row. A
 * renamed Stage, a renamed run id or a withdrawn publication does NOT reset the ledger.
 *
 * The initial ledger carries the rows the campaign contract §10 names explicitly:
 *
 *   - the rejected `ELG-BTUX-E0` C0 and R1;
 *   - the deleted-C0 evidence tombstone;
 *   - every withdrawn or blocked candidate of that attempt sequence;
 *   - the preregistered D3 and D4 hypotheses;
 *   - the eight findings of the first ELG Reality Checker review.
 *
 * ER0 appends its own candidate row. The artifact digests of that row are carried by the
 * attempt SEAL, not by the payload: the payload digest is exactly the value being sealed,
 * so it cannot appear inside itself.
 */

import { canonicalDigest } from './canonical.js';

/** The initiative identity of the ledger. */
export const ELG_ER0_LEDGER_INITIATIVE_ID = 'ELG-BTUX' as const;

/** The closed enum of the ledger entry types. */
export const ELG_ER0_LEDGER_ENTRY_TYPES = Object.freeze([
  'CANDIDATE',
  'REVIEW',
  'CORRECTION',
  'WITHDRAWAL',
  'BLOCK',
  'ACCEPTED_NEGATIVE',
  'ACCEPTED_POSITIVE',
] as const);

/** The closed enum of the ledger entry statuses. */
export const ELG_ER0_LEDGER_STATUSES = Object.freeze([
  'OPEN',
  'CLOSED_ACCEPTED_NEGATIVE',
  'CLOSED_ACCEPTED_POSITIVE',
  'CLOSED_WITHDRAWN',
  'CLOSED_BLOCKED',
  'CLOSED_REJECTED',
] as const);

/** The closed enum of the result classifications. */
export const ELG_ER0_LEDGER_RESULT_CLASSIFICATIONS = Object.freeze([
  'PENDING',
  'REJECTED',
  'WITHDRAWN',
  'EVIDENCE_LOST',
  'BLOCKED_EXTERNAL',
  'MATERIAL_CONTRACT_GAPS',
  'TECHNICALLY_VERIFIED',
  'ACCEPTED_NEGATIVE',
  'ACCEPTED_POSITIVE',
] as const);

/** The closed enum of the evidence profiles of the campaign. */
export const ELG_ER0_EVIDENCE_PROFILES = Object.freeze([
  'DEVELOPMENT_REPLAY',
  'SEALED_RECENT_HOLDOUT',
  'FORWARD_AFTER_PREDICTION',
] as const);

/** The closed enum of the hypothesis families of the campaign. */
export const ELG_ER0_HYPOTHESIS_FAMILIES = Object.freeze([
  'base-control',
  'grid-overlay',
  'active-risk-policy',
  'passive-qualification',
  'campaign-governance',
] as const);

/** One ledger entry. */
export interface ElgEr0LedgerEntry {
  readonly ledgerEntryId: string;
  readonly initiativeId: string;
  readonly hypothesisFamily: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly entryType: string;
  /** the arm or policy this entry belongs to; null for a row that belongs to no arm */
  readonly armOrPolicyId: string | null;
  readonly parameterization: Readonly<Record<string, unknown>>;
  readonly evidenceProfile: string;
  readonly status: string;
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly inputHashes: readonly string[];
  readonly artifactHashes: readonly string[];
  readonly resultClassification: string;
  readonly negativeFindings: readonly string[];
  readonly withdrawalOrBlockReason: string | null;
  readonly sourceRefs: readonly string[];
  readonly parentEntryIds: readonly string[];
  readonly countsTowardSearchBudget: boolean;
}

/** The ledger manifest. */
export interface ElgEr0TrialLedger {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly initiativeId: string;
  readonly ledgerId: string;
  readonly entryTypes: readonly string[];
  readonly statuses: readonly string[];
  readonly resultClassifications: readonly string[];
  readonly evidenceProfiles: readonly string[];
  readonly hypothesisFamilies: readonly string[];
  readonly requiredEntryFields: readonly string[];
  readonly cumulativeRule: string;
  readonly entries: readonly ElgEr0LedgerEntry[];
  readonly entryCount: number;
  readonly countsTowardSearchBudgetCount: number;
  readonly entryIdSetSha256: string;
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** The eight findings of the first ELG Reality Checker review, verbatim in substance. */
export const ELG_ER0_REALITY_CHECKER_FINDINGS = Object.freeze([
  'F1: the accepted ARC-1/C4/D3/D4 inputs were not hash-pinned before implementation',
  'F2: ER0 could overwrite the rejected E0 source and had broad dirty shared allowlists',
  'F3: the "immutable" publication was not mechanically specified and overstated filesystem protection',
  'F4: the active drawdown state machine left peak, priority, cooldown, blocked liquidation and recovery ambiguous',
  'F5: the metrics, censoring, Pareto and marginal-return formulas could have been chosen by the implementer',
  'F6: the relation between the 48 cells, the cost stresses and the passive labels was not an exact set',
  'F7: the initial capital and the complete D3/D4 economics were implicit',
  'F8: the dormant prompt conflicted with the no-performance and the allowlist boundaries',
]);

/** The source refs of the Reality Checker review. */
const REALITY_CHECKER_REFS = Object.freeze([
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/15_ELG_RISK_FRONTIER_REALITY_CHECK_REPORT.md',
]);

/** The source refs of the rejected E0 attempt sequence. */
const E0_REFS = Object.freeze([
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/04_ELG_E0_C0_CANDIDATE_REPORT.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/05_ELG_E0_C0_CODEX_REVIEW.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/08_ELG_E0_R1_CANDIDATE_REPORT.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/09_ELG_E0_R1_FINAL_CODEX_REVIEW.md',
]);

/** The source refs of the ER0 campaign governance documents. */
const ER0_REFS = Object.freeze([
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/11_ELG_RISK_FRONTIER_SERIAL_CAMPAIGN_CONTRACT.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/12_ELG_RISK_FRONTIER_CLAUDECODE_LONG_RUN_PROMPT.md',
]);

/** The source refs of the ER0 C0 consolidated review and of the R1 package. */
const ER0_R1_REFS = Object.freeze([
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/16_ELG_ER0_C0_CANDIDATE_REPORT.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/27_ELG_ER0_C0_CODEX_REVIEW.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/28_ELG_ER0_R1_CONTRACT_AMENDMENT.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/29_ELG_ER0_R1_CLAUDECODE_PROMPT.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/30_ELG_ER0_R1_ACTIVATION_RECEIPT.md',
]);

/** The source refs of the R1 final review and workflow-owned root-cause correction. */
const ER0_CODEX_FIX_REFS = Object.freeze([
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/31_ELG_ER0_R1_CANDIDATE_REPORT.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/32_ELG_ER0_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/33_ELG_ER0_CODEX_FIX_ACTIVATION_RECEIPT.md',
]);

/**
 * The eight findings of the ER0 C0 consolidated Codex review.
 *
 * The rows are appended, parent-linked, and they do NOT create a new alpha trial: a
 * review and a correction never open a new search budget.
 */
export const ELG_ER0_C0_REVIEW_FINDINGS = Object.freeze([
  'F1: the seal and the reservation trust metadata are not verified',
  'F2: the filesystem publication protocol is not the frozen no-follow/exact-identity protocol',
  'F3: a legitimate checkpoint transition makes the candidate unverifiable',
  'F4: the rejected-E0 exact path-set verification is synthetic',
  'F5: the BRAKE state cannot reach the depth or the duration exit',
  'F6: the risk-decision schema rejects the legal gradual rebuild values',
  'F7: the independently enumerated fields do not enforce the frozen tuple identities',
  'F8: the data-unit contract cannot encode the D1 facts',
]);

/**
 * Build the seeded cumulative trial ledger.
 *
 * Every row is a HISTORICAL FACT of this campaign. The rows are appended in a fixed
 * order and their ids are stable.
 */
export function buildTrialLedger(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgEr0TrialLedger {
  const entries: ElgEr0LedgerEntry[] = [];

  entries.push({
    ledgerEntryId: 'TL-ELG-E0-C0-CANDIDATE',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-BTUX-E0',
    attempt: 'C0',
    entryType: 'CANDIDATE',
    armOrPolicyId: null,
    parameterization: {
      runId: 'elg-e0-518019d957f97bc4',
      packageRole: 'elg_btux_e0_denominator_package',
      attempt: 'C0',
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'CLOSED_WITHDRAWN',
    openedAt: '2026-10-17T00:00:00+08:00',
    closedAt: '2026-11-02T00:00:00+08:00',
    inputHashes: [
      '5cb8dc52143fb51dd1e8758b36fcf15b4b0c2ffbc0b3c0bd0a7523d84eb8a4a0',
      '91080d6d57dc7c061ba3aa95d39595a0f2ec0cb7c315508720f36226a6ad2c69',
    ],
    artifactHashes: ['722e1b4dcd573a8b540758eda1064921f98a6bd7a8693382dfd84903885f4511'],
    resultClassification: 'EVIDENCE_LOST',
    negativeFindings: [
      'the consumed C0 scratch package was deleted before the R1 build; the exact bytes are unavailable and cannot be regenerated',
    ],
    withdrawalOrBlockReason:
      'the consumed C0 scratch package was deleted before the R1 build; the tombstone preserves the event and the recorded identities only',
    sourceRefs: E0_REFS.slice(0, 2).slice().sort(),
    parentEntryIds: [],
    countsTowardSearchBudget: true,
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-E0-C0-EVIDENCE-LOSS-TOMBSTONE',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-BTUX-E0',
    attempt: 'C0',
    entryType: 'WITHDRAWAL',
    armOrPolicyId: null,
    parameterization: {
      runId: 'elg-e0-518019d957f97bc4',
      incidentAction: 'rm -rf backend/data/research/equity-leader-grid-backtest/scratch',
      restoresOriginalBytes: false,
      originalBytesAvailable: false,
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'CLOSED_WITHDRAWN',
    openedAt: '2026-11-02T00:00:00+08:00',
    closedAt: '2026-11-02T00:00:00+08:00',
    inputHashes: ['825fc074ef23cf5fd8c41c60d40d8e717a4f83fdc6c6fac11df2ec402d174f0d'],
    artifactHashes: ['825fc074ef23cf5fd8c41c60d40d8e717a4f83fdc6c6fac11df2ec402d174f0d'],
    resultClassification: 'EVIDENCE_LOST',
    negativeFindings: [
      'the tombstone preserves the evidence-loss event and the recorded identities only; it is not candidate evidence and must never be used as one',
    ],
    withdrawalOrBlockReason: 'the deleted C0 package is not recoverable and is not replaced by this campaign',
    sourceRefs: [
      'backend/data/research/equity-leader-grid-backtest/scratch/elg-e0-518019d957f97bc4/C0_EVIDENCE_LOSS_TOMBSTONE.json',
    ],
    parentEntryIds: ['TL-ELG-E0-C0-CANDIDATE'],
    countsTowardSearchBudget: true,
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-E0-R1-CANDIDATE',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-BTUX-E0',
    attempt: 'R1',
    entryType: 'CANDIDATE',
    armOrPolicyId: null,
    parameterization: {
      runId: 'elg-e0-r1-6fbe98f3ab09b189',
      packageRole: 'elg_btux_e0_denominator_package',
      attempt: 'R1',
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'CLOSED_REJECTED',
    openedAt: '2026-10-27T00:00:00+08:00',
    closedAt: '2026-11-02T00:00:00+08:00',
    inputHashes: ['00283901453fa2a32b4b95f6a1b44c037208e155316eefd8f6ba58e21bbfd5bc'],
    artifactHashes: ['4620226c3709488d8a088f53864af46070546fc4cb8dffa68c3baf40eee333ff'],
    resultClassification: 'REJECTED',
    negativeFindings: [
      'the independent review found four implementation defects in addition to the evidence loss',
    ],
    withdrawalOrBlockReason:
      'the R1 verdict is REJECTED; there is no R2 and the stage is closed',
    sourceRefs: E0_REFS.slice(2).slice().sort(),
    parentEntryIds: ['TL-ELG-E0-C0-CANDIDATE'],
    countsTowardSearchBudget: true,
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-E0-R1-FINAL-REVIEW',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-BTUX-E0',
    attempt: 'R1',
    entryType: 'REVIEW',
    armOrPolicyId: null,
    parameterization: {
      reviewer: 'independent read-only reviewer plus the accepting reviewer',
      verdict: 'REJECTED',
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'CLOSED_REJECTED',
    openedAt: '2026-11-02T00:00:00+08:00',
    closedAt: '2026-11-02T00:00:00+08:00',
    inputHashes: ['00283901453fa2a32b4b95f6a1b44c037208e155316eefd8f6ba58e21bbfd5bc'],
    artifactHashes: ['5c2b978ac07c45a929afa8737e4dc10f320c60a73d6bdc2514c44bfeea5af97a'],
    resultClassification: 'REJECTED',
    negativeFindings: [
      'package exact-set validation ignored undeclared extra files in root A',
      'the benchmark provenance emitted RESOLVED "undefined 000300.SH"',
      'the runtime order-chain validation rejected a legitimate child order that referenced an order in its parent chain',
      'the response validation accepted impossible calendar dates such as 2026-02-30T00:00:00Z',
    ],
    withdrawalOrBlockReason: null,
    sourceRefs: E0_REFS.slice().sort(),
    parentEntryIds: ['TL-ELG-E0-R1-CANDIDATE'],
    countsTowardSearchBudget: false,
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-REALITY-CHECK-REVIEW-1',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-ER0',
    attempt: 'C0',
    entryType: 'REVIEW',
    armOrPolicyId: null,
    parameterization: {
      reviewKind: 'read_only_reality_check',
      reviewNumber: 1,
      result: 'MATERIAL_CONTRACT_GAPS',
      implementationAuthorized: false,
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'CLOSED_REJECTED',
    openedAt: '2026-11-02T00:00:00+08:00',
    closedAt: '2026-11-02T00:00:00+08:00',
    inputHashes: [
      '0cd6497875427954038ff0a8af0176c08680e4b247e1686b6b4b7aae58161577',
      '40d2cb61153b2d982515c95c046e8a0c0a34843b0b09be15dae551feac418b4d',
    ],
    artifactHashes: ['8180e29ceeb5a475d3b12cd0b73e5d7293dc5dd03291ac217526a728df447fa9'],
    resultClassification: 'MATERIAL_CONTRACT_GAPS',
    negativeFindings: ELG_ER0_REALITY_CHECKER_FINDINGS.slice(),
    withdrawalOrBlockReason: null,
    sourceRefs: REALITY_CHECKER_REFS.slice().sort(),
    parentEntryIds: [],
    countsTowardSearchBudget: false,
  });

  ELG_ER0_REALITY_CHECKER_FINDINGS.forEach((finding, index) => {
    entries.push({
      ledgerEntryId: `TL-ELG-REALITY-CHECK-F${index + 1}`,
      initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
      hypothesisFamily: 'campaign-governance',
      stageId: 'ELG-ER0',
      attempt: 'C0',
      entryType: 'REVIEW',
      armOrPolicyId: null,
      parameterization: {
        findingNumber: index + 1,
        reviewKind: 'read_only_reality_check',
      },
      evidenceProfile: 'DEVELOPMENT_REPLAY',
      status: 'CLOSED_REJECTED',
      openedAt: '2026-11-02T00:00:00+08:00',
      closedAt: '2026-11-02T00:00:00+08:00',
      inputHashes: [],
      artifactHashes: ['8180e29ceeb5a475d3b12cd0b73e5d7293dc5dd03291ac217526a728df447fa9'],
      resultClassification: 'MATERIAL_CONTRACT_GAPS',
      negativeFindings: [finding],
      withdrawalOrBlockReason: null,
      sourceRefs: REALITY_CHECKER_REFS.slice().sort(),
      parentEntryIds: ['TL-ELG-REALITY-CHECK-REVIEW-1'],
      countsTowardSearchBudget: false,
    });
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-HYPOTHESIS-D3-GRID',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'grid-overlay',
    stageId: 'ELG-ER0',
    attempt: 'C0',
    entryType: 'CANDIDATE',
    armOrPolicyId: 'ELG-C4-D3-ATR15',
    parameterization: {
      armId: 'ELG-C4-D3-ATR15',
      overlayId: 'D3',
      atrPeriod: 20,
      atrMultiplier: 1.5,
      coreWeight: 0.7,
      tacticalWeight: 0.3,
      maxOccupiedLevels: 3,
      levelTargetFraction: 1 / 3,
      preregistered: true,
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'OPEN',
    openedAt: '2026-11-02T00:00:00+08:00',
    closedAt: null,
    inputHashes: ['b8a9b8ad4e15f962d8657ca575aa83f425a9d50ef9e10e16da8ba73bc7c846a0'],
    artifactHashes: [],
    resultClassification: 'PENDING',
    negativeFindings: [],
    withdrawalOrBlockReason: null,
    sourceRefs: ['docs/agent-handoff/05-agent-tasks.md'],
    parentEntryIds: [],
    countsTowardSearchBudget: true,
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-HYPOTHESIS-D4-GRID',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'grid-overlay',
    stageId: 'ELG-ER0',
    attempt: 'C0',
    entryType: 'CANDIDATE',
    armOrPolicyId: 'ELG-C4-D4-ATR20',
    parameterization: {
      armId: 'ELG-C4-D4-ATR20',
      overlayId: 'D4',
      atrPeriod: 20,
      atrMultiplier: 2,
      coreWeight: 0.7,
      tacticalWeight: 0.3,
      maxOccupiedLevels: 3,
      levelTargetFraction: 1 / 3,
      preregistered: true,
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'OPEN',
    openedAt: '2026-11-02T00:00:00+08:00',
    closedAt: null,
    inputHashes: ['b8a9b8ad4e15f962d8657ca575aa83f425a9d50ef9e10e16da8ba73bc7c846a0'],
    artifactHashes: [],
    resultClassification: 'PENDING',
    negativeFindings: [],
    withdrawalOrBlockReason: null,
    sourceRefs: ['docs/agent-handoff/05-agent-tasks.md'],
    parentEntryIds: [],
    countsTowardSearchBudget: true,
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-ER0-C0-CANDIDATE',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-ER0',
    attempt: 'C0',
    entryType: 'CANDIDATE',
    armOrPolicyId: null,
    parameterization: {
      stageId: 'ELG-ER0',
      attempt: 'C0',
      packageRole: 'elg_er0_evidence_publication_boundary_and_frozen_schemas',
      artifactIdentityCarriedBy: 'the attempt seal',
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'OPEN',
    openedAt: '2026-11-02T00:00:00+08:00',
    closedAt: null,
    inputHashes: [
      'e7a4881fc4112c0c1e75090e294d0f57ed784b23fc094180a265bd0d50155ddc',
      '5f1258ff08971f28b02ef1592127582b48b2c15986948d1400f863bdccbe1fca',
    ],
    artifactHashes: [],
    resultClassification: 'PENDING',
    negativeFindings: [],
    withdrawalOrBlockReason: null,
    sourceRefs: ER0_REFS.slice().sort(),
    parentEntryIds: [],
    countsTowardSearchBudget: false,
  });

  // ---- the ER0 C0 consolidated review and the single consolidated R1 correction ----------
  // The rows are APPENDED. The C0 rows above are never rewritten.
  entries.push({
    ledgerEntryId: 'TL-ELG-ER0-C0-REVIEW',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-ER0',
    attempt: 'C0',
    entryType: 'REVIEW',
    armOrPolicyId: null,
    parameterization: {
      reviewer: 'Codex and an independent read-only reviewer',
      verdict: 'CORRECTIVE_R1',
      findingCount: ELG_ER0_C0_REVIEW_FINDINGS.length,
      remainingBudgetAfterVerdict: 'C0=0, R1=1, R2=0',
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'CLOSED_REJECTED',
    openedAt: '2026-11-02T20:00:00+08:00',
    closedAt: '2026-11-02T20:00:00+08:00',
    inputHashes: ['b3095f1d52d7502a3469f75989ab4ad57087f2cdfb0ce4561f34f52f4b12ad86'],
    artifactHashes: [],
    resultClassification: 'MATERIAL_CONTRACT_GAPS',
    negativeFindings: ELG_ER0_C0_REVIEW_FINDINGS.slice(),
    withdrawalOrBlockReason: null,
    sourceRefs: ER0_R1_REFS.slice().sort(),
    parentEntryIds: ['TL-ELG-ER0-C0-CANDIDATE'],
    countsTowardSearchBudget: false,
  });

  ELG_ER0_C0_REVIEW_FINDINGS.forEach((finding, index) => {
    entries.push({
      ledgerEntryId: `TL-ELG-ER0-C0-F${index + 1}`,
      initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
      hypothesisFamily: 'campaign-governance',
      stageId: 'ELG-ER0',
      attempt: 'C0',
      entryType: 'REVIEW',
      armOrPolicyId: null,
      parameterization: {
        findingNumber: index + 1,
        reviewKind: 'consolidated_codex_review',
        classification: index === 7 ? 'contract_gap' : 'implementation_defect',
      },
      evidenceProfile: 'DEVELOPMENT_REPLAY',
      status: 'CLOSED_REJECTED',
      openedAt: '2026-11-02T20:00:00+08:00',
      closedAt: '2026-11-02T20:00:00+08:00',
      inputHashes: ['b3095f1d52d7502a3469f75989ab4ad57087f2cdfb0ce4561f34f52f4b12ad86'],
      artifactHashes: [],
      resultClassification: 'MATERIAL_CONTRACT_GAPS',
      negativeFindings: [finding],
      withdrawalOrBlockReason: null,
      sourceRefs: ER0_R1_REFS.slice().sort(),
      parentEntryIds: ['TL-ELG-ER0-C0-REVIEW'],
      countsTowardSearchBudget: false,
    });
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-ER0-R1-CORRECTION',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-ER0',
    attempt: 'R1',
    entryType: 'CORRECTION',
    armOrPolicyId: null,
    parameterization: {
      attempt: 'R1',
      corrects: 'TL-ELG-ER0-C0-CANDIDATE',
      closesFindings: ELG_ER0_C0_REVIEW_FINDINGS.map((_, index) => `F${index + 1}`),
      createsNewAlphaTrial: false,
      successorBudget: 'none',
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'OPEN',
    openedAt: '2026-11-02T20:20:00+08:00',
    closedAt: null,
    inputHashes: [
      '21cbd174c5b1d40bb7468d80fe2dced3187b73c12bce9dc48f0129c3cdf5fd3d',
      'c3dc84abbd41e9a79f753f249fe598bb253389278f1c8e5e4696d032ea13806c',
    ],
    artifactHashes: [],
    resultClassification: 'PENDING',
    negativeFindings: [],
    withdrawalOrBlockReason: null,
    sourceRefs: ER0_R1_REFS.slice().sort(),
    parentEntryIds: ['TL-ELG-ER0-C0-REVIEW'],
    countsTowardSearchBudget: false,
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-ER0-R1-FINAL-REVIEW',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-ER0',
    attempt: 'R1',
    entryType: 'REVIEW',
    armOrPolicyId: null,
    parameterization: {
      reviewer: 'Codex and an independent read-only reviewer',
      verdict: 'CODEX_FIX_REQUIRED',
      findingCount: 1,
      remainingBudgetAfterVerdict: 'C0=0, R1=0, R2=0',
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'CLOSED_REJECTED',
    openedAt: '2026-11-02T21:12:00+08:00',
    closedAt: '2026-11-02T22:05:00+08:00',
    inputHashes: ['e1cc887fdf95b5c34359480553b5f436b55e0c96c4203f33ed54c84d1f1fdfa3'],
    artifactHashes: ['98b84730d47bb058b929684560ef1f15caa81c4693dfa23b4ee471811421b9fc'],
    resultClassification: 'MATERIAL_CONTRACT_GAPS',
    negativeFindings: [
      'the repaired source and immutable R1 payload diverge; the R1 data-unit schema rejects the required UNKNOWN/null unit',
    ],
    withdrawalOrBlockReason: null,
    sourceRefs: ER0_CODEX_FIX_REFS.slice().sort(),
    parentEntryIds: ['TL-ELG-ER0-R1-CORRECTION'],
    countsTowardSearchBudget: false,
  });

  entries.push({
    ledgerEntryId: 'TL-ELG-ER0-CODEX-FIX',
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    hypothesisFamily: 'campaign-governance',
    stageId: 'ELG-ER0',
    attempt: 'CODEX_FIX',
    entryType: 'CORRECTION',
    armOrPolicyId: null,
    parameterization: {
      attempt: 'CODEX_FIX',
      corrects: 'TL-ELG-ER0-R1-CORRECTION',
      closesFindings: ['artifact_source_divergence'],
      createsNewAlphaTrial: false,
      successorBudget: 'none',
    },
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    status: 'OPEN',
    openedAt: '2026-11-02T22:05:00+08:00',
    closedAt: null,
    inputHashes: [
      'e1cc887fdf95b5c34359480553b5f436b55e0c96c4203f33ed54c84d1f1fdfa3',
      'dd8d977a621523fa1d90bf36ae396d1fd58d4dcc59634b1ceb0a8c9e15d8530e',
    ],
    artifactHashes: [],
    resultClassification: 'PENDING',
    negativeFindings: [],
    withdrawalOrBlockReason: null,
    sourceRefs: ER0_CODEX_FIX_REFS.slice().sort(),
    parentEntryIds: ['TL-ELG-ER0-R1-FINAL-REVIEW'],
    countsTowardSearchBudget: false,
  });

  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    stageId: input.stageId,
    attempt: input.attempt,
    initiativeId: ELG_ER0_LEDGER_INITIATIVE_ID,
    ledgerId: 'fams.elg-risk-frontier.trial-ledger.v1',
    entryTypes: ELG_ER0_LEDGER_ENTRY_TYPES,
    statuses: ELG_ER0_LEDGER_STATUSES,
    resultClassifications: ELG_ER0_LEDGER_RESULT_CLASSIFICATIONS,
    evidenceProfiles: ELG_ER0_EVIDENCE_PROFILES,
    hypothesisFamilies: ELG_ER0_HYPOTHESIS_FAMILIES,
    requiredEntryFields: [
      'ledgerEntryId',
      'initiativeId',
      'hypothesisFamily',
      'stageId',
      'attempt',
      'entryType',
      'armOrPolicyId',
      'parameterization',
      'evidenceProfile',
      'status',
      'openedAt',
      'closedAt',
      'inputHashes',
      'artifactHashes',
      'resultClassification',
      'negativeFindings',
      'withdrawalOrBlockReason',
      'sourceRefs',
      'parentEntryIds',
      'countsTowardSearchBudget',
    ],
    cumulativeRule:
      'the ledger is cumulative: a later Stage appends its rows and never replaces or removes a row; a renamed Stage, a renamed run id and a withdrawn publication never reset the multiple-testing denominator',
    entries,
    entryCount: entries.length,
    countsTowardSearchBudgetCount: entries.filter((entry) => entry.countsTowardSearchBudget).length,
    entryIdSetSha256: canonicalDigest(entries.map((entry) => entry.ledgerEntryId).sort()),
    permissions: input.permissions,
    declaration:
      'ER0 freezes the cumulative trial ledger and its seeded historical rows. It performs no trial and produces no economic result.',
  };
}

/** The digest of the trial ledger manifest. */
export function trialLedgerDigest(manifest: ElgEr0TrialLedger): string {
  return canonicalDigest(manifest);
}
