/**
 * ELG-BTUX-E0 — the shared script helpers.
 *
 * The helpers are deterministic: the same accepted bytes always produce the same run id,
 * the same manifests and the same digests. Nothing here writes outside the scratch root and
 * nothing here reaches the network, a production database or a service.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import {
  ARC1_ROOT,
  ElgE0BuiltPackage,
  ElgE0Package,
  ElgE0PackageInputs,
  ElgFrozenSchema,
  ELG_E0_FILE_NAMES,
  ELG_E0_SCHEMA_DIR,
  buildElgE0Package,
  canonicalFileDigest,
  fileDigest,
  readAcceptedDataset,
  verifyAcceptedInputs,
  writeCanonicalJson,
} from '../../../src/research/equity-leader-grid-backtest/contract/index.js';

/** The attempt this candidate belongs to. */
export const ELG_ATTEMPT = 'R1' as const;

/** The backend root. */
export const ELG_BACKEND_ROOT = resolve(import.meta.dirname, '../../..');

/** The repository root. */
export const ELG_SCRIPT_REPO_ROOT = resolve(ELG_BACKEND_ROOT, '..');

/** The scratch root, relative to the backend root. */
export const ELG_SCRATCH_RELATIVE = 'data/research/equity-leader-grid-backtest/scratch';

/** The refusal of an input drift. */
export class ElgE0BlockedInputDrift extends Error {
  constructor(readonly drifted: readonly string[]) {
    super(`BLOCKED_INPUT_DRIFT: ${drifted.join(', ')}`);
    this.name = 'ElgE0BlockedInputDrift';
  }
}

/** The accepted facts, read fresh. */
export interface ElgAcceptedFacts extends ElgE0PackageInputs {
  readonly acceptedInputChecks: readonly { key: string; path: string; ok: boolean }[];
}

/** Read the accepted ARC-1 replay lock and the accepted dataset. */
export function readAcceptedFacts(repoRoot: string = ELG_SCRIPT_REPO_ROOT): ElgAcceptedFacts {
  const arc1Root = resolve(repoRoot, ARC1_ROOT);
  const replayLock = JSON.parse(readFileSync(resolve(arc1Root, 'REPLAY_LOCK.json'), 'utf8')) as {
    initialCapital: number;
    universeVersion: string;
    canonicalWindowCount: number;
    canonicalWindows: readonly { windowId: string; startDate: string; endDate: string; tradingDateCount: number }[];
    executionPolicyHash: string;
    sourceLockHash: string;
    evidenceDatasetHash: string;
    factUnitIdSetSha256: string;
    materializedCandidates: readonly { candidateId: string; configSha256: string }[];
  };
  const inheritedConfigs: Record<string, { configSha256: string }> = {};
  for (const candidate of replayLock.materializedCandidates) {
    inheritedConfigs[candidate.candidateId] = { configSha256: candidate.configSha256 };
  }
  const full = replayLock.canonicalWindows.find((window) => window.windowId === 'full');
  const accepted = verifyAcceptedInputs({ repoRoot });
  return {
    attempt: ELG_ATTEMPT,
    dataset: readAcceptedDataset({ repoRoot }),
    arc1: {
      inheritedConfigs,
      initialCapitalCny: replayLock.initialCapital,
      executionPolicyHash: replayLock.executionPolicyHash,
      replayLockHash: fileDigest(resolve(arc1Root, 'REPLAY_LOCK.json')),
      sourceLockHash: replayLock.sourceLockHash,
      evidenceDatasetHash: replayLock.evidenceDatasetHash,
      factUnitIdSetSha256: replayLock.factUnitIdSetSha256,
      universeVersion: replayLock.universeVersion,
      canonicalWindowCount: replayLock.canonicalWindowCount,
      acceptedWindow: {
        startDate: full?.startDate ?? '',
        endDate: full?.endDate ?? '',
        tradingDateCount: full?.tradingDateCount ?? 0,
      },
    },
    acceptedInputDigests: accepted.inputs.map((entry) => entry.expectedSha256),
    acceptedInputChecks: accepted.inputs.map((entry) => ({ key: entry.key, path: entry.path, ok: entry.ok })),
  };
}

/** The scratch root of one run. */
export function scratchRoot(runId: string, backendRoot: string = ELG_BACKEND_ROOT): string {
  return resolve(backendRoot, ELG_SCRATCH_RELATIVE, runId);
}

/**
 * The run id to work on: the argument, or the last run of the scratch root.
 *
 * The fallback is deterministic: the scratch root is scanned and the lexicographically
 * greatest run id wins. It never guesses a run that does not exist.
 */
export function resolveRunId(argument: string | undefined, backendRoot: string = ELG_BACKEND_ROOT): string | null {
  if (argument !== undefined && argument !== '') return argument;
  const scratch = resolve(backendRoot, ELG_SCRATCH_RELATIVE);
  if (!existsSync(scratch)) return null;
  const runs = readdirSync(scratch, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('elg-e0-'))
    .map((entry) => entry.name)
    .sort();
  return runs.length === 0 ? null : runs[runs.length - 1]!;
}

/** The built package and its facts. */
export interface ElgBuildResult {
  readonly built: ElgE0BuiltPackage;
  readonly facts: ElgAcceptedFacts;
}

/** Build the package, refusing an input drift. */
export function buildPackage(repoRoot: string = ELG_SCRIPT_REPO_ROOT): ElgBuildResult {
  const facts = readAcceptedFacts(repoRoot);
  const driftedInputs = facts.acceptedInputChecks.filter((entry) => !entry.ok);
  if (driftedInputs.length > 0) {
    throw new ElgE0BlockedInputDrift(driftedInputs.map((entry) => entry.key));
  }
  const driftedDataset = facts.dataset.identityChecks.filter((entry) => !entry.ok);
  if (driftedDataset.length > 0) {
    throw new ElgE0BlockedInputDrift(driftedDataset.map((entry) => entry.path));
  }
  if (!facts.dataset.exactSet.ok) {
    throw new ElgE0BlockedInputDrift([
      ...facts.dataset.exactSet.missing,
      ...facts.dataset.exactSet.extra,
      ...facts.dataset.exactSet.duplicates,
      ...facts.dataset.exactSet.nonRegular,
    ]);
  }
  const built = buildElgE0Package({
    attempt: facts.attempt,
    dataset: facts.dataset,
    arc1: facts.arc1,
    acceptedInputDigests: facts.acceptedInputDigests,
  });
  return { built, facts };
}

/** The files of a package, relative to the package root. */
export function packageFilePaths(built: ElgE0BuiltPackage): string[] {
  return [...built.contentFiles.map((entry) => entry.path), ELG_E0_FILE_NAMES.manifest].sort();
}

/** Write the package into one root and return the file digests. */
export function writePackage(root: string, built: ElgE0BuiltPackage): Record<string, string> {
  mkdirSync(root, { recursive: true });
  const digests: Record<string, string> = {};
  const values: Record<string, unknown> = {
    [ELG_E0_FILE_NAMES.arms]: built.arms,
    [ELG_E0_FILE_NAMES.coverage]: built.coverage,
    [ELG_E0_FILE_NAMES.denominators]: built.denominators,
    [ELG_E0_FILE_NAMES.execution]: built.execution,
    [ELG_E0_FILE_NAMES.provenance]: built.provenance,
  };
  for (const schema of built.schemas) {
    values[`${ELG_E0_SCHEMA_DIR}/${schema.fileName}`] = schema.schema;
  }
  for (const [relativePath, value] of Object.entries(values)) {
    digests[relativePath] = writeCanonicalJson(resolve(root, relativePath), value);
  }
  digests[ELG_E0_FILE_NAMES.manifest] = writeCanonicalJson(resolve(root, ELG_E0_FILE_NAMES.manifest), built.packageManifest);
  return digests;
}

/** Read the package back from one root. */
export function readPackage(root: string): ElgE0Package {
  const read = <T>(relativePath: string): T => JSON.parse(readFileSync(resolve(root, relativePath), 'utf8')) as T;
  const schemaDir = resolve(root, ELG_E0_SCHEMA_DIR);
  const schemas: ElgFrozenSchema[] = readdirSync(schemaDir)
    .filter((name) => name.endsWith('.schema.json'))
    .sort()
    .map((name) => ({
      schemaName: name.replace('.schema.json', ''),
      fileName: name,
      schema: read<Record<string, unknown>>(`${ELG_E0_SCHEMA_DIR}/${name}`),
    }));
  // Walk the complete root. A known-file-only map would make an undeclared extra file
  // invisible to the exact-set and dual-root checks.
  const fileDigests = digestMap(root, [ELG_E0_FILE_NAMES.verification]);
  return {
    arms: read(ELG_E0_FILE_NAMES.arms),
    denominators: read(ELG_E0_FILE_NAMES.denominators),
    coverage: read(ELG_E0_FILE_NAMES.coverage),
    execution: read(ELG_E0_FILE_NAMES.execution),
    provenance: read(ELG_E0_FILE_NAMES.provenance),
    schemas,
    packageManifest: read(ELG_E0_FILE_NAMES.manifest),
    fileDigests,
  };
}

/** The digest map of every file of one root, relative to that root. */
export function digestMap(root: string, exclude: readonly string[] = []): Record<string, string> {
  const digests: Record<string, string> = {};
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) {
        walk(absolute);
        continue;
      }
      const relativePath = relative(root, absolute).replace(/\\/gu, '/');
      if (exclude.includes(relativePath)) continue;
      digests[relativePath] = fileDigest(absolute);
    }
  };
  walk(root);
  return digests;
}

/** The digest of a value as it is written on disk. */
export { canonicalFileDigest };

/** Print a line to stdout. */
export function say(line: string): void {
  process.stdout.write(`${line}\n`);
}
