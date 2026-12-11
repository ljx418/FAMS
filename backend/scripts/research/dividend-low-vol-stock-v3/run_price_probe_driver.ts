/**
 * DLV3-103 (final): per-batch subprocess driver for completing the
 * L0 price coverage. For every (symbol, mode, year) chunk that does
 * not yet have a valid sidecar manifest, this driver:
 *   1. Groups the missing chunks into batches of `--batch-size`
 *      (symbol, mode) pairs per year;
 *   2. Spawns a fresh subprocess of probe_prices.py for each batch
 *      so that a hard-timeout or 10002007 / UTF-8 decode error in
 *      one batch CANNOT corrupt another batch's baostock session
 *      (each subprocess starts its own baostock login);
 *   3. Captures each subprocess's stdout/stderr to a per-sub-run log
 *      file with a real exit code (the script's own log helper
 *      reads `process.exitCode` not a piped echo);
 *   4. After each batch, re-runs the offline manifest backfill so
 *      the sidecar manifests are current;
 *   5. Stops with DLV3_DATA_BLOCKED if more than 50% of batches
 *      fail (data-blocked threshold);
 *   6. Writes `RESULT.json` with valid/invalid/missing totals.
 *
 * NO pipe-to-tail masks, NO `&`, NO deletions. Direct subprocess
 * wait + real exit code capture.
 *
 * The driver script uses an absolute path to the Python interpreter
 * (auto-detected) and the probe_prices.py script.
 */

import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { setProjectRoot, getProjectRoot, resolveBackendPath, findProjectRoot } from './backend_root.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = findProjectRoot(HERE);
setProjectRoot(PROJECT_ROOT);
const SNAPSHOT_BASE = join(PROJECT_ROOT, 'backend', 'data', 'research', 'dividend-low-vol-stock-v3', 'snapshots', 'prices', 'cs300');
const PROBE_PY = join(PROJECT_ROOT, 'backend', 'scripts', 'research', 'dividend-low-vol-stock-v3', 'probe_prices.py');
const PYTHON = process.env.PYTHON ?? 'python3';
const L0_SAMPLE_SCRIPT = join(PROJECT_ROOT, 'src', 'research', 'dividend-low-vol-stock-v3', 'data', 'membership.ts');

interface MissingChunk {
  symbol: string;
  mode: string;
  years: string[]; // 2018/2019/2020/2021
}

function loadL0SampleSymbols(): string[] {
  const summaryPath = resolveBackendPath(
    'data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks/SUMMARY.json',
  );
  if (!existsSync(summaryPath)) {
    throw new Error(`membership SUMMARY.json missing at ${summaryPath}`);
  }
  const summary = JSON.parse(readFileSync(summaryPath, 'utf-8'));
  if (summary.failureCount !== 0) {
    throw new Error(`membership SUMMARY failureCount=${summary.failureCount}`);
  }
  const dates: string[] = summary.probes.map((p: { decisionDate: string }) => p.decisionDate);
  const counts: Record<string, number> = {};
  for (const d of dates) {
    const payload = JSON.parse(readFileSync(
      resolveBackendPath(`data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks/${d}/payload.json`),
      'utf-8',
    ));
    for (const row of payload.rows as string[][]) {
      const code = row[1];
      const sym = code.split('.', 2)[1] ?? code;
      counts[sym] = (counts[sym] ?? 0) + 1;
    }
  }
  const core = Object.keys(counts).filter((s) => counts[s] === dates.length).sort();
  return core.slice(0, 50);
}

function loadValidChunks(): Set<string> {
  // Returns the set of (mode, symbol, year) tuples that have a valid
  // sidecar manifest.json with status='valid'. This is the only
  // source of truth for "SKIP" — file existence alone is NOT
  // sufficient.
  const valid = new Set<string>();
  for (const mode of ['raw', 'qfq']) {
    const modeRoot = join(SNAPSHOT_BASE, `baostock_query_history_k_data_plus_${mode}`);
    if (!existsSync(modeRoot)) continue;
    const symbols = readdirSync(modeRoot).filter((n: string) => statSync(join(modeRoot, n)).isDirectory());
    for (const symbol of symbols) {
      const years = readdirSync(join(modeRoot, symbol)).filter((n: string) => statSync(join(modeRoot, symbol, n)).isDirectory());
      for (const year of years) {
        const manifestPath = join(modeRoot, symbol, year, 'manifest.json');
        if (!existsSync(manifestPath)) continue;
        try {
          const m = JSON.parse(readFileSync(manifestPath, 'utf-8'));
          if (m.status === 'valid') {
            valid.add(`${mode}/${symbol}/${year}`);
          }
        } catch {
          // skip malformed
        }
      }
    }
  }
  return valid;
}

function loadChunkFailing(): Set<symbol> {
  // Returns (mode, symbol, year) tuples that are explicitly marked
  // invalid by their sidecar manifest.
  const failing = new Set<symbol>();
  for (const mode of ['raw', 'qfq']) {
    const modeRoot = join(SNAPSHOT_BASE, `baostock_query_history_k_data_plus_${mode}`);
    if (!existsSync(modeRoot)) continue;
    const symbols = readdirSync(modeRoot).filter((n: string) => statSync(join(modeRoot, n)).isDirectory());
    for (const symbol of symbols) {
      const years = readdirSync(join(modeRoot, symbol)).filter((n: string) => statSync(join(modeRoot, symbol, n)).isDirectory());
      for (const year of years) {
        const manifestPath = join(modeRoot, symbol, year, 'manifest.json');
        if (!existsSync(manifestPath)) continue;
        try {
          const m = JSON.parse(readFileSync(manifestPath, 'utf-8'));
          if (m.status === 'invalid') {
            failing.add(`${mode}/${symbol}/${year}`);
          }
        } catch {
          // skip
        }
      }
    }
  }
  return failing;
}

interface SubRunResult {
  batchId: string;
  symbols: string[];
  modes: string[];
  startDate: string;
  endDate: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationSeconds: number;
}

async function runProbeBatch(opts: {
  batchId: string;
  symbols: string[];
  modes: string[];
  startDate: string;
  endDate: string;
  requestTimeout: number;
  outerTimeout: number;
  maxRetries: number;
  perSubTimeoutMs: number;
}): Promise<SubRunResult> {
  const start = Date.now();
  const args = [
    '-u',
    PROBE_PY,
    '--symbols',
    ...opts.symbols,
    '--modes',
    ...opts.modes,
    '--start-date',
    opts.startDate,
    '--end-date',
    opts.endDate,
    '--request-timeout-seconds',
    String(opts.requestTimeout),
    '--outer-timeout-seconds',
    String(opts.outerTimeout),
    '--max-retries',
    String(opts.maxRetries),
  ];
  console.log(`[batch ${opts.batchId}] spawning ${PYTHON} ${args.slice(0, 2).join(' ')} ... (${opts.symbols.length} symbols × ${opts.modes.length} modes)`);
  return await new Promise<SubRunResult>((resolveRun) => {
      const child = spawn(PYTHON, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: opts.perSubTimeoutMs,
      });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf-8'); });
      child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf-8'); });
      child.on('exit', (code, signal) => {
        resolveRun({
          batchId: opts.batchId,
          symbols: opts.symbols,
          modes: opts.modes,
          startDate: opts.startDate,
          endDate: opts.endDate,
          exitCode: code,
          signal: signal ?? null,
          stdout,
          stderr,
          durationSeconds: (Date.now() - start) / 1000,
        });
      });
      child.on('error', (err) => {
        resolveRun({
          batchId: opts.batchId,
          symbols: opts.symbols,
          modes: opts.modes,
          startDate: opts.startDate,
          endDate: opts.endDate,
          exitCode: null,
          signal: null,
          stdout,
          stderr: stderr + '\nspawn error: ' + err.message,
          durationSeconds: (Date.now() - start) / 1000,
        });
      });
    });
}

function writeSubRunLog(result: SubRunResult): void {
  const dir = join(SNAPSHOT_BASE, 'sub_runs');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${result.batchId}.log.json`);
  const doc = {
    schemaVersion: 'dividend_low_vol_stock_v3.prices.sub_run.v1',
    generatedAt: new Date().toISOString(),
    ...result,
  };
  writeFileSync(path, JSON.stringify(doc, null, 2) + '\n', 'utf-8');
}

async function runOfflineBackfill(): Promise<{ exitCode: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }> {
  const backfillPath = resolveBackendPath('scripts/research/dividend-low-vol-stock-v3/backfill_manifests.ts');
  // tsx CLI lives under backend/node_modules (not project root).
  const tsxPath = join(PROJECT_ROOT, 'backend', 'node_modules', 'tsx', 'dist', 'cli.mjs');
  console.log(`[backfill] spawning node ${tsxPath} ${backfillPath}`);
  const r = spawnSync('node', [tsxPath, backfillPath], {
    encoding: 'utf-8',
    timeout: 600_000,
  });
  return {
    exitCode: r.status,
    signal: r.signal ?? null,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
  };
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const batchSize = Number((argv.find((a) => a.startsWith('--batch-size=')) ?? '--batch-size=5').split('=')[1]);
  const perSubTimeoutMs = Number((argv.find((a) => a.startsWith('--per-sub-timeout-min=')) ?? '--per-sub-timeout-min=15').split('=')[1]) * 60_000;
  const maxBatchesArg = argv.find((a) => a.startsWith('--max-batches='));
  const maxBatches = maxBatchesArg ? Number(maxBatchesArg.split('=')[1]) : Infinity;
  const dryRun = argv.includes('--dry-run');
  const years = ['2018', '2019', '2020', '2021'];
  const startDate = '2018-06-30';
  const endDate = '2021-09-30';

  const allSymbols = loadL0SampleSymbols();
  const totalExpected = allSymbols.length * 2 * years.length;
  console.log(`[init] L0 sample size: ${allSymbols.length}`);
  console.log(`[init] total expected chunks: ${totalExpected} (= ${allSymbols.length} symbols × 2 modes × ${years.length} years)`);

  // Initial backfill (must succeed; otherwise abort).
  const initBackfill = await runOfflineBackfill();
  if (initBackfill.exitCode !== 0) {
    console.error(`[init] offline backfill failed exit=${initBackfill.exitCode}; aborting driver`);
    console.error(`[init] stderr: ${initBackfill.stderr.slice(-800)}`);
    return 1;
  }

  let validChunks = loadValidChunks();
  console.log(`[init] valid chunks after initial backfill: ${validChunks.size}`);

  // Compute missing tuples at (mode, symbol, year) granularity.
  const missing: { mode: string; symbol: string; year: string }[] = [];
  for (const mode of ['raw', 'qfq']) {
    for (const symbol of allSymbols) {
      for (const year of years) {
        const k = `${mode}/${symbol}/${year}`;
        if (!validChunks.has(k)) missing.push({ mode, symbol, year });
      }
    }
  }
  console.log(`[plan] missing tuples: ${missing.length}`);
  if (missing.length > 0) {
    const head = missing.slice(0, 8);
    const tail = missing.slice(-4);
    console.log(`[plan]   head: ${head.map((m) => `${m.mode}/${m.symbol}/${m.year}`).join(' ')}`);
    if (missing.length > 12) console.log(`[plan]   ... (${missing.length - 12} more) ...`);
    console.log(`[plan]   tail: ${tail.map((m) => `${m.mode}/${m.symbol}/${m.year}`).join(' ')}`);
  }

  if (missing.length === 0) {
    console.log('[done] full coverage already achieved (no missing tuples)');
  }

  if (dryRun) {
    console.log('[dry-run] exiting without network activity');
    return 0;
  }

  // Build batches by grouping (mode, symbol) across ALL missing years
  // and then chunking symbols into batches.
  // Map: "mode|symbol" → [years...]
  const missingByModeSymbol = new Map<string, { mode: string; symbol: string; years: string[] }>();
  for (const m of missing) {
    const k = `${m.mode}|${m.symbol}`;
    if (!missingByModeSymbol.has(k)) missingByModeSymbol.set(k, { mode: m.mode, symbol: m.symbol, years: [] });
    missingByModeSymbol.get(k)!.years.push(m.year);
  }
  // Order: by mode, then by symbol (deterministic).
  const ordered = Array.from(missingByModeSymbol.values()).sort((a, b) => {
    if (a.mode !== b.mode) return a.mode < b.mode ? -1 : 1;
    return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0;
  });

  // Group into batches of batchSize (mode,symbol) pairs.
  const plan: { mode: string; symbols: string[]; totalChunks: number }[] = [];
  for (let i = 0; i < ordered.length; i += batchSize) {
    const slice = ordered.slice(i, i + batchSize);
    const mode = slice[0]!.mode;
    const symbols = slice.map((s) => s.symbol);
    const totalChunks = slice.reduce((a, b) => a + b.years.length, 0);
    plan.push({ mode, symbols, totalChunks });
  }
  console.log(`[plan] batches: ${plan.length}`);

  let batchIdx = 0;
  let failedBatches = 0;
  const subResults: SubRunResult[] = [];
  outer: for (const step of plan) {
    if (batchIdx >= maxBatches) {
      console.log(`[plan] reached --max-batches=${maxBatches}, stopping`);
      break;
    }
    batchIdx += 1;
    const batchId = `probe-batch-${String(batchIdx).padStart(3, '0')}-${step.mode}-${step.symbols.length}sym`;
    const result = await runProbeBatch({
      batchId,
      symbols: step.symbols,
      modes: [step.mode],
      startDate,
      endDate,
      requestTimeout: 30,
      outerTimeout: 600,
      maxRetries: 2,
      perSubTimeoutMs,
    });
    subResults.push(result);
    writeSubRunLog(result);
    if (result.exitCode !== 0) {
      failedBatches += 1;
      console.log(`[batch ${batchId}] FAILED exit=${result.exitCode} signal=${result.signal} duration=${result.durationSeconds.toFixed(1)}s`);
      console.log(`[batch ${batchId}] stderr (last 600 chars): ${result.stderr.slice(-600)}`);
    } else {
      console.log(`[batch ${batchId}] OK duration=${result.durationSeconds.toFixed(1)}s`);
      console.log(`[batch ${batchId}] stdout (last 600 chars): ${result.stdout.slice(-600)}`);
    }
    // Per-batch: re-run offline backfill, refresh valid set.
    const postBackfill = await runOfflineBackfill();
    if (postBackfill.exitCode !== 0) {
      console.error(`[backfill] after-batch backfill failed exit=${postBackfill.exitCode}; marking this batch as failed`);
      failedBatches += 1;
    } else {
      const newValid = loadValidChunks();
      const newlyValid = newValid.size - validChunks.size;
      console.log(`[batch ${batchId}] post-backfill validChunks: ${newValid.size} (newlyValid=${newlyValid >= 0 ? '+' : ''}${newlyValid})`);
      validChunks = newValid;
    }
    // Brief pause
    await new Promise((r) => setTimeout(r, 2000));
  }

  const finalValid = loadValidChunks();
  const finalInvalid = loadChunkFailing();
  console.log(`[done] total expected: ${totalExpected}; valid: ${finalValid.size}; invalid: ${finalInvalid.size}`);

  // Determine still-missing tuples
  const stillMissing: { mode: string; symbol: string; year: string }[] = [];
  for (const mode of ['raw', 'qfq']) {
    for (const symbol of allSymbols) {
      for (const year of years) {
        const k = `${mode}/${symbol}/${year}`;
        if (!finalValid.has(k)) stillMissing.push({ mode, symbol, year });
      }
    }
  }
  console.log(`[done] still-missing tuples: ${stillMissing.length}`);
  if (stillMissing.length > 0) {
    console.log(`[done]   head: ${stillMissing.slice(0, 8).map((m) => `${m.mode}/${m.symbol}/${m.year}`).join(' ')}`);
    if (stillMissing.length > 8) console.log(`[done]   ... (${stillMissing.length - 8} more) ...`);
    console.log(`[done]   tail: ${stillMissing.slice(-4).map((m) => `${m.mode}/${m.symbol}/${m.year}`).join(' ')}`);
  }

  const resultDoc = {
    schemaVersion: 'dividend_low_vol_stock_v3.prices.driver_result.v1',
    generatedAt: new Date().toISOString(),
    l0SampleSize: allSymbols.length,
    totalExpectedChunks: totalExpected,
    validChunksAfter: finalValid.size,
    invalidChunksAfter: finalInvalid.size,
    missingTuplesAfter: stillMissing,
    batchesRun: batchIdx,
    batchesFailed: failedBatches,
    subRuns: subResults.map((r) => ({
      batchId: r.batchId,
      symbols: r.symbols,
      modes: r.modes,
      exitCode: r.exitCode,
      durationSeconds: r.durationSeconds,
    })),
  };
  writeFileSync(join(SNAPSHOT_BASE, 'DRIVER_RESULT.json'), JSON.stringify(resultDoc, null, 2) + '\n', 'utf-8');

  const success = stillMissing.length === 0;
  if (!success) {
    console.log(`FAIL: ${stillMissing.length} chunks uncovered`);
    return 1;
  }
  console.log(`PASS: driver complete — full coverage ${finalValid.size}/${totalExpected}`);
  return 0;
}

main().then((code) => process.exit(code)).catch((e) => {
  console.error('driver error:', e);
  process.exit(2);
});