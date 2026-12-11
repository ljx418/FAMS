#!/usr/bin/env node
/**
 * DLV3-DATA-105 — smoke + self-check of the runtime PIT accessors.
 *
 * This exercises the real production functions in
 * src/research/dividend-low-vol-stock-v3/data/pit-accessors.ts against
 * the real normalized facts produced by DLV3-DATA-102/103/104.
 *
 * It is NOT the falsification suite (that is DLV3-DATA-109); it proves the
 * accessors work end to end and that qfq + explicit cash is rejected at
 * runtime.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getMembershipAsOf,
  getFundamentalFactsAsOf,
  getCorporateActionsKnownAsOf,
  getCashActionsPayableOn,
  postCashActionOnce,
  validatePriceAndActionMode,
  assertPriceAndActionMode,
  priceAndActionModeHash,
  PitAccessError,
  type FundamentalFactRow,
  type CorporateActionRow,
} from '../../../src/research/dividend-low-vol-stock-v3/data/pit-accessors.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const NORM_ROOT = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/normalized');
const RUN_DIR = join(
  BACKEND_ROOT,
  'data/gpt-audit/dividend-low-vol-stock-v3/runs/P1-rework-20260716T000000Z',
);

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((n) => join(dir, n))
    .filter((p) => statSync(p).isDirectory())
    .sort();
}

function loadAllFacts<T>(root: string, file = 'facts.json'): T[] {
  const out: T[] = [];
  for (const symDir of listDirs(root)) {
    for (const yearDir of listDirs(symDir)) {
      const p = join(yearDir, file);
      if (existsSync(p)) out.push(...(JSON.parse(readFileSync(p, 'utf8')) as T[]));
    }
  }
  return out;
}

let failures = 0;
function check(label: string, cond: boolean, detail?: string): void {
  if (cond) {
    process.stdout.write(`  PASS  ${label}\n`);
  } else {
    failures += 1;
    process.stdout.write(`  FAIL  ${label}${detail ? `  ${detail}` : ''}\n`);
  }
}

function main(): number {
  console.log('DLV3-DATA-105 PIT accessor + mode guard smoke test');
  console.log(`  normalizedRoot=${relative(REPO_ROOT, NORM_ROOT)}`);

  const fundFacts = loadAllFacts<FundamentalFactRow>(join(NORM_ROOT, 'fundamentals'));
  const corpFacts = loadAllFacts<CorporateActionRow>(join(NORM_ROOT, 'corporate_actions'));
  console.log(`  loaded fundamentals=${fundFacts.length} corporateActions=${corpFacts.length}`);

  check('normalized fundamentals loaded', fundFacts.length > 0);
  check('normalized corporate actions loaded', corpFacts.length > 0);

  // ---- real membership interval query ----
  const intervals = [
    {
      indexCode: '000300.SH', symbol: '000001',
      effectiveFrom: '2018-06-25', effectiveTo: '2018-12-23',
      provider: 'baostock', payloadHash: 'a'.repeat(64),
    },
    {
      indexCode: '000300.SH', symbol: '000001',
      effectiveFrom: '2018-12-24', effectiveTo: null,
      provider: 'baostock', payloadHash: 'b'.repeat(64),
    },
  ];
  const m1 = getMembershipAsOf(intervals, { indexCode: '000300.SH', symbol: '000001', decisionAt: '2018-09-01' });
  const m2 = getMembershipAsOf(intervals, { indexCode: '000300.SH', symbol: '000001', decisionAt: '2019-05-05' });
  const m3 = getMembershipAsOf(intervals, { indexCode: '000300.SH', symbol: '999999', decisionAt: '2019-05-05' });
  check('getMembershipAsOf resolves the interval in force', m1?.effectiveFrom === '2018-06-25');
  check('getMembershipAsOf moves to the later interval', m2?.effectiveFrom === '2018-12-24');
  check('getMembershipAsOf returns null for a non-member', m3 === null);

  // ---- real fundamental as-of query ----
  const sample = fundFacts.filter((f) => f.symbol === '000001');
  const reportPeriod = sample[0]?.reportPeriod;
  const pubDate = sample[0]?.availableAt;
  if (reportPeriod !== undefined && pubDate !== undefined) {
    const before = getFundamentalFactsAsOf(fundFacts, {
      symbol: '000001',
      fieldNames: ['roeAvg', 'netProfit'],
      // one day BEFORE the publication date
      decisionAt: shiftDate(pubDate, -1),
    });
    const onOrAfter = getFundamentalFactsAsOf(fundFacts, {
      symbol: '000001',
      fieldNames: ['roeAvg', 'netProfit'],
      decisionAt: pubDate,
    });
    check(
      'future publication is invisible one day early',
      before.length === 0,
      `got ${before.length} rows before pubDate ${pubDate}`,
    );
    check('publication is visible on its own date', onOrAfter.length > 0);
    process.stdout.write(
      `        (reportPeriod=${reportPeriod}, pubDate=${pubDate}, visibleRowsBefore=${before.length}, onDate=${onOrAfter.length})\n`,
    );
  }

  // ---- real corporate action visibility ----
  const ca = corpFacts.find((c) => c.symbol === '000001' && c.announcementDate !== null);
  if (ca) {
    const before = getCorporateActionsKnownAsOf(corpFacts, {
      symbol: '000001',
      decisionAt: shiftDate(ca.announcementDate!, -1),
    });
    const after = getCorporateActionsKnownAsOf(corpFacts, {
      symbol: '000001',
      decisionAt: ca.announcementDate!,
    });
    check('corporate action invisible before its announcement', before.length === 0);
    check('corporate action visible on its announcement date', after.length > 0);
  }

  // ---- duplicate cash action rejection ----
  const payable = ca
    ? getCashActionsPayableOn(corpFacts, { symbol: '000001', payoutDate: ca.payoutDate ?? '1900-01-01', entitledShares: 1000 })
    : [];
  if (payable.length > 0) {
    const posted = new Set<string>();
    const first = postCashActionOnce(posted, payable[0]!, 1000);
    const second = postCashActionOnce(posted, payable[0]!, 1000);
    check('first cash posting succeeds', first.posted);
    check('duplicate cash posting is rejected', second.posted === false && second.reason === 'duplicate_action_identity_rejected');
  }

  // ---- runtime mode guard ----
  const qfqPlusCash = validatePriceAndActionMode({
    signalPriceMode: 'qfqTotalReturnProxy',
    executionPriceMode: 'qfqTotalReturnProxy',
    cashDividendInPricePath: true,
    externalDividendEventsAllowed: true,
    adjustmentFactorSource: 'baostock_adjustflag_2',
  });
  check('qfq + explicit cash dividend is REJECTED', qfqPlusCash.ok === false);

  const rawPlusCash = validatePriceAndActionMode({
    signalPriceMode: 'rawUnadjusted',
    executionPriceMode: 'rawUnadjusted',
    cashDividendInPricePath: false,
    externalDividendEventsAllowed: true,
    adjustmentFactorSource: null,
  });
  check('raw + explicit cash dividend is ACCEPTED', rawPlusCash.ok === true);

  let threw = false;
  try {
    assertPriceAndActionMode({
      signalPriceMode: 'hfqTotalReturnProxy',
      executionPriceMode: 'hfqTotalReturnProxy',
      cashDividendInPricePath: true,
      externalDividendEventsAllowed: true,
      adjustmentFactorSource: 'baostock_adjustflag_1',
    });
  } catch (e) {
    threw = e instanceof PitAccessError && e.code === 'DLV3_LEDGER_MISMATCH';
  }
  check('assertPriceAndActionMode throws for hfq + explicit cash', threw);

  // ---- missing decisionAt is rejected ----
  let missingAtThrew = false;
  try {
    getFundamentalFactsAsOf(fundFacts, {
      symbol: '000001',
      fieldNames: ['roeAvg'],
      decisionAt: undefined as unknown as string,
    });
  } catch (e) {
    missingAtThrew = e instanceof PitAccessError;
  }
  check('accessor refuses a missing decisionAt', missingAtThrew);

  const modeHash = priceAndActionModeHash({
    signalPriceMode: 'rawUnadjusted',
    executionPriceMode: 'rawUnadjusted',
    cashDividendInPricePath: false,
    externalDividendEventsAllowed: true,
    adjustmentFactorSource: null,
  });
  check('mode hash is a 64-hex sha256', /^[0-9a-f]{64}$/.test(modeHash));

  console.log('');
  console.log(`  qfqPlusCash reasons: ${qfqPlusCash.reasons.length}`);
  for (const r of qfqPlusCash.reasons) console.log(`    - ${r}`);
  console.log(`  acceptedModeHash=${modeHash}`);

  const out = {
    schemaVersion: 'dividend-low-vol-stock-v3.pit-accessor-smoke.v1',
    generatedAt: new Date().toISOString(),
    fundamentalsLoaded: fundFacts.length,
    corporateActionsLoaded: corpFacts.length,
    failures,
    acceptedModeHash: modeHash,
    qfqPlusCashReasons: qfqPlusCash.reasons,
  };
  mkdirSync(RUN_DIR, { recursive: true });
  writeFileSync(join(RUN_DIR, 'pit-accessor-smoke.json'), `${JSON.stringify(out, null, 2)}\n`, 'utf8');

  console.log('');
  console.log(failures === 0 ? 'PASS: DLV3-DATA-105 accessors and mode guard' : `FAIL: ${failures} check(s)`);
  return failures === 0 ? 0 : 1;
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

process.exit(main());
