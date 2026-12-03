/**
 * ELG-E2 — the verifier's read-only verification of a sealed candidate root.
 *
 * The module accepts the sealed candidate root DIRECTLY and never writes beneath it. It
 * verifies the reservation, the seal, the canonical sums, the exact payload file set, the
 * closed schema of every artifact, the exact fixture sets in both directions, the identity
 * of the three source closures and the semantic verification of every fixture.
 *
 * It is READ ONLY by construction: it opens files for reading and it never creates, renames
 * or removes anything.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { verifierCanonicalJson } from './canonical.js';
import {
  V_CANDIDATE_REPORT_SCHEMA,
  V_COMMAND_EVIDENCE_SCHEMA,
  V_DUAL_ROOT_REPORT_SCHEMA,
  V_ENGINE_CONTRACT_SCHEMA,
  V_FALSIFICATION_MATRIX_SCHEMA,
  V_FINAL_STATE_BUNDLE_SCHEMA,
  V_FIXTURE_MANIFEST_SCHEMA,
  V_FIXTURE_SCHEMA,
  V_INPUT_MANIFEST_SCHEMA,
  V_LEGACY_REGRESSION_SCHEMA,
  V_ROOT_ARTIFACT_SCHEMA,
  V_SESSION_STATE_BUNDLE_SCHEMA,
  V_SOURCE_CLOSURES_SCHEMA,
  V_VERIFICATION_REPORT_SCHEMA,
  VSchema,
  validateClosed,
  validateEventPayload,
} from './closed-schemas.js';
import { VEvent, VFixture, VProjectedState } from './types.js';
import { E2VerificationResult, verifyE2Fixture } from './index.js';

/** One persisted source-closure manifest. */
export interface VSourceClosures {
  readonly producer: { readonly files: readonly { path: string; sha256: string }[] };
  readonly verifier: { readonly files: readonly { path: string; sha256: string }[] };
  readonly publication: { readonly files: readonly { path: string; sha256: string }[] };
}

/** Canonical backend-root-relative representation used by every source-closure comparison. */
export function canonicalSourcePath(path: string): string {
  return path.startsWith('backend/') ? path.slice('backend/'.length) : path;
}

/** Pure classification/exact-membership check shared by publication and its negative controls. */
export function sourceClosureClassificationErrors(
  sourceClosures: VSourceClosures,
  verifierSourceFiles: readonly string[],
  producerEntryPoints: readonly string[],
): string[] {
  const producerPaths = sourceClosures.producer.files.map((file) => canonicalSourcePath(file.path));
  const verifierPaths = sourceClosures.verifier.files.map((file) => canonicalSourcePath(file.path));
  const publicationPaths = sourceClosures.publication.files.map((file) => canonicalSourcePath(file.path));
  const verifierSet = new Set(verifierPaths);
  const producerSet = new Set(producerPaths);
  const publicationSet = new Set(publicationPaths);
  const errors: string[] = [];
  for (const path of producerSet) {
    if (verifierSet.has(path) || publicationSet.has(path)) {
      errors.push(`${path} appears in more than one closure`);
    }
  }
  for (const path of verifierSet) {
    if (producerSet.has(path) || publicationSet.has(path)) {
      errors.push(`${path} appears in more than one closure`);
    }
  }
  for (const path of publicationSet) {
    if (producerSet.has(path) || verifierSet.has(path)) {
      errors.push(`${path} appears in more than one closure`);
    }
  }
  for (const path of verifierSourceFiles.map(canonicalSourcePath)) {
    if (!verifierSet.has(path)) {
      errors.push(`the verifier source file ${path} is not in the verifier closure`);
    }
  }
  for (const path of producerEntryPoints.map(canonicalSourcePath)) {
    if (!producerSet.has(path)) {
      errors.push(`the producer CLI entrypoint ${path} is not in the producer closure`);
    }
  }
  for (const path of producerPaths) {
    if (path.includes('/verifier-v2/')) {
      errors.push(`${path} is a verifier source inside the producer closure`);
    }
  }
  for (const path of verifierPaths) {
    if (path.includes('/engine-v2/')) {
      errors.push(`${path} is a producer source inside the verifier closure`);
    }
  }
  return errors;
}


/**
 * The frozen fixture set of contract §5.
 *
 * The verifier declares the expected fixture set INDEPENDENTLY of the producer: it is the
 * exact set of the twelve bound diagnostic fixtures, and every fixture set of a candidate is
 * compared with it in both directions.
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

/**
 * The EXACT payload file set of contract §15.
 *
 * The verifier declares the expected file set independently: a missing file and an
 * undeclared file are both failures.
 */
export const V_EXPECTED_PAYLOAD_FILES: readonly string[] = Object.freeze([
  'contract/engine-contract.json',
  'contract/input-manifest.json',
  'contract/source-closures.json',
  'fixtures/fixture-manifest.json',
  'fixtures/active-risk.json',
  'fixtures/cash-competition.json',
  'fixtures/company-actions.json',
  'fixtures/execution-blocks.json',
  'fixtures/grid-d3-fill.json',
  'fixtures/grid-d4-fill.json',
  'fixtures/malformed-facts.json',
  'fixtures/parity-c4-base-off.json',
  'fixtures/parity-r15-base-off.json',
  'fixtures/partial-fill.json',
  'fixtures/profit-stops.json',
  'fixtures/r15-gradual-rebuild.json',
  'reports/candidate-report.json',
  'reports/command-evidence.json',
  'reports/dual-root.json',
  'reports/expected-event-verification.json',
  'reports/falsification-matrix.json',
  'reports/legacy-regression.json',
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
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly reservationSha256: string;
  readonly observedFixtureIds: readonly string[];
  readonly payloadFileCount: number;
  readonly fixtureVerifications: readonly E2VerificationResult[];
}

/** The input of the read-only verification of one sealed candidate. */
export interface VCandidateInput {
  /** the attempt root, for example `runs/ELG-E2-LEDGER/R1` */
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
      if (statSync(absolute).isDirectory()) walk(absolute);
      else found.push(relative(base, absolute).replace(/\\/gu, '/'));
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
  for (const item of observed) {
    if (!expectedSet.has(item)) failures.push(`the item ${item} is not declared`);
  }
  return { ok: failures.length === 0, failures };
}

/**
 * Verify one sealed candidate root, read only.
 *
 * The function never writes: it reads the reservation, the published directory, the sums,
 * the seal and every payload artifact, and it compares them with the frozen expectations.
 */
export function verifyPublishedCandidate(input: VCandidateInput): VCandidateVerification {
  const checks: VCandidateCheck[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };
  const failures: string[] = [];
  const fail = (checkId: string, detail: string): void => {
    failures.push(`${checkId}: ${detail}`);
  };

  // ---- the attempt root and the reservation ------------------------------------------------------
  const reservationPath = resolve(input.attemptRoot, 'ATTEMPT_RESERVATION.json');
  if (!existsSync(reservationPath)) {
    add('E2-PC-01', 'the attempt reservation exists', false, `${reservationPath} is missing`);
    return {
      ok: false,
      checks,
      failedCheckIds: checks.filter((check) => !check.ok).map((check) => check.checkId),
      payloadTreeHash: '',
      sha256SumsSha256: '',
      sealSha256: '',
      reservationSha256: '',
      observedFixtureIds: [],
      payloadFileCount: 0,
      fixtureVerifications: [],
    };
  }
  const reservationSha256 = digestOf(reservationPath);
  const reservation = JSON.parse(readFileSync(reservationPath, 'utf8')) as Record<string, unknown>;
  const reservationOk =
    reservation['stageId'] === input.stageId &&
    reservation['attempt'] === input.attempt &&
    reservation['implementationOwner'] === input.implementationOwner;
  add(
    'E2-PC-01',
    'the reservation carries the exact stage, attempt and owner',
    reservationOk,
    reservationOk
      ? `the reservation carries ${String(reservation['stageId'])}/${String(reservation['attempt'])}`
      : `the reservation carries ${String(reservation['stageId'])}/${String(reservation['attempt'])}`,
  );
  if (!reservationOk) {
    fail('E2-PC-01', 'the reservation identity differs from the expectation');
  }

  // ---- the published directory --------------------------------------------------------------------
  const children = readdirSync(input.attemptRoot)
    .filter((name) => /^[0-9a-f]{64}$/u.test(name))
    .sort();
  add(
    'E2-PC-02',
    'the attempt root carries exactly one published directory',
    children.length === 1,
    children.length === 1
      ? `the published directory is ${children[0]}`
      : `the attempt root carries ${children.length} published directories`,
  );
  if (children.length !== 1) {
    fail('E2-PC-02', 'the attempt root does not carry exactly one published directory');
    return {
      ok: false,
      checks,
      failedCheckIds: checks.filter((check) => !check.ok).map((check) => check.checkId),
      payloadTreeHash: '',
      sha256SumsSha256: '',
      sealSha256: '',
      reservationSha256,
      observedFixtureIds: [],
      payloadFileCount: 0,
      fixtureVerifications: [],
    };
  }
  const payloadRoot = resolve(input.attemptRoot, children[0]!);
  const payloadTreeHash = children[0]!;

  // ---- the observed payload files --------------------------------------------------------------------
  const observedFiles: { relativePath: string; byteLength: number; fileSha256: string }[] = [];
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
  const sorted = [...payloadFiles].sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  // The payload tree hash of the legacy publication protocol is the digest of the canonical
  // JSON of the sorted entries WITHOUT a trailing line feed.
  const recomputedTreeHash = createHash('sha256')
    .update(verifierCanonicalJson(sorted), 'utf8')
    .digest('hex');
  add(
    'E2-PC-03',
    'the payload tree hash recomputes to the published directory name',
    recomputedTreeHash === payloadTreeHash,
    `the recomputed tree hash is ${recomputedTreeHash} and the directory is ${payloadTreeHash}`,
  );
  if (recomputedTreeHash !== payloadTreeHash) {
    fail('E2-PC-03', 'the payload tree hash does not recompute');
  }

  // ---- the canonical sums ---------------------------------------------------------------------------
  const sumsContent = existsSync(sumsPath) ? readFileSync(sumsPath, 'utf8') : '';
  const sha256SumsSha256 = existsSync(sumsPath) ? digestOf(sumsPath) : '';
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
  add(
    'E2-PC-04',
    'the canonical sums are sorted, unique and exactly the observed payload set',
    sumsCanonical && sumsSet.ok && sumsDigestsMatch,
    sumsCanonical && sumsSet.ok && sumsDigestsMatch
      ? `the ${declared.size} declared payload files match the observed set`
      : `the sums are canonical=${String(sumsCanonical)} set=${String(sumsSet.ok)} digests=${String(sumsDigestsMatch)}`,
  );
  if (!(sumsCanonical && sumsSet.ok && sumsDigestsMatch)) {
    fail('E2-PC-04', 'the canonical sums do not describe the observed payload set');
  }

  // ---- the seal ---------------------------------------------------------------------------------------
  const sealSha256 = existsSync(sealPath) ? digestOf(sealPath) : '';
  const seal = existsSync(sealPath)
    ? (JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>)
    : {};
  const sealOk =
    seal['stageId'] === input.stageId &&
    seal['attempt'] === input.attempt &&
    seal['implementationOwner'] === input.implementationOwner &&
    seal['payloadTreeHash'] === payloadTreeHash &&
    seal['sha256SumsSha256'] === sha256SumsSha256 &&
    seal['payloadFileCount'] === payloadFiles.length;
  add(
    'E2-PC-05',
    'the seal carries the exact identity, tree hash, sums digest and file count',
    sealOk,
    sealOk
      ? `the seal carries the tree hash ${String(seal['payloadTreeHash'])} and ${String(seal['payloadFileCount'])} files`
      : 'the seal differs from the recomputed identity',
  );
  if (!sealOk) fail('E2-PC-05', 'the seal does not carry the recomputed identity');

  // ---- the exact payload file set ------------------------------------------------------------------------
  const fileSet = compareSets(
    input.expectedPayloadFiles,
    payloadFiles.map((entry) => entry.relativePath),
  );
  add(
    'E2-PC-06',
    'the payload file set is exactly the frozen contract set',
    fileSet.ok,
    fileSet.ok
      ? `the ${payloadFiles.length} payload files are exactly the contract set`
      : fileSet.failures.join('; '),
  );
  if (!fileSet.ok) fail('E2-PC-06', 'the payload file set is not the frozen contract set');

  // ---- the closed schemas of every artifact -----------------------------------------------------------------
  const schemaErrors: string[] = [];
  const checkSchema = (relativePath: string, schema: VSchema): void => {
    const absolute = resolve(payloadRoot, relativePath);
    if (!existsSync(absolute)) {
      schemaErrors.push(`${relativePath} is missing`);
      return;
    }
    const result = validateClosed(schema, JSON.parse(readFileSync(absolute, 'utf8')) as unknown);
    if (!result.ok) {
      schemaErrors.push(`${relativePath}: ${result.errors.slice(0, 3).join('; ')}`);
    }
  };
  checkSchema('contract/engine-contract.json', V_ENGINE_CONTRACT_SCHEMA);
  checkSchema('contract/input-manifest.json', V_INPUT_MANIFEST_SCHEMA);
  checkSchema('contract/source-closures.json', V_SOURCE_CLOSURES_SCHEMA);
  checkSchema('fixtures/fixture-manifest.json', V_FIXTURE_MANIFEST_SCHEMA);
  checkSchema('root-a/journal.json', V_ROOT_ARTIFACT_SCHEMA);
  checkSchema('root-a/final-state.json', V_FINAL_STATE_BUNDLE_SCHEMA);
  checkSchema('root-a/session-states.json', V_SESSION_STATE_BUNDLE_SCHEMA);
  checkSchema('root-b/journal.json', V_ROOT_ARTIFACT_SCHEMA);
  checkSchema('root-b/final-state.json', V_FINAL_STATE_BUNDLE_SCHEMA);
  checkSchema('root-b/session-states.json', V_SESSION_STATE_BUNDLE_SCHEMA);
  checkSchema('reports/expected-event-verification.json', V_VERIFICATION_REPORT_SCHEMA);
  checkSchema('reports/falsification-matrix.json', V_FALSIFICATION_MATRIX_SCHEMA);
  checkSchema('reports/dual-root.json', V_DUAL_ROOT_REPORT_SCHEMA);
  checkSchema('reports/legacy-regression.json', V_LEGACY_REGRESSION_SCHEMA);
  checkSchema('reports/command-evidence.json', V_COMMAND_EVIDENCE_SCHEMA);
  checkSchema('reports/candidate-report.json', V_CANDIDATE_REPORT_SCHEMA);
  add(
    'E2-PC-07',
    'every artifact validates against its closed schema',
    schemaErrors.length === 0,
    schemaErrors.length === 0
      ? 'every artifact validates against the closed schema of the verifier'
      : schemaErrors.slice(0, 5).join('; '),
  );
  if (schemaErrors.length > 0) fail('E2-PC-07', 'an artifact violates its closed schema');

  // ---- the event payloads of every journal ------------------------------------------------------------------
  const payloadSchemaErrors: string[] = [];
  for (const root of ['root-a', 'root-b']) {
    const journalPath = resolve(payloadRoot, `${root}/journal.json`);
    if (!existsSync(journalPath)) {
      payloadSchemaErrors.push(`${root}/journal.json is missing`);
      continue;
    }
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      readonly journal: readonly {
        readonly fixtureId: string;
        readonly events: readonly { kind: string; payload: unknown }[];
      }[];
    };
    for (const entry of journal.journal) {
      for (const event of entry.events) {
        const result = validateEventPayload(event.kind, event.payload);
        if (!result.ok) {
          payloadSchemaErrors.push(
            `${root}/${entry.fixtureId}/${event.kind}: ${result.errors.slice(0, 2).join('; ')}`,
          );
        }
      }
    }
  }
  add(
    'E2-PC-08',
    'every event payload of both roots validates against its closed schema',
    payloadSchemaErrors.length === 0,
    payloadSchemaErrors.length === 0
      ? 'every event payload of both roots validates'
      : payloadSchemaErrors.slice(0, 5).join('; '),
  );
  if (payloadSchemaErrors.length > 0) {
    fail('E2-PC-08', 'an event payload violates its closed schema');
  }

  // ---- the exact fixture sets -------------------------------------------------------------------------------
  const manifest = JSON.parse(
    readFileSync(resolve(payloadRoot, 'fixtures/fixture-manifest.json'), 'utf8'),
  ) as {
    readonly fixtures: readonly { readonly fixtureId: string }[];
  };
  const manifestIds = manifest.fixtures.map((entry) => entry.fixtureId);
  const fixtureFileIds = listRelativeFiles(payloadRoot, resolve(payloadRoot, 'fixtures'))
    .filter((path) => path.endsWith('.json') && !path.endsWith('fixture-manifest.json'))
    .map((path) => path.slice('fixtures/'.length, path.length - '.json'.length))
    .sort();
  const rootAJournal = JSON.parse(
    readFileSync(resolve(payloadRoot, 'root-a/journal.json'), 'utf8'),
  ) as {
    readonly journal: readonly {
      readonly fixtureId: string;
      readonly events: readonly { kind: string; payload: unknown }[];
    }[];
  };
  const rootBJournal = JSON.parse(
    readFileSync(resolve(payloadRoot, 'root-b/journal.json'), 'utf8'),
  ) as {
    readonly journal: readonly {
      readonly fixtureId: string;
      readonly events: readonly { readonly kind: string; readonly payload: unknown }[];
    }[];
  };
  const finalStateIds = (
    JSON.parse(readFileSync(resolve(payloadRoot, 'root-a/final-state.json'), 'utf8')) as {
      readonly fixtures: readonly { readonly fixtureId: string }[];
    }
  ).fixtures.map((entry) => entry.fixtureId);
  const sessionStateIds = (
    JSON.parse(readFileSync(resolve(payloadRoot, 'root-a/session-states.json'), 'utf8')) as {
      readonly fixtures: readonly { readonly fixtureId: string }[];
    }
  ).fixtures.map((entry) => entry.fixtureId);
  const rootBFinalStateIds = (
    JSON.parse(readFileSync(resolve(payloadRoot, 'root-b/final-state.json'), 'utf8')) as {
      readonly fixtures: readonly { readonly fixtureId: string }[];
    }
  ).fixtures.map((entry) => entry.fixtureId);
  const rootBSessionStateIds = (
    JSON.parse(readFileSync(resolve(payloadRoot, 'root-b/session-states.json'), 'utf8')) as {
      readonly fixtures: readonly { readonly fixtureId: string }[];
    }
  ).fixtures.map((entry) => entry.fixtureId);
  const fixtureSetChecks: [string, readonly string[]][] = [
    ['the fixture manifest', manifestIds],
    ['the fixture files', fixtureFileIds],
    ['the root-a journal', rootAJournal.journal.map((entry) => entry.fixtureId)],
    ['the root-b journal', rootBJournal.journal.map((entry) => entry.fixtureId)],
    ['the root-a final state', finalStateIds],
    ['the root-a session states', sessionStateIds],
    ['the root-b final state', rootBFinalStateIds],
    ['the root-b session states', rootBSessionStateIds],
  ];
  const fixtureSetFailures: string[] = [];
  for (const [name, observed] of fixtureSetChecks) {
    const comparison = compareSets(input.expectedFixtureIds, [...observed].sort());
    if (!comparison.ok) {
      fixtureSetFailures.push(`${name}: ${comparison.failures.join('; ')}`);
    }
  }
  add(
    'E2-PC-09',
    'every fixture set is exactly the frozen fixture set, in both directions',
    fixtureSetFailures.length === 0,
    fixtureSetFailures.length === 0
      ? `the ${input.expectedFixtureIds.length} frozen fixtures appear exactly in every set`
      : fixtureSetFailures.join(' | '),
  );
  if (fixtureSetFailures.length > 0) {
    fail('E2-PC-09', 'a fixture set differs from the frozen fixture set');
  }

  // ---- the two roots are byte identical ---------------------------------------------------------------------
  const rootDifferences: string[] = [];
  for (const name of ['journal.json', 'final-state.json', 'session-states.json']) {
    const left = digestOf(resolve(payloadRoot, `root-a/${name}`));
    const right = digestOf(resolve(payloadRoot, `root-b/${name}`));
    if (left !== right) rootDifferences.push(name);
  }
  add(
    'E2-PC-10',
    'the two published roots are byte identical',
    rootDifferences.length === 0,
    rootDifferences.length === 0
      ? 'the journal, the final state and the session states of the two roots are byte identical'
      : `the roots differ in ${rootDifferences.join(',')}`,
  );
  if (rootDifferences.length > 0) fail('E2-PC-10', 'the two published roots differ');

  // ---- the source closure identities ---------------------------------------------------------------------------
  const sourceClosures = JSON.parse(
    readFileSync(resolve(payloadRoot, 'contract/source-closures.json'), 'utf8'),
  ) as VSourceClosures;
  const producerPaths = sourceClosures.producer.files.map((file) => canonicalSourcePath(file.path));
  const verifierPaths = sourceClosures.verifier.files.map((file) => canonicalSourcePath(file.path));
  const publicationPaths = sourceClosures.publication.files.map((file) => canonicalSourcePath(file.path));
  const closureErrors = sourceClosureClassificationErrors(
    sourceClosures,
    input.verifierSourceFiles,
    input.producerEntryPoints,
  );
  for (const closure of [sourceClosures.producer, sourceClosures.verifier, sourceClosures.publication]) {
    for (const file of closure.files) {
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
  add(
    'E2-PC-11',
    'the three source closures are disjoint, correctly classified and identical to the working tree',
    closureErrors.length === 0,
    closureErrors.length === 0
      ? `the ${producerPaths.length} producer, ${verifierPaths.length} verifier and ${publicationPaths.length} publication rows are disjoint and match the working tree`
      : closureErrors.slice(0, 5).join('; '),
  );
  if (closureErrors.length > 0) fail('E2-PC-11', 'the source closures are not disjoint or not current');

  // ---- the semantic verification of every fixture, in BOTH roots ---------------------------------------
  const fixtureVerifications: E2VerificationResult[] = [];
  const rootFinalStates: Readonly<Record<string, readonly { fixtureId: string; finalState: VProjectedState }[]>> = {
    'root-a': (
      JSON.parse(readFileSync(resolve(payloadRoot, 'root-a/final-state.json'), 'utf8')) as {
        readonly fixtures: readonly { fixtureId: string; finalState: VProjectedState }[];
      }
    ).fixtures,
    'root-b': (
      JSON.parse(readFileSync(resolve(payloadRoot, 'root-b/final-state.json'), 'utf8')) as {
        readonly fixtures: readonly { fixtureId: string; finalState: VProjectedState }[];
      }
    ).fixtures,
  };
  const rootJournals: Readonly<Record<string, readonly { fixtureId: string; events: readonly { kind: string; payload: unknown }[] }[]>> = {
    'root-a': rootAJournal.journal,
    'root-b': rootBJournal.journal,
  };
  for (const root of ['root-a', 'root-b']) {
    for (const fixtureId of input.expectedFixtureIds) {
      const fixturePath = resolve(payloadRoot, `fixtures/${fixtureId}.json`);
      if (!existsSync(fixturePath)) {
        fail('E2-PC-12', `the fixture ${fixtureId} is missing from the payload`);
        continue;
      }
      const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as VFixture;
      const fixtureSchema = validateClosed(V_FIXTURE_SCHEMA, fixture as unknown);
      if (!fixtureSchema.ok) {
        fail('E2-PC-12', `the fixture ${fixtureId} violates its closed schema`);
      }
      const entry = rootJournals[root]!.find((row) => row.fixtureId === fixtureId);
      if (entry === undefined) {
        fail('E2-PC-12', `the fixture ${fixtureId} has no journal entry in ${root}`);
        continue;
      }
      const events = entry.events as unknown as VEvent[];
      const finalStateEntry = rootFinalStates[root]!.find((row) => row.fixtureId === fixtureId);
      const manifestRow = manifest.fixtures.find((row) => row.fixtureId === fixtureId);
      const vectors = manifestRow === undefined
        ? []
        : (manifestRow as unknown as { handVectors: never[] }).handVectors;
      const result = verifyE2Fixture(
        fixture,
        events,
        finalStateEntry === undefined ? null : finalStateEntry.finalState,
        vectors as never,
      );
      fixtureVerifications.push(result);
      if (!result.ok) {
        fail('E2-PC-12', `the fixture ${fixtureId} fails the expected-event verification in ${root}`);
      }
    }
  }
  add(
    'E2-PC-12',
    'every fixture passes the independent expected-event verification in BOTH roots',
    fixtureVerifications.length === input.expectedFixtureIds.length * 2 &&
      fixtureVerifications.every((result) => result.ok),
    `the ${fixtureVerifications.length} fixture verifications of the two roots pass the independent expected-event verification`,
  );

  // ---- the candidate report counts -------------------------------------------------------------------
  const candidateReport = JSON.parse(
    readFileSync(resolve(payloadRoot, 'reports/candidate-report.json'), 'utf8'),
  ) as {
    readonly counts?: Readonly<Record<string, number>>;
  };
  const reportCount = candidateReport.counts?.['payloadFileCount'];
  const reportFixtureCount = candidateReport.counts?.['fixtureCount'];
  const reportCountsOk =
    reportCount === payloadFiles.length &&
    reportFixtureCount === input.expectedFixtureIds.length;
  add(
    'E2-PC-13',
    'the candidate report carries the exact payload file count and the exact fixture count',
    reportCountsOk,
    reportCountsOk
      ? `the report claims ${String(reportCount)} payload files and ${String(reportFixtureCount)} fixtures`
      : `the report claims ${String(reportCount)} payload files and ${String(reportFixtureCount)} fixtures instead of ${payloadFiles.length} and ${input.expectedFixtureIds.length}`,
  );
  if (!reportCountsOk) fail('E2-PC-13', 'the candidate report counts differ from the observed payload');

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  return {
    ok: failedCheckIds.length === 0 && failures.length === 0,
    checks,
    failedCheckIds,
    payloadTreeHash,
    sha256SumsSha256,
    sealSha256,
    reservationSha256,
    observedFixtureIds: manifestIds,
    payloadFileCount: payloadFiles.length,
    fixtureVerifications,
  };
}
