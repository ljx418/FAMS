/**
 * ELG-E3 — the VERIFIER's read-only verification of a sealed candidate root.
 *
 * The module accepts the sealed candidate root DIRECTLY and it never writes beneath it. It
 * reads the reservation, the published directory, the canonical sums, the seal and every
 * payload artifact, and it compares them with the verifier's OWN frozen expectations.
 *
 * It recomputes the payload tree hash, the canonical sums and the seal identity; it
 * compares the payload file set with the verifier's OWN frozen thirty-one file list; it
 * compares EVERY fixture set with the verifier's OWN frozen fixture list in BOTH
 * directions; it validates every artifact and every event payload of BOTH roots against
 * the verifier's OWN closed schemas; it verifies the four disjoint source closures against
 * the working tree; and it re-derives and replays EVERY fixture in BOTH roots.
 *
 * The module is READ ONLY by construction: it opens files for reading and it never creates,
 * renames or removes anything.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { payloadTreeHash as computePayloadTreeHash, sha256SumsBytes } from '../publication/index.js';
import { vVerifyFixture } from './index.js';
import { v3ValidateClosed, v3ValidateEventPayload } from './schemas.js';
import {
  V3_CANDIDATE_REPORT_SCHEMA,
  V3_COMMAND_EVIDENCE_SCHEMA,
  V3_DUAL_ROOT_REPORT_SCHEMA,
  V3_ENGINE_CONTRACT_SCHEMA,
  V3_FALSIFICATION_MATRIX_SCHEMA,
  V3_FINAL_STATE_BUNDLE_SCHEMA,
  V3_FIXTURE_MANIFEST_SCHEMA,
  V3_FIXTURE_SCHEMA,
  V3_INPUT_MANIFEST_SCHEMA,
  V3_LEGACY_REGRESSION_SCHEMA,
  V3_RESOLUTION_MATRIX_COVERAGE_SCHEMA,
  V3_RESOLUTION_MATRIX_SCHEMA,
  V3_ROOT_ARTIFACT_SCHEMA,
  V3_SESSION_STATE_BUNDLE_SCHEMA,
  V3_SOURCE_CLOSURES_SCHEMA,
  V3_VERIFICATION_REPORT_SCHEMA,
} from './schemas.js';
import { V3Event, V3Fixture } from './types.js';

/**
 * The frozen diagnostic fixture set of contract 92 §2.
 *
 * The verifier declares the expected fixture set INDEPENDENTLY of the producer: it is the
 * exact set of the twelve bound diagnostic fixtures. The stage-owned allocation-failure
 * fixture of contract 92 §12 is the thirteenth fixture of the suite.
 */
export const V_EXPECTED_FIXTURE_IDS: readonly string[] = Object.freeze([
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
  'profit-stops',
  'r15-gradual-rebuild',
]);

/** The stage-owned allocation-failure fixture of contract 92 §12. */
export const V_ALLOCATION_FAILURE_FIXTURE_ID = 'positive-proposal-allocation-failure';

/**
 * The EXACT payload file set of contract 92 §12.
 *
 * The verifier declares the expected file set independently: a missing file and an
 * undeclared file are both failures.
 */
export const V_EXPECTED_PAYLOAD_FILES: readonly string[] = Object.freeze([
  'contract/engine-contract.json',
  'contract/input-manifest.json',
  'contract/resolution-matrix.json',
  'contract/source-closures.json',
  'fixtures/active-risk.json',
  'fixtures/cash-competition.json',
  'fixtures/company-actions.json',
  'fixtures/execution-blocks.json',
  'fixtures/fixture-manifest.json',
  'fixtures/grid-d3-fill.json',
  'fixtures/grid-d4-fill.json',
  'fixtures/malformed-facts.json',
  'fixtures/parity-c4-base-off.json',
  'fixtures/parity-r15-base-off.json',
  'fixtures/partial-fill.json',
  'fixtures/positive-proposal-allocation-failure.json',
  'fixtures/profit-stops.json',
  'fixtures/r15-gradual-rebuild.json',
  'reports/candidate-report.json',
  'reports/command-evidence.json',
  'reports/dual-root.json',
  'reports/expected-event-verification.json',
  'reports/falsification-matrix.json',
  'reports/legacy-regression.json',
  'reports/resolution-matrix-coverage.json',
  'root-a/final-state.json',
  'root-a/journal.json',
  'root-a/session-states.json',
  'root-b/final-state.json',
  'root-b/journal.json',
  'root-b/session-states.json',
]);

/** One candidate verification check. */
export interface VCandidateCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The result of the read-only verification of one sealed candidate. */
export interface VCandidateVerification {
  readonly ok: boolean;
  readonly checks: readonly VCandidateCheck[];
  readonly failedCheckIds: readonly string[];
  readonly payloadFileCount: number;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly reservationSha256: string;
  readonly observedFixtureIds: readonly string[];
  readonly fixtureVerifications: readonly { readonly fixtureId: string; readonly ok: boolean }[];
}

/** The input of the read-only verification of one sealed candidate. */
export interface VCandidateInput {
  /** the attempt directory, for example `runs/ELG-E3-ATOMIC-FILL-KERNEL/C0` */
  readonly attemptRoot: string;
  /** the expected stage identity */
  readonly stageId: string;
  /** the expected attempt identity */
  readonly attempt: string;
  /** the expected implementation owner */
  readonly implementationOwner: string;
  /** the exact expected fixture set */
  readonly expectedFixtureIds: readonly string[];
  /** the exact expected payload file set */
  readonly expectedPayloadFiles: readonly string[];
  /** the backend root, used to recompute the source identities */
  readonly backendRoot: string;
  /** the verifier's own source files, relative to the backend root */
  readonly verifierSourceFiles: readonly string[];
  /** the producer CLI entrypoints, relative to the backend root */
  readonly producerEntryPoints: readonly string[];
}

/** The SHA-256 of a file. */
function digestOf(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The recursive file list of a directory, relative to a base directory. */
function listRelativeFiles(base: string, root: string): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) {
        walk(absolute);
        continue;
      }
      found.push(relative(base, absolute).replace(/\\/gu, '/'));
    }
  };
  walk(root);
  return found.sort();
}

/** Compare an observed set with an expected set, in BOTH directions. */
function compareSets(
  expected: readonly string[],
  observed: readonly string[],
): { readonly ok: boolean; readonly failures: readonly string[] } {
  const expectedSet = new Set(expected);
  const observedSet = new Set(observed);
  const failures: string[] = [];
  for (const item of expected) {
    if (!observedSet.has(item)) failures.push(`the item ${item} is missing`);
  }
  for (const item of observedSet) {
    if (!expectedSet.has(item)) failures.push(`the item ${item} is not declared`);
  }
  return { ok: failures.length === 0, failures };
}

/** The canonical backend-root-relative representation of one source path. */
export function canonicalSourcePath(path: string): string {
  return path.startsWith('backend/') ? path.slice('backend/'.length) : path;
}

/**
 * The EXACT frozen source-closure sets of contract 92 §11, owned by the VERIFIER.
 *
 * The verifier declares the four sets itself and never trusts the producer manifest nor a
 * caller supplied subset as the expected set. The sets are the mutable source surface of
 * contract 92 §11: the four shared modules, the eight engine modules plus the four producer
 * entrypoints, the nine verifier modules plus the two verifier entrypoints and the nine
 * immutable legacy publication files.
 */
export const V_EXPECTED_SHARED_FILES: readonly string[] = Object.freeze([
  'src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/schemas.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/types.ts',
]);

/** The EXACT frozen producer entrypoints of contract 92 §11. */
export const V_EXPECTED_PRODUCER_ENTRYPOINTS: readonly string[] = Object.freeze([
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-common.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-gate.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-package.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-run.ts',
]);

/** The EXACT frozen producer sources of contract 92 §11. */
export const V_EXPECTED_PRODUCER_FILES: readonly string[] = Object.freeze([
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/decision.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/economics.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/index.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/resolution.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/runner.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/session.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/source-guard.ts',
  ...V_EXPECTED_PRODUCER_ENTRYPOINTS,
]);

/** The EXACT frozen verifier sources of contract 92 §11. */
export const V_EXPECTED_VERIFIER_FILES: readonly string[] = Object.freeze([
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/economics.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/index.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/projector.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/publication.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/replay.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/resolution.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/schemas.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/source-guard.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/types.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts',
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-verify.ts',
]);

/** The EXACT frozen publication files of contract 92 §10. */
export const V_EXPECTED_PUBLICATION_FILES: readonly string[] = Object.freeze([
  'src/research/equity-leader-grid-backtest/risk-frontier/contract/canonical.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/contract/json-schema.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/contract/payload.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/fs-guard.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/hash.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/index.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/publish.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/verify.ts',
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/work-root.ts',
]);

/** The EXACT frozen cohort of contract 92 §12: twelve diagnostics and the stage-owned fixture. */
export const V_EXPECTED_COHORT_FIXTURE_IDS: readonly string[] = Object.freeze([
  ...V_EXPECTED_FIXTURE_IDS,
  V_ALLOCATION_FAILURE_FIXTURE_ID,
]);

/**
 * The observed working-tree file set of one closure, enumerated by the verifier itself.
 *
 * The enumeration never reads the producer manifest: it walks the closure directory and it
 * adds the declared entrypoints, so an unlisted file is observed as an EXTRA row.
 */
export function vEnumerateClosure(
  backendRoot: string,
  closure: 'shared' | 'producer' | 'verifier' | 'publication',
): string[] {
  const directoryOf = (relative: string): string =>
    resolve(backendRoot, 'src/research/equity-leader-grid-backtest/risk-frontier', relative);
  const walk = (absolute: string): string[] => {
    if (!existsSync(absolute)) return [];
    const found: string[] = [];
    for (const name of readdirSync(absolute).sort()) {
      const child = resolve(absolute, name);
      if (statSync(child).isDirectory()) found.push(...walk(child));
      else found.push(canonicalSourcePath(relative(backendRoot, child)));
    }
    return found;
  };
  if (closure === 'shared') return walk(directoryOf('shared-v3')).sort();
  if (closure === 'publication') return V_EXPECTED_PUBLICATION_FILES.slice();
  if (closure === 'producer') {
    return [
      ...walk(directoryOf('engine-v3')),
      ...V_EXPECTED_PRODUCER_ENTRYPOINTS,
    ].sort();
  }
  return [
    ...walk(directoryOf('verifier-v3')),
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts',
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-verify.ts',
  ].sort();
}

/** The four source-closure manifests of contract 92 §9. */
export interface VSourceClosures {
  readonly shared: readonly { readonly path: string; readonly sha256: string }[];
  readonly producer: readonly { readonly path: string; readonly sha256: string }[];
  readonly verifier: readonly { readonly path: string; readonly sha256: string }[];
  readonly publication: readonly { readonly path: string; readonly sha256: string }[];
}

/**
 * Verify one sealed candidate root, read only.
 *
 * The function never writes: it reads the reservation, the published directory, the sums,
 * the seal and every payload artifact, and it compares them with the frozen expectations.
 */
export function vVerifyPublishedCandidate(input: VCandidateInput): VCandidateVerification {
  const checks: VCandidateCheck[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };
  const empty = (
    reservationSha256: string,
  ): VCandidateVerification => ({
    ok: false,
    checks,
    failedCheckIds: checks.filter((check) => !check.ok).map((check) => check.checkId),
    payloadFileCount: 0,
    payloadTreeHash: '',
    sha256SumsSha256: '',
    sealSha256: '',
    reservationSha256,
    observedFixtureIds: [],
    fixtureVerifications: [],
  });

  // ---- the attempt root and the reservation ------------------------------------------------------
  const reservationPath = resolve(input.attemptRoot, 'ATTEMPT_RESERVATION.json');
  if (!existsSync(reservationPath)) {
    add('E3-VP-01', 'the attempt reservation exists', false, `${reservationPath} is missing`);
    return empty('');
  }
  const reservationSha256 = digestOf(reservationPath);
  const reservation = JSON.parse(readFileSync(reservationPath, 'utf8')) as Record<string, unknown>;
  const reservationOk =
    reservation['stageId'] === input.stageId &&
    reservation['attempt'] === input.attempt &&
    reservation['implementationOwner'] === input.implementationOwner;
  add(
    'E3-VP-01',
    'the reservation carries the exact stage, attempt and owner',
    reservationOk,
    reservationOk
      ? `the reservation carries ${String(reservation['stageId'])}/${String(reservation['attempt'])}`
      : `the reservation carries ${String(reservation['stageId'])}/${String(reservation['attempt'])}/${String(reservation['implementationOwner'])}`,
  );

  // ---- the published directory --------------------------------------------------------------------
  const children = readdirSync(input.attemptRoot)
    .filter((name) => /^[0-9a-f]{64}$/u.test(name))
    .sort();
  add(
    'E3-VP-02',
    'the attempt root carries exactly one published directory',
    children.length === 1,
    children.length === 1
      ? `the published directory is ${children[0]}`
      : `the attempt root carries ${children.length} published directories`,
  );
  if (children.length !== 1) return empty(reservationSha256);
  const payloadRoot = resolve(input.attemptRoot, children[0]!);
  const publishedTreeHash = children[0]!;

  // ---- the observed payload files --------------------------------------------------------------------
  const observedFiles: {
    relativePath: string;
    byteLength: number;
    fileSha256: string;
  }[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      if (statSync(absolute).isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      observedFiles.push({
        relativePath,
        byteLength: statSync(absolute).size,
        fileSha256: digestOf(absolute),
      });
    }
  };
  walk(payloadRoot, '');
  const sumsPath = resolve(payloadRoot, 'SHA256SUMS');
  const sealPath = resolve(payloadRoot, 'candidate-seal.json');
  const payloadFiles = observedFiles.filter(
    (entry) => entry.relativePath !== 'SHA256SUMS' && entry.relativePath !== 'candidate-seal.json',
  );

  // ---- the payload tree hash --------------------------------------------------------------------------
  const recomputedTreeHash = computePayloadTreeHash(payloadFiles);
  add(
    'E3-VP-03',
    'the payload tree hash recomputes to the published directory name',
    recomputedTreeHash === publishedTreeHash,
    `the recomputed tree hash is ${recomputedTreeHash} and the directory is ${publishedTreeHash}`,
  );

  // ---- the canonical sums ------------------------------------------------------------------------------
  const sumsContent = existsSync(sumsPath) ? readFileSync(sumsPath, 'utf8') : '';
  const sha256SumsSha256 = existsSync(sumsPath) ? digestOf(sumsPath) : '';
  const expectedSums = sha256SumsBytes(payloadFiles);
  const declared = new Map<string, string>();
  let sumsCanonical = sumsContent.endsWith('\n') && sumsContent !== '';
  let previousPath: string | null = null;
  for (const line of sumsContent.split('\n')) {
    if (line === '') continue;
    const match = /^([0-9a-f]{64})  (.+)$/u.exec(line);
    if (match === null) {
      sumsCanonical = false;
      continue;
    }
    if (previousPath !== null && match[2]! <= previousPath) sumsCanonical = false;
    previousPath = match[2]!;
    declared.set(match[2]!, match[1]!);
  }
  const observedMap = new Map(payloadFiles.map((entry) => [entry.relativePath, entry.fileSha256]));
  const sumsSet = compareSets([...declared.keys()], [...observedMap.keys()]);
  const sumsDigestsMatch = [...declared.entries()].every(
    ([path, digest]) => observedMap.get(path) === digest,
  );
  const sumsBytesExact = sumsContent === expectedSums;
  add(
    'E3-VP-04',
    'the canonical sums are sorted, unique, exact and equal to the observed payload set',
    sumsCanonical && sumsSet.ok && sumsDigestsMatch && sumsBytesExact,
    `the sums are canonical=${String(sumsCanonical)} set=${String(sumsSet.ok)} digests=${String(sumsDigestsMatch)} bytes=${String(sumsBytesExact)}`,
  );

  // ---- the seal -----------------------------------------------------------------------------------------
  const sealSha256 = existsSync(sealPath) ? digestOf(sealPath) : '';
  const seal = existsSync(sealPath)
    ? (JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>)
    : {};
  const sealOk =
    seal['stageId'] === input.stageId &&
    seal['attempt'] === input.attempt &&
    seal['implementationOwner'] === input.implementationOwner &&
    seal['payloadTreeHash'] === publishedTreeHash &&
    seal['sha256SumsSha256'] === sha256SumsSha256 &&
    seal['payloadFileCount'] === payloadFiles.length;
  add(
    'E3-VP-05',
    'the seal carries the exact identity, tree hash, sums digest and file count',
    sealOk,
    sealOk
      ? `the seal carries the tree hash ${String(seal['payloadTreeHash'])} and ${String(seal['payloadFileCount'])} files`
      : 'the seal differs from the recomputed identity',
  );

  // ---- the exact payload file set -------------------------------------------------------------------------
  const fileSet = compareSets(
    input.expectedPayloadFiles,
    payloadFiles.map((entry) => entry.relativePath),
  );
  add(
    'E3-VP-06',
    'the payload file set is exactly the frozen contract set, in both directions',
    fileSet.ok,
    fileSet.ok
      ? `the ${payloadFiles.length} payload files are exactly the contract set`
      : fileSet.failures.join('; '),
  );

  // ---- the closed schemas of every artifact ------------------------------------------------------------------
  const schemaErrors: string[] = [];
  const checkSchema = (relativePath: string, schema: Parameters<typeof v3ValidateClosed>[0]): void => {
    const absolute = resolve(payloadRoot, relativePath);
    if (!existsSync(absolute)) {
      schemaErrors.push(`${relativePath} is missing`);
      return;
    }
    const result = v3ValidateClosed(
      schema,
      JSON.parse(readFileSync(absolute, 'utf8')) as unknown,
    );
    if (!result.ok) schemaErrors.push(`${relativePath}: ${result.errors.slice(0, 3).join('; ')}`);
  };
  checkSchema('contract/engine-contract.json', V3_ENGINE_CONTRACT_SCHEMA);
  checkSchema('contract/input-manifest.json', V3_INPUT_MANIFEST_SCHEMA);
  checkSchema('contract/source-closures.json', V3_SOURCE_CLOSURES_SCHEMA);
  checkSchema('contract/resolution-matrix.json', V3_RESOLUTION_MATRIX_SCHEMA);
  checkSchema('fixtures/fixture-manifest.json', V3_FIXTURE_MANIFEST_SCHEMA);
  checkSchema('root-a/journal.json', V3_ROOT_ARTIFACT_SCHEMA);
  checkSchema('root-a/final-state.json', V3_FINAL_STATE_BUNDLE_SCHEMA);
  checkSchema('root-a/session-states.json', V3_SESSION_STATE_BUNDLE_SCHEMA);
  checkSchema('root-b/journal.json', V3_ROOT_ARTIFACT_SCHEMA);
  checkSchema('root-b/final-state.json', V3_FINAL_STATE_BUNDLE_SCHEMA);
  checkSchema('root-b/session-states.json', V3_SESSION_STATE_BUNDLE_SCHEMA);
  checkSchema('reports/expected-event-verification.json', V3_VERIFICATION_REPORT_SCHEMA);
  checkSchema('reports/falsification-matrix.json', V3_FALSIFICATION_MATRIX_SCHEMA);
  checkSchema('reports/resolution-matrix-coverage.json', V3_RESOLUTION_MATRIX_COVERAGE_SCHEMA);
  checkSchema('reports/dual-root.json', V3_DUAL_ROOT_REPORT_SCHEMA);
  checkSchema('reports/legacy-regression.json', V3_LEGACY_REGRESSION_SCHEMA);
  checkSchema('reports/command-evidence.json', V3_COMMAND_EVIDENCE_SCHEMA);
  checkSchema('reports/candidate-report.json', V3_CANDIDATE_REPORT_SCHEMA);
  add(
    'E3-VP-07',
    'every artifact validates against the closed schema of the verifier',
    schemaErrors.length === 0,
    schemaErrors.length === 0
      ? 'every artifact validates against the closed schema of the verifier'
      : schemaErrors.slice(0, 5).join('; '),
  );

  // ---- the event payloads of every journal -----------------------------------------------------------------
  const payloadSchemaErrors: string[] = [];
  const journals: Record<string, readonly { fixtureId: string; events: readonly V3Event[] }[]> = {};
  for (const root of ['root-a', 'root-b']) {
    const journalPath = resolve(payloadRoot, `${root}/journal.json`);
    if (!existsSync(journalPath)) {
      payloadSchemaErrors.push(`${root}/journal.json is missing`);
      continue;
    }
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      readonly journal: readonly { readonly fixtureId: string; readonly events: readonly V3Event[] }[];
    };
    journals[root] = journal.journal;
    for (const entry of journal.journal) {
      for (const event of entry.events) {
        const result = v3ValidateEventPayload(event.kind, event.payload);
        if (!result.ok) {
          payloadSchemaErrors.push(
            `${root}/${entry.fixtureId}/${event.kind}: ${result.errors.slice(0, 2).join('; ')}`,
          );
        }
      }
    }
  }
  add(
    'E3-VP-08',
    'every event payload of both roots validates against the closed schema of the verifier',
    payloadSchemaErrors.length === 0,
    payloadSchemaErrors.length === 0
      ? 'every event payload of both roots validates'
      : payloadSchemaErrors.slice(0, 5).join('; '),
  );

  // ---- the exact fixture sets -------------------------------------------------------------------------------
  const manifest = JSON.parse(
    readFileSync(resolve(payloadRoot, 'fixtures/fixture-manifest.json'), 'utf8'),
  ) as { readonly fixtures: readonly { readonly fixtureId: string }[] };
  const manifestIds = manifest.fixtures.map((entry) => entry.fixtureId);
  const fixtureFileIds = listRelativeFiles(payloadRoot, resolve(payloadRoot, 'fixtures'))
    .filter((path) => path.endsWith('.json') && !path.endsWith('fixture-manifest.json'))
    .map((path) => path.slice('fixtures/'.length, path.length - '.json'.length))
    .sort();
  const readFixtureIds = (relativePath: string): string[] => {
    const absolute = resolve(payloadRoot, relativePath);
    if (!existsSync(absolute)) return [];
    const bundle = JSON.parse(readFileSync(absolute, 'utf8')) as {
      readonly fixtures: readonly { readonly fixtureId: string }[];
    };
    return bundle.fixtures.map((entry) => entry.fixtureId);
  };
  const fixtureSetChecks: [string, readonly string[]][] = [
    ['the fixture manifest', manifestIds],
    ['the fixture files', fixtureFileIds],
    ['the root-a journal', (journals['root-a'] ?? []).map((entry) => entry.fixtureId)],
    ['the root-b journal', (journals['root-b'] ?? []).map((entry) => entry.fixtureId)],
    ['the root-a final state', readFixtureIds('root-a/final-state.json')],
    ['the root-a session states', readFixtureIds('root-a/session-states.json')],
    ['the root-b final state', readFixtureIds('root-b/final-state.json')],
    ['the root-b session states', readFixtureIds('root-b/session-states.json')],
  ];
  const fixtureSetFailures: string[] = [];
  for (const [name, observed] of fixtureSetChecks) {
    const comparison = compareSets(input.expectedFixtureIds, [...observed].sort());
    if (!comparison.ok) fixtureSetFailures.push(`${name}: ${comparison.failures.join('; ')}`);
  }
  add(
    'E3-VP-09',
    'every fixture set is exactly the frozen fixture set, in both directions',
    fixtureSetFailures.length === 0,
    fixtureSetFailures.length === 0
      ? `the ${input.expectedFixtureIds.length} frozen fixtures appear exactly in every set`
      : fixtureSetFailures.join(' | '),
  );

  // ---- the two roots are byte identical ---------------------------------------------------------------------
  const rootDifferences: string[] = [];
  for (const name of ['journal.json', 'final-state.json', 'session-states.json']) {
    const left = digestOf(resolve(payloadRoot, `root-a/${name}`));
    const right = digestOf(resolve(payloadRoot, `root-b/${name}`));
    if (left !== right) rootDifferences.push(name);
  }
  add(
    'E3-VP-10',
    'the two published roots are byte identical',
    rootDifferences.length === 0,
    rootDifferences.length === 0
      ? 'the journal, the final state and the session states of the two roots are byte identical'
      : `the roots differ in ${rootDifferences.join(',')}`,
  );

  // ---- the four source closures ------------------------------------------------------------------------------
  const sourceClosures = JSON.parse(
    readFileSync(resolve(payloadRoot, 'contract/source-closures.json'), 'utf8'),
  ) as VSourceClosures;
  const closureErrors: string[] = [];
  const closurePaths: Readonly<Record<string, readonly string[]>> = {
    shared: sourceClosures.shared.map((file) => canonicalSourcePath(file.path)),
    producer: sourceClosures.producer.map((file) => canonicalSourcePath(file.path)),
    verifier: sourceClosures.verifier.map((file) => canonicalSourcePath(file.path)),
    publication: sourceClosures.publication.map((file) => canonicalSourcePath(file.path)),
  };
  const closureNames = Object.keys(closurePaths);
  for (let left = 0; left < closureNames.length; left += 1) {
    for (let right = left + 1; right < closureNames.length; right += 1) {
      const leftName = closureNames[left]!;
      const rightName = closureNames[right]!;
      const rightSet = new Set(closurePaths[rightName]);
      for (const path of closurePaths[leftName]) {
        if (rightSet.has(path)) closureErrors.push(`${path} appears in more than one closure`);
      }
    }
  }
  const verifierSet = new Set(closurePaths.verifier);
  const producerSet = new Set(closurePaths.producer);
  // The EXPECTED sets are the frozen contract sets of the verifier; the OBSERVED sets are the
  // working-tree sets that the verifier enumerates ITSELF.
  const expectedClosures: Readonly<Record<string, readonly string[]>> = {
    shared: V_EXPECTED_SHARED_FILES,
    producer: V_EXPECTED_PRODUCER_FILES,
    verifier: V_EXPECTED_VERIFIER_FILES,
    publication: V_EXPECTED_PUBLICATION_FILES,
  };
  const observedClosures: Readonly<Record<string, readonly string[]>> = {
    shared: vEnumerateClosure(input.backendRoot, 'shared'),
    producer: vEnumerateClosure(input.backendRoot, 'producer'),
    verifier: vEnumerateClosure(input.backendRoot, 'verifier'),
    publication: vEnumerateClosure(input.backendRoot, 'publication'),
  };
  for (const name of ['shared', 'producer', 'verifier', 'publication']) {
    const declared = closurePaths[name]!;
    const declaredSet = new Set(declared);
    if (declaredSet.size !== declared.length) {
      closureErrors.push(`the ${name} closure declares a duplicated row`);
    }
    for (const path of expectedClosures[name]!) {
      if (!declaredSet.has(path)) {
        closureErrors.push(`the ${name} closure does not declare the frozen row ${path}`);
      }
    }
    for (const path of declared) {
      if (!expectedClosures[name]!.includes(path)) {
        closureErrors.push(`the ${name} closure declares the undeclared row ${path}`);
      }
    }
    const observedSet = new Set(observedClosures[name]!);
    for (const path of observedSet) {
      if (!declaredSet.has(path)) {
        closureErrors.push(`the ${name} closure omits the observed working-tree file ${path}`);
      }
    }
    for (const path of declared) {
      if (!observedSet.has(path)) {
        closureErrors.push(`the ${name} closure declares the row ${path} that the working tree does not carry`);
      }
    }
  }
  for (const path of input.verifierSourceFiles.map(canonicalSourcePath)) {
    if (!verifierSet.has(path)) {
      closureErrors.push(`the verifier source file ${path} is not in the verifier closure`);
    }
  }
  for (const path of input.producerEntryPoints.map(canonicalSourcePath)) {
    if (!producerSet.has(path)) {
      closureErrors.push(`the producer CLI entrypoint ${path} is not in the producer closure`);
    }
  }
  for (const path of closurePaths.producer) {
    if (path.includes('/verifier-v3/')) {
      closureErrors.push(`${path} is a verifier source inside the producer closure`);
    }
  }
  for (const path of closurePaths.verifier) {
    if (path.includes('/engine-v3/')) {
      closureErrors.push(`${path} is a producer source inside the verifier closure`);
    }
  }
  for (const closure of [
    sourceClosures.shared,
    sourceClosures.producer,
    sourceClosures.verifier,
    sourceClosures.publication,
  ]) {
    for (const file of closure) {
      const relativePath = canonicalSourcePath(file.path);
      const absolute = resolve(input.backendRoot, relativePath);
      if (!existsSync(absolute)) {
        closureErrors.push(`${file.path} is missing from the working tree`);
        continue;
      }
      const observed = digestOf(absolute);
      if (observed !== file.sha256) {
        closureErrors.push(`${file.path} carries ${observed} instead of ${file.sha256}`);
      }
    }
  }
  const callerErrors: string[] = [];
  const sameSet = (left: readonly string[], right: readonly string[]): boolean => {
    const leftSet = new Set(left);
    const rightSet = new Set(right);
    if (leftSet.size !== left.length || rightSet.size !== right.length) return false;
    for (const item of left) if (!rightSet.has(item)) return false;
    for (const item of right) if (!leftSet.has(item)) return false;
    return true;
  };
  if (!sameSet(input.expectedFixtureIds, V_EXPECTED_COHORT_FIXTURE_IDS)) {
    callerErrors.push(
      `the caller's expected fixture set carries ${input.expectedFixtureIds.length} identities instead of the frozen ${V_EXPECTED_COHORT_FIXTURE_IDS.length}`,
    );
  }
  if (!sameSet(input.verifierSourceFiles.map(canonicalSourcePath), V_EXPECTED_VERIFIER_FILES)) {
    callerErrors.push(
      "the caller's verifier source rows are not the frozen verifier source set",
    );
  }
  if (!sameSet(input.producerEntryPoints.map(canonicalSourcePath), V_EXPECTED_PRODUCER_ENTRYPOINTS)) {
    callerErrors.push(
      "the caller's producer entrypoint rows are not the frozen producer entrypoint set",
    );
  }
  add(
    'E3-VP-14',
    "the caller's expectations are the frozen exact sets of contract 92 section 11",
    callerErrors.length === 0,
    callerErrors.length === 0
      ? `the caller passes the frozen ${V_EXPECTED_COHORT_FIXTURE_IDS.length}-fixture cohort and the frozen source rows`
      : callerErrors.slice(0, 3).join('; '),
  );

  add(
    'E3-VP-11',
    'the four source closures are disjoint, correctly classified and identical to the working tree',
    closureErrors.length === 0,
    closureErrors.length === 0
      ? `the ${closurePaths.shared.length} shared, ${closurePaths.producer.length} producer, ${closurePaths.verifier.length} verifier and ${closurePaths.publication.length} publication rows are disjoint and match the working tree`
      : closureErrors.slice(0, 5).join('; '),
  );

  // ---- the semantic verification of every fixture, in BOTH roots ---------------------------------------
  const fixtureVerifications: { fixtureId: string; ok: boolean }[] = [];
  const finalStates: Record<string, readonly { fixtureId: string; finalState: unknown }[]> = {};
  for (const root of ['root-a', 'root-b']) {
    const absolute = resolve(payloadRoot, `${root}/final-state.json`);
    if (!existsSync(absolute)) continue;
    const bundle = JSON.parse(readFileSync(absolute, 'utf8')) as {
      readonly fixtures: readonly { readonly fixtureId: string; finalState: unknown }[];
    };
    finalStates[root] = bundle.fixtures;
  }
  for (const root of ['root-a', 'root-b']) {
    for (const fixtureId of input.expectedFixtureIds) {
      const fixturePath = resolve(payloadRoot, `fixtures/${fixtureId}.json`);
      if (!existsSync(fixturePath)) {
        fixtureVerifications.push({ fixtureId, ok: false });
        continue;
      }
      const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as V3Fixture;
      const fixtureSchema = v3ValidateClosed(V3_FIXTURE_SCHEMA, fixture as unknown);
      const entry = (journals[root] ?? []).find((row) => row.fixtureId === fixtureId);
      if (entry === undefined) {
        fixtureVerifications.push({ fixtureId, ok: false });
        continue;
      }
      const finalStateEntry = (finalStates[root] ?? []).find((row) => row.fixtureId === fixtureId);
      const result = vVerifyFixture({
        fixture: fixture as unknown,
        events: entry.events as unknown as readonly unknown[],
        finalState: finalStateEntry === undefined ? null : (finalStateEntry.finalState as unknown),
      });
      fixtureVerifications.push({ fixtureId, ok: fixtureSchema.ok && result.ok });
    }
  }
  add(
    'E3-VP-12',
    'every fixture passes the independent verification in BOTH roots',
    fixtureVerifications.length === input.expectedFixtureIds.length * 2 &&
      fixtureVerifications.every((entry) => entry.ok),
    `the ${fixtureVerifications.length} fixture verifications of the two roots pass the independent verification`,
  );

  // ---- the candidate report counts ---------------------------------------------------------------------------
  const candidateReport = JSON.parse(
    readFileSync(resolve(payloadRoot, 'reports/candidate-report.json'), 'utf8'),
  ) as {
    readonly attempt?: string;
    readonly status?: string;
    readonly counts?: Readonly<Record<string, number>>;
    readonly hashes?: Readonly<Record<string, string>>;
  };
  const reportCount = candidateReport.counts?.['payloadFileCount'];
  const reportFixtureCount = candidateReport.counts?.['fixtureCount'];
  const reportCountsOk =
    reportCount === payloadFiles.length &&
    reportFixtureCount === input.expectedFixtureIds.length;
  add(
    'E3-VP-13',
    'the candidate report carries the exact payload file count and the exact fixture count',
    reportCountsOk,
    reportCountsOk
      ? `the report claims ${String(reportCount)} payload files and ${String(reportFixtureCount)} fixtures`
      : `the report claims ${String(reportCount)} payload files and ${String(reportFixtureCount)} fixtures instead of ${payloadFiles.length} and ${input.expectedFixtureIds.length}`,
  );
  const codexFixIdentityOk =
    input.attempt !== 'CODEX_FIX' ||
    (candidateReport.attempt === 'CODEX_FIX' &&
      candidateReport.status === 'CODEX_FIX_CANDIDATE' &&
      candidateReport.hashes?.['r1ReviewSha256'] ===
        'cf90cb5eeb7be6cdf218bc54f2ee451bb169eadbc70b2b00c495005356a5afcf' &&
      candidateReport.hashes?.['codexFixActivationReceiptSha256'] ===
        'b5b8a86a2736d0fba3a3408721fe0ccca4ff526293b3b0801f6c3b46a7a1abba' &&
      candidateReport.hashes?.['promptSha256'] === undefined &&
      candidateReport.hashes?.['prestartSha256'] === undefined &&
      candidateReport.hashes?.['activationReceiptSha256'] === undefined);
  add(
    'E3-VP-15',
    'the Codex-fix candidate report carries the exact unambiguous attempt identity',
    codexFixIdentityOk,
    codexFixIdentityOk
      ? `the candidate report carries ${String(candidateReport.attempt)}/${String(candidateReport.status)}`
      : 'the candidate report carries a stale attempt status or stale C0 hash alias',
  );

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  return {
    ok: failedCheckIds.length === 0,
    checks,
    failedCheckIds,
    payloadFileCount: payloadFiles.length,
    payloadTreeHash: publishedTreeHash,
    sha256SumsSha256,
    sealSha256,
    reservationSha256,
    observedFixtureIds: manifestIds,
    fixtureVerifications,
  };
}
