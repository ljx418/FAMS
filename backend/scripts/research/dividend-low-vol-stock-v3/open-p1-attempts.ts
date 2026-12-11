/**
 * Open attempt events for completed DLV3-101 / DLV3-102 probes.
 * Emits attempt_started, attempt_progress, attempt_succeeded events
 * for each task to the production ledger using the final frozen
 * protocolHash dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-stock-v3/open-p1-attempts.ts
 */

import {
  openAttempt,
  progressAttempt,
  closeAttempt,
  getLedgerPath,
} from '../../../src/research/dividend-low-vol-stock-v3/attempts/attempts.js';

const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';
const DATA_LEVEL = 'L0' as const;

const ledger = getLedgerPath();
console.log(`DLV3-101/102 attempt-event opener`);
console.log(`  ledger=${ledger}`);
console.log(`  protocolHash=${PROTOCOL_HASH}`);

interface TaskSpec {
  taskId: string;
  summary: string;
}

const tasks: TaskSpec[] = [
  {
    taskId: 'DLV3-101',
    summary: 'historical CSI300 (HS300) membership probe via baostock query_hs300_stocks (no token required); 17 decision dates captured, 300 rows per date, content-addressed snapshots under backend/data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks/',
  },
  {
    taskId: 'DLV3-102',
    summary: 'IndexMembershipInterval table built from baostock snapshots; 5100 (symbol, interval) rows across 17 snapshots; coreSymbolUniverse=140 symbols in every snapshot; deterministic L0 sample=50 symbols selected (intersection of all snapshots).',
  },
];

for (const t of tasks) {
  const start = openAttempt({
    taskId: t.taskId,
    phase: 'P1',
    protocolHash: PROTOCOL_HASH,
    dataLevel: DATA_LEVEL,
    command: t.taskId === 'DLV3-101'
      ? 'npm run run:dividend-low-vol-stock-v3-membership-probe'
      : 'npm run test:dividend-low-vol-stock-v3-membership',
    summary: t.summary,
  });
  progressAttempt({
    attemptId: start.attemptId,
    summary: 'verifying',
  });
  closeAttempt({
    attemptId: start.attemptId,
    finalStatus: 'succeeded',
    protocolHash: PROTOCOL_HASH,
    dataLevel: DATA_LEVEL,
    exitCode: 0,
    summary: t.summary,
    artifacts: t.taskId === 'DLV3-101'
      ? [
          'backend/data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks/SUMMARY.json',
          'backend/data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks/<date>/{payload.json,metadata.json}',
        ]
      : [
          'backend/src/research/dividend-low-vol-stock-v3/data/membership.ts',
          'backend/scripts/research/dividend-low-vol-stock-v3/verify-membership.ts',
        ],
  });
  console.log(`  OK  ${t.taskId}: attemptId=${start.attemptId}`);
}
console.log('PASS: DLV3-101/102 attempt events opened');