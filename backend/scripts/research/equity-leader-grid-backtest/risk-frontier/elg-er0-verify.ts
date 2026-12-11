/**
 * ELG-ER0 — the verification command.
 *
 * The verification reads the bound inputs FRESH, rebuilds the canonical contract and
 * schema payload from the source, checks it against the frozen acceptance conditions and
 * compares TWO INDEPENDENT ABSOLUTE ROOTS that were built from the same source.
 *
 * It writes NOTHING under the repository: the dual roots live in OS temporary
 * directories and are removed afterwards. Only the package command may write under
 * `runs/ELG-ER0`.
 *
 * The R1 amendment §1 requires this command to stay runnable AFTER Codex advances the
 * lifecycle checkpoint to the review state. It therefore binds the immutable receipts and
 * checks the checkpoint SEMANTICALLY; it never compares the checkpoint bytes.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  buildWorkRoot,
  compareWorkRoots,
  probeHardlinkSupport,
  verifyPublishedAttempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import {
  verifyC0HistoricalIdentity,
  verifyR1HistoricalIdentity,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/contract/index.js';
import {
  ELG_ER0_RUNS_STAGE_ROOT,
  ELG_ER0_SCRIPT_ATTEMPT,
  ELG_ER0_SCRIPT_STAGE_ID,
  buildEr0PayloadFiles,
  makeOsTempRoot,
  removeOsTempRoot,
  runStartAssertion,
  say,
  verifyExpectation,
} from './elg-er0-common.js';
import { selfVerifyPayload } from './elg-er0-selfcheck.js';

/** Verify the candidate. */
function main(): void {
  const assertion = runStartAssertion();
  for (const check of assertion.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }

  const c0Identity = verifyC0HistoricalIdentity();
  for (const row of c0Identity.rows) {
    say(
      `${row.ok ? 'PASS' : 'FAIL'} ER0-V-C0 ${row.key} is unchanged :: ${row.path} carries ${row.observedSha256}`,
    );
  }
  if (!c0Identity.ok) {
    say(`BLOCKED_INPUT_DRIFT the C0 historical identity drifted: ${c0Identity.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }

  const r1Identity = verifyR1HistoricalIdentity();
  for (const row of r1Identity.rows) {
    say(
      `${row.ok ? 'PASS' : 'FAIL'} ER0-V-R1 ${row.key} is unchanged :: ${row.path} carries ${row.observedSha256}`,
    );
  }
  if (!r1Identity.ok) {
    say(`BLOCKED_INPUT_DRIFT the R1 historical identity drifted: ${r1Identity.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }

  const payloadFiles = buildEr0PayloadFiles();
  const selfChecks = selfVerifyPayload(payloadFiles);
  for (const check of selfChecks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }

  // ---- the two independent absolute roots --------------------------------------------------
  const tempRoot = makeOsTempRoot('elg-er0-verify-');
  let dualRootIdentical = false;
  let dualRootDetail = 'the dual root comparison did not run';
  try {
    const rootA = resolve(tempRoot, 'root-a');
    const rootB = resolve(tempRoot, 'root-b');
    const probe = probeHardlinkSupport(tempRoot);
    const builtA = buildWorkRoot(rootA, payloadFiles, { enforceSingleLink: probe.linkCountReliable });
    const builtB = buildWorkRoot(rootB, payloadFiles, { enforceSingleLink: probe.linkCountReliable });
    const comparison = compareWorkRoots(builtA, builtB);
    dualRootIdentical = comparison.identical;
    dualRootDetail = comparison.identical
      ? `the two independent roots produced ${comparison.fileCount} byte-identical payload files and the payload tree hash ${comparison.payloadTreeHash}`
      : `differing=[${comparison.differingFiles.join(',')}] onlyInRootA=[${comparison.onlyInRootA.join(',')}] onlyInRootB=[${comparison.onlyInRootB.join(',')}]`;
  } finally {
    removeOsTempRoot(tempRoot);
  }
  say(`${dualRootIdentical ? 'PASS' : 'FAIL'} ER0-V-14 the two independent roots produce identical payload bytes :: ${dualRootDetail}`);

  // ---- the published attempt, when it exists ------------------------------------------------
  const attemptRoot = resolve(ELG_ER0_RUNS_STAGE_ROOT, ELG_ER0_SCRIPT_ATTEMPT);
  let publishedVerified = true;
  if (existsSync(attemptRoot)) {
    const report = verifyPublishedAttempt({
      stageRoot: ELG_ER0_RUNS_STAGE_ROOT,
      // R1 was sealed with a tested reliable link count. Reusable verification is
      // observation-only: it must not create and remove probe files in the frozen run.
      expectation: verifyExpectation({ enforceSingleLink: true }),
    });
    for (const check of report.checks) {
      say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
    }
    publishedVerified = report.ok;
    say(`publishedAttempt ${report.publishedPath ?? 'none'}`);
    say(`publishedAttemptStatus ${report.status}`);
    say(`publishedPayloadTreeHash ${report.payloadTreeHash ?? 'none'}`);
  } else {
    say(
      `PASS ER0-V-15 no published attempt exists yet :: the attempt root ${attemptRoot} is absent; the acceptance order runs this verification before the publication`,
    );
  }

  const failures =
    assertion.checks.filter((check) => !check.ok).length +
    selfChecks.filter((check) => !check.ok).length +
    (dualRootIdentical ? 0 : 1) +
    (publishedVerified ? 0 : 1);
  say(`stage ${ELG_ER0_SCRIPT_STAGE_ID}`);
  say(`attempt ${ELG_ER0_SCRIPT_ATTEMPT}`);
  say(`payloadFiles ${payloadFiles.length}`);
  say(`failures ${failures}`);
  if (failures > 0) process.exitCode = 3;
}

main();
