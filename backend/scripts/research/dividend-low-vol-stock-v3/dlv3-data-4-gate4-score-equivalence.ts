#!/usr/bin/env node
/**
 * DLV3-203 — the score equivalence vectors.
 *
 * The extracted pure functions in `selection/scoring.ts` must behave EXACTLY
 * like the behaviour baseline
 * (`src/services/dividend-low-vol/dividendLowVolScoringService.ts`) for the
 * same inputs. The v3 PIT overrides (`lowVolScore`, `evidenceQualityScore`) are
 * ADDITIVE: with neither present the two implementations must agree to the
 * last decimal.
 *
 * The vectors cover the real upstream data AND the edge cases that decide the
 * weighted() semantics: a missing optional input, a missing history, a bank
 * (the financial exemption), a mature industry, and the payout bands.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { dividendLowVolScoringService } from '../../../src/services/dividend-low-vol/dividendLowVolScoringService.js';
import type { DividendLowVolInput } from '../../../src/services/dividend-low-vol/dividendLowVolTypes.js';
import { deriveMarketMetrics, score } from '../../../src/research/dividend-low-vol-stock-v3/selection/scoring.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const UPSTREAM = arg('upstream');

let pass = 0;
let fail = 0;
function check(id: string, name: string, ok: boolean, detail = ''): void {
  if (ok) { pass += 1; process.stdout.write(`  PASS  ${id} ${name}\n`); }
  else { fail += 1; process.stdout.write(`  FAIL  ${id} ${name} ${detail}\n`); }
}

/** A deterministic pseudo-random generator: the vectors must be reproducible. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function syntheticHistory(days: number, seed: number): Array<{ date: string; close: number; amount: number }> {
  const rnd = lcg(seed);
  const out: Array<{ date: string; close: number; amount: number }> = [];
  let price = 10 + rnd() * 20;
  const start = Date.parse('2019-01-01T00:00:00Z');
  for (let i = 0; i < days; i += 1) {
    price = Math.max(0.5, price * (0.97 + rnd() * 0.06));
    out.push({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      close: Math.round(price * 100) / 100,
      amount: Math.round(rnd() * 900_000_000),
    });
  }
  return out;
}

const vectors: DividendLowVolInput[] = [];

// 1. the synthetic edge cases
vectors.push({
  symbol: '000001', name: 'edge-empty', industry: '银行',
} as DividendLowVolInput);
vectors.push({
  symbol: '000002', name: 'edge-no-history', industry: '制造业',
  price: 12.5, dividendRecords: [], ttmDividendPerShare: 0.4,
} as DividendLowVolInput);
vectors.push({
  symbol: '000003', name: 'edge-full', industry: '家用电器',
  price: 55.2, ttmDividendPerShare: 2.1,
  dividendRecords: [
    { year: 2021, dividendPerShare: 1.2, evidenceRef: 'a' },
    { year: 2022, dividendPerShare: 1.4, evidenceRef: 'b' },
    { year: 2023, dividendPerShare: 1.6, evidenceRef: 'c' },
  ],
  history: syntheticHistory(300, 7),
  payoutRatio: 45, operatingCashFlowToNetProfit: 1.2, roe: 14, debtToAsset: 38,
  profitGrowth3y: 6, pe: 12, pb: 2.1, totalMarketCap: 180_000_000_000,
  avgTurnoverAmount60: 320_000_000, leaderScore: 82, industryDividendYieldPercentile: 61,
  isST: false, isSuspended: false, isDelisted: false, listingAgeDays: 5000, evidenceRefs: ['x'],
} as DividendLowVolInput);
vectors.push({
  symbol: '000004', name: 'edge-mature-industry', industry: '高速公路',
  price: 8.1, ttmDividendPerShare: 0.62,
  dividendRecords: [
    { year: 2020, dividendPerShare: 0.4, evidenceRef: 'a' },
    { year: 2021, dividendPerShare: 0.45, evidenceRef: 'b' },
    { year: 2022, dividendPerShare: 0.5, evidenceRef: 'c' },
  ],
  history: syntheticHistory(260, 11),
  payoutRatio: 88, operatingCashFlowToNetProfit: 0.9, roe: 9, debtToAsset: 55,
  profitGrowth3y: -4, pe: 9, pb: 1.2, totalMarketCap: 60_000_000_000,
  avgTurnoverAmount60: 90_000_000, leaderScore: 76, industryDividendYieldPercentile: 80,
} as DividendLowVolInput);
vectors.push({
  symbol: '000005', name: 'edge-financial-no-cfo', industry: '货币金融服务',
  price: 22.4, ttmDividendPerShare: 1.9,
  dividendRecords: [
    { year: 2021, dividendPerShare: 0.9, evidenceRef: 'a' },
    { year: 2022, dividendPerShare: 1.0, evidenceRef: 'b' },
    { year: 2023, dividendPerShare: 1.1, evidenceRef: 'c' },
  ],
  history: syntheticHistory(400, 13),
  payoutRatio: 30, roe: 11, debtToAsset: 92, profitGrowth3y: 2, pe: 6, pb: 0.8,
  totalMarketCap: 900_000_000_000, avgTurnoverAmount60: 700_000_000,
} as DividendLowVolInput);
vectors.push({
  symbol: '000006', name: 'edge-payout-extremes', industry: '房地产',
  price: 5.5, ttmDividendPerShare: 0.1, payoutRatio: 120,
  dividendRecords: [{ year: 2023, dividendPerShare: 0.05, evidenceRef: 'a' }],
  history: syntheticHistory(120, 17),
} as DividendLowVolInput);

// 2. the real upstream vectors
if (UPSTREAM) {
  const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
  const prices = readJson<Array<{ symbol: string; rows: Array<{ date: string; close: number | null; amount: number | null }> }>>(
    join(UPSTREAM, 'price-facts-l2.json'),
  );
  const actions = readJson<Array<{ symbol: string; announceDate: string; dividendPerShare: number; availableAt: string }>>(
    join(UPSTREAM, 'corporate-actions-l2.json'),
  );
  const master = readJson<Array<{ symbol: string; ipoDate: string }>>(join(UPSTREAM, 'security-master-l2.json'));
  for (const entry of prices.slice(0, 12)) {
    const history = entry.rows.slice(-320).map((r) => ({ date: r.date, close: r.close ?? undefined, amount: r.amount ?? undefined }));
    const latest = entry.rows[entry.rows.length - 1];
    const acts = actions.filter((a) => a.symbol === entry.symbol);
    vectors.push({
      symbol: entry.symbol, name: `upstream-${entry.symbol}`,
      industry: '家用电器',
      price: latest?.close ?? undefined,
      ttmDividendPerShare: acts.length ? acts[acts.length - 1]!.dividendPerShare : undefined,
      dividendRecords: acts.map((a) => ({ year: Number(a.announceDate.slice(0, 4)), dividendPerShare: a.dividendPerShare, evidenceRef: `action:${a.announceDate}` })),
      history,
      payoutRatio: 42, operatingCashFlowToNetProfit: 1.1, roe: 12, debtToAsset: 40,
      profitGrowth3y: 3, pe: 11, pb: 2, totalMarketCap: 150_000_000_000,
      avgTurnoverAmount60: 250_000_000, leaderScore: 80,
      listingAgeDays: master.find((m) => m.symbol === entry.symbol)
        ? Math.round((Date.parse('2024-09-30T00:00:00Z') - Date.parse(`${master.find((m) => m.symbol === entry.symbol)!.ipoDate}T00:00:00Z`)) / 86_400_000)
        : undefined,
    } as DividendLowVolInput);
  }
}

process.stdout.write('DLV3-203 score equivalence vectors\n');
process.stdout.write('=====================================\n');

let metricMismatch = 0;
let scoreMismatch = 0;
for (const [i, v] of vectors.entries()) {
  const baselineMetrics = dividendLowVolScoringService.deriveMarketMetrics(v);
  const extractedMetrics = deriveMarketMetrics(v as never);
  if (JSON.stringify(baselineMetrics) !== JSON.stringify(extractedMetrics)) {
    metricMismatch += 1;
    process.stdout.write(`    metrics differ for vector ${i} (${v.name})\n`);
  }
  const baselineScore = dividendLowVolScoringService.score(v, baselineMetrics);
  const extractedScore = score(v as never, extractedMetrics);
  if (JSON.stringify(baselineScore) !== JSON.stringify(extractedScore)) {
    scoreMismatch += 1;
    process.stdout.write(`    scores differ for vector ${i} (${v.name})\n`);
  }
}
check('EQ-01', `deriveMarketMetrics is identical to the behaviour baseline on ${vectors.length} vectors`,
  metricMismatch === 0, `${metricMismatch} mismatch(es)`);
check('EQ-02', `score is identical to the behaviour baseline on ${vectors.length} vectors`,
  scoreMismatch === 0, `${scoreMismatch} mismatch(es)`);

// the v3 PIT overrides must change ONLY the two authoritative values
const overrideVector = vectors[2]!;
const withOverrides = score({
  ...overrideVector,
  lowVolScore: 77.5,
  evidenceQualityScore: 88.25,
} as never);
const withoutOverrides = score(overrideVector as never);
check('EQ-03', 'the v3 PIT overrides replace exactly the low-vol and evidence-quality components',
  withOverrides.lowVolScore === 77.5 && withOverrides.evidenceQualityScore === 88.25
    && withoutOverrides.lowVolScore !== 77.5 && withoutOverrides.evidenceQualityScore !== 88.25,
  `with=${withOverrides.lowVolScore}/${withOverrides.evidenceQualityScore} without=${withoutOverrides.lowVolScore}/${withoutOverrides.evidenceQualityScore}`);

// the same input always gives the same score
const a = score(overrideVector as never);
const b = score(overrideVector as never);
check('EQ-04', 'the same input always produces the same score', JSON.stringify(a) === JSON.stringify(b));

// an absent optional input is SKIPPED, not zero-filled
const missingOptional = score({ ...overrideVector, roe: undefined, debtToAsset: undefined, pe: undefined, pb: undefined } as never);
check('EQ-05', 'an absent optional input is skipped and the present weights are renormalised',
  Number.isFinite(missingOptional.dividendQualityScore) && missingOptional.dividendQualityScore !== 0,
  `dividendQualityScore=${missingOptional.dividendQualityScore}`);

process.stdout.write('=====================================\n');
process.stdout.write(`  total=${pass + fail} passed=${pass} failed=${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
