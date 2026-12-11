/**
 * ELG-PHASE41 — the producer decision layer of the date-rule model.
 *
 * DELTA AGAINST THE ACCEPTED CLOSURE
 *
 * This file is a FORK of the accepted `engine-v3/decision.ts`. It is not a rewrite and it is
 * not a simplified ledger: the whole decision layer of the accepted kernel is carried, the
 * frozen priority order, the liquidation obligation, the ordinary rebalance, the band gate,
 * the profit tiers, the grid seed, the grid parent, the grid child, the conditional rebuy,
 * the affordability gate and the buy competition are unchanged.
 *
 * The COMPLETE list of deltas:
 *
 *   1. the imports point at the new producer economics and at the accepted shared types;
 *   2. `e3DecideSession` takes an additional `rulesBySymbol` map: the effective date rule
 *      of every security;
 *   3. every BUY quantity that the accepted closure floors with `e3FloorToLot` (a multiple
 *      of 100 shares) is floored with the BUY rule of the security;
 *   4. every SELL quantity that the accepted closure floors with `e3FloorToLot` is floored
 *      with the SELL rule of the security;
 *   5. the grid level quantity uses the BUY rule of the security;
 *   6. a security without an effective date rule refuses the decision. No default of 100
 *      shares and no default of a 10 per cent price limit is allowed.
 *
 * Nothing else changes: the arm configuration, the risk constants, the position constants,
 * the cost definitions, the capital priority, the 70/30 sleeve split, the three-level cap,
 * the T+1 rule, the chain, the reservation, the expiry and the action attribution are the
 * accepted ones.
 */

import { E3_POSITION_CONSTANTS } from '../../shared-v3/constants.js';
import {
  E3Chain,
  E3Fixture,
  E3OrderReason,
  E3Session,
} from '../../shared-v3/types.js';
import {
  e3ChildSellLimitFen,
  e3DecisionRank,
  e3GridAffordable,
  e3GridMultiplier,
  e3GridSpacingFen,
  e3ParentBuyLimitFen,
  e3RebuyLimitFen,
  E3RiskDecision,
  e3RoundHalfUp,
  phase41GridLevelQty,
  phase41RuleOf,
} from './economics.js';
import {
  E3Working,
  e3ChainId,
  e3LiveQty,
  e3LotId,
  e3NavFen,
  e3OrderId,
  e3PolicyOf,
  e3SymbolFactOf,
} from '../../engine-v3/projector.js';
import { Phase41DateRule, phase41FloorBuyQty, phase41FloorSellQty } from '../date-rules.js';

/** The risk reason of one held symbol, derived from the position policy and the facts. */
export interface E3SymbolRisk {
  readonly reason: E3OrderReason | null;
  readonly profitScalePpm: number;
}

/** One decision intent of one session. */
export interface E3Intent {
  readonly orderId: string;
  readonly chainId: string | null;
  readonly generation: number;
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly side: 'buy' | 'sell';
  readonly orderType: string;
  readonly reason: E3OrderReason;
  readonly requestedQty: number;
  readonly limitPriceFen: number | null;
  readonly gridLevel: number;
  readonly earliestSessionIndex: number;
}

/** The outcome of one decision session. */
export interface E3DecisionOutcome {
  readonly intents: readonly E3Intent[];
  readonly chains: readonly E3Chain[];
}

/** The signal cost of one symbol: the weighted average raw entry price of its live lots. */
export function e3SignalCostFen(
  work: E3Working,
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
  return e3RoundHalfUp(basis, qty);
}

/**
 * The risk reason of a symbol and sleeve.
 *
 * The tier order is the frozen E3 order: a tier-1 order is legal only when tier1 is false
 * and a tier-2 order is legal only when tier1 is true and tier2 is false.
 */
export function e3SymbolRiskOf(
  work: E3Working,
  symbol: string,
  sleeve: string,
  signalPriceFen: number | null,
): E3SymbolRisk {
  const policy = e3PolicyOf(work, symbol);
  const costFen = e3SignalCostFen(work, symbol, sleeve);
  if (costFen === null || costFen <= 0 || signalPriceFen === null) {
    return { reason: null, profitScalePpm: 1_000_000 };
  }
  const gainPpm = Math.floor(((signalPriceFen - costFen) * 1_000_000) / costFen);
  const peakFen = policy.signalPeakRawFen;
  const trailingActivationPpm =
    peakFen === null || costFen <= 0 ? 0 : Math.floor(((peakFen - costFen) * 1_000_000) / costFen);
  const trailingDrawdownPpm =
    peakFen !== null && peakFen > 0 ? Math.floor(((signalPriceFen - peakFen) * 1_000_000) / peakFen) : 0;
  let reason: E3OrderReason | null = null;
  if (gainPpm <= -E3_POSITION_CONSTANTS.hardStopPpm) {
    reason = 'HARD_STOP';
  } else if (
    trailingActivationPpm >= E3_POSITION_CONSTANTS.trailingActivationPpm &&
    trailingDrawdownPpm <= -E3_POSITION_CONSTANTS.trailingStopPpm
  ) {
    reason = 'TRAILING_STOP';
  } else if (!policy.profitTier1Taken && gainPpm >= E3_POSITION_CONSTANTS.profitTier1Ppm) {
    reason = 'PROFIT_TIER_1';
  } else if (
    policy.profitTier1Taken &&
    !policy.profitTier2Taken &&
    gainPpm >= E3_POSITION_CONSTANTS.profitTier2Ppm
  ) {
    reason = 'PROFIT_TIER_2';
  }
  const triggered =
    (policy.profitTier1Taken ? 1 : 0) +
    (policy.profitTier2Taken ? 1 : 0) +
    (reason === 'PROFIT_TIER_1' || reason === 'PROFIT_TIER_2' ? 1 : 0);
  const profitScalePpm =
    triggered === 0 ? 1_000_000 : triggered === 1 ? 750_000 : 562_500;
  return { reason, profitScalePpm };
}

/**
 * The decisions of one session.
 *
 * The liquidation obligation replaces the ordinary rebalance, so the same shares are never
 * sold twice. The buy competition sorts by the frozen decision priority and reserves the
 * cash in that order.
 */
export function e3DecideSession(input: {
  readonly work: E3Working;
  readonly fixture: E3Fixture;
  readonly session: E3Session;
  readonly sessionIndex: number;
  readonly nextSessionIndex: number;
  readonly costBps: number;
  readonly risk: E3RiskDecision;
  /** DELTA 2: the effective date rule of every security */
  readonly rulesBySymbol: ReadonlyMap<string, Phase41DateRule>;
}): E3DecisionOutcome {
  const { work, fixture, session, nextSessionIndex, costBps, risk } = input;
  const intents: E3Intent[] = [];
  const chains: E3Chain[] = [];
  const targetExposurePpm = risk.local.targetExposurePpm;
  const portfolioExit = risk.depthExit || risk.durationExit;
  const navFen = e3NavFen(work).navFen;
  const weightOf = new Map<string, number>();
  for (const weight of session.sessionFact.symbolWeights) {
    weightOf.set(weight.symbol, weight.weightPpm);
  }

  // ---- the liquidation obligation ---------------------------------------------------------
  if (portfolioExit) {
    const reason: E3OrderReason = risk.depthExit
      ? 'PORTFOLIO_DEPTH_EXIT'
      : 'PORTFOLIO_DURATION_EXIT';
    const symbols = [...new Set([...work.lots.values()].map((lot) => lot.symbol))].sort();
    for (const symbol of symbols) {
      const policy = e3PolicyOf(work, symbol);
      const generation = policy.liquidationGeneration;
      for (const sleeve of ['core', 'tactical'] as const) {
        const qty = e3LiveQty(work, symbol, sleeve);
        if (qty <= 0) continue;
        intents.push({
          orderId: e3OrderId(fixture, [symbol, 'liquidation', sleeve, generation]),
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

  // ---- the ordinary rebalance --------------------------------------------------------------
  if (targetExposurePpm > 0 && !portfolioExit) {
    const heldSymbols = [...new Set([...work.lots.values()].map((lot) => lot.symbol))].sort();
    const symbols = [...new Set([...session.sessionFact.selectedSymbols, ...heldSymbols])].sort();
    for (const symbol of symbols) {
      const fact = e3SymbolFactOf(session, symbol);
      const priorCloseFen = fact?.rawCloseFen ?? null;
      if (priorCloseFen === null || priorCloseFen <= 0) continue;
      // DELTA 3 and 4: the rule of the security floors the quantities.
      const rule = phase41RuleOf(input.rulesBySymbol, symbol);
      const weightPpm = weightOf.get(symbol) ?? 0;
      const riskOf = e3SymbolRiskOf(work, symbol, 'core', priorCloseFen);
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
      let controlTargetQty = phase41FloorBuyQty(
        Math.floor(targetNotionalFen / priorCloseFen),
        rule,
      );
      const currentQty = e3LiveQty(work, symbol, 'core');
      if (
        (riskOf.reason === 'PROFIT_TIER_1' || riskOf.reason === 'PROFIT_TIER_2') &&
        controlTargetQty > currentQty
      ) {
        controlTargetQty = currentQty;
      }
      const coreTargetQty = phase41FloorBuyQty(
        Math.floor((controlTargetQty * E3_POSITION_CONSTANTS.coreWeightPpm) / 1_000_000),
        rule,
      );
      const currentCoreQty = e3LiveQty(work, symbol, 'core');
      const bandFen = Math.floor(
        (priorCloseFen * E3_POSITION_CONSTANTS.tradeBandPpm) / 1_000_000,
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
          // DELTA 4: a sell is floored with the SELL rule of the security.
          const requestedQty = coreTargetQty === 0 ? rawSell : phase41FloorSellQty(rawSell, rule);
          if (requestedQty > 0) {
            const reason: E3OrderReason =
              riskOf.reason ??
              (coreTargetQty === 0 ? 'REBALANCE_EXIT' : 'REBALANCE_SELL');
            intents.push({
              orderId: e3OrderId(fixture, [symbol, 'core', reason, input.sessionIndex]),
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
          // DELTA 3: a buy is floored with the BUY rule of the security.
          const requestedQty = phase41FloorBuyQty(coreTargetQty - currentCoreQty, rule);
          if (requestedQty > 0) {
            intents.push({
              orderId: e3OrderId(fixture, [symbol, 'core', 'REBALANCE_BUY', input.sessionIndex]),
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
  const multiplier = e3GridMultiplier(fixture.armId);
  if (multiplier !== null && targetExposurePpm > 0) {
    for (const symbol of session.sessionFact.selectedSymbols) {
      const fact = e3SymbolFactOf(session, symbol);
      const priorCloseFen = fact?.rawCloseFen ?? null;
      if (priorCloseFen === null || priorCloseFen <= 0) continue;
      // DELTA 2: the rule of the security.
      const rule = phase41RuleOf(input.rulesBySymbol, symbol);
      const weightPpm = weightOf.get(symbol) ?? 0;
      const targetNotionalFen = Math.floor(
        (navFen * targetExposurePpm * weightPpm) / 1_000_000_000_000,
      );
      const controlTargetQty = phase41FloorBuyQty(
        Math.floor(targetNotionalFen / priorCloseFen),
        rule,
      );
      const tacticalTargetQty = phase41FloorBuyQty(
        Math.floor((controlTargetQty * E3_POSITION_CONSTANTS.tacticalWeightPpm) / 1_000_000),
        rule,
      );
      // DELTA 5: the level quantity uses the BUY rule of the security.
      const levelQty = phase41GridLevelQty(tacticalTargetQty, rule);
      if (levelQty <= 0) continue;
      const spacingFen =
        fact === undefined
          ? null
          : e3GridSpacingFen({
            qfqAtr20Fen: fact.qfqAtr20Fen,
            rawPriorCloseFen: priorCloseFen,
            qfqPriorCloseFen: fact.qfqCloseFen,
            armId: fixture.armId,
          });
      if (spacingFen === null) continue;

      const occupied = new Set<number>();
      const chainByLevel = new Map<number, E3Chain>();
      for (const chain of work.chains.values()) {
        if (chain.symbol !== symbol) continue;
        chainByLevel.set(chain.gridLevel, chain);
        if (chain.state !== 'CANCELLED' && chain.state !== 'EXPIRED') occupied.add(chain.gridLevel);
      }

      const tacticalQty = e3LiveQty(work, symbol, 'tactical');
      if (tacticalQty === 0 && occupied.size === 0) {
        const chainId = e3ChainId(fixture, [symbol, 'tactical', 1, input.sessionIndex]);
        const orderId = e3OrderId(fixture, [chainId, 1]);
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
          memberLotIds: [e3LotId(fixture, orderId)],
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

      // The child of a filled parent.
      for (const chain of orderedChains) {
        if (chain.symbol !== symbol) continue;
        if (chain.kind !== 'parent_buy' && chain.kind !== 'conditional_rebuy') continue;
        if (chain.state !== 'FILLED' && chain.state !== 'OPEN') continue;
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
        const sellLimitFen = e3ChildSellLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (sellLimitFen === null) continue;
        const childChainId = e3ChainId(fixture, [
          symbol,
          'child',
          chain.chainId,
          previousChildren.length,
        ]);
        const childOrderId = e3OrderId(fixture, [childChainId, 1]);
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
        const rebuyLimitFen = e3RebuyLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (rebuyLimitFen === null) continue;
        const sellLimitFen = e3ChildSellLimitFen(parentBuy.rawNotionalFen, parentBuy.qty, spacingFen);
        if (
          !e3GridAffordable({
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
        const rebuyChainId = e3ChainId(fixture, [
          symbol,
          'rebuy',
          chain.chainId,
          previousRebuys.length,
        ]);
        const rebuyOrderId = e3OrderId(fixture, [rebuyChainId, 1]);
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
          memberLotIds: [e3LotId(fixture, rebuyOrderId)],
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
          const buyLimitFen = e3ParentBuyLimitFen(anchorFen, spacingFen);
          const sellLimitFen = e3ChildSellLimitFen(anchorFen, 1, spacingFen);
          if (
            sellLimitFen !== null &&
            e3GridAffordable({
              rawSpacingFen: spacingFen,
              qty: levelQty,
              buyLimitFen,
              sellLimitFen,
              costBps,
            })
          ) {
            const chainId = e3ChainId(fixture, [
              symbol,
              'tactical',
              freeLevel,
              input.sessionIndex,
            ]);
            const orderId = e3OrderId(fixture, [chainId, 1]);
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
              memberLotIds: [e3LotId(fixture, orderId)],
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
    const byPriority = e3DecisionRank(left.reason) - e3DecisionRank(right.reason);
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

