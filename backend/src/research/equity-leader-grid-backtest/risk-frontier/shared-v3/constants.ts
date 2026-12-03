/**
 * ELG-E3 — the frozen literals of the atomic fill-commit kernel.
 *
 * This module belongs to the SHARED closure. It carries literal event, order and reason
 * enumerations, the lot size, the cost-slice numbers and the frozen policy numbers ONLY.
 * It carries no defaulting, no normalization, no proposal, no allocation, no fee, no
 * rounding, no lifecycle, no transition, no reducer, no projector, no expected-event, no
 * state digest and no decision function.
 */

/** The schema identifiers of the E3 stage. */
export const E3_SCHEMA_IDS = Object.freeze({
  engineContract: 'fams.elg-e3.engine-contract.v1',
  inputManifest: 'fams.elg-e3.input-manifest.v1',
  sourceClosures: 'fams.elg-e3.source-closures.v1',
  resolutionMatrix: 'fams.elg-e3.resolution-matrix.v1',
  fixture: 'fams.elg-e3.fixture.v1',
  event: 'fams.elg-e3.event.v1',
  projectedState: 'fams.elg-e3.projected-state.v1',
  rootArtifact: 'fams.elg-e3.root-artifact.v1',
  verification: 'fams.elg-e3.verification.v1',
  falsificationMatrix: 'fams.elg-e3.falsification-matrix.v1',
  resolutionMatrixCoverage: 'fams.elg-e3.resolution-matrix-coverage.v1',
  dualRoot: 'fams.elg-e3.dual-root.v1',
  legacyRegression: 'fams.elg-e3.legacy-regression.v1',
  commandEvidence: 'fams.elg-e3.command-evidence.v1',
  candidateReport: 'fams.elg-e3.candidate-report.v1',
  acceptanceMatrix: 'fams.elg-e3.acceptance-matrix.v1',
} as const);

/** The stage identity of every E3 record. */
export const E3_STAGE_ID = 'ELG-E3-ATOMIC-FILL-KERNEL';

/** The frozen event kinds of the E3 journal. */
export const E3_EVENT_KINDS = Object.freeze([
  'ENGINE_INITIALIZED',
  'MARKET_FACTS_BOUND',
  'CHAIN_CREATED',
  'CHAIN_STATE_CHANGED',
  'ORDER_CREATED',
  'RESERVATION_CREATED',
  'ORDER_NO_FILL_TERMINATED',
  'ORDER_FILL_COMMITTED',
  'ORDER_TERMINATED',
  'LOT_SETTLED',
  'COMPANY_ACTION_APPLIED',
  'RECEIVABLE_TO_PENDING',
  'PENDING_CASH_CREDITED',
  'POSITION_POLICY_CHANGED',
  'RISK_STATE_CHANGED',
  'SESSION_CLOSED',
] as const);

/** The two exclusive resolution kinds of contract 92 §5. */
export const E3_RESOLUTION_KINDS = Object.freeze([
  'NO_FILL_TERMINATED',
  'FILL_COMMITTED',
] as const);

/** The frozen reason codes of an atomic resolution. */
export const E3_RESOLUTION_REASON_CODES = Object.freeze([
  'ZERO_PROPOSAL',
  'FUNDING_INSUFFICIENT',
  'ALLOCATION_INSUFFICIENT',
  'PROPOSAL_ACCEPTED',
] as const);

/** The seven frozen order classes of contract 92 §7. */
export const E3_ORDER_CLASSES = Object.freeze([
  'BUY_ORDINARY',
  'BUY_GRID',
  'SELL_ORDINARY',
  'SELL_GRID',
  'SELL_TIER1',
  'SELL_TIER2',
  'SELL_RISK_LIQUIDATION',
] as const);

/** The frozen proposal classes of contract 92 §7. */
export const E3_PROPOSAL_CLASSES = Object.freeze([
  'ZERO',
  'POSITIVE_PARTIAL',
  'POSITIVE_FULL',
] as const);

/** The frozen funding classes of contract 92 §7. */
export const E3_FUNDING_CLASSES = Object.freeze([
  'FUNDING_SUFFICIENT',
  'FUNDING_INSUFFICIENT',
  'NOT_APPLICABLE',
] as const);

/** The frozen allocation classes of contract 92 §7. */
export const E3_ALLOCATION_CLASSES = Object.freeze([
  'ALLOCATION_SUFFICIENT',
  'ALLOCATION_INSUFFICIENT',
  'NOT_APPLICABLE',
] as const);

/** The frozen order types of contract 36 §7.4. */
export const E3_ORDER_TYPES = Object.freeze([
  'MARKETABLE_RAW_OPEN_BUY',
  'MARKETABLE_RAW_OPEN_SELL',
  'LIMIT_RAW_OPEN_BUY',
  'LIMIT_RAW_OPEN_SELL',
] as const);

/** The frozen order reasons of contract 36 §7.4 and §7.5. */
export const E3_ORDER_REASONS = Object.freeze([
  'REBALANCE_BUY',
  'REBALANCE_SELL',
  'REBALANCE_EXIT',
  'HARD_STOP',
  'TRAILING_STOP',
  'INVALIDATION',
  'PROFIT_TIER_1',
  'PROFIT_TIER_2',
  'GRID_SEED',
  'GRID_PARENT',
  'GRID_CHILD',
  'GRID_REBUY',
  'PORTFOLIO_DEPTH_EXIT',
  'PORTFOLIO_DURATION_EXIT',
] as const);

/** The frozen decision priority order of contract 36 §7.3. */
export const E3_DECISION_PRIORITY = Object.freeze([
  'PORTFOLIO_DEPTH_EXIT',
  'PORTFOLIO_DURATION_EXIT',
  'HARD_STOP',
  'TRAILING_STOP',
  'INVALIDATION',
  'PROFIT_TIER_1',
  'PROFIT_TIER_2',
  'GRID_SEED',
  'GRID_PARENT',
  'GRID_CHILD',
  'GRID_REBUY',
  'REBALANCE_EXIT',
  'REBALANCE_SELL',
  'REBALANCE_BUY',
] as const);

/** The whole-lot size of one buy, in shares. */
export const E3_BUY_LOT_SIZE = 100;

/** The one-way all-in cost of every cost slice, in basis points. */
export const E3_COST_SLICE_BPS: Readonly<Record<string, number>> = Object.freeze({
  '5bp': 5,
  '20bp': 20,
  '50bp': 50,
});

/** The frozen regime budgets, in parts per million. */
export const E3_REGIME_BUDGET_PPM: Readonly<Record<string, number>> = Object.freeze({
  strong: 900_000,
  riskOn: 850_000,
  recovery: 0,
  riskOff: 0,
});

/** The frozen risk constants of contract 36 §7.7. */
export const E3_RISK_CONSTANTS = Object.freeze({
  globalDrawdownThresholdPpm: 120_000,
  confirmedRecoverySessions: 5,
  confirmedRecoveryBreadthPpm: 600_000,
  cooldownSessions: 20,
  localScaleRecoveringPpm: 800_000,
  localScaleNotRecoveringPpm: 500_000,
  globalScaleRecoveringPpm: 600_000,
  globalScaleNotRecoveringPpm: 350_000,
  rebuildStepPpm: 100_000,
  rebuildStepSessions: 5,
});

/** The frozen position constants of contract 36 §7.1 and §7.6. */
export const E3_POSITION_CONSTANTS = Object.freeze({
  maxPositionPpm: 230_000,
  maxGroupPpm: 460_000,
  tradeBandPpm: 60_000,
  hardStopPpm: 90_000,
  trailingActivationPpm: 180_000,
  trailingStopPpm: 120_000,
  profitTier1Ppm: 200_000,
  profitTier2Ppm: 350_000,
  coreWeightPpm: 700_000,
  tacticalWeightPpm: 300_000,
  profitScaleOneTierPpm: 750_000,
  profitScaleTwoTierPpm: 562_500,
});

/** The frozen grid constants of contract 36 §7.6. */
export const E3_GRID_CONSTANTS = Object.freeze({
  maxLevels: 3,
  d3MultiplierNumerator: 3,
  d3MultiplierDenominator: 2,
  d4MultiplierNumerator: 2,
  d4MultiplierDenominator: 1,
});

/** The frozen tax reserve of a cash dividend, as a percent numerator and denominator. */
export const E3_DIVIDEND_TAX_NUMERATOR = 20;
export const E3_DIVIDEND_TAX_DENOMINATOR = 100;

/** The frozen parts-per-million scale of one ratio. */
export const E3_PPM_SCALE = 1_000_000;

/** The frozen permissions of every E3 artifact. Every one of them is false. */
export const E3_PERMISSIONS = Object.freeze({
  canCreateOrder: false,
  networkAcquisitionAllowed: false,
  performanceCalculationAllowed: false,
  productionAccessAllowed: false,
  d1ValueReadAllowed: false,
  parameterSearchAllowed: false,
  schedulerOrMcpAllowed: false,
  brokerOrderOrCapitalAllowed: false,
  deploymentAllowed: false,
  apiOrFrontendAllowed: false,
});

/** The frozen limitations of every E3 artifact. */
export const E3_LIMITATIONS = Object.freeze([
  'FIXTURE_ONLY_MECHANICS_NO_ALPHA_OR_PROFITABILITY_CLAIM',
  'NO_D1_VALUE_READ',
  'NO_NETWORK_ACCESS',
  'NO_HISTORICAL_PERFORMANCE_CALCULATION',
  'NO_PARAMETER_SEARCH',
  'NO_RF1_RF2_UX1',
  'NO_API_OR_FRONTEND',
  'NO_PRODUCTION_ACCESS',
  'NO_SCHEDULER_OR_MCP',
  'NO_BROKER_ORDER_OR_CAPITAL',
  'NO_DEPLOYMENT',
  'THE_DIAGNOSTIC_FIXTURES_ARE_REJECTED_E2_VECTORS_AND_NOT_ACCEPTED_ENGINE_PROOF',
  'THE_RESOLUTION_MATRIX_IS_A_GENERATED_CONTRACT_ARTIFACT_AND_NOT_A_SECOND_SOURCE_OF_TRUTH',
]);

/** The exact number of cases of the resolution matrix of contract 92 §7. */
export const E3_RESOLUTION_MATRIX_CASE_COUNT = 46;

/** The exact number of acceptance rows of contract 92 §14. */
export const E3_ACCEPTANCE_ROW_COUNT = 42;

/** The exact number of payload files of contract 92 §12. */
export const E3_PAYLOAD_FILE_COUNT = 31;

/** The exact number of fixtures of contract 92 §12. */
export const E3_FIXTURE_COUNT = 13;
