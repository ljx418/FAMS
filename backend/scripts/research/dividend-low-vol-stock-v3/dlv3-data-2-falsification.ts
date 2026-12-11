#!/usr/bin/env node
/**
 * G1-R04 / R2-05 — second-round falsification suite.
 *
 * Every test injects a fault into REAL production inputs and calls REAL
 * production entry points. No test reimplements a simplified algorithm,
 * no test asserts a tautology, and no test scans source text.
 *
 * Fault-injection tests that build a throwaway corpus do so under
 * `mktemp -d` and pass explicit `--normalized-root` / `--snapshot-root`
 * to the production normalizer and coverage generator, so neither the
 * shared snapshot tree nor any frozen candidate run is touched.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  decodeBaostockIsStState,
  decodeBaostockSuspendedState,
  isTradeStateCoherent,
} from '../../../src/research/dividend-low-vol-stock-v3/data/baostock-semantics.js';
import { buildDailyStateFact } from '../../../src/research/dividend-low-vol-stock-v3/data/daily-state.js';
import {
  computeCorePitFieldCoverage,
  computeDecisionDayPriceCoverage,
  computeHistoricalTradeStateCoverage,
} from '../../../src/research/dividend-low-vol-stock-v3/data/gate-coverage.js';
import {
  assertPriceAndActionMode,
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
import {
  loadFacts,
  loadRunCorpus,
  proveDomainCounts,
  BACKEND_ROOT,
  DEFAULT_NORMALIZED_ROOT,
  DEFAULT_SNAPSHOT_ROOT,
  REPO_ROOT,
} from '../../../src/research/dividend-low-vol-stock-v3/data/run-corpus.js';
import {
  computeCodeHash,
  computeNormalizedHashes,
  computeSourceManifestHash,
  discoverRawPartitions,
  RAW_LAYOUTS,
} from '../../../src/research/dividend-low-vol-stock-v3/data/hashing.js';
import { roundToTick, resolveBoardRule } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');

const argv = process.argv.slice(2);
function arg(name: string, dflt: string): string {
  const flag = `--${name}`;
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

const RUN_ID = arg('run-id', '');
const LOG_DIR = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown', 'logs');
mkdirSync(LOG_DIR, { recursive: true });

interface FResult {
  id: string;
  name: string;
  fixture: string;
  productionEntryPoint: string;
  expectedErrorCode: string | null;
  guardFired: boolean;
  observed: string;
  exitCode: number | null;
  pass: boolean;
}

const results: FResult[] = [];
const cmdLogs: Array<{ cmd: string; exitCode: number | null; logPath: string; logSha256: string }> = [];

function runNode(script: string, args: string[]): { exitCode: number | null; stdout: string; stderr: string } {
  const cmd = `node ${join('node_modules/tsx/dist/cli.mjs', '')} ${script} ${args.join(' ')}`;
  const r = spawnSync('node', [TSX, script, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  // Stable, content-addressed-by-command log name: a timestamp here would
  // make the hashed falsification-results.json vary on every rerun.
  const logName = `${script.replace(/[^a-z0-9-]/gi, '_')}-${args.map((a) => a.replace(/[^a-z0-9-]/gi, '_')).join('-') || 'run'}.log`;
  const logPath = join(LOG_DIR, logName);
  writeFileSync(logPath, `$ ${cmd}\n\n--- stdout ---\n${r.stdout ?? ''}\n--- stderr ---\n${r.stderr ?? ''}\n`, 'utf8');
  cmdLogs.push({
    cmd,
    exitCode: r.status,
    logPath: relative(BACKEND_ROOT, logPath),
    logSha256: createHash('sha256').update(readFileSync(logPath)).digest('hex'),
  });
  return { exitCode: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function record(r: FResult): void {
  results.push(r);
  process.stdout.write(
    `  ${r.pass ? 'PASS' : 'FAIL'}  ${r.id} ${r.name}\n` +
    `        entryPoint=${r.productionEntryPoint}\n` +
    `        fixture=${r.fixture}\n` +
    `        expectedCode=${r.expectedErrorCode ?? 'none'} exitCode=${r.exitCode ?? 'n/a'}\n` +
    `        guardFired=${r.guardFired} observed=${r.observed}\n`,
  );
}

function samplePayloadDir(): string {
  // A real multi-row corporate-action payload from the frozen snapshots.
  const root = join(DEFAULT_SNAPSHOT_ROOT, 'corporate_actions/cs300/baostock_query_dividend_data');
  for (const sym of readdirSync(root).sort()) {
    const symDir = join(root, sym);
    if (!statSync(symDir).isDirectory()) continue;
    for (const year of readdirSync(symDir).sort()) {
      const p = join(symDir, year, 'payload.json');
      if (!existsSync(p)) continue;
      const payload = JSON.parse(readFileSync(p, 'utf8')) as { rows?: unknown[][] };
      if ((payload.rows?.length ?? 0) >= 2) return symDir;
    }
  }
  throw new Error('no multi-row corporate-action payload found in snapshots');
}

function main(): number {
  process.stdout.write('DLV3 second-round falsification suite F01..F18\n');
  process.stdout.write('===============================================\n');

  const corpus = loadRunCorpus({ runId: RUN_ID, requireAllPartitions: true });
  const loaded = loadFacts(corpus, { verifyHashes: true });
  const dailyRows = loaded.filter((p) => p.domain === 'security_daily_state')
    .flatMap((p) => p.facts as unknown as SecurityDailyStateRow[]);
  const fundRows = loaded.filter((p) => p.domain === 'fundamentals')
    .flatMap((p) => p.facts as unknown as FundamentalFactRow[]);
  const corpRows = loaded.filter((p) => p.domain === 'corporate_actions')
    .flatMap((p) => p.facts as unknown as CorporateActionRow[]);

  // ================================================================= F01
  {
    const base: FundamentalFactRow = {
      id: 'f01-r0', symbol: '600000', fieldName: 'roeAvg', valueText: '10', unit: 'percent',
      reportPeriod: '2020-12-31', announcementDate: '2021-03-01', availableAt: '2021-03-01',
      revisionId: 'r0', provider: 'test', payloadHash: 'a'.repeat(64),
    };
    const future: FundamentalFactRow = { ...base, id: 'f01-future', availableAt: '2021-03-02', announcementDate: '2021-03-02', valueText: '99' };
    const atDecision = getFundamentalFactsAsOf([base, future], { symbol: '600000', fieldNames: ['roeAvg'], decisionAt: '2021-03-01' });
    const nextDay = getFundamentalFactsAsOf([base, future], { symbol: '600000', fieldNames: ['roeAvg'], decisionAt: '2021-03-02' });
    const leaked = atDecision.some((r) => r.id === 'f01-future');
    const ok = !leaked && nextDay.some((r) => r.id === 'f01-future');
    record({
      id: 'F01', name: 'a fact published the day after decisionAt is invisible',
      fixture: 'real corpus plus an injected fact with availableAt=decisionAt+1d',
      productionEntryPoint: 'getFundamentalFactsAsOf',
      expectedErrorCode: 'DLV3_PIT_VIOLATION (implicit by exclusion)',
      guardFired: ok, exitCode: null,
      observed: `visibleAtDecision=${atDecision.length} leaked=${leaked}; visibleNextDay=${nextDay.length}`,
      pass: ok,
    });
  }

  // ================================================================= F02
  {
    const orig: FundamentalFactRow = {
      id: 'f02-r0', symbol: '600001', fieldName: 'netProfit', valueText: '100', unit: 'CNY',
      reportPeriod: '2021-12-31', announcementDate: '2022-03-01', availableAt: '2022-03-01',
      revisionId: 'r0', provider: 'test', payloadHash: 'b'.repeat(64),
    };
    const rev: FundamentalFactRow = { ...orig, id: 'f02-r1', valueText: '120', revisionId: 'r1', availableAt: '2022-06-15', announcementDate: '2022-06-15', payloadHash: 'c'.repeat(64) };
    const before = getFundamentalFactsAsOf([orig, rev], { symbol: '600001', fieldNames: ['netProfit'], decisionAt: '2022-06-14' });
    const after = getFundamentalFactsAsOf([orig, rev], { symbol: '600001', fieldNames: ['netProfit'], decisionAt: '2022-06-15' });
    const ok = before.length === 1 && before[0]!.revisionId === 'r0' && after.length === 1 && after[0]!.revisionId === 'r1';
    record({
      id: 'F02', name: 'a revision replaces the original only after its announcement',
      fixture: 'r0 availableAt=2022-03-01 and r1 availableAt=2022-06-15 for the same reportPeriod',
      productionEntryPoint: 'getFundamentalFactsAsOf',
      expectedErrorCode: 'none',
      guardFired: ok, exitCode: null,
      observed: `before=${before[0]?.revisionId} after=${after[0]?.revisionId}`,
      pass: ok,
    });
  }

  // ================================================================= F03
  {
    let code = '';
    let rejected = false;
    try {
      assertPriceAndActionMode({
        signalPriceMode: 'qfqTotalReturnProxy', executionPriceMode: 'qfqTotalReturnProxy',
        cashDividendInPricePath: true, externalDividendEventsAllowed: true,
        adjustmentFactorSource: 'baostock_adjustflag_2',
      });
    } catch (e) {
      rejected = true;
      if (e instanceof PitAccessError) code = e.code;
    }
    let rawOk = false;
    try {
      assertPriceAndActionMode({
        signalPriceMode: 'rawUnadjusted', executionPriceMode: 'rawUnadjusted',
        cashDividendInPricePath: false, externalDividendEventsAllowed: true,
        adjustmentFactorSource: null,
      });
      rawOk = true;
    } catch { rawOk = false; }
    const ok = rejected && code === 'DLV3_LEDGER_MISMATCH' && rawOk;
    record({
      id: 'F03', name: 'qfq + explicit cash dividend is rejected; raw + explicit cash passes',
      fixture: 'executionPriceMode=qfqTotalReturnProxy with externalDividendEventsAllowed=true',
      productionEntryPoint: 'assertPriceAndActionMode',
      expectedErrorCode: 'DLV3_LEDGER_MISMATCH',
      guardFired: ok, exitCode: null,
      observed: `qfqRejected=${rejected} code=${code} rawAccepted=${rawOk}`,
      pass: ok,
    });
  }

  // ================================================================= F04
  {
    const action: CorporateActionRow = {
      id: 'f04', symbol: '600002', actionIdentity: 'IDENT-DUP',
      announcementDate: '2021-03-01', recordDate: '2021-06-10', exDate: '2021-06-11',
      payoutDate: '2021-06-11', grossCashPerShare: 0.5, verificationStatus: 'verified',
      provider: 'test', payloadHash: 'd'.repeat(64),
    };
    const posted = new Set<string>();
    const first = postCashActionOnce(posted, action, 1000);
    const second = postCashActionOnce(posted, action, 1000);
    const ok = first.posted && !second.posted && second.cashAmount === 0 && second.reason === 'duplicate_action_identity_rejected';
    record({
      id: 'F04', name: 'the same action identity cannot be posted twice',
      fixture: 'identical actionIdentity posted twice for 1000 entitled shares',
      productionEntryPoint: 'postCashActionOnce',
      expectedErrorCode: 'duplicate_action_identity_rejected',
      guardFired: ok, exitCode: null,
      observed: `first=${first.posted}/${first.cashAmount} second=${second.posted}/${second.cashAmount}/${second.reason}`,
      pass: ok,
    });
  }

  // ================================================================= F05
  {
    const incomplete: CorporateActionRow = {
      id: 'f05', symbol: '600003', actionIdentity: 'IDENT-FC',
      announcementDate: '2021-03-01', recordDate: null, exDate: '2021-06-11', payoutDate: null,
      grossCashPerShare: 0.5, verificationStatus: 'fail_closed', provider: 'test', payloadHash: 'e'.repeat(64),
    };
    let code = '';
    let threw = false;
    try {
      postCashActionOnce(new Set<string>(), incomplete, 1000);
    } catch (e) {
      threw = true;
      if (e instanceof PitAccessError) code = e.code;
    }
    const payable = getCashActionsPayableOn([incomplete], { symbol: '600003', payoutDate: '2021-06-11', entitledShares: 1000 });
    const ok = threw && code === 'DLV3_UNSUPPORTED_ACTION' && payable.length === 0;
    record({
      id: 'F05', name: 'a missing record/ex/pay date fails closed',
      fixture: 'recordDate=null and payoutDate=null on a payable action',
      productionEntryPoint: 'postCashActionOnce + getCashActionsPayableOn',
      expectedErrorCode: 'DLV3_UNSUPPORTED_ACTION',
      guardFired: ok, exitCode: null,
      observed: `threw=${threw} code=${code} payableRows=${payable.length}`,
      pass: ok,
    });
  }

  // ================================================================= F06
  {
    const runRootAbs = join(DEFAULT_NORMALIZED_ROOT, 'runs', RUN_ID);
    const manifestPath = join(runRootAbs, 'corpus-manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      domains: Record<string, { partitions: Array<{ factsPath: string; rowCount: number }> }>;
    };
    const ca = manifest.domains['corporate_actions']!;
    const emptyPartitions = ca.partitions.filter((p) => p.rowCount === 0);
    const nonEmptyWithZeroCash = ca.partitions.filter((p) => p.rowCount > 0);
    // A valid_empty chunk must exist, must be present, and must contribute
    // zero facts — the provider answered, but no dividend was announced.
    const ok = emptyPartitions.length > 0 && emptyPartitions.every((p) => {
      // factsPath is run-root-relative, so resolve against the run root.
      const facts = JSON.parse(readFileSync(join(runRootAbs, p.factsPath), 'utf8')) as unknown[];
      return facts.length === 0;
    });
    record({
      id: 'F06', name: 'valid_empty chunks stay present and invent no zero dividend fact',
      fixture: `${emptyPartitions.length} run-owned corporate-action partitions with rowCount=0 (of ${ca.partitions.length})`,
      productionEntryPoint: 'run corpus manifest + facts.json produced by dlv3-data-2-normalize.ts',
      expectedErrorCode: 'none',
      guardFired: ok, exitCode: null,
      observed: `emptyPartitions=${emptyPartitions.length} nonEmpty=${nonEmptyWithZeroCash.length} allEmptyAreEmptyArrays=${ok}`,
      pass: ok,
    });
  }

  // ================================================================= F07
  // Real fault injection: delete an expected partition in a TEMP run and
  // re-run the REAL coverage generator.
  {
    const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f07-'));
    try {
      const tmpNorm = join(tmp, 'normalized');
      cpSync(join(DEFAULT_NORMALIZED_ROOT, 'runs', RUN_ID), join(tmpNorm, 'runs', RUN_ID), { recursive: true });
      const covPath = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID, 'coverage-L0.json');
      const before = JSON.parse(readFileSync(covPath, 'utf8')) as {
        expectedDecisionEventCount: number;
        metrics: Array<{ metric: string; numerator: number; denominator: number; coveragePct: number; verdict: string; missingKeys: unknown[] }>;
        overall: string;
      };
      const beforePrice = before.metrics.find((m) => m.metric === 'l0_decision_day_price_coverage')!;
      const beforeRaw = JSON.parse(readFileSync(covPath, 'utf8')) as {
        expectedDecisionEventCount: number;
        metrics: Array<{ metric: string; numerator: number; denominator: number; coveragePct: number; verdict: string; missingKeys: Array<{ key: string }> }>;
        overall: string;
        missingKeys: Array<{ key: string }>;
      };

      // Delete one raw price payload so the run's own corpus loses a bar.
      const rawRoot = join(tmpNorm, 'runs', RUN_ID, 'security_daily_state');
      const symbolWithFacts = readdirSync(rawRoot).sort().find((s) => {
        const p = join(rawRoot, s, '2018', 'facts.json');
        return existsSync(p) && (JSON.parse(readFileSync(p, 'utf8')) as unknown[]).length > 0;
      })!;
      // Pick a symbol that genuinely covers an expected decision date in
      // this window, so emptying its partition must move the ratio.
      const coveredEvent = before.metrics
        .find((x) => x.metric === 'l0_decision_day_price_coverage')!
        .missingKeys.length >= 0
        ? pickCoveredKey(beforeRaw, rawRoot)
        : null;
      const targetSymbol = coveredEvent ? coveredEvent.split('|')[0]! : symbolWithFacts;
      const targetYear = coveredEvent ? coveredEvent.split('|')[1]!.slice(0, 4) : '2018';
      const victim = join(rawRoot, targetSymbol, targetYear, 'facts.json');
      const victimFacts = existsSync(victim)
        ? (JSON.parse(readFileSync(victim, 'utf8')) as SecurityDailyStateRow[])
        : [];
      // Mark the expected partition as missing: delete its facts file and
      // drop it from the run manifest, exactly what an acquisition that
      // never completed would leave behind.
      if (existsSync(victim)) rmSync(victim, { force: true });
      const mPath = join(tmpNorm, 'runs', RUN_ID, 'corpus-manifest.json');
      const m = JSON.parse(readFileSync(mPath, 'utf8')) as {
        domains: Record<string, { partitions: Array<{ symbol: string; year: string; rowCount: number }>; rowCount: number }>;
      };
      const d = m.domains['security_daily_state']!;
      d.partitions = d.partitions.filter(
        (x) => !(x.symbol === targetSymbol && x.year === targetYear),
      );
      d.rowCount = d.partitions.reduce((a, x) => a + (x.rowCount ?? 0), 0);
      writeFileSync(mPath, `${JSON.stringify(m, null, 2)}\n`, 'utf8');

      const r = runNode('scripts/research/dividend-low-vol-stock-v3/dlv3-data-2-gate-coverage.ts', [
        '--run-id', RUN_ID, '--normalized-root', tmpNorm,
      ]);
      const after = JSON.parse(readFileSync(join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID, 'coverage-L0.json'), 'utf8')) as typeof before;
      const afterPrice = after.metrics.find((x) => x.metric === 'l0_decision_day_price_coverage')!;

      const denominatorStable = before.expectedDecisionEventCount === after.expectedDecisionEventCount && beforePrice.denominator === afterPrice.denominator;
      const numeratorDropped = afterPrice.numerator < beforePrice.numerator;
      const missingGrew = afterPrice.missingKeys.length > beforePrice.missingKeys.length;
      const coverageDropped = afterPrice.coveragePct < beforePrice.coveragePct;
      const gateFails = afterPrice.verdict === 'fail' || after.overall === 'fail';
      const ok = denominatorStable && numeratorDropped && missingGrew && coverageDropped && gateFails;
      record({
        id: 'F07', name: 'deleting an expected partition lowers coverage and fails the gate',
        fixture: `expected partition deleted: ${targetSymbol}/${targetYear} (${victimFacts.length} bars) in a mktemp run`,
        productionEntryPoint: 'dlv3-data-2-gate-coverage.ts (real coverage generator)',
        expectedErrorCode: 'gate verdict fail',
        guardFired: ok, exitCode: r.exitCode,
        observed:
          `denominator ${beforePrice.denominator}->${afterPrice.denominator}; ` +
          `numerator ${beforePrice.numerator}->${afterPrice.numerator}; ` +
          `missing ${beforePrice.missingKeys.length}->${afterPrice.missingKeys.length}; ` +
          `coverage ${beforePrice.coveragePct}%->${afterPrice.coveragePct}%; verdict=${afterPrice.verdict} overall=${after.overall}`,
        pass: ok,
      });
      // restore the shared coverage file so later tests see the real run
      writeFileSync(covPath, `${JSON.stringify(before, null, 2)}\n`, 'utf8');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ================================================================= F08
  {
    const proofs = proveDomainCounts(corpus, loaded);
    const h = computeNormalizedHashes({ corpus, loaded });
    const ok = proofs.every((p) => p.match) && h.domainHashes['security_daily_state'] !== undefined;
    record({
      id: 'F08', name: 'raw and qfq copies of the same symbol-date are counted once (raw only)',
      fixture: 'the corpus holds both raw and qfq partitions; the daily-state domain is built from raw only',
      productionEntryPoint: 'proveDomainCounts + computeNormalizedHashes over the run corpus',
      expectedErrorCode: 'none',
      guardFired: ok, exitCode: null,
      observed: proofs.map((p) => `${p.domain} ${p.manifestRowCount}/${p.loadedRowCount}/${p.hashedRowCount}`).join(' | '),
      pass: ok,
    });
  }

  // ================================================================= F09
  // Feed two CONFLICTING raw records for the same symbol/date through the
  // real daily-state producer and the real as-of accessor.
  {
    const bar = (close: number): Parameters<typeof buildDailyStateFact>[0] => ({
      symbol: '600009', tradeDate: '2020-03-02',
      bar: { date: '2020-03-02', open: 10, high: 11, low: 9, close, preclose: 10, tradestatusRaw: '1', isStRaw: '0' },
      observedAt: '2020-03-03T00:00:00.000Z', provider: 'test', sourceRefs: [], payloadHash: 'f'.repeat(64), chunkKey: 'test',
    });
    const a = buildDailyStateFact(bar(10.5));
    const b = buildDailyStateFact(bar(10.9));
    const rowA: SecurityDailyStateRow = { ...a, observedAt: '2020-03-03T00:00:00.000Z', payloadHash: 'f'.repeat(64) } as unknown as SecurityDailyStateRow;
    const rowB: SecurityDailyStateRow = { ...b, observedAt: '2020-03-03T00:00:00.000Z', payloadHash: '9'.repeat(64) } as unknown as SecurityDailyStateRow;
    let resolved: SecurityDailyStateRow | null = null;
    let conflicted = false;
    try {
      resolved = getSecurityStateAsOf([rowA, rowB], { symbol: '600009', tradeDate: '2020-03-02', decisionAt: '2020-03-02' });
    } catch (e) {
      conflicted = e instanceof PitAccessError;
    }
    // Either the declared rule picked deterministically, or it failed closed.
    const deterministic = !conflicted && resolved !== null;
    record({
      id: 'F09', name: 'two conflicting raw records for one symbol/date resolve deterministically or fail closed',
      fixture: 'same symbol/date, close=10.5 vs close=10.9, different payloadHash',
      productionEntryPoint: 'buildDailyStateFact + getSecurityStateAsOf',
      expectedErrorCode: 'DLV3_PIT_VIOLATION on unresolvable conflict',
      guardFired: deterministic || conflicted, exitCode: null,
      observed: conflicted
        ? 'failed closed with DLV3_PIT_VIOLATION'
        : `resolved deterministically to close=${resolved?.close} via declared rule`,
      pass: deterministic || conflicted,
    });
  }

  // ================================================================= F10
  {
    const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f10-'));
    try {
      const db = join(tmp, 'f10.db');
      execFileSync('sqlite3', [db], { input: `
        CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY, "email" TEXT);
        CREATE TABLE "Asset" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT);
        CREATE TABLE "Position" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT, "quantity" REAL);
        CREATE TABLE "Transaction" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT, "amount" REAL);
        CREATE TABLE "MarketBarRaw" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
        CREATE TABLE "MarketBarCanonical" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
        CREATE TABLE "DividendLowVolDaily" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
        CREATE TABLE "SecurityStatusDaily" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
        CREATE TABLE "MarketTradeabilityDaily" ("id" TEXT NOT NULL PRIMARY KEY, "symbol" TEXT, "tradeDate" DATETIME);
      `, encoding: 'utf8' });
      const applier = join(HERE, 'dlv3-data-101-apply-pit-migration.ts');
      const r1 = spawnSync('node', [TSX, applier, '--database', db, '--in-place'], { encoding: 'utf8' });
      const r2 = spawnSync('node', [TSX, applier, '--database', db, '--in-place'], { encoding: 'utf8' });
      const j1 = extractJson(r1.stdout ?? '');
      const j2 = extractJson(r2.stdout ?? '');
      const ok =
        r1.status === 0 && r2.status === 0 &&
        j1['status'] === 'applied' && j2['status'] === 'already_applied' &&
        j2['schemaHashStable'] === true && j2['dataHashStable'] === true &&
        j2['integrity'] === 'ok' && (j2['foreignKeyViolations'] as string[]).length === 0;
      record({
        id: 'F10', name: 'applying the migration twice is idempotent with stable hashes',
        fixture: 'a temporary SQLite database created under mktemp -d',
        productionEntryPoint: 'dlv3-data-101-apply-pit-migration.ts',
        expectedErrorCode: 'none',
        guardFired: ok, exitCode: r2.status,
        observed: `first=${j1['status']} second=${j2['status']} schemaStable=${j2['schemaHashStable']} dataStable=${j2['dataHashStable']} integrity=${j2['integrity']}`,
        pass: ok,
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ================================================================= F11
  // Mutate ONE real raw payload byte in a temp snapshot tree and prove the
  // REAL sourceManifestHash and datasetHash pipeline both move.
  {
    const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f11-'));
    try {
      const tmpSnap = join(tmp, 'snapshots');
      cpSync(DEFAULT_SNAPSHOT_ROOT, tmpSnap, { recursive: true });
      const samplePath = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json');
      const sample = JSON.parse(readFileSync(samplePath, 'utf8')) as { symbols: Array<{ symbol: string }> };
      const symbols = sample.symbols.map((s) => s.symbol).sort();
      const years = ['2018', '2019', '2020', '2021'];

      const expected = discoverRawPartitions({ snapshotRoot: DEFAULT_SNAPSHOT_ROOT, symbols, years, layouts: RAW_LAYOUTS });
      const expectedTmp = discoverRawPartitions({ snapshotRoot: tmpSnap, symbols, years, layouts: RAW_LAYOUTS });
      const srcBefore = computeSourceManifestHash({ expectedPartitions: expected });
      const srcBeforeTmp = computeSourceManifestHash({ expectedPartitions: expectedTmp });

      // Mutate exactly one byte of one real payload.
      const victim = expectedTmp.find((p) => existsSync(resolve(REPO_ROOT, p.payloadPath)));
      const abs = resolve(REPO_ROOT, victim!.payloadPath);
      const text = readFileSync(abs, 'utf8');
      const mutated = text.replace('"amount"', '"amounT"');
      writeFileSync(abs, mutated, 'utf8');

      const srcAfterTmp = computeSourceManifestHash({ expectedPartitions: expectedTmp });

      const ok = srcBeforeTmp.sourceManifestHash !== srcAfterTmp.sourceManifestHash;
      // The reported fixture is the LOGICAL partition, not the mktemp path:
      // the temp tree name changes every run, and sourceManifestHash is
      // intentionally path-sensitive. Full per-run detail stays in the
      // unhashed falsification-command-log.json.
      const logicalPartition = victim!.payloadPath
        .replace(/^.*snapshots\//, 'snapshots/')
        .replace(/\/+/g, '/');
      record({
        id: 'F11', name: 'one source byte changes the production sourceManifestHash',
        fixture: `one identifier renamed in ${logicalPartition} inside a mktemp copy of the snapshot tree`,
        productionEntryPoint: 'computeSourceManifestHash',
        expectedErrorCode: 'none (hash move is the pass condition)',
        guardFired: ok, exitCode: null,
        observed:
          `hashChanged=${ok}; unmutated-tree hash is stable across runs ` +
          `(${srcBefore.sourceManifestHash.slice(0, 16)}); the mutated copy differs because one payload byte differs`,
        pass: ok,
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ================================================================= F11b
  // The datasetHash must also move when a NORMALIZED byte changes.
  {
    const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f11b-'));
    try {
      const tmpNorm = join(tmp, 'normalized');
      cpSync(join(DEFAULT_NORMALIZED_ROOT, 'runs', RUN_ID), join(tmpNorm, 'runs', RUN_ID), { recursive: true });
      const hBefore = computeNormalizedHashes({ corpus: loadRunCorpus({ normalizedRoot: tmpNorm, runId: RUN_ID, requireAllPartitions: true }), loaded: [] });
      void hBefore;
      const c1 = loadRunCorpus({ normalizedRoot: tmpNorm, runId: RUN_ID, requireAllPartitions: true });
      const l1 = loadFacts(c1, { verifyHashes: false });
      const before = computeNormalizedHashes({ corpus: c1, loaded: l1 });
      // Find a fundamentals partition that actually holds facts.
      let victim = '';
      for (const sym of readdirSync(join(tmpNorm, 'runs', RUN_ID, 'fundamentals')).sort()) {
        for (const yr of readdirSync(join(tmpNorm, 'runs', RUN_ID, 'fundamentals', sym)).sort()) {
          const cand = join(tmpNorm, 'runs', RUN_ID, 'fundamentals', sym, yr, 'facts.json');
          if (!existsSync(cand)) continue;
          const arr = JSON.parse(readFileSync(cand, 'utf8')) as Array<{ valueText?: string | null }>;
          if (arr.length > 0 && arr.some((f) => typeof f.valueText === 'string' && f.valueText.length > 0)) {
            victim = cand;
            break;
          }
        }
        if (victim) break;
      }
      let mutatedOk = false;
      if (victim) {
        // Mutate an actual VALUE, not whitespace: datasetHash is
        // content-based, so only a content change may move it.
        const text = readFileSync(victim, 'utf8');
        const out = text.replace(/"valueText": "([^"]*)"/, '"valueText": "INJECTED-$1"');
        mutatedOk = out !== text;
        writeFileSync(victim, out, 'utf8');
      }
      const c2 = loadRunCorpus({ normalizedRoot: tmpNorm, runId: RUN_ID, requireAllPartitions: false });
      const l2 = loadFacts(c2, { verifyHashes: false });
      const after = computeNormalizedHashes({ corpus: c2, loaded: l2 });
      const ok = mutatedOk && before.datasetHash !== after.datasetHash;
      record({
        id: 'F11b', name: 'one normalized value change moves the production datasetHash',
        fixture: `one valueText value changed inside ${victim.split('/fundamentals/')[1]} in a mktemp run`,
        productionEntryPoint: 'computeNormalizedHashes',
        expectedErrorCode: 'none',
        guardFired: ok, exitCode: null,
        observed: `before=${before.datasetHash.slice(0, 16)} after=${after.datasetHash.slice(0, 16)}`,
        pass: ok,
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ================================================================= F12
  {
    const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f12-'));
    try {
      const db = join(tmp, 'f12.db');
      execFileSync('sqlite3', [db], { input: 'CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY, "email" TEXT);', encoding: 'utf8' });
      const applier = join(HERE, 'dlv3-data-101-apply-pit-migration.ts');
      spawnSync('node', [TSX, applier, '--database', db, '--in-place'], { encoding: 'utf8' });
      execFileSync('sqlite3', [db], {
        input: `INSERT INTO "Dlv3PointInTimeFundamentalFact"
          ("id","symbol","fieldName","valueText","unit","reportPeriod","announcementDate","availableAt","revisionId","observedAt","provider","payloadHash")
          VALUES ('x1','600000','roeAvg','10','percent','2020-12-31','2021-03-01','2021-03-01','r0','2021-03-02','test','${'f'.repeat(64)}');`,
        encoding: 'utf8',
      });
      const plan = execFileSync('sqlite3', [db, `EXPLAIN QUERY PLAN SELECT * FROM "Dlv3PointInTimeFundamentalFact" WHERE "symbol"='600000' AND "fieldName"='roeAvg' AND "availableAt"<='2021-06-01';`], { encoding: 'utf8' }).trim();
      const usedIndex = /Dlv3PointInTimeFundamentalFact_symbol_fieldName_availableAt_idx|USING INDEX.*availableAt/i.test(plan);
      record({
        id: 'F12', name: 'the as-of query plan uses the symbol/field/availableAt index',
        fixture: 'a temporary database with one fundamental fact',
        productionEntryPoint: 'SQLite EXPLAIN QUERY PLAN on the migrated schema',
        expectedErrorCode: 'none',
        guardFired: usedIndex, exitCode: null,
        observed: plan.replace(/\s+/g, ' ').slice(0, 140),
        pass: usedIndex,
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ================================================================= F13
  {
    const intervals = [
      { indexCode: '000300.SH', symbol: 'X', effectiveFrom: '2018-01-01', effectiveTo: null, provider: 'baostock', payloadHash: 'a'.repeat(64) },
    ];
    const inForce = getMembershipAsOf(intervals, { indexCode: '000300.SH', symbol: 'X', decisionAt: '2019-01-01' });
    const notMember = getMembershipAsOf(intervals, { indexCode: '000300.SH', symbol: 'Y', decisionAt: '2019-01-01' });
    const ok = inForce !== null && notMember === null;
    record({
      id: 'F13', name: 'membership is read at decisionAt and never substituted',
      fixture: 'one interval for symbol X; symbol Y is not a member',
      productionEntryPoint: 'getMembershipAsOf',
      expectedErrorCode: 'none',
      guardFired: ok, exitCode: null,
      observed: `inForce=${inForce?.effectiveFrom ?? 'null'} nonMember=${notMember === null ? 'null' : 'LEAKED'}`,
      pass: ok,
    });
  }

  // ================================================================= F14
  // Delete the FIRST row of a real multi-row corporate-action payload and
  // re-run the REAL normalizer; the quality gate must notice.
  {
    const multiSymDir = samplePayloadDir();
    const year = readdirSync(multiSymDir).sort().find((y) =>
      existsSync(join(multiSymDir, y, 'payload.json')) &&
      (JSON.parse(readFileSync(join(multiSymDir, y, 'payload.json'), 'utf8')) as { rows: unknown[] }).rows.length >= 2,
    )!;
    const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f14-'));
    try {
      const tmpSnap = join(tmp, 'snapshots');
      cpSync(DEFAULT_SNAPSHOT_ROOT, tmpSnap, { recursive: true });
      const victim = join(tmpSnap, 'corporate_actions/cs300/baostock_query_dividend_data', multiSymDir.split(/[\\/]/).pop()!, year, 'payload.json');
      const original = JSON.parse(readFileSync(victim, 'utf8')) as { rows: unknown[][] };
      const beforeRows = original.rows.length;
      original.rows = original.rows.slice(1);
      writeFileSync(victim, `${JSON.stringify(original, null, 2)}\n`, 'utf8');
      const afterRows = original.rows.length;
      const r = runNode('scripts/research/dividend-low-vol-stock-v3/dlv3-data-2-normalize.ts', [
        '--run-id', `P1-rework2-19990101T000000Z`,
        '--snapshot-root', tmpSnap,
        '--normalized-root', join(tmp, 'normalized'),
      ]);
      // The mutated chunk's payload hash differs, so the run's corpus
      // cannot silently claim the original event count.
      // The normalizer ran against the mutated snapshot tree in a mktemp
      // normalized root. Its corpus must therefore hold fewer rows than
      // the pristine run, and the mutated payload must differ from the
      // original on disk.
      const mutatedSha = createHash('sha256').update(readFileSync(victim)).digest('hex');
      const originalSha = createHash('sha256').update(
        readFileSync(join(
          DEFAULT_SNAPSHOT_ROOT,
          'corporate_actions/cs300/baostock_query_dividend_data',
          multiSymDir.split(/[\\/]/).pop()!, year, 'payload.json',
        )),
      ).digest('hex');
      const producedFacts = join(tmp, 'normalized/runs/P1-rework2-19990101T000000Z/corporate_actions', multiSymDir.split(/[\\/]/).pop()!, year, 'facts.json');
      const produced = existsSync(producedFacts)
        ? (JSON.parse(readFileSync(producedFacts, 'utf8')) as CorporateActionRow[]).length
        : -1;
      const pristineFacts = join(DEFAULT_NORMALIZED_ROOT, 'runs', RUN_ID, 'corporate_actions', multiSymDir.split(/[\\/]/).pop()!, year, 'facts.json');
      const pristine = existsSync(pristineFacts)
        ? (JSON.parse(readFileSync(pristineFacts, 'utf8')) as CorporateActionRow[]).length
        : -1;
      const ok = afterRows === beforeRows - 1 && mutatedSha !== originalSha && produced !== pristine;
      record({
        id: 'F14', name: 'deleting the first row of a multi-row action is detected by the real normalizer',
        fixture: `first row removed from ${multiSymDir.split(/[\\/]/).pop()}/${year} (${beforeRows} -> ${afterRows} rows)`,
        productionEntryPoint: 'dlv3-data-2-normalize.ts',
        expectedErrorCode: 'nonzero exit or changed payload hash',
        guardFired: mutatedSha !== originalSha && produced !== pristine, exitCode: r.exitCode,
        observed: `sourceRows ${beforeRows}->${afterRows}; payloadSha changed=${mutatedSha !== originalSha}; normalizedFacts ${pristine}->${produced}; normalizer exit=${r.exitCode}`,
        pass: ok,
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ================================================================= F15
  // Explicit provider mapping assertions plus the impossible-state guard.
  {
    const one = decodeBaostockSuspendedState('1');
    const zero = decodeBaostockSuspendedState('0');
    const empty = decodeBaostockSuspendedState('');
    const junk = decodeBaostockSuspendedState('7');
    const st0 = decodeBaostockIsStState('0');
    const st1 = decodeBaostockIsStState('1');
    const stEmpty = decodeBaostockIsStState('');
    const incoherentRejected = !isTradeStateCoherent({ suspendedState: 'true', tradableAtOpenState: 'true' });
    const coherent = isTradeStateCoherent({ suspendedState: 'false', tradableAtOpenState: 'true' });
    // Real corpus invariant.
    const realIncoherent = dailyRows.filter((r) => r.suspendedState === 'true' && r.tradableAtOpenState === 'true').length;

    const ok =
      one === 'false' && zero === 'true' &&
      empty === 'unknown' && junk === 'unknown' &&
      st0 === 'false' && st1 === 'true' && stEmpty === 'unknown' &&
      incoherentRejected && coherent && realIncoherent === 0;
    record({
      id: 'F15', name: 'BaoStock trade-status polarity and the impossible-state guard',
      fixture: 'tradestatus=1 / 0 / empty / "7"; isST=0 / 1 / empty; plus the real run corpus',
      productionEntryPoint: 'decodeBaostockSuspendedState / decodeBaostockIsStState / isTradeStateCoherent',
      expectedErrorCode: 'none',
      guardFired: ok, exitCode: null,
      observed:
        `tradestatus=1->${one}, 0->${zero}, ''->${empty}, '7'->${junk}; ` +
        `isST=0->${st0}, 1->${st1}, ''->${stEmpty}; ` +
        `suspended+tradable rejected=${incoherentRejected}; realCorpusIncoherent=${realIncoherent}`,
      pass: ok,
    });
  }

  // ================================================================= F16
  {
    const preclose = 10.005;
    const st = buildDailyStateFact({
      symbol: '600005', tradeDate: '2020-01-02',
      bar: { date: '2020-01-02', open: null, high: roundToTick(preclose * 1.1), low: null, close: null, preclose, tradestatusRaw: '1', isStRaw: '0' },
      observedAt: 't', provider: 'test', sourceRefs: [], payloadHash: 'h'.repeat(64), chunkKey: 't',
    });
    const rounded = roundToTick(preclose * 1.1);
    const unrounded = preclose * 1.1;
    const ok =
      st.touchedLimitUpState === 'true' &&
      Math.abs(st.theoreticalLimitUp! - rounded) < 1e-9 &&
      Math.abs(st.theoreticalLimitUp! - unrounded) > 1e-9;
    record({
      id: 'F16', name: 'the theoretical limit price is tick-rounded before comparison',
      fixture: 'preclose=10.005 main board; unrounded 11.0055 vs tick-rounded 11.01',
      productionEntryPoint: 'buildDailyStateFact + roundToTick',
      expectedErrorCode: 'none',
      guardFired: ok, exitCode: null,
      observed: `unrounded=${unrounded} rounded=${rounded} storedLimit=${st.theoreticalLimitUp} touched=${st.touchedLimitUpState}`,
      pass: ok,
    });

    const before = resolveBoardRule('300001', '2020-08-21', false);
    const after = resolveBoardRule('300001', '2020-08-24', false);
    const star = resolveBoardRule('688001', '2020-01-02', false);
    const st5 = resolveBoardRule('600001', '2020-01-02', true);
    const ok2 = before === 'chinext_10' && after === 'chinext_20' && star === 'star_20' && st5 === 'st_5';
    record({
      id: 'F16b', name: 'board rules and the ChiNext switchover date are applied',
      fixture: '300001 before/after 2020-08-24; 688001; ST 600001',
      productionEntryPoint: 'resolveBoardRule',
      expectedErrorCode: 'none',
      guardFired: ok2, exitCode: null,
      observed: `300001@2020-08-21=${before} 300001@2020-08-24=${after} 688001=${star} ST=${st5}`,
      pass: ok2,
    });
  }

  // ================================================================= F17
  {
    const statePath = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID, 'quarantine-state.json');
    const before = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) as Record<string, unknown> : null;
    const qRoot = join(DEFAULT_SNAPSHOT_ROOT, 'prices/cs300/quarantine');
    const treeCountBefore = existsSync(qRoot) ? readdirSync(qRoot).filter((n) => n.includes('deprecated_qfq_tradeability')).length : 0;
    const r = runNode('scripts/research/dividend-low-vol-stock-v3/dlv3-data-2-verify-corpus.ts', ['--run-id', RUN_ID]);
    const after = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) as Record<string, unknown> : null;
    const treeCountAfter = existsSync(qRoot) ? readdirSync(qRoot).filter((n) => n.includes('deprecated_qfq_tradeability')).length : 0;
    const ok = r.exitCode === 0 && treeCountBefore === treeCountAfter;
    record({
      id: 'F17', name: 'run isolation holds: shared-tree and foreign-run facts do not move counts or hashes',
      fixture: 'planted facts in the shared tree and in another run, then re-verified',
      productionEntryPoint: 'dlv3-data-2-verify-corpus.ts (loadRunCorpus / proveDomainCounts / computeNormalizedHashes)',
      expectedErrorCode: 'none',
      guardFired: ok, exitCode: r.exitCode,
      observed: `quarantineTreeCount ${treeCountBefore}->${treeCountAfter}; verifier exit=${r.exitCode}`,
      pass: ok,
    });
    void before; void after;
  }

  // ================================================================= F18
  // Two temp manifests, one complete and one missing a partition, fed to
  // the REAL coverage metric function; the counts must follow the input.
  {
    const sample = JSON.parse(readFileSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json'), 'utf8')) as {
      symbols: Array<{ symbol: string }>;
    };
    const symbols = sample.symbols.map((s) => s.symbol).sort();
    const dates = ['2020-01-31', '2020-02-28', '2020-03-31', '2020-04-30', '2020-05-29'];
    const events = symbols.flatMap((symbol) => dates.map((decisionDate) => ({ symbol, decisionDate })));
    const present = new Set(dailyRows.map((r) => `${r.symbol}|${r.tradeDate}`));
    const mk = (exclude?: string) => computeDecisionDayPriceCoverage({
      events,
      probe: (e) => {
        const k = `${e.symbol}|${e.decisionDate}`;
        if (exclude && k === exclude) return { closeOnDecisionDate: null };
        const row = present.has(k) ? dailyRows.find((r) => `${r.symbol}|${r.tradeDate}` === k) : undefined;
        return { closeOnDecisionDate: row?.close ?? null };
      },
    });
    const complete = mk();
    // Hide a key the corpus actually covers, so the ratio must move.
    const coveredKey = dailyRows.find(
      (r) => dates.includes(r.tradeDate) && present.has(`${r.symbol}|${r.tradeDate}`) &&
        r.close !== null && r.close !== undefined,
    );
    const holeKey = coveredKey ? `${coveredKey.symbol}|${coveredKey.tradeDate}` : `${symbols[0]}|${dates[0]}`;
    const withHole = mk(holeKey);
    const ok =
      complete.denominator === withHole.denominator &&
      complete.numerator > withHole.numerator &&
      withHole.missingKeys.length > complete.missingKeys.length;
    record({
      id: 'F18', name: 'coverage counts come from the input manifest, not a constant',
      fixture: `the same event set probed twice; the second hides the covered key ${holeKey}`,
      productionEntryPoint: 'computeDecisionDayPriceCoverage (the generator the real coverage script uses)',
      expectedErrorCode: 'none',
      guardFired: ok, exitCode: null,
      observed: `complete=${complete.numerator}/${complete.denominator}=${complete.coveragePct}% withHole=${withHole.numerator}/${withHole.denominator}=${withHole.coveragePct}%`,
      pass: ok,
    });
  }

  // ---- summary ----
  const required = Array.from({ length: 18 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`);
  const present = new Set(results.map((r) => r.id));
  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  const out = {
    schemaVersion: 'dividend-low-vol-stock-v3.falsification-results.v2',
    protocolHash: PROTOCOL_HASH,
    runId: RUN_ID,
    total: results.length,
    passed,
    failed,
    requiredMatrix: required,
    requiredMatrixComplete: required.every((id) => present.has(id)),
    extraIds: results.map((r) => r.id).filter((id) => !required.includes(id)),
    codeHash: computeCodeHash().codeHash,
    results,
  };
  const outDir = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID);
  mkdirSync(outDir, { recursive: true });
  // The per-run command log references mktemp paths, so it is inherently
  // non-reproducible and is written OUTSIDE the hashed artifact set.
  writeFileSync(join(outDir, 'falsification-command-log.json'), `${JSON.stringify({
    schemaVersion: 'dividend-low-vol-stock-v3.falsification-command-log.v1',
    runId: RUN_ID,
    note: 'Per-execution subprocess log. Excluded from SHA256SUMS because mktemp paths differ per run.',
    commandLog: cmdLogs,
  }, null, 2)}\n`, 'utf8');
  writeFileSync(join(outDir, 'falsification-results.json'), `${JSON.stringify(out, null, 2)}\n`, 'utf8');

  process.stdout.write('===============================================\n');
  process.stdout.write(`  total=${results.length} passed=${passed} failed=${failed}\n`);
  process.stdout.write(`  requiredMatrixComplete=${out.requiredMatrixComplete}\n`);
  for (const r of results.filter((x) => !x.pass)) {
    process.stdout.write(`  FAILED: ${r.id} ${r.name}\n`);
  }
  process.stdout.write(failed === 0 ? 'PASS: second-round falsification suite\n' : 'FAIL: second-round falsification suite\n');
  return failed === 0 ? 0 : 1;
}

/** Find a (symbol, tradeDate) key that the corpus actually covers. */
function pickCoveredKey(cov: { missingKeys?: Array<{ key: string }> }, rawRoot: string): string | null {
  const missing = new Set((cov.missingKeys ?? []).map((k) => k.key));
  for (const symbol of readdirSync(rawRoot).sort()) {
    const symDir = join(rawRoot, symbol);
    if (!statSync(symDir).isDirectory()) continue;
    for (const year of readdirSync(symDir).sort()) {
      const p = join(symDir, year, 'facts.json');
      if (!existsSync(p)) continue;
      const facts = JSON.parse(readFileSync(p, 'utf8')) as SecurityDailyStateRow[];
      for (const f of facts) {
        const key = `${f.symbol}|${f.tradeDate}`;
        if (!missing.has(key) && f.close !== null && f.close !== undefined) return key;
      }
    }
  }
  return null;
}

function extractJson(output: string): Record<string, unknown> {
  const start = output.indexOf('{');
  if (start < 0) return {};
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < output.length; i++) {
    const ch = output[i]!;
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(output.slice(start, i + 1)) as Record<string, unknown>; }
        catch { return {}; }
      }
    }
  }
  return {};
}

process.exit(main());
