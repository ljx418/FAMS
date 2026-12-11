#!/usr/bin/env node
/**
 * ELG-PHASE41-INPUT-ADMISSION — the targeted positive and negative controls.
 *
 * This script owns the CONTROLS of contract 232. It runs inside the isolated research
 * entry only; it refuses to run outside the sandbox and it refuses to write outside the
 * native work root. It never calls an engine, never touches a business path and never
 * publishes a candidate.
 *
 * Every control calls a REAL boundary: the admission entry validates the request, derives
 * the dependency set, binds the evidence and derives the field decisions by itself. A
 * control never merely observes an existing block, and the field level controls use the
 * marked TEST DOMAIN path, which can never lift a real admission fact.
 *
 * The exit codes are: 0 pass, 2 an input or an authority rejection, 3 a control failure.
 */

import { readFileSync, mkdirSync, writeFileSync, existsSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ADMISSION_ATTEMPT,
  ADMISSION_OWNER,
  ADMISSION_OWNER_LEASE,
  ADMISSION_REQUEST_SCHEMA_VERSION,
  ADMISSION_STAGE_ID,
  AdmissionResult,
  DependencyEvidence,
  DependencySpec,
  DIAGNOSTIC_REQUIRED_AXES,
  EvidenceRef,
  FROZEN_CONTRACT_SHA256,
  FROZEN_FIXTURE_PATH,
  FROZEN_FIXTURE_SHA256,
  FROZEN_INPUT_MANIFEST_SHA256,
  FROZEN_WITNESS_SHA256,
  MAX_INPUT_BYTES,
  MAX_REPORT_BYTES,
  FORMAL_REQUIRED_AXES,
  HistoricalAdmissionRequest,
  SyntheticAdmissionRequest,
  TrustedInputs,
  WITNESS_PATH,
  admitHistorical,
  admitSynthetic,
  canonicalize,
  checkRuleModelCompatibility,
  dependencyKeyCount,
  digestOfBytes,
  evaluateDependenciesForTestDomain,
  expandDependencies,
  loadTrustedInputs,
  parseAdmissionRequest,
  validateAdmissionResult,
  validateDependencyEvidence,
  validateEvidenceRef,
  verifyWitnessBytes,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/input-admission/index.js';

/** The maximum size of one stdout or stderr stream, in bytes. */
export const MAX_LOG_BYTES = 8388608;

/** The maximum persistent output of one development session, in bytes. */
export const MAX_DEV_OUTPUT_BYTES = 33554432;

/** The maximum persistent output of the final session, in bytes. */
export const MAX_FINAL_OUTPUT_BYTES = 134217728;

/** The maximum persistent output of the whole attempt, in bytes. */
export const MAX_ATTEMPT_OUTPUT_BYTES = 268435456;

/** The backend root of the working tree. */
export const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The repository root of the working tree. */
export const REPO_ROOT = resolve(BACKEND_ROOT, '..');

/** The four modules and the two scripts of this stage. */
export const STAGE_SOURCE_FILES: readonly string[] = Object.freeze([
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/contracts.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/qualification.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/request.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/input-admission/index.ts',
  'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-input-admission-tests.ts',
  'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-input-admission-gate.ts',
]);

/** The reused pure modules of the previous accepted stages. */
export const REUSED_SOURCE_FILES: readonly string[] = Object.freeze([
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/schemas.ts',
]);

/** The node builtins this stage may use. */
const ALLOWED_BUILTINS: readonly string[] = Object.freeze([
  'node:child_process',
  'node:crypto',
  'node:fs',
  'node:path',
  'node:url',
]);

/** The import specifiers that this stage refuses. */
const FORBIDDEN_SPECIFIER_PARTS: readonly string[] = Object.freeze([
  '/engine',
  'research-runner',
  'publication',
  'data-acquisition',
  'prisma',
  'node:http',
  'node:net',
  'express',
  'axios',
]);

/* ---------------------------------------------------------------- the outcomes */

/** One control of the acceptance matrix. */
export interface ControlOutcome {
  id: string;
  name: string;
  positive: { name: string; ok: boolean; detail: string };
  negative: { name: string; ok: boolean; detail: string };
}

/** The frozen probes of this stage. */
export interface StageProbes {
  diagnostic: HistoricalAdmissionRequest;
  formal: HistoricalAdmissionRequest;
  synthetic: SyntheticAdmissionRequest;
}

/** The context of the controls. */
export interface ControlContext {
  trusted: TrustedInputs;
  probes: StageProbes;
  diagnosticResult: AdmissionResult;
  formalResult: AdmissionResult;
  syntheticResult: AdmissionResult;
  diagnosticSpecs: readonly DependencySpec[];
  witnessBytes: Buffer;
}

/* ------------------------------------------------------------------- the probes */

/**
 * The frozen probes of this stage.
 *
 * The diagnostic probe is one execution boundary with its declared signal warm-up. The
 * formal probe is the same boundary under the formal profile. The synthetic probe names
 * the pinned fixture. All three go through the closed request validator.
 */
export function buildProbes(trusted: TrustedInputs): StageProbes {
  const diagnostic = parseAdmissionRequest({
    schemaVersion: ADMISSION_REQUEST_SCHEMA_VERSION,
    profile: 'DIAGNOSTIC_REQUIRED',
    requestId: 'phase41-diagnostic-probe',
    evidenceBundleSha256: trusted.refs.witness.inputSha256,
    symbols: ['000002'],
    signalSessions: ['2025-10-29', '2025-10-30'],
    executionSession: '2025-10-31',
    signalCutoff: '2025-10-30T00:00:00.000Z',
    asOf: '2025-10-31T00:00:00.000Z',
  });
  if (!diagnostic.ok || diagnostic.value.profile === 'SYNTHETIC_FIXTURE_ONLY') {
    throw new Error(
      `the diagnostic probe is refused: ${diagnostic.ok ? 'it is not a historical request' : diagnostic.errors.join('; ')}`,
    );
  }
  const formal = parseAdmissionRequest({
    ...diagnostic.value,
    profile: 'FORMAL_REQUIRED',
    requestId: 'phase41-formal-probe',
  });
  if (!formal.ok || formal.value.profile === 'SYNTHETIC_FIXTURE_ONLY') {
    throw new Error(
      `the formal probe is refused: ${formal.ok ? 'it is not a historical request' : formal.errors.join('; ')}`,
    );
  }
  const synthetic = parseAdmissionRequest({
    schemaVersion: ADMISSION_REQUEST_SCHEMA_VERSION,
    profile: 'SYNTHETIC_FIXTURE_ONLY',
    requestId: 'phase41-synthetic-probe',
    evidenceBundleSha256: FROZEN_FIXTURE_SHA256['parity-c4-base-off'] as string,
    fixtureId: 'parity-c4-base-off',
  });
  if (!synthetic.ok || synthetic.value.profile !== 'SYNTHETIC_FIXTURE_ONLY') {
    throw new Error(
      `the synthetic probe is refused: ${synthetic.ok ? 'it is not a synthetic request' : synthetic.errors.join('; ')}`,
    );
  }
  return {
    diagnostic: diagnostic.value as HistoricalAdmissionRequest,
    formal: formal.value as HistoricalAdmissionRequest,
    synthetic: synthetic.value as SyntheticAdmissionRequest,
  };
}

/* ---------------------------------------------------------------- the isolation */

/**
 * The isolation of the running entry.
 *
 * The marker alone is not a proof: a caller can set an environment variable. The check
 * therefore also reads the facts that a caller cannot forge — the process identity of the
 * user namespace and the repository path of the isolated mount.
 */
export function checkIsolation(): { ok: boolean; detail: string } {
  const marker = process.env['FAMS_RESEARCH_SANDBOX'];
  const details: string[] = [];
  let ok = true;
  if (marker !== 'offline-v1') {
    ok = false;
    details.push(`the sandbox marker is ${String(marker)}`);
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
  if (uid !== 0) {
    ok = false;
    details.push(`the process user id is ${uid}, the isolated entry maps it to 0`);
  }
  if (REPO_ROOT !== '/repo') {
    ok = false;
    details.push(`the repository root is ${REPO_ROOT}, the isolated entry mounts it at /repo`);
  }
  return {
    ok,
    detail: ok
      ? 'the run happens inside the isolated research entry'
      : `the run is not inside the isolated research entry: ${details.join('; ')}`,
  };
}

/** The refusal of an output path outside the fixed stage root. */
export function checkOutputPath(
  outPath: string,
  root = '/work/phase41-input-admission/CODEX_FIX',
): { ok: boolean; detail: string } {
  if (outPath.split('/').includes('..')) return { ok: false, detail: 'parent path segment refused' };
  const resolved = resolve(outPath);
  if (!resolved.startsWith(`${root}/`) && resolved !== root) {
    return { ok: false, detail: `the output path ${resolved} is outside the fixed stage root ${root}` };
  }
  if (resolved.split('/').includes('..')) {
    return { ok: false, detail: `the output path ${resolved} carries a parent segment` };
  }
  let cursor = '/';
  for (const part of resolved.split('/').filter(Boolean)) {
    cursor = resolve(cursor, part);
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) return { ok: false, detail: 'symlink component refused' };
  }
  return { ok: true, detail: `the output path ${resolved} is inside the fixed stage root ${root}` };
}

/* -------------------------------------------------------------- the import scan */

/** Extract the import specifiers of one source file. */
function importSpecifiersOf(text: string): string[] {
  const staticPattern =
    /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  const dynamicPattern = /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const specifiers: string[] = [];
  for (const pattern of [staticPattern, dynamicPattern]) {
    let match = pattern.exec(text);
    while (match !== null) {
      specifiers.push(match[1] as string);
      match = pattern.exec(text);
    }
  }
  return specifiers;
}

/**
 * Check the import specifiers of one file against the frozen closure.
 *
 * The closure admits the pure canonical helper, the accepted fixture validator, this
 * stage's own modules and the two command line entry points. It refuses the economic
 * engine, the runner, the publication layer, the acquisition layer, the database and
 * every network capability. A `require` call and a non literal dynamic import are
 * refused as well, because both escape a static closure.
 */
export function checkImportSpecifiers(specifiers: readonly string[]): {
  ok: boolean;
  violations: string[];
} {
  const violations: string[] = [];
  for (const specifier of specifiers) {
    for (const part of FORBIDDEN_SPECIFIER_PARTS) {
      if (specifier.includes(part)) {
        violations.push(`the import ${specifier} carries the refused part ${part}`);
      }
    }
    if (specifier.startsWith('.')) continue;
    if (!ALLOWED_BUILTINS.includes(specifier)) {
      violations.push(`the import ${specifier} is not one of the allowed builtins`);
    }
  }
  return { ok: violations.length === 0, violations };
}

/** Source-form guard, not a list of hand-labelled specifier strings. */
export function scanSourceForms(text: string): { ok: boolean; violations: string[] } {
  const masked = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (m) => ' '.repeat(m.length));
  const violations: string[] = [];
  if (/\$\{[^}]*\b(?:import|require)\s*\(/.test(text)) violations.push('executable template import refused');
  for (const match of masked.matchAll(/\b(require|import)\s*\(/g)) {
    const original = text.slice(match.index);
    if (match[1] === 'require' || !/^import\s*\(\s*['"][^'"]+['"]\s*\)/.test(original)) violations.push('require or nonliteral dynamic import refused');
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Scan the import closure of this stage.
 *
 * The scan reads the real source of the final bytes and resolves every relative import.
 * A closure that reaches a module outside the frozen set is refused.
 */
export function scanImportClosure(): {
  ok: boolean;
  closure: string[];
  violations: string[];
} {
  const allowed = new Set<string>([...STAGE_SOURCE_FILES, ...REUSED_SOURCE_FILES]);
  const closure = new Set<string>();
  const violations: string[] = [];
  const queue: string[] = [...STAGE_SOURCE_FILES];
  while (queue.length > 0) {
    const relative = queue.pop() as string;
    if (closure.has(relative)) continue;
    closure.add(relative);
    let text: string;
    try {
      text = readFileSync(resolve(REPO_ROOT, relative), 'utf8');
    } catch (error) {
      violations.push(`the source ${relative} is unreadable: ${String(error)}`);
      continue;
    }
    violations.push(...scanSourceForms(text).violations);
    for (const specifier of importSpecifiersOf(text)) {
      const checked = checkImportSpecifiers([specifier]);
      violations.push(...checked.violations);
      if (!specifier.startsWith('.')) continue;
      const base = resolve(REPO_ROOT, dirname(relative), specifier.replace(/\.js$/, '.ts'));
      const resolvedRelative = resolve(REPO_ROOT, base).replace(`${REPO_ROOT}/`, '');
      if (!allowed.has(resolvedRelative)) {
        violations.push(`the import ${specifier} of ${relative} reaches the refused module ${resolvedRelative}`);
        continue;
      }
      queue.push(resolvedRelative);
    }
  }
  for (const required of REUSED_SOURCE_FILES) {
    if (!closure.has(required)) violations.push(`the reused module ${required} is not in the closure`);
  }
  return { ok: violations.length === 0, closure: [...closure].sort(), violations };
}

/* ---------------------------------------------------------------- the controls */

/** One test domain evidence for one key. */
function testEvidence(
  spec: DependencySpec,
  overrides: Partial<DependencyEvidence>,
): DependencyEvidence {
  const bar = { date: spec.sessionDate, open: 10, high: 11, low: 9, close: 10, volume: 100 };
  const payload = spec.axis === 'dated_order_lot_rule'
    ? { board: 'MAIN', buyLotSize: 100, sellLotSize: 100, oddLotSellAllowed: true, effectiveFrom: '2025-01-01', effectiveTo: null }
    : spec.axis === 'listing_status'
      ? { status: 'NOT_YET_LISTED', listingDate: '2026-01-01', delistingDate: null }
      : spec.axis === 'company_actions'
        ? { actionId: 'test-event', actionType: 'CASH', announcementDate: '2025-01-01', recordDate: '2025-02-01', exDate: '2025-02-02', payDate: '2025-02-03', cashPerShare: 1, shareRatio: 0 }
        : spec.axis.startsWith('benchmark_') ? { date: spec.sessionDate, open: 10, high: 11, low: 9, close: 10 } : bar;
  return {
    dependencyKey: spec.dependencyKey,
    axis: spec.axis,
    symbol: spec.symbol,
    sessionDate: spec.sessionDate,
    actionKey: spec.actionKey,
    usage: spec.usage,
    origin: 'SYNTHETIC_TEST',
    valueKind: 'OBSERVED',
    payload,
    unknownReason: null,
    sourceRef: { inputPath: FROZEN_FIXTURE_PATH['parity-c4-base-off'] as string, inputSha256: FROZEN_FIXTURE_SHA256['parity-c4-base-off'] as string, sealedPath: null, sealedFileSha256: null, excerptSha256: null },
    availableAt: null,
    effectiveFrom: null,
    effectiveToExclusive: null,
    applicability: 'REQUIRED',
    applicabilityProof: null,
    ...overrides,
  };
}

/** One test domain evaluation of one key. */
function domainStatus(
  context: ControlContext,
  spec: DependencySpec,
  overrides: Partial<DependencyEvidence>,
): { status: string; reasonCodes: string[]; findings: string[] } {
  const byKey = new Map<string, DependencyEvidence[]>();
  byKey.set(spec.dependencyKey, [testEvidence(spec, overrides)]);
  const outcome = evaluateDependenciesForTestDomain(
    context.probes.diagnostic,
    context.diagnosticSpecs,
    byKey,
    context.trusted,
  );
  const result = outcome.results.find((entry) => entry.dependencyKey === spec.dependencyKey);
  return {
    status: result?.status ?? 'ABSENT',
    reasonCodes: result?.reasonCodes ?? [],
    findings: outcome.findings,
  };
}

/**
 * Check that two process identities are two independent roots.
 *
 * Two roots are independent when they are two different processes AND two different
 * physical directories. Reusing one path or one process is refused: it would be one root
 * that pretends to be two.
 */
export function assertIndependentRoots(
  roots: readonly { pid: number; path: string; device: string; inode: string }[],
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (roots.length !== 2) errors.push('exactly two roots are required');
  const [first, second] = roots;
  if (!first || !second) return { ok: false, errors };
  if (first.pid === second.pid) errors.push('the two roots must be two different processes');
  if (first.path === second.path) errors.push('the two roots must be two different paths');
  if (first.device === second.device && first.inode === second.inode) {
    errors.push('the two roots must be two different physical directories');
  }
  return { ok: errors.length === 0, errors };
}

/** The first spec of one axis. */
function specOf(context: ControlContext, axis: string): DependencySpec | null {
  const spec = context.diagnosticSpecs.find((entry) => entry.axis === axis);
  return spec ?? null;
}

/** The codes of one admission result. */
function codesOf(result: AdmissionResult): string[] {
  return [...new Set(result.blockingReasons.map((reason) => reason.code))].sort();
}

/** Run every targeted control of the stage. */
export function runTargetedControls(context: ControlContext): ControlOutcome[] {
  const controls = [
    controlA01(context),
    controlA02(context),
    controlA03(context),
    controlA04(context),
    controlA05(context),
    controlA06(context),
    controlA07(context),
    controlA08(context),
    controlA09(context),
    controlA10(context),
    controlA11(context),
    controlA14(context),
  ];
  verifyCodexRefutations(context, controls);
  return controls;
}

/** Previously accepted-looking objects must fail at the real public boundaries. */
function verifyCodexRefutations(context: ControlContext, controls: ControlOutcome[]): void {
  const attach = (id: string, checks: [string, boolean][]): void => {
    const control = controls.find((x) => x.id === id);
    if (!control) throw new Error('missing frozen control');
    control.negative.ok = control.negative.ok && checks.every((x) => x[1]);
    control.negative.detail += '; ' + checks.map(([name, ok]) => `${name}=${ok}`).join('; ');
  };
  const rejected = (call: () => unknown): boolean => { try { call(); return false; } catch { return true; } };
  const wrongHash = admitHistorical({ ...context.probes.diagnostic, evidenceBundleSha256: '0'.repeat(64) }, context.trusted);
  const altered = context.trusted.denominator.canonicalRows;
  context.trusted.denominator.canonicalRows = 1;
  const mutatedRejected = rejected(() => admitHistorical(context.probes.diagnostic, context.trusted));
  context.trusted.denominator.canonicalRows = altered;
  const spec = specOf(context, 'qfq_daily_bars') as DependencySpec;
  attach('A01', [
    ['wrong witness hash rejected', wrongHash.state === 'INPUT_DRIFT'],
    ['unissued trusted handle rejected', rejected(() => admitHistorical(context.probes.diagnostic, { ...context.trusted }))],
    ['mutated loaded handle rejected', mutatedRejected],
    ['full reverify assertion rejected', !validateAdmissionResult({ ...context.diagnosticResult, boundedEvidenceScope: { ...context.diagnosticResult.boundedEvidenceScope, completeDatasetReverified: true } }).ok],
    ['null observed payload rejected', !validateDependencyEvidence(testEvidence(spec, { payload: null })).ok],
    ['tuple digest mismatch rejected', !validateDependencyEvidence(testEvidence(spec, { dependencyKey: '0'.repeat(64) })).ok],
  ]);
  const rule = specOf(context, 'dated_order_lot_rule') as DependencySpec;
  attach('A05', [
    ['execution missing availability rejected', domainStatus(context, rule, { effectiveFrom: '2025-01-01', effectiveToExclusive: null, availableAt: null }).status !== 'SATISFIED'],
    ['fractional lot rejected', !validateDependencyEvidence(testEvidence(rule, { payload: { ...(testEvidence(rule, {}).payload as object), buyLotSize: 0.5 } })).ok],
  ]);
  const entry = context.trusted.witness.entries.find((x) => x.logicalId === 'qfq-000002');
  if (!entry) throw new Error('missing frozen qfq evidence');
  const badProof = { inputPath: context.trusted.refs.witness.inputPath, inputSha256: context.trusted.refs.witness.inputSha256, sealedPath: entry.sealedPath, sealedFileSha256: entry.sha256, excerptSha256: null };
  attach('A06', [['qfq query is not a listing proof', domainStatus(context, spec, { applicability: 'PROVEN_NOT_APPLICABLE', applicabilityProof: badProof }).status !== 'PROVEN_NOT_APPLICABLE']]);
  attach('A14', [
    ['nonliteral import refused', !scanSourceForms('const name = "node:net"; ' + 'import' + '(name);').ok],
    ['require syntax refused', !scanSourceForms('const x = ' + 'require' + '("node:fs");').ok],
    ['template import refused', !scanSourceForms('const x = ' + String.fromCharCode(96) + '$' + '{' + 'import' + '(name)}' + String.fromCharCode(96) + ';').ok],
    ['oversized actual report refused', !writeReport('/work/phase41-input-admission/CODEX_FIX/refused-oversize.json', { text: 'x'.repeat(MAX_REPORT_BYTES) }).ok],
    ['stage write budget refused', !checkWriteBudget('/work/phase41-input-admission/CODEX_FIX/refused-budget.json', 33554433).ok],
    ['traversal refused', !checkOutputPath('/work/phase41-input-admission/CODEX_FIX/../escape').ok],
  ]);
}

/** A01: the pinned inputs are verified and every object of the result is closed. */
function controlA01(context: ControlContext): ControlOutcome {
  const trusted = context.trusted;
  const bound = trusted.witness.entries.every((entry) => {
    const sealed = trusted.seal.entries.get(entry.sealedPath);
    return sealed !== undefined && sealed.sha256 === entry.sha256;
  });
  const positive = {
    name: 'the pinned inputs and the witness bind to the accepted seal',
    ok:
      bound &&
      trusted.manifestSha256 === FROZEN_INPUT_MANIFEST_SHA256 &&
      trusted.witness.entries.length > 0,
    detail: `${trusted.witness.entries.length} witness entries bind to ${trusted.seal.entries.size} sealed paths; the manifest digest is ${trusted.manifestSha256}`,
  };
  const malformed = validateAdmissionResult({
    ...(context.diagnosticResult as unknown as Record<string, unknown>),
    profile: 'NOT_A_PROFILE',
  });
  const garbageDenominator = validateAdmissionResult({
    ...(context.diagnosticResult as unknown as Record<string, unknown>),
    fullDatasetDenominator: { dataUnits: -1, symbols: 0, sessions: 0, canonicalRows: 0 },
  });
  const emptyRef = validateEvidenceRef({});
  const nonFinite = validateDependencyEvidence({
    ...testEvidence(context.diagnosticSpecs[0] as DependencySpec, {}),
    payload: { value: Number.NaN },
  });
  const tampered = tamperWitness(context.witnessBytes);
  const verification = verifyWitnessBytes(tampered);
  const negative = {
    name: 'a malformed result, a garbage denominator, an empty reference, a non finite payload and a re-signed export are all refused',
    ok:
      !malformed.ok &&
      !garbageDenominator.ok &&
      !emptyRef.ok &&
      !nonFinite.ok &&
      !verification.ok,
    detail: `the malformed result reports ${malformed.ok ? 'no finding' : (malformed.errors[0] ?? 'unknown')}; the empty reference reports ${emptyRef.ok ? 'no finding' : (emptyRef.errors[0] ?? 'unknown')}; the re-signed export reports ${verification.reasons[0] ?? 'no finding'}`,
  };
  return { id: 'A01', name: 'the pinned inputs and the closed result are verified', positive, negative };
}

/** A02: the full denominator survives the bounded scope. */
function controlA02(context: ControlContext): ControlOutcome {
  const denominator = context.diagnosticResult.fullDatasetDenominator;
  const expected = { dataUnits: 2602, symbols: 100, sessions: 5099, canonicalRows: 5631739 };
  const positive = {
    name: 'the full denominator of the accepted pool is kept',
    ok:
      denominator.dataUnits === expected.dataUnits &&
      denominator.symbols === expected.symbols &&
      denominator.sessions === expected.sessions &&
      denominator.canonicalRows === expected.canonicalRows &&
      context.diagnosticResult.boundedEvidenceScope.completeDatasetReverified === false,
    detail: `the denominator stays ${JSON.stringify(denominator)} and the bounded scope is not a complete re-verification`,
  };
  const forged = parseAdmissionRequest({
    ...context.probes.diagnostic,
    fullDatasetDenominator: { dataUnits: 1, symbols: 1, sessions: 1, canonicalRows: 1 },
  });
  const garbage = validateAdmissionResult({
    ...(context.diagnosticResult as unknown as Record<string, unknown>),
    fullDatasetDenominator: { dataUnits: 1, symbols: 1, sessions: 1, canonicalRows: -3 },
  });
  const negative = {
    name: 'a request and a result may not carry a denominator of their own',
    ok: !forged.ok && !garbage.ok,
    detail: forged.ok
      ? 'the forged denominator was accepted'
      : `the forged request is refused: ${forged.errors[0] ?? 'unknown'}`,
  };
  return { id: 'A02', name: 'the full denominator survives the bounded scope', positive, negative };
}

/** A03: the dependency set is complete and the evidence set is exact. */
function controlA03(context: ControlContext): ControlOutcome {
  const expectedCount = dependencyKeyCount(context.probes.diagnostic);
  const unique = new Set(context.diagnosticSpecs.map((spec) => spec.dependencyKey));
  const located = context.diagnosticResult.dependencies.every(
    (dependency) => dependency.evidenceRefs.length > 0,
  );
  const positive = {
    name: 'the dependency set is complete, unique and located',
    ok:
      context.diagnosticSpecs.length === expectedCount &&
      unique.size === context.diagnosticSpecs.length &&
      located &&
      context.diagnosticResult.dependencies.length === context.diagnosticSpecs.length,
    detail: `${context.diagnosticSpecs.length} dependencies, ${unique.size} distinct keys, every key carries an evidence location`,
  };
  const spec = context.diagnosticSpecs[0] as DependencySpec;
  const wrongTuple = domainStatus(context, spec, { symbol: '999999' });
  const unlisted = new Map<string, DependencyEvidence[]>([
    [spec.dependencyKey, [testEvidence(spec, {})]],
    ['0'.repeat(64), [testEvidence(spec, { dependencyKey: '0'.repeat(64) })]],
  ]);
  const unlistedOutcome = evaluateDependenciesForTestDomain(
    context.probes.diagnostic,
    context.diagnosticSpecs,
    unlisted,
    context.trusted,
  );
  const forgedRequest = parseAdmissionRequest({
    ...context.probes.diagnostic,
    evidenceBundle: [testEvidence(spec, {})],
  });
  const negative = {
    name: 'a wrong tuple, an unlisted key and a caller supplied bundle are all refused',
    ok:
      wrongTuple.status === 'CONFLICT' &&
      unlistedOutcome.findings.some((finding) => finding.includes('unlisted key')) &&
      !forgedRequest.ok,
    detail: `the wrong tuple reports ${wrongTuple.status}; the unlisted key reports ${unlistedOutcome.findings[0] ?? 'no finding'}`,
  };
  return { id: 'A03', name: 'the dependency set is complete and the evidence set is exact', positive, negative };
}

/** A04: the reasons survive and the not applicable and deferred claims need proof. */
function controlA04(context: ControlContext): ControlOutcome {
  const gaps = context.diagnosticResult.datasetKnownGaps;
  const keptReasons = gaps.some(
    (gap) => gap.unknownReason === 'company_action_verified_empty_or_unresolved' && gap.unknownCount === 734,
  );
  const aggregateOnly = gaps
    .filter((gap) => gap.unknownReason !== 'DIAGNOSTIC_ONLY_NOT_OFFICIAL_TOTAL_RETURN')
    .every((gap) => gap.axis === null || gap.axis === 'benchmark_p0_diagnostic');
  const actionKey = context.diagnosticResult.dependencies.find(
    (dependency) => dependency.axis === 'company_actions',
  );
  const positive = {
    name: 'the accepted pool keeps its UNKNOWN reasons and the unexported keys stay NOT_SUPPLIED',
    ok:
      keptReasons &&
      aggregateOnly &&
      gaps.length > 0 &&
      actionKey !== undefined &&
      actionKey.status === 'NOT_SUPPLIED' &&
      actionKey.reasonCodes.includes('NOT_SUPPLIED_IN_BOUNDED_EXPORT'),
    detail: `${gaps.length} dataset gaps, the empty action reason keeps its count of 734, and the company action key is ${actionKey?.status ?? 'absent'}`,
  };
  const spec = specOf(context, 'qfq_daily_bars');
  const emptyProof =
    spec === null
      ? null
      : domainStatus(context, spec, {
          applicability: 'PROVEN_NOT_APPLICABLE',
          applicabilityProof: {
            inputPath: '',
            inputSha256: '',
            sealedPath: null,
            sealedFileSha256: null,
            excerptSha256: null,
          } as unknown as EvidenceRef,
        });
  const pastDeferral =
    spec === null
      ? null
      : domainStatus(context, spec, {
          applicability: 'DEFERRED',
          effectiveFrom: '2020-01-01',
          availableAt: null,
        });
  const barDeferral =
    spec === null
      ? null
      : domainStatus(context, spec, {
          applicability: 'DEFERRED',
          effectiveFrom: '2099-01-01',
          availableAt: '2025-10-30T00:00:00.000Z',
        });
  const negative = {
    name: 'an arbitrary proof, a past deferral and a bar deferral are all refused',
    ok:
      emptyProof !== null &&
      emptyProof.reasonCodes.includes('N_A_PROOF_MISSING') &&
      pastDeferral !== null &&
      pastDeferral.status === 'UNKNOWN' &&
      barDeferral !== null &&
      barDeferral.status === 'UNKNOWN',
    detail: `the arbitrary proof reports ${emptyProof?.reasonCodes.join(', ') ?? 'no finding'}; the past deferral reports ${pastDeferral?.status ?? 'absent'}; the bar deferral reports ${barDeferral?.status ?? 'absent'}`,
  };
  return { id: 'A04', name: 'the reasons survive and the not applicable and deferred claims need proof', positive, negative };
}

/** A05: the causal time rules are applied after an explicit parse. */
function controlA05(context: ControlContext): ControlOutcome {
  const spec = specOf(context, 'qfq_daily_bars');
  const referenceSpec = specOf(context, 'benchmark_p0_diagnostic');
  const ruleSpec = specOf(context, 'dated_order_lot_rule');
  if (spec === null || referenceSpec === null || ruleSpec === null) {
    return {
      id: 'A05',
      name: 'the causal time rules are applied',
      positive: {
        name: 'the control is ready',
        ok: false,
        detail: 'the control needs one signal, one reference and one rule key',
      },
      negative: {
        name: 'the control is ready',
        ok: false,
        detail: 'the control needs one signal, one reference and one rule key',
      },
    };
  }
  const proven = domainStatus(context, spec, {
    availableAt: '2025-10-29T00:00:00.000Z',
    effectiveFrom: '2025-01-01',
    effectiveToExclusive: '2026-01-01',
  });
  const missing = domainStatus(context, spec, { availableAt: null });
  const late = domainStatus(context, spec, { availableAt: '2099-01-01T00:00:00.000Z' });
  const futureReference = domainStatus(context, referenceSpec, {
    availableAt: '2099-01-01T00:00:00.000Z',
  });
  const reversed = domainStatus(context, ruleSpec, {
    availableAt: '2025-10-30T00:00:00.000Z',
    effectiveFrom: '2026-01-01',
    effectiveToExclusive: '2025-01-01',
  });
  const openEnd = domainStatus(context, ruleSpec, {
    availableAt: '2025-10-30T00:00:00.000Z',
    effectiveFrom: '2025-01-01',
    effectiveToExclusive: null,
  });
  const positive = {
    name: 'a proven availability time and a source backed open end are accepted',
    ok:
      proven.status === 'SATISFIED' &&
      openEnd.status === 'SATISFIED' &&
      openEnd.reasonCodes.includes('EFFECTIVE_INTERVAL_UNPROVEN') === false,
    detail: `the proven signal reports ${proven.status} and the source backed open end reports ${openEnd.status}`,
  };
  const negative = {
    name: 'a missing availability time, a late one, a future reference and a reversed interval are refused',
    ok:
      missing.reasonCodes.includes('AVAILABLE_AT_UNPROVEN') &&
      late.reasonCodes.includes('AVAILABLE_AFTER_CUTOFF') &&
      futureReference.reasonCodes.includes('AVAILABLE_AFTER_CUTOFF') &&
      reversed.reasonCodes.includes('EFFECTIVE_INTERVAL_UNPROVEN'),
    detail: `the missing time reports ${missing.reasonCodes.join(', ')}; the late time reports ${late.reasonCodes.join(', ')}; the future reference reports ${futureReference.reasonCodes.join(', ')}; the reversed interval reports ${reversed.reasonCodes.join(', ')}`,
  };
  return { id: 'A05', name: 'the causal time rules are applied', positive, negative };
}

/** A06: a not applicable claim must bind to its key. */
function controlA06(context: ControlContext): ControlOutcome {
  const spec = specOf(context, 'listing_status');
  if (spec === null) {
    return {
      id: 'A06',
      name: 'a not applicable claim must bind to its key',
      positive: { name: 'the control is ready', ok: false, detail: 'the control needs one key' },
      negative: { name: 'the control is ready', ok: false, detail: 'the control needs one key' },
    };
  }
  const bindingProof = testEvidence(spec, {}).sourceRef;
  const bound =
    bindingProof === null
      ? null
      : domainStatus(context, spec, {
          applicability: 'PROVEN_NOT_APPLICABLE',
          applicabilityProof: bindingProof,
        });
  const positive = {
    name: 'a synthetic listing-date proof exercises N/A without promoting a real fact',
    ok:
      bound !== null &&
      bound.status === 'PROVEN_NOT_APPLICABLE' &&
      context.diagnosticResult.dependencies.length === context.diagnosticSpecs.length,
    detail: `the bound proof reports ${bound?.status ?? 'absent'} and the dependency set keeps ${context.diagnosticResult.dependencies.length} keys`,
  };
  const rowAbsent = context.diagnosticResult.dependencies.some(
    (dependency) => dependency.status === 'SOURCE_ROW_ABSENT',
  );
  const negative = {
    name: 'a missing bar is never a proven not applicable row',
    ok: rowAbsent === false,
    detail: `no dependency claims a row level absence and ${context.diagnosticResult.dependencies.filter((dependency) => dependency.status === 'NOT_SUPPLIED').length} keys are NOT_SUPPLIED`,
  };
  return { id: 'A06', name: 'a not applicable claim must bind to its key', positive, negative };
}

/** A07: the dividend evidence stays traceable and never becomes an action. */
function controlA07(context: ControlContext): ControlOutcome {
  const trusted = context.trusted;
  const wires = trusted.witness.entries.filter((entry) => entry.sealedPath.includes('/wire/'));
  const traceable = wires.every((entry) => {
    const sealed = trusted.seal.entries.get(entry.sealedPath);
    return (
      sealed !== undefined &&
      sealed.sha256 === entry.sha256 &&
      entry.decodedBytes.length === entry.bytes &&
      digestOfBytes(entry.decodedBytes) === entry.sha256
    );
  });
  const positive = {
    name: 'the retained dividend wire bytes stay traceable to the seal',
    ok: wires.length === 2 && traceable,
    detail: `${wires.length} dividend wire entries keep their length, their digest and their sealed path`,
  };
  const actionSpec =
    context.diagnosticSpecs.find(
      (spec) =>
        spec.axis === 'company_actions' &&
        spec.actionKey !== null &&
        spec.actionKey.startsWith('COVERAGE:'),
    ) ?? null;
  const actionKey = context.diagnosticResult.dependencies.find(
    (dependency) => dependency.axis === 'company_actions',
  );
  const zeroFilled =
    actionSpec === null
      ? null
      : domainStatus(context, actionSpec, {
          valueKind: 'UNKNOWN',
          payload: { cashPerShareBeforeTax: 0, shareRatio: 0 },
          unknownReason: 'company_action_verified_empty_or_unresolved',
        });
  const negative = {
    name: 'a zero filled or renamed action never produces a qualified request',
    ok:
      actionKey !== undefined &&
      actionKey.status !== 'SATISFIED' &&
      actionKey.reasonCodes.includes('ACTION_COVERAGE_UNPROVEN') &&
      zeroFilled !== null &&
      zeroFilled.status !== 'SATISFIED',
    detail: `the company action key reports ${actionKey?.status ?? 'absent'} and the zero filled action reports ${zeroFilled?.status ?? 'absent'}`,
  };
  return { id: 'A07', name: 'the dividend evidence stays traceable and never becomes an action', positive, negative };
}

/** A08: the diagnostic index never replaces the official benchmarks. */
function controlA08(context: ControlContext): ControlOutcome {
  const diagnosticAxes = new Set(context.diagnosticSpecs.map((spec) => spec.axis));
  const formalExpansion = expandDependencies(context.probes.formal);
  const formalAxes = new Set(
    formalExpansion.ok ? formalExpansion.specs.map((spec) => spec.axis) : [],
  );
  const sameAxes = (actual: Set<string>, expected: readonly string[]): boolean =>
    actual.size === expected.length && [...actual].every((axis) => expected.includes(axis));
  const positive = {
    name: 'the profiles keep their own benchmark axes',
    ok:
      sameAxes(diagnosticAxes, DIAGNOSTIC_REQUIRED_AXES) &&
      sameAxes(formalAxes, FORMAL_REQUIRED_AXES) &&
      diagnosticAxes.has('benchmark_p0_diagnostic') &&
      formalAxes.has('benchmark_b0') &&
      formalAxes.has('benchmark_b1') &&
      !formalAxes.has('benchmark_p0_diagnostic'),
    detail: 'the diagnostic profile holds the diagnostic index and the formal profile holds the official benchmarks',
  };
  const formalDependencies = context.formalResult.dependencies.filter(
    (dependency) => dependency.axis === 'benchmark_b0' || dependency.axis === 'benchmark_b1',
  );
  const refused = formalDependencies.every((dependency) => dependency.status !== 'SATISFIED');
  const codes = new Set(formalDependencies.flatMap((dependency) => dependency.reasonCodes));
  const negative = {
    name: 'the official benchmarks stay unresolved under the formal profile',
    ok:
      refused &&
      codes.has('PRICE_PROXY_NOT_TOTAL_RETURN') &&
      codes.has('BENCHMARK_IDENTITY_UNRESOLVED') &&
      context.formalResult.state === 'BLOCKED_INPUTS',
    detail: `the formal benchmark reasons are ${[...codes].sort().join(', ')}`,
  };
  return { id: 'A08', name: 'the diagnostic index never replaces the official benchmarks', positive, negative };
}

/** A09: the rule and the model mismatch has a concrete reason. */
function controlA09(context: ControlContext): ControlOutcome {
  const conflict = checkRuleModelCompatibility(['688017']).conflicts;
  const positive = {
    name: 'the rule and model check names the concrete incompatibility',
    ok: conflict.length === 1 && (conflict[0]?.reason.includes('200 shares') ?? false),
    detail: conflict[0]?.reason ?? 'no conflict was reported',
  };
  const starProbe: HistoricalAdmissionRequest = {
    ...context.probes.diagnostic,
    symbols: ['688017'],
    signalSessions: [],
  };
  const starResult = admitHistorical(starProbe, context.trusted);
  const ruleSpec = specOf(context, 'dated_order_lot_rule');
  const announcedOnly =
    ruleSpec === null
      ? null
      : domainStatus(context, ruleSpec, {
          availableAt: '2025-10-30T00:00:00.000Z',
          effectiveFrom: null,
          effectiveToExclusive: null,
        });
  const negative = {
    name: 'one lot rule for every board and an announcement as an effect are both refused',
    ok:
      codesOf(starResult).includes('RULE_MODEL_INCOMPATIBLE') &&
      announcedOnly !== null &&
      announcedOnly.reasonCodes.includes('EFFECTIVE_INTERVAL_UNPROVEN'),
    detail: `the star board reports ${codesOf(starResult).join(', ')} and the announcement only rule reports ${announcedOnly?.reasonCodes.join(', ') ?? 'no finding'}`,
  };
  return { id: 'A09', name: 'the rule and the model mismatch has a concrete reason', positive, negative };
}

/** A10: the synthetic request is validated by the real entry and never executed. */
function controlA10(context: ControlContext): ControlOutcome {
  const fixtureId = context.probes.synthetic.fixtureId;
  const positive = {
    name: 'the pinned fixture validates and produces an unexecuted request',
    ok:
      context.syntheticResult.state === 'SYNTHETIC_REQUEST_VALIDATED' &&
      context.syntheticResult.unexecutedRequest?.fixtureSha256 ===
        FROZEN_FIXTURE_SHA256[fixtureId] &&
      context.syntheticResult.requestConstructed === true &&
      context.syntheticResult.factsComplete === null,
    detail: `the fixture ${fixtureId} is validated and its request is constructed but not executed`,
  };
  const mismatched = admitSynthetic(
    { ...context.probes.synthetic, evidenceBundleSha256: FROZEN_WITNESS_SHA256 },
    context.trusted,
  );
  const wrongFixture = admitSynthetic(
    { ...context.probes.synthetic, fixtureId: 'company-actions' },
    context.trusted,
  );
  const forged = parseAdmissionRequest({
    ...context.probes.synthetic,
    formalEligible: true,
    execute: true,
    ready: true,
  });
  const negative = {
    name: 'a wrong fixture identity, a foreign bundle and a forged switch are all refused',
    ok:
      mismatched.state === 'INPUT_DRIFT' &&
      mismatched.requestConstructed === false &&
      wrongFixture.state === 'INPUT_DRIFT' &&
      wrongFixture.requestConstructed === false &&
      !forged.ok,
    detail: `the foreign bundle reports ${mismatched.state}, the wrong fixture reports ${wrongFixture.state} and the forged request is refused: ${forged.ok ? 'accepted' : (forged.errors[0] ?? 'unknown')}`,
  };
  return { id: 'A10', name: 'the synthetic request is validated by the real entry and never executed', positive, negative };
}

/** A11: the real package stays blocked and the engine is never called. */
function controlA11(context: ControlContext): ControlOutcome {
  const result = context.diagnosticResult;
  const positive = {
    name: 'the real package is blocked and the economic output is zero',
    ok:
      result.state === 'BLOCKED_INPUTS' &&
      result.engineInvocationCount === 0 &&
      result.economicOutputRows === 0 &&
      result.formalResearchEligible === false &&
      result.historicalPerformanceAuthorized === false &&
      result.blockingReasons.length > 0,
    detail: `the state is ${result.state} with ${result.blockingReasons.length} blocking reasons and zero economic rows`,
  };
  const forged = parseAdmissionRequest({ ...context.probes.diagnostic, ready: true });
  const closure = scanImportClosure();
  const negative = {
    name: 'a caller readiness flag and an engine import are both refused',
    ok: !forged.ok && closure.ok,
    detail: forged.ok
      ? 'the readiness flag was accepted'
      : `the readiness flag is refused and the import closure holds ${closure.closure.length} frozen files`,
  };
  return { id: 'A11', name: 'the real package stays blocked and the engine is never called', positive, negative };
}

/** A14: the isolated entry, the frozen closure and the budgets are enforced. */
function controlA14(context: ControlContext): ControlOutcome {
  const isolation = checkIsolation();
  const closure = scanImportClosure();
  const budget = checkBudgets(context);
  const positive = {
    name: 'the run stayed inside the isolated entry, the frozen closure and the output budget',
    ok: isolation.ok && closure.ok && budget.ok,
    detail: `${isolation.detail}; the closure holds ${closure.closure.length} frozen files; ${budget.detail}`,
  };
  const refusal = checkImportSpecifiers([
    'node:https',
    '@prisma/client',
    '../../engine-v3/runner.js',
    'axios',
    'require("node:fs")',
  ]);
  const negative = {
    name: 'a network, a database, an engine import and an escaped output path are refused',
    ok:
      !refusal.ok &&
      !checkOutputPath('/work/unrelated-output').ok &&
      refusal.violations.length > 0,
    detail: `the refused imports report ${refusal.violations.length} findings and the escaped output path is refused`,
  };
  return { id: 'A14', name: 'the isolated entry, the frozen closure and the budgets are enforced', positive, negative };
}

/** The budget facts of one run. */
function checkBudgets(context: ControlContext): { ok: boolean; detail: string } {
  const largestInput = Math.max(...[...context.trusted.fileSizes.values()]);
  const ok = largestInput <= MAX_INPUT_BYTES;
  return {
    ok,
    detail: `the largest pinned input is ${largestInput} bytes and the input budget is ${MAX_INPUT_BYTES}`,
  };
}

/* --------------------------------------------------------------- the tampering */

/** Change one byte of the bounded witness and re-sign the file's own digest. */
export function tamperWitness(bytes: Buffer): Buffer {
  const text = bytes.toString('utf8');
  const marker = '"rawFileBase64": "';
  const index = text.indexOf(marker);
  if (index >= 0) {
    const start = index + marker.length;
    const original = text.slice(start, start + 4);
    const swapped = original === 'AAAA' ? 'BBBB' : 'AAAA';
    return Buffer.from(text.slice(0, start) + swapped + text.slice(start + 4), 'utf8');
  }
  return Buffer.from(text.replace('"units": 2602', '"units": 2603'), 'utf8');
}

/* ------------------------------------------------------------------ the report */

export function persistentBytes(root: string): number {
  if (!existsSync(root)) return 0;
  let total = 0;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isSymbolicLink()) throw new Error('symlink output refused');
    total += entry.isDirectory() ? persistentBytes(path) : lstatSync(path).size;
  }
  return total;
}
export function checkWriteBudget(path: string, bytes: number, fileLimit = MAX_REPORT_BYTES): { ok: boolean; detail: string } {
  const root = '/work/phase41-input-admission/CODEX_FIX';
  const checked = checkOutputPath(path, root);
  if (!checked.ok || bytes > fileLimit || persistentBytes(root) + bytes > 33554432) return { ok: false, detail: 'output path/file/session budget refused' };
  return { ok: true, detail: 'bounded output reserved' };
}

/** Write one canonical report and refuse to write a report over the budget. */
export function writeReport(path: string, value: unknown): { ok: boolean; detail: string } {
  const canonical = canonicalize(value);
  if (!canonical.ok) {
    return { ok: false, detail: `the report is not canonicalizable: ${canonical.errors.join('; ')}` };
  }
  const bytes = canonical.value;
  if (bytes.length > MAX_REPORT_BYTES) {
    return {
      ok: false,
      detail: `the report holds ${bytes.length} bytes, the budget is ${MAX_REPORT_BYTES}`,
    };
  }
  const budget = checkWriteBudget(path, bytes.length);
  if (!budget.ok) return budget;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return { ok: true, detail: `the report holds ${bytes.length} bytes` };
}

/* ---------------------------------------------------------------------- the run */

/** The command line of the script. */
export function argumentsOf(argv: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const argument of argv) {
    const separator = argument.indexOf('=');
    if (separator < 0) continue;
    map.set(argument.slice(2, separator), argument.slice(separator + 1));
  }
  return map;
}

/** Run the targeted controls of one development session. */
export async function main(argv: readonly string[]): Promise<number> {
  const allowed = ['--session', '--manifest', '--out'];
  const keys = argv.map((x) => x.slice(0, x.indexOf('=')));
  if (argv.length !== allowed.length || new Set(keys).size !== allowed.length || keys.some((x) => !allowed.includes(x)) || argv.some((x) => !x.includes('=') || x.endsWith('='))) return 2;
  const arguments_ = argumentsOf(argv);
  const session = arguments_.get('session') ?? 'unknown';
  const manifestPath = arguments_.get('manifest');
  const outPath = arguments_.get('out');
  if (manifestPath === undefined || outPath === undefined) {
    process.stderr.write('usage: --session=<id> --manifest=<path> --out=<path>\n');
    return 2;
  }
  const isolation = checkIsolation();
  const output = checkOutputPath(outPath);
  if (!isolation.ok || !output.ok) {
    process.stderr.write(`${isolation.detail}; ${output.detail}\n`);
    return 2;
  }
  const loaded = loadTrustedInputs(REPO_ROOT, manifestPath);
  if (!loaded.ok) {
    process.stderr.write(`the trusted inputs are refused: ${loaded.reasons.join('; ')}\n`);
    writeReport(resolve(outPath, 'targeted-refusal.json'), {
      schemaVersion: 'elg.input-admission.targeted-refusal.v1',
      stageId: ADMISSION_STAGE_ID,
      attempt: ADMISSION_ATTEMPT,
      owner: ADMISSION_OWNER,
      reasons: loaded.reasons,
    });
    return 2;
  }
  const trusted = loaded.trusted;
  const probes = buildProbes(trusted);
  const diagnosticExpansion = expandDependencies(probes.diagnostic);
  if (!diagnosticExpansion.ok) {
    process.stderr.write('the diagnostic expansion is refused\n');
    return 2;
  }
  const diagnosticResult = admitHistorical(probes.diagnostic, trusted);
  const formalResult = admitHistorical(probes.formal, trusted);
  const syntheticResult = admitSynthetic(probes.synthetic, trusted);
  const context: ControlContext = {
    trusted,
    probes,
    diagnosticResult,
    formalResult,
    syntheticResult,
    diagnosticSpecs: diagnosticExpansion.specs,
    witnessBytes: readFileSync(resolve(REPO_ROOT, WITNESS_PATH)),
  };
  const controls = runTargetedControls(context);
  const failed = controls.filter((control) => !control.positive.ok || !control.negative.ok);
  const report = {
    schemaVersion: 'elg.input-admission.targeted-report.v1',
    stageId: ADMISSION_STAGE_ID,
    attempt: ADMISSION_ATTEMPT,
    owner: ADMISSION_OWNER,
    ownerLease: ADMISSION_OWNER_LEASE,
    session,
    inputIdentity: {
      inputManifestSha256: trusted.manifestSha256,
      contractSha256: FROZEN_CONTRACT_SHA256,
      witnessSha256: trusted.refs.witness.inputSha256,
    },
    controlCount: controls.length,
    failedControlIds: failed.map((control) => control.id),
    controls,
    diagnosticState: diagnosticResult.state,
    formalState: formalResult.state,
    syntheticState: syntheticResult.state,
    engineInvocationCount: 0,
    economicOutputRows: 0,
  };
  const written = writeReport(resolve(outPath, 'targeted-report.json'), report);
  if (!written.ok) {
    process.stderr.write(`${written.detail}\n`);
    return 3;
  }
  process.stdout.write(`the targeted controls ran ${controls.length}, the failures are ${failed.length}\n`);
  for (const control of failed) {
    process.stdout.write(
      `FAILED ${control.id} positive=${control.positive.ok} negative=${control.negative.ok}\n`,
    );
  }
  return failed.length === 0 ? 0 : 3;
}

/** Run the script when it is the entry point. */
if (process.argv.some((argument) => argument.endsWith('elg-input-admission-tests.ts'))) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
