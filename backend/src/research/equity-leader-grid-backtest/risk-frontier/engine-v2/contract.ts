/**
 * ELG-E2 — the engine contract artifact.
 *
 * This artifact is the MACHINE-READABLE frozen specification that the producer implements and
 * that the verifier re-implements independently. It is DATA, not code: the two source
 * closures share no economic helper, and both read the same frozen rules from here.
 *
 * Every number of this artifact is an integer. Nothing that depends on the wall clock, the
 * process, the path or the attempt enters an economic byte.
 */

import {
  E2_ENGINE_CONTRACT_SCHEMA_VERSION,
  E2_BUY_LOT_SIZE,
  E2_COST_SLICE_BPS,
  E2_DECISION_PRIORITY,
  E2_EVENT_KINDS,
  E2_INITIAL_CASH_FEN,
  E2_STAGE_ID,
} from './types.js';
import { E2_GRID_CONSTANTS, E2_POSITION_CONSTANTS, E2_REGIME_BUDGET_PPM, E2_RISK_CONSTANTS } from './economics.js';

/** The frozen permission flags of every E2 artifact: they are all FALSE. */
export const E2_PERMISSIONS = Object.freeze({
  canCreateOrder: false,
  orderCreateAllowed: false,
  autoTradeUnlocked: false,
  formalTradingUnlocked: false,
  liveStrategyActivated: false,
  manualPlanningEligibility: false,
  frontendIntegrated: false,
  mcpIntegrated: false,
  schedulerAllowed: false,
  capitalDeploymentAllowed: false,
  networkAcquisitionAllowed: false,
  performanceCalculationAllowed: false,
  productionAccessAllowed: false,
  deploymentAllowed: false,
  d1ValueReadAllowed: false,
  historicalPerformanceAllowed: false,
  rf1Rf2Ux1Allowed: false,
});

/** The permission keys, in canonical order. */
export const E2_PERMISSION_KEYS: readonly string[] = Object.freeze(
  Object.keys(E2_PERMISSIONS).sort(),
);

/** The frozen order of the events of one session. */
export const E2_SESSION_EVENT_ORDER: readonly string[] = Object.freeze([
  'MARKET_FACTS_BOUND',
  'COMPANY_ACTION_APPLIED',
  'ORDER_TERMINATED',
  'PENDING_CASH_CREDITED',
  'LOT_SETTLED',
  'ATTEMPT_RECORDED',
  'BUY_FILL_APPLIED',
  'SELL_FILL_APPLIED',
  'ORDER_TERMINATED',
  'RECEIVABLE_TO_PENDING',
  'RISK_STATE_CHANGED',
  'POSITION_POLICY_CHANGED',
  'CHAIN_CREATED',
  'ORDER_CREATED',
  'RESERVATION_CREATED',
  'SESSION_CLOSED',
]);

/**
 * The normative event-to-state transition ownership table of contract §8.
 *
 * The value of every row is the exhaustive list of the state fields that the event may
 * mutate. An event that mutates a field outside its row is a violation.
 */
export const E2_TRANSITION_OWNERSHIP: Readonly<Record<string, readonly string[]>> = Object.freeze({
  ENGINE_INITIALIZED: Object.freeze([
    'availableCashFen',
    'reservedCashFen',
    'pendingCashCreditFen',
    'receivablesFen',
    'liabilitiesFen',
    'unassignedRealizedPnlFen',
    'cumulativeCostFen',
    'orders',
    'reservations',
    'attempts',
    'fills',
    'lots',
    'chains',
    'receivables',
    'liabilities',
    'appliedActions',
    'positionPolicies',
    'riskStates',
  ]),
  MARKET_FACTS_BOUND: Object.freeze(['marketFacts']),
  CHAIN_CREATED: Object.freeze(['chains']),
  CHAIN_STATE_CHANGED: Object.freeze(['chains']),
  ORDER_CREATED: Object.freeze(['orders']),
  RESERVATION_CREATED: Object.freeze(['reservations', 'availableCashFen', 'reservedCashFen']),
  ATTEMPT_RECORDED: Object.freeze(['attempts']),
  BUY_FILL_APPLIED: Object.freeze([
    'fills',
    'orders',
    'reservations',
    'reservedCashFen',
    'availableCashFen',
    'lots',
    'cumulativeCostFen',
  ]),
  SELL_FILL_APPLIED: Object.freeze([
    'fills',
    'orders',
    'lots',
    'availableCashFen',
    'chains',
    'unassignedRealizedPnlFen',
    'cumulativeCostFen',
  ]),
  ORDER_TERMINATED: Object.freeze(['orders', 'reservations', 'reservedCashFen', 'availableCashFen']),
  LOT_SETTLED: Object.freeze(['lots']),
  COMPANY_ACTION_APPLIED: Object.freeze(['lots', 'appliedActions', 'receivables', 'receivablesFen']),
  RECEIVABLE_TO_PENDING: Object.freeze([
    'receivables',
    'receivablesFen',
    'pendingCashCreditFen',
  ]),
  PENDING_CASH_CREDITED: Object.freeze([
    'receivables',
    'pendingCashCreditFen',
    'availableCashFen',
  ]),
  POSITION_POLICY_CHANGED: Object.freeze(['positionPolicies']),
  RISK_STATE_CHANGED: Object.freeze(['riskStates']),
  SESSION_CLOSED: Object.freeze(['sessionCloses', 'lastClosedSessionIndex']),
});

/** The frozen conservation formula of contract §10. */
export const E2_CONSERVATION_FORMULA =
  'availableCashFen + reservedCashFen + pendingCashCreditFen + markedCoreFen + markedTacticalFen + receivablesFen - liabilitiesFen = navFen';

/** The frozen canonical rules of contract §4. */
export const E2_CANONICAL_RULES: readonly string[] = Object.freeze([
  'the canonical bytes are UTF-8 with a final LF',
  'the object keys are lexicographically sorted recursively',
  'the arrays keep their frozen order',
  'every integer is written in base 10 without an exponent',
  'no timestamp, path, process id, inode or nonce enters an economic byte',
  'every SHA-256 value is a lowercase 64 character hex string',
  'every identifier is the SHA-256 of the canonical bytes of its named identity tuple',
]);

/** The frozen identity rules of contract §7. */
export const E2_IDENTITY_RULES: readonly string[] = Object.freeze([
  'eventId = sha256(fixtureId|sequence|kind|canonical(payload))',
  'eventSha256 = sha256(canonical(event with eventSha256 omitted))',
  'previousEventSha256 of the event at sequence 0 is 64 zeroes',
  'previousEventSha256 of every later event equals the eventSha256 of its predecessor',
  'priorJournalPrefixSha256 covers the canonical bytes of every event through the immediately preceding event and excludes the close event',
  'preCloseStateSha256 covers the complete projected state excluding sessionCloses, lastClosedSessionIndex, lastSequence and lastEventSha256',
]);

/** The frozen fixture conversion rules of contract §5. */
export const E2_FIXTURE_CONVERSION_RULES: readonly string[] = Object.freeze([
  'the source fixture bytes are bound by their SHA-256 and are never rewritten',
  'every symbol fact carries the SHA-256 of its own content',
  'every session carries the SHA-256 of its session fact',
  'a breadth ratio becomes an integer parts-per-million value rounded half up',
  'a session carries exactly the company actions whose ex date is that session date',
  'an action whose ex date is not a session date is deferred and is never applied',
  'the opening arrays are present and empty: no hidden default is allowed',
]);

/** The frozen company-action rules of contract §9 and §10. */
export const E2_COMPANY_ACTION_RULES: readonly string[] = Object.freeze([
  'an action is applied at the open of the session whose date is its ex date',
  'an action id is applied at most once',
  'two facts that share an action id and an ex date but carry different digests conflict: neither is applied',
  'the cash dividend entitlement is the settled share quantity measured at the ex date open',
  'the gross receivable is dividendPerShareFen multiplied by the entitled settled quantity',
  'the tax is roundHalfUp(gross multiplied by 20, divided by 100) and the net receivable is gross minus tax',
  'the receivable moves to pending cash credit at the pay date close and becomes available cash at the next canonical session open',
  'a share action multiplies the quantity and the settled quantity of every lot of its symbol and is refused unless the result is an exact integer',
  'every unfilled grid order of the action symbol is cancelled by its own immediately following ORDER_TERMINATED event bound to the same action fact',
]);

/** The frozen settlement rules. */
export const E2_SETTLEMENT_RULES: readonly string[] = Object.freeze([
  'a lot acquired at a canonical session settles at the next canonical session',
  'the settlement happens after the company actions and before the attempts of that session',
  'a lot is never settled earlier than its settlement session',
]);

/** The frozen chain rules of contract §9. */
export const E2_CHAIN_RULES: readonly string[] = Object.freeze([
  'a parent_buy chain has no parent, owns itself and starts at generation 1',
  'a child_sell chain has an existing parent_buy or conditional_rebuy parent and owns the owning chain of that direct parent',
  'a conditional_rebuy chain has an existing child_sell parent, owns itself and has the generation of its parent plus one',
  'the parent sequence precedes the child sequence',
  'a self, missing, wrong-kind, duplicate or cyclic parent is invalid',
  'the member lot ids are the immutable sorted snapshot taken at the chain creation',
  'a declared child sell allocates only settled positive-quantity lots of its membership whose owning chain equals the owning chain of the child',
  'the allocation is FIFO by acquired session index and then by lot id',
  'the realized profit and loss is credited once to the owned and the execution column of the owning chain',
  'a chainless risk or rebalance sell allocates the full sleeve FIFO across the owning chains and creates no chain',
]);

/** The frozen decision priority. */
export const E2_FROZEN_DECISION_PRIORITY: readonly string[] = E2_DECISION_PRIORITY;

/** The engine contract artifact of one attempt. */
export interface E2EngineContract {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly contractSha256: string;
  readonly fixtureSchemaSha256: string;
  readonly initialCashFen: number;
  readonly buyLotSize: number;
  readonly costSliceBps: Readonly<Record<string, number>>;
  readonly eventKinds: readonly string[];
  readonly sessionEventOrder: readonly string[];
  readonly transitionOwnership: Readonly<Record<string, readonly string[]>>;
  readonly conservationFormula: string;
  readonly canonicalRules: readonly string[];
  readonly identityRules: readonly string[];
  readonly fixtureConversionRules: readonly string[];
  readonly companyActionRules: readonly string[];
  readonly settlementRules: readonly string[];
  readonly chainRules: readonly string[];
  readonly decisionPriority: readonly string[];
  readonly regimeBudgetPpm: Readonly<Record<string, number>>;
  readonly riskConstants: Readonly<Record<string, number>>;
  readonly positionConstants: Readonly<Record<string, number>>;
  readonly gridConstants: Readonly<Record<string, number>>;
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly permissionKeys: readonly string[];
  readonly limitations: readonly string[];
}

/** The frozen limitations of the E2 engine. */
export const E2_LIMITATIONS: readonly string[] = Object.freeze([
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
  'THE_DIAGNOSTIC_FIXTURES_ARE_REJECTED_E1_VECTORS_AND_NOT_ACCEPTED_ENGINE_PROOF',
  'THE_HAND_VECTORS_ARE_A_REGRESSION_ANCHOR_AND_NOT_A_SECOND_SOURCE_OF_TRUTH',
]);

/** Build the engine contract artifact of one attempt. */
export function buildEngineContract(input: {
  readonly attempt: string;
  readonly contractSha256: string;
  readonly fixtureSchemaSha256: string;
}): E2EngineContract {
  return {
    schemaVersion: E2_ENGINE_CONTRACT_SCHEMA_VERSION,
    stageId: E2_STAGE_ID,
    attempt: input.attempt,
    contractSha256: input.contractSha256,
    fixtureSchemaSha256: input.fixtureSchemaSha256,
    initialCashFen: E2_INITIAL_CASH_FEN,
    buyLotSize: E2_BUY_LOT_SIZE,
    costSliceBps: E2_COST_SLICE_BPS,
    eventKinds: [...E2_EVENT_KINDS],
    sessionEventOrder: [...E2_SESSION_EVENT_ORDER],
    transitionOwnership: E2_TRANSITION_OWNERSHIP,
    conservationFormula: E2_CONSERVATION_FORMULA,
    canonicalRules: [...E2_CANONICAL_RULES],
    identityRules: [...E2_IDENTITY_RULES],
    fixtureConversionRules: [...E2_FIXTURE_CONVERSION_RULES],
    companyActionRules: [...E2_COMPANY_ACTION_RULES],
    settlementRules: [...E2_SETTLEMENT_RULES],
    chainRules: [...E2_CHAIN_RULES],
    decisionPriority: [...E2_FROZEN_DECISION_PRIORITY],
    regimeBudgetPpm: E2_REGIME_BUDGET_PPM,
    riskConstants: E2_RISK_CONSTANTS,
    positionConstants: E2_POSITION_CONSTANTS,
    gridConstants: E2_GRID_CONSTANTS,
    permissions: E2_PERMISSIONS,
    permissionKeys: E2_PERMISSION_KEYS,
    limitations: [...E2_LIMITATIONS],
  };
}
