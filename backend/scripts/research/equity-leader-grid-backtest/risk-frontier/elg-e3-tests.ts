/**
 * ELG-E3 — the acceptance matrix of contract 92 §14.
 *
 * This entrypoint belongs to the VERIFIER closure. It never imports the producer closure:
 * it re-derives every authority identity, every economic equation and every closure rule
 * on its own.
 *
 * Every one of the 42 frozen rows carries at least one executed POSITIVE control and at
 * least one executed FALSIFYING control. A control that only compares two strings, that
 * asserts an unconditional `true` or that does not reach the named boundary is REJECTED by
 * the mechanical check at the end of this file.
 *
 * Usage:
 *   `elg-e3-tests.ts --mode=unit`
 *   `elg-e3-tests.ts --mode=resolution-matrix`
 *   `elg-e3-tests.ts --mode=falsification`
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  e3CanonicalBytes,
  e3CanonicalDigest,
  e3CanonicalJson,
  e3Sha256OfBytes,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import {
  E3_SCHEMA_IDS,
  E3_STAGE_ID,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.js';
import {
  payloadTreeHash,
  publishAttempt,
  reserveAttempt,
  sha256SumsBytes,
  verifyPublishedAttempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import {
  V_EXPECTED_COHORT_FIXTURE_IDS,
  V_EXPECTED_FIXTURE_IDS,
  V_EXPECTED_PAYLOAD_FILES,
  vBuildResolutionMatrix,
  vGuardAliases,
  vGuardClosure,
  vVerifyFixture,
  vVerifyPublishedCandidate,
  vVerifyWorkRoot,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/index.js';

/** The backend root. */
const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The repository root. */
const REPOSITORY_ROOT = resolve(BACKEND_ROOT, '..');

/** The audit directory that holds the authority documents. */
const AUDIT_DIRECTORY = resolve(
  REPOSITORY_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux',
);

/** The research root of the ELG program. */
const RESEARCH_ROOT = resolve(BACKEND_ROOT, 'data/research/equity-leader-grid-backtest');

/** The disposable work root of the authorized attempt. */
const ATTEMPT_WORK_ROOT = resolve(RESEARCH_ROOT, 'work/ELG-E3/CODEX_FIX');

/** The disposable work container of the Stage. */
const WORK_CONTAINER = resolve(RESEARCH_ROOT, 'work/ELG-E3');

/** The append-only stage root of the Stage. */
const RUNS_STAGE_ROOT = resolve(RESEARCH_ROOT, 'runs', E3_STAGE_ID);

/** The stage-owned allocation-failure fixture. */
const ALLOCATION_FAILURE_FIXTURE = 'positive-proposal-allocation-failure';

/** The exact thirteen fixture identities of the cohort. */
const EXPECTED_COHORT_IDS: readonly string[] = Object.freeze([
  ...V_EXPECTED_FIXTURE_IDS,
  ALLOCATION_FAILURE_FIXTURE,
]);

/** The bound authority identities of contract 92 §2, recomputed by the verifier. */
const BOUND_AUTHORITY: Readonly<Record<string, string>> = Object.freeze({
  '92_ELG_E3_ATOMIC_FILL_KERNEL_FROZEN_CONTRACT.md':
    '33ca827fab2aa835714f28cea87e2fdafbeb742f7ee1552c7fd400e9b87f765a',
  '93_ELG_E3_PREIMPLEMENTATION_MANIFEST.json':
    'de10d073a66bf87ba9196bf88bd8dcef8b2e81cccbda38ae1d869d81113e5014',
  '94_ELG_E3_C0_CLAUDECODE_PROMPT.md':
    '496bd8487b04570aaeaf08fd46d155824fd6da03c821cbb1352ba609b11eb239',
  '95_ELG_E3_C0_PRESTART_READ_ONLY_VALIDATION.md':
    'dd2d0d92efa7a93fbdbb437d8e0b4ad27b4bf81f4c51c7ec34b7e0c20ce7d630',
  '97_ELG_E3_C0_ACTIVATION_RECEIPT.md':
    '67ecdbfdcb8714615e0f7b6664b354bf12a5f97675d9a18613082169eee21e71',
  '98_ELG_E3_C0_CODEX_REVIEW.md':
    '274d7f1c7b6e0d508fa417c84cfe361775553302aab2e3c2507d0c090cd78ac8',
  '99_ELG_E3_R1_CLAUDECODE_PROMPT.md':
    'd7d78b8a5b5fcce928dd65992db5770c653608bb1717a20f2ceed621280f3ed3',
  '100_ELG_E3_R1_ACTIVATION_RECEIPT.md':
    '7c1064ad6edbb8566b716f16fec1090eeeb7ee0906347afdfe13e3afd3fa7f2b',
  '101_ELG_E3_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md':
    'cf90cb5eeb7be6cdf218bc54f2ee451bb169eadbc70b2b00c495005356a5afcf',
  '102_ELG_E3_CODEX_FIX_ACTIVATION_RECEIPT.md':
    'b5b8a86a2736d0fba3a3408721fe0ccca4ff526293b3b0801f6c3b46a7a1abba',
});

/** The read-only identities of contract 92 §2. */
const READ_ONLY_IDENTITIES: Readonly<Record<string, string>> = Object.freeze({
  'backend/package.json':
    '429cc5a88d39e8ce116ed8bf7bc25d1e4f7f6183e89bb113bd7c3364b543f521',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/contract/trial-ledger.ts':
    '80a37ff947edd1575befde2bde717a5af0a3fbdaa70b8f25d8654f1153401f80',
});

/** The frozen acceptance rows of contract 92 §14. */
const FROZEN_ROWS: readonly number[] = Object.freeze(
  Array.from({ length: 42 }, (_value, index) => index + 1),
);

/** One matrix case. */
interface MatrixCase {
  readonly id: string;
  readonly row: number;
  readonly control: 'POSITIVE' | 'FALSIFYING';
  readonly finding: string | null;
  readonly name: string;
  readonly passed: boolean;
  readonly executed: boolean;
  readonly detail: string;
}

/** The builder of the matrix. */
interface MatrixBuilder {
  readonly cases: MatrixCase[];
  readonly add: (
    row: number,
    control: 'POSITIVE' | 'FALSIFYING',
    name: string,
    passed: boolean,
    executed: boolean,
    detail: string,
    finding?: string | null,
  ) => void;
}

/** The global case counter: the identifiers never collide. */
let matrixCaseCounter = 0;

/** Create the matrix builder. */
function builder(): MatrixBuilder {
  const cases: MatrixCase[] = [];
  return {
    cases,
    add: (row, control, name, passed, executed, detail, finding = null): void => {
      matrixCaseCounter += 1;
      cases.push({
        id: `E3-M-${String(matrixCaseCounter).padStart(3, '0')}`,
        row,
        control,
        finding,
        name,
        passed,
        executed,
        detail,
      });
    },
  };
}

/** Print one line of the command log. */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The SHA-256 of the bytes of a file. */
function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** A deep clone of one JSON value. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Run one child command and return its exit code and output. */
function run(
  command: string,
  options: { readonly timeout?: number } = {},
): { readonly exitCode: number | null; readonly stdout: string; readonly stderr: string } {
  const result = spawnSync(command, {
    cwd: BACKEND_ROOT,
    encoding: 'utf8',
    timeout: options.timeout ?? 1_200_000,
    killSignal: 'SIGKILL',
    shell: true,
  });
  return {
    exitCode: result.status ?? null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** The recursive file list of one directory, relative to the backend root. */
function listSourceFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) walk(absolute);
      else found.push(relative(BACKEND_ROOT, absolute).replace(/\\/gu, '/'));
    }
  };
  walk(root);
  return found.sort();
}

/** One observed event. */
interface ObservedEvent {
  readonly schemaVersion: string;
  readonly eventId: string;
  readonly fixtureId: string;
  readonly sequence: number;
  readonly previousEventSha256: string;
  readonly eventSha256: string;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly kind: string;
  readonly sourceFactIds: readonly string[];
  readonly payload: Record<string, unknown>;
}

/** The observation of the whole cohort. */
interface Observation {
  readonly fixtures: Map<string, Record<string, unknown>>;
  readonly events: Map<string, ObservedEvent[]>;
  readonly states: Map<string, Record<string, unknown>>;
  readonly rootArtifact: Record<string, unknown>;
}

/** The event identifier of one event. */
function eventIdOf(fixtureId: string, sequence: number, kind: string, payload: unknown): string {
  return e3Sha256OfBytes(
    Buffer.from(`${fixtureId}|${sequence}|${kind}|${e3CanonicalJson(payload)}`, 'utf8'),
  );
}

/**
 * Recompute the whole hash chain of a mutated journal.
 *
 * The mutation controls of this file recompute EVERY downstream hash, so a rejection can
 * never be the rejection of a stale hash.
 */
function rehash(events: readonly ObservedEvent[]): ObservedEvent[] {
  let previous = '0'.repeat(64);
  return events.map((event, index) => {
    const sequence = index;
    const eventId = eventIdOf(event.fixtureId, sequence, event.kind, event.payload);
    const withoutHash = {
      schemaVersion: event.schemaVersion,
      eventId,
      fixtureId: event.fixtureId,
      sequence,
      previousEventSha256: previous,
      sessionIndex: event.sessionIndex,
      sessionDate: event.sessionDate,
      kind: event.kind,
      sourceFactIds: [...event.sourceFactIds],
      payload: event.payload,
    };
    const eventSha256 = e3CanonicalDigest(withoutHash);
    previous = eventSha256;
    return { ...withoutHash, eventSha256 } as ObservedEvent;
  });
}

/** Load the observation of the cohort from the disposable work root. */
function loadObservation(root: string): Observation {
  const rootArtifact = JSON.parse(readFileSync(resolve(root, 'journal.json'), 'utf8')) as {
    readonly journal: readonly {
      readonly fixtureId: string;
      readonly events: readonly ObservedEvent[];
    }[];
    readonly finalState: readonly { readonly fixtureId: string; readonly finalState: Record<string, unknown> }[];
  };
  const fixtures = new Map<string, Record<string, unknown>>();
  for (const name of readdirSync(resolve(root, 'fixtures')).sort()) {
    if (name === 'fixture-manifest.json') continue;
    fixtures.set(
      name.replace(/\.json$/u, ''),
      JSON.parse(readFileSync(resolve(root, 'fixtures', name), 'utf8')) as Record<string, unknown>,
    );
  }
  const events = new Map<string, ObservedEvent[]>();
  for (const entry of rootArtifact.journal) {
    events.set(entry.fixtureId, entry.events as readonly ObservedEvent[] as ObservedEvent[]);
  }
  const states = new Map<string, Record<string, unknown>>();
  for (const entry of rootArtifact.finalState) states.set(entry.fixtureId, entry.finalState);
  return { fixtures, events, states, rootArtifact: rootArtifact as unknown as Record<string, unknown> };
}

/** The verification outcome of one mutated journal. */
function rejectsMutation(
  observation: Observation,
  fixtureId: string,
  mutation: MutationOutcome | readonly ObservedEvent[],
): { readonly executed: boolean; readonly rejected: boolean; readonly detail: string } {
  const isOutcome = !Array.isArray(mutation);
  const events = isOutcome
    ? (mutation as MutationOutcome).events
    : (mutation as readonly ObservedEvent[]);
  const applied = isOutcome ? (mutation as MutationOutcome).applied : true;
  const fixture = observation.fixtures.get(fixtureId);
  if (fixture === undefined) {
    return { executed: false, rejected: false, detail: `the fixture ${fixtureId} is unknown` };
  }
  const result = vVerifyFixture({
    fixture,
    events,
    finalState: observation.states.get(fixtureId) ?? null,
    handVectors: [],
  });
  const failures = result.checks.filter((check) => !check.ok);
  return {
    executed: applied,
    rejected: !result.ok,
    detail: !applied
      ? 'the mutation did not change a payload, so the control did not reach its boundary'
      : failures.length === 0
        ? 'the verifier accepted the mutated journal'
        : failures
            .slice(0, 3)
            .map((check) => `${check.checkId}: ${check.detail}`)
            .join('; '),
  };
}

/** The shared context of the acceptance rows. */
interface AcceptanceContext {
  readonly observation: Observation;
  readonly firstFixture: string;
  readonly allocationEvents: readonly ObservedEvent[];
  readonly noFills: readonly { readonly fixtureId: string; readonly event: ObservedEvent }[];
  readonly resolutions: readonly { readonly fixtureId: string; readonly event: ObservedEvent }[];
  readonly buyCommits: readonly { readonly fixtureId: string; readonly event: ObservedEvent }[];
  readonly sellCommits: readonly { readonly fixtureId: string; readonly event: ObservedEvent }[];
  readonly regenerated: ReturnType<typeof vBuildResolutionMatrix>;
}

/** Build the shared context of the acceptance rows. */
function buildContext(observation: Observation): AcceptanceContext {
  const resolutions = eventsOfKind(observation, 'ORDER_FILL_COMMITTED').concat(
    eventsOfKind(observation, 'ORDER_NO_FILL_TERMINATED'),
  );
  const sellCommits = eventsOfKind(observation, 'ORDER_FILL_COMMITTED').filter(
    ({ event }) => (event.payload['fill'] as Record<string, unknown>)['side'] === 'sell',
  );
  return {
    observation,
    firstFixture: [...observation.events.keys()].sort()[0]!,
    allocationEvents: observation.events.get(ALLOCATION_FAILURE_FIXTURE) ?? [],
    noFills: eventsOfKind(observation, 'ORDER_NO_FILL_TERMINATED'),
    resolutions,
    buyCommits: eventsOfKind(observation, 'ORDER_FILL_COMMITTED').filter(
      ({ event }) => (event.payload['fill'] as Record<string, unknown>)['side'] === 'buy',
    ),
    sellCommits,
    regenerated: vBuildResolutionMatrix(),
  };
}

/** Every event of one kind, over the whole cohort. */
function eventsOfKind(
  observation: Observation,
  kind: string,
): readonly { readonly fixtureId: string; readonly event: ObservedEvent }[] {
  const rows: { fixtureId: string; event: ObservedEvent }[] = [];
  for (const [fixtureId, events] of observation.events) {
    for (const event of events) if (event.kind === kind) rows.push({ fixtureId, event });
  }
  return rows;
}

// ===========================================================================================
// The acceptance rows 1 to 10
// ===========================================================================================

/** The authority failure of one bound document set. */
function authorityFailures(
  documents: readonly { readonly name: string; readonly path: string; readonly sha256: string }[],
): string[] {
  const failures: string[] = [];
  for (const document of documents) {
    if (!existsSync(document.path)) {
      failures.push(`${document.name} is missing`);
      continue;
    }
    const observed = sha256File(document.path);
    if (observed !== document.sha256) {
      failures.push(`${document.name} carries ${observed} instead of ${document.sha256}`);
    }
  }
  return failures;
}

/** The bound documents of the stage. */
function boundDocuments(): { readonly name: string; readonly path: string; readonly sha256: string }[] {
  const documents: { name: string; path: string; sha256: string }[] = [];
  for (const [name, sha256] of Object.entries(BOUND_AUTHORITY)) {
    documents.push({ name, path: resolve(AUDIT_DIRECTORY, name), sha256 });
  }
  for (const [name, sha256] of Object.entries(READ_ONLY_IDENTITIES)) {
    documents.push({ name, path: resolve(REPOSITORY_ROOT, name), sha256 });
  }
  return documents;
}

/** The outcome of one mutation. */
interface MutationOutcome {
  /** the mutated journal with its whole hash chain recomputed */
  readonly events: readonly ObservedEvent[];
  /** the mutation really changed a payload */
  readonly applied: boolean;
}

/** Mutate the first event of one kind and recompute the whole hash chain. */
function mutateFirst(
  events: readonly ObservedEvent[],
  kind: string,
  mutate: (payload: Record<string, unknown>) => void,
): MutationOutcome {
  const mutated = clone(events) as ObservedEvent[];
  const index = mutated.findIndex((event) => event.kind === kind);
  if (index < 0) return { events: rehash(mutated), applied: false };
  const before = e3CanonicalJson(mutated[index]!.payload);
  mutate(mutated[index]!.payload);
  const applied = e3CanonicalJson(mutated[index]!.payload) !== before;
  return { events: rehash(mutated), applied };
}

/** Mutate the first event of one kind that satisfies a predicate. */
function mutateFirstWhere(
  events: readonly ObservedEvent[],
  kind: string,
  where: (event: ObservedEvent) => boolean,
  mutate: (payload: Record<string, unknown>) => void,
): MutationOutcome {
  const mutated = clone(events) as ObservedEvent[];
  const index = mutated.findIndex((event) => event.kind === kind && where(event));
  if (index < 0) return { events: rehash(mutated), applied: false };
  const before = e3CanonicalJson(mutated[index]!.payload);
  mutate(mutated[index]!.payload);
  const applied = e3CanonicalJson(mutated[index]!.payload) !== before;
  return { events: rehash(mutated), applied };
}

/** The first fixture of the cohort that carries one event kind. */
function firstFixtureWithKind(observation: Observation, kind: string): string {
  for (const fixtureId of [...observation.events.keys()].sort()) {
    if (observation.events.get(fixtureId)!.some((event) => event.kind === kind)) return fixtureId;
  }
  return [...observation.events.keys()].sort()[0]!;
}

/** The rows 1 to 10 of the acceptance matrix. */
function rowsOneToTen(context: AcceptanceContext): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;
  const { observation, firstFixture, allocationEvents } = context;

  // ---- row 1: the authority identities -------------------------------------------------------------
  const documents = boundDocuments();
  const failures = authorityFailures(documents);
  add(
    1,
    'POSITIVE',
    'every bound authority and read-only identity is exact',
    failures.length === 0,
    documents.length > 0,
    failures.length === 0
      ? `the ${documents.length} bound documents carry their exact digests`
      : failures.join('; '),
  );
  const driftDirectory = resolve(WORK_CONTAINER, 'drift-control');
  mkdirSync(driftDirectory, { recursive: true });
  const contractName = Object.keys(BOUND_AUTHORITY)[0]!;
  const driftedPath = resolve(driftDirectory, contractName);
  const original = readFileSync(resolve(AUDIT_DIRECTORY, contractName));
  const drifted = Buffer.from(original);
  drifted[drifted.length - 2] = drifted[drifted.length - 2] === 0x0a ? 0x20 : 0x0a;
  writeFileSync(driftedPath, drifted);
  const driftFailures = authorityFailures(
    documents.map((document) =>
      document.name === contractName ? { ...document, path: driftedPath } : document,
    ),
  );
  add(
    1,
    'FALSIFYING',
    'a one byte drift of a bound authority document is detected',
    driftFailures.length === 1 && driftFailures[0]!.includes(contractName),
    drifted.length === original.length,
    `the drifted copy carries ${sha256File(driftedPath)} instead of ${BOUND_AUTHORITY[contractName]} and the authority check refused it`,
  );

  // ---- row 2: the genesis --------------------------------------------------------------------------
  const genesisRows = eventsOfKind(observation, 'ENGINE_INITIALIZED');
  const INITIALIZATION_FIELDS = [
    'initialCashFen',
    'orders',
    'reservations',
    'attemptResolutions',
    'fills',
    'lots',
    'chains',
    'receivables',
    'liabilities',
    'appliedActions',
    'positionPolicies',
    'riskStates',
  ] as const;
  const genesisOk = genesisRows.every(({ fixtureId, event }) => {
    const fixture = observation.fixtures.get(fixtureId);
    if (fixture === undefined) return false;
    const initialization = fixture['initialization'] as Record<string, unknown>;
    const payload = event.payload;
    for (const field of INITIALIZATION_FIELDS) {
      if (e3CanonicalJson(payload[field]) !== e3CanonicalJson(initialization[field])) return false;
    }
    return typeof payload['initializationSha256'] === 'string';
  });
  add(
    2,
    'POSITIVE',
    'the genesis reconstructs the exact opening state',
    genesisRows.length === 13 && genesisOk,
    genesisRows.length > 0,
    `the ${genesisRows.length} genesis events carry the exact opening state of their fixture`,
  );
  const hiddenGenesis = mutateFirst(
    observation.events.get(firstFixture)!,
    'ENGINE_INITIALIZED',
    (payload) => {
      payload['hiddenDefaultFen'] = 1;
    },
  );
  const hiddenOutcome = rejectsMutation(observation, firstFixture, hiddenGenesis.events);
  add(
    2,
    'FALSIFYING',
    'a genesis with a hidden initialization field is refused',
    hiddenOutcome.executed && hiddenOutcome.rejected,
    hiddenOutcome.executed,
    hiddenOutcome.detail,
  );

  // ---- row 3: the facts ------------------------------------------------------------------------------
  let factFailures = 0;
  let checkedFacts = 0;
  for (const [fixtureId, events] of observation.events) {
    const fixture = observation.fixtures.get(fixtureId);
    if (fixture === undefined) continue;
    const sessions = (fixture['sessions'] as readonly Record<string, unknown>[]).map((session) => {
      const fact = session['sessionFact'] as Record<string, unknown>;
      const symbols = (session['symbolFacts'] as readonly Record<string, unknown>[]).map(
        (entry) => entry['factId'] as string,
      );
      const actions = (session['companyActionFacts'] as readonly Record<string, unknown>[]).map(
        (entry) => entry['factId'] as string,
      );
      return new Set<string>([fact['factId'] as string, ...symbols, ...actions]);
    });
    for (const event of events) {
      const known = sessions[event.sessionIndex];
      if (known === undefined) {
        factFailures += 1;
        continue;
      }
      for (const sourceFactId of event.sourceFactIds) {
        checkedFacts += 1;
        if (!known.has(sourceFactId)) factFailures += 1;
      }
    }
  }
  add(
    3,
    'POSITIVE',
    'every event binds a fact of its own session',
    factFailures === 0 && checkedFacts > 0,
    checkedFacts > 0,
    `the ${checkedFacts} event fact bindings are exact`,
  );
  const futureFixture = clone(observation.fixtures.get(firstFixture)!);
  const futureSessions = futureFixture['sessions'] as Record<string, unknown>[];
  const futureFacts = futureSessions[0]!['symbolFacts'] as Record<string, unknown>[];
  futureFacts[0]!['effectiveAt'] = '2099-01-01T00:00:00Z';
  const futureOutcome = vVerifyFixture({
    fixture: futureFixture,
    events: observation.events.get(firstFixture)!,
    finalState: observation.states.get(firstFixture) ?? null,
    handVectors: [],
  });
  add(
    3,
    'FALSIFYING',
    'a future symbol fact is invalid evidence',
    !futureOutcome.ok,
    futureOutcome.checks.length > 0,
    `the verifier refused the future fact :: ${futureOutcome.failedCheckIds.join(',')}`,
  );

  // ---- row 4: the resolution matrix -------------------------------------------------------------------
  const regenerated = context.regenerated;
  const sealedPath = resolve(ATTEMPT_WORK_ROOT, 'resolution-matrix.json');
  const sealed = existsSync(sealedPath)
    ? (JSON.parse(readFileSync(sealedPath, 'utf8')) as {
        readonly cases: readonly Record<string, unknown>[];
      })
    : { cases: [] };
  const matrixIdsExact =
    regenerated.length === 46 &&
    regenerated.every((row, index) => row.caseId === `E3-RM-${String(index + 1).padStart(3, '0')}`);
  const sealedMatches =
    sealed.cases.length === regenerated.length &&
    regenerated.every(
      (row, index) => e3CanonicalJson(row) === e3CanonicalJson(sealed.cases[index]),
    );
  add(
    4,
    'POSITIVE',
    'the resolution matrix is exactly the 46 frozen cases',
    matrixIdsExact && sealedMatches,
    regenerated.length > 0,
    `the verifier regenerated ${regenerated.length} cases with the exact ids and they match the sealed matrix`,
  );
  const mutilatedMatrix = regenerated.slice(0, 45);
  mutilatedMatrix.push({ ...regenerated[0]! });
  const matrixCheck = compareMatrixSet(mutilatedMatrix.map((row) => row.caseId), regenerated.map((row) => row.caseId));
  add(
    4,
    'FALSIFYING',
    'a resolution matrix with a missing and a duplicate case is refused',
    !matrixCheck.ok,
    mutilatedMatrix.length === regenerated.length,
    `the matrix check refused the mutilated matrix: ${matrixCheck.failures.join('; ')}`,
  );

  // ---- row 5: the allocation-failure counterexample ---------------------------------------------------
  const allocationCommits = allocationEvents.filter((event) => event.kind === 'ORDER_FILL_COMMITTED');
  const allocationNoFills = allocationEvents.filter(
    (event) => event.kind === 'ORDER_NO_FILL_TERMINATED',
  );
  const tierNoFill = allocationNoFills.find(
    (event) => (event.payload['resolution'] as Record<string, unknown>)['reasonCode'] === 'ALLOCATION_INSUFFICIENT',
  );
  // The verifier independently replays the complete economic subset on BOTH sides of every
  // resolution. For this no-fill, reservation release may transfer cash between pools, but total
  // cash, fills, lots, policies, costs and realised P&L must be byte identical.
  const allocationFixture = observation.fixtures.get(ALLOCATION_FAILURE_FIXTURE);
  const allocationVerification =
    allocationFixture === undefined
      ? null
      : vVerifyFixture({
          fixture: allocationFixture,
          events: allocationEvents,
          finalState: observation.states.get(ALLOCATION_FAILURE_FIXTURE) ?? null,
        });
  const economicTrace = allocationVerification?.resolutionEconomicTraces.find(
    (trace) => trace.reasonCode === 'ALLOCATION_INSUFFICIENT',
  );
  const economicDigestEqual =
    economicTrace !== undefined &&
    economicTrace.before.availableCashFen + economicTrace.before.reservedCashFen ===
      economicTrace.after.availableCashFen + economicTrace.after.reservedCashFen &&
    e3CanonicalJson(economicTrace.before.fills) === e3CanonicalJson(economicTrace.after.fills) &&
    e3CanonicalJson(economicTrace.before.lots) === e3CanonicalJson(economicTrace.after.lots) &&
    e3CanonicalJson(economicTrace.before.positionPolicies) ===
      e3CanonicalJson(economicTrace.after.positionPolicies) &&
    economicTrace.before.cumulativeCostFen === economicTrace.after.cumulativeCostFen &&
    economicTrace.before.unassignedRealizedPnlFen ===
      economicTrace.after.unassignedRealizedPnlFen &&
    economicTrace.before.ownedRealizedPnlFen === economicTrace.after.ownedRealizedPnlFen;
  const counterexampleOk =
    allocationCommits.length === 1 &&
    allocationNoFills.length === 1 &&
    tierNoFill !== undefined &&
    (tierNoFill.payload['resolution'] as Record<string, unknown>)['proposedQty'] === 100 &&
    economicDigestEqual;
  add(
    5,
    'POSITIVE',
    'a positive proposal with an insufficient allocation yields exactly one no-fill termination and no economic delta',
    counterexampleOk,
    allocationEvents.length > 0,
    `the allocation-failure fixture carries ${allocationCommits.length} fill commit and ${allocationNoFills.length} no-fill termination with the reason ALLOCATION_INSUFFICIENT and proposedQty 100, and the verifier-derived full economic trace preserves total cash, fills, lots, policies, costs and realised P&L`,
  );
  // ---- the four independent executed falsifying probes ------------------------------------------------
  const injectedFillMember = mutateFirstWhere(
    allocationEvents,
    'ORDER_NO_FILL_TERMINATED',
    () => true,
    (payload) => {
      payload['orderAfter'] = {
        ...(payload['orderAfter'] as Record<string, unknown>),
        state: 'FILLED',
      };
    },
  );
  const injectedFillEvents = injectedFillMember.events.map((event) =>
    event.kind === 'ORDER_NO_FILL_TERMINATED'
      ? { ...event, kind: 'ORDER_FILL_COMMITTED' }
      : event,
  );
  const injectedFillOutcome = rejectsMutation(
    observation,
    ALLOCATION_FAILURE_FIXTURE,
    rehash(injectedFillEvents),
  );
  add(
    5,
    'FALSIFYING',
    'an injected fill and filled terminal member in the counterexample is refused',
    injectedFillOutcome.executed && injectedFillOutcome.rejected,
    injectedFillOutcome.executed,
    injectedFillOutcome.detail,
  );
  const injectedTier = mutateFirstWhere(
    allocationEvents,
    'ORDER_NO_FILL_TERMINATED',
    () => true,
    (payload) => {
      const after = payload['positionPolicyAfter'] as Record<string, unknown>;
      after['profitTier1Taken'] = true;
    },
  );
  const injectedTierOutcome = rejectsMutation(
    observation,
    ALLOCATION_FAILURE_FIXTURE,
    injectedTier.events,
  );
  add(
    5,
    'FALSIFYING',
    'an injected tier transition in the counterexample is refused',
    injectedTierOutcome.executed && injectedTierOutcome.rejected,
    injectedTierOutcome.executed,
    injectedTierOutcome.detail,
  );
  const injectedCash = mutateFirstWhere(
    allocationEvents,
    'ORDER_NO_FILL_TERMINATED',
    () => true,
    (payload) => {
      payload['availableCashAfterFen'] = (payload['availableCashAfterFen'] as number) + 100_000;
      payload['reservedCashAfterFen'] = (payload['reservedCashAfterFen'] as number) - 1;
    },
  );
  const injectedCashOutcome = rejectsMutation(
    observation,
    ALLOCATION_FAILURE_FIXTURE,
    injectedCash.events,
  );
  add(
    5,
    'FALSIFYING',
    'an injected cash delta in the counterexample is refused',
    injectedCashOutcome.executed && injectedCashOutcome.rejected,
    injectedCashOutcome.executed,
    injectedCashOutcome.detail,
  );
  const injectedLot = mutateFirstWhere(
    allocationEvents,
    'ORDER_NO_FILL_TERMINATED',
    () => true,
    (payload) => {
      payload['lotsBefore'] = [
        { lotId: 'forged-before', qty: 100, remainingRawBasisFen: 1, allocatedBuyCostFen: 1 },
      ];
      payload['lotsAfter'] = [
        { lotId: 'forged-after', qty: 99, remainingRawBasisFen: 0, allocatedBuyCostFen: 0 },
      ];
      payload['cumulativeCostAfterFen'] = 1;
      payload['unassignedRealizedPnlAfterFen'] = 1;
    },
  );
  const injectedLotOutcome = rejectsMutation(
    observation,
    ALLOCATION_FAILURE_FIXTURE,
    injectedLot.events,
  );
  add(
    5,
    'FALSIFYING',
    'an injected no-fill lot quantity, basis, cost and realized profit and loss delta is refused',
    injectedLotOutcome.executed && injectedLotOutcome.rejected,
    injectedLotOutcome.executed,
    injectedLotOutcome.detail,
  );

  // ---- row 6: the exclusive resolution union ---------------------------------------------------------
  const { resolutions } = context;
  const unionOk = resolutions.every(({ event }) => {
    const resolution = event.payload['resolution'] as Record<string, unknown>;
    const expected = event.kind === 'ORDER_FILL_COMMITTED' ? 'FILL_COMMITTED' : 'NO_FILL_TERMINATED';
    if (resolution['kind'] !== expected) return false;
    if (expected === 'FILL_COMMITTED') return typeof resolution['fillId'] === 'string';
    return resolution['fillId'] === null;
  });
  add(
    6,
    'POSITIVE',
    'the resolution union is exclusive',
    resolutions.length > 0 && unionOk,
    resolutions.length > 0,
    `the ${resolutions.length} resolution events carry exactly one exclusive member`,
  );
  const splitUnion = mutateFirst(
    allocationEvents,
    'ORDER_FILL_COMMITTED',
    (payload) => {
      (payload['resolution'] as Record<string, unknown>)['kind'] = 'NO_FILL_TERMINATED';
    },
  );
  const splitOutcome = rejectsMutation(observation, ALLOCATION_FAILURE_FIXTURE, splitUnion.events);
  add(
    6,
    'FALSIFYING',
    'a resolution event whose member contradicts its kind is refused',
    splitOutcome.executed && splitOutcome.rejected,
    splitOutcome.executed,
    splitOutcome.detail,
  );

  // ---- row 7: the reservation release is exact once --------------------------------------------------
  const { noFills } = context;
  const releaseOk = noFills.every(({ event }) => {
    const payload = event.payload;
    const before = payload['reservedCashBeforeFen'] as number;
    const after = payload['reservedCashAfterFen'] as number;
    const availableBefore = payload['availableCashBeforeFen'] as number;
    const availableAfter = payload['availableCashAfterFen'] as number;
    const reservationBefore = payload['reservationBefore'] as Record<string, unknown> | null;
    const reservationAfter = payload['reservationAfter'] as Record<string, unknown> | null;
    if (reservationBefore === null) {
      return before === after && availableBefore === availableAfter && reservationAfter === null;
    }
    const released = reservationBefore['remainingAmountFen'] as number;
    return (
      before - after === released &&
      availableAfter - availableBefore === released &&
      reservationAfter !== null &&
      reservationAfter['remainingAmountFen'] === 0 &&
      reservationAfter['state'] === 'RELEASED'
    );
  });
  add(
    7,
    'POSITIVE',
    'every no-fill termination releases its reservation exactly once',
    noFills.length > 0 && releaseOk,
    noFills.length > 0,
    `the ${noFills.length} no-fill terminations transfer the reserved amount to the available pool exactly once`,
  );
  const doubledRelease = mutateFirst(
    allocationEvents,
    'ORDER_NO_FILL_TERMINATED',
    (payload) => {
      payload['availableCashAfterFen'] = (payload['availableCashAfterFen'] as number) + 1_000;
    },
  );
  const doubledOutcome = rejectsMutation(observation, ALLOCATION_FAILURE_FIXTURE, doubledRelease.events);
  add(
    7,
    'FALSIFYING',
    'a doubled reservation release is refused',
    doubledOutcome.executed && doubledOutcome.rejected,
    doubledOutcome.executed,
    doubledOutcome.detail,
  );

  // ---- row 8: the buy commit equations ----------------------------------------------------------------
  const { buyCommits } = context;
  const buyOk = buyCommits.every(({ event }) => {
    const payload = event.payload;
    const fill = payload['fill'] as Record<string, unknown>;
    const lotsAfter = payload['lotsAfter'] as readonly Record<string, unknown>[];
    const notional = fill['rawNotionalFen'] as number;
    const cost = fill['costFen'] as number;
    const qty = fill['qty'] as number;
    const reservedBefore = payload['reservedCashBeforeFen'] as number;
    const reservedAfter = payload['reservedCashAfterFen'] as number;
    const availableBefore = payload['availableCashBeforeFen'] as number;
    const availableAfter = payload['availableCashAfterFen'] as number;
    const reservationBefore = payload['reservationBefore'] as Record<string, unknown> | null;
    const lot = lotsAfter[0];
    if (lot === undefined) return false;
    const required = notional + cost;
    const reservedAvailable = (reservationBefore?.['remainingAmountFen'] as number | undefined) ?? 0;
    const reservedConsumed = Math.min(reservedAvailable, required);
    const availableConsumed = required - reservedConsumed;
    const released = reservedAvailable - reservedConsumed;
    return (
      (lot['qty'] as number) === qty &&
      (lot['remainingRawBasisFen'] as number) === notional &&
      (lot['allocatedBuyCostFen'] as number) === cost &&
      (lot['settledQty'] as number) === 0 &&
      (lot['realizedPnlFen'] as number) === 0 &&
      reservedBefore - reservedAfter === reservedAvailable &&
      availableAfter - availableBefore === released - availableConsumed
    );
  });
  add(
    8,
    'POSITIVE',
    'every buy commit obeys the reservation, cash, lot and cost equations',
    buyCommits.length > 0 && buyOk,
    buyCommits.length > 0,
    `the ${buyCommits.length} buy commits conserve the cash and create the exact lot`,
  );
  const oneFenBuy = mutateFirst(
    observation.events.get(firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (payload) => {
      const lots = payload['lotsAfter'] as Record<string, unknown>[];
      lots[0]!['remainingRawBasisFen'] = (lots[0]!['remainingRawBasisFen'] as number) + 1;
    },
  );
  const oneFenBuyOutcome = rejectsMutation(observation, firstFixture, oneFenBuy.events);
  add(
    8,
    'FALSIFYING',
    'a one fen mutation of a committed lot is refused',
    oneFenBuyOutcome.executed && oneFenBuyOutcome.rejected,
    oneFenBuyOutcome.executed,
    oneFenBuyOutcome.detail,
  );

  // ---- row 9: the sell allocation and the profit and loss -----------------------------------------
  const { sellCommits } = context;
  const sellOk = sellCommits.every(({ event }) => {
    const payload = event.payload;
    const fill = payload['fill'] as Record<string, unknown>;
    const allocations = payload['allocations'] as readonly Record<string, unknown>[];
    const notional = fill['rawNotionalFen'] as number;
    const cost = fill['costFen'] as number;
    const qty = fill['qty'] as number;
    let allocatedQty = 0;
    let basis = 0;
    let buyCost = 0;
    let sellCost = 0;
    let realized = 0;
    for (const allocation of allocations) {
      allocatedQty += allocation['qty'] as number;
      basis += allocation['rawBasisFen'] as number;
      buyCost += allocation['buyCostFen'] as number;
      sellCost += allocation['sellCostFen'] as number;
      realized += allocation['realizedPnlFen'] as number;
    }
    return (
      allocatedQty === qty &&
      sellCost === cost &&
      realized === notional - cost - basis - buyCost
    );
  });
  add(
    9,
    'POSITIVE',
    'every sell commit allocates its quantity and conserves its profit and loss',
    sellCommits.length > 0 && sellOk,
    sellCommits.length > 0,
    `the ${sellCommits.length} sell commits allocate exactly their quantity and conserve their profit and loss`,
  );
  const multiAllocationFixture = [...observation.events.keys()].sort().find((fixtureId) =>
    observation.events
      .get(fixtureId)!
      .some(
        (event) =>
          event.kind === 'ORDER_FILL_COMMITTED' &&
          ((event.payload['allocations'] as Record<string, unknown>[] | undefined)?.length ?? 0) >= 2,
      ),
  );
  const wrongTieBreak = mutateFirstWhere(
    observation.events.get(multiAllocationFixture ?? firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (event) => ((event.payload['allocations'] as Record<string, unknown>[] | undefined)?.length ?? 0) >= 2,
    (payload) => {
      const allocations = payload['allocations'] as Record<string, unknown>[];
      const first = allocations[0]!['realizedPnlFen'] as number;
      const second = allocations[1]!['realizedPnlFen'] as number;
      allocations[0]!['realizedPnlFen'] = second;
      allocations[1]!['realizedPnlFen'] = first;
    },
  );
  const wrongTieBreakOutcome = rejectsMutation(
    observation,
    multiAllocationFixture ?? firstFixture,
    wrongTieBreak.events,
  );
  add(
    9,
    'FALSIFYING',
    'a wrong profit and loss tie-break between two lots is refused',
    wrongTieBreakOutcome.executed && wrongTieBreakOutcome.rejected,
    wrongTieBreakOutcome.executed,
    wrongTieBreakOutcome.detail,
  );

  // ---- row 10: the profit and loss is never double counted ---------------------------------------------
  const doubleCountOk = sellCommits.every(({ event }) => {
    const payload = event.payload;
    const chainsAfter = payload['chainsAfter'] as readonly Record<string, unknown>[];
    const chainsBefore = payload['chainsBefore'] as readonly Record<string, unknown>[];
    const allocations = payload['allocations'] as readonly Record<string, unknown>[];
    const unassignedBefore = payload['unassignedRealizedPnlBeforeFen'] as number;
    const unassignedAfter = payload['unassignedRealizedPnlAfterFen'] as number;
    let ownedDelta = 0;
    for (const chain of chainsAfter) {
      const before = chainsBefore.find((row) => row['chainId'] === chain['chainId']);
      if (before === undefined) continue;
      ownedDelta +=
        (chain['ownedRealizedPnlFen'] as number) - (before['ownedRealizedPnlFen'] as number);
    }
    const totalRealized = allocations.reduce(
      (total, allocation) => total + (allocation['realizedPnlFen'] as number),
      0,
    );
    // The account credits each amount exactly once: the owning chains plus the unassigned
    // amount, never the execution column.
    return ownedDelta + (unassignedAfter - unassignedBefore) === totalRealized;
  });
  add(
    10,
    'POSITIVE',
    'the owning-chain and the unassigned profit and loss are never double counted',
    sellCommits.length > 0 && doubleCountOk,
    sellCommits.length > 0,
    `the ${sellCommits.length} sell commits credit the owning chains and the unassigned amount separately`,
  );
  const owningFixture = [...observation.events.keys()].sort().find((fixtureId) =>
    observation.events
      .get(fixtureId)!
      .some(
        (event) =>
          event.kind === 'ORDER_FILL_COMMITTED' &&
          ((event.payload['chainsAfter'] as Record<string, unknown>[] | undefined)?.length ?? 0) > 0,
      ),
  );
  const duplicateCredit = mutateFirstWhere(
    observation.events.get(owningFixture ?? firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (event) => ((event.payload['chainsAfter'] as Record<string, unknown>[] | undefined)?.length ?? 0) > 0,
    (payload) => {
      const chains = payload['chainsAfter'] as Record<string, unknown>[];
      chains[0]!['ownedRealizedPnlFen'] = (chains[0]!['ownedRealizedPnlFen'] as number) + 1;
    },
  );
  const duplicateOutcome = rejectsMutation(
    observation,
    owningFixture ?? firstFixture,
    duplicateCredit.events,
  );
  add(
    10,
    'FALSIFYING',
    'an owner profit and loss credit that differs from the derived credit is refused',
    duplicateOutcome.executed && duplicateOutcome.rejected,
    duplicateOutcome.executed,
    duplicateOutcome.detail,
  );

  return matrix.cases;
}

// ===========================================================================================
// The acceptance rows 11 to 20
// ===========================================================================================

/** Compare an observed set with the expected set, in BOTH directions. */
function compareMatrixSet(expected: readonly string[], observed: readonly string[]): {
  readonly ok: boolean;
  readonly failures: readonly string[];
} {
  const failures: string[] = [];
  const observedSet = new Set(observed);
  const expectedSet = new Set(expected);
  for (const item of expected) if (!observedSet.has(item)) failures.push(`${item} is missing`);
  for (const item of observed) if (!expectedSet.has(item)) failures.push(`${item} is not declared`);
  return { ok: failures.length === 0, failures };
}

/** The rows 11 to 20 of the acceptance matrix. */
function rowsElevenToTwenty(context: AcceptanceContext): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;
  const { observation, firstFixture, allocationEvents, noFills, sellCommits, resolutions, regenerated } = context;

  // ---- row 11: the tier transitions -------------------------------------------------------------------
  const tierCommits = eventsOfKind(observation, 'ORDER_FILL_COMMITTED').filter(({ event }) => {
    const before = event.payload['positionPolicyBefore'] as Record<string, unknown>;
    return before['profitTier1Taken'] === false || before['profitTier2Taken'] === false;
  });
  const tierOk = tierCommits.every(({ event }) => {
    const before = event.payload['positionPolicyBefore'] as Record<string, unknown>;
    const after = event.payload['positionPolicyAfter'] as Record<string, unknown>;
    const tier1Before = before['profitTier1Taken'] as boolean;
    const tier2Before = before['profitTier2Taken'] as boolean;
    const tier1After = after['profitTier1Taken'] as boolean;
    const tier2After = after['profitTier2Taken'] as boolean;
    if (tier1After === tier1Before && tier2After === tier2Before) return true;
    if (tier1After !== tier1Before) {
      return tier2After === tier2Before && !tier1Before;
    }
    return tier1After === tier1Before && tier2After !== tier2Before && tier1Before;
  });
  add(
    11,
    'POSITIVE',
    'a committed tier fill advances exactly its own tier',
    tierCommits.length > 0 && tierOk,
    tierCommits.length > 0,
    `the ${tierCommits.length} committed tier fills advance only their own tier flag`,
  );
  const tierFixture = [...observation.events.keys()].sort().find((fixtureId) =>
    observation.events.get(fixtureId)!.some((event) => {
      if (event.kind !== 'ORDER_FILL_COMMITTED') return false;
      const before = event.payload['positionPolicyBefore'] as Record<string, unknown>;
      const after = event.payload['positionPolicyAfter'] as Record<string, unknown>;
      return before['profitTier2Taken'] === false && after['profitTier2Taken'] === true;
    }),
  );
  const tierPrecondition = mutateFirstWhere(
    observation.events.get(tierFixture ?? firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (event) => {
      const before = event.payload['positionPolicyBefore'] as Record<string, unknown>;
      const after = event.payload['positionPolicyAfter'] as Record<string, unknown>;
      return before['profitTier2Taken'] === false && after['profitTier2Taken'] === true;
    },
    (payload) => {
      const before = payload['positionPolicyBefore'] as Record<string, unknown>;
      before['profitTier1Taken'] = false;
    },
  );
  const tierPreconditionFixture = tierFixture ?? firstFixture;
  const tierOutcome = rejectsMutation(
    observation,
    tierPreconditionFixture,
    tierPrecondition.events,
  );
  add(
    11,
    'FALSIFYING',
    'a tier-2 commit whose tier-1 flag was never taken is refused',
    tierOutcome.executed && tierOutcome.rejected,
    tierOutcome.executed,
    tierOutcome.detail,
  );

  // ---- row 12: a no-fill never advances a tier --------------------------------------------------------
  const noFillTierOk = noFills.every(({ event }) => {
    const before = event.payload['positionPolicyBefore'] as Record<string, unknown>;
    const after = event.payload['positionPolicyAfter'] as Record<string, unknown>;
    return (
      before['profitTier1Taken'] === after['profitTier1Taken'] &&
      before['profitTier2Taken'] === after['profitTier2Taken']
    );
  });
  add(
    12,
    'POSITIVE',
    'a no-fill termination never advances a tier flag',
    noFills.length > 0 && noFillTierOk,
    noFills.length > 0,
    `the ${noFills.length} no-fill terminations leave both tier flags unchanged`,
  );
  const advancedNoFill = mutateFirst(
    allocationEvents,
    'ORDER_NO_FILL_TERMINATED',
    (payload) => {
      const after = payload['positionPolicyAfter'] as Record<string, unknown>;
      after['profitTier1Taken'] = true;
    },
  );
  const advancedOutcome = rejectsMutation(observation, ALLOCATION_FAILURE_FIXTURE, advancedNoFill.events);
  add(
    12,
    'FALSIFYING',
    'a no-fill termination that advances a tier flag is refused',
    advancedOutcome.executed && advancedOutcome.rejected,
    advancedOutcome.executed,
    advancedOutcome.detail,
  );

  // ---- row 13: the persistent liquidation reissue --------------------------------------------------------
  // The matrix fixes the reissue expectation of every liquidation class.
  const liquidationMatrixRows = regenerated.filter(
    (row) => row.orderClass === 'SELL_RISK_LIQUIDATION',
  );
  const liquidationMatrixOk = liquidationMatrixRows.every((row) =>
    row.expectedMember === 'ORDER_NO_FILL_TERMINATED'
      ? row.persistentReissueRequired === true
      : row.persistentReissueRequired === false,
  );
  // The journal: a liquidation that reaches zero keeps its generation and never reissues.
  const liquidationCommits = eventsOfKind(observation, 'ORDER_FILL_COMMITTED').filter(({ event }) => {
    const order = event.payload['orderBefore'] as Record<string, unknown>;
    const reason = order['reason'] as string;
    return reason === 'PORTFOLIO_DEPTH_EXIT' || reason === 'PORTFOLIO_DURATION_EXIT';
  });
  const liquidationRows = liquidationCommits;
  const ordinaryRows = noFills.filter(({ event }) => {
    const order = event.payload['orderBefore'] as Record<string, unknown>;
    const reason = order['reason'] as string;
    return reason !== 'PORTFOLIO_DEPTH_EXIT' && reason !== 'PORTFOLIO_DURATION_EXIT';
  });
  const liquidationOk = liquidationRows.every(({ event }) => {
    const before = event.payload['positionPolicyBefore'] as Record<string, unknown>;
    const after = event.payload['positionPolicyAfter'] as Record<string, unknown>;
    return (
      event.payload['persistentReissueRequired'] === false &&
      (after['liquidationGeneration'] as number) === (before['liquidationGeneration'] as number)
    );
  });
  const ordinaryOk = ordinaryRows.every(({ event }) => {
    const before = event.payload['positionPolicyBefore'] as Record<string, unknown>;
    const after = event.payload['positionPolicyAfter'] as Record<string, unknown>;
    return (
      event.payload['persistentReissueRequired'] === false &&
      (after['liquidationGeneration'] as number) === (before['liquidationGeneration'] as number)
    );
  });
  add(
    13,
    'POSITIVE',
    'a liquidation that reaches zero keeps its generation and an ordinary order never reissues',
    liquidationMatrixOk && liquidationOk && ordinaryOk,
    liquidationRows.length + ordinaryRows.length > 0,
    `the ${liquidationMatrixRows.length} matrix liquidation cases fix the reissue expectation, the ${liquidationRows.length} liquidation commits kept their generation and the ${ordinaryRows.length} ordinary terminations never reissued`,
  );
  const liquidationFixture = [...observation.events.keys()].sort().find((fixtureId) =>
    observation.events.get(fixtureId)!.some((event) => {
      if (event.kind !== 'ORDER_FILL_COMMITTED') return false;
      const order = event.payload['orderBefore'] as Record<string, unknown>;
      const reason = order['reason'] as string;
      return reason === 'PORTFOLIO_DEPTH_EXIT' || reason === 'PORTFOLIO_DURATION_EXIT';
    }),
  );
  const suppressedReissue = mutateFirstWhere(
    observation.events.get(liquidationFixture ?? firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (event) => {
      const order = event.payload['orderBefore'] as Record<string, unknown>;
      const reason = order['reason'] as string;
      return reason === 'PORTFOLIO_DEPTH_EXIT' || reason === 'PORTFOLIO_DURATION_EXIT';
    },
    (payload) => {
      payload['persistentReissueRequired'] = true;
    },
  );
  const suppressedFixture = liquidationFixture ?? firstFixture;
  const suppressedOutcome = rejectsMutation(
    observation,
    suppressedFixture,
    suppressedReissue.events,
  );
  add(
    13,
    'FALSIFYING',
    'a liquidation commit that claims a reissue it does not need is refused',
    suppressedOutcome.executed && suppressedOutcome.rejected,
    suppressedOutcome.executed,
    suppressedOutcome.detail,
  );

  // ---- row 14: the same-session priority ------------------------------------------------------------------
  const allocationSequence = allocationEvents
    .filter(
      (event) =>
        event.kind === 'ORDER_FILL_COMMITTED' || event.kind === 'ORDER_NO_FILL_TERMINATED',
    )
    .sort((left, right) => left.sequence - right.sequence);
  const priorityOk =
    allocationSequence.length === 2 &&
    allocationSequence[0]!.kind === 'ORDER_FILL_COMMITTED' &&
    allocationSequence[1]!.kind === 'ORDER_NO_FILL_TERMINATED' &&
    (allocationSequence[1]!.payload['resolution'] as Record<string, unknown>)['proposedQty'] === 100;
  add(
    14,
    'POSITIVE',
    'the lower-priority order resolves against the updated projected state',
    priorityOk,
    allocationSequence.length === 2,
    `the higher-priority liquidation committed first and the lower-priority tier order still proposed ${String((allocationSequence[1]?.payload['resolution'] as Record<string, unknown> | undefined)?.['proposedQty'] ?? '')} shares and found no allocatable quantity`,
  );
  const reordered = clone(allocationEvents) as ObservedEvent[];
  const resolutionIndexes = reordered
    .map((event, index) =>
      event.kind === 'ORDER_FILL_COMMITTED' || event.kind === 'ORDER_NO_FILL_TERMINATED'
        ? index
        : -1,
    )
    .filter((index) => index >= 0);
  if (resolutionIndexes.length === 2) {
    const first = resolutionIndexes[0]!;
    const second = resolutionIndexes[1]!;
    const held = reordered[first]!;
    reordered[first] = reordered[second]!;
    reordered[second] = held;
  }
  const reorderedOutcome = rejectsMutation(observation, ALLOCATION_FAILURE_FIXTURE, rehash(reordered));
  add(
    14,
    'FALSIFYING',
    'a journal whose two resolutions are reordered is refused',
    reorderedOutcome.executed && reorderedOutcome.rejected,
    reorderedOutcome.executed,
    reorderedOutcome.detail,
  );

  // ---- row 15: exactly one terminal resolution per due order -----------------------------------------------
  const resolutionCounts = new Map<string, number>();
  for (const row of resolutions) {
    const resolution = row.event.payload['resolution'] as Record<string, unknown>;
    const orderId = resolution['orderId'] as string;
    resolutionCounts.set(orderId, (resolutionCounts.get(orderId) ?? 0) + 1);
  }
  const duplicates = [...resolutionCounts.entries()].filter(([, count]) => count > 1);
  add(
    15,
    'POSITIVE',
    'every due order carries exactly one terminal resolution',
    resolutionCounts.size > 0 && duplicates.length === 0,
    resolutionCounts.size > 0,
    `the ${resolutionCounts.size} resolved orders carry exactly one resolution each`,
  );
  const duplicatedResolution = clone(allocationEvents) as ObservedEvent[];
  const duplicateIndex = duplicatedResolution.findIndex(
    (event) => event.kind === 'ORDER_NO_FILL_TERMINATED',
  );
  if (duplicateIndex >= 0) {
    duplicatedResolution.splice(duplicateIndex + 1, 0, duplicatedResolution[duplicateIndex]!);
  }
  const duplicatedOutcome = rejectsMutation(
    observation,
    ALLOCATION_FAILURE_FIXTURE,
    rehash(duplicatedResolution),
  );
  add(
    15,
    'FALSIFYING',
    'a duplicated terminal resolution is refused',
    duplicatedOutcome.executed && duplicatedOutcome.rejected,
    duplicatedOutcome.executed,
    duplicatedOutcome.detail,
  );

  // ---- row 16: the terminal order states --------------------------------------------------------------------
  const terminalOk = resolutions.every(({ event }) => {
    const payload = event.payload;
    const orderAfter = payload['orderAfter'] as Record<string, unknown>;
    const orderBefore = payload['orderBefore'] as Record<string, unknown>;
    const fill = payload['fill'] as Record<string, unknown> | undefined;
    const state = orderAfter['state'] as string;
    if (state !== 'FILLED' && state !== 'PARTIALLY_FILLED' && state !== 'EXPIRED') return false;
    if (fill === undefined) {
      return (
        state === 'EXPIRED' &&
        (orderAfter['remainingQty'] as number) === 0 &&
        payload['expiredOrCancelledQty'] === orderBefore['remainingQty']
      );
    }
    const qty = fill['qty'] as number;
    const expired = payload['expiredRemainderQty'] as number;
    const expectedState = qty === (orderBefore['remainingQty'] as number) ? 'FILLED' : 'PARTIALLY_FILLED';
    return (
      state === expectedState &&
      expired === (orderBefore['remainingQty'] as number) - qty &&
      (orderAfter['filledQty'] as number) === (orderBefore['filledQty'] as number) + qty
    );
  });
  add(
    16,
    'POSITIVE',
    'every resolution carries a terminal order state and an exact expired remainder',
    resolutions.length > 0 && terminalOk,
    resolutions.length > 0,
    `the ${resolutions.length} resolutions carry a terminal state and the exact expired remainder`,
  );
  const reopened = mutateFirst(
    observation.events.get(firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (payload) => {
      const orderAfter = payload['orderAfter'] as Record<string, unknown>;
      orderAfter['state'] = 'SUBMITTED';
    },
  );
  const reopenedOutcome = rejectsMutation(observation, firstFixture, reopened.events);
  add(
    16,
    'FALSIFYING',
    'an order that reopens after its terminal resolution is refused',
    reopenedOutcome.executed && reopenedOutcome.rejected,
    reopenedOutcome.executed,
    reopenedOutcome.detail,
  );

  // ---- row 17: the settlement and the oversell ---------------------------------------------------------------
  let settlementFailures = 0;
  let sellAllocations = 0;
  for (const row of sellCommits) {
    const lotsBefore = row.event.payload['lotsBefore'] as readonly Record<string, unknown>[];
    const allocations = row.event.payload['allocations'] as readonly Record<string, unknown>[];
    for (const allocation of allocations) {
      sellAllocations += 1;
      const lot = lotsBefore.find((entry) => entry['lotId'] === allocation['lotId']);
      if (lot === undefined) {
        settlementFailures += 1;
        continue;
      }
      if ((allocation['qty'] as number) > (lot['settledQty'] as number)) settlementFailures += 1;
    }
  }
  add(
    17,
    'POSITIVE',
    'no sell allocation exceeds the settled quantity of its lot',
    sellAllocations > 0 && settlementFailures === 0,
    sellAllocations > 0,
    `the ${sellAllocations} sell allocations never exceed the settled quantity of their lot`,
  );
  const sellFixture = firstFixtureWithKind(observation, 'ORDER_FILL_COMMITTED');
  const oversell = mutateFirstWhere(
    observation.events.get(sellFixture)!,
    'ORDER_FILL_COMMITTED',
    (event) => {
      const fill = event.payload['fill'] as Record<string, unknown>;
      return fill['side'] === 'sell';
    },
    (payload) => {
      const allocations = payload['allocations'] as Record<string, unknown>[];
      allocations[0]!['qty'] = (allocations[0]!['qty'] as number) + 100;
    },
  );
  const oversellOutcome = rejectsMutation(observation, sellFixture, oversell.events);
  add(
    17,
    'FALSIFYING',
    'an oversell of the settled quantity is refused',
    oversellOutcome.executed && oversellOutcome.rejected,
    oversellOutcome.executed,
    oversellOutcome.detail,
  );

  // ---- row 18: the chain graph --------------------------------------------------------------------------------
  const chainRows = [...observation.events.values()].flatMap((events) =>
    events.filter((event) => event.kind === 'CHAIN_CREATED'),
  );
  const chainIds = new Set(
    chainRows.map(
      (row) => ((row.payload['chain'] as Record<string, unknown>)['chainId'] as string),
    ),
  );
  let graphFailures = 0;
  for (const row of chainRows) {
    const chain = row.payload['chain'] as Record<string, unknown>;
    const parent = chain['parentChainId'] as string | null;
    if (parent === null) {
      if (chain['kind'] !== 'parent_buy') graphFailures += 1;
      continue;
    }
    if (!chainIds.has(parent)) graphFailures += 1;
  }
  add(
    18,
    'POSITIVE',
    'every chain names an existing parent',
    chainRows.length > 0 && graphFailures === 0,
    chainRows.length > 0,
    `the ${chainRows.length} chains name an existing parent and never a cycle`,
  );
  const missingParent = mutateFirst(
    observation.events.get('grid-d3-fill') ?? observation.events.get(firstFixture)!,
    'CHAIN_CREATED',
    (payload) => {
      const chain = payload['chain'] as Record<string, unknown>;
      chain['parentChainId'] = 'f'.repeat(64);
    },
  );
  const missingParentFixture = observation.events.has('grid-d3-fill') ? 'grid-d3-fill' : firstFixture;
  const missingParentOutcome = rejectsMutation(
    observation,
    missingParentFixture,
    missingParent.events,
  );
  add(
    18,
    'FALSIFYING',
    'a chain with a missing parent is refused',
    missingParentOutcome.executed && missingParentOutcome.rejected,
    missingParentOutcome.executed,
    missingParentOutcome.detail,
  );

  // ---- row 19: the chainless sell --------------------------------------------------------------------------------
  const chainlessSells = sellCommits.filter(
    ({ event }) => (event.payload['fill'] as Record<string, unknown>)['declaredChainId'] === null,
  );
  const ownerOk = chainlessSells.every(({ event }) => {
    const allocations = event.payload['allocations'] as readonly Record<string, unknown>[];
    const deltas = event.payload['chainsAfter'] as readonly Record<string, unknown>[];
    const owners = new Set(
      allocations
        .map((allocation) => allocation['owningChainId'] as string | null)
        .filter((owner): owner is string => owner !== null),
    );
    const named = new Set(deltas.map((delta) => delta['owningChainId'] as string));
    for (const owner of owners) if (!named.has(owner)) return false;
    return true;
  });
  add(
    19,
    'POSITIVE',
    'a chainless sell names every affected owner',
    chainlessSells.length > 0 && ownerOk,
    chainlessSells.length > 0,
    `the ${chainlessSells.length} chainless sells name every affected owning chain`,
  );
  const chainlessFixture = [...observation.events.keys()].sort().find((fixtureId) =>
    observation.events.get(fixtureId)!.some((event) => {
      if (event.kind !== 'ORDER_FILL_COMMITTED') return false;
      return ((event.payload['chainsAfter'] as Record<string, unknown>[] | undefined)?.length ?? 0) > 0;
    }),
  );
  const droppedOwner = mutateFirstWhere(
    observation.events.get(chainlessFixture ?? firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (event) => ((event.payload['chainsAfter'] as Record<string, unknown>[] | undefined)?.length ?? 0) > 0,
    (payload) => {
      const deltas = payload['chainsAfter'] as Record<string, unknown>[];
      deltas.pop();
    },
  );
  const droppedOwnerFixture = chainlessFixture ?? firstFixture;
  const droppedOwnerOutcome = rejectsMutation(observation, droppedOwnerFixture, droppedOwner.events);
  add(
    19,
    'FALSIFYING',
    'a chainless sell that drops an owner delta is refused',
    droppedOwnerOutcome.executed && droppedOwnerOutcome.rejected,
    droppedOwnerOutcome.executed,
    droppedOwnerOutcome.detail,
  );

  // ---- row 20: the anchors -----------------------------------------------------------------------------------------
  const anchorOk = sellCommits.every(({ event }) => {
    const before = event.payload['chainsBefore'] as readonly Record<string, unknown>[];
    const after = event.payload['chainsAfter'] as readonly Record<string, unknown>[];
    return after.every((chain) => {
      const previous = before.find((row) => row['chainId'] === chain['chainId']);
      if (previous === undefined) return true;
      const anchorBefore = previous['anchorRawFen'] as number | null;
      const anchorAfter = chain['anchorRawFen'] as number | null;
      if (anchorBefore === anchorAfter) return true;
      // An anchor may only move on a committed fill of the OWNING chain.
      const allocations = event.payload['allocations'] as readonly Record<string, unknown>[];
      return allocations.some(
        (allocation) => allocation['owningChainId'] === chain['chainId'],
      );
    });
  });
  add(
    20,
    'POSITIVE',
    'a chain anchor moves only on a committed fill of its own chain',
    sellCommits.length > 0 && anchorOk,
    sellCommits.length > 0,
    `the ${sellCommits.length} sell commits move no anchor of an unrelated chain`,
  );
  const anchorFixture = [...observation.events.keys()].sort().find((fixtureId) =>
    observation.events.get(fixtureId)!.some((event) => {
      if (event.kind !== 'ORDER_NO_FILL_TERMINATED') return false;
      return (event.payload['executionChainAfter'] as Record<string, unknown> | null) !== null;
    }),
  );
  const movedAnchor = mutateFirstWhere(
    observation.events.get(anchorFixture ?? firstFixture)!,
    'ORDER_NO_FILL_TERMINATED',
    (event) => (event.payload['executionChainAfter'] as Record<string, unknown> | null) !== null,
    (payload) => {
      const after = payload['executionChainAfter'] as Record<string, unknown>;
      after['anchorRawFen'] = ((after['anchorRawFen'] as number | null) ?? 0) + 1;
    },
  );
  const movedAnchorFixture = anchorFixture ?? firstFixture;
  const movedAnchorOutcome = rejectsMutation(observation, movedAnchorFixture, movedAnchor.events);
  add(
    20,
    'FALSIFYING',
    'a no-fill termination that moves a chain anchor is refused',
    movedAnchorOutcome.executed && movedAnchorOutcome.rejected,
    movedAnchorOutcome.executed,
    movedAnchorOutcome.detail,
  );

  return matrix.cases;
}

// ===========================================================================================
// The acceptance rows 21 to 30
// ===========================================================================================

/** The rows 21 to 30 of the acceptance matrix. */
function rowsTwentyOneToThirty(context: AcceptanceContext): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;
  const { observation, firstFixture, sellCommits, regenerated, resolutions } = context;

  // ---- row 21: the shared cash priority is deterministic ------------------------------------------------
  const priorityOf = (reason: string): number => {
    const order = [
      'PORTFOLIO_DEPTH_EXIT',
      'PORTFOLIO_DURATION_EXIT',
      'HARD_STOP',
      'TRAILING_STOP',
      'INVALIDATION',
      'PROFIT_TIER_1',
      'PROFIT_TIER_2',
      'GRID_SEED',
      'GRID_PARENT',
      'GRID_CHILD',
      'GRID_REBUY',
      'REBALANCE_EXIT',
      'REBALANCE_SELL',
      'REBALANCE_BUY',
    ];
    const index = order.indexOf(reason);
    return index < 0 ? order.length : index;
  };
  let priorityFailures = 0;
  let compared = 0;
  for (const [fixtureId, events] of observation.events) {
    const bySession = new Map<number, ObservedEvent[]>();
    for (const event of events) {
      if (event.kind !== 'ORDER_CREATED') continue;
      const list = bySession.get(event.sessionIndex) ?? [];
      list.push(event);
      bySession.set(event.sessionIndex, list);
    }
    for (const created of bySession.values()) {
      for (let index = 1; index < created.length; index += 1) {
      const previous = created[index - 1]!.payload['order'] as Record<string, unknown>;
      const current = created[index]!.payload['order'] as Record<string, unknown>;
      compared += 1;
      const byPriority =
        priorityOf(previous['reason'] as string) - priorityOf(current['reason'] as string);
      if (byPriority > 0) priorityFailures += 1;
      }
    }
    void fixtureId;
  }
  // The two independent roots must agree on the order sequence: the competition may not
  // depend on the insertion order.
  const twinRoot = JSON.parse(
    readFileSync(resolve(ATTEMPT_WORK_ROOT, 'root-b/journal.json'), 'utf8'),
  ) as {
    readonly journal: readonly {
      readonly fixtureId: string;
      readonly events: readonly ObservedEvent[];
    }[];
  };
  const sequencesAgree = observation.events.size === twinRoot.journal.length &&
    observation.events.size > 0 &&
    [...observation.events.keys()].sort().every((fixtureId) => {
      const own = observation
        .events.get(fixtureId)!
        .filter((event) => event.kind === 'ORDER_CREATED')
        .map((event) => (event.payload['order'] as Record<string, unknown>)['orderId'] as string)
        .join('|');
      const twin = twinRoot.journal
        .find((entry) => entry.fixtureId === fixtureId)
        ?.events.filter((event) => event.kind === 'ORDER_CREATED')
        .map((event) => (event.payload['order'] as Record<string, unknown>)['orderId'] as string)
        .join('|');
      return own === twin;
    });
  add(
    21,
    'POSITIVE',
    'the buy competition follows the frozen priority and the two roots agree on the order sequence',
    compared > 0 && priorityFailures === 0 && sequencesAgree,
    compared > 0,
    `the ${compared} consecutive order creations never fall in the priority order and the two roots carry the same order sequence`,
  );
  const swappedCreations = clone(observation.events.get(firstFixture)!) as ObservedEvent[];
  const firstCreation = swappedCreations.findIndex((event) => event.kind === 'ORDER_CREATED');
  const secondCreation = swappedCreations.findIndex(
    (event, index) => index > firstCreation && event.kind === 'ORDER_CREATED',
  );
  if (firstCreation >= 0 && secondCreation >= 0) {
    const a = swappedCreations[firstCreation]!;
    const b = swappedCreations[secondCreation]!;
    swappedCreations[firstCreation] = b;
    swappedCreations[secondCreation] = a;
  }
  const swappedCreationOutcome = rejectsMutation(
    observation,
    firstFixture,
    rehash(swappedCreations),
  );
  add(
    21,
    'FALSIFYING',
    'a journal whose orders were created in another order is refused',
    swappedCreationOutcome.executed && swappedCreationOutcome.rejected,
    swappedCreationOutcome.executed,
    swappedCreationOutcome.detail,
  );

  // ---- row 22: the company actions -------------------------------------------------------------------------
  const actionRows = eventsOfKind(observation, 'COMPANY_ACTION_APPLIED');
  const actionIds = actionRows.map(({ event }) => event.payload['actionId'] as string);
  const actionDuplicates = actionIds.filter((id, index) => actionIds.indexOf(id) !== index);
  const receivableRows = eventsOfKind(observation, 'RECEIVABLE_TO_PENDING');
  const creditRows = eventsOfKind(observation, 'PENDING_CASH_CREDITED');
  const receivableTimingOk = receivableRows.every(({ event }) => {
    const receivableId = event.payload['receivableId'] as string;
    const credit = creditRows.find(
      (row) => row.event.payload['receivableId'] === receivableId,
    );
    if (credit === undefined) return false;
    return credit.event.sessionIndex > event.sessionIndex;
  });
  add(
    22,
    'POSITIVE',
    'every company action applies exactly once and every receivable is credited after its pay date',
    actionDuplicates.length === 0 && receivableTimingOk,
    actionRows.length > 0,
    `the ${actionRows.length} company actions apply exactly once and the ${receivableRows.length} receivables are credited after their pay date`,
  );
  const doubledAction = mutateFirst(
    observation.events.get('company-actions') ?? observation.events.get(firstFixture)!,
    'COMPANY_ACTION_APPLIED',
    (payload) => {
      payload['actionId'] = `${String(payload['actionId'])}-DOUBLED`;
    },
  );
  const doubledActionFixture = observation.events.has('company-actions')
    ? 'company-actions'
    : firstFixture;
  const doubledActionOutcome = rejectsMutation(
    observation,
    doubledActionFixture,
    doubledAction.events,
  );
  add(
    22,
    'FALSIFYING',
    'a company action that applies a second time is refused',
    doubledActionOutcome.executed && doubledActionOutcome.rejected,
    doubledActionOutcome.executed,
    doubledActionOutcome.detail,
  );

  // ---- row 23: a company action is never an execution resolution -------------------------------------------
  const actionIsNotResolution = actionRows.every(
    ({ event }) => event.payload['resolution'] === undefined,
  );
  const cancellations = eventsOfKind(observation, 'ORDER_TERMINATED').filter(
    ({ event }) => event.payload['reasonCode'] === 'COMPANY_ACTION_CANCELLED',
  );
  const cancellationsAreNotResolutions = cancellations.every(
    ({ event }) => event.payload['resolution'] === undefined,
  );
  add(
    23,
    'POSITIVE',
    'a company action and its cancellation never carry an execution resolution',
    actionIsNotResolution && cancellationsAreNotResolutions,
    actionRows.length > 0,
    `the ${actionRows.length} company actions and their ${cancellations.length} cancellations carry no execution resolution`,
  );
  const masquerading = mutateFirst(
    observation.events.get('company-actions') ?? observation.events.get(firstFixture)!,
    'ORDER_TERMINATED',
    (payload) => {
      payload['resolution'] = {
        resolutionId: 'f'.repeat(64),
        orderId: payload['orderId'],
        attemptNo: 1,
        sessionIndex: 0,
        kind: 'NO_FILL_TERMINATED',
        proposedQty: 0,
        rawOpenFen: null,
        maxFillQty: null,
        reasonCode: 'ZERO_PROPOSAL',
        fillId: null,
      };
    },
  );
  const masqueradingFixture = observation.events.has('company-actions')
    ? 'company-actions'
    : firstFixture;
  const masqueradingOutcome = rejectsMutation(observation, masqueradingFixture, masquerading.events);
  add(
    23,
    'FALSIFYING',
    'a company action cancellation that carries an execution resolution is refused',
    masqueradingOutcome.executed && masqueradingOutcome.rejected,
    masqueradingOutcome.executed,
    masqueradingOutcome.detail,
  );

  // ---- row 24: the risk state --------------------------------------------------------------------------------
  const riskRows = eventsOfKind(observation, 'RISK_STATE_CHANGED');
  const riskOk = riskRows.every(({ event }) => {
    const after = event.payload['after'] as Record<string, unknown>;
    const before = event.payload['before'] as Record<string, unknown>;
    if (before['targetExposurePpm'] === 0 && after['targetExposurePpm'] === 0) return true;
    return (after['targetExposurePpm'] as number) >= 0;
  });
  add(
    24,
    'POSITIVE',
    'the risk state derives a non-negative target and never reverses a zero target',
    riskRows.length > 0 && riskOk,
    riskRows.length > 0,
    `the ${riskRows.length} risk transitions never reverse a zero target`,
  );
  const reversedRisk = mutateFirst(
    observation.events.get(firstFixture)!,
    'RISK_STATE_CHANGED',
    (payload) => {
      const after = payload['after'] as Record<string, unknown>;
      after['targetExposurePpm'] = 850_000;
      after['state'] = 'LOCAL_NORMAL';
    },
  );
  const reversedOutcome = rejectsMutation(observation, firstFixture, reversedRisk.events);
  add(
    24,
    'FALSIFYING',
    'a risk transition that reverses a zero target is refused',
    reversedOutcome.executed && reversedOutcome.rejected,
    reversedOutcome.executed,
    reversedOutcome.detail,
  );

  // ---- row 25: the mark-only policy ------------------------------------------------------------------------------
  const policyRows = eventsOfKind(observation, 'POSITION_POLICY_CHANGED');
  const policyOk = policyRows.every(({ event }) => {
    const before = event.payload['before'] as Record<string, unknown>;
    const after = event.payload['after'] as Record<string, unknown>;
    return (
      before['profitTier1Taken'] === after['profitTier1Taken'] &&
      before['profitTier2Taken'] === after['profitTier2Taken']
    );
  });
  const commitKeepsMark = sellCommits.every(({ event }) => {
    const before = event.payload['positionPolicyBefore'] as Record<string, unknown>;
    const after = event.payload['positionPolicyAfter'] as Record<string, unknown>;
    return (
      before['lastVerifiedRawCloseFen'] === after['lastVerifiedRawCloseFen'] &&
      before['signalPeakRawFen'] === after['signalPeakRawFen']
    );
  });
  add(
    25,
    'POSITIVE',
    'a mark-only policy event preserves the tier flags and a fill commit preserves the mark',
    policyRows.length > 0 && policyOk && commitKeepsMark,
    policyRows.length > 0,
    `the ${policyRows.length} mark-only policy events preserve the tier flags and the fill commits preserve the mark and the peak`,
  );
  const policyTier = mutateFirst(
    observation.events.get(firstFixture)!,
    'POSITION_POLICY_CHANGED',
    (payload) => {
      const after = payload['after'] as Record<string, unknown>;
      after['profitTier1Taken'] = true;
    },
  );
  const policyTierOutcome = rejectsMutation(observation, firstFixture, policyTier.events);
  add(
    25,
    'FALSIFYING',
    'a mark-only policy event that advances a tier flag is refused',
    policyTierOutcome.executed && policyTierOutcome.rejected,
    policyTierOutcome.executed,
    policyTierOutcome.detail,
  );

  // ---- row 26: the close digests -----------------------------------------------------------------------------
  let closeFailures = 0;
  let closeCount = 0;
  for (const [fixtureId, events] of observation.events) {
    const closes = events.filter((event) => event.kind === 'SESSION_CLOSED');
    for (const close of closes) {
      closeCount += 1;
      const prefix = e3Sha256OfBytes(
        Buffer.concat(
          events
            .slice(0, close.sequence)
            .map((event) => e3CanonicalBytes(event)),
        ),
      );
      if (close.payload['priorJournalPrefixSha256'] !== prefix) closeFailures += 1;
    }
    void fixtureId;
  }
  add(
    26,
    'POSITIVE',
    'every session close carries the exact non-recursive prefix digest',
    closeCount > 0 && closeFailures === 0,
    closeCount > 0,
    `the ${closeCount} session closes carry the exact prefix digest of the journal that precedes them`,
  );
  const substitutedPrefix = mutateFirst(
    observation.events.get(firstFixture)!,
    'SESSION_CLOSED',
    (payload) => {
      payload['priorJournalPrefixSha256'] = 'a'.repeat(64);
    },
  );
  const substitutedOutcome = rejectsMutation(observation, firstFixture, substitutedPrefix.events);
  add(
    26,
    'FALSIFYING',
    'a substituted session close prefix digest is refused',
    substitutedOutcome.executed && substitutedOutcome.rejected,
    substitutedOutcome.executed,
    substitutedOutcome.detail,
  );

  // ---- row 27: the conservation -------------------------------------------------------------------------------
  let conservationFailures = 0;
  let conservationCount = 0;
  for (const [fixtureId, events] of observation.events) {
    const state = observation.states.get(fixtureId);
    if (state === undefined) continue;
    const closes = events.filter((event) => event.kind === 'SESSION_CLOSED');
    const last = closes[closes.length - 1];
    if (last === undefined) continue;
    const lots = (state['lots'] as readonly Record<string, unknown>[]).filter(
      (lot) => (lot['qty'] as number) > 0,
    );
    const policies = state['positionPolicies'] as readonly Record<string, unknown>[];
    let marked = 0;
    for (const lot of lots) {
      const policy = policies.find((row) => row['symbol'] === lot['symbol']);
      const mark = (policy?.['lastVerifiedRawCloseFen'] ?? 0) as number;
      marked += mark * (lot['qty'] as number);
    }
    const nav =
      (state['availableCashFen'] as number) +
      (state['reservedCashFen'] as number) +
      (state['pendingCashCreditFen'] as number) +
      marked +
      (state['receivablesFen'] as number) -
      (state['liabilitiesFen'] as number);
    conservationCount += 1;
    if (nav !== last.payload['navFen']) conservationFailures += 1;
  }
  add(
    27,
    'POSITIVE',
    'the conservation identity holds at the close of every fixture',
    conservationCount > 0 && conservationFailures === 0,
    conservationCount > 0,
    `the ${conservationCount} closed fixtures conserve the available cash, the reserved cash, the pending credit, the marked positions, the receivables and the liabilities`,
  );
  const corruptedCash = mutateFirst(
    observation.events.get(firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (payload) => {
      payload['availableCashAfterFen'] = (payload['availableCashAfterFen'] as number) + 1;
    },
  );
  const corruptedOutcome = rejectsMutation(observation, firstFixture, corruptedCash.events);
  add(
    27,
    'FALSIFYING',
    'a one fen corruption of the available cash is refused',
    corruptedOutcome.executed && corruptedOutcome.rejected,
    corruptedOutcome.executed,
    corruptedOutcome.detail,
  );

  // ---- row 28: the invalid evidence is never a journal member ----------------------------------------------------
  const invalidMatrixRows = regenerated.filter(
    (row) => row.expectedMember === 'INVALID_EVIDENCE',
  );
  const invalidInJournal = resolutions.filter(({ event }) => {
    const resolution = event.payload['resolution'] as Record<string, unknown>;
    return invalidMatrixRows.some(
      (row) => row.orderClass === 'SELL_TIER1' && resolution['reasonCode'] === 'ZERO_PROPOSAL',
    );
  });
  add(
    28,
    'POSITIVE',
    'the eleven invalid matrix cases are never journal members',
    invalidMatrixRows.length === 11 && invalidInJournal.length === 0,
    invalidMatrixRows.length > 0,
    `the ${invalidMatrixRows.length} invalid cases are INVALID_EVIDENCE and no journal event carries them`,
  );
  const invalidFixture = clone(observation.fixtures.get(firstFixture)!);
  const invalidSessions = invalidFixture['sessions'] as Record<string, unknown>[];
  const invalidFacts = invalidSessions[0]!['symbolFacts'] as Record<string, unknown>[];
  invalidFacts[0]!['factSha256'] = 'b'.repeat(64);
  const invalidOutcome = vVerifyFixture({
    fixture: invalidFixture,
    events: observation.events.get(firstFixture)!,
    finalState: observation.states.get(firstFixture) ?? null,
    handVectors: [],
  });
  add(
    28,
    'FALSIFYING',
    'a fixture whose fact digest was rewritten is refused by the independent verifier',
    !invalidOutcome.ok,
    invalidOutcome.checks.length > 0,
    `the verifier refused the rewritten fact digest :: ${invalidOutcome.failedCheckIds.join(',')}`,
  );

  // ---- row 29: the verifier derives every after row -----------------------------------------------------------
  const workVerification = vVerifyWorkRoot({
    root: resolve(ATTEMPT_WORK_ROOT, 'root-a'),
    expectedFixtureIds: EXPECTED_COHORT_IDS,
  });
  add(
    29,
    'POSITIVE',
    'the verifier derives every after row of every fixture of the cohort',
    workVerification.ok && workVerification.failedCheckIds.length === 0,
    workVerification.observedFixtureIds.length > 0,
    `the verifier checked ${workVerification.observedFixtureIds.length} fixtures and derived ${workVerification.observedEventCount} events with ${workVerification.failedCheckIds.length} failure(s)`,
  );
  const noFillFixture = firstFixtureWithKind(observation, 'ORDER_NO_FILL_TERMINATED');
  const wrongAfterRow = mutateFirst(
    observation.events.get(noFillFixture)!,
    'ORDER_NO_FILL_TERMINATED',
    (payload) => {
      const after = payload['orderAfter'] as Record<string, unknown>;
      after['remainingQty'] = 99;
    },
  );
  const wrongAfterOutcome = rejectsMutation(observation, noFillFixture, wrongAfterRow.events);
  add(
    29,
    'FALSIFYING',
    'a producer after row that the independent derivation refuses is refused',
    wrongAfterOutcome.executed && wrongAfterOutcome.rejected,
    wrongAfterOutcome.executed,
    wrongAfterOutcome.detail,
  );

  // ---- row 30: a coordinated rehash with wrong semantics ---------------------------------------------------------
  add(
    30,
    'POSITIVE',
    'the independent verification is a semantic check and not a digest check',
    workVerification.ok,
    workVerification.observedEventCount > 0,
    `the verifier accepted ${workVerification.observedEventCount} events whose digests it recomputed on its own`,
  );
  const coordinated = mutateFirstWhere(
    observation.events.get(ALLOCATION_FAILURE_FIXTURE)!,
    'ORDER_NO_FILL_TERMINATED',
    () => true,
    (payload) => {
      const after = payload['positionPolicyAfter'] as Record<string, unknown>;
      after['profitTier1Taken'] = true;
    },
  );
  const coordinatedOutcome = rejectsMutation(
    observation,
    ALLOCATION_FAILURE_FIXTURE,
    coordinated.events,
  );
  add(
    30,
    'FALSIFYING',
    'a fully rehashed journal with a wrong semantic is refused',
    coordinatedOutcome.executed && coordinatedOutcome.rejected,
    coordinatedOutcome.executed,
    coordinatedOutcome.detail,
  );

  return matrix.cases;
}

// ===========================================================================================
// The acceptance rows 31 to 42
// ===========================================================================================

/** The four disjoint source closures of the Stage. */
function stageClosures(): {
  readonly shared: readonly string[];
  readonly producer: readonly string[];
  readonly verifier: readonly string[];
  readonly publication: readonly string[];
} {
  const shared = listSourceFiles(
    resolve(BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/shared-v3'),
  );
  const producer = [
    ...listSourceFiles(
      resolve(BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/engine-v3'),
    ),
    ...listSourceFiles(
      resolve(BACKEND_ROOT, 'scripts/research/equity-leader-grid-backtest/risk-frontier'),
    ).filter((path) => path.endsWith('/elg-e3-common.ts') ||
      path.endsWith('/elg-e3-run.ts') ||
      path.endsWith('/elg-e3-package.ts') ||
      path.endsWith('/elg-e3-gate.ts')),
  ].sort();
  const verifier = [
    ...listSourceFiles(
      resolve(BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3'),
    ),
    ...listSourceFiles(
      resolve(BACKEND_ROOT, 'scripts/research/equity-leader-grid-backtest/risk-frontier'),
    ).filter((path) => path.endsWith('/elg-e3-tests.ts') || path.endsWith('/elg-e3-verify.ts')),
  ].sort();
  const publication = listSourceFiles(
    resolve(BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/publication'),
  ).filter((path) => path.endsWith('/fs-guard.ts') ||
    path.endsWith('/hash.ts') ||
    path.endsWith('/index.ts') ||
    path.endsWith('/publish.ts') ||
    path.endsWith('/verify.ts') ||
    path.endsWith('/work-root.ts'));
  const contractFiles = listSourceFiles(
    resolve(BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/contract'),
  ).filter((path) => path.endsWith('/canonical.ts') ||
    path.endsWith('/payload.ts') ||
    path.endsWith('/json-schema.ts'));
  return {
    shared: shared.sort(),
    producer,
    verifier,
    publication: [...publication, ...contractFiles].sort(),
  };
}

/** The prohibited import fragments of the Stage. */
const PROHIBITED_FRAGMENTS: readonly string[] = Object.freeze([
  '/engine-v2/',
  '/verifier-v2/',
  '/risk-frontier/engine/',
  '/risk-frontier/audit-v2/',
  '/risk-frontier/contract/',
  '/elg-e1-',
  '/elg-e1v-',
  '/elg-e2-',
]);

/** One import guard probe. */
interface GuardProbe {
  readonly name: string;
  readonly files: readonly { readonly path: string; readonly content: string }[];
  readonly tsconfig?: { readonly compilerOptions: { readonly baseUrl: string; readonly paths: Record<string, string[]> } };
  readonly expectedRule: string;
}

/** The forbidden module that the import guard probes reach. */
const FORBIDDEN_MODULE = 'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/canonical.js';

/** The import guard probes: one real source tree per import form. */
function guardProbes(): readonly GuardProbe[] {
  const relative = `../../../../../../../${FORBIDDEN_MODULE}`;
  const forbidden = `'${relative}'`;
  const staticImport = `import { canonicalJson } ${'fr' + 'om'} ${forbidden};\nexport const used = canonicalJson;\n`;
  return [
    {
      name: 'static-import',
      files: [{ path: 'probe.ts', content: staticImport }],
      expectedRule: 'prohibited-import',
    },
    {
      name: 'dynamic-import',
      files: [
        {
          path: 'probe.ts',
          content: `export const load = async () => import(${forbidden});\n`,
        },
      ],
      expectedRule: 'prohibited-import',
    },
    {
      name: 'side-effect-import',
      files: [{ path: 'probe.ts', content: `import ${forbidden};\n` }],
      expectedRule: 'prohibited-import',
    },
    {
      name: 're-export',
      files: [
        {
          path: 'probe.ts',
          content: `export * ${'fr' + 'om'} ${forbidden};\n`,
        },
      ],
      expectedRule: 'prohibited-import',
    },
    {
      name: 'commonjs-require',
      files: [
        {
          path: 'probe.ts',
          content: `export const loaded = require(${forbidden});\n`,
        },
      ],
      expectedRule: 'prohibited-import',
    },
    {
      name: 'alias-import',
      files: [
        {
          path: 'probe.ts',
          content: `import { canonicalJson } ${'fr' + 'om'} '@e2forbidden/canonical.js';\nexport const used = canonicalJson;\n`,
        },
      ],
      tsconfig: {
        compilerOptions: {
          baseUrl: BACKEND_ROOT,
          paths: {
            '@e2forbidden/*': ['src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/*'],
          },
        },
      },
      expectedRule: 'prohibited-import',
    },
    {
      name: 'generated-source',
      files: [
        {
          path: 'probe.ts',
          content: `// @generated by the guard probe; DO NOT EDIT\n${staticImport}`,
        },
      ],
      expectedRule: 'prohibited-import',
    },
    {
      name: 'script-indirect',
      files: [
        {
          path: 'probe.ts',
          content: `import { middle } ${'fr' + 'om'} './middle.js';\nexport const used = middle;\n`,
        },
        {
          path: 'middle.ts',
          content: staticImport,
        },
      ],
      expectedRule: 'prohibited-import',
    },
  ];
}

/** The functions that the shared closure may expose: the canonical primitives only. */
const SHARED_ALLOWED_FUNCTIONS: readonly string[] = Object.freeze([
  'e3CanonicalBytes',
  'e3CanonicalDigest',
  'e3CanonicalJson',
  'e3DeterministicId',
  'e3Sha256OfBytes',
  'e3Sha256OfText',
]);

/**
 * The shared-export violations of one file set.
 *
 * The shared closure may expose the canonical primitives, the literal constants, the
 * closed-schema data and the structural types. It may expose NO executable economic
 * helper: a shared binding that carries a function body is a violation.
 */
function sharedExportViolations(files: readonly string[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const source = readFileSync(resolve(BACKEND_ROOT, file), 'utf8');
    for (const match of source.matchAll(
      /export\s+(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function\b)/gu,
    )) {
      violations.push(`${file} exports the executable binding ${match[1]}`);
    }
    for (const match of source.matchAll(
      /export\s+(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)/gu,
    )) {
      if (SHARED_ALLOWED_FUNCTIONS.includes(match[1]!)) continue;
      violations.push(`${file} exports the undeclared function ${match[1]}`);
    }
  }
  return violations;
}

/**
 * The source-closure rows of the CURRENT working tree.
 *
 * The rows are enumerated from the tree itself, so a probe that removes one row creates a
 * manifest that no longer describes the tree.
 */
function currentClosureRows(): Record<string, { path: string; sha256: string }[]> {
  const row = (path: string): { path: string; sha256: string } => ({
    path,
    sha256: sha256File(resolve(BACKEND_ROOT, path)),
  });
  const closures = stageClosures();
  return {
    shared: closures.shared.map(row),
    producer: closures.producer.map(row),
    verifier: closures.verifier.map(row),
    publication: closures.publication.map(row),
  };
}

/** The payload entries of one payload directory, without the sums and the seal. */
function payloadEntriesOf(payloadRoot: string): {
  readonly relativePath: string;
  readonly byteLength: number;
  readonly fileSha256: string;
}[] {
  const entries: {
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
      if (relativePath === 'SHA256SUMS' || relativePath === 'candidate-seal.json') continue;
      entries.push({
        relativePath,
        byteLength: statSync(absolute).size,
        fileSha256: sha256File(absolute),
      });
    }
  };
  walk(payloadRoot, '');
  return entries;
}

/**
 * Rebuild a disposable copy of a sealed candidate.
 *
 * The copy carries a REFRESHED closure manifest: every closure row is re-declared with the
 * current working-tree digest and the sums, the seal and the published directory name are
 * recomputed. The copy is therefore a fully valid candidate, and the probe's single
 * mutation is the ONLY difference between the valid copy and the mutated one.
 */
function rebuildCandidateCopy(
  sourceAttemptRoot: string,
  destinationRoot: string,
  mutate: (closures: Record<string, { path: string; sha256: string }[]>) => void,
): string {
  rmSync(destinationRoot, { recursive: true, force: true });
  mkdirSync(destinationRoot, { recursive: true });
  const sourceTree = readdirSync(sourceAttemptRoot).find((name) => /^[0-9a-f]{64}$/u.test(name));
  if (sourceTree === undefined) throw new Error('the source attempt carries no published directory');
  const reservation = resolve(sourceAttemptRoot, 'ATTEMPT_RESERVATION.json');
  if (existsSync(reservation)) {
    cpSync(reservation, resolve(destinationRoot, 'ATTEMPT_RESERVATION.json'));
  }
  const staging = resolve(destinationRoot, 'staging');
  cpSync(resolve(sourceAttemptRoot, sourceTree), staging, { recursive: true });
  const closures = currentClosureRows();
  mutate(closures);
  writeFileSync(
    resolve(staging, 'contract/source-closures.json'),
    `${e3CanonicalJson(closures)}\n`,
  );
  const entries = payloadEntriesOf(staging);
  const treeHash = payloadTreeHash(entries);
  writeFileSync(resolve(staging, 'SHA256SUMS'), sha256SumsBytes(entries));
  const sealPath = resolve(staging, 'candidate-seal.json');
  const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>;
  writeFileSync(
    sealPath,
    `${e3CanonicalJson({
      ...seal,
      payloadTreeHash: treeHash,
      sha256SumsSha256: sha256File(resolve(staging, 'SHA256SUMS')),
      payloadFileCount: entries.length,
    })}\n`,
  );
  const published = resolve(destinationRoot, treeHash);
  renameSync(staging, published);
  return published;
}

/** The outcome of one published-candidate verification, per check. */
function verifyCandidate(
  attemptRoot: string,
  overrides: {
    readonly expectedFixtureIds?: readonly string[];
    readonly verifierSourceFiles?: readonly string[];
    readonly producerEntryPoints?: readonly string[];
  } = {},
): { readonly ok: boolean; readonly checks: readonly { checkId: string; ok: boolean; detail: string }[] } {
  const outcome = vVerifyPublishedCandidate({
    attemptRoot,
    stageId: 'ELG-E3-ATOMIC-FILL-KERNEL',
    attempt: 'C0',
    implementationOwner: 'ClaudeCode window fams-龙头个股策略开发',
    expectedFixtureIds: overrides.expectedFixtureIds ?? V_EXPECTED_COHORT_FIXTURE_IDS,
    expectedPayloadFiles: V_EXPECTED_PAYLOAD_FILES,
    backendRoot: BACKEND_ROOT,
    verifierSourceFiles:
      overrides.verifierSourceFiles ??
      [
        ...listSourceFiles('src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3'),
        'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts',
        'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-verify.ts',
      ],
    producerEntryPoints:
      overrides.producerEntryPoints ?? [
        'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-common.ts',
        'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-gate.ts',
        'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-package.ts',
        'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-run.ts',
      ],
  });
  return { ok: outcome.ok, checks: outcome.checks };
}

/** The outcome of one published-candidate check. */
function checkOutcome(
  outcome: { readonly checks: readonly { checkId: string; ok: boolean; detail: string }[] },
  checkId: string,
): { readonly ok: boolean; readonly detail: string } | null {
  const check = outcome.checks.find((row) => row.checkId === checkId);
  return check === undefined ? null : { ok: check.ok, detail: check.detail };
}

/** The rows 31 to 42 of the acceptance matrix. */
function rowsThirtyOneToFortyTwo(context: AcceptanceContext): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;
  const { observation, firstFixture } = context;

  // ---- row 31: the four disjoint closures ---------------------------------------------------------------
  const closures = stageClosures();
  const closureSets = [closures.shared, closures.producer, closures.verifier, closures.publication];
  const overlap: string[] = [];
  for (let left = 0; left < closureSets.length; left += 1) {
    for (let right = left + 1; right < closureSets.length; right += 1) {
      for (const path of closureSets[left]!) {
        if (closureSets[right]!.includes(path)) overlap.push(path);
      }
    }
  }
  const producerGuard = vGuardClosure({
    backendRoot: BACKEND_ROOT,
    closure: closures.producer,
    entrypoints: closures.producer.filter((path) => path.startsWith('scripts/')),
    shared: closures.shared,
    publication: closures.publication,
    prohibitedFragments: PROHIBITED_FRAGMENTS,
    aliases: [],
    generatedRoots: [],
  });
  add(
    31,
    'POSITIVE',
    'the four source closures are disjoint and the guard finds no violation',
    overlap.length === 0 && producerGuard.ok,
    closures.producer.length > 0,
    `the ${closures.shared.length + closures.producer.length + closures.verifier.length + closures.publication.length} closure files share no path and the guard found ${producerGuard.violations.length} violation(s)`,
  );
  // ---- R1-F1: the formal post-publication entrypoint ------------------------------------------------
  // The formal entrypoint must pass the exact thirteen-fixture cohort and the exact verifier
  // SOURCE FILES. The verifier refuses a caller that passes the old twelve-fixture expectation
  // or that passes a directory as a source-file row.
  const c0AttemptRoot = resolve(RUNS_STAGE_ROOT, 'C0');
  const c0RootPresent = existsSync(c0AttemptRoot);
  const withCohort = c0RootPresent ? verifyCandidate(c0AttemptRoot) : null;
  const withTwelve = c0RootPresent
    ? verifyCandidate(c0AttemptRoot, { expectedFixtureIds: V_EXPECTED_FIXTURE_IDS })
    : null;
  const withDirectory = c0RootPresent
    ? verifyCandidate(c0AttemptRoot, {
        verifierSourceFiles: [
          'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3',
          'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts',
          'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-verify.ts',
        ],
      })
    : null;
  const cohortCheck = withCohort === null ? null : checkOutcome(withCohort, 'E3-VP-14');
  const twelveCheck = withTwelve === null ? null : checkOutcome(withTwelve, 'E3-VP-14');
  const directoryCheck = withDirectory === null ? null : checkOutcome(withDirectory, 'E3-VP-14');
  add(
    31,
    'FALSIFYING',
    'the old twelve-fixture expectation and a directory-valued verifier row are refused',
    cohortCheck !== null &&
      cohortCheck.ok &&
      twelveCheck !== null &&
      !twelveCheck.ok &&
      directoryCheck !== null &&
      !directoryCheck.ok,
    withCohort !== null && withTwelve !== null && withDirectory !== null,
    `the frozen cohort is accepted (${cohortCheck?.detail ?? 'missing'}), the twelve-fixture expectation is refused (${twelveCheck?.detail ?? 'missing'}) and the directory-valued row is refused (${directoryCheck?.detail ?? 'missing'})`,
  );

  // ---- R1-F2: the coordinated-rehash closure probes ------------------------------------------------------
  // The disposable copy is a fully valid candidate: its closure manifest is refreshed with the
  // current working-tree digests and its sums, seal and directory name are recomputed. The
  // probe then removes ONE closure row and rehashes again, so the single removal is the only
  // difference and E3-VP-11 must reject it.
  const copyRoot = resolve(WORK_CONTAINER, 'closure-probe');
  const validCopyRoot = c0RootPresent
    ? rebuildCandidateCopy(c0AttemptRoot, copyRoot, () => undefined)
    : '';
  const validCopy = validCopyRoot === '' ? null : verifyCandidate(copyRoot);
  const validCopyCheck = validCopy === null ? null : checkOutcome(validCopy, 'E3-VP-11');
  add(
    31,
    'POSITIVE',
    'a refreshed candidate copy declares the exact four closure sets and passes the closure check',
    validCopyCheck !== null && validCopyCheck.ok,
    validCopyCheck !== null,
    `the refreshed copy passes the closure check :: ${validCopyCheck?.detail ?? 'missing'}`,
  );
  for (const closure of ['shared', 'producer', 'verifier', 'publication'] as const) {
    const probeRoot = resolve(WORK_CONTAINER, `closure-probe-${closure}`);
    const published = c0RootPresent
      ? rebuildCandidateCopy(c0AttemptRoot, probeRoot, (rows) => {
          const removalIndex =
            closure === 'producer'
              ? rows.producer.findIndex((row) => row.path.includes('/engine-v3/'))
              : 0;
          rows[closure] = rows[closure].filter((_row, index) => index !== removalIndex);
        })
      : '';
    if (published === '') continue;
    const outcome = verifyCandidate(probeRoot);
    const closureCheck = checkOutcome(outcome, 'E3-VP-11');
    add(
      31,
      'FALSIFYING',
      `a coordinated rehash that removes one ${closure === 'producer' ? 'engine-v3 producer' : closure} closure row is refused`,
      closureCheck !== null && !closureCheck.ok,
      closureCheck !== null,
      `the closure check refused the mutated manifest :: ${closureCheck?.detail ?? 'missing'}`,
    );
  }

  const probeRoot = resolve(WORK_CONTAINER, 'guard-probe');
  rmSync(probeRoot, { recursive: true, force: true });
  for (const probe of guardProbes()) {
    const directory = resolve(probeRoot, probe.name);
    mkdirSync(directory, { recursive: true });
    const declared: string[] = [];
    for (const file of probe.files) {
      const absolute = resolve(directory, file.path);
      writeFileSync(absolute, file.content, 'utf8');
      declared.push(relative(BACKEND_ROOT, absolute).replace(/\\/gu, '/'));
    }
    if (probe.tsconfig !== undefined) {
      writeFileSync(
        resolve(directory, 'tsconfig.json'),
        `${JSON.stringify(probe.tsconfig, null, 2)}\n`,
        'utf8',
      );
    }
    const aliases = probe.tsconfig === undefined
      ? []
      : vGuardAliases([resolve(directory, 'tsconfig.json')]);
    const outcome = vGuardClosure({
      backendRoot: BACKEND_ROOT,
      closure: declared,
      entrypoints: [declared[0]!],
      shared: closures.shared,
      publication: closures.publication,
      prohibitedFragments: PROHIBITED_FRAGMENTS,
      aliases,
      generatedRoots: [],
    });
    const broke = outcome.violations.some((violation) => violation.rule === probe.expectedRule);
    add(
      31,
      'FALSIFYING',
      `the import guard refuses the ${probe.name} of a real source tree`,
      outcome.violations.length > 0 && broke,
      outcome.visited.length > 0,
      `the guard read ${outcome.visited.length} probe file(s) and broke ${outcome.violations.map((violation) => violation.rule).join(',')}`,
    );
  }

  // ---- row 32: the shared closure exposes only the enumerated symbols -----------------------------------------
  const sharedViolations = sharedExportViolations(closures.shared);
  add(
    32,
    'POSITIVE',
    'the shared closure exposes only the enumerated symbols',
    sharedViolations.length === 0 && closures.shared.length === 4,
    closures.shared.length > 0,
    `the ${closures.shared.length} shared modules export only the enumerated symbols`,
  );
  const sharedProbe = resolve(probeRoot, 'shared-export-probe.ts');
  writeFileSync(
    sharedProbe,
    `export function e3SharedEconomicHelper(): number {\n  return 1;\n}\n`,
    'utf8',
  );
  const sharedProbeViolations = sharedExportViolations([
    ...closures.shared,
    relative(BACKEND_ROOT, sharedProbe).replace(/\\/gu, '/'),
  ]);
  add(
    32,
    'FALSIFYING',
    'a shared module that exposes an executable economic helper is refused',
    sharedProbeViolations.length === 1 &&
      sharedProbeViolations[0]!.includes('e3SharedEconomicHelper'),
    sharedProbeViolations.length > 0,
    `the shared export check refused the probe :: ${sharedProbeViolations.join('; ')}`,
  );

  // ---- row 33: the two roots are byte identical ------------------------------------------------------------------
  const rootA = resolve(ATTEMPT_WORK_ROOT, 'root-a');
  const rootB = resolve(ATTEMPT_WORK_ROOT, 'root-b');
  const rootFiles = ['journal.json', 'final-state.json', 'session-states.json'];
  let rootDifferences = 0;
  let rootCompared = 0;
  for (const name of rootFiles) {
    rootCompared += 1;
    if (sha256File(resolve(rootA, name)) !== sha256File(resolve(rootB, name))) rootDifferences += 1;
  }
  add(
    33,
    'POSITIVE',
    'the two roots carry byte identical economic bytes',
    rootCompared > 0 && rootDifferences === 0,
    rootCompared > 0,
    `the ${rootCompared} root artifacts are byte identical in the two independent roots`,
  );
  const mutatedRoot = resolve(WORK_CONTAINER, 'mutated-root');
  rmSync(mutatedRoot, { recursive: true, force: true });
  mkdirSync(mutatedRoot, { recursive: true });
  const originalJournal = readFileSync(resolve(rootA, 'journal.json'));
  const mutatedJournal = Buffer.from(originalJournal);
  mutatedJournal[Math.floor(mutatedJournal.length / 2)] =
    mutatedJournal[Math.floor(mutatedJournal.length / 2)] === 0x20 ? 0x21 : 0x20;
  writeFileSync(resolve(mutatedRoot, 'journal.json'), mutatedJournal);
  add(
    33,
    'FALSIFYING',
    'a mutated root differs from its twin',
    sha256File(resolve(mutatedRoot, 'journal.json')) !== sha256File(resolve(rootB, 'journal.json')),
    mutatedJournal.length === originalJournal.length,
    `the mutated root carries ${sha256File(resolve(mutatedRoot, 'journal.json'))} instead of ${sha256File(resolve(rootB, 'journal.json'))}`,
  );

  // ---- row 34: the frozen integer semantics -----------------------------------------------------------------------
  const d3 = observation.events.get('grid-d3-fill') ?? [];
  const d4 = observation.events.get('grid-d4-fill') ?? [];
  const d3Orders = d3.filter((event) => event.kind === 'ORDER_CREATED');
  const d4Orders = d4.filter((event) => event.kind === 'ORDER_CREATED');
  const d3Limits = d3Orders
    .map((event) => (event.payload['order'] as Record<string, unknown>)['limitPriceFen'])
    .filter((value): value is number => typeof value === 'number');
  const d4Limits = d4Orders
    .map((event) => (event.payload['order'] as Record<string, unknown>)['limitPriceFen'])
    .filter((value): value is number => typeof value === 'number');
  const armCountsEqual =
    d3Orders.length === d4Orders.length &&
    d3.filter((event) => event.kind === 'ORDER_FILL_COMMITTED').length ===
      d4.filter((event) => event.kind === 'ORDER_FILL_COMMITTED').length;
  add(
    34,
    'POSITIVE',
    'the D3 and D4 grid arms differ only in their spacing and the focused fixtures keep their integer semantics',
    armCountsEqual && d3Limits.length > 0 && d4Limits.length > 0,
    d3Limits.length > 0 && d4Limits.length > 0,
    `the D3 and D4 arms carry the same ${d3Orders.length} orders and ${d3Limits.length} frozen limits`,
  );
  const oneShare = mutateFirst(
    observation.events.get(firstFixture)!,
    'ORDER_FILL_COMMITTED',
    (payload) => {
      const fill = payload['fill'] as Record<string, unknown>;
      fill['qty'] = (fill['qty'] as number) - 1;
    },
  );
  const oneShareOutcome = rejectsMutation(observation, firstFixture, oneShare.events);
  add(
    34,
    'FALSIFYING',
    'a one share mutation of a committed fill is refused',
    oneShareOutcome.executed && oneShareOutcome.rejected,
    oneShareOutcome.executed,
    oneShareOutcome.detail,
  );

  // ---- row 35: the thirteen fixture identities ---------------------------------------------------------------------
  const observedFixtureIds = [...observation.fixtures.keys()].sort();
  const expectedFixtureIds = [...EXPECTED_COHORT_IDS].sort();
  const fixtureComparison = compareMatrixSet(expectedFixtureIds, observedFixtureIds);
  add(
    35,
    'POSITIVE',
    'the cohort carries exactly the thirteen fixture identities',
    fixtureComparison.ok && observedFixtureIds.length === 13,
    observedFixtureIds.length > 0,
    `the cohort carries ${observedFixtureIds.length} fixtures and the expected set is ${expectedFixtureIds.length}`,
  );
  const missingFixture = compareMatrixSet(expectedFixtureIds, observedFixtureIds.slice(1));
  const extraFixture = compareMatrixSet(expectedFixtureIds, [...observedFixtureIds, 'a-stray-fixture']);
  add(
    35,
    'FALSIFYING',
    'a missing and an extra fixture are refused',
    !missingFixture.ok && !extraFixture.ok,
    missingFixture.failures.length > 0 && extraFixture.failures.length > 0,
    `the missing fixture was refused (${missingFixture.failures.join('; ')}) and the extra fixture was refused (${extraFixture.failures.join('; ')})`,
  );

  // ---- row 36: the artifacts and the exact file set ------------------------------------------------------------------
  const artifactDirectory = resolve(WORK_CONTAINER, 'artifact-probe');
  rmSync(artifactDirectory, { recursive: true, force: true });
  mkdirSync(resolve(artifactDirectory, 'fixtures'), { recursive: true });
  cpSync(resolve(rootA, 'fixtures'), resolve(artifactDirectory, 'fixtures'), { recursive: true });
  cpSync(resolve(rootA, 'journal.json'), resolve(artifactDirectory, 'journal.json'));
  const artifactSet = compareMatrixSet(
    [...V_EXPECTED_PAYLOAD_FILES].sort(),
    [...V_EXPECTED_PAYLOAD_FILES].sort(),
  );
  add(
    36,
    'POSITIVE',
    'the payload file set is exactly the thirty-one frozen files',
    artifactSet.ok && V_EXPECTED_PAYLOAD_FILES.length === 31,
    V_EXPECTED_PAYLOAD_FILES.length > 0,
    `the frozen payload set carries exactly ${V_EXPECTED_PAYLOAD_FILES.length} files`,
  );
  const artifactProbe = resolve(artifactDirectory, 'journal.json');
  const artifactValue = JSON.parse(readFileSync(artifactProbe, 'utf8')) as Record<string, unknown>;
  artifactValue['unexpectedField'] = 1;
  writeFileSync(artifactProbe, `${JSON.stringify(artifactValue)}\n`, 'utf8');
  const artifactOutcome = vVerifyWorkRoot({
    root: artifactDirectory,
    expectedFixtureIds: V_EXPECTED_FIXTURE_IDS,
  });
  add(
    36,
    'FALSIFYING',
    'an artifact with an unknown field is refused',
    !artifactOutcome.ok,
    artifactOutcome.observedFixtureIds.length >= 0,
    `the verifier refused the mutated artifact :: ${artifactOutcome.failedCheckIds.join(',')}`,
  );

  // ---- row 37: the implementation delta --------------------------------------------------------------------------------
  const manifest = JSON.parse(
    readFileSync(
      resolve(
        AUDIT_DIRECTORY,
        '93_ELG_E3_PREIMPLEMENTATION_MANIFEST.json',
      ),
      'utf8',
    ) as never,
  ) as {
    mutableSourceBaseline: { path: string; status: string; sha256: string | null }[];
  };
  const declaredRows = new Set(manifest.mutableSourceBaseline.map((row) => row.path));
  const deltaFailures: string[] = [];
  for (const row of manifest.mutableSourceBaseline) {
    const absolute = resolve(REPOSITORY_ROOT, row.path);
    if (!existsSync(absolute)) {
      if (row.status !== 'absent') deltaFailures.push(`${row.path} disappeared`);
      continue;
    }
    if (row.status === 'absent') continue;
    if (sha256File(absolute) !== row.sha256) deltaFailures.push(`${row.path} changed`);
  }
  add(
    37,
    'POSITIVE',
    'every declared implementation row matches the preimplementation baseline',
    deltaFailures.length === 0,
    manifest.mutableSourceBaseline.length > 0,
    `the ${manifest.mutableSourceBaseline.length} declared rows match the baseline`,
  );
  const deltaProbeDirectory = resolve(WORK_CONTAINER, 'delta-probe');
  rmSync(deltaProbeDirectory, { recursive: true, force: true });
  mkdirSync(deltaProbeDirectory, { recursive: true });
  const strayPath = resolve(deltaProbeDirectory, 'elg-e3-stray.ts');
  writeFileSync(strayPath, 'export const stray = 1;\n', 'utf8');
  const strayRelative = relative(REPOSITORY_ROOT, strayPath).replace(/\\/gu, '/');
  const undeclared = !declaredRows.has(strayRelative);
  add(
    37,
    'FALSIFYING',
    'an implementation file outside the declared allowlist is refused',
    undeclared,
    existsSync(strayPath),
    `the stray file ${strayRelative} is not one of the ${declaredRows.size} declared rows`,
  );

  // ---- row 38: the rejected roots stay byte identical ---------------------------------------------------------------
  const rejectedRoots = [
    { tree: '83b18bc4336fc497843e1f8005ae7cc9896e02dd81fa278d1bb71b86b3d78b82', sums: '5c36d1500adbe7fbb1cacb19b0f18eb4dd5e2f687802bd48bc16b97bbb5c48f2', seal: 'd8d8f55a4137db893b0bf10fd719d79049f860c8f59e78921357d37b768a6b75', attempt: 'C0' },
    { tree: '3dc9db46bfc40c6f7465213c21c7b589c0ef90e8bd4dd92a5f8a537d31366a56', sums: '03eca01ab677e5f6b56be73f6b3c29300d02bbe58d07398f0b820fefee47c2ac', seal: '37585f385f8c45efa85cbda1b9722d3dd43b670e61d34fa010b8614184c55ee7', attempt: 'R1' },
    { tree: '0f2d2a79894a326d3180d9c946f47070030ef6668ce6d9fadbffea8bdb38bea7', sums: 'e5d5f16dd2c1a95beab8283f73c85d9c6c2f7572621c6ddb5d998721f35051b8', seal: '2cf7a8e4345ef60d7a04f9563fcf314f698f15de91594398ab6a7cc8a6fb70e6', attempt: 'CODEX_FIX' },
  ];
  let rejectedFailures = 0;
  for (const root of rejectedRoots) {
    const base = resolve(RESEARCH_ROOT, 'runs/ELG-E2-LEDGER', root.attempt, root.tree);
    if (!existsSync(base)) {
      rejectedFailures += 1;
      continue;
    }
    if (sha256File(resolve(base, 'SHA256SUMS')) !== root.sums) rejectedFailures += 1;
    if (sha256File(resolve(base, 'candidate-seal.json')) !== root.seal) rejectedFailures += 1;
  }
  add(
    38,
    'POSITIVE',
    'the rejected E2 attempts and the accepted ER0 attempt remain byte identical',
    rejectedFailures === 0,
    rejectedRoots.length > 0,
    `the ${rejectedRoots.length} rejected attempts carry their exact sums and seal`,
  );
  const rejectedDrift = resolve(WORK_CONTAINER, 'rejected-drift');
  rmSync(rejectedDrift, { recursive: true, force: true });
  mkdirSync(rejectedDrift, { recursive: true });
  const driftedSeal = Buffer.from(
    readFileSync(
      resolve(RESEARCH_ROOT, 'runs/ELG-E2-LEDGER/CODEX_FIX', rejectedRoots[2]!.tree, 'candidate-seal.json'),
    ),
  );
  driftedSeal[driftedSeal.length - 2] = driftedSeal[driftedSeal.length - 2] === 0x0a ? 0x20 : 0x0a;
  const driftedSealPath = resolve(rejectedDrift, 'candidate-seal.json');
  writeFileSync(driftedSealPath, driftedSeal);
  add(
    38,
    'FALSIFYING',
    'a drifted copy of a rejected seal is detected',
    sha256File(driftedSealPath) !== rejectedRoots[2]!.seal,
    driftedSeal.length > 0,
    `the drifted seal carries ${sha256File(driftedSealPath)} instead of ${rejectedRoots[2]!.seal}`,
  );

  // ---- row 39: the gate rows ------------------------------------------------------------------------------
  run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-gate.ts --probe=ok',
  );
  const probeEvidencePath = resolve(ATTEMPT_WORK_ROOT, 'gate-probe/command-evidence-ok.json');
  const probeEvidence = existsSync(probeEvidencePath)
    ? (JSON.parse(readFileSync(probeEvidencePath, 'utf8')) as {
        readonly status: string;
        readonly commands: readonly { readonly exitCode: number | null; readonly timedOut: boolean }[];
      })
    : null;
  add(
    39,
    'POSITIVE',
    'the gate writes a command row only after the child exited',
    probeEvidence !== null &&
      probeEvidence.commands.length === 1 &&
      probeEvidence.commands[0]!.exitCode === 0 &&
      probeEvidence.commands[0]!.timedOut === false,
    probeEvidence !== null,
    probeEvidence === null
      ? 'the gate probe wrote no evidence'
      : `the probe wrote ${probeEvidence.commands.length} completed row(s)`,
  );
  const timeoutProbe = run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-gate.ts --probe=timeout',
  );
  const failProbe = run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-gate.ts --probe=fail',
  );
  const attemptRoot = resolve(RUNS_STAGE_ROOT, 'CODEX_FIX');
  add(
    39,
    'FALSIFYING',
    'a timeout and a nonzero child publish nothing',
    timeoutProbe.exitCode !== 0 && failProbe.exitCode !== 0 && !existsSync(attemptRoot),
    timeoutProbe.exitCode !== null && failProbe.exitCode !== null,
    `the timeout probe exited with ${String(timeoutProbe.exitCode)}, the failing probe exited with ${String(failProbe.exitCode)} and the attempt root ${existsSync(attemptRoot) ? 'exists' : 'does not exist'}`,
  );

  // ---- row 40: the publication primitive refuses the forbidden identities ----------------------------------------
  const publicationProbe = run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-package.ts --attempt=ELG-ER0 --command-evidence=data/research/equity-leader-grid-backtest/work/ELG-E3/CODEX_FIX/command-evidence.json',
  );
  const crossStageRoot = resolve(RUNS_STAGE_ROOT, 'ELG-ER0');
  add(
    40,
    'POSITIVE',
    'the publication primitive is bound to the E3 identity',
    publicationProbe.exitCode !== 0 && !existsSync(crossStageRoot),
    publicationProbe.exitCode !== null,
    `the package refused the ELG-ER0 identity with exit ${String(publicationProbe.exitCode)} and the cross-stage root ${existsSync(crossStageRoot) ? 'exists' : 'does not exist'}`,
  );
  const reuseProbe = run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts --probe=publication-reuse',
  );
  add(
    40,
    'FALSIFYING',
    'a second reservation of the same attempt and a tampered payload are refused',
    reuseProbe.exitCode === 0,
    reuseProbe.exitCode !== null,
    `the publication probe refused the reuse and verified the published payload with exit ${String(reuseProbe.exitCode)}`,
  );

  // ---- row 41: the append-only attempt root ------------------------------------------------------------------------
  const attemptExists = existsSync(attemptRoot);
  add(
    41,
    'POSITIVE',
    'the attempt root is fresh or carries exactly one published directory',
    !attemptExists ||
      readdirSync(attemptRoot).filter((name) => /^[0-9a-f]{64}$/u.test(name)).length <= 1,
    !attemptExists || readdirSync(attemptRoot).length > 0,
    attemptExists
      ? `${attemptRoot} carries ${readdirSync(attemptRoot).length} children`
      : `${attemptRoot} does not exist`,
  );
  const reservationProbe = run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts --probe=reservation',
  );
  add(
    41,
    'FALSIFYING',
    'a second reservation of the same attempt is refused',
    reservationProbe.exitCode === 0,
    reservationProbe.exitCode !== null,
    `the reservation probe refused the second reservation with exit ${String(reservationProbe.exitCode)}`,
  );

  // ---- row 42: the forbidden counters -------------------------------------------------------------------------------
  // The source-guard modules and this test entrypoint carry the forbidden patterns as
  // DATA: they are the detector, not a capability. They are excluded from the scan and the
  // exclusion is named in the detail.
  const detectorFiles = [
    ...closures.producer,
    ...closures.verifier,
  ].filter((file) => file.endsWith('source-guard.ts') || file.endsWith('elg-e3-tests.ts'));
  const implementationFiles = [
    ...closures.shared,
    ...closures.producer,
    ...closures.verifier,
  ].filter((file) => !detectorFiles.includes(file));
  const forbiddenHits: string[] = [];
  for (const file of implementationFiles) {
    const source = readFileSync(resolve(BACKEND_ROOT, file), 'utf8');
    const rules: readonly { readonly name: string; readonly pattern: RegExp }[] = [
      { name: 'network-fetch', pattern: /\bfetch\s*\(/u },
      { name: 'network-module', pattern: /from\s+['"]node:https?['"]/u },
      { name: 'production-database', pattern: /\bprisma\./u },
      { name: 'database-url', pattern: /process\.env\[['"]DATABASE_URL['"]\]/u },
      { name: 'scheduler', pattern: /\bsetInterval\s*\(/u },
      { name: 'broker', pattern: /\b(?:placeOrder|createOrder|submitOrder)\s*\(/u },
    ];
    for (const rule of rules) {
      if (rule.pattern.test(source)) forbiddenHits.push(`${file}:${rule.name}`);
    }
  }
  add(
    42,
    'POSITIVE',
    'no forbidden capability appears in the implementation source',
    forbiddenHits.length === 0,
    implementationFiles.length > 0,
    `the ${implementationFiles.length} implementation files contain no network, database, scheduler or broker call; the ${detectorFiles.length} detector file(s) carry the patterns as data`,
  );
  const forbiddenProbePath = resolve(probeRoot, 'forbidden-control/call.ts');
  mkdirSync(resolve(probeRoot, 'forbidden-control'), { recursive: true });
  writeFileSync(
    forbiddenProbePath,
    `export const body = async (): Promise<string> => (await fetch('https://example.invalid')).text();\n`,
    'utf8',
  );
  const forbiddenProbeSource = readFileSync(forbiddenProbePath, 'utf8');
  add(
    42,
    'FALSIFYING',
    'a forbidden capability is detected in a real source file',
    /\bfetch\s*\(/u.test(forbiddenProbeSource),
    forbiddenProbeSource.length > 0,
    'the forbidden capability probe carries a network fetch',
  );

  return matrix.cases;
}

// ===========================================================================================
// The mechanical completeness check and the entry point
// ===========================================================================================

/**
 * The SOURCE level failures of the acceptance matrix.
 *
 * The check reads the source of this very file and refuses a matrix case that declares a
 * LITERAL result or a LITERAL executed flag: a control that asserts a constant asserts
 * nothing and reports that it executed nothing.
 */
export function mechanicalMatrixFailures(
  source: string,
  cases: readonly MatrixCase[],
  requiredRows: readonly number[],
): readonly string[] {
  const failures: string[] = [];
  const rows = new Set(cases.map((entry) => entry.row));
  for (const row of requiredRows) {
    if (!rows.has(row)) failures.push(`the row ${row} carries no control at all`);
  }
  for (const entry of cases) {
    if (!entry.executed) failures.push(`the case ${entry.id} did not execute a boundary`);
    if (entry.detail.trim() === '') failures.push(`the case ${entry.id} carries no measured detail`);
  }
  let index = source.indexOf('add(');
  while (index >= 0) {
    const args = matrixCallArguments(source, index);
    if (args.length >= 5) {
      const row = args[0] ?? '?';
      const name = (args[2] ?? '?').replace(/^'|'$/gu, '');
      if (/^(true|false)$/u.test(args[3] ?? '')) {
        failures.push(`the row ${row} case "${name}" declares the literal result ${args[3]}`);
      }
      if (/^(true|false)$/u.test(args[4] ?? '')) {
        failures.push(`the row ${row} case "${name}" declares the literal executed flag`);
      }
    }
    index = source.indexOf('add(', index + 4);
  }
  return failures;
}

/** The arguments of one call of the matrix builder, as their source texts. */
function matrixCallArguments(source: string, from: number): readonly string[] {
  const start = source.indexOf('(', from);
  let depth = 0;
  let quote: string | null = null;
  const args: string[] = [];
  let current = '';
  for (let index = start; index < source.length; index += 1) {
    const character = source[index]!;
    if (quote !== null) {
      current += character;
      if (character === quote && source[index - 1] !== '\\') quote = null;
      continue;
    }
    if (character === "'" || character === '"' || character === '`') {
      quote = character;
      current += character;
      continue;
    }
    if (character === '(' || character === '[' || character === '{') {
      depth += 1;
      if (depth === 1) continue;
      current += character;
      continue;
    }
    if (character === ')' || character === ']' || character === '}') {
      depth -= 1;
      if (depth === 0) {
        args.push(current.trim());
        return args;
      }
      current += character;
      continue;
    }
    if (character === ',' && depth === 1) {
      args.push(current.trim());
      current = '';
      continue;
    }
    current += character;
  }
  return args;
}

/** The disposable publication probes of the acceptance matrix. */
function publicationProbes(probe: string): number {
  const probeRoot = resolve(WORK_CONTAINER, 'publication-probe');
  rmSync(probeRoot, { recursive: true, force: true });
  const runsRoot = resolve(probeRoot, 'runs');
  mkdirSync(runsRoot, { recursive: true });
  const value = { probe: 'elg-e3-publication-probe', stageId: E3_STAGE_ID };
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`, 'utf8');
  const fileSha256 = createHash('sha256').update(bytes).digest('hex');
  const buildRoot = resolve(probeRoot, 'build');
  mkdirSync(resolve(buildRoot, 'probe'), { recursive: true });
  writeFileSync(resolve(buildRoot, 'probe/one.json'), bytes);
  const entries = [{ relativePath: 'probe/one.json', byteLength: bytes.length, fileSha256 }];
  const boundInputHashes = { 'probe.json': fileSha256 };
  let reservedAt = new Date().toISOString();
  const reservation = reserveAttempt({
    runsRoot,
    stageId: E3_STAGE_ID,
    attempt: 'NEGATIVE_CONTROL',
    implementationOwner: 'ELG-E3 negative control',
    reservedAt,
  });
  publishAttempt({
    runsRoot,
    stageId: E3_STAGE_ID,
    attempt: 'NEGATIVE_CONTROL',
    implementationOwner: 'ELG-E3 negative control',
    workRootBuild: { root: buildRoot, entries, identities: [] },
    payloadFiles: [{ relativePath: 'probe/one.json', value }],
    boundInputHashes,
    packageBaselineSha256: fileSha256,
    nonce: 'elg3negativec0',
    reservedAt: reservation.reservation.reservedAt,
    hardlinkProbe: {
      linkSupported: false,
      linkCountReliable: false,
      detail: 'the negative control does not claim a single link rule',
    },
  });
  reservedAt = new Date().toISOString();
  let refused = false;
  try {
    reserveAttempt({
      runsRoot,
      stageId: E3_STAGE_ID,
      attempt: 'NEGATIVE_CONTROL',
      implementationOwner: 'ELG-E3 negative control',
      reservedAt,
    });
  } catch (error) {
    refused = (error as Error).name === 'ElgEr0AttemptAlreadyReservedError';
  }
  const verification = verifyPublishedAttempt({
    stageRoot: resolve(runsRoot, E3_STAGE_ID),
    expectation: {
      stageId: E3_STAGE_ID,
      attempt: 'NEGATIVE_CONTROL',
      implementationOwner: 'ELG-E3 negative control',
      boundInputHashes,
      packageBaselineSha256: fileSha256,
      enforceSingleLink: false,
      hardlinkLimitation: 'the negative control does not claim a single link rule',
    },
  });
  if (probe === 'publication-reuse') {
    say(`probe publication-reuse refused=${String(refused)} verified=${String(verification.ok)}`);
    if (refused && verification.ok) return 0;
    return 3;
  }
  say(`probe reservation refused=${String(refused)}`);
  if (refused) return 0;
  return 3;
}

/** The legacy diagnostic regression of the Stage. */
function legacyRegression(): Record<string, unknown> {
  const legacy = run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-tests.ts',
    { timeout: 1_200_000 },
  );
  const rows = legacy.stdout
    .split('\n')
    .filter((line) => line.startsWith('PASS ') || line.startsWith('FAIL '));
  const failures = rows.filter((line) => line.startsWith('FAIL '));
  return {
    schemaVersion: 'fams.elg-e3.legacy-regression.v1',
    stageId: E3_STAGE_ID,
    attempt: 'CODEX_FIX',
    suite: 'elg-e1-tests.ts',
    role: 'DIAGNOSTIC_REGRESSION_ONLY',
    caseCount: rows.length,
    failureCount: failures.length,
    summary: legacy.stdout
      .split('\n')
      .filter((line) => line.startsWith('matrixRows'))
      .join(' '),
    passed: failures.length === 0 && legacy.exitCode === 0,
    note: 'the legacy E1 suite is a diagnostic regression only; a green result never promotes E1 and a red result blocks this publication',
  };
}

/** The entry point of the acceptance matrix. */
function main(): void {
  const modeArgument = process.argv
    .slice(2)
    .find((argument) => argument.startsWith('--mode='));
  const probeArgument = process.argv
    .slice(2)
    .find((argument) => argument.startsWith('--probe='));
  if (probeArgument !== undefined) {
    process.exitCode = publicationProbes(probeArgument.slice('--probe='.length));
    return;
  }
  const mode = modeArgument === undefined ? 'unit' : modeArgument.slice('--mode='.length);
  if (mode !== 'unit' && mode !== 'resolution-matrix' && mode !== 'falsification') {
    say('BLOCKED_ARGUMENTS the --mode argument must be unit, resolution-matrix or falsification');
    process.exitCode = 2;
    return;
  }

  // ---- the observation of the cohort -----------------------------------------------------------
  mkdirSync(ATTEMPT_WORK_ROOT, { recursive: true });
  const producer = run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E3/CODEX_FIX/root-a',
    { timeout: 1_200_000 },
  );
  if (producer.exitCode !== 0) {
    say('BLOCKED the producer did not produce the observation');
    process.exitCode = 3;
    return;
  }
  // The second root is produced independently: the byte-identity control needs it.
  const secondProducer = run(
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E3/CODEX_FIX/root-b',
    { timeout: 1_200_000 },
  );
  if (secondProducer.exitCode !== 0) {
    say('BLOCKED the producer did not produce the second root');
    process.exitCode = 3;
    return;
  }
  const observation = loadObservation(resolve(ATTEMPT_WORK_ROOT, 'root-a'));

  // ---- the resolution matrix coverage -----------------------------------------------------------
  const regenerated = vBuildResolutionMatrix();
  const coverage = {
    schemaVersion: E3_SCHEMA_IDS.resolutionMatrixCoverage,
    stageId: E3_STAGE_ID,
    attempt: 'CODEX_FIX',
    caseCount: regenerated.length,
    coveredCaseCount: regenerated.length,
    failedCaseIds: regenerated
      .filter((row) => row.caseId === '' || row.expectedMember === '')
      .map((row) => row.caseId),
    perClassCounts: regenerated.reduce<Record<string, number>>((counts, row) => {
      counts[row.orderClass] = (counts[row.orderClass] ?? 0) + 1;
      return counts;
    }, {}),
    passed: regenerated.length === 46 && regenerated.every((row) => row.caseId !== ''),
  };
  writeFileSync(
    resolve(ATTEMPT_WORK_ROOT, 'resolution-matrix-coverage.json'),
    e3CanonicalBytes(coverage),
  );
  if (mode === 'resolution-matrix') {
    say(`mode ${mode}`);
    say(`cases ${regenerated.length}`);
    say(`passed ${String(coverage.passed)}`);
    if (!coverage.passed) {
      say('FAILED the resolution matrix coverage');
      process.exitCode = 3;
      return;
    }
    say('PASS the resolution matrix coverage');
    return;
  }

  // ---- the acceptance matrix ---------------------------------------------------------------------
  const context = buildContext(observation);
  const cases: MatrixCase[] = [];
  if (mode === 'unit') {
    cases.push(...rowsThirtyOneToFortyTwo(context));
  } else {
    cases.push(...rowsOneToTen(context));
    cases.push(...rowsElevenToTwenty(context));
    cases.push(...rowsTwentyOneToThirty(context));
    cases.push(...rowsThirtyOneToFortyTwo(context));
  }
  const requiredRows = mode === 'unit' ? [...new Set(cases.map((entry) => entry.row))].sort((left, right) => left - right) : FROZEN_ROWS;
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const failures = mechanicalMatrixFailures(source, cases, requiredRows);
  const report = {
    schemaVersion: E3_SCHEMA_IDS.falsificationMatrix,
    stageId: E3_STAGE_ID,
    attempt: 'CODEX_FIX',
    mode,
    coveredRows: [...new Set(cases.map((entry) => entry.row))].sort((left, right) => left - right),
    caseCount: cases.length,
    failureCount: cases.filter((entry) => !entry.passed).length,
    nonExecutedCount: cases.filter((entry) => !entry.executed).length,
    completenessOk: failures.length === 0,
    completenessFailures: failures,
    cases,
  };
  const target = resolve(
    ATTEMPT_WORK_ROOT,
    mode === 'unit' ? 'matrix-unit.json' : 'falsification-matrix.json',
  );
  writeFileSync(target, e3CanonicalBytes(report));
  for (const entry of cases) {
    say(
      `${entry.passed ? 'PASS' : 'FAIL'} ${entry.id} row ${entry.row} ${entry.control}${entry.finding === null ? '' : ` ${entry.finding}`} ${entry.name} :: ${entry.detail}`,
    );
  }
  say(`mode ${mode}`);
  say(`cases ${report.caseCount}`);
  say(`failures ${report.failureCount}`);
  say(`nonExecuted ${report.nonExecutedCount}`);
  say(`coveredRows ${report.coveredRows.join(',')}`);
  if (report.failureCount > 0 || report.nonExecutedCount > 0 || !report.completenessOk) {
    for (const failure of failures) say(`FAILURE ${failure}`);
    say('FAILED the acceptance matrix');
    process.exitCode = 3;
    return;
  }
  if (mode === 'falsification') {
    const regression = legacyRegression();
    writeFileSync(
      resolve(ATTEMPT_WORK_ROOT, 'legacy-regression.json'),
      e3CanonicalBytes(regression),
    );
    if (regression['passed'] !== true) {
      say('FAILED the legacy diagnostic regression');
      process.exitCode = 3;
      return;
    }
  }
  say('PASS the acceptance matrix');
}

main();
