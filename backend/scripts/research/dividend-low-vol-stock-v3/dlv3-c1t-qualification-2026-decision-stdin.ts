import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { receiveDecisionCapsule } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-capsule.js';
import { composeFirstDecision, DECISION_SOURCE_NAMES } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/first-decision.js';

const REQUEST = '/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/155_C1T_2026_FIRST_SLICE_SOURCE_ADMISSION_REQUEST.json';
const REQUEST_HASH = '77277acc76d7a4c7da0797c7872c6174fd877a93cd4f377d92ac73e855125d37';
const RECEIPT = '/work/first-decision-activation.json';
const OPENING_VERIFIER = '/work/first-opening-verifier.mjs';
const CHECKPOINT = '/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md';
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const isHash = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/u.test(s);

async function main() {
  const [activationSha, jobId, ...extra] = process.argv.slice(2);
  if (!isHash(activationSha) || !jobId || !/^c1t-qual2026-first-slice-[A-Za-z0-9-]{1,48}$/u.test(jobId) || extra.length ||
      process.env.FAMS_RESEARCH_SANDBOX !== 'offline-v1') throw new Error('C1T_DECISION_RECEIVER_NOT_ACTIVATED');
  const closure = readFileSync('/proc/self/cgroup', 'utf8');
  if (!closure.includes(`/fams-research-${jobId}.scope`)) throw new Error('C1T_DECISION_RECEIVER_WRONG_JOB');
  // A caller-owned /work receipt and a command-line hash are insufficient.
  // Only the read-only repository checkpoint can activate this exact path.
  const lines = readFileSync(CHECKPOINT, 'utf8').split(/\r?\n/u);
  function trusted(key: string, value: string) {
    const prefix = `  ${key}: `;
    const matches = lines.filter(line => line.startsWith(prefix));
    return matches.length === 1 && matches[0] === prefix + value;
  }
  if (!trusted('firstDecisionApprovedActivationSha256', activationSha) ||
      !trusted('firstDecisionApprovedIsolatedJobId', jobId) ||
      !trusted('firstDecisionRealValueOpenAllowed', 'true')) throw new Error('C1T_DECISION_RECEIVER_NOT_AUTHORIZED');
  const receiptBytes = readFileSync(RECEIPT);
  if (receiptBytes.length > 4096 || hash(receiptBytes) !== activationSha) throw new Error('C1T_DECISION_RECEIVER_ACTIVATION_HASH');
  const a = JSON.parse(receiptBytes.toString('utf8'));
  if (a?.schemaVersion !== 'dlv3.c1t-2026.first-slice-activation.v1' || a.requestSha256 !== REQUEST_HASH ||
      a.jobId !== jobId || a.owner !== 'Codex' || a.approvedBy !== 'user' || a.decisionOnly !== true ||
      !isHash(a.ownerLeaseSha256) || !trusted('firstDecisionApprovedOwnerLeaseSha256', a.ownerLeaseSha256) ||
      a.allowNetwork !== false || a.allowAnnualReplay !== false || a.allowProduction !== false ||
      !isHash(a.independentOpeningVerifierSha256) || !isHash(a.bundleSha256) ||
      hash(readFileSync(new URL(import.meta.url))) !== a.bundleSha256 ||
      hash(readFileSync(OPENING_VERIFIER)) !== a.independentOpeningVerifierSha256) throw new Error('C1T_DECISION_RECEIVER_ACTIVATION_SCOPE');
  const requestBytes = readFileSync(REQUEST);
  if (hash(requestBytes) !== REQUEST_HASH) throw new Error('C1T_DECISION_RECEIVER_REQUEST_HASH');
  const request = JSON.parse(requestBytes.toString('utf8'));
  const entries = new Map<string, { path: string; sha256: string; bytes: number }>(
    request.acceptedGate3.allowedSourceEntries.map((e: { path: string; sha256: string; bytes: number }) => [e.path, e]),
  );
  const pins = DECISION_SOURCE_NAMES.map(p => entries.get(p)!);
  // Consume this exact job's decision-reader activation before the host may
  // open source paths. It does not consume the annual statistical slot.
  writeFileSync('/work/.first-decision-consumed', activationSha + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write('C1T_FIRST_DECISION_RECEIVER_READY\n');
  const sources = await receiveDecisionCapsule(process.stdin, pins);
  const result = composeFirstDecision({
    sources, runId: 'P3-L2R2-CODEX-20261020T144952Z',
    memberSha256: request.decision.sortedMemberListSha256,
    scoreDatesSha256: '2d05631560a4503b637dfb85cef044bbc62d928862416c62eddc8b33514bea47',
    expectedU3Anchor: request.benchmarkReuse.provedU3Anchor,
  });
  // A nonzero target is a prerequisite for future admission, never authority.
  process.stdout.write(JSON.stringify({ ...result, executionInputsAllowed: false }) + '\n');
  if (result.status !== 'DECISION_REBUILT') process.exitCode = 2;
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  const known = /^C1T_[A-Z0-9_]+(?::[0-9]{1,6})?$/u.test(message);
  process.stderr.write((known ? message : 'C1T_FIRST_DECISION_RECEIVE_FAILED') + '\n');
  process.exitCode = 2;
});
