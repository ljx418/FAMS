/**
 * ELG-ER0 — the shared script helpers.
 *
 * The helpers are deterministic and they never reach the network, a production database
 * or a service. The scripts write to the repository ONLY where contract §5.1 and the R1
 * amendment allow it, and the ONLY script that writes under `runs/ELG-ER0` is the package
 * script.
 *
 * The R1 amendment §1 splits the checkpoint evidence:
 *
 *   - the reusable test and verify commands bind the IMMUTABLE receipts and check the
 *     checkpoint only SEMANTICALLY, so a legal checkpoint transition keeps them green;
 *   - the package command additionally validates the EXACT pre-start checkpoint digest,
 *     once, before it mutates anything.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import {
  ELG_ER0_ATTEMPT,
  ELG_ER0_BOUND_INPUTS,
  ELG_ER0_CAMPAIGN_PACKAGE,
  ELG_ER0_CHECKPOINT_PATH,
  ELG_ER0_C0_HISTORICAL_IDENTITY,
  ELG_ER0_PACKAGE_BASELINE,
  ElgEr0BlockedInputDrift,
  ElgEr0BoundInputResult,
  ElgEr0CheckpointCheck,
  ElgEr0PackageBaselineResult,
  buildPayloadFiles,
  boundInputHashMap,
  canonicalDigest,
  verifyBoundInputs,
  verifyCheckpointLifecycle,
  verifyPackageBaseline,
  verifyRejectedE0Manifest,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/contract/index.js';
import type {
  ElgEr0PayloadFile,
  ElgEr0RejectedE0ManifestResult,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/contract/index.js';
import type { ElgEr0VerifyExpectation } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import { ELG_ER0_RELIABLE_HARDLINK_DETAIL } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';

/** The attempt this candidate belongs to. */
export const ELG_ER0_SCRIPT_ATTEMPT = ELG_ER0_ATTEMPT;

/** The stage of this candidate. */
export const ELG_ER0_SCRIPT_STAGE_ID = 'ELG-ER0';

/** The backend root. */
export const ELG_ER0_BACKEND_ROOT = resolve(import.meta.dirname, '../../../..');

/** The repository root. */
export const ELG_ER0_SCRIPT_REPO_ROOT = resolve(ELG_ER0_BACKEND_ROOT, '..');

/** The data root of the ELG research programme. */
export const ELG_ER0_DATA_ROOT = resolve(
  ELG_ER0_BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest',
);

/** The disposable work container. */
export const ELG_ER0_WORK_CONTAINER = resolve(ELG_ER0_DATA_ROOT, 'work');

/** The append-only published runs container. */
export const ELG_ER0_RUNS_CONTAINER = resolve(ELG_ER0_DATA_ROOT, 'runs');

/** The Stage root of the published runs. */
export const ELG_ER0_RUNS_STAGE_ROOT = resolve(ELG_ER0_RUNS_CONTAINER, ELG_ER0_SCRIPT_STAGE_ID);

/** The attempt root of the published runs. */
export const ELG_ER0_RUNS_ATTEMPT_ROOT = resolve(ELG_ER0_RUNS_STAGE_ROOT, ELG_ER0_SCRIPT_ATTEMPT);

/** The implementation owner of this attempt. */
export const ELG_ER0_IMPLEMENTATION_OWNER = 'Codex';

/** The result of the start assertion. */
export interface ElgEr0StartAssertion {
  readonly ok: boolean;
  readonly drifted: readonly string[];
  readonly boundInputs: ElgEr0BoundInputResult;
  readonly rejectedE0Manifest: ElgEr0RejectedE0ManifestResult;
  readonly packageBaseline: ElgEr0PackageBaselineResult;
  readonly checkpoint: ElgEr0CheckpointCheck;
  readonly checks: readonly { checkId: string; name: string; ok: boolean; detail: string }[];
}

/**
 * The start assertion.
 *
 * It verifies every §1 bound input, every exact path and per-file hash of the rejected-E0
 * read-only manifest, the rejected-E0 EXACT PATH SET, the package baseline and the
 * semantic binding of the mutable lifecycle checkpoint. A mismatch is an input drift and
 * stops the Stage before anything is written.
 */
export function runStartAssertion(options: { repoRoot?: string } = {}): ElgEr0StartAssertion {
  const repoRoot = options.repoRoot ?? ELG_ER0_SCRIPT_REPO_ROOT;
  const boundInputs = verifyBoundInputs({ repoRoot });
  const rejectedE0Manifest = verifyRejectedE0Manifest({ repoRoot });
  const packageBaseline = verifyPackageBaseline({ repoRoot });
  const checkpoint = verifyCheckpointLifecycle({ repoRoot });

  const checks: { checkId: string; name: string; ok: boolean; detail: string }[] = [
    {
      checkId: 'ER0-SA-01',
      name: 'every bound input matches its pinned digest',
      ok: boundInputs.ok,
      detail: boundInputs.ok
        ? `all ${boundInputs.inputs.length} bound inputs match`
        : `the drifted inputs are ${boundInputs.drifted.join(', ')}`,
    },
    {
      checkId: 'ER0-SA-02',
      name: 'the rejected-E0 read-only manifest matches its pinned digest',
      ok: rejectedE0Manifest.manifestOk,
      detail: rejectedE0Manifest.manifestOk
        ? `the manifest ${rejectedE0Manifest.manifestPath} matches`
        : `the manifest digest is ${rejectedE0Manifest.manifestObservedSha256}`,
    },
    {
      checkId: 'ER0-SA-03',
      name: 'every rejected-E0 manifest entry matches its per-file digest',
      ok: rejectedE0Manifest.entries.every((entry) => entry.ok),
      detail: rejectedE0Manifest.entries.every((entry) => entry.ok)
        ? `all ${rejectedE0Manifest.entries.length} rejected-E0 files match`
        : `the drifted files are ${rejectedE0Manifest.drifted.join(', ')}`,
    },
    {
      checkId: 'ER0-SA-04',
      name: 'the enumerated rejected-E0 path set equals the manifest path set',
      ok: rejectedE0Manifest.pathSetOk,
      detail: rejectedE0Manifest.pathSetOk
        ? `the enumeration observed ${rejectedE0Manifest.observedPathSet.length} files and the manifest declares ${rejectedE0Manifest.expectedPathSet.length}`
        : `extra=[${rejectedE0Manifest.extraPaths.join(',')}] missing=[${rejectedE0Manifest.missingPaths.join(',')}]`,
    },
    {
      checkId: 'ER0-SA-05',
      name: 'the package baseline is preserved',
      ok: packageBaseline.ok,
      detail: packageBaseline.ok
        ? `the package still hashes to ${packageBaseline.baselineFileSha256}`
        : `the package drifted: ${packageBaseline.drifted.join(', ')}`,
    },
    {
      checkId: 'ER0-SA-06',
      name: 'the lifecycle checkpoint binds the immutable activation receipt',
      ok: checkpoint.ok,
      detail: checkpoint.ok
        ? `the checkpoint state is ${String(checkpoint.state)} and it binds the activation receipt by ${String(checkpoint.boundReceiptSha256)}`
        : `the checkpoint drifted: ${checkpoint.drifted.join(', ')}`,
    },
  ];

  const drifted = [
    ...boundInputs.drifted,
    ...rejectedE0Manifest.drifted,
    ...packageBaseline.drifted,
    ...checkpoint.drifted,
  ];
  return {
    ok: drifted.length === 0 && checks.every((check) => check.ok),
    drifted,
    boundInputs,
    rejectedE0Manifest,
    packageBaseline,
    checkpoint,
    checks,
  };
}

/**
 * The pre-mutation checkpoint check of the package command.
 *
 * ONLY the package command compares the checkpoint BYTES, and only once, before it
 * mutates the repository. The reusable commands never call it.
 */
export function assertPrestartCheckpoint(
  assertion: ElgEr0StartAssertion,
): { ok: boolean; detail: string } {
  const checkpoint = assertion.checkpoint;
  if (!checkpoint.exactDigestOk) {
    return {
      ok: false,
      detail:
        `the checkpoint digest is ${checkpoint.observedSha256} and the frozen pre-start digest is different; the package command validates the exact pre-start checkpoint once, before it mutates anything`,
    };
  }
  return {
    ok: true,
    detail: `the checkpoint still carries the exact pre-start digest ${checkpoint.observedSha256}`,
  };
}

/** Throw when the start assertion fails. */
export function assertStartAssertion(assertion: ElgEr0StartAssertion): void {
  if (!assertion.ok) {
    throw new ElgEr0BlockedInputDrift(assertion.drifted);
  }
}

/** The map of the bound input digests that the seal carries. */
export function sealBoundInputHashMap(): Readonly<Record<string, string>> {
  return boundInputHashMap();
}

/** The immutable expectation the verifier validates an attempt against. */
export function verifyExpectation(options: {
  enforceSingleLink: boolean;
  hardlinkLimitation?: string;
}): ElgEr0VerifyExpectation {
  return {
    stageId: ELG_ER0_SCRIPT_STAGE_ID,
    attempt: ELG_ER0_SCRIPT_ATTEMPT,
    implementationOwner: ELG_ER0_IMPLEMENTATION_OWNER,
    boundInputHashes: boundInputHashMap(),
    packageBaselineSha256: ELG_ER0_PACKAGE_BASELINE.sha256,
    enforceSingleLink: options.enforceSingleLink,
    hardlinkLimitation:
      options.hardlinkLimitation ??
      (options.enforceSingleLink
        ? ELG_ER0_RELIABLE_HARDLINK_DETAIL
        : 'the mount does not report a reliable link count'),
  };
}

/** The payload files of the candidate. */
export function buildEr0PayloadFiles(): ElgEr0PayloadFile[] {
  return buildPayloadFiles();
}

/** The canonical digest of the payload file list. */
export function payloadListDigest(files: readonly ElgEr0PayloadFile[]): string {
  return canonicalDigest(files.map((file) => file.relativePath));
}

/** Create a disposable OS temporary root and return its absolute path. */
export function makeOsTempRoot(prefix: string): string {
  return mkdtempSync(resolve(tmpdir(), prefix));
}

/** Remove a disposable OS temporary root. The tools never delete a repository artefact. */
export function removeOsTempRoot(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

/** Print a line to stdout. */
export function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The immutable identities the scripts report. */
export const ELG_ER0_REPORTED_IDENTITIES = Object.freeze({
  boundInputs: ELG_ER0_BOUND_INPUTS,
  campaignPackage: ELG_ER0_CAMPAIGN_PACKAGE,
  c0HistoricalIdentity: ELG_ER0_C0_HISTORICAL_IDENTITY,
  checkpointPath: ELG_ER0_CHECKPOINT_PATH,
  packageBaseline: ELG_ER0_PACKAGE_BASELINE,
});
