#!/usr/bin/env node
/**
 * DLV3-DATA-107 (part 2) — Acquire ONLY the missing partitions for the
 * stratified L0 sample.
 *
 * Existing verified partitions are never re-fetched: the probe scripts
 * themselves verify a present payload's hash against its metadata and
 * skip it. This driver only decides which symbols still lack data and
 * spawns bounded subprocess batches so a provider/session failure in one
 * batch cannot corrupt another.
 *
 * Each batch is a separate python process with its own baostock login.
 * Progress is written to a persistent log; exit codes are captured by the
 * caller before any log filtering.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const NORM = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3');
const SAMPLE_PATH = join(NORM, 'sample', 'l0-sample.json');
const PRICE_ROOT = join(NORM, 'snapshots/prices/cs300');
const FUND_ROOT = join(NORM, 'snapshots/fundamentals/cs300/baostock_query_profit_data');
const CORP_ROOT = join(NORM, 'snapshots/corporate_actions/cs300/baostock_query_dividend_data');
const RUN_DIR = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P1-rework-20260716T000000Z');
const LOG_DIR = join(RUN_DIR, 'logs');

const YEARS = ['2018', '2019', '2020', '2021'];
const START_DATE = '2018-06-30';
const END_DATE = '2021-09-30';

const argv = process.argv.slice(2);
function numArg(name: string, dflt: number): number {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? Number(argv[i + 1]) : dflt;
}
const BATCH_SIZE = numArg('batch-size', 5);
const PER_SUB_TIMEOUT_MS = numArg('sub-timeout-min', 12) * 60_000;
const MAX_BATCHES = numArg('max-batches', Number.MAX_SAFE_INTEGER);

function hasAllYears(root: string, symbol: string): boolean {
  return YEARS.every((y) => existsSync(join(root, symbol, y, 'payload.json')));
}

interface DomainSpec {
  name: string;
  script: string;
  root: string;
  /** probe_prices.py selects modes with --modes; probe_fundamentals.py uses --domains. */
  selectorFlag: '--modes' | '--domains' | null;
  selectorValues: string[] | null;
  rangeArgs: string[];
  extraArgs: string[];
}

const PRICE_RANGE_ARGS = [
  '--start-date', START_DATE,
  '--end-date', END_DATE,
  '--request-timeout-seconds', '30',
  '--outer-timeout-seconds', '600',
  '--max-retries', '2',
];

/** probe_fundamentals.py partitions by calendar YEAR, not by date. */
const YEAR_RANGE_ARGS = [
  '--start-year', '2018',
  '--end-year', '2021',
  '--request-timeout-seconds', '30',
  '--max-retries', '2',
];

const DOMAINS: DomainSpec[] = [
  {
    name: 'prices_raw',
    script: 'probe_prices.py',
    root: join(PRICE_ROOT, 'baostock_query_history_k_data_plus_raw'),
    selectorFlag: '--modes',
    selectorValues: ['raw'],
    rangeArgs: PRICE_RANGE_ARGS,
    extraArgs: [],
  },
  {
    name: 'prices_qfq',
    script: 'probe_prices.py',
    root: join(PRICE_ROOT, 'baostock_query_history_k_data_plus_qfq'),
    selectorFlag: '--modes',
    selectorValues: ['qfq'],
    rangeArgs: PRICE_RANGE_ARGS,
    extraArgs: [],
  },
  {
    name: 'fundamentals',
    script: 'probe_fundamentals.py',
    root: FUND_ROOT,
    selectorFlag: '--domains',
    selectorValues: ['fundamentals'],
    rangeArgs: YEAR_RANGE_ARGS,
    extraArgs: [],
  },
  {
    name: 'corporate_actions',
    script: 'probe_fundamentals.py',
    root: CORP_ROOT,
    selectorFlag: '--domains',
    selectorValues: ['corporate_actions'],
    rangeArgs: YEAR_RANGE_ARGS,
    extraArgs: [],
  },
];

interface SubRunRecord {
  domain: string;
  symbols: string[];
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  durationSeconds: number;
  stdoutSha256: string;
  stdoutPath: string;
}

async function runBatch(
  domain: DomainSpec,
  symbols: string[],
  batchIndex: number,
): Promise<SubRunRecord> {
  const scriptPath = join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3', domain.script);
  const args = ['-u', scriptPath, '--symbols', ...symbols];
  if (domain.selectorFlag && domain.selectorValues) {
    args.push(domain.selectorFlag, ...domain.selectorValues);
  }
  args.push(...domain.rangeArgs, ...domain.extraArgs);

  const started = Date.now();
  process.stdout.write(
    `  [batch ${String(batchIndex).padStart(3, '0')}] ${domain.name}: ${symbols.length} symbols\n`,
  );

  return await new Promise<SubRunRecord>((resolveRun) => {
    const child = spawn('python3', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: PER_SUB_TIMEOUT_MS });
    let stdout = '';
    child.stdout?.on('data', (c: Buffer) => { stdout += c.toString('utf8'); });
    child.stderr?.on('data', (c: Buffer) => { stdout += c.toString('utf8'); });
    child.on('exit', (code, signal) => {
      const logName = `${domain.name}-batch-${String(batchIndex).padStart(3, '0')}.log`;
      const logPath = join(LOG_DIR, logName);
      mkdirSync(LOG_DIR, { recursive: true });
      writeFileSync(logPath, stdout, 'utf8');
      const rec: SubRunRecord = {
        domain: domain.name,
        symbols,
        exitCode: code,
        signal: signal ?? null,
        durationSeconds: (Date.now() - started) / 1000,
        stdoutSha256: sha256(stdout),
        stdoutPath: relative(REPO_ROOT, logPath),
      };
      process.stdout.write(
        `      exit=${code} signal=${signal ?? '-'} ${rec.durationSeconds.toFixed(1)}s sha=${rec.stdoutSha256.slice(0, 12)}\n`,
      );
      resolveRun(rec);
    });
    child.on('error', (err) => {
      resolveRun({
        domain: domain.name,
        symbols,
        exitCode: null,
        signal: null,
        durationSeconds: (Date.now() - started) / 1000,
        stdoutSha256: sha256(`spawn error: ${err.message}`),
        stdoutPath: '',
      });
    });
  });
}

function sha256(v: string): string {
  return createHash('sha256').update(v).digest('hex');
}

async function main(): Promise<number> {
  console.log('DLV3-DATA-107 acquire missing partitions for the stratified L0 sample');
  const sample = JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')) as {
    sampleHash: string;
    symbols: Array<{ symbol: string; hasRawPrices: boolean }>;
  };
  console.log(`  sampleHash=${sample.sampleHash} symbols=${sample.symbols.length}`);

  // Determine what is missing per domain, from the filesystem.
  const missingByDomain = new Map<string, string[]>();
  for (const d of DOMAINS) {
    missingByDomain.set(d.name, sample.symbols.map((s) => s.symbol).filter((s) => !hasAllYears(d.root, s)));
  }
  for (const d of DOMAINS) {
    const m = missingByDomain.get(d.name)!;
    console.log(`  ${d.name}: ${m.length} symbols missing all-years coverage`);
    if (m.length > 0) console.log(`    ${m.slice(0, 12).join(',')}${m.length > 12 ? ',...' : ''}`);
  }

  const subRuns: SubRunRecord[] = [];
  let batchIndex = 0;
  for (const d of DOMAINS) {
    const missing = missingByDomain.get(d.name)!;
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
      if (batchIndex >= MAX_BATCHES) {
        console.log(`  stopping: --max-batches=${MAX_BATCHES} reached`);
        break;
      }
      batchIndex += 1;
      const batch = missing.slice(i, i + BATCH_SIZE);
      const rec = await runBatch(d, batch, batchIndex);
      subRuns.push(rec);
      // Small pause so the provider is not hammered.
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  // Re-verify coverage from the filesystem after acquisition.
  const after: Record<string, { complete: number; missing: number }> = {};
  for (const d of DOMAINS) {
    let complete = 0;
    let missing = 0;
    for (const s of sample.symbols.map((x) => x.symbol)) {
      if (hasAllYears(d.root, s)) complete += 1;
      else missing += 1;
    }
    after[d.name] = { complete, missing };
  }

  const result = {
    schemaVersion: 'dividend-low-vol-stock-v3.acquisition-result.v1',
    generatedAt: new Date().toISOString(),
    sampleHash: sample.sampleHash,
    batchSize: BATCH_SIZE,
    batchesRun: subRuns.length,
    batchesFailed: subRuns.filter((r) => r.exitCode !== 0).length,
    subRuns,
    coverageAfter: after,
    successfulChunksAreNotRefetched: true,
  };
  writeFileSync(join(RUN_DIR, 'acquisition-result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');

  console.log('');
  console.log(`  batchesRun=${subRuns.length} batchesFailed=${result.batchesFailed}`);
  for (const d of DOMAINS) {
    const a = after[d.name]!;
    console.log(`  ${d.name}: complete=${a.complete}/${sample.symbols.length} missing=${a.missing}`);
  }

  const allComplete = DOMAINS.every((d) => after[d.name]!.missing === 0);
  console.log(allComplete ? 'PASS: all stratified-sample partitions present' : 'INCOMPLETE: some partitions still missing');
  return allComplete ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    process.stderr.write(`acquisition driver error: ${String(e)}\n`);
    process.exit(2);
  });
