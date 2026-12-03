/**
 * Daily control V1 — frozen contracts, private ports and pure primitives.
 *
 * Stage: LEADER-DAILY-CONTROL-20261114, attempt R1, implementation owner ClaudeCode.
 * Frozen contract: docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/916_DAILY_CONTROL_FROZEN_CONTRACT.md
 *   sha256 e8bcc7111840e193a8e08a25432e9477f270bd02363839a48a9b6de8e0f81e4d
 * Frozen inputs: 917_DAILY_CONTROL_INPUT_MANIFEST.json
 *   sha256 845a5191e0b7a4888c5d22a181f9f22eeaef17bb14867446c85b4e9a9079f97e
 * Consolidated review: 924_DAILY_CONTROL_C0_CONSOLIDATED_REVIEW.md
 *   sha256 a33ecd6f9facf7281dae22076261cb88e2443299fe7da49264128005de194ee0
 * R1 prompt: 925_CLAUDE_DAILY_CONTROL_UNIQUE_R1_PROMPT.md
 *   sha256 265fd58843c97ed61fdd3c8df4cd7d144fde85c9dd1029c9f9c2694fd17cf93f
 * R1 activation: 926_DAILY_CONTROL_UNIQUE_R1_ACTIVATION.json
 *   sha256 745c717bd66e8769e26d1fa3238f36648380cae3df424ff9574e4b9642266516
 *
 * This file is private to the daily-control stage. It never modifies an accepted source.
 *
 * R1 deltas against the C0 file (closed findings of 924):
 *   F06 — the price-limit resolution is now date-, board- and ST-status aware: exactly
 *         ONE applicable rule must be selected from the declared rule set, and a missing
 *         ST status, an uncovered date or an ambiguous rule set fails closed. The C0
 *         implementation compared the open against the 5% AND the 10% band at the same
 *         time, which rejected an ordinary +5% open and accepted an ST +6% open.
 *   F11 — the ordinary rebalance band is compared with exact integer cross
 *         multiplication and is NEVER rounded before the comparison. The C0 file rounded
 *         equity*6% to whole fen first, which opened the band for a 10000001 fen account.
 *
 * The two original ARC-1 candidate configurations are carried here as VERBATIM private
 * ports of the REPLAY_LOCK `materializedCandidates` objects (the authoritative objects
 * named by contract 916 §3); their canonical hashes are asserted against the values
 * REPLAY_LOCK itself records, so a shortened service copy can never stand in for the
 * original object.
 *
 * Private ports and their sources (contract 916 §2 requires the source hash and the delta):
 *   - lot / board rules  <- .equity-agent-staging/.../changed-files/engine/execution-rules.mjs
 *       sha256 03b439aa69540684f3035060743c0080b4507c97f7da10a27d2c2c5eab23bebf
 *   - rational dividend amount / half-up total entitlement rounding
 *       <- historical-adapter-v1/rational-cash-v1/producer-session.ts
 *          sha256 8fb1a822d61f49c8fd0dac31a8bc56b51a32bf6d546b97151d446240df042716
 *       <- historical-adapter-v1/verifier/full-replay/rational-cash-replay.ts
 *          sha256 08b4e17816a83218349c1560f823dd52f63bbbd436ba8d759810c5cbfbd8b042
 *       delta: the entitlement base is the record-date close holding (contract 916 §4.1),
 *              NOT the ex-date settled quantity the original rational extension used.
 *   - atomic next-open market proposal / funding check semantics
 *       <- historical-adapter-v1/verifier/full-replay/resolution.ts
 *          sha256 1b295f0e55a8ef597ecc028598def3bd1f7801dd84241eaa14253bb58cdb2017
 *       delta: one position per symbol, no execution chain / sleeve concept; the
 *              reservation model is the daily-control one of contract 916 §4.2.
 *
 * Everything in this file is PURE. It reads its arguments and returns derived values.
 */

import { createHash } from 'node:crypto';

// ---------------------------------------------------------------------------
// Frozen identity
// ---------------------------------------------------------------------------

export const DAILY_CONTROL_CONTRACT_VERSION = 'leader.daily-control.v1';
export const DAILY_CONTROL_PROFILE_ID = 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_DIAGNOSTIC_V1';
export const DAILY_CONTROL_STAGE_ID = 'LEADER-DAILY-CONTROL-20261114';
/** The immutable attempt lineage after the interrupted, exhausted Claude R1. */
export const DAILY_CONTROL_ATTEMPT = 'CODEX_FIX';
export const DAILY_CONTROL_SOURCE_FILES: readonly string[] = Object.freeze([
  ...['contracts', 'admission', 'state', 'decision', 'session', 'independent-audit']
    .map((name) => `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/${name}.ts`),
  ...['fixtures', 'tests', 'run', 'verify']
    .map((name) => `backend/scripts/research/equity-leader-grid-backtest/daily-control/${name}.ts`),
]);

/** The exact hashes the stage is bound to (contract 916/917 and the R1 activation 926). */
export const DAILY_CONTROL_BOUND_HASHES = Object.freeze({
  contract: 'e8bcc7111840e193a8e08a25432e9477f270bd02363839a48a9b6de8e0f81e4d',
  inputs: '845a5191e0b7a4888c5d22a181f9f22eeaef17bb14867446c85b4e9a9079f97e',
  prompt: '61d5dd3066d567ea039cac59ebe47ef3328aafe37b1f5b6206c6921c34e40380',
  activation: '87e99ce2275c3058c1eeab203e12e33f7ff54524ccd0dc7335d49483b4142363',
  codexTakeover: '50dbad873b1ba269ded48992a845d14bd6ae57d939639f7af5274f07ac65147e',
  consolidatedReview: 'a33ecd6f9facf7281dae22076261cb88e2443299fe7da49264128005de194ee0',
  r1Prompt: '265fd58843c97ed61fdd3c8df4cd7d144fde85c9dd1029c9f9c2694fd17cf93f',
  r1Activation: '745c717bd66e8769e26d1fa3238f36648380cae3df424ff9574e4b9642266516',
});

/** The two original REPLAY_LOCK configuration hashes (contract 916 §3). */
export const ARC1_R15_CONFIG_SHA256 = 'b7f65844fdbeb586cdeb6a423fe6db86efa800da1de01590ddec68b9bcec7c89';
export const ARC1_C4_CONFIG_SHA256 = '2afdb715d90620ff9a1e66fdc9b21c3d0776114d279956b8652dfa88b2af50eb';

/** The successor gradual-rebuild candidates that this profile must NOT adopt. */
export const ARC1_B1_GRADUAL_CONFIG_SHA256 = '0e00481a60d6d9602b5f138a3fb26430e90e59abf85381887ab3a1d9609b0d74';
export const ARC1_B1C4_COMBINED_CONFIG_SHA256 = '8abadc4d9e8449595b927e9b2025ed915a6a724aadfd210aa7a552e5ce81f482';

// ---------------------------------------------------------------------------
// Frozen economics
// ---------------------------------------------------------------------------

/** Initial cash of each arm, in fen (contract 916 §3: 10,000,000 fen = 100,000 CNY). */
export const INITIAL_CASH_FEN = 10_000_000;
/** The single-sided all-in transaction cost of this profile, in basis points. */
export const FEE_BPS_ONE_WAY = 5;
/** The ordinary rebalance band: 6% of the FULL account equity (contract 916 §3.2). */
export const TRADE_BAND_BPS = 600;
/** The modelled dividend withholding, in basis points (contract 916 §4.1). */
export const DIVIDEND_WITHHOLDING_BPS = 2000;
/** The explicit tick of the modelled price grid, in fen. */
export const TICK_FEN = 1;

/** The modelled ordinary A-share lot rules (contract 916 §4.1, MODEL_ASSUMPTION). */
export const LOT_RULE = Object.freeze({
  buyMinimum: 100,
  buyIncrement: 100,
  sellMinimum: 100,
  sellIncrement: 100,
  oddLotFullLiquidationAllowed: true,
});

/** The frozen model bands (contract 916 §4.1). They are MODEL_ASSUMPTION values. */
export const ORDINARY_LIMIT_BAND_BPS = 1000;
export const RISK_WARNING_LIMIT_BAND_BPS = 500;

// ---------------------------------------------------------------------------
// Typed failures (F12)
// ---------------------------------------------------------------------------

export type DailyControlFailureCode =
  | 'SIGNAL_UNAVAILABLE'
  | 'SIGNAL_ERROR'
  | 'DATASET_INCOMPLETE'
  | 'RULE_UNRESOLVED'
  | 'ADMISSION_BLOCKED'
  | 'EXECUTION_RECEIPT_INVALID'
  | 'EXECUTION_NOT_AUTHORIZED'
  | 'ATOMIC_COMMIT_REFUSED';

/**
 * The typed failure of the daily-control engine.
 *
 * A failure is never swallowed into an empty success: the caller preserves the partial
 * artifacts, stops the current arm and every following arm, and publishes no success
 * (contract 916 §7, finding F12).
 */
export class DailyControlFailure extends Error {
  constructor(
    public readonly code: DailyControlFailureCode,
    public readonly detail: string,
    public readonly context: Readonly<Record<string, unknown>> = {},
  ) {
    super(`${code}:${detail}`);
    this.name = 'DailyControlFailure';
  }
}

// ---------------------------------------------------------------------------
// The original ARC-1 configurations (verbatim REPLAY_LOCK objects)
// ---------------------------------------------------------------------------

export interface Arc1OriginalConfig {
  readonly id: string;
  readonly name: string;
  readonly topGroups: number;
  readonly stocksPerGroup: number;
  readonly rebalanceDays: number;
  readonly exposure: { readonly strong: number; readonly riskOn: number; readonly recovery: number; readonly riskOff: number };
  readonly stopLoss: number;
  readonly trailingActivation: number;
  readonly trailingDrawdown: number;
  readonly maxPosition: number;
  readonly maxGroup: number;
  readonly portfolioBrake: number;
  readonly portfolioExit: number;
  readonly fundedAllocation: boolean;
  readonly holdTrend: boolean;
  readonly tradeBand: number;
  readonly fixedCalendar: boolean;
  readonly defensiveRecovery: boolean;
  readonly calendarAnchored: boolean;
  readonly affordableSelection: boolean;
  readonly confirmedRecovery: boolean;
  readonly stable: boolean;
  readonly stockOverheatPenalty?: number;
  readonly gradualRebuild?: boolean;
  readonly rebuildStep?: number;
  readonly rebuildStepDays?: number;
}

/** REPLAY_LOCK materializedCandidates[0] — verbatim, no field dropped. */
export const ARC1_R15_CONFIG: Arc1OriginalConfig = Object.freeze({
  id: 'r15-band6',
  name: '调仓偏差提高到6%',
  topGroups: 2,
  stocksPerGroup: 2,
  rebalanceDays: 1,
  exposure: { strong: 0.9, riskOn: 0.85, recovery: 0, riskOff: 0 },
  stopLoss: 0.09,
  trailingActivation: 0.18,
  trailingDrawdown: 0.12,
  maxPosition: 0.23,
  maxGroup: 0.46,
  portfolioBrake: 0.1,
  portfolioExit: 0.16,
  fundedAllocation: true,
  holdTrend: true,
  tradeBand: 0.06,
  fixedCalendar: true,
  defensiveRecovery: true,
  calendarAnchored: false,
  affordableSelection: true,
  confirmedRecovery: true,
  stable: true,
});

/** REPLAY_LOCK materializedCandidates[2] — verbatim, no field dropped. */
export const ARC1_C4_CONFIG: Arc1OriginalConfig = Object.freeze({
  id: 'c4-overheat-only-stock-ablation',
  name: 'C4: -0.15 * max(0, close/MA20-1) stock overheat penalty',
  topGroups: 2,
  stocksPerGroup: 2,
  rebalanceDays: 1,
  exposure: { strong: 0.9, riskOn: 0.85, recovery: 0, riskOff: 0 },
  stopLoss: 0.09,
  trailingActivation: 0.18,
  trailingDrawdown: 0.12,
  maxPosition: 0.23,
  maxGroup: 0.46,
  portfolioBrake: 0.1,
  portfolioExit: 0.16,
  fundedAllocation: true,
  holdTrend: true,
  tradeBand: 0.06,
  fixedCalendar: true,
  defensiveRecovery: true,
  calendarAnchored: false,
  affordableSelection: true,
  confirmedRecovery: true,
  stable: true,
  stockOverheatPenalty: 0.15,
});

export const DAILY_CONTROL_ARMS = Object.freeze(['r15-band6', 'c4-overheat-only-stock-ablation'] as const);
export type DailyControlArmId = (typeof DAILY_CONTROL_ARMS)[number];

// ---------------------------------------------------------------------------
// Canonical hashing
// ---------------------------------------------------------------------------

/** Byte-wise comparator: the canonical order used by the original lock hashes. */
const compareBytes = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** Recursively order the keys of every object so the JSON text is canonical. */
export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => canonicalize(entry));
  if (value instanceof Map) {
    return { $map: [...value.entries()].sort(([left], [right]) => compareBytes(String(left), String(right)))
      .map(([key, entry]) => [canonicalize(key), canonicalize(entry)]) };
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => compareBytes(a, b));
    return Object.fromEntries(entries.map(([key, entry]) => [key, canonicalize(entry)]));
  }
  return value;
}

/** The canonical JSON text of a value. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

/** The canonical sha256 of a value, the way REPLAY_LOCK records its config hashes. */
export function canonicalSha256(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** The sha256 of a text. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** The sha256 of a buffer. */
export function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// ---------------------------------------------------------------------------
// Configuration identity (acceptance A01)
// ---------------------------------------------------------------------------

export type ConfigRejection =
  | 'CONFIG_HASH_MISMATCH'
  | 'CONFIG_FIELD_MUTATED'
  | 'GRADUAL_REBUILD_NOT_ALLOWED'
  | 'UNKNOWN_ARM';

export interface ConfigIdentityResult {
  readonly ok: boolean;
  readonly armId: string;
  readonly canonicalSha256: string;
  readonly expectedSha256: string;
  readonly rejection: ConfigRejection | null;
}

/**
 * Verify one candidate configuration against the original REPLAY_LOCK object.
 *
 * The check is closed: an arm must be one of the two original arms, its canonical hash must
 * equal the hash REPLAY_LOCK records for the FULL object, and it must not declare the
 * successor gradual-rebuild branch (contract 916 §3: neither original arm has one).
 */
export function verifyOriginalConfig(config: Arc1OriginalConfig): ConfigIdentityResult {
  const expected = config.id === ARC1_R15_CONFIG.id
    ? ARC1_R15_CONFIG_SHA256
    : config.id === ARC1_C4_CONFIG.id
      ? ARC1_C4_CONFIG_SHA256
      : null;
  if (expected === null) {
    return { ok: false, armId: config.id, canonicalSha256: canonicalSha256(config), expectedSha256: '', rejection: 'UNKNOWN_ARM' };
  }
  if (config.gradualRebuild !== undefined) {
    return { ok: false, armId: config.id, canonicalSha256: canonicalSha256(config), expectedSha256: expected, rejection: 'GRADUAL_REBUILD_NOT_ALLOWED' };
  }
  const digest = canonicalSha256(config);
  if (digest !== expected) {
    return { ok: false, armId: config.id, canonicalSha256: digest, expectedSha256: expected, rejection: 'CONFIG_HASH_MISMATCH' };
  }
  return { ok: true, armId: config.id, canonicalSha256: digest, expectedSha256: expected, rejection: null };
}

/** The two arms this profile runs, in the frozen order. */
export function originalArmConfigs(): readonly Arc1OriginalConfig[] {
  return [ARC1_R15_CONFIG, ARC1_C4_CONFIG];
}

// ---------------------------------------------------------------------------
// Rational dividend amounts (private port of the accepted rational extension)
// ---------------------------------------------------------------------------

export interface RationalAmount {
  readonly sourceAmountCny: string;
  readonly numeratorFen: string;
  readonly denominator: string;
}

/** Parse a decimal CNY amount into the exact rational fen numerator/denominator. */
export function parseRationalAmount(sourceAmountCny: string): RationalAmount {
  if (!/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(sourceAmountCny)) {
    throw new DailyControlFailure('ADMISSION_BLOCKED', `RATIONAL_AMOUNT_REFUSED:not_a_decimal:${sourceAmountCny}`);
  }
  const [whole, fraction = ''] = sourceAmountCny.split('.');
  let numerator = (BigInt(whole) * 10n ** BigInt(fraction.length) + BigInt(fraction.length > 0 ? fraction : '0')) * 100n;
  let denominator = 10n ** BigInt(fraction.length);
  let a = numerator;
  let b = denominator;
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  numerator /= a;
  denominator /= a;
  return { sourceAmountCny, numeratorFen: numerator.toString(), denominator: denominator.toString() };
}

/** Exact integer half-up division: the nearest integer, a tie away from zero. */
export function halfUpDivide(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new DailyControlFailure('ADMISSION_BLOCKED', 'RATIONAL_AMOUNT_REFUSED:zero_denominator');
  if (denominator < 0n) return halfUpDivide(-numerator, -denominator);
  if (numerator < 0n) return -halfUpDivide(-numerator, denominator);
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

/**
 * The gross dividend entitlement, in fen.
 *
 * The amount is the exact rational per-share amount; the total is rounded half-up ONCE at
 * the total entitlement level (contract 916 §4.1), never per share.
 */
export function grossDividendFen(amount: RationalAmount, entitlementQty: number): number {
  if (!Number.isSafeInteger(entitlementQty) || entitlementQty < 0) {
    throw new DailyControlFailure('ADMISSION_BLOCKED', 'RATIONAL_AMOUNT_REFUSED:quantity');
  }
  const gross = halfUpDivide(BigInt(amount.numeratorFen) * BigInt(entitlementQty), BigInt(amount.denominator));
  const value = Number(gross);
  if (!Number.isSafeInteger(value) || value < 0) throw new DailyControlFailure('ADMISSION_BLOCKED', 'RATIONAL_AMOUNT_REFUSED:unsafe_total');
  return value;
}

/** The modelled dividend withholding on a gross entitlement, in fen. */
export function dividendTaxFen(grossFen: number): number {
  if (!Number.isSafeInteger(grossFen) || grossFen < 0) throw new DailyControlFailure('ADMISSION_BLOCKED', 'RATIONAL_AMOUNT_REFUSED:gross');
  return Number(halfUpDivide(BigInt(grossFen) * BigInt(DIVIDEND_WITHHOLDING_BPS), 10000n));
}

// ---------------------------------------------------------------------------
// Board, lot and price-limit rules (private port of the accepted execution rules)
// ---------------------------------------------------------------------------

export type Market = 'SSE' | 'SZSE';
export type Board = 'main' | 'star' | 'chinext';

/** The signed market derivation of the original rules. */
export function marketForSymbol(symbol: string): Market {
  if (symbol.startsWith('6')) return 'SSE';
  if (symbol[0] === '0' || symbol[0] === '2' || symbol[0] === '3') return 'SZSE';
  throw new DailyControlFailure('ADMISSION_BLOCKED', `NO_SIGNED_MARKET_DERIVATION:${symbol}`);
}

/** The signed board derivation of the original rules. */
export function boardForSymbol(symbol: string): Board {
  const market = marketForSymbol(symbol);
  if (market === 'SSE' && (symbol.startsWith('688') || symbol.startsWith('689'))) return 'star';
  if (market === 'SZSE' && (symbol.startsWith('300') || symbol.startsWith('301'))) return 'chinext';
  return 'main';
}

/** Normalise a BUY quantity to whole lots under the modelled lot rule. */
export function normalizeBuyQty(quantity: number): number {
  if (quantity < LOT_RULE.buyMinimum) return 0;
  return Math.floor(quantity / LOT_RULE.buyIncrement) * LOT_RULE.buyIncrement;
}

/**
 * Normalise a SELL quantity under the modelled lot rule.
 *
 * A sell of the whole remaining position may dispose of an odd lot; every other sell is
 * rounded down to whole lots.
 */
export function normalizeSellQty(quantity: number, held: number): number {
  if (quantity <= 0) return 0;
  if (quantity >= held) return held;
  if (quantity < LOT_RULE.sellMinimum) return 0;
  const whole = Math.floor(quantity / LOT_RULE.sellIncrement) * LOT_RULE.sellIncrement;
  if (whole >= LOT_RULE.sellMinimum) return whole;
  return LOT_RULE.oddLotFullLiquidationAllowed && held <= LOT_RULE.sellMinimum ? held : 0;
}

/** The risk-warning status of one symbol on one session. */
export type StStatus = 'CLEAR' | 'ST' | 'UNKNOWN';

/** One dated price-limit rule of the modelled rule set. */
export interface PriceLimitRule {
  readonly ruleId: string;
  readonly board: Board;
  readonly stVariant: 'ORDINARY' | 'RISK_WARNING';
  readonly bandBps: number;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  /** The date the rule became known; a decision may only use a rule known at its date. */
  readonly availableAt: string;
}

/** An explicit session override (a special session that has no ordinary band). */
export interface SessionOverride {
  readonly kind: 'NO_LIMIT' | 'NO_PREV_CLOSE';
  readonly reason: string;
  readonly sourceSha256?: string;
  readonly availableAt?: string;
}

export type LimitResolution =
  | { readonly ok: true; readonly bandBps: number | null; readonly ruleId: string | null; readonly reason: string | null }
  | { readonly ok: false; readonly code: 'ST_STATUS_UNKNOWN' | 'NO_APPLICABLE_RULE' | 'AMBIGUOUS_RULE_SET' | 'SESSION_OVERRIDE'; readonly detail: string };

/**
 * The unique applicable price-limit rule of one session (finding F06).
 *
 * The ST status selects exactly ONE rule variant; a missing status, a date that no rule
 * covers, an ambiguous rule set or a special session without a declared override fails
 * closed. The C0 implementation compared the open against two bands at once, which both
 * rejected an ordinary +5% open and accepted an ST +6% open.
 */
export function resolveApplicableLimit(
  symbol: string,
  date: string,
  stStatus: StStatus,
  rules: readonly PriceLimitRule[],
  overrides: ReadonlyMap<string, ReadonlyMap<string, SessionOverride>>,
): LimitResolution {
  const override = overrides.get(symbol)?.get(date);
  if (override) {
    if (!override.sourceSha256 || !/^[a-f0-9]{64}$/.test(override.sourceSha256) || !override.availableAt || override.availableAt > date) return { ok: false, code: 'SESSION_OVERRIDE', detail: 'unproven_or_late_override' };
    if (override.kind === 'NO_LIMIT') return { ok: true, bandBps: null, ruleId: null, reason: override.reason };
    return { ok: false, code: 'SESSION_OVERRIDE', detail: `${symbol}@${date}:${override.reason}` };
  }
  if (stStatus === 'UNKNOWN') {
    return { ok: false, code: 'ST_STATUS_UNKNOWN', detail: `${symbol}@${date}` };
  }
  const board = boardForSymbol(symbol);
  const variant = stStatus === 'ST' ? 'RISK_WARNING' : 'ORDINARY';
  const applicable = rules.filter((rule) => rule.board === board
    && rule.stVariant === variant
    && rule.effectiveFrom <= date
    && (rule.effectiveTo === null || date <= rule.effectiveTo));
  if (applicable.length === 0) {
    return { ok: false, code: 'NO_APPLICABLE_RULE', detail: `${symbol}@${date}:${board}:${variant}` };
  }
  if (applicable.length > 1) {
    return { ok: false, code: 'AMBIGUOUS_RULE_SET', detail: `${symbol}@${date}:${board}:${variant}:${applicable.map((rule) => rule.ruleId).join(',')}` };
  }
  return { ok: true, bandBps: applicable[0].bandBps, ruleId: applicable[0].ruleId, reason: null };
}

export type LimitVerdict = 'not_at_limit' | 'at_limit' | 'unresolved';

/**
 * The conservative price-limit verdict of one next-open attempt.
 *
 * The open print decides the question. An open at OR beyond the applicable limit price
 * rejects the corresponding direction (contract 916 §4.1; finding F06). A missing previous
 * close cannot decide the question and therefore fails closed.
 */
export function resolveLimitFor(
  side: 'buy' | 'sell',
  openFen: number,
  prevCloseFen: number | null,
  bandBps: number | null,
): { verdict: LimitVerdict; reason: string | null; bandBps: number | null } {
  if (bandBps === null) return { verdict: 'not_at_limit', reason: null, bandBps: null };
  if (prevCloseFen === null || !Number.isFinite(prevCloseFen) || prevCloseFen <= 0) {
    return { verdict: 'unresolved', reason: 'PREVIOUS_CLOSE_UNAVAILABLE', bandBps };
  }
  if (!Number.isFinite(openFen) || openFen <= 0) {
    return { verdict: 'unresolved', reason: 'OPEN_UNAVAILABLE', bandBps };
  }
  const limitUpFen = Number(halfUpDivide(BigInt(prevCloseFen) * BigInt(10000 + bandBps), 10000n));
  const limitDownFen = Number(halfUpDivide(BigInt(prevCloseFen) * BigInt(10000 - bandBps), 10000n));
  if (side === 'buy') {
    if (openFen >= limitUpFen) return { verdict: 'at_limit', reason: 'LIMIT_UP', bandBps };
    return { verdict: 'not_at_limit', reason: null, bandBps };
  }
  if (openFen <= limitDownFen) return { verdict: 'at_limit', reason: 'LIMIT_DOWN', bandBps };
  return { verdict: 'not_at_limit', reason: null, bandBps };
}

// ---------------------------------------------------------------------------
// The account band gate (contract 916 §3.2, finding F11)
// ---------------------------------------------------------------------------

/**
 * The ordinary rebalance band of one account, in fen: 6% of the FULL account equity.
 *
 * This value is DISPLAY ONLY. It is never used in a decision: the gate itself compares
 * exact integers (see breachesAccountBand).
 */
export function accountTradeBandFen(equityFen: number): number {
  if (!Number.isSafeInteger(equityFen) || equityFen < 0) throw new DailyControlFailure('ADMISSION_BLOCKED', 'BAND_REFUSED:equity');
  return Number(halfUpDivide(BigInt(equityFen) * BigInt(TRADE_BAND_BPS), 10000n));
}

/**
 * Does an ordinary rebalance breach the account band?
 *
 * The comparison is exact integer cross multiplication:
 *
 *     abs(deltaQty) * rawCloseFen * 10000  >=  equityFen * 600
 *
 * Nothing is rounded before the comparison (finding F11). The C0 implementation rounded
 * equity*6% to whole fen first, so a 10000001 fen account compared 600000 against 600000
 * and opened the band one fen early.
 */
export function breachesAccountBand(deltaQty: number, rawCloseFen: number, equityFen: number): boolean {
  if (!Number.isSafeInteger(rawCloseFen) || rawCloseFen < 0) throw new DailyControlFailure('ADMISSION_BLOCKED', 'BAND_REFUSED:rawClose');
  if (!Number.isSafeInteger(equityFen) || equityFen < 0) throw new DailyControlFailure('ADMISSION_BLOCKED', 'BAND_REFUSED:equity');
  const left = BigInt(Math.abs(deltaQty)) * BigInt(rawCloseFen) * 10000n;
  const right = BigInt(equityFen) * BigInt(TRADE_BAND_BPS);
  return left >= right;
}

// ---------------------------------------------------------------------------
// Data shapes
// ---------------------------------------------------------------------------

export interface CorporateAction {
  readonly actionId: string;
  readonly symbol: string;
  readonly type: 'CASH_DIVIDEND';
  readonly announcementDate: string;
  readonly recordDate: string;
  readonly exDate: string;
  readonly payDate: string;
  readonly grossPerShareCny: string;
  readonly sourceSha256: string;
  /** The explicit statement that the action carries no share or rights component. */
  readonly zeroShareComponent: true;
  readonly zeroRightsComponent?: true;
  readonly shareRatio?: 0;
  readonly rightsRatio?: 0;
  readonly shareListingDate?: null;
  readonly rightsPaymentDate?: null;
  /** Ex-date reference is evidence, never inferred from an unadjusted prior close. */
  readonly exReferencePriceFen?: number;
  readonly exReferenceSourceSha256?: string;
  readonly exReferenceAvailableAt?: string;
  /** The coverage statement of the action set for the symbol (contract 916 §4.1). */
  readonly coverageStatement: string;
  readonly coverageStartDate?: string;
  readonly coverageEndDate?: string;
  readonly coverageSourceSha256?: string;
}

export interface DailyDataset {
  readonly kind: 'SYNTHETIC' | 'REAL_PROJECTION';
  readonly fixtureId: string;
  readonly calendar: readonly string[];
  readonly symbols: readonly string[];
  readonly groupOf: ReadonlyMap<string, string>;
  readonly groupIds: readonly string[];
  /** The qfq signal series, aligned to the calendar; null where the security is not listed. */
  readonly qfqClose: ReadonlyMap<string, readonly (number | null)[]>;
  /** The volume series used by the signal, aligned to the calendar. */
  readonly volume: ReadonlyMap<string, readonly (number | null)[]>;
  /** The raw close of every session, in fen. */
  readonly rawCloseFen: ReadonlyMap<string, readonly (number | null)[]>;
  /** The raw open of every session, in fen; null when the session has no observed bar. */
  readonly rawOpenFen: ReadonlyMap<string, readonly (number | null)[]>;
  /** The raw volume of every session; null when the session has no observed bar. */
  readonly rawVolume: ReadonlyMap<string, readonly (number | null)[]>;
  /** The benchmark close series used by the signal. */
  readonly benchmarkClose: readonly number[];
  /** The group series used by the signal. */
  readonly groupSeries: ReadonlyMap<string, readonly number[]>;
  /** The complete corporate-action set of the dataset (empty only for a synthetic fixture). */
  readonly corporateActions: readonly CorporateAction[];
  /** The decision session indices (the D sessions). */
  readonly decisionIndices: readonly number[];
  /** The execution session indices (the E sessions, one after each D). */
  readonly executionIndices: readonly number[];
  /** The generator specification of a synthetic fixture; null for a real projection. */
  readonly generator: Readonly<Record<string, unknown>> | null;
  /** The risk-warning status of every symbol on every session (finding F06). */
  readonly stStatus: ReadonlyMap<string, readonly StStatus[]>;
  /** The dated price-limit rule set of the dataset (finding F06). */
  readonly priceLimitRules: readonly PriceLimitRule[];
  /** The explicit special-session overrides (finding F06). */
  readonly sessionOverrides: ReadonlyMap<string, ReadonlyMap<string, SessionOverride>>;
}

// ---------------------------------------------------------------------------
// State shapes
// ---------------------------------------------------------------------------

export interface HoldingState {
  symbol: string;
  quantity: number;
  settledQty: number;
  rawAvgCostFen: number;
  signalCost: number;
  firstEntryDate: string;
  lastBuyDate: string | null;
  tier20Filled: boolean;
  tier35Filled: boolean;
  signalPeak: number;
}

export type DividendLifecycle = 'ENTITLED' | 'RECEIVABLE' | 'PENDING' | 'AVAILABLE' | 'PAID';

export interface DividendState {
  actionId: string;
  symbol: string;
  entitledQty: number;
  grossFen: number;
  taxFen: number;
  netFen: number;
  recordDate: string;
  exDate: string;
  payDate: string;
  paySessionDate: string | null;
  state: DividendLifecycle;
}

export interface ReservationState {
  orderId: string;
  symbol: string;
  requestedQty: number;
  reservedFen: number;
  createdAtSessionIndex: number;
}

export interface ArmState {
  armId: string;
  cashFen: number;
  holdings: Map<string, HoldingState>;
  dividends: Map<string, DividendState>;
  reservations: Map<string, ReservationState>;
  reportingPeakFen: number;
  localPeakFen: number;
  recoveryCounter: number;
  cooldownUntilIndex: number;
  sessionIndex: number;
}

/** Create the initial state of one arm. Two arms never share a reference (contract 916 §3). */
export function createArmState(armId: string): ArmState {
  return {
    armId,
    cashFen: INITIAL_CASH_FEN,
    holdings: new Map<string, HoldingState>(),
    dividends: new Map<string, DividendState>(),
    reservations: new Map<string, ReservationState>(),
    reportingPeakFen: INITIAL_CASH_FEN,
    localPeakFen: INITIAL_CASH_FEN,
    recoveryCounter: 0,
    cooldownUntilIndex: -1,
    sessionIndex: 0,
  };
}

/** A deep, reference-free copy of one arm state. */
export function cloneArmState(state: ArmState): ArmState {
  const holdings = new Map<string, HoldingState>();
  for (const [symbol, holding] of state.holdings) holdings.set(symbol, { ...holding });
  const dividends = new Map<string, DividendState>();
  for (const [actionId, dividend] of state.dividends) dividends.set(actionId, { ...dividend });
  const reservations = new Map<string, ReservationState>();
  for (const [orderId, reservation] of state.reservations) reservations.set(orderId, { ...reservation });
  return {
    armId: state.armId,
    cashFen: state.cashFen,
    holdings,
    dividends,
    reservations,
    reportingPeakFen: state.reportingPeakFen,
    localPeakFen: state.localPeakFen,
    recoveryCounter: state.recoveryCounter,
    cooldownUntilIndex: state.cooldownUntilIndex,
    sessionIndex: state.sessionIndex,
  };
}

/** Fail closed when a state field is not an exact integer or is not finite. */
export function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new DailyControlFailure('ADMISSION_BLOCKED', `STATE_REFUSED:not_a_safe_integer:${label}:${String(value)}`);
}

/** The holdings of one arm, ordered by symbol. */
export function sortedHoldings(state: ArmState): HoldingState[] {
  return [...state.holdings.values()].sort((left, right) => left.symbol.localeCompare(right.symbol));
}

/** The dividends of one arm, ordered by action id. */
export function sortedDividends(state: ArmState): DividendState[] {
  return [...state.dividends.values()].sort((left, right) => left.actionId.localeCompare(right.actionId));
}

/** The active reservations of one arm, ordered by order id. */
export function sortedReservations(state: ArmState): ReservationState[] {
  return [...state.reservations.values()].sort((left, right) => left.orderId.localeCompare(right.orderId));
}

/**
 * The receivable plus pending dividend money of one arm, in fen.
 *
 * The record-date entitlement is a snapshot, NOT an asset: the receivable only starts at
 * the ex-date open (contract 916 §4.1, finding F07).
 */
export function dividendAssetFen(state: ArmState): number {
  return sortedDividends(state)
    .filter((dividend) => dividend.state === 'RECEIVABLE' || dividend.state === 'PENDING')
    .reduce((total, dividend) => total + dividend.netFen, 0);
}
