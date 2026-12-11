/**
 * DLV3-DATA-105 — Explicit as-of PIT accessors and runtime price/action
 * mode guard.
 *
 * Every accessor REQUIRES a decisionAt/asOf argument. There is no
 * wall-clock default anywhere in this module: reading "what is visible
 * now" is a different question and is not answerable here.
 *
 * `validatePriceAndActionMode` is runtime behavior. It throws on a
 * configuration that would double-count dividends, and it is the only
 * thing standing between a caller and `qfqTotalReturnProxy +
 * explicitCashDividend`.
 */

import { createHash } from 'node:crypto';

export const DLV3_ERRORS = {
  PIT_VIOLATION: 'DLV3_PIT_VIOLATION',
  UNSUPPORTED_ACTION: 'DLV3_UNSUPPORTED_ACTION',
  LEDGER_MISMATCH: 'DLV3_LEDGER_MISMATCH',
} as const;

export class PitAccessError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PitAccessError';
    this.code = code;
  }
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Normalize a decision time to a comparable ISO day string. */
export function normalizeDecisionAt(decisionAt: string | Date): string {
  if (decisionAt instanceof Date) {
    if (Number.isNaN(decisionAt.getTime())) {
      throw new PitAccessError(DLV3_ERRORS.PIT_VIOLATION, 'decisionAt Date is invalid');
    }
    return decisionAt.toISOString().slice(0, 10);
  }
  if (typeof decisionAt !== 'string' || !ISO_DATE_RE.test(decisionAt)) {
    throw new PitAccessError(
      DLV3_ERRORS.PIT_VIOLATION,
      `decisionAt must be an explicit YYYY-MM-DD date string, got ${String(decisionAt)}`,
    );
  }
  // Real-calendar validation: 2021-02-30 is well-shaped but not real.
  const [y, m, d] = decisionAt.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw new PitAccessError(
      DLV3_ERRORS.PIT_VIOLATION,
      `decisionAt is not a real calendar date: ${decisionAt}`,
    );
  }
  return decisionAt;
}

// ---------------------------------------------------------------------------
// Membership
// ---------------------------------------------------------------------------

export interface MembershipIntervalRow {
  indexCode: string;
  symbol: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  provider: string;
  payloadHash: string;
}

/**
 * Return the membership interval that was in force on decisionAt.
 * Returns null when the symbol was not a member that day. It never
 * substitutes the current constituent list for a historical decision.
 */
export function getMembershipAsOf(
  intervals: MembershipIntervalRow[],
  params: { indexCode: string; symbol: string; decisionAt: string | Date; provider?: string },
): MembershipIntervalRow | null {
  const decisionAt = normalizeDecisionAt(params.decisionAt);
  const matches = intervals.filter(
    (r) =>
      r.indexCode === params.indexCode &&
      r.symbol === params.symbol &&
      r.effectiveFrom <= decisionAt &&
      (r.effectiveTo === null || r.effectiveTo >= decisionAt) &&
      (params.provider === undefined || r.provider === params.provider),
  );
  if (matches.length === 0) return null;
  // Deterministic tie-break: latest effectiveFrom, then provider, then hash.
  matches.sort((a, b) => {
    if (a.effectiveFrom !== b.effectiveFrom) return a.effectiveFrom < b.effectiveFrom ? 1 : -1;
    if (a.provider !== b.provider) return a.provider < b.provider ? -1 : 1;
    return a.payloadHash < b.payloadHash ? -1 : 1;
  });
  return matches[0]!;
}

// ---------------------------------------------------------------------------
// Security daily state (G1-R03)
// ---------------------------------------------------------------------------

export interface SecurityDailyStateRow {
  id: string;
  symbol: string;
  tradeDate: string;
  /** listedState / delistedState stay 'unknown' (BLOCK-DATA-005): a daily
   *  bar cannot observe them. They are never collapsed to 'false'. */
  listedState: 'true' | 'false' | 'unknown';
  delistedState: 'true' | 'false' | 'unknown';
  suspendedState: 'true' | 'false' | 'unknown';
  isStState: 'true' | 'false' | 'unknown';
  touchedLimitUpState: 'true' | 'false' | 'unknown';
  touchedLimitDownState: 'true' | 'false' | 'unknown';
  closedLimitUpState: 'true' | 'false' | 'unknown';
  closedLimitDownState: 'true' | 'false' | 'unknown';
  atOpenLimitUpState: 'true' | 'false' | 'unknown';
  atOpenLimitDownState: 'true' | 'false' | 'unknown';
  tradableAtOpenState: 'true' | 'false' | 'unknown';
  boardRule: string;
  theoreticalLimitUp: number | null;
  theoreticalLimitDown: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  preclose: number | null;
  /**
   * MARKET knowledge time = the trade-date close. A decision-maker at the
   * close of tradeDate knows this record, so observedAt is the trade date.
   */
  observedAt: string;
  /** Download time: provenance only, never availability. */
  providerFetchedAt: string;
  provider: string;
  sourceRefs: string[];
  payloadHash: string;
  chunkKey: string;
}

/**
 * Deterministic conflict rule, declared up front so a corpus holding two
 * copies of the same (symbol, tradeDate) never resolves by accident:
 *   1. drop copies whose tradeDate is AFTER decisionAt (not yet visible);
 *   2. among the rest, prefer a copy whose suspendedState is known over
 *      one that is unknown — unknown is strictly less informative and a
 *      declared-source rule may never be silently downgraded by a copy
 *      that discloses less;
 *   3. tie-break by later observedAt (the freshest observation);
 *   4. tie-break by payloadHash for a total, reproducible order.
 */
export function getSecurityStateAsOf(
  rows: SecurityDailyStateRow[],
  params: { symbol: string; tradeDate: string; decisionAt: string | Date },
): SecurityDailyStateRow | null {
  // G1-R2-04: decisionAt and tradeDate must be REAL calendar values,
  // not merely well-shaped strings.
  const decisionAt = normalizeDecisionAt(params.decisionAt);
  assertRealCalendarDate(params.tradeDate, 'getSecurityStateAsOf.tradeDate');

  const visible = rows.filter((r) => {
    if (r.symbol !== params.symbol) return false;
    if (r.tradeDate !== params.tradeDate) return false;
    // tradeDate must not be after decisionAt
    if (r.tradeDate > decisionAt) return false;
    // observedAt must not be after decisionAt: a record OBSERVED after
    // the decision was not knowable then, even if its tradeDate is
    // in the past. Comparing ISO-8601 date prefixes is safe because
    // both sides are normalized calendar dates.
    const observedDay = (r.observedAt ?? '').slice(0, 10);
    if (observedDay !== '' && observedDay > decisionAt) return false;
    return true;
  });
  if (visible.length === 0) {
    // Nothing knowable at decisionAt: fail closed, never substitute a
    // later observation.
    return null;
  }
  const rank = (r: SecurityDailyStateRow): string =>
    [
      r.suspendedState === 'unknown' ? '0' : '1',
      r.isStState === 'unknown' ? '0' : '1',
      r.observedAt,
      r.payloadHash,
    ].join('|');
  const sorted = [...visible].sort((a, b) => (rank(a) < rank(b) ? 1 : rank(a) > rank(b) ? -1 : 0));
  const chosen = sorted[0]!;
  const conflicting = sorted.filter((r) => rank(r) === rank(chosen) && canonicalState(r) !== canonicalState(chosen));
  if (conflicting.length > 0) {
    throw new PitAccessError(
      DLV3_ERRORS.PIT_VIOLATION,
      `unresolvable security-state conflict for ${params.symbol}@${params.tradeDate} at ${decisionAt}: ` +
      `${conflicting.length + 1} copies share the same rank but differ`,
    );
  }
  return chosen;
}

/** Reject a string that does not name a real calendar date. */
function assertRealCalendarDate(value: string, label: string): void {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new PitAccessError(
      DLV3_ERRORS.PIT_VIOLATION,
      `${label} must be a YYYY-MM-DD calendar date, got ${String(value)}`,
    );
  }
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw new PitAccessError(
      DLV3_ERRORS.PIT_VIOLATION,
      `${label} is not a real calendar date: ${value}`,
    );
  }
}

function canonicalState(r: SecurityDailyStateRow): string {
  return [
    r.suspendedState, r.isStState, r.tradableAtOpenState,
    r.atOpenLimitUpState, r.atOpenLimitDownState,
  ].join('|');
}

/** Count the incoherent pairs in a corpus; Gate 1 requires exactly zero. */
export function countIncoherentTradeStates(rows: readonly SecurityDailyStateRow[]): number {
  let n = 0;
  for (const r of rows) {
    if (r.suspendedState === 'true' && r.tradableAtOpenState === 'true') n += 1;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Fundamentals
// ---------------------------------------------------------------------------

export interface FundamentalFactRow {
  id: string;
  symbol: string;
  fieldName: string;
  valueText: string | null;
  /** Canonical unit from the field-semantics registry; 'unknown' when the
   *  provider documents none. */
  unit: string | null;
  /**
   * G1-R2-02: a fact with unitVerified=false must never enter a coverage
   * numerator, even when its value is present. The value is RETAINED (it is
   * real observed data) — it simply cannot satisfy a gate.
   */
  unitVerified: boolean;
  unitEvidenceRef: string | null;
  usableForCoverageNumerator: boolean;
  usableForStrategyFilter: boolean;
  reportPeriod: string;
  announcementDate: string;
  /** pubDate — the publication date, NEVER statDate. */
  availableAt: string;
  availableAtSourceField: string;
  reportPeriodSourceField: string;
  fieldSemanticsRegistry: string;
  revisionId: string;
  observedAt: string;
  provider: string;
  sourceRefs: string[];
  payloadHash: string;
  chunkKey: string;
}

/**
 * Return the latest revision of each requested field that was visible at
 * decisionAt. A revision whose availableAt is after decisionAt is
 * invisible, so the earlier revision is returned instead.
 */
export function getFundamentalFactsAsOf(
  facts: FundamentalFactRow[],
  params: { symbol: string; fieldNames: string[]; decisionAt: string | Date },
): FundamentalFactRow[] {
  const decisionAt = normalizeDecisionAt(params.decisionAt);
  const wanted = new Set(params.fieldNames);
  const visible = facts.filter(
    (f) => f.symbol === params.symbol && wanted.has(f.fieldName) && f.availableAt <= decisionAt,
  );
  const best = new Map<string, FundamentalFactRow>();
  for (const f of visible) {
    const cur = best.get(f.fieldName);
    if (cur === undefined) {
      best.set(f.fieldName, f);
      continue;
    }
    // Latest visible revision wins; ties break deterministically.
    if (
      f.availableAt > cur.availableAt ||
      (f.availableAt === cur.availableAt && f.revisionId > cur.revisionId) ||
      (f.availableAt === cur.availableAt && f.revisionId === cur.revisionId && f.id > cur.id)
    ) {
      best.set(f.fieldName, f);
    }
  }
  return Array.from(best.values()).sort((a, b) => (a.fieldName < b.fieldName ? -1 : a.fieldName > b.fieldName ? 1 : 0));
}

// ---------------------------------------------------------------------------
// Corporate actions
// ---------------------------------------------------------------------------

export interface CorporateActionRow {
  id: string;
  symbol: string;
  actionIdentity: string;
  announcementDate: string | null;
  agmDate: string | null;
  recordDate: string | null;
  exDate: string | null;
  payoutDate: string | null;
  /** First day credited shares are tradable. */
  stockMarketDate: string | null;
  /** The closure rule differs per type: a pure share credit has no payout
   *  date, a cash dividend does. */
  actionType: 'cash_dividend' | 'share_credit' | 'other_distribution';
  closureRule: string;
  grossCashPerShare: number | null;
  netCashPerShare: number | null;
  bonusSharesPerShare: number | null;
  reserveToStockPerShare: number | null;
  shareCreditPerShare: number | null;
  currency: string | null;
  /** Signal visibility comes from the announcement date only. */
  visibleForSignal: boolean;
  /** Ledger eligibility: a cash action with complete record/ex/pay dates. */
  payableInLedger: boolean;
  verificationStatus: string;
  failClosedReason: string | null;
  /** How many provider rows this event was merged from. */
  sourceRowCount: number;
  observedAt: string;
  provider: string;
  sourceRefs: string[];
  payloadHash: string;
  chunkKey: string;
}

/**
 * Corporate actions a decision-maker could already see on decisionAt.
 * Visibility comes from the announcement date only; record/ex/pay dates
 * are deliberately ignored here because they are post-announcement.
 */
export function getCorporateActionsKnownAsOf(
  actions: CorporateActionRow[],
  params: { symbol: string; decisionAt: string | Date },
): CorporateActionRow[] {
  const decisionAt = normalizeDecisionAt(params.decisionAt);
  return actions
    .filter(
      (a) =>
        a.symbol === params.symbol &&
        a.announcementDate !== null &&
        a.announcementDate <= decisionAt,
    )
    .sort((a, b) => {
      const ad = a.announcementDate!;
      const bd = b.announcementDate!;
      if (ad !== bd) return ad < bd ? -1 : 1;
      return a.actionIdentity < b.actionIdentity ? -1 : a.actionIdentity > b.actionIdentity ? 1 : 0;
    });
}

/**
 * Cash actions payable on a payout date for an entitled position.
 *
 * Fail-closed: an action whose record/ex/payout dates are incomplete can
 * never produce a payable row, so a missing date can never be silently
 * treated as "not entitled".
 */
export function getCashActionsPayableOn(
  actions: CorporateActionRow[],
  params: { symbol: string; payoutDate: string | Date; entitledShares?: number },
): CorporateActionRow[] {
  const payoutDate = normalizeDecisionAt(params.payoutDate);
  const shares = params.entitledShares ?? 0;
  if (shares <= 0) return [];
  return actions
    .filter(
      (a) =>
        a.symbol === params.symbol &&
        a.payoutDate !== null &&
        a.payoutDate === payoutDate &&
        a.recordDate !== null &&
        a.exDate !== null &&
        a.grossCashPerShare !== null &&
        a.grossCashPerShare > 0,
    )
    .sort((a, b) => (a.actionIdentity < b.actionIdentity ? -1 : 1));
}

/**
 * Post a cash action to the ledger exactly once.
 *
 * A repeated actionIdentity is rejected instead of paying twice. This is
 * a runtime check, not a comment.
 */
export function postCashActionOnce(
  ledgerPostedIdentities: Set<string>,
  action: CorporateActionRow,
  entitledShares: number,
): { posted: boolean; cashAmount: number; reason: string } {
  if (entitledShares <= 0) {
    return { posted: false, cashAmount: 0, reason: 'not_entitled' };
  }
  if (ledgerPostedIdentities.has(action.actionIdentity)) {
    return { posted: false, cashAmount: 0, reason: 'duplicate_action_identity_rejected' };
  }
  if (
    action.recordDate === null ||
    action.exDate === null ||
    action.payoutDate === null
  ) {
    throw new PitAccessError(
      DLV3_ERRORS.UNSUPPORTED_ACTION,
      `action ${action.actionIdentity} is missing a required record/ex/payout date; fail closed`,
    );
  }
  if (action.grossCashPerShare === null || action.grossCashPerShare <= 0) {
    throw new PitAccessError(
      DLV3_ERRORS.UNSUPPORTED_ACTION,
      `action ${action.actionIdentity} has no positive gross cash per share; fail closed`,
    );
  }
  ledgerPostedIdentities.add(action.actionIdentity);
  return {
    posted: true,
    cashAmount: entitledShares * action.grossCashPerShare,
    reason: 'posted',
  };
}

// ---------------------------------------------------------------------------
// Price / action mode guard (runtime)
// ---------------------------------------------------------------------------

export type PriceMode =
  | 'rawUnadjusted'
  | 'qfqTotalReturnProxy'
  | 'hfqTotalReturnProxy'
  | 'officialIndexTotalReturn';

export interface PriceAndActionMode {
  signalPriceMode: PriceMode;
  executionPriceMode: PriceMode;
  cashDividendInPricePath: boolean;
  externalDividendEventsAllowed: boolean;
  adjustmentFactorSource: string | null;
}

export interface ModeValidationResult {
  ok: boolean;
  adjustedPriceCarriesDividend: boolean;
  executionCarriesDividend: boolean;
  reasons: string[];
}

/**
 * Validate a price/action configuration.
 *
 * A total-return proxy (qfq/hfq adjusted equity price, or a total-return
 * index) already contains the dividend. Charging the same dividend again
 * from an explicit corporate action would double count it, so any such
 * combination is rejected at runtime.
 *
 * A raw execution price with explicit dividend events is the correct
 * accounting configuration and is accepted.
 */
export function validatePriceAndActionMode(
  mode: PriceAndActionMode,
): ModeValidationResult {
  const reasons: string[] = [];
  const isTotalReturnProxy = (m: PriceMode): boolean =>
    m === 'qfqTotalReturnProxy' ||
    m === 'hfqTotalReturnProxy' ||
    m === 'officialIndexTotalReturn';

  const signalCarries = isTotalReturnProxy(mode.signalPriceMode);
  const executionCarries = isTotalReturnProxy(mode.executionPriceMode);

  if (mode.externalDividendEventsAllowed && executionCarries) {
    reasons.push(
      'execution price is a total-return proxy (qfq/hfq/index total return) while explicit dividend events are allowed: the dividend would be counted twice',
    );
  }
  if (mode.externalDividendEventsAllowed && mode.cashDividendInPricePath && signalCarries) {
    reasons.push(
      'cashDividendInPricePath is set and the signal price is a total-return proxy while explicit dividend events are allowed: the dividend would be counted twice',
    );
  }
  if (executionCarries && mode.cashDividendInPricePath) {
    reasons.push(
      'cashDividendInPricePath is set but the execution price already embeds the dividend',
    );
  }
  if (mode.adjustmentFactorSource === null && mode.signalPriceMode !== 'rawUnadjusted') {
    reasons.push(
      'an adjusted signal price is declared without adjustmentFactorSource: the factor layer is not verifiable',
    );
  }

  return {
    ok: reasons.length === 0,
    adjustedPriceCarriesDividend: signalCarries,
    executionCarriesDividend: executionCarries,
    reasons,
  };
}

/** Throwing wrapper for call sites that must not continue on a bad mode. */
export function assertPriceAndActionMode(mode: PriceAndActionMode): void {
  const result = validatePriceAndActionMode(mode);
  if (!result.ok) {
    throw new PitAccessError(
      DLV3_ERRORS.LEDGER_MISMATCH,
      `price/action mode rejected: ${result.reasons.join('; ')}`,
    );
  }
}

/** Stable hash of a price/action configuration, for run manifests. */
export function priceAndActionModeHash(mode: PriceAndActionMode): string {
  return createHash('sha256')
    .update(
      [
        mode.signalPriceMode,
        mode.executionPriceMode,
        String(mode.cashDividendInPricePath),
        String(mode.externalDividendEventsAllowed),
        mode.adjustmentFactorSource ?? 'none',
      ].join('|'),
    )
    .digest('hex');
}
