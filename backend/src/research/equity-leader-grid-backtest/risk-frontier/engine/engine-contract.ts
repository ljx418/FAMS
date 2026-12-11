/**
 * ELG-E1 — the frozen engine contract artifact.
 *
 * The artifact is the machine-readable statement of the engine semantics: the accepted
 * economics, the state machine, the canonical orders and the boundaries. It is hashed
 * into the candidate seal, so a change of the engine semantics changes the seal.
 *
 * The artifact states what the engine DOES. It does not state any result.
 */

import { canonicalDigest } from './canonical.js';
import {
  ELG_E1_ARM_IDS,
  ELG_E1_BUY_LOT_SIZE,
  ELG_E1_COST_SLICE_BPS,
  ELG_E1_COST_SLICE_IDS,
  ELG_E1_SCHEMA_VERSION,
  ELG_E1_STAGE_ID,
  ELG_E1_STRATEGY_ID,
} from './types.js';
import { ELG_E1_EVENT_KINDS } from './verifier.js';
import { ELG_E1_SCHEMA_NAMES } from './schemas.js';
import { ELG_E1_DECISION_PRIORITY } from './reducer.js';
import { ELG_E1_GRID_MULTIPLIER } from './grid.js';
import { ELG_E1_RISK_CONSTANTS } from './risk.js';
import { ELG_E1_LIMITATIONS } from './runner.js';

/** The engine contract artifact. */
export interface ElgE1EngineContract {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly stageId: string;
  readonly engineContractVersion: string;
  readonly account: Record<string, unknown>;
  readonly costs: Record<string, unknown>;
  readonly targets: Record<string, unknown>;
  readonly orders: Record<string, unknown>;
  readonly grid: Record<string, unknown>;
  readonly risk: Record<string, unknown>;
  readonly companyActions: Record<string, unknown>;
  readonly metrics: Record<string, unknown>;
  readonly canonicalOrders: readonly string[];
  readonly eventKinds: readonly string[];
  readonly eventRecords: string;
  readonly sourceFactIds: string;
  readonly reducerPurity: string;
  readonly schemaNames: readonly string[];
  readonly sessionProcessingOrder: readonly string[];
  readonly boundaries: readonly string[];
  readonly limitations: readonly string[];
  readonly declaration: string;
}

/** The frozen session processing order of the pipeline. */
export const ELG_E1_SESSION_PROCESSING_ORDER = Object.freeze([
  'effective company actions and their cancellations (the ex-date open)',
  'the pending pay-date cash credit of a prior session (the open, before the orders)',
  'the T+1 settlement',
  'the reservations and the attempts of the orders whose earliest session is this one',
  'the pay-date-close receivable transfer',
  'the raw-close mark and the NAV',
  'the risk and the strategy decisions for the next canonical session',
]);

/** Build the engine contract artifact. */
export function buildEngineContract(): ElgE1EngineContract {
  return {
    schemaVersion: ELG_E1_SCHEMA_VERSION,
    strategyId: ELG_E1_STRATEGY_ID,
    stageId: ELG_E1_STAGE_ID,
    engineContractVersion: 'fams.elg-e1.engine-contract.v1',
    account: {
      initialCapitalFen: 10_000_000,
      buyLotSize: ELG_E1_BUY_LOT_SIZE,
      sellLotSize: ELG_E1_BUY_LOT_SIZE,
      sleeves: 'core and tactical are accounting sleeves of ONE symbol position and share ONE cash pool',
      depositsAllowed: false,
      withdrawalsAllowed: false,
      leverageAllowed: false,
      navScalingAllowed: false,
      negativeCashAllowed: false,
      navFormula:
        'NAV = available cash + reserved cash + pending cash credit + marked core and tactical positions + net receivables - liabilities',
      reservationIsAnAsset: false,
    },
    costs: {
      model: 'one all-in one-way research cost slice and nothing else',
      slices: ELG_E1_COST_SLICE_IDS.map((slice) => ({
        costSliceId: slice,
        oneWayImpactBp: ELG_E1_COST_SLICE_BPS[slice],
      })),
      rounding: 'round half up to the nearest fen',
      buyCashDelta: '-(rawOpenFen * qty + costFen)',
      sellCashDelta: 'rawOpenFen * qty - costFen',
      fillPriceIsTheRawOpen: true,
      brokerCommissionAddedAgain: false,
      stampDutyAddedAgain: false,
      slippageAddedAgain: false,
    },
    targets: {
      ratiosAreIntegerPpm: true,
      targetNotionalFen:
        'floor(priorCloseNavFen * targetExposureRatio * symbolWeightPpm / 1e12)',
      targetQty: 'floorToBuyLot(floor(targetNotionalFen / priorVerifiedRawCloseFen))',
      tradeBandPpm: 60_000,
      tradeBandRule:
        'an ordinary control or core rebalance is emitted only when the absolute raw-close notional delta is at least priorCloseNavFen * 6%',
      exemptions: 'an exit, a hard or trailing stop, an invalidation and a tactical risk sale are exempt',
      coreWeightPpm: 700_000,
      tacticalWeightPpm: 300_000,
      lotResidueStaysCash: true,
      buyCompetition:
        '(decisionPriorityRank, decisionIndex, symbol, sleeve, gridLevel, chainId, orderId) ascending',
      reservationBeforeCompetition: true,
    },
    orders: {
      orderStates: [
        'INTENT',
        'RESERVED',
        'SUBMITTED',
        'PARTIALLY_FILLED',
        'FILLED',
        'CANCELLED',
        'EXPIRED',
      ],
      attemptOutcomes: ['FILLED', 'PARTIAL', 'NO_FILL', 'BLOCKED'],
      cellEvidenceStatuses: ['COMPLETE', 'BLOCKED_REQUIRED_FACT'],
      blockedIsNeverAnOrderState: true,
      ordinaryOrderAttempts: 1,
      noSameBarFill: 'the eligible attempt is always a LATER canonical session than the decision',
      liquidationIsPersistent: true,
      liquidationOrderType: 'MARKETABLE_RAW_OPEN_SELL',
      liquidationReissue: 'a new deterministic generation for the next canonical session until the quantity is zero',
      fillReference: 'the raw open only; the high, the low and the close never infer an open fill',
      betterOpenPriceIsUsed: true,
    },
    grid: {
      arms: ELG_E1_ARM_IDS,
      multipliers: ELG_E1_GRID_MULTIPLIER,
      maxOccupiedLevels: 3,
      levelQuantity: 'floorToBuyLot(floor(tacticalTargetQty / 3))',
      seed: 'exactly ONE level-1 marketable raw-open buy on the first transition from zero tactical quantity',
      parentBuyLimit: 'anchorRawFen - rawSpacingFen, rounded down to the tick',
      childSellLimit: 'the chain rational raw parent VWAP plus rawSpacingFen, rounded up to the tick',
      rebuyLimit: 'the parent raw VWAP minus the raw spacing, rounded down to the tick',
      spacingFormula:
        'roundHalfUp(qfqAtr20Fen * rawPriorCloseFen * multiplier / qfqPriorCloseFen), minimum one fen',
      spacingSource: 'the prior session only',
      affordabilityGate:
        'rawSpacingFen * qty must be STRICTLY greater than roundHalfUp((buyLimitFen + sellLimitFen) * qty * costBps / 10000)',
      affordabilityGateAppliesTo: 'the parent and the rebuy creation, never the seed and never a risk liquidation',
      immutability: 'every submitted limit is immutable and another fill never reprices it',
      trendPause: 'a falling or invalid trend pauses the conditional rebuy',
      difference: 'D3 and D4 differ ONLY in the spacing multiplier',
    },
    risk: {
      constants: ELG_E1_RISK_CONSTANTS,
      gradualRebuildAppliesTo: ['ELG-R15-CONTROL'],
      gradualRebuildNotAppliedTo: ['ELG-C4-CONTROL', 'ELG-C4-D3-ATR15', 'ELG-C4-D4-ATR20'],
      gridArmsEqualC4: 'the D3 and D4 arms are bit-for-bit equal to C4 for the global and the local risk decisions when the grid events are absent',
      equalityTriggers: true,
      precedence: ELG_E1_DECISION_PRIORITY,
      cooldownSessions: 20,
      cooldownIsNotExtendable: true,
      durationRecoverySessions: 5,
      durationRecoveryCondition: 'breadth60 >= 0.60 and regime != riskOff for five consecutive decision sessions',
    },
    companyActions: {
      dividendTaxNumerator: 20,
      dividendTaxDenominator: 100,
      dividendTaxRule:
        'the tax is the EXACT rational 20/100 of the gross receivable; a decimal fraction is never used, because roundHalfUp(gross * 0.2, 100) would compute 0.2% and not 20%',
      entitlement: 'the settled share quantity at the record-date close',
      receivable:
        'gross = dividendPerShareFen * entitledQty, tax = roundHalfUp(gross * 20, 100), net = gross - tax',
      cashAvailability:
        'the receivable moves to the pending cash credit at the pay-date CLOSE and is credited to the available cash at the next canonical session; the pending amount is never spendable on the pay date',
      shareFactor:
        'a positive rational factor; the quantity is MULTIPLIED by the factor, the price and the VWAP are adjusted by the INVERSE and the total historical notional and the total cost basis are PRESERVED; the sellability is transformed bucket for bucket',
      cancellation:
        'an effective company action cancels EVERY unfilled GRID order of the symbol, the buys AND the sells, releases each reservation and emits exactly ONE terminal record per cancelled order; the ordinary core orders are NEVER cancelled',
      fractionalAction: 'BLOCKED_REQUIRED_FACT / UNSUPPORTED_FRACTIONAL_ACTION; the engine never invents a cash-in-lieu',
      idempotency:
        'an EXACT duplicate action id is idempotent and a conflicting action id fails closed on the affected symbol',
    },
    metrics: {
      source: 'the accepted ER0 contract/metrics.json formulas and null branches',
      evaluatedOn: 'small synthetic NAV paths only',
      passiveThresholdsHaveNoEconomicEffect: true,
      blockedCellsStayVisible: true,
      blockedCellsAreExcludedFromPareto: true,
    },
    canonicalOrders: [
      'facts by factId',
      'events by (sessionIndex, sequence, eventId)',
      'orders by orderId',
      'attempts by (sessionIndex, orderId, attemptNo, attemptId)',
      'fills by (sessionIndex, sequence, fillId)',
      'lots by (symbol, sleeve, acquiredSessionIndex, chainId|null, lotId)',
      'reservations by reservationId',
      'chains by chainId',
      'actions by (effectiveSessionIndex, symbol, actionId)',
      'NAV by sessionIndex',
      'episodes by (cellId, cohortId|null, peakSessionIndex, episodeId)',
      'the metric, the survival and the Pareto rows by their accepted ER0 identity keys',
    ],
    eventKinds: ELG_E1_EVENT_KINDS,
    eventRecords:
      'every event is a FLAT closed record of its kind: the envelope plus the exact fields of contract 9.3, with no detail wrapper and no extra field',
    sourceFactIds:
      'every event binds the EXACT facts it used: a session-wide event binds the session fact and the facts of the marks it refreshed, and a symbol-scoped event binds the session fact and the fact of its symbol',
    reducerPurity:
      'the reducer is a pure transition: the working state is a DEEP COPY and nothing reachable from the input state, the fixture or the prior account is ever mutated',
    schemaNames: ELG_E1_SCHEMA_NAMES,
    sessionProcessingOrder: ELG_E1_SESSION_PROCESSING_ORDER,
    boundaries: [
      'no network, no credential and no provider call',
      'no D1 value and no D1 raw-value read',
      'no historical replay and no performance claim',
      'no RF1 48-cell execution and no parameter selection',
      'no production database, service, Prisma, migration, scheduler, MCP, broker, order or capital',
      'no REST, API, frontend, catalog, route or shared-service change',
      'no current-universe backfill, no hold-out read and no DLV3 reuse',
      'no edit of the accepted ARC-1, C4, ER0, campaign or rejected-E0 bytes',
      'no wall-clock, process id, absolute path, inode or random value in a canonical economic byte',
      'no human-page-ready or production-ready claim',
    ],
    limitations: ELG_E1_LIMITATIONS,
    declaration:
      'the E1 engine is a fixture-only mechanics engine; it proves accounting, order-chain, risk-state, metric and artifact mechanics and it proves NOTHING about profitability, alpha or production readiness',
  };
}

/** The digest of the engine contract artifact. */
export function engineContractDigest(contract: ElgE1EngineContract): string {
  return canonicalDigest(contract);
}
