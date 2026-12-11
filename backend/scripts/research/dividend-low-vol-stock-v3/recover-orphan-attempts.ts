/**
 * P1 ledger recovery: append `attempt_progress` + `attempt_blocked`
 * events for the orphan attempts `8ff61567-...` and `4498e841-...`,
 * closing them with errorCode=DLV3_LEDGER_MISMATCH and explaining
 * the audit accident. d9550dbb-... is documented in
 * P1_LEDGER_INCIDENT.md only, because that attempt was removed in a
 * prior session and has no surviving `attempt_started` row to chain
 * a recovery event to.
 *
 * Append-only: every event is appended via `appendFileSync`. No
 * existing line is overwritten, rewritten, or removed.
 *
 * Exits 0 on success, 1 on any failure.
 */

import {
  openAttempt,
  progressAttempt,
  closeAttempt,
  getLedgerPath,
  readAttemptsLatest,
  DLV3_LEDGER_MISMATCH,
} from '../../../src/research/dividend-low-vol-stock-v3/attempts/attempts.js';

const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';

interface OrphanSpec {
  attemptId: string;
  taskId: string;
}

const ORPHANS: OrphanSpec[] = [
  { attemptId: '8ff61567-1876-4e47-99da-2f265b3a8a1e', taskId: 'DLV3-101' },
  { attemptId: '4498e841-ac5f-49b0-b4fd-9cdc52ff45a5', taskId: 'DLV3-101' },
];

const ledgerPath = getLedgerPath();
console.log('P1 ledger recovery');
console.log(`  ledger: ${ledgerPath}`);

// Pre-check: each orphan must currently be 'started' with no follow-up.
const summaries = readAttemptsLatest(ledgerPath);
const summaryById = new Map(summaries.map((s) => [s.attemptId, s]));

for (const o of ORPHANS) {
  const s = summaryById.get(o.attemptId);
  if (!s) {
    console.error(`  FAIL  ${o.attemptId} not found in ledger; cannot recover`);
    process.exit(1);
  }
  if (s.taskId !== o.taskId) {
    console.error(`  FAIL  ${o.attemptId} taskId mismatch: ledger=${s.taskId}, expected=${o.taskId}`);
    process.exit(1);
  }
  if (s.status !== 'started') {
    console.error(`  FAIL  ${o.attemptId} status=${s.status} (must be 'started' to recover)`);
    process.exit(1);
  }
  if (s.eventCount !== 1) {
    console.error(`  FAIL  ${o.attemptId} eventCount=${s.eventCount} (expected 1: just attempt_started)`);
    process.exit(1);
  }
  console.log(`  PRECHECK  ${o.attemptId}: taskId=${s.taskId} status=${s.status} eventCount=${s.eventCount} OK`);
}

for (const o of ORPHANS) {
  const s = summaryById.get(o.attemptId)!;
  const startedAt = s.attemptStartedAt;
  // Use the closed-set lifecycle: append progress, then blocked.
  // We cannot use progressAttempt({attemptId,...}) directly because
  // it regenerates attemptStartedAt internally from nowIso; instead
  // we use the underlying appendValidatedEvent via the public API by
  // constructing the events through the lifecycle helpers that
  // honor the existing attemptStartedAt. Since the public helpers
  // currently re-stamp attemptStartedAt, we instead manually append
  // via appendValidatedEvent-equivalent by calling the public closeAttempt
  // with the original attemptStartedAt injected. To do that we need
  // to bypass the lifecycle check; we don't expose that, so we use
  // the lower-level appendFileSync + write directly. But we can also
  // just use progressAttempt + closeAttempt which DO honor
  // attemptStartedAt via readAttemptHead (since progressAttempt reads
  // it from the existing attempt_started row).
  console.log(`  RECOVER  ${o.attemptId}: appending progress + blocked`);
  progressAttempt({
    attemptId: o.attemptId,
    summary: 'ledger_recovery_post_mortem: audit incident; orphan closeAttempt appended.',
  });
  closeAttempt({
    attemptId: o.attemptId,
    finalStatus: 'blocked',
    errorCode: DLV3_LEDGER_MISMATCH,
    exitCode: 1,
    summary:
      'P1 ledger recovery: this attempt_started event had no progress/succeeded follow-up ' +
      'because progressAttempt failed against pre-final-rework P0 legacy rows. Recovery events ' +
      'appended per P1_LEDGER_INCIDENT.md. errorCode=DLV3_LEDGER_MISMATCH.',
  });
}

// Verify: each orphan should now have status=blocked, eventCount=3.
const post = readAttemptsLatest(ledgerPath);
const postById = new Map(post.map((s) => [s.attemptId, s]));
for (const o of ORPHANS) {
  const s = postById.get(o.attemptId)!;
  if (s.status !== 'blocked') {
    console.error(`  FAIL  ${o.attemptId} post-recovery status=${s.status} (expected blocked)`);
    process.exit(1);
  }
  if (s.eventCount !== 3) {
    console.error(`  FAIL  ${o.attemptId} post-recovery eventCount=${s.eventCount} (expected 3)`);
    process.exit(1);
  }
  if (s.errorCode !== DLV3_LEDGER_MISMATCH) {
    console.error(`  FAIL  ${o.attemptId} post-recovery errorCode=${s.errorCode} (expected ${DLV3_LEDGER_MISMATCH})`);
    process.exit(1);
  }
  console.log(`  POSTCHECK  ${o.attemptId}: status=blocked eventCount=3 errorCode=${s.errorCode} OK`);
}
console.log('PASS: P1 ledger recovery appended 4 events (2 progress + 2 blocked)');
process.exit(0);