/**
 * ELG-PHASE41 — the producer economics of the date-rule model.
 *
 * DELTA AGAINST THE ACCEPTED CLOSURE
 *
 * The accepted economics of `engine-v3/economics.ts` are REUSED unchanged: the rounding, the
 * cost slice, the grid spacing, the affordability gate, the reservation amount, the risk
 * decision, the dividend tax and the integer distribution are imported as they are. No
 * economic constant, no cost definition, no risk constant and no priority changes.
 *
 * The following functions are the date-rule DELTA of the new model. They are the ONLY
 * places where the new model differs from the accepted closure:
 *
 *   - `phase41FloorBuyQty` replaces `e3FloorToLot` for a BUY quantity. The accepted
 *     closure floors to a multiple of 100 shares; the new model floors to
 *     `minBuyQty + k * buyQtyStep` under the effective date rule, so a STAR security with
 *     a minimum of 200 and a step of 1 accepts 201 shares and a main-board security with a
 *     minimum of 100 and a step of 100 accepts only whole lots.
 *   - `phase41FloorSellQty` replaces `e3FloorToLot` for a SELL quantity. A sell never
 *     creates a lot, so the remainder of a position is sold under the odd-lot policy.
 *   - `phase41GridLevelQty` replaces `e3GridLevelQty` and floors the level quantity with
 *     the BUY rule of the security.
 *   - `phase41Propose` replaces `e3Propose`. The blocks of the accepted closure are
 *     unchanged; the DELTA is that the proposed quantity is floored with the effective date
 *     rule of the security, that a limit price must be a multiple of the tick and that the
 *     price-limit blocks are only applied when the rule declares a price limit.
 *
 * The rule is NEVER defaulted. A security without an effective rule refuses the decision.
 */

export type { E3RiskDecision } from '../../engine-v3/economics.js';

export {
  e3CostBps,
  e3CostFen,
  e3DecisionRank,
  e3DividendTaxFen,
  e3DistributeInteger,
  e3GridAffordable,
  e3GridMultiplier,
  e3GridSpacingFen,
  e3ChildSellLimitFen,
  e3ParentBuyLimitFen,
  e3RebuyLimitFen,
  e3ReservationFen,
  e3RiskDecision,
  e3InitialRiskRows,
  e3RoundHalfUp,
  E3_POSITION,
} from '../../engine-v3/economics.js';

import { e3GridMultiplier, e3GridSpacingFen } from '../../engine-v3/economics.js';

import {
  phase41FloorBuyQty,
  phase41FloorSellQty,
  phase41IsPriceLegal,
  phase41RequiresPriceLimit,
  Phase41DateRule,
} from '../date-rules.js';

export { phase41FloorBuyQty, phase41FloorSellQty };

/** The refusal of the producer economics. */
export class Phase41ProducerRuleError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_PRODUCER_RULE_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41ProducerRuleError';
  }
}

/** The rule of one security, or a refusal. */
export function phase41RuleOf(
  rulesBySymbol: ReadonlyMap<string, Phase41DateRule>,
  symbol: string,
): Phase41DateRule {
  const rule = rulesBySymbol.get(symbol);
  if (rule === undefined) {
    throw new Phase41ProducerRuleError(
      'RULE_ABSENT',
      `the security ${symbol} has no effective date rule; no default is allowed`,
    );
  }
  return rule;
}

/**
 * The legal BUY quantity of a target quantity under the rule of the security.
 *
 * A target below the minimum is NOT a legal buy and yields zero.
 */
export function phase41BuyQty(targetQty: number, rule: Phase41DateRule): number {
  return phase41FloorBuyQty(targetQty, rule);
}

/**
 * The legal SELL quantity of a target quantity under the rule of the security.
 */
export function phase41SellQty(targetQty: number, rule: Phase41DateRule): number {
  return phase41FloorSellQty(targetQty, rule);
}

/**
 * The quantity of one full tactical level.
 *
 * The DELTA against `e3GridLevelQty` is the floor: the level quantity is floored with the
 * BUY rule of the security and not with the accepted 100-share lot.
 */
export function phase41GridLevelQty(tacticalTargetQty: number, rule: Phase41DateRule): number {
  if (tacticalTargetQty <= 0) return 0;
  return phase41FloorBuyQty(Math.floor(tacticalTargetQty / 3), rule);
}

/** The outcome of one market proposal. */
export interface Phase41Proposal {
  readonly proposedQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly reasonCode: string;
}

/**
 * The evaluation of one market proposal under the date rule of the security.
 *
 * The blocks of the accepted `e3Propose` are carried unchanged: an unknown grade, an
 * unknown suspension fact, a known suspension, an absent raw open, an unknown maximum
 * fill, an empty liquidity, a missing reservation, an unknown price limit, a limit-up, an
 * above-limit buy, a limit-down and a below-limit sell all refuse.
 *
 * The DELTA of the new model is applied after the blocks:
 *
 *   - a BUY proposal is floored with the BUY rule of the security;
 *   - a SELL proposal is floored with the SELL rule of the security;
 *   - a LIMIT price must be a multiple of the tick of the rule;
 *   - the price-limit blocks apply only when the rule declares a price limit.
 */
export function phase41Propose(input: {
  readonly side: 'buy' | 'sell';
  readonly orderType: string;
  readonly limitPriceFen: number | null;
  readonly remainingQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly isSuspended: boolean | null;
  readonly upperLimitFen: number | null;
  readonly lowerLimitFen: number | null;
  readonly grade: string;
  readonly hasReservation: boolean;
  readonly rule: Phase41DateRule;
}): Phase41Proposal {
  const blocked = (reasonCode: string): Phase41Proposal => ({
    proposedQty: 0,
    rawOpenFen: input.rawOpenFen,
    maxFillQty: input.maxFillQty,
    reasonCode,
  });
  if (input.grade === 'U') return blocked('UNKNOWN_FACT');
  if (input.isSuspended === null) return blocked('UNKNOWN_FACT');
  if (input.isSuspended === true) return blocked('SUSPENDED');
  if (input.rawOpenFen === null) return blocked('NO_MARKET');
  if (!phase41IsPriceLegal(input.rawOpenFen, input.rule)) {
    throw new Phase41ProducerRuleError('ILLEGAL_RAW_PRICE', 'execution open violates the dated price tick');
  }
  if (input.maxFillQty === null) return blocked('UNKNOWN_FACT');
  if (input.maxFillQty === 0) return blocked('NO_LIQUIDITY');
  const limitApplies = phase41RequiresPriceLimit(input.rule);
  if (input.side === 'buy') {
    if (input.hasReservation === false) return blocked('NO_RESERVATION');
    if (limitApplies) {
      if (input.upperLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
      if (input.rawOpenFen >= input.upperLimitFen) return blocked('LIMIT_UP');
    }
    if (input.orderType === 'LIMIT_RAW_OPEN_BUY') {
      if (input.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (!phase41IsPriceLegal(input.limitPriceFen, input.rule)) return blocked('ILLEGAL_LIMIT_PRICE');
      if (input.rawOpenFen > input.limitPriceFen) return blocked('ABOVE_LIMIT');
    }
  } else {
    if (limitApplies) {
      if (input.lowerLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
      if (input.rawOpenFen <= input.lowerLimitFen) return blocked('LIMIT_DOWN');
    }
    if (input.orderType === 'LIMIT_RAW_OPEN_SELL') {
      if (input.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (!phase41IsPriceLegal(input.limitPriceFen, input.rule)) return blocked('ILLEGAL_LIMIT_PRICE');
      if (input.rawOpenFen < input.limitPriceFen) return blocked('BELOW_LIMIT');
    }
  }
  const wanted = Math.min(input.remainingQty, input.maxFillQty);
  if (wanted <= 0) return blocked('ZERO_PROPOSAL');
  const proposedQty =
    input.side === 'buy'
      ? phase41FloorBuyQty(wanted, input.rule)
      : phase41FloorSellQty(wanted, input.rule);
  if (proposedQty <= 0) return blocked('ZERO_PROPOSAL');
  return {
    proposedQty,
    rawOpenFen: input.rawOpenFen,
    maxFillQty: input.maxFillQty,
    reasonCode: 'PROPOSAL_ACCEPTED',
  };
}

/** The grid spacing of an arm, unchanged from the accepted closure. */
export function phase41GridSpacing(input: {
  readonly qfqAtr20Fen: number | null;
  readonly rawPriorCloseFen: number | null;
  readonly qfqPriorCloseFen: number | null;
  readonly armId: string;
}): number | null {
  const multiplier = e3GridMultiplier(input.armId);
  if (multiplier === null) return null;
  return e3GridSpacingFen({ ...input, armId: input.armId });
}
