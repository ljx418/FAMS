#!/usr/bin/env node
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (name: string): string => {
  const index = args.indexOf(`--${name}`);
  if (index < 0 || !args[index + 1]) throw new Error(`missing --${name}`);
  return args[index + 1]!;
};
const root = resolve(arg('root'));
if (basename(root) !== 'DLV3-STAGE10-C0-20261028T000000Z') throw new Error('STAGE10_VERIFY_ATTEMPT_MISMATCH');
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const findings: string[] = [];
const assert = (condition: boolean, finding: string): void => { if (!condition) findings.push(finding); };

const summary = readJson<Record<string, unknown>>(join(root, 'result', 'holdout-summary.json'));
assert(summary['status'] === 'DLV3_STAGE10_INCONCLUSIVE_AWAITING_HUMAN_GATE', 'STATUS_NOT_INCONCLUSIVE');
const correctness = summary['correctnessClassification'] as Record<string, unknown>;
assert(correctness['reasonCode'] === 'POST_OPEN_FROZEN_REPLAY_DECISION_AND_METRIC_WINDOWS_EXCLUDE_HOLDOUT', 'REASON_CODE_MISMATCH');
assert(correctness['selectedHoldoutIdentities'] === 13, 'SELECTED_IDENTITY_COUNT_MISMATCH');
assert(correctness['replayOrders'] === 0, 'REPLAY_ORDER_COUNT_MISMATCH');
assert(correctness['diagnosticMetricsAreInvestmentVerdictEligible'] === false, 'DIAGNOSTIC_PROMOTED_TO_VERDICT');

const snapshots = readJson<{ snapshots: Array<{ allocations: unknown[] }> }>(join(root, 'selection', 'gold', 'gate4-snapshots.json'));
assert(snapshots.snapshots.length === 12, 'DECISION_DATE_COUNT_MISMATCH');
assert(snapshots.snapshots.reduce((sum, snapshot) => sum + snapshot.allocations.length, 0) === 13, 'INDEPENDENT_SELECTION_COUNT_MISMATCH');

type Cell = {
  arm: string; orders: number; fills: number; errors: string[]; maxConservationErrorFen: number;
  attribution: { residualFen: number; withinTolerance: boolean } | null;
  dailyLedger: Array<Record<string, unknown>>;
};
const cells = (['R0', 'R1', 'R2'] as const).map((arm) => readJson<Cell>(join(root, 'result', `cell-${arm}.json`)));
for (const cell of cells) {
  assert(cell.arm === basename(`cell-${cell.arm}`, '.json').slice(5), `ARM_IDENTITY_MISMATCH:${cell.arm}`);
  assert(cell.orders === 0 && cell.fills === 0, `FROZEN_ENGINE_UNEXPECTED_TRADE:${cell.arm}`);
  assert(cell.errors.length === 1 && cell.errors[0]?.includes('P4_WINDOW_EXCEEDED'), `ENGINE_ERROR_MISMATCH:${cell.arm}`);
  assert(cell.dailyLedger.length === 242, `DAILY_LEDGER_DENOMINATOR_MISMATCH:${cell.arm}`);
  assert(cell.maxConservationErrorFen === 0, `LEDGER_CONSERVATION_MISMATCH:${cell.arm}`);
  assert(cell.attribution?.withinTolerance === true && cell.attribution.residualFen === 0, `ATTRIBUTION_MISMATCH:${cell.arm}`);
  const equities = cell.dailyLedger.map((row) => Number(row['totalEquityFen']));
  assert(equities.every((value) => value === 30_000_000), `ZERO_ORDER_LEDGER_CHANGED:${cell.arm}`);
}

let rawPartitions = 0;
let rawRows = 0;
let physicalWindowViolations = 0;
const rawRoot = join(root, 'acquisition', 'raw_ohlc');
for (const directory of readdirSync(rawRoot).sort()) {
  if (!directory.startsWith('raw_ohlc|')) continue;
  const payload = readJson<{ rowCount: number; rows: Array<{ date: string }> }>(join(rawRoot, directory, 'payload.json'));
  rawPartitions += 1;
  rawRows += payload.rows.length;
  if (payload.rowCount !== payload.rows.length) findings.push(`ROW_COUNT_MISMATCH:${directory}`);
  physicalWindowViolations += payload.rows.filter((row) => row.date < '2025-10-01' || row.date > '2026-09-30').length;
}
assert(rawPartitions === 878, 'RAW_PARTITION_COUNT_MISMATCH');
assert(rawRows === 104_907, 'RAW_ROW_COUNT_MISMATCH');
assert(physicalWindowViolations === 0, 'PHYSICAL_WINDOW_VIOLATION');

const forbiddenPaths = [
  join(root, 'production-db-write.json'), join(root, 'scheduler-enabled.json'), join(root, 'broker-orders.json'),
];
assert(forbiddenPaths.every((path) => { try { return !statSync(path).isFile(); } catch { return true; } }), 'FORBIDDEN_ARTIFACT_PRESENT');

const report = {
  schemaVersion: 'dlv3.stage10.independent-verification.v1',
  runId: basename(root),
  verdict: findings.length === 0 ? 'VERIFIED_INCONCLUSIVE' : 'FAILED_CORRECTNESS',
  findingCount: findings.length,
  findings,
  independentlyObserved: {
    decisionDates: snapshots.snapshots.length,
    selectedHoldoutIdentities: snapshots.snapshots.reduce((sum, snapshot) => sum + snapshot.allocations.length, 0),
    replayOrders: cells.reduce((sum, cell) => sum + cell.orders, 0),
    rawPartitions,
    rawRows,
    physicalWindowViolations,
  },
};
writeFileSync(join(root, 'result', 'independent-verification.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
if (findings.length > 0) process.exitCode = 1;
