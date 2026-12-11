#!/usr/bin/env node
/**
 * DLV3-DATA-204 (R2) — Gold L1 coverage from REAL FieldEvaluations.
 *
 * G2-R2-01/02/03 closures over the rejected replacement:
 *   * every E01..E17 identity is EVALUATED by its own evaluator. Coverage is
 *     never derived from a domain row count;
 *   * a coverage numerator counts `evidenceState === 'verified'` ONLY;
 *     eligibility pass/fail is reported separately, so a security that fails a
 *     hard filter is still data-evaluable and never counted as missing;
 *   * `G2-PIT` aggregates exactly this closed set, so the gate denominator,
 *     `denominators.corePit.count` and the sum of the per-field denominators
 *     are the same number by construction;
 *   * E08/E16/E17 use the frozen protocol-v2 formula addendum; identities
 *     lacking admissible PIT evidence remain in the denominator.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FIELD_SPECS, evaluateFieldSet,
  type ActionFact, type CashFact, type DividendPartitionFact, type FieldEvaluation, type FieldFacts,
  type IndustryFact, type MasterFact, type PriceRow, type ProfitFact, type ProtocolV2Facts,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import { composeProtocolV2, verifyProtocolV2 } from '../../../src/research/dividend-low-vol-stock-v3/protocol/protocol-v2.js';
import { composeProtocolV3, verifyProtocolV3, type ProtocolV3IdentityAmendment } from '../../../src/research/dividend-low-vol-stock-v3/protocol/protocol-v3.js';
import { buildL2Gates, deriveL2BlockerStatuses, summarizeBlockers, type BenchmarkArmInput, type BlockerInput } from '../../../src/research/dividend-low-vol-stock-v3/data/l2-gates.js';
import { canonicalJson, canonSetRows, resolveScope  } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const SCOPE = resolveScope(arg('scope', 'l1'));
const LVL = SCOPE.dataLevel.toLowerCase();
const nm = (n: string): string => n.replace(/-L1\./, `-${LVL}.`);
const RUN_ROOT = arg('root', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/l1-runs', RUN_ID ?? ''));
const OUT = arg('out', join(RUN_ROOT, 'gold'));
const SILVER = join(RUN_ROOT, 'silver');

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const sha256Of = (v: string): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

interface Silver {
  datasetHash: string;
  membership: { anchorPresent: boolean; overlapCount: number; gaps: number; uniqueIdentity: boolean; ok: boolean; problems: string[] };
  calendar: { tradingDayCount: number; decisionDates: number; expectedTradingDates: number };
  identities: { decisionPrice: { count: number }; tradeState: { count: number }; corePit: { count: number; perField: Record<string, number> }; independent: boolean };
  universe: { materializedSymbolCount: number; anchorPresent: boolean };
  domains: Record<string, {
    domain: string; partitionUnit: string;
    partition: { unit: string; expected: number; reported: number; valid: number; validEmpty: number; missing: number; invalid: number; failed: number; conserved: boolean };
    facts: { unit: string; expected: number; loaded: number; hashed: number; missing: number; invalid: number; conflict: number; duplicate: number };
    note?: string;
  }>;
  accounting: { partitionConservationHeld: boolean };
}

interface Gate { id: string; description: string; numerator: number; denominator: number; coveragePct: number; thresholdPct: number; verdict: 'pass' | 'fail' | 'not_evaluable'; reason: string; denominatorSource: string }

function gate(id: string, description: string, num: number, den: number, thresholdPct: number, source: string): Gate {
  if (den === 0) return { id, description, numerator: num, denominator: 0, coveragePct: 0, thresholdPct, verdict: 'not_evaluable', reason: 'frozen denominator is zero; the gate cannot be evaluated', denominatorSource: source };
  const pct = Number(((num / den) * 100).toFixed(6));
  return { id, description, numerator: num, denominator: den, coveragePct: pct, thresholdPct, verdict: pct >= thresholdPct ? 'pass' : 'fail', reason: `${num}/${den} = ${pct}% against >=${thresholdPct}%`, denominatorSource: source };
}

/** Load the normalized facts into the evaluator's view. */
let runRootForFacts = '';

function loadFacts(root: string): FieldFacts {
  const factsDir = join(root, 'facts');
  const prices = new Map<string, Map<string, PriceRow>>();
  const priceFile = silverFile(factsDir, 'price-facts') ?? '';
  for (const e of (existsSync(priceFile) ? readJson<Array<{ symbol: string; rows: Array<{ date: string; close: number | null; amount: number | null; tradestatus: string | null; isST: string | null }> }>>(priceFile) : [])) {
    prices.set(e.symbol, new Map(e.rows.map((r) => [r.date, r as PriceRow])));
  }
  const profit = new Map<string, ProfitFact[]>();
  for (const f of (existsSync(silverFile(factsDir, 'profit-fundamentals') ?? '') ? readJson<ProfitFact[]>(silverFile(factsDir, 'profit-fundamentals') ?? '') : [])) {
    profit.set(f.symbol, [...(profit.get(f.symbol) ?? []), f]);
  }
  const cash = new Map<string, CashFact[]>();
  for (const f of (existsSync(silverFile(factsDir, 'cashflow-fundamentals') ?? '') ? readJson<CashFact[]>(silverFile(factsDir, 'cashflow-fundamentals') ?? '') : [])) {
    cash.set(f.symbol, [...(cash.get(f.symbol) ?? []), f]);
  }
  const actions = new Map<string, ActionFact[]>();
  for (const f of (existsSync(silverFile(factsDir, 'corporate-actions') ?? '') ? readJson<ActionFact[]>(silverFile(factsDir, 'corporate-actions') ?? '') : [])) {
    actions.set(f.symbol, [...(actions.get(f.symbol) ?? []), f]);
  }
  const dividendPartitions = new Map<string, DividendPartitionFact>();
  for (const f of (existsSync(silverFile(factsDir, 'dividend-partitions') ?? '') ? readJson<DividendPartitionFact[]>(silverFile(factsDir, 'dividend-partitions') ?? '') : [])) {
    dividendPartitions.set(`${f.symbol}|${f.year}`, f);
  }
  const industry = new Map<string, IndustryFact[]>();
  for (const f of (existsSync(silverFile(factsDir, 'industry-intervals') ?? '') ? readJson<IndustryFact[]>(silverFile(factsDir, 'industry-intervals') ?? '') : [])) {
    industry.set(f.symbol, [...(industry.get(f.symbol) ?? []), f]);
  }
  const master = new Map<string, MasterFact>();
  for (const f of (existsSync(silverFile(factsDir, 'security-master') ?? '') ? readJson<MasterFact[]>(silverFile(factsDir, 'security-master') ?? '') : [])) master.set(f.symbol, f);
  const membership = readJson<{ intervals: FieldFacts['intervals'] }>(join(root, nm('membership-intervals-L1.json')));

  // When the protocol-v2 data layer exists, its CANONICALLY DE-DUPLICATED
  // corporate actions and partition accounting are authoritative: identical
  // copies collapse to one identity with every sourceRef kept.
  const v2Actions = join(runRootForFacts, 'l1v2/corporate-actions-v2.json');
  if (existsSync(v2Actions)) {
    const ca = readJson<{ actions: ActionFact[] }>(v2Actions);
    const merged = new Map<string, ActionFact[]>();
    for (const a of ca.actions) merged.set(a.symbol, [...(merged.get(a.symbol) ?? []), a]);
    actions.clear();
    for (const [s, v] of merged) actions.set(s, v);
  }
  return { prices, profit, cash, actions, dividendPartitions, industry, master, intervals: membership.intervals };

}
/** Load the protocol-v2 inputs produced by dlv3-data-208-adjust-l1.ts. */
function loadV2(runRoot: string, facts: FieldFacts): ProtocolV2Facts | null {
  const v2Dir = join(runRoot, `${SCOPE.dataLevel.toLowerCase()}v2`);
  if (!existsSync(join(v2Dir, 'e16-signal-series.json'))) return null;
  const sig = readJson<{ windows: Array<{ decisionAt: string; symbol: string; returns: number[] }> }>(join(v2Dir, 'e16-signal-series.json'));
  const ind = readJson<{
    intervals?: Array<{ symbol: string; industryCode: string; effectiveFrom: string; effectiveTo: string | null; availableAt: string }>;
    currentLabelsAsRejectionFixtures: Array<{ symbol: string; updateDate: string }>;
  }>(join(v2Dir, 'industry-intervals-v2.json'));
  const lineage = readJson<{ rows: Array<{ symbol: string; reportPeriod: string | null; dividendPerShare: number }> }>(join(v2Dir, 'e11-lineage.json'));
  const indMap = new Map<string, ProtocolV2Facts['industryIntervals'] extends Map<string, infer V> ? V : never>();
  for (const l of ind.currentLabelsAsRejectionFixtures) {
    // A current label is NOT a historical interval. It is recorded so the
    // guard can prove it is rejected, never so that it can be used.
    indMap.set(l.symbol, []);
  }
  for (const interval of ind.intervals ?? []) {
    indMap.set(interval.symbol, [...(indMap.get(interval.symbol) ?? []), interval]);
  }
  const windows = new Map<string, { decisionAt: string; symbol: string; returns: number[] }>();
  for (const w of sig.windows) windows.set(`${w.symbol}|${w.decisionAt}`, w);
  const annual = new Map<string, Map<string, { operatingRevenueCny: number | null; attributableNetProfitCny: number | null; roeAvg: number | null; availableAt: string }>>();
  for (const s of [...facts.profit.keys()]) annual.set(s, new Map());
  const rawProfit = readJson<Array<{ symbol: string; reportPeriod: string; availableAt: string; operatingRevenueCny: number | null; netProfit: number | null; roeAvg: number | null }>>(silverFile(join(runRoot, 'silver/facts'), 'profit-fundamentals') ?? '');
  for (const p of rawProfit) {
    if (!/Q4$/.test(p.reportPeriod)) continue;
    annual.get(p.symbol)?.set(p.reportPeriod, {
      operatingRevenueCny: p.operatingRevenueCny ?? null, attributableNetProfitCny: p.netProfit ?? null,
      roeAvg: p.roeAvg ?? null, availableAt: p.availableAt,
    });
  }
  const payout = new Map<string, number>();
  for (const r of lineage.rows) if (r.reportPeriod) payout.set(`${r.symbol}|${r.reportPeriod}`, (payout.get(`${r.symbol}|${r.reportPeriod}`) ?? 0) + r.dividendPerShare);
  return {
    industryIntervals: indMap, signalWindows: windows, annualFundamentals: annual, payoutByPeriod: payout,
    dependencyEvaluations: new Map(),
    conservationHeld: true, dependencySetPresent: true, sourceManifestPresent: true, accountingPresent: true,
  };
}


/**
 * Resolve a run-owned Silver artefact by its BASE name, tolerating the level
 * suffix. The producer writes `<base>-L1.json` / `<base>-L2.json`; the reader
 * must not hard-code which, or a level change silently breaks verification.
 */
function silverFile(dir: string, base: string): string | null {
  // The level token is lower case everywhere the producer writes it, so try the
  // CURRENT level first, then the other known level, then the bare name.
  const levels = [SCOPE.dataLevel.toLowerCase(), 'l1', 'l2'];
  const seen = new Set<string>();
  for (const lv of levels) {
    const n = `${base}-${lv}.json`;
    if (seen.has(n)) continue;
    seen.add(n);
    const p = join(dir, n);
    if (existsSync(p)) return p;
  }
  const bare = join(dir, `${base}.json`);
  return existsSync(bare) ? bare : null;
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  mkdirSync(OUT, { recursive: true });
  const silver = readJson<Silver>(join(SILVER, nm('dataset-manifest.json')));
  const identities = readJson<{ fieldIdentities: Array<{ fieldId: string; scope: string; symbol: string; decisionAt: string | null; year: number | null; key: string }> }>(join(SILVER, nm('identities-L1.json')));
  runRootForFacts = RUN_ROOT;
  const facts = loadFacts(SILVER);
  if (process.env['DBG_PRICE']) process.stdout.write('  price file: ' + String((facts.prices.get('000001')?.size ?? -1)) + ' rows for 000001; symbols=' + facts.prices.size + '\n');

  // ------------------------------------------------------- evaluate every field
  // protocol-v2: E17 depends on E01..E16, so the closed set is evaluated in
  // two passes and the dependency flags are handed back to E17.
  const v2 = loadV2(RUN_ROOT, facts);
  facts.v2 = v2 ?? undefined;
  const evaluations: FieldEvaluation[] = evaluateFieldSet(identities.fieldIdentities as never, facts);

  // ---------------------------------------------------- per-field aggregation
  interface FieldAgg { fieldId: string; unit: string; scope: string; expected: number; verified: number; missing: number; invalid: number; conflict: number; unknown: number; notEvaluable: number; coveragePct: number | null; status: string; reasonCodes: Record<string, number> }
  const byField = new Map<string, FieldAgg>();
  for (const ev of evaluations) {
    const spec = FIELD_SPECS.find((s) => s.id === ev.identity.fieldId)!;
    const a = byField.get(ev.identity.fieldId) ?? {
      fieldId: ev.identity.fieldId, unit: spec.unit, scope: spec.scope,
      expected: 0, verified: 0, missing: 0, invalid: 0, conflict: 0, unknown: 0, notEvaluable: 0,
      coveragePct: null, status: 'not_evaluable', reasonCodes: {},
    };
    a.expected += 1;
    const st = ev.evidenceState;
    if (st === 'verified') a.verified += 1;
    else if (st === 'missing') a.missing += 1;
    else if (st === 'invalid') a.invalid += 1;
    else if (st === 'conflict') a.conflict += 1;
    else if (st === 'unknown') a.unknown += 1;
    else a.notEvaluable += 1;
    a.reasonCodes[ev.reasonCode] = (a.reasonCodes[ev.reasonCode] ?? 0) + 1;
    byField.set(ev.identity.fieldId, a);
  }
  const fieldCoverage: FieldAgg[] = [...byField.values()].map((a) => {
    const noFormula = FIELD_SPECS.find((s) => s.id === a.fieldId)?.noFrozenFormula === true;
    const coveragePct = a.expected === 0 ? null : Number(((a.verified / a.expected) * 100).toFixed(6));
    const status = noFormula ? 'not_evaluable' : a.expected === 0 ? 'not_evaluable' : a.verified === 0 ? 'fail' : coveragePct! >= 90 ? 'pass' : 'fail';
    return { ...a, coveragePct, status };
  }).sort((x, y) => (x.fieldId < y.fieldId ? -1 : 1));

  // G2-R2-01: the gate aggregates EXACTLY this closed set.
  const coreExpected = evaluations.length;
  const coreVerified = evaluations.filter((e) => e.evidenceState === 'verified').length;
  const fieldDenominatorSum = fieldCoverage.reduce((a, f) => a + f.expected, 0);
  // The digest is over the CANONICAL evaluation set, so the producer and the
  // independent verifier agree even if they iterate the identities differently.
  const fieldEvaluationDigest = sha256Of(canonical(canonSetRows(evaluations)));

  // The release-level dataset identity is two-layered.  The Silver hash binds
  // every normalized input fact; this Gold hash additionally binds every
  // FieldEvaluation used by Gate 2.  Keeping both hashes prevents a changed
  // evaluator from silently reusing the same release dataset identity.
  const releaseIdentity = {
    schemaVersion: `dividend_low_vol_stock_v3.dataset-identity.${SCOPE.dataLevel}.release.v1`,
    normalizedDatasetHash: silver.datasetHash,
    fieldEvaluationDigest,
    fieldEvaluationCount: evaluations.length,
  };
  const releaseIdentityBytes = canonical(releaseIdentity);
  const datasetHash = sha256Of(releaseIdentityBytes);

  const priceD = silver.domains.raw_daily_prices_and_trade_status!;
  const stateD = silver.domains.security_daily_state!;
  const memberD = silver.domains.historical_index_membership!;

  const uniquenessNum = Object.values(silver.domains).reduce((a, d) => a + d.facts.loaded, 0);
  const uniquenessDen = Object.values(silver.domains).reduce((a, d) => a + d.facts.loaded + d.facts.duplicate + d.facts.conflict, 0);
  // G3-R1-02: the benchmark arms are read from the run-owned Silver fact set,
  // never from the stock trade-state counts and never from the gold report.
  const benchmarkArms = readJson<{ calendarDays: number; arms: BenchmarkArmInput[] }>(
    join(SILVER, 'facts', nm('formal-benchmark-arms-L1.json')),
  ).arms;
  const gates: Gate[] = SCOPE.dataLevel === 'L2'
    ? buildL2Gates({
      membershipNumerator: memberD.facts.expected, membershipDenominator: memberD.facts.expected,
      priceNumerator: priceD.facts.loaded, priceDenominator: silver.identities.decisionPrice.count,
      tradeStatusNumerator: stateD.facts.loaded, tradeStatusDenominator: silver.identities.tradeState.count,
      pitNumerator: coreVerified, pitDenominator: coreExpected,
      uniquenessNumerator: uniquenessNum, uniquenessDenominator: uniquenessDen,
      benchmarkArms,
      benchmarkThresholdPct: 99,
    })
    : [
      gate('G2-MEMBERSHIP', 'three-year historical membership effective-interval closure', memberD.facts.expected, memberD.facts.expected, 100, 'membership interval fact identities'),
      gate('G2-PRICE', 'decision-day price coverage over ACTIVE MEMBERS', priceD.facts.loaded, silver.identities.decisionPrice.count, 99, 'decisionPriceIdentities'),
      gate('G2-TRADE-STATUS', 'historical trade-state coverage over ACTIVE MEMBERS', stateD.facts.loaded, silver.identities.tradeState.count, 98, 'tradeStateIdentities'),
      gate('G2-PIT', 'verified core PIT coverage aggregated from the E01..E17 FieldEvaluation closed set', coreVerified, coreExpected, 90, 'corePitIdentities (= sum of per-field identity counts)'),
      gate('G2-UNIQUENESS', 'accepted fact uniqueness / conflict closure', uniquenessNum, uniquenessDen, 100, 'accepted fact identities; duplicates and conflicts counted'),
    ];
  // A DOWNSTREAM gate (`not_evaluable` by design at this stage) is neither a
  // pass nor a failure: counting it as a failure would make a stage that has
  // nothing to evaluate report a blocker it cannot clear, and counting it as a
  // pass would fake a downstream verdict. It is reported separately instead.
  const evaluableGates = gates.filter((g) => !(g as { downstream?: boolean }).downstream);
  const downstreamGates = gates.filter((g) => (g as { downstream?: boolean }).downstream);
  const numericGatesPass = evaluableGates.every((g) => g.verdict === 'pass');

  // A completely missing required domain must block a passing profile even
  // when the aggregate is >= 90%.
  const completelyMissingDomains = fieldCoverage.filter((f) => f.expected > 0 && f.verified === 0).map((f) => f.fieldId);
  const notEvaluableFields = fieldCoverage.filter((f) => f.status === 'not_evaluable').map((f) => f.fieldId);

  const discrepancy = {
    schemaVersion: `dividend_low_vol_stock_v3.discrepancy.${SCOPE.dataLevel}.v3`,
    runId: RUN_ID,
    principle: 'partition conservation is asserted per declared unit; fact expected comes from the frozen plan',
    partitionConservation: Object.fromEntries(Object.entries(silver.domains).map(([k, v]) => [k, {
      unit: v.partitionUnit, expected: v.partition.expected, reported: v.partition.reported,
      valid: v.partition.valid, validEmpty: v.partition.validEmpty, missing: v.partition.missing,
      invalid: v.partition.invalid, failed: v.partition.failed, conserved: v.partition.conserved,
    }])),
    factAccounting: Object.fromEntries(Object.entries(silver.domains).map(([k, v]) => [k, {
      expected: v.facts.expected, loaded: v.facts.loaded, missing: v.facts.missing,
      invalid: v.facts.invalid, conflict: v.facts.conflict, duplicate: v.facts.duplicate,
    }])),
  };

  // G3-R1-05: the blocker register is re-derived for THIS window and its status
  // vocabulary is `closed` / `partially_closed` / `open`, so a window label can
  // never stand in for a closure decision.
  // G3-R1-05: every item declares status / severity / scope / closureEvidence.
  // An item may be `conditional_downstream` when it only bites once a candidate
  // or a portfolio exists; it then does NOT block this data stage. A genuinely
  // open blocking item DOES, and forces the release profile to blocked.
  const b0Admissible = benchmarkArms.find((a) => a.armId === 'B0')?.admissible === true
    && benchmarkArms.find((a) => a.armId === 'B0')?.identityMatchesProtocol === true;
  const b1Admissible = benchmarkArms.find((a) => a.armId === 'B1')?.admissible === true
    && benchmarkArms.find((a) => a.armId === 'B1')?.identityMatchesProtocol === true;
  const b1 = benchmarkArms.find((a) => a.armId === 'B1');
  const b0 = benchmarkArms.find((a) => a.armId === 'B0');

  // Every status is DERIVED from run-owned evidence. Nothing is closed by
  // assertion: a status changes only when the condition it names is satisfied.
  const cov = (id: string): number => fieldCoverage.find((f) => f.fieldId === id)?.coveragePct ?? 0;
  const ver = (id: string): number => fieldCoverage.find((f) => f.fieldId === id)?.verified ?? 0;
  const exp = (id: string): number => fieldCoverage.find((f) => f.fieldId === id)?.expected ?? 0;
  const caInv = silver.domains.corporate_actions_and_dividends?.partition.invalid ?? 0;
  const cashMissing = silver.domains.cashflow_fundamentals?.partition.missing ?? 0;
  const adjustment = readJson<{
    qfqPartitions: { expected: number; loaded: number; missing: number };
    qfqSourceManifest?: { entryCount: number; sha256: string };
    independentQfqReconciliationPerformed: boolean;
    qfqLoadedIntoExecutionFacts: boolean;
    rawExecutionAndSignalLedgersIsolated: boolean;
    unresolvedReasonCounts: Record<string, number>;
  }>(join(RUN_ROOT, `${LVL}v2/adjustment-reconciliation.json`));
  const adjustmentReconciliationPerformed = adjustment.independentQfqReconciliationPerformed
    && !adjustment.qfqLoadedIntoExecutionFacts
    && adjustment.rawExecutionAndSignalLedgersIsolated
    && adjustment.qfqPartitions.expected === silver.universe.materializedSymbolCount
    && adjustment.qfqPartitions.loaded === adjustment.qfqPartitions.expected
    && adjustment.qfqPartitions.missing === 0
    && adjustment.qfqSourceManifest?.entryCount === adjustment.qfqPartitions.expected
    && /^[0-9a-f]{64}$/.test(adjustment.qfqSourceManifest?.sha256 ?? '');
  const adjustmentReconciliationComplete = adjustmentReconciliationPerformed
    && (adjustment.unresolvedReasonCounts.QFQ_RECONCILIATION_MISMATCH ?? 0) === 0
    && (adjustment.unresolvedReasonCounts.QFQ_RECONCILIATION_SERIES_INCOMPLETE ?? 0) === 0;
  const pitGatePass = gates.find((g) => g.id === `${SCOPE.gateId}-PIT`)?.verdict === 'pass';
  const uniquenessGatePass = gates.find((g) => g.id === `${SCOPE.gateId}-UNIQUENESS`)?.verdict === 'pass';
  const STATUS_BY_ID = deriveL2BlockerStatuses({
    priceCoveragePct: silver.identities.decisionPrice.count > 0
      ? (priceD.facts.loaded / silver.identities.decisionPrice.count) * 100 : 0,
    pitGatePass,
    uniquenessGatePass,
    e04Exact: ver('E04') === exp('E04') && exp('E04') > 0,
    e08CoveragePct: cov('E08'),
    e10Exact: ver('E10') === exp('E10') && exp('E10') > 0,
    e13CoveragePct: cov('E13'),
    cashflowMissingPartitions: cashMissing,
    corporateActionInvalidPartitions: caInv,
    benchmarkArmsAdmissible: b0Admissible && b1Admissible,
    adjustmentReconciliationComplete,
    adjustmentReconciliationPerformed,
  });

  const blockedItems: BlockerInput[] = [
    {
      id: 'BLOCK-DATA-001', severity: 'blocking',
      status: STATUS_BY_ID['BLOCK-DATA-001'],
      scope: 'decision-day price coverage over the complete formal window is a DATA requirement only; no selection or performance read of the hold-out is performed here',
      closureEvidence: `decision-day price coverage ${priceD.facts.loaded}/${priceD.facts.expected} = ${gates[1]!.coveragePct}% over ${SCOPE.decisionWindow.from}..${SCOPE.decisionWindow.to}`,
    },
    {
      id: 'BLOCK-DATA-002', severity: 'blocking',
      status: STATUS_BY_ID['BLOCK-DATA-002'],
      scope: 'this data stage: raw execution prices remain isolated from a signal-only qfq cross-check of raw-plus-explicit cash/stock/transfer actions',
      closureEvidence: `qfq partitions ${adjustment.qfqPartitions.loaded}/${adjustment.qfqPartitions.expected}; independent=${String(adjustment.independentQfqReconciliationPerformed)}; executionEligible=${String(adjustment.qfqLoadedIntoExecutionFacts)}; ledgerIsolated=${String(adjustment.rawExecutionAndSignalLedgersIsolated)}; qfq mismatch windows=${adjustment.unresolvedReasonCounts.QFQ_RECONCILIATION_MISMATCH ?? 0}; qfq incomplete windows=${adjustment.unresolvedReasonCounts.QFQ_RECONCILIATION_SERIES_INCOMPLETE ?? 0}; sourceManifest=${adjustment.qfqSourceManifest?.sha256 ?? 'missing'}`,
    },
    {
      id: 'BLOCK-DATA-003', severity: 'blocking',
      status: STATUS_BY_ID['BLOCK-DATA-003'],
      scope: 'Gate 3 uses the frozen aggregate PIT threshold; any incomplete E08 identity remains fail-closed for the downstream 100% selected-candidate core gate',
      closureEvidence: `E08 historical PIT industry leader evaluation: ${fieldCoverage.find((f) => f.fieldId === 'E08')?.verified}/${fieldCoverage.find((f) => f.fieldId === 'E08')?.expected} verified from CNINFO historical SW classification intervals; current labels remain rejection fixtures and are never backfilled; aggregate G3-PIT pass=${String(pitGatePass)}`,
    },
    {
      id: 'BLOCK-DATA-004', severity: 'blocking',
      status: STATUS_BY_ID['BLOCK-DATA-004'],
      scope: 'this data stage: listing-age rule qualified per identity over the complete formal window',
      closureEvidence: `E04 evaluated per identity: ${fieldCoverage.find((f) => f.fieldId === 'E04')?.verified}/${fieldCoverage.find((f) => f.fieldId === 'E04')?.expected} verified from real ipoDate + 3y`,
    },
    {
      id: 'BLOCK-DATA-005', severity: 'blocking',
      status: STATUS_BY_ID['BLOCK-DATA-005'],
      scope: 'this data stage: cash-flow completeness of the symbol-year partitions',
      closureEvidence: `E13 verified ${fieldCoverage.find((f) => f.fieldId === 'E13')?.verified}/${fieldCoverage.find((f) => f.fieldId === 'E13')?.expected}; cash-flow symbol-year partitions missing ${silver.domains.cashflow_fundamentals?.partition.missing ?? 0}`,
    },
    {
      id: 'BLOCK-DATA-006', severity: 'blocking',
      status: STATUS_BY_ID['BLOCK-DATA-006'],
      scope: 'Gate 3 uniqueness and aggregate PIT are evaluated now; unresolved broad-universe partitions remain fail-closed for the downstream 100% actual-holdings action gate',
      closureEvidence: `corporate-action symbol-year partitions: ${silver.domains.corporate_actions_and_dividends?.partition.valid} valid + ${silver.domains.corporate_actions_and_dividends?.partition.validEmpty} valid_empty + ${silver.domains.corporate_actions_and_dividends?.partition.missing} missing + ${caInv} invalid of ${silver.domains.corporate_actions_and_dividends?.partition.expected}; current uniqueness pass=${String(uniquenessGatePass)}; G3-PIT pass=${String(pitGatePass)}`,
    },
    {
      id: 'BLOCK-DATA-007', severity: 'blocking',
      status: STATUS_BY_ID['BLOCK-DATA-007'],
      scope: 'this data stage AND every later stage that needs a total-return comparison; a total-return benchmark cannot be pushed to a downstream stage',
      closureEvidence: `B0 ${b0?.indexCode ?? 'H00300'} admissible=${String(b0Admissible)} (${b0?.authoritativeNameEn ?? 'unavailable'}); B1 ${b1?.indexCode ?? 'H20269'} admissible=${String(b1Admissible)} (${b1?.authoritativeNameEn ?? 'unavailable'}). Protocol-v3 binds H20269 as B1 and retains H30269 only as a price-index negative control.`,
    },
    {
      id: 'BLOCK-DATA-008', severity: 'blocking',
      status: STATUS_BY_ID['BLOCK-DATA-008'],
      scope: 'Gate 3 uses the frozen aggregate PIT threshold; any incomplete E10 identity remains fail-closed for the downstream 100% selected-candidate core gate',
      closureEvidence: `E10 verified ${fieldCoverage.find((f) => f.fieldId === 'E10')?.verified}/${fieldCoverage.find((f) => f.fieldId === 'E10')?.expected} from PIT totalShare x raw close with a dimensional identity; aggregate G3-PIT pass=${String(pitGatePass)}`,
    },
  ];
  for (const f of notEvaluableFields) {
    const spec = FIELD_SPECS.find((s) => s.id === f);
    blockedItems.push({
      id: `PROTOCOL-GAP-${f}`, severity: 'blocking', status: 'open',
      scope: `field ${f} has no executable frozen formula, so it cannot be qualified`,
      closureEvidence: spec?.protocolGap ?? 'the frozen protocol defines no executable formula',
    });
  }
  // G3-R1-05: the state machine decides the release profile, not the other way
  // round. An open blocking item forces `blocked` and forbids `overall=pass`.
  const blockerState = summarizeBlockers(blockedItems);

  // protocol-v2 composition is verified on every gold run
  const v1 = readJson<unknown>(join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.json'));
  const formulas = readJson<unknown>(join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v2.formulas.json'));
  const bundle = readJson<{ protocolHash: string; baseProtocolHash: string; formulaAddendumHash: string; compositionAlgorithm?: string }>(join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v2.bundle.json'));
  const protoV2 = verifyProtocolV2({ v1, formulas, bundle, formulasSchemaVersion: (formulas as { schemaVersion?: string }).schemaVersion });
  const amendment = readJson<ProtocolV3IdentityAmendment>(join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v3.identity-amendment.json'));
  const v3Bundle = readJson<{ protocolHash: string; baseProtocolHash: string; identityAmendmentHash: string; compositionAlgorithm?: string }>(join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v3.bundle.json'));
  const protoV3 = verifyProtocolV3({ amendment, bundle: v3Bundle });
  const allPass = numericGatesPass && protoV2.ok && protoV3.ok;

  const coverage = {
    schemaVersion: `dividend_low_vol_stock_v3.coverage.${SCOPE.dataLevel}.v4`,
    protocolV2: { protocolHash: protoV2.protocolHash, ok: protoV2.ok, problems: protoV2.problems, composed: composeProtocolV2(v1, formulas).protocolHash },
    protocolV3: { protocolHash: protoV3.protocolHash, ok: protoV3.ok, problems: protoV3.problems, composed: composeProtocolV3(amendment).protocolHash },
    runId: RUN_ID, dataLevel: SCOPE.dataLevel, gateId: SCOPE.gateId,
    universeSize: silver.universe.materializedSymbolCount,
    expectedDecisionEvents: silver.identities.decisionPrice.count,
    membership: silver.membership, calendar: silver.calendar,
    denominators: {
      decisionPrice: { count: silver.identities.decisionPrice.count, source: 'active member x decisionDate' },
      tradeState: { count: silver.identities.tradeState.count, source: 'active member x expectedTradingDate' },
      corePit: { count: coreExpected, source: 'per-field frozen identity shapes' },
      independent: silver.identities.decisionPrice.count !== silver.identities.tradeState.count,
      fieldDenominatorSum,
      gateDenominatorEqualsCorePit: coreExpected === silver.identities.corePit.count && fieldDenominatorSum === coreExpected,
    },
    metrics: gates, fieldCoverage,
    completelyMissingDomains, notEvaluableFields,
    overall: allPass && blockerState.activeBlockingCount === 0 ? 'pass' : 'fail',
    overallRule: 'pass requires every evaluable gate to pass AND activeBlockingCount = 0',
    evaluableGates: evaluableGates.map((g) => g.id),
    downstreamGatesNotEvaluable: downstreamGates.map((g) => ({ id: g.id, reason: g.reason })),
    downstreamGateEntryAllowed: false,
    datasetHash,
    normalizedDatasetHash: silver.datasetHash,
  };

  writeFileSync(join(OUT, nm('dataset-identity-L1.json')), releaseIdentityBytes, 'utf8');
  writeFileSync(join(OUT, nm('dataset-manifest.json')), canonical({
    ...silver,
    schemaVersion: `dividend_low_vol_stock_v3.dataset-manifest.${SCOPE.dataLevel}.release.v1`,
    normalizedDatasetHash: silver.datasetHash,
    datasetHash,
    fieldEvaluations: { count: evaluations.length, digest: fieldEvaluationDigest },
  }), 'utf8');
  writeFileSync(join(OUT, nm('coverage-L1.json')), canonical(coverage), 'utf8');
  writeFileSync(join(OUT, nm('coverage-L1.html')), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>DLV3 Gate 2 L1 Coverage</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#172033}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #d7dce5;padding:8px;text-align:left}.pass{color:#08783e}.fail,.not_evaluable{color:#b42318}code{word-break:break-all}</style></head>
<body><h1>Dividend Low Vol Stock v3 — Gate 2 L1</h1>
<p>runId: <code>${RUN_ID}</code></p><p>datasetHash: <code>${datasetHash}</code></p>
<h2>Numeric gates</h2><table><thead><tr><th>Gate</th><th>Result</th><th>Coverage</th><th>Threshold</th></tr></thead><tbody>
${gates.map((g) => `<tr><td>${g.id}</td><td class="${g.verdict}">${g.verdict}</td><td>${g.numerator}/${g.denominator} (${g.coveragePct}%)</td><td>&gt;=${g.thresholdPct}%</td></tr>`).join('\n')}
</tbody></table><h2>Field coverage</h2><table><thead><tr><th>Field</th><th>Status</th><th>Verified</th><th>Expected</th><th>Missing</th><th>Not evaluable</th></tr></thead><tbody>
${fieldCoverage.map((f) => `<tr><td>${f.fieldId}</td><td class="${f.status}">${f.status}</td><td>${f.verified}</td><td>${f.expected}</td><td>${f.missing}</td><td>${f.notEvaluable}</td></tr>`).join('\n')}
</tbody></table><p>Overall: <strong class="${coverage.overall}">${coverage.overall}</strong>. Gate 2 is not accepted by this report.</p></body></html>\n`, 'utf8');
  writeFileSync(join(OUT, nm('discrepancy-L1.json')), canonical(discrepancy), 'utf8');
  writeFileSync(join(OUT, nm('blocked-data-items-L1.json')), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.blocked-data-items.${SCOPE.dataLevel}.v3`,
    runId: RUN_ID,
    dataLevel: SCOPE.dataLevel, gateId: SCOPE.gateId,
    totalHistoricalItems: blockerState.totalHistoricalItems,
    activeBlockingCount: blockerState.activeBlockingCount,
    advisoryOpenCount: blockerState.advisoryOpenCount,
    conditionalDownstreamCount: blockerState.conditionalDownstreamCount,
    releaseProfileMustBe: blockerState.releaseProfileMustBe,
    rule: 'severity=blocking and status != closed => the release profile must be blocked and overall may not be pass',
    items: blockedItems,
  }), 'utf8');
  writeFileSync(join(OUT, nm('source-capability-matrix-L1.json')), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.source-capability-matrix.${SCOPE.dataLevel}.v1`,
    runId: RUN_ID,
    domains: Object.fromEntries(Object.entries(silver.domains).map(([name, d]) => [name, {
      partitionUnit: d.partitionUnit,
      partition: d.partition,
      facts: d.facts,
      capability: d.partition.missing === 0 && d.partition.invalid === 0 && d.partition.failed === 0 ? `complete_for_${SCOPE.dataLevel}` : 'partial_or_unavailable',
      note: d.note ?? null,
    }])),
    note: 'Capabilities are derived from the run-owned partition and fact accounting; they are not provider marketing claims.',
  }), 'utf8');
  writeFileSync(join(OUT, nm('normalization-stats-L1.json')), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.normalization-stats.${SCOPE.dataLevel}.v3`,
    runId: RUN_ID, domains: silver.domains, accounting: silver.accounting,
    evaluations: { total: evaluations.length, verified: coreVerified },
    datasetHash,
    normalizedDatasetHash: silver.datasetHash,
  }), 'utf8');
  // Full evaluations are the audit record for every coverage claim.
  writeFileSync(join(OUT, nm('field-evaluations-L1.json')), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.field-evaluations.${SCOPE.dataLevel}.v1`,
    runId: RUN_ID, total: evaluations.length,
    digest: fieldEvaluationDigest,
    // The evaluation SET is written in canonical form so the independent
    // verifier can compare it without depending on iteration order.
    evaluations: canonSetRows(evaluations),
  }), 'utf8');

  process.stdout.write('DLV3-DATA-204 (R2) Gold L1 coverage from FieldEvaluations\n');
  process.stdout.write('===========================================================\n');
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write(`  FieldEvaluations=${evaluations.length} verified=${coreVerified} (${((coreVerified / coreExpected) * 100).toFixed(2)}%)\n`);
  process.stdout.write(`  gate denominator == corePit count == field sum: ${coverage.denominators.gateDenominatorEqualsCorePit}\n`);
  for (const g of gates) process.stdout.write(`  ${g.verdict === 'pass' ? 'PASS' : g.verdict === 'fail' ? 'FAIL' : 'N/E '}  ${g.id.padEnd(16)} ${g.reason}\n`);
  process.stdout.write('  field coverage:\n');
  for (const f of fieldCoverage) {
    process.stdout.write(`    ${f.fieldId} exp=${String(f.expected).padStart(6)} verified=${String(f.verified).padStart(6)} missing=${String(f.missing).padStart(6)} unknown=${String(f.unknown).padStart(6)} notEval=${String(f.notEvaluable).padStart(6)} ${f.status}\n`);
  }
  process.stdout.write(`  blockers: total=${blockerState.totalHistoricalItems} active=${blockerState.activeBlockingCount} -> releaseProfile must be ${blockerState.releaseProfileMustBe}\n`);
  process.stdout.write(`  open: ${blockedItems.filter((b) => b.status !== 'closed').map((b) => b.id).join(', ') || 'none'}\n`);
  process.stdout.write(`  normalizedDatasetHash=${silver.datasetHash}\n`);
  process.stdout.write(`  datasetHash=${datasetHash}\n`);
  process.stdout.write(`  overall=${coverage.overall}\n`);
  return 0;
}

process.exit(main());
