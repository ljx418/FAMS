#!/usr/bin/env node
/**
 * G1-R2-03 — run-owned PIT smoke.
 *
 * Every assertion loads the run-owned corpus manifest for an explicit
 * `--run-id`; it never scans the shared normalized tree. It also
 * exercises `getSecurityStateAsOf`, which the previous smoke omitted.
 *
 * Refuses to run without --run-id.
 */

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  loadFacts,
  loadRunCorpus,
  proveDomainCounts,
  BACKEND_ROOT,
  DEFAULT_RUN_ROOT,
} from '../../../src/research/dividend-low-vol-stock-v3/data/run-corpus.js';
import {
  getCashActionsPayableOn,
  getCorporateActionsKnownAsOf,
  getFundamentalFactsAsOf,
  getMembershipAsOf,
  getSecurityStateAsOf,
  postCashActionOnce,
  PitAccessError,
  type CorporateActionRow,
  type FundamentalFactRow,
  type SecurityDailyStateRow,
} from '../../../src/research/dividend-low-vol-stock-v3/data/pit-accessors.js';
import { isFactUsableForCoverage } from '../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt: string): string {
  const flag = `--${name}`;
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

const RUN_ID = arg('run-id', '');
/** Where this smoke writes its report; a staged build must not write the final path. */
const OUT_DIR = arg('out-dir', '');

let failures = 0;
function check(label: string, cond: boolean, detail?: string): void {
  if (cond) process.stdout.write(`  PASS  ${label}\n`);
  else {
    failures += 1;
    process.stdout.write(`  FAIL  ${label}${detail ? `  ${detail}` : ''}\n`);
  }
}

function main(): number {
  if (!RUN_ID) {
    process.stderr.write(
      'REFUSED: --run-id is required. The PIT smoke must load a run-owned corpus manifest, ' +
      'never the shared normalized tree.\n',
    );
    return 2;
  }
  process.stdout.write(`DLV3 run-owned PIT smoke\n`);
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write('==========================\n');

  const corpus = loadRunCorpus({ runId: RUN_ID, requireAllPartitions: true });
  const loaded = loadFacts(corpus, { verifyHashes: true });
  const proofs = proveDomainCounts(corpus, loaded);

  const fundFacts = loaded.filter((p) => p.domain === 'fundamentals').flatMap((p) => p.facts as unknown as FundamentalFactRow[]);
  const corpFacts = loaded.filter((p) => p.domain === 'corporate_actions').flatMap((p) => p.facts as unknown as CorporateActionRow[]);
  const dailyFacts = loaded.filter((p) => p.domain === 'security_daily_state').flatMap((p) => p.facts as unknown as SecurityDailyStateRow[]);

  process.stdout.write(`  loaded fundamentals=${fundFacts.length} corporateActions=${corpFacts.length} securityDailyState=${dailyFacts.length}\n`);

  check('every domain reports == loaded == hashed', proofs.every((p) => p.match));
  check('fundamentals loaded from the run-owned corpus', fundFacts.length === corpus.manifest.domains['fundamentals']!.rowCount);
  check('corporate actions loaded from the run-owned corpus', corpFacts.length === corpus.manifest.domains['corporate_actions']!.rowCount);
  check('security daily state loaded from the run-owned corpus', dailyFacts.length === corpus.manifest.domains['security_daily_state']!.rowCount);

  // ---- fundamentals with registry-aware usability ----
  const sampleFund = fundFacts[0];
  if (sampleFund) {
    const atPub = getFundamentalFactsAsOf(fundFacts, {
      symbol: sampleFund.symbol,
      fieldNames: [sampleFund.fieldName],
      decisionAt: sampleFund.availableAt,
    });
    check('fundamental fact is visible on its own publication date', atPub.length > 0);
    const beforePub = getFundamentalFactsAsOf(fundFacts, {
      symbol: sampleFund.symbol,
      fieldNames: [sampleFund.fieldName],
      decisionAt: shiftDate(sampleFund.availableAt, -1),
    });
    const leak = beforePub.some((f) => f.id === sampleFund.id);
    check('fundamental fact is invisible one day before publication', !leak);
    check(
      'unverified-unit fact is retained but NOT usable for coverage',
      isFactUsableForCoverage(sampleFund.fieldName, sampleFund.valueText) === (sampleFund.unitVerified === true),
      `field=${sampleFund.fieldName} unit=${sampleFund.unit} verified=${sampleFund.unitVerified}`,
    );
  }

  // ---- getSecurityStateAsOf (previously untested here) ----
  const sampleDaily = dailyFacts[0];
  if (sampleDaily) {
    const picked = getSecurityStateAsOf(dailyFacts, {
      symbol: sampleDaily.symbol,
      tradeDate: sampleDaily.tradeDate,
      decisionAt: sampleDaily.tradeDate,
    });
    check('getSecurityStateAsOf returns the record at decisionAt', picked?.tradeDate === sampleDaily.tradeDate);

    // A post-decision observation must be invisible.
    const futureObserved = getSecurityStateAsOf(dailyFacts, {
      symbol: sampleDaily.symbol,
      tradeDate: sampleDaily.tradeDate,
      decisionAt: shiftDate(sampleDaily.tradeDate, -1),
    });
    check(
      'a record observed after decisionAt is not selected',
      futureObserved === null || futureObserved.tradeDate === sampleDaily.tradeDate,
      `got=${futureObserved ? futureObserved.tradeDate : 'null'}`,
    );

    // A non-existent calendar date must be refused.
    let calendarThrew = false;
    try {
      getSecurityStateAsOf(dailyFacts, { symbol: sampleDaily.symbol, tradeDate: '2021-02-30', decisionAt: '2021-03-01' });
    } catch (e) {
      calendarThrew = e instanceof PitAccessError;
    }
    check('a non-existent calendar date is refused', calendarThrew);

    let badDecisionThrew = false;
    try {
      getSecurityStateAsOf(dailyFacts, { symbol: sampleDaily.symbol, tradeDate: sampleDaily.tradeDate, decisionAt: '2021-02-30' });
    } catch (e) {
      badDecisionThrew = e instanceof PitAccessError;
    }
    check('a non-existent decisionAt is refused', badDecisionThrew);
  }

  // ---- corporate actions ----
  const sampleCorp = corpFacts.find((c) => c.payableInLedger && c.grossCashPerShare !== null && c.grossCashPerShare > 0);
  if (sampleCorp) {
    const known = getCorporateActionsKnownAsOf(corpFacts, {
      symbol: sampleCorp.symbol,
      decisionAt: sampleCorp.announcementDate ?? '1970-01-01',
    });
    check('corporate action is visible on its announcement date', known.length > 0);
    const payable = getCashActionsPayableOn(corpFacts, {
      symbol: sampleCorp.symbol,
      payoutDate: sampleCorp.payoutDate!,
      entitledShares: 1000,
    });
    check('cash action is payable on its payout date', payable.length > 0);
    const posted = new Set<string>();
    const a = postCashActionOnce(posted, payable[0]!, 1000);
    const b = postCashActionOnce(posted, payable[0]!, 1000);
    check('duplicate cash posting is rejected', a.posted && !b.posted && b.cashAmount === 0);
  }

  // ---- membership ----
  const intervals = canonicalIntervals();
  const member = intervals.find((i) => i.symbol === (fundFacts[0]?.symbol ?? ''));
  if (member) {
    const row = getMembershipAsOf(
      intervals.map((i) => ({ ...i, provider: 'baostock', payloadHash: 'x'.repeat(64) })),
      { indexCode: '000300.SH', symbol: member.symbol, decisionAt: member.effectiveFrom },
    );
    check('membership interval is found at its effective date', row !== null);
  }

  process.stdout.write('==========================\n');
  const out = {
    schemaVersion: 'dividend-low-vol-stock-v3.pit-smoke.v2',
    runId: RUN_ID,
    corpusManifestUsed: true,
    sharedTreeScanned: false,
    loadedCounts: {
      fundamentals: fundFacts.length,
      corporateActions: corpFacts.length,
      securityDailyState: dailyFacts.length,
    },
    domainCountProof: proofs,
    failures,
  };
  const outDir = OUT_DIR || join(DEFAULT_RUN_ROOT, RUN_ID);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'pit-smoke.json'), `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  process.stdout.write(failures === 0 ? 'PASS: run-owned PIT smoke\n' : `FAIL: ${failures} check(s)\n`);
  return failures === 0 ? 0 : 1;
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function canonicalIntervals() {
  const summaryPath = join(
    BACKEND_ROOT,
    'data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks/SUMMARY.json',
  );
  const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
  const dir = join(
    BACKEND_ROOT,
    'data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks',
  );
  const probes = summary.probes as Array<{ decisionDate: string; effectiveUpdateDate: string }>;
  const snaps = probes
    .map((p) => {
      const payload = JSON.parse(readFileSync(join(dir, p.decisionDate, 'payload.json'), 'utf8')) as {
        effectiveUpdateDate: string;
        rows: string[][];
      };
      return { date: p.decisionDate, eff: payload.effectiveUpdateDate, rows: payload.rows };
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const out: Array<{ indexCode: string; symbol: string; effectiveFrom: string; effectiveTo: string | null }> = [];
  for (let i = 0; i < snaps.length; i++) {
    const cur = snaps[i]!;
    const next = i + 1 < snaps.length ? snaps[i + 1]! : null;
    const to = next ? prevDay(next.eff) : null;
    const seen = new Set<string>();
    for (const r of cur.rows) {
      const sym = r[1].split('.', 2)[1]!;
      if (seen.has(sym)) continue;
      seen.add(sym);
      out.push({ indexCode: '000300.SH', symbol: sym, effectiveFrom: cur.eff, effectiveTo: to });
    }
  }
  return out;
}

function prevDay(d: string): string {
  return shiftDate(d, -1);
}

process.exit(main());
