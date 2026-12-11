#!/usr/bin/env node
/**
 * ELG-PHASE41-INPUT-ADMISSION — the final gate.
 *
 * The gate runs once, inside the isolated research entry, and it publishes the ONE
 * engineering candidate of this attempt. It does:
 *
 *   1. the trusted input load and the input re-verification,
 *   2. the two independent root processes that produce the byte identical stable report,
 *   3. the complete A01..A14 acceptance matrix with a positive and a falsifying case,
 *   4. the rehearsal of the sealing, the concurrent creation race and the tamper cases,
 *   5. the exclusive publication of the candidate, its exact set hash list and its seal,
 *   6. the read back of the sealed candidate in a NEW process that only reads.
 *
 * Every required check runs BEFORE the publication. A failing check, a failing
 * verification, a failing read back or a failing write is a non zero exit: the gate never
 * prints a failure and exits zero, and it never publishes a candidate that it did not
 * verify.
 *
 * The exit codes are: 0 pass, 2 an input or an authority rejection, 3 a control failure.
 */

import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import {
  ADMISSION_ATTEMPT,
  ADMISSION_OWNER,
  ADMISSION_OWNER_LEASE,
  ADMISSION_STAGE_ID,
  AdmissionResult,
  FROZEN_CONTRACT_SHA256,
  FROZEN_INPUT_MANIFEST_SHA256,
  MAX_REPORT_BYTES,
  TrustedInputs,
  WITNESS_PATH,
  admitHistorical,
  admitSynthetic,
  canonicalize,
  digestOfBytes,
  expandDependencies,
  loadTrustedInputs,
  validateAdmissionResult,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/input-admission/index.js';

import {
  BACKEND_ROOT,
  ControlContext,
  ControlOutcome,
  MAX_FINAL_OUTPUT_BYTES,
  REPO_ROOT,
  REUSED_SOURCE_FILES,
  STAGE_SOURCE_FILES,
  argumentsOf,
  assertIndependentRoots,
  buildProbes,
  checkIsolation,
  checkOutputPath,
  runTargetedControls,
  scanImportClosure,
  writeReport,
  checkWriteBudget,
} from './elg-input-admission-tests.js';

/* --------------------------------------------------------------- the constants */

/** The schema version of the stable report of the two roots. */
const STABLE_REPORT_SCHEMA_VERSION = 'elg.input-admission.stable-report.v1';

/** The schema version of the candidate seal. */
const CANDIDATE_SEAL_SCHEMA_VERSION = 'elg.input-admission.candidate-seal.v1';

/** The fixed native root of this stage inside the isolated entry. */
const STAGE_ROOT = '/work/phase41-input-admission/CODEX_FIX';

/** The relative path of the unique candidate of this attempt. */
const CANDIDATE_RELATIVE = 'candidate';

/** The relative path of the sealing rehearsal of this attempt. */
const REHEARSAL_RELATIVE = 'rehearsal/candidate';

/** The required payload files of the candidate. */
const REQUIRED_CANDIDATE_FILES: readonly string[] = Object.freeze([
  'commands/commands.json',
  'inputs/typecheck-receipt.json',
  'logs/typecheck.log',
  'inputs/manifest-reference.json',
  'reports/acceptance-matrix.json',
  'reports/admission-result.json',
  'reports/formal-admission-result.json',
  'reports/process-evidence.json',
  'reports/synthetic-request.json',
  'sources/source-closure.json',
]);

/** The source closure of this attempt. */
interface SourceClosure {
  files: { path: string; bytes: number; sha256: string }[];
  closureSha256: string;
}

/** The identity that every seal binds. */
interface SealIdentity {
  stageId: string;
  attempt: string;
  owner: string;
  ownerLease: string;
  inputManifestSha256: string;
  contractSha256: string;
  sourceClosureSha256: string;
  commandDigest: string;
  payloadFileCount: number;
  payloadBytes: number;
}

/** The part of the identity that a reader re-derives from the trusted inputs and the source. */
interface ExpectedIdentity {
  stageId: string;
  attempt: string;
  owner: string;
  ownerLease: string;
  inputManifestSha256: string;
  contractSha256: string;
  sourceClosureSha256: string;
}

/* ------------------------------------------------------------------ the helpers */

/** The exact argument set of one mode. */
const MODE_ARGUMENTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  gate: ['--session', '--manifest', '--out'],
  root: ['--session', '--root', '--manifest', '--out'],
  readback: ['--session', '--candidate', '--manifest', '--out'],
  claim: ['--session', '--claim', '--out'],
});

/**
 * Parse the command line of one mode.
 *
 * The argument set is exact: an unknown argument, a repeated argument, an argument that
 * the mode does not define and an argument without its value are all refused.
 */
export function parseStrictArguments(
  argv: readonly string[],
  mode: string,
): { ok: boolean; values: Map<string, string>; errors: string[] } {
  const allowed = MODE_ARGUMENTS[mode];
  const errors: string[] = [];
  const values = new Map<string, string>();
  if (allowed === undefined) {
    return { ok: false, values, errors: [`the mode ${mode} is not one of the frozen modes`] };
  }
  for (const argument of argv) {
    const separator = argument.indexOf('=');
    if (separator < 0) {
      errors.push(`the argument ${argument} has no value`);
      continue;
    }
    const key = argument.slice(0, separator);
    const value = argument.slice(separator + 1);
    if (!allowed.includes(key)) {
      errors.push(`the argument ${key} is not allowed in the mode ${mode}`);
      continue;
    }
    if (values.has(key)) {
      errors.push(`the argument ${key} is repeated`);
      continue;
    }
    if (value.length === 0) {
      errors.push(`the argument ${key} has an empty value`);
      continue;
    }
    values.set(key, value);
  }
  for (const key of allowed) {
    if (!values.has(key)) errors.push(`the argument ${key} is required in the mode ${mode}`);
  }
  return { ok: errors.length === 0, values, errors };
}

/** The mode of one command line. */
export function modeOf(argv: readonly string[]): string {
  const values = argumentsOf(argv);
  if (values.has('candidate')) return 'readback';
  if (values.has('claim')) return 'claim';
  if (values.has('root')) return 'root';
  return 'gate';
}

/** The digest of one file. */
function digestOfFile(path: string): string {
  return digestOfBytes(readFileSync(path));
}

/** The size of a directory tree, in bytes. */
function treeBytes(root: string): number {
  let total = 0;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    total += entry.isDirectory() ? treeBytes(path) : statSync(path).size;
  }
  return total;
}

/** True when a process is still alive. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The canonical bytes of one value. */
function canonicalBytes(value: unknown): Buffer {
  const canonical = canonicalize(value);
  if (!canonical.ok) throw new Error(canonical.errors.join('; '));
  return canonical.value;
}

/**
 * Create one leaf directory exclusively.
 *
 * The parent may already exist, the leaf may not: the leaf is created with a single non
 * recursive mkdir, so a concurrent second creator always fails with EEXIST.
 */
export function createLeafExclusive(path: string): { ok: boolean; detail: string } {
  try {
    mkdirSync(path, { recursive: false });
    return { ok: true, detail: `the leaf ${path} was created exclusively` };
  } catch (error) {
    return { ok: false, detail: `the leaf ${path} was not created: ${String(error)}` };
  }
}

/** Write one file and refuse to overwrite an existing one. */
export function writeFileExclusive(path: string, bytes: Buffer): { ok: boolean; detail: string } {
  const budget = checkWriteBudget(path, bytes.length);
  if (!budget.ok) return budget;
  try {
    writeFileSync(path, bytes, { flag: 'wx' });
    return { ok: true, detail: `the file ${path} was written` };
  } catch (error) {
    return { ok: false, detail: `the file ${path} was not written: ${String(error)}` };
  }
}

/** The parsed hash list. */
interface SumsParse {
  ok: boolean;
  errors: string[];
  entries: { path: string; sha256: string }[];
}

/**
 * Parse the hash list of a candidate strictly.
 *
 * The format is one line per file: a 64 digit digest, two spaces and a relative path.
 * The lines are sorted, free of duplicates and free of absolute or parent paths. A
 * symlink is never a payload file.
 */
export function parseSumsStrict(text: string): SumsParse {
  const errors: string[] = [];
  const entries: { path: string; sha256: string }[] = [];
  const lines = text.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  let previous = '';
  for (const line of lines) {
    const separator = line.indexOf('  ');
    if (separator < 0) {
      errors.push(`the hash list line ${JSON.stringify(line)} is malformed`);
      continue;
    }
    const sha256 = line.slice(0, separator);
    const path = line.slice(separator + 2);
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      errors.push(`the hash list line for ${path} does not hold a digest`);
      continue;
    }
    if (path.length === 0 || path.startsWith('/') || path.split('/').includes('..')) {
      errors.push(`the hash list path ${path} is not a plain relative path`);
      continue;
    }
    if (path <= previous) {
      errors.push(`the hash list path ${path} is not strictly ascending`);
      continue;
    }
    previous = path;
    entries.push({ path, sha256 });
  }
  return { ok: errors.length === 0, errors, entries };
}

/* ------------------------------------------------------------- the stable report */

/**
 * The admission of the frozen probes.
 *
 * It returns the stable report — which holds no time, no PID and no path — together with
 * the context of the controls, so that the gate derives the admission exactly once.
 */
function buildStableReport(trusted: TrustedInputs): {
  report: Record<string, unknown>;
  context: ControlContext;
} {
  const probes = buildProbes(trusted);
  const diagnosticExpansion = expandDependencies(probes.diagnostic);
  const formalExpansion = expandDependencies(probes.formal);
  if (!diagnosticExpansion.ok || !formalExpansion.ok) {
    throw new Error('the frozen probes do not expand');
  }
  const diagnosticResult = admitHistorical(probes.diagnostic, trusted);
  const formalResult = admitHistorical(probes.formal, trusted);
  const syntheticResult = admitSynthetic(probes.synthetic, trusted);
  for (const result of [diagnosticResult, formalResult, syntheticResult]) {
    const validation = validateAdmissionResult(result);
    if (!validation.ok) {
      throw new Error(`the admission result is not closed: ${validation.errors.join('; ')}`);
    }
  }
  const context: ControlContext = {
    trusted,
    probes,
    diagnosticResult,
    formalResult,
    syntheticResult,
    diagnosticSpecs: diagnosticExpansion.specs,
    witnessBytes: readFileSync(resolve(REPO_ROOT, WITNESS_PATH)),
  };
  const report = {
    schemaVersion: STABLE_REPORT_SCHEMA_VERSION,
    stageId: ADMISSION_STAGE_ID,
    attempt: ADMISSION_ATTEMPT,
    owner: ADMISSION_OWNER,
    ownerLease: ADMISSION_OWNER_LEASE,
    inputIdentity: {
      inputManifestSha256: trusted.manifestSha256,
      contractSha256: FROZEN_CONTRACT_SHA256,
      priorAcceptanceSha256: trusted.refs.priorAcceptance.inputSha256,
      dataSealSha256: trusted.refs.seal.inputSha256,
      witnessSha256: trusted.refs.witness.inputSha256,
      countSha256: trusted.refs.count.inputSha256,
      capturePlanSha256: trusted.refs.capturePlan.inputSha256,
      feasibilityEvidenceSha256: trusted.refs.feasibility.inputSha256,
    },
    admissionResult: diagnosticResult,
    formalAdmissionResult: formalResult,
    syntheticResult,
    constants: {
      engineInvocationCount: 0,
      economicOutputRows: 0,
      formalResearchEligible: false,
      historicalPerformanceAuthorized: false,
    },
  };
  return { report, context };
}

/* ----------------------------------------------------------------- the sealing */

/** The files of one candidate, by their path relative to the candidate root. */
type CandidateFiles = Map<string, Buffer>;

/** Write the payload of one candidate, its exact set hash list and its seal. */
function sealCandidate(
  root: string,
  files: CandidateFiles,
  identity: SealIdentity,
): { ok: boolean; detail: string; seal?: Record<string, unknown> } {
  if (
    identity.stageId !== ADMISSION_STAGE_ID ||
    identity.attempt !== ADMISSION_ATTEMPT ||
    identity.owner !== ADMISSION_OWNER
  ) {
    return {
      ok: false,
      detail: `the forged identity ${identity.stageId}/${identity.attempt}/${identity.owner} does not match the frozen one`,
    };
  }
  const written: string[] = [];
  for (const [path, bytes] of files) {
    const target = resolve(root, path);
    mkdirSync(dirname(target), { recursive: true });
    const result = writeFileExclusive(target, bytes);
    if (!result.ok) return { ok: false, detail: result.detail };
    written.push(path);
  }
  const ordered = [...written].sort();
  const lines = ordered.map((path) => `${digestOfBytes(files.get(path) as Buffer)}  ${path}\n`);
  const sumsBytes = Buffer.from(lines.join(''), 'utf8');
  const sumsResult = writeFileExclusive(resolve(root, 'SHA256SUMS'), sumsBytes);
  if (!sumsResult.ok) return { ok: false, detail: sumsResult.detail };
  const seal = {
    schemaVersion: CANDIDATE_SEAL_SCHEMA_VERSION,
    stageId: identity.stageId,
    attempt: identity.attempt,
    owner: identity.owner,
    ownerLease: identity.ownerLease,
    inputManifestSha256: identity.inputManifestSha256,
    contractSha256: identity.contractSha256,
    sourceClosureSha256: identity.sourceClosureSha256,
    commandDigest: identity.commandDigest,
    payloadFileCount: identity.payloadFileCount,
    payloadBytes: identity.payloadBytes,
    sumsSha256: digestOfBytes(sumsBytes),
    files: ordered,
  };
  const sealResult = writeFileExclusive(resolve(root, 'candidate-seal.json'), canonicalBytes(seal));
  if (!sealResult.ok) return { ok: false, detail: sealResult.detail };
  return { ok: true, detail: `the candidate holds ${ordered.length} files`, seal };
}

/** The expected identity of one candidate, derived from the trusted inputs and the source. */
function expectedIdentity(
  trusted: TrustedInputs,
  closure: SourceClosure,
  commandDigest: string,
  payloadFileCount: number,
  payloadBytes: number,
): SealIdentity {
  return {
    ...independentIdentity(trusted, closure),
    commandDigest,
    payloadFileCount,
    payloadBytes,
  };
}

/** The identity that a reader re-derives from the trusted inputs and from the source. */
function independentIdentity(trusted: TrustedInputs, closure: SourceClosure): ExpectedIdentity {
  return {
    stageId: ADMISSION_STAGE_ID,
    attempt: ADMISSION_ATTEMPT,
    owner: ADMISSION_OWNER,
    ownerLease: ADMISSION_OWNER_LEASE,
    inputManifestSha256: trusted.manifestSha256,
    contractSha256: FROZEN_CONTRACT_SHA256,
    sourceClosureSha256: closure.closureSha256,
  };
}

/**
 * Verify one sealed candidate independently.
 *
 * The verification does not believe the candidate: it re-derives the expected identity
 * from the trusted inputs and from the CURRENT source, it requires the exact required
 * file set, it parses the hash list strictly and it checks the reported reports.
 */
export function verifyCandidate(root: string, expected: ExpectedIdentity): { ok: boolean; findings: string[]; seal?: Record<string, unknown> } {
  try { return verifyCandidateInternal(root, expected); }
  catch (error) { return { ok: false, findings: [`candidate verification failed: ${String(error)}`] }; }
}

function verifyCandidateInternal(
  root: string,
  expected: ExpectedIdentity,
): { ok: boolean; findings: string[]; seal?: Record<string, unknown> } {
  const findings: string[] = [];
  const sumsPath = resolve(root, 'SHA256SUMS');
  const sealPath = resolve(root, 'candidate-seal.json');
  for (const path of [sumsPath, sealPath]) {
    if (!checkOutputPath(path, STAGE_ROOT).ok || (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).size > MAX_REPORT_BYTES))) return { ok: false, findings: ['unbounded or nonregular candidate metadata'] };
  }
  if (!existsSync(sumsPath)) return { ok: false, findings: ['the candidate has no SHA256SUMS'] };
  if (!existsSync(sealPath)) return { ok: false, findings: ['the candidate has no candidate-seal.json'] };
  const parsed = parseSumsStrict(readFileSync(sumsPath, 'utf8'));
  for (const error of parsed.errors) findings.push(error);
  const listed = new Set(parsed.entries.map((entry) => entry.path));
  const actual: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) {
        findings.push(`the candidate holds the symlink ${relative(root, path)}`);
        continue;
      }
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      const name = relative(root, path);
      if (name === 'SHA256SUMS' || name === 'candidate-seal.json') continue;
      actual.push(name);
    }
  };
  walk(root);
  for (const name of listed) {
    if (!actual.includes(name)) findings.push(`the hash list holds the missing file ${name}`);
  }
  for (const name of actual) {
    if (!listed.has(name)) findings.push(`the candidate holds the unlisted file ${name}`);
  }
  for (const required of REQUIRED_CANDIDATE_FILES) {
    if (!listed.has(required)) findings.push(`the candidate misses the required file ${required}`);
  }
  for (const entry of parsed.entries) {
    const path = resolve(root, entry.path);
    if (!existsSync(path)) continue;
    const stats = lstatSync(path);
    if (!stats.isFile() || stats.size > MAX_REPORT_BYTES) {
      findings.push(`the payload entry ${entry.path} is not a plain file`);
      continue;
    }
    const actualDigest = digestOfFile(path);
    if (actualDigest !== entry.sha256) {
      findings.push(`the file ${entry.path} holds the digest ${actualDigest}, the hash list claims ${entry.sha256}`);
    }
  }
  if (parsed.entries.some((entry) => existsSync(resolve(root, entry.path)) && lstatSync(resolve(root, entry.path)).size > MAX_REPORT_BYTES)) return { ok: false, findings: [...findings, 'payload byte cap exceeded'] };
  let seal: Record<string, unknown> = {};
  try {
    seal = JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>;
  } catch (error) {
    findings.push(`the candidate seal is not readable: ${String(error)}`);
  }
  const sealFields = ['schemaVersion','stageId','attempt','owner','ownerLease','inputManifestSha256','contractSha256','sourceClosureSha256','commandDigest','payloadFileCount','payloadBytes','sumsSha256','files'].sort();
  if (JSON.stringify(Object.keys(seal).sort()) !== JSON.stringify(sealFields)) findings.push('seal is not closed');
  const expectedFields: [string, string][] = [
    ['schemaVersion', CANDIDATE_SEAL_SCHEMA_VERSION],
    ['stageId', expected.stageId],
    ['attempt', expected.attempt],
    ['owner', expected.owner],
    ['ownerLease', expected.ownerLease],
    ['inputManifestSha256', expected.inputManifestSha256],
    ['contractSha256', expected.contractSha256],
    ['sourceClosureSha256', expected.sourceClosureSha256],
  ];
  for (const [field, value] of expectedFields) {
    if (seal[field] !== value) {
      findings.push(`the seal holds ${String(seal[field])} for ${field}, the expected value is ${value}`);
    }
  }
  if (seal['sumsSha256'] !== digestOfBytes(readFileSync(sumsPath))) {
    findings.push('the seal does not bind the hash list');
  }
  if (listed.size !== REQUIRED_CANDIDATE_FILES.length || actual.length !== REQUIRED_CANDIDATE_FILES.length) findings.push('candidate file set is not exactly the frozen required set');
  const sealedFiles = seal['files'];
  if (!Array.isArray(sealedFiles) || JSON.stringify(sealedFiles) !== JSON.stringify([...listed])) {
    findings.push('the seal does not list the same files as the hash list');
  }
  const commandsPath = resolve(root, 'commands/commands.json');
  if (!existsSync(commandsPath)) {
    findings.push('the candidate has no command record');
  } else if (digestOfFile(commandsPath) !== seal['commandDigest']) {
    findings.push('the command record does not match the digest that the seal binds');
  }
  const observedBytes = parsed.entries.reduce((total, entry) => {
    const path = resolve(root, entry.path);
    return total + (existsSync(path) ? statSync(path).size : 0);
  }, 0);
  if (seal['payloadFileCount'] !== parsed.entries.length) {
    findings.push('the seal does not count the files that the hash list holds');
  }
  if (seal['payloadBytes'] !== observedBytes) {
    findings.push('the seal does not count the bytes that the payload holds');
  }
  const matrixPath = resolve(root, 'reports/acceptance-matrix.json');
  if (!existsSync(matrixPath)) {
    findings.push('the candidate has no acceptance matrix');
  } else {
    const matrix = JSON.parse(readFileSync(matrixPath, 'utf8')) as Record<string, unknown>;
    const controls = matrix['controls'];
    const FROZEN_CONTROL_IDS = [
      'A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A11', 'A12', 'A13', 'A14',
    ];
    const expectedIds = root === resolve(STAGE_ROOT, CANDIDATE_RELATIVE) ? FROZEN_CONTROL_IDS : FROZEN_CONTROL_IDS.filter((x) => x !== 'A13');
    if (!Array.isArray(controls) || controls.length !== expectedIds.length || new Set(controls.map((x) => x?.id)).size !== expectedIds.length || controls.some((x) => !expectedIds.includes(x?.id))) {
      findings.push('the acceptance matrix does not hold the pre-publication controls');
    } else {
      const ids = controls.map((control) => (control as Record<string, unknown>)['id']);
      for (const id of ids) {
        if (typeof id !== 'string' || !FROZEN_CONTROL_IDS.includes(id)) {
          findings.push(`the acceptance matrix holds the unknown control ${String(id)}`);
        }
      }
      for (const required of [
        'A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A11', 'A12', 'A14',
      ]) {
        if (!ids.includes(required)) findings.push(`the acceptance matrix misses the control ${required}`);
      }
      for (const control of controls) {
        const record = control as Record<string, unknown>;
        const positive = record['positive'] as Record<string, unknown> | undefined;
        const negative = record['negative'] as Record<string, unknown> | undefined;
        if (positive?.['ok'] !== true) findings.push(`the control ${String(record['id'])} has no positive case`);
        if (negative?.['ok'] !== true) findings.push(`the control ${String(record['id'])} has no falsifying case`);
      }
    }
  }
  const admissionPath = resolve(root, 'reports/admission-result.json');
  if (!existsSync(admissionPath)) {
    findings.push('the candidate has no admission result');
  } else {
    const result = JSON.parse(readFileSync(admissionPath, 'utf8')) as unknown;
    const validation = validateAdmissionResult(result);
    if (!validation.ok) {
      findings.push(`the admission result is not closed: ${validation.errors[0] ?? 'unknown'}`);
    } else {
      const admission = validation.value as AdmissionResult;
      if (admission.state !== 'BLOCKED_INPUTS') {
        findings.push(`the admission state is ${admission.state}, the real package must stay blocked`);
      }
      if (admission.engineInvocationCount !== 0 || admission.economicOutputRows !== 0) {
        findings.push('the admission result claims an economic output');
      }
    }
  }
  try {
    const loaded = loadTrustedInputs(REPO_ROOT, resolve(REPO_ROOT, 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/233_PHASE_4_1_INPUT_ADMISSION_MANIFEST.json'));
    if (!loaded.ok) throw new Error('readback input chain drift');
    const trusted = loaded.trusted;
    const { context } = buildStableReport(trusted);
    const closure = sourceClosureOf();
    const compare = (path: string, value: unknown): void => {
      if (!existsSync(resolve(root, path)) || !readFileSync(resolve(root, path)).equals(canonicalBytes(value))) findings.push(`independent semantic mismatch: ${path}`);
    };
    compare('sources/source-closure.json', closure);
    compare('reports/admission-result.json', context.diagnosticResult);
    compare('reports/formal-admission-result.json', context.formalResult);
    compare('reports/synthetic-request.json', context.syntheticResult);
    compare('inputs/typecheck-receipt.json', typecheckReceipt(closure));
    if (!existsSync(resolve(root, 'logs/typecheck.log')) || digestOfFile(resolve(root, 'logs/typecheck.log')) !== typecheckReceipt(closure)['logSha256']) findings.push('typecheck log mismatch');
    const reference = JSON.parse(readFileSync(resolve(root, 'inputs/manifest-reference.json'), 'utf8')) as Record<string, unknown>;
    const expectedReference = { schemaVersion: 'elg.input-admission.manifest-reference.v1', stageId: ADMISSION_STAGE_ID, attempt: ADMISSION_ATTEMPT, owner: ADMISSION_OWNER, ownerLease: ADMISSION_OWNER_LEASE, inputManifestSha256: FROZEN_INPUT_MANIFEST_SHA256, contractSha256: FROZEN_CONTRACT_SHA256, sourceAcceptanceSha256: trusted.refs.priorAcceptance.inputSha256, dataSealSha256: trusted.refs.seal.inputSha256, witnessSha256: trusted.refs.witness.inputSha256 };
    if (!canonicalBytes(reference).equals(canonicalBytes(expectedReference))) findings.push('manifest reference mismatch');
    const commands = JSON.parse(readFileSync(commandsPath, 'utf8')) as Record<string, unknown>;
    if (!canonicalBytes(commands['typecheck']).equals(canonicalBytes(typecheckReceipt(closure)))) findings.push('commands omit actual typecheck receipt');
    const matrix = JSON.parse(readFileSync(matrixPath, 'utf8')) as { controls: ControlOutcome[] };
    const roots = rootEvidence();
    if (roots.length !== 2 || roots[0]?.pid === roots[1]?.pid || roots[0]?.inode === roots[1]?.inode || roots[0]?.stableReportSha256 !== roots[1]?.stableReportSha256) findings.push('root process/entity evidence is not independent');
    const processRecord = JSON.parse(readFileSync(resolve(root, 'reports/process-evidence.json'), 'utf8')) as Record<string, unknown>;
    if (!canonicalBytes(processRecord['roots']).equals(canonicalBytes(roots))) findings.push('root identity report mismatch');
    const expectedStable = canonicalBytes(buildStableReport(trusted).report);
    if (!readFileSync(resolve(STAGE_ROOT, 'roots/a/stable-report.json')).equals(expectedStable) || !readFileSync(resolve(STAGE_ROOT, 'roots/b/stable-report.json')).equals(expectedStable)) findings.push('root stable bytes do not match reconstructed report');
    if (root === resolve(STAGE_ROOT, CANDIDATE_RELATIVE)) {
      const preflight = JSON.parse(readFileSync(resolve(STAGE_ROOT, 'reports/publication-preflight.json'), 'utf8')) as { rehearsalExit: number; rehearsalReadbackSha256: string; racers: { exitCode: number; stdout: string }[] };
      const readback = JSON.parse(readFileSync(resolve(STAGE_ROOT, 'rehearsal/reports/readback.json'), 'utf8')) as { ok: boolean };
      if (preflight.rehearsalExit !== 0 || readback.ok !== true || digestOfFile(resolve(STAGE_ROOT, 'rehearsal/reports/readback.json')) !== preflight.rehearsalReadbackSha256 || !verifyCandidate(resolve(STAGE_ROOT, REHEARSAL_RELATIVE), expected).ok) findings.push('A13 rehearsal prerequisite invalid');
      if (preflight.racers.length !== 2 || preflight.racers.filter((x) => x.exitCode === 0).length !== 1 || preflight.racers.filter((x) => x.exitCode === 3).length !== 1 || !existsSync(resolve(STAGE_ROOT, 'race/leaf'))) findings.push('A13 concurrent creation prerequisite invalid');
      for (const name of ['missing', 'extra', 'changed', 'duplicate']) {
        if (verifyCandidate(resolve(STAGE_ROOT, 'tamper', name), expected).ok) findings.push(`A13 tamper case ${name} was not refused`);
      }
    }
    const recomputed = runTargetedControls(context);
    for (const control of recomputed) {
      if (!control.positive.ok || !control.negative.ok) findings.push(`recomputed control ${control.id} fails`);
      if (control.id === 'A14') continue; // aggregate final A14 also records measured process cleanup.

      const stored = matrix.controls.find((x) => x.id === control.id);
      if (!stored || !canonicalBytes(stored).equals(canonicalBytes(control))) findings.push(`independent control mismatch: ${control.id}`);
    }
  } catch (error) { findings.push(`independent readback failed: ${String(error)}`); }
  return { ok: findings.length === 0, findings, seal };
}

/* ------------------------------------------------------------------- the child */

/** Spawn one child of this gate and record its command and its exit code. */
function spawnChild(mode: string[]): { pid: number; exitCode: number; stdout: string; stderr: string } {
  const tsxCli = resolve(BACKEND_ROOT, 'node_modules/tsx/dist/loader.mjs');
  const self = resolve(
    BACKEND_ROOT,
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-input-admission-gate.ts',
  );
  const result = spawnSync(process.execPath, ['--import', tsxCli, self, ...mode], {
    cwd: BACKEND_ROOT,
    encoding: 'utf8',
    maxBuffer: 8388608,
    timeout: 30000,
    killSignal: 'SIGKILL',
    env: { ...process.env, UV_THREADPOOL_SIZE: '1', GOMAXPROCS: '2', NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --v8-pool-size=1` },
  });
  return {
    pid: result.pid ?? -1,
    exitCode: result.status ?? -1,
    stdout: (result.stdout ?? '').slice(0, 8388608),
    stderr: ((result.stderr ?? '') + (result.error ? String(result.error) : '')).slice(0, 8388608),
  };
}

/**
 * Spawn two children at the same time and wait for both.
 *
 * The concurrent creation race needs two processes that attempt the same leaf at the
 * same time: two sequential attempts would pass even without an atomic creation.
 */
function spawnConcurrent(
  modes: string[][],
): Promise<{ pid: number; exitCode: number; stdout: string; stderr: string }[]> {
  return Promise.all(modes.map((mode) => new Promise<{ pid: number; exitCode: number; stdout: string; stderr: string }>((settle) => {
    const self = resolve(BACKEND_ROOT, 'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-input-admission-gate.ts');
    const child = spawn(process.execPath, ['--import', resolve(BACKEND_ROOT, 'node_modules/tsx/dist/loader.mjs'), self, ...mode], {
      cwd: BACKEND_ROOT, detached: true,
      env: { ...process.env, UV_THREADPOOL_SIZE: '1', GOMAXPROCS: '2', NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --v8-pool-size=1` },
    });
    let stdout = '', stderr = '', completed = false;
    const stop = (): void => { if (child.pid !== undefined) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ } } };
    const deadline = setTimeout(() => { stderr += 'child deadline exceeded'; stop(); }, 30000);
    const finish = (code: number): void => {
      if (completed) return;
      completed = true; clearTimeout(deadline);
      settle({ pid: child.pid ?? -1, exitCode: code, stdout, stderr });
    };
    child.stdout.on('data', (chunk: Buffer) => {
      if (Buffer.byteLength(stdout) + chunk.length > 8388608) { stderr += 'stdout limit exceeded'; stop(); } else stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (Buffer.byteLength(stderr) + chunk.length > 8388608) { stop(); } else stderr += chunk.toString();
    });
    child.on('error', (error) => { stderr += String(error); stop(); finish(-1); });
    child.on('close', (code) => finish(code ?? -1));
  })));
}

/* ------------------------------------------------------------------ the gate run */

/** Run the final gate of this attempt. */
async function gateMain(
  manifestPath: string,
  outPath: string,
  session: string,
): Promise<number> {
  const isolation = checkIsolation();
  const output = checkOutputPath(outPath, STAGE_ROOT);
  if (!isolation.ok || !output.ok) {
    process.stderr.write(`${isolation.detail}; ${output.detail}\n`);
    return 2;
  }
  const loaded = loadTrustedInputs(REPO_ROOT, manifestPath);
  if (!loaded.ok) {
    process.stderr.write(`the trusted inputs are refused: ${loaded.reasons.join('; ')}\n`);
    writeReport(resolve(outPath, 'reports/gate-refusal.json'), {
      schemaVersion: 'elg.input-admission.gate-refusal.v1',
      stageId: ADMISSION_STAGE_ID,
      attempt: ADMISSION_ATTEMPT,
      reasons: loaded.reasons,
    });
    return 2;
  }
  const trusted = loaded.trusted;
  const commands: { command: string; exitCode: number; pid: number; scope: string }[] = [];

  /* ---- the two independent roots ------------------------------------------- */
  const rootsRoot = resolve(outPath, 'roots');
  mkdirSync(rootsRoot, { recursive: true });
  const rootRuns: {
    name: string;
    pid: number;
    exitCode: number;
    path: string;
    device: string;
    inode: string;
    reportSha256: string;
  }[] = [];
  for (const name of ['a', 'b']) {
    const child = spawnChild([
      `--root=${name}`,
      `--manifest=${manifestPath}`,
      `--out=${outPath}`,
      `--session=${session}`,
    ]);
    commands.push({
      command: `--root=${name}`,
      exitCode: child.exitCode,
      pid: child.pid,
      scope: 'one independent root process',
    });
    if (child.exitCode !== 0) {
      process.stderr.write(`the root ${name} failed: ${child.stderr}\n`);
      return 3;
    }
    const rootPath = resolve(rootsRoot, name);
    const stats = statSync(rootPath, { bigint: true });
    rootRuns.push({
      name,
      pid: child.pid,
      exitCode: child.exitCode,
      path: rootPath,
      device: String(stats.dev),
      inode: String(stats.ino),
      reportSha256: digestOfFile(resolve(rootPath, 'stable-report.json')),
    });
  }
  const reportA = readFileSync(resolve(rootsRoot, 'a/stable-report.json'));
  const reportB = readFileSync(resolve(rootsRoot, 'b/stable-report.json'));
  const byteIdentical = reportA.equals(reportB);

  /* ---- the admission and the controls -------------------------------------- */
  const { report: stableReport, context } = buildStableReport(trusted);
  const targeted: ControlOutcome[] = runTargetedControls(context);
  const targetedA14 = targeted.find((control) => control.id === 'A14');
  const controls: ControlOutcome[] = targeted.filter((control) => control.id !== 'A14');

  /* ---- A12: the two independent roots --------------------------------------- */
  const realRoots = assertIndependentRoots(
    rootRuns.map((run) => ({
      pid: run.pid,
      path: run.path,
      device: run.device,
      inode: run.inode,
    })),
  );
  const fabricatedRoots = assertIndependentRoots([
    { pid: 4242, path: `${STAGE_ROOT}/roots/a`, device: '1', inode: '2' },
    { pid: 4242, path: `${STAGE_ROOT}/roots/a`, device: '1', inode: '2' },
  ]);
  controls.push({
    id: 'A12',
    name: 'two independent roots produce the same stable report',
    positive: {
      name: 'two processes and two physical roots produce byte identical reports',
      ok:
        byteIdentical &&
        realRoots.ok &&
        rootRuns.length === 2 &&
        rootRuns[0]?.reportSha256 === rootRuns[1]?.reportSha256,
      detail: `the roots ran as ${rootRuns.map((run) => run.pid).join(' and ')} on the inodes ${rootRuns.map((run) => run.inode).join(' and ')}, their stable report digest is ${rootRuns[0]?.reportSha256 ?? 'none'} and the two reports are byte identical`,
    },
    negative: {
      name: 'one process or one path may not pretend to be two roots',
      ok: fabricatedRoots.ok === false && fabricatedRoots.errors.length > 0,
      detail: `the fabricated identity is refused: ${fabricatedRoots.errors.join('; ')}`,
    },
  });

  /* ---- the source closure -------------------------------------------------- */
  const closure = sourceClosureOf();

  /* ---- A14: the isolated entry and the budgets ------------------------------ */
  const closureScan = scanImportClosure();
  const alive = rootRuns.filter((run) => isAlive(run.pid)).map((run) => run.pid);
  const outBytes = treeBytes(outPath);
  const budgetOk = outBytes <= MAX_FINAL_OUTPUT_BYTES;
  controls.push({
    id: 'A14',
    name: 'the isolated entry, the frozen closure and the budget are enforced',
    positive: {
      name: 'the whole run stayed inside the isolated entry and inside the output budget',
      ok:
        isolation.ok &&
        closureScan.ok &&
        budgetOk &&
        alive.length === 0 &&
        targetedA14?.positive.ok === true,
      detail: `the sandbox marker is ${String(process.env['FAMS_RESEARCH_SANDBOX'])}, the closure holds ${closureScan.closure.length} frozen files, the session output before the publication is ${outBytes} bytes, ${alive.length} child processes remain and the targeted isolation control reports ${String(targetedA14?.positive.ok)}`,
    },
    negative: {
      name: 'a run outside the entry, an escaped output path and a refused import are all refused',
      ok:
        targetedA14?.negative.ok === true &&
        !checkOutputPath('/work/unrelated-output', STAGE_ROOT).ok &&
        !checkOutputPath(`${STAGE_ROOT}/../escape`, STAGE_ROOT).ok,
      detail: `the targeted refusal control reports ${String(targetedA14?.negative.ok)} and the escaped output paths are refused`,
    },
  });


  /* ---- the rehearsal, the race and the tamper cases ------------------------- */
  const rehearsalCommands = [...commands];
  const rehearsalPayload = candidateFilesOf(
    context,
    closure,
    rehearsalCommands,
    session,
    controls,
  );
  const rehearsalIdentity = expectedIdentity(
    trusted,
    closure,
    digestOfBytes(rehearsalPayload.get('commands/commands.json') as Buffer),
    rehearsalPayload.size,
    [...rehearsalPayload.values()].reduce((total, bytes) => total + bytes.length, 0),
  );
  const rehearsalRoot = resolve(outPath, REHEARSAL_RELATIVE);
  mkdirSync(dirname(rehearsalRoot), { recursive: true });
  const rehearsalCreated = createLeafExclusive(rehearsalRoot);
  const rehearsalSealed = rehearsalCreated.ok
    ? sealCandidate(rehearsalRoot, rehearsalPayload, rehearsalIdentity)
    : { ok: false, detail: 'the rehearsal leaf already exists' };
  const rehearsalVerified = rehearsalCreated.ok
    ? verifyCandidate(rehearsalRoot, independentIdentity(trusted, closure))
    : { ok: false, findings: ['the rehearsal was not created'] };
  const rehearsalReadback = spawnChild([
    `--candidate=${rehearsalRoot}`,
    `--manifest=${manifestPath}`,
    `--out=${resolve(outPath, 'rehearsal')}`,
    `--session=${session}`,
  ]);
  commands.push({
    command: '--readback (rehearsal)',
    exitCode: rehearsalReadback.exitCode,
    pid: rehearsalReadback.pid,
    scope: 'the read back of the rehearsal candidate in a new process',
  });
  const raceRoot = resolve(outPath, 'race/leaf');
  mkdirSync(dirname(raceRoot), { recursive: true });
  const racers = await spawnConcurrent([
    [`--claim=${raceRoot}`, `--out=${resolve(outPath, 'race/a')}`, `--session=${session}`],
    [`--claim=${raceRoot}`, `--out=${resolve(outPath, 'race/b')}`, `--session=${session}`],
  ]);
  for (const racer of racers) {
    commands.push({
      command: '--claim (the concurrent creation race)',
      exitCode: racer.exitCode,
      pid: racer.pid,
      scope: 'one concurrent creator of the same leaf',
    });
  }
  const winners = racers.filter((racer) => racer.exitCode === 0).length;
  const tampering = tamperCandidate(
    rehearsalRoot,
    resolve(outPath, 'tamper'),
    independentIdentity(trusted, closure),
  );
  const forgedSeal = sealCandidate(
    resolve(outPath, 'forged-owner'),
    rehearsalPayload,
    { ...rehearsalIdentity, owner: 'UNAUTHORIZED_OWNER' },
  );
  writeReport(resolve(outPath, 'reports/publication-preflight.json'), { rehearsalExit: rehearsalReadback.exitCode, rehearsalReadbackSha256: digestOfFile(resolve(outPath, 'rehearsal/reports/readback.json')), racers, tampering });
  controls.push({
    id: 'A13',
    name: 'the unique candidate is created exclusively, sealed and read back',
    positive: {
      name: 'the exclusive creation, the seal, the exact set hash list, the concurrent race and the new process read back all hold',
      ok:
        rehearsalCreated.ok &&
        rehearsalSealed.ok &&
        rehearsalVerified.ok &&
        rehearsalReadback.exitCode === 0 &&
        winners === 1 &&
        forgedSeal.ok === false,
      detail: `the rehearsal leaf was created exclusively, holds ${rehearsalPayload.size} payload files, verifies with ${rehearsalVerified.findings.length} findings, the read back exited ${rehearsalReadback.exitCode}, exactly ${winners} of the two concurrent creators won and the forged owner is refused: ${forgedSeal.detail}`,
    },
    negative: {
      name: 'a missing file, an unlisted file, a changed report, a duplicate hash list path and a second publication are all refused',
      ok:
        tampering.missingRefused &&
        tampering.extraRefused &&
        tampering.changedRefused &&
        tampering.duplicateRefused &&
        tampering.republishRefused,
      detail: `the refusals are ${Object.values(tampering.refusals).join('; ')}`,
    },
  });

  /* ---- the publication ------------------------------------------------------ */
  const payload = candidateFilesOf(context, closure, commands, session, controls);
  const payloadBytes = [...payload.values()].reduce((total, bytes) => total + bytes.length, 0);
  const commandDigest = digestOfBytes(payload.get('commands/commands.json') as Buffer);
  const identity = expectedIdentity(
    trusted,
    closure,
    commandDigest,
    payload.size,
    payloadBytes,
  );
  const failed = controls.filter((control) => !control.positive.ok || !control.negative.ok);
  if (failed.length > 0) {
    writeReport(resolve(outPath, 'reports/gate-failure.json'), { stageId: ADMISSION_STAGE_ID, attempt: ADMISSION_ATTEMPT, controls, roots: rootRuns, commands, failedControlIds: failed.map((x) => x.id), candidatePublished: false });
    process.stderr.write(
      `the required checks failed, the candidate is not published: ${failed.map((control) => control.id).join(', ')}\n`,
    );
    return 3;
  }
  const finalBytes = treeBytes(outPath);
  if (finalBytes > MAX_FINAL_OUTPUT_BYTES) {
    process.stderr.write(`the session output is ${finalBytes} bytes, the budget is ${MAX_FINAL_OUTPUT_BYTES}\n`);
    return 3;
  }
  if (payloadBytes + treeBytes(outPath) > MAX_FINAL_OUTPUT_BYTES || [...payload.values()].some((b) => b.length > MAX_REPORT_BYTES)) return 3;
  const candidateRoot = resolve(outPath, CANDIDATE_RELATIVE);
  const created = createLeafExclusive(candidateRoot);
  if (!created.ok) {
    process.stderr.write(`${created.detail}\n`);
    return 3;
  }
  const sealed = sealCandidate(candidateRoot, payload, identity);
  if (!sealed.ok) {
    process.stderr.write(`the candidate is refused: ${sealed.detail}\n`);
    return 3;
  }
  const verified = verifyCandidate(candidateRoot, identity);
  if (!verified.ok) {
    process.stderr.write(`the published candidate does not verify: ${verified.findings.join('; ')}\n`);
    return 3;
  }
  const readback = spawnChild([
    `--candidate=${candidateRoot}`,
    `--manifest=${manifestPath}`,
    `--out=${outPath}`,
    `--session=${session}`,
  ]);
  commands.push({
    command: '--readback (publication)',
    exitCode: readback.exitCode,
    pid: readback.pid,
    scope: 'the read back of the published candidate in a new process',
  });
  const readbackPath = resolve(outPath, 'reports/readback.json');
  const readbackOk = readback.exitCode === 0 && existsSync(readbackPath);
  const readbackBody = readbackOk
    ? (JSON.parse(readFileSync(readbackPath, 'utf8')) as Record<string, unknown>)
    : {};
  if (!readbackOk) {
    process.stderr.write(`the read back of the published candidate failed: ${readback.stderr}\n`);
    return 3;
  }

  /* ---- the gate report ------------------------------------------------------ */
  const gateReport = {
    schemaVersion: 'elg.input-admission.gate-report.v1',
    stageId: ADMISSION_STAGE_ID,
    attempt: ADMISSION_ATTEMPT,
    owner: ADMISSION_OWNER,
    ownerLease: ADMISSION_OWNER_LEASE,
    session,
    inputIdentity: stableReport['inputIdentity'],
    controlCount: controls.length,
    failedControlIds: failed.map((control) => control.id),
    controls,
    roots: rootRuns,
    stableReportSha256: digestOfBytes(reportA),
    stableReportsByteIdentical: byteIdentical,
    sourceClosure: closure,
    candidate: {
      relative: CANDIDATE_RELATIVE,
      files: [...payload.keys()].sort(),
      sealSha256: digestOfFile(resolve(candidateRoot, 'candidate-seal.json')),
      sumsSha256: digestOfFile(resolve(candidateRoot, 'SHA256SUMS')),
      readBack: readbackBody,
      rehearsal: { relative: REHEARSAL_RELATIVE, readBackExitCode: rehearsalReadback.exitCode },
    },
    commands,
    outputBytes: treeBytes(outPath),
    engineInvocationCount: 0,
    economicOutputRows: 0,
    formalResearchEligible: false,
    historicalPerformanceAuthorized: false,
  };
  const written = writeReport(resolve(outPath, 'reports/gate-report.json'), gateReport);
  if (!written.ok) {
    process.stderr.write(`${written.detail}\n`);
    return 3;
  }
  process.stdout.write(
    `the gate ran ${controls.length} controls, the candidate holds ${payload.size} files and the read back exited ${readback.exitCode}\n`,
  );
  return 0;
}

/** The source closure of this attempt and its digest. */
export function sourceClosureOf(): SourceClosure {
  const files: { path: string; bytes: number; sha256: string }[] = [];
  for (const path of [
    ...STAGE_SOURCE_FILES,
    ...REUSED_SOURCE_FILES,
    'backend/tsconfig.elg-input-admission.json',
  ]) {
    const bytes = readFileSync(resolve(REPO_ROOT, path));
    files.push({ path, bytes: bytes.length, sha256: digestOfBytes(bytes) });
  }
  const ordered = files.sort((left, right) => (left.path < right.path ? -1 : 1));
  return { files: ordered, closureSha256: digestOfBytes(canonicalBytes(ordered)) };
}

function typecheckReceipt(closure: SourceClosure): Record<string, unknown> {
  const path = resolve(STAGE_ROOT, 'logs/typecheck-receipt.json');
  const receipt = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  if (receipt['exitCode'] !== 0 || receipt['sourceClosureSha256'] !== closure.closureSha256 || receipt['logSha256'] !== digestOfFile(resolve(STAGE_ROOT, 'logs/typecheck.log')) || receipt['command'] !== 'node node_modules/typescript/bin/tsc --noEmit -p tsconfig.elg-input-admission.json') throw new Error('typecheck receipt is not bound to this successful source');
  return receipt;
}

function rootEvidence(): { name: string; pid: number; device: string; inode: string; stableReportSha256: string }[] {
  return ['a', 'b'].map((name) => {
    const root = resolve(STAGE_ROOT, 'roots', name);
    const stats = statSync(root, { bigint: true });
    const processEvidence = JSON.parse(readFileSync(resolve(root, 'process-evidence.json'), 'utf8')) as { pid: number };
    return { name, pid: processEvidence.pid, device: String(stats.dev), inode: String(stats.ino), stableReportSha256: digestOfFile(resolve(root, 'stable-report.json')) };
  });
}

/** The payload files of one candidate. */
function candidateFilesOf(
  context: ControlContext,
  closure: SourceClosure,
  commands: readonly { command: string; exitCode: number; pid: number; scope: string }[],
  session: string,
  controls: readonly ControlOutcome[],
): CandidateFiles {
  const files: CandidateFiles = new Map();
  files.set(
    'inputs/manifest-reference.json',
    canonicalBytes({
      schemaVersion: 'elg.input-admission.manifest-reference.v1',
      stageId: ADMISSION_STAGE_ID,
      attempt: ADMISSION_ATTEMPT,
      owner: ADMISSION_OWNER,
      ownerLease: ADMISSION_OWNER_LEASE,
      inputManifestSha256: FROZEN_INPUT_MANIFEST_SHA256,
      contractSha256: FROZEN_CONTRACT_SHA256,
      sourceAcceptanceSha256: context.trusted.refs.priorAcceptance.inputSha256,
      dataSealSha256: context.trusted.refs.seal.inputSha256,
      witnessSha256: context.trusted.refs.witness.inputSha256,
    }),
  );
  files.set(
    'commands/commands.json',
    canonicalBytes({
      schemaVersion: 'elg.input-admission.commands.v1',
      session,
      commands,
      typecheck: typecheckReceipt(closure),
    }),
  );
  files.set('inputs/typecheck-receipt.json', canonicalBytes(typecheckReceipt(closure)));
  files.set('logs/typecheck.log', readFileSync(resolve(STAGE_ROOT, 'logs/typecheck.log')));
  files.set('sources/source-closure.json', canonicalBytes(closure));
  files.set('reports/admission-result.json', canonicalBytes(context.diagnosticResult));
  files.set('reports/formal-admission-result.json', canonicalBytes(context.formalResult));
  files.set('reports/synthetic-request.json', canonicalBytes(context.syntheticResult));
  files.set(
    'reports/acceptance-matrix.json',
    canonicalBytes({
      schemaVersion: 'elg.input-admission.acceptance-matrix.v1',
      stageId: ADMISSION_STAGE_ID,
      attempt: ADMISSION_ATTEMPT,
      owner: ADMISSION_OWNER,
      ownerLease: ADMISSION_OWNER_LEASE,
      controls,
    }),
  );
  files.set(
    'reports/process-evidence.json',
    canonicalBytes({
      schemaVersion: 'elg.input-admission.process-evidence.v1',
      roots: rootEvidence(),
      pid: process.pid,
      startedAt: new Date().toISOString(),
      note: 'the runtime metadata never enters the stable report and never enters a stable hash',
    }),
  );
  return files;
}

/** The falsifying cases of the candidate sealing. */
function tamperCandidate(
  candidateRoot: string,
  scratchRoot: string,
  expected: ExpectedIdentity,
): {
  missingRefused: boolean;
  extraRefused: boolean;
  changedRefused: boolean;
  duplicateRefused: boolean;
  republishRefused: boolean;
  refusals: Record<string, string>;
} {
  const copy = (name: string): string => {
    const target = resolve(scratchRoot, name);
    mkdirSync(target, { recursive: true });
    copyTree(candidateRoot, target);
    return target;
  };
  const cases: { name: string; label: string; mutate: (root: string) => void }[] = [
    {
      name: 'missing',
      label: 'a missing file',
      mutate: (root) => {
        const path = resolve(root, 'reports/synthetic-request.json');
        if (existsSync(path)) unlinkFile(path);
      },
    },
    {
      name: 'extra',
      label: 'an unlisted file',
      mutate: (root) => {
        writeFileSync(resolve(root, 'reports/unlisted.json'), Buffer.from('{}', 'utf8'));
      },
    },
    {
      name: 'changed',
      label: 'a changed report',
      mutate: (root) => {
        const path = resolve(root, 'reports/admission-result.json');
        const bytes = readFileSync(path);
        writeFileSync(path, Buffer.concat([bytes, Buffer.from(' ', 'utf8')]));
      },
    },
    {
      name: 'duplicate',
      label: 'a duplicate hash list path',
      mutate: (root) => {
        const path = resolve(root, 'SHA256SUMS');
        const text = readFileSync(path, 'utf8');
        writeFileSync(path, Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from(text, 'utf8')]));
      },
    },
  ];
  const refusals: Record<string, string> = {};
  const findingsByLabel = new Map<string, string[]>();
  for (const testCase of cases) {
    const root = copy(testCase.name);
    testCase.mutate(root);
    const verification = verifyCandidate(root, expected);
    findingsByLabel.set(testCase.label, verification.findings);
    refusals[testCase.label] = verification.findings.join('; ');
  }
  const republish = createLeafExclusive(candidateRoot);
  refusals['a second publication'] = republish.detail;
  return {
    missingRefused: (findingsByLabel.get('a missing file') ?? []).length > 0,
    extraRefused: (findingsByLabel.get('an unlisted file') ?? []).length > 0,
    changedRefused: (findingsByLabel.get('a changed report') ?? []).length > 0,
    duplicateRefused: (findingsByLabel.get('a duplicate hash list path') ?? []).length > 0,
    republishRefused: republish.ok === false,
    refusals,
  };
}

/** Copy one directory tree. */
function copyTree(source: string, target: string): void {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = resolve(source, entry.name);
    const to = resolve(target, entry.name);
    if (entry.isDirectory()) {
      copyTree(from, to);
      continue;
    }
    copyFileSync(from, to);
  }
}

/** Remove one file. */
function unlinkFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    throw new Error(`the file ${path} was not removed: ${String(error)}`);
  }
}

/* ------------------------------------------------------------------ the child run */

/** Run one independent root and write its stable report. */
function rootMain(rootName: string, manifestPath: string, outPath: string): number {
  const isolation = checkIsolation();
  const output = checkOutputPath(outPath, STAGE_ROOT);
  if (!isolation.ok || !output.ok) {
    process.stderr.write(`${isolation.detail}; ${output.detail}\n`);
    return 2;
  }
  if (rootName !== 'a' && rootName !== 'b') {
    process.stderr.write(`the root ${rootName} is not one of the two frozen roots\n`);
    return 2;
  }
  const loaded = loadTrustedInputs(REPO_ROOT, manifestPath);
  if (!loaded.ok) {
    process.stderr.write(`the trusted inputs are refused: ${loaded.reasons.join('; ')}\n`);
    return 2;
  }
  const { report } = buildStableReport(loaded.trusted);
  const rootPath = resolve(outPath, 'roots', rootName);
  mkdirSync(rootPath, { recursive: true });
  const bytes = canonicalBytes(report);
  if (bytes.length > MAX_REPORT_BYTES) {
    process.stderr.write(`the stable report holds ${bytes.length} bytes\n`);
    return 3;
  }
  const stableWrite = writeFileExclusive(resolve(rootPath, 'stable-report.json'), bytes);
  if (!stableWrite.ok) return 3;
  const processWrite = writeReport(
    resolve(rootPath, 'process-evidence.json'),
    {
      schemaVersion: 'elg.input-admission.root-evidence.v1',
      root: rootName,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      stableReportSha256: digestOfBytes(bytes),
    },
  );
  if (!processWrite.ok) return 3;
  process.stdout.write(`the root ${rootName} wrote its stable report\n`);
  return 0;
}

/** Read the sealed candidate back in a new process. */
function readbackMain(candidatePath: string, manifestPath: string, outPath: string): number {
  const isolation = checkIsolation();
  const output = checkOutputPath(outPath, STAGE_ROOT);
  if (!isolation.ok || !output.ok) {
    process.stderr.write(`${isolation.detail}; ${output.detail}\n`);
    return 2;
  }
  if (!checkOutputPath(candidatePath, STAGE_ROOT).ok) {
    process.stderr.write(`the candidate path ${candidatePath} is outside the fixed stage root\n`);
    return 2;
  }
  const loaded = loadTrustedInputs(REPO_ROOT, manifestPath);
  if (!loaded.ok) {
    process.stderr.write(`the trusted inputs are refused: ${loaded.reasons.join('; ')}\n`);
    return 2;
  }
  const closure = sourceClosureOf();
  const sealPath = resolve(candidatePath, 'candidate-seal.json');
  let seal: Record<string, unknown> = {};
  if (existsSync(sealPath)) {
    try {
      seal = JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>;
    } catch (error) {
      process.stderr.write(`the candidate seal is not readable: ${String(error)}\n`);
      return 3;
    }
  }
  const verification = verifyCandidate(candidatePath, independentIdentity(loaded.trusted, closure));
  const report = {
    schemaVersion: 'elg.input-admission.readback.v1',
    stageId: ADMISSION_STAGE_ID,
    attempt: ADMISSION_ATTEMPT,
    owner: ADMISSION_OWNER,
    ownerLease: ADMISSION_OWNER_LEASE,
    ok: verification.ok,
    findings: verification.findings,
    seal,
    pid: process.pid,
    readAt: new Date().toISOString(),
  };
  const written = writeReport(resolve(outPath, 'reports/readback.json'), report);
  if (!written.ok) {
    process.stderr.write(`${written.detail}\n`);
    return 3;
  }
  return verification.ok ? 0 : 3;
}

/**
 * Claim one leaf exclusively.
 *
 * The mode exists for the concurrent creation race: two processes claim the same leaf
 * and exactly one of them may win.
 */
function claimMain(claimPath: string, outPath: string): number {
  const isolation = checkIsolation();
  const output = checkOutputPath(outPath, STAGE_ROOT);
  if (!isolation.ok || !output.ok) {
    process.stderr.write(`${isolation.detail}; ${output.detail}\n`);
    return 2;
  }
  if (!checkOutputPath(claimPath, STAGE_ROOT).ok) {
    process.stderr.write(`the claim path ${claimPath} is outside the fixed stage root\n`);
    return 2;
  }
  const created = createLeafExclusive(claimPath);
  process.stdout.write(`${created.ok ? 'created' : 'refused'}: ${created.detail}\n`);
  return created.ok ? 0 : 3;
}

/* ---------------------------------------------------------------------- the run */

/** Run the gate in the mode that the command line selects. */
async function main(argv: readonly string[]): Promise<number> {
  const mode = modeOf(argv);
  const parsed = parseStrictArguments(argv, mode);
  if (!parsed.ok) {
    process.stderr.write(`${parsed.errors.join('; ')}\n`);
    return 2;
  }
  const values = parsed.values;
  const manifestPath = values.get('--manifest');
  const outPath = values.get('--out') as string;
  const session = values.get('--session') as string;
  if (mode === 'root') {
    if (manifestPath === undefined) {
      process.stderr.write('a root needs the manifest\n');
      return 2;
    }
    return rootMain(values.get('--root') as string, manifestPath, outPath);
  }
  if (mode === 'readback') {
    return readbackMain(
      values.get('--candidate') as string,
      manifestPath as string,
      outPath,
    );
  }
  if (mode === 'claim') {
    return claimMain(values.get('--claim') as string, outPath);
  }
  if (manifestPath === undefined) {
    process.stderr.write('the gate needs the manifest\n');
    return 2;
  }
  return gateMain(manifestPath, outPath, session);
}

/** Run the script when it is the entry point. */
if (process.argv.some((argument) => argument.endsWith('elg-input-admission-gate.ts'))) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
