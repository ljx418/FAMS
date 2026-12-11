/**
 * G1-R05 / R2-06 — Gate 1 coverage in the denominators the contract
 * actually specifies.
 *
 * The previous candidate measured "symbol-year chunks that were
 * ingested", which proves requests completed and nothing else. The
 * frozen Gate 1 asks for three different ratios:
 *
 *   L0 decision-day price coverage          >= 99%
 *   historical trade-state coverage         >= 98%
 *   core PIT fundamental/dividend fields    >= 90%
 *
 * So this module builds the expected decision-event key set FIRST, from
 * the sample membership and the frozen decision dates, and then asks
 * whether a usable observation exists for each key. A key with no
 * observation is missing; it never silently shrinks the denominator.
 *
 * `valid_empty` proves a request succeeded, never that content exists,
 * so it can only satisfy a denominator entry when the contract says the
 * key legitimately has no content (documented per field below).
 */

export const GATE1_THRESHOLDS = {
  decisionDayPriceCoveragePct: 99,
  historicalTradeStateCoveragePct: 98,
  corePitFieldCoveragePct: 90,
} as const;

export type CoverageVerdict = 'pass' | 'fail';

export interface MissingKey {
  key: string;
  reason: string;
}

export interface MetricResult {
  metric: string;
  numerator: number;
  denominator: number;
  coveragePct: number;
  thresholdPct: number;
  verdict: CoverageVerdict;
  missingKeys: MissingKey[];
  /** fields that legitimately have no content and may be valid_empty */
  validEmptyAcceptedFor: string[];
  notes: string;
}

export interface Gate1Coverage {
  schemaVersion: 'dividend-low-vol-stock-v3.gate1-coverage.v1';
  runId: string;
  decisionDateCount: number;
  expectedDecisionEventCount: number;
  metrics: MetricResult[];
  overall: CoverageVerdict;
  corporateActionClosure: {
    requiredKeys: number;
    closedKeys: number;
    openKeys: MissingKey[];
    stageBlockedIfNotClosed: boolean;
    note: string;
  };
}

/** A decision event is the (symbol, decisionDate) pair a selector needs. */
export interface DecisionEvent {
  symbol: string;
  decisionDate: string;
}

/**
 * Build the expected decision-event key set from sample membership.
 *
 * Membership at each decision date is taken from the run's own
 * membership intervals; a symbol that was not a member on a date is not
 * an expected key. This is the contract denominator and it is
 * independent of what happens to be on disk.
 */
export function buildExpectedDecisionEvents(params: {
  sampleSymbols: readonly string[];
  decisionDates: readonly string[];
  membershipAt: (symbol: string, decisionDate: string) => boolean;
}): DecisionEvent[] {
  const out: DecisionEvent[] = [];
  for (const symbol of [...params.sampleSymbols].sort()) {
    for (const date of [...params.decisionDates].sort()) {
      if (params.membershipAt(symbol, date)) out.push({ symbol, decisionDate: date });
    }
  }
  return out;
}

export interface DecisionPriceProbe {
  /** raw close for the decision date, or null when absent */
  closeOnDecisionDate: number | null;
  /**
   * The frozen protocol defines monthly selection at the close of the
   * last trading day and execution at the NEXT trading day's open. A
   * reference to an existing rule must supply that next date; we do not
   * invent one.
   */
  nextTradingDate?: string | null;
  openOnNextTradingDate?: number | null;
}

export function computeDecisionDayPriceCoverage(params: {
  events: readonly DecisionEvent[];
  probe: (event: DecisionEvent) => DecisionPriceProbe;
  thresholdPct?: number;
}): MetricResult {
  const missing: MissingKey[] = [];
  let numerator = 0;
  for (const e of params.events) {
    const key = `${e.symbol}|${e.decisionDate}`;
    const p = params.probe(e);
    if (p.closeOnDecisionDate !== null && Number.isFinite(p.closeOnDecisionDate)) {
      numerator += 1;
    } else {
      missing.push({ key, reason: 'no usable raw bar on the frozen decision date' });
    }
  }
  const denominator = params.events.length;
  const threshold = params.thresholdPct ?? GATE1_THRESHOLDS.decisionDayPriceCoveragePct;
  return finalize({
    metric: 'l0_decision_day_price_coverage',
    numerator,
    denominator,
    threshold,
    missing,
    validEmptyAcceptedFor: [],
    notes:
      'Denominator is the expected (sample symbol x membership-valid decision date) set, not ingested chunks. ' +
      'A valid_empty ingestion never enters the numerator here.',
  });
}

export interface TradeStateProbe {
  suspendedState: 'true' | 'false' | 'unknown';
  isStState: 'true' | 'false' | 'unknown';
  tradableAtOpenState: 'true' | 'false' | 'unknown';
}

export function computeHistoricalTradeStateCoverage(params: {
  events: readonly DecisionEvent[];
  probe: (event: DecisionEvent) => TradeStateProbe | null;
  thresholdPct?: number;
}): MetricResult {
  const missing: MissingKey[] = [];
  let numerator = 0;
  for (const e of params.events) {
    const key = `${e.symbol}|${e.decisionDate}`;
    const s = params.probe(e);
    // A required trade-state field that is unknown counts as MISSING;
    // the contract forbids turning unknown into false.
    if (s === null) {
      missing.push({ key, reason: 'no trade-state record for the required symbol-date' });
      continue;
    }
    const unknownFields: string[] = [];
    if (s.suspendedState === 'unknown') unknownFields.push('suspendedState');
    if (s.isStState === 'unknown') unknownFields.push('isStState');
    if (s.tradableAtOpenState === 'unknown') unknownFields.push('tradableAtOpenState');
    if (unknownFields.length > 0) {
      missing.push({ key, reason: `unknown required field(s): ${unknownFields.join(', ')}` });
      continue;
    }
    numerator += 1;
  }
  const denominator = params.events.length;
  const threshold = params.thresholdPct ?? GATE1_THRESHOLDS.historicalTradeStateCoveragePct;
  return finalize({
    metric: 'historical_trade_state_coverage',
    numerator,
    denominator,
    threshold,
    missing,
    validEmptyAcceptedFor: [],
    notes:
      'Every required (symbol, tradeDate) must have non-unknown suspendedState, isStState and ' +
      'tradableAtOpenState. Unknown counts against coverage.',
  });
}

export interface PitFieldProbe {
  /** fact value text, or null when the field is legitimately not disclosed */
  valueText: string | null;
  unit: string | null;
  unitVerified: boolean;
}

export interface PitFieldRequirement {
  symbol: string;
  decisionDate: string;
  fieldName: string;
  /**
   * Fields whose absence is economically real (a company with no
   * dividend plan has no dividend fact). Only these may be satisfied by
   * a provider response that succeeded with zero rows.
   */
  allowValidEmpty: boolean;
}

export function computeCorePitFieldCoverage(params: {
  requirements: readonly PitFieldRequirement[];
  probe: (req: PitFieldRequirement) => PitFieldProbe | null;
  /** keys for which the provider returned a successful empty response */
  validEmptyKeys?: readonly string[];
  thresholdPct?: number;
  /**
   * The RUN-OWNED semantic lock's registry. A fact carries its own unit
   * claim; the lock is the AUTHORITY. A fact whose claim disagrees with the
   * lock cannot satisfy the gate, so a corpus produced against a stale or
   * mutated registry is rejected here instead of being trusted.
   */
  lockRegistry?: Record<string, { verified: boolean; canonicalUnit: string }>;
}): MetricResult {
  const missing: MissingKey[] = [];
  const validEmpty = new Set(params.validEmptyKeys ?? []);
  let numerator = 0;
  for (const r of params.requirements) {
    const key = `${r.symbol}|${r.decisionDate}|${r.fieldName}`;
    const p = params.probe(r);
    if (params.lockRegistry) {
      const locked = params.lockRegistry[r.fieldName];
      const pUnit = p?.unit ?? null;
      if (!locked || locked.verified !== (p?.unitVerified ?? false) || (p !== null && locked.canonicalUnit !== pUnit)) {
        missing.push({
          key,
          reason:
            `fact unit claim (verified=${String(p?.unitVerified)}, unit=${String(pUnit)}) disagrees with the ` +
            `run-owned semantic lock (verified=${String(locked?.verified ?? false)}, ` +
            `unit=${String(locked?.canonicalUnit ?? 'absent')})`,
        });
        continue;
      }
    }
    // G1-R2-02: a fact only satisfies the gate when it carries a value
    // AND its unit is verified by the field-semantics registry. An
    // unverified unit keeps the value as evidence but cannot count.
    if (
      p !== null &&
      p.valueText !== null &&
      p.valueText !== '' &&
      p.unitVerified &&
      p.unit !== null &&
      p.unit !== 'unknown'
    ) {
      numerator += 1;
      continue;
    }
    if (p !== null && p.valueText !== null && p.valueText !== '' && !p.unitVerified) {
      missing.push({ key, reason: `value present but unit unverified (${p.unit ?? 'unknown'})` });
      continue;
    }
    // No value: only an explicitly allowed field may be satisfied by a
    // successful empty response, and that still records the unit gap.
    if (r.allowValidEmpty && validEmpty.has(key)) {
      missing.push({ key, reason: 'provider succeeded with zero rows for a field that legitimately has no content' });
      continue;
    }
    missing.push({ key, reason: p === null ? 'no PIT fact visible at the decision date' : 'PIT fact has no value' });
  }
  const denominator = params.requirements.length;
  const threshold = params.thresholdPct ?? GATE1_THRESHOLDS.corePitFieldCoveragePct;
  return finalize({
    metric: 'core_pit_field_coverage',
    numerator,
    denominator,
    threshold,
    missing,
    validEmptyAcceptedFor: params.requirements.filter((r) => r.allowValidEmpty).map((r) => `${r.symbol}|${r.decisionDate}|${r.fieldName}`),
    notes:
      'Denominator is the (sample symbol x decision date x required fieldName) set derived from the ' +
      'frozen contract, computed before any fact is inspected. A fact enters the numerator only ' +
      'when its value is non-empty AND its unit is verified by the field-semantics registry.',
  });
}

/**
 * Closure is ACTION-TYPE AWARE (G1-R2-08):
 *   - cash_dividend : needs recordDate + exDate + payoutDate
 *   - share_credit  : needs recordDate + exDate only. A reserve-to-share
 *                     transfer pays no cash, so a payout date does not
 *                     exist by construction and its absence is correct.
 */
export function computeCorporateActionClosure(params: {
  keys: readonly string[];
  isClosed: (key: string) => { closed: boolean; reason?: string };
}): Gate1Coverage['corporateActionClosure'] {
  const openKeys: MissingKey[] = [];
  let closedKeys = 0;
  for (const k of params.keys) {
    const r = params.isClosed(k);
    if (r.closed) closedKeys += 1;
    else openKeys.push({ key: k, reason: r.reason ?? 'required ledger date(s) incomplete for a held-position action' });
  }
  return {
    requiredKeys: params.keys.length,
    closedKeys,
    openKeys,
    stageBlockedIfNotClosed: openKeys.length > 0,
    note:
      'Company-action closure is computed separately from coverage. An unclosed action blocks the stage; ' +
      'it is never folded into a passing coverage percentage.',
  };
}

function finalize(input: {
  metric: string;
  numerator: number;
  denominator: number;
  threshold: number;
  missing: MissingKey[];
  validEmptyAcceptedFor: string[];
  notes: string;
}): MetricResult {
  const coveragePct = input.denominator === 0 ? 0 : round2((input.numerator / input.denominator) * 100);
  return {
    metric: input.metric,
    numerator: input.numerator,
    denominator: input.denominator,
    coveragePct,
    thresholdPct: input.threshold,
    verdict: input.denominator > 0 && coveragePct >= input.threshold ? 'pass' : 'fail',
    missingKeys: input.missing,
    validEmptyAcceptedFor: input.validEmptyAcceptedFor,
    notes: input.notes,
  };
}

export function assembleGate1Coverage(params: {
  runId: string;
  events: readonly DecisionEvent[];
  metrics: MetricResult[];
  corporateActionClosure: Gate1Coverage['corporateActionClosure'];
}): Gate1Coverage {
  return {
    schemaVersion: 'dividend-low-vol-stock-v3.gate1-coverage.v1',
    runId: params.runId,
    decisionDateCount: new Set(params.events.map((e) => e.decisionDate)).size,
    expectedDecisionEventCount: params.events.length,
    metrics: params.metrics,
    // An unclosed corporate action blocks the stage outright. A passing
    // coverage ratio must never paper over a held-position event whose
    // record/ex/pay dates the provider never disclosed.
    overall:
      params.metrics.every((m) => m.verdict === 'pass') &&
      !params.corporateActionClosure.stageBlockedIfNotClosed
        ? 'pass'
        : 'fail',
    corporateActionClosure: params.corporateActionClosure,
  };
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Minimal HTML rendering of the SAME object the JSON reports. */
export function renderGate1CoverageHtml(cov: Gate1Coverage): string {
  const rows = cov.metrics
    .map((m) => {
      const miss = m.missingKeys.length
        ? `${m.missingKeys.length} missing (e.g. ${m.missingKeys.slice(0, 5).map((x) => `${x.key}: ${x.reason}`).join('; ')})`
        : 'none';
      return `<tr><td>${m.metric}</td><td class="num">${m.numerator}</td><td class="num">${m.denominator}</td>` +
        `<td class="num">${m.coveragePct}%</td><td class="num">${m.thresholdPct}%</td>` +
        `<td class="${m.verdict === 'pass' ? 'ok' : 'bad'}">${m.verdict}</td><td>${miss}</td></tr>`;
    })
    .join('\n');
  const closure = cov.corporateActionClosure;
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Gate 1 contract coverage — ${cov.runId}</title>
<style>body{font-family:system-ui;margin:2em;}table{border-collapse:collapse;}
td,th{border:1px solid #ccc;padding:4px 8px;font-size:13px;}
th{background:#f0f0f0;}.num{text-align:right;font-variant-numeric:tabular-nums;}
.ok{color:#070;font-weight:600;}.bad{color:#a00;font-weight:600;}</style></head><body>
<h1>Gate 1 contract coverage</h1>
<p>run: <code>${cov.runId}</code></p>
<p>expected decision events: <strong>${cov.expectedDecisionEventCount}</strong> over ${cov.decisionDateCount} decision dates</p>
<p>overall: <span class="${cov.overall === 'pass' ? 'ok' : 'bad'}">${cov.overall}</span></p>
<p>corporate-action closure blocks the stage: <span class="${closure.stageBlockedIfNotClosed ? 'bad' : 'ok'}">${closure.stageBlockedIfNotClosed}</span></p>
<table><thead><tr><th>metric</th><th>numerator</th><th>denominator</th><th>coverage</th><th>threshold</th><th>verdict</th><th>missing</th></tr></thead>
<tbody>${rows}</tbody></table>
<h2>Corporate action closure</h2>
<p>closed ${closure.closedKeys} of ${closure.requiredKeys} required keys;
stage blocked if not closed: <span class="${closure.stageBlockedIfNotClosed ? 'bad' : 'ok'}">${closure.stageBlockedIfNotClosed}</span></p>
<p>${closure.note}</p>
${closure.openKeys.length ? `<ul>${closure.openKeys.slice(0, 40).map((k) => `<li><code>${k.key}</code> — ${k.reason}</li>`).join('')}</ul>` : ''}
</body></html>`;
}
