/**
 * ELG-ER0 — the publication command.
 *
 * This is the ONLY script of the Stage that writes under the repository `work/ELG-ER0` or
 * `runs/ELG-ER0`. Its first repository mutation is the creation of the two allowed
 * container directories; then it EXCLUSIVELY reserves `runs/ELG-ER0/CODEX_FIX`, writes the
 * reservation, builds the payload in a disposable work root, compares two independent
 * roots and publishes the sealed payload with an atomic same-device rename.
 *
 * The R1 amendment §1 gives this command ONE more duty that the reusable test and verify
 * commands do not have: it validates the EXACT pre-start checkpoint digest, once, before
 * it mutates anything.
 *
 * The command never deletes a repository artefact, never reuses an attempt and never
 * claims a durability it did not obtain.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ElgEr0AttemptAlreadyReservedError,
  ElgEr0FilesystemDurabilityError,
  buildWorkRoot,
  compareWorkRoots,
  payloadEntriesOf,
  payloadTreeHash,
  probeHardlinkSupport,
  publishAttempt,
  reserveAttempt,
  verifyPublishedAttempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import {
  ELG_ER0_PACKAGE_BASELINE,
  verifyC0HistoricalIdentity,
  verifyR1HistoricalIdentity,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/contract/index.js';
import {
  ELG_ER0_IMPLEMENTATION_OWNER,
  ELG_ER0_RUNS_CONTAINER,
  ELG_ER0_RUNS_STAGE_ROOT,
  ELG_ER0_SCRIPT_ATTEMPT,
  ELG_ER0_SCRIPT_STAGE_ID,
  ELG_ER0_WORK_CONTAINER,
  assertPrestartCheckpoint,
  buildEr0PayloadFiles,
  runStartAssertion,
  say,
  sealBoundInputHashMap,
  verifyExpectation,
} from './elg-er0-common.js';
import { selfVerifyPayload } from './elg-er0-selfcheck.js';

/** Publish the workflow-owned final candidate after the consumed R1. */
function main(): void {
  // ---- the start assertion, BEFORE any repository mutation --------------------------------
  const assertion = runStartAssertion();
  for (const check of assertion.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }

  // ---- the EXACT pre-start checkpoint, validated once, before the mutation ----------------
  const prestart = assertPrestartCheckpoint(assertion);
  say(`${prestart.ok ? 'PASS' : 'FAIL'} ER0-SA-07 the checkpoint carries the exact pre-start digest :: ${prestart.detail}`);
  if (!prestart.ok) {
    say('BLOCKED_INPUT_DRIFT the pre-start checkpoint identity moved');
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
  if (selfChecks.some((check) => !check.ok)) {
    say('FAILED the frozen payload did not pass its own self-verification; nothing was published');
    process.exitCode = 3;
    return;
  }

  // ---- the two allowed container directories ------------------------------------------------
  for (const container of [ELG_ER0_WORK_CONTAINER, ELG_ER0_RUNS_CONTAINER]) {
    if (!existsSync(container)) {
      mkdirSync(container, { recursive: true });
      say(`created ${container}`);
    }
  }

  // ---- the exclusive reservation -------------------------------------------------------------
  let reservation;
  try {
    reservation = reserveAttempt({
      runsRoot: ELG_ER0_RUNS_CONTAINER,
      stageId: ELG_ER0_SCRIPT_STAGE_ID,
      attempt: ELG_ER0_SCRIPT_ATTEMPT,
      implementationOwner: ELG_ER0_IMPLEMENTATION_OWNER,
      reservedAt: new Date().toISOString(),
    });
  } catch (error) {
    if (error instanceof ElgEr0AttemptAlreadyReservedError) {
      say(`BLOCKED_ATTEMPT_ALREADY_RESERVED ${error.attemptRoot}`);
      say('a different content hash never publishes a second attempt; the existing attempt is left exactly where it is');
      process.exitCode = 4;
      return;
    }
    throw error;
  }
  say(`reserved ${reservation.attemptRoot}`);

  // ---- the disposable work root and the two independent roots ---------------------------------
  const inMemoryEntries = payloadEntriesOf(payloadFiles);
  const treeHash = payloadTreeHash(inMemoryEntries);
  const nonce = treeHash.slice(0, 16);
  const workRoot = resolve(ELG_ER0_WORK_CONTAINER, ELG_ER0_SCRIPT_STAGE_ID, nonce);
  const rootA = resolve(workRoot, 'root-a');
  const rootB = resolve(workRoot, 'root-b');
  mkdirSync(workRoot, { recursive: true });

  const probe = probeHardlinkSupport(workRoot);
  const builtA = buildWorkRoot(rootA, payloadFiles, { enforceSingleLink: probe.linkCountReliable });
  const builtB = buildWorkRoot(rootB, payloadFiles, { enforceSingleLink: probe.linkCountReliable });
  const comparison = compareWorkRoots(builtA, builtB);
  say(`${comparison.identical ? 'PASS' : 'FAIL'} ER0-P-01 the two independent roots produce identical payload bytes :: rootA=${rootA} rootB=${rootB} files=${comparison.fileCount}`);
  if (!comparison.identical) {
    say('FAILED the two independent roots differ; nothing was published');
    process.exitCode = 3;
    return;
  }
  const observedTreeHash = payloadTreeHash(builtA.entries);
  const treeHashOk = observedTreeHash === treeHash;
  say(
    `${treeHashOk ? 'PASS' : 'FAIL'} ER0-P-02 the built payload tree hash equals the computed payload tree hash :: computed=${treeHash} built=${observedTreeHash}`,
  );
  if (!treeHashOk) {
    say('FAILED the built payload differs from the computed payload; nothing was published');
    process.exitCode = 3;
    return;
  }
  say(`hardlinkProbe ${probe.linkSupported ? 'link_supported' : 'link_unsupported'} ${probe.detail}`);

  // ---- the publication ---------------------------------------------------------------------------
  let published;
  try {
    published = publishAttempt({
      runsRoot: ELG_ER0_RUNS_CONTAINER,
      stageId: ELG_ER0_SCRIPT_STAGE_ID,
      attempt: ELG_ER0_SCRIPT_ATTEMPT,
      implementationOwner: ELG_ER0_IMPLEMENTATION_OWNER,
      workRootBuild: builtA,
      payloadFiles,
      boundInputHashes: sealBoundInputHashMap(),
      packageBaselineSha256: ELG_ER0_PACKAGE_BASELINE.sha256,
      nonce,
      reservedAt: reservation.reservation.reservedAt,
      hardlinkProbe: probe,
    });
  } catch (error) {
    if (error instanceof ElgEr0FilesystemDurabilityError) {
      say(`BLOCKED_FILESYSTEM_DURABILITY ${error.operation} ${error.path} :: ${error.detail}`);
      say(`reservation ${reservation.attemptRoot} is kept; the attempt is never reused`);
      process.exitCode = 5;
      return;
    }
    throw error;
  }

  say(`status ${published.status}`);
  say(`attemptRoot ${published.attemptRoot}`);
  say(`publishedPath ${published.publishedPath ?? 'none'}`);
  say(`payloadTreeHash ${published.payloadTreeHash}`);
  say(`sha256SumsSha256 ${published.sha256SumsSha256}`);
  say(`sealSha256 ${published.sealSha256}`);
  say(`payloadFileCount ${published.entries.length}`);
  say(`identityRowCount ${published.identityRows.length}`);
  say(`partialMarker ${published.partialMarkerPath ?? 'none'}`);

  if (published.status !== 'PUBLISHED') {
    say('BLOCKED_FILESYSTEM_DURABILITY the payload could not be sealed; the partial evidence is kept and the attempt is never reused');
    process.exitCode = 5;
    return;
  }

  // ---- the verification of the published attempt -------------------------------------------------
  const report = verifyPublishedAttempt({
    stageRoot: ELG_ER0_RUNS_STAGE_ROOT,
    expectation: verifyExpectation({
      enforceSingleLink: probe.linkCountReliable,
      hardlinkLimitation: probe.detail,
    }),
  });
  for (const check of report.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  say(`publishedStatus ${report.status}`);
  say(`publishedOk ${report.ok}`);
  if (!report.ok) {
    say(`failed ${report.failedCheckIds.join(',')}`);
    process.exitCode = 3;
  }
}

main();
