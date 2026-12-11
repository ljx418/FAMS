/** Independent expected order/chain sets from pre-decision ledger state.
 * No producer imports or producer output is used to construct these expectations. */
import type { V3Chain, V3Fixture, V3Order, V3OrderReason, V3QuantityRule, V3Session } from './types.js';
import type { V3Working } from './projector.js';
import { v3ChainId, v3OrderId, v3LotId, v3NavFen, v3LiveQty, v3PolicyOf } from './projector.js';
import type { V3RiskDecision } from './economics.js';
import { v3RoundHalfUp, v3GridSpacingFen, v3GridMultiplier, v3GridAffordable,
  v3ParentBuyLimitFen, v3ChildSellLimitFen, v3RebuyLimitFen } from './economics.js';
import { E3_POSITION_CONSTANTS as P } from '../../../shared-v3/constants.js';

export interface V41ExpectedDecisions { orders: Map<string, V3Order>; chains: Map<string, V3Chain> }
const buy = (quantity: number, rule: V3QuantityRule): number => quantity < rule.minBuyQty ? 0
  : rule.minBuyQty + Math.floor((quantity - rule.minBuyQty) / rule.buyQtyStep) * rule.buyQtyStep;
const sell = (quantity: number, rule: V3QuantityRule): number => quantity < rule.minSellQty ? 0
  : rule.oddLotSellPolicy === 'SELL_ODD_LOT_IN_FULL' ? quantity : Math.floor(quantity / rule.sellQtyStep) * rule.sellQtyStep;

export function v41ExpectedDecisions(input: { work: V3Working; fixture: V3Fixture; session: V3Session;
  next: number; risk: V3RiskDecision; costBps: number }): V41ExpectedDecisions {
  const { work, fixture, session, next, risk } = input;
  const orders = new Map<string, V3Order>(), chains = new Map<string, V3Chain>();
  const facts = new Map(session.symbolFacts.map(row => [row.symbol, row]));
  const weights = new Map(session.sessionFact.symbolWeights.map(row => [row.symbol, row.weightPpm]));
  const nav = v3NavFen(work).navFen, exposure = risk.local.targetExposurePpm;
  const ruleOf = (symbol: string): V3QuantityRule => {
    const rule = fixture.quantityRulesBySession?.[next]?.[symbol];
    if (!rule) throw new Error(`V41_EXPECTED_INTENT_RULE_MISSING ${symbol}`);
    return rule;
  };
  const order = (value: Omit<V3Order, 'createdSessionIndex' | 'earliestSessionIndex' | 'filledQty' | 'remainingQty' | 'state'>): void => {
    if (orders.has(value.orderId)) throw new Error('V41_EXPECTED_INTENT_DUPLICATE');
    orders.set(value.orderId, { ...value, createdSessionIndex: session.sessionIndex,
      earliestSessionIndex: next, filledQty: 0, remainingQty: value.requestedQty, state: 'INTENT' });
  };
  const baseOrder = (symbol: string, reason: V3OrderReason, side: 'buy' | 'sell', qty: number, sleeve: 'core' | 'tactical', generation = 0): void => {
    if (qty <= 0) return;
    order({ orderId: v3OrderId(fixture, reason.startsWith('PORTFOLIO_') ? [symbol, 'liquidation', sleeve, generation] : [symbol, sleeve, reason, session.sessionIndex]),
      chainId: null, generation, symbol, sleeve, side, orderType: side === 'buy' ? 'MARKETABLE_RAW_OPEN_BUY' : 'MARKETABLE_RAW_OPEN_SELL',
      reason, requestedQty: qty, limitPriceFen: null });
  };
  const held = [...new Set([...work.lots.values()].map(row => row.symbol))].sort();
  if (risk.depthExit || risk.durationExit) {
    for (const symbol of held) for (const sleeve of ['core', 'tactical'] as const) {
      baseOrder(symbol, risk.depthExit ? 'PORTFOLIO_DEPTH_EXIT' : 'PORTFOLIO_DURATION_EXIT', 'sell',
        v3LiveQty(work, symbol, sleeve), sleeve, v3PolicyOf(work, symbol).liquidationGeneration);
    }
  } else if (exposure > 0) {
    for (const symbol of [...new Set([...held, ...session.sessionFact.selectedSymbols])].sort()) {
      const close = facts.get(symbol)?.rawCloseFen;
      if (!close || close <= 0) continue;
      const rule = ruleOf(symbol), policy = v3PolicyOf(work, symbol);
      const lots = [...work.lots.values()].filter(row => row.symbol === symbol && row.sleeve === 'core' && row.qty > 0);
      const quantity = lots.reduce((sum, row) => sum + row.qty, 0);
      const basis = lots.reduce((sum, row) => sum + row.remainingRawBasisFen, 0);
      const cost = quantity ? v3RoundHalfUp(basis, quantity) : 0;
      let reason: V3OrderReason | null = null;
      if (cost > 0) {
        const gain = Math.floor((close - cost) * 1_000_000 / cost);
        const peak = policy.signalPeakRawFen;
        if (gain <= -P.hardStopPpm) reason = 'HARD_STOP';
        else if (peak !== null && Math.floor((peak - cost) * 1_000_000 / cost) >= P.trailingActivationPpm
          && Math.floor((close - peak) * 1_000_000 / peak) <= -P.trailingStopPpm) reason = 'TRAILING_STOP';
        else if (!policy.profitTier1Taken && gain >= P.profitTier1Ppm) reason = 'PROFIT_TIER_1';
        else if (policy.profitTier1Taken && !policy.profitTier2Taken && gain >= P.profitTier2Ppm) reason = 'PROFIT_TIER_2';
      }
      const tierCount = Number(policy.profitTier1Taken) + Number(policy.profitTier2Taken)
        + Number(reason === 'PROFIT_TIER_1' || reason === 'PROFIT_TIER_2');
      const scale = cost <= 0 ? 1_000_000 : tierCount === 0 ? 1_000_000 : tierCount === 1 ? 750_000 : 562_500;
      const weight = reason === 'HARD_STOP' || reason === 'TRAILING_STOP' ? 0 : Math.floor((weights.get(symbol) ?? 0) * scale / 1_000_000);
      let total = buy(Math.floor(Math.floor(nav * exposure * weight / 1_000_000_000_000) / close), rule);
      if ((reason === 'PROFIT_TIER_1' || reason === 'PROFIT_TIER_2') && total > quantity) total = quantity;
      const target = buy(Math.floor(total * P.coreWeightPpm / 1_000_000), rule);
      const band = Math.floor(close * P.tradeBandPpm / 1_000_000);
      if (quantity > target && (reason !== null || target === 0 || (quantity - target) * close >= band)) {
        baseOrder(symbol, reason ?? (target === 0 ? 'REBALANCE_EXIT' : 'REBALANCE_SELL'), 'sell',
          target === 0 ? quantity : sell(quantity - target, rule), 'core');
      } else if (target > quantity && (target - quantity) * close >= band) {
        baseOrder(symbol, 'REBALANCE_BUY', 'buy', buy(target - quantity, rule), 'core');
      }
    }
  }
  if (v3GridMultiplier(fixture.armId) === null || exposure <= 0) return { orders, chains };
  const existing = [...work.chains.values()];
  const terminal = (chain: V3Chain | undefined): boolean => !chain || chain.state === 'EXPIRED' || chain.state === 'CANCELLED';
  const chainOrder = (id: string) => [...work.orders.values()].find(row => row.chainId === id);
  const buyFill = (id: string) => { const linked = chainOrder(id); return [...work.fills.values()].find(row => row.orderId === linked?.orderId && row.side === 'buy'); };
  const emitChainOrder = (symbol: string, kind: V3Chain['kind'], id: string, parent: V3Chain | null,
    level: number, qty: number, limit: number | null, reason: V3OrderReason, anchor: number | null, generation: number): void => {
    const orderId = v3OrderId(fixture, [id, 1]);
    const child = kind === 'child_sell';
    chains.set(id, { chainId: id, kind, parentChainId: parent?.chainId ?? null,
      owningChainId: child ? parent!.owningChainId : id, generation, symbol, sleeve: 'tactical', gridLevel: level,
      state: 'INTENT', memberLotIds: child ? [...parent!.memberLotIds].sort() : [v3LotId(fixture, orderId)],
      anchorRawFen: anchor, executionRealizedPnlFen: 0, ownedRealizedPnlFen: 0 });
    order({ orderId, chainId: id, generation, symbol, sleeve: 'tactical', side: child ? 'sell' : 'buy',
      orderType: reason === 'GRID_SEED' ? 'MARKETABLE_RAW_OPEN_BUY' : child ? 'LIMIT_RAW_OPEN_SELL' : 'LIMIT_RAW_OPEN_BUY',
      reason, requestedQty: qty, limitPriceFen: limit });
  };
  for (const symbol of session.sessionFact.selectedSymbols) {
    const fact = facts.get(symbol), price = fact?.rawCloseFen;
    if (!fact || !price || price <= 0) continue;
    const rule = ruleOf(symbol);
    const control = buy(Math.floor(Math.floor(nav * exposure * (weights.get(symbol) ?? 0) / 1_000_000_000_000) / price), rule);
    const tactical = buy(Math.floor(control * P.tacticalWeightPpm / 1_000_000), rule);
    const levelQty = buy(Math.floor(tactical / 3), rule);
    const spacing = v3GridSpacingFen({ armId: fixture.armId, qfqAtr20Fen: fact.qfqAtr20Fen, rawPriorCloseFen: price, qfqPriorCloseFen: fact.qfqCloseFen });
    if (levelQty <= 0 || spacing === null) continue;
    const same = existing.filter(row => row.symbol === symbol), occupied = new Set(same.filter(row => !terminal(row)).map(row => row.gridLevel));
    if (v3LiveQty(work, symbol, 'tactical') === 0 && occupied.size === 0) {
      emitChainOrder(symbol, 'parent_buy', v3ChainId(fixture, [symbol, 'tactical', 1, session.sessionIndex]), null, 1,
        levelQty, null, 'GRID_SEED', price, 1);
      continue;
    }
    for (const chain of [...same].sort((a, b) => a.chainId.localeCompare(b.chainId))) {
      if ((chain.kind === 'parent_buy' || chain.kind === 'conditional_rebuy')
          && (chain.state === 'FILLED' || chain.state === 'OPEN') && chain.memberLotIds.length) {
        const children = existing.filter(row => row.kind === 'child_sell' && row.parentChainId === chain.chainId);
        const fill = buyFill(chain.chainId), limit = fill ? v3ChildSellLimitFen(fill.rawNotionalFen, fill.qty, spacing) : null;
        if (terminal(children.at(-1)) && fill && limit !== null) {
          emitChainOrder(symbol, 'child_sell', v3ChainId(fixture, [symbol, 'child', chain.chainId, children.length]), chain,
            chain.gridLevel, fill.qty, limit, 'GRID_CHILD', chain.anchorRawFen, chain.generation);
        }
      }
      if (chain.kind === 'child_sell' && chain.state === 'FILLED') {
        const childOrder = chainOrder(chain.chainId), childFill = [...work.fills.values()].find(row => row.orderId === childOrder?.orderId);
        const parent = work.chains.get(chain.parentChainId ?? ''), fill = parent ? buyFill(parent.chainId) : undefined;
        const limit = fill ? v3RebuyLimitFen(fill.rawNotionalFen, fill.qty, spacing) : null;
        const sellLimit = fill ? v3ChildSellLimitFen(fill.rawNotionalFen, fill.qty, spacing) : null;
        const prior = existing.filter(row => row.kind === 'conditional_rebuy' && row.parentChainId === chain.chainId);
        if (parent && childFill && limit !== null && terminal(prior.at(-1))
            && v3GridAffordable({ rawSpacingFen: spacing, qty: childFill.qty, buyLimitFen: limit, sellLimitFen: sellLimit, costBps: input.costBps })) {
          emitChainOrder(symbol, 'conditional_rebuy', v3ChainId(fixture, [symbol, 'rebuy', chain.chainId, prior.length]), chain,
            chain.gridLevel, childFill.qty, limit, 'GRID_REBUY', parent.anchorRawFen, chain.generation + 1);
        }
      }
    }
    const anchor = same.filter(row => row.gridLevel === 1).at(-1)?.anchorRawFen;
    const free = [0, 1, 2].find(level => !occupied.has(level));
    if (anchor !== null && anchor !== undefined && free !== undefined) {
      const limit = v3ParentBuyLimitFen(anchor, spacing), sellLimit = v3ChildSellLimitFen(anchor, 1, spacing);
      if (v3GridAffordable({ rawSpacingFen: spacing, qty: levelQty, buyLimitFen: limit, sellLimitFen: sellLimit, costBps: input.costBps })) {
        emitChainOrder(symbol, 'parent_buy', v3ChainId(fixture, [symbol, 'tactical', free, session.sessionIndex]), null,
          free, levelQty, limit, 'GRID_PARENT', null, 1);
      }
    }
  }
  return { orders, chains };
}
