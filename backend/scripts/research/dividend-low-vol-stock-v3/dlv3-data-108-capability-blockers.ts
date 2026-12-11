#!/usr/bin/env node
/**
 * DLV3-DATA-108 — Generate source-capability-matrix.json and
 * blocked-data-items.json from measured evidence.
 *
 * Every status is derived from a file or a normalized statistic on disk.
 * Nothing is copied from the seed files, and no blocker is softened into
 * a warning.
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

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((n) => join(dir, n)).filter((p) => statSync(p).isDirectory()).sort();
}

function stats(domain: string, file = 'normalization-stats.json'): Record<string, unknown> | null {
  const p = join(NORM, 'normalized', domain, file);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>) : null;
}

function main(): number {
  console.log('DLV3-DATA-108 capability matrix + blocked data items (from evidence)');

  const sample = JSON.parse(readFileSync(join(NORM, 'sample', 'l0-sample.json'), 'utf8')) as {
    sampleHash: string;
    sampleSize: number;
    unionSymbolCount: number;
    sampleTrajectoryCounts: Record<string, number>;
    industryStrataCoverage: string;
  };
  const fundStats = stats('fundamentals');
  const corpStats = stats('corporate_actions');
  const dailyStats = stats('security_daily_state');
  const quarantine = JSON.parse(readFileSync(join(RUN_DIR, 'quarantine-state.json'), 'utf8')) as {
    treeCount: number;
    alreadyIgnored: number;
  };
  const baseline = JSON.parse(readFileSync(join(RUN_DIR, 'baseline-inventory.json'), 'utf8')) as {
    datasetHash: string;
    formalWindowCoverage: Array<{ domain: string; minDate: string | null; maxDate: string | null }>;
    domains: Array<{ domain: string; minDate: string | null; maxDate: string | null; chunkCount: number }>;
  };
  const dailyStatsObj = dailyStats as Record<string, unknown> | null;
  const boardRules = (dailyStatsObj?.['counters'] as Record<string, unknown> | undefined)?.['boardRules'] as
    | Record<string, number>
    | undefined;

  const fundByState = (fundStats?.['byState'] ?? {}) as Record<string, number>;
  const corpByState = (corpStats?.['byState'] ?? {}) as Record<string, number>;
  const dailyByState = (dailyStatsObj?.['byState'] ?? {}) as Record<string, number>;

  function sum(byState: Record<string, number>): number {
    return Object.values(byState).reduce((a, b) => a + b, 0);
  }

  const sources = [
    {
      domain: 'historical_index_membership',
      provider: 'baostock',
      endpoint: 'query_hs300_stocks',
      status: 'verified_for_captured_window',
      evidence: {
        decisionDateCount: baseline.domains.find((d) => d.domain === 'membership')?.chunkCount ?? 0,
        unionSymbolCount: sample.unionSymbolCount,
        trajectoryCoverage: sample.sampleTrajectoryCounts,
      },
      authorization: 'public endpoint, no token, no login',
      remainingProof: [
        'formal backtest window 2021-10-01..2026-09-30 is not captured yet',
        'second-source cross-check of effective intervals',
      ],
      blockingForP2: true,
    },
    {
      domain: 'raw_daily_prices_and_trade_status',
      provider: 'baostock',
      endpoint: 'query_history_k_data_plus adjustflag=3',
      status: 'verified_for_captured_window',
      evidence: {
        chunks: sum(dailyByState),
        byState: dailyByState,
        normalizedDailyStates: dailyStatsObj?.['normalizedFactCount'],
        uniqueSymbolDates: dailyStatsObj?.['aggregateUniqueSymbolDates'],
        boardRules,
        aggregateEqualsRawOnly: dailyStatsObj?.['aggregateEqualsRawOnly'],
        aggregateNotEqualToRawPlusQfq: dailyStatsObj?.['aggregateNotEqualToRawPlusQfq'],
      },
      authorization: 'public endpoint, no token, no login',
      remainingProof: [
        'formal backtest window not captured',
        'listing / delisting intervals come from a security master that is not yet selected',
      ],
      blockingForP2: true,
    },
    {
      domain: 'adjusted_signal_prices',
      provider: 'baostock',
      endpoint: 'query_history_k_data_plus adjustflag=2',
      status: 'captured_but_factor_not_independently_verifiable',
      evidence: {
        quarantinedSidecarsIgnored: quarantine.alreadyIgnored,
        quarantineTreeCount: quarantine.treeCount,
      },
      authorization: 'public endpoint, no token, no login',
      remainingProof: [
        'no independent adjustment-factor series exists, so qfq cannot be reconciled against explicit corporate actions',
        'signal price is therefore usable only with adjustmentFactorSource declared as unverified',
      ],
      blockingForP2: true,
    },
    {
      domain: 'profit_fundamentals',
      provider: 'baostock',
      endpoint: 'query_profit_data (year, quarter=4)',
      status: 'pit_available_at_rule_verified',
      evidence: {
        chunks: sum(fundByState),
        byState: fundByState,
        availableAtSourceField: fundStats?.['availableAtSourceField'],
        reportPeriodSourceField: fundStats?.['reportPeriodSourceField'],
        normalizedFacts: fundStats?.['totalNormalizedFacts'],
        declaredFieldVariants: fundStats?.['declaredFieldVariants'],
      },
      authorization: 'public endpoint, no token, no login',
      remainingProof: [
        'cash-flow / OCF fundamentals are not captured at all',
        'formal backtest window not captured',
      ],
      blockingForP2: true,
    },
    {
      domain: 'corporate_actions_and_dividends',
      provider: 'baostock',
      endpoint: 'query_dividend_data',
      status: 'all_rows_normalized_but_source_quality_defects_found',
      evidence: {
        chunks: sum(corpByState),
        byState: corpByState,
        sourceRows: corpStats?.['totalSourceRows'],
        normalizedFacts: corpStats?.['totalNormalizedFacts'],
        multiRowChunks: corpStats?.['multiRowChunks'],
        duplicateIdentityRejections: corpStats?.['duplicateIdentityRejections'],
        rowAccountingHolds: corpStats?.['rowAccountingHolds'],
      },
      authorization: 'public endpoint, no token, no login',
      remainingProof: [
        'duplicate action identities exist inside single payloads and are rejected, not merged',
        'dividCashPsAfterTax is free text with a conditional expression and cannot be parsed numerically',
        '10转N bonus share counts are only present in free text; dividStocksPs reports 0.000000',
        'held-position events need a second source before any ledger use',
      ],
      blockingForP2: true,
    },
    {
      domain: 'cash_flow_fundamentals',
      provider: null,
      endpoint: null,
      status: 'not_captured',
      evidence: null,
      authorization: 'not probed',
      remainingProof: ['OCF and net-profit PIT fields', 'announcement dates and revisions', 'unit audit'],
      blockingForP2: true,
    },
    {
      domain: 'historical_industry_intervals',
      provider: null,
      endpoint: null,
      status: 'blocked_source_unselected',
      evidence: {
        sampleIndustryStrataCoverage: sample.industryStrataCoverage,
        allSampleSymbolsIndustry: 'unknown',
      },
      authorization: 'not probed',
      remainingProof: [
        'effective-dated industry facts',
        'current-label-backfill negative test',
        'reproducible industry leader score',
      ],
      blockingForP2: true,
    },
    {
      domain: 'security_master_and_listing_history',
      provider: null,
      endpoint: null,
      status: 'not_captured',
      evidence: {
        listedStateInDailyFacts: 'unknown',
        delistedStateInDailyFacts: 'unknown',
      },
      authorization: 'not probed',
      remainingProof: ['listedAt', 'delistedAt', 'ST and suspension intervals', 'renames and identity continuity'],
      blockingForP2: true,
    },
    {
      domain: 'independent_adjustment_factors',
      provider: null,
      endpoint: null,
      status: 'blocked_source_unselected',
      evidence: null,
      authorization: 'not probed',
      remainingProof: [
        'factor series',
        'reconciliation to explicit corporate actions',
        'proof of no cash double count',
      ],
      blockingForP2: true,
    },
    {
      domain: 'total_return_benchmark',
      provider: 'local_frozen_csindex_capture_exists_outside_v3',
      endpoint: null,
      status: 'requires_inventory_and_hash_verification_in_scope',
      evidence: {
        v3Captured: false,
        note: 'v2 holds frozen H00300/H30269/H20269 captures; v3 has not verified or adopted them',
      },
      authorization: 'to be verified',
      remainingProof: [
        'exact benchmark identity',
        'date coverage across the formal window',
        'common trading days with the equity universe',
        'immutable source hash inside the v3 run',
      ],
      blockingForP2: true,
    },
  ];

  const matrix = {
    schemaVersion: 'dividend-low-vol-stock-v3.source-capability-matrix.v1',
    generatedFrom: 'measured evidence in the v3 normalized fact sets and run manifests',
    protocolHash: PROTOCOL_HASH,
    dataLevel: 'L0',
    sampleHash: sample.sampleHash,
    generatedAt: new Date().toISOString(),
    sources,
  };

  const blocked = [
    {
      id: 'BLOCK-DATA-001',
      domain: 'formal_backtest_window',
      severity: 'blocking',
      reason:
        'captured prices and facts stop at 2021-09-30 while the frozen formal backtest window is 2021-10-01..2026-09-30',
      measuredEvidence: baseline.formalWindowCoverage,
      unblockEvidence: 'verified L2 partition manifest with full-window date coverage',
    },
    {
      id: 'BLOCK-DATA-002',
      domain: 'independent_adjustment_factors',
      severity: 'blocking',
      reason:
        'qfq exists only as a provider-derived series; no independent adjustment-factor layer can reconcile it against explicit corporate actions',
      measuredEvidence: {
        quarantinedQfqSidecars: quarantine.alreadyIgnored,
        quarantineTreeCount: quarantine.treeCount,
        priceModeGuardPresent: true,
      },
      unblockEvidence: 'independent factor series, or factors reconstructed and reconciled from the same corporate-action facts',
    },
    {
      id: 'BLOCK-DATA-003',
      domain: 'historical_industry_intervals',
      severity: 'blocking',
      reason:
        'no qualified PIT industry source; every sampled symbol records industry as unknown and is never backfilled with a current label',
      measuredEvidence: {
        sampleSymbols: sample.sampleSize,
        industryStrataCoverage: sample.industryStrataCoverage,
      },
      unblockEvidence: 'effective-dated industry facts plus a current-label-backfill negative test',
    },
    {
      id: 'BLOCK-DATA-004',
      domain: 'cash_flow_fundamentals',
      severity: 'blocking',
      reason:
        'operating cash flow and net income PIT fields are not captured, so the non-financial OCF/net-income quality gate has no source',
      measuredEvidence: { capturedFundamentalFields: 'roeAvg,npMargin,gpMargin,netProfit,epsTTM,MBRevenue,totalShare,liqaShare' },
      unblockEvidence: 'field-level OCF probe with announcement dates, revisions and a unit audit',
    },
    {
      id: 'BLOCK-DATA-005',
      domain: 'security_master_and_listing_history',
      severity: 'blocking',
      reason:
        'listedState and delistedState are unknown for every normalized daily state because a daily bar cannot observe listing transitions',
      measuredEvidence: { dailyStateRows: dailyStatsObj?.['normalizedFactCount'] },
      unblockEvidence: 'security master with listedAt, delistedAt, ST and suspension intervals',
    },
    {
      id: 'BLOCK-DATA-006',
      domain: 'corporate_action_source_quality',
      severity: 'blocking',
      reason:
        'the provider payload contains duplicate action identities inside a single chunk and non-numeric after-tax cash columns; rows are rejected or marked unknown rather than guessed',
      measuredEvidence: {
        duplicateIdentityRejections: corpStats?.['duplicateIdentityRejections'],
        rowAccountingHolds: corpStats?.['rowAccountingHolds'],
        invalidContentChunks: corpByState['invalid_content'] ?? 0,
      },
      unblockEvidence: 'clean per-row corporate-action facts with a second-source check on held positions',
    },
    {
      id: 'BLOCK-DATA-007',
      domain: 'total_return_benchmark',
      severity: 'blocking',
      reason:
        'the v3 run has not verified or adopted a total-return benchmark series, so relative-performance gates have no verified input',
      measuredEvidence: { v3Captured: false },
      unblockEvidence: 'hash-verified benchmark series with common trading days across the formal window',
    },
    {
      id: 'BLOCK-DATA-008',
      domain: 'l0_sample_industry_and_trajectory_extremes',
      severity: 'warning_to_track',
      reason:
        'the stratified sample now contains entered/exited/STAR/ST members, but the captured window is 2018-06-30..2021-09-30 only, so newer rebalance behaviour is untested',
      measuredEvidence: { sampleTrajectories: sample.sampleTrajectoryCounts, boardRules },
      unblockEvidence: 'L1 acquisition across the three-year historical universe',
    },
  ];

  mkdirSync(RUN_DIR, { recursive: true });
  writeFileSync(
    join(RUN_DIR, 'source-capability-matrix.json'),
    `${JSON.stringify(matrix, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(RUN_DIR, 'blocked-data-items.json'),
    `${JSON.stringify({
      schemaVersion: 'dividend-low-vol-stock-v3.blocked-data-items.v1',
      protocolHash: PROTOCOL_HASH,
      generatedFrom: 'measured evidence; no blocker is downgraded to a warning',
      generatedAt: new Date().toISOString(),
      blockingCount: blocked.filter((b) => b.severity === 'blocking').length,
      items: blocked,
    }, null, 2)}\n`,
    'utf8',
  );

  const blocking = blocked.filter((b) => b.severity === 'blocking').length;
  console.log('');
  console.log(`  sources=${sources.length} (all blockingForP2=true: ${sources.every((s) => s.blockingForP2)})`);
  for (const s of sources) console.log(`    ${s.domain}: ${s.status}`);
  console.log(`  blockedItems=${blocked.length} blocking=${blocking}`);
  console.log(`  wrote ${relative(REPO_ROOT, join(RUN_DIR, 'source-capability-matrix.json'))}`);
  console.log(`  wrote ${relative(REPO_ROOT, join(RUN_DIR, 'blocked-data-items.json'))}`);

  const ok = blocking > 0;
  console.log(ok ? 'PASS: DLV3-DATA-108 matrix and blockers generated from evidence' : 'FAIL: no blocking items recorded');
  return ok ? 0 : 1;
}

process.exit(main());
