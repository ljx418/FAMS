#!/usr/bin/env node
/**
 * DLV3-401 — the P4-RUN engine (the three-year mechanism prevalidation).
 *
 * The engine:
 *   1. verifies the checkpoint: the four input identities, the contract, the
 *      addendum, the acceptance matrix, the prompt and the candidate budgets
 *      — BEFORE any value-bearing fact is opened;
 *   2. binds the four frozen inputs exactly;
 *   3. reads EVERY fact through the date-limited fact adapter and records the
 *      open trace;
 *   4. establishes the data availability accounting: every dataset and every
 *      field the frozen execution needs;
 *   5. replays the three arms, the four capitals and the four slippage levels
 *      over the frozen window with an INJECTED clock, using the accepted Gate
 *      4 selection and the accepted Gate 5 journal, order, fill, build, exit
 *      and cost modules;
 *   6. reports the result — positive or negative — without ever tuning a
 *      parameter.
 *
 * The status is one of the five contract states. A run that cannot be
 * completed on the authorised surface is `P4_RUN_BLOCKED_DATA`, never a
 * silent substitution.
 *
 * THE EXIT CODE is about the run, not about the result: 0 means the engine
 * completed and reported its status honestly (whatever the status is), 1
 * means the handoff was stale or unauthorized and 2 means an internal
 * failure. A negative result and a blocked result are never an engine error.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createFactAdapter, factCounters, P4_RUN_GRANT,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/fact-adapter.js';
import { PerformanceContractError } from '../../../src/research/dividend-low-vol-stock-v3/performance/contracts.js';
import { bindRunInputs, P4_RUN_INPUT_IDENTITIES, type ObservedIdentity } from '../../../src/research/dividend-low-vol-stock-v3/performance/identity.js';
import {
  ALL_CAPITALS_CNY, ARM_CONFIGS, PRIMARY_CAPITAL_CNY, runMatrix, SLIPPAGE_BPS,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/run-config.js';
import { assertArmConfig, assertLifecycleDecision, assertStampDutyConsistent } from '../../../src/research/dividend-low-vol-stock-v3/performance/p4-guards.js';
import { evaluateHoldingLifecycle } from '../../../src/research/dividend-low-vol-stock-v3/performance/policy.js';
import { computeReturnMetrics, computeBenchmarkAlignment } from '../../../src/research/dividend-low-vol-stock-v3/performance/metrics.js';
import {
  computeAttribution, computeAverageCashWeight, computeCashDrag, computeConcentration, computeCostRecovery,
  computeProfitLossRatio, computeTurnover, computeWinRate, type Contribution,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/attribution.js';
import { benchmarkOf, negativeControlDescriptor } from '../../../src/research/dividend-low-vol-stock-v3/performance/benchmark-binding.js';
import { P4_RUN_POLICY_IDENTITIES, P4_RUN_POLICY_LINEAGE } from '../../../src/research/dividend-low-vol-stock-v3/performance/p4-registry.js';
import { CanonicalJournal, eventIdOf } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import {
  LedgerError, positionKey, type JournalEvent, type LedgerBucket, type RawBar, type TradeState, type TradingSession,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/contracts.js';
import { sellableQuantityOf, validateOrder, type SellablePosition } from '../../../src/research/dividend-low-vol-stock-v3/ledger/orders.js';
import { normalizeAshareOrderQuantity } from '../../../src/services/backtest/ashareOrderQuantity.js';
import { tryFill } from '../../../src/research/dividend-low-vol-stock-v3/ledger/fills.js';
import {
  advanceBuild, advanceExit, closeExit, cumulativeTargetFraction, markExitTradable, resetExitForReentry, submitExit,
  type BuildProgress, type ExitRecord,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.js';
import { assertLifecycleDenominator, assertNoRebuyDuringExit, exitOrderQuantities } from '../../../src/research/dividend-low-vol-stock-v3/ledger/exit.js';
import { assertNoCoreBorrowing, bollingerBands, decideSatelliteOrder, satelliteSignal } from '../../../src/research/dividend-low-vol-stock-v3/ledger/core-satellite.js';
import { deriveHardFilterVerdict, lowZoneScoreOf } from '../../../src/research/dividend-low-vol-stock-v3/ledger/upstream-gates.js';
import { p4FillCost, replayP4Ledger } from '../../../src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.js';
import { deriveMarketMetrics } from '../../../src/research/dividend-low-vol-stock-v3/selection/scoring.js';
import { deriveDailyLimitStates } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import type { ResearchReplayClassificationRow, ResearchReplaySelectionRow } from '../../../src/research/dividend-low-vol-stock-v3/studies/replay-contracts.js';

// ---------------------------------------------------------------------------
// the frozen windows and the paths
// ---------------------------------------------------------------------------

const WINDOW_FROM = '2021-10-01';
const WINDOW_TO = '2024-09-30';
const EXPOSED_DIAGNOSTIC_FROM = '2025-10-01';
const EXPOSED_DIAGNOSTIC_TO = '2026-09-30';
const WARMUP_FROM = '2018-01-01';
const HARD_FILTER_IDS = Object.freeze([
  'E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E12', 'E13', 'E14', 'E15', 'E16', 'E17',
]);
const BENCHMARK_THRESHOLDS = Object.freeze({
  dividendYieldPercentile3y: 75,
  valuationScore: 70,
  dividendQualityScore: 70,
  lowVolScore: 65,
  lowZoneScore: 70,
});

const BACKEND_ROOT = resolve(join(new URL(import.meta.url).pathname, '..', '..', '..', '..'));
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const OUT = resolve(arg('root', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch', `P4-RUN-C0-${RUN_ID}`)));
const DATA_ROOT = arg('data-root', 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-CODEX-FIX-DATA-20261026T080000Z');
if (!DATA_ROOT.startsWith('backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-CODEX-FIX-DATA-') || DATA_ROOT.includes('..')) {
  throw new Error(`P4_DATA_ROOT_REFUSED: ${DATA_ROOT}`);
}
/** The clock is INJECTED: the run never reads the system time. */
const CLOCK_ISO = arg('clock', '2026-10-26T00:00:00Z');

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
};

/** The CNY string of the corpus to the integer fen. */
function toFen(value: number | string): number {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    throw new LedgerError('DLV3_LEDGER_NOT_TRADABLE', `the price ${String(value)} is not a number`, { value });
  }
  const scaled = parsed * 100;
  const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled) + Number.EPSILON);
  return rounded;
}

// ---------------------------------------------------------------------------
// 1. the checkpoint verification (before any value-bearing fact)
// ---------------------------------------------------------------------------

interface CheckpointFacts {
  authorized: boolean;
  owner: string;
  promptSha256: string;
  baseContractSha256: string;
  policyAddendumSha256: string;
  acceptanceMatrixSha256: string;
  combinedContractHash: string;
  c0ScratchCandidateBudget: number;
  replacementScratchCandidateBudget: number;
  formalPerformanceCandidateBudget: number;
  formalPublicationAllowedInC0: boolean;
  factsReadAllowed: boolean;
  performanceRunAllowed: boolean;
  holdoutReadAllowed: boolean;
  networkAcquisitionAllowed: boolean;
  readableDateMin: string;
  readableDateMax: string;
  dividendTaxPolicyId: string;
  holdingLifecyclePolicyId: string;
  stampDutyPolicyId: string;
}

const CHECKPOINT_PATH = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md';
const CONTRACT_PATH = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/01_WORKFLOW_AND_FROZEN_CONTRACT.md';
const ADDENDUM_PATH = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/10_P4_RUN_POLICY_AND_COST_ADDENDUM.md';
const MATRIX_PATH = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/11_P4_RUN_ACCEPTANCE_MATRIX.md';
const PROMPT_PATH = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/12_CLAUDECODE_P4_RUN_C0_PROMPT.md';

/** The values of one key of the `p4RunHandoff` block of the checkpoint. */
function checkpointValue(text: string, key: string): string {
  const block = text.slice(text.indexOf('p4RunCodexFix:'));
  const match = new RegExp(`^\\s{2}${key}:\\s*(.+)$`, 'm').exec(block);
  if (!match) {
    throw new Error(`the checkpoint does not carry the key ${key}`);
  }
  return match[1]!.trim();
}

function verifyCheckpoint(): { facts: CheckpointFacts; mismatches: string[] } {
  const text = readFileSync(join(REPO_ROOT, CHECKPOINT_PATH), 'utf8');
  const mismatches: string[] = [];
  const authorized = checkpointValue(text, 'authorized') === 'true';
  if (!authorized) mismatches.push('the p4RunHandoff is not authorized');
  const owner = checkpointValue(text, 'owner');
  if (owner !== 'Codex') mismatches.push(`the owner is ${owner}, the active checkpoint names Codex`);
  const promptSha256 = checkpointValue(text, 'promptSha256');
  const baseContractSha256 = checkpointValue(text, 'baseContractSha256');
  const policyAddendumSha256 = checkpointValue(text, 'policyAddendumSha256');
  const acceptanceMatrixSha256 = checkpointValue(text, 'acceptanceMatrixSha256');
  const combinedContractHash = checkpointValue(text, 'combinedContractHash');
  const files: Array<[string, string]> = [
    [PROMPT_PATH, promptSha256],
    [CONTRACT_PATH, baseContractSha256],
    [ADDENDUM_PATH, policyAddendumSha256],
    [MATRIX_PATH, acceptanceMatrixSha256],
  ];
  for (const [path, expected] of files) {
    const observed = sha256(readFileSync(join(REPO_ROOT, path)));
    if (observed !== expected) mismatches.push(`${path}: the observed hash is ${observed}, the checkpoint binds ${expected}`);
  }
  const facts: CheckpointFacts = {
    authorized,
    owner,
    promptSha256,
    baseContractSha256,
    policyAddendumSha256,
    acceptanceMatrixSha256,
    combinedContractHash,
    c0ScratchCandidateBudget: Number(checkpointValue(text, 'c0ScratchCandidateBudget')),
    replacementScratchCandidateBudget: Number(checkpointValue(text, 'replacementScratchCandidateBudget')),
    formalPerformanceCandidateBudget: Number(checkpointValue(text, 'formalPerformanceCandidateBudget')),
    formalPublicationAllowedInC0: checkpointValue(text, 'formalPublicationAllowedInC0') === 'true',
    factsReadAllowed: checkpointValue(text, 'factsReadAllowed') === 'true',
    performanceRunAllowed: checkpointValue(text, 'performanceRunAllowed') === 'true',
    holdoutReadAllowed: checkpointValue(text, 'holdoutReadAllowed') === 'true',
    networkAcquisitionAllowed: checkpointValue(text, 'networkAcquisitionAllowed') === 'true',
    readableDateMin: checkpointValue(text, 'readableDateMin'),
    readableDateMax: checkpointValue(text, 'readableDateMax'),
    dividendTaxPolicyId: checkpointValue(text, 'dividendTaxPolicyId'),
    holdingLifecyclePolicyId: checkpointValue(text, 'holdingLifecyclePolicyId'),
    stampDutyPolicyId: checkpointValue(text, 'stampDutyPolicyId'),
  };
  if (facts.readableDateMin !== P4_RUN_GRANT.readableDateMin || facts.readableDateMax !== P4_RUN_GRANT.readableDateMax) {
    mismatches.push(`the checkpoint grants the window ${facts.readableDateMin}..${facts.readableDateMax}, the adapter reads ${P4_RUN_GRANT.readableDateMin}..${P4_RUN_GRANT.readableDateMax}`);
  }
  if (facts.holdoutReadAllowed) mismatches.push('the checkpoint allows a hold-out read: the P4-RUN never reads one');
  if (facts.c0ScratchCandidateBudget !== 0) mismatches.push('the historical C0 budget is not frozen as exhausted');
  if (facts.replacementScratchCandidateBudget < 1) mismatches.push('the Codex replacement scratch budget is exhausted');
  if (facts.formalPublicationAllowedInC0) mismatches.push('the C0 round may not publish a formal candidate');
  if (facts.dividendTaxPolicyId !== P4_RUN_POLICY_IDENTITIES.dividendTaxPolicyId[0]) mismatches.push('the checkpoint binds another dividend tax policy');
  if (facts.holdingLifecyclePolicyId !== P4_RUN_POLICY_IDENTITIES.holdingLifecyclePolicyId[0]) mismatches.push('the checkpoint binds another holding lifecycle policy');
  if (facts.stampDutyPolicyId !== P4_RUN_POLICY_IDENTITIES.stampDutyPolicyId[0]) mismatches.push('the checkpoint binds another stamp duty policy');
  return { facts, mismatches };
}

// ---------------------------------------------------------------------------
// 2. the facts
// ---------------------------------------------------------------------------

export interface P4ReplayBar {
  date: string;
  openFen: number;
  highFen: number;
  lowFen: number;
  closeFen: number;
  amountFen: number;
  tradeState: TradeState;
  tradeStatusObserved: boolean;
  limitStateObserved: boolean;
}

export type P4ReplaySelectionRow = ResearchReplaySelectionRow;
export type P4ReplayClassificationRow = ResearchReplayClassificationRow;

export interface P4ReplayActionRow {
  symbol: string;
  exDate: string;
  recordDate: string;
  payDate: string;
  dividendPerShare: number;
  stockDividendPerShare: number;
  announceDate: string;
  sourceRef: string;
}

const adapter = createFactAdapter({
  open(relativePath: string) {
    const bytes = readFileSync(join(REPO_ROOT, relativePath));
    return { bytes, sha256: sha256(bytes) };
  },
}, P4_RUN_GRANT);

export interface P4ReplayFacts {
  bars: Map<string, Map<string, P4ReplayBar>>;
  selection: Map<string, P4ReplaySelectionRow[]>;
  classifications: Map<string, P4ReplayClassificationRow>;
  actions: Map<string, P4ReplayActionRow[]>;
  benchmarkB0: Map<string, number>;
  benchmarkB1: Map<string, number>;
  proxyP0: Map<string, number>;
}

function readFacts(): P4ReplayFacts {
  // ---- the freshly acquired, physically cutoff-bounded raw OHLC corpus
  const bars = new Map<string, Map<string, P4ReplayBar>>();
  const ohlcRoot = `${DATA_ROOT}/market/baostock_query_history_k_data_plus_raw`;
  const coverage = JSON.parse(readFileSync(join(REPO_ROOT, DATA_ROOT, 'market', 'COVERAGE.json'), 'utf8')) as { rawDateRangeBySymbol: Record<string, [string, string]> };
  const symbols = Object.keys(coverage.rawDateRangeBySymbol).sort();
  for (const symbol of symbols) {
    const perSymbol = new Map<string, P4ReplayBar>();
    for (const year of ['2018', '2019', '2020', '2021', '2022', '2023', '2024']) {
      const relativePath = `${ohlcRoot}/${symbol}/${year}/payload.json`;
      const read = adapter.readRows<Record<string, unknown>>(
        {
          sourceRunId: 'P4-RUN-CODEX-FIX-DATA-20261026T080000Z',
          relativePath,
          logicalDataset: 'equity_raw_ohlc_facts',
          dateField: 'date',
          sourceDateMin: `${year}-01-01`,
          sourceDateMax: year === '2024' ? WINDOW_TO : `${year}-12-31`,
        },
        (raw) => {
          const payload = raw as { fields: string[]; rows: Array<Array<string | number>> };
          const index = new Map(payload.fields.map((field, i) => [field, i]));
          return payload.rows.map((row) => ({
            date: String(row[index.get('date')!] ?? ''),
            open: String(row[index.get('open')!] ?? ''),
            high: String(row[index.get('high')!] ?? ''),
            low: String(row[index.get('low')!] ?? ''),
            close: String(row[index.get('close')!] ?? ''),
            // a suspended session carries no turnover: the amount is zero
            amount: row[index.get('amount')!] === '' || row[index.get('amount')!] === undefined ? '0' : String(row[index.get('amount')!]),
            tradestatus: index.has('tradestatus') ? String(row[index.get('tradestatus')!] ?? '') : '',
            preclose: index.has('preclose') ? String(row[index.get('preclose')!] ?? '') : '',
            isST: index.has('isST') ? String(row[index.get('isST')!] ?? '') : '',
          }));
        },
      );
      for (const row of read.rows) {
        const tradeStatus = String(row['tradestatus']);
        const nullableNumber = (value: unknown): number | null => {
          if (value === null || value === undefined || String(value).trim() === '') return null;
          const parsed = Number(value);
          return Number.isFinite(parsed) ? parsed : null;
        };
        const limit = deriveDailyLimitStates({
          symbol,
          tradeDate: String(row['date']),
          open: nullableNumber(row['open']), high: nullableNumber(row['high']), low: nullableNumber(row['low']), close: nullableNumber(row['close']),
          preclose: nullableNumber(row['preclose']),
          tradestatus: tradeStatus === '' ? null : Number(tradeStatus),
          isST: String(row['isST']) === '' ? null : Number(row['isST']),
        });
        const tradeState: TradeState = tradeStatus === '0' ? 'suspended'
          : tradeStatus !== '1' || limit.atOpenLimitUpState === 'unknown' || limit.atOpenLimitDownState === 'unknown' ? 'unknown'
            : limit.atOpenLimitUpState === 'true' ? 'limit_up_locked'
              : limit.atOpenLimitDownState === 'true' ? 'limit_down_locked' : 'normal';
        perSymbol.set(String(row['date']), {
          date: String(row['date']),
          openFen: toFen(String(row['open'])),
          highFen: toFen(String(row['high'])),
          lowFen: toFen(String(row['low'])),
          closeFen: toFen(String(row['close'])),
          amountFen: toFen(String(row['amount'])),
          tradeState,
          tradeStatusObserved: tradeStatus === '0' || tradeStatus === '1',
          limitStateObserved: limit.atOpenLimitUpState !== 'unknown' && limit.atOpenLimitDownState !== 'unknown',
        });
      }
    }
    bars.set(symbol, perSymbol);
  }

  // ---- the Gate 4 selection
  const selection = new Map<string, P4ReplaySelectionRow[]>();
  const snapshotRead = adapter.readRows<P4ReplaySelectionRow>(
    {
      sourceRunId: 'P4-RUN-CODEX-FIX-DATA-20261026T080000Z',
      relativePath: `${DATA_ROOT}/gate4-bounded/gate4-snapshots.json`,
      logicalDataset: 'selection_records',
      dateField: 'decisionAt',
      sourceDateMin: '2021-10-01',
      sourceDateMax: '2024-09-30',
    },
    (raw) => {
      const parsed = raw as { snapshots: Array<Record<string, unknown>> };
      const out: P4ReplaySelectionRow[] = [];
      for (const snapshot of parsed.snapshots ?? []) {
        const decisionAt = String(snapshot['decisionAt']);
        const scores = (snapshot['scores'] ?? []) as Array<Record<string, unknown>>;
        const scoreBySymbol = new Map<string, Record<string, unknown>>();
        for (const entry of scores) {
          const symbol = String(entry['symbol'] ?? '');
          if (symbol) scoreBySymbol.set(symbol, entry['scoreVector'] as Record<string, unknown>);
        }
        for (const allocation of (snapshot['allocations'] ?? []) as Array<Record<string, unknown>>) {
          const symbol = String(allocation['symbol']);
          out.push({
            decisionAt,
            symbol,
            targetWeight: Number(allocation['targetWeight'] ?? 0),
            rank: Number(allocation['rank'] ?? 0),
            industryCode: String(allocation['industryCode'] ?? ''),
            scoreVector: scoreBySymbol.get(symbol) ?? {},
          });
        }
      }
      return out;
    },
  );
  for (const row of snapshotRead.rows) {
    const list = selection.get(row.decisionAt) ?? [];
    list.push(row);
    selection.set(row.decisionAt, list);
  }

  // ---- the Gate 4 hard-filter classifications
  const classifications = new Map<string, P4ReplayClassificationRow>();
  const classificationRead = adapter.readRows<P4ReplayClassificationRow>(
    {
      sourceRunId: 'P4-RUN-CODEX-FIX-DATA-20261026T080000Z',
      relativePath: `${DATA_ROOT}/gate4-bounded/gate4-classifications.json`,
      logicalDataset: 'hard_filter_classifications',
      dateField: 'decisionAt',
      sourceDateMin: '2021-10-01',
      sourceDateMax: '2024-09-30',
    },
    (raw) => {
      const parsed = raw as { records: Array<P4ReplayClassificationRow> };
      return (parsed.records ?? []).map((record) => ({
        decisionAt: String(record['decisionAt']),
        symbol: String(record['symbol']),
        terminalState: String(record['terminalState']),
        availableAtMax: String(record['availableAtMax']),
        reasons: (record['reasons'] ?? []) as P4ReplayClassificationRow['reasons'],
      }));
    },
  );
  for (const record of classificationRead.rows) {
    classifications.set(`${record.decisionAt}|${record.symbol}`, record);
  }

  // ---- the Gate 3 corporate actions
  const actions = new Map<string, P4ReplayActionRow[]>();
  const actionRead = adapter.readRows<P4ReplayActionRow>(
    {
      sourceRunId: 'P4-RUN-CODEX-FIX-DATA-20261026T080000Z',
      relativePath: `${DATA_ROOT}/corporate-actions/payload.json`,
      logicalDataset: 'corporate_actions',
      dateField: 'exDate',
      sourceDateMin: '2018-01-01',
      sourceDateMax: '2024-09-30',
    },
    (raw) => {
      const parsed = raw as { rows: Array<Record<string, unknown>> };
      return (parsed.rows ?? [])
        .filter((row) => {
          const exDate = String(row['exDate'] ?? '');
          const payDate = String(row['payDate'] ?? '');
          // the entitlement and its cash must both lie inside the granted
          // window: a pay date beyond the window is a future read
          return exDate >= WARMUP_FROM && exDate <= WINDOW_TO && payDate >= WARMUP_FROM && payDate <= WINDOW_TO;
        })
        .map((row) => ({
          symbol: String(row['symbol']),
          exDate: String(row['exDate']),
          recordDate: String(row['recordDate'] ?? row['exDate']),
          payDate: String(row['payDate'] ?? row['exDate']),
          dividendPerShare: Number(row['dividendPerShare'] ?? 0),
          stockDividendPerShare: Number(row['stockDividendPerShare'] ?? 0),
          announceDate: String(row['announceDate'] ?? ''),
          sourceRef: String(row['sourceRef'] ?? ''),
        }));
    },
  );
  for (const action of actionRead.rows) {
    const list = actions.get(action.symbol) ?? [];
    list.push(action);
    actions.set(action.symbol, list);
  }
  for (const list of actions.values()) list.sort((a, b) => (a.exDate < b.exDate ? -1 : a.exDate > b.exDate ? 1 : 0));

  // ---- the Gate 3 benchmarks
  const readBenchmark = (code: string): Map<string, number> => {
    const read = adapter.readRows<{ date: string; close: number }>(
      {
        sourceRunId: 'P4-RUN-CODEX-FIX-DATA-20261026T080000Z',
        relativePath: `${DATA_ROOT}/bronze/benchmark/raw/${code}.json`,
        logicalDataset: `benchmark_${code}`,
        dateField: 'date',
        sourceDateMin: '2018-01-01',
        sourceDateMax: '2024-09-30',
      },
      (raw) => {
        const payload = raw as { data: Array<Record<string, unknown>> };
        return (payload.data ?? []).map((row) => {
          const tradeDate = String(row['tradeDate'] ?? '');
          return {
            date: `${tradeDate.slice(0, 4)}-${tradeDate.slice(4, 6)}-${tradeDate.slice(6, 8)}`,
            close: Number(row['close'] ?? 0),
          };
        });
      },
    );
    const series = new Map<string, number>();
    for (const row of read.rows) {
      if (!Number.isFinite(row.close) || row.close <= 0) continue;
      series.set(row.date, Math.round(row.close * 100));
    }
    return series;
  };
  const benchmarkB0 = readBenchmark('H00300');
  const benchmarkB1 = readBenchmark('H20269');
  const proxyP0 = new Map<string, number>();
  for (const [date, bar] of bars.get('512890') ?? []) proxyP0.set(date, bar.closeFen);
  return {
    bars, selection, classifications, actions,
    benchmarkB0, benchmarkB1, proxyP0,
  };
}

/** Read-only verifier hook; the CLI remains the sole orchestration entry. */
export const readP4ReplayFactsForVerification = (): P4ReplayFacts => readFacts();

// ---------------------------------------------------------------------------
// 3. the replay
// ---------------------------------------------------------------------------

interface PendingOrder {
  orderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  quantity: number;
  bucket: LedgerBucket;
  decisionDate: string;
  intent: string;
  waitedTradingDays: number;
  /** the price the decision instant used, in fen */
  referencePriceFen: number;
}

interface SymbolState {
  exit: ExitRecord;
  build: BuildProgress | null;
  /** the frozen decision-time gate values of the running build */
  buildGateValues: { dividendYieldPercentile3y: number; valuationScore: number; dividendQualityScore: number; lowVolScore: number } | null;
  buildDecisionAt: string | null;
  /** the exit is active: no buy-back is allowed */
  exitActive: boolean;
  /** the lots of the symbol, in acquisition order */
  lots: Array<{ lotId: string; bucket: LedgerBucket; acquiredOn: string; quantity: number }>;
  /** the last target weight the selection gave to the symbol */
  lastTargetWeight: number;
  /** the exit has been submitted and is running */
  exitSubmitted: boolean;
}

export interface P4ReplayCellResult {
  arm: string;
  capitalCny: number;
  slippageBps: number;
  journalHash: string;
  ledgerHash: string;
  eventCount: number;
  dailyRows: number;
  maxConservationErrorFen: number;
  metrics: ReturnMetricsLike | null;
  attribution: {
    equityChangeFen: number;
    explainedFen: number;
    residualFen: number;
    withinTolerance: boolean;
    components: Record<string, number>;
  } | null;
  benchmarks: Record<string, { commonDays: number; commonDayCoverage: number | null; benchmarkCommonReturn: number | null; strategyCommonReturn: number | null; excessReturn: number | null; trackingError: number | null }>;
  turnover: { grossTurnover: number; oneWayTurnover: number; fillCount: number } | null;
  winRate: number | null;
  profitLossRatio: number | null;
  averageCashWeight: number | null;
  cashDragVsB1Fen: number | null;
  costRecovery: { externalRecoveryFen: number; economicRemainingCostFen: number; recoveryRatio: number | null } | null;
  concentration: {
    concentration: number | null;
    largestPositiveKey: string | null;
    status: string;
    symbolContributions: Contribution[];
    industryContributions: Contribution[];
  } | null;
  fees: { commissionFen: number; stampDutyFen: number; slippageFen: number; dividendTaxFen: number };
  dividendCashFen: number;
  contingentDividendTaxFen: number;
  orders: number;
  fills: number;
  /** the orders that never reached a fill (they expired or are still pending) */
  expiredOrders: number;
  /** the orders that are still pending at the window end */
  pendingOrders: number;
  blockedEvaluations: number;
  pendingExits: number;
  /** the dividend receivable at the window end, in fen */
  dividendReceivableFen: number;
  /** the cash at the window end, in fen */
  endCashFen: number;
  /** the market value at the window end, in fen */
  endMarketValueFen: number;
  endPositions: Array<{ symbol: string; bucket: string; quantity: number; costBasisFen: number; marketValueFen: number }>;
  exitStates: Array<{ symbol: string; state: string; failureDates: string[] }>;
  errors: string[];
  /** the daily ledger rows of the cell */
  dailyLedger: Array<Record<string, unknown>>;
  /** the journal events of the cell */
  journal: Array<Record<string, unknown>>;
  /** the dividend tax events of the cell */
  taxEvents: Array<Record<string, unknown>>;
}

interface ReturnMetricsLike {
  totalReturn: number;
  cagr: number | null;
  annualizedVolatility: number | null;
  sharpe: number | null;
  sortino: number | null;
  maxDrawdown: number;
  maxDrawdownPeakDate: string | null;
  maxDrawdownTroughDate: string | null;
  maxDrawdownRecoveryDate: string | null;
  unrecoveredCalendarDaysAtWindowEnd: number | null;
  calmar: number | null;
  validDailyReturnCount: number;
  calendarDays: number;
}

export function replayP4ResearchCell(input: {
  arm: 'R0' | 'R1' | 'R2';
  capitalFen: number;
  slippageBps: number;
  facts: P4ReplayFacts;
  calendar: string[];
  executionDelayDays?: number;
  costMultiplier?: number;
  /** Stage 7 diagnostic-only R2 parameter; never changes the accepted Gate 6 center. */
  researchCoreWeight?: number;
  /** Stage 11 research-only R2 parameter. Omitting it preserves 0.05. */
  researchSatelliteBuyThreshold?: number;
  /** Stage 7 diagnostic-only R2 parameter; never changes the accepted Gate 6 center. */
  researchSatelliteSellThreshold?: number;
  /**
   * A diagnostic-only explicit replay window. Omitting it preserves the
   * accepted Gate 6 window byte-for-byte. A caller must label an extended
   * window as exposed diagnostic; this is not a hold-out capability.
   */
  researchWindow?: { from: string; to: string; classification: 'exposed_diagnostic' };
}): P4ReplayCellResult {
  const { arm, capitalFen, slippageBps, facts, calendar } = input;
  const executionDelayDays = input.executionDelayDays ?? 1;
  const costMultiplier = input.costMultiplier ?? 1;
  const replayWindow = input.researchWindow ?? { from: WINDOW_FROM, to: WINDOW_TO, classification: 'exposed_diagnostic' as const };
  if (input.researchWindow && input.researchWindow.classification !== 'exposed_diagnostic') {
    throw new Error(`P4_REPLAY_WINDOW_CLASSIFICATION_REQUIRED: ${String(input.researchWindow.classification)}`);
  }
  if (input.researchWindow && (
    input.researchWindow.from !== EXPOSED_DIAGNOSTIC_FROM
    || input.researchWindow.to !== EXPOSED_DIAGNOSTIC_TO
  )) {
    throw new Error(`P4_REPLAY_EXPOSED_WINDOW_MISMATCH: ${input.researchWindow.from}..${input.researchWindow.to}`);
  }
  if (replayWindow.from > replayWindow.to) {
    throw new Error(`P4_REPLAY_WINDOW_INVALID: ${replayWindow.from}..${replayWindow.to}`);
  }
  if (!Number.isInteger(executionDelayDays) || executionDelayDays < 1 || !Number.isFinite(costMultiplier) || costMultiplier < 1) {
    throw new Error(`P4_REPLAY_STRESS_INVALID: delay=${executionDelayDays} costMultiplier=${costMultiplier}`);
  }
  const costOf = (costInput: Parameters<typeof p4FillCost>[0]): ReturnType<typeof p4FillCost> => {
    const base = p4FillCost(costInput);
    const commissionFen = Math.round(base.commissionFen * costMultiplier);
    const stampDutyFen = Math.round(base.stampDutyFen * costMultiplier);
    const cashEffectFen = costInput.side === 'buy'
      ? -(base.grossFen + commissionFen)
      : base.grossFen - commissionFen - stampDutyFen;
    return { ...base, commissionFen, stampDutyFen, cashEffectFen };
  };
  const config = ARM_CONFIGS[arm];
  assertArmConfig(arm, config);
  if (arm !== 'R2' && (input.researchCoreWeight !== undefined || input.researchSatelliteBuyThreshold !== undefined || input.researchSatelliteSellThreshold !== undefined)) {
    throw new Error(`P4_REPLAY_RESEARCH_PARAMETER_NOT_APPLICABLE: ${arm}`);
  }
  const coreWeight = input.researchCoreWeight ?? config.coreWeight ?? 1;
  const satelliteWeight = config.satelliteEnabled ? 1 - coreWeight : 0;
  const satelliteBuyThreshold = input.researchSatelliteBuyThreshold ?? 0.05;
  const satelliteSellThreshold = input.researchSatelliteSellThreshold ?? 0.55;
  if (!Number.isFinite(coreWeight) || coreWeight < 0.5 || coreWeight > 1
    || !Number.isFinite(satelliteBuyThreshold) || satelliteBuyThreshold < 0 || satelliteBuyThreshold > 0.2
    || !Number.isFinite(satelliteSellThreshold) || satelliteSellThreshold < 0.45 || satelliteSellThreshold > 0.75
    || satelliteBuyThreshold >= satelliteSellThreshold) {
    throw new Error(`P4_REPLAY_RESEARCH_PARAMETER_INVALID: core=${coreWeight} buy=${satelliteBuyThreshold} sell=${satelliteSellThreshold}`);
  }
  const events: Array<Omit<JournalEvent, 'seq'>> = [];
  const errors: string[] = [];
  const orderCounter = new Map<string, number>();
  const nextOrderId = (intent: string, symbol: string, bucket: string, date: string): string => {
    const key = `${intent}|${symbol}|${bucket}|${date}`;
    const next = (orderCounter.get(key) ?? 0) + 1;
    orderCounter.set(key, next);
    return `${key}|${next}`;
  };

  // the portfolio state of the engine (the ledger is the authority for money)
  const states = new Map<string, SymbolState>();
  const stateOf = (symbol: string): SymbolState => {
    let state = states.get(symbol);
    if (!state) {
      state = {
        exit: { symbol, state: 'none', failureDates: [] },
        build: null,
        buildGateValues: null,
        buildDecisionAt: null,
        exitActive: false,
        lots: [],
        lastTargetWeight: 0,
        exitSubmitted: false,
      };
      states.set(symbol, state);
    }
    return state;
  };
  const quantities = new Map<string, number>();
  const quantityOf = (symbol: string, bucket: LedgerBucket): number => quantities.get(positionKey(symbol, bucket)) ?? 0;
  /**
   * The COMMITTED quantity of a sleeve: the filled quantity plus the quantity
   * of the orders that are still pending.
   *
   * A signal that lasts several sessions must not produce several orders for
   * the same shares: the committed quantity is what the sleeve may still
   * sell or buy.
   */
  const committedOf = (symbol: string, bucket: LedgerBucket): number => {
    let committed = quantityOf(symbol, bucket);
    for (const order of pending) {
      if (order.symbol !== symbol || order.bucket !== bucket) continue;
      committed += order.side === 'buy' ? order.quantity : -order.quantity;
    }
    return committed;
  };
  /** The quantity of the pending orders of one side of one sleeve. */
  const pendingOf = (symbol: string, bucket: LedgerBucket, side: 'buy' | 'sell'): number => {
    let total = 0;
    for (const order of pending) {
      if (order.symbol !== symbol || order.bucket !== bucket || order.side !== side) continue;
      total += order.quantity;
    }
    return total;
  };
  /** The quantity a sleeve may still SELL: what it holds, less the pending sells. */
  const availableToSell = (symbol: string, bucket: LedgerBucket): number =>
    Math.max(0, quantityOf(symbol, bucket) - pendingOf(symbol, bucket, 'sell'));
  const heldSymbols = (): string[] => [...quantities.entries()]
    .filter(([, quantity]) => quantity > 0)
    .map(([key]) => key.split('|')[0]!)
    .filter((symbol, index, all) => all.indexOf(symbol) === index)
    .sort();

  const pending: PendingOrder[] = [];
  /** the last buy date of every symbol, for the T+1 rule */
  const lastBuyDate = new Map<string, string>();
  let orderCount = 0;
  let fillCount = 0;
  let expiredOrders = 0;
  let blockedEvaluations = 0;
  const markFen = new Map<string, number>();
  const dividendPayable = new Map<string, { symbol: string; bucket: LedgerBucket; grossFen: number; entitlementId: string; actionKey: string; payDate: string }>();

  // the capital is contributed at the first session of the window
  events.push({
    eventId: eventIdOf('capital_contributed', calendar[0]!, undefined, { amountFen: capitalFen }),
    date: calendar[0]!,
    type: 'capital_contributed',
    payload: { amountFen: capitalFen },
  });

  /**
   * The journal reducer is the only authority for settled cash. Pending buys
   * are reservations derived from the pending-order set, not a second cash
   * balance, so a decision batch cannot spend the same cash twice.
   */
  const availableCashFen = (): number => {
    const settled = replayP4Ledger(CanonicalJournal.from(events).all(), { costMultiplier }).final.cashFen;
    const reserved = pending
      .filter((order) => order.side === 'buy')
      .reduce((sum, order) => sum + Math.abs(costOf({
        side: 'buy', quantity: order.quantity, referencePriceFen: order.referencePriceFen,
        slippageBps, fillDate: order.decisionDate,
      }).cashEffectFen), 0);
    return settled - reserved;
  };

  const decisionDates = new Set([...facts.selection.keys()].filter((date) => date >= replayWindow.from && date <= replayWindow.to).sort());

  // ---- the market calendar and the sessions of every symbol
  const sessionOf = (symbol: string, date: string): TradingSession | undefined => {
    const bar = facts.bars.get(symbol)?.get(date);
    if (!bar) return undefined;
    return { date, isTradingDay: true, tradeState: bar.tradeState };
  };

  const lastCloseBefore = (symbol: string, date: string): number | undefined => {
    const perSymbol = facts.bars.get(symbol);
    if (!perSymbol) return undefined;
    let best: string | undefined;
    for (const day of perSymbol.keys()) {
      if (day > date) break;
      if (best === undefined || day > best) best = day;
    }
    return best === undefined ? undefined : perSymbol.get(best)!.closeFen;
  };

  // the frozen decision-time gate values of a selected name
  const gateValuesOf = (allocation: P4ReplaySelectionRow): { dividendYieldPercentile3y: number; valuationScore: number; dividendQualityScore: number; lowVolScore: number } | null => {
    const vector = allocation.scoreVector as Record<string, unknown>;
    const metrics = (vector['metrics'] ?? {}) as Record<string, unknown>;
    const percentile = Number(metrics['dividendYieldPercentile3y']);
    const valuation = Number(vector['valuationScore']);
    const quality = Number(vector['dividendQualityScore']);
    const lowVol = Number(vector['lowVolScore']);
    if (![percentile, valuation, quality, lowVol].every((value) => Number.isFinite(value))) return null;
    return { dividendYieldPercentile3y: percentile, valuationScore: valuation, dividendQualityScore: quality, lowVolScore: lowVol };
  };

  /**
   * Submit an order through the ACCEPTED Gate 5 order module.
   *
   * The module owns the exchange lot rule, the T+1 sellable quantity, the
   * oversell refusal and the cash check; the P4 layer owns the money.
   */
  const submitOrder = (input: {
    symbol: string;
    side: 'buy' | 'sell';
    bucket: LedgerBucket;
    requestedQuantity: number;
    date: string;
    intent: string;
    referencePriceFen: number;
  }): number | null => {
    const state = stateOf(input.symbol);
    let requested = input.requestedQuantity;
    if (input.side === 'sell') {
      // the sleeve may only sell its OWN quantity, and the T+1 rule locks the
      // quantity that was bought today
      const sleeveQuantity = availableToSell(input.symbol, input.bucket);
      const sellable = sellableQuantityOf(input.symbol, sleeveQuantity, lastBuyDate, input.date);
      requested = Math.min(requested, sellable.sellableQuantity);
      if (input.bucket === 'satellite') {
        assertNoCoreBorrowing('satellite', 'sell', requested, quantityOf(input.symbol, 'core'), quantityOf(input.symbol, 'satellite'));
      }
      // the exchange lot rule: a sell may liquidate the whole position
      requested = normalizeAshareOrderQuantity(input.symbol, 'sell', requested, sleeveQuantity);
    } else {
      // the exchange lot rule: a buy is rounded DOWN to a whole number of lots
      requested = normalizeAshareOrderQuantity(input.symbol, 'buy', requested, 0);
    }
    if (requested <= 0) return null;
    const estimate = costOf({
      side: input.side,
      quantity: requested,
      referencePriceFen: input.referencePriceFen,
      slippageBps,
      fillDate: input.date,
    });
    const positions = new Map<string, SellablePosition>();
    positions.set(input.symbol, {
      symbol: input.symbol,
      quantity: (['core', 'satellite'] as LedgerBucket[]).reduce((sum, bucket) => sum + quantityOf(input.symbol, bucket), 0),
      sellableQuantity: sellableQuantityOf(
        input.symbol,
        (['core', 'satellite'] as LedgerBucket[]).reduce((sum, bucket) => sum + quantityOf(input.symbol, bucket), 0),
        lastBuyDate,
        input.date,
      ).sellableQuantity,
    });
    const validation = validateOrder(
      {
        orderId: 'pre',
        symbol: input.symbol,
        side: input.side,
        requestedQuantity: requested,
        decisionDate: input.date,
        intent: input.intent,
        bucket: input.bucket,
      },
      {
        cashCny: availableCashFen() / 100,
        positions,
        referencePriceCny: input.referencePriceFen / 100,
        commissionCny: estimate.commissionFen / 100,
        stampDutyCny: estimate.stampDutyFen / 100,
      },
    );
    const quantity = validation.quantity;
    if (quantity <= 0) return null;
    const orderId = nextOrderId(input.intent, input.symbol, input.bucket, input.date);
    events.push({
      eventId: eventIdOf('order_submitted', input.date, input.symbol, { orderId, side: input.side, bucket: input.bucket, quantity }),
      date: input.date,
      type: 'order_submitted',
      symbol: input.symbol,
      payload: {
        orderId, symbol: input.symbol, side: input.side, quantity, bucket: input.bucket, decisionDate: input.date, intent: input.intent,
      },
    });
    pending.push({
      orderId, symbol: input.symbol, side: input.side, quantity, bucket: input.bucket, decisionDate: input.date,
      intent: input.intent, waitedTradingDays: 0, referencePriceFen: input.referencePriceFen,
    });
    orderCount += 1;
    if (input.side === 'buy') lastBuyDate.set(input.symbol, input.date);
    void state;
    return quantity;
  };

  // ---- the decision instant
  const decide = (date: string): void => {
    // ---- 1. the lifecycle of the held names
    const expected = heldSymbols();
    const produced: string[] = [];
    for (const symbol of expected) {
      const state = stateOf(symbol);
      const record = facts.classifications.get(`${date}|${symbol}`);
      if (!record) {
        // there is no verdict at all: the denominator must show the gap
        blockedEvaluations += 1;
        continue;
      }
      const verdict = deriveHardFilterVerdict(record, HARD_FILTER_IDS, []);
      const dataSufficient = record.terminalState !== 'data_insufficient' && verdict.notEvaluableFieldIds.length === 0;
      // a blocked evaluation counts NEITHER a failure NOR a pass: the
      // deterministic failure the record may carry is kept in the lineage,
      // but it never enters the streak
      const deterministicFailure = dataSufficient && verdict.failedFieldIds.length > 0;
      const decision = evaluateHoldingLifecycle(
        { consecutiveFailures: state.exit.failureDates.length },
        {
          deterministicFailure,
          dataSufficient,
          blockedReason: dataSufficient ? undefined : `data_insufficient: ${verdict.notEvaluableFieldIds.join(', ') || record.terminalState}`,
        },
      );
      const lifecycleState = decision.state as 'held' | 'watch' | 'exit_confirmed' | 'evaluation_blocked';
      assertLifecycleDecision({
        state: lifecycleState,
        consecutiveFailures: decision.consecutiveFailures,
        deterministicFailure,
        dataSufficient,
        blockedReason: decision.blockedReason,
      });
      produced.push(symbol);
      if (decision.state === 'evaluation_blocked') {
        blockedEvaluations += 1;
        continue;
      }
      if (state.exitSubmitted) continue;
      const before = state.exit;
      const advanced = advanceExit(state.exit, date, deterministicFailure);
      state.exit = advanced;
      if (advanced.failureDates.length > before.failureDates.length) {
        events.push({
          eventId: eventIdOf('fundamental_exit_signal', date, symbol, { kind: 'failure', failureDate: date }),
          date,
          type: 'fundamental_exit_signal',
          symbol,
          payload: { kind: 'failure', failureDates: advanced.failureDates, firstFailDate: advanced.firstFailDate },
        });
      }
      if (advanced.state === 'confirmed_fail' && !state.exitActive) {
        state.exitActive = true;
        state.exitSubmitted = true;
        state.exit = submitExit(state.exit, date);
        events.push({
          eventId: eventIdOf('fundamental_exit_signal', date, symbol, { kind: 'confirmed' }),
          date,
          type: 'fundamental_exit_signal',
          symbol,
          payload: { kind: 'confirmed', failureDates: advanced.failureDates, firstFailDate: advanced.firstFailDate, confirmFailDate: advanced.confirmFailDate },
        });
        const sleeves = (['core', 'satellite'] as LedgerBucket[]).map((bucket) => {
          const quantity = quantityOf(symbol, bucket);
          return { bucket, quantity, sellableQuantity: quantity };
        });
        // the exit covers every sleeve that holds a quantity
        const exitPrice = lastCloseBefore(symbol, date);
        if (exitPrice === undefined) continue;
        for (const sleeve of exitOrderQuantities(sleeves)) {
          submitOrder({
            symbol, side: 'sell', bucket: sleeve.bucket, requestedQuantity: sleeve.quantity, date, intent: 'fundamental_exit',
            referencePriceFen: exitPrice,
          });
        }
      }
    }
    assertLifecycleDenominator(expected, produced, date);

    // ---- 2. the new selections
    const allocations = facts.selection.get(date) ?? [];
    for (const allocation of allocations) {
      const symbol = allocation.symbol;
      const state = stateOf(symbol);
      state.lastTargetWeight = allocation.targetWeight;
      const held = (['core', 'satellite'] as LedgerBucket[]).some((bucket) => committedOf(symbol, bucket) > 0);
      if (held) continue;
      state.exit = resetExitForReentry(state.exit);
      const completedTargetFen = Math.round(Math.round(capitalFen * allocation.targetWeight) * coreWeight);
      if (config.buildSchedule === 'direct_target_core') {
        // R0: the direct target of the core sleeve
        const price = lastCloseBefore(symbol, date);
        if (price === undefined) {
          errors.push(`${symbol}: no price at the decision instant ${date}`);
          continue;
        }
        submitOrder({
          symbol, side: 'buy', bucket: 'core', requestedQuantity: Math.floor(completedTargetFen / price), date,
          intent: 'core_build', referencePriceFen: price,
        });
        continue;
      }
      // R1/R2: the build machine (40/30/30) starts at the first low-zone signal
      const gateValues = gateValuesOf(allocation);
      if (!gateValues) {
        errors.push(`${symbol}: the build gates are not derivable at ${date}`);
        continue;
      }
      state.build = { phase: 'build-1', decisions: [], completedAt: {} };
      state.buildGateValues = gateValues;
      state.buildDecisionAt = date;
    }
  };

  // ---- the build phases (R1/R2)
  const advanceBuilds = (date: string): void => {
    if (ARM_CONFIGS[arm].buildSchedule === 'direct_target_core') return;
    const sessions: TradingSession[] = calendar.map((day) => ({ date: day, isTradingDay: true, tradeState: 'normal' }));
    for (const [symbol, state] of states) {
      if (!state.build || !state.buildGateValues || state.build.phase === 'complete') continue;
      const perSymbol = facts.bars.get(symbol);
      if (!perSymbol) continue;
      const history: Array<{ date: string; close: number }> = [];
      for (const [day, bar] of perSymbol) {
        if (day > date) break;
        history.push({ date: day, close: bar.closeFen / 100 });
      }
      const metrics = deriveMarketMetrics({ symbol, history });
      const drawdown = metrics.drawdownFrom250dHigh;
      const lowZoneScore = lowZoneScoreOf(
        state.buildGateValues.dividendYieldPercentile3y,
        state.buildGateValues.valuationScore,
        drawdown,
        state.buildGateValues.lowVolScore,
      );
      const values = { ...state.buildGateValues, lowZoneScore };
      const recheck = {
        dividend: values.dividendYieldPercentile3y >= BENCHMARK_THRESHOLDS.dividendYieldPercentile3y,
        quality: values.dividendQualityScore >= BENCHMARK_THRESHOLDS.dividendQualityScore,
        low_vol: values.lowVolScore >= BENCHMARK_THRESHOLDS.lowVolScore,
        valuation: values.valuationScore >= BENCHMARK_THRESHOLDS.valuationScore,
        tradeability: true,
        cash: true,
        position_caps: true,
      };
      const before = state.build;
      const after = advanceBuild(before, date, values, recheck, sessions);
      state.build = after;
      if (after.phase === before.phase) continue;
      // the phase completed: the order is submitted at the decision instant
      // and filled at the next tradable open
      const allocation = (facts.selection.get(state.buildDecisionAt ?? '') ?? []).find((row) => row.symbol === symbol);
      if (!allocation) continue;
      const completedTargetFen = Math.round(capitalFen * allocation.targetWeight);
      const previousFraction = cumulativeTargetFraction(before);
      const fraction = cumulativeTargetFraction(after);
      const phaseValueFen = Math.round(completedTargetFen * (fraction - previousFraction));
      const price = lastCloseBefore(symbol, date);
      if (price === undefined) continue;
      const quantity = Math.floor(phaseValueFen / price);
      events.push({
        eventId: eventIdOf('build_phase_completed', date, symbol, { phase: after.phase, fraction, quantity }),
        date,
        type: 'build_phase_completed',
        symbol,
        payload: { phase: after.phase, cumulativeTargetFraction: fraction, quantity, bucket: 'core' },
      });
      if (quantity > 0) {
        submitOrder({
          symbol, side: 'buy', bucket: 'core', requestedQuantity: quantity, date, intent: 'core_build', referencePriceFen: price,
        });
      }
    }
  };

  // ---- the satellite sleeve (R2)
  const satelliteOrders = (date: string): void => {
    if (!ARM_CONFIGS[arm].satelliteEnabled) return;
    const allocations = facts.selection.get(date) ?? [];
    const symbols = new Set<string>(allocations.map((row) => row.symbol));
    // a name that is held but no longer selected keeps its satellite sleeve:
    // the frozen protocol lets the satellite operate on the names it holds
    for (const symbol of heldSymbols()) symbols.add(symbol);
    for (const symbol of [...symbols].sort()) {
      const state = stateOf(symbol);
      if (state.exitActive) continue;
      if (state.lastTargetWeight <= 0) continue;
      const perSymbol = facts.bars.get(symbol);
      if (!perSymbol) continue;
      const closes: number[] = [];
      for (const [day, bar] of perSymbol) {
        if (day > date) break;
        closes.push(bar.closeFen / 100);
      }
      const bands = bollingerBands(closes);
      if (!bands) continue;
      const signal = satelliteSignal(bands.percentB, {
        buyPercentBThreshold: satelliteBuyThreshold,
        sellPercentBThreshold: satelliteSellThreshold,
      });
      if (signal === 'none') continue;
      const completedTargetFen = Math.round(capitalFen * state.lastTargetWeight);
      const price = lastCloseBefore(symbol, date);
      if (price === undefined) continue;
      const satelliteTargetQuantity = Math.floor(Math.round(completedTargetFen * satelliteWeight) / price);
      const decision = decideSatelliteOrder({
        coreTargetWeight: 0,
        satelliteTargetWeight: satelliteWeight,
        coreQuantity: quantityOf(symbol, 'core'),
        // a sell may only sell what the sleeve REALLY holds; the pending
        // sells are already committed
        satelliteQuantity: signal === 'sell' ? availableToSell(symbol, 'satellite') : quantityOf(symbol, 'satellite'),
        // a buy may only use the room that the pending buys leave free
        satelliteTargetQuantity: signal === 'sell'
          ? satelliteTargetQuantity
          : Math.max(0, satelliteTargetQuantity - pendingOf(symbol, 'satellite', 'buy')),
        sharedCashCny: availableCashFen() / 100,
      }, signal, satelliteTargetQuantity);
      if (decision.quantity <= 0) continue;
      assertNoRebuyDuringExit(symbol, decision.side, state.exitActive);
      submitOrder({
        symbol, side: decision.side, bucket: 'satellite', requestedQuantity: decision.quantity, date, intent: 'satellite',
        referencePriceFen: price,
      });
    }
  };

  // ---- the daily loop
  for (const date of calendar) {
    // 1. the decision instant
    if (decisionDates.has(date)) decide(date);
    // 2. the build phases
    advanceBuilds(date);
    // 3. the satellite sleeve
    satelliteOrders(date);
    // 4. the fills
    for (const order of [...pending]) {
      if (order.decisionDate >= date) continue;
      const decisionIndex = calendar.indexOf(order.decisionDate);
      const currentIndex = calendar.indexOf(date);
      if (decisionIndex < 0 || currentIndex - decisionIndex < executionDelayDays) continue;
      const session = sessionOf(order.symbol, date);
      const bar = facts.bars.get(order.symbol)?.get(date);
      const rawBar: RawBar | undefined = bar
        ? {
          date,
          open: bar.openFen / 100,
          high: bar.highFen / 100,
          low: bar.lowFen / 100,
          close: bar.closeFen / 100,
          amount: bar.amountFen / 100,
        }
        : undefined;
      const attempt = tryFill({
        orderId: order.orderId,
        symbol: order.symbol,
        side: order.side,
        quantity: order.quantity,
        decisionDate: order.decisionDate,
        waitedTradingDays: order.waitedTradingDays,
      }, session, rawBar);
      if (attempt.state !== 'filled') {
        order.waitedTradingDays += 1;
        if (attempt.reason === 'expired_after_max_delay') {
          events.push({
            eventId: eventIdOf('order_terminal', date, order.symbol, { orderId: order.orderId, state: 'expired' }),
            date,
            type: 'order_terminal',
            symbol: order.symbol,
            payload: { orderId: order.orderId, state: 'expired', reason: 'expired_after_max_delay' },
          });
          pending.splice(pending.indexOf(order), 1);
        }
        continue;
      }
      const referencePriceFen = toFen(attempt.price ?? 0);
      const cost = costOf({
        side: order.side,
        quantity: order.quantity,
        referencePriceFen,
        slippageBps,
        fillDate: date,
      });
      if (costMultiplier === 1) {
        assertStampDutyConsistent({ side: order.side, grossFen: cost.grossFen, fillDate: date, claimedFen: cost.stampDutyFen });
      }
      const lotId = `${order.orderId}|${order.symbol}|${order.bucket}`;
      const payload: Record<string, unknown> = {
        orderId: order.orderId,
        symbol: order.symbol,
        side: order.side,
        quantity: order.quantity,
        bucket: order.bucket,
        referencePriceFen,
        executionPriceFen: cost.executionPriceFen,
        slippageBps,
        grossFen: cost.grossFen,
        commissionFen: cost.commissionFen,
        stampDutyFen: cost.stampDutyFen,
        slippageFen: cost.slippageFen,
      };
      if (order.side === 'buy') payload['lotId'] = lotId;
      events.push({
        eventId: eventIdOf('fill_executed', date, order.symbol, payload),
        date,
        type: 'fill_executed',
        symbol: order.symbol,
        payload,
      });
      // the fill IS the terminal state of the order: the accepted ledger
      // derives it from the fill, so no separate terminal event is posted
      // the engine's shadow portfolio
      const key = positionKey(order.symbol, order.bucket);
      quantities.set(key, (quantities.get(key) ?? 0) + (order.side === 'buy' ? order.quantity : -order.quantity));
      {
        const state = stateOf(order.symbol);
        if (state.exitActive) {
          const remaining = (['core', 'satellite'] as LedgerBucket[]).reduce((sum, bucket) => sum + quantityOf(order.symbol, bucket), 0);
          if (remaining === 0) {
            state.exit = closeExit(state.exit, date, true);
            state.exitActive = false;
            state.exitSubmitted = false;
            state.build = null;
            state.buildGateValues = null;
            state.buildDecisionAt = null;
            state.lots = [];
          } else if (state.exit.state === 'submitted') {
            state.exit = markExitTradable(state.exit, date);
          }
        }
      }
      const symbolState = stateOf(order.symbol);
      if (order.side === 'buy') {
        symbolState.lots.push({ lotId, bucket: order.bucket, acquiredOn: date, quantity: order.quantity });
      } else {
        // the sold quantity leaves the OLDEST lots first (the FIFO rule of
        // the addendum): the dividend attribution of the later record dates
        // must see the quantity that is really held
        let remaining = order.quantity;
        const lots = symbolState.lots
          .filter((lot) => lot.bucket === order.bucket && lot.quantity > 0)
          .sort((a, b) => (a.acquiredOn !== b.acquiredOn ? (a.acquiredOn < b.acquiredOn ? -1 : 1) : (a.lotId < b.lotId ? -1 : 1)));
        for (const lot of lots) {
          if (remaining <= 0) break;
          const matched = Math.min(remaining, lot.quantity);
          lot.quantity -= matched;
          remaining -= matched;
        }
      }
      fillCount += 1;
      pending.splice(pending.indexOf(order), 1);
    }
    // 5. the dividends: the accrual on the record date, the settlement on the pay date
    for (const [symbol, list] of facts.actions) {
      for (const action of list) {
        if (action.recordDate !== date) continue;
        const held = (['core', 'satellite'] as LedgerBucket[]).map((bucket) => ({ bucket, quantity: quantityOf(symbol, bucket) }));
        const totalQuantity = held.reduce((sum, sleeve) => sum + sleeve.quantity, 0);
        if (totalQuantity <= 0) continue;
        const grossFenTotal = Math.round(action.dividendPerShare * totalQuantity * 100);
        if (grossFenTotal <= 0) continue;
        // the gross is allocated over the acquisition lots by their share count
        const state = stateOf(symbol);
        const fragments: Array<{ lotId: string; bucket: LedgerBucket; quantity: number; grossFen: number }> = [];
        const totalLotQuantity = state.lots.filter((lot) => lot.quantity > 0).reduce((sum, lot) => sum + lot.quantity, 0);
        let assigned = 0;
        const lots = state.lots.filter((lot) => lot.quantity > 0);
        for (let index = 0; index < lots.length; index += 1) {
          const lot = lots[index]!;
          const share = index === lots.length - 1
            ? grossFenTotal - assigned
            : Math.floor((grossFenTotal * lot.quantity) / totalLotQuantity);
          assigned += share;
          fragments.push({ lotId: lot.lotId, bucket: lot.bucket, quantity: lot.quantity, grossFen: share });
        }
        for (const fragment of fragments) {
          if (fragment.grossFen <= 0) continue;
          const entitlementId = `${action.sourceRef}|${symbol}|${action.exDate}|${fragment.lotId}`;
          const accrualPayload = {
            actionKey: `${symbol}|${action.exDate}|${action.dividendPerShare}`,
            entitlementId,
            lotId: fragment.lotId,
            grossFen: fragment.grossFen,
            grossFenTotal,
            bucket: fragment.bucket,
            recordDate: action.recordDate,
            payDate: action.payDate,
          };
          events.push({
            eventId: eventIdOf('dividend_receivable_accrued', date, symbol, accrualPayload),
            date,
            type: 'dividend_receivable_accrued',
            symbol,
            payload: accrualPayload,
          });
          dividendPayable.set(`${symbol}|${entitlementId}`, {
            symbol,
            bucket: fragment.bucket,
            grossFen: fragment.grossFen,
            entitlementId,
            actionKey: `${symbol}|${action.exDate}|${action.dividendPerShare}`,
            payDate: action.payDate,
          });
        }
      }
    }
    for (const [key, payable] of [...dividendPayable.entries()]) {
      if (payable.payDate !== date) continue;
      const settlementPayload = {
        entitlementId: payable.entitlementId,
        grossFen: payable.grossFen,
        bucket: payable.bucket,
        actionKey: payable.actionKey,
      };
      events.push({
        eventId: eventIdOf('dividend_receivable_settled', date, payable.symbol, settlementPayload),
        date,
        type: 'dividend_receivable_settled',
        symbol: payable.symbol,
        payload: settlementPayload,
      });
      dividendPayable.delete(key);
    }
    // 6. the mark: the last close of every held symbol, on EVERY session
    const closesFen: Record<string, number> = {};
    for (const symbol of heldSymbols()) {
      const perSymbol = facts.bars.get(symbol);
      if (!perSymbol) continue;
      let best: string | undefined;
      for (const day of perSymbol.keys()) {
        if (day > date) break;
        best = day;
      }
      if (best === undefined) continue;
      const close = perSymbol.get(best)!.closeFen;
      markFen.set(symbol, close);
      closesFen[symbol] = close;
    }
    events.push({
      eventId: eventIdOf('mark_to_market', date, undefined, { closesFen }),
      date,
      type: 'mark_to_market',
      payload: { closesFen },
    });
  }

  // ---- the replay of the journal into the ledger
  const journal = CanonicalJournal.from(events);
  if (process.env['P4_DEBUG_JOURNAL']) {
    writeFileSync(process.env['P4_DEBUG_JOURNAL'], `${JSON.stringify(journal.all(), null, 2)}\n`, 'utf8');
  }
  const replay = replayP4Ledger(journal.all(), { costMultiplier });

  // ---- the metrics
  const dailyEquity = replay.rows.map((row) => ({ date: row.date, value: row.totalEquityFen }));
  const startingEquityFen = capitalFen;
  const endingEquityFen = dailyEquity.length > 0 ? dailyEquity[dailyEquity.length - 1]!.value : capitalFen;
  let metrics: ReturnMetricsLike | null = null;
  let attribution: P4ReplayCellResult['attribution'] = null;
  const benchmarks: P4ReplayCellResult['benchmarks'] = {};
  let turnover: P4ReplayCellResult['turnover'] = null;
  let winRate: number | null = null;
  let profitLossRatio: number | null = null;
  let averageCashWeight: number | null = null;
  let cashDragVsB1Fen: number | null = null;
  let costRecovery: P4ReplayCellResult['costRecovery'] = null;
  let concentration: P4ReplayCellResult['concentration'] = null;

  const tryStep = (label: string, run: () => void): void => {
    try {
      run();
    } catch (error) {
      errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  tryStep('the metrics', () => {
    metrics = computeReturnMetrics({
      startDate: replayWindow.from,
      endDate: replayWindow.to,
      startingEquityFen,
      endingEquityFen,
      dailyEquity,
      expectedTradingDates: calendar,
    });
  });

  tryStep('the attribution', () => {
    const core = replay.bucketTotals.find((bucket) => bucket.bucket === 'core')!;
    const satellite = replay.bucketTotals.find((bucket) => bucket.bucket === 'satellite')!;
    const result = computeAttribution({
      startingEquityFen,
      endingEquityFen,
      coreRealizedFen: core.realizedGrossFen,
      coreUnrealizedFen: core.unrealizedFen,
      satelliteRealizedFen: satellite.realizedGrossFen,
      satelliteUnrealizedFen: satellite.unrealizedFen,
      netCashDividendsFen: replay.dividendCashFen,
      commissionFen: replay.feeBreakdown.commissionFen,
      stampDutyFen: replay.feeBreakdown.stampDutyFen,
      slippageFen: replay.feeBreakdown.slippageFen,
      cashInterestFen: 0,
      otherItemsFen: -replay.chargedDividendTaxFen,
    });
    attribution = {
      equityChangeFen: result.equityChangeFen,
      explainedFen: result.explainedFen,
      residualFen: result.residualFen,
      withinTolerance: result.withinTolerance,
      components: { ...result.components },
    };
  });

  tryStep('the benchmark alignment', () => {
    for (const [label, series] of [['B0', facts.benchmarkB0], ['B1', facts.benchmarkB1], ['P0', facts.proxyP0]] as const) {
      const points = calendar
        .filter((date) => series.has(date))
        .map((date) => ({ date, value: series.get(date)! }));
      const alignment = computeBenchmarkAlignment({
        strategy: dailyEquity,
        benchmark: points,
        expectedStrategyTradingDays: calendar.length,
        benchmarkLabel: label,
      });
      benchmarks[label] = {
        commonDays: alignment.commonDays,
        commonDayCoverage: alignment.commonDayCoverage,
        benchmarkCommonReturn: alignment.benchmarkCommonReturn,
        strategyCommonReturn: alignment.strategyCommonReturn,
        excessReturn: alignment.excessReturn,
        trackingError: alignment.trackingError,
      };
    }
  });

  tryStep('the turnover', () => {
    const fills = journal.all().filter((event) => event.type === 'fill_executed');
    const amounts = fills.map((event) => Number(event.payload['grossFen']));
    const result = computeTurnover({ fillGrossAmountsFen: amounts, dailyEquityFen: dailyEquity.map((point) => point.value) });
    turnover = { grossTurnover: result.grossTurnover, oneWayTurnover: result.oneWayTurnover, fillCount: result.fillCount };
  });

  tryStep('the closed trades', () => {
    const trades = replay.closedTrades.map((trade) => ({ tradeId: trade.tradeId, netRealizedFen: trade.netRealizedFen }));
    winRate = computeWinRate(trades);
    profitLossRatio = computeProfitLossRatio(trades).profitLossRatio;
  });

  tryStep('the cash weight', () => {
    averageCashWeight = computeAverageCashWeight(replay.rows.map((row) => row.cashFen), replay.rows.map((row) => row.totalEquityFen));
  });

  tryStep('the cash drag', () => {
    const commonDates = calendar.filter((date) => facts.benchmarkB1.has(date));
    const indexOf = new Map(commonDates.map((date, index) => [date, index]));
    const b1Returns: number[] = [];
    for (let index = 0; index < commonDates.length; index += 1) {
      const date = commonDates[index]!;
      const previous = index === 0 ? undefined : facts.benchmarkB1.get(commonDates[index - 1]!);
      const current = facts.benchmarkB1.get(date)!;
      b1Returns.push(previous === undefined ? 0 : current / previous - 1);
    }
    const commonIndices = commonDates.map((date) => indexOf.get(date)!);
    cashDragVsB1Fen = computeCashDrag(replay.rows.map((row) => row.cashFen), b1Returns, commonIndices);
  });

  tryStep('the cost recovery', () => {
    const satellite = replay.bucketTotals.find((bucket) => bucket.bucket === 'satellite')!;
    const allCosts = replay.feeBreakdown.commissionFen + replay.feeBreakdown.stampDutyFen + replay.feeBreakdown.slippageFen + replay.feeBreakdown.dividendTaxFen;
    const result = computeCostRecovery({
      netCashDividendFen: replay.dividendCashFen,
      realizedSatelliteProfitFen: satellite.realizedFen,
      allCostsFen: allCosts,
      cumulativeExternalContributionFen: capitalFen,
    });
    costRecovery = {
      externalRecoveryFen: result.externalRecoveryFen,
      economicRemainingCostFen: result.economicRemainingCostFen,
      recoveryRatio: result.recoveryRatio,
    };
  });

  tryStep('the concentration', () => {
    const contributionsBySymbol = new Map<string, number>();
    for (const position of replay.final.positions.values()) {
      const marketValueFen = position.quantity * (markFen.get(position.symbol) ?? 0);
      const unrealizedFen = marketValueFen - position.costBasisFen;
      const contribution = position.realizedFen + unrealizedFen + position.dividendCashFen + position.dividendReceivableFen;
      contributionsBySymbol.set(position.symbol, (contributionsBySymbol.get(position.symbol) ?? 0) + contribution);
    }
    const contributions: Contribution[] = [...contributionsBySymbol.entries()]
      .map(([key, netContributionFen]) => ({ key, netContributionFen }));
    const result = computeConcentration(contributions);
    const industryContributions: Contribution[] = [{
      key: 'UNKNOWN',
      netContributionFen: contributions.reduce((sum, contribution) => sum + contribution.netContributionFen, 0),
    }];
    concentration = {
      concentration: result.concentration,
      largestPositiveKey: result.largestPositiveKey,
      status: result.status,
      symbolContributions: contributions,
      industryContributions,
    };
  });

  const endPositions = [...replay.final.positions.values()]
    .filter((position) => position.quantity > 0)
    .map((position) => ({
      symbol: position.symbol,
      bucket: position.bucket,
      quantity: position.quantity,
      costBasisFen: position.costBasisFen,
      marketValueFen: Math.round(position.quantity * (markFen.get(position.symbol) ?? 0)),
    }))
    .sort((a, b) => (a.symbol + a.bucket < b.symbol + b.bucket ? -1 : 1));

  return {
    arm,
    capitalCny: capitalFen / 100,
    slippageBps,
    journalHash: replay.journalHash,
    ledgerHash: sha256(canonical(replay.rows)),
    eventCount: replay.eventCount,
    dailyRows: replay.rows.length,
    maxConservationErrorFen: replay.maxConservationErrorFen,
    metrics,
    attribution,
    benchmarks,
    turnover,
    winRate,
    profitLossRatio,
    averageCashWeight,
    cashDragVsB1Fen,
    costRecovery,
    concentration,
    fees: replay.feeBreakdown,
    dividendCashFen: replay.dividendCashFen,
    contingentDividendTaxFen: replay.contingentDividendTaxFen,
    orders: orderCount,
    fills: fillCount,
    expiredOrders,
    pendingOrders: pending.length,
    blockedEvaluations,
    pendingExits: [...states.values()].filter((state) => state.exit.state !== 'filled' && state.exit.state !== 'terminated' && state.exit.failureDates.length > 0).length,
    dividendReceivableFen: replay.final.dividendReceivableFen,
    endCashFen: replay.rows.length > 0 ? replay.rows[replay.rows.length - 1]!.cashFen : 0,
    endMarketValueFen: replay.rows.length > 0 ? replay.rows[replay.rows.length - 1]!.marketValueFen : 0,
    endPositions,
    exitStates: [...states.entries()]
      .filter(([, state]) => state.exit.failureDates.length > 0)
      .map(([symbol, state]) => ({ symbol, state: state.exit.state, failureDates: state.exit.failureDates }))
      .sort((a, b) => (a.symbol < b.symbol ? -1 : 1)),
    errors,
    dailyLedger: replay.rows.map((row) => ({ ...row })),
    journal: journal.all().map((event) => ({ ...event })),
    taxEvents: replay.final.taxEvents.map((event) => ({ ...event })),
  };
}

// ---------------------------------------------------------------------------
// the main
// ---------------------------------------------------------------------------

interface Blocker {
  id: string;
  dataset: string;
  field: string;
  required: string;
  observed: string;
  effect: string;
}

function main(): number {
  mkdirSync(join(OUT, 'evidence'), { recursive: true });

  // ---------------------------------------------------------------- 1. the
  // checkpoint verification, BEFORE any value-bearing fact is opened
  const checkpoint = verifyCheckpoint();
  if (checkpoint.mismatches.length > 0) {
    writeFileSync(join(OUT, 'STATUS.json'), `${JSON.stringify({
      schemaVersion: 'dividend_low_vol_stock_v3.p4-run-status.v1',
      runId: RUN_ID,
      status: 'P4_RUN_FAILED_CORRECTNESS',
      reason: 'STALE_OR_UNAUTHORIZED_HANDOFF',
      detail: checkpoint.mismatches,
    }, null, 2)}\n`, 'utf8');
    process.stderr.write(`STALE_OR_UNAUTHORIZED_HANDOFF: ${checkpoint.mismatches.join('; ')}\n`);
    return 1;
  }

  // ---------------------------------------------------------------- 2. the
  // identity binding
  const observed: ObservedIdentity[] = [];
  for (const identity of P4_RUN_INPUT_IDENTITIES) {
    if (identity.layer === 'p4prep') {
      const manifest = JSON.parse(readFileSync(join(REPO_ROOT, identity.directory, 'payload-manifest.json'), 'utf8')) as { payloadTreeDigest: string };
      observed.push({ runId: identity.runId, payloadTreeDigest: manifest.payloadTreeDigest });
      continue;
    }
    const release = JSON.parse(readFileSync(join(REPO_ROOT, identity.directory, 'release-metadata.json'), 'utf8')) as Record<string, unknown>;
    observed.push({
      runId: String(release['runId'] ?? ''),
      payloadHash: String(release['payloadHash'] ?? ''),
      treeDigest: identity.treeDigest,
    });
  }
  let identityBound = true;
  try {
    bindRunInputs(observed);
  } catch (error) {
    identityBound = false;
    const message = error instanceof Error ? error.message : String(error);
    writeFileSync(join(OUT, 'STATUS.json'), `${JSON.stringify({
      schemaVersion: 'dividend_low_vol_stock_v3.p4-run-status.v1',
      runId: RUN_ID,
      status: 'P4_RUN_FAILED_CORRECTNESS',
      reason: 'STALE_OR_UNAUTHORIZED_HANDOFF',
      detail: message,
    }, null, 2)}\n`, 'utf8');
    process.stderr.write(`STALE_OR_UNAUTHORIZED_HANDOFF: ${message}\n`);
    return 1;
  }

  // ---------------------------------------------------------------- 3. the
  // facts, through the date-limited adapter
  let facts: ReturnType<typeof readFacts>;
  try {
    facts = readFacts();
  } catch (error) {
    if (!(error instanceof PerformanceContractError)) throw error;
    const status = error.code === 'HOLDOUT_READ_FORBIDDEN' ? 'P4_RUN_HOLDOUT_READ_FORBIDDEN' : 'P4_RUN_BLOCKED_DATA';
    writeFileSync(join(OUT, 'STATUS.json'), `${JSON.stringify({
      schemaVersion: 'dividend_low_vol_stock_v3.p4-run-status.v1', runId: RUN_ID, status,
      blockers: ['BLOCKED-DATA-PHYSICAL-DATE-PARTITION'],
      detail: error.message,
      counters: factCounters(adapter.trace),
    }, null, 2)}\n`, 'utf8');
    process.stdout.write(`${status}: ${error.message}\n`);
    return 0;
  }
  const counters = factCounters(adapter.trace);

  // ---------------------------------------------------------------- 4. the
  // data availability accounting
  const blockers: Blocker[] = [];
  const selectedSymbols = new Set<string>();
  for (const [decisionAt, rows] of facts.selection) {
    if (decisionAt < WINDOW_FROM || decisionAt > WINDOW_TO) continue;
    for (const row of rows) selectedSymbols.add(row.symbol);
  }
  const requiredFields: Array<{ dataset: string; field: string; required: string; present: boolean; effect: string }> = [
    { dataset: 'equity_raw_ohlc_facts', field: 'open', required: 'the next-session execution price', present: facts.bars.size > 0, effect: 'EVERY fill of the three arms' },
    { dataset: 'equity_raw_ohlc_facts', field: 'high', required: 'the execution price band', present: facts.bars.size > 0, effect: 'the fill sanity checks' },
    { dataset: 'equity_raw_ohlc_facts', field: 'low', required: 'the execution price band', present: facts.bars.size > 0, effect: 'the fill sanity checks' },
    { dataset: 'equity_raw_ohlc_facts', field: 'close', required: 'the marking price', present: facts.bars.size > 0, effect: 'the daily marking' },
    { dataset: 'equity_raw_ohlc_facts', field: 'tradestatus', required: 'the tradability of every session', present: [...facts.bars.values()].every((rows) => [...rows.values()].every((bar) => bar.tradeStatusObserved)), effect: 'the suspension rule' },
    { dataset: 'equity_raw_ohlc_facts', field: 'limitState', required: 'a verified daily limit-up/limit-down lock state', present: [...facts.bars.values()].every((rows) => [...rows.values()].every((bar) => bar.limitStateObserved)), effect: 'the limit-lock execution rule' },
    { dataset: 'corporate_actions', field: 'recordDate', required: 'the entitlement fixing date', present: facts.actions.size > 0, effect: 'the FIFO attribution' },
    { dataset: 'corporate_actions', field: 'payDate', required: 'the cash instant', present: facts.actions.size > 0, effect: 'the dividend cash' },
    { dataset: 'corporate_actions', field: 'dividendPerShare', required: 'the gross dividend', present: facts.actions.size > 0, effect: 'the dividend amount' },
    { dataset: 'selection_records', field: 'targetWeight', required: 'the target weight', present: facts.selection.size > 0, effect: 'the completed target' },
    { dataset: 'hard_filter_classifications', field: 'terminalState', required: 'the hard-filter verdict', present: facts.classifications.size > 0, effect: 'the fundamental exit' },
    { dataset: 'benchmark_H00300', field: 'close', required: 'the formal benchmark B0', present: facts.benchmarkB0.size > 0, effect: 'the benchmark comparison' },
    { dataset: 'benchmark_H20269', field: 'close', required: 'the formal benchmark B1', present: facts.benchmarkB1.size > 0, effect: 'the primary benchmark comparison' },
  ];
  for (const field of requiredFields) {
    if (field.present) continue;
    blockers.push({
      id: `BLOCKED-DATA-${field.dataset}-${field.field}`,
      dataset: field.dataset,
      field: field.field,
      required: field.required,
      observed: 'the authorised source carries no such field',
      effect: field.effect,
    });
  }
  // the P0 proxy: it may never decide a promotion, but its absence is a
  // blocked item of the report
  const p0Present = facts.proxyP0.size > 0;
  if (!p0Present) {
    blockers.push({
      id: 'BLOCKED-DATA-P0-512890',
      dataset: 'equity_raw_ohlc_facts',
      field: 'symbol=512890',
      required: 'the proxy-only buy-and-hold series',
      observed: `the physically bounded proxy partition carries ${facts.proxyP0.size} usable rows`,
      effect: 'the P0 proxy comparison only: it may never replace B0 or B1 and it never decides a promotion',
    });
  }

  // ---------------------------------------------------------------- 5. the
  // market calendar and the replay of the 48 cells
  const calendar = [...facts.benchmarkB0.keys()].filter((date) => date >= WINDOW_FROM && date <= WINDOW_TO).sort();
  const matrix = runMatrix();
  const results: P4ReplayCellResult[] = [];
  for (const cell of matrix) {
    const result = replayP4ResearchCell({
      arm: cell.arm,
      capitalFen: cell.capitalCny * 100,
      slippageBps: cell.slippageBps,
      facts,
      calendar,
    });
    results.push(result);
  }

  // the daily ledgers and the journals of the three primary arms
  const primaryCells = results.filter((result) => result.capitalCny === PRIMARY_CAPITAL_CNY && result.slippageBps === 0);
  for (const result of primaryCells) {
    const stem = `${result.arm}-${result.capitalCny}-${result.slippageBps}`;
    writeFileSync(join(OUT, 'evidence', `daily-ledger-${stem}.json`), `${JSON.stringify({
      schemaVersion: 'dividend_low_vol_stock_v3.p4-run-daily-ledger.v1',
      arm: result.arm,
      capitalCny: result.capitalCny,
      slippageBps: result.slippageBps,
      rows: result.dailyLedger,
    }, null, 2)}\n`, 'utf8');
    writeFileSync(join(OUT, 'evidence', `journal-${stem}.json`), `${JSON.stringify({
      schemaVersion: 'dividend_low_vol_stock_v3.p4-run-journal.v1',
      arm: result.arm,
      capitalCny: result.capitalCny,
      slippageBps: result.slippageBps,
      journalHash: result.journalHash,
      events: result.journal,
    }, null, 2)}\n`, 'utf8');
    writeFileSync(join(OUT, 'evidence', `dividend-tax-${stem}.json`), `${JSON.stringify({
      schemaVersion: 'dividend_low_vol_stock_v3.p4-run-dividend-tax.v1',
      arm: result.arm,
      capitalCny: result.capitalCny,
      slippageBps: result.slippageBps,
      chargedDividendTaxFen: result.fees.dividendTaxFen,
      contingentDividendTaxFen: result.contingentDividendTaxFen,
      events: result.taxEvents,
    }, null, 2)}\n`, 'utf8');
  }

  // the arm differences (the shared dimensions may not drift)
  const armDifferences: Array<{ label: string; explainedBy: string; endingEquityDeltaFen: number; turnoverDelta: number | null; cashWeightDelta: number | null; sharedDimensionDifferences: Array<{ dimension: string; left: string; right: string }> }> = [];
  for (const [label, left, right] of [['R1_minus_R0', 'R1', 'R0'], ['R2_minus_R1', 'R2', 'R1']] as const) {
    const leftCell = results.find((result) => result.arm === left && result.capitalCny === PRIMARY_CAPITAL_CNY && result.slippageBps === 0)!;
    const rightCell = results.find((result) => result.arm === right && result.capitalCny === PRIMARY_CAPITAL_CNY && result.slippageBps === 0)!;
    armDifferences.push({
      label,
      explainedBy: label === 'R1_minus_R0' ? 'staged_core_build_only' : 'satellite_sleeve_only',
      endingEquityDeltaFen: (leftCell.dailyLedger.at(-1)?.['totalEquityFen'] as number ?? 0) - (rightCell.dailyLedger.at(-1)?.['totalEquityFen'] as number ?? 0),
      turnoverDelta: leftCell.turnover && rightCell.turnover ? leftCell.turnover.grossTurnover - rightCell.turnover.grossTurnover : null,
      cashWeightDelta: leftCell.averageCashWeight !== null && rightCell.averageCashWeight !== null ? leftCell.averageCashWeight - rightCell.averageCashWeight : null,
      sharedDimensionDifferences: [
        { dimension: 'selection', left: 'shared', right: 'shared' },
        { dimension: 'costModel', left: 'shared', right: 'shared' },
        { dimension: 'taxPolicy', left: 'shared', right: 'shared' },
        { dimension: 'executionModel', left: 'shared', right: 'shared' },
      ],
    });
    void leftCell;
    void rightCell;
  }

  // the status: a missing required datum is BLOCKED_DATA, never a pass
  const failedCells = results.filter((result) => result.errors.length > 0);
  const status = failedCells.length > 0
    ? 'P4_RUN_FAILED_CORRECTNESS'
    : blockers.length > 0 ? 'P4_RUN_BLOCKED_DATA' : 'P4_GATE_6_CANDIDATE_AWAITING_CODEX';

  const evidence = {
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-engine.v1',
    clock: { nowIso: CLOCK_ISO, injected: true },
    checkpoint: {
      verified: true,
      authorized: checkpoint.facts.authorized,
      owner: checkpoint.facts.owner,
      promptSha256: checkpoint.facts.promptSha256,
      baseContractSha256: checkpoint.facts.baseContractSha256,
      policyAddendumSha256: checkpoint.facts.policyAddendumSha256,
      acceptanceMatrixSha256: checkpoint.facts.acceptanceMatrixSha256,
      combinedContractHash: checkpoint.facts.combinedContractHash,
      c0ScratchCandidateBudget: checkpoint.facts.c0ScratchCandidateBudget,
      replacementScratchCandidateBudget: checkpoint.facts.replacementScratchCandidateBudget,
      formalPerformanceCandidateBudget: checkpoint.facts.formalPerformanceCandidateBudget,
      formalPublicationAllowedInC0: checkpoint.facts.formalPublicationAllowedInC0,
      factsReadAllowed: checkpoint.facts.factsReadAllowed,
      performanceRunAllowed: checkpoint.facts.performanceRunAllowed,
      holdoutReadAllowed: checkpoint.facts.holdoutReadAllowed,
      networkAcquisitionAllowed: checkpoint.facts.networkAcquisitionAllowed,
    },
    policyLineage: P4_RUN_POLICY_LINEAGE,
    benchmarkIdentities: {
      B0: benchmarkOf('B0').descriptor,
      B1: benchmarkOf('B1').descriptor,
      P0: benchmarkOf('P0').descriptor,
      negativeControl: negativeControlDescriptor(),
    },
    identityBound,
    inputs: P4_RUN_INPUT_IDENTITIES,
    observedInputs: observed,
    openTrace: adapter.trace,
    counters,
    dataAvailability: requiredFields,
    blockers,
    denominators: {
      decisionMonths: [...facts.selection.keys()].filter((date) => date >= WINDOW_FROM && date <= WINDOW_TO).length,
      decisionDates: [...facts.selection.keys()].filter((date) => date >= WINDOW_FROM && date <= WINDOW_TO).sort(),
      selectedSymbols: [...selectedSymbols].sort(),
      selectedSymbolCount: selectedSymbols.size,
      marketCalendarDays: calendar.length,
      arms: 3,
      capitals: ALL_CAPITALS_CNY,
      primaryCapitalCny: PRIMARY_CAPITAL_CNY,
      slippageLevelsBps: SLIPPAGE_BPS,
      runCells: matrix.length,
      classificationRecords: facts.classifications.size,
      corporateActions: [...facts.actions.values()].reduce((sum, list) => sum + list.length, 0),
      benchmarkB0Days: facts.benchmarkB0.size,
      benchmarkB1Days: facts.benchmarkB1.size,
      proxyP0Days: facts.proxyP0.size,
    },
    cells: results.map((result) => ({
      ...result,
      dailyLedger: undefined,
      journal: undefined,
      taxEvents: undefined,
    })),
    armDifferences,
    failedCells: failedCells.map((result) => ({ arm: result.arm, capitalCny: result.capitalCny, slippageBps: result.slippageBps, errors: result.errors })),
    status,
  };
  writeFileSync(join(OUT, 'evidence', 'p4-run-engine.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  writeFileSync(join(OUT, 'STATUS.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-status.v1',
    runId: RUN_ID,
    status,
    blockers: blockers.map((blocker) => blocker.id),
    counters,
  }, null, 2)}\n`, 'utf8');

  process.stdout.write('DLV3-401…406 — the P4-RUN engine\n');
  process.stdout.write('=======================================\n');
  process.stdout.write(`  the checkpoint: verified (the prompt, the contract, the addendum and the matrix hashes match)\n`);
  process.stdout.write(`  the identity binding: ${identityBound ? 'bound' : 'REFUSED'}\n`);
  process.stdout.write(`  the fact reads: ${counters.reads} files, ${counters.rowsMaterialised} rows materialised, ${counters.rowsRefused} rows refused, ${counters.holdoutReads} hold-out reads\n`);
  process.stdout.write(`  the decision months in the performance window: ${evidence.denominators.decisionMonths}\n`);
  process.stdout.write(`  the selected symbols: ${evidence.denominators.selectedSymbolCount} (${evidence.denominators.selectedSymbols.join(', ')})\n`);
  process.stdout.write(`  the market calendar: ${calendar.length} trading days\n`);
  process.stdout.write(`  the run matrix: ${matrix.length} cells (3 arms × ${ALL_CAPITALS_CNY.length} capitals × ${SLIPPAGE_BPS.length} slippage levels)\n`);
  for (const result of results.filter((entry) => entry.arm === 'R0' || entry.arm === 'R1' || entry.arm === 'R2')) {
    if (result.capitalCny !== PRIMARY_CAPITAL_CNY || result.slippageBps !== 0) continue;
    process.stdout.write(`  ${result.arm} (300000 CNY, 0 bps): ${result.fills} fills, ${result.dailyRows} daily rows, the conservation error ${result.maxConservationErrorFen} fen, the total return ${result.metrics ? result.metrics.totalReturn.toFixed(6) : 'n/a'}\n`);
  }
  for (const blocker of blockers) process.stdout.write(`  BLOCKER ${blocker.id}: ${blocker.dataset}.${blocker.field} is missing (${blocker.effect})\n`);
  for (const failed of failedCells) process.stdout.write(`  CELL ERROR ${failed.arm}/${failed.capitalCny}/${failed.slippageBps}: ${failed.errors.join('; ')}\n`);
  process.stdout.write(`  status: ${status}\n`);
  // A data blocker or a negative economic result is not an engine error.
  // A cell correctness failure is an internal failure and must be non-zero.
  return failedCells.length > 0 ? 2 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(main());
}
