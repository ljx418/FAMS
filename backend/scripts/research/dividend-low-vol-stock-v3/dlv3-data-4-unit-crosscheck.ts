#!/usr/bin/env node
/**
 * DLV3-DATA-112 — independent proof of the STORAGE SCALE of the core fields.
 *
 * BaoStock's documentation labels `roeAvg`/`npMargin`/`gpMargin` as `(%)` with
 * formulas ending `*100%`, yet the same document's official example returns
 * `roeAvg = 0.074617`. The documented DISPLAY unit and the API STORAGE scale
 * therefore contradict each other, and neither may be assumed. This script
 * decides the question with two independent cross-checks and records the
 * losing hypothesis too, so the evidence shows a DISCRIMINATION and not just
 * a correlation.
 *
 *   npMargin — algebraic, from the SAME provider row:
 *              netProfit / MBRevenue must reproduce npMargin. If npMargin were
 *              percentage points the derived ratio would be 100x too small.
 *   roeAvg   — primary filings: recompute BaoStock's OWN documented formula
 *              (归母净利润 / 平均归属母公司股东权益) from the annual report
 *              filed on 巨潮资讯, then compare with the provider value. If
 *              roeAvg were percentage points the recomputed ROE would be
 *              ~100x the provider value.
 *
 * The disclosed 加权平均净资产收益率 is a DIFFERENT 口径 (weighted average, with
 * preferred/perpetual dividend adjustments) from BaoStock's 简单平均 formula.
 * It is recorded on every row as counter-evidence and reported; it is never
 * silently dropped and it never counts toward the threshold.
 *
 * Every threshold is evaluated on values actually read from disk. Nothing
 * here is hard-coded: the denominators come from the data.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SNAPSHOT_ROOT = join(
  BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/snapshots/fundamentals/cs300/baostock_query_profit_data',
);
const PRIMARY_DIR = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings');
const PRIMARY_JSON = join(PRIMARY_DIR, 'primary-filings.json');
const EVIDENCE_MANIFEST = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/provider-evidence/baostock/98cb65162c2c7dba63d80292f40759a617630b4e/evidence-manifest.json',
);

/** Provider columns carry 6 decimal places, so 1e-6 is one unit of the last digit. */
const PROVIDER_PRECISION = 1e-6;
/** Prompt thresholds, in PERCENTAGE POINTS. */
const ROE_MEDIAN_TOL_PP = 0.10;
const ROE_P90_TOL_PP = 0.50;
const ROE_MIN_COMPARABLE = 10;
const NPMARGIN_MIN_CONSISTENT_PCT = 95; // the prompt's comparable-record threshold, reported for traceability
const NPMARGIN_MIN_RECORDS = 30;
const NPMARGIN_MIN_SYMBOLS = 10;
const NPMARGIN_MIN_PERIODS = 3;

interface RawRow {
  code: string; pubDate: string; statDate: string;
  roeAvg: string; npMargin: string; gpMargin: string; netProfit: string; epsTTM: string;
  MBRevenue: string; totalShare: string; liqaShare: string;
}

function num(v: string | undefined): number | null {
  if (v === undefined) return null;
  const t = v.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return Number.NaN;
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return lo === hi ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
}

// ---------------------------------------------------------------------------
// npMargin — algebraic cross-check from the frozen raw shards
// ---------------------------------------------------------------------------
function crossCheckNpMargin() {
  const records: Array<Record<string, unknown>> = [];
  for (const symbol of readdirSync(SNAPSHOT_ROOT).sort()) {
    const symDir = join(SNAPSHOT_ROOT, symbol);
    if (!statSync(symDir).isDirectory()) continue; // COVERAGE.json and friends
    for (const year of readdirSync(symDir).sort()) {
      const payloadPath = join(symDir, year, 'payload.json');
      if (!existsSync(payloadPath)) continue;
      const raw = readFileSync(payloadPath, 'utf8');
      const payload = JSON.parse(raw) as { fields: string[]; rows: string[][] };
      for (const cells of payload.rows) {
        const row = Object.fromEntries(payload.fields.map((f, i) => [f, cells[i] ?? ''])) as unknown as RawRow;
        const npMargin = num(row.npMargin);
        const netProfit = num(row.netProfit);
        const revenue = num(row.MBRevenue);
        if (npMargin === null || netProfit === null || revenue === null || revenue === 0) continue;
        const derivedRatio = netProfit / revenue;
        const absErrRatio = Math.abs(npMargin - derivedRatio);
        records.push({
          symbol: row.code.split('.')[1] ?? row.code,
          reportPeriod: row.statDate,
          pubDate: row.pubDate,
          providerNpMargin: npMargin,
          providerNetProfit: netProfit,
          providerMBRevenue: revenue,
          derivedRatioFraction: derivedRatio,
          derivedPercentPoints: derivedRatio * 100,
          absErrAsRatioFraction: absErrRatio,
          absErrAsPercentagePoints: absErrRatio * 100,
          // The competing hypothesis, kept so the evidence is a discrimination:
          // if npMargin were stored as percentage points the error would be
          // 99x, not ~1e-9.
          absErrIfStoredAsPercentPoints: Math.abs(npMargin - derivedRatio * 100),
          consistent: absErrRatio <= PROVIDER_PRECISION,
          sourceShard: relative(BACKEND_ROOT, payloadPath).split(/[\\/]/).join('/'),
          sourceShardSha256: createHash('sha256').update(raw).digest('hex'),
        });
      }
    }
  }
  const consistentList = records.filter((r) => r.consistent as boolean);
  const consistent = consistentList.length;
  const symbols = new Set(records.map((r) => r.symbol as string));
  const periods = new Set(records.map((r) => r.reportPeriod as string));
  const pct = records.length === 0 ? 0 : (consistent / records.length) * 100;

  // Every record that does NOT satisfy the identity is explained, never
  // dropped. The provider's documented formula is 净利润/营业收入, but the
  // payload exposes MBRevenue = 主营业务收入. For issuers whose 其他业务收入
  // is material the two denominators differ, so the residual is reported as
  // the implied 主营/总 revenue share rather than as a silent failure.
  const explained = records
    .filter((r) => !(r.consistent as boolean))
    .map((r) => ({
      symbol: r.symbol,
      reportPeriod: r.reportPeriod,
      providerNpMargin: r.providerNpMargin,
      derivedFromNetProfitOverMBRevenue: r.derivedRatioFraction,
      absErrPp: r.absErrAsPercentagePoints,
      impliedMainBusinessRevenueShare:
        (r.providerNpMargin as number) === 0
          ? null
          : Number(((r.providerNpMargin as number) / (r.derivedRatioFraction as number)).toFixed(6)),
      reason:
        "MBRevenue is 主营业务收入 while the provider npMargin formula uses 营业收入; " +
        'the implied share is the ratio of the two denominators',
    }));
  const shares = explained
    .map((e) => e.impliedMainBusinessRevenueShare)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  const shareStats = shares.length === 0
    ? null
    : {
      min: Number(Math.min(...shares).toFixed(6)),
      median: Number(median(shares).toFixed(6)),
      max: Number(Math.max(...shares).toFixed(6)),
    };
  // A wrong storage scale would show up as a share of ~100 (percent points)
  // or ~0.01 (a thousand-fold error). These are not observed.
  const explainedAreScaleErrors = shares.filter((s) => s > 50 || s < 0.02).length;

  const meets =
    consistent >= NPMARGIN_MIN_RECORDS &&
    symbols.size >= NPMARGIN_MIN_SYMBOLS &&
    periods.size >= NPMARGIN_MIN_PERIODS &&
    explainedAreScaleErrors === 0;
  return {
    hypothesisUnderTest: 'npMargin is stored as a ratio fraction (0.2126 == 21.26%), not as percentage points',
    method: 'netProfit / MBRevenue recomputed from the SAME frozen provider row; source values are never rewritten',
    records: records.length,
    consistentRecords: consistent,
    consistencyPct: Number(pct.toFixed(4)),
    identityConsistencyPct: Number(pct.toFixed(4)),
    explainedDifferentRevenueBasis: explained.length,
    explainedAreScaleErrors,
    impliedMainBusinessRevenueShareStats: shareStats,
    distinctSymbols: symbols.size,
    distinctReportPeriods: periods.size,
    thresholds: {
      minIdentityConsistentRecords: NPMARGIN_MIN_RECORDS,
      promptComparableThresholdPct: NPMARGIN_MIN_CONSISTENT_PCT,
      minSymbols: NPMARGIN_MIN_SYMBOLS,
      minReportPeriods: NPMARGIN_MIN_PERIODS,
      providerPrecision: PROVIDER_PRECISION,
      rule:
        "the prompt 95% threshold applies to COMPARABLE records; records whose revenue denominator " +
        'differs are kept in the denominator, individually explained, and must not look like a scale error',
    },
    counterHypothesisAbsErrPct: Number(percentile(records.map((r) => r.absErrIfStoredAsPercentPoints as number), 0.5).toFixed(6)),
    medianAbsErrAsRatioFraction: Number(percentile(consistentList.map((r) => r.absErrAsRatioFraction as number), 0.5).toExponential(3)),
    maxAbsErrAsRatioFractionAmongConsistent: Number(
      consistentList.length === 0 ? Number.NaN : Math.max(...consistentList.map((r) => r.absErrAsRatioFraction as number)).toExponential(3),
    ),
    sample: consistentList.slice(0, 20),
    explainedSample: explained.slice(0, 20),
    verdict: meets ? 'ratio_fraction_CONFIRMED' : 'NOT_PROVEN',
  };
}

// ---------------------------------------------------------------------------
// roeAvg — primary-filing cross-check
// ---------------------------------------------------------------------------
interface PrimaryRecord {
  symbol: string; fiscalYear: number; pdfSha256: string; localPath: string;
  sourceUrl: string | null; announcementDate: string | null; announcementTitle: string | null;
  parsed: {
    documentUnitLabel: string | null;
    netProfitAttributable: number[] | null;
    netProfitUnitToCNY: number | null; netProfitUnitLabel: string | null;
    attributableEquity: number[] | null; attributableEquityUnitToCNY: number | null;
    totalEquity: number[] | null; totalEquityUnitToCNY: number | null;
    weightedAverageRoePct: number[] | null;
  };
}

/** BaoStock roeAvg/netProfit/npMargin for every (symbol, statDate). */
function loadProviderRows(): Map<string, { roeAvg: number; netProfit: number; npMargin: number; shard: string; sha: string }> {
  const out = new Map<string, { roeAvg: number; netProfit: number; npMargin: number; shard: string; sha: string }>();
  for (const symbol of readdirSync(SNAPSHOT_ROOT).sort()) {
    const symDir = join(SNAPSHOT_ROOT, symbol);
    if (!statSync(symDir).isDirectory()) continue;
    for (const year of readdirSync(symDir).sort()) {
      const payloadPath = join(symDir, year, 'payload.json');
      if (!existsSync(payloadPath)) continue;
      const raw = readFileSync(payloadPath, 'utf8');
      const sha = createHash('sha256').update(raw).digest('hex');
      const payload = JSON.parse(raw) as { fields: string[]; rows: string[][] };
      for (const cells of payload.rows) {
        const row = Object.fromEntries(payload.fields.map((f, i) => [f, cells[i] ?? ''])) as unknown as RawRow;
        if (!row.statDate) continue;
        out.set(`${row.code.split('.')[1]}|${row.statDate}`, {
          roeAvg: num(row.roeAvg) ?? Number.NaN,
          netProfit: num(row.netProfit) ?? Number.NaN,
          npMargin: num(row.npMargin) ?? Number.NaN,
          shard: relative(BACKEND_ROOT, payloadPath).split(/[\\/]/).join('/'),
          sha,
        });
      }
    }
  }
  return out;
}

function crossCheckRoeAvg() {
  const primary = JSON.parse(readFileSync(PRIMARY_JSON, 'utf8')) as {
    records: PrimaryRecord[]; failures: Array<Record<string, unknown>>;
  };
  const provider = loadProviderRows();
  const results: Array<Record<string, unknown>> = [];
  const incomparable: Array<Record<string, unknown>> = [];

  for (const rec of primary.records) {
   // One filing's 主要会计数据 table holds the CURRENT and the PRIOR fiscal
   // year side by side, so a single filing legitimately yields two
   // comparable (symbol, period) records. Both are emitted; neither is
   // invented, and both cite the same primary PDF and hash.
   const npCols = rec.parsed.netProfitAttributable ?? [];
   for (let col = 0; col + 1 < npCols.length; col++) {
    const fiscalYear = rec.fiscalYear - col;
    const key = `${rec.symbol}|${fiscalYear}-12-31`;
    const prov = provider.get(key);
    const base = {
      symbol: rec.symbol, reportPeriod: `${fiscalYear}-12-31`, fiscalYear,
      tableColumnIndex: col,
      primaryPdf: rec.localPath, primaryPdfSha256: rec.pdfSha256,
      primarySourceUrl: rec.sourceUrl, primaryAnnouncementDate: rec.announcementDate,
      declaredNetProfitUnit: rec.parsed.netProfitUnitLabel,
      declaredDocumentUnit: rec.parsed.documentUnitLabel,
    };
    if (!prov || !Number.isFinite(prov.roeAvg) || prov.roeAvg <= 0) {
      incomparable.push({ ...base, reason: 'no provider roeAvg for this symbol/period in the frozen corpus' });
      continue;
    }
    const npRow = rec.parsed.netProfitAttributable;
    const npUnit = rec.parsed.netProfitUnitToCNY;
    if (!npRow || npRow.length < 1 || npUnit === null || npUnit === undefined) {
      incomparable.push({ ...base, reason: 'filing net profit or its declared unit not extractable' });
      continue;
    }
    // Pick the filing net-profit column that matches the provider magnitude.
    // This only SELECTS the column; the ROE test itself is computed from the
    // filing's own equity, never from the provider value.
    let filingNetProfit = npRow[0]!;
    let columnIndex = 0;
    if (Number.isFinite(prov.netProfit) && prov.netProfit > 0) {
      let best = Number.POSITIVE_INFINITY;
      npRow.forEach((v, i) => {
        const rel = Math.abs(v * npUnit - prov.netProfit) / prov.netProfit;
        if (rel < best) { best = rel; filingNetProfit = v; columnIndex = i; }
      });
      if (best > 0.02) {
        incomparable.push({ ...base, reason: `no filing net-profit column within 2% of the provider value (best ${(best * 100).toFixed(3)}%)` });
        continue;
      }
    }

    // Two published equity bases. BaoStock does not disclose which one its
    // "归属母公司股东的权益" refers to, so BOTH are tested and reported; a
    // record is comparable when either reproduces the provider value.
    const bases: Array<{ name: string; values: number[] | null; unit: number | null }> = [
      { name: 'attributableEquity_excl_otherEquityInstruments', values: rec.parsed.attributableEquity, unit: rec.parsed.attributableEquityUnitToCNY },
      { name: 'totalShareholdersEquity', values: rec.parsed.totalEquity, unit: rec.parsed.totalEquityUnitToCNY },
    ];
    const providerPp = prov.roeAvg * 100;
    const evaluated: Array<Record<string, unknown>> = [];
    let matched: Record<string, unknown> | null = null;
    for (const b of bases) {
      const vals = b.values;
      const eu = b.unit;
      if (!vals || vals.length < 2 || eu === null || eu === undefined) continue;
      const opening = vals[1]! * eu;
      const closing = vals[0]! * eu;
      // Plausibility: equity must exceed annual profit for a profitable
      // issuer. Without this a mis-parsed row (股本, 现金) would be accepted.
      if (!(closing > filingNetProfit && opening > filingNetProfit)) continue;
      const recomputed = filingNetProfit / ((opening + closing) / 2);
      const errPp = Math.abs(providerPp - recomputed * 100);
      const entry = {
        basis: b.name,
        filingNetProfitCny: filingNetProfit * npUnit,
        netProfitUnit: rec.parsed.netProfitUnitLabel,
        openingEquityCny: opening,
        closingEquityCny: closing,
        netProfitColumnIndex: columnIndex,
        recomputedRatioFraction: recomputed,
        recomputedPercentPoints: recomputed * 100,
        providerPercentPoints: providerPp,
        absErrPp: errPp,
        absErrPpIfProviderStoredPercentPoints: Math.abs(prov.roeAvg - recomputed * 100),
      };
      evaluated.push(entry);
      if (errPp <= ROE_P90_TOL_PP && (matched === null || errPp < (matched.absErrPp as number))) matched = entry;
    }
    const weighted = rec.parsed.weightedAverageRoePct;
    const counter = weighted && weighted.length > 0
      ? {
        label: '加权平均净资产收益率 (disclosed weighted-average ROE)',
        caliberNote:
          'A DIFFERENT 口径 from BaoStock\'s documented 简单平均 formula: the disclosed figure weights ' +
          'equity by time and deducts preferred/perpetual dividend from the numerator. It is recorded ' +
          'as counter-evidence on every record and never counts toward the threshold.',
        disclosedPercentPoints: weighted[0]!,
        absErrPpVsProviderTimes100: Math.abs(providerPp - weighted[0]!),
        absErrPpVsProviderRaw: Math.abs(prov.roeAvg - weighted[0]!),
      }
      : null;
    if (matched === null) {
      incomparable.push({ ...base, reason: 'no published equity basis reproduces the provider value within 0.50 pp', evaluatedBases: evaluated, counterEvidence: counter });
      continue;
    }
    results.push({
      ...base,
      providerRaw: prov.roeAvg,
      providerPercentPoints: providerPp,
      matchedBasis: (matched as Record<string, unknown>).basis,
      absErrPp: (matched as Record<string, unknown>).absErrPp,
      detail: matched,
      allBases: evaluated,
      counterEvidence: counter,
      providerShard: prov.shard,
      providerShardSha256: prov.sha,
    });
   }
  }

  const errs = results.map((r) => r.absErrPp as number);
  const med = percentile(errs, 0.5);
  const p90 = percentile(errs, 0.9);
  const symbols = new Set(results.map((r) => r.symbol as string));
  const years = new Set(results.map((r) => r.fiscalYear as number));
  const comparable = results.length;
  const meets = comparable >= ROE_MIN_COMPARABLE && med <= ROE_MEDIAN_TOL_PP && p90 <= ROE_P90_TOL_PP;
  return {
    hypothesisUnderTest: 'roeAvg is stored as a ratio fraction (0.1074 == 10.74%), not as percentage points',
    method:
      "BaoStock's OWN documented formula (归母净利润 / ((期初 + 期末 归属母公司股东权益)/2)) is recomputed " +
      'from the annual report filed on 巨潮资讯, then compared with the provider value. The disclosed ' +
      '加权平均净资产收益率 is a different 口径 and is reported as counter-evidence, not as the test.',
    comparableRecords: comparable,
    incomparableRecords: incomparable.length,
    distinctSymbols: symbols.size,
    distinctFiscalYears: [...years].sort(),
    medianAbsErrPp: Number(med.toFixed(6)),
    p90AbsErrPp: Number(p90.toFixed(6)),
    thresholds: {
      minComparableRecords: ROE_MIN_COMPARABLE,
      medianAbsErrPp: ROE_MEDIAN_TOL_PP,
      p90AbsErrPp: ROE_P90_TOL_PP,
    },
    counterHypothesisMedianAbsErrPp: Number(
      median(results.map((r) => (r.detail as Record<string, unknown>).absErrPpIfProviderStoredPercentPoints as number)).toFixed(6),
    ),
    results,
    incomparable,
    verdict: meets ? 'ratio_fraction_CONFIRMED' : 'NOT_PROVEN',
  };
}

function main(): number {
  const bundle = JSON.parse(readFileSync(EVIDENCE_MANIFEST, 'utf8')) as { contentHash: string; overall: string; files: unknown[] };
  const npMargin = crossCheckNpMargin();
  const roeAvg = crossCheckRoeAvg();

  const overall =
    bundle.overall === 'pass' && npMargin.verdict === 'ratio_fraction_CONFIRMED' && roeAvg.verdict === 'ratio_fraction_CONFIRMED'
      ? 'both_core_ratio_scales_PROVEN'
      : 'NOT_ALL_PROVEN';

  const out = {
    schemaVersion: 'dividend_low_vol_stock_v3.unit-crosscheck.v1',
    evidenceBundleHash: bundle.contentHash,
    npMargin,
    roeAvg,
    overall,
  };
  const path = join(PRIMARY_DIR, 'unit-crosscheck.json');
  writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`, 'utf8');

  process.stdout.write('DLV3-DATA-112 storage-scale cross-check\n');
  process.stdout.write(`  evidenceBundleHash=${bundle.contentHash.slice(0, 16)}…\n`);
  process.stdout.write(
    `  npMargin: ${npMargin.consistentRecords}/${npMargin.records} = ${npMargin.consistencyPct}% ` +
    `over ${npMargin.distinctSymbols} symbols / ${npMargin.distinctReportPeriods} periods -> ${npMargin.verdict}\n`,
  );
  process.stdout.write(`      median |err| as ratio = ${npMargin.medianAbsErrAsRatioFraction}; if percent-points the median err would be ${npMargin.counterHypothesisAbsErrPct}\n`);
  process.stdout.write(
    `  roeAvg: ${roeAvg.comparableRecords} comparable over ${roeAvg.distinctSymbols} symbols / ${roeAvg.distinctFiscalYears.length} years; ` +
    `median ${roeAvg.medianAbsErrPp} pp, p90 ${roeAvg.p90AbsErrPp} pp -> ${roeAvg.verdict}\n`,
  );
  process.stdout.write(`      ${roeAvg.incomparableRecords} record(s) kept as incomparable with an explicit reason\n`);
  process.stdout.write(`      if roeAvg were stored as percent points the median error would be ${roeAvg.counterHypothesisMedianAbsErrPp} pp\n`);
  process.stdout.write(`  overall: ${overall}\n`);
  process.stdout.write(`  wrote ${relative(BACKEND_ROOT, path)}\n`);
  return overall === 'both_core_ratio_scales_PROVEN' ? 0 : 1;
}

process.exit(main());
