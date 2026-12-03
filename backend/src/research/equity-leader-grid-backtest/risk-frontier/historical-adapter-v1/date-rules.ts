/**
 * ELG-PHASE41 — the date-rule context of the new model.
 *
 * The date rules are the ONLY source of the quantity and price legality of the new model.
 * A rule carries the exchange, the board, the effective interval, the minimum buy
 * quantity, the buy step, the minimum sell quantity, the sell step, the odd-lot sell
 * policy, the tick size and the price-limit semantics, and every rule carries its own
 * source reference and effective interval.
 *
 * UNKNOWN is never defaulted. There is no fallback of 100 shares and no fallback of 10 per
 * cent. A rule that is absent, expired, on the wrong board or not effective on the session
 * is a REFUSAL, and the caller may not substitute another rule.
 *
 * This module belongs to the PRODUCER closure. The independent verifier implements its own
 * quantity rules; it never imports this module.
 */

/** The exchanges of the campaign. */
export type Phase41Exchange = 'SSE' | 'SZSE';

/** The boards of the campaign. */
export type Phase41Board = 'MAIN' | 'STAR' | 'CHINEXT';

/** The odd-lot sell policies. */
export type Phase41OddLotSellPolicy = 'SELL_ODD_LOT_IN_FULL' | 'REQUIRE_WHOLE_LOT';

/** The price-limit semantics. */
export type Phase41PriceLimitMode = 'HAS_PRICE_LIMIT' | 'NO_PRICE_LIMIT';

/** The provenance of a rule. */
export type Phase41RuleProvenance = 'SYNTHETIC_ENGINEERING' | 'FORMAL_ACCEPTED';

/** One date rule. */
export interface Phase41DateRule {
  readonly ruleId: string;
  readonly exchange: Phase41Exchange;
  readonly board: Phase41Board;
  /** the inclusive first session on which the rule is effective */
  readonly effectiveFrom: string;
  /** the exclusive last session on which the rule is effective; null means open ended */
  readonly effectiveTo: string | null;
  readonly minBuyQty: number;
  readonly buyQtyStep: number;
  readonly minSellQty: number;
  readonly sellQtyStep: number;
  readonly oddLotSellPolicy: Phase41OddLotSellPolicy;
  readonly tickSizeFen: number;
  readonly priceLimitMode: Phase41PriceLimitMode;
  readonly provenance: Phase41RuleProvenance;
  /** the original document that carries the rule */
  readonly sourceRef: {
    readonly path: string;
    readonly sha256: string;
    readonly effectiveFrom: string;
  };
}

/** The refusal of the rule resolution. */
export class Phase41DateRuleError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_DATE_RULE_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41DateRuleError';
  }
}

/** The outcome of a rule resolution. */
export type Phase41RuleResolution =
  | { readonly ok: true; readonly rule: Phase41DateRule }
  | { readonly ok: false; readonly reasonCode: string; readonly detail: string };

/** The closed key set of a rule. */
const RULE_KEYS: readonly string[] = Object.freeze([
  'ruleId',
  'exchange',
  'board',
  'effectiveFrom',
  'effectiveTo',
  'minBuyQty',
  'buyQtyStep',
  'minSellQty',
  'sellQtyStep',
  'oddLotSellPolicy',
  'tickSizeFen',
  'priceLimitMode',
  'provenance',
  'sourceRef',
]);

/** The closed key set of a rule source reference. */
const SOURCE_REF_KEYS: readonly string[] = Object.freeze(['path', 'sha256', 'effectiveFrom']);

/** Parse one rule and refuse every deviation from the closed shape. */
export function parsePhase41DateRule(value: unknown, at: string): Phase41DateRule {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Phase41DateRuleError('shape', `${at} is not an object`);
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!RULE_KEYS.includes(key)) {
      throw new Phase41DateRuleError('unknown_field', `${at}.${key} is not allowed`);
    }
  }
  for (const key of RULE_KEYS) {
    if (record[key] === undefined) {
      throw new Phase41DateRuleError('missing_field', `${at}.${key} is missing`);
    }
  }
  const text = (key: string): string => {
    const candidate = record[key];
    if (typeof candidate !== 'string' || candidate.length === 0) {
      throw new Phase41DateRuleError('field_type', `${at}.${key} is not a non-empty text`);
    }
    return candidate;
  };
  const positiveInt = (key: string): number => {
    const candidate = record[key];
    if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate) || candidate <= 0) {
      throw new Phase41DateRuleError('field_type', `${at}.${key} is not a positive safe integer`);
    }
    return candidate;
  };
  const sourceRef = record.sourceRef;
  if (sourceRef === null || typeof sourceRef !== 'object' || Array.isArray(sourceRef)) {
    throw new Phase41DateRuleError('field_type', `${at}.sourceRef is not an object`);
  }
  const sourceRecord = sourceRef as Record<string, unknown>;
  for (const key of Object.keys(sourceRecord)) {
    if (!SOURCE_REF_KEYS.includes(key)) {
      throw new Phase41DateRuleError('unknown_field', `${at}.sourceRef.${key} is not allowed`);
    }
  }
  const sourcePath = sourceRecord.path;
  const sourceSha = sourceRecord.sha256;
  const sourceEffectiveFrom = sourceRecord.effectiveFrom;
  if (typeof sourcePath !== 'string' || sourcePath.length === 0) {
    throw new Phase41DateRuleError('field_type', `${at}.sourceRef.path is not a non-empty text`);
  }
  if (typeof sourceSha !== 'string' || !/^[0-9a-f]{64}$/u.test(sourceSha)) {
    throw new Phase41DateRuleError('field_type', `${at}.sourceRef.sha256 is not a sha256 digest`);
  }
  if (typeof sourceEffectiveFrom !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(sourceEffectiveFrom)) {
    throw new Phase41DateRuleError('field_type', `${at}.sourceRef.effectiveFrom is not an ISO date`);
  }
  const effectiveTo = record.effectiveTo;
  if (effectiveTo !== null && (typeof effectiveTo !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(effectiveTo))) {
    throw new Phase41DateRuleError('field_type', `${at}.effectiveTo is neither null nor an ISO date`);
  }
  const exchanges: readonly string[] = ['SSE', 'SZSE'];
  const boards: readonly string[] = ['MAIN', 'STAR', 'CHINEXT'];
  const policies: readonly string[] = ['SELL_ODD_LOT_IN_FULL', 'REQUIRE_WHOLE_LOT'];
  const limitModes: readonly string[] = ['HAS_PRICE_LIMIT', 'NO_PRICE_LIMIT'];
  const provenances: readonly string[] = ['SYNTHETIC_ENGINEERING', 'FORMAL_ACCEPTED'];
  const exchange = text('exchange');
  const board = text('board');
  const oddLotSellPolicy = text('oddLotSellPolicy');
  const priceLimitMode = text('priceLimitMode');
  const provenance = text('provenance');
  if (!exchanges.includes(exchange)) {
    throw new Phase41DateRuleError('field_type', `${at}.exchange is unknown`);
  }
  if (!boards.includes(board)) {
    throw new Phase41DateRuleError('field_type', `${at}.board is unknown`);
  }
  if (!policies.includes(oddLotSellPolicy)) {
    throw new Phase41DateRuleError('field_type', `${at}.oddLotSellPolicy is unknown`);
  }
  if (!limitModes.includes(priceLimitMode)) {
    throw new Phase41DateRuleError('field_type', `${at}.priceLimitMode is unknown`);
  }
  if (!provenances.includes(provenance)) {
    throw new Phase41DateRuleError('field_type', `${at}.provenance is unknown`);
  }
  const rule: Phase41DateRule = {
    ruleId: text('ruleId'),
    exchange: exchange as Phase41Exchange,
    board: board as Phase41Board,
    effectiveFrom: text('effectiveFrom'),
    effectiveTo: effectiveTo as string | null,
    minBuyQty: positiveInt('minBuyQty'),
    buyQtyStep: positiveInt('buyQtyStep'),
    minSellQty: positiveInt('minSellQty'),
    sellQtyStep: positiveInt('sellQtyStep'),
    oddLotSellPolicy: oddLotSellPolicy as Phase41OddLotSellPolicy,
    tickSizeFen: positiveInt('tickSizeFen'),
    priceLimitMode: priceLimitMode as Phase41PriceLimitMode,
    provenance: provenance as Phase41RuleProvenance,
    sourceRef: {
      path: sourcePath,
      sha256: sourceSha,
      effectiveFrom: sourceEffectiveFrom,
    },
  };
  if (rule.effectiveTo !== null && rule.effectiveTo <= rule.effectiveFrom) {
    throw new Phase41DateRuleError('interval', `${at} carries an empty effective interval`);
  }
  if (rule.sourceRef.effectiveFrom !== rule.effectiveFrom) {
    throw new Phase41DateRuleError(
      'interval',
      `${at} binds a source whose effective date differs from the rule interval`,
    );
  }
  if (rule.minBuyQty < rule.buyQtyStep && rule.buyQtyStep !== 1) {
    throw new Phase41DateRuleError('rule_shape', `${at} declares a minimum buy below its own step`);
  }
  return rule;
}

/** Parse a list of rules. */
export function parsePhase41DateRules(value: unknown, at: string): Phase41DateRule[] {
  if (!Array.isArray(value)) {
    throw new Phase41DateRuleError('field_type', `${at} is not an array`);
  }
  const rules = value.map((entry, index) => parsePhase41DateRule(entry, `${at}[${index}]`));
  const seen = new Set<string>();
  for (const rule of rules) {
    const key = `${rule.exchange}|${rule.board}|${rule.effectiveFrom}|${rule.effectiveTo ?? 'OPEN'}`;
    if (seen.has(key)) {
      throw new Phase41DateRuleError('duplicate_rule', `the rule ${rule.ruleId} duplicates an earlier interval`);
    }
    seen.add(key);
  }
  return rules;
}

/**
 * Resolve the rule of one exchange, board and session.
 *
 * The resolution NEVER falls back. An absent rule, an expired rule, a rule of another
 * board and an ambiguous overlap are all refusals.
 */
export function resolvePhase41DateRule(
  rules: readonly Phase41DateRule[],
  input: { readonly exchange: Phase41Exchange; readonly board: Phase41Board; readonly sessionDate: string },
): Phase41RuleResolution {
  const candidates = rules.filter(
    (rule) =>
      rule.exchange === input.exchange &&
      rule.board === input.board &&
      rule.effectiveFrom <= input.sessionDate &&
      (rule.effectiveTo === null || input.sessionDate < rule.effectiveTo),
  );
  if (candidates.length === 0) {
    const anyBoard = rules.filter((rule) => rule.exchange === input.exchange);
    if (anyBoard.length > 0) {
      return {
        ok: false,
        reasonCode: 'RULE_WRONG_BOARD_OR_EXPIRED',
        detail: `no rule of ${input.exchange}/${input.board} is effective on ${input.sessionDate}`,
      };
    }
    return {
      ok: false,
      reasonCode: 'RULE_ABSENT',
      detail: `no rule of ${input.exchange} exists at all`,
    };
  }
  if (candidates.length > 1) {
    return {
      ok: false,
      reasonCode: 'RULE_AMBIGUOUS',
      detail: `${candidates.length} rules of ${input.exchange}/${input.board} are effective on ${input.sessionDate}`,
    };
  }
  return { ok: true, rule: candidates[0]! };
}

/**
 * The legal buy quantity of a target quantity under one rule.
 *
 * The quantity is `minBuyQty + k * buyQtyStep` for the largest legal `k` that does not
 * exceed the target. A target below the minimum is NOT a legal buy.
 */
export function phase41FloorBuyQty(targetQty: number, rule: Phase41DateRule): number {
  if (!Number.isSafeInteger(targetQty) || targetQty <= 0) return 0;
  if (targetQty < rule.minBuyQty) return 0;
  const excess = targetQty - rule.minBuyQty;
  return rule.minBuyQty + Math.floor(excess / rule.buyQtyStep) * rule.buyQtyStep;
}

/**
 * The legal sell quantity of a target quantity under one rule.
 *
 * A sell never creates a new lot, so the sell step applies to the remainder of a position.
 * Under `SELL_ODD_LOT_IN_FULL` an odd remainder is sold in full; under
 * `REQUIRE_WHOLE_LOT` the quantity is floored to the sell step.
 */
export function phase41FloorSellQty(targetQty: number, rule: Phase41DateRule): number {
  if (!Number.isSafeInteger(targetQty) || targetQty <= 0) return 0;
  if (targetQty < rule.minSellQty) return 0;
  if (rule.oddLotSellPolicy === 'SELL_ODD_LOT_IN_FULL' && targetQty % rule.sellQtyStep !== 0) {
    return targetQty;
  }
  return Math.floor(targetQty / rule.sellQtyStep) * rule.sellQtyStep;
}

/** Is this buy quantity legal under the rule? */
export function phase41IsBuyQtyLegal(qty: number, rule: Phase41DateRule): boolean {
  if (!Number.isSafeInteger(qty) || qty <= 0) return false;
  if (qty < rule.minBuyQty) return false;
  return (qty - rule.minBuyQty) % rule.buyQtyStep === 0;
}

/** Is this sell quantity legal under the rule? */
export function phase41IsSellQtyLegal(qty: number, rule: Phase41DateRule): boolean {
  if (!Number.isSafeInteger(qty) || qty <= 0) return false;
  if (qty < rule.minSellQty) return false;
  if (rule.oddLotSellPolicy === 'SELL_ODD_LOT_IN_FULL' && qty % rule.sellQtyStep !== 0) return true;
  return qty % rule.sellQtyStep === 0;
}

/**
 * Is this price legal under the rule?
 *
 * A price must be a positive integer number of fen and a multiple of the tick size.
 */
export function phase41IsPriceLegal(priceFen: number, rule: Phase41DateRule): boolean {
  if (!Number.isSafeInteger(priceFen) || priceFen <= 0) return false;
  return priceFen % rule.tickSizeFen === 0;
}

/**
 * The refusal of a price-limit fact.
 *
 * A rule with `NO_PRICE_LIMIT` accepts an absent limit; a rule with `HAS_PRICE_LIMIT`
 * refuses it.
 */
export function phase41RequiresPriceLimit(rule: Phase41DateRule): boolean {
  return rule.priceLimitMode === 'HAS_PRICE_LIMIT';
}
