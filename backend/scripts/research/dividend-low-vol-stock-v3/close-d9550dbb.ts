/**
 * P1 ledger recovery — close the reconstructed d9550dbb / b6e6d689
 * attempt with progress + blocked events.
 *
 * Append-only. Exits 0 on success.
 */

import {
  progressAttempt,
  closeAttempt,
  getLedgerPath,
  DLV3_LEDGER_MISMATCH,
  readAttemptsLatest,
} from '../../../src/research/dividend-low-vol-stock-v3/attempts/attempts.js';

const ATTEMPT_ID = 'b6e6d689-e7db-43f3-92ca-a2e1bc8443cd';

const ledger = getLedgerPath();
console.log(`DLV3 close reconstructed d9550dbb / ${ATTEMPT_ID}`);
console.log(`  ledger: ${ledger}`);

// Pre-check
const summaries = readAttemptsLatest(ledger);
const found = summaries.find((s) => s.attemptId === ATTEMPT_ID);
if (!found) {
  console.error(`FAIL: ${ATTEMPT_ID} not found in ledger`);
  process.exit(1);
}
if (found.taskId !== 'DLV3-101') {
  console.error(`FAIL: taskId mismatch: ${found.taskId}`);
  process.exit(1);
}
if (found.status !== 'started') {
  console.error(`FAIL: status=${found.status} (must be 'started' before recovery closure)`);
  process.exit(1);
}
if (found.eventCount !== 1) {
  console.error(`FAIL: eventCount=${found.eventCount} (expected 1)`);
  process.exit(1);
}
console.log(`  PRECHECK: taskId=${found.taskId} status=${found.status} eventCount=${found.eventCount}`);

progressAttempt({
  attemptId: ATTEMPT_ID,
  summary: 'ledger_recovery_post_mortem: original DLV3-101 attempt reconstructed after Codex-identified audit accident; now closing.',
});
closeAttempt({
  attemptId: ATTEMPT_ID,
  finalStatus: 'blocked',
  errorCode: DLV3_LEDGER_MISMATCH,
  exitCode: 1,
  summary: 'P1 ledger recovery closure for d9550dbb / b6e6d689; see P1_LEDGER_INCIDENT.md.',
});

const post = readAttemptsLatest(ledger);
const after = post.find((s) => s.attemptId === ATTEMPT_ID)!;
if (after.status !== 'blocked') {
  console.error(`FAIL: post-recovery status=${after.status}`);
  process.exit(1);
}
if (after.eventCount !== 3) {
  console.error(`FAIL: post-recovery eventCount=${after.eventCount} (expected 3)`);
  process.exit(1);
}
if (after.errorCode !== DLV3_LEDGER_MISMATCH) {
  console.error(`FAIL: post-recovery errorCode=${after.errorCode}`);
  process.exit(1);
}
console.log(`  POSTCHECK: status=blocked eventCount=3 errorCode=${after.errorCode} OK`);
console.log('PASS: d9550dbb closed');
process.exit(0);