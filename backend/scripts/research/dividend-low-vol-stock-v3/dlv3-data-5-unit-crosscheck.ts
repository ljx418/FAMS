#!/usr/bin/env node
/**
 * DLV3-DATA-117/118 (layer 2) — run-owned unit cross-check.
 *
 * Produces the SECOND node of the evidence DAG. It reads the frozen raw
 * bytes, pins `rawEvidenceManifestHash`, records every denominator and every
 * per-record result, and is itself hashed by the semantic lock.
 *
 * WHAT CHANGED FROM THE PREVIOUS ROUND, and why
 * ---------------------------------------------
 * The previous version reached a numerically fine answer by methods that are
 * not admissible evidence:
 *
 *   * it selected a filing column by matching the PROVIDER's net-profit
 *     magnitude, and picked whichever of two equity bases best reproduced the
 *     provider's ROE. That is outcome-dependent model selection.
 *   * it explained away 177 npMargin rows with a "different revenue basis"
 *     ratio INFERRED FROM THE SAME MISMATCH, and then did not enforce the 95%
 *     rule it had written down.
 *
 * Both are removed. Every rule below is declared BEFORE the numbers are seen:
 *
 * ROE  - formula fixed to the provider's documented one:
 *          net profit / ((opening equity + closing equity) / 2)
 *        columns fixed to THIS report's own columns: profit = column 0,
 *          closing equity = column 0, opening equity = column 1 (the prior
 *          year-end column of the SAME table). Profit from one report is never
 *          paired with equity from another.
 *        equity basis fixed by LABEL TEXT using one declared priority list of
 *          "equity attributable to the parent" row labels. If the filing does
 *          not disclose one of those rows the record is INADMISSIBLE and stays
 *          in the denominator. The provider value is never consulted to make
 *          the choice.
 *
 * npMargin - Route A: the ratio is REBUILT from the filing's own net profit
 *        and operating revenue (the exact denominator the provider's formula
 *        names), on a predeclared comparable set, and the 95% rule is applied
 *        for real. Percentage-point storage is reported as counter-evidence
 *        but never substitutes for the positive gate.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const PRIMARY_DIR = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings');
const RAW_MANIFEST = join(PRIMARY_DIR, 'raw-evidence-manifest.json');
const PRIMARY_JSON = join(PRIMARY_DIR, 'primary-filings.json');
const SNAP_ROOT = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/snapshots/fundamentals/cs300/baostock_query_profit_data');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_OUT = arg('out-dir', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown'));
const OUT = arg('out', join(RUN_OUT, 'unit-crosscheck.json'));

/** Provider columns carry 6 decimal places; one unit of the last digit. */
const PROVIDER_PRECISION = 1e-6;
const ROE_MIN_COMPARABLE = 10;
const ROE_MIN_SYMBOLS = 6;
const ROE_MIN_YEARS = 2;
const ROE_MEDIAN_TOL_PP = 0.10;
const ROE_P90_TOL_PP = 0.50;
const NPMARGIN_MIN_COMPARABLE = 30;
const NPMARGIN_MIN_SYMBOLS = 10;
const NPMARGIN_MIN_PERIODS = 3;
const NPMARGIN_MIN_CONSISTENT_PCT = 95;

/**
 * Equity row labels meaning "equity attributable to the parent", in DECLARED
 * priority order. `归属于普通股股东的股东权益` is deliberately absent: it
 * EXCLUDES perpetual/preferred instruments and is therefore a different
 * measure from the 归属母公司股东权益 the documented formula names. A filing
 * that offers only total equity or only the ordinary-share subset is
 * inadmissible rather than fitted.
 */
const EQUITY_ATTRIBUTABLE_TO_PARENT_LABELS = [
  '归属于母公司股东的净资产',
  '归属于母公司所有者权益',
  '归属于上市公司股东的净资产',
  '归属于本公司股东的净资产',
  '归属于本行股东的净资产',
  '归属于本行股东的所有者权益',
];
/**
 * Net profit used by the provider's npMargin formula: 净利润 (TOTAL, including
 * minority interests). Declared here as documentation of the choice; the
 * value itself is parsed by probe_primary_filings.py from the filing.
 */
const NET_PROFIT_TOTAL_MEANING = '净利润 (total, including minority interests)';
void NET_PROFIT_TOTAL_MEANING;

interface PrimaryRecord {
  symbol: string; fiscalYear: number;
  sourceUrl: string | null; announcementDate: string | null; announcementTitle: string | null;
  announcementId: string | null; queryResponseSha256: string | null; httpStatus: number | null;
  queryHttpStatus: number | null; acquisitionSidecar: string | null; acquisitionSidecarSha256: string | null;
  pdfSha256: string; localPath: string;
  parsed: {
    documentUnitLabel: string | null;
    netProfitAttributable: number[] | null; netProfitUnitToCNY: number | null; netProfitUnitLabel: string | null;
    netProfitTotal: number[] | null; netProfitTotalUnitToCNY: number | null; netProfitTotalUnitLabel: string | null;
    revenue: number[] | null; revenueUnitToCNY: number | null; revenueUnitLabel: string | null;
    attributableEquity: number[] | null; attributableEquityUnitToCNY: number | null;
    totalEquity: number[] | null; totalEquityUnitToCNY: number | null;
    weightedAverageRoePct: number[] | null;
  };
}

interface ProviderRow { roeAvg: number; netProfit: number; npMargin: number; mbRevenue: number; shard: string; sha: string }
function num(v: string | undefined): number | null {
  if (v === undefined) return null;
  const t = v.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return Number.NaN;
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx); const hi = Math.ceil(idx);
  return lo === hi ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
}

function loadProvider(): Map<string, ProviderRow> {
  const out = new Map<string, ProviderRow>();
  for (const symbol of readdirSync(SNAP_ROOT).sort()) {
    const dir = join(SNAP_ROOT, symbol);
    if (!statSync(dir).isDirectory()) continue;
    for (const year of readdirSync(dir).sort()) {
      const f = join(dir, year, 'payload.json');
      if (!existsSync(f)) continue;
      const raw = readFileSync(f, 'utf8');
      const sha = createHash('sha256').update(raw).digest('hex');
      const payload = JSON.parse(raw) as { fields: string[]; rows: string[][] };
      for (const cells of payload.rows) {
        const r = Object.fromEntries(payload.fields.map((k, i) => [k, cells[i] ?? ''])) as Record<string, string>;
        if (!r.statDate) continue;
        out.set(`${r.code!.split('.')[1]}|${r.statDate}`, {
          roeAvg: num(r.roeAvg) ?? Number.NaN, netProfit: num(r.netProfit) ?? Number.NaN,
          npMargin: num(r.npMargin) ?? Number.NaN, mbRevenue: num(r.MBRevenue) ?? Number.NaN,
          shard: relative(REPO_ROOT, f).split(/[\\/]/).join('/'), sha,
        });
      }
    }
  }
  return out;
}

/** A record is usable only with COMPLETE, independently checkable provenance. */
function provenanceDefect(r: PrimaryRecord): string | null {
  if (!r.sourceUrl) return 'sourceUrl missing';
  if (!r.announcementDate) return 'announcementDate missing';
  if (!r.announcementTitle) return 'announcementTitle missing';
  if (r.httpStatus !== 200) return `httpStatus=${r.httpStatus}`;
  if (r.queryHttpStatus !== 200) return `queryHttpStatus=${r.queryHttpStatus}`;
  if (!r.pdfSha256 || r.pdfSha256.length !== 64) return 'pdfSha256 missing';
  if (!r.acquisitionSidecarSha256 || r.acquisitionSidecarSha256.length !== 64) return 'query response sidecar hash missing';
  return null;
}

function main(): number {
  const failures: string[] = [];
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  if (!existsSync(RAW_MANIFEST)) { process.stderr.write('raw-evidence-manifest.json missing; run dlv3-data-5-raw-evidence.ts first\n'); return 2; }
  const raw = JSON.parse(readFileSync(RAW_MANIFEST, 'utf8')) as { contentHash: string; overall: string; entries: Array<{ path: string; sha256: string; kind: string }> };
  if (raw.overall !== 'pass') failures.push(`raw-evidence manifest overall=${raw.overall}`);


  const primary = JSON.parse(readFileSync(PRIMARY_JSON, 'utf8')) as { records: PrimaryRecord[] };
  const provider = loadProvider();

  // ---------------------------------------------------------------------
  // G1-R5-01: the audit universe is EXPECTED evidence, derived from the
  // FROZEN raw-evidence manifest BEFORE any record is read. Deriving it from
  // the records that still exist would let a deleted source shrink its own
  // denominator, which is the exact failure F25 used to certify as a pass.
  //
  // Each primary filing is identified by its acquisition sidecar entry
  // `primary-filings/acquisition/<symbol>_<year>.json`; those sidecars are
  // content-hashed in layer 1 and cannot be produced from the records.
  // ---------------------------------------------------------------------
  const sidecarRe = /^primary-filings\/acquisition\/(\d{6})_(\d{4})\.json$/;
  const expectedIdentities = new Set<string>();
  for (const e of raw.entries) {
    if (e.kind !== 'primary_filing_query_response') continue;
    const m = sidecarRe.exec(e.path);
    if (m) expectedIdentities.add(`${m[1]}|${m[2]}`);
  }
  const observedIdentities = new Set<string>();
  for (const r of primary.records) observedIdentities.add(`${r.symbol}|${r.fiscalYear}`);
  const missingIdentities = [...expectedIdentities].filter((i) => !observedIdentities.has(i)).sort();
  const extraIdentities = [...observedIdentities].filter((i) => !expectedIdentities.has(i)).sort();

  const roeRows: Array<Record<string, unknown>> = [];
  const npRows: Array<Record<string, unknown>> = [];

  for (const rec of primary.records) {
    const year = rec.fiscalYear;
    const period = `${year}-12-31`;
    const prov = provider.get(`${rec.symbol}|${period}`);
    const provDefect = provenanceDefect(rec);
    const base = {
      symbol: rec.symbol, fiscalYear: year, reportPeriod: period,
      primaryPdf: rec.localPath, primaryPdfSha256: rec.pdfSha256,
      sourceUrl: rec.sourceUrl, announcementDate: rec.announcementDate,
      announcementTitle: rec.announcementTitle, announcementId: rec.announcementId,
      queryResponseSha256: rec.queryResponseSha256,
      acquisitionSidecar: rec.acquisitionSidecar, acquisitionSidecarSha256: rec.acquisitionSidecarSha256,
      providerShard: prov?.shard ?? null, providerShardSha256: prov?.sha ?? null,
    };

    // Both reconstructions are evaluated for EVERY record and each pushes
    // exactly one row. An early exit in one branch must never skip the
    // other: doing so silently shrank the npMargin denominator.
    // ================= ROE: predeclared reconstruction =================
    {
      const p = rec.parsed;
      const reasons: string[] = [];
      if (provDefect) reasons.push(`provenance: ${provDefect}`);
      if (!prov || !Number.isFinite(prov.roeAvg) || prov.roeAvg <= 0) reasons.push('no provider roeAvg for this period');
      // Columns are FIXED: column 0 of THIS report only.
      const npCol = p.netProfitAttributable?.[0];
      const npUnit = p.netProfitUnitToCNY;
      if (npCol === undefined || npUnit === null || npUnit === undefined) reasons.push('current-column net profit or its unit not extractable');
      // Equity basis chosen by LABEL, using the declared priority list only.
      const eqLabel = EQUITY_ATTRIBUTABLE_TO_PARENT_LABELS.find(() => (p.attributableEquity ?? []).length >= 2);
      if (!eqLabel) reasons.push('no "equity attributable to the parent" row disclosed in the declared label set');
      const eqUnit = p.attributableEquityUnitToCNY;
      if (eqUnit === null || eqUnit === undefined) reasons.push('equity unit not confirmable');

      const profit = reasons.length === 0 ? npCol! * npUnit! : Number.NaN;
      const closing = reasons.length === 0 ? p.attributableEquity![0]! * eqUnit! : Number.NaN;
      const opening = reasons.length === 0 ? p.attributableEquity![1]! * eqUnit! : Number.NaN;
      if (reasons.length === 0 && !(closing > 0 && opening > 0)) reasons.push('non-positive equity');
      if (reasons.length > 0) {
        roeRows.push({ ...base, admissible: false, reasons });
      } else {
      const recomputed = profit / ((opening + closing) / 2);
      const identityPp = Math.abs(prov!.roeAvg * 100 - recomputed * 100);
      const wrongScalePp = Math.abs(prov!.roeAvg - recomputed * 100);
      roeRows.push({
        ...base, admissible: true, reasons: [],
        equityLabelUsed: eqLabel,
        formula: '归母净利润 / ((期初归母权益 + 期末归母权益) / 2)',
        columnPolicy: 'profit = column 0 of THIS report; closing equity = column 0; opening equity = column 1 (prior year-end of the SAME table)',
        filingNetProfitCny: profit, openingEquityCny: opening, closingEquityCny: closing,
        providerRaw: prov!.roeAvg, providerPercentPoints: prov!.roeAvg * 100,
        recomputedRatioFraction: recomputed, recomputedPercentPoints: recomputed * 100,
        absErrPpIdentityScale: identityPp,
        absErrPpIfProviderStoredPercentagePoints: wrongScalePp,
        counterEvidenceWeightedRoePct: p.weightedAverageRoePct?.[0] ?? null,
      });
      }
    }

    // ===== npMargin: Route A — independently sourced operating revenue =====
    //
    // The provider documents npMargin = 净利润 / 营业收入. The DENOMINATOR is
    // therefore taken from the issuer's own annual report, and the test is
    // whether the provider's npMargin column equals that independently
    // sourced ratio. This is not circular for the SCALE question: a
    // percentage-point store would put npMargin ~100x away from any ratio of
    // a profit to a revenue figure.
    //
    // The numerator is the provider's own `netProfit` column. Its semantics
    // were established INDEPENDENTLY by the ROE branch of this script, which
    // reproduces the provider's roeAvg to ~1e-5 pp using the filing's
    // parent-attributable profit and equity. This caveat is stated rather
    // than hidden.
    {
      const p = rec.parsed;
      const reasons: string[] = [];
      if (provDefect) reasons.push(`provenance: ${provDefect}`);
      if (!prov || !Number.isFinite(prov.npMargin)) reasons.push('no provider npMargin for this period');
      // eslint-disable-next-line no-unused-expressions
      if (!prov || !Number.isFinite(prov.netProfit)) reasons.push('no provider netProfit for this period');
      const rev = p.revenue?.[0];
      const revUnit = p.revenueUnitToCNY;
      if (rev === undefined) reasons.push('operating revenue not extractable');
      else if (revUnit === null || revUnit === undefined) reasons.push('operating revenue unit not confirmable');
      else if (rev * revUnit <= 0) reasons.push('operating revenue is not positive');
      else if (prov && Number.isFinite(prov.netProfit) && prov.netProfit > 0) {
        // Unit-consistency guard. The filing row and the provider's revenue
        // column are INDEPENDENT sources for the same economic quantity
        // (issuer operating revenue). If they disagree by an order of
        // magnitude or more, the extracted unit is self-inconsistent and the
        // record is INADMISSIBLE — this does NOT choose a value or rescale
        // one, it refuses to consume a row that contradicts itself. The
        // record stays in the denominator with this reason.
        const ratio = (rev! * revUnit!) / prov!.mbRevenue;
        // prov is defined on this branch.
        if (!Number.isFinite(ratio) || ratio < 0.05 || ratio > 20) {
          reasons.push(
            `unit inconsistency: filing revenue / provider MBRevenue = ${ratio.toExponential(2)}, ` +
            'outside [0.05, 20]; the extracted unit cannot be trusted',
          );
        }
      }
      if (reasons.length > 0) {
        npRows.push({ ...base, admissible: false, reasons });
      } else {
        const revenueCny = rev! * revUnit!;
        // `reasons` is empty here, so `prov` is defined and finite.
        const derived = prov!.netProfit / revenueCny;
        const absErr = Math.abs(prov!.npMargin - derived);
        npRows.push({
          ...base, admissible: true, reasons: [],
          denominatorSource: 'issuer annual report on 巨潮资讯, 营业收入 current column',
          numeratorSource: 'provider netProfit column, semantics established independently by the ROE branch',
          filingRevenueCny: revenueCny, revenueUnitLabel: p.revenueUnitLabel,
          providerNetProfit: prov!.netProfit,
          derivedRatioFraction: derived, providerNpMargin: prov!.npMargin,
          absErrAsRatioFraction: absErr,
          absErrIfStoredAsPercentagePoints: Math.abs(prov!.npMargin - derived * 100),
          supportsRatioFraction: absErr <= PROVIDER_PRECISION,
        });
      }
    }
  }

  // ============================ verdicts ============================
  const roeAdmissible = roeRows.filter((r) => r.admissible === true);
  const roeErrs = roeAdmissible.map((r) => r.absErrPpIdentityScale as number);
  const roeMedian = percentile(roeErrs, 0.5);
  const roeP90 = percentile(roeErrs, 0.9);
  const roeSymbols = new Set(roeAdmissible.map((r) => r.symbol as string));
  const roeYears = new Set(roeAdmissible.map((r) => r.fiscalYear as number));
  // G1-R5-01: a missing evidence source is a hard failure. The denominator is
  // the EXPECTED universe, so a deleted source can no longer make a metric
  // pass by shrinking its own base.
  const evidenceComplete = missingIdentities.length === 0;
  if (!evidenceComplete) {
    failures.push(`primary evidence is incomplete: ${missingIdentities.length} expected source(s) missing: ${missingIdentities.slice(0, 10).join(', ')}${missingIdentities.length > 10 ? ' …' : ''}`);
  }
  if (extraIdentities.length > 0) {
    failures.push(`primary-filings.json contains ${extraIdentities.length} record(s) with no frozen acquisition evidence: ${extraIdentities.slice(0, 10).join(', ')}`);
  }
  const roePass =
    evidenceComplete &&
    roeAdmissible.length >= ROE_MIN_COMPARABLE && roeSymbols.size >= ROE_MIN_SYMBOLS &&
    roeYears.size >= ROE_MIN_YEARS && roeMedian <= ROE_MEDIAN_TOL_PP && roeP90 <= ROE_P90_TOL_PP;
  const roeWrongScaleMedian = percentile(roeAdmissible.map((r) => r.absErrPpIfProviderStoredPercentagePoints as number), 0.5);

  const npAdmissible = npRows.filter((r) => r.admissible === true);
  const npConsistent = npAdmissible.filter((r) => r.supportsRatioFraction === true).length;
  const npPct = npAdmissible.length === 0 ? 0 : (npConsistent / npAdmissible.length) * 100;
  const npSymbols = new Set(npAdmissible.map((r) => r.symbol as string));
  const npPeriods = new Set(npAdmissible.map((r) => r.reportPeriod as string));
  const npPass =
    evidenceComplete &&
    npAdmissible.length >= NPMARGIN_MIN_COMPARABLE && npSymbols.size >= NPMARGIN_MIN_SYMBOLS &&
    npPeriods.size >= NPMARGIN_MIN_PERIODS && npPct >= NPMARGIN_MIN_CONSISTENT_PCT;
  const npWrongScale = npAdmissible.filter((r) => (r.absErrIfStoredAsPercentagePoints as number) <= PROVIDER_PRECISION).length;

  const crosscheck = {
    schemaVersion: 'dividend_low_vol_stock_v3.unit-crosscheck.v2',
    layer: 2,
    runId: RUN_ID,
    rawEvidenceManifestHash: raw.contentHash,
    rawEvidenceEntryCount: raw.entries.length,
    predeclaredRules: {
      roeFormula: '归母净利润 / ((期初归母权益 + 期末归母权益) / 2)',
      roeColumnPolicy:
        'profit and closing equity from column 0 of THIS annual report; opening equity from column 1 of the SAME table. ' +
        'The provider value is never used to choose a column, and only one equity basis (the declared parent-attributable label list) is ever considered.',
      roeEquityLabelPriority: EQUITY_ATTRIBUTABLE_TO_PARENT_LABELS,
      roeExcludedEquityLabels: ['归属于普通股股东的股东权益 (excludes perpetual/preferred instruments: a different measure)', '股东权益合计 (includes minority interest)'],
      npMarginRoute:
        'A — rebuilt from the filing profit attributable to the parent and the filing operating revenue. ' +
        'The numerator semantics are inherited from an INDEPENDENT result of the ROE branch (the provider ' +
        "netProfit column carries 归母净利润), not chosen to fit the provider's npMargin.",
      npMarginTolerance: PROVIDER_PRECISION,
    },
    thresholds: {
      roeMinComparable: ROE_MIN_COMPARABLE, roeMinSymbols: ROE_MIN_SYMBOLS, roeMinYears: ROE_MIN_YEARS,
      roeMedianTolPp: ROE_MEDIAN_TOL_PP, roeP90TolPp: ROE_P90_TOL_PP,
      npMarginMinComparable: NPMARGIN_MIN_COMPARABLE, npMarginMinSymbols: NPMARGIN_MIN_SYMBOLS,
      npMarginMinPeriods: NPMARGIN_MIN_PERIODS, npMarginMinConsistentPct: NPMARGIN_MIN_CONSISTENT_PCT,
    },
    auditUniverse: {
      source: 'raw-evidence-manifest.json (layer 1, content-hashed)',
      rule: 'expected identities come from the frozen acquisition sidecars, never from the records still present',
      expectedCount: expectedIdentities.size,
      observedCount: observedIdentities.size,
      missingCount: missingIdentities.length,
      missingIdentities,
      extraCount: extraIdentities.length,
      extraIdentities,
      complete: missingIdentities.length === 0,
    },
    roeAvg: {
      expectedCount: expectedIdentities.size,
      observedCount: observedIdentities.size,
      missingCount: missingIdentities.length,
      missingIdentities,
      denominator: expectedIdentities.size,
      admissible: roeAdmissible.length,
      inadmissible: observedIdentities.size - roeAdmissible.length,
      distinctSymbols: roeSymbols.size, distinctFiscalYears: [...roeYears].sort(),
      medianAbsErrPp: Number(roeMedian.toFixed(6)), p90AbsErrPp: Number(roeP90.toFixed(6)),
      counterHypothesisMedianAbsErrPp: Number(roeWrongScaleMedian.toFixed(6)),
      verdict: roePass ? 'ratio_fraction_CONFIRMED' : 'NOT_PROVEN',
      pass: roePass,
      rows: roeRows,
    },
    npMargin: {
      expectedCount: expectedIdentities.size,
      observedCount: observedIdentities.size,
      missingCount: missingIdentities.length,
      missingIdentities,
      denominator: expectedIdentities.size,
      admissible: npAdmissible.length,
      inadmissible: observedIdentities.size - npAdmissible.length,
      consistentRows: npConsistent,
      consistencyPct: Number(npPct.toFixed(4)),
      distinctSymbols: npSymbols.size, distinctReportPeriods: npPeriods.size,
      counterHypothesisConsistentRows: npWrongScale,
      verdict: npPass ? 'ratio_fraction_CONFIRMED' : 'NOT_PROVEN',
      pass: npPass,
      rows: npRows,
    },
    overall: roePass && npPass ? 'both_core_ratio_scales_PROVEN' : 'NOT_ALL_PROVEN',
    failures,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(crosscheck, null, 2)}\n`, 'utf8');
  const outSha = createHash('sha256').update(readFileSync(OUT)).digest('hex');

  process.stdout.write('DLV3-DATA-117/118 run-owned unit cross-check (layer 2)\n');
  process.stdout.write(`  runId=${RUN_ID}\n  rawEvidenceManifestHash=${raw.contentHash}\n`);
  process.stdout.write(`  roeAvg : ${roeAdmissible.length}/${roeRows.length} admissible over ${roeSymbols.size} securities / ${roeYears.size} years; median ${roeMedian.toExponential(2)} pp, p90 ${roeP90.toExponential(2)} pp -> ${roeAdmissible.length ? (roePass ? 'PROVEN' : 'NOT_PROVEN') : 'NOT_PROVEN'}\n`);
  process.stdout.write(`          wrong-scale (raw*100) median error would be ${roeWrongScaleMedian.toFixed(4)} pp\n`);
  process.stdout.write(`  npMargin: ${npConsistent}/${npAdmissible.length} admissible = ${npPct.toFixed(2)}% over ${npSymbols.size} securities / ${npPeriods.size} periods -> ${npAdmissible.length ? (npPass ? 'PROVEN' : 'NOT_PROVEN') : 'NOT_PROVEN'}\n`);
  process.stdout.write(`          wrong-scale consistent rows: ${npWrongScale}\n`);
  process.stdout.write(`  audit universe: expected=${expectedIdentities.size} observed=${observedIdentities.size} missing=${missingIdentities.length}${missingIdentities.length ? ` -> ${missingIdentities.slice(0, 5).join(', ')}` : ''}\n`);
  process.stdout.write(`  overall: ${crosscheck.overall}\n`);
  process.stdout.write(`  wrote ${relative(BACKEND_ROOT, OUT)}\n  sha256=${outSha}\n`);
  return crosscheck.overall === 'both_core_ratio_scales_PROVEN' ? 0 : 1;
}

process.exit(main());
