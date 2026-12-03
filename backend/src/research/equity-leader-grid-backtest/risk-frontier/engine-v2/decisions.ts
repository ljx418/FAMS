/**
 * ELG-E2 — the producer's decision layer.
 *
 * The decisions of one session are derived from the sealed facts, the prior projected state
 * and the risk decision. No decision reads a producer-supplied after value: the target
 * quantities, the grid levels, the reservation amounts and the order reasons are all
 * computed here.
 *
 * The signal lineage of the E2 is the RAW lineage: the position policy carries the last
 * verified raw close and the raw signal peak, and the profit-tier and trailing-stop
 * comparisons use the raw entry price (the weighted average remaining raw basis of the live
 * lots). The qfq lineage stays a separate signal binding and never enters a position
 * value.
 */

import { roundHalfUp } from './canonical.js';
import {
  E2_POSITION_CONSTANTS,
  e2ChildSellLimitFen,
  e2FloorToLot,
  e2GridAffordable,
  e2GridLevelQty,
  e2GridMultiplier,
  e2GridSpacingFen,
  e2ParentBuyLimitFen,
  e2RebuyLimitFen,
  e2RiskDecision,
} from './economics.js';
import {
  E2Chain,
  E2Fixture,
  E2OrderReason,
  E2Session,
  e2DecisionRank,
} from './types.js';
import {
  E2Intent,
  E2Working,
  e2ChainId,
  e2LiquidationOrderCount,
  e2LotId,
  e2NavFen,
  e2OrderId,
  liveQty,
  policyOf,
  symbolFactOf,
} from './engine.js';

/** The risk reason of one held symbol, derived from the position policy and the facts. */
export interface E2SymbolRisk {
  readonly reason: E2OrderReason | null;
  readonly profitScalePpm: number;
}

/** The signal cost of one symbol: the weighted average raw entry price of its live lots. */
export function e2SignalCostFen(
  work: E2Working,
  symbol: string,
  sleeve: string,
): number | null {
  let qty = 0;
  let basis = 0;
  for (const lot of work.lots.values()) {
    if (lot.symbol !== symbol || lot.sleeve !== sleeve) continue;
    if (lot.qty <= 0) continue;
    qty += lot.qty;
    basis += lot.remainingRawBasisFen;
  }
  if (qty <= 0) return null;
  return roundHalfUp(basis, qty);
}

/** The risk reason of one symbol and sleeve. */
export function e2SymbolRiskOf(
  work: E2Working,
  symbol: string,
  sleeve: string,
  signalPriceFen: number | null,
): E2SymbolRisk {
  const policy = policyOf(work, symbol);
  const costFen = e2SignalCostFen(work, symbol, sleeve);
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
  let reason: E2OrderReason | null = null;
  if (gainPpm <= -E2_POSITION_CONSTANTS.hardStopPpm) reason = 'HARD_STOP';
  else if (
    trailingActivationPpm >= E2_POSITION_CONSTANTS.trailingActivationPpm &&
    trailingDrawdownPpm <= -E2_POSITION_CONSTANTS.trailingStopPpm
  ) {
    reason = 'TRAILING_STOP';
  } else if (!policy.profitTier2Taken && gainPpm >= E2_POSITION_CONSTANTS.profitTier2Ppm) {
    reason = 'PROFIT_TIER_2';
  } else if (!policy.profitTier1Taken && gainPpm >= E2_POSITION_CONSTANTS.profitTier1Ppm) {
    reason = 'PROFIT_TIER_1';
  }
  const triggered =
    (policy.profitTier1Taken ? 1 : 0) +
    (policy.profitTier2Taken ? 1 : 0) +
    (reason === 'PROFIT_TIER_1' || reason === 'PROFIT_TIER_2' ? 1 : 0);
  const profitScalePpm =
    triggered === 0 ? 1_000_000 : triggered === 1 ? 750_000 : 562_500;
  return { reason, profitScalePpm };
}

/** The outcome of one decision session. */
export interface E2DecisionOutcome {
  readonly intents: E2Intent[];
  readonly chains: E2Chain[];
}

/**
 * The decisions of one session.
 *
 * The liquidation obligation replaces the ordinary rebalance, so the same shares are never
 * sold twice. The buy competition sorts by the frozen decision priority and reserves the
 * cash in that order.
 */
export function decideSession(input: {
  readonly work: E2Working;
  readonly fixture: E2Fixture;
  readonly session: E2Session;
  readonly sessionIndex: number;
  readonly nextSessionIndex: number;
  readonly costBps: number;
  readonly risk: ReturnType<typeof e2RiskDecision>;
}): E2DecisionOutcome {
  const { work, fixture, session, nextSessionIndex, costBps, risk } = input;
  const intents: E2Intent[] = [];
  const chains: E2Chain[] = [];
  const targetExposurePpm = risk.local.targetExposurePpm;
  const portfolioExit = risk.depthExit || risk.durationExit;
  const navFen = e2NavFen(work).navFen;
  const weightOf = new Map<string, number>();
  for (const weight of session.sessionFact.symbolWeights) {
    weightOf.set(weight.symbol, weight.weightPpm);
  }

  // ---- the liquidation obligation ---------------------------------------------------------
  // The obligation is a CHAINLESS sell. It is issued PER SLEEVE, because the allocation of
  // a sell may only consume the lots of its own sleeve.
  if (portfolioExit) {
    const reason: E2OrderReason = risk.depthExit
      ? 'PORTFOLIO_DEPTH_EXIT'
      : 'PORTFOLIO_DURATION_EXIT';
    const symbols = [...new Set([...work.lots.values()].map((lot) => lot.symbol))].sort();
    for (const symbol of symbols) {
      const generation = e2LiquidationOrderCount(work, symbol) + 1;
      for (const sleeve of ['core', 'tactical'] as const) {
        const qty = liveQty(work, symbol, sleeve);
        if (qty <= 0) continue;
        intents.push({
          orderId: e2OrderId(fixture, [symbol, 'liquidation', sleeve, generation]),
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
      const fact = symbolFactOf(session, symbol);
      const priorCloseFen = fact?.rawCloseFen ?? null;
      if (priorCloseFen === null || priorCloseFen <= 0) continue;
      const weightPpm = weightOf.get(symbol) ?? 0;
      const riskOf = e2SymbolRiskOf(work, symbol, 'core', priorCloseFen);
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
      let controlTargetQty = e2FloorToLot(Math.floor(targetNotionalFen / priorCloseFen));
      const currentQty = liveQty(work, symbol, 'core');
      if (
        (riskOf.reason === 'PROFIT_TIER_1' || riskOf.reason === 'PROFIT_TIER_2') &&
        controlTargetQty > currentQty
      ) {
        controlTargetQty = currentQty;
      }
      // The 70/30 accounting sleeve split applies to EVERY arm: the core sleeve carries
      // seventy per cent of the control target and the tactical sleeve thirty per cent.
      const coreTargetQty = e2FloorToLot(
        Math.floor((controlTargetQty * E2_POSITION_CONSTANTS.coreWeightPpm) / 1_000_000),
      );
      const currentCoreQty = liveQty(work, symbol, 'core');
      const bandFen = Math.floor(
        (priorCloseFen * E2_POSITION_CONSTANTS.tradeBandPpm) / 1_000_000,
      );
      if (coreTargetQty < currentCoreQty) {
        const riskSell =
          riskOf.reason === 'HARD_STOP' ||
          riskOf.reason === 'TRAILING_STOP' ||
          riskOf.reason === 'INVALIDATION' ||
          riskOf.reason === 'PROFIT_TIER_1' ||
          riskOf.reason === 'PROFIT_TIER_2';
        const deltaFen = (currentCoreQty - coreTargetQty) * priorCloseFen;
        if (riskSell || coreTargetQty === 0 || deltaFen >= bandFen) {
          const rawSell = currentCoreQty - coreTargetQty;
          const requestedQty = coreTargetQty === 0 ? rawSell : e2FloorToLot(rawSell);
          if (requestedQty > 0) {
            const reason: E2OrderReason =
              riskOf.reason ??
              (coreTargetQty === 0 ? 'REBALANCE_EXIT' : 'REBALANCE_SELL');
            intents.push({
              orderId: e2OrderId(fixture, [symbol, 'core', reason, input.sessionIndex]),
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
        const deltaFen = (coreTargetQty - currentCoreQty) * priorCloseFen;
        if (deltaFen >= bandFen) {
          const requestedQty = e2FloorToLot(coreTargetQty - currentCoreQty);
          if (requestedQty > 0) {
            intents.push({
              orderId: e2OrderId(fixture, [symbol, 'core', 'REBALANCE_BUY', input.sessionIndex]),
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
  const multiplier = e2GridMultiplier(fixture.armId);
  if (multiplier !== null && targetExposurePpm > 0) {
    for (const symbol of session.sessionFact.selectedSymbols) {
      const fact = symbolFactOf(session, symbol);
      const priorCloseFen = fact?.rawCloseFen ?? null;
      if (priorCloseFen === null || priorCloseFen <= 0) continue;
      const weightPpm = weightOf.get(symbol) ?? 0;
      const targetNotionalFen = Math.floor(
        (navFen * targetExposurePpm * weightPpm) / 1_000_000_000_000,
      );
      const controlTargetQty = e2FloorToLot(Math.floor(targetNotionalFen / priorCloseFen));
      const tacticalTargetQty = e2FloorToLot(
        Math.floor((controlTargetQty * E2_POSITION_CONSTANTS.tacticalWeightPpm) / 1_000_000),
      );
      const levelQty = e2GridLevelQty(tacticalTargetQty);
      if (levelQty <= 0) continue;
      const spacingFen = e2GridSpacingFen({
        qfqAtr20Fen: fact?.qfqAtr20Fen ?? null,
        rawPriorCloseFen: priorCloseFen,
        qfqPriorCloseFen: fact?.qfqCloseFen ?? null,
        armId: fixture.armId,
      });
      if (spacingFen === null) continue;

      const occupied = new Set<number>();
      const chainByLevel = new Map<number, E2Chain>();
      for (const chain of work.chains.values()) {
        if (chain.symbol !== symbol) continue;
        chainByLevel.set(chain.gridLevel, chain);
        if (chain.state !== 'CANCELLED' && chain.state !== 'EXPIRED') occupied.add(chain.gridLevel);
      }

      const tacticalQty = liveQty(work, symbol, 'tactical');
      if (tacticalQty === 0 && occupied.size === 0) {
        const chainId = e2ChainId(fixture, [symbol, 'tactical', 1, input.sessionIndex]);
        const orderId = e2OrderId(fixture, [chainId, 1]);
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
          memberLotIds: [e2LotId(fixture, orderId)],
          anchorRawFen: priorCloseFen,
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

      // The child of a filled parent. A parent chain arms AT MOST ONE live child: a new
      // child is armed only when the previous child of that parent expired or was
      // cancelled, and its ordinal keeps the chain identifier unique.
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
        const sellLimitFen = e2ChildSellLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (sellLimitFen === null) continue;
        const childChainId = e2ChainId(fixture, [symbol, 'child', chain.chainId, previousChildren.length]);
        const childOrderId = e2OrderId(fixture, [childChainId, 1]);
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

      // The conditional rebuy of a fully sold child.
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
        const rebuyLimitFen = e2RebuyLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (rebuyLimitFen === null) continue;
        const sellLimitFen = e2ChildSellLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (
          !e2GridAffordable({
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
        const rebuyChainId = e2ChainId(fixture, [symbol, 'rebuy', chain.chainId, previousRebuys.length]);
        const rebuyOrderId = e2OrderId(fixture, [rebuyChainId, 1]);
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
          memberLotIds: [e2LotId(fixture, rebuyOrderId)],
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

      // The new lower parent.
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
          const buyLimitFen = e2ParentBuyLimitFen(anchorFen, spacingFen);
          const sellLimitFen = e2ChildSellLimitFen(anchorFen, 1, spacingFen);
          if (
            sellLimitFen !== null &&
            e2GridAffordable({
              rawSpacingFen: spacingFen,
              qty: levelQty,
              buyLimitFen,
              sellLimitFen,
              costBps,
            })
          ) {
            const chainId = e2ChainId(fixture, [symbol, 'tactical', freeLevel, input.sessionIndex]);
            const orderId = e2OrderId(fixture, [chainId, 1]);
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
              memberLotIds: [e2LotId(fixture, orderId)],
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

  // ---- the buy competition ----------------------------------------------------------------------
  const sorted = [...intents].sort((left, right) => {
    const byPriority = e2DecisionRank(left.reason) - e2DecisionRank(right.reason);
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
