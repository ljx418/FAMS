/**
 * ELG-RESEARCH-RUNNER — the frozen snapshot of the inputs and of the sources.
 *
 * The runner NEVER runs the mutable working tree. It builds a physical snapshot of the
 * thirteen sealed fixtures and of the complete transitive source closure that it actually
 * executes, it verifies every byte of both against a manifest and it executes the economic
 * modules FROM THE SNAPSHOT.
 *
 * The snapshot refuses: a path that escapes its root, a symlink, a hard link alias, an
 * undeclared file, a hash drift and a source file that is not part of the frozen baseline.
 */

import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

import { e3CanonicalBytes } from '../shared-v3/canonical.js';
import { parseSha256SumsStrict } from '../publication/hash.js';
import { v3ScanImportForms } from '../verifier-v3/source-guard.js';

/** The stage identifier of the runner. */
export const RUNNER_STAGE_ID = 'ELG-RESEARCH-RUNNER';

/** The attempt identifier of the runner. */
export const RUNNER_ATTEMPT = 'C0';

/** The backend-relative root of the sealed E3 CODEX_FIX package. */
export const RUNNER_INPUT_PACKAGE_RELATIVE =
  'data/research/equity-leader-grid-backtest/runs/ELG-E3-ATOMIC-FILL-KERNEL/CODEX_FIX/' +
  '5f2e7e40e04738c2ab5ba2b03bf04aa65e595566f232385b15d6ac1831798ad8';

/** The tree hash of the sealed package: the last segment of its directory name. */
export const RUNNER_INPUT_TREE_HASH =
  '5f2e7e40e04738c2ab5ba2b03bf04aa65e595566f232385b15d6ac1831798ad8';

/** The physical digest of the SHA256SUMS file of the sealed package. */
export const RUNNER_INPUT_SUMS_SHA256 =
  'e6fc75a151dc0cece7153216dc06ad9d1a95197a16a70a5dc99ee3fbe8548ea9';

/** The physical digest of the seal file of the sealed package. */
export const RUNNER_INPUT_SEAL_SHA256 =
  'a227edef5c7a6ca5fecafb0e2534141a3ad6f793f5c21f38fff63973ab0f532f';

/** The thirteen fixture stems of the sealed package. */
export const RUNNER_FIXTURE_STEMS: readonly string[] = Object.freeze([
  'active-risk',
  'cash-competition',
  'company-actions',
  'execution-blocks',
  'grid-d3-fill',
  'grid-d4-fill',
  'malformed-facts',
  'parity-c4-base-off',
  'parity-r15-base-off',
  'partial-fill',
  'positive-proposal-allocation-failure',
  'profit-stops',
  'r15-gradual-rebuild',
]);

/** The two frozen contract artifacts of the sealed package that the runner reads. */
export const RUNNER_CONTRACT_ARTIFACT_RELATIVES: readonly string[] = Object.freeze([
  'contract/resolution-matrix.json',
  'reports/falsification-matrix.json',
]);

/** The repo-relative path of the frozen source baseline of contract 107. */
export const RUNNER_BASELINE_RELATIVE =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/108_PHASE_2_2_SOURCE_BASELINE.json';

/** The physical digest of the frozen source baseline. */
export const RUNNER_BASELINE_SHA256 =
  'b1d2d64a070303aad7504fc2a98d9d96d1e57eaefce88059418a07b30ce07607';

/** The eight files that the runner itself creates. They are its own entry points. */
export const RUNNER_OWN_SOURCES: readonly string[] = Object.freeze([
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/authority.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/snapshot.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/runner.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/verification.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/publication.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/research-runner/index.ts',
  'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-runner-tests.ts',
  'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-runner-gate.ts',
]);

/**
 * The economic modules that the runner executes FROM THE SNAPSHOT.
 *
 * They are loaded with a dynamic import, because the executed copy must be the verified
 * snapshot copy and never the mutable working tree. Their transitive closure joins the
 * static closure of the runner itself.
 */
export const RUNNER_DYNAMIC_SOURCES: readonly string[] = Object.freeze([
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/runner.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/resolution.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/replay.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/schemas.ts',
]);

/**
 * The closure files that the runner may NEVER reach.
 *
 * The old verifier barrel mixes the publication module, so the runner composes the leaf
 * modules instead of importing the barrel. The old E3 scripts are the scripts of a closed
 * stage and may never become a dependency of the runner.
 */
export const RUNNER_PROHIBITED_CLOSURE_FILES: readonly string[] = Object.freeze([
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/index.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/publication.ts',
]);

/** The runner's own script prefix: no other script may enter the closure. */
export const RUNNER_SCRIPT_PREFIX =
  'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/';

/** One row of a manifest. */
export interface RunnerManifestRow {
  readonly relativePath: string;
  readonly sha256: string;
}

/** The rejection of an input that is not trusted. */
export class RunnerSnapshotError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`SNAPSHOT_REJECTED ${rule}: ${detail}`);
    this.name = 'RunnerSnapshotError';
  }
}

/** The roots of the repository. */
export interface RunnerRoots {
  readonly repoRoot: string;
  readonly backendRoot: string;
  readonly dataRoot: string;
  readonly runsRoot: string;
  readonly workRoot: string;
  readonly stageWorkRoot: string;
  readonly attemptWorkRoot: string;
  readonly rehearsalRoot: string;
  readonly formalRoot: string;
}

/** The resolved roots of the repository. */
export function runnerResolveRoots(repoRoot: string): RunnerRoots {
  const resolvedRepo = resolve(repoRoot);
  const backendRoot = resolve(resolvedRepo, 'backend');
  const dataRoot = resolve(backendRoot, 'data/research/equity-leader-grid-backtest');
  const runsRoot = resolve(dataRoot, 'runs');
  const workRoot = resolve(dataRoot, 'work');
  const stageWorkRoot = resolve(workRoot, RUNNER_STAGE_ID);
  const attemptWorkRoot = resolve(stageWorkRoot, RUNNER_ATTEMPT);
  return Object.freeze({
    repoRoot: resolvedRepo,
    backendRoot,
    dataRoot,
    runsRoot,
    workRoot,
    stageWorkRoot,
    attemptWorkRoot,
    rehearsalRoot: resolve(stageWorkRoot, 'rehearsal/contextual-staging/ELG-RESEARCH-RUNNER/C0'),
    formalRoot: resolve(runsRoot, RUNNER_STAGE_ID, RUNNER_ATTEMPT),
  });
}

/** The physical digest of one file. */
export function runnerFileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The physical digest of one byte buffer. */
export function runnerBytesDigest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Assert that one path is a regular file with exactly one link.
 *
 * A symlink and a hard link alias are refused: the content identity of an input must never
 * depend on a second name of the same inode.
 */
export function runnerAssertRegularSingleLink(path: string, rule: string): void {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    throw new RunnerSnapshotError(rule, `the path ${path} is a symbolic link`);
  }
  if (!stat.isFile()) {
    throw new RunnerSnapshotError(rule, `the path ${path} is not a regular file`);
  }
  if (stat.nlink !== 1) {
    throw new RunnerSnapshotError(rule, `the path ${path} carries ${stat.nlink} links`);
  }
}

/**
 * Assert that a path lies under a root and that no ancestor is a symbolic link.
 */
export function runnerAssertUnder(root: string, path: string, rule: string): string {
  const resolvedRoot = resolve(root);
  const resolvedPath = resolve(path);
  if (resolvedPath !== resolvedRoot && !resolvedPath.startsWith(`${resolvedRoot}${sep}`)) {
    throw new RunnerSnapshotError(rule, `the path ${resolvedPath} lies outside ${resolvedRoot}`);
  }
  let ancestor = resolve(resolvedPath, '..');
  while (ancestor.length >= resolvedRoot.length) {
    if (existsSync(ancestor) && lstatSync(ancestor).isSymbolicLink()) {
      throw new RunnerSnapshotError(rule, `the ancestor ${ancestor} is a symbolic link`);
    }
    if (ancestor === resolvedRoot) break;
    ancestor = resolve(ancestor, '..');
  }
  return resolvedPath;
}

/** The frozen source baseline of contract 107. */
export interface RunnerBaseline {
  readonly sha256: string;
  readonly files: readonly RunnerManifestRow[];
}

/**
 * Read the frozen source baseline and prove that the working tree still matches it.
 *
 * The baseline fixes the file identity of every frozen module. A drift of one byte is a
 * refusal: the runner may only extend the baseline with its own eight files.
 */
export function runnerLoadBaseline(repoRoot: string): RunnerBaseline {
  const path = resolve(repoRoot, RUNNER_BASELINE_RELATIVE);
  const digest = runnerFileDigest(path);
  if (digest !== RUNNER_BASELINE_SHA256) {
    throw new RunnerSnapshotError(
      'baseline-drift',
      `the baseline carries ${digest} instead of ${RUNNER_BASELINE_SHA256}`,
    );
  }
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
    schemaVersion?: unknown;
    files?: unknown;
  };
  if (parsed.schemaVersion !== 'elg.runner.baseline.v1' || !Array.isArray(parsed.files)) {
    throw new RunnerSnapshotError('baseline-schema', 'the baseline carries an unknown schema');
  }
  const rows: RunnerManifestRow[] = [];
  for (const raw of parsed.files as { path?: unknown; sha256?: unknown }[]) {
    if (typeof raw.path !== 'string' || typeof raw.sha256 !== 'string') {
      throw new RunnerSnapshotError('baseline-schema', 'a baseline row carries an unknown shape');
    }
    rows.push({ relativePath: raw.path, sha256: raw.sha256 });
  }
  const sorted = [...rows].sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index]?.relativePath === sorted[index - 1]?.relativePath) {
      throw new RunnerSnapshotError(
        'baseline-schema',
        `the baseline carries the duplicate path ${sorted[index]?.relativePath}`,
      );
    }
  }
  return Object.freeze({ sha256: digest, files: Object.freeze(sorted) });
}

/** The outcome of one closure enumeration. */
export interface RunnerClosure {
  readonly files: readonly string[];
  readonly builtins: readonly string[];
  readonly violations: readonly string[];
}

/** Resolve a relative import specifier to an existing file. */
function resolveImportTarget(fromAbsolute: string, specifier: string): string | null {
  const base = resolve(dirname(fromAbsolute), specifier);
  const candidates = [base];
  if (base.endsWith('.js')) candidates.push(`${base.slice(0, -3)}.ts`);
  candidates.push(`${base}.ts`, `${base}.js`);
  candidates.push(resolve(base, 'index.ts'), resolve(base, 'index.js'));
  for (const candidate of candidates) {
    if (existsSync(candidate) && lstatSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** The outcome of the import scan of one file. */
export interface RunnerImportScan {
  readonly file: string;
  readonly targets: readonly string[];
  readonly builtins: readonly string[];
  readonly violations: readonly string[];
}

/**
 * Scan the import edges of ONE file.
 *
 * A dangling edge, a bare specifier and an edge that leaves the backend are violations.
 * The scanner is the mechanical enforcement of the closure rule.
 */
export function runnerScanFileImports(repoRoot: string, absolute: string): RunnerImportScan {
  const relativePath = relative(repoRoot, absolute).replace(/\\/gu, '/');
  const violations: string[] = [];
  const targets: string[] = [];
  const builtins: string[] = [];
  if (!existsSync(absolute)) {
    return {
      file: relativePath,
      targets,
      builtins,
      violations: [`the closure file ${relativePath} does not exist`],
    };
  }
  const source = readFileSync(absolute, 'utf8');
  for (const scanned of v3ScanImportForms(source)) {
    if (scanned.specifier.startsWith('node:')) {
      builtins.push(scanned.specifier);
      continue;
    }
    if (!scanned.specifier.startsWith('.')) {
      violations.push(
        `the closure file ${relativePath} imports the bare specifier ${scanned.specifier}`,
      );
      continue;
    }
    const target = resolveImportTarget(absolute, scanned.specifier);
    if (target === null) {
      violations.push(
        `the closure file ${relativePath} imports ${scanned.specifier}, which resolves to nothing`,
      );
      continue;
    }
    const targetRelative = relative(repoRoot, target).replace(/\\/gu, '/');
    if (!targetRelative.startsWith('backend/')) {
      violations.push(
        `the closure file ${relativePath} reaches ${targetRelative}, which lies outside the backend`,
      );
      continue;
    }
    if (targetRelative.startsWith(RUNNER_SCRIPT_PREFIX)) {
      violations.push(
        `the closure file ${relativePath} reaches the script ${targetRelative} of another entry point`,
      );
      continue;
    }
    targets.push(targetRelative);
  }
  return { file: relativePath, targets, builtins, violations };
}

/**
 * Enumerate the complete transitive source closure that the runner executes.
 *
 * The enumeration follows every import edge of every form and it joins the dynamic
 * targets of the runner, because the dynamic imports are executed from the snapshot and
 * they are part of the closure exactly like the static ones.
 */
export function runnerEnumerateClosure(repoRoot: string): RunnerClosure {
  const violations: string[] = [];
  const builtins = new Set<string>();
  const visited = new Set<string>();
  const pending: string[] = [];

  const push = (relativePath: string): void => {
    if (!visited.has(relativePath)) pending.push(relativePath);
  };
  for (const own of RUNNER_OWN_SOURCES) push(own);
  for (const dynamic of RUNNER_DYNAMIC_SOURCES) push(dynamic);

  while (pending.length > 0) {
    const relativePath = pending.shift() as string;
    if (visited.has(relativePath)) continue;
    visited.add(relativePath);
    const absolute = resolve(repoRoot, relativePath);
    const scan = runnerScanFileImports(repoRoot, absolute);
    violations.push(...scan.violations);
    for (const builtin of scan.builtins) builtins.add(builtin);
    for (const target of scan.targets) push(target);
  }

  const files = [...visited].sort();
  for (const file of files) {
    if (RUNNER_PROHIBITED_CLOSURE_FILES.includes(file)) {
      violations.push(`the closure reaches the prohibited module ${file}`);
    }
    if (file.startsWith(RUNNER_SCRIPT_PREFIX) && !RUNNER_OWN_SOURCES.includes(file)) {
      violations.push(`the closure reaches the foreign script ${file}`);
    }
  }
  return Object.freeze({
    files: Object.freeze(files),
    builtins: Object.freeze([...builtins].sort()),
    violations: Object.freeze(violations),
  });
}

/** One verified input file of the sealed package. */
export interface RunnerInputFile {
  readonly relativePath: string;
  readonly sha256: string;
  readonly byteLength: number;
}

/** The verified contents of the sealed input package. */
export interface RunnerInputPackage {
  readonly root: string;
  readonly treeHash: string;
  readonly sumsSha256: string;
  readonly sealSha256: string;
  readonly fixtures: readonly RunnerInputFile[];
  readonly contractArtifacts: readonly RunnerInputFile[];
}

/**
 * Verify the sealed E3 CODEX_FIX package and extract the thirteen fixtures.
 *
 * The package identity is fixed by contract 107: the tree hash is the last segment of the
 * directory name, the SHA256SUMS digest and the seal digest are frozen. Every fixture is
 * verified against the sums file, file by file, and the fixtures directory may not carry an
 * undeclared file.
 */
export function runnerVerifyInputPackage(
  backendRoot: string,
  packageRoot?: string,
): RunnerInputPackage {
  const root = resolve(packageRoot ?? resolve(backendRoot, RUNNER_INPUT_PACKAGE_RELATIVE));
  if (!existsSync(root)) {
    throw new RunnerSnapshotError('input-missing', `the sealed package ${root} is missing`);
  }
  if (resolve(root).split(sep).pop() !== RUNNER_INPUT_TREE_HASH) {
    throw new RunnerSnapshotError('input-identity', 'the sealed package carries another tree hash');
  }
  const sumsPath = resolve(root, 'SHA256SUMS');
  const sealPath = resolve(root, 'candidate-seal.json');
  runnerAssertRegularSingleLink(sumsPath, 'input-identity');
  runnerAssertRegularSingleLink(sealPath, 'input-identity');
  const sumsSha256 = runnerFileDigest(sumsPath);
  const sealSha256 = runnerFileDigest(sealPath);
  if (sumsSha256 !== RUNNER_INPUT_SUMS_SHA256) {
    throw new RunnerSnapshotError(
      'input-identity',
      `the sums file carries ${sumsSha256} instead of ${RUNNER_INPUT_SUMS_SHA256}`,
    );
  }
  if (sealSha256 !== RUNNER_INPUT_SEAL_SHA256) {
    throw new RunnerSnapshotError(
      'input-identity',
      `the seal carries ${sealSha256} instead of ${RUNNER_INPUT_SEAL_SHA256}`,
    );
  }
  const parsed = parseSha256SumsStrict(readFileSync(sumsPath, 'utf8'));
  if (!parsed.ok) {
    throw new RunnerSnapshotError(
      'input-identity',
      `the sums file is refused: ${parsed.failures.slice(0, 3).join('; ')}`,
    );
  }
  const declared = new Map(parsed.entries.map((entry) => [entry.relativePath, entry.fileSha256]));

  const fixtureDirectory = resolve(root, 'fixtures');
  const observed = readdirSync(fixtureDirectory).sort();
  for (const name of observed) {
    const relativePath = `fixtures/${name}`;
    if (!declared.has(relativePath)) {
      throw new RunnerSnapshotError(
        'input-undeclared',
        `the fixtures directory carries the undeclared file ${relativePath}`,
      );
    }
  }
  const fixtures: RunnerInputFile[] = [];
  for (const stem of RUNNER_FIXTURE_STEMS) {
    const relativePath = `fixtures/${stem}.json`;
    const absolute = resolve(fixtureDirectory, `${stem}.json`);
    if (!existsSync(absolute)) {
      throw new RunnerSnapshotError('input-missing', `the fixture ${relativePath} is missing`);
    }
    runnerAssertRegularSingleLink(absolute, 'input-alias');
    const digest = runnerFileDigest(absolute);
    if (declared.get(relativePath) !== digest) {
      throw new RunnerSnapshotError(
        'input-drift',
        `the fixture ${relativePath} carries ${digest} instead of ${String(declared.get(relativePath))}`,
      );
    }
    fixtures.push({
      relativePath,
      sha256: digest,
      byteLength: readFileSync(absolute).byteLength,
    });
  }
  const contractArtifacts: RunnerInputFile[] = [];
  for (const relativePath of RUNNER_CONTRACT_ARTIFACT_RELATIVES) {
    const absolute = resolve(root, relativePath);
    if (!existsSync(absolute)) {
      throw new RunnerSnapshotError('input-missing', `the contract artifact ${relativePath} is missing`);
    }
    runnerAssertRegularSingleLink(absolute, 'input-alias');
    const digest = runnerFileDigest(absolute);
    if (declared.get(relativePath) !== digest) {
      throw new RunnerSnapshotError(
        'input-drift',
        `the contract artifact ${relativePath} carries an unexpected digest`,
      );
    }
    contractArtifacts.push({
      relativePath,
      sha256: digest,
      byteLength: readFileSync(absolute).byteLength,
    });
  }
  return Object.freeze({
    root,
    treeHash: RUNNER_INPUT_TREE_HASH,
    sumsSha256,
    sealSha256,
    fixtures: Object.freeze([...fixtures].sort((left, right) =>
      left.relativePath < right.relativePath ? -1 : 1,
    )),
    contractArtifacts: Object.freeze([...contractArtifacts].sort((left, right) =>
      left.relativePath < right.relativePath ? -1 : 1,
    )),
  });
}

/** The manifest of the inputs. */
export interface RunnerInputManifest {
  readonly schemaVersion: 'elg.runner.input-manifest.v1';
  readonly stageId: string;
  readonly attempt: string;
  readonly packageTreeHash: string;
  readonly packageSumsSha256: string;
  readonly packageSealSha256: string;
  readonly fixtureCount: number;
  readonly fixtures: readonly RunnerManifestRow[];
  readonly contractArtifacts: readonly RunnerManifestRow[];
}

/** Build the input manifest of the sealed package. */
export function runnerBuildInputManifest(input: RunnerInputPackage): RunnerInputManifest {
  return Object.freeze({
    schemaVersion: 'elg.runner.input-manifest.v1',
    stageId: RUNNER_STAGE_ID,
    attempt: RUNNER_ATTEMPT,
    packageTreeHash: input.treeHash,
    packageSumsSha256: input.sumsSha256,
    packageSealSha256: input.sealSha256,
    fixtureCount: input.fixtures.length,
    fixtures: Object.freeze(
      input.fixtures.map((file) => ({ relativePath: file.relativePath, sha256: file.sha256 })),
    ),
    contractArtifacts: Object.freeze(
      input.contractArtifacts.map((file) => ({
        relativePath: file.relativePath,
        sha256: file.sha256,
      })),
    ),
  });
}

/** The manifest of the sources. */
export interface RunnerSourceManifest {
  readonly schemaVersion: 'elg.runner.source-manifest.v1';
  readonly stageId: string;
  readonly attempt: string;
  readonly fileCount: number;
  readonly files: readonly RunnerManifestRow[];
  readonly builtins: readonly string[];
  readonly dynamicSources: readonly string[];
}

/**
 * Build the source manifest of the closure.
 *
 * Every row is the repo-relative path and the digest of one file of the closure. The
 * manifest is sorted and it never carries a duplicate path.
 */
export function runnerBuildSourceManifest(
  repoRoot: string,
  closure: RunnerClosure,
): RunnerSourceManifest {
  const rows: RunnerManifestRow[] = [];
  for (const file of closure.files) {
    const absolute = resolve(repoRoot, file);
    runnerAssertRegularSingleLink(absolute, 'source-alias');
    rows.push({ relativePath: file, sha256: runnerFileDigest(absolute) });
  }
  const sorted = [...rows].sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index]?.relativePath === sorted[index - 1]?.relativePath) {
      throw new RunnerSnapshotError('source-duplicate', 'the source manifest carries a duplicate');
    }
  }
  return Object.freeze({
    schemaVersion: 'elg.runner.source-manifest.v1',
    stageId: RUNNER_STAGE_ID,
    attempt: RUNNER_ATTEMPT,
    fileCount: sorted.length,
    files: Object.freeze(sorted),
    builtins: closure.builtins,
    dynamicSources: RUNNER_DYNAMIC_SOURCES,
  });
}

/**
 * Prove that every closure file is either a frozen baseline file or a runner file and that
 * its digest still matches the frozen identity.
 */
export function runnerVerifyClosureIdentity(
  repoRoot: string,
  closure: RunnerClosure,
  baseline: RunnerBaseline,
): readonly string[] {
  const violations: string[] = [];
  const frozen = new Map(baseline.files.map((row) => [row.relativePath, row.sha256]));
  const own = new Set(RUNNER_OWN_SOURCES);
  for (const file of closure.files) {
    const absolute = resolve(repoRoot, file);
    const digest = runnerFileDigest(absolute);
    if (own.has(file)) continue;
    const expected = frozen.get(file);
    if (expected === undefined) {
      violations.push(`the closure file ${file} is neither a frozen baseline file nor a runner file`);
      continue;
    }
    if (expected !== digest) {
      violations.push(
        `the closure file ${file} carries ${digest} instead of the frozen ${expected}`,
      );
    }
  }
  return violations;
}

/** The physical snapshot of the inputs and of the sources. */
export interface RunnerSnapshot {
  readonly root: string;
  readonly inputRoot: string;
  readonly sourceRoot: string;
  readonly inputManifest: RunnerInputManifest;
  readonly sourceManifest: RunnerSourceManifest;
}

/**
 * Materialize the physical snapshot.
 *
 * The snapshot is a copy: the runner executes the copy and it verifies the copy, so a
 * change of the working tree after the snapshot can never change an execution.
 */
export function runnerMaterializeSnapshot(
  repoRoot: string,
  snapshotRoot: string,
  input: RunnerInputPackage,
  closure: RunnerClosure,
): RunnerSnapshot {
  const inputRoot = resolve(snapshotRoot, 'inputs');
  const sourceRoot = resolve(snapshotRoot, 'sources');
  mkdirSync(inputRoot, { recursive: true });
  mkdirSync(sourceRoot, { recursive: true });

  const fixtureDirectory = resolve(inputRoot, 'fixtures');
  mkdirSync(fixtureDirectory, { recursive: true });
  for (const file of input.fixtures) {
    const name = file.relativePath.slice('fixtures/'.length);
    const target = resolve(fixtureDirectory, name);
    copyFileSync(resolve(input.root, file.relativePath), target);
    const digest = runnerFileDigest(target);
    if (digest !== file.sha256) {
      throw new RunnerSnapshotError(
        'snapshot-drift',
        `the snapshot copy of ${file.relativePath} carries ${digest}`,
      );
    }
  }
  for (const file of input.contractArtifacts) {
    const target = resolve(inputRoot, file.relativePath);
    mkdirSync(resolve(target, '..'), { recursive: true });
    copyFileSync(resolve(input.root, file.relativePath), target);
    const digest = runnerFileDigest(target);
    if (digest !== file.sha256) {
      throw new RunnerSnapshotError(
        'snapshot-drift',
        `the snapshot copy of ${file.relativePath} carries ${digest}`,
      );
    }
  }
  for (const file of closure.files) {
    const target = resolve(sourceRoot, file);
    mkdirSync(resolve(target, '..'), { recursive: true });
    copyFileSync(resolve(repoRoot, file), target);
  }
  const inputManifest = runnerBuildInputManifest(input);
  const sourceManifest = runnerBuildSourceManifest(repoRoot, closure);
  return Object.freeze({
    root: resolve(snapshotRoot),
    inputRoot,
    sourceRoot,
    inputManifest,
    sourceManifest,
  });
}

/** The relative location of the two manifests inside the snapshot. */
export const RUNNER_SNAPSHOT_MANIFEST_DIRECTORY = 'manifests';

/**
 * Write the two manifests INTO the snapshot.
 *
 * The manifests travel with the snapshot, so an independent process can rebuild the
 * snapshot object from the snapshot alone and can prove its identity without the mutable
 * working tree.
 */
export function runnerWriteSnapshotManifests(snapshot: RunnerSnapshot): void {
  const directory = resolve(snapshot.root, RUNNER_SNAPSHOT_MANIFEST_DIRECTORY);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    resolve(directory, 'inputs.manifest.json'),
    e3CanonicalBytes(snapshot.inputManifest),
  );
  writeFileSync(
    resolve(directory, 'sources.manifest.json'),
    e3CanonicalBytes(snapshot.sourceManifest),
  );
}

/** The two manifests of a snapshot, read from the snapshot itself. */
export function runnerLoadSnapshotManifests(snapshotRoot: string): {
  readonly inputManifest: RunnerInputManifest;
  readonly sourceManifest: RunnerSourceManifest;
} {
  const directory = resolve(snapshotRoot, RUNNER_SNAPSHOT_MANIFEST_DIRECTORY);
  const inputManifest = JSON.parse(
    readFileSync(resolve(directory, 'inputs.manifest.json'), 'utf8'),
  ) as RunnerInputManifest;
  const sourceManifest = JSON.parse(
    readFileSync(resolve(directory, 'sources.manifest.json'), 'utf8'),
  ) as RunnerSourceManifest;
  return { inputManifest, sourceManifest };
}

/**
 * Rebuild the snapshot object from the snapshot directory alone.
 */
export function runnerLoadSnapshot(snapshotRoot: string): RunnerSnapshot {
  const root = resolve(snapshotRoot);
  const { inputManifest, sourceManifest } = runnerLoadSnapshotManifests(root);
  return Object.freeze({
    root,
    inputRoot: resolve(root, 'inputs'),
    sourceRoot: resolve(root, 'sources'),
    inputManifest,
    sourceManifest,
  });
}

/**
 * The outcome of the physical verification of the snapshot tree.
 */
export interface RunnerSnapshotTree {
  readonly ok: boolean;
  readonly violations: readonly string[];
  readonly fileCount: number;
  readonly observedFiles: readonly string[];
}

/**
 * Verify the ACTUAL file set of the snapshot.
 *
 * The function enumerates every file of the snapshot tree and it compares the enumeration
 * with the expected set. An extra file, a missing file, a symbolic link, a hard link alias
 * and an irregular file are all refusals, and the digests of the manifest files themselves
 * are compared with the digests that the context carries.
 *
 * The verification runs BEFORE any module of the snapshot is loaded: a tampered top level
 * file must never be executed.
 */
export function runnerVerifySnapshotTree(
  snapshot: RunnerSnapshot,
  expected?: {
    readonly inputManifestSha256: string;
    readonly sourceManifestSha256: string;
  },
): RunnerSnapshotTree {
  const violations: string[] = [];
  const expectedFiles = new Map<string, string>();
  for (const row of snapshot.inputManifest.fixtures) {
    expectedFiles.set(`inputs/${row.relativePath}`, row.sha256);
  }
  for (const row of snapshot.inputManifest.contractArtifacts) {
    expectedFiles.set(`inputs/${row.relativePath}`, row.sha256);
  }
  for (const row of snapshot.sourceManifest.files) {
    expectedFiles.set(`sources/${row.relativePath}`, row.sha256);
  }
  if (expected !== undefined) {
    expectedFiles.set(
      `${RUNNER_SNAPSHOT_MANIFEST_DIRECTORY}/inputs.manifest.json`,
      expected.inputManifestSha256,
    );
    expectedFiles.set(
      `${RUNNER_SNAPSHOT_MANIFEST_DIRECTORY}/sources.manifest.json`,
      expected.sourceManifestSha256,
    );
  }

  const observed = new Map<string, string>();
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      const stat = lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        violations.push(`the snapshot carries the symbolic link ${relativePath}`);
        continue;
      }
      if (stat.isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      if (!stat.isFile()) {
        violations.push(`the snapshot carries the irregular file ${relativePath}`);
        continue;
      }
      if (stat.nlink !== 1) {
        violations.push(`the snapshot carries the hard link alias ${relativePath}`);
        continue;
      }
      observed.set(relativePath, runnerFileDigest(absolute));
    }
  };
  walk(snapshot.root, '');

  for (const [relativePath, digest] of observed) {
    const wanted = expectedFiles.get(relativePath);
    if (wanted === undefined) {
      // The two manifest files travel with the snapshot and their digests are bound by the
      // context; they are never part of the file set that the manifests themselves declare.
      if (!relativePath.startsWith(`${RUNNER_SNAPSHOT_MANIFEST_DIRECTORY}/`)) {
        violations.push(`the snapshot carries the undeclared file ${relativePath}`);
      }
      continue;
    }
    if (wanted !== digest) {
      violations.push(`the snapshot copy of ${relativePath} carries ${digest} instead of ${wanted}`);
    }
  }
  for (const relativePath of expectedFiles.keys()) {
    if (!observed.has(relativePath)) {
      violations.push(`the snapshot lost the file ${relativePath}`);
    }
  }
  if (expected !== undefined) {
    const inputDigest = observed.get(`${RUNNER_SNAPSHOT_MANIFEST_DIRECTORY}/inputs.manifest.json`);
    const sourceDigest = observed.get(`${RUNNER_SNAPSHOT_MANIFEST_DIRECTORY}/sources.manifest.json`);
    if (inputDigest !== expected.inputManifestSha256) {
      violations.push('the manifest file of the inputs differs from the context');
    }
    if (sourceDigest !== expected.sourceManifestSha256) {
      violations.push('the manifest file of the sources differs from the context');
    }
  }
  return {
    ok: violations.length === 0,
    violations,
    fileCount: observed.size,
    observedFiles: [...observed.keys()].sort(),
  };
}

/**
 * Re-verify the physical snapshot against the two manifests.
 *
 * The function runs before and after an execution: a file that appeared, disappeared or
 * drifted inside the snapshot invalidates the execution.
 */export function runnerReverifySnapshot(snapshot: RunnerSnapshot): readonly string[] {
  const violations: string[] = [];
  for (const row of snapshot.inputManifest.fixtures) {
    const target = resolve(snapshot.inputRoot, row.relativePath);
    if (!existsSync(target)) {
      violations.push(`the snapshot lost ${row.relativePath}`);
      continue;
    }
    const digest = runnerFileDigest(target);
    if (digest !== row.sha256) {
      violations.push(`the snapshot copy of ${row.relativePath} drifted to ${digest}`);
    }
  }
  for (const row of snapshot.inputManifest.contractArtifacts) {
    const target = resolve(snapshot.inputRoot, row.relativePath);
    if (!existsSync(target)) {
      violations.push(`the snapshot lost ${row.relativePath}`);
      continue;
    }
    const digest = runnerFileDigest(target);
    if (digest !== row.sha256) {
      violations.push(`the snapshot copy of ${row.relativePath} drifted to ${digest}`);
    }
  }
  for (const row of snapshot.sourceManifest.files) {
    const target = resolve(snapshot.sourceRoot, row.relativePath);
    if (!existsSync(target)) {
      violations.push(`the snapshot lost ${row.relativePath}`);
      continue;
    }
    const digest = runnerFileDigest(target);
    if (digest !== row.sha256) {
      violations.push(`the snapshot copy of ${row.relativePath} drifted to ${digest}`);
    }
  }
  return violations;
}

/** The environment evidence of one execution. */
export interface RunnerEnvironmentEvidence {
  readonly nodeVersion: string;
  readonly platform: string;
  readonly arch: string;
  readonly tsxVersion: string;
  readonly typescriptVersion: string;
  readonly command: string;
}

/**
 * Read the environment evidence.
 *
 * The dependency identity of the toolchain enters the evidence, so a candidate that was
 * produced with another toolchain is visible.
 */
export function runnerEnvironmentEvidence(command: string): RunnerEnvironmentEvidence {
  const backendRoot = resolve(process.cwd());
  const tsxVersion = readPackageVersion(resolve(backendRoot, 'node_modules/tsx/package.json'));
  const typescriptVersion = readPackageVersion(
    resolve(backendRoot, 'node_modules/typescript/package.json'),
  );
  return Object.freeze({
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    tsxVersion,
    typescriptVersion,
    command,
  });
}

/** The version of one installed package. */
function readPackageVersion(path: string): string {
  if (!existsSync(path)) return 'UNKNOWN';
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown };
  return typeof parsed.version === 'string' ? parsed.version : 'UNKNOWN';
}

/** Write one canonical file under a root. */
export function runnerWriteCanonical(root: string, relativePath: string, value: unknown): string {
  const target = runnerAssertUnder(root, resolve(root, relativePath), 'write-escape');
  mkdirSync(resolve(target, '..'), { recursive: true });
  writeFileSync(target, e3CanonicalBytes(value));
  return target;
}
