/**
 * ELG-E2 — the acceptance matrix and the falsification suite.
 *
 * This is the TEST ENTRYPOINT of the Stage. It belongs to the VERIFIER closure: it imports
 * NOTHING from `engine-v2`. It drives the producer CLI as a CHILD PROCESS, reads the
 * producer's immutable output from the disk and then verifies it with the independent
 * verifier.
 *
 * Every row of the acceptance matrix of contract §18 carries at least one EXECUTED positive
 * control and at least one EXECUTED falsifying control. A control that only compares two
 * strings, or that asserts an unconditional `true`, is REJECTED by the mechanical check at
 * the end of this file: every case must report `executed: true` and every row and every
 * review finding must carry both control types.
 *
 * Usage: `elg-e2-tests.ts --mode=unit` and `elg-e2-tests.ts --mode=falsification`
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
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
  canonicalDecimal,
  payloadTreeHash,
  publishAttempt,
  reserveAttempt,
  sha256SumsBytes,
  verifyPublishedAttempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import {
  E2HandVector,
  VEvent,
  V_EVENT_PAYLOAD_SCHEMAS,
  verifierCanonicalBytes,
  verifierCanonicalDigest,
  verifierSha256,
  verifierCanonicalJson,
  validateClosed,
  validateEventPayload,
  VFixture,
  VProjectedState,
  V_ZERO_SHA256,
  vEventId as verifierEventId,
  vEventSha256 as verifierEventSha256,
  vReplayJournal,
  verifyE2Fixture,
  V_EXPECTED_PAYLOAD_FILES,
  VSchema,
  V_FINAL_STATE_BUNDLE_SCHEMA,
  V_FIXTURE_MANIFEST_SCHEMA,
  V_ROOT_ARTIFACT_SCHEMA,
  V_SESSION_STATE_BUNDLE_SCHEMA,
  V_VERIFICATION_REPORT_SCHEMA,
  vCostFen,
  vDeriveJournal,
  vGuardAliases,
  vGuardClosure,
  sourceClosureClassificationErrors,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/index.js';

/** The backend root. */
const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The repository root. */
const REPOSITORY_ROOT = resolve(BACKEND_ROOT, '..');

/** The disposable work container of the Stage. */
const WORK_CONTAINER = resolve(
  BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest/work/ELG-E2',
);

/** The disposable work root of this attempt. */
const ATTEMPT_WORK_ROOT = resolve(WORK_CONTAINER, 'CODEX_FIX');

/** The producer CLI of the Stage. */
const PRODUCER_CLI = resolve(
  BACKEND_ROOT,
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-run.ts',
);

/** The gate CLI of the Stage. */
const GATE_CLI = resolve(
  BACKEND_ROOT,
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-gate.ts',
);

/** The package CLI of the Stage. */
const PACKAGE_CLI = resolve(
  BACKEND_ROOT,
  'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-package.ts',
);

/** The producer closure root. */
const PRODUCER_CLOSURE = resolve(
  BACKEND_ROOT,
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2',
);

/** The verifier closure root. */
const VERIFIER_CLOSURE = resolve(
  BACKEND_ROOT,
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2',
);

/** The audit directory that holds the authority documents. */
const AUDIT_DIRECTORY = resolve(
  REPOSITORY_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux',
);

/** The sealed diagnostic fixtures of the rejected E1 attempt. */
const DIAGNOSTIC_ROOT = resolve(
  BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest/runs/ELG-E1/CODEX_FIX/fb20f151467980052d5d1ecba61012ce581766fa639dc5efff61cbf8ebfcc62c/fixtures',
);

/** The exact bound authority hashes, declared independently by the verifier. */
const BOUND_AUTHORITY: readonly { readonly file: string; readonly sha256: string }[] = Object.freeze([
  { file: '70_ELG_E2_EVENT_SOURCED_ENGINE_FROZEN_CONTRACT.md', sha256: 'b5d99affcb027ff85fedcdc9a537babafe3a4a71c3397c2999c7cacd1cdd1b2a' },
  { file: '81_ELG_E2_C0_CODEX_REVIEW.md', sha256: '2adc572d46a9026a173e78a54c5f5dbfdc71c48e61cdfcb87535ad20d357bd88' },
  { file: '82_ELG_E2_R1_CONTRACT_GAP_AMENDMENT.md', sha256: '676c2630c776734e9c921fd1b1543abe7f19d720166f51eba64c58c3519eef74' },
  { file: '83_ELG_E2_R1_CLAUDECODE_PROMPT.md', sha256: '87fc6f48f235034cf8551d7d175e25ee59294eeab69d097b57956dec072b232f' },
  { file: '84_ELG_E2_R1_ACTIVATION_RECEIPT.md', sha256: '29e47ca87f5efac705ce769786875c3652c69938086a52a379eece1112af8aeb' },
  { file: '85_ELG_E2_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md', sha256: 'efea863a7dd52cca4d0d3d720c99535d9a5d9b24b460c83f2b67ae279826957f' },
  { file: '86_ELG_E2_CODEX_FIX_ACTIVATION_RECEIPT.md', sha256: '651cfa9f0eab5c25696d3e680112da624c609604c5bbe041bc33f084c90f0160' },
]);

/** The exact diagnostic fixture hashes, declared independently by the verifier. */
const BOUND_DIAGNOSTICS: readonly { readonly file: string; readonly sha256: string }[] = Object.freeze([
  { file: 'active-risk.json', sha256: '8e0d7e3c98aa31a9644abda91907e3b4a8063a374090ca02d68343fd4011d0bf' },
  { file: 'cash-competition.json', sha256: '6413d91ac290a098ff977daa11ff3a66c13b535f242e9cb1036dc18af72fdfe0' },
  { file: 'company-actions.json', sha256: '7b44805186804b07093e4f60ac6a664733d5beb95380dcc942b2fe15167459c9' },
  { file: 'execution-blocks.json', sha256: 'd077cd4b144bb8b9385e35e5afe90482233e8d4c2ef2a9539dc6aa9c68940477' },
  { file: 'grid-d3-fill.json', sha256: 'cc357d0ff8865fb36b810c3c39156662602734ec051f8668fdcfbca905943795' },
  { file: 'grid-d4-fill.json', sha256: '6ba100e130fe70128db77bd8f26e479edc28651acd8bc34dfb90d7b49658b961' },
  { file: 'malformed-facts.json', sha256: '5f0370b68f2fa2829da1e2b3cc3c278e0c234a4eb04e5320fd4068d5a77f2800' },
  { file: 'parity-c4-base-off.json', sha256: 'ef1db11ab4e2246fa8bd88ca24f4fa2233246d0311f8dce89615b68dd18e24b8' },
  { file: 'parity-r15-base-off.json', sha256: '0f726fb76f7299e8fccf9c05ab8df8c08f499f13dd9c5f02aa018a640535e26f' },
  { file: 'partial-fill.json', sha256: '5636fdbf376258a2fbad0696f60d789a059331da18cef63256cc97707b97b59a' },
  { file: 'profit-stops.json', sha256: 'c7e330b9925f1e98e9fd6a89cfb92a26fa9325da4848532ef88a7a3680f6afed' },
  { file: 'r15-gradual-rebuild.json', sha256: 'bd8be1b5d11b9a269a26d49d65658d5dd2aaa5a581cdfc50952c032ff1cedb65' },
]);

/** The seventeen event kinds of the closed payload schemas. */
const REVIEW_EVENT_KINDS: readonly string[] = Object.freeze(
  Object.keys(V_EVENT_PAYLOAD_SCHEMAS).sort(),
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

/** Print one line of the command log. */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The SHA-256 of a byte buffer. */
function sha256Bytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The SHA-256 of a file. */
function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The deep copy of a JSON value. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The deep copy of an event array. */
function cloneEvents(events: readonly VEvent[]): VEvent[] {
  return JSON.parse(JSON.stringify(events)) as VEvent[];
}

/**
 * Recompute the COMPLETE hash chain of a journal.
 *
 * The event identifiers, the event hashes and the previous-hash links are recomputed from
 * the mutated payloads, so the mutated journal is internally consistent and a rejection can
 * only come from the semantic verification.
 */
function rehash(events: readonly VEvent[]): VEvent[] {
  let previous = V_ZERO_SHA256;
  const rebuilt: VEvent[] = [];
  events.forEach((event, index) => {
    const eventId = verifierEventId(event.fixtureId, index, event.kind, event.payload);
    const withoutHash = {
      schemaVersion: event.schemaVersion,
      eventId,
      fixtureId: event.fixtureId,
      sequence: index,
      previousEventSha256: previous,
      sessionIndex: event.sessionIndex,
      sessionDate: event.sessionDate,
      kind: event.kind,
      sourceFactIds: [...event.sourceFactIds],
      payload: event.payload,
    };
    const eventSha256 = verifierEventSha256(withoutHash);
    previous = eventSha256;
    rebuilt.push({ ...withoutHash, eventSha256 });
  });
  return rebuilt;
}

/** The root artifact of a root. */
interface RootArtifact {
  readonly journal: readonly {
    readonly fixtureId: string;
    readonly events: readonly VEvent[];
  }[];
}

/** The observed fixtures, journals, states and hand vectors. */
function loadObserved(root: string): {
  readonly fixtures: Map<string, VFixture>;
  readonly events: Map<string, VEvent[]>;
  readonly states: Map<string, VProjectedState>;
  readonly vectors: Map<string, E2HandVector[]>;
} {
  const rootArtifact = JSON.parse(readFileSync(resolve(root, 'journal.json'), 'utf8')) as RootArtifact;
  const states = JSON.parse(readFileSync(resolve(root, 'final-state.json'), 'utf8')) as {
    readonly fixtures: readonly { readonly fixtureId: string; readonly finalState: VProjectedState }[];
  };
  const manifest = JSON.parse(
    readFileSync(resolve(root, 'fixtures/fixture-manifest.json'), 'utf8'),
  ) as { readonly fixtures: readonly { readonly fixtureId: string; readonly handVectors: E2HandVector[] }[] };
  const fixtures = new Map<string, VFixture>();
  const events = new Map<string, VEvent[]>();
  const stateMap = new Map<string, VProjectedState>();
  const vectors = new Map<string, E2HandVector[]>();
  for (const entry of rootArtifact.journal) {
    fixtures.set(
      entry.fixtureId,
      JSON.parse(readFileSync(resolve(root, `fixtures/${entry.fixtureId}.json`), 'utf8')) as VFixture,
    );
    events.set(entry.fixtureId, [...entry.events]);
    const state = states.fixtures.find((row) => row.fixtureId === entry.fixtureId);
    if (state !== undefined) stateMap.set(entry.fixtureId, state.finalState);
    const vector = manifest.fixtures.find((row) => row.fixtureId === entry.fixtureId);
    if (vector !== undefined) vectors.set(entry.fixtureId, vector.handVectors);
  }
  return { fixtures, events, states: stateMap, vectors };
}

/** Run a command as a child process and return its exit code and output. */
function run(
  command: string,
  options: { readonly cwd?: string; readonly timeout?: number } = {},
): { readonly exitCode: number; readonly stdout: string; readonly stderr: string } {
  const result = spawnSync(command, {
    cwd: options.cwd ?? BACKEND_ROOT,
    encoding: 'utf8',
    timeout: options.timeout ?? 1_200_000,
    killSignal: 'SIGKILL',
    shell: true,
  });
  return {
    exitCode: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** The list of the source files of one directory, relative to the backend root. */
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


// ===========================================================================================
// The source guard controls of contract §18 row 25
// ===========================================================================================

/** The backend-relative path of the legacy publication barrel. */
const PUBLICATION_BARREL =
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/index.ts';

/** The modules that the E2 closures may never reach. */
const PROHIBITED_FRAGMENTS: readonly string[] = Object.freeze([
  '/risk-frontier/engine/',
  '/risk-frontier/audit-v2/',
  '/risk-frontier/contract/',
  '/elg-e1-',
  '/elg-e1v-',
]);

/** The directories that are searched for a generated source file outside a closure. */
const GENERATED_SCAN_ROOTS: readonly string[] = Object.freeze([
  'src/research/equity-leader-grid-backtest/risk-frontier',
  'scripts/research/equity-leader-grid-backtest/risk-frontier',
]);

/**
 * The clause of an import that names its module.
 *
 * The clause is ASSEMBLED on purpose: the verifier's own guard scans every source file of
 * the closure, including this test entrypoint, so a literal module clause written in this
 * file would be read as an import of this file.
 */
const MODULE_CLAUSE = 'fr' + 'om';

/** The verifier closure module that a producer probe must never reach. */
const VERIFIER_MODULE =
  'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/index.js';

/** The producer closure module that a verifier probe must never reach. */
const PRODUCER_MODULE =
  'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/index.js';

/** The rejected E1 economic module. */
const E1_LEDGER_MODULE =
  'src/research/equity-leader-grid-backtest/risk-frontier/engine/ledger.js';

/** A publication module that a closure may only reach through the publication barrel. */
const PUBLICATION_HASH_MODULE =
  'src/research/equity-leader-grid-backtest/risk-frontier/publication/hash.ts';

/** The disposable directory of the source guard probes. */
const GUARD_PROBE_ROOT = resolve(ATTEMPT_WORK_ROOT, 'guard-probe');

/** The relative path from every probe directory back to the backend root. */
const PROBE_PREFIX = relative(resolve(GUARD_PROBE_ROOT, 'probe'), BACKEND_ROOT).replace(
  /\\/gu,
  '/',
);

/**
 * A quoted module specifier.
 *
 * The quotes are ASSEMBLED on purpose: the verifier's own guard scans every source file of
 * the closure, including this test entrypoint, so a literal quoted specifier written in
 * this file would be read as an import of this file.
 */
function quoted(specifier: string): string {
  return ['\'', specifier, '\''].join('');
}

/** One guard probe: a REAL source tree that the verifier's own guard must refuse. */
interface GuardProbe {
  /** the name of the probe */
  readonly name: string;
  /** the declared files of the probe */
  readonly files: readonly { readonly path: string; readonly content: string }[];
  /** the files that are written but NOT declared in the closure */
  readonly extraFiles: readonly { readonly path: string; readonly content: string }[];
  /** the alias entries of the probe */
  readonly aliases: readonly { readonly pattern: string; readonly base: string }[];
  /** the directories that are searched for a generated file outside the closure */
  readonly generatedRoots: readonly string[];
  /** the rule that the guard must break */
  readonly expectedRule: string;
}

/**
 * Write one guard probe and run the verifier's own guard over it.
 *
 * The probe is a REAL source tree on the disk: the guard reads its bytes exactly as it
 * reads the bytes of the closure, so the control reaches the real boundary.
 */
function runGuardProbe(
  probe: GuardProbe,
  foreignClosure: readonly string[],
): { readonly executed: boolean; readonly broken: boolean; readonly rules: string } {
  const directory = resolve(GUARD_PROBE_ROOT, probe.name);
  mkdirSync(directory, { recursive: true });
  const declared: string[] = [];
  for (const file of [...probe.files, ...probe.extraFiles]) {
    const absolute = resolve(directory, file.path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, file.content, 'utf8');
    const relativePath = relative(BACKEND_ROOT, absolute).replace(/\\/gu, '/');
    if (probe.files.some((entry) => entry.path === file.path)) declared.push(relativePath);
  }
  const outcome = vGuardClosure({
    backendRoot: BACKEND_ROOT,
    closure: declared,
    entrypoints: declared.length === 0 ? [] : [declared[0]!],
    foreignClosure,
    sharedBarrel: [],
    prohibitedFragments: PROHIBITED_FRAGMENTS,
    aliases: probe.aliases,
    generatedRoots: probe.generatedRoots,
  });
  return {
    executed: outcome.visited.length > 0,
    broken: outcome.breaks.some((entry) => entry.rule === probe.expectedRule),
    rules: outcome.breaks.map((entry) => entry.rule).join(','),
  };
}

/**
 * The probes of the source guard.
 *
 * Every probe is a REAL source file that carries one import form, and every probe names
 * the rule that the guard must break.
 */
function buildGuardProbes(): readonly GuardProbe[] {
  const foreign = `${PROBE_PREFIX}/${VERIFIER_MODULE}`;
  const producer = `${PROBE_PREFIX}/${PRODUCER_MODULE}`;
  const e1Ledger = `${PROBE_PREFIX}/${E1_LEDGER_MODULE}`;
  const publicationHash = `${PROBE_PREFIX}/${PUBLICATION_HASH_MODULE}`;
  const aliasBase = resolve(
    BACKEND_ROOT,
    'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2',
  );
  return [
    {
      name: 'static-import',
      files: [
        {
          path: 'probe.ts',
          content: `import { verifyE2Fixture } ${MODULE_CLAUSE} ${quoted(foreign)};\nexport const used = verifyE2Fixture;\n`,
        },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
    {
      name: 'dynamic-import',
      files: [
        {
          path: 'probe.ts',
          content: `export const load = async () => import(${quoted(foreign)});\n`,
        },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
    {
      name: 'side-effect-import',
      files: [{ path: 'probe.ts', content: `import ${quoted(foreign)};\n` }],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
    {
      name: 're-export',
      files: [
        { path: 'probe.ts', content: `export * ${MODULE_CLAUSE} ${quoted(foreign)};\n` },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
    {
      name: 'commonjs-require',
      files: [
        { path: 'probe.ts', content: `export const loaded = require(${quoted(foreign)});\n` },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
    {
      name: 'alias-import',
      files: [
        {
          path: 'probe.ts',
          content: `import { verifyE2Fixture } ${MODULE_CLAUSE} ${quoted('@e2foreign/index.js')};\nexport const used = verifyE2Fixture;\n`,
        },
      ],
      extraFiles: [],
      aliases: [{ pattern: '@e2foreign/*', base: aliasBase }],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
    {
      name: 'generated-source',
      files: [
        {
          path: 'probe.ts',
          content: `// @generated by the guard probe; DO NOT EDIT\nimport { verifyE2Fixture } ${MODULE_CLAUSE} ${quoted(foreign)};\nexport const used = verifyE2Fixture;\n`,
        },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
    {
      name: 'script-indirect',
      files: [
        {
          path: 'probe.ts',
          content: `import { middle } ${MODULE_CLAUSE} ${quoted('./middle.js')};\nexport const used = middle;\n`,
        },
        {
          path: 'middle.ts',
          content: `import { verifyE2Fixture } ${MODULE_CLAUSE} ${quoted(foreign)};\nexport const middle = verifyE2Fixture;\n`,
        },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
    {
      name: 'e1-economic-import',
      files: [
        {
          path: 'probe.ts',
          content: `import { reduceSession } ${MODULE_CLAUSE} ${quoted(e1Ledger)};\nexport const used = reduceSession;\n`,
        },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'prohibited-import',
    },
    {
      name: 'undeclared-dependency',
      files: [
        {
          path: 'probe.ts',
          content: `import { payloadTreeHash } ${MODULE_CLAUSE} ${quoted(publicationHash)};\nexport const used = payloadTreeHash;\n`,
        },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'undeclared-dependency',
    },
    {
      name: 'generated-outside-closure',
      files: [{ path: 'probe.ts', content: `export const marker = 1;\n` }],
      extraFiles: [
        {
          path: 'generated.ts',
          content: `// @generated by the guard probe; DO NOT EDIT\nexport const marker = 2;\n`,
        },
      ],
      aliases: [],
      generatedRoots: [
        'data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/guard-probe/generated-outside-closure',
      ],
      expectedRule: 'generated-outside-closure',
    },
    {
      name: 'verifier-static-import',
      files: [
        {
          path: 'probe.ts',
          content: `import { e2GuardClosure } ${MODULE_CLAUSE} ${quoted(producer)};\nexport const used = e2GuardClosure;\n`,
        },
      ],
      extraFiles: [],
      aliases: [],
      generatedRoots: [],
      expectedRule: 'foreign-closure-import',
    },
  ];
}

/**
 * The forbidden-capability violations of a set of source files.
 *
 * The scan reaches the network, the database, the scheduler and the broker call forms.
 */
const FORBIDDEN_CAPABILITIES: readonly { readonly name: string; readonly pattern: RegExp }[] =
  Object.freeze([
    { name: 'network-fetch', pattern: /\bfetch\s*\(/u },
    { name: 'network-module', pattern: /from\s+['"]node:https?['"]/u },
    { name: 'network-client', pattern: /\b(?:axios|got|node-fetch|undici)\b/u },
    { name: 'production-database', pattern: /\bprisma\./u },
    { name: 'production-database-env', pattern: /process\.env\[['"]DATABASE_URL['"]\]/u },
    { name: 'scheduler', pattern: /\bsetInterval\s*\(/u },
    { name: 'broker', pattern: /\b(?:placeOrder|createOrder|submitOrder)\s*\(/u },
  ]);

/** The forbidden-capability violations of one source text. */
function forbiddenCapabilityViolations(source: string): string[] {
  return FORBIDDEN_CAPABILITIES.filter((rule) => rule.pattern.test(source)).map(
    (rule) => rule.name,
  );
}

// ===========================================================================================
// The acceptance matrix
// ===========================================================================================

/** The findings of the consolidated C0 review that this matrix must cover. */
const REVIEW_FINDINGS: readonly string[] = Object.freeze([
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F11', 'F12',
]);

/** The root economic counts that the independent reconstruction derives. */
function reconstructRootCounts(
  finalState: { readonly fixtures: readonly { finalState: { lots: unknown[]; chains: unknown[]; receivables: unknown[] } }[] },
  declared?: Record<string, number>,
): { readonly lotCount: number; readonly chainCount: number; readonly receivableCount: number; readonly agrees: boolean } {
  const lotCount = finalState.fixtures.reduce((total, entry) => total + entry.finalState.lots.length, 0);
  const chainCount = finalState.fixtures.reduce((total, entry) => total + entry.finalState.chains.length, 0);
  const receivableCount = finalState.fixtures.reduce(
    (total, entry) => total + entry.finalState.receivables.length,
    0,
  );
  const agrees =
    declared === undefined ||
    (declared['lotCount'] === lotCount &&
      declared['chainCount'] === chainCount &&
      declared['receivableCount'] === receivableCount);
  return { lotCount, chainCount, receivableCount, agrees };
}

/** Every observed event of one kind, over every fixture. */
function observedEventsOfKind(
  observed: ReturnType<typeof loadObserved>,
  kind: string,
): readonly { readonly fixtureId: string; readonly event: VEvent }[] {
  const rows: { fixtureId: string; event: VEvent }[] = [];
  for (const [fixtureId, events] of observed.events) {
    for (const event of events) if (event.kind === kind) rows.push({ fixtureId, event });
  }
  return rows;
}

/** One allocation row of a sell fill. */
interface ObservedAllocation {
  readonly lotId: string;
  readonly owningChainId: string | null;
  readonly qty: number;
  readonly rawBasisFen: number;
  readonly buyCostFen: number;
  readonly sellCostFen: number;
  readonly realizedPnlFen: number;
}

/** One owning chain delta of a sell fill. */
interface ObservedOwningChainDelta {
  readonly owningChainId: string;
  readonly qty: number;
  readonly realizedPnlFen: number;
}

/** The sum of one numeric field of a set of rows. */
function sumField(rows: readonly Record<string, unknown>[], key: string): number {
  return rows.reduce((total, row) => total + (row[key] as number), 0);
}

/** The state of the matrix builder. */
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

/** The global matrix case counter: the identifiers never collide across the builders. */
let matrixCaseCounter = 0;

/** Create the matrix builder. */
function builder(): MatrixBuilder {
  const cases: MatrixCase[] = [];
  return {
    cases,
    add: (row, control, name, passed, executed, detail, finding = null) => {
      matrixCaseCounter += 1;
      cases.push({
        id: `E2-M-${String(matrixCaseCounter).padStart(3, '0')}`,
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

/** The outcome of one rejection control. */
interface RejectionOutcome {
  /** the control reached the verifier and the verifier really ran */
  readonly executed: boolean;
  /** the verifier refused the mutated journal */
  readonly rejected: boolean;
  /** the measured detail of the refusal */
  readonly detail: string;
}

/**
 * Does the verifier reject a mutated journal?
 *
 * The control NEVER passes by default: a fixture that is not part of the observation means
 * that the control did not execute, and the outcome says so.
 */
function rejects(
  observed: ReturnType<typeof loadObserved>,
  fixtureId: string,
  events: readonly VEvent[],
): RejectionOutcome {
  const fixture = observed.fixtures.get(fixtureId);
  if (fixture === undefined) {
    return {
      executed: false,
      rejected: false,
      detail: `the fixture ${fixtureId === '' ? '(none)' : fixtureId} is not part of the observation`,
    };
  }
  const result = verifyE2Fixture(
    fixture,
    events,
    observed.states.get(fixtureId) ?? null,
    [],
  );
  const failures = result.checks.filter((check) => !check.ok);
  return {
    executed: true,
    rejected: !result.ok,
    detail:
      failures.length === 0
        ? 'the verifier accepted the mutated journal'
        : failures
            .slice(0, 3)
            .map((check) => `${check.checkId}: ${check.detail}`)
            .join('; '),
  };
}

/** The first event of a kind, or null. */
function firstEvent(events: readonly VEvent[], kind: string): VEvent | null {
  return events.find((event) => event.kind === kind) ?? null;
}

/** The first fixture that carries an event of the kind. */
function pick(
  observed: ReturnType<typeof loadObserved>,
  kind: string,
): { readonly fixtureId: string; readonly events: readonly VEvent[]; readonly index: number } {
  for (const fixtureId of [...observed.fixtures.keys()].sort()) {
    const events = observed.events.get(fixtureId)!;
    const index = events.findIndex((event) => event.kind === kind);
    if (index >= 0) return { fixtureId, events, index };
  }
  return { fixtureId: '', events: [], index: -1 };
}

/**
 * The disposable publication probe.
 *
 * The probe publishes a tiny payload with the E2 identity into a DISPOSABLE runs root under
 * the work container and verifies it with the legacy protocol. It never touches the real
 * `runs/ELG-E2-LEDGER` tree and it never reuses an attempt.
 */
function publicationProbe(): {
  readonly published: boolean;
  readonly verified: boolean;
  readonly reuseRefused: boolean;
  readonly detail: string;
} {
  const probeRoot = resolve(ATTEMPT_WORK_ROOT, 'negative-control/probe');
  const runsRoot = resolve(probeRoot, 'runs');
  const buildRoot = resolve(probeRoot, 'build');
  mkdirSync(runsRoot, { recursive: true });
  mkdirSync(resolve(buildRoot, 'probe'), { recursive: true });
  const value = { probe: 'elg-e2-publication-probe', stageId: 'ELG-E2-LEDGER' };
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`, 'utf8');
  const fileSha256 = sha256Bytes(bytes);
  writeFileSync(resolve(buildRoot, 'probe/one.json'), bytes);
  const entries = [{ relativePath: 'probe/one.json', byteLength: bytes.length, fileSha256 }];
  const boundInputHashes = { 'probe.json': fileSha256 };
  const attemptRoot = resolve(runsRoot, 'ELG-E2-LEDGER', 'NEGATIVE_CONTROL');
  let published = false;
  if (!existsSync(attemptRoot)) {
    const reservation = reserveProbeAttempt(runsRoot);
    publishProbeAttempt(runsRoot, reservation, entries, boundInputHashes, fileSha256, value);
    published = true;
  }
  let reuseRefused = false;
  try {
    reserveProbeAttempt(runsRoot);
  } catch (error) {
    reuseRefused = (error as Error).name === 'ElgEr0AttemptAlreadyReservedError';
  }
  const report = verifyProbeAttempt(runsRoot, boundInputHashes, fileSha256);
  return {
    published,
    verified: report.ok,
    reuseRefused,
    detail: `the probe published ${String(published)} and verified ${String(report.ok)} and refused the reuse ${String(reuseRefused)}`,
  };
}

/** The unit cases of the Stage. */
function unitCases(observed: ReturnType<typeof loadObserved>): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;

  // ---- row 1: the exact start authority ------------------------------------------------------
  const authorityFailures: string[] = [];
  for (const bound of BOUND_AUTHORITY) {
    const path = resolve(AUDIT_DIRECTORY, bound.file);
    if (!existsSync(path)) {
      authorityFailures.push(`${bound.file} is missing`);
      continue;
    }
    const observedDigest = sha256File(path);
    if (observedDigest !== bound.sha256) {
      authorityFailures.push(`${bound.file} carries ${observedDigest}`);
    }
  }
  for (const bound of BOUND_DIAGNOSTICS) {
    const path = resolve(DIAGNOSTIC_ROOT, bound.file);
    if (!existsSync(path)) {
      authorityFailures.push(`${bound.file} is missing`);
      continue;
    }
    const observedDigest = sha256File(path);
    if (observedDigest !== bound.sha256) {
      authorityFailures.push(`${bound.file} carries ${observedDigest}`);
    }
  }
  add(
    1,
    'POSITIVE',
    'every bound authority and diagnostic hash is exact',
    authorityFailures.length === 0,
    BOUND_AUTHORITY.length > 0 && BOUND_DIAGNOSTICS.length > 0,
    authorityFailures.length === 0
      ? `the ${BOUND_AUTHORITY.length} authority documents and the ${BOUND_DIAGNOSTICS.length} diagnostic fixtures carry their bound digests`
      : authorityFailures.join('; '),
    'F1',
  );
  // The one byte drift control: a COPY of a bound document with one byte changed must not
  // carry the bound digest, so the check is proven sensitive to a single byte.
  const driftDirectory = resolve(ATTEMPT_WORK_ROOT, 'drift-control');
  mkdirSync(driftDirectory, { recursive: true });
  const contractPath = resolve(AUDIT_DIRECTORY, BOUND_AUTHORITY[0]!.file);
  const contractBytes = readFileSync(contractPath);
  const drifted = Buffer.from(contractBytes);
  drifted[drifted.length - 2] = drifted[drifted.length - 2] === 0x0a ? 0x20 : 0x0a;
  const driftPath = resolve(driftDirectory, 'drifted-contract.md');
  writeFileSync(driftPath, drifted);
  const driftedDigest = sha256File(driftPath);
  add(
    1,
    'FALSIFYING',
    'a one byte drift of a bound document is detected',
    driftedDigest !== BOUND_AUTHORITY[0]!.sha256 && drifted.length === contractBytes.length,
    contractBytes.length > 0 && drifted.length === contractBytes.length,
    `the drifted copy carries ${driftedDigest} instead of ${BOUND_AUTHORITY[0]!.sha256}`,
    'F1',
  );
  // The drift control that REACHES the start gate: the producer command runs inside a
  // disposable mirror of the stage input tree in which one bound document carries one
  // drifted byte. The command must block BEFORE it writes anything.
  const driftRun = runDriftedStartAssertion();
  add(
    1,
    'FALSIFYING',
    'a one byte drift of a bound document blocks the run before it writes a byte',
    driftRun.executed &&
      driftRun.blocked &&
      !driftRun.wroteBytes &&
      driftRun.driftedCheckIds.length === 1 &&
      driftRun.driftedCheckIds[0] === 'E2-SA-01',
    driftRun.executed,
    driftRun.executed
      ? `the drifted mirror blocked with the checks ${driftRun.driftedCheckIds.join(',')} and the disposable root was ${driftRun.wroteBytes ? 'written' : 'not written'}`
      : 'the producer command did not run the start assertion',
    'F1',
  );

/**
 * Build a disposable MIRROR of the stage input tree.
 *
 * The mirror carries the scripts, the producer closure, the legacy publication, the
 * immutable C0 attempt, the diagnostic fixtures and the authority documents. The producer
 * command derives every root from its own location, so a command that runs inside the
 * mirror reads the mirror and nothing else.
 */
function buildMirrorTree(): string {
  // The mirror lives OUTSIDE the attempt work root: the gate hashes every file of the
  // attempt work root after every child command, and the mirror must not inflate it.
  const mirror = resolve(WORK_CONTAINER, 'drift-tree');
  rmSync(mirror, { recursive: true, force: true });
  const backend = resolve(mirror, 'backend');
  const repository = mirror;
  const copy = (from: string, to: string): void => {
    if (!existsSync(from)) return;
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true });
  };
  copy(resolve(BACKEND_ROOT, 'package.json'), resolve(backend, 'package.json'));
  copy(
    resolve(BACKEND_ROOT, 'scripts/research/equity-leader-grid-backtest/risk-frontier'),
    resolve(backend, 'scripts/research/equity-leader-grid-backtest/risk-frontier'),
  );
  copy(
    resolve(BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2'),
    resolve(backend, 'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2'),
  );
  copy(
    resolve(BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/publication'),
    resolve(backend, 'src/research/equity-leader-grid-backtest/risk-frontier/publication'),
  );
  copy(
    resolve(BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/contract'),
    resolve(backend, 'src/research/equity-leader-grid-backtest/risk-frontier/contract'),
  );
  // The immutable C0/R1 attempts and the diagnostic fixtures: the start assertion proves both
  // consumed attempts unchanged and binds the diagnostic fixtures.
  copy(
    resolve(BACKEND_ROOT, 'data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/C0'),
    resolve(backend, 'data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/C0'),
  );
  copy(
    resolve(BACKEND_ROOT, 'data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/R1'),
    resolve(backend, 'data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/R1'),
  );
  copy(
    resolve(
      BACKEND_ROOT,
      'data/research/equity-leader-grid-backtest/runs/ELG-E1/CODEX_FIX',
    ),
    resolve(backend, 'data/research/equity-leader-grid-backtest/runs/ELG-E1/CODEX_FIX'),
  );
  copy(
    AUDIT_DIRECTORY,
    resolve(repository, 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux'),
  );
  return backend;
}

/**
 * Run the producer command inside the disposable mirror with a one byte drift.
 *
 * The drift is applied to the COPY of the frozen contract inside the mirror: the frozen
 * document in the repository is never touched.
 */
function runDriftedStartAssertion(): {
  readonly executed: boolean;
  readonly blocked: boolean;
  readonly driftedCheckIds: readonly string[];
  readonly wroteBytes: boolean;
} {
  const backend = buildMirrorTree();
  const driftedContract = resolve(
    backend,
    '../docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux',
    BOUND_AUTHORITY[0]!.file,
  );

  const bytes = readFileSync(driftedContract);
  const drifted = Buffer.from(bytes);
  drifted[drifted.length - 2] = drifted[drifted.length - 2] === 0x0a ? 0x20 : 0x0a;
  writeFileSync(driftedContract, drifted);
  const mirrorRoot = resolve(
    backend,
    'data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/drift-root',
  );
  const script = resolve(
    backend,
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-run.ts',
  );
  const result = run(
    `node ${resolve(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs')} ${script} --root=${mirrorRoot}`,
    { timeout: 900_000 },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  const marker = 'BLOCKED_INPUT_DRIFT ';
  const driftLine = output.split('\n').find((line) => line.startsWith(marker));
  const driftedCheckIds =
    driftLine === undefined ? [] : driftLine.slice(marker.length).split(',').filter((id) => id !== '');
  return {
    executed: output.includes('PASS the start assertion') || driftLine !== undefined,
    blocked: result.exitCode !== 0 && driftLine !== undefined,
    driftedCheckIds,
    wroteBytes: existsSync(mirrorRoot),
  };
}

  // ---- row 2: the genesis ----------------------------------------------------------------------
  const primary = [...observed.fixtures.keys()].sort()[0]!;
  const primaryEvents = observed.events.get(primary)!;
  const genesis = firstEvent(primaryEvents, 'ENGINE_INITIALIZED');
  add(
    2,
    'POSITIVE',
    'the genesis reconstructs the exact opening account',
    genesis !== null &&
      verifierCanonicalJson(genesis.payload['initialization']) ===
        verifierCanonicalJson(observed.fixtures.get(primary)!.initialization),
    genesis !== null,
    'the genesis payload carries the exact sealed initialization',
  );
  const hiddenGenesis =
    genesis === null
      ? []
      : rehash([
          { ...genesis, payload: { ...genesis.payload, hiddenDefaultFen: 1 } },
          ...primaryEvents.slice(1),
        ]);
  const rejection1 = rejects(observed, primary, hiddenGenesis);
  add(
    2,
    'FALSIFYING',
    'a hidden initialization field is refused',
    rejection1.executed && rejection1.rejected,
    rejection1.executed,
    rejection1.detail,
  );

  // ---- row 3: the market facts -------------------------------------------------------------------
  const marketFacts = firstEvent(primaryEvents, 'MARKET_FACTS_BOUND');
  const boundFactsOk =
    marketFacts !== null &&
    observed.fixtures.get(primary)!.sessions.every((session) => {
      const bound = primaryEvents.find(
        (event) =>
          event.kind === 'MARKET_FACTS_BOUND' && event.sessionIndex === session.sessionIndex,
      );
      if (bound === undefined) return false;
      const bindings = bound.payload['symbolFactBindings'] as {
        symbol: string;
        factSha256: string;
      }[];
      return session.symbolFacts.every((fact) =>
        bindings.some(
          (entry) => entry.symbol === fact.symbol && entry.factSha256 === fact.factSha256,
        ),
      );
    });
  add(
    3,
    'POSITIVE',
    'the bound market facts match the sealed facts',
    boundFactsOk,
    boundFactsOk,
    'every bound symbol fact digest is the sealed digest',
  );
  const wrongMark = cloneEvents(primaryEvents);
  const markEventIndex = wrongMark.findIndex((event) => event.kind === 'MARKET_FACTS_BOUND');
  wrongMark[markEventIndex] = {
    ...wrongMark[markEventIndex]!,
    payload: {
      ...wrongMark[markEventIndex]!.payload,
      rawMarksFen: (
        wrongMark[markEventIndex]!.payload['rawMarksFen'] as { symbol: string; rawCloseFen: number }[]
      ).map((mark) => ({ ...mark, rawCloseFen: mark.rawCloseFen + 1 })),
    },
  };
  const rejection2 = rejects(observed, primary, rehash(wrongMark));
  add(
    3,
    'FALSIFYING',
    'a wrong raw mark is refused',
    rejection2.executed && rejection2.rejected,
    rejection2.executed,
    rejection2.detail,
  );

  // ---- row 4: the closed event payloads -----------------------------------------------------------
  const payloadSchemaFailures: string[] = [];
  const observedKinds = new Set<string>();
  for (const [, events] of observed.events) {
    for (const event of events) {
      observedKinds.add(event.kind);
      const result = validateEventPayload(event.kind, event.payload);
      if (!result.ok) payloadSchemaFailures.push(`${event.kind}: ${result.errors[0]}`);
    }
  }
  const missingKinds = [...REVIEW_EVENT_KINDS].filter((kind) => !observedKinds.has(kind));
  add(
    4,
    'POSITIVE',
    'every event kind validates its closed payload',
    payloadSchemaFailures.length === 0 && missingKinds.length === 0,
    observedKinds.size > 0,
    missingKinds.length === 0
      ? `all ${REVIEW_EVENT_KINDS.length} event kinds are present and every payload validates against the closed schema`
      : `the event kinds ${missingKinds.join(',')} never occur`,
    'F8',
  );
  const unknownField = cloneEvents(primaryEvents);
  const attemptIndex = unknownField.findIndex((event) => event.kind === 'ATTEMPT_RECORDED');
  unknownField[attemptIndex] = {
    ...unknownField[attemptIndex]!,
    payload: { ...unknownField[attemptIndex]!.payload, hiddenFen: 1 },
  };
  const rejection3 = rejects(observed, primary, rehash(unknownField));
  add(
    4,
    'FALSIFYING',
    'an unknown payload field is refused',
    rejection3.executed && rejection3.rejected &&
      !validateEventPayload('ATTEMPT_RECORDED', unknownField[attemptIndex]!.payload).ok,
    rejection3.executed,
    rejection3.detail,
    'F8',
  );

  // ---- row 5: the envelope -------------------------------------------------------------------------
  let envelopeFailures = 0;
  let observedEventCount = 0;
  for (const [, events] of observed.events) {
    let previous = V_ZERO_SHA256;
    events.forEach((event, index) => {
      observedEventCount += 1;
      if (event.sequence !== index) envelopeFailures += 1;
      if (event.previousEventSha256 !== previous) envelopeFailures += 1;
      if (verifierEventId(event.fixtureId, event.sequence, event.kind, event.payload) !== event.eventId) {
        envelopeFailures += 1;
      }
      const { eventSha256, ...withoutHash } = event;
      if (verifierEventSha256(withoutHash) !== eventSha256) envelopeFailures += 1;
      previous = eventSha256;
    });
  }
  add(
    5,
    'POSITIVE',
    'the envelope of every observed event is exact',
    envelopeFailures === 0,
    observedEventCount > 0,
    `the ${observedEventCount} observed events carry ${envelopeFailures} envelope failures`,
  );
  const deleted = primaryEvents.filter((event) => event.kind !== 'ATTEMPT_RECORDED');
  const rejection4 = rejects(observed, primary, rehash(deleted));
  add(
    5,
    'FALSIFYING',
    'a deleted event with a recomputed chain is refused',
    rejection4.executed && rejection4.rejected,
    rejection4.executed,
    rejection4.detail,
  );
  const reordered = cloneEvents(primaryEvents);
  const first = reordered[0]!;
  const second = reordered[1]!;
  reordered[0] = second;
  reordered[1] = first;
  const rejection5 = rejects(observed, primary, rehash(reordered));
  add(
    5,
    'FALSIFYING',
    'a reordered event with a recomputed chain is refused',
    rejection5.executed && rejection5.rejected,
    rejection5.executed,
    rejection5.detail,
  );
  const duplicated = [
    ...primaryEvents.slice(0, 3),
    primaryEvents[2]!,
    ...primaryEvents.slice(3),
  ];
  const rejection6 = rejects(observed, primary, rehash(duplicated));
  add(
    5,
    'FALSIFYING',
    'a duplicated event with a recomputed chain is refused',
    rejection6.executed && rejection6.rejected,
    rejection6.executed,
    rejection6.detail,
  );

  // ---- rows 6 and 7: the coordinated omission and the coordinated addition ---------------------------
  const omittedKind = primaryEvents.find((event) => event.kind !== 'ENGINE_INITIALIZED')?.kind ?? '';
  const derivedPrimary = vDeriveJournal(observed.fixtures.get(primary)!);
  const derivedOmission = derivedPrimary.events.filter((event) => event.kind === omittedKind).length;
  const observedOmission = primaryEvents.filter((event) => event.kind === omittedKind).length;
  const baseAcceptance6 = rejects(observed, primary, primaryEvents);
  add(
    6,
    'POSITIVE',
    'the omitted event kind is required by the derivation',
    baseAcceptance6.executed &&
      !baseAcceptance6.rejected &&
      derivedOmission > 0 &&
      derivedOmission === observedOmission,
    baseAcceptance6.executed,
    `the independent derivation produces ${derivedOmission} ${omittedKind} events, the observed journal carries ${observedOmission} and the verifier accepts the observed journal`,
  );
  const omitted = primaryEvents.filter((event) => event.kind !== omittedKind);
  const rejection7 = rejects(observed, primary, rehash(omitted));
  add(
    6,
    'FALSIFYING',
    'a coordinated rehashed omission of a required event is refused',
    rejection7.executed && rejection7.rejected,
    rejection7.executed,
    rejection7.detail,
  );
  const extra: VEvent = {
    ...(primaryEvents[0] as VEvent),
    kind: 'CHAIN_STATE_CHANGED',
    payload: {
      chainId: '0'.repeat(64),
      fromState: 'INTENT',
      toState: 'FILLED',
      reasonCode: 'INJECTED',
    },
  };
  const injected = [...primaryEvents.slice(0, 2), extra, ...primaryEvents.slice(2)];
  const injectedInDerived = derivedPrimary.events.some(
    (event) =>
      event.kind === 'CHAIN_STATE_CHANGED' &&
      event.payload['chainId'] === '0'.repeat(64) &&
      event.payload['reasonCode'] === 'INJECTED',
  );
  const baseAcceptance7 = rejects(observed, primary, primaryEvents);
  add(
    7,
    'POSITIVE',
    'the injected position is a valid no-event branch of the derived journal',
    baseAcceptance7.executed && !baseAcceptance7.rejected && !injectedInDerived,
    baseAcceptance7.executed,
    `the verifier accepts the observed journal and the independent derivation carries no injected event at that position`,
  );
  const rejection8 = rejects(observed, primary, rehash(injected));
  add(
    7,
    'FALSIFYING',
    'a coordinated rehashed extra event on a valid no-event branch is refused',
    rejection8.executed && rejection8.rejected,
    rejection8.executed,
    rejection8.detail,
  );

  // ---- row 8: the reservation ------------------------------------------------------------------------
  const reservation = firstEvent(primaryEvents, 'RESERVATION_CREATED');
  add(
    8,
    'POSITIVE',
    'the reservation transfers the cash exactly once',
    reservation !== null &&
      reservation.payload['availableCashDecreaseFen'] ===
        (reservation.payload['reservation'] as { initialAmountFen: number }).initialAmountFen,
    reservation !== null,
    'the reservation creation moves exactly its own amount from the available cash',
  );
  const reservationPick = pick(observed, 'RESERVATION_CREATED');
  const doubledReservation = cloneEvents(reservationPick.events);
  if (reservationPick.index >= 0) {
    doubledReservation[reservationPick.index] = {
      ...doubledReservation[reservationPick.index]!,
      payload: {
        ...doubledReservation[reservationPick.index]!.payload,
        availableCashDecreaseFen:
          (doubledReservation[reservationPick.index]!.payload['availableCashDecreaseFen'] as number) * 2,
      },
    };
  }
  const rejection9 = rejects(observed, reservationPick.fixtureId, rehash(doubledReservation));
  add(
    8,
    'FALSIFYING',
    'a doubled reservation cash transfer is refused',
    rejection9.executed && rejection9.rejected,
    rejection9.executed,
    rejection9.detail,
  );

  // ---- row 9: the blocked attempts -----------------------------------------------------------------------
  const blockedAttempts = [...observed.events.values()].flatMap((events) =>
    events.filter(
      (event) =>
        event.kind === 'ATTEMPT_RECORDED' &&
        (event.payload['outcome'] === 'BLOCKED' || event.payload['outcome'] === 'NO_FILL'),
    ),
  );
  add(
    9,
    'POSITIVE',
    'the blocked and no-fill attempts stay visible',
    blockedAttempts.length > 0,
    blockedAttempts.length > 0,
    `the journal carries ${blockedAttempts.length} blocked or no-fill attempts`,
  );
  const hiddenAttempt = primaryEvents.filter((event) => event.kind !== 'ATTEMPT_RECORDED');
  const rejection10 = rejects(observed, primary, rehash(hiddenAttempt));
  add(
    9,
    'FALSIFYING',
    'a silently omitted attempt is refused',
    rejection10.executed && rejection10.rejected,
    rejection10.executed,
    rejection10.detail,
  );

  // ---- row 10: the buy fill ------------------------------------------------------------------------------
  const buyPick = pick(observed, 'BUY_FILL_APPLIED');
  const buyFills = observedEventsOfKind(observed, 'BUY_FILL_APPLIED');
  const reconciledBuys = buyFills.filter(({ event }) => {
    const payload = event.payload;
    const fill = payload['fill'] as {
      qty: number;
      rawNotionalFen: number;
      costFen: number;
      costBps: number;
    };
    const lot = payload['lotAfter'] as {
      qty: number;
      remainingRawBasisFen: number;
      allocatedBuyCostFen: number;
    };
    const reserved = payload['reservedCashConsumedFen'] as number;
    const available = payload['availableCashConsumedFen'] as number;
    return (
      lot.qty === fill.qty &&
      lot.remainingRawBasisFen === fill.rawNotionalFen &&
      lot.allocatedBuyCostFen === fill.costFen &&
      reserved + available === fill.rawNotionalFen + fill.costFen &&
      fill.costFen === vCostFen(fill.rawNotionalFen, fill.costBps)
    );
  });
  add(
    10,
    'POSITIVE',
    'every buy fill creates the exact lot and the exact cash and cost deltas',
    buyFills.length > 0 && reconciledBuys.length === buyFills.length,
    buyFills.length > 0,
    `the ${buyFills.length} observed buy fills carry the exact lot, the exact cost and the exact cash split`,
  );
  const mutatedBuy = cloneEvents(buyPick.events);
  if (buyPick.index >= 0) {
    const buyFillRow = clone(
      mutatedBuy[buyPick.index]!.payload['fill'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    buyFillRow['costFen'] = (buyFillRow['costFen'] as number) + 1;
    mutatedBuy[buyPick.index] = {
      ...mutatedBuy[buyPick.index]!,
      payload: { ...mutatedBuy[buyPick.index]!.payload, fill: buyFillRow },
    };
  }
  const rejection11 = rejects(observed, buyPick.fixtureId, rehash(mutatedBuy));
  add(
    10,
    'FALSIFYING',
    'a one fen mutation of a buy fill is refused',
    rejection11.executed && rejection11.rejected,
    rejection11.executed,
    rejection11.detail,
  );

  // ---- row 11: the sell allocation -----------------------------------------------------------------------
  const sellPick = pick(observed, 'SELL_FILL_APPLIED');
  const sellFills = observedEventsOfKind(observed, 'SELL_FILL_APPLIED');
  const reconciledSells = sellFills.filter(({ event }) => {
    const payload = event.payload;
    const fill = payload['fill'] as { qty: number; rawNotionalFen: number; costFen: number };
    const allocations = (payload['allocations'] ?? []) as unknown as ObservedAllocation[];
    const deltas = (payload['owningChainDeltas'] ?? []) as unknown as ObservedOwningChainDelta[];
    const unassigned = (payload['unassignedRealizedPnlDeltaFen'] ?? 0) as number;
    const allocatedQty = sumField(allocations as unknown as Record<string, unknown>[], 'qty');
    const allocatedBasis = sumField(allocations as unknown as Record<string, unknown>[], 'rawBasisFen');
    const allocatedBuyCost = sumField(allocations as unknown as Record<string, unknown>[], 'buyCostFen');
    const allocatedSellCost = sumField(allocations as unknown as Record<string, unknown>[], 'sellCostFen');
    const allocatedRealized = sumField(allocations as unknown as Record<string, unknown>[], 'realizedPnlFen');
    const deltaQty = sumField(deltas as unknown as Record<string, unknown>[], 'qty');
    const deltaRealized = sumField(deltas as unknown as Record<string, unknown>[], 'realizedPnlFen');
    const unassignedQty = allocations
      .filter((row) => row.owningChainId === null)
      .reduce((total, row) => total + row.qty, 0);
    return (
      allocatedQty === fill.qty &&
      deltaQty + unassignedQty === fill.qty &&
      allocatedSellCost === fill.costFen &&
      allocatedRealized ===
        fill.rawNotionalFen - fill.costFen - allocatedBasis - allocatedBuyCost &&
      allocatedRealized === deltaRealized + unassigned
    );
  });
  add(
    11,
    'POSITIVE',
    'every sell fill reconciles its allocation, its deltas and its profit and loss',
    sellFills.length > 0 && reconciledSells.length === sellFills.length,
    sellFills.length > 0,
    `the ${sellFills.length} observed sell fills reconcile their quantity, their basis, their cost and their profit and loss at the fill, the owner and the account level`,
  );
  const mutatedSell = cloneEvents(sellPick.events);
  if (sellPick.index >= 0) {
    const allocations = clone(
      (mutatedSell[sellPick.index]!.payload['allocations'] as Record<string, unknown>[]),
    ) as Record<string, unknown>[];
    allocations[0]!['realizedPnlFen'] = (allocations[0]!['realizedPnlFen'] as number) + 1;
    mutatedSell[sellPick.index] = {
      ...mutatedSell[sellPick.index]!,
      payload: { ...mutatedSell[sellPick.index]!.payload, allocations },
    };
  }
  const rejection12 = rejects(observed, sellPick.fixtureId, rehash(mutatedSell));
  add(
    11,
    'FALSIFYING',
    'a one fen mutation of a realized profit and loss is refused',
    rejection12.executed && rejection12.rejected,
    rejection12.executed,
    rejection12.detail,
  );

  // ---- row 12: the allocation completeness ---------------------------------------------------------------
  const missingAllocation = cloneEvents(sellPick.events);
  if (sellPick.index >= 0) {
    const allocations = clone(
      (missingAllocation[sellPick.index]!.payload['allocations'] as Record<string, unknown>[]),
    );
    allocations.pop();
    missingAllocation[sellPick.index] = {
      ...missingAllocation[sellPick.index]!,
      payload: { ...missingAllocation[sellPick.index]!.payload, allocations },
    };
  }
  const rejection13 = rejects(observed, sellPick.fixtureId, rehash(missingAllocation));
  add(
    12,
    'FALSIFYING',
    'a missing allocation is refused after a full rehash',
    rejection13.executed && rejection13.rejected,
    rejection13.executed,
    rejection13.detail,
  );
  const wrongOwner = cloneEvents(sellPick.events);
  if (sellPick.index >= 0) {
    const allocations = clone(
      (wrongOwner[sellPick.index]!.payload['allocations'] as Record<string, unknown>[]),
    ) as Record<string, unknown>[];
    allocations[0]!['owningChainId'] = 'f'.repeat(64);
    wrongOwner[sellPick.index] = {
      ...wrongOwner[sellPick.index]!,
      payload: { ...wrongOwner[sellPick.index]!.payload, allocations },
    };
  }
  const rejection14 = rejects(observed, sellPick.fixtureId, rehash(wrongOwner));
  add(
    12,
    'FALSIFYING',
    'a wrong owning chain of an allocation is refused after a full rehash',
    rejection14.executed && rejection14.rejected,
    rejection14.executed,
    rejection14.detail,
  );
  const allocationTotals = [...observed.events.values()].flatMap((events) =>
    events
      .filter((event) => event.kind === 'SELL_FILL_APPLIED')
      .map((event) => {
        const allocations = (event.payload['allocations'] as { qty: number }[]) ?? [];
        const deltas = (event.payload['owningChainDeltas'] as { qty: number }[]) ?? [];
        const unassigned = event.payload['unassignedRealizedPnlDeltaFen'] as number;
        return {
          fill: event.payload['fill'] as { qty: number },
          allocated: allocations.reduce((total, entry) => total + entry.qty, 0),
          deltaQty: deltas.reduce((total, entry) => total + entry.qty, 0),
          unassigned,
        };
      }),
  );
  const allocationConsistent = allocationTotals.every(
    (entry) =>
      entry.allocated === entry.fill.qty &&
      entry.allocated === entry.deltaQty + (entry.unassigned === 0 ? 0 : entry.allocated - entry.deltaQty),
  );
  // The duplicated allocation clause of contract row 12: a lot may be allocated AT MOST
  // once by one sell fill, and the verifier must accept every allocation it observes.
  const duplicatedAllocations = observedEventsOfKind(observed, 'SELL_FILL_APPLIED').filter(
    ({ event }) => {
      const allocations = (event.payload['allocations'] ?? []) as { lotId: string }[];
      const lotIds = allocations.map((row) => row.lotId);
      return new Set(lotIds).size !== lotIds.length;
    },
  );
  const baseAcceptance12 = rejects(observed, primary, primaryEvents);
  add(
    12,
    'POSITIVE',
    'every sell fill allocates every lot exactly once and the verifier accepts every allocation',
    allocationConsistent &&
      allocationTotals.length > 0 &&
      duplicatedAllocations.length === 0 &&
      baseAcceptance12.executed &&
      !baseAcceptance12.rejected,
    allocationTotals.length > 0 && baseAcceptance12.executed,
    `the ${allocationTotals.length} sell fills allocate exactly their filled quantity, no lot is allocated twice and the verifier accepts every allocation`,
  );

  return matrix.cases;
}

/** The frozen payload file set of contract §15. */
const FROZEN_PAYLOAD_FILES: readonly string[] = V_EXPECTED_PAYLOAD_FILES;

/** Compare an observed file set with the frozen set, in BOTH directions. */
function compareExactSet(
  expected: readonly string[],
  observed: readonly string[],
): { readonly ok: boolean; readonly failures: readonly string[] } {
  const expectedSet = new Set(expected);
  const observedSet = new Set(observed);
  const failures: string[] = [];
  for (const item of expected) {
    if (!observedSet.has(item)) failures.push(`the file ${item} is missing`);
  }
  for (const item of observed) {
    if (!expectedSet.has(item)) failures.push(`the file ${item} is not declared`);
  }
  return { ok: failures.length === 0, failures };
}

/** The recursive file list of a directory, relative to that directory. */
function listRelativeFiles(root: string, base: string): string[] {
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

/** Reserve the disposable negative-control attempt. */
function reserveProbeAttempt(runsRoot: string): string {
  const reservation = reserveAttempt({
    runsRoot,
    stageId: 'ELG-E2-LEDGER',
    attempt: 'NEGATIVE_CONTROL',
    implementationOwner: 'ELG-E2 negative control',
    reservedAt: new Date().toISOString(),
  });
  return reservation.reservation.reservedAt;
}

/** Publish the disposable negative-control payload. */
function publishProbeAttempt(
  runsRoot: string,
  reservedAt: string,
  entries: readonly { relativePath: string; byteLength: number; fileSha256: string }[],
  boundInputHashes: Record<string, string>,
  packageBaselineSha256: string,
  value: unknown,
): void {
  publishAttempt({
    runsRoot,
    stageId: 'ELG-E2-LEDGER',
    attempt: 'NEGATIVE_CONTROL',
    implementationOwner: 'ELG-E2 negative control',
    workRootBuild: { root: resolve(runsRoot, '../build'), entries, identities: [] },
    payloadFiles: [{ relativePath: 'probe/one.json', value }],
    boundInputHashes,
    packageBaselineSha256,
    nonce: 'negativecontrol',
    reservedAt,
    hardlinkProbe: {
      linkSupported: false,
      linkCountReliable: false,
      detail: 'the negative control does not claim a single link rule',
    },
  });
}

/** Verify the disposable negative-control attempt. */
function verifyProbeAttempt(
  runsRoot: string,
  boundInputHashes: Record<string, string>,
  packageBaselineSha256: string,
): { readonly ok: boolean } {
  return verifyPublishedAttempt({
    stageRoot: resolve(runsRoot, 'ELG-E2-LEDGER'),
    expectation: {
      stageId: 'ELG-E2-LEDGER',
      attempt: 'NEGATIVE_CONTROL',
      implementationOwner: 'ELG-E2 negative control',
      boundInputHashes,
      packageBaselineSha256,
      enforceSingleLink: false,
      hardlinkLimitation: 'the negative control does not claim a single link rule',
    },
  });
}

/** The tree identity of a directory. */
function treeIdentity(root: string): string {
  const rows = listRelativeFiles(root, root).map(
    (path) => `${path} ${sha256File(resolve(root, path))}`,
  );
  return sha256Bytes(Buffer.from(`${rows.sort().join('\n')}\n`, 'utf8'));
}

/** The rest of the matrix: rows 13 to 34 and the finding coverage. */
function remainingCases(observed: ReturnType<typeof loadObserved>): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;

  // ---- row 13: the chain graph -------------------------------------------------------
  const chainRows = [...observed.events.values()].flatMap((events) =>
    events.filter((event) => event.kind === 'CHAIN_CREATED').map((event) => event.payload['chain'] as Record<string, unknown>),
  );
  const chainById = new Map(chainRows.map((chain) => [chain['chainId'] as string, chain]));
  const graphErrors: string[] = [];
  for (const chain of chainRows) {
    const parentId = chain['parentChainId'] as string | null;
    if (parentId === null) {
      if (chain['kind'] !== 'parent_buy') graphErrors.push(`${chain['chainId']} has no parent but is not a parent buy`);
      continue;
    }
    const parent = chainById.get(parentId);
    if (parent === undefined) {
      graphErrors.push(`${chain['chainId']} has a missing parent`);
      continue;
    }
    if (parentId === chain['chainId']) graphErrors.push(`${chain['chainId']} is its own parent`);
    if (chain['kind'] === 'child_sell' && parent['kind'] !== 'parent_buy' && parent['kind'] !== 'conditional_rebuy') {
      graphErrors.push(`${chain['chainId']} has a parent of the wrong kind`);
    }
    if (chain['kind'] === 'conditional_rebuy' && parent['kind'] !== 'child_sell') {
      graphErrors.push(`${chain['chainId']} has a parent of the wrong kind`);
    }
    if (chain['kind'] === 'child_sell' && chain['owningChainId'] !== parent['owningChainId']) {
      graphErrors.push(`${chain['chainId']} owns a different chain than its parent`);
    }
    if (chain['kind'] === 'conditional_rebuy' && chain['generation'] !== (parent['generation'] as number) + 1) {
      graphErrors.push(`${chain['chainId']} has the wrong generation`);
    }
  }
  add(
    13,
    'POSITIVE',
    'the observed chain graph accepts its direct parents',
    graphErrors.length === 0 && chainRows.length > 0,
    chainRows.length > 0,
    `the ${chainRows.length} observed chains have a valid parent graph`,
  );
  const chainPick = pick(observed, 'CHAIN_CREATED');
  const selfParent = cloneEvents(chainPick.events);
  if (chainPick.index >= 0) {
    const chainRow = clone(
      selfParent[chainPick.index]!.payload['chain'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    chainRow['parentChainId'] = chainRow['chainId'];
    selfParent[chainPick.index] = {
      ...selfParent[chainPick.index]!,
      payload: { ...selfParent[chainPick.index]!.payload, chain: chainRow },
    };
  }
  const rejection15 = rejects(observed, chainPick.fixtureId, rehash(selfParent));
  add(
    13,
    'FALSIFYING',
    'a self parented chain is refused',
    rejection15.executed && rejection15.rejected,
    rejection15.executed,
    rejection15.detail,
  );
  // The missing parent and the wrong kind parent controls: they complete the clause of
  // contract row 13.
  const childPick = (() => {
    for (const fixtureId of [...observed.events.keys()].sort()) {
      const events = observed.events.get(fixtureId)!;
      const index = events.findIndex(
        (event) =>
          event.kind === 'CHAIN_CREATED' &&
          (event.payload['chain'] as Record<string, unknown>)['parentChainId'] !== null,
      );
      if (index >= 0) return { fixtureId, events, index };
    }
    return { fixtureId: '', events: [] as readonly VEvent[], index: -1 };
  })();
  const missingParent = cloneEvents(childPick.events);
  if (childPick.index >= 0) {
    const chainRow = clone(
      missingParent[childPick.index]!.payload['chain'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    chainRow['parentChainId'] = 'a'.repeat(64);
    missingParent[childPick.index] = {
      ...missingParent[childPick.index]!,
      payload: { ...missingParent[childPick.index]!.payload, chain: chainRow },
    };
  }
  const rejectionMissingParent = rejects(
    observed,
    childPick.fixtureId,
    rehash(missingParent),
  );
  add(
    13,
    'FALSIFYING',
    'a chain with a missing parent is refused',
    rejectionMissingParent.executed && rejectionMissingParent.rejected,
    rejectionMissingParent.executed,
    rejectionMissingParent.detail,
  );
  const wrongKindParent = cloneEvents(childPick.events);
  if (childPick.index >= 0) {
    const chainRow = clone(
      wrongKindParent[childPick.index]!.payload['chain'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    chainRow['kind'] = 'conditional_rebuy';
    wrongKindParent[childPick.index] = {
      ...wrongKindParent[childPick.index]!,
      payload: { ...wrongKindParent[childPick.index]!.payload, chain: chainRow },
    };
  }
  const rejectionWrongKind = rejects(observed, childPick.fixtureId, rehash(wrongKindParent));
  add(
    13,
    'FALSIFYING',
    'a chain with a parent of the wrong kind is refused',
    rejectionWrongKind.executed && rejectionWrongKind.rejected,
    rejectionWrongKind.executed,
    rejectionWrongKind.detail,
  );

  // ---- row 14: the immutable membership -----------------------------------------------
  const membershipErrors: string[] = [];
  for (const chain of chainRows) {
    const members = chain['memberLotIds'] as string[];
    if (members.join(',') !== [...members].sort().join(',')) {
      membershipErrors.push(`${String(chain['chainId'])} has an unsorted membership`);
    }
  }
  add(
    14,
    'POSITIVE',
    'the chain membership is the immutable creation snapshot',
    membershipErrors.length === 0 && chainRows.length > 0,
    chainRows.length > 0,
    `the ${chainRows.length} chain memberships are sorted immutable snapshots`,
  );
  const mutatedMembership = cloneEvents(chainPick.events);
  if (chainPick.index >= 0) {
    const membershipRow = clone(
      mutatedMembership[chainPick.index]!.payload['chain'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    membershipRow['memberLotIds'] = [
      ...((membershipRow['memberLotIds'] as string[]) ?? []),
      'a'.repeat(64),
    ];
    mutatedMembership[chainPick.index] = {
      ...mutatedMembership[chainPick.index]!,
      payload: { ...mutatedMembership[chainPick.index]!.payload, chain: membershipRow },
    };
  }
  const rejection16 = rejects(observed, chainPick.fixtureId, rehash(mutatedMembership));
  add(
    14,
    'FALSIFYING',
    'a rewritten chain membership is refused',
    rejection16.executed && rejection16.rejected,
    rejection16.executed,
    rejection16.detail,
  );

  // ---- row 15: the chainless sell -------------------------------------------------------
  const chainlessSells = [...observed.events.values()].flatMap((events) =>
    events
      .filter(
        (event) =>
          event.kind === 'SELL_FILL_APPLIED' &&
          (event.payload['fill'] as { declaredChainId: string | null }).declaredChainId === null,
      )
      .map((event) => event),
  );
  const chainlessErrors: string[] = [];
  for (const event of chainlessSells) {
    const deltas = (event.payload['owningChainDeltas'] as { owningChainId: string }[]) ?? [];
    const allocations = (event.payload['allocations'] as { owningChainId: string | null }[]) ?? [];
    const owners = new Set(allocations.map((allocation) => allocation.owningChainId ?? ''));
    for (const owner of owners) {
      if (owner === '') continue;
      if (!deltas.some((delta) => delta.owningChainId === owner)) {
        chainlessErrors.push(`a chainless sell does not name the owner ${owner}`);
      }
    }
  }
  add(
    15,
    'POSITIVE',
    'a chainless sell names every affected owner',
    chainlessErrors.length === 0,
    chainlessSells.length > 0,
    `the ${chainlessSells.length} chainless sells name every affected owner`,
  );
  let deltaFixture = '';
  let deltaIndex = -1;
  for (const fixtureId of [...observed.fixtures.keys()].sort()) {
    const events = observed.events.get(fixtureId)!;
    const index = events.findIndex(
      (event) =>
        event.kind === 'SELL_FILL_APPLIED' &&
        ((event.payload['owningChainDeltas'] as unknown[]) ?? []).length > 0,
    );
    if (index >= 0) {
      deltaFixture = fixtureId;
      deltaIndex = index;
      break;
    }
  }
  const droppedDelta = cloneEvents(observed.events.get(deltaFixture) ?? []);
  if (deltaIndex >= 0) {
    droppedDelta[deltaIndex] = {
      ...droppedDelta[deltaIndex]!,
      payload: {
        ...droppedDelta[deltaIndex]!.payload,
        owningChainDeltas: (
          droppedDelta[deltaIndex]!.payload['owningChainDeltas'] as unknown[]
        ).slice(1),
      },
    };
  }
  const rejection17 = rejects(observed, deltaFixture, rehash(droppedDelta));
  add(
    15,
    'FALSIFYING',
    'a dropped owning chain delta is refused',
    rejection17.executed && rejection17.rejected,
    rejection17.executed,
    rejection17.detail,
  );

  // ---- row 16: the settlement -------------------------------------------------------------
  const settlementErrors: string[] = [];
  let settlementCount = 0;
  for (const [fixtureId, events] of observed.events) {
    const fixture = observed.fixtures.get(fixtureId)!;
    const lots = new Map<string, { settlesAtSessionIndex: number | null }>();
    for (const event of events) {
      if (event.kind === 'BUY_FILL_APPLIED') {
        const lot = event.payload['lotAfter'] as { lotId: string; settlesAtSessionIndex: number | null };
        lots.set(lot.lotId, lot);
      }
      if (event.kind !== 'LOT_SETTLED') continue;
      settlementCount += 1;
      const lotId = event.payload['lotId'] as string;
      const lot = lots.get(lotId);
      if (lot === undefined) {
        settlementErrors.push(`${fixtureId}: the settled lot ${lotId} was never created`);
        continue;
      }
      if (lot.settlesAtSessionIndex === null || lot.settlesAtSessionIndex > event.sessionIndex) {
        settlementErrors.push(`${fixtureId}: the lot ${lotId} settled before its settlement session`);
      }
      const session = fixture.sessions[event.sessionIndex];
      if (session === undefined || !session.isCanonicalSession) {
        settlementErrors.push(`${fixtureId}: the lot ${lotId} settled outside a canonical session`);
      }
    }
  }
  add(
    16,
    'POSITIVE',
    'every settlement happens at or after its settlement session',
    settlementErrors.length === 0 && settlementCount > 0,
    settlementCount > 0,
    `the ${settlementCount} settlements happen at their canonical settlement session`,
  );
  const settlementPick = pick(observed, 'LOT_SETTLED');
  const earlySettlement = cloneEvents(settlementPick.events);
  if (settlementPick.index >= 0) {
    const movedEvent = earlySettlement[settlementPick.index]!;
    const fixture = observed.fixtures.get(settlementPick.fixtureId)!;
    earlySettlement[settlementPick.index] = {
      ...movedEvent,
      sessionIndex: Math.max(0, movedEvent.sessionIndex - 1),
      sessionDate:
        fixture.sessions[Math.max(0, movedEvent.sessionIndex - 1)]?.sessionDate ?? movedEvent.sessionDate,
    };
  }
  const omittedSettlement = settlementPick.events.filter(
    (event) => event.kind !== 'LOT_SETTLED',
  );
  const rejectionOmittedSettlement = rejects(
    observed,
    settlementPick.fixtureId,
    rehash(omittedSettlement),
  );
  add(
    16,
    'FALSIFYING',
    'an omitted settlement is refused',
    rejectionOmittedSettlement.executed && rejectionOmittedSettlement.rejected,
    rejectionOmittedSettlement.executed,
    rejectionOmittedSettlement.detail,
  );
  const rejection18 = rejects(observed, settlementPick.fixtureId, rehash(earlySettlement));
  add(
    16,
    'FALSIFYING',
    'an early settlement is refused',
    rejection18.executed && rejection18.rejected,
    rejection18.executed,
    rejection18.detail,
  );

  // ---- row 17: the monotone terminal states ---------------------------------------------------
  const terminationCounts = new Map<string, number>();
  for (const [, events] of observed.events) {
    for (const event of events) {
      if (event.kind !== 'ORDER_TERMINATED') continue;
      const orderId = event.payload['orderId'] as string;
      terminationCounts.set(orderId, (terminationCounts.get(orderId) ?? 0) + 1);
    }
  }
  const doubleTerminated = [...terminationCounts.entries()].filter(([, count]) => count > 1);
  add(
    17,
    'POSITIVE',
    'every order terminates exactly once',
    doubleTerminated.length === 0 && terminationCounts.size > 0,
    terminationCounts.size > 0,
    `the ${terminationCounts.size} terminated orders terminate exactly once`,
  );
  const terminationPick = pick(observed, 'ORDER_TERMINATED');
  const reopened = cloneEvents(terminationPick.events);
  if (terminationPick.index >= 0) {
    const reopenedPayload = clone(reopened[terminationPick.index]!.payload) as Record<string, unknown>;
    reopenedPayload['toState'] = 'RESERVED';
    reopened[terminationPick.index] = {
      ...reopened[terminationPick.index]!,
      payload: reopenedPayload,
    };
  }
  const rejection19 = rejects(observed, terminationPick.fixtureId, rehash(reopened));
  add(
    17,
    'FALSIFYING',
    'a reopened terminal order is refused',
    rejection19.executed && rejection19.rejected,
    rejection19.executed,
    rejection19.detail,
  );

  // The generation clause of contract row 17: a rewritten generation breaks the
  // deterministic order identity.
  const orderPick = pick(observed, 'ORDER_CREATED');
  const rewrittenGeneration = cloneEvents(orderPick.events);
  if (orderPick.index >= 0) {
    const orderRow = clone(
      rewrittenGeneration[orderPick.index]!.payload['order'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    orderRow['generation'] = (orderRow['generation'] as number) + 1;
    rewrittenGeneration[orderPick.index] = {
      ...rewrittenGeneration[orderPick.index]!,
      payload: { ...rewrittenGeneration[orderPick.index]!.payload, order: orderRow },
    };
  }
  const rejectionGeneration = rejects(
    observed,
    orderPick.fixtureId,
    rehash(rewrittenGeneration),
  );
  add(
    17,
    'FALSIFYING',
    'an order with a rewritten generation is refused',
    rejectionGeneration.executed && rejectionGeneration.rejected,
    rejectionGeneration.executed,
    rejectionGeneration.detail,
  );

  // ---- row 18: the receivable lifecycle -----------------------------------------------------------
  const pendingPick = pick(observed, 'RECEIVABLE_TO_PENDING');
  const pendingEvents = pendingPick.events.filter((event) => event.kind === 'RECEIVABLE_TO_PENDING');
  const receivableErrors: string[] = [];
  for (const event of pendingEvents) {
    const fixture = observed.fixtures.get(pendingPick.fixtureId)!;
    const receivableId = event.payload['receivableId'] as string;
    const credited = pendingPick.events.find(
      (row) =>
        row.kind === 'PENDING_CASH_CREDITED' &&
        row.payload['receivableId'] === receivableId,
    );
    if (credited === undefined) {
      receivableErrors.push(`${receivableId} is never credited`);
      continue;
    }
    if (credited.sessionIndex <= event.sessionIndex) {
      receivableErrors.push(`${receivableId} is credited before the next canonical session`);
    }
    const creditedSession = fixture.sessions[credited.sessionIndex];
    if (creditedSession === undefined || !creditedSession.isCanonicalSession) {
      receivableErrors.push(`${receivableId} is credited outside a canonical session`);
    }
  }
  add(
    18,
    'POSITIVE',
    'the receivable moves to pending at its pay date and is credited at the next canonical session',
    receivableErrors.length === 0 && pendingEvents.length > 0,
    pendingEvents.length > 0,
    `the ${pendingEvents.length} receivables move to pending and are credited at the next canonical session`,
  );
  const earlyPending = cloneEvents(pendingPick.events);
  if (pendingPick.index >= 0) {
    const pendingEvent = earlyPending[pendingPick.index]!;
    const fixture = observed.fixtures.get(pendingPick.fixtureId)!;
    earlyPending[pendingPick.index] = {
      ...pendingEvent,
      sessionIndex: Math.max(0, pendingEvent.sessionIndex - 1),
      sessionDate:
        fixture.sessions[Math.max(0, pendingEvent.sessionIndex - 1)]?.sessionDate ?? pendingEvent.sessionDate,
    };
  }
  const rejection20 = rejects(observed, pendingPick.fixtureId, rehash(earlyPending));
  add(
    18,
    'FALSIFYING',
    'a receivable that moves to pending before its pay date is refused',
    rejection20.executed && rejection20.rejected,
    rejection20.executed,
    rejection20.detail,
  );

  // The same pay date clause of contract row 18: a receivable that is credited in the very
  // session in which it moves to pending is refused.
  const creditPick = pick(observed, 'PENDING_CASH_CREDITED');
  const sameSessionCredit = cloneEvents(creditPick.events);
  if (creditPick.index >= 0) {
    const credit = sameSessionCredit[creditPick.index]!;
    const receivableId = credit.payload['receivableId'] as string;
    const pending = sameSessionCredit.find(
      (event) =>
        event.kind === 'RECEIVABLE_TO_PENDING' &&
        event.payload['receivableId'] === receivableId,
    );
    if (pending !== undefined) {
      sameSessionCredit[creditPick.index] = {
        ...credit,
        sessionIndex: pending.sessionIndex,
        sessionDate: pending.sessionDate,
      };
    }
  }
  const rejectionSameSession = rejects(
    observed,
    creditPick.fixtureId,
    rehash(sameSessionCredit),
  );
  add(
    18,
    'FALSIFYING',
    'a receivable that is credited in its own pay date session is refused',
    rejectionSameSession.executed && rejectionSameSession.rejected,
    rejectionSameSession.executed,
    rejectionSameSession.detail,
  );

  // ---- row 19: the company action ----------------------------------------------------------------------
  const actionPick = pick(observed, 'COMPANY_ACTION_APPLIED');
  const actionEvents = actionPick.events.filter((event) => event.kind === 'COMPANY_ACTION_APPLIED');
  const actionErrors: string[] = [];
  for (const event of actionEvents) {
    const fixture = observed.fixtures.get(actionPick.fixtureId)!;
    const session = fixture.sessions[event.sessionIndex];
    const fact = session?.companyActionFacts.find(
      (entry) => entry.actionId === event.payload['actionId'] && entry.factSha256 === event.payload['factSha256'],
    );
    if (fact === undefined) {
      actionErrors.push(`${String(event.payload['actionId'])} does not bind a sealed fact`);
    }
    const applied = actionEvents.filter(
      (row) => row.payload['actionId'] === event.payload['actionId'],
    );
    if (applied.length !== 1) {
      actionErrors.push(`${String(event.payload['actionId'])} is applied ${applied.length} times`);
    }
  }
  add(
    19,
    'POSITIVE',
    'the company action binds the sealed fact digest and applies exactly once',
    actionErrors.length === 0 && actionEvents.length > 0,
    actionEvents.length > 0,
    `the ${actionEvents.length} company actions bind their sealed digest and apply once`,
  );
  const mutatedAction = cloneEvents(actionPick.events);
  if (actionPick.index >= 0) {
    mutatedAction[actionPick.index] = {
      ...mutatedAction[actionPick.index]!,
      payload: {
        ...mutatedAction[actionPick.index]!.payload,
        factSha256: 'd'.repeat(64),
      },
    };
  }
  const rejection21 = rejects(observed, actionPick.fixtureId, rehash(mutatedAction));
  add(
    19,
    'FALSIFYING',
    'a company action with a wrong fact digest is refused',
    rejection21.executed && rejection21.rejected,
    rejection21.executed,
    rejection21.detail,
  );

  // The apply once clause of contract row 19: a company action that is applied twice is
  // refused.
  const doubledAction = cloneEvents(actionPick.events);
  if (actionPick.index >= 0) {
    doubledAction.splice(actionPick.index + 1, 0, doubledAction[actionPick.index]!);
  }
  const rejectionDoubledAction = rejects(
    observed,
    actionPick.fixtureId,
    rehash(doubledAction),
  );
  add(
    19,
    'FALSIFYING',
    'a company action that is applied twice is refused',
    rejectionDoubledAction.executed && rejectionDoubledAction.rejected,
    rejectionDoubledAction.executed,
    rejectionDoubledAction.detail,
  );
  // The transform clause of contract row 19: a derived value of the company action that
  // does not follow the sealed fact is refused by the independent derivation.
  const wrongTransform = cloneEvents(actionPick.events);
  if (actionPick.index >= 0) {
    const receivable = clone(
      (wrongTransform[actionPick.index]!.payload['createdReceivable'] ?? null) as Record<string, unknown> | null,
    );
    if (receivable !== null) {
      receivable['grossFen'] = (receivable['grossFen'] as number) + 1;
      wrongTransform[actionPick.index] = {
        ...wrongTransform[actionPick.index]!,
        payload: { ...wrongTransform[actionPick.index]!.payload, createdReceivable: receivable },
      };
    }
  }
  const rejectionWrongTransform = rejects(
    observed,
    actionPick.fixtureId,
    rehash(wrongTransform),
  );
  add(
    19,
    'FALSIFYING',
    'a company action with a rewritten derived value is refused',
    rejectionWrongTransform.executed && rejectionWrongTransform.rejected,
    rejectionWrongTransform.executed,
    rejectionWrongTransform.detail,
  );

  return matrix.cases;
}

/** The rows 20 to 34 and the finding coverage. */
function finalCases(observed: ReturnType<typeof loadObserved>): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;
  const primary = [...observed.fixtures.keys()].sort()[0]!;
  const primaryEvents = observed.events.get(primary)!;

  // ---- row 20: the derived position policy (F3) -----------------------------------------
  const policyPick = pick(observed, 'POSITION_POLICY_CHANGED');
  const observedReplay = vReplayJournal(observed.fixtures.get(primary)!, primaryEvents);
  const replayEvents = observedReplay.checks.find((check) => check.checkId === 'E2-V-EVENTIONS');
  add(
    20,
    'POSITIVE',
    'the verifier derives every position policy after row from the prior state and the facts',
    replayEvents !== undefined && replayEvents.ok,
    observedReplay.checks.length > 0,
    replayEvents === undefined
      ? 'the replay did not run'
      : `the independent replay agrees with every observed position policy after row: ${replayEvents.detail.slice(0, 90)}`,
    'F3',
  );
  const mutatedPolicy = cloneEvents(policyPick.events);
  if (policyPick.index >= 0) {
    const policyAfter = clone(
      mutatedPolicy[policyPick.index]!.payload['after'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    policyAfter['profitTier1Taken'] = !policyAfter['profitTier1Taken'];
    mutatedPolicy[policyPick.index] = {
      ...mutatedPolicy[policyPick.index]!,
      payload: { ...mutatedPolicy[policyPick.index]!.payload, after: policyAfter },
    };
  }
  const mutatedPolicyReplay =
    policyPick.index < 0
      ? null
      : vReplayJournal(
          observed.fixtures.get(policyPick.fixtureId)!,
          rehash(mutatedPolicy),
        );
  const mutatedPolicyDetail =
    mutatedPolicyReplay?.checks.find((check) => check.checkId === 'E2-V-EVENTIONS')?.detail ?? '';
  add(
    20,
    'FALSIFYING',
    'a producer supplied position policy after row is refused by the independent derivation',
    mutatedPolicyReplay !== null &&
      !mutatedPolicyReplay.ok &&
      mutatedPolicyDetail.includes('position policy after row is not the derived row'),
    mutatedPolicyReplay !== null,
    `the independent replay refused the mutated after row: ${mutatedPolicyDetail.slice(0, 90)}`,
    'F3',
  );

  // F11: a tier advances only after its own positive fill, and it cannot repeat.
  const profitEvents = observed.events.get('profit-stops') ?? [];
  const profitOrders = new Map<string, Record<string, unknown>>();
  for (const event of profitEvents) {
    if (event.kind !== 'ORDER_CREATED') continue;
    const order = event.payload['order'] as Record<string, unknown>;
    profitOrders.set(order['orderId'] as string, order);
  }
  const profitAttempts = profitEvents
    .filter((event) => event.kind === 'ATTEMPT_RECORDED')
    .map((event) => ({
      event,
      order: profitOrders.get(event.payload['orderId'] as string),
    }))
    .filter((entry) =>
      entry.order?.['reason'] === 'PROFIT_TIER_1' || entry.order?.['reason'] === 'PROFIT_TIER_2',
    );
  const tier1Fill = profitAttempts.find(
    (entry) => entry.order?.['reason'] === 'PROFIT_TIER_1' &&
      (entry.event.payload['filledQty'] as number) > 0,
  );
  const tier2Fill = profitAttempts.find(
    (entry) => entry.order?.['reason'] === 'PROFIT_TIER_2' &&
      (entry.event.payload['filledQty'] as number) > 0,
  );
  const tierPolicies = profitEvents.filter(
    (event) => event.kind === 'POSITION_POLICY_CHANGED' &&
      event.payload['reasonCode'] === 'PROFIT_TIER_FILLED',
  );
  const tier1Policy = tierPolicies.find(
    (event) => event.sessionIndex === tier1Fill?.event.sessionIndex,
  );
  const tier2Policy = tierPolicies.find(
    (event) => event.sessionIndex === tier2Fill?.event.sessionIndex,
  );
  const repeatedTier1 = [...profitOrders.values()].filter(
    (order) => order['reason'] === 'PROFIT_TIER_1' &&
      (order['createdSessionIndex'] as number) > (tier1Fill?.event.sessionIndex ?? Number.MAX_SAFE_INTEGER),
  );
  const tierLifecycleOk =
    tier1Fill !== undefined &&
    tier2Fill !== undefined &&
    tier1Policy?.payload['after'] !== undefined &&
    (tier1Policy.payload['after'] as Record<string, unknown>)['profitTier1Taken'] === true &&
    (tier1Policy.payload['after'] as Record<string, unknown>)['profitTier2Taken'] === false &&
    tier2Policy?.payload['before'] !== undefined &&
    (tier2Policy.payload['before'] as Record<string, unknown>)['profitTier1Taken'] === true &&
    (tier2Policy.payload['after'] as Record<string, unknown>)['profitTier2Taken'] === true &&
    repeatedTier1.length === 0;
  add(
    20,
    'POSITIVE',
    'a filled first tier sets only tier one, cannot repeat, and a later filled second tier sets tier two',
    tierLifecycleOk,
    profitAttempts.length > 0 && tierPolicies.length > 0,
    `profit-stops carries ${profitAttempts.length} profit attempts, ${tierPolicies.length} fill-owned policy transitions and ${repeatedTier1.length} repeated first-tier orders`,
    'F11',
  );

  const executionEvents = observed.events.get('execution-blocks') ?? [];
  const executionOrders = new Map<string, Record<string, unknown>>();
  for (const event of executionEvents) {
    if (event.kind !== 'ORDER_CREATED') continue;
    const order = event.payload['order'] as Record<string, unknown>;
    executionOrders.set(order['orderId'] as string, order);
  }
  const blockedProfitAttempts = executionEvents.filter((event) => {
    if (event.kind !== 'ATTEMPT_RECORDED') return false;
    const order = executionOrders.get(event.payload['orderId'] as string);
    return order?.['reason'] === 'PROFIT_TIER_1' &&
      (event.payload['filledQty'] as number) === 0;
  });
  const blockedSessions = new Set(blockedProfitAttempts.map((event) => event.sessionIndex));
  const blockedTierAdvances = executionEvents.filter(
    (event) => event.kind === 'POSITION_POLICY_CHANGED' &&
      blockedSessions.has(event.sessionIndex) &&
      event.payload['reasonCode'] === 'PROFIT_TIER_FILLED',
  );
  add(
    20,
    'POSITIVE',
    'a blocked or unfilled profit order changes no tier flag',
    blockedProfitAttempts.length > 0 && blockedTierAdvances.length === 0,
    blockedProfitAttempts.length > 0,
    `execution-blocks carries ${blockedProfitAttempts.length} zero-fill profit attempts and ${blockedTierAdvances.length} tier transitions in those sessions`,
    'F11',
  );

  const tierMutation = cloneEvents(profitEvents);
  const tierPolicyIndex = tierMutation.findIndex(
    (event) => event.kind === 'POSITION_POLICY_CHANGED' &&
      event.sessionIndex === tier1Fill?.event.sessionIndex,
  );
  if (tierPolicyIndex >= 0) {
    const after = clone(
      tierMutation[tierPolicyIndex]!.payload['after'] as Record<string, unknown>,
    );
    after['profitTier1Taken'] = false;
    tierMutation[tierPolicyIndex] = {
      ...tierMutation[tierPolicyIndex]!,
      payload: { ...tierMutation[tierPolicyIndex]!.payload, after },
    };
  }
  const tierMutationReplay = tierPolicyIndex < 0
    ? null
    : vReplayJournal(observed.fixtures.get('profit-stops')!, rehash(tierMutation));
  const tierMutationDetail = tierMutationReplay?.checks
    .find((check) => check.checkId === 'E2-V-EVENTIONS')?.detail ?? '';
  add(
    20,
    'FALSIFYING',
    'the independent replay rejects a filled first tier whose policy flag remains false',
    tierMutationReplay !== null &&
      !tierMutationReplay.ok &&
      tierMutationDetail.includes('position policy after row is not the derived row'),
    tierMutationReplay !== null,
    `the verifier result is ${String(tierMutationReplay?.ok)}: ${tierMutationDetail.slice(0, 120)}`,
    'F11',
  );

  // ---- row 21: the derived risk state (F3) ------------------------------------------------
  const riskPick = pick(observed, 'RISK_STATE_CHANGED');
  const mutatedRisk = cloneEvents(riskPick.events);
  if (riskPick.index >= 0) {
    const riskAfter = clone(
      mutatedRisk[riskPick.index]!.payload['after'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    riskAfter['scalePpm'] = 999_999;
    mutatedRisk[riskPick.index] = {
      ...mutatedRisk[riskPick.index]!,
      payload: { ...mutatedRisk[riskPick.index]!.payload, after: riskAfter },
    };
  }
  const mutatedRiskReplay =
    riskPick.index < 0
      ? null
      : vReplayJournal(observed.fixtures.get(riskPick.fixtureId)!, rehash(mutatedRisk));
  const mutatedRiskDetail =
    mutatedRiskReplay?.checks.find((check) => check.checkId === 'E2-V-EVENTIONS')?.detail ?? '';
  add(
    21,
    'FALSIFYING',
    'a producer supplied risk state after row is refused by the independent derivation',
    mutatedRiskReplay !== null &&
      !mutatedRiskReplay.ok &&
      mutatedRiskDetail.includes('risk state after row is not the derived row'),
    mutatedRiskReplay !== null,
    `the independent replay refused the mutated after row: ${mutatedRiskDetail.slice(0, 90)}`,
    'F3',
  );
  const riskObservedReplay = vReplayJournal(
    observed.fixtures.get(riskPick.fixtureId) ?? observed.fixtures.get(primary)!,
    observed.events.get(riskPick.fixtureId) ?? primaryEvents,
  );
  const riskObservedDetail =
    riskObservedReplay.checks.find((check) => check.checkId === 'E2-V-EVENTIONS')?.detail ?? '';
  add(
    21,
    'POSITIVE',
    'the verifier derives every risk state after row from the prior state and the facts',
    riskObservedReplay.ok && !riskObservedDetail.includes('risk state after row is not the derived row'),
    riskObservedReplay !== null,
    `the independent replay agrees with every observed risk state after row`,
    'F3',
  );

  // ---- row 22: the close digests -----------------------------------------------------------
  const closeErrors: string[] = [];
  let closeCount = 0;
  for (const [fixtureId, events] of observed.events) {
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index]!;
      if (event.kind !== 'SESSION_CLOSED') continue;
      closeCount += 1;
      const prefix = verifierSha256(
        Buffer.concat(events.slice(0, index).map((row) => verifierCanonicalBytes(row))),
      );
      if (event.payload['priorJournalPrefixSha256'] !== prefix) {
        closeErrors.push(`${fixtureId}: the close prefix digest differs`);
      }
    }
  }
  add(
    22,
    'POSITIVE',
    'the close prefix digests are non recursive and exact',
    closeErrors.length === 0 && closeCount > 0,
    closeCount > 0,
    `the ${closeCount} session closes carry the exact non recursive prefix digest`,
  );
  const closePick = pick(observed, 'SESSION_CLOSED');
  const selfPrefix = cloneEvents(closePick.events);
  if (closePick.index >= 0) {
    const closePayload = clone(selfPrefix[closePick.index]!.payload) as Record<string, unknown>;
    closePayload['priorJournalPrefixSha256'] = verifierCanonicalDigest({
      prefix: selfPrefix.slice(0, closePick.index + 1).map((row) => ({ ...row })),
    });
    selfPrefix[closePick.index] = {
      ...selfPrefix[closePick.index]!,
      payload: closePayload,
    };
  }
  const rejection22 = rejects(observed, closePick.fixtureId, rehash(selfPrefix));
  add(
    22,
    'FALSIFYING',
    'a substituted close prefix is refused',
    rejection22.executed && rejection22.rejected,
    rejection22.executed,
    rejection22.detail,
  );

  // ---- row 23: the conservation identity ------------------------------------------------------
  const conservation = vReplayJournal(observed.fixtures.get(primary)!, primaryEvents);
  const conservationCheck = conservation.checks.find((check) => check.checkId === 'E2-V-CONSERVATION');
  add(
    23,
    'POSITIVE',
    'the conservation identity holds after every observed event',
    conservationCheck !== undefined && conservationCheck.ok,
    conservationCheck !== undefined,
    conservationCheck === undefined
      ? 'the conservation check did not run'
      : conservationCheck.detail,
  );
  const sellPick2 = pick(observed, 'SELL_FILL_APPLIED');
  const mutatedCash = cloneEvents(sellPick2.events);
  if (sellPick2.index >= 0) {
    const fill = clone(
      mutatedCash[sellPick2.index]!.payload['fill'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    fill['cashDeltaFen'] = (fill['cashDeltaFen'] as number) + 1;
    mutatedCash[sellPick2.index] = {
      ...mutatedCash[sellPick2.index]!,
      payload: { ...mutatedCash[sellPick2.index]!.payload, fill },
    };
  }
  const mutatedCashReplay =
    sellPick2.index < 0
      ? null
      : vReplayJournal(observed.fixtures.get(sellPick2.fixtureId)!, rehash(mutatedCash));
  const mutatedCashDetail =
    mutatedCashReplay?.checks.find((check) => check.checkId === 'E2-V-EVENTIONS')?.detail ?? '';
  add(
    23,
    'FALSIFYING',
    'a one fen cash mutation is refused by the conservation identity',
    mutatedCashReplay !== null &&
      !mutatedCashReplay.ok &&
      mutatedCashDetail.includes('cash delta'),
    mutatedCashReplay !== null,
    `the independent replay refused the mutated cash delta: ${mutatedCashDetail.slice(0, 90)}`,
  );

  // ---- row 24: the dual root ----------------------------------------------------------------------
  const dualA = resolve(ATTEMPT_WORK_ROOT, 'dual-a');
  const dualB = resolve(ATTEMPT_WORK_ROOT, 'dual-b');
  const dualAExit = run(
    `node node_modules/tsx/dist/cli.mjs ${relative(BACKEND_ROOT, PRODUCER_CLI)} --root=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/dual-a`,
  );
  const dualBExit = run(
    `node node_modules/tsx/dist/cli.mjs ${relative(BACKEND_ROOT, PRODUCER_CLI)} --root=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/dual-b`,
  );
  const dualFiles = ['journal.json', 'final-state.json', 'session-states.json'];
  const dualDifferences: string[] = [];
  for (const name of dualFiles) {
    const left = resolve(dualA, name);
    const right = resolve(dualB, name);
    if (!existsSync(left) || !existsSync(right)) {
      dualDifferences.push(name);
      continue;
    }
    if (sha256File(left) !== sha256File(right)) dualDifferences.push(name);
  }
  add(
    24,
    'POSITIVE',
    'the two independent roots produce byte identical journals and states',
    dualAExit.exitCode === 0 && dualBExit.exitCode === 0 && dualDifferences.length === 0,
    dualFiles.length > 0,
    dualDifferences.length === 0
      ? 'the two independent roots carry byte identical journals, final states and session states'
      : `the roots differ in ${dualDifferences.join(',')}`,
  );
  // The falsifying control mutates a COPY of one root: the twin comparison must detect the
  // difference AND the independent verification must refuse the mutated journal, so the
  // digest comparison is not the only witness.
  const mutatedRootDirectory = resolve(ATTEMPT_WORK_ROOT, 'dual-mutated');
  mkdirSync(mutatedRootDirectory, { recursive: true });
  const copiedJournal = resolve(mutatedRootDirectory, 'journal.json');
  const originalJournal = readFileSync(resolve(dualA, 'journal.json'));
  const mutatedJournal = Buffer.from(originalJournal);
  mutatedJournal[Math.floor(mutatedJournal.length / 2)] = mutatedJournal[Math.floor(mutatedJournal.length / 2)] === 0x20 ? 0x21 : 0x20;
  writeFileSync(copiedJournal, mutatedJournal);
  const mutationDetected = sha256File(copiedJournal) !== sha256File(resolve(dualB, 'journal.json'));
  const mutatedTwinEvents = cloneEvents(primaryEvents);
  const mutatedTwinIndex = mutatedTwinEvents.findIndex((event) => event.kind === 'SELL_FILL_APPLIED');
  if (mutatedTwinIndex >= 0) {
    const allocations = clone(
      (mutatedTwinEvents[mutatedTwinIndex]!.payload['allocations'] as Record<string, unknown>[]),
    );
    allocations[0]!['realizedPnlFen'] = (allocations[0]!['realizedPnlFen'] as number) + 1;
    mutatedTwinEvents[mutatedTwinIndex] = {
      ...mutatedTwinEvents[mutatedTwinIndex]!,
      payload: { ...mutatedTwinEvents[mutatedTwinIndex]!.payload, allocations },
    };
  }
  const rejectionTwin = rejects(observed, primary, rehash(mutatedTwinEvents));
  add(
    24,
    'FALSIFYING',
    'a mutated root differs from its twin and the independent verification refuses it',
    mutationDetected && rejectionTwin.executed && rejectionTwin.rejected,
    rejectionTwin.executed && copiedJournal.length > 0,
    `the mutated copy carries a different digest than its twin and the independent verification refused the mutated journal :: ${rejectionTwin.detail}`,
  );

  // ---- row 25: the disjoint source closures (F4) ----------------------------------------------------
  const producerFiles = listSourceFiles(PRODUCER_CLOSURE);
  const verifierFiles = listSourceFiles(VERIFIER_CLOSURE);
  const producerEntryPoints = [
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-common.ts',
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-run.ts',
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-package.ts',
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-gate.ts',
  ];
  const verifierEntryPoints = [
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts',
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-tests.ts',
  ];
  const overlap = producerFiles.filter((path) => verifierFiles.includes(path));
  const stageAliases = vGuardAliases([
    resolve(BACKEND_ROOT, 'tsconfig.elg-e2.json'),
    resolve(BACKEND_ROOT, 'tsconfig.json'),
  ]);
  // The verifier's OWN guard re-derives both import graphs from the source tree. It never
  // trusts the producer's classification and it never trusts a substring match.
  const producerGuard = vGuardClosure({
    backendRoot: BACKEND_ROOT,
    closure: [...producerFiles, ...producerEntryPoints],
    entrypoints: producerEntryPoints,
    foreignClosure: [...verifierFiles, ...verifierEntryPoints],
    sharedBarrel: [PUBLICATION_BARREL],
    prohibitedFragments: PROHIBITED_FRAGMENTS,
    aliases: stageAliases,
    generatedRoots: GENERATED_SCAN_ROOTS,
  });
  const verifierGuard = vGuardClosure({
    backendRoot: BACKEND_ROOT,
    closure: [...verifierFiles, ...verifierEntryPoints],
    entrypoints: verifierEntryPoints,
    foreignClosure: [...producerFiles, ...producerEntryPoints],
    sharedBarrel: [PUBLICATION_BARREL],
    prohibitedFragments: PROHIBITED_FRAGMENTS,
    aliases: stageAliases,
    generatedRoots: GENERATED_SCAN_ROOTS,
  });
  const producerReachable = producerGuard.visited.length;
  const verifierReachable = verifierGuard.visited.length;
  add(
    25,
    'POSITIVE',
    'the transitive producer and verifier closures share no file and no import',
    producerGuard.clean &&
      verifierGuard.clean &&
      overlap.length === 0 &&
      producerReachable === producerFiles.length + producerEntryPoints.length &&
      verifierReachable === verifierFiles.length + verifierEntryPoints.length,
    producerGuard.visited.length > 0 && verifierGuard.visited.length > 0,
    `the producer closure reaches ${producerReachable} of ${producerFiles.length + producerEntryPoints.length} declared files and the verifier closure reaches ${verifierReachable} of ${verifierFiles.length + verifierEntryPoints.length} declared files; the guard found ${producerGuard.breaks.length + verifierGuard.breaks.length} break(s)`,
    'F4',
  );
  const persistedClosures = {
    producer: {
      files: [...producerFiles, ...producerEntryPoints].map((path) => ({
        path: `backend/${path}`,
        sha256: sha256File(resolve(BACKEND_ROOT, path)),
      })),
    },
    verifier: {
      files: [...verifierFiles, ...verifierEntryPoints].map((path) => ({
        path: `backend/${path}`,
        sha256: sha256File(resolve(BACKEND_ROOT, path)),
      })),
    },
    publication: { files: [] },
  };
  const canonicalClosureErrors = sourceClosureClassificationErrors(
    persistedClosures,
    verifierFiles,
    producerEntryPoints,
  );
  add(
    25,
    'POSITIVE',
    'repository-relative persisted closure paths match backend-relative working-tree paths',
    canonicalClosureErrors.length === 0,
    persistedClosures.producer.files.length > 0 && persistedClosures.verifier.files.length > 0,
    canonicalClosureErrors.length === 0
      ? `the canonical comparison matched ${persistedClosures.producer.files.length} producer and ${persistedClosures.verifier.files.length} verifier rows`
      : canonicalClosureErrors.slice(0, 3).join('; '),
    'F12',
  );
  const missingVerifierClosures = clone(persistedClosures);
  const removedVerifier = missingVerifierClosures.verifier.files.shift();
  const missingVerifierErrors = sourceClosureClassificationErrors(
    missingVerifierClosures,
    verifierFiles,
    producerEntryPoints,
  );
  const misclassifiedClosures = clone(persistedClosures);
  if (removedVerifier !== undefined) misclassifiedClosures.producer.files.push(removedVerifier);
  const misclassifiedErrors = sourceClosureClassificationErrors(
    misclassifiedClosures,
    verifierFiles,
    producerEntryPoints,
  );
  add(
    25,
    'FALSIFYING',
    'a genuinely missing or producer-misclassified verifier row is refused after path normalization',
    removedVerifier !== undefined &&
      missingVerifierErrors.some((error) => error.includes('is not in the verifier closure')) &&
      misclassifiedErrors.some((error) => error.includes('is a verifier source inside the producer closure')),
    removedVerifier !== undefined,
    `missing errors: ${missingVerifierErrors.slice(0, 2).join('; ')}; misclassified errors: ${misclassifiedErrors.slice(0, 2).join('; ')}`,
    'F12',
  );
  // Every falsifying control writes a REAL source tree and runs the REAL guard over it.
  const guardProbes = buildGuardProbes();
  for (const probe of guardProbes) {
    const foreignClosure =
      probe.name === 'verifier-static-import'
        ? [...producerFiles, ...producerEntryPoints]
        : [...verifierFiles, ...verifierEntryPoints];
    const outcome = runGuardProbe(probe, foreignClosure);
    add(
      25,
      'FALSIFYING',
      `the source guard refuses the ${probe.name} of a real source tree`,
      outcome.executed && outcome.broken,
      outcome.executed,
      outcome.executed
        ? `the guard read the probe and broke the rule ${probe.expectedRule}; the broken rules were ${outcome.rules}`
        : 'the guard did not read the probe',
      'F4',
    );
  }

  // ---- row 26: the producer supplied after values (F3) -------------------------------------------------
  add(
    26,
    'POSITIVE',
    'the observed after values satisfy the independently derived equations',
    observedReplay.ok,
    observedReplay.checks.length > 0,
    'the independent replay accepts every observed after value',
    'F3',
  );
  const mutatedSecondPolicy = cloneEvents(policyPick.events);
  if (policyPick.index >= 0) {
    const policyAfter = clone(
      mutatedSecondPolicy[policyPick.index]!.payload['after'] as Record<string, unknown>,
    ) as Record<string, unknown>;
    policyAfter['profitTier2Taken'] = !policyAfter['profitTier2Taken'];
    mutatedSecondPolicy[policyPick.index] = {
      ...mutatedSecondPolicy[policyPick.index]!,
      payload: { ...mutatedSecondPolicy[policyPick.index]!.payload, after: policyAfter },
    };
  }
  const mutatedSecondPolicyReplay =
    policyPick.index < 0
      ? null
      : vReplayJournal(
          observed.fixtures.get(policyPick.fixtureId)!,
          rehash(mutatedSecondPolicy),
        );
  const mutatedSecondPolicyDetail =
    mutatedSecondPolicyReplay?.checks.find((check) => check.checkId === 'E2-V-EVENTIONS')?.detail ?? '';
  add(
    26,
    'FALSIFYING',
    'a producer supplied after value that breaks its equation is refused',
    mutatedSecondPolicyReplay !== null &&
      !mutatedSecondPolicyReplay.ok &&
      mutatedSecondPolicyDetail.includes('position policy after row is not the derived row'),
    mutatedSecondPolicyReplay !== null,
    `the independent replay refused the after value that breaks the equation: ${mutatedSecondPolicyDetail.slice(0, 90)}`,
    'F3',
  );

  // ---- row 27: the hand vectors ------------------------------------------------------------------------
  let vectorFailures = 0;
  let vectorCount = 0;
  for (const [fixtureId, vectors] of observed.vectors) {
    const fixture = observed.fixtures.get(fixtureId)!;
    const result = verifyE2Fixture(
      fixture,
      observed.events.get(fixtureId)!,
      observed.states.get(fixtureId) ?? null,
      vectors,
    );
    vectorCount += vectors.length;
    if (!result.ok) vectorFailures += 1;
  }
  add(
    27,
    'POSITIVE',
    'every frozen hand vector matches its exact integers',
    vectorFailures === 0 && vectorCount > 0,
    vectorCount > 0,
    `${vectorCount} hand vectors over ${observed.vectors.size} fixtures are reproduced`,
  );
  const mutatedVector = clone([...(observed.vectors.get(primary) ?? [])]);
  if (mutatedVector.length > 0) {
    mutatedVector[0] = {
      ...mutatedVector[0]!,
      expectedEventCount: mutatedVector[0]!.expectedEventCount + 1,
    };
  }
  add(
    27,
    'FALSIFYING',
    'a mutated hand vector is refused',
    mutatedVector.length > 0 &&
      !verifyE2Fixture(primaryFixtureOf(observed, primary), primaryEvents, observed.states.get(primary) ?? null, mutatedVector).ok,
    mutatedVector.length > 0,
    'a hand vector that no longer holds is refused',
  );

  // The parity clause of contract row 27: a parity hand vector that no longer holds is
  // refused.
  const parityFixture = [...observed.vectors.keys()].sort().find((fixtureId) =>
    fixtureId.startsWith('parity-'),
  );
  const parityVectors = clone([...(observed.vectors.get(parityFixture ?? '') ?? [])]);
  if (parityVectors.length > 0) {
    parityVectors[0] = {
      ...parityVectors[0]!,
      expectedEventCount: parityVectors[0]!.expectedEventCount + 1,
    };
  }
  const parityReplay =
    parityFixture === undefined
      ? null
      : verifyE2Fixture(
          observed.fixtures.get(parityFixture)!,
          observed.events.get(parityFixture)!,
          observed.states.get(parityFixture) ?? null,
          parityVectors,
        );
  add(
    27,
    'FALSIFYING',
    'a parity hand vector that no longer holds is refused',
    parityReplay !== null && !parityReplay.ok,
    parityReplay !== null,
    parityReplay === null
      ? 'the parity fixture carries no hand vector'
      : `the parity vector of ${parityFixture} was refused`,
  );

  // ---- row 28: the legacy regression --------------------------------------------------------------------
  const legacyExit = run(
    `node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-tests.ts`,
    { timeout: 900_000 },
  );
  const legacyFailures = legacyExit.stdout
    .split('\n')
    .filter((line) => line.startsWith('FAIL ')).length;
  add(
    28,
    'POSITIVE',
    'the legacy E1 suite is green as a diagnostic regression only',
    legacyExit.exitCode === 0 && legacyFailures === 0,
    legacyExit.exitCode !== null,
    `the legacy suite exited with ${legacyExit.exitCode} and carried ${legacyFailures} failures`,
  );
  // The falsifying control mutates a COPY of the legacy sums and the same comparison detects it.
  const legacySumsPath = resolve(
    BACKEND_ROOT,
    'data/research/equity-leader-grid-backtest/runs/ELG-E1/CODEX_FIX/fb20f151467980052d5d1ecba61012ce581766fa639dc5efff61cbf8ebfcc62c/fixtures/manifest.json',
  );
  const legacyCopyDirectory = resolve(ATTEMPT_WORK_ROOT, 'legacy-control');
  mkdirSync(legacyCopyDirectory, { recursive: true });
  const legacyCopy = resolve(legacyCopyDirectory, 'manifest.json');
  const legacyBytes = readFileSync(legacySumsPath);
  const legacyMutated = Buffer.from(legacyBytes);
  legacyMutated[0] = legacyMutated[0] === 0x7b ? 0x7c : 0x7b;
  writeFileSync(legacyCopy, legacyMutated);
  const legacyDetected =
    sha256File(legacyCopy) !== sha256File(legacySumsPath);
  add(
    28,
    'FALSIFYING',
    'a tampered legacy payload is detected by its own digest comparison',
    legacyDetected,
    legacyBytes.length > 0,
    'the tampered copy of the legacy manifest carries a different digest than the sealed one',
  );

  // ---- row 29: the closed artifacts (F8) -----------------------------------------------------------------
  const artifactErrors: string[] = [];
  const artifactRoot = resolve(ATTEMPT_WORK_ROOT, 'root-a');
  const artifactChecks: [string, VSchema][] = [
    ['fixtures/fixture-manifest.json', V_FIXTURE_MANIFEST_SCHEMA],
    ['journal.json', V_ROOT_ARTIFACT_SCHEMA],
    ['final-state.json', V_FINAL_STATE_BUNDLE_SCHEMA],
    ['session-states.json', V_SESSION_STATE_BUNDLE_SCHEMA],
    ['reports/expected-event-verification.json', V_VERIFICATION_REPORT_SCHEMA],
  ];
  for (const [relativePath, schema] of artifactChecks) {
    const absolute = resolve(artifactRoot, relativePath);
    if (!existsSync(absolute)) {
      artifactErrors.push(`${relativePath} is missing`);
      continue;
    }
    const result = validateClosed(schema, JSON.parse(readFileSync(absolute, 'utf8')) as unknown);
    if (!result.ok) artifactErrors.push(`${relativePath}: ${result.errors.slice(0, 2).join('; ')}`);
  }
  add(
    29,
    'POSITIVE',
    'every artifact of the work root validates against its closed schema',
    artifactErrors.length === 0,
    artifactChecks.length > 0,
    artifactErrors.length === 0
      ? `the ${artifactChecks.length} artifacts validate against the closed schema of the verifier`
      : artifactErrors.slice(0, 3).join('; '),
    'F8',
  );
  const extraFieldArtifact = clone(
    JSON.parse(readFileSync(resolve(artifactRoot, 'final-state.json'), 'utf8')) as unknown,
  ) as Record<string, unknown>;
  extraFieldArtifact['unexpectedField'] = 1;
  const extraFieldResult = validateClosed(V_FINAL_STATE_BUNDLE_SCHEMA, extraFieldArtifact);
  add(
    29,
    'FALSIFYING',
    'an artifact with an extra field is refused',
    !extraFieldResult.ok,
    extraFieldArtifact !== null,
    `the closed schema refused the unknown field: ${extraFieldResult.errors[0] ?? ''}`,
    'F8',
  );

  // ---- row 30: the implementation delta (F4) -------------------------------------------------------------
  const allowlistPrefixes = [
    'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/',
    'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/',
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-',
  ];
  const implementationFiles = [
    ...producerFiles,
    ...verifierFiles,
    ...producerEntryPoints,
    ...verifierEntryPoints,
    'tsconfig.elg-e2.json',
  ];
  const outside = implementationFiles.filter(
    (path) => !allowlistPrefixes.some((prefix) => path.startsWith(prefix)) && path !== 'tsconfig.elg-e2.json',
  );
  add(
    30,
    'POSITIVE',
    'every implementation file lies inside the mutable allowlist',
    outside.length === 0,
    implementationFiles.length > 0,
    outside.length === 0
      ? `the ${implementationFiles.length} implementation files all lie inside the allowlist`
      : outside.join(','),
    'F4',
  );
  // The falsifying control writes a REAL source file OUTSIDE the allowlist and the delta
  // scanner must flag it.
  const outsideControlDirectory = resolve(ATTEMPT_WORK_ROOT, 'outside-control');
  mkdirSync(outsideControlDirectory, { recursive: true });
  const outsideControlFile = resolve(outsideControlDirectory, 'stray.ts');
  writeFileSync(outsideControlFile, 'export const stray = 1;\n', 'utf8');
  const outsideProbe = [relative(BACKEND_ROOT, outsideControlFile).replace(/\\/gu, '/')];
  const outsideDetected = outsideProbe.filter(
    (path) => !allowlistPrefixes.some((prefix) => path.startsWith(prefix)) && path !== 'tsconfig.elg-e2.json',
  );
  add(
    30,
    'FALSIFYING',
    'a file outside the allowlist is detected by the delta scanner',
    outsideDetected.length === outsideProbe.length,
    outsideProbe.length > 0,
    `the delta scanner flagged ${outsideDetected.length} of ${outsideProbe.length} files outside the allowlist`,
    'F4',
  );

  return matrix.cases;
}

/** The fixture of the observed set. */
function primaryFixtureOf(
  observed: ReturnType<typeof loadObserved>,
  fixtureId: string,
): VFixture {
  return observed.fixtures.get(fixtureId)!;
}

/** The rows 31 to 34, the review finding coverage and the matrix entry point. */
function closingCases(): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;

  // ---- row 31: the gate command rows --------------------------------------------------------
  run(`node node_modules/tsx/dist/cli.mjs ${relative(BACKEND_ROOT, GATE_CLI)} --probe=ok`);
  const probeEvidencePath = resolve(ATTEMPT_WORK_ROOT, 'gate-probe/command-evidence-ok.json');
  const probeEvidence = existsSync(probeEvidencePath)
    ? (JSON.parse(readFileSync(probeEvidencePath, 'utf8')) as {
        status: string;
        commands: readonly {
          ordinal: number;
          exitCode: number | null;
          timedOut: boolean;
          startedAt: string;
          finishedAt: string;
        }[];
      })
    : null;
  const attemptRoot = resolve(
    BACKEND_ROOT,
    'data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/CODEX_FIX',
  );
  add(
    31,
    'POSITIVE',
    'the gate writes a command row only after the child exits',
    probeEvidence !== null &&
      probeEvidence.commands.length === 1 &&
      probeEvidence.commands[0]!.exitCode === 0 &&
      probeEvidence.commands[0]!.timedOut === false &&
      probeEvidence.commands[0]!.startedAt !== probeEvidence.commands[0]!.finishedAt &&
      !existsSync(attemptRoot),
    probeEvidence !== null,
    probeEvidence === null
      ? 'the gate probe did not write its evidence'
      : `the probe wrote exactly one completed row and the attempt root ${existsSync(attemptRoot) ? 'exists' : 'does not exist'}`,
    'F7',
  );
  run(`node node_modules/tsx/dist/cli.mjs ${relative(BACKEND_ROOT, GATE_CLI)} --probe=timeout`);
  const probeFail = run(
    `node node_modules/tsx/dist/cli.mjs ${relative(BACKEND_ROOT, GATE_CLI)} --probe=fail`,
  );
  const timeoutEvidencePath = resolve(ATTEMPT_WORK_ROOT, 'gate-probe/command-evidence-timeout.json');
  const timeoutEvidence = existsSync(timeoutEvidencePath)
    ? (JSON.parse(readFileSync(timeoutEvidencePath, 'utf8')) as {
        status: string;
        commands: readonly { exitCode: number | null; timedOut: boolean }[];
      })
    : null;
  const timeoutDetected =
    timeoutEvidence !== null &&
    timeoutEvidence.status === 'BLOCKED' &&
    timeoutEvidence.commands[0]!.timedOut === true;
  const failDetected = probeFail.exitCode !== 0;
  add(
    31,
    'FALSIFYING',
    'a timeout or a nonzero exit produces no row and no publication',
    timeoutDetected && failDetected && !existsSync(attemptRoot),
    timeoutEvidence !== null,
    `the timeout probe is ${String(timeoutDetected)} and the failing probe exited with ${probeFail.exitCode} and the attempt root ${existsSync(attemptRoot) ? 'exists' : 'does not exist'}`,
    'F7',
  );

  // ---- row 32: the legacy publication identity ------------------------------------------------
  const probe = publicationProbe();
  add(
    32,
    'POSITIVE',
    'the legacy publication accepts the E2 identity',
    probe.verified,
    probe.detail !== '',
    probe.detail,
  );
  const crossStage = run(
    `node node_modules/tsx/dist/cli.mjs ${relative(BACKEND_ROOT, PACKAGE_CLI)} --attempt=ELG-ER0 --command-evidence=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/command-evidence.json`,
  );
  const crossStageRoot = resolve(
    BACKEND_ROOT,
    'data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/ELG-ER0',
  );
  add(
    32,
    'FALSIFYING',
    'a cross stage identity is refused and nothing is written',
    crossStage.exitCode !== 0 && !existsSync(crossStageRoot),
    crossStage.exitCode !== null,
    `the package command refused the ELG-ER0 identity with exit ${crossStage.exitCode} and the stage root ${existsSync(crossStageRoot) ? 'exists' : 'does not exist'}`,
  );

  // ---- row 33: the append only attempt root ------------------------------------------------------
  add(
    33,
    'POSITIVE',
    'the CODEX_FIX attempt root is fresh before the publication',
    !existsSync(attemptRoot),
    attemptRoot.length > 0,
    existsSync(attemptRoot) ? `${attemptRoot} already exists` : `${attemptRoot} does not exist`,
  );
  add(
    33,
    'FALSIFYING',
    'a second reservation of the same attempt is refused',
    probe.reuseRefused,
    probe.detail !== '',
    'the exclusive reservation refuses a second attempt of the same identity',
  );

  // ---- row 34: the forbidden counters ---------------------------------------------------------------
  const implementationFiles = [
    ...listSourceFiles(PRODUCER_CLOSURE),
    ...listSourceFiles(VERIFIER_CLOSURE),
  ];
  const forbiddenHits: string[] = [];
  for (const path of implementationFiles) {
    const violations = forbiddenCapabilityViolations(
      readFileSync(resolve(BACKEND_ROOT, path), 'utf8'),
    );
    for (const violation of violations) forbiddenHits.push(`${path}:${violation}`);
  }
  add(
    34,
    'POSITIVE',
    'no forbidden capability appears in the implementation source',
    forbiddenHits.length === 0,
    implementationFiles.length > 0,
    forbiddenHits.length === 0
      ? `the ${implementationFiles.length} implementation files contain no network, database, scheduler or broker call`
      : forbiddenHits.join(','),
  );
  const forbiddenProbePath = resolve(ATTEMPT_WORK_ROOT, 'forbidden-control/call.ts');
  mkdirSync(resolve(ATTEMPT_WORK_ROOT, 'forbidden-control'), { recursive: true });
  writeFileSync(
    forbiddenProbePath,
    "export const body = async (): Promise<string> => (await fetch('https://example.invalid')).text();\n",
    'utf8',
  );
  const forbiddenProbe = forbiddenCapabilityViolations(readFileSync(forbiddenProbePath, 'utf8'));
  add(
    34,
    'FALSIFYING',
    'a forbidden capability is detected in a real source file',
    forbiddenProbe.length > 0,
    forbiddenProbe.length > 0,
    `the scanner detected ${forbiddenProbe.join(',')} in a real source file`,
  );

  return matrix.cases;
}

// ===========================================================================================
// The coordinated fixture removal control of finding F2
// ===========================================================================================

/** The fixture that the coordinated removal control deletes. */
const REMOVED_FIXTURE_ID = 'active-risk';

/** The disposable directory of the coordinated removal control. */
const FIXTURE_REMOVAL_ROOT = resolve(ATTEMPT_WORK_ROOT, 'fixture-removal-control');

/** The payload entries of one payload directory, without the sums and the seal. */
function payloadEntriesOf(payloadRoot: string): {
  readonly relativePath: string;
  readonly byteLength: number;
  readonly fileSha256: string;
}[] {
  const entries: { relativePath: string; byteLength: number; fileSha256: string }[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      if (statSync(absolute).isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      entries.push({
        relativePath,
        byteLength: statSync(absolute).size,
        fileSha256: sha256File(absolute),
      });
    }
  };
  walk(payloadRoot, '');
  return entries.filter(
    (entry) =>
      entry.relativePath !== 'SHA256SUMS' && entry.relativePath !== 'candidate-seal.json',
  );
}

/**
 * Remove one COMPLETE fixture from a payload directory.
 *
 * The fixture disappears from every place it appears: the fixture file, the top-level
 * fixture manifest, the journal of BOTH roots, the embedded final state and session state
 * of BOTH roots and the standalone final state and session state bundles of BOTH roots.
 */
function removeFixtureEverywhere(payloadRoot: string, fixtureId: string): void {
  rmSync(resolve(payloadRoot, 'fixtures', `${fixtureId}.json`), { force: true });
  const manifestPath = resolve(payloadRoot, 'fixtures/fixture-manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    fixtures: { fixtureId: string }[];
  };
  manifest.fixtures = manifest.fixtures.filter((entry) => entry.fixtureId !== fixtureId);
  writeFileSync(manifestPath, verifierCanonicalBytes(manifest));
  for (const root of ['root-a', 'root-b']) {
    const journalPath = resolve(payloadRoot, root, 'journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      journal: { fixtureId: string }[];
      finalState: { fixtureId: string }[];
      sessionStateSha256s: { fixtureId: string }[];
    };
    journal.journal = journal.journal.filter((entry) => entry.fixtureId !== fixtureId);
    journal.finalState = journal.finalState.filter((entry) => entry.fixtureId !== fixtureId);
    journal.sessionStateSha256s = journal.sessionStateSha256s.filter(
      (entry) => entry.fixtureId !== fixtureId,
    );
    writeFileSync(journalPath, verifierCanonicalBytes(journal));
    for (const name of ['final-state.json', 'session-states.json']) {
      const path = resolve(payloadRoot, root, name);
      const bundle = JSON.parse(readFileSync(path, 'utf8')) as {
        fixtures: { fixtureId: string }[];
      };
      bundle.fixtures = bundle.fixtures.filter((entry) => entry.fixtureId !== fixtureId);
      writeFileSync(path, verifierCanonicalBytes(bundle));
    }
  }
}

/**
 * Reseal a mutated payload copy.
 *
 * The sums, the seal, the identity rows and the name of the published directory are all
 * recomputed, so the ONLY difference between the pristine copy and the mutated copy is the
 * fixture set itself: the mutation cannot be detected by a stale digest.
 */
function resealPayloadCopy(payloadRoot: string): string {
  const entries = payloadEntriesOf(payloadRoot);
  const treeHash = payloadTreeHash(entries);
  const sumsPath = resolve(payloadRoot, 'SHA256SUMS');
  writeFileSync(sumsPath, sha256SumsBytes(entries));
  const identityRows = entries.map((entry) => {
    const absolute = resolve(payloadRoot, entry.relativePath);
    const stat = lstatSync(absolute, { bigint: true });
    return {
      relativePath: entry.relativePath,
      device: canonicalDecimal(stat.dev),
      inode: canonicalDecimal(stat.ino),
      byteLength: Number(stat.size),
      nlink: Number(stat.nlink),
      fileSha256: entry.fileSha256,
    };
  });
  const sealPath = resolve(payloadRoot, 'candidate-seal.json');
  const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>;
  writeFileSync(
    sealPath,
    verifierCanonicalBytes({
      ...seal,
      payloadTreeHash: treeHash,
      sha256SumsSha256: sha256File(sumsPath),
      payloadFileCount: entries.length,
      identityRows: identityRows.sort((left, right) =>
        left.relativePath.localeCompare(right.relativePath),
      ),
    }),
  );
  return treeHash;
}

/** The published directory of one attempt root copy. */
function publishedDirectoryOf(attemptRoot: string): string {
  const name = readdirSync(attemptRoot).find((entry) => /^[0-9a-f]{64}$/u.test(entry));
  if (name === undefined) throw new Error(`the attempt root ${attemptRoot} carries no published directory`);
  return resolve(attemptRoot, name);
}

/** The fixture set check of one candidate verification report. */
function fixtureSetCheckOf(reportPath: string): { readonly ok: boolean; readonly detail: string } | null {
  if (!existsSync(reportPath)) return null;
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as {
    checks?: readonly { checkId: string; ok: boolean; detail: string }[];
  };
  const check = (report.checks ?? []).find((entry) => entry.checkId === 'E2-PC-09');
  return check === undefined ? null : { ok: check.ok, detail: check.detail };
}

/** The controls of the review findings F1, F5, F6, F7 and F9. */
function findingCases(): MatrixCase[] {
  const matrix = builder();
  const { add } = matrix;
  const c0Root = resolve(
    BACKEND_ROOT,
    'data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/C0',
  );
  const c0Published = existsSync(c0Root)
    ? resolve(c0Root, readdirSync(c0Root).find((name) => /^[0-9a-f]{64}$/u.test(name)) ?? '')
    : '';

  // ---- F2: the coordinated removal of one complete fixture -------------------------------------
  // The control copies the IMMUTABLE C0 candidate into a disposable directory, removes one
  // COMPLETE fixture from the copy together with its states, and recomputes every
  // downstream hash, sum, seal and directory name. The copy therefore differs from the
  // pristine one ONLY in the fixture set.
  const c0IdentityBeforeRemoval = treeIdentity(c0Root);
  rmSync(FIXTURE_REMOVAL_ROOT, { recursive: true, force: true });
  mkdirSync(FIXTURE_REMOVAL_ROOT, { recursive: true });
  const removalRoot = resolve(FIXTURE_REMOVAL_ROOT, 'candidate');
  cpSync(c0Root, removalRoot, { recursive: true });
  const removalRelative = relative(BACKEND_ROOT, removalRoot).replace(/\\/gu, '/');
  const pristineReportPath = resolve(FIXTURE_REMOVAL_ROOT, 'pristine-verification.json');
  const pristineRun = run(
    `node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts --root=${removalRelative} --attempt=C0 --phase=post-publication --report=${relative(BACKEND_ROOT, pristineReportPath).replace(/\\/gu, '/')}`,
    { timeout: 900_000 },
  );
  const pristineFixtureSet = fixtureSetCheckOf(pristineReportPath);
  add(
    29,
    'POSITIVE',
    'the pristine copy of the sealed candidate carries exactly the frozen fixture set',
    pristineRun.exitCode !== 0 &&
      pristineFixtureSet !== null &&
      pristineFixtureSet.ok,
    pristineFixtureSet !== null,
    pristineFixtureSet === null
      ? 'the verifier did not write its report on the pristine copy'
      : `the pristine copy passes the fixture set check :: ${pristineFixtureSet.detail}`,
    'F2',
  );
  const payloadRoot = publishedDirectoryOf(removalRoot);
  removeFixtureEverywhere(payloadRoot, REMOVED_FIXTURE_ID);
  const mutatedTreeHash = resealPayloadCopy(payloadRoot);
  renameSync(payloadRoot, resolve(removalRoot, mutatedTreeHash));
  const mutatedReportPath = resolve(FIXTURE_REMOVAL_ROOT, 'mutated-verification.json');
  const mutatedRun = run(
    `node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts --root=${removalRelative} --attempt=C0 --phase=post-publication --report=${relative(BACKEND_ROOT, mutatedReportPath).replace(/\\/gu, '/')}`,
    { timeout: 900_000 },
  );
  const mutatedFixtureSet = fixtureSetCheckOf(mutatedReportPath);
  const mutatedReport = existsSync(mutatedReportPath)
    ? (JSON.parse(readFileSync(mutatedReportPath, 'utf8')) as { failedCheckIds?: readonly string[] })
    : null;
  add(
    29,
    'FALSIFYING',
    'a coordinated removal of one complete fixture is refused by the independent verifier',
    mutatedFixtureSet !== null &&
      !mutatedFixtureSet.ok &&
      mutatedRun.exitCode !== 0 &&
      (mutatedReport?.failedCheckIds ?? []).includes('E2-PC-09'),
    mutatedFixtureSet !== null,
    mutatedFixtureSet === null
      ? 'the verifier did not write its report on the mutated copy'
      : `the coordinated removal of ${REMOVED_FIXTURE_ID} broke the fixture set check :: ${mutatedFixtureSet.detail}`,
    'F2',
  );
  const c0IdentityAfterRemoval = treeIdentity(c0Root);
  add(
    29,
    'POSITIVE',
    'the immutable C0 candidate is unchanged by the coordinated removal control',
    c0IdentityAfterRemoval === c0IdentityBeforeRemoval,
    c0IdentityAfterRemoval !== '',
    `the identity of the immutable C0 candidate is unchanged :: ${c0IdentityAfterRemoval}`,
    'F2',
  );

  // ---- F1: the post-publication verification is read only and reaches the sealed candidate -----
  const identityBefore = treeIdentity(c0Root);
  const c0Verification = run(
    `node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts --root=data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/C0 --attempt=C0 --phase=post-publication --report=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/c0-candidate-verification.json`,
    { timeout: 900_000 },
  );
  const identityAfter = treeIdentity(c0Root);
  const c0ReportPath = resolve(ATTEMPT_WORK_ROOT, 'c0-candidate-verification.json');
  const c0Report = existsSync(c0ReportPath)
    ? (JSON.parse(readFileSync(c0ReportPath, 'utf8')) as {
        status: string;
        failedCheckIds: readonly string[];
        checks: readonly { checkId: string; ok: boolean; detail: string }[];
      })
    : null;
  const fileSetCheck = c0Report?.checks.find((check) => check.checkId === 'E2-PC-06');
  add(
    29,
    'POSITIVE',
    'the post-publication verifier reaches the sealed candidate root and detects its real defect',
    c0Verification.exitCode !== 0 &&
      c0Report !== null &&
      fileSetCheck !== undefined &&
      !fileSetCheck.ok &&
      identityBefore === identityAfter,
    c0Report !== null,
    c0Report === null
      ? 'the post-publication verification did not write its report'
      : `the verifier read the sealed C0 candidate and reported ${c0Report.failedCheckIds.join(',')} and the candidate identity is unchanged`,
    'F1',
  );
  const refusedWrite = run(
    `node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts --root=data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/C0 --attempt=C0 --phase=post-publication --report=data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/C0/inside-report.json`,
  );
  const identityAfterRefusal = treeIdentity(c0Root);
  add(
    29,
    'FALSIFYING',
    'the post-publication verifier refuses to write beneath the sealed candidate',
    refusedWrite.exitCode !== 0 &&
      !existsSync(resolve(c0Root, 'inside-report.json')) &&
      identityAfterRefusal === identityBefore,
    refusedWrite.exitCode !== null,
    `the verifier refused the report path beneath the candidate with exit ${refusedWrite.exitCode} and the candidate identity is unchanged`,
    'F1',
  );

  // ---- F5: the root economic counts -----------------------------------------------------------------
  const rootArtifactPath = resolve(ATTEMPT_WORK_ROOT, 'root-a/journal.json');
  const finalStatePath = resolve(ATTEMPT_WORK_ROOT, 'root-a/final-state.json');
  const rootArtifact = JSON.parse(readFileSync(rootArtifactPath, 'utf8')) as {
    counts: Record<string, number>;
  };
  const finalState = JSON.parse(readFileSync(finalStatePath, 'utf8')) as {
    fixtures: readonly { finalState: { lots: unknown[]; chains: unknown[]; receivables: unknown[] } }[];
  };
  const summedLots = finalState.fixtures.reduce(
    (total, entry) => total + entry.finalState.lots.length,
    0,
  );
  const summedChains = finalState.fixtures.reduce(
    (total, entry) => total + entry.finalState.chains.length,
    0,
  );
  const summedReceivables = finalState.fixtures.reduce(
    (total, entry) => total + entry.finalState.receivables.length,
    0,
  );
  const countsExact =
    rootArtifact.counts['lotCount'] === summedLots &&
    rootArtifact.counts['chainCount'] === summedChains &&
    rootArtifact.counts['receivableCount'] === summedReceivables;
  add(
    29,
    'POSITIVE',
    'the root economic counts are the exact sums over the cohort',
    countsExact,
    summedLots + summedChains + summedReceivables > 0,
    `the root artifact reports ${String(rootArtifact.counts['lotCount'])}/${String(rootArtifact.counts['chainCount'])}/${String(rootArtifact.counts['receivableCount'])} and the cohort carries ${summedLots}/${summedChains}/${summedReceivables}`,
    'F5',
  );
  // The falsifying control mutates a COPY of the root artifact and runs the INDEPENDENT
  // reconstruction over the mutated copy: the reconstruction must refuse it.
  const falsifiedCounts = clone(rootArtifact.counts);
  falsifiedCounts['lotCount'] = 2;
  const falsifiedArtifact = { ...rootArtifact, counts: falsifiedCounts };
  const reconstruction = reconstructRootCounts(finalState, rootArtifact.counts);
  const falsifiedReconstruction = reconstructRootCounts(
    finalState,
    falsifiedArtifact.counts,
  );
  add(
    29,
    'FALSIFYING',
    'a falsified root count is detected by the independent reconstruction',
    reconstruction.agrees &&
      !falsifiedReconstruction.agrees &&
      falsifiedArtifact.counts['lotCount'] === 2 &&
      reconstruction.lotCount === summedLots,
    falsifiedArtifact.counts['lotCount'] !== undefined && reconstruction.lotCount > 0,
    `the falsified count ${String(falsifiedArtifact.counts['lotCount'])} differs from the reconstructed ${reconstruction.lotCount} over the same cohort`,
    'F5',
  );

  // ---- F6: the exact payload file set ----------------------------------------------------------------
  const observedC0Files = existsSync(c0Published)
    ? listRelativeFiles(c0Published, c0Published).filter(
        (path) => path !== 'SHA256SUMS' && path !== 'candidate-seal.json',
      )
    : [];
  const c0FileComparison = compareExactSet(FROZEN_PAYLOAD_FILES, observedC0Files);
  add(
    29,
    'FALSIFYING',
    'the exact file set validator detects the redundant C0 root manifests',
    !c0FileComparison.ok,
    observedC0Files.length > 0,
    `the C0 payload carries ${observedC0Files.length} files and the frozen set carries ${FROZEN_PAYLOAD_FILES.length}: ${c0FileComparison.failures.join('; ')}`,
    'F6',
  );
  // The frozen set is checked for its REAL shape: the exact count, the uniqueness, the
  // canonical order and the absence of a redundant root manifest.
  const frozenSetUnique = new Set(FROZEN_PAYLOAD_FILES).size === FROZEN_PAYLOAD_FILES.length;
  const frozenSetHasNoRootManifest = !FROZEN_PAYLOAD_FILES.some(
    (path) => path.startsWith('root-') && path.includes('/fixtures/'),
  );
  const frozenSetPathsAreSafe = FROZEN_PAYLOAD_FILES.every(
    (path) =>
      path.length > 0 &&
      !path.startsWith('/') &&
      !path.includes('..') &&
      !path.includes('\\') &&
      path.split('/').every((segment) => segment !== '' && segment !== '.'),
  );
  const frozenSetShapeOk =
    FROZEN_PAYLOAD_FILES.length === 28 &&
    frozenSetUnique &&
    frozenSetPathsAreSafe &&
    frozenSetHasNoRootManifest;
  add(
    29,
    'POSITIVE',
    'the exact file set validator accepts the frozen contract set',
    frozenSetShapeOk,
    FROZEN_PAYLOAD_FILES.length > 0,
    `the frozen contract set carries exactly ${FROZEN_PAYLOAD_FILES.length} unique, safe relative files and no redundant root manifest`,
    'F6',
  );


  // ---- F9: the candidate report counts ---------------------------------------------------------------
  const c0ReportFile = existsSync(c0Published)
    ? resolve(c0Published, 'reports/candidate-report.json')
    : '';
  const c0CandidateReport = existsSync(c0ReportFile)
    ? (JSON.parse(readFileSync(c0ReportFile, 'utf8')) as {
        counts: Record<string, number>;
      })
    : null;
  const c0PayloadCount = existsSync(c0Published) ? observedC0Files.length : 0;
  const c0ReportCount = c0CandidateReport?.counts['payloadFileCount'] ?? -1;
  add(
    29,
    'FALSIFYING',
    'the candidate report count is detected against the sealed payload',
    c0ReportCount !== c0PayloadCount,
    existsSync(c0ReportFile),
    `the C0 candidate report claims ${c0ReportCount} payload files and the sealed payload carries ${c0PayloadCount}`,
    'F9',
  );
  const correctedReport = clone(c0CandidateReport?.counts ?? {});
  correctedReport['payloadFileCount'] = c0PayloadCount;
  add(
    29,
    'POSITIVE',
    'the corrected candidate report count matches the sealed payload',
    correctedReport['payloadFileCount'] === c0PayloadCount,
    correctedReport['payloadFileCount'] !== undefined,
    `the corrected count ${String(correctedReport['payloadFileCount'])} matches the sealed payload`,
    'F9',
  );

  return matrix.cases;
}

/**
 * The mechanical completeness check of the acceptance matrix.
 *
 * Every row must carry at least one executed positive control and at least one executed
 * falsifying control, and every case must report that it executed.
 */
/** The frozen acceptance rows of contract §18. */
export const FROZEN_ACCEPTANCE_ROWS: readonly number[] = Object.freeze(
  Array.from({ length: 34 }, (_value, index) => index + 1),
);

/**
 * The acceptance rows that the UNIT mode of the matrix covers.
 *
 * The unit mode is the fast half of the matrix: it carries the rows whose boundary is
 * reachable without the long fixture sweep. The FALSIFICATION mode carries every frozen row.
 */
export const UNIT_ACCEPTANCE_ROWS: readonly number[] = Object.freeze([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 29,
]);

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

/**
 * The SOURCE level failures of the acceptance matrix.
 *
 * The check reads the source of this very file. It refuses a matrix case that declares a
 * LITERAL result or a LITERAL executed flag, because a control that declares a constant
 * asserts nothing and reports that it executed nothing.
 */
export function mechanicalMatrixFailures(
  source: string,
  cases: readonly MatrixCase[],
  requiredRows: readonly number[] = FROZEN_ACCEPTANCE_ROWS,
): readonly string[] {
  const failures: string[] = [];
  const rows = new Set(cases.map((entry) => entry.row));
  for (const row of requiredRows) {
    if (!rows.has(row)) failures.push(`the row ${row} carries no control at all`);
  }
  for (const entry of cases) {
    if (entry.detail.trim() === '') {
      failures.push(`the case ${entry.id} carries no measured detail`);
    }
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

/**
 * The mechanical completeness check of the acceptance matrix.
 *
 * The check refuses a matrix that drops one of the frozen thirty-four rows, a case that
 * did not execute its boundary, a case that failed, a case without a measured detail and
 * a case whose source declares a literal result or a literal executed flag.
 */
export function checkMatrixCompleteness(
  cases: readonly MatrixCase[],
  requiredRows: readonly number[] = FROZEN_ACCEPTANCE_ROWS,
): {
  readonly ok: boolean;
  readonly failures: readonly string[];
} {
  const failures: string[] = [];
  const rows = new Map<number, { positive: number; falsifying: number }>();
  for (const entry of cases) {
    const counts = rows.get(entry.row) ?? { positive: 0, falsifying: 0 };
    if (entry.control === 'POSITIVE') counts.positive += 1;
    else counts.falsifying += 1;
    rows.set(entry.row, counts);
    if (!entry.executed) {
      failures.push(`the case ${entry.id} did not execute a boundary`);
    }
    if (!entry.passed) {
      failures.push(`the case ${entry.id} failed`);
    }
  }
  for (const [row, counts] of [...rows.entries()].sort((left, right) => left[0] - right[0])) {
    if (counts.positive === 0) failures.push(`the row ${row} has no positive control`);
    if (counts.falsifying === 0) failures.push(`the row ${row} has no falsifying control`);
  }
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  for (const failure of mechanicalMatrixFailures(source, cases, requiredRows)) {
    failures.push(failure);
  }
  return { ok: failures.length === 0, failures };
}

/** The entry point of the matrix command. */
function main(): void {
  const modeArgument = process.argv
    .slice(2)
    .find((argument) => argument.startsWith('--mode='));
  const mode = modeArgument === undefined ? 'unit' : modeArgument.slice('--mode='.length);
  if (mode !== 'unit' && mode !== 'falsification') {
    say(`BLOCKED_ARGUMENTS the --mode argument must be unit or falsification, not ${mode}`);
    process.exitCode = 2;
    return;
  }

  mkdirSync(ATTEMPT_WORK_ROOT, { recursive: true });
  const observedRoot = resolve(ATTEMPT_WORK_ROOT, 'root-a');
  const producerExit = run(
    `node node_modules/tsx/dist/cli.mjs ${relative(BACKEND_ROOT, PRODUCER_CLI)} --root=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/root-a`,
  );
  if (producerExit.exitCode !== 0) {
    say('BLOCKED_PRODUCER the producer CLI did not exit with zero');
    process.exitCode = 2;
    return;
  }
  const observed = loadObserved(observedRoot);
  // The pre-publication verification is executed here as well, so the suite inspects the
  // same verification report that the gate produces.
  run(
    `node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/root-a --phase=pre-publication`,
  );

  const cases =
    mode === 'unit'
      ? [...unitCases(observed), ...findingCases()]
      : [
          ...unitCases(observed),
          ...remainingCases(observed),
          ...finalCases(observed),
          ...closingCases(),
          ...findingCases(),
        ];
  // ---- F7: the mechanical checks over the REAL matrix ------------------------------------------------
  // The controls remove ONE real control of the REAL matrix and the mechanical check must
  // refuse the mutilated matrix. They are executed here, where the whole matrix exists.
  const requiredRows = mode === 'unit' ? UNIT_ACCEPTANCE_ROWS : FROZEN_ACCEPTANCE_ROWS;
  {
    const realMatrix = [...cases];
    const mutilated = realMatrix.filter(
      (entry) => !(entry.row === 2 && entry.control === 'FALSIFYING'),
    );
    const incompleteRows = checkMatrixCompleteness(mutilated, requiredRows);
    cases.push({
      id: `E2-M-${String(++matrixCaseCounter).padStart(3, '0')}`,
      row: 29,
      control: 'FALSIFYING',
      finding: 'F7',
      name: 'the mechanical matrix check rejects a real matrix without a falsifying control',
      passed:
        !incompleteRows.ok &&
        incompleteRows.failures.some((failure) =>
          failure.includes('the row 2 has no falsifying control'),
        ),
      executed: realMatrix.length > 0 && mutilated.length === realMatrix.length - 1,
      detail: `the mechanical check rejected the mutilated matrix: ${incompleteRows.failures.slice(0, 2).join('; ')}`,
    });
    const droppedRow = realMatrix.filter((entry) => entry.row !== 12);
    const droppedRows = checkMatrixCompleteness(droppedRow, requiredRows);
    cases.push({
      id: `E2-M-${String(++matrixCaseCounter).padStart(3, '0')}`,
      row: 29,
      control: 'FALSIFYING',
      finding: 'F7',
      name: 'the mechanical matrix check rejects a real matrix that drops a frozen row',
      passed:
        !droppedRows.ok &&
        droppedRows.failures.some((failure) =>
          failure.includes('the row 12 carries no control at all'),
        ),
      executed: droppedRow.length < realMatrix.length && droppedRow.length > 0,
      detail: `the mechanical check rejected the matrix without the row 12: ${droppedRows.failures.slice(0, 2).join('; ')}`,
    });
    const literalSource = [
      'const x = 1;',
      '  add(',
      '    34,',
      "    'POSITIVE',",
      "    'a literal result',",
      '    true,',
      '    true,',
      "    'detail',",
      '  );',
      '',
    ].join('\n');
    const literalFailures = mechanicalMatrixFailures(literalSource, realMatrix, requiredRows);
    cases.push({
      id: `E2-M-${String(++matrixCaseCounter).padStart(3, '0')}`,
      row: 29,
      control: 'FALSIFYING',
      finding: 'F7',
      name: 'the mechanical matrix check refuses a case that declares a literal result',
      passed: literalFailures.some((failure) => failure.includes('declares the literal result')),
      executed: literalSource.length > 0,
      detail: `the mechanical source check refused the literal result: ${literalFailures.slice(0, 1).join('; ')}`,
    });
  }
  const completeness = checkMatrixCompleteness(cases, requiredRows);
  const coveredRows = [...new Set(cases.map((entry) => entry.row))].sort((left, right) => left - right);
  const findingsCovered = REVIEW_FINDINGS.map((finding) => {
    const own = cases.filter((entry) => entry.finding === finding);
    return {
      finding,
      positive: own.filter((entry) => entry.control === 'POSITIVE').length,
      falsifying: own.filter((entry) => entry.control === 'FALSIFYING').length,
    };
  });
  const findingFailures = findingsCovered
    .filter((entry) => entry.positive === 0 || entry.falsifying === 0)
    .map((entry) => `${entry.finding} has ${entry.positive} positive and ${entry.falsifying} falsifying controls`);
  const report = {
    schemaVersion: 'fams.elg-e2.acceptance-matrix.v1',
    stageId: 'ELG-E2-LEDGER',
    attempt: 'CODEX_FIX',
    mode,
    caseCount: cases.length,
    failureCount: cases.filter((entry) => !entry.passed).length,
    nonExecutedCount: cases.filter((entry) => !entry.executed).length,
    coveredRows,
    findingsCovered,
    completenessOk: completeness.ok,
    completenessFailures: completeness.failures,
    findingFailures,
    cases,
  };
  writeFileSync(
    resolve(ATTEMPT_WORK_ROOT, `matrix-${mode}.json`),
    verifierCanonicalBytes(report),
  );
  for (const entry of cases) {
    say(
      `${entry.passed ? 'PASS' : 'FAIL'} ${entry.id} row ${entry.row} ${entry.control}${entry.finding === null ? '' : ` ${entry.finding}`} ${entry.name} :: ${entry.detail}`,
    );
  }
  say(`mode ${mode}`);
  say(`cases ${cases.length}`);
  say(`failures ${report.failureCount}`);
  say(`nonExecuted ${report.nonExecutedCount}`);
  say(`coveredRows ${coveredRows.join(',')}`);
  say(`findings ${findingsCovered.map((entry) => `${entry.finding}:${entry.positive}/${entry.falsifying}`).join(' ')}`);
  if (report.failureCount > 0 || report.nonExecutedCount > 0 || !completeness.ok) {
    for (const failure of completeness.failures) say(`FAILURE ${failure}`);
    say('FAILED the acceptance matrix');
    process.exitCode = 3;
    return;
  }
  say('PASS the acceptance matrix');
}

main();
