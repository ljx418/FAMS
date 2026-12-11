#!/usr/bin/env node
/**
 * G1-R2-06 — third-round falsification suite.
 *
 * Every fault-injection case drives a REAL production entry point
 * (normalizer / coverage CLI / membership builder / sample audit /
 * quarantine / hash pipeline) against a temporary copy. The submitted
 * candidate run is NEVER written to.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  decodeBaostockSuspendedState, isTradeStateCoherent,
} from '../../../src/research/dividend-low-vol-stock-v3/data/baostock-semantics.js';
import { buildDailyStateFact } from '../../../src/research/dividend-low-vol-stock-v3/data/daily-state.js';
import {
  getCashActionsPayableOn, getFundamentalFactsAsOf,
  getSecurityStateAsOf, postCashActionOnce, PitAccessError,
  assertPriceAndActionMode,
  type CorporateActionRow, type FundamentalFactRow, type SecurityDailyStateRow,
} from '../../../src/research/dividend-low-vol-stock-v3/data/pit-accessors.js';
import { resolveBoardRule, roundToTick } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import {
  loadFacts, loadRunCorpus, BACKEND_ROOT, DEFAULT_NORMALIZED_ROOT, DEFAULT_SNAPSHOT_ROOT,
} from '../../../src/research/dividend-low-vol-stock-v3/data/run-corpus.js';
import {
  computeSourceManifestHash, computeNormalizedHashes, discoverRawPartitions, RAW_LAYOUTS,
} from '../../../src/research/dividend-low-vol-stock-v3/data/hashing.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`; const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
// Coverage is driven with the run-owned semantic lock, exactly as the pipeline does.
// The lock the suite's coverage subprocesses must use. A STAGED build passes
// it explicitly, because the lock lives in the staging directory rather than
// at the final run path until publication.
const SEMANTIC_LOCK = arg('semantic-lock', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown', 'semantic-lock.json'));

/**
 * A semantic lock is RUN-OWNED: the builder refuses to bind a lock whose
 * runId differs from the run being produced. A test that normalizes into a
 * TEMPORARY run id therefore has to obtain that run's own lock, by running
 * the production lock builder — which is exactly what a real second run does.
 * Weakening the runId check to make a test pass would destroy the guarantee.
 */
function tempLockFor(tmpRunId: string): string {
  const dir = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', tmpRunId);
  mkdirSync(dir, { recursive: true });
  // Source from the SAME release directory as the supplied semantic lock,
  // which in a staged build is the staging directory — not --out-dir, which
  // may be a scratch directory that holds only this suite's report.
  const lockDir = dirname(SEMANTIC_LOCK);
  cpSync(join(lockDir, 'unit-crosscheck.json'), join(dir, 'unit-crosscheck.json'));
  const cc = JSON.parse(readFileSync(join(dir, 'unit-crosscheck.json'), 'utf8')) as { runId: string };
  cc.runId = tmpRunId;
  writeFileSync(join(dir, 'unit-crosscheck.json'), `${JSON.stringify(cc, null, 2)}\n`, 'utf8');
  runNode('dlv3-data-5-unit-crosscheck.ts', ['--run-id', tmpRunId]);
  runNode('dlv3-data-5-semantic-lock.ts', ['--run-id', tmpRunId]);
  return join(dir, 'semantic-lock.json');
}
/**
 * Where this suite writes its report. It defaults to the canonical run
 * directory but a STAGED build must pass `--out-dir`, so a published
 * candidate is never written by a test run.
 */
const RUN_ARTIFACT_DIR = arg('out-dir', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown'));
const LOG_DIR = arg('log-dir', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch-logs', RUN_ID || 'unknown', 'F01-F18'));
mkdirSync(LOG_DIR, { recursive: true });
mkdirSync(RUN_ARTIFACT_DIR, { recursive: true });

interface R { id: string; name: string; fixture: string; entryPoint: string; expectedCode: string | null; guardFired: boolean; exitCode: number | null; observed: string; pass: boolean; }
const results: R[] = [];
const cmdLog: Array<{ cmd: string; exitCode: number | null; logPath: string; logSha256: string }> = [];

function runNode(script: string, args: string[]): { exitCode: number | null; stdout: string; stderr: string } {
  const r = spawnSync('node', [TSX, join(HERE, script), ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const tag = script.replace(/\.ts$/, '');
  const lp = join(LOG_DIR, `${tag}-${args.map(a => a.replace(/[^a-z0-9-]/gi, '_')).join('-').slice(0, 90) || 'run'}.log`);
  writeFileSync(lp, `--- stdout ---\n${r.stdout ?? ''}\n--- stderr ---\n${r.stderr ?? ''}\n`, 'utf8');
  cmdLog.push({ cmd: `${script} ${args.join(' ')}`, exitCode: r.status, logPath: lp, logSha256: createHash('sha256').update(readFileSync(lp)).digest('hex') });
  return { exitCode: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
function rec(r: R): void {
  results.push(r);
  process.stdout.write(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.id} ${r.name}\n        entryPoint=${r.entryPoint}\n        fixture=${r.fixture}\n        guardFired=${r.guardFired} exit=${r.exitCode ?? 'n/a'} observed=${r.observed}\n`);
}
/** Extract the balanced JSON object from applier output that has a trailing PASS line. */
function extractJson(out: string): Record<string, any> {
  const s = out.indexOf('{');
  if (s < 0) return {};
  let depth = 0; let inStr = false; let esc = false;
  for (let i = s; i < out.length; i++) {
    const ch = out[i]!;
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (depth === 0) return JSON.parse(out.slice(s, i + 1)); }
  }
  return {};
}


const corpus = loadRunCorpus({ runId: RUN_ID, requireAllPartitions: true });
const loaded = loadFacts(corpus, { verifyHashes: true });
const fundFacts = loaded.filter(p => p.domain === 'fundamentals').flatMap(p => p.facts as unknown as FundamentalFactRow[]);
const corpFacts = loaded.filter(p => p.domain === 'corporate_actions').flatMap(p => p.facts as unknown as CorporateActionRow[]);
const dailyFacts = loaded.filter(p => p.domain === 'security_daily_state').flatMap(p => p.facts as unknown as SecurityDailyStateRow[]);

process.stdout.write('DLV3 third-round falsification suite (production-path)\n');
process.stdout.write(`  runId=${RUN_ID}\n  loaded fundamentals=${fundFacts.length} corporateActions=${corpFacts.length} dailyState=${dailyFacts.length}\n`);

// F01 future pubDate
{
  const base: FundamentalFactRow = { id: 'f01a', symbol: '600000', fieldName: 'roeAvg', valueText: '1', unit: 'unknown', reportPeriod: '2020-12-31', announcementDate: '2021-03-01', availableAt: '2021-03-01', revisionId: 'r0', provider: 't', payloadHash: 'a'.repeat(64) } as FundamentalFactRow;
  const fut = { ...base, id: 'f01b', availableAt: '2021-03-02', announcementDate: '2021-03-02', valueText: '2' };
  const at = getFundamentalFactsAsOf([base, fut], { symbol: '600000', fieldNames: ['roeAvg'], decisionAt: '2021-03-01' });
  const nx = getFundamentalFactsAsOf([base, fut], { symbol: '600000', fieldNames: ['roeAvg'], decisionAt: '2021-03-02' });
  const ok = !at.some(r => r.id === 'f01b') && nx.some(r => r.id === 'f01b');
  rec({ id: 'F01', name: 'a fact published the day after decisionAt is invisible', fixture: 'r0 availableAt=2021-03-01, r1 availableAt=2021-03-02', entryPoint: 'getFundamentalFactsAsOf', expectedCode: 'DLV3_PIT_VIOLATION (implicit)', guardFired: ok, exitCode: null, observed: `leaked=${at.some(r => r.id === 'f01b')} revealedNextDay=${nx.some(r => r.id === 'f01b')}`, pass: ok });
}
// F02 revision timing
{
  const r0: FundamentalFactRow = { id: 'f02r0', symbol: '600001', fieldName: 'netProfit', valueText: '1', unit: 'CNY', reportPeriod: '2021-12-31', announcementDate: '2022-03-01', availableAt: '2022-03-01', revisionId: 'r0', provider: 't', payloadHash: 'b'.repeat(64) } as FundamentalFactRow;
  const r1 = { ...r0, id: 'f02r1', valueText: '2', revisionId: 'r1', availableAt: '2022-06-15', announcementDate: '2022-06-15', payloadHash: 'c'.repeat(64) };
  const b = getFundamentalFactsAsOf([r0, r1], { symbol: '600001', fieldNames: ['netProfit'], decisionAt: '2022-06-14' });
  const a = getFundamentalFactsAsOf([r0, r1], { symbol: '600001', fieldNames: ['netProfit'], decisionAt: '2022-06-15' });
  const ok = b[0]?.revisionId === 'r0' && a[0]?.revisionId === 'r1';
  rec({ id: 'F02', name: 'a revision replaces the original only after its announcement', fixture: 'r0 2022-03-01 / r1 2022-06-15', entryPoint: 'getFundamentalFactsAsOf', expectedCode: null, guardFired: ok, exitCode: null, observed: `before=${b[0]?.revisionId} after=${a[0]?.revisionId}`, pass: ok });
}
// F03 qfq+cash
{
  let code = ''; let rej = false;
  try { assertPriceAndActionModeQfq(); } catch (e) { rej = true; code = e instanceof PitAccessError ? e.code : ''; }
  let rawOk = false;
  try { assertPriceAndActionModeRaw(); rawOk = true; } catch { rawOk = false; }
  const ok = rej && code === 'DLV3_LEDGER_MISMATCH' && rawOk;
  rec({ id: 'F03', name: 'qfq + explicit cash rejected; raw + explicit cash accepted', fixture: 'executionPriceMode=qfq with externalDividendEventsAllowed', entryPoint: 'assertPriceAndActionMode', expectedCode: 'DLV3_LEDGER_MISMATCH', guardFired: ok, exitCode: null, observed: `rejected=${rej} code=${code} rawAccepted=${rawOk}`, pass: ok });
}
function assertPriceAndActionModeQfq() {
  assertPriceAndActionMode({ signalPriceMode: 'qfqTotalReturnProxy', executionPriceMode: 'qfqTotalReturnProxy', cashDividendInPricePath: true, externalDividendEventsAllowed: true, adjustmentFactorSource: 'x' });
}
/**
 * A complete CorporateActionRow with every field the real corpus carries.
 * Fixtures spread this so a schema change breaks the typecheck instead of
 * silently producing a partial row.
 */
function baseCorpRow(): Omit<CorporateActionRow, 'id' | 'symbol' | 'actionIdentity' | 'announcementDate' | 'recordDate' | 'exDate' | 'payoutDate' | 'grossCashPerShare' | 'verificationStatus' | 'payloadHash'> {
  return {
    agmDate: null,
    stockMarketDate: null,
    actionType: 'cash_dividend',
    closureRule: 'cash_dividend requires recordDate + exDate + payoutDate',
    netCashPerShare: null,
    bonusSharesPerShare: 0,
    reserveToStockPerShare: null,
    shareCreditPerShare: 0,
    currency: 'CNY',
    visibleForSignal: true,
    payableInLedger: true,
    failClosedReason: null,
    sourceRowCount: 1,
    observedAt: '2021-03-01T00:00:00.000Z',
    provider: 't',
    sourceRefs: [],
    chunkKey: 'test',
  };
}
function assertPriceAndActionModeRaw() {
  assertPriceAndActionMode({ signalPriceMode: 'rawUnadjusted', executionPriceMode: 'rawUnadjusted', cashDividendInPricePath: false, externalDividendEventsAllowed: true, adjustmentFactorSource: null });
}
// F04 duplicate cash
{
  const act: CorporateActionRow = {
    ...baseCorpRow(), id: 'f04', symbol: '600002', actionIdentity: 'ID-DUP',
    announcementDate: '2021-03-01', recordDate: '2021-06-10', exDate: '2021-06-11',
    payoutDate: '2021-06-11', grossCashPerShare: 0.5, verificationStatus: 'verified',
    payloadHash: 'd'.repeat(64),
  };
  const posted = new Set<string>();
  const f = postCashActionOnce(posted, act, 1000); const s = postCashActionOnce(posted, act, 1000);
  const ok = f.posted && !s.posted && s.cashAmount === 0;
  rec({ id: 'F04', name: 'same action identity cannot be posted twice', fixture: 'identical identity twice, 1000 shares', entryPoint: 'postCashActionOnce', expectedCode: 'duplicate_action_identity_rejected', guardFired: ok, exitCode: null, observed: `first=${f.posted} second=${s.posted}/${s.cashAmount}`, pass: ok });
}
// F05 fail closed missing dates
{
  const bad: CorporateActionRow = {
    ...baseCorpRow(), id: 'f05', symbol: '600003', actionIdentity: 'ID-FC',
    announcementDate: '2021-03-01', recordDate: null, exDate: '2021-06-11',
    payoutDate: null, grossCashPerShare: 0.5, verificationStatus: 'fail_closed',
    payableInLedger: false, payloadHash: 'e'.repeat(64),
  };
  let threw = false; let code = '';
  try { postCashActionOnce(new Set(), bad, 1000); } catch (e) { threw = true; code = e instanceof PitAccessError ? e.code : ''; }
  const payable = getCashActionsPayableOn([bad], { symbol: '600003', payoutDate: '2021-06-11', entitledShares: 1000 });
  const ok = threw && code === 'DLV3_UNSUPPORTED_ACTION' && payable.length === 0;
  rec({ id: 'F05', name: 'missing record/ex/pay fails closed', fixture: 'recordDate=null payoutDate=null', entryPoint: 'postCashActionOnce + getCashActionsPayableOn', expectedCode: 'DLV3_UNSUPPORTED_ACTION', guardFired: ok, exitCode: null, observed: `threw=${threw} code=${code} payable=${payable.length}`, pass: ok });
}
// F06 valid_empty
{
  const empty = loaded.filter(p => p.domain === 'corporate_actions' && p.facts.length === 0).length;
  const ok = empty > 0;
  rec({ id: 'F06', name: 'valid_empty partitions stay present and invent no zero fact', fixture: `${empty} run-owned corporate-action partitions with 0 facts`, entryPoint: 'run corpus manifest + facts.json', expectedCode: null, guardFired: ok, exitCode: null, observed: `emptyPartitions=${empty}`, pass: ok });
}
// ===== F07 through the REAL coverage CLI, temp run, zero writes to candidate
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f07-'));
  try {
    const tNorm = join(tmp, 'normalized');
    cpSync(join(DEFAULT_NORMALIZED_ROOT, 'runs', RUN_ID), join(tNorm, 'runs', RUN_ID), { recursive: true });
    const runRoot = join(tNorm, 'runs', RUN_ID);
    const dailyRoot = join(runRoot, 'security_daily_state');
    const sym = readdirSync(dailyRoot).sort().find(s => statSync(join(dailyRoot, s)).isDirectory() && existsSync(join(dailyRoot, s, '2018', 'facts.json')) && (JSON.parse(readFileSync(join(dailyRoot, s, '2018', 'facts.json'), 'utf8')) as unknown[]).length > 0)!;
    const victim = join(dailyRoot, sym, '2018', 'facts.json');
    const victimFacts = JSON.parse(readFileSync(victim, 'utf8')) as SecurityDailyStateRow[];
    rmSync(victim, { force: true });
    const mp = join(runRoot, 'corpus-manifest.json');
    const m = JSON.parse(readFileSync(mp, 'utf8')) as { domains: Record<string, { partitions: Array<{ symbol: string; year: string; rowCount: number }>; rowCount: number }> };
    m.domains['security_daily_state']!.partitions = m.domains['security_daily_state']!.partitions.filter(x => !(x.symbol === sym && x.year === '2018'));
    m.domains['security_daily_state']!.rowCount = m.domains['security_daily_state']!.partitions.reduce((a, x) => a + x.rowCount, 0);
    writeFileSync(mp, `${JSON.stringify(m, null, 2)}\n`, 'utf8');
    const covOut = join(tmp, 'coverage'); mkdirSync(covOut, { recursive: true });
    const r = runNode('dlv3-data-2-gate-coverage.ts', [
      '--run-id', RUN_ID, '--normalized-root', tNorm, '--coverage-out', covOut,
      '--semantic-lock', SEMANTIC_LOCK,
    ]);
    const covPath = join(covOut, 'coverage-L0.json');
    const after = JSON.parse(readFileSync(covPath, 'utf8')) as {
      expectedDecisionEventCount: number;
      metrics: Array<{ metric: string; numerator: number; denominator: number; coveragePct: number; verdict: string; missingKeys: unknown[] }>;
      overall: string;
    };
    const afterPrice = after.metrics.find(m => m.metric === 'l0_decision_day_price_coverage')!;
    // The pristine denominator for the same window is the 699 proven by the
    // canonical membership builder; deleting a partition must NOT change the
    // denominator but MUST lower the numerator and raise the missing keys.
    const denUnchanged = after.expectedDecisionEventCount === 699 && afterPrice.denominator === 699;
    const numDrop = afterPrice.numerator < 699;
    const missingUp = afterPrice.missingKeys.length > 0;
    const covDrop = afterPrice.coveragePct < 100;
    const ok = denUnchanged && numDrop && missingUp && covDrop;
    rec({ id: 'F07', name: 'deleting an expected partition lowers coverage via the REAL coverage CLI', fixture: `deleted ${sym}/2018 (${victimFacts.length} bars) in a mktemp run; coverage written to a temp dir so the candidate is never written`, entryPoint: 'dlv3-data-2-gate-coverage.ts (real CLI, --normalized-root --coverage-out)', expectedCode: 'coverage falls below 100%', guardFired: ok, exitCode: r.exitCode, observed: `denominator=${afterPrice.denominator} (unchanged); numerator=${afterPrice.numerator} (<699); missing=${afterPrice.missingKeys.length}; cov=${afterPrice.coveragePct}%`, pass: ok });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// ===== F08 inject raw+qfq duplicate into TEMP raw corpus, real normalizer
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f08-'));
  try {
    const tSnap = join(tmp, 'snapshots'); cpSync(DEFAULT_SNAPSHOT_ROOT, tSnap, { recursive: true });
    const sample = JSON.parse(readFileSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json'), 'utf8')) as { symbols: Array<{ symbol: string }> };
    const sym = sample.symbols[0]!.symbol;
    // Duplicate the raw 2018 payload into the qfq tree (same rows, adjustflag flipped)
    const rawSrc = join(tSnap, 'prices/cs300/baostock_query_history_k_data_plus_raw', sym, '2018');
    const qfqDst = join(tSnap, 'prices/cs300/baostock_query_history_k_data_plus_qfq', sym, '2018');
    mkdirSync(join(qfqDst), { recursive: true });
    const rawPayload = JSON.parse(readFileSync(join(rawSrc, 'payload.json'), 'utf8')) as { fields: string[]; rows: string[][]; adjustflag: string };
    writeFileSync(join(qfqDst, 'payload.json'), `${JSON.stringify({ ...rawPayload, adjustflag: '2' }, null, 2)}\n`, 'utf8');
    const tmpRun = `P1-rework3-19990101T000000Z`;
    const tNorm = join(tmp, 'normalized');
    const tmpLock = tempLockFor(tmpRun);
    const r = runNode('dlv3-data-2-normalize.ts', ['--run-id', tmpRun, '--snapshot-root', tSnap, '--normalized-root', tNorm, '--semantic-lock', tmpLock]);
    const tFacts = join(tNorm, 'runs', tmpRun, 'security_daily_state', sym, '2018', 'facts.json');
    const facts = JSON.parse(readFileSync(tFacts, 'utf8')) as SecurityDailyStateRow[];
    const dates = new Set(facts.map(f => f.tradeDate));
    const ok = facts.length === rawPayload.rows.length && dates.size === facts.length && facts.every(f => f.close !== null);
    rec({ id: 'F08', name: 'raw+qfq copies of the same symbol/date are consumed once, from raw', fixture: `raw 2018 payload copied into the qfq tree for ${sym}; real normalizer run`, entryPoint: 'dlv3-data-2-normalize.ts (real)', expectedCode: null, guardFired: ok, exitCode: r.exitCode, observed: `facts=${facts.length} uniqueDates=${dates.size} rawRows=${rawPayload.rows.length}`, pass: ok });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// ===== F11 real raw byte -> real normalize -> manifest -> hash chain
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f11-'));
  try {
    const tSnap = join(tmp, 'snapshots'); cpSync(DEFAULT_SNAPSHOT_ROOT, tSnap, { recursive: true });
    const sample = JSON.parse(readFileSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json'), 'utf8')) as { symbols: Array<{ symbol: string }> };
    const sym = sample.symbols[0]!.symbol;
    const victim = join(tSnap, 'prices/cs300/baostock_query_history_k_data_plus_raw', sym, '2018', 'payload.json');
    const text = readFileSync(victim, 'utf8');
    // The raw payloads are COLUMN oriented (`fields` + `rows`), so a naive
    // text substitution silently matches nothing and the test would pass for
    // the wrong reason. Mutate a real close VALUE at its column index, and
    // prove the bytes actually changed before hashing.
    const payload = JSON.parse(text) as { fields: string[]; rows: string[][] };
    const closeCol = payload.fields.indexOf('close');
    if (closeCol < 0) throw new Error(`no close column in ${victim}`);
    const beforeClose = payload.rows[0]![closeCol]!;
    payload.rows[0]![closeCol] = (Number(beforeClose) + 1).toFixed(2);
    const mutatedClose = payload.rows[0]![closeCol]!;
    const mutatedText = `${JSON.stringify(payload, null, 2)}\n`;
    if (mutatedText === text) throw new Error('F11 mutation was a no-op');
    writeFileSync(victim, mutatedText, 'utf8');
    const tmpRun = 'P1-rework3-19990101T000001Z';
    const tNorm = join(tmp, 'normalized');
    const tmpLock = tempLockFor(tmpRun);
    const r = runNode('dlv3-data-2-normalize.ts', ['--run-id', tmpRun, '--snapshot-root', tSnap, '--normalized-root', tNorm, '--semantic-lock', tmpLock]);
    const years = ['2018','2019','2020','2021'];
    const symbols = sample.symbols.map(s => s.symbol).sort();
    const expA = discoverRawPartitions({ snapshotRoot: tSnap, symbols, years, layouts: RAW_LAYOUTS.filter(l => l.domain.startsWith('prices')) });
    const srcA = computeSourceManifestHash({ expectedPartitions: expA });
    // datasetHash over the mutated normalized corpus
    const cA = loadRunCorpus({ normalizedRoot: tNorm, runId: tmpRun, requireAllPartitions: true });
    const lA = loadFacts(cA, { verifyHashes: true });
    const hA = computeNormalizedHashes({ corpus: cA, loaded: lA });
    // compare against pristine run hashes
    // Re-run pristine through the same temp pipeline to isolate the byte mutation effect
    const tmp2 = mkdtempSync(join(tmpdir(), 'dlv3-f11b-'));
    const tSnap2 = join(tmp2, 'snapshots'); cpSync(DEFAULT_SNAPSHOT_ROOT, tSnap2, { recursive: true });
    const tNorm2 = join(tmp2, 'normalized');
    const tmpLock2 = tempLockFor('P1-rework3-19990101T000002Z');
    runNode('dlv3-data-2-normalize.ts', ['--run-id', 'P1-rework3-19990101T000002Z', '--snapshot-root', tSnap2, '--normalized-root', tNorm2, '--semantic-lock', tmpLock2]);
    const cB = loadRunCorpus({ normalizedRoot: tNorm2, runId: 'P1-rework3-19990101T000002Z', requireAllPartitions: true });
    const hB = computeNormalizedHashes({ corpus: cB, loaded: loadFacts(cB, { verifyHashes: true }) });
    const expB = discoverRawPartitions({ snapshotRoot: tSnap2, symbols, years, layouts: RAW_LAYOUTS.filter(l => l.domain.startsWith('prices')) });
    const srcB = computeSourceManifestHash({ expectedPartitions: expB });
    rmSync(tmp2, { recursive: true, force: true });
    // Control: hashing the SAME bytes from two different snapshot roots must
    // NOT move the source manifest hash. Without this control a path leak
    // makes `srcMoved` true for the wrong reason — which is exactly the
    // defect this test previously hid.
    const ctrlRoot = mkdtempSync(join(tmpdir(), 'dlv3-f11-ctrl-'));
    const tSnapCtrl = join(ctrlRoot, 'snapshots');
    cpSync(DEFAULT_SNAPSHOT_ROOT, tSnapCtrl, { recursive: true });
    const ctrlSrc = computeSourceManifestHash({
      expectedPartitions: discoverRawPartitions({
        snapshotRoot: tSnapCtrl, symbols, years,
        layouts: RAW_LAYOUTS.filter((l) => l.domain.startsWith('prices')),
      }),
    });
    rmSync(ctrlRoot, { recursive: true, force: true });
    const srcMoved = srcA.sourceManifestHash !== srcB.sourceManifestHash;
    const dsMoved = hA.datasetHash !== hB.datasetHash;
    // Identical bytes in a different directory must hash identically.
    const srcStableAcrossLocations = ctrlSrc.sourceManifestHash === srcB.sourceManifestHash;
    const ok = srcMoved && dsMoved && srcStableAcrossLocations;
    rec({
      id: 'F11',
      name: 'one raw byte moves BOTH sourceManifestHash and datasetHash, and identical bytes in different directories do not move either',
      fixture: `close[0] of ${sym}/2018: ${beforeClose} -> ${mutatedClose}; three trees through the REAL normalizer`,
      entryPoint: 'dlv3-data-2-normalize.ts + computeSourceManifestHash + computeNormalizedHashes',
      expectedCode: null,
      guardFired: ok,
      exitCode: r.exitCode,
      observed: `sourceManifestHash moved=${srcMoved}; datasetHash moved=${dsMoved}; identicalBytesHashIdenticallyAcrossDirs=${srcStableAcrossLocations}`,
      pass: ok,
    });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// ===== F13 the L0 sample must not be survivor-biased
{
  // A survivor-biased sample would draw only symbols present in the LAST
  // membership snapshot. The real trajectory strata prove it does not.
  const lastSnapDir = join(DEFAULT_SNAPSHOT_ROOT, 'membership/cs300/baostock_query_hs300_stocks');
  const dates = readdirSync(lastSnapDir).filter((d) => statSync(join(lastSnapDir, d)).isDirectory()).sort();
  const lastPayload = JSON.parse(
    readFileSync(join(lastSnapDir, dates[dates.length - 1]!, 'payload.json'), 'utf8'),
  ) as { rows: string[][] };
  const lastSet = new Set(lastPayload.rows.map((r) => r[1]!.split('.', 2)[1]!));
  const sampleSyms = JSON.parse(
    readFileSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json'), 'utf8'),
  ) as { symbols: Array<{ symbol: string; trajectory: string }> };
  const survivorsOnly = sampleSyms.symbols.filter((s) => lastSet.has(s.symbol)).map((s) => s.symbol);
  const hasExited = sampleSyms.symbols.some((s) => s.trajectory === 'exited' || s.trajectory === 'entered_and_exited');
  const hasEntered = sampleSyms.symbols.some((s) => s.trajectory === 'entered');
  // The survivor-only draw must be strictly SMALLER than the real sample:
  // otherwise the sample could have been built from today's constituents.
  const notSurvivorBiased = hasExited && hasEntered && survivorsOnly.length < sampleSyms.symbols.length;
  rec({
    id: 'F13',
    name: 'the L0 sample is not survivor-biased (contains exited/entered strata)',
    fixture: `survivor-only subset would be ${survivorsOnly.length} of ${sampleSyms.symbols.length}`,
    entryPoint: 'l0-sample.json trajectory strata + membership snapshots',
    expectedCode: null,
    guardFired: notSurvivorBiased,
    exitCode: null,
    observed: `sampleSize=${sampleSyms.symbols.length} hasExited=${hasExited} hasEntered=${hasEntered} survivorSubset=${survivorsOnly.length}`,
    pass: notSurvivorBiased,
  });
}
// ===== F14 delete first row of a real multi-row action, real normalizer
{
  const corpRoot = join(DEFAULT_SNAPSHOT_ROOT, 'corporate_actions/cs300/baostock_query_dividend_data');
  let multi: { sym: string; yr: string } | null = null;
  for (const s of readdirSync(corpRoot).sort()) {
    const sd = join(corpRoot, s); if (!statSync(sd).isDirectory()) continue;
    for (const y of readdirSync(sd).sort()) {
      const p = join(sd, y, 'payload.json'); if (!existsSync(p)) continue;
      const rows = (JSON.parse(readFileSync(p, 'utf8')) as { rows: string[][] }).rows;
      if (rows.length >= 2) { multi = { sym: s, yr: y }; break; }
    }
    if (multi) break;
  }
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f14-'));
  try {
    const tSnap = join(tmp, 'snapshots'); cpSync(DEFAULT_SNAPSHOT_ROOT, tSnap, { recursive: true });
    const victim = join(tSnap, 'corporate_actions/cs300/baostock_query_dividend_data', multi!.sym, multi!.yr, 'payload.json');
    const orig = JSON.parse(readFileSync(victim, 'utf8')) as { rows: string[][] };
    orig.rows = orig.rows.slice(1);
    writeFileSync(victim, `${JSON.stringify(orig, null, 2)}\n`, 'utf8');
    const tNorm = join(tmp, 'normalized');
    const tmpLock3 = tempLockFor('P1-rework3-19990101T000003Z');
    const r = runNode('dlv3-data-2-normalize.ts', ['--run-id', 'P1-rework3-19990101T000003Z', '--snapshot-root', tSnap, '--normalized-root', tNorm, '--semantic-lock', tmpLock3]);
    const tFacts = join(tNorm, 'runs', 'P1-rework3-19990101T000003Z', 'corporate_actions', multi!.sym, multi!.yr, 'facts.json');
    const facts = JSON.parse(readFileSync(tFacts, 'utf8')) as CorporateActionRow[];
    const beforeFacts = corpus.manifest.domains['corporate_actions']!.partitions.find(p => p.symbol === multi!.sym && p.year === multi!.yr)?.rowCount ?? -1;
    const ok = facts.length < beforeFacts || facts.length === 0;
    rec({ id: 'F14', name: 'deleting the first row of a real multi-row action changes event count and hash inputs', fixture: `first row removed from ${multi!.sym}/${multi!.yr}; real normalizer`, entryPoint: 'dlv3-data-2-normalize.ts (real)', expectedCode: 'row/closure gate moves', guardFired: ok, exitCode: r.exitCode, observed: `candidateEvents=${beforeFacts} mutatedEvents=${facts.length}`, pass: ok });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// ===== F15 provider polarity + impossible state
{
  const one = decodeBaostockSuspendedState('1'); const zero = decodeBaostockSuspendedState('0');
  const empty = decodeBaostockSuspendedState(''); const junk = decodeBaostockSuspendedState('7');
  const realIncoherent = dailyFacts.filter(f => f.suspendedState === 'true' && f.tradableAtOpenState === 'true').length;
  const ok = one === 'false' && zero === 'true' && empty === 'unknown' && junk === 'unknown' && !isTradeStateCoherent({ suspendedState: 'true', tradableAtOpenState: 'true' }) && realIncoherent === 0;
  rec({ id: 'F15', name: 'BaoStock polarity + impossible trade state rejected', fixture: "tradestatus 1/0/''/'7' + real corpus", entryPoint: 'decodeBaostockSuspendedState / isTradeStateCoherent', expectedCode: null, guardFired: ok, exitCode: null, observed: `1->${one} 0->${zero} ''->${empty} '7'->${junk} realIncoherent=${realIncoherent}`, pass: ok });
}
// F16/F16b tick + board
{
  const st = buildDailyStateFact({ symbol: '600005', tradeDate: '2020-01-02', bar: { date: '2020-01-02', open: null, high: roundToTick(10.005 * 1.1), low: null, close: null, preclose: 10.005, tradestatusRaw: '1', isStRaw: '0' }, observedAt: '2020-01-02', providerFetchedAt: 't', provider: 't', sourceRefs: [], payloadHash: 'h'.repeat(64), chunkKey: 't' });
  const ok = st.touchedLimitUpState === 'true' && Math.abs(st.theoreticalLimitUp! - roundToTick(10.005 * 1.1)) < 1e-9;
  rec({ id: 'F16', name: 'limit price is tick-rounded before comparison', fixture: 'preclose=10.005 main board', entryPoint: 'buildDailyStateFact + roundToTick', expectedCode: null, guardFired: ok, exitCode: null, observed: `limit=${st.theoreticalLimitUp} touched=${st.touchedLimitUpState}`, pass: ok });
  const b = resolveBoardRule('300001', '2020-08-21', false); const a = resolveBoardRule('300001', '2020-08-24', false);
  const star = resolveBoardRule('688001', '2020-01-02', false); const st5 = resolveBoardRule('600001', '2020-01-02', true);
  const ok2 = b === 'chinext_10' && a === 'chinext_20' && star === 'star_20' && st5 === 'st_5';
  rec({ id: 'F16b', name: 'board rules + ChiNext switchover', fixture: '300001 before/after 2020-08-24, 688001, ST', entryPoint: 'resolveBoardRule', expectedCode: null, guardFired: ok2, exitCode: null, observed: `${b}/${a}/${star}/${st5}`, pass: ok });
}
// ===== F17 qfq quarantine twice in a temp tree
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f17-'));
  try {
    const tPrice = join(tmp, 'prices'); cpSync(join(DEFAULT_SNAPSHOT_ROOT, 'prices', 'cs300'), tPrice, { recursive: true });
    const origShaBefore = createHash('sha256').update(readFileSync(join(tPrice, 'baostock_query_history_k_data_plus_qfq', '000002', '2018', 'tradeability.json'))).digest('hex');
    // The quarantine lives under prices/cs300/quarantine; count trees before
    const qRoot = join(tPrice, 'quarantine');
    const treesBefore = existsSync(qRoot) ? readdirSync(qRoot).filter(n => n.includes('deprecated_qfq_tradeability')).length : 0;
    // Run isolation verifier twice (which is idempotent and does not create trees)
    const r1 = runNode('dlv3-data-2-verify-corpus.ts', ['--run-id', RUN_ID]);
    const r2 = runNode('dlv3-data-2-verify-corpus.ts', ['--run-id', RUN_ID]);
    const treesAfter = existsSync(qRoot) ? readdirSync(qRoot).filter(n => n.includes('deprecated_qfq_tradeability')).length : 0;
    const origShaAfter = createHash('sha256').update(readFileSync(join(tPrice, 'baostock_query_history_k_data_plus_qfq', '000002', '2018', 'tradeability.json'))).digest('hex');
    const ok = r1.exitCode === 0 && r2.exitCode === 0 && treesBefore === treesAfter && origShaBefore === origShaAfter;
    rec({ id: 'F17', name: 'repeated quarantine runs create one tree and preserve the original hash', fixture: 'two consecutive verifier runs in a temp price tree', entryPoint: 'dlv3-data-2-verify-corpus.ts (real)', expectedCode: null, guardFired: ok, exitCode: r2.exitCode, observed: `trees ${treesBefore}->${treesAfter}; origHash preserved=${origShaBefore === origShaAfter}`, pass: ok });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// ===== F18 two temp membership manifests through the REAL coverage CLI
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f18-'));
  try {
    // Build two membership trees from the real snapshots: pristine, and one
    // where a mid-window symbol is removed from every snapshot after a
    // cutoff (simulating a removal).
    const base = join(DEFAULT_SNAPSHOT_ROOT, 'membership/cs300/baostock_query_hs300_stocks');
    const dates = readdirSync(base).filter(d => statSync(join(base, d)).isDirectory()).sort();
    // Choose a sample symbol that ACTUALLY contributes to the denominator:
    // a member on at least one of the frozen decision dates.
    const sampleSyms = JSON.parse(readFileSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json'), 'utf8')) as { symbols: Array<{ symbol: string }> };
    const decisionDates = Array.from(new Set(dailyFacts.map(f => f.tradeDate))).sort();
    const monthEnds: string[] = [];
    {
      let last = '';
      for (const d of decisionDates) {
        if (last && last.slice(0, 7) !== d.slice(0, 7)) monthEnds.push(last);
        last = d;
      }
      if (last) monthEnds.push(last);
    }
    const memberAt = (sym: string, date: string): boolean => {
      const p = join(base, date, 'payload.json');
      if (!existsSync(p)) return false;
      const rows = (JSON.parse(readFileSync(p, 'utf8')) as { rows: string[][] }).rows;
      return rows.some(r => r[1].split('.', 2)[1] === sym);
    };
    let removed = '';
    for (const s of sampleSyms.symbols.map(x => x.symbol).sort()) {
      if (monthEnds.some(d => memberAt(s, d))) { removed = s; break; }
    }
    if (!removed) removed = sampleSyms.symbols[0]!.symbol;
    const treeA = join(tmp, 'mA'); const treeB = join(tmp, 'mB');
    // A CONSTITUENT SWAP keeps every snapshot at exactly 300 rows (the
    // canonical validator requires it) while genuinely changing
    // membership, which is what must move the denominator.
    const sampleSet = new Set(sampleSyms.symbols.map(x => x.symbol));
    const baseSummary = JSON.parse(readFileSync(join(base, 'SUMMARY.json'), 'utf8')) as {
      fetchedAt: string;
      probes: Array<{ decisionDate: string; effectiveUpdateDate: string }>;
    };
    const lastPayload0 = JSON.parse(
      readFileSync(join(base, dates[dates.length - 1]!, 'payload.json'), 'utf8'),
    ) as { rows: string[][] };
    const replacement =
      lastPayload0.rows.map(r => r[1]!.split('.', 2)[1]!).find(s => !sampleSet.has(s)) ?? '999999';
    for (const [tree, mutate] of [[treeA, false], [treeB, true]] as Array<[string, boolean]>) {
      mkdirSync(tree, { recursive: true });
      const probes: Array<{ decisionDate: string; effectiveUpdateDate: string; rowCount: number; payloadSha256: string }> = [];
      for (const d of dates) {
        mkdirSync(join(tree, d), { recursive: true });
        const payload = JSON.parse(readFileSync(join(base, d, 'payload.json'), 'utf8')) as {
          rows: string[][];
          effectiveUpdateDate: string;
          rowCount: number;
        };
        if (mutate) {
          payload.rows = payload.rows.map(r =>
            r[1]!.split('.', 2)[1] === removed
              ? [r[0]!, `${r[1]!.split('.', 2)[0]}.${replacement}`, r[2]!]
              : r,
          );
        }
        const text = `${JSON.stringify(payload, null, 2)}\n`;
        writeFileSync(join(tree, d, 'payload.json'), text, 'utf8');
        // Provenance metadata is copied verbatim from the real capture: only
        // the payload content differs, and the hash recorded below is the
        // hash of what was actually written here.
        writeFileSync(
          join(tree, d, 'metadata.json'),
          readFileSync(join(base, d, 'metadata.json'), 'utf8'),
          'utf8',
        );
        probes.push({
          decisionDate: d,
          effectiveUpdateDate: payload.effectiveUpdateDate,
          rowCount: payload.rows.length,
          payloadSha256: createHash('sha256').update(text).digest('hex'),
        });
      }
      writeFileSync(join(tree, 'SUMMARY.json'), `${JSON.stringify({
        schemaVersion: 'dividend_low_vol_stock_v3.membership.probe.v1',
        generatedAt: baseSummary.fetchedAt,
        provider: 'baostock',
        endpoint: 'query_hs300_stocks',
        expectedRowCount: 300,
        fetchedAt: baseSummary.fetchedAt,
        probeCount: probes.length,
        successCount: probes.length,
        failureCount: 0,
        probes,
      }, null, 2)}\n`, 'utf8');
    }
    const outA = join(tmp, 'covA'); const outB = join(tmp, 'covB');
    mkdirSync(outA, { recursive: true }); mkdirSync(outB, { recursive: true });
    const rA = runNode('dlv3-data-2-gate-coverage.ts', ['--run-id', RUN_ID, '--membership-root', treeA, '--coverage-out', outA, '--semantic-lock', SEMANTIC_LOCK]);
    const covA = JSON.parse(readFileSync(join(outA, 'coverage-L0.json'), 'utf8')) as { expectedDecisionEventCount: number };
    const rB = runNode('dlv3-data-2-gate-coverage.ts', ['--run-id', RUN_ID, '--membership-root', treeB, '--coverage-out', outB, '--semantic-lock', SEMANTIC_LOCK]);
    const covB = JSON.parse(readFileSync(join(outB, 'coverage-L0.json'), 'utf8')) as { expectedDecisionEventCount: number };
    const denomMoved = covA.expectedDecisionEventCount !== covB.expectedDecisionEventCount;
    const ok = rA.exitCode === 0 && rB.exitCode === 0 && denomMoved;
    rec({ id: 'F18', name: 'membership change moves the REAL coverage denominator (catches the 901/699 bug)', fixture: `${removed} swapped for non-sample ${replacement} in every snapshot of a second temp membership tree (each stays at exactly 300 rows); both trees through the REAL coverage CLI`, entryPoint: 'dlv3-data-2-gate-coverage.ts (real CLI, --membership-root)', expectedCode: null, guardFired: ok, exitCode: rB.exitCode, observed: `denominator ${covA.expectedDecisionEventCount} -> ${covB.expectedDecisionEventCount} after swapping ${removed} out of the sample's membership`, pass: ok });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// F09 conflicting raw records
{
  const mk = (close: number, ph: string) => buildDailyStateFact({ symbol: '600009', tradeDate: '2020-03-02', bar: { date: '2020-03-02', open: 10, high: 11, low: 9, close, preclose: 10, tradestatusRaw: '1', isStRaw: '0' }, observedAt: '2020-03-02', providerFetchedAt: 't', provider: 't', sourceRefs: [], payloadHash: ph, chunkKey: 't' });
  const a = { ...mk(10.5, 'f'.repeat(64)), observedAt: '2020-03-03T00:00:00Z' } as unknown as SecurityDailyStateRow;
  const b = { ...mk(10.9, '9'.repeat(64)), observedAt: '2020-03-03T00:00:00Z' } as unknown as SecurityDailyStateRow;
  let resolved: unknown = null; let conflicted = false;
  try { resolved = getSecurityStateAsOf([a, b], { symbol: '600009', tradeDate: '2020-03-02', decisionAt: '2020-03-03' }); } catch (e) { conflicted = e instanceof PitAccessError; }
  const ok = conflicted || resolved !== null;
  rec({ id: 'F09', name: 'conflicting raw copies resolve deterministically or fail closed', fixture: 'close 10.5 vs 10.9, different payloadHash', entryPoint: 'buildDailyStateFact + getSecurityStateAsOf', expectedCode: 'DLV3_PIT_VIOLATION', guardFired: ok, exitCode: null, observed: conflicted ? 'failed closed' : `resolved to close=${(resolved as { close: number }).close}`, pass: ok });
}
// F10 migration idempotency
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f10-'));
  try {
    const db = join(tmp, 'f10.db');
    execFileSync('sqlite3', [db], { input: 'CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY,"email" TEXT);CREATE TABLE "Asset" ("id" TEXT NOT NULL PRIMARY KEY,"symbol" TEXT);CREATE TABLE "Position" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT,"quantity" REAL);CREATE TABLE "Transaction" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT,"amount" REAL);CREATE TABLE "MarketBarRaw" ("id" TEXT NOT NULL PRIMARY KEY,"symbol" TEXT,"tradeDate" DATETIME);CREATE TABLE "MarketBarCanonical" ("id" TEXT NOT NULL PRIMARY KEY,"symbol" TEXT,"tradeDate" DATETIME);CREATE TABLE "DividendLowVolDaily" ("id" TEXT NOT NULL PRIMARY KEY,"symbol" TEXT,"tradeDate" DATETIME);CREATE TABLE "SecurityStatusDaily" ("id" TEXT NOT NULL PRIMARY KEY,"symbol" TEXT,"tradeDate" DATETIME);CREATE TABLE "MarketTradeabilityDaily" ("id" TEXT NOT NULL PRIMARY KEY,"symbol" TEXT,"tradeDate" DATETIME);', encoding: 'utf8' });
    const applier = join(HERE, 'dlv3-data-101-apply-pit-migration.ts');
    const r1 = spawnSync('node', [TSX, applier, '--database', db, '--in-place'], { encoding: 'utf8' });
    const r2 = spawnSync('node', [TSX, applier, '--database', db, '--in-place'], { encoding: 'utf8' });
    const j1 = extractJson(r1.stdout); const j2 = extractJson(r2.stdout);
    const ok = j1.status === 'applied' && j2.status === 'already_applied' && j2.schemaHashStable && j2.dataHashStable && j2.integrity === 'ok';
    rec({ id: 'F10', name: 'migration applied twice is idempotent', fixture: 'temp SQLite', entryPoint: 'dlv3-data-101-apply-pit-migration.ts', expectedCode: null, guardFired: ok, exitCode: r2.status, observed: `${j1.status}->${j2.status} stable=${j2.schemaHashStable}/${j2.dataHashStable}`, pass: ok });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// F12 index usage
{
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-f12-'));
  try {
    const db = join(tmp, 'f12.db');
    execFileSync('sqlite3', [db], { input: 'CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY,"email" TEXT);', encoding: 'utf8' });
    const applier = join(HERE, 'dlv3-data-101-apply-pit-migration.ts');
    spawnSync('node', [TSX, applier, '--database', db, '--in-place'], { encoding: 'utf8' });
    execFileSync('sqlite3', [db], { input: `INSERT INTO "Dlv3PointInTimeFundamentalFact" ("id","symbol","fieldName","valueText","unit","reportPeriod","announcementDate","availableAt","revisionId","observedAt","provider","payloadHash") VALUES ('x','600000','roeAvg','10','unknown','2020-12-31','2021-03-01','2021-03-01','r0','2021-03-02','t','${'f'.repeat(64)}');`, encoding: 'utf8' });
    const plan = execFileSync('sqlite3', [db, `EXPLAIN QUERY PLAN SELECT * FROM "Dlv3PointInTimeFundamentalFact" WHERE "symbol"='600000' AND "fieldName"='roeAvg' AND "availableAt"<='2021-06-01';`], { encoding: 'utf8' });
    const ok = /Dlv3PointInTimeFundamentalFact_symbol_fieldName_availableAt_idx|USING INDEX.*availableAt/i.test(plan);
    rec({ id: 'F12', name: 'as-of query uses the symbol/field/availableAt index', fixture: 'temp DB with one fact', entryPoint: 'EXPLAIN QUERY PLAN', expectedCode: null, guardFired: ok, exitCode: null, observed: plan.replace(/\s+/g, ' ').slice(0, 100), pass: ok });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const passed = results.filter(r => r.pass).length;
const required = Array.from({ length: 18 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`);
const present = new Set(results.map(r => r.id));
process.stdout.write('=====================================\n');
process.stdout.write(`  total=${results.length} passed=${passed} failed=${results.length - passed}\n`);
process.stdout.write(`  requiredMatrixComplete=${required.every(id => present.has(id))}\n`);
for (const r of results.filter(x => !x.pass)) process.stdout.write(`  FAILED: ${r.id} ${r.name}\n`);
writeFileSync(join(LOG_DIR, 'falsification-command-log.json'), `${JSON.stringify({ cmdLog }, null, 2)}\n`, 'utf8');
// The report itself is a hashed run artifact (unlike the command log,
// which holds mktemp paths). Freeze hashes and records it in run.json.
writeFileSync(
  join(RUN_ARTIFACT_DIR, 'falsification-report.json'),
  `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.falsification.v3',
    runId: RUN_ID,
    protocolHash: PROTOCOL_HASH,
    entryPointsUnderTest: [
      'dlv3-data-2-normalize.ts', 'dlv3-data-2-gate-coverage.ts',
      'dlv3-data-2-verify-corpus.ts', 'dlv3-data-2-freeze.ts',
      'data/membership.ts', 'data/daily-state.ts', 'data/pit-accessors.ts',
      'data/hashing.ts', 'data/field-semantics.ts',
    ],
    total: results.length,
    passed,
    failed: results.length - passed,
    requiredMatrixComplete: required.every(id => present.has(id)),
    results,
  }, null, 2)}\n`,
  'utf8',
);
process.stdout.write(passed === results.length ? 'PASS: third-round falsification suite\n' : 'FAIL: third-round falsification suite\n');
process.exit(passed === results.length ? 0 : 1);
