#!/usr/bin/env node
/**
 * DLV3-DATA-106 — Idempotent quarantine + coverage computed from
 * normalized records.
 *
 * Quarantine rules (P1_REWORK_EXECUTION_CONTRACT §4 "Tradeability"):
 *   - The FIRST run preserves the original qfq sidecar bytes inside a
 *     quarantine tree.
 *   - Later runs MUST detect an existing `*.ignored.v1` overlay, skip it,
 *     report it as alreadyIgnored, and NOT create a second timestamped
 *     tree and NOT re-wrap the overlay.
 *   - The preserved original hash must not change across runs.
 *
 * Coverage rules:
 *   - Every number is computed from the normalized fact sets and the
 *     manifests. There are no hard-coded success phrases.
 */

import { createHash } from 'node:crypto';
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

import { PARTITION_STATES, canonicalJson, sha256, PROTOCOL_HASH } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const PRICE_ROOT = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/snapshots/prices/cs300');
const QFQ_ROOT = join(PRICE_ROOT, 'baostock_query_history_k_data_plus_qfq');
const NORM_ROOT = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/normalized');
const RUN_DIR = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P1-rework-20260716T000000Z');

const IGNORED_SCHEMA = 'dividend_low_vol_stock_v3.tradeability.ignored.v1';
const DEPRECATED_SCHEMA = 'dividend_low_vol_stock_v3.tradeability.deprecated.v1';

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((n) => join(dir, n)).filter((p) => statSync(p).isDirectory()).sort();
}

/**
 * Locate the single existing quarantine tree, if any. The tree name may
 * carry the historical malformed timestamp; we never create a new one
 * when one already exists.
 */
function findExistingQuarantineTree(): string | null {
  const qdir = join(PRICE_ROOT, 'quarantine');
  if (!existsSync(qdir)) return null;
  const trees = readdirSync(qdir)
    .map((n) => join(qdir, n))
    .filter((p) => statSync(p).isDirectory() && p.includes('deprecated_qfq_tradeability'));
  if (trees.length === 0) return null;
  if (trees.length > 1) {
    process.stderr.write(
      `FAIL: ${trees.length} deprecated_qfq_tradeability trees exist; refusing to guess which is authoritative.\n`,
    );
    process.exit(1);
  }
  return trees[0]!;
}

function main(): number {
  console.log('DLV3-DATA-106 idempotent quarantine + coverage');
  console.log(`  priceRoot=${relative(REPO_ROOT, PRICE_ROOT)}`);

  // ---------------------------------------------------------------------
  // Phase 1: quarantine
  // ---------------------------------------------------------------------
  const existingTree = findExistingQuarantineTree();
  let movedThisRun = 0;
  let alreadyIgnored = 0;
  let originalPreserved = 0;
  const observedOriginalHashes: string[] = [];
  const anomalies: string[] = [];

  const qfqSymbols = listDirs(QFQ_ROOT);
  for (const symbolDir of qfqSymbols) {
    const symbol = dirname_(symbolDir);
    for (const yearDir of listDirs(symbolDir)) {
      const year = dirname_(yearDir);
      const sidecarPath = join(yearDir, 'tradeability.json');
      if (!existsSync(sidecarPath)) continue;

      const raw = readFileSync(sidecarPath, 'utf8');
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        anomalies.push(`unparseable sidecar: ${sidecarPath}`);
        continue;
      }

      if (parsed['schemaVersion'] === IGNORED_SCHEMA) {
        // Already quarantined by an earlier run. Do nothing at all.
        alreadyIgnored += 1;
        const orig = parsed['originalPayloadSha256'];
        if (typeof orig === 'string') {
          observedOriginalHashes.push(orig);
          originalPreserved += 1;
        }
        continue;
      }

      if (existingTree === null) {
        process.stderr.write(
          'FAIL: a non-ignored qfq sidecar exists but no quarantine tree is present; refusing to invent a tree mid-run.\n',
        );
        process.exit(1);
      }

      // First-time quarantine for this sidecar.
      const preserved = join(existingTree, symbol, year);
      mkdirSync(preserved, { recursive: true });
      const preservedPath = join(preserved, 'tradeability.json');
      const originalSha = sha256(raw);
      if (!existsSync(preservedPath)) {
        writeFileSync(
          preservedPath,
          `${JSON.stringify({
            schemaVersion: DEPRECATED_SCHEMA,
            deprecatedBy: 'DLV3-DATA-106: raw is the authoritative trade-status source; qfq is a price derivative and never a second status observation',
            originalPayloadSha256: originalSha,
            original: raw,
          }, null, 2)}\n`,
          'utf8',
        );
      }
      writeFileSync(
        sidecarPath,
        `${JSON.stringify({
          schemaVersion: IGNORED_SCHEMA,
          ignoredBy: 'DLV3-DATA-106: raw is authoritative; qfq sidecar preserved in quarantine',
          movedTo: preservedPath,
          originalPayloadSha256: originalSha,
        }, null, 2)}\n`,
        'utf8',
      );
      observedOriginalHashes.push(originalSha);
      originalPreserved += 1;
      movedThisRun += 1;
    }
  }

  // Tree count must never grow.
  const treeCountAfter = existsSync(join(PRICE_ROOT, 'quarantine'))
    ? readdirSync(join(PRICE_ROOT, 'quarantine')).filter((n) => n.includes('deprecated_qfq_tradeability')).length
    : 0;
  if (treeCountAfter > 1) {
    anomalies.push(`quarantine tree count grew to ${treeCountAfter}`);
  }

  const originalHashSetSha = sha256(observedOriginalHashes.slice().sort().join('\n'));

  // ---------------------------------------------------------------------
  // Phase 2: coverage computed from normalized records
  // ---------------------------------------------------------------------
  function loadStats(domainDir: string, statsFile: string): Record<string, unknown> | null {
    const p = join(domainDir, statsFile);
    return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>) : null;
  }

  const fundStats = loadStats(join(NORM_ROOT, 'fundamentals'), 'normalization-stats.json');
  const corpStats = loadStats(join(NORM_ROOT, 'corporate_actions'), 'normalization-stats.json');
  const dailyStats = loadStats(join(NORM_ROOT, 'security_daily_state'), 'normalization-stats.json');

  if (!fundStats || !corpStats || !dailyStats) {
    process.stderr.write('FAIL: a normalization stats file is missing; run DLV3-DATA-102/103/104 first\n');
    process.exit(1);
  }

  const fundByState = fundStats['byState'] as Record<string, number>;
  const corpByState = corpStats['byState'] as Record<string, number>;
  const dailyByState = dailyStats['byState'] as Record<string, number>;

  function usableStates(byState: Record<string, number>): number {
    return (byState['valid'] ?? 0) + (byState['valid_empty'] ?? 0);
  }

  /**
   * The coverage denominator is the sum of every partition state, not a
   * separately maintained counter. This keeps the denominator honest: a
   * chunk that becomes invalid or missing still counts against coverage,
   * and nothing can shrink the denominator by dropping a failure.
   */
  function denominatorFrom(byState: Record<string, number>): number {
    return Object.values(byState).reduce((a, b) => a + b, 0);
  }

  const declaredFundChunks = (fundStats['chunkCount'] as number | undefined) ?? null;
  const declaredCorpChunks = (corpStats['chunkCount'] as number | undefined) ?? null;
  const fundDenominator = denominatorFrom(fundByState);
  const corpDenominator = denominatorFrom(corpByState);
  const dailyDenominator = denominatorFrom(dailyByState);

  if (
    (declaredFundChunks !== null && declaredFundChunks !== fundDenominator) ||
    (declaredCorpChunks !== null && declaredCorpChunks !== corpDenominator)
  ) {
    process.stderr.write(
      `FAIL: declared chunkCount disagrees with the sum of partition states\n` +
      `  fundamentals declared=${declaredFundChunks} summed=${fundDenominator}\n` +
      `  corporate_actions declared=${declaredCorpChunks} summed=${corpDenominator}\n`,
    );
    process.exit(1);
  }
  const fundUsable = usableStates(fundByState);
  const corpUsable = usableStates(corpByState);
  const dailyUsable = usableStates(dailyByState);

  const coverage = {
    schemaVersion: 'dividend-low-vol-stock-v3.coverage-l0.v2',
    protocolHash: PROTOCOL_HASH,
    generatedAt: new Date().toISOString(),
    dataLevel: 'L0',
    computedFrom: 'normalized fact sets and their manifests; no hard-coded success counts',
    partitionStateVocabulary: PARTITION_STATES,
    domains: {
      fundamentals: {
        denominator: fundDenominator,
        numerator: fundUsable,
        coveragePct: fundDenominator === 0 ? 0 : round2((fundUsable / fundDenominator) * 100),
        byState: fundByState,
        sourceRows: fundStats['totalSourceRows'],
        normalizedFacts: fundStats['totalNormalizedFacts'],
        availableAtSourceField: fundStats['availableAtSourceField'],
      },
      corporate_actions: {
        denominator: corpDenominator,
        numerator: corpUsable,
        coveragePct: corpDenominator === 0 ? 0 : round2((corpUsable / corpDenominator) * 100),
        byState: corpByState,
        sourceRows: corpStats['totalSourceRows'],
        normalizedFacts: corpStats['totalNormalizedFacts'],
        multiRowChunks: corpStats['multiRowChunks'],
        duplicateIdentityRejections: corpStats['duplicateIdentityRejections'],
        rowAccountingHolds: corpStats['rowAccountingHolds'],
      },
      security_daily_state: {
        denominator: dailyDenominator,
        numerator: dailyUsable,
        coveragePct: dailyDenominator === 0 ? 0 : round2((dailyUsable / dailyDenominator) * 100),
        byState: dailyByState,
        normalizedFacts: dailyStats['normalizedFactCount'],
        aggregateUniqueSymbolDates: dailyStats['aggregateUniqueSymbolDates'],
        aggregateEqualsRawOnly: dailyStats['aggregateEqualsRawOnly'],
        aggregateNotEqualToRawPlusQfq: dailyStats['aggregateNotEqualToRawPlusQfq'],
      },
    },
    quarantine: {
      movedThisRun,
      alreadyIgnored,
      originalPreserved,
      treeCount: treeCountAfter,
      existingTree: existingTree === null ? null : relative(REPO_ROOT, existingTree),
      originalHashSetSha256: originalHashSetSha,
      anomalies,
    },
  };

  mkdirSync(RUN_DIR, { recursive: true });
  writeFileSync(join(RUN_DIR, 'quarantine-state.json'), `${JSON.stringify(coverage.quarantine, null, 2)}\n`, 'utf8');

  console.log('');
  console.log(`  quarantine: movedThisRun=${movedThisRun} alreadyIgnored=${alreadyIgnored} originalPreserved=${originalPreserved} treeCount=${treeCountAfter}`);
  console.log(`  originalHashSetSha256=${originalHashSetSha}`);
  console.log(`  anomalies=${anomalies.length}`);
  console.log(`  fundamentals  ${fundUsable}/${fundDenominator} (${coverage.domains.fundamentals.coveragePct}%)`);
  console.log(`  corp_actions  ${corpUsable}/${corpDenominator} (${coverage.domains.corporate_actions.coveragePct}%)`);
  console.log(`  daily_state   ${dailyUsable}/${dailyDenominator} (${coverage.domains.security_daily_state.coveragePct}%)`);
  console.log(`  dailyState aggregateEqualsRawOnly=${dailyStats['aggregateEqualsRawOnly']} aggregateNotEqualToRawPlusQfq=${dailyStats['aggregateNotEqualToRawPlusQfq']}`);

  const ok =
    treeCountAfter <= 1 &&
    anomalies.length === 0 &&
    movedThisRun + alreadyIgnored === originalPreserved;
  console.log(ok ? 'PASS: DLV3-DATA-106 quarantine idempotent and coverage computed' : 'FAIL: quarantine/coverage invariants broken');
  return ok ? 0 : 1;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function dirname_(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1]!;
}

process.exit(main());
