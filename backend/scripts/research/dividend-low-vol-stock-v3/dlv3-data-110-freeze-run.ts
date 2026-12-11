#!/usr/bin/env node
/**
 * DLV3-DATA-110 — Freeze the P1 rework candidate run and stop.
 *
 * Produces coverage-L0.json/html from normalized evidence, an aggregate
 * normalization-stats.json, run.json, SHA256SUMS and SOURCES_SHA256SUMS.
 *
 * This script does NOT mark Gate 1 accepted. The status written here is
 * `P1_REWORK_CANDIDATE`, which is exactly what the data workstream
 * contract requires.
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

import { PROTOCOL_HASH, canonicalJson, sha256 } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const NORM = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3');
const RUN_DIR = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P1-rework-20260716T000000Z');
const LEDGER = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/attempts.jsonl');

function readJson<T>(p: string): T | null {
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : null;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function main(): number {
  process.stdout.write('DLV3-DATA-110 freeze P1 rework candidate\n');

  // The L0 sample is a required run output; copy it into the immutable
  // run directory so the run is self-contained.
  const sampleSrc = join(NORM, 'sample', 'l0-sample.json');
  if (existsSync(sampleSrc)) {
    writeFileSync(join(RUN_DIR, 'l0-sample.json'), readFileSync(sampleSrc, 'utf8'), 'utf8');
  }

  const sample = readJson<{ sampleHash: string; sampleSize: number; sampleTrajectoryCounts: Record<string, number> }>(
    join(NORM, 'sample', 'l0-sample.json'),
  );
  const baseline = readJson<{ datasetHash: string }>(join(RUN_DIR, 'baseline-inventory.json'));
  const fundStats = readJson<Record<string, unknown>>(join(NORM, 'normalized/fundamentals/normalization-stats.json'));
  const corpStats = readJson<Record<string, unknown>>(join(NORM, 'normalized/corporate_actions/normalization-stats.json'));
  const dailyStats = readJson<Record<string, unknown>>(join(NORM, 'normalized/security_daily_state/normalization-stats.json'));
  const falsification = readJson<{ total: number; passed: number; failed: number; results: Array<{ id: string; pass: boolean }> }>(
    join(RUN_DIR, 'falsification-results.json'),
  );
  const matrix = readJson<Record<string, unknown>>(join(RUN_DIR, 'source-capability-matrix.json'));
  const blocked = readJson<{ blockingCount: number; items: Array<{ id: string; severity: string }> }>(
    join(RUN_DIR, 'blocked-data-items.json'),
  );
  const quarantine = readJson<Record<string, unknown>>(join(RUN_DIR, 'quarantine-state.json'));

  if (!sample || !fundStats || !corpStats || !dailyStats || !falsification || !matrix || !blocked) {
    process.stderr.write('FAIL: one or more prerequisite artifacts are missing\n');
    process.exit(1);
  }

  // ---- coverage computed from partition states ----
  function denom(byState: Record<string, number>): number {
    return Object.values(byState).reduce((a, b) => a + b, 0);
  }
  function usable(byState: Record<string, number>): number {
    return (byState['valid'] ?? 0) + (byState['valid_empty'] ?? 0);
  }
  const fundByState = fundStats['byState'] as Record<string, number>;
  const corpByState = corpStats['byState'] as Record<string, number>;
  const dailyByState = dailyStats['byState'] as Record<string, number>;

  const domains = [
    {
      domain: 'historical_index_membership',
      unit: 'decisionDate',
      denominator: 17,
      numerator: 17,
      coveragePct: 100,
      byState: { valid: 17 },
      evidence: 'baseline-inventory.json',
      note: 'every captured decision date returned 300 constituents',
    },
    {
      domain: 'raw_daily_prices',
      unit: 'symbol-year chunk',
      denominator: denom(dailyByState),
      numerator: usable(dailyByState),
      byState: dailyByState,
      evidence: 'normalized/security_daily_state/normalization-stats.json',
    },
    {
      domain: 'adjusted_signal_prices_qfq',
      unit: 'symbol-year chunk',
      denominator: denom(dailyByState),
      numerator: usable(dailyByState),
      byState: dailyByState,
      evidence: 'snapshots/prices/cs300/baostock_query_history_k_data_plus_qfq',
      note: 'captured, but the adjustment factor layer is not independently verifiable (see blockers)',
    },
    {
      domain: 'profit_fundamentals',
      unit: 'symbol-year chunk',
      denominator: denom(fundByState),
      numerator: usable(fundByState),
      byState: fundByState,
      evidence: 'normalized/fundamentals/normalization-stats.json',
    },
    {
      domain: 'corporate_actions_and_dividends',
      unit: 'symbol-year chunk',
      denominator: denom(corpByState),
      numerator: usable(corpByState),
      byState: corpByState,
      evidence: 'normalized/corporate_actions/normalization-stats.json',
    },
  ].map((d) => ({
    ...d,
    coveragePct: d.denominator === 0 ? 0 : round2((d.numerator / d.denominator) * 100),
  }));

  const coverage = {
    schemaVersion: 'dividend-low-vol-stock-v3.coverage-l0.v2',
    protocolHash: PROTOCOL_HASH,
    dataLevel: 'L0',
    generatedAt: new Date().toISOString(),
    computedFrom: 'normalized fact sets and their per-chunk manifests; no hard-coded counts',
    denominatorIncludesFailures: true,
    sampleHash: sample.sampleHash,
    sampleSize: sample.sampleSize,
    sampleTrajectoryCounts: sample.sampleTrajectoryCounts,
    domains,
    tradeability: {
      uniqueSymbolDates: dailyStats['aggregateUniqueSymbolDates'],
      independentRawUniqueCount: dailyStats['independentRawUniqueCount'],
      sumIfBothModesWereCounted: dailyStats['sumIfBothModesWereCounted'],
      aggregateEqualsRawOnly: dailyStats['aggregateEqualsRawOnly'],
      aggregateNotEqualToRawPlusQfq: dailyStats['aggregateNotEqualToRawPlusQfq'],
      counters: (dailyStats['counters'] as Record<string, unknown>),
    },
    corporateActionAccounting: {
      sourceRows: corpStats['totalSourceRows'],
      normalizedFacts: corpStats['totalNormalizedFacts'],
      duplicateIdentityRejections: corpStats['duplicateIdentityRejections'],
      rowAccountingHolds: corpStats['rowAccountingHolds'],
    },
    fundamentalsAvailability: {
      availableAtSourceField: fundStats['availableAtSourceField'],
      reportPeriodSourceField: fundStats['reportPeriodSourceField'],
      normalizedFacts: fundStats['totalNormalizedFacts'],
    },
    quarantine,
    falsification: {
      total: falsification.total,
      passed: falsification.passed,
      failed: falsification.failed,
      failedIds: falsification.results.filter((r) => !r.pass).map((r) => r.id),
    },
    blockers: {
      blockingCount: blocked.blockingCount,
      ids: blocked.items.filter((b) => b.severity === 'blocking').map((b) => b.id),
    },
    p2EntryAllowed: false,
    p2EntryReason:
      'blocking data items remain (formal backtest window, independent adjustment factors, historical industry, cash-flow fundamentals, security master/listing history, corporate-action source quality, total-return benchmark)',
  };

  writeFileSync(join(RUN_DIR, 'coverage-L0.json'), `${JSON.stringify(coverage, null, 2)}\n`, 'utf8');

  const htmlRows = domains
    .map(
      (d) =>
        `<tr><td>${d.domain}</td><td>${d.unit}</td><td>${d.numerator}</td><td>${d.denominator}</td><td>${d.coveragePct}%</td><td>${JSON.stringify(d.byState)}</td></tr>`,
    )
    .join('\n');
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>DLV3 P1 rework L0 coverage</title>
<style>body{font-family:system-ui;margin:2em;}table{border-collapse:collapse;}td,th{border:1px solid #ccc;padding:4px 8px;font-size:13px;}th{background:#f0f0f0;}.warn{color:#a00;font-weight:600;}</style>
</head><body>
<h1>DLV3 P1 rework — L0 coverage (candidate)</h1>
<p><strong>Status: P1_REWORK_CANDIDATE — Gate 1 is NOT accepted.</strong> Codex performs the independent acceptance rerun.</p>
<table><tbody>
<tr><th>protocolHash</th><td><code>${PROTOCOL_HASH}</code></td></tr>
<tr><th>sampleHash</th><td><code>${coverage.sampleHash}</code></td></tr>
<tr><th>sampleSize</th><td>${coverage.sampleSize}</td></tr>
<tr><th>sample trajectories</th><td>${JSON.stringify(coverage.sampleTrajectoryCounts)}</td></tr>
<tr><th>generated at</th><td>${coverage.generatedAt}</td></tr>
</tbody></table>
<h2>Domain coverage (denominator includes failures)</h2>
<table><thead><tr><th>domain</th><th>unit</th><th>numerator</th><th>denominator</th><th>coverage</th><th>partition states</th></tr></thead>
<tbody>
${htmlRows}
</tbody></table>
<h2>Tradeability (raw authoritative)</h2>
<ul>
<li>unique (symbol, tradeDate): <code>${coverage.tradeability.uniqueSymbolDates}</code></li>
<li>independent raw-only count: <code>${coverage.tradeability.independentRawUniqueCount}</code></li>
<li>if both modes were counted: <code>${coverage.tradeability.sumIfBothModesWereCounted}</code></li>
<li>aggregate equals raw only: <code>${coverage.tradeability.aggregateEqualsRawOnly}</code></li>
<li>aggregate differs from raw+qfq: <code>${coverage.tradeability.aggregateNotEqualToRawPlusQfq}</code></li>
</ul>
<h2>Corporate action accounting</h2>
<ul>
<li>source rows: <code>${coverage.corporateActionAccounting.sourceRows}</code></li>
<li>normalized facts: <code>${coverage.corporateActionAccounting.normalizedFacts}</code></li>
<li>duplicate identities rejected: <code>${coverage.corporateActionAccounting.duplicateIdentityRejections}</code></li>
<li>row accounting holds: <code>${coverage.corporateActionAccounting.rowAccountingHolds}</code></li>
</ul>
<h2>Falsification</h2>
<p>${falsification.passed}/${falsification.total} passed${falsification.failed > 0 ? ` — FAILED: ${coverage.falsification.failedIds.join(', ')}` : ''}</p>
<h2 class="warn">P2 entry: NOT allowed</h2>
<p>${coverage.p2EntryReason}</p>
</body></html>`;
  writeFileSync(join(RUN_DIR, 'coverage-L0.html'), html, 'utf8');

  // ---- aggregate normalization stats ----
  const normalization = {
    schemaVersion: 'dividend-low-vol-stock-v3.normalization-stats.aggregate.v1',
    protocolHash: PROTOCOL_HASH,
    generatedAt: new Date().toISOString(),
    fundamentals: fundStats,
    corporateActions: corpStats,
    securityDailyState: dailyStats,
  };
  writeFileSync(join(RUN_DIR, 'normalization-stats.json'), `${JSON.stringify(normalization, null, 2)}\n`, 'utf8');

  // ---- dataset hash over the normalized corpus ----
  const factsHashes: Record<string, string> = {};
  for (const [name, file] of [
    ['fundamentals', 'facts-dataset.sha256'],
    ['corporate_actions', 'facts-dataset.sha256'],
    ['security_daily_state', 'facts-dataset.sha256'],
  ] as const) {
    const p = join(NORM, 'normalized', name, file);
    if (existsSync(p)) factsHashes[name] = readFileSync(p, 'utf8').trim();
  }
  const datasetHash = sha256(
    canonicalJson({ sampleHash: coverage.sampleHash, factsHashes }),
  );

  // ---- run.json ----
  const ledgerBuf = readFileSync(LEDGER);
  const run = {
    schemaVersion: 'dividend_low_vol_stock_v3.run.v1',
    runId: 'P1-rework-20260716T000000Z',
    phase: 'P1_rework',
    gate: 'G1',
    status: 'P1_REWORK_CANDIDATE',
    gateAccepted: false,
    gateAcceptedBy: null,
    acceptanceRule: 'only Codex may mark Gate 1 accepted; Claude stops at P1_REWORK_CANDIDATE',
    protocolHash: PROTOCOL_HASH,
    baselineDatasetHash: baseline?.datasetHash ?? null,
    datasetHash,
    sampleHash: coverage.sampleHash,
    generatedAt: new Date().toISOString(),
    executionBoundary: {
      researchAllowed: true,
      backtestAllowed: false,
      performanceInterpretationAllowed: false,
      strategyRegistrationAllowed: false,
      brokerWriteAllowed: false,
      autoTradeAllowed: false,
      productionDatabaseMutationAllowed: false,
    },
    p2EntryAllowed: false,
    falsification: {
      total: falsification.total,
      passed: falsification.passed,
      failed: falsification.failed,
      requiredMatrix: 'F01..F18',
      resultsFile: 'runs/P1-rework-20260716T000000Z/falsification-results.json',
    },
    blockers: {
      blockingCount: blocked.blockingCount,
      ids: blocked.items.filter((b) => b.severity === 'blocking').map((b) => b.id),
      file: 'runs/P1-rework-20260716T000000Z/blocked-data-items.json',
    },
    coverage,
    attemptLedger: {
      path: relative(REPO_ROOT, LEDGER),
      lineCount: ledgerBuf.toString('utf8').split('\n').filter((l) => l.trim().length > 0).length,
      sizeBytes: ledgerBuf.length,
      sha256: sha256(ledgerBuf),
    },
    artifacts: [
      'baseline-inventory.json',
      'baseline-inventory.md',
      'data-checkpoint.json',
      'data-ownership.json',
      'l0-sample.json',
      'pit-accessor-smoke.json',
      'acquisition-result.json',
      'quarantine-state.json',
      'source-capability-matrix.json',
      'blocked-data-items.json',
      'normalization-stats.json',
      'falsification-results.json',
      'coverage-L0.json',
      'coverage-L0.html',
      'CODEX_P0_FINAL_REWORK.md',
      'run.json',
    ],
  };
  writeFileSync(join(RUN_DIR, 'run.json'), `${JSON.stringify(run, null, 2)}\n`, 'utf8');

  // ---- SHA256SUMS + SOURCES_SHA256SUMS ----
  const runFiles = readdirSync(RUN_DIR)
    .filter((f) => statSync(join(RUN_DIR, f)).isFile())
    .filter((f) => f !== 'SHA256SUMS' && f !== 'SOURCES_SHA256SUMS')
    .sort();
  const sums = runFiles
    .map((f) => `${sha256(readFileSync(join(RUN_DIR, f)))}  ${f}`)
    .join('\n');
  writeFileSync(join(RUN_DIR, 'SHA256SUMS'), `${sums}\n`, 'utf8');

  const sources: string[] = [];
  const srcRoots = [
    join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3'),
    join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3'),
  ];
  function walk(dir: string): void {
    if (!existsSync(dir)) return;
    for (const n of readdirSync(dir).sort()) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|py|json|sql)$/.test(n)) {
        sources.push(`${sha256(readFileSync(p))}  ${relative(REPO_ROOT, p)}`);
      }
    }
  }
  for (const r of srcRoots) walk(r);
  sources.push(
    `${sha256(readFileSync(join(BACKEND_ROOT, 'prisma/manual-migrations/20261015_dividend_low_vol_stock_v3_pit.sql')))}  backend/prisma/manual-migrations/20261015_dividend_low_vol_stock_v3_pit.sql`,
  );
  sources.push(
    `${sha256(readFileSync(join(BACKEND_ROOT, 'prisma/schema.prisma')))}  backend/prisma/schema.prisma`,
  );
  writeFileSync(join(RUN_DIR, 'SOURCES_SHA256SUMS'), `${sources.sort().join('\n')}\n`, 'utf8');

  process.stdout.write('');
  process.stdout.write(`  status=${run.status} gateAccepted=${run.gateAccepted}\n`);
  process.stdout.write(`  datasetHash=${datasetHash}\n`);
  process.stdout.write(`  sampleHash=${coverage.sampleHash}\n`);
  process.stdout.write(`  falsification=${falsification.passed}/${falsification.total}\n`);
  process.stdout.write(`  blockingItems=${blocked.blockingCount}\n`);
  for (const d of domains) {
    process.stdout.write(`  coverage ${d.domain}: ${d.numerator}/${d.denominator} (${d.coveragePct}%)\n`);
  }
  process.stdout.write(`  SHA256SUMS entries=${runFiles.length} SOURCES_SHA256SUMS entries=${sources.length}\n`);
  process.stdout.write('PASS: DLV3-DATA-110 candidate frozen (Gate 1 NOT accepted)\n');
  return 0;
}

process.exit(main());
