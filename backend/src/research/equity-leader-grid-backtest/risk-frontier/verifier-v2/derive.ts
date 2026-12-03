/**
 * ELG-E2 — the verifier's independent expected-event derivation.
 *
 * The derivation starts from the sealed facts only. It never reads an observed event, an
 * observed payload or an observed state: it computes what the journal MUST contain, event
 * by event, and the acceptance matrix compares that expectation with the observation.
 *
 * The rules implemented here are the frozen rules of contract §5, §7, §8, §9, §10 and §11
 * and of the engine contract artifact. The source is independent of `engine-v2`.
 */

import { verifierCanonicalDigest, verifierDeterministicId, verifierRoundHalfUp } from './canonical.js';
import {
  VChain,
  VCompanyActionFact,
  VEvent,
  VFill,
  VFixture,
  VLot,
  VOrder,
  VPositionPolicy,
  VReceivable,
  VReservation,
  VSession,
  VSymbolFact,
} from './types.js';
import {
  VRiskDecision,
  vAllocateRealizedPnlFen,
  vCostBps,
  vCostFen,
  vDecisionRank,
  vEvaluateAttempt,
  vFloorToLot,
  vGridAffordable,
  vGridLevelQty,
  vGridMultiplier,
  vGridSpacingFen,
  vChildSellLimitFen,
  vParentBuyLimitFen,
  vRebuyLimitFen,
  vReservationFen,
  vRiskDecision,
} from './economics.js';
import {
  VWork,
  vAllocationId,
  vAttemptId,
  vChainId,
  vEmit,
  vFillId,
  vJournalPrefixSha256,
  vLiveQty,
  vLiquidationOrderCount,
  vLotId,
  vMarkedValues,
  vNavFen,
  vInitialWork,
  vNextCanonicalIndex,
  vOrderId,
  vPolicyOf,
  vProjectState,
  vReservationId,
  vRiskRowOf,
  vStateDigest,
} from './state.js';

/** One derived decision intent. */
interface VIntent {
  readonly orderId: string;
  readonly chainId: string | null;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly side: 'buy' | 'sell';
  readonly orderType: string;
  readonly reason: string;
  readonly requestedQty: number;
  readonly limitPriceFen: number | null;
  readonly gridLevel: number;
  readonly earliestSessionIndex: number;
}

/** The weighted average raw entry price of the live lots of one symbol and sleeve. */
function vSignalCostFen(work: VWork, symbol: string, sleeve: string): number | null {
  let qty = 0;
  let basis = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    if (lot.qty <= 0) continue;
    qty += lot.qty;
    basis += lot.remainingRawBasisFen;
  }
  if (qty <= 0) return null;
  return verifierRoundHalfUp(basis, qty);
}

/** The risk reason of one symbol and sleeve. */
function vSymbolRiskOf(
  work: VWork,
  symbol: string,
  sleeve: string,
  signalPriceFen: number | null,
): { readonly reason: string | null; readonly profitScalePpm: number } {
  const policy = vPolicyOf(work, symbol);
  const costFen = vSignalCostFen(work, symbol, sleeve);
  if (costFen === null || costFen <= 0 || signalPriceFen === null) {
    return { reason: null, profitScalePpm: 1_000_000 };
  }
  const gainPpm = Math.floor(((signalPriceFen - costFen) * 1_000_000) / costFen);
  const peakFen = policy.signalPeakRawFen;
  const trailingActivationPpm =
    peakFen === null || costFen <= 0
      ? 0
      : Math.floor(((peakFen - costFen) * 1_000_000) / costFen);
  const trailingDrawdownPpm =
    peakFen !== null && peakFen > 0
      ? Math.floor(((signalPriceFen - peakFen) * 1_000_000) / peakFen)
      : 0;
  let reason: string | null = null;
  if (gainPpm <= -90_000) reason = 'HARD_STOP';
  else if (trailingActivationPpm >= 180_000 && trailingDrawdownPpm <= -120_000) {
    reason = 'TRAILING_STOP';
  } else if (!policy.profitTier2Taken && gainPpm >= 350_000) reason = 'PROFIT_TIER_2';
  else if (!policy.profitTier1Taken && gainPpm >= 200_000) reason = 'PROFIT_TIER_1';
  const triggered =
    (policy.profitTier1Taken ? 1 : 0) +
    (policy.profitTier2Taken ? 1 : 0) +
    (reason === 'PROFIT_TIER_1' || reason === 'PROFIT_TIER_2' ? 1 : 0);
  const profitScalePpm =
    triggered === 0 ? 1_000_000 : triggered === 1 ? 750_000 : 562_500;
  return { reason, profitScalePpm };
}

/** The decisions of one session. */
function vDecideSession(input: {
  readonly work: VWork;
  readonly fixture: VFixture;
  readonly session: VSession;
  readonly sessionIndex: number;
  readonly nextSessionIndex: number;
  readonly costBps: number;
  readonly risk: VRiskDecision;
}): { readonly intents: VIntent[]; readonly chains: VChain[] } {
  const { work, fixture, session, nextSessionIndex, costBps, risk } = input;
  const intents: VIntent[] = [];
  const chains: VChain[] = [];
  const targetExposurePpm = risk.local.targetExposurePpm;
  const portfolioExit = risk.depthExit || risk.durationExit;
  const navFen = vNavFen(work);
  const weightOf = new Map<string, number>();
  for (const weight of session.sessionFact.symbolWeights) {
    weightOf.set(weight.symbol, weight.weightPpm);
  }

  // ---- the liquidation obligation ---------------------------------------------------------
  if (portfolioExit) {
    const reason = risk.depthExit ? 'PORTFOLIO_DEPTH_EXIT' : 'PORTFOLIO_DURATION_EXIT';
    const symbols = [...new Set([...work.lots.values()].map((lot) => lot.symbol))].sort();
    for (const symbol of symbols) {
      const generation = vLiquidationOrderCount(work, symbol) + 1;
      for (const sleeve of ['core', 'tactical'] as const) {
        const qty = vLiveQty(work, symbol, sleeve);
        if (qty <= 0) continue;
        intents.push({
          orderId: vOrderId(fixture, [symbol, 'liquidation', sleeve, generation]),
          chainId: null,
          generation,
          symbol,
          sleeve,
          side: 'sell',
          orderType: 'MARKETABLE_RAW_OPEN_SELL',
          reason,
          requestedQty: qty,
          limitPriceFen: null,
          gridLevel: 0,
          earliestSessionIndex: nextSessionIndex,
        });
      }
    }
  }

  // ---- the ordinary rebalance ----------------------------------------------------------------
  if (targetExposurePpm > 0 && !portfolioExit) {
    const heldSymbols = [...new Set([...work.lots.values()].map((lot) => lot.symbol))].sort();
    const symbols = [...new Set([...session.sessionFact.selectedSymbols, ...heldSymbols])].sort();
    for (const symbol of symbols) {
      const fact = session.symbolFacts.find((entry) => entry.symbol === symbol);
      const closeFen = fact?.rawCloseFen ?? null;
      if (closeFen === null || closeFen <= 0) continue;
      const weightPpm = weightOf.get(symbol) ?? 0;
      const riskOf = vSymbolRiskOf(work, symbol, 'core', closeFen);
      const forcedExit =
        riskOf.reason === 'HARD_STOP' ||
        riskOf.reason === 'TRAILING_STOP' ||
        riskOf.reason === 'INVALIDATION';
      const effectiveWeightPpm = forcedExit
        ? 0
        : Math.floor((weightPpm * riskOf.profitScalePpm) / 1_000_000);
      const targetNotionalFen = Math.floor(
        (navFen * targetExposurePpm * effectiveWeightPpm) / 1_000_000_000_000,
      );
      let controlTargetQty = vFloorToLot(Math.floor(targetNotionalFen / closeFen));
      const currentQty = vLiveQty(work, symbol, 'core');
      if (
        (riskOf.reason === 'PROFIT_TIER_1' || riskOf.reason === 'PROFIT_TIER_2') &&
        controlTargetQty > currentQty
      ) {
        controlTargetQty = currentQty;
      }
      const coreTargetQty = vFloorToLot(Math.floor((controlTargetQty * 700_000) / 1_000_000));
      const currentCoreQty = vLiveQty(work, symbol, 'core');
      const bandFen = Math.floor((closeFen * 60_000) / 1_000_000);
      if (coreTargetQty < currentCoreQty) {
        const riskSell =
          riskOf.reason === 'HARD_STOP' ||
          riskOf.reason === 'TRAILING_STOP' ||
          riskOf.reason === 'INVALIDATION' ||
          riskOf.reason === 'PROFIT_TIER_1' ||
          riskOf.reason === 'PROFIT_TIER_2';
        const deltaFen = (currentCoreQty - coreTargetQty) * closeFen;
        if (riskSell || coreTargetQty === 0 || deltaFen >= bandFen) {
          const rawSell = currentCoreQty - coreTargetQty;
          const requestedQty = coreTargetQty === 0 ? rawSell : vFloorToLot(rawSell);
          if (requestedQty > 0) {
            const reason = riskOf.reason ?? (coreTargetQty === 0 ? 'REBALANCE_EXIT' : 'REBALANCE_SELL');
            intents.push({
              orderId: vOrderId(fixture, [symbol, 'core', reason, input.sessionIndex]),
              chainId: null,
              generation: 0,
              symbol,
              sleeve: 'core',
              side: 'sell',
              orderType: 'MARKETABLE_RAW_OPEN_SELL',
              reason,
              requestedQty,
              limitPriceFen: null,
              gridLevel: 0,
              earliestSessionIndex: nextSessionIndex,
            });
          }
        }
      } else if (coreTargetQty > currentCoreQty) {
        const deltaFen = (coreTargetQty - currentCoreQty) * closeFen;
        if (deltaFen >= bandFen) {
          const requestedQty = vFloorToLot(coreTargetQty - currentCoreQty);
          if (requestedQty > 0) {
            intents.push({
              orderId: vOrderId(fixture, [symbol, 'core', 'REBALANCE_BUY', input.sessionIndex]),
              chainId: null,
              generation: 0,
              symbol,
              sleeve: 'core',
              side: 'buy',
              orderType: 'MARKETABLE_RAW_OPEN_BUY',
              reason: 'REBALANCE_BUY',
              requestedQty,
              limitPriceFen: null,
              gridLevel: 0,
              earliestSessionIndex: nextSessionIndex,
            });
          }
        }
      }
    }
  }

  // ---- the grid decisions --------------------------------------------------------------------
  const multiplier = vGridMultiplier(fixture.armId);
  if (multiplier !== null && targetExposurePpm > 0) {
    for (const symbol of session.sessionFact.selectedSymbols) {
      const fact = session.symbolFacts.find((entry) => entry.symbol === symbol);
      const closeFen = fact?.rawCloseFen ?? null;
      if (closeFen === null || closeFen <= 0) continue;
      const weightPpm = weightOf.get(symbol) ?? 0;
      const targetNotionalFen = Math.floor(
        (navFen * targetExposurePpm * weightPpm) / 1_000_000_000_000,
      );
      const controlTargetQty = vFloorToLot(Math.floor(targetNotionalFen / closeFen));
      const tacticalTargetQty = vFloorToLot(Math.floor((controlTargetQty * 300_000) / 1_000_000));
      const levelQty = vGridLevelQty(tacticalTargetQty);
      if (levelQty <= 0) continue;
      const spacingFen = vGridSpacingFen({
        qfqAtr20Fen: fact?.qfqAtr20Fen ?? null,
        rawCloseFen: closeFen,
        qfqCloseFen: fact?.qfqCloseFen ?? null,
        armId: fixture.armId,
      });
      if (spacingFen === null) continue;

      const occupied = new Set<number>();
      const chainByLevel = new Map<number, VChain>();
      for (const chain of work.chains.values()) {
        if (chain.symbol !== symbol) continue;
        chainByLevel.set(chain.gridLevel, chain);
        if (chain.state !== 'CANCELLED' && chain.state !== 'EXPIRED') occupied.add(chain.gridLevel);
      }

      const tacticalQty = vLiveQty(work, symbol, 'tactical');
      if (tacticalQty === 0 && occupied.size === 0) {
        const chainId = vChainId(fixture, [symbol, 'tactical', 1, input.sessionIndex]);
        const orderId = vOrderId(fixture, [chainId, 1]);
        chains.push({
          chainId,
          kind: 'parent_buy',
          parentChainId: null,
          owningChainId: chainId,
          generation: 1,
          symbol,
          sleeve: 'tactical',
          gridLevel: 1,
          state: 'INTENT',
          memberLotIds: [vLotId(fixture, orderId)],
          anchorRawFen: closeFen,
          executionRealizedPnlFen: 0,
          ownedRealizedPnlFen: 0,
        });
        intents.push({
          orderId,
          chainId,
          generation: 1,
          symbol,
          sleeve: 'tactical',
          side: 'buy',
          orderType: 'MARKETABLE_RAW_OPEN_BUY',
          reason: 'GRID_SEED',
          requestedQty: levelQty,
          limitPriceFen: null,
          gridLevel: 1,
          earliestSessionIndex: nextSessionIndex,
        });
        continue;
      }

      const orderedChains = [...work.chains.values()].sort((left, right) =>
        left.chainId < right.chainId ? -1 : left.chainId > right.chainId ? 1 : 0,
      );

      for (const chain of orderedChains) {
        if (chain.symbol !== symbol) continue;
        if (chain.kind !== 'parent_buy' && chain.kind !== 'conditional_rebuy') continue;
        if (chain.state !== 'FILLED' && chain.state !== 'PARTIALLY_FILLED') continue;
        if (chain.memberLotIds.length === 0) continue;
        const previousChildren = [...work.chains.values()].filter(
          (entry) => entry.kind === 'child_sell' && entry.parentChainId === chain.chainId,
        );
        const previousChild = previousChildren[previousChildren.length - 1];
        if (
          previousChild !== undefined &&
          previousChild.state !== 'EXPIRED' &&
          previousChild.state !== 'CANCELLED'
        ) {
          continue;
        }
        const parentOrder = [...work.orders.values()].find(
          (order) => order.chainId === chain.chainId,
        );
        if (parentOrder === undefined) continue;
        const parentBuy = [...work.fills.values()].find(
          (fill) => fill.orderId === parentOrder.orderId && fill.side === 'buy',
        );
        if (parentBuy === undefined) continue;
        const sellLimitFen = vChildSellLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (sellLimitFen === null) continue;
        const childChainId = vChainId(fixture, [symbol, 'child', chain.chainId, previousChildren.length]);
        const childOrderId = vOrderId(fixture, [childChainId, 1]);
        chains.push({
          chainId: childChainId,
          kind: 'child_sell',
          parentChainId: chain.chainId,
          owningChainId: chain.owningChainId,
          generation: chain.generation,
          symbol,
          sleeve: 'tactical',
          gridLevel: chain.gridLevel,
          state: 'INTENT',
          memberLotIds: [...chain.memberLotIds].sort(),
          anchorRawFen: chain.anchorRawFen,
          executionRealizedPnlFen: 0,
          ownedRealizedPnlFen: 0,
        });
        intents.push({
          orderId: childOrderId,
          chainId: childChainId,
          generation: chain.generation,
          symbol,
          sleeve: 'tactical',
          side: 'sell',
          orderType: 'LIMIT_RAW_OPEN_SELL',
          reason: 'GRID_CHILD',
          requestedQty: parentBuy.qty,
          limitPriceFen: sellLimitFen,
          gridLevel: chain.gridLevel,
          earliestSessionIndex: nextSessionIndex,
        });
      }

      for (const chain of orderedChains) {
        if (chain.symbol !== symbol) continue;
        if (chain.kind !== 'child_sell') continue;
        if (chain.state !== 'FILLED') continue;
        const childOrder = [...work.orders.values()].find(
          (order) => order.chainId === chain.chainId,
        );
        if (childOrder === undefined) continue;
        const childFill = [...work.fills.values()].find(
          (fill) => fill.orderId === childOrder.orderId,
        );
        if (childFill === undefined) continue;
        const parentChain = work.chains.get(chain.parentChainId ?? '');
        if (parentChain === undefined) continue;
        const parentOrder = [...work.orders.values()].find(
          (order) => order.chainId === parentChain.chainId,
        );
        if (parentOrder === undefined) continue;
        const parentBuy = [...work.fills.values()].find(
          (fill) => fill.orderId === parentOrder.orderId && fill.side === 'buy',
        );
        if (parentBuy === undefined) continue;
        const rebuyLimitFen = vRebuyLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (rebuyLimitFen === null) continue;
        const sellLimitFen = vChildSellLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (
          !vGridAffordable({
            rawSpacingFen: spacingFen,
            qty: childFill.qty,
            buyLimitFen: rebuyLimitFen,
            sellLimitFen,
            costBps,
          })
        ) {
          continue;
        }
        const previousRebuys = [...work.chains.values()].filter(
          (entry) => entry.kind === 'conditional_rebuy' && entry.parentChainId === chain.chainId,
        );
        const previousRebuy = previousRebuys[previousRebuys.length - 1];
        if (
          previousRebuy !== undefined &&
          previousRebuy.state !== 'EXPIRED' &&
          previousRebuy.state !== 'CANCELLED'
        ) {
          continue;
        }
        const rebuyChainId = vChainId(fixture, [symbol, 'rebuy', chain.chainId, previousRebuys.length]);
        const rebuyOrderId = vOrderId(fixture, [rebuyChainId, 1]);
        chains.push({
          chainId: rebuyChainId,
          kind: 'conditional_rebuy',
          parentChainId: chain.chainId,
          owningChainId: rebuyChainId,
          generation: chain.generation + 1,
          symbol,
          sleeve: 'tactical',
          gridLevel: chain.gridLevel,
          state: 'INTENT',
          memberLotIds: [vLotId(fixture, rebuyOrderId)],
          anchorRawFen: parentChain.anchorRawFen,
          executionRealizedPnlFen: 0,
          ownedRealizedPnlFen: 0,
        });
        intents.push({
          orderId: rebuyOrderId,
          chainId: rebuyChainId,
          generation: chain.generation + 1,
          symbol,
          sleeve: 'tactical',
          side: 'buy',
          orderType: 'LIMIT_RAW_OPEN_BUY',
          reason: 'GRID_REBUY',
          requestedQty: childFill.qty,
          limitPriceFen: rebuyLimitFen,
          gridLevel: chain.gridLevel,
          earliestSessionIndex: nextSessionIndex,
        });
      }

      const anchorFen = chainByLevel.get(1)?.anchorRawFen ?? null;
      if (anchorFen !== null) {
        let freeLevel: number | null = null;
        for (const level of [0, 1, 2]) {
          if (!occupied.has(level)) {
            freeLevel = level;
            break;
          }
        }
        if (freeLevel !== null) {
          const buyLimitFen = vParentBuyLimitFen(anchorFen, spacingFen);
          const sellLimitFen = vChildSellLimitFen(anchorFen, 1, spacingFen);
          if (
            sellLimitFen !== null &&
            vGridAffordable({
              rawSpacingFen: spacingFen,
              qty: levelQty,
              buyLimitFen,
              sellLimitFen,
              costBps,
            })
          ) {
            const chainId = vChainId(fixture, [symbol, 'tactical', freeLevel, input.sessionIndex]);
            const orderId = vOrderId(fixture, [chainId, 1]);
            chains.push({
              chainId,
              kind: 'parent_buy',
              parentChainId: null,
              owningChainId: chainId,
              generation: 1,
              symbol,
              sleeve: 'tactical',
              gridLevel: freeLevel,
              state: 'INTENT',
              memberLotIds: [vLotId(fixture, orderId)],
              anchorRawFen: null,
              executionRealizedPnlFen: 0,
              ownedRealizedPnlFen: 0,
            });
            intents.push({
              orderId,
              chainId,
              generation: 1,
              symbol,
              sleeve: 'tactical',
              side: 'buy',
              orderType: 'LIMIT_RAW_OPEN_BUY',
              reason: 'GRID_PARENT',
              requestedQty: levelQty,
              limitPriceFen: buyLimitFen,
              gridLevel: freeLevel,
              earliestSessionIndex: nextSessionIndex,
            });
          }
        }
      }
    }
  }

  const sorted = [...intents].sort((left, right) => {
    const byPriority = vDecisionRank(left.reason) - vDecisionRank(right.reason);
    if (byPriority !== 0) return byPriority;
    if (left.earliestSessionIndex !== right.earliestSessionIndex) {
      return left.earliestSessionIndex - right.earliestSessionIndex;
    }
    if (left.symbol !== right.symbol) return left.symbol < right.symbol ? -1 : 1;
    if (left.sleeve !== right.sleeve) return left.sleeve < right.sleeve ? -1 : 1;
    if (left.gridLevel !== right.gridLevel) return left.gridLevel - right.gridLevel;
    const leftChain = left.chainId ?? '';
    const rightChain = right.chainId ?? '';
    if (leftChain !== rightChain) return leftChain < rightChain ? -1 : 1;
    return left.orderId < right.orderId ? -1 : left.orderId > right.orderId ? 1 : 0;
  });
  return { intents: sorted, chains };
}

/** The order row of one intent. */
function vOrderOf(intent: VIntent, createdSessionIndex: number): VOrder {
  return {
    orderId: intent.orderId,
    chainId: intent.chainId,
    generation: intent.generation,
    symbol: intent.symbol,
    sleeve: intent.sleeve,
    side: intent.side,
    orderType: intent.orderType,
    reason: intent.reason,
    requestedQty: intent.requestedQty,
    filledQty: 0,
    remainingQty: intent.requestedQty,
    limitPriceFen: intent.limitPriceFen,
    createdSessionIndex,
    earliestSessionIndex: intent.earliestSessionIndex,
    state: 'INTENT',
  };
}

/** Apply one company action in the derivation. */
function vApplyCompanyAction(
  work: VWork,
  fixture: VFixture,
  session: VSession,
  action: VCompanyActionFact,
): void {
  if (work.appliedActions.has(action.actionId)) return;
  const conflicting = session.companyActionFacts.some(
    (entry) => entry.actionId === action.actionId && entry.factSha256 !== action.factSha256,
  );
  if (conflicting) return;

  const lotTransforms: {
    lotId: string;
    qtyBefore: number;
    qtyAfter: number;
    settledQtyBefore: number;
    settledQtyAfter: number;
    basisBeforeFen: number;
    basisAfterFen: number;
    buyCostBeforeFen: number;
    buyCostAfterFen: number;
  }[] = [];
  const entitledLotIds: string[] = [];
  let createdReceivable: VReceivable | null = null;
  const isShareAction = action.actionType !== 'CASH_DIVIDEND';

  if (isShareAction) {
    const numerator = action.shareFactorNumerator;
    const denominator = action.shareFactorDenominator;
    if (numerator === null || denominator === null || numerator <= 0 || denominator <= 0) return;
    for (const lot of [...work.lots.values()].sort((left, right) =>
      left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0,
    )) {
      if (lot.symbol !== action.symbol) continue;
      const qtyAfter = (lot.qty * numerator) / denominator;
      const settledQtyAfter = (lot.settledQty * numerator) / denominator;
      if (!Number.isSafeInteger(qtyAfter) || !Number.isSafeInteger(settledQtyAfter)) return;
      lotTransforms.push({
        lotId: lot.lotId,
        qtyBefore: lot.qty,
        qtyAfter,
        settledQtyBefore: lot.settledQty,
        settledQtyAfter,
        basisBeforeFen: lot.remainingRawBasisFen,
        basisAfterFen: lot.remainingRawBasisFen,
        buyCostBeforeFen: lot.allocatedBuyCostFen,
        buyCostAfterFen: lot.allocatedBuyCostFen,
      });
      entitledLotIds.push(lot.lotId);
    }
  } else {
    const dividend = action.dividendPerShareFen ?? 0;
    let entitledQty = 0;
    for (const lot of [...work.lots.values()].sort((left, right) =>
      left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0,
    )) {
      if (lot.symbol !== action.symbol) continue;
      if (lot.settledQty <= 0) continue;
      entitledQty += lot.settledQty;
      entitledLotIds.push(lot.lotId);
    }
    const grossFen = dividend * entitledQty;
    const taxFen = verifierRoundHalfUp(grossFen * 20, 100);
    const netFen = grossFen - taxFen;
    const paySessionIndex =
      action.payDate === null
        ? null
        : (fixture.sessions.find((entry) => entry.sessionDate === action.payDate)?.sessionIndex ?? null);
    createdReceivable = {
      receivableId: verifierDeterministicId(['e2-receivable', fixture.fixtureId, action.actionId]),
      actionId: action.actionId,
      symbol: action.symbol,
      grossFen,
      taxFen,
      netFen,
      state: 'RECEIVABLE',
      createdSessionIndex: session.sessionIndex,
      paySessionIndex,
      pendingSessionIndex: null,
      creditedSessionIndex: null,
    };
  }

  const event = vEmit(
    work,
    'COMPANY_ACTION_APPLIED',
    session.sessionIndex,
    session.sessionDate,
    [session.sessionFact.factId, action.factId],
    {
      actionId: action.actionId,
      factSha256: action.factSha256,
      symbol: action.symbol,
      actionType: action.actionType,
      entitledLotIds,
      shareFactorNumerator: isShareAction ? action.shareFactorNumerator : null,
      shareFactorDenominator: isShareAction ? action.shareFactorDenominator : null,
      dividendPerShareFen: isShareAction ? null : action.dividendPerShareFen,
      lotTransforms,
      createdReceivable,
    },
  );

  for (const transform of lotTransforms) {
    const lot = work.lots.get(transform.lotId)!;
    work.lots.set(transform.lotId, {
      ...lot,
      qty: transform.qtyAfter,
      settledQty: transform.settledQtyAfter,
      remainingRawBasisFen: transform.basisAfterFen,
      allocatedBuyCostFen: transform.buyCostAfterFen,
    });
  }
  if (createdReceivable !== null) {
    work.receivables.set(createdReceivable.receivableId, createdReceivable);
    work.receivablesFen += createdReceivable.netFen;
  }
  work.appliedActions.set(action.actionId, {
    actionId: action.actionId,
    factSha256: action.factSha256,
    symbol: action.symbol,
    actionType: action.actionType,
    effectiveSessionIndex: session.sessionIndex,
    appliedEventId: event.eventId,
  });

  const gridOrders = [...work.orders.values()]
    .filter(
      (order) =>
        order.symbol === action.symbol &&
        order.chainId !== null &&
        order.state !== 'FILLED' &&
        order.state !== 'PARTIALLY_FILLED' &&
        order.state !== 'CANCELLED' &&
        order.state !== 'EXPIRED',
    )
    .sort((left, right) => (left.orderId < right.orderId ? -1 : left.orderId > right.orderId ? 1 : 0));
  for (const order of gridOrders) {
    const reservation = [...work.reservations.values()].find(
      (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
    );
    const releasedFen = reservation === undefined ? 0 : reservation.remainingAmountFen;
    vEmit(
      work,
      'ORDER_TERMINATED',
      session.sessionIndex,
      session.sessionDate,
      [session.sessionFact.factId, action.factId],
      {
        orderId: order.orderId,
        fromState: order.state,
        toState: 'CANCELLED',
        filledQty: order.filledQty,
        expiredOrCancelledQty: order.remainingQty,
        reservationId: reservation?.reservationId ?? null,
        reservationReleasedFen: releasedFen,
        reasonCode: 'COMPANY_ACTION_CANCELLED',
      },
    );
    work.orders.set(order.orderId, { ...order, remainingQty: 0, state: 'CANCELLED' });
    vApplyChainState(work, session, order.chainId, 'CANCELLED', 'COMPANY_ACTION_CANCELLED');
    if (reservation !== undefined) {
      work.reservations.set(reservation.reservationId, {
        ...reservation,
        remainingAmountFen: 0,
        state: 'RELEASED',
      });
      work.reservedCashFen -= reservation.remainingAmountFen;
      work.availableCashFen += reservation.remainingAmountFen;
    }
  }
}

/** The allocation of one sell fill in the derivation. */
function vAllocateSell(
  work: VWork,
  fixture: VFixture,
  order: VOrder,
  qty: number,
  rawOpenFen: number,
  costFen: number,
  rawNotionalFen: number,
): {
  readonly allocations: Record<string, unknown>[];
  readonly owningChainDeltas: Record<string, unknown>[];
  readonly unassignedDeltaFen: number;
} | null {
  const chain = order.chainId === null ? undefined : work.chains.get(order.chainId);
  const eligible = [...work.lots.values()]
    .filter((lot) => {
      if (lot.symbol !== order.symbol || lot.sleeve !== order.sleeve) return false;
      if (lot.qty <= 0 || lot.settledQty <= 0) return false;
      if (chain !== undefined) {
        if (!chain.memberLotIds.includes(lot.lotId)) return false;
        if (lot.owningChainId !== chain.owningChainId) return false;
      }
      return true;
    })
    .sort((left, right) => {
      if (left.acquiredSessionIndex !== right.acquiredSessionIndex) {
        return left.acquiredSessionIndex - right.acquiredSessionIndex;
      }
      return left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0;
    });
  let remaining = qty;
  const consumed: { lot: VLot; take: number; basisFen: number; buyCostFen: number }[] = [];
  for (const lot of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(lot.qty, lot.settledQty, remaining);
    if (take <= 0) continue;
    remaining -= take;
    const basisFen = lot.qty === 0 ? 0 : verifierRoundHalfUp(lot.remainingRawBasisFen * take, lot.qty);
    const buyCostFen =
      lot.qty === 0 ? 0 : verifierRoundHalfUp(lot.allocatedBuyCostFen * take, lot.qty);
    consumed.push({ lot, take, basisFen, buyCostFen });
  }
  if (remaining > 0) return null;

  const allocatedBasisFen = consumed.reduce((total, entry) => total + entry.basisFen, 0);
  const allocatedBuyCostFen = consumed.reduce((total, entry) => total + entry.buyCostFen, 0);
  const fillRealizedFen = rawNotionalFen - costFen - allocatedBasisFen - allocatedBuyCostFen;
  const signed = vAllocateRealizedPnlFen(
    fillRealizedFen,
    consumed.map((entry) => ({
      lotId: entry.lot.lotId,
      rawBasisFen: entry.basisFen,
      buyCostFen: entry.buyCostFen,
    })),
  );
  const allocations: Record<string, unknown>[] = [];
  const ownerTotals = new Map<string, Record<string, unknown>>();
  let unassignedDeltaFen = 0;
  for (let index = 0; index < consumed.length; index += 1) {
    const entry = consumed[index]!;
    const lot = entry.lot;
    const realizedFen = signed.get(lot.lotId) ?? 0;
    const sellCostFen = verifierRoundHalfUp(costFen * entry.take, qty);
    const allocationId = vAllocationId(
      `${fixture.fixtureId}|${order.orderId}|${order.orderId}|${rawOpenFen}`,
      lot.lotId,
      index,
    );
    allocations.push({
      allocationId,
      lotId: lot.lotId,
      owningChainId: lot.owningChainId,
      qty: entry.take,
      rawBasisFen: entry.basisFen,
      buyCostFen: entry.buyCostFen,
      sellCostFen,
      realizedPnlFen: realizedFen,
      lotQtyAfter: lot.qty - entry.take,
      lotBasisAfterFen: lot.remainingRawBasisFen - entry.basisFen,
      lotBuyCostAfterFen: lot.allocatedBuyCostFen - entry.buyCostFen,
    });
    if (lot.owningChainId === null) {
      unassignedDeltaFen += realizedFen;
      continue;
    }
    const current = ownerTotals.get(lot.owningChainId);
    ownerTotals.set(lot.owningChainId, {
      owningChainId: lot.owningChainId,
      qty: ((current?.['qty'] as number) ?? 0) + entry.take,
      basisFen: ((current?.['basisFen'] as number) ?? 0) + entry.basisFen,
      buyCostFen: ((current?.['buyCostFen'] as number) ?? 0) + entry.buyCostFen,
      sellCostFen: ((current?.['sellCostFen'] as number) ?? 0) + sellCostFen,
      realizedPnlFen: ((current?.['realizedPnlFen'] as number) ?? 0) + realizedFen,
    });
  }
  for (const allocation of allocations) {
    const lotId = allocation['lotId'] as string;
    const lot = work.lots.get(lotId)!;
    work.lots.set(lotId, {
      ...lot,
      qty: allocation['lotQtyAfter'] as number,
      settledQty: Math.max(0, lot.settledQty - (allocation['qty'] as number)),
      remainingRawBasisFen: allocation['lotBasisAfterFen'] as number,
      allocatedBuyCostFen: allocation['lotBuyCostAfterFen'] as number,
      realizedPnlFen: lot.realizedPnlFen + (allocation['realizedPnlFen'] as number),
    });
  }
  work.unassignedRealizedPnlFen += unassignedDeltaFen;
  const owningChainDeltas = [...ownerTotals.values()].sort((left, right) => {
    const a = left['owningChainId'] as string;
    const b = right['owningChainId'] as string;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  for (const delta of owningChainDeltas) {
    const owner = work.chains.get(delta['owningChainId'] as string);
    if (owner === undefined) continue;
    const realizedFen = delta['realizedPnlFen'] as number;
    work.chains.set(owner.chainId, {
      ...owner,
      executionRealizedPnlFen: owner.executionRealizedPnlFen + realizedFen,
      ownedRealizedPnlFen: owner.ownedRealizedPnlFen + realizedFen,
    });
  }
  return { allocations, owningChainDeltas, unassignedDeltaFen };
}

/** Run one attempt of one order in the derivation. */
function vRunAttempt(
  work: VWork,
  fixture: VFixture,
  session: VSession,
  order: VOrder,
  costBps: number,
): void {
  const fact: VSymbolFact | undefined = session.symbolFacts.find((entry) => entry.symbol === order.symbol);
  const activeReservation = [...work.reservations.values()].find(
    (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
  );
  const evaluation = vEvaluateAttempt({
    side: order.side,
    orderType: order.orderType,
    limitPriceFen: order.limitPriceFen,
    remainingQty: order.remainingQty,
    rawOpenFen: fact?.rawOpenFen ?? null,
    maxFillQty: fact?.maxFillQty ?? null,
    isSuspended: fact?.isSuspended ?? null,
    upperLimitFen: fact?.upperLimitFen ?? null,
    lowerLimitFen: fact?.lowerLimitFen ?? null,
    grade: fact?.grade ?? 'U',
  });
  const attemptId = vAttemptId(fixture, order.orderId, session.sessionIndex);
  const blockedByReservation =
    order.side === 'buy' && activeReservation === undefined ? 'NO_RESERVATION' : null;
  const outcome = blockedByReservation === null ? evaluation.outcome : 'BLOCKED';
  const reasonCode = blockedByReservation ?? evaluation.reasonCode;
  const filledQty = blockedByReservation === null ? evaluation.filledQty : 0;
  const rawOpenFen = evaluation.rawOpenFen;
  vEmit(work, 'ATTEMPT_RECORDED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
    attemptId,
    orderId: order.orderId,
    attemptNo: 1,
    sessionIndex: session.sessionIndex,
    outcome,
    reasonCode,
    requestedQty: order.requestedQty,
    remainingBeforeQty: order.remainingQty,
    maxFillQty: fact?.maxFillQty ?? null,
    filledQty,
    rawOpenFen,
  });
  work.attempts.set(attemptId, {
    attemptId,
    orderId: order.orderId,
    attemptNo: 1,
    sessionIndex: session.sessionIndex,
    outcome,
    reasonCode,
    requestedQty: order.requestedQty,
    remainingBeforeQty: order.remainingQty,
    maxFillQty: fact?.maxFillQty ?? null,
    filledQty,
    rawOpenFen,
  });

  let filled = 0;
  if (filledQty > 0 && rawOpenFen !== null) {
    const rawNotionalFen = rawOpenFen * filledQty;
    const costFen = vCostFen(rawNotionalFen, costBps);
    const fillId = vFillId(fixture, order.orderId, work.lastSequence + 1);
    if (order.side === 'buy') {
      const lotId = vLotId(fixture, order.orderId);
      const lot: VLot = {
        lotId,
        symbol: order.symbol,
        sleeve: order.sleeve,
        owningChainId: order.chainId,
        acquiredSessionIndex: session.sessionIndex,
        settlesAtSessionIndex: vNextCanonicalIndex(fixture, session.sessionIndex),
        qty: filledQty,
        settledQty: 0,
        remainingRawBasisFen: rawNotionalFen,
        allocatedBuyCostFen: costFen,
        realizedPnlFen: 0,
      };
      const reservedAvailable = activeReservation?.remainingAmountFen ?? 0;
      const requiredFen = rawNotionalFen + costFen;
      const reservedConsumedFen = Math.min(reservedAvailable, requiredFen);
      const availableConsumedFen = requiredFen - reservedConsumedFen;
      const reservationReleasedFen = Math.max(0, reservedAvailable - requiredFen);
      const fill: VFill = {
        fillId,
        orderId: order.orderId,
        declaredChainId: order.chainId,
        symbol: order.symbol,
        sleeve: order.sleeve,
        side: order.side,
        qty: filledQty,
        rawOpenFen,
        rawNotionalFen,
        costBps,
        costFen,
        cashDeltaFen: -(rawNotionalFen + costFen),
        allocationIds: [],
      };
      vEmit(work, 'BUY_FILL_APPLIED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        fill,
        reservationId: activeReservation?.reservationId ?? null,
        reservedCashConsumedFen: reservedConsumedFen,
        availableCashConsumedFen: availableConsumedFen,
        reservationReleasedFen,
        orderFilledDeltaQty: filledQty,
        lotAfter: lot,
      });
      work.fills.set(fillId, fill);
      work.lots.set(lotId, lot);
      if (activeReservation !== undefined) {
        work.reservations.set(activeReservation.reservationId, {
          ...activeReservation,
          remainingAmountFen: activeReservation.remainingAmountFen - reservedConsumedFen,
          state:
            activeReservation.remainingAmountFen - reservedConsumedFen === 0 ? 'RELEASED' : 'ACTIVE',
        });
        work.reservedCashFen -= reservedConsumedFen;
      }
      work.availableCashFen -= availableConsumedFen;
      work.cumulativeCostFen += costFen;
      filled = filledQty;
    } else {
      const allocation = vAllocateSell(work, fixture, order, filledQty, rawOpenFen, costFen, rawNotionalFen);
      if (allocation === null) {
        vEmit(work, 'ORDER_TERMINATED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
          orderId: order.orderId,
          fromState: order.state,
          toState: 'EXPIRED',
          filledQty: 0,
          expiredOrCancelledQty: order.remainingQty,
          reservationId: null,
          reservationReleasedFen: 0,
          reasonCode: 'ALLOCATION_INSUFFICIENT',
        });
        work.orders.set(order.orderId, { ...order, state: 'EXPIRED' });
        return;
      }
      const fill: VFill = {
        fillId,
        orderId: order.orderId,
        declaredChainId: order.chainId,
        symbol: order.symbol,
        sleeve: order.sleeve,
        side: order.side,
        qty: filledQty,
        rawOpenFen,
        rawNotionalFen,
        costBps,
        costFen,
        cashDeltaFen: rawNotionalFen - costFen,
        allocationIds: allocation.allocations.map((entry) => entry['allocationId'] as string),
      };
      vEmit(work, 'SELL_FILL_APPLIED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        fill,
        orderFilledDeltaQty: filledQty,
        cashIncreaseFen: rawNotionalFen - costFen,
        allocations: allocation.allocations,
        owningChainDeltas: allocation.owningChainDeltas,
        unassignedRealizedPnlDeltaFen: allocation.unassignedDeltaFen,
      });
      work.fills.set(fillId, fill);
      work.availableCashFen += rawNotionalFen - costFen;
      work.cumulativeCostFen += costFen;
      filled = filledQty;
    }
  }

  const remaining = order.remainingQty - filled;
  const terminalState =
    filled > 0 ? (remaining === 0 ? 'FILLED' : 'PARTIALLY_FILLED') : 'EXPIRED';
  const reservation = [...work.reservations.values()].find(
    (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
  );
  const releasedFen = reservation === undefined ? 0 : reservation.remainingAmountFen;
  vEmit(work, 'ORDER_TERMINATED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
    orderId: order.orderId,
    fromState: order.state,
    toState: terminalState,
    filledQty: filled,
    expiredOrCancelledQty: remaining,
    reservationId: reservation?.reservationId ?? null,
    reservationReleasedFen: releasedFen,
    reasonCode:
      terminalState === 'FILLED'
        ? 'ORDER_FILLED'
        : terminalState === 'PARTIALLY_FILLED'
          ? 'ORDER_PARTIALLY_FILLED'
          : 'ORDER_EXPIRED',
  });
  if (reservation !== undefined) {
    work.reservations.set(reservation.reservationId, {
      ...reservation,
      remainingAmountFen: 0,
      state: 'RELEASED',
    });
    work.reservedCashFen -= reservation.remainingAmountFen;
    work.availableCashFen += reservation.remainingAmountFen;
  }
  work.orders.set(order.orderId, {
    ...order,
    filledQty: order.filledQty + filled,
    remainingQty: 0,
    state: terminalState,
  });
  vApplyChainState(work, session, order.chainId, terminalState, 'ORDER_TERMINATED');
}

/** Apply the terminal state of an order to its chain. */
function vApplyChainState(
  work: VWork,
  session: VSession,
  chainId: string | null,
  toState: string,
  reasonCode: string,
): void {
  if (chainId === null) return;
  const chain = work.chains.get(chainId);
  if (chain === undefined) return;
  if (chain.state === toState) return;
  vEmit(work, 'CHAIN_STATE_CHANGED', session.sessionIndex, session.sessionDate, [session.sessionFact.factId], {
    chainId,
    fromState: chain.state,
    toState,
    reasonCode,
  });
  work.chains.set(chainId, { ...chain, state: toState });
}

/** Derive one session of the expected journal. */
export function vDeriveSession(work: VWork, fixture: VFixture, session: VSession): void {
  const sessionIndex = session.sessionIndex;
  const costBps = vCostBps(fixture.costSliceId);

  const rawMarks = session.symbolFacts
    .filter((fact) => fact.rawCloseFen !== null)
    .map((fact) => ({ symbol: fact.symbol, rawCloseFen: fact.rawCloseFen as number }));
  const qfqSignals = session.symbolFacts
    .filter((fact) => fact.qfqCloseFen !== null)
    .map((fact) => ({ symbol: fact.symbol, qfqCloseFen: fact.qfqCloseFen as number }));
  const navMarkFactIds = rawMarks.map(
    (mark) => session.symbolFacts.find((fact) => fact.symbol === mark.symbol)!.factId,
  );
  const symbolFactBindings = session.symbolFacts.map((fact) => ({
    symbol: fact.symbol,
    factSha256: fact.factSha256,
  }));
  vEmit(work, 'MARKET_FACTS_BOUND', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
    sessionFactSha256: session.sessionFact.factSha256,
    symbolFactBindings,
    rawMarksFen: rawMarks,
    qfqSignalBindings: qfqSignals,
    navMarkFactIds,
  });
  work.marketFacts.push({
    sessionIndex,
    sessionFactSha256: session.sessionFact.factSha256,
    symbolFactBindings,
    rawMarksFen: rawMarks,
    qfqSignalBindings: qfqSignals,
    navMarkFactIds,
  });

  for (const action of session.companyActionFacts) {
    vApplyCompanyAction(work, fixture, session, action);
  }

  if (session.isCanonicalSession) {
    for (const receivable of [...work.receivables.values()].sort((left, right) =>
      left.receivableId < right.receivableId ? -1 : left.receivableId > right.receivableId ? 1 : 0,
    )) {
      if (receivable.state !== 'PENDING_CREDIT') continue;
      vEmit(work, 'PENDING_CASH_CREDITED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        receivableId: receivable.receivableId,
        netFen: receivable.netFen,
        fromState: 'PENDING_CREDIT',
        toState: 'CREDITED',
      });
      work.receivables.set(receivable.receivableId, {
        ...receivable,
        state: 'CREDITED',
        creditedSessionIndex: sessionIndex,
      });
      work.pendingCashCreditFen -= receivable.netFen;
      work.availableCashFen += receivable.netFen;
    }
  }

  for (const lot of [...work.lots.values()].sort((left, right) =>
    left.lotId < right.lotId ? -1 : left.lotId > right.lotId ? 1 : 0,
  )) {
    if (lot.settlesAtSessionIndex === null) continue;
    if (lot.settlesAtSessionIndex > sessionIndex) continue;
    if (lot.settledQty >= lot.qty) continue;
    vEmit(work, 'LOT_SETTLED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      lotId: lot.lotId,
      settledQtyBefore: lot.settledQty,
      settledQtyAfter: lot.qty,
    });
    work.lots.set(lot.lotId, { ...lot, settledQty: lot.qty });
  }

  const dueOrders = [...work.orders.values()]
    .filter(
      (order) =>
        order.earliestSessionIndex === sessionIndex &&
        order.state !== 'FILLED' &&
        order.state !== 'PARTIALLY_FILLED' &&
        order.state !== 'CANCELLED' &&
        order.state !== 'EXPIRED',
    )
    .sort((left, right) => (left.orderId < right.orderId ? -1 : left.orderId > right.orderId ? 1 : 0));
  for (const order of dueOrders) {
    vRunAttempt(work, fixture, session, order, costBps);
  }

  // Independently derive completed profit tiers from this session's verified attempts and the
  // frozen reason on their orders.  A producer-supplied policy row is never consulted here.
  const filledProfitTiers = new Map<string, { tier1: boolean; tier2: boolean }>();
  for (const attempt of work.attempts.values()) {
    if (attempt.sessionIndex !== sessionIndex || attempt.filledQty <= 0) continue;
    const order = work.orders.get(attempt.orderId);
    if (order === undefined || order.side !== 'sell') continue;
    if (order.reason !== 'PROFIT_TIER_1' && order.reason !== 'PROFIT_TIER_2') continue;
    const current = filledProfitTiers.get(order.symbol) ?? { tier1: false, tier2: false };
    filledProfitTiers.set(order.symbol, {
      tier1: current.tier1 || order.reason === 'PROFIT_TIER_1',
      tier2: current.tier2 || order.reason === 'PROFIT_TIER_2',
    });
  }

  const globalRow = vRiskRowOf(work, 'global');
  const localRow = vRiskRowOf(work, 'local');
  const risk = vRiskDecision({
    armId: fixture.armId,
    sessionIndex,
    priorCloseNavFen: vNavFenSafe(work),
    global: globalRow,
    local: localRow,
    depthProfileId: fixture.depthProfileId,
    durationPolicyId: fixture.durationPolicyId,
    regime: session.sessionFact.regime,
    breadth60Ppm: session.sessionFact.breadth60Ppm,
  });
  if (verifierCanonicalDigest(risk.global) !== verifierCanonicalDigest(globalRow)) {
    vEmit(work, 'RISK_STATE_CHANGED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      scopeId: 'global',
      localOrGlobal: 'GLOBAL',
      before: globalRow,
      after: risk.global,
      triggerKind: risk.triggerKind,
      priorityRank: risk.priorityRank,
    });
    work.riskStates.set('global|GLOBAL', risk.global);
  }
  if (verifierCanonicalDigest(risk.local) !== verifierCanonicalDigest(localRow)) {
    vEmit(work, 'RISK_STATE_CHANGED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      scopeId: 'local',
      localOrGlobal: 'LOCAL',
      before: localRow,
      after: risk.local,
      triggerKind: risk.triggerKind,
      priorityRank: risk.priorityRank,
    });
    work.riskStates.set('local|LOCAL', risk.local);
  }

  const policySymbols = [
    ...new Set([...work.positionPolicies.keys(), ...rawMarks.map((mark) => mark.symbol)]),
  ].sort();
  for (const symbol of policySymbols) {
    const before = vPolicyOf(work, symbol);
    const mark = rawMarks.find((entry) => entry.symbol === symbol);
    const peakBefore = before.signalPeakRawFen;
    const peakAfter =
      mark === undefined
        ? peakBefore
        : peakBefore === null || mark.rawCloseFen > peakBefore
          ? mark.rawCloseFen
          : peakBefore;
    const filledTier = filledProfitTiers.get(symbol);
    const after: VPositionPolicy = {
      symbol,
      lastVerifiedRawCloseFen:
        mark === undefined ? before.lastVerifiedRawCloseFen : mark.rawCloseFen,
      signalPeakRawFen: peakAfter,
      profitTier1Taken: before.profitTier1Taken || filledTier?.tier1 === true,
      profitTier2Taken: before.profitTier2Taken || filledTier?.tier2 === true,
      liquidationGeneration: vLiquidationOrderCount(work, symbol),
    };
    if (verifierCanonicalDigest(after) === verifierCanonicalDigest(before)) continue;
    vEmit(work, 'POSITION_POLICY_CHANGED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      symbol,
      before,
      after,
      reasonCode:
        filledTier?.tier1 === true || filledTier?.tier2 === true
          ? 'PROFIT_TIER_FILLED'
          : 'SESSION_MARK',
    });
    work.positionPolicies.set(symbol, after);
  }

  const nextSessionIndex = vNextCanonicalIndex(fixture, sessionIndex);
  if (nextSessionIndex !== null) {
    const decision = vDecideSession({
      work,
      fixture,
      session,
      sessionIndex,
      nextSessionIndex,
      costBps,
      risk,
    });
    for (const chain of decision.chains) {
      vEmit(work, 'CHAIN_CREATED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        chain,
      });
      work.chains.set(chain.chainId, chain);
    }
    for (const intent of decision.intents) {
      const order = vOrderOf(intent, sessionIndex);
      vEmit(work, 'ORDER_CREATED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        order,
      });
      work.orders.set(order.orderId, order);
      if (intent.side !== 'buy') continue;
      const fact = session.symbolFacts.find((entry) => entry.symbol === intent.symbol);
      const amountFen = vReservationFen({
        side: intent.side,
        orderType: intent.orderType,
        limitPriceFen: intent.limitPriceFen,
        upperLimitFen: fact?.upperLimitFen ?? null,
        qty: intent.requestedQty,
        costBps,
      });
      if (amountFen === null) continue;
      const reservationId = vReservationId(fixture, order.orderId);
      const reservation: VReservation = {
        reservationId,
        orderId: order.orderId,
        initialAmountFen: amountFen,
        remainingAmountFen: amountFen,
        state: 'ACTIVE',
      };
      vEmit(work, 'RESERVATION_CREATED', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
        reservation,
        availableCashDecreaseFen: amountFen,
      });
      work.reservations.set(reservationId, reservation);
      work.availableCashFen -= amountFen;
      work.reservedCashFen += amountFen;
      work.orders.set(order.orderId, { ...order, state: 'RESERVED' });
    }
  }

  for (const receivable of [...work.receivables.values()].sort((left, right) =>
    left.receivableId < right.receivableId ? -1 : left.receivableId > right.receivableId ? 1 : 0,
  )) {
    if (receivable.state !== 'RECEIVABLE') continue;
    if (receivable.paySessionIndex !== sessionIndex) continue;
    vEmit(work, 'RECEIVABLE_TO_PENDING', sessionIndex, session.sessionDate, [session.sessionFact.factId], {
      receivableId: receivable.receivableId,
      netFen: receivable.netFen,
      fromState: 'RECEIVABLE',
      toState: 'PENDING_CREDIT',
    });
    work.receivables.set(receivable.receivableId, {
      ...receivable,
      state: 'PENDING_CREDIT',
      pendingSessionIndex: sessionIndex,
    });
    work.receivablesFen -= receivable.netFen;
    work.pendingCashCreditFen += receivable.netFen;
  }

  const preCloseStateSha256 = vStateDigest(vProjectState(work));
  const priorJournalPrefixSha256 = vJournalPrefixSha256(work.events, work.events.length - 1);
  const marked = vMarkedValues(work);
  const navFen =
    work.availableCashFen +
    work.reservedCashFen +
    work.pendingCashCreditFen +
    marked.coreFen +
    marked.tacticalFen +
    work.receivablesFen -
    work.liabilitiesFen;
  const closeEvent = vEmit(
    work,
    'SESSION_CLOSED',
    sessionIndex,
    session.sessionDate,
    [session.sessionFact.factId],
    {
      sessionIndex,
      sessionDate: session.sessionDate,
      priorJournalPrefixSha256,
      preCloseStateSha256,
      navFen,
      markedCoreFen: marked.coreFen,
      markedTacticalFen: marked.tacticalFen,
    },
  );
  work.sessionCloses.push({
    sessionIndex,
    sessionDate: session.sessionDate,
    preCloseStateSha256,
    priorJournalPrefixSha256,
    navFen,
    markedCoreFen: marked.coreFen,
    markedTacticalFen: marked.tacticalFen,
    closedByEventId: closeEvent.eventId,
  });
  work.lastClosedSessionIndex = sessionIndex;
}

/** The NAV of the working state, computed inside this module. */
function vNavFenSafe(work: VWork): number {
  const marked = vMarkedValues(work);
  return (
    work.availableCashFen +
    work.reservedCashFen +
    work.pendingCashCreditFen +
    marked.coreFen +
    marked.tacticalFen +
    work.receivablesFen -
    work.liabilitiesFen
  );
}

/** The expected journal of one fixture. */
export function vDeriveJournal(fixture: VFixture): {
  readonly events: readonly VEvent[];
  readonly state: ReturnType<typeof vProjectState>;
} {
  const work = vInitialWork(fixture);
  const firstSession = fixture.sessions[0];
  vEmit(
    work,
    'ENGINE_INITIALIZED',
    0,
    firstSession === undefined ? '' : firstSession.sessionDate,
    [],
    {
      initialization: fixture.initialization,
      initializationSha256: verifierCanonicalDigest(fixture.initialization),
    },
  );
  work.availableCashFen = fixture.initialization.initialCashFen;
  for (const lot of fixture.initialization.lots) work.lots.set(lot.lotId, lot);
  for (const order of fixture.initialization.orders) work.orders.set(order.orderId, order);
  for (const reservation of fixture.initialization.reservations) {
    work.reservations.set(reservation.reservationId, reservation);
  }
  for (const attempt of fixture.initialization.attempts) work.attempts.set(attempt.attemptId, attempt);
  for (const fill of fixture.initialization.fills) work.fills.set(fill.fillId, fill);
  for (const chain of fixture.initialization.chains) work.chains.set(chain.chainId, chain);
  for (const receivable of fixture.initialization.receivables) {
    work.receivables.set(receivable.receivableId, receivable);
  }
  for (const action of fixture.initialization.appliedActions) {
    work.appliedActions.set(action.actionId, action);
  }
  for (const policy of fixture.initialization.positionPolicies) {
    work.positionPolicies.set(policy.symbol, policy);
  }
  for (const row of fixture.initialization.riskStates) {
    work.riskStates.set(`${row.scopeId}|${row.localOrGlobal}`, row);
  }
  for (const session of fixture.sessions) {
    vDeriveSession(work, fixture, session);
  }
  return { events: work.events, state: vProjectState(work) };
}
