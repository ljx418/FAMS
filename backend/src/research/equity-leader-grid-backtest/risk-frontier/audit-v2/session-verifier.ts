/**
 * ELG-E1V — the independent session-boundary verifier.
 *
 * The verifier replays the lot ledger from the PRIOR OBSERVED BOUNDARY and proves that the
 * actual engine lot state at every session boundary equals that replay.
 *
 * The verifier is INDEPENDENT of the engine: it imports no engine helper. The FIFO
 * selection, the basis allocation, the signed realized-P&L allocation, the buy creation,
 * the T+1 settlement and the share-action transformation are all re-derived here from the
 * frozen contract, from the sealed fixture and from the engine EVENTS.
 *
 * The claim is a SESSION-BOUNDARY claim. The per-fill placement of two fills in the SAME
 * session is not observable through the immutable engine and is published as the frozen
 * limitation `NO_PER_FILL_ENGINE_OBSERVER`. The chain membership is DECLARED CONTEXT: the
 * verifier proves the accounting INSIDE the prior observed chain membership and never
 * claims to have proved how the chain was constructed.
 */

import {
  allocateRealizedPnlFen,
  canonicalDigest,
  compareStrings,
  deterministicId,
  roundHalfUp,
} from './canonical.js';
import {
  E1V_LIMITATION_CHAIN_DECLARED_CONTEXT,
  E1V_LIMITATION_NO_PER_FILL_OBSERVER,
  E1V_PREDICTION_PROVENANCE,
  ElgE1vChainContext,
  ElgE1vCheck,
  ElgE1vFinalObservedState,
  ElgE1vVerificationBlock,
  ElgE1vLotContext,
  ElgE1vPredictedSellTransition,
  ElgE1vSellAllocation,
  ElgE1vSessionBoundary,
  ElgE1vSelectionMode,
} from './contracts.js';
import { observeFixture } from './observer.js';
import type { ElgE1vObservation, ElgE1vObservedSession } from './observer.js';
import type {
  ElgE1Chain,
  ElgE1Event,
  ElgE1FixtureBundle,
  ElgE1Lot,
} from '../engine/types.js';

/** The FILL event of the engine, narrowed from the allowed event union. */
type ElgE1vFillEvent = Extract<ElgE1Event, { kind: 'FILL' }>;

/** The result of the verification of one fixture. */
export interface ElgE1vFixtureVerification {
  readonly fixtureId: string;
  readonly passed: boolean;
  readonly checkCount: number;
  readonly failedCheckIds: string[];
  readonly firstDivergentSessionIndex: number | null;
  readonly boundaries: ElgE1vSessionBoundary[];
  readonly finalObservedState: ElgE1vFinalObservedState;
  readonly engineEvents: Record<string, unknown>[];
  readonly totalFillRealizedPnlFen: number;
  readonly predictedFillRealizedPnlFen: number;
  readonly economicSha256: string;
  readonly checks: ElgE1vCheck[];
}

/** The lot order of contract 4.3. */
function compareLotContexts(left: ElgE1vLotContext, right: ElgE1vLotContext): number {
  return (
    compareStrings(left.symbol, right.symbol) ||
    compareStrings(left.sleeve, right.sleeve) ||
    (left.acquiredSessionIndex - right.acquiredSessionIndex) ||
    compareStrings(left.chainId ?? '', right.chainId ?? '') ||
    compareStrings(left.lotId, right.lotId)
  );
}

/** The chain order of contract 4.3. */
function compareChainContexts(left: ElgE1vChainContext, right: ElgE1vChainContext): number {
  return compareStrings(left.chainId, right.chainId);
}

/** Project an engine lot into the exact contract lot context. */
export function lotContextOf(lot: ElgE1Lot): ElgE1vLotContext {
  return {
    lotId: lot.lotId,
    symbol: lot.symbol,
    sleeve: lot.sleeve,
    chainId: lot.chainId,
    qty: lot.qty,
    settledQty: lot.settledQty,
    acquiredSessionIndex: lot.acquiredSessionIndex,
    settlesAtSessionIndex: lot.settlesAtSessionIndex,
    rawCostBasisFen: lot.rawCostBasisFen,
    allocatedBuyCostFen: lot.allocatedBuyCostFen,
    signalCostFen: lot.signalCostFen,
    realizedPnlFen: lot.realizedPnlFen,
  };
}

/** Project an engine chain into the exact contract chain context. */
export function chainContextOf(chain: ElgE1Chain): ElgE1vChainContext {
  return {
    chainId: chain.chainId,
    symbol: chain.symbol,
    kind: chain.kind,
    parentChainId: chain.parentChainId,
    parentOrderId: chain.parentOrderId,
    childOrderId: chain.childOrderId,
    rebuyOrderId: chain.rebuyOrderId,
    boundLotIds: [...chain.boundLotIds].sort(compareStrings),
    parentFilledQty: chain.parentFilledQty,
    soldQty: chain.soldQty,
    parentBasisFen: chain.parentBasisFen,
    parentNotionalFen: chain.parentNotionalFen,
    realizedPnlFen: chain.realizedPnlFen,
    state: chain.state,
  };
}

/** The canonical lot order of a lot list. */
function sortLots(lots: readonly ElgE1vLotContext[]): ElgE1vLotContext[] {
  return [...lots].sort(compareLotContexts);
}

/** The canonical chain order of a chain list. */
function sortChains(chains: readonly ElgE1vChainContext[]): ElgE1vChainContext[] {
  return [...chains].sort(compareChainContexts);
}

/**
 * The observable skeleton of a predicted sell transition.
 *
 * The per-lot allocations are EXCLUDED: they are the only published field that the
 * immutable engine cannot let an independent verifier observe, and that is the frozen
 * `NO_PER_FILL_ENGINE_OBSERVER` limitation.
 */
export function transitionSkeleton(
  transition: ElgE1vPredictedSellTransition,
): Record<string, unknown> {
  return {
    fillId: transition.fillId,
    orderId: transition.orderId,
    sessionIndex: transition.sessionIndex,
    symbol: transition.symbol,
    sleeve: transition.sleeve,
    declaredChainId: transition.declaredChainId,
    selectionMode: transition.selectionMode,
    orderedEligibleLotIds: transition.orderedEligibleLotIds,
    reportedBoundLotIds: transition.reportedBoundLotIds,
    totalQty: transition.totalQty,
    totalRawBasisFen: transition.totalRawBasisFen,
    totalBuyCostFen: transition.totalBuyCostFen,
    totalRealizedPnlFen: transition.totalRealizedPnlFen,
    provenance: transition.provenance,
  };
}

/** The next canonical session index after the current one. */
function nextCanonicalSessionIndex(bundle: ElgE1FixtureBundle, sessionIndex: number): number | null {
  for (let index = sessionIndex + 1; index < bundle.sessions.length; index += 1) {
    if (bundle.sessions[index]!.isCanonicalSession) return index;
  }
  return null;
}

/** The fact of one symbol of one session. */
function factOf(
  facts: readonly { readonly symbol: string; readonly qfqCloseFen: number | null }[],
  symbol: string,
): { readonly symbol: string; readonly qfqCloseFen: number | null } | undefined {
  return facts.find((fact) => fact.symbol === symbol);
}

/** The FIFO order of the eligible lots: `(acquiredSessionIndex, chainId|null, lotId)`. */
function compareEligibleLots(
  left: ElgE1vLotContext,
  right: ElgE1vLotContext,
): number {
  return (
    (left.acquiredSessionIndex - right.acquiredSessionIndex) ||
    compareStrings(left.chainId ?? '', right.chainId ?? '') ||
    compareStrings(left.lotId, right.lotId)
  );
}

/** The replay state of one fixture: the predicted lots and the applied action ids. */
interface ReplayState {
  lots: ElgE1vLotContext[];
  readonly appliedActionIds: Set<string>;
}

/**
 * The independent replay of one session.
 *
 * The order is the frozen one: the effective share actions known by the close, the T+1
 * settlement and then the new session fills in engine event sequence order.
 */
function replaySession(
  bundle: ElgE1FixtureBundle,
  observed: ElgE1vObservedSession,
  replay: ReplayState,
  priorChains: readonly ElgE1vChainContext[],
): {
  readonly lots: ElgE1vLotContext[];
  readonly transitions: ElgE1vPredictedSellTransition[];
  readonly failures: string[];
} {
  const failures: string[] = [];
  const session = bundle.sessions[observed.sessionIndex]!;
  let lots = replay.lots.map((lot) => ({ ...lot }));

  // ---- 1. the effective share actions known by the close ---------------------------------
  const closeAt = Date.parse(session.sessionCloseAt);
  for (const action of bundle.companyActions) {
    if (action.exDate !== session.sessionDate) continue;
    const announcedAt = Date.parse(action.announcedAt);
    if (!Number.isFinite(announcedAt) || !Number.isFinite(closeAt)) continue;
    if (announcedAt > closeAt) continue;
    if (replay.appliedActionIds.has(action.actionId)) continue;
    if (action.actionType === 'CASH_DIVIDEND') {
      // A cash dividend never changes a lot.
      replay.appliedActionIds.add(action.actionId);
      continue;
    }
    const numerator = action.shareFactorNumerator ?? 0;
    const denominator = action.shareFactorDenominator ?? 0;
    if (numerator <= 0 || denominator <= 0) continue;
    const affected = lots.filter((lot) => lot.symbol === action.symbol);
    let applicable = true;
    for (const lot of affected) {
      if ((lot.qty * numerator) % denominator !== 0) applicable = false;
      if ((lot.settledQty * numerator) % denominator !== 0) applicable = false;
    }
    if (!applicable) {
      // The whole action is blocked: no lot is transformed and the action is not applied.
      // The engine MUST fail closed on the same action, otherwise the boundary diverges.
      const engineEvent = observed.newEvents.find(
        (event): event is Extract<ElgE1Event, { kind: 'COMPANY_ACTION' }> =>
          event.kind === 'COMPANY_ACTION' && event.actionId === action.actionId,
      );
      const engineState = engineEvent === undefined ? 'MISSING' : engineEvent.state;
      if (
        engineState !== 'UNSUPPORTED_FRACTIONAL_ACTION' &&
        engineState !== 'BLOCKED_REQUIRED_FACT'
      ) {
        failures.push(`SHARE_ACTION_FRACTIONAL_NOT_BLOCKED_${action.actionId}`);
      }
      continue;
    }
    lots = lots.map((lot) => {
      if (lot.symbol !== action.symbol) return lot;
      return {
        ...lot,
        qty: (lot.qty * numerator) / denominator,
        settledQty: (lot.settledQty * numerator) / denominator,
      };
    });
    replay.appliedActionIds.add(action.actionId);
  }

  // ---- 2. the T+1 settlement -------------------------------------------------------------
  lots = lots.map((lot) => {
    if (lot.settlesAtSessionIndex === null) return lot;
    if (lot.settlesAtSessionIndex > observed.sessionIndex) return lot;
    if (lot.settledQty >= lot.qty) return lot;
    return { ...lot, settledQty: lot.qty };
  });

  // ---- 3. the new session fills in engine event sequence order ----------------------------
  const transitions: ElgE1vPredictedSellTransition[] = [];
  const fills = observed.newEvents
    .filter((event): event is ElgE1vFillEvent => event.kind === 'FILL')
    .slice()
    .sort((left, right) => left.sequence - right.sequence);
  for (const fill of fills) {
    if (fill.side === 'buy') {
      const created = replayBuy(bundle, observed, fill, lots);
      if (created === null) {
        failures.push(`BUY_CREATION_${fill.fillId}`);
        continue;
      }
      lots = [...lots, created];
      continue;
    }
    const transition = replaySell(
      observed,
      fill,
      lots,
      priorChains,
      failures,
    );
    if (transition === null) continue;
    transitions.push(transition.transition);
    lots = transition.lots;
  }

  return { lots: sortLots(lots), transitions, failures };
}

/**
 * The independent creation of the lot of one BUY fill.
 *
 * The lot identifier is derived from the frozen deterministic-ID formula and it must equal
 * the event's sole bound lot id. The signal cost is the frozen weighted rule of the
 * reducer, re-derived here.
 */
function replayBuy(
  bundle: ElgE1FixtureBundle,
  observed: ElgE1vObservedSession,
  fill: ElgE1vFillEvent,
  lots: readonly ElgE1vLotContext[],
): ElgE1vLotContext | null {
  // The immutable engine reserves the FILL RECORD's sequence before it pushes the FILL
  // EVENT, so the record's sequence is the event's sequence minus one. The derived
  // identifier is checked against the event's own identifier, so a change of the engine's
  // sequence semantics fails loudly instead of silently.
  const fillRecordSequence = fill.sequence - 1;
  const fillId = deterministicId([
    'fill',
    bundle.fixtureId,
    bundle.cellId,
    fill.orderId,
    fillRecordSequence,
  ]);
  if (fillId !== fill.fillId) return null;
  const lotId = deterministicId([
    'lot',
    bundle.fixtureId,
    bundle.cellId,
    fill.symbol,
    fill.sleeve,
    fill.orderId,
    fillId,
  ]);
  if (fill.boundLotIds.length !== 1 || fill.boundLotIds[0] !== lotId) return null;
  const session = bundle.sessions[observed.sessionIndex]!;
  const fact = factOf(session.facts, fill.symbol);
  const signalCloseFen = fact?.qfqCloseFen ?? null;
  const existing = lots.filter(
    (lot) => lot.symbol === fill.symbol && lot.sleeve === fill.sleeve && lot.qty > 0,
  );
  const existingQty = existing.reduce((total, lot) => total + lot.qty, 0);
  const basis = existing.reduce((total, lot) => total + lot.signalCostFen * lot.qty, 0);
  const nextQty = existingQty + fill.qty;
  const signalCostFen =
    signalCloseFen === null
      ? 0
      : roundHalfUp(basis + fill.qty * signalCloseFen, nextQty);
  return {
    lotId,
    symbol: fill.symbol,
    sleeve: fill.sleeve,
    chainId: fill.chainId,
    qty: fill.qty,
    settledQty: 0,
    acquiredSessionIndex: observed.sessionIndex,
    settlesAtSessionIndex: nextCanonicalSessionIndex(bundle, observed.sessionIndex),
    rawCostBasisFen: fill.rawOpenFen * fill.qty,
    allocatedBuyCostFen: fill.costFen,
    signalCostFen,
    realizedPnlFen: 0,
  };
}

/**
 * The DECLARED-CHAIN eligibility predicate of contract 53 section 5.4.
 *
 * A lot is eligible for a declared-chain sell when it matches the fill's symbol and sleeve,
 * occurs in the prior boundary's observed chain context for the declared chain, and belongs
 * to the one exact owning chain frozen by amendment 63. A child-sell owns its direct parent
 * buy-chain lots; every other chain owns only its own lots. Recursive ancestors are forbidden.
 */
export function isDeclaredChainEligible(
  lot: ElgE1vLotContext,
  declaredChainId: string,
  priorChains: readonly ElgE1vChainContext[],
): boolean {
  const priorChain = priorChains.find((chain) => chain.chainId === declaredChainId);
  if (priorChain === undefined) return false;
  if (!priorChain.boundLotIds.includes(lot.lotId)) return false;
  const owningChainId =
    priorChain.kind === 'child_sell' ? priorChain.parentChainId : priorChain.chainId;
  return owningChainId !== null && lot.chainId === owningChainId;
}

/**
 * The independent replay of one SELL fill.
 *
 * The eligible lots are derived from the prior observed chain context; the event's
 * `boundLotIds` is never used to select the candidates. The basis and the buy cost are
 * allocated proportionally with the frozen half-up rule and the signed realized P&L is
 * allocated with the integer largest remainder.
 */
function replaySell(
  observed: ElgE1vObservedSession,
  fill: ElgE1vFillEvent,
  lots: readonly ElgE1vLotContext[],
  priorChains: readonly ElgE1vChainContext[],
  failures: string[],
): { readonly transition: ElgE1vPredictedSellTransition; readonly lots: ElgE1vLotContext[] } | null {
  const declaredChainId = fill.chainId;
  let selectionMode: ElgE1vSelectionMode;
  let boundLotIds: string[];
  if (declaredChainId === null) {
    selectionMode = 'FULL_SLEEVE_FIFO';
    boundLotIds = [];
  } else {
    selectionMode = 'DECLARED_CHAIN_FIFO';
    const priorChain = priorChains.find((chain) => chain.chainId === declaredChainId);
    if (priorChain === undefined) {
      failures.push(`MISSING_PRIOR_CHAIN_CONTEXT_${declaredChainId}`);
      return null;
    }
    boundLotIds = [...priorChain.boundLotIds];
  }
  const eligible = lots
    .filter((lot) => {
      if (lot.symbol !== fill.symbol || lot.sleeve !== fill.sleeve) return false;
      if (lot.qty <= 0 || lot.settledQty <= 0) return false;
      if (declaredChainId !== null) {
        // The full predicate of contract 53 section 5.4: the live settled lot must match
        // (symbol, sleeve, chainId) and must occur in the prior boundary's observed chain
        // context for the declared chain.
        if (!boundLotIds.includes(lot.lotId)) return false;
        if (!isDeclaredChainEligible(lot, declaredChainId, priorChains)) return false;
      }
      return true;
    })
    .sort(compareEligibleLots);
  const orderedEligibleLotIds = eligible.map((lot) => lot.lotId);

  const preByLot = new Map(lots.map((lot) => [lot.lotId, lot]));
  const working = new Map(lots.map((lot) => [lot.lotId, { ...lot }]));
  const consumed: {
    lotId: string;
    take: number;
    rawBasisFen: number;
    buyCostFen: number;
  }[] = [];
  let remaining = fill.qty;
  let totalRawBasisFen = 0;
  let totalBuyCostFen = 0;
  for (const lot of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(lot.qty, lot.settledQty, remaining);
    if (take <= 0) continue;
    remaining -= take;
    const rawBasisFen =
      lot.qty === 0 ? 0 : roundHalfUp(lot.rawCostBasisFen * take, lot.qty);
    const buyCostFen =
      lot.qty === 0 ? 0 : roundHalfUp(lot.allocatedBuyCostFen * take, lot.qty);
    totalRawBasisFen += rawBasisFen;
    totalBuyCostFen += buyCostFen;
    consumed.push({ lotId: lot.lotId, take, rawBasisFen, buyCostFen });
    const current = working.get(lot.lotId)!;
    working.set(lot.lotId, {
      ...current,
      qty: current.qty - take,
      settledQty: Math.max(0, current.settledQty - take),
      rawCostBasisFen: current.rawCostBasisFen - rawBasisFen,
      allocatedBuyCostFen: current.allocatedBuyCostFen - buyCostFen,
    });
  }
  if (remaining > 0) {
    failures.push(`INSUFFICIENT_ELIGIBLE_QUANTITY_${fill.fillId}`);
    return null;
  }
  const totalRealizedPnlFen = fill.cashDeltaFen - (totalRawBasisFen + totalBuyCostFen);
  const signedByLot = allocateRealizedPnlFen(
    totalRealizedPnlFen,
    consumed.map((entry) => ({
      lotId: entry.lotId,
      rawBasisFen: entry.rawBasisFen,
      buyCostFen: entry.buyCostFen,
    })),
  );
  const allocations: ElgE1vSellAllocation[] = consumed.map((entry) => {
    const pre = preByLot.get(entry.lotId)!;
    const current = working.get(entry.lotId)!;
    const signed = signedByLot.get(entry.lotId) ?? 0;
    return {
      lotId: entry.lotId,
      preQty: pre.qty,
      preSettledQty: pre.settledQty,
      consumedQty: entry.take,
      postQty: current.qty,
      postSettledQty: current.settledQty,
      rawBasisAllocatedFen: entry.rawBasisFen,
      buyCostAllocatedFen: entry.buyCostFen,
      predictedRealizedPnlFen: signed,
      postRawBasisFen: current.rawCostBasisFen,
      postBuyCostFen: current.allocatedBuyCostFen,
      predictedPostRealizedPnlFen: current.realizedPnlFen + signed,
    };
  });
  const nextLots = [...working.values()].map((lot) => ({
    ...lot,
    realizedPnlFen: lot.realizedPnlFen + (signedByLot.get(lot.lotId) ?? 0),
  }));
  return {
    transition: {
      fillId: fill.fillId,
      orderId: fill.orderId,
      sessionIndex: observed.sessionIndex,
      symbol: fill.symbol,
      sleeve: fill.sleeve,
      declaredChainId,
      selectionMode,
      orderedEligibleLotIds,
      reportedBoundLotIds: [...fill.boundLotIds],
      allocations,
      totalQty: fill.qty,
      totalRawBasisFen,
      totalBuyCostFen,
      totalRealizedPnlFen,
      provenance: E1V_PREDICTION_PROVENANCE,
    },
    lots: nextLots,
  };
}

/**
 * Verify one observed fixture.
 *
 * The verifier compares the predicted lot set with the captured observed lot set at EVERY
 * session boundary and it reports the FIRST divergent session exactly.
 */
export function verifyFixture(observation: ElgE1vObservation): ElgE1vFixtureVerification {
  const bundle = observation.bundle;
  const boundaries: ElgE1vSessionBoundary[] = [];
  const replay: ReplayState = { lots: [], appliedActionIds: new Set<string>() };
  let priorObservedLots: ElgE1vLotContext[] = [];
  let priorObservedChains: ElgE1vChainContext[] = [];
  let firstDivergentSessionIndex: number | null = null;
  const checks: ElgE1vCheck[] = [];
  let totalFillRealizedPnlFen = 0;
  let predictedFillRealizedPnlFen = 0;

  for (const observed of observation.sessions) {
    const observedLots = sortLots(observed.state.account.lots.map(lotContextOf));
    const observedChains = sortChains(observed.state.account.chains.map(chainContextOf));
    const replayed = replaySession(bundle, observed, replay, priorObservedChains);
    const boundaryFailures = [...replayed.failures];

    // The boundary equality: the predicted and the observed lot sets are byte-equal.
    if (canonicalDigest(replayed.lots) !== canonicalDigest(observedLots)) {
      boundaryFailures.push('BOUNDARY_LOT_MISMATCH');
    }
    // The reported bound lot ids of every sell must equal the independently consumed ids.
    for (const transition of replayed.transitions) {
      if (
        canonicalDigest(transition.reportedBoundLotIds) !==
        canonicalDigest(
          transition.allocations.map((allocation) => allocation.lotId),
        )
      ) {
        boundaryFailures.push(`REPORTED_BOUND_LOT_IDS_MISMATCH_${transition.fillId}`);
      }
    }
    // The realized P&L of the session's fills must reconcile with the lot deltas.
    // The OBSERVED realized P&L of the session's fills: the engine's own fill records.
    // The FROZEN definition is the proceeds MINUS the allocated raw basis and buy cost,
    // never the cash proceeds.
    const sessionFillRealized = observed.state.account.fills
      .filter((fill) => fill.sessionIndex === observed.sessionIndex && fill.side === 'sell')
      .reduce((total, fill) => total + fill.realizedPnlFen, 0);
    totalFillRealizedPnlFen += sessionFillRealized;
    predictedFillRealizedPnlFen += replayed.transitions.reduce(
      (total, transition) => total + transition.totalRealizedPnlFen,
      0,
    );

    const boundaryChecks: ElgE1vCheck[] = [
      {
        checkId: 'E1V-05',
        passed: boundaryFailures.length === 0,
        sessionIndex: observed.sessionIndex,
        detailCode:
          boundaryFailures.length === 0
            ? 'BOUNDARY_REPLAY_EQUALS_OBSERVED_STATE'
            : boundaryFailures[0]!,
      },
    ];
    if (boundaryFailures.length > 0 && firstDivergentSessionIndex === null) {
      firstDivergentSessionIndex = observed.sessionIndex;
      boundaryChecks.push({
        checkId: 'E1V-15',
        passed: true,
        sessionIndex: observed.sessionIndex,
        detailCode: 'FIRST_DIVERGENT_SESSION_REPORTED',
      });
    }

    boundaries.push({
      sessionIndex: observed.sessionIndex,
      sessionDate: observed.sessionDate,
      isCanonicalSession: observed.isCanonicalSession,
      priorObservedLots,
      priorObservedChains,
      newEngineEvents: observed.newEvents as unknown as Record<string, unknown>[],
      observedLots,
      observedChains,
      predictedLots: replayed.lots,
      predictedSellTransitions: replayed.transitions,
      checks: boundaryChecks,
    });
    checks.push(...boundaryChecks);

    replay.lots = replayed.lots;
    priorObservedLots = observedLots;
    priorObservedChains = observedChains;
  }

  const finalObservedLots = sortLots(
    observation.sessions[observation.sessions.length - 1]?.state.account.lots.map(lotContextOf) ?? [],
  );
  const finalObservedChains = sortChains(
    observation.sessions[observation.sessions.length - 1]?.state.account.chains.map(chainContextOf) ?? [],
  );
  const totalLotRealizedPnlFen = finalObservedLots.reduce(
    (total, lot) => total + lot.realizedPnlFen,
    0,
  );

  const fixtureChecks: ElgE1vCheck[] = [
    {
      checkId: 'E1V-02',
      passed: observation.inputStateUnchanged,
      sessionIndex: null,
      detailCode: observation.inputStateUnchanged
        ? 'OBSERVER_INPUT_STATE_UNCHANGED'
        : 'OBSERVER_INPUT_STATE_MUTATED',
    },
    {
      checkId: 'E1V-05',
      passed: firstDivergentSessionIndex === null,
      sessionIndex: firstDivergentSessionIndex,
      detailCode:
        firstDivergentSessionIndex === null
          ? 'ALL_SESSION_BOUNDARIES_REPLAYED'
          : 'FIRST_DIVERGENT_SESSION',
    },
    {
      checkId: 'E1V-13',
      passed: boundaries.every((boundary) =>
        boundary.checks.some(
          (check) => check.checkId === 'E1V-05' && check.passed,
        ),
      ),
      sessionIndex: null,
      detailCode: 'BUY_CREATION_T1_AND_SHARE_ACTIONS_REPLAYED',
    },
    {
      checkId: 'E1V-14',
      passed:
        predictedFillRealizedPnlFen === totalLotRealizedPnlFen &&
        totalFillRealizedPnlFen === totalLotRealizedPnlFen,
      sessionIndex: null,
      detailCode:
        predictedFillRealizedPnlFen === totalLotRealizedPnlFen &&
        totalFillRealizedPnlFen === totalLotRealizedPnlFen
          ? 'SIGNED_REALIZED_ALLOCATION_CONSERVES'
          : `SIGNED_REALIZED_ALLOCATION_DIVERGES_PREDICTED_${String(predictedFillRealizedPnlFen)}_OBSERVED_${String(totalFillRealizedPnlFen)}_LOTS_${String(totalLotRealizedPnlFen)}`,
    },
  ];

  const engineEvents = observation.sessions
    .flatMap((session) => session.newEvents)
    .map((event) => event as unknown as Record<string, unknown>);

  const economicSha256 = canonicalDigest({
    boundaries: boundaries.map((boundary) => ({
      sessionIndex: boundary.sessionIndex,
      observedLots: boundary.observedLots,
      predictedLots: boundary.predictedLots,
      // The PER-FILL allocations are EXCLUDED from the economic hash: the immutable engine
      // has no per-fill observer boundary, so the per-fill placement is the frozen M07
      // limitation and it may not enter a proof that is reverified.
      predictedSellTransitions: boundary.predictedSellTransitions.map(transitionSkeleton),
    })),
    finalObservedState: {
      lots: finalObservedLots,
      chains: finalObservedChains,
      totalFillRealizedPnlFen,
      totalLotRealizedPnlFen,
    },
  });

  const allChecks = [...checks, ...fixtureChecks];
  const failedCheckIds = [
    ...new Set(allChecks.filter((check) => !check.passed).map((check) => check.checkId)),
  ];
  return {
    fixtureId: bundle.fixtureId,
    passed: failedCheckIds.length === 0,
    checkCount: allChecks.length,
    failedCheckIds,
    firstDivergentSessionIndex,
    boundaries,
    finalObservedState: {
      lots: finalObservedLots,
      chains: finalObservedChains,
      totalFillRealizedPnlFen,
      totalLotRealizedPnlFen,
    },
    engineEvents,
    totalFillRealizedPnlFen,
    predictedFillRealizedPnlFen,
    economicSha256,
    checks: fixtureChecks,
  };
}

/** The two frozen limitation literals of this Stage. */
export const E1V_FROZEN_LIMITATIONS: readonly string[] = Object.freeze([
  E1V_LIMITATION_NO_PER_FILL_OBSERVER,
  E1V_LIMITATION_CHAIN_DECLARED_CONTEXT,
]);

/**
 * Verify a PUBLISHED artifact against the immutable engine.
 *
 * The artifact verification re-observes the fixture with the observer, replays the lot
 * ledger independently and compares:
 *
 *   - the artifact's ENGINE EVENTS with the observed events (byte-equal);
 *   - the artifact's OBSERVED BOUNDARY with the live observed boundary (byte-equal);
 *   - the artifact's schema with the closed schema.
 *
 * The artifact's PREDICTED per-fill allocations are NOT re-verified here: the immutable
 * engine has no per-fill observer boundary, so the per-fill placement of two fills in the
 * same session is provably not observable. That is the frozen limitation
 * `NO_PER_FILL_ENGINE_OBSERVER` and it is the reason the M07 transform is a documented
 * non-detection and never a passing proof.
 */
export function verifyArtifact(
  bundle: ElgE1FixtureBundle,
  artifact: {
    readonly engineEvents: readonly Record<string, unknown>[];
    readonly sessionBoundaries: readonly ElgE1vSessionBoundary[];
    readonly finalObservedState?: ElgE1vFinalObservedState;
    readonly verification?: ElgE1vVerificationBlock;
  },
  observation?: ElgE1vObservation,
): { readonly passed: boolean; readonly failedCheckIds: string[]; readonly detail: string } {
  const live = observation ?? observeFixture(bundle);
  const verification = verifyFixture(live);
  const failures: string[] = [];

  if (canonicalDigest(artifact.engineEvents) !== canonicalDigest(verification.engineEvents)) {
    failures.push('ENGINE_EVENTS_DIFFER_FROM_THE_OBSERVED_EVENTS');
  }
  if (artifact.sessionBoundaries.length !== verification.boundaries.length) {
    failures.push('SESSION_BOUNDARY_COUNT_DIFFERS');
  }
  const count = Math.min(
    artifact.sessionBoundaries.length,
    verification.boundaries.length,
  );
  for (let index = 0; index < count; index += 1) {
    const published = artifact.sessionBoundaries[index]!;
    const observed = verification.boundaries[index]!;
    if (published.sessionIndex !== observed.sessionIndex) {
      failures.push(`SESSION_INDEX_DIFFERS_AT_${index}`);
      break;
    }
    if (published.sessionDate !== observed.sessionDate) {
      failures.push(`SESSION_DATE_DIFFERS_AT_${index}`);
      break;
    }
    if (published.isCanonicalSession !== observed.isCanonicalSession) {
      failures.push(`CANONICAL_SESSION_FLAG_DIFFERS_AT_${index}`);
      break;
    }
    if (
      canonicalDigest(published.priorObservedLots) !==
      canonicalDigest(observed.priorObservedLots)
    ) {
      failures.push(`PRIOR_OBSERVED_LOTS_DIFFER_AT_SESSION_${observed.sessionIndex}`);
      break;
    }
    if (
      canonicalDigest(published.priorObservedChains) !==
      canonicalDigest(observed.priorObservedChains)
    ) {
      failures.push(`PRIOR_OBSERVED_CHAINS_DIFFER_AT_SESSION_${observed.sessionIndex}`);
      break;
    }
    if (
      canonicalDigest(published.newEngineEvents) !==
      canonicalDigest(observed.newEngineEvents)
    ) {
      failures.push(`NEW_ENGINE_EVENTS_DIFFER_AT_SESSION_${observed.sessionIndex}`);
      break;
    }
    if (canonicalDigest(published.observedLots) !== canonicalDigest(observed.observedLots)) {
      failures.push(`OBSERVED_LOTS_DIFFER_AT_SESSION_${observed.sessionIndex}`);
      break;
    }
    if (canonicalDigest(published.observedChains) !== canonicalDigest(observed.observedChains)) {
      failures.push(`OBSERVED_CHAINS_DIFFER_AT_SESSION_${observed.sessionIndex}`);
      break;
    }
    // The PREDICTED lot state is an observable proof field: it is recomputed here and
    // compared byte for byte.
    if (canonicalDigest(published.predictedLots) !== canonicalDigest(observed.predictedLots)) {
      failures.push(`PREDICTED_LOTS_DIFFER_AT_SESSION_${observed.sessionIndex}`);
      break;
    }
    // The predicted sell transitions are compared by their OBSERVABLE skeleton; the
    // per-lot allocations are the frozen M07 limitation.
    if (
      canonicalDigest(published.predictedSellTransitions.map(transitionSkeleton)) !==
      canonicalDigest(observed.predictedSellTransitions.map(transitionSkeleton))
    ) {
      failures.push(`PREDICTED_SELL_TRANSITIONS_DIFFER_AT_SESSION_${observed.sessionIndex}`);
      break;
    }
    if (canonicalDigest(published.checks) !== canonicalDigest(observed.checks)) {
      failures.push(`BOUNDARY_CHECKS_DIFFER_AT_SESSION_${observed.sessionIndex}`);
      break;
    }
  }
  // The final observed state and the conservation totals are observable proof fields.
  if (artifact.finalObservedState !== undefined) {
    if (
      canonicalDigest(artifact.finalObservedState) !==
      canonicalDigest(verification.finalObservedState)
    ) {
      failures.push('FINAL_OBSERVED_STATE_DIFFERS');
    }
  }
  if (artifact.verification !== undefined) {
    if (artifact.verification.economicSha256 !== verification.economicSha256) {
      failures.push('ECONOMIC_SHA256_DIFFERS');
    }
    if (artifact.verification.passed !== verification.passed) {
      failures.push('VERIFICATION_PASSED_DIFFERS');
    }
    if (
      canonicalDigest([...artifact.verification.failedCheckIds].sort()) !==
      canonicalDigest([...verification.failedCheckIds].sort())
    ) {
      failures.push('FAILED_CHECK_IDS_DIFFER');
    }
    if (artifact.verification.checkCount !== verification.checkCount) {
      failures.push('CHECK_COUNT_DIFFERS');
    }
    if (
      artifact.verification.firstDivergentSessionIndex !==
      verification.firstDivergentSessionIndex
    ) {
      failures.push('FIRST_DIVERGENT_SESSION_INDEX_DIFFERS');
    }
  }
  return {
    passed: failures.length === 0,
    failedCheckIds: failures,
    detail:
      failures.length === 0
        ? 'the published artifact reproduces every observable proof field of the independent replay'
        : failures.join('; '),
  };
}
