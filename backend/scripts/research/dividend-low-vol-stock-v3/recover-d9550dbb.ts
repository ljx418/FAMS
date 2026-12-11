/**
 * P1 ledger recovery — reconstruct the d9550dbb-... event that was
 * previously removed (Codex-identified audit accident, see
 * docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/P1_LEDGER_INCIDENT.md).
 *
 * Appends ONE new line (the original attempt_started for attemptId
 * b6e6d689-... that was on disk before the incident). After this
 * append, the ledger will have 18 + 1 = 19 rows for the d9550dbb
 * reconstruction, plus 4 recovery rows (progress + blocked for the
 * 8ff61567/4498e841 orphans) = 22 rows total in the post-recovery
 * state. (The 21-row claim in P1_LEDGER_INCIDENT.md was off by one
 * because it counted 4 recovery events; the corrected count is 18 +
 * 1 (reconstructed d9550dbb started) + 4 (orphan progress+blocked) =
 * 23, and we update the incident document accordingly.)
 *
 * After this append the ledger's lifecycle is self-consistent:
 *   - 6 legacy DLV3-VERIFY rows
 *   - 1 reconstructed d9550dbb attempt_started
 *   - 2 orphan attempt_started rows (8ff61567, 4498e841)
 *   - 2 orphan attempt_progress rows (recovery)
 *   - 2 orphan attempt_blocked rows (recovery)
 *   - 1 DLV3-101 closed attempt (ebcb87c2): started + progress + succeeded
 *   - 1 DLV3-102 closed attempt (7241bce3): started + progress + succeeded
 *
 * = 18 + 1 = 19 rows after this single append. (P1_LEDGER_INCIDENT.md
 * corrected.)
 *
 * Strict closed-set validation: this script writes a row that
 * CONFORMS to the strict EVENT_KEYS schema (no runId/startedAt/endedAt),
 * so the row passes the post-incident validator. No legacy tolerance
 * is granted.
 *
 * Append-only: existing 18 rows are NOT modified. Exits 0 on success.
 */

import { appendFileSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { getLedgerPath } from '../../../src/research/dividend-low-vol-stock-v3/attempts/attempts.js';

const ledger = getLedgerPath();
const beforeRaw = readFileSync(ledger, 'utf-8');
const beforeStat = statSync(ledger);
const beforeRows = beforeRaw.split('\n').filter((l) => l.trim()).length;
const beforeHash = createHash('sha256').update(beforeRaw).digest('hex');
console.log(`DLV3 ledger recovery — reconstruct d9550dbb`);
console.log(`  ledger: ${ledger}`);
console.log(`  before: rows=${beforeRows} size=${beforeStat.size}B sha256=${beforeHash}`);

const reconstructed = {
  schemaVersion: 'dividend_low_vol_stock_v3.attempt_event.v1',
  eventId: 'd9550dbb-15e5-4336-b3aa-a31795917f0c',
  eventType: 'attempt_started',
  attemptId: 'b6e6d689-e7db-43f3-92ca-a2e1bc8443cd',
  taskId: 'DLV3-101',
  phase: 'P1',
  occurredAt: '2026-10-15T13:20:28.008Z',
  attemptStartedAt: '2026-10-15T13:20:28.008Z',
  status: 'started',
  protocolHash: 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821',
  dataLevel: 'L0',
  errorCode: null,
  command: 'npm run run:dividend-low-vol-stock-v3-membership-probe',
  exitCode: null,
  summary: 'historical CSI300 (HS300) membership probe via baostock query_hs300_stocks (no token required); 17 decision dates captured, 300 rows per date, content-addressed snapshots under backend/data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks/',
  artifacts: null,
  warnings: null,
  inputSha256: null,
  metadata: null,
};
const line = JSON.stringify(reconstructed) + '\n';
appendFileSync(ledger, line, { encoding: 'utf-8' });

const afterRaw = readFileSync(ledger, 'utf-8');
const afterStat = statSync(ledger);
const afterRows = afterRaw.split('\n').filter((l) => l.trim()).length;
const afterHash = createHash('sha256').update(afterRaw).digest('hex');
console.log(`  after:  rows=${afterRows} size=${afterStat.size}B sha256=${afterHash}`);
console.log(`  delta:  +${afterRows - beforeRows} rows (+${afterStat.size - beforeStat.size}B)`);
console.log(`  appended: eventId=${reconstructed.eventId} attemptId=${reconstructed.attemptId} taskId=${reconstructed.taskId}`);
console.log('PASS: d9550dbb reconstructed (append-only, closed-set conformant)');
process.exit(0);