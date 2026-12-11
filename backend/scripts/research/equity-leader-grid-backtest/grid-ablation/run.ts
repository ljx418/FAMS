/**
 * Grid-ablation C0 entry point (stage FIXED-POOL-GRID-ABLATION-20261113).
 *
 * Modes
 *   unit      synthetic-only self verification; no real control, no network, no producer
 *             execution on any real input.
 *   control   ONE real control producer execution.  Refuses without a Codex receipt that
 *             is bound by the current stage checkpoint.  NOT executed by ClaudeCode in C0.
 *   analyze   read-only metrics over an existing arm root (grid and, later, control).
 *   readback  new-process, read-only, sealed-only verification; never imports the producer.
 *
 * Contract: docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/844_GRID_ABLATION_FROZEN_CONTRACT.md
 * Prompt:   docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/846_CLAUDE_GRID_ABLATION_C0_PROMPT.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  computeArmReport,
  computeDrawdown,
  computeNineGrid,
  computePairedReport,
  fraction,
  fractionCompare,
  type ArmReport,
} from './metrics.js';
import { auditArm, auditPairedReport, auditReport, parsePersistedFraction } from './independent-audit.js';

const REPO = '/repo';
const DOC = path.join(REPO, 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux');
const WORK = '/work';
const INPUT_MANIFEST_PATH = path.join(DOC, '845_GRID_ABLATION_INPUT_MANIFEST.json');
const CONTRACT_PATH = path.join(DOC, '844_GRID_ABLATION_FROZEN_CONTRACT.md');
const PROMPT_PATH = path.join(DOC, '846_CLAUDE_GRID_ABLATION_C0_PROMPT.md');
const CHECKPOINT_PATH = path.join(DOC, 'CURRENT_STAGE_CHECKPOINT.md');
const EXPECTED_INPUT_MANIFEST_SHA256 = 'ffaa8b7f4dc0569033e7f24238b46a61c2f0c4fc3369067bf21f72bdbac7e87c';
const EXPECTED_CONTRACT_SHA256 = 'ecef5161d249c01065d132f55d258a518c70c2f0961ee70b1c88711ff185a7bc';
const EXPECTED_PROMPT_SHA256 = '56799c8a6bf2ca65e2b53b195fe7bb028c9968e89d770da56bf481e463c1e573';
const CONTROL_IDENTITY = {
  fixtureId: 'grid-ablation-control-C0',
  cellId: 'fixed-eight-ablation-control',
  armId: 'ELG-C4-CONTROL',
} as const;
const SELF_FILES = [
  'backend/scripts/research/equity-leader-grid-backtest/grid-ablation/metrics.ts',
  'backend/scripts/research/equity-leader-grid-backtest/grid-ablation/independent-audit.ts',
  'backend/scripts/research/equity-leader-grid-backtest/grid-ablation/run.ts',
];

let producerInvocationCount = 0;
let producerImported = false;

/**
 * GA07: the offline sandbox boundary is checked before ANY write and before ANY producer
 * import.  The paths are fixed; an environment override can never move the boundary.
 */
export function assertOfflineSandbox(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): void {
  requireOk(env.FAMS_RESEARCH_SANDBOX === 'offline-v1', 'SANDBOX_MARKER_REQUIRED', String(env.FAMS_RESEARCH_SANDBOX));
  requireOk(cwd === '/repo/backend', 'SANDBOX_CWD_REQUIRED', cwd);
  requireOk(env.FAMS_REPO_ROOT === undefined || env.FAMS_REPO_ROOT === '/repo', 'SANDBOX_REPO_OVERRIDE_FORBIDDEN', env.FAMS_REPO_ROOT);
  requireOk(env.FAMS_WORK_ROOT === undefined || env.FAMS_WORK_ROOT === '/work', 'SANDBOX_WORK_OVERRIDE_FORBIDDEN', env.FAMS_WORK_ROOT);
  requireOk(String(env.DATABASE_URL ?? '').includes('/work/'), 'SANDBOX_DATABASE_PATH_REQUIRED', String(env.DATABASE_URL));
  requireOk(fs.existsSync('/repo/backend'), 'SANDBOX_REPO_MISSING');
  requireOk(fs.existsSync('/work'), 'SANDBOX_WORK_MISSING');
}

function fail(code: string, detail?: string): never {
  throw new Error(detail ? `${code}:${detail}` : code);
}

function requireOk(ok: unknown, code: string, detail?: string): asserts ok {
  if (!ok) fail(code, detail);
}

function sha256Bytes(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function sha256File(file: string): string {
  return sha256Bytes(fs.readFileSync(file));
}

function readJson<T = any>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

function writeJsonExclusive(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, jsonReplacer, 2)}\n`, { flag: 'wx' });
}

/** Deep clone that keeps BigInt exact (JSON.parse(JSON.stringify(...)) would destroy it). */
function cloneExact<T>(value: T): T {
  if (typeof value === 'bigint') return value as unknown as T;
  if (Array.isArray(value)) return value.map((item) => cloneExact(item)) as unknown as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>)) {
      out[key] = cloneExact((value as Record<string, unknown>)[key]);
    }
    return out as unknown as T;
  }
  return value;
}

function canonicalJson(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(',')}}`;
}

function canonicalSha256(value: unknown): string {
  return sha256Bytes(canonicalJson(value));
}

/* ------------------------------------------------------------------ input gate */

/** Verify a sealed package: manifest identity, every file, the checksum set and the exact set. */
function validateSealedPackage(root: string, expectedManifestSha256: string): number {
  requireOk(
    sha256File(path.join(root, 'manifest.json')) === expectedManifestSha256,
    'SEALED_MANIFEST_CHANGED',
    root,
  );
  const manifest = readJson<any>(path.join(root, 'manifest.json'));
  requireOk(Array.isArray(manifest.files), 'SEALED_FILE_LIST_REQUIRED');
  const expected = new Map<string, string>();
  for (const file of manifest.files as any[]) {
    requireOk(
      typeof file.path === 'string' && !path.isAbsolute(file.path) && !file.path.split('/').some((part: string) => part === '..' || part === '.' || part === ''),
      'UNSAFE_SEALED_PATH',
    );
    requireOk(!expected.has(file.path) && file.path !== 'manifest.json' && file.path !== 'SHA256SUMS', 'DUPLICATE_SEALED_PATH');
    const bytes = fs.readFileSync(path.join(root, file.path));
    requireOk(bytes.length === Number(file.bytes) && sha256Bytes(bytes) === file.sha256, 'SEALED_PAYLOAD_CHANGED', file.path);
    expected.set(file.path, file.sha256);
  }
  expected.set('manifest.json', expectedManifestSha256);
  const lines = fs.readFileSync(path.join(root, 'SHA256SUMS'), 'utf8').trim().split('\n');
  const seen = new Set<string>();
  for (const line of lines) {
    const match = line.match(/^([a-f0-9]{64})  (.+)$/);
    requireOk(match && expected.get(match[2]) === match[1] && !seen.has(match[2]), 'CHECKSUM_SET_MISMATCH', line);
    seen.add(match[2]);
  }
  requireOk(seen.size === expected.size, 'CHECKSUM_SET_INCOMPLETE');
  const actual: string[] = [];
  const walk = (dir: string, relative = ''): void => {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      const rel = `${relative}${name}`;
      const stat = fs.lstatSync(file);
      requireOk(!stat.isSymbolicLink(), 'SEALED_SYMLINK_FORBIDDEN', rel);
      if (stat.isDirectory()) walk(file, `${rel}/`);
      else {
        requireOk(stat.isFile(), 'SEALED_NON_FILE', rel);
        actual.push(rel);
      }
    }
  };
  walk(root);
  requireOk(
    actual.length === expected.size + 1 && actual.every((name) => name === 'SHA256SUMS' || expected.has(name)),
    'SEALED_EXACT_SET_MISMATCH',
  );
  return expected.size;
}

interface InputGate {
  readonly manifest: any;
  readonly manifestSha256: string;
  readonly contractSha256: string;
  readonly promptSha256: string;
  readonly gridRoot: string;
  readonly gridManifestSha256: string;
  readonly gridFixtureSha256: string;
  readonly gridJournalSha256: string;
  readonly gridStateSha256: string;
  readonly rationalCashSha256: string;
  readonly sealedFileCount: number;
  readonly acceptedSourceCount: number;
  readonly receiptSha256: string;
  readonly rawRoot: string;
  readonly qualificationSha256: string;
}

function verifyInputs(): InputGate {
  const manifestSha256 = sha256File(INPUT_MANIFEST_PATH);
  requireOk(manifestSha256 === EXPECTED_INPUT_MANIFEST_SHA256, 'INPUT_MANIFEST_CHANGED');
  const manifest = readJson<any>(INPUT_MANIFEST_PATH);
  requireOk(manifest.contractSha256 === EXPECTED_CONTRACT_SHA256, 'MANIFEST_CONTRACT_BINDING_CHANGED');
  requireOk(
    manifest.promptSha256 === undefined || manifest.promptSha256 === EXPECTED_PROMPT_SHA256,
    'MANIFEST_PROMPT_BINDING_CHANGED',
  );
  const contractSha256 = sha256File(CONTRACT_PATH);
  requireOk(contractSha256 === EXPECTED_CONTRACT_SHA256, 'CONTRACT_CHANGED');
  const promptSha256 = sha256File(PROMPT_PATH);
  requireOk(promptSha256 === EXPECTED_PROMPT_SHA256, 'PROMPT_CHANGED');

  const gridRoot = path.join(REPO, manifest.gridRoot);
  const sealedFileCount = validateSealedPackage(gridRoot, manifest.gridManifestSha256);
  const gridFixtureSha256 = sha256File(path.join(gridRoot, 'real/fixture.json'));
  const gridJournalSha256 = sha256File(path.join(gridRoot, 'real/journal.json'));
  const gridStateSha256 = sha256File(path.join(gridRoot, 'real/final-state.json'));
  const rationalCashSha256 = sha256File(path.join(gridRoot, 'real/rational-cash.json'));
  requireOk(gridFixtureSha256 === manifest.gridFixtureSha256, 'GRID_FIXTURE_CHANGED');
  requireOk(gridJournalSha256 === manifest.gridJournalSha256, 'GRID_JOURNAL_CHANGED');
  requireOk(gridStateSha256 === manifest.gridStateSha256, 'GRID_STATE_CHANGED');
  requireOk(rationalCashSha256 === manifest.rationalCashSha256, 'GRID_RATIONAL_CASH_CHANGED');

  for (const source of manifest.acceptedSources as any[]) {
    const file = path.join(REPO, source.path);
    requireOk(fs.existsSync(file), 'ACCEPTED_SOURCE_MISSING', source.path);
    requireOk(sha256File(file) === source.sha256, 'ACCEPTED_SOURCE_CHANGED', source.path);
    if (source.byteLength !== undefined) {
      requireOk(fs.statSync(file).size === Number(source.byteLength), 'ACCEPTED_SOURCE_SIZE_CHANGED', source.path);
    }
    if (source.bytes !== undefined) {
      requireOk(fs.statSync(file).size === Number(source.bytes), 'ACCEPTED_SOURCE_SIZE_CHANGED', source.path);
    }
  }

  const receiptPath = path.join(REPO, manifest.gridReceipt.path);
  const receiptSha256 = sha256File(receiptPath);
  requireOk(receiptSha256 === manifest.gridReceipt.sha256, 'GRID_RECEIPT_CHANGED');
  const priorManifestPath = path.join(REPO, manifest.priorInputManifest.path);
  requireOk(sha256File(priorManifestPath) === manifest.priorInputManifest.sha256, 'PRIOR_INPUT_MANIFEST_CHANGED');

  const rawRoot = path.join(REPO, manifest.rawRoot);
  validateSealedPackage(rawRoot, manifest.rawManifestSha256);
  const qualificationRelative = findFileBySha(rawRoot, manifest.qualificationSha256);
  requireOk(qualificationRelative !== null, 'QUALIFICATION_NOT_FOUND_IN_RAW_ROOT');

  return {
    manifest,
    manifestSha256,
    contractSha256,
    promptSha256,
    gridRoot,
    gridManifestSha256: manifest.gridManifestSha256,
    gridFixtureSha256,
    gridJournalSha256,
    gridStateSha256,
    rationalCashSha256,
    sealedFileCount,
    acceptedSourceCount: (manifest.acceptedSources as any[]).length,
    receiptSha256,
    rawRoot,
    qualificationSha256: manifest.qualificationSha256,
  };
}

function findFileBySha(root: string, sha256: string): string | null {
  const manifest = readJson<any>(path.join(root, 'manifest.json'));
  for (const file of manifest.files as any[]) {
    if (file.sha256 === sha256) return file.path;
  }
  return null;
}

/* --------------------------------------------------------------- control fixture */

/** Collect every leaf path at which two JSON values differ. */
function differencePaths(left: unknown, right: unknown, prefix = ''): string[] {
  if (left === right) return [];
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return [prefix];
    const paths: string[] = [];
    for (let index = 0; index < left.length; index += 1) {
      paths.push(...differencePaths(left[index], right[index], `${prefix}[${index}]`));
    }
    return paths;
  }
  const leftIsObject = left !== null && typeof left === 'object';
  const rightIsObject = right !== null && typeof right === 'object';
  if (!leftIsObject || !rightIsObject) return [prefix];
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)]);
  const paths: string[] = [];
  for (const key of [...keys].sort()) {
    paths.push(...differencePaths(leftRecord[key], rightRecord[key], prefix === '' ? key : `${prefix}.${key}`));
  }
  return paths;
}

/** Build the control fixture: an exact copy of the grid fixture with three identity fields changed. */
export function buildControlFixture(gridFixture: any): any {
  const control = JSON.parse(JSON.stringify(gridFixture));
  control.fixtureId = CONTROL_IDENTITY.fixtureId;
  control.cellId = CONTROL_IDENTITY.cellId;
  control.armId = CONTROL_IDENTITY.armId;
  const paths = differencePaths(gridFixture, control);
  const expected = ['armId', 'cellId', 'fixtureId'];
  requireOk(
    paths.length === expected.length && expected.every((name) => paths.includes(name)),
    'CONTROL_FIXTURE_DELTA_NOT_EXACT',
    JSON.stringify(paths),
  );
  return control;
}

/** Assert that a candidate control fixture differs from the grid fixture in exactly three fields. */
export function assertExactControlDelta(gridFixture: any, candidate: any): string[] {
  const paths = differencePaths(gridFixture, candidate);
  const expected = ['armId', 'cellId', 'fixtureId'];
  requireOk(
    paths.length === expected.length && expected.every((name) => paths.includes(name)),
    'CONTROL_FIXTURE_DELTA_NOT_EXACT',
    JSON.stringify(paths),
  );
  requireOk(candidate.fixtureId === CONTROL_IDENTITY.fixtureId, 'CONTROL_FIXTURE_ID_WRONG');
  requireOk(candidate.cellId === CONTROL_IDENTITY.cellId, 'CONTROL_CELL_ID_WRONG');
  requireOk(candidate.armId === CONTROL_IDENTITY.armId, 'CONTROL_ARM_ID_WRONG');
  return paths;
}

/* ------------------------------------------------------------------- producer */

async function runProducer(
  fixture: any,
  rationalCash: any,
  capture?: (partial: { journal: any; state: any; error?: string }) => void,
): Promise<{ journal: any; state: any }> {
  producerImported = true;
  producerInvocationCount += 1;
  const projector = await import(
    '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.js'
  );
  const producer = await import(
    '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/rational-cash-v1/producer-session.js'
  );
  const work = projector.e3InitialWorking(fixture);
  try {
  producer.e3EmitGenesis(work, fixture);
  const rules = new Map(
    fixture.sessions.map((session: any) => [
      session.sessionDate,
      new Map(Object.entries(fixture.quantityRulesBySession[session.sessionIndex])),
    ]),
  );
    for (const session of fixture.sessions) {
      producer.e3RunSession(work, fixture, session, rules as any, rationalCash);
    }
    const state = projector.e3ProjectState(work);
    return { journal: { fixtureId: fixture.fixtureId, events: work.events }, state };
  } catch (error) {
    // GA02: hand the partial originals to the caller before rethrowing.
    let partialState: any = null;
    try {
      partialState = projector.e3ProjectState(work);
    } catch {
      partialState = null;
    }
    capture?.({ journal: { fixtureId: fixture.fixtureId, events: work.events }, state: partialState, error: String(error) });
    throw error;
  }
}

/* ------------------------------------------------------------------- receipt */

/** The current stage block of the checkpoint: from its own heading to the next heading. */
export function currentStageBlock(checkpointText: string): { text: string; fields: Map<string, string> } {
  const start = checkpointText.indexOf('## 当前同池网格增量诊断');
  requireOk(start >= 0, 'CHECKPOINT_CURRENT_BLOCK_MISSING');
  const next = checkpointText.indexOf('\n## ', start + 1);
  const text = next < 0 ? checkpointText.slice(start) : checkpointText.slice(start, next);
  const fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*-\s*([A-Za-z0-9_]+)\s*[:：]\s*(.*)$/);
    if (!match) continue;
    fields.set(match[1], match[2].trim().replace(/^`|`$/g, ''));
  }
  return { text, fields };
}

/** The kernel mount root of the current /work mount, read from /proc/self/mountinfo. */
export function workMountRootFromMountInfo(mountInfo: string): string | null {
  for (const line of mountInfo.split('\n')) {
    const parts = line.split(' ');
    if (parts.length < 5) continue;
    if (parts[4] === '/work') return parts[3];
  }
  return null;
}

export interface ControlAuthorization {
  readonly receipt: any;
  readonly receiptPath: string;
  readonly receiptSha256: string;
  readonly jobId: string;
  readonly workMountRoot: string;
}

export interface AuthorizationContext {
  readonly checkpointText: string;
  readonly receiptAbsolutePath: string;
  readonly receiptFileSha256: string;
  readonly receipt: any;
  readonly mountRoot: string | null;
  readonly nowMs: number;
  readonly stageId: string;
  readonly sourceSha256: ReadonlyMap<string, string>;
  readonly inputSha256: ReadonlyMap<string, string>;
}

/**
 * GA01: the authorisation decision is a pure function of an injected context so it can be
 * exercised with positive and negative cases without touching the real checkpoint.
 */
export function evaluateControlAuthorization(context: AuthorizationContext): { ok: true; authorization: ControlAuthorization } | { ok: false; code: string; detail: string } {
  const deny = (code: string, detail = ''): { ok: false; code: string; detail: string } => ({ ok: false, code, detail });
  let block: { text: string; fields: Map<string, string> };
  try {
    block = currentStageBlock(context.checkpointText);
  } catch (error) {
    return deny('CHECKPOINT_CURRENT_BLOCK_MISSING', String(error));
  }
  const fields = block.fields;
  const stage = fields.get('stage') ?? '';
  if (!stage.startsWith(context.stageId)) return deny('CHECKPOINT_STAGE_MISMATCH', stage);
  const receiptPath = fields.get('controlExecutionReceiptPath');
  const receiptSha = fields.get('controlExecutionReceiptSha256');
  const state = fields.get('controlExecutionState');
  const remaining = fields.get('controlProducerRemaining');
  if (!receiptPath || !receiptSha) return deny('CHECKPOINT_CONTROL_RECEIPT_NOT_BOUND', `path=${receiptPath} sha=${receiptSha}`);
  if (state !== 'RESERVED') return deny('CHECKPOINT_CONTROL_STATE_NOT_RESERVED', String(state));
  if (remaining !== '1') return deny('CHECKPOINT_CONTROL_BUDGET_NOT_ONE', String(remaining));
  if (context.receiptFileSha256 !== receiptSha) return deny('CONTROL_RECEIPT_HASH_MISMATCH', context.receiptFileSha256);
  const receipt = context.receipt;
  if (receipt === null || typeof receipt !== 'object') return deny('CONTROL_RECEIPT_MISSING');
  if (receipt.stageId !== context.stageId) return deny('CONTROL_RECEIPT_STAGE_MISMATCH', String(receipt.stageId));
  if (receipt.attempt !== 'C0') return deny('CONTROL_RECEIPT_ATTEMPT_MISMATCH', String(receipt.attempt));
  if (receipt.controller !== 'Codex') return deny('CONTROL_RECEIPT_CONTROLLER_INVALID', String(receipt.controller));
  if (receipt.authorization !== 'ONE_CONTROL_PRODUCER_EXECUTION') return deny('CONTROL_RECEIPT_AUTHORIZATION_INVALID', String(receipt.authorization));
  if (!receipt.controlIdentity || receipt.controlIdentity.fixtureId !== CONTROL_IDENTITY.fixtureId || receipt.controlIdentity.cellId !== CONTROL_IDENTITY.cellId || receipt.controlIdentity.armId !== CONTROL_IDENTITY.armId) {
    return deny('CONTROL_RECEIPT_IDENTITY_MISMATCH', JSON.stringify(receipt.controlIdentity ?? null));
  }
  if (!receipt.budget || receipt.budget.controlProducerRemaining !== 1) {
    return deny('CONTROL_RECEIPT_BUDGET_EXHAUSTED', JSON.stringify(receipt.budget ?? null));
  }
  const expiresAt = Date.parse(String(receipt.expiresAt));
  if (!Number.isFinite(expiresAt)) return deny('CONTROL_RECEIPT_EXPIRED', String(receipt.expiresAt));
  if (expiresAt <= context.nowMs) return deny('CONTROL_RECEIPT_EXPIRED', String(receipt.expiresAt));
  if (!Array.isArray(receipt.sources)) return deny('CONTROL_RECEIPT_SOURCE_SET_MISSING');
  for (const source of receipt.sources as any[]) {
    const expected = context.sourceSha256.get(String(source.path));
    if (expected === undefined) return deny('CONTROL_RECEIPT_SOURCE_UNKNOWN', String(source.path));
    if (expected !== source.sha256) return deny('CONTROL_RECEIPT_SOURCE_HASH_MISMATCH', String(source.path));
  }
  for (const name of SELF_FILES) {
    if (!(receipt.sources as any[]).some((source: any) => source.path === name)) {
      return deny('CONTROL_RECEIPT_SOURCE_SET_INCOMPLETE', name);
    }
  }
  const inputs = receipt.inputs ?? {};
  for (const [key, expected] of context.inputSha256) {
    if (inputs[key] !== expected) return deny('CONTROL_RECEIPT_INPUT_HASH_MISMATCH', key);
  }
  if (context.mountRoot === null) return deny('WORK_MOUNT_ROOT_UNAVAILABLE');
  if (receipt.expectedWorkMountRoot !== context.mountRoot) {
    return deny('CONTROL_RECEIPT_JOB_ROOT_MISMATCH', `${String(receipt.expectedWorkMountRoot)} != ${context.mountRoot}`);
  }
  const jobId = path.basename(context.mountRoot);
  if (receipt.expectedJobId !== jobId) return deny('CONTROL_RECEIPT_JOB_ID_MISMATCH', `${String(receipt.expectedJobId)} != ${jobId}`);
  return {
    ok: true,
    authorization: {
      receipt,
      receiptPath: context.receiptAbsolutePath,
      receiptSha256: context.receiptFileSha256,
      jobId,
      workMountRoot: context.mountRoot,
    },
  };
}

function authorizeControl(gate: InputGate): ControlAuthorization {
  const checkpointText = fs.readFileSync(CHECKPOINT_PATH, 'utf8');
  const block = currentStageBlock(checkpointText);
  const receiptRelative = block.fields.get('controlExecutionReceiptPath');
  requireOk(receiptRelative !== undefined, 'CHECKPOINT_CONTROL_RECEIPT_NOT_BOUND');
  const absolute = path.isAbsolute(receiptRelative) ? receiptRelative : path.join(REPO, receiptRelative);
  requireOk(fs.existsSync(absolute), 'CONTROL_RECEIPT_MISSING', absolute);
  const receiptSha256 = sha256File(absolute);
  let receipt: any = null;
  try {
    receipt = readJson<any>(absolute);
  } catch {
    receipt = null;
  }
  const sourceSha256 = new Map<string, string>();
  for (const name of SELF_FILES) sourceSha256.set(name, sha256File(path.join(REPO, name)));
  const inputSha256 = new Map<string, string>([
    ['gridManifestSha256', gate.gridManifestSha256],
    ['gridFixtureSha256', gate.gridFixtureSha256],
    ['gridJournalSha256', gate.gridJournalSha256],
    ['gridStateSha256', gate.gridStateSha256],
    ['rationalCashSha256', gate.rationalCashSha256],
    ['contractSha256', gate.contractSha256],
    ['inputManifestSha256', gate.manifestSha256],
  ]);
  const mountRoot = workMountRootFromMountInfo(fs.readFileSync('/proc/self/mountinfo', 'utf8'));
  const verdict = evaluateControlAuthorization({
    checkpointText,
    receiptAbsolutePath: absolute,
    receiptFileSha256: receiptSha256,
    receipt,
    mountRoot,
    nowMs: Date.now(),
    stageId: gate.manifest.stageId,
    sourceSha256,
    inputSha256,
  });
  requireOk(verdict.ok, verdict.ok ? '' : verdict.code, verdict.ok ? '' : verdict.detail);
  return verdict.authorization;
}

/** GA01: the consumption is written with `wx` BEFORE the producer is imported or called. */
function consumeControlOnce(authorization: ControlAuthorization): string {
  const consumptionPath = path.join(WORK, 'control-consumption', `${authorization.receiptSha256}.json`);
  fs.mkdirSync(path.dirname(consumptionPath), { recursive: true });
  try {
    fs.writeFileSync(
      consumptionPath,
      `${JSON.stringify(
        {
          receiptSha256: authorization.receiptSha256,
          jobId: authorization.jobId,
          workMountRoot: authorization.workMountRoot,
          consumedAt: new Date().toISOString(),
          gridProducerInvocations: 0,
          network: 0,
        },
        null,
        2,
      )}\n`,
      { flag: 'wx' },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      fail('CONTROL_CONSUMPTION_ALREADY_RECORDED', consumptionPath);
    }
    throw error;
  }
  return consumptionPath;
}

/* -------------------------------------------------------- paired arm boundary */

interface ArmBundle {
  readonly fixture: any;
  readonly journal: any;
  readonly state: any;
  readonly rationalCash: any;
}

function loadTrustedGridArm(gate: InputGate): ArmBundle {
  const root = gate.gridRoot;
  return {
    fixture: readJson<any>(path.join(root, 'real/fixture.json')),
    journal: readJson<any>(path.join(root, 'real/journal.json')),
    state: readJson<any>(path.join(root, 'real/final-state.json')),
    rationalCash: readJson<any>(path.join(root, 'real/rational-cash.json')),
  };
}

/** The control arm is read from the frozen layout: <root>/control/{fixture,journal,final-state,rational-cash}.json */
function loadControlArm(controlRoot: string, gate: InputGate): ArmBundle {
  const manifestPath = path.join(controlRoot, 'manifest.json');
  requireOk(fs.existsSync(manifestPath), 'CONTROL_ROOT_MANIFEST_MISSING', manifestPath);
  const manifest = readJson<any>(manifestPath);
  requireOk(
    manifest.trustedGridManifestSha256 === gate.gridManifestSha256,
    'CONTROL_ROOT_TRUSTED_GRID_MISMATCH',
    String(manifest.trustedGridManifestSha256),
  );
  validateSealedPackage(controlRoot, sha256File(manifestPath));
  const bundle: ArmBundle = {
    fixture: readJson<any>(path.join(controlRoot, 'control/fixture.json')),
    journal: readJson<any>(path.join(controlRoot, 'control/journal.json')),
    state: readJson<any>(path.join(controlRoot, 'control/final-state.json')),
    rationalCash: readJson<any>(path.join(controlRoot, 'control/rational-cash.json')),
  };
  return bundle;
}

/**
 * GA03: one read-only validation boundary shared by control, analyze and sealed readback.
 * The grid arm always comes from the 845 trusted root; the control arm must differ from it
 * in exactly the three identity fields and must carry the identical cash side table.
 */
async function validatePairedArms(gate: InputGate, grid: ArmBundle, control: ArmBundle): Promise<string[]> {
  const findings: string[] = [];
  try {
    assertExactControlDelta(grid.fixture, control.fixture);
  } catch (error) {
    findings.push(`CONTROL_FIXTURE_DELTA:${String(error)}`);
  }
  if (canonicalSha256(grid.rationalCash) !== canonicalSha256(control.rationalCash)) {
    findings.push('CONTROL_SIDE_TABLE_DIFFERS');
  }
  const verifier = await import('../fixed-pool-rational/verify.js');
  for (const [name, arm] of [['grid', grid], ['control', control]] as [string, ArmBundle][]) {
    const events = arm.journal.events as readonly any[];
    for (const event of events) {
      if (String(event.fixtureId) !== String(arm.fixture.fixtureId)) {
        findings.push(`${name.toUpperCase()}_JOURNAL_FIXTURE_ID_MISMATCH`);
        break;
      }
    }
    try {
      const verification = verifier.verify(arm.fixture, events, arm.state, arm.rationalCash);
      if (!verification.ok) findings.push(`${name.toUpperCase()}_INDEPENDENT_REPLAY_FAILED`);
      const conservation = verification.cashShareConservation as any;
      if (conservation && conservation.allDailyErrorsZero === false) findings.push(`${name.toUpperCase()}_CASH_SHARE_CONSERVATION_FAILED`);
      if (Number(conservation?.finalCashErrorFen ?? 0) !== 0) findings.push(`${name.toUpperCase()}_FINAL_CASH_ERROR`);
    } catch (error) {
      findings.push(`${name.toUpperCase()}_VERIFICATION_ERROR:${String(error)}`);
    }
  }
  return findings;
}

/* ---------------------------------------------------------------- control mode */

async function runControl(receiptPath: string | undefined, gate: InputGate): Promise<any> {
  assertOfflineSandbox();
  const authorization = authorizeControl(gate);
  if (receiptPath !== undefined) {
    const given = path.isAbsolute(receiptPath) ? receiptPath : path.join(REPO, receiptPath);
    requireOk(given === authorization.receiptPath, 'CONTROL_RECEIPT_PATH_MISMATCH', given);
  }
  // GA01: consume the single execution BEFORE the producer is imported or called.
  consumeControlOnce(authorization);

  const grid = loadTrustedGridArm(gate);
  const controlFixture = buildControlFixture(grid.fixture);
  const outRoot = path.join(WORK, 'control-root');
  const controlDir = path.join(outRoot, 'control');
  const capturePartial = (partial: { journal: any; state: any; error?: string }): void => {
    try {
      writeJsonExclusive(path.join(controlDir, 'partial-journal.json'), partial.journal);
    } catch {
      /* best effort */
    }
    try {
      writeJsonExclusive(path.join(controlDir, 'partial-state.json'), partial.state);
    } catch {
      /* best effort */
    }
    try {
      writeJsonExclusive(path.join(controlDir, 'partial-error.json'), { error: partial.error ?? null, at: new Date().toISOString() });
    } catch {
      /* best effort */
    }
  };

  writeJsonExclusive(path.join(controlDir, 'fixture.json'), controlFixture);
  writeJsonExclusive(path.join(controlDir, 'rational-cash.json'), grid.rationalCash);
  let run: { journal: any; state: any } | null = null;
  try {
    run = await runProducer(controlFixture, grid.rationalCash, capturePartial);
  } catch (error) {
    // GA02: the partial originals and the error are already on disk; the consumption stands.
    fail('CONTROL_PRODUCER_FAILED', String(error));
  }
  if (run === null) fail('CONTROL_PRODUCER_FAILED', 'no producer result');

  // GA02: the economic originals are persisted BEFORE any verification can fail.
  writeJsonExclusive(path.join(controlDir, 'journal.json'), run.journal);
  writeJsonExclusive(path.join(controlDir, 'final-state.json'), run.state);

  // GA02: the full independent replay evidence is stored BEFORE the strict verification.
  const replayModule = await import(
    '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.js'
  );
  const replay = replayModule.v3ReplayJournal(controlFixture, run.journal.events, grid.rationalCash);
  writeJsonExclusive(path.join(controlDir, 'independent-replay-evidence.json'), replay);

  const controlArm: ArmBundle = {
    fixture: controlFixture,
    journal: run.journal,
    state: run.state,
    rationalCash: grid.rationalCash,
  };
  const findings = await validatePairedArms(gate, grid, controlArm);

  const gridReport = computeArmReport({ fixture: grid.fixture, events: grid.journal.events, state: grid.state });
  const controlReport = computeArmReport({ fixture: controlFixture, events: run.journal.events, state: run.state });
  const paired = computePairedReport(gridReport, controlReport);
  const armFindings = [
    ...auditReport(gridReport, { fixture: grid.fixture, events: grid.journal.events, state: grid.state }),
    ...auditReport(controlReport, { fixture: controlFixture, events: run.journal.events, state: run.state }),
  ];
  const pairedFindings = auditPairedReport({
    report: { grid: gridReport, control: controlReport, paired },
    grid: { fixture: grid.fixture, events: grid.journal.events, state: grid.state },
    control: { fixture: controlFixture, events: run.journal.events, state: run.state },
  });
  const mandatory = [
    ...findings,
    ...armFindings.map((finding) => `${finding.field}:${finding.expected}!=${finding.actual}`),
    ...pairedFindings.map((finding) => `${finding.field}:${finding.expected}!=${finding.actual}`),
  ];
  const report = {
    schemaVersion: 'elg.grid-ablation.report.v2',
    stageId: gate.manifest.stageId,
    attempt: 'C0',
    mode: 'control',
    controlIdentity: {
      fixtureId: controlFixture.fixtureId,
      cellId: controlFixture.cellId,
      armId: controlFixture.armId,
      deltaPaths: differencePaths(grid.fixture, controlFixture),
      gridManifestSha256: gate.gridManifestSha256,
      receiptSha256: authorization.receiptSha256,
      jobId: authorization.jobId,
      workMountRoot: authorization.workMountRoot,
    },
    replay: { ok: replay.ok, failedCheckIds: replay.failedCheckIds, verifiedBoundaryCount: replay.verifiedBoundaryCount },
    grid: gridReport,
    control: controlReport,
    paired,
    auditFindings: [...armFindings, ...pairedFindings],
    economicFindings: findings,
    mandatoryFailures: mandatory,
    qualifications: {
      formalDataReady: false,
      pitQualified: false,
      completeCorporateActions: false,
      alphaQualified: false,
      forwardEvidence: false,
      productionEligible: false,
    },
  };
  writeJsonExclusive(path.join(outRoot, 'report.json'), report);
  writeSealedLayout(outRoot, controlDir, gate);
  // GA04: a mandatory failure is preserved on disk and exits non-zero.
  if (mandatory.length > 0) process.exitCode = 3;
  return report;
}

/** The frozen sealed layout: control/* plus report.json, manifest.json and SHA256SUMS. */
function writeSealedLayout(outRoot: string, controlDir: string, gate: InputGate): void {
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const add = (relative: string): void => {
    const absolute = path.join(outRoot, relative);
    files.push({ path: relative, bytes: fs.statSync(absolute).size, sha256: sha256File(absolute) });
  };
  add('control/fixture.json');
  add('control/journal.json');
  add('control/final-state.json');
  add('control/rational-cash.json');
  add('control/independent-replay-evidence.json');
  add('report.json');
  const manifest = {
    schemaVersion: 'elg.grid-ablation.sealed.v1',
    stageId: gate.manifest.stageId,
    layout: 'control/{fixture,journal,final-state,rational-cash}.json + report.json',
    trustedGridManifestSha256: gate.gridManifestSha256,
    controlIdentity: CONTROL_IDENTITY,
    files,
  };
  fs.writeFileSync(path.join(outRoot, 'manifest.json'), `${JSON.stringify(manifest, jsonReplacer, 2)}\n`, { flag: 'wx' });
  const sums = files
    .map((file) => `${file.sha256}  ${file.path}`)
    .concat([`${sha256File(path.join(outRoot, 'manifest.json'))}  manifest.json`])
    .join('\n');
  fs.writeFileSync(path.join(outRoot, 'SHA256SUMS'), `${sums}\n`, { flag: 'wx' });
}

/* --------------------------------------------------------------- analyze mode */

async function runAnalyze(gate: InputGate, controlRoot: string | undefined): Promise<any> {
  assertOfflineSandbox();
  // GA03: the grid arm always comes from the 845 trusted root; no alternative grid root.
  const grid = loadTrustedGridArm(gate);
  const gridReport = computeArmReport({ fixture: grid.fixture, events: grid.journal.events, state: grid.state });
  const armFindings = auditReport(gridReport, { fixture: grid.fixture, events: grid.journal.events, state: grid.state });
  const findings: string[] = armFindings.map((finding) => `${finding.field}:${finding.expected}!=${finding.actual}`);
  let paired: any = null;
  let controlReport: ArmReport | null = null;
  let pairedFindings: any[] = [];
  if (controlRoot !== undefined) {
    const control = loadControlArm(controlRoot, gate);
    findings.push(...(await validatePairedArms(gate, grid, control)));
    controlReport = computeArmReport({
      fixture: control.fixture,
      events: control.journal.events,
      state: control.state,
    });
    paired = computePairedReport(gridReport, controlReport);
    pairedFindings = auditPairedReport({
      report: { grid: gridReport, control: controlReport, paired },
      grid: { fixture: grid.fixture, events: grid.journal.events, state: grid.state },
      control: { fixture: control.fixture, events: control.journal.events, state: control.state },
    });
    findings.push(...pairedFindings.map((finding) => `${finding.field}:${finding.expected}!=${finding.actual}`));
  }
  const report = {
    schemaVersion: 'elg.grid-ablation.report.v2',
    stageId: gate.manifest.stageId,
    attempt: 'C0',
    mode: 'analyze',
    gridRoot: gate.gridRoot,
    controlRoot: controlRoot ?? null,
    grid: gridReport,
    control: controlReport,
    paired,
    auditFindings: [...armFindings, ...pairedFindings],
    economicFindings: findings,
    mandatoryFailures: findings,
    qualifications: {
      formalDataReady: false,
      pitQualified: false,
      completeCorporateActions: false,
      alphaQualified: false,
      forwardEvidence: false,
      productionEligible: false,
    },
  };
  writeJsonExclusive(path.join(WORK, 'grid-ablation-analyze.json'), report);
  // GA04: a mandatory failure is preserved on disk and exits non-zero.
  if (findings.length > 0) process.exitCode = 3;
  return report;
}

/* -------------------------------------------------------------- readback mode */

/**
 * GA03: the sealed-only readback validates the whole stored paired report: both arms,
 * the net increment, the decomposition, every daily delta, the dates and the denominators.
 */
export async function verifyPairedSealedRoot(root: string, manifestSha256: string, gate: InputGate): Promise<any> {
  assertOfflineSandbox();
  requireOk(/^[a-f0-9]{64}$/.test(manifestSha256), 'READBACK_MANIFEST_SHA_INVALID');
  requireOk(!producerImported, 'READBACK_PRODUCER_MUST_NOT_BE_IMPORTED');
  validateSealedPackage(root, manifestSha256);
  const grid = loadTrustedGridArm(gate);
  if (path.resolve(root) === path.resolve(gate.gridRoot)) {
    requireOk(manifestSha256===gate.gridManifestSha256,'READBACK_GRID_HASH_MISMATCH');
    const gridReport=computeArmReport({fixture:grid.fixture,events:grid.journal.events,state:grid.state});
    const findings=auditReport(gridReport,{fixture:grid.fixture,events:grid.journal.events,state:grid.state});
    return {schemaVersion:'elg.grid-ablation.readback.v2',root,manifestSha256,producerImported:false,mode:'grid-single-arm',
      report:gridReport,auditFindings:findings,mandatoryFailures:findings};
  }
  const control=loadControlArm(root,gate);
  const stored=readJson<any>(path.join(root,'report.json'));
  const findings=await validatePairedArms(gate,grid,control);
  if(!stored.qualifications || ['formalDataReady','pitQualified','completeCorporateActions','alphaQualified','forwardEvidence','productionEligible'].some(k=>stored.qualifications[k]!==false)) findings.push('STORED_QUALIFICATION_BOUNDARY_INVALID');
  const auditFindings=auditPairedReport({report:stored,grid:{fixture:grid.fixture,events:grid.journal.events,state:grid.state},
    control:{fixture:control.fixture,events:control.journal.events,state:control.state}});
  findings.push(...auditFindings.map(f=>`${f.field}:${f.expected}!=${f.actual}`));
  if(stored.mandatoryFailures?.length!==0 || stored.auditFindings?.length!==0 || stored.economicFindings?.length!==0)
    findings.push('STORED_REPORT_NOT_CLEAN');
  const replay=readJson<any>(path.join(root,'control/independent-replay-evidence.json'));
  if(replay.ok!==true || replay.failedCheckIds?.length!==0 || replay.verifiedBoundaryCount!==control.fixture.sessions.length)
    findings.push('STORED_REPLAY_NOT_COMPLETE');
  return {schemaVersion:'elg.grid-ablation.readback.v2',root,manifestSha256,producerImported:false,mode:'paired',
    storedReportSha256:sha256File(path.join(root,'report.json')),auditFindings,economicFindings:findings,mandatoryFailures:findings};
}

async function runReadback(root: string, manifestSha256: string): Promise<any> {
  const readback=await verifyPairedSealedRoot(root,manifestSha256,verifyInputs());
  writeJsonExclusive(path.join(WORK,'grid-ablation-readback.json'),readback);
  if(readback.mandatoryFailures.length>0) process.exitCode=3;
  return readback;
}

/* --------------------------------------------------------- synthetic fixtures */

const SYNTHETIC_SYMBOLS = [
  'sh.600000',
  'sh.600276',
  'sh.600519',
  'sh.601318',
  'sz.000001',
  'sz.000002',
  'sz.000651',
  'sz.300750',
];

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** 161 synthetic trading dates with the frozen first and last calendar day. */
function syntheticDates(): string[] {
  const all: string[] = [];
  const cursor = new Date('2026-03-03T00:00:00Z');
  const end = new Date('2026-10-28T00:00:00Z');
  while (cursor.getTime() <= end.getTime()) {
    all.push(isoDate(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  requireOk(all.length > 161, 'SYNTHETIC_CALENDAR_TOO_SHORT');
  const middle: number[] = [];
  for (let index = 1; index < all.length - 1; index += 1) {
    if (index % 4 !== 0) middle.push(index);
  }
  while (middle.length > 159) middle.pop();
  while (middle.length < 159) middle.unshift(1);
  return [all[0], ...middle.map((index) => all[index]), all[all.length - 1]];
}

/** A fully synthetic qualification: no real price, calendar or corporate action is reused. */
function buildSyntheticQualification(): any {
  const dates = syntheticDates();
  let seed = 20261113;
  const nextRandom = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const factsByRequest: Record<string, any> = {};
  factsByRequest['synthetic/trade-dates'] = {
    method: 'query_trade_dates',
    fields: ['calendar_date', 'is_trading_day'],
    rows: dates.map((date) => ({
      values: [date, '1'],
      sourceRefs: { kind: 'SYNTHETIC_ENGINEERING', observedAt: '2026-11-13T00:00:00Z', rowSha256: 'a'.repeat(64) },
    })),
  };
  factsByRequest['synthetic/basics'] = {
    method: 'query_stock_basic',
    fields: ['code', 'ipoDate'],
    rows: SYNTHETIC_SYMBOLS.map((code) => ({
      values: [code, '19990101'],
      sourceRefs: { kind: 'SYNTHETIC_ENGINEERING', observedAt: '2026-11-13T00:00:00Z', rowSha256: 'b'.repeat(64) },
    })),
  };
  const barFields = [
    'date',
    'code',
    'open',
    'high',
    'low',
    'close',
    'preclose',
    'volume',
    'amount',
    'adjustflag',
    'turn',
    'tradestatus',
    'pctChg',
    'isST',
  ];
  const bars: any[] = [];
  for (const symbol of SYNTHETIC_SYMBOLS) {
    let previousClose = 1000 + Math.floor(nextRandom() * 200);
    for (const date of dates) {
      const drift = Math.floor((nextRandom() - 0.48) * 40);
      const close = Math.max(100, previousClose + drift);
      const open = Math.max(100, close - Math.floor(nextRandom() * 6));
      const high = close + Math.floor(nextRandom() * 6);
      const low = Math.min(open, close) - Math.floor(nextRandom() * 6);
      const volume = 1000000 + Math.floor(nextRandom() * 1000000);
      bars.push({
        values: [
          date,
          symbol,
          (open / 100).toFixed(2),
          (high / 100).toFixed(2),
          (low / 100).toFixed(2),
          (close / 100).toFixed(2),
          (previousClose / 100).toFixed(2),
          String(volume),
          String(volume * close),
          '3',
          '1.00',
          '1',
          '0.00',
          '0',
        ],
        sourceRefs: {
          kind: 'SYNTHETIC_ENGINEERING',
          observedAt: '2026-11-13T00:00:00Z',
          rowSha256: 'c'.repeat(64),
        },
      });
      previousClose = close;
    }
  }
  factsByRequest['synthetic/bars'] = { method: 'query_history_k_data_plus', fields: barFields, rows: bars };

  const dividendFields = [
    'code',
    'dividPlanAnnounceDate',
    'dividRegistDate',
    'dividOperateDate',
    'dividPayDate',
    'dividCashPsBeforeTax',
    'dividStocksPs',
  ];
  const dividendRows: any[] = [];
  const dividendPlan: [number, number, string][] = [
    [30, 31, '0.20'],
    [45, 46, '0.35'],
    [70, 71, '0.12'],
    [100, 101, '0.50'],
  ];
  for (const [exIndex, payIndex, amount] of dividendPlan) {
    dividendRows.push({
      values: [
        SYNTHETIC_SYMBOLS[dividendRows.length % SYNTHETIC_SYMBOLS.length],
        dates[exIndex - 4],
        dates[exIndex - 1],
        dates[exIndex],
        dates[payIndex],
        amount,
        '0.000000',
      ],
      sourceRefs: {
        kind: 'SYNTHETIC_ENGINEERING',
        observedAt: '2026-11-13T00:00:00Z',
        rowSha256: 'd'.repeat(64),
      },
    });
  }
  factsByRequest['synthetic/dividends'] = {
    method: 'query_dividend_data',
    fields: dividendFields,
    rows: dividendRows,
  };
  return { factsByRequest };
}

function sliceFixture(fixture: any, sessions: number): any {
  const sliced = JSON.parse(JSON.stringify(fixture));
  sliced.sessions = sliced.sessions.slice(0, sessions);
  const rules: Record<string, unknown> = {};
  for (let index = 0; index < sessions; index += 1) rules[String(index)] = sliced.quantityRulesBySession[String(index)];
  sliced.quantityRulesBySession = rules;
  return sliced;
}

/* ------------------------------------------------------------------ unit mode */

interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

async function runUnitTests(): Promise<{ checks: Check[]; failed: number }> {
  const checks: Check[] = [];
  const test = (name: string, ok: boolean, detail = ''): void => {
    checks.push({ name, ok, detail });
  };
  const rejects = (fn: () => unknown): boolean => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };

  const caller = await import('../fixed-pool-rational/caller.js');
  const verifier = await import('../fixed-pool-rational/verify.js');

  // ---- synthetic fixture -----------------------------------------------------------
  const synthetic = buildSyntheticQualification();
  const built = caller.build(synthetic, 'f'.repeat(64));
  const fixture = built.fixture as any;
  // The accepted grid fixture carries the per-session quantity rules inside the fixture.
  fixture.quantityRulesBySession = built.quantityRulesBySession;
  test('synthetic fixture has 142 sessions', fixture.sessions.length === 142, String(fixture.sessions.length));
  test('synthetic fixture uses no real price', fixture.sessions[0].symbolFacts.every((fact: any) => fact.rawCloseFen > 0));

  // ---- exact control delta ----------------------------------------------------------
  const controlFixture = buildControlFixture(fixture);
  let deltaPaths: string[] = [];
  try {
    deltaPaths = assertExactControlDelta(fixture, controlFixture);
  } catch (error) {
    test('control delta is exactly three identity fields', false, String(error));
  }
  test(
    'control delta is exactly three identity fields',
    deltaPaths.length === 3 && ['armId', 'cellId', 'fixtureId'].every((name) => deltaPaths.includes(name)),
    JSON.stringify(deltaPaths),
  );
  test(
    'control delta rejects a fee change',
    rejects(() => assertExactControlDelta(fixture, { ...controlFixture, costSliceId: '10bp' })),
  );
  test(
    'control delta rejects an initial cash change',
    rejects(() =>
      assertExactControlDelta(fixture, {
        ...controlFixture,
        initialization: { ...controlFixture.initialization, initialCashFen: 10000001 },
      }),
    ),
  );
  test(
    'control delta rejects a weight change',
    rejects(() => {
      const mutated = JSON.parse(JSON.stringify(controlFixture));
      mutated.sessions[0].sessionFact.symbolWeights[0].weightPpm = 130000;
      return assertExactControlDelta(fixture, mutated);
    }),
  );
  test(
    'control delta rejects a fact change',
    rejects(() => {
      const mutated = JSON.parse(JSON.stringify(controlFixture));
      mutated.sessions[3].symbolFacts[0].rawCloseFen += 1;
      return assertExactControlDelta(fixture, mutated);
    }),
  );
  test(
    'control delta rejects a rule change',
    rejects(() => {
      const mutated = JSON.parse(JSON.stringify(controlFixture));
      mutated.quantityRulesBySession['5']['sh.600000'].minBuyQty = 1;
      return assertExactControlDelta(fixture, mutated);
    }),
  );

  // ---- minimal control end to end ----------------------------------------------------
  const minimal = sliceFixture(controlFixture, 8);
  const minimalRun = await runProducer(minimal, built.rationalCash);
  const minimalVerification = verifier.verify(minimal, minimalRun.journal.events, minimalRun.state, built.rationalCash);
  test('minimal control replay verifies', minimalVerification.ok === true);
  test(
    'minimal control produces no tactical fill',
    minimalRun.state.fills.every((fill: any) => fill.sleeve !== 'tactical'),
  );
  test(
    'minimal control produces no tactical chain',
    minimalRun.state.chains.every((chain: any) => chain.sleeve !== 'tactical'),
  );
  const minimalReport = computeArmReport({
    fixture: minimal,
    events: minimalRun.journal.events,
    state: minimalRun.state,
  });
  test('minimal control PnL identity closes to the fen', minimalReport.decomposition.identityFen === 0, String(minimalReport.decomposition.identityFen));
  test('minimal control independent audit agrees', auditReport(minimalReport, {
    fixture: minimal,
    events: minimalRun.journal.events,
    state: minimalRun.state,
  }).length === 0);

  // ---- full 142 session synthetic, both arms -----------------------------------------
  const gridRun = await runProducer(fixture, built.rationalCash);
  const gridVerification = verifier.verify(fixture, gridRun.journal.events, gridRun.state, built.rationalCash);
  test('synthetic grid replay verifies', gridVerification.ok === true);
  const controlRun = await runProducer(controlFixture, built.rationalCash);
  const controlVerification = verifier.verify(
    controlFixture,
    controlRun.journal.events,
    controlRun.state,
    built.rationalCash,
  );
  test('synthetic control replay verifies', controlVerification.ok === true);
  test(
    'synthetic control produces no tactical fill',
    controlRun.state.fills.every((fill: any) => fill.sleeve !== 'tactical'),
  );
  test(
    'synthetic control produces no tactical chain',
    controlRun.state.chains.every((chain: any) => chain.sleeve !== 'tactical'),
  );
  test(
    'synthetic grid produces tactical activity',
    gridRun.state.fills.some((fill: any) => fill.sleeve === 'tactical'),
  );

  const gridReport = computeArmReport({ fixture, events: gridRun.journal.events, state: gridRun.state });
  const controlReport = computeArmReport({
    fixture: controlFixture,
    events: controlRun.journal.events,
    state: controlRun.state,
  });
  test('synthetic grid PnL identity closes', gridReport.decomposition.identityFen === 0, String(gridReport.decomposition.identityFen));
  test('synthetic control PnL identity closes', controlReport.decomposition.identityFen === 0, String(controlReport.decomposition.identityFen));
  test('synthetic grid identities hold', gridReport.identities.allOk, JSON.stringify(gridReport.identities));
  test('synthetic control identities hold', controlReport.identities.allOk, JSON.stringify(controlReport.identities));
  const gridFindings = auditReport(gridReport, { fixture, events: gridRun.journal.events, state: gridRun.state });
  const controlFindings = auditReport(controlReport, {
    fixture: controlFixture,
    events: controlRun.journal.events,
    state: controlRun.state,
  });
  test('independent audit agrees with the grid metrics', gridFindings.length === 0, JSON.stringify(gridFindings));
  test('independent audit agrees with the control metrics', controlFindings.length === 0, JSON.stringify(controlFindings));
  test(
    'both arms report 142 sessions',
    gridReport.sessions === 142 && controlReport.sessions === 142,
    `${gridReport.sessions}/${controlReport.sessions}`,
  );

  // ---- paired increment ---------------------------------------------------------------
  const paired = computePairedReport(gridReport, controlReport);
  test('paired decomposition closes to the fen', paired.components.identityFen === 0, String(paired.components.identityFen));
  test('paired identities hold', paired.identities.allOk === true, JSON.stringify(paired.identities));

  // ---- tampering is rejected independently ---------------------------------------------
  const tamperedFees = JSON.parse(JSON.stringify(gridRun.journal.events));
  const firstFill = tamperedFees.find((event: any) => event.kind === 'ORDER_FILL_COMMITTED');
  test('the synthetic grid arm produced at least one fill', firstFill !== undefined);
  if (firstFill !== undefined) firstFill.payload.fill.costFen += 1;
  const tamperedFeeReport = computeArmReport({ fixture, events: tamperedFees, state: gridRun.state });
  test('a forged fee breaks the PnL identity', tamperedFeeReport.decomposition.identityFen !== 0);
  const tamperedFeeAudit = auditArm({ fixture, events: tamperedFees, state: gridRun.state });
  test('a forged fee is rejected by the independent audit', tamperedFeeAudit.identityFen !== 0);

  const tamperedHeld = JSON.parse(JSON.stringify(gridRun.state));
  const firstLot = tamperedHeld.lots.find((lot: any) => Number(lot.qty) > 0);
  if (firstLot !== undefined) firstLot.qty += 100;
  const tamperedHeldAudit = auditArm({ fixture, events: gridRun.journal.events, state: tamperedHeld });
  test('a forged holding is rejected by the independent audit', tamperedHeldAudit.lotsMarkedErrorFen !== 0);

  const tamperedDividend = JSON.parse(JSON.stringify(gridRun.state));
  const firstReceivable = tamperedDividend.receivables.find((receivable: any) => Number(receivable.netFen) > 0);
  if (firstReceivable !== undefined) firstReceivable.netFen += 1;
  const tamperedDividendAudit = auditArm({ fixture, events: gridRun.journal.events, state: tamperedDividend });
  test('a forged dividend is rejected by the independent audit', tamperedDividendAudit.identityFen !== 0);

  const tamperedCash = JSON.parse(JSON.stringify(gridRun.state));
  tamperedCash.sessionCloses[10].navFen += 1;
  const tamperedCashAudit = auditArm({ fixture, events: gridRun.journal.events, state: tamperedCash });
  test('a forged cash bucket is rejected by the independent audit', tamperedCashAudit.navConservationMaxErrorFen !== 0);

  // ---- reservation is an internal transfer, not an expense ------------------------------
  const reservations = gridRun.state.reservations.length;
  test('the synthetic grid arm actually reserves cash', reservations > 0, String(reservations));
  test(
    'a reservation does not change the PnL identity',
    gridReport.decomposition.identityFen === 0,
    String(gridReport.decomposition.identityFen),
  );
  const reservedDays = gridReport.daily.filter((bucket) => bucket.reservedCashFen > 0).length;
  test('reserved cash appears in the daily occupancy', reservedDays > 0, String(reservedDays));

  // ---- the average occupancy denominator is the session count ----------------------------
  let rateSum = fraction(0n, 1n);
  for (const bucket of gridReport.daily) {
    rateSum = {
      num: rateSum.num * bucket.occupancyRate.den + bucket.occupancyRate.num * rateSum.den,
      den: rateSum.den * bucket.occupancyRate.den,
    };
  }
  const withSessions = fraction(rateSum.num, rateSum.den * BigInt(gridReport.sessions));
  const withAnchor = fraction(rateSum.num, rateSum.den * BigInt(gridReport.sessions + 1));
  test(
    'the reported average occupancy uses the session denominator only',
    fractionCompare(withSessions, gridReport.occupancy.averageOccupancyRate) === 0,
  );
  test('adding the initial anchor to the denominator changes the result', fractionCompare(withSessions, withAnchor) !== 0);

  // ---- NAV vector tests ------------------------------------------------------------------
  const anchor = 10000;
  const firstDayLoss = computeDrawdown([9000], anchor);
  test('a first day loss is measured from the initial cash anchor', firstDayLoss.episodes.length === 1 && firstDayLoss.episodes[0].peakIsAnchor);
  test('an unfinished episode is right censored', firstDayLoss.episodes[0].rightCensored === true);
  test('an unfinished episode reports a lower bound, never zero', firstDayLoss.episodes[0].underwaterSessions === 1);

  const equalPeakRecovery = computeDrawdown([9000, 10000], anchor);
  test('an equal peak recovers the episode', equalPeakRecovery.episodes[0].recoveryIndex === 1 && equalPeakRecovery.episodes[0].rightCensored === false);
  // The initial cash anchor is not a session: it carries peak index -1, so the lag is
  // recoveryIndex - (-1) and therefore also counts the anchor position.
  test('the recovery lag counts the recovery session', equalPeakRecovery.episodes[0].recoveryLagSessions === 2);

  const newHigh = computeDrawdown([10000, 11000, 10500], anchor);
  test('a new high resets the high water mark', newHigh.summary.peakFen === 11000 && newHigh.summary.peakIndex === 1);
  test('a new high opens a censored episode', newHigh.episodes.length === 1 && newHigh.episodes[0].rightCensored === true);

  const sameTrough = computeDrawdown([10000, 8000, 8000, 10000], anchor);
  test('an equal trough keeps the earliest session', sameTrough.episodes[0].troughIndex === 1);

  const noDrawdown = computeDrawdown([10000, 10100, 10200], anchor);
  test('a monotone path has no episode', noDrawdown.episodes.length === 0);
  test(
    'a path without drawdown passes every cell',
    computeNineGrid(noDrawdown.summary, noDrawdown.episodes).every((cell) => cell.label === 'PASS'),
  );

  const allUnderwater = computeDrawdown([9000, 8000], anchor);
  test('an all underwater path is censored with a lower bound', allUnderwater.episodes[0].underwaterSessions === 2 && allUnderwater.episodes[0].rightCensored === true);

  const exactLimit = computeDrawdown([9000, 10000], anchor);
  const exactLimitGrid = computeNineGrid(exactLimit.summary, exactLimit.episodes);
  test(
    'a drawdown of exactly ten percent passes the ten percent cells',
    exactLimitGrid.filter((cell) => cell.drawdownLimitPpm === 100000).every((cell) => cell.label === 'PASS'),
    JSON.stringify(exactLimitGrid),
  );
  const overLimit = computeDrawdown([8999, 10000], anchor);
  const overLimitGrid = computeNineGrid(overLimit.summary, overLimit.episodes);
  test(
    'a drawdown above ten percent fails the ten percent cells',
    overLimitGrid.filter((cell) => cell.drawdownLimitPpm === 100000).every((cell) => cell.label === 'FAIL'),
  );

  const underwaterVector = (sessions: number): number[] => {
    const path: number[] = [];
    for (let index = 0; index < sessions; index += 1) path.push(9000);
    path.push(10000);
    return path;
  };
  const thirty = computeDrawdown(underwaterVector(30), anchor);
  const thirtyGrid = computeNineGrid(thirty.summary, thirty.episodes);
  test(
    'thirty underwater sessions do not fail the thirty session cell',
    thirtyGrid.find((cell) => cell.drawdownLimitPpm === 100000 && cell.underwaterLimitSessions === 30)?.label !== 'FAIL',
  );
  const thirtyOne = computeDrawdown(underwaterVector(31), anchor);
  const thirtyOneGrid = computeNineGrid(thirtyOne.summary, thirtyOne.episodes);
  test(
    'thirty one underwater sessions fail the thirty session cell',
    thirtyOneGrid.find((cell) => cell.drawdownLimitPpm === 100000 && cell.underwaterLimitSessions === 30)?.label === 'FAIL',
  );
  test(
    'thirty one underwater sessions still pass the sixty session cell',
    thirtyOneGrid.find((cell) => cell.drawdownLimitPpm === 100000 && cell.underwaterLimitSessions === 60)?.label !== 'FAIL',
  );

  const censoredAtLimit = computeDrawdown(new Array(30).fill(9000), anchor);
  const censoredGrid = computeNineGrid(censoredAtLimit.summary, censoredAtLimit.episodes);
  test(
    'a censored episode exactly at the limit is unknown, not pass',
    censoredGrid.find((cell) => cell.drawdownLimitPpm === 100000 && cell.underwaterLimitSessions === 30)?.label === 'UNKNOWN',
  );
  const failOverUnknown = computeNineGrid(
    { ...overLimit.summary },
    [...overLimit.episodes, ...censoredAtLimit.episodes],
  );
  test(
    'a known breach wins over an unknown cell',
    failOverUnknown.find((cell) => cell.drawdownLimitPpm === 100000 && cell.underwaterLimitSessions === 30)?.label === 'FAIL',
  );

  // ---- labels never move the trajectory ---------------------------------------------------
  const navBefore = canonicalSha256(gridRun.journal.events);
  const ordersBefore = canonicalSha256(gridRun.state.orders);
  const fillsBefore = canonicalSha256(gridRun.state.fills);
  computeNineGrid(gridReport.drawdown, gridReport.episodes);
  test('a relabel never changes the journal', canonicalSha256(gridRun.journal.events) === navBefore);
  test('a relabel never changes the orders', canonicalSha256(gridRun.state.orders) === ordersBefore);
  test('a relabel never changes the fills', canonicalSha256(gridRun.state.fills) === fillsBefore);

  // ---- a wrong label is rejected by the independent audit --------------------------------
  const mislabelled = cloneExact(gridReport) as any;
  mislabelled.nineGrid[0].label = mislabelled.nineGrid[0].label === 'PASS' ? 'FAIL' : 'PASS';
  const mislabelFindings = auditReport(mislabelled, { fixture, events: gridRun.journal.events, state: gridRun.state });
  test('a forged label is rejected by the independent audit', mislabelFindings.length > 0);

  // ---- the control mode refuses without a Codex receipt -------------------------------------
  const invocationsBefore = producerInvocationCount;
  let refusalCode = '';
  try {
    await runControl(undefined, {
      manifest: { stageId: 'FIXED-POOL-GRID-ABLATION-20261113' },
      manifestSha256: '',
      contractSha256: '',
      promptSha256: '',
      gridRoot: '',
      gridManifestSha256: '',
      gridFixtureSha256: '',
      gridJournalSha256: '',
      gridStateSha256: '',
      rationalCashSha256: '',
      sealedFileCount: 0,
      acceptedSourceCount: 0,
      receiptSha256: '',
      rawRoot: '',
      qualificationSha256: '',
    });
  } catch (error) {
    refusalCode = String(error);
  }
  test('the control mode refuses without a receipt', refusalCode.includes('CONTROL_RECEIPT'), refusalCode);
  test('a refused control never calls the producer', producerInvocationCount === invocationsBefore);

  const unboundReceipt = path.join(WORK, 'unit-unbound-receipt.json');
  fs.mkdirSync(WORK, { recursive: true });
  fs.writeFileSync(
    unboundReceipt,
    JSON.stringify({
      schemaVersion: 'elg.grid-ablation.control-receipt.v1',
      stageId: 'FIXED-POOL-GRID-ABLATION-20261113',
      attempt: 'C0',
      controller: 'Codex',
      authorization: 'ONE_CONTROL_PRODUCER_EXECUTION',
      controlIdentity: CONTROL_IDENTITY,
      budget: { controlProducerRemaining: 1 },
      expiresAt: '2099-01-01T00:00:00Z',
      sources: [],
      inputs: {},
    }),
  );
  let unboundCode = '';
  try {
    await runControl(unboundReceipt, {
      manifest: { stageId: 'FIXED-POOL-GRID-ABLATION-20261113' },
      manifestSha256: '',
      contractSha256: '',
      promptSha256: '',
      gridRoot: '',
      gridManifestSha256: '',
      gridFixtureSha256: '',
      gridJournalSha256: '',
      gridStateSha256: '',
      rationalCashSha256: '',
      sealedFileCount: 0,
      acceptedSourceCount: 0,
      receiptSha256: '',
      rawRoot: '',
      qualificationSha256: '',
    });
  } catch (error) {
    unboundCode = String(error);
  }
  test('the control mode refuses a receipt that the checkpoint does not bind', unboundCode.includes('CONTROL_RECEIPT'), unboundCode);
  test('a refused control never produced an economic output', !fs.existsSync(path.join(WORK, 'control-root')));
  test('a refused unbound receipt never calls the producer', producerInvocationCount === invocationsBefore);
  fs.unlinkSync(unboundReceipt);

  // ---- R1: GA07 sandbox boundary --------------------------------------------------------
  test(
    'the sandbox gate rejects a missing offline marker',
    rejects(() => assertOfflineSandbox({ ...process.env, FAMS_RESEARCH_SANDBOX: 'on' } as any, '/repo/backend')),
  );
  test(
    'the sandbox gate rejects a repository override',
    rejects(() => assertOfflineSandbox({ ...process.env, FAMS_REPO_ROOT: '/tmp' } as any, '/repo/backend')),
  );
  test(
    'the sandbox gate rejects a work override',
    rejects(() => assertOfflineSandbox({ ...process.env, FAMS_WORK_ROOT: '/tmp' } as any, '/repo/backend')),
  );
  test(
    'the sandbox gate rejects a foreign working directory',
    rejects(() => assertOfflineSandbox(process.env, '/tmp')),
  );
  test('the sandbox gate accepts the real offline job', !rejects(() => assertOfflineSandbox()));

  // ---- R1: GA01 authorisation decision ----------------------------------------------------
  const receiptSha = 'a'.repeat(64);
  const jobRoot = '/home/administrator/.local/share/fams-research/jobs/elg-grid-ablation-unit-job';
  const jobId = path.basename(jobRoot);
  const currentCheckpoint = [
    '# 龙头个股网格策略：当前执行检查点',
    '## 当前同池网格增量诊断（用户新4小时Goal，优先）',
    '- stage: `FIXED-POOL-GRID-ABLATION-20261113/R1`',
    `- controlExecutionReceiptPath: \`docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/receipt.json\``,
    `- controlExecutionReceiptSha256: \`${receiptSha}\``,
    '- controlExecutionState: `RESERVED`',
    '- controlProducerRemaining: `1`',
    '## 历史区块（不提供执行权）',
    `- controlExecutionReceiptSha256: \`${'b'.repeat(64)}\``,
    '- controlExecutionState: `CLOSED`',
  ].join('\n');
  const sourceShaMap = new Map<string, string>();
  for (const name of SELF_FILES) sourceShaMap.set(name, sha256File(path.join(REPO, name)));
  const inputShaMap = new Map<string, string>([
    ['gridManifestSha256', '1'.repeat(64)],
    ['gridFixtureSha256', '2'.repeat(64)],
    ['gridJournalSha256', '3'.repeat(64)],
    ['gridStateSha256', '4'.repeat(64)],
    ['rationalCashSha256', '5'.repeat(64)],
    ['contractSha256', '6'.repeat(64)],
    ['inputManifestSha256', '7'.repeat(64)],
  ]);
  const baseReceipt = {
    stageId: 'FIXED-POOL-GRID-ABLATION-20261113',
    attempt: 'C0',
    controller: 'Codex',
    authorization: 'ONE_CONTROL_PRODUCER_EXECUTION',
    controlIdentity: CONTROL_IDENTITY,
    budget: { controlProducerRemaining: 1 },
    expiresAt: '2099-01-01T00:00:00Z',
    sources: SELF_FILES.map((name) => ({ path: name, sha256: sourceShaMap.get(name) })),
    inputs: Object.fromEntries(inputShaMap),
    expectedJobId: jobId,
    expectedWorkMountRoot: jobRoot,
  };
  const authorizeContext = (overrides: Partial<AuthorizationContext> = {}): AuthorizationContext => ({
    checkpointText: currentCheckpoint,
    receiptAbsolutePath: '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/receipt.json',
    receiptFileSha256: receiptSha,
    receipt: baseReceipt,
    mountRoot: jobRoot,
    nowMs: Date.now(),
    stageId: 'FIXED-POOL-GRID-ABLATION-20261113',
    sourceSha256: sourceShaMap,
    inputSha256: inputShaMap,
    ...overrides,
  });
  const authorised = evaluateControlAuthorization(authorizeContext());
  test('a current receipt with a matching job root is authorised', authorised.ok === true, authorised.ok ? '' : `${authorised.code}:${authorised.detail}`);
  const historicalOnly = evaluateControlAuthorization(
    authorizeContext({
      checkpointText: ['# head', '## 历史区块', `- controlExecutionReceiptSha256: \`${receiptSha}\``].join('\n'),
    }),
  );
  test('a receipt hash in a historical block is not an authorisation', historicalOnly.ok === false && historicalOnly.code === 'CHECKPOINT_CURRENT_BLOCK_MISSING', historicalOnly.ok ? '' : historicalOnly.code);
  const wrongJob = evaluateControlAuthorization(authorizeContext({ mountRoot: '/home/administrator/.local/share/fams-research/jobs/other-job' }));
  test('a different job root is refused', wrongJob.ok === false && wrongJob.code === 'CONTROL_RECEIPT_JOB_ROOT_MISMATCH', wrongJob.ok ? '' : wrongJob.code);
  const wrongJobId = evaluateControlAuthorization(authorizeContext({ receipt: { ...baseReceipt, expectedJobId: 'other-job' } }));
  test('a mismatched expected job id is refused', wrongJobId.ok === false && wrongJobId.code === 'CONTROL_RECEIPT_JOB_ID_MISMATCH', wrongJobId.ok ? '' : wrongJobId.code);
  const expired = evaluateControlAuthorization(authorizeContext({ receipt: { ...baseReceipt, expiresAt: '2000-01-01T00:00:00Z' } }));
  test('an expired receipt is refused', expired.ok === false && expired.code === 'CONTROL_RECEIPT_EXPIRED', expired.ok ? '' : expired.code);
  const wrongSource = evaluateControlAuthorization(
    authorizeContext({ receipt: { ...baseReceipt, sources: [{ path: SELF_FILES[0], sha256: 'f'.repeat(64) }] } }),
  );
  test('a source hash mismatch is refused', wrongSource.ok === false && wrongSource.code === 'CONTROL_RECEIPT_SOURCE_HASH_MISMATCH', wrongSource.ok ? '' : wrongSource.code);
  const wrongInput = evaluateControlAuthorization(
    authorizeContext({ receipt: { ...baseReceipt, inputs: { ...baseReceipt.inputs, gridManifestSha256: '9'.repeat(64) } } }),
  );
  test('an input hash mismatch is refused', wrongInput.ok === false && wrongInput.code === 'CONTROL_RECEIPT_INPUT_HASH_MISMATCH', wrongInput.ok ? '' : wrongInput.code);
  const wrongBudget = evaluateControlAuthorization(
    authorizeContext({ receipt: { ...baseReceipt, budget: { controlProducerRemaining: 2 } } }),
  );
  test('a budget other than one is refused', wrongBudget.ok === false && wrongBudget.code === 'CONTROL_RECEIPT_BUDGET_EXHAUSTED', wrongBudget.ok ? '' : wrongBudget.code);
  const notReserved = evaluateControlAuthorization(
    authorizeContext({
      checkpointText: currentCheckpoint.replace('- controlExecutionState: `RESERVED`', '- controlExecutionState: `CLOSED`'),
    }),
  );
  test('a state other than RESERVED is refused', notReserved.ok === false && notReserved.code === 'CHECKPOINT_CONTROL_STATE_NOT_RESERVED', notReserved.ok ? '' : notReserved.code);
  const consumedPath = path.join(WORK, 'control-consumption', `${'e'.repeat(64)}.json`);
  const fakeAuthorization = {
    receipt: baseReceipt,
    receiptPath: '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/receipt.json',
    receiptSha256: 'e'.repeat(64),
    jobId,
    workMountRoot: jobRoot,
  };
  consumeControlOnce(fakeAuthorization);
  test('a second consumption of the same receipt in the same job is refused', rejects(() => consumeControlOnce(fakeAuthorization)));
  test('the consumption record is on disk', fs.existsSync(consumedPath));

  // ---- R1: GA03 a forged control arm (grid journal under a control identity) -------------
  const gridArm: ArmBundle = {
    fixture,
    journal: gridRun.journal,
    state: gridRun.state,
    rationalCash: built.rationalCash,
  };
  const forgedControl: ArmBundle = {
    fixture: controlFixture,
    journal: gridRun.journal,
    state: gridRun.state,
    rationalCash: built.rationalCash,
  };
  const forgedFindings = await validatePairedArms(
    { gridManifestSha256: 'x' } as unknown as InputGate,
    gridArm,
    forgedControl,
  );
  test('a grid journal copied under a control identity is refused', forgedFindings.length > 0, JSON.stringify(forgedFindings));

  // ---- R1: GA02 the producer failure keeps the partial originals ---------------------------
  const brokenFixture = JSON.parse(JSON.stringify(fixture));
  // The rational cash side table is corrupted: the producer must fail mid-run, after it
  // has already produced events for the earlier sessions.
  const brokenTable: Record<string, any> = { ...built.rationalCash };
  const firstActionKey = Object.keys(brokenTable)[0];
  brokenTable[firstActionKey] = { ...brokenTable[firstActionKey], numeratorFen: '-1' };
  let captured: { journal: any; state: any; error?: string } | null = null;
  let producerThrew = false;
  try {
    await runProducer(brokenFixture, brokenTable, (partial) => {
      captured = partial;
    });
  } catch {
    producerThrew = true;
  }
  test('a producer failure is propagated', producerThrew === true);
  test(
    'the partial journal survives the producer failure',
    captured !== null && (captured as any).journal.events.length > 0,
    captured === null ? 'no capture' : String((captured as any).journal.events.length),
  );
  test(
    'the partial state survives the producer failure',
    captured !== null && (captured as any).state !== null,
    captured === null ? 'no capture' : 'captured',
  );

  // ---- R1: GA05 the paired report tamper rejections ------------------------------------------
  const pairedReport = {
    grid: gridReport,
    control: controlReport,
    paired: computePairedReport(gridReport, controlReport),
  };
  const pairedGrid = { fixture, events: gridRun.journal.events, state: gridRun.state };
  const pairedControl = { fixture: controlFixture, events: controlRun.journal.events, state: controlRun.state };
  const cleanPaired = auditPairedReport({ report: pairedReport, grid: pairedGrid, control: pairedControl });
  test('the paired audit accepts the genuine paired report', cleanPaired.length === 0, JSON.stringify(cleanPaired));
  const tamper = (name: string, mutate: (report: any) => void): void => {
    const copy = cloneExact(pairedReport) as any;
    mutate(copy);
    const findings = auditPairedReport({ report: copy, grid: pairedGrid, control: pairedControl });
    test(`a tampered paired report is rejected: ${name}`, findings.length > 0, JSON.stringify(findings).slice(0, 200));
  };
  tamper('net increment', (report) => {
    report.paired.netIncrementFen += 1;
  });
  tamper('component delta', (report) => {
    report.paired.components.corePricePnlDeltaFen += 1;
  });
  tamper('component identity', (report) => {
    report.paired.components.identityFen = 1;
    report.paired.components.identityOk = true;
  });
  tamper('daily delta', (report) => {
    report.paired.perSession[3].deltaFen += 1;
  });
  tamper('daily date', (report) => {
    report.paired.perSession[3].sessionDate = '1999-01-01';
  });
  tamper('day count', (report) => {
    report.paired.perSession.pop();
  });
  tamper('mean fraction', (report) => {
    report.grid.occupancy.averageOccupancyFen = { num: '1', den: '2' };
  });
  tamper('nine grid label', (report) => {
    report.grid.nineGrid[0].label = report.grid.nineGrid[0].label === 'PASS' ? 'FAIL' : 'PASS';
  });
  tamper('episode first underwater', (report) => {
    report.grid.episodes[0].firstUnderwaterIndex += 1;
  });
  tamper('episode anchor', (report) => {
    report.grid.episodes[0].peakIsAnchor = !report.grid.episodes[0].peakIsAnchor;
  });
  tamper('holding ratio', (report) => {
    report.grid.daily[0].holdingRate = { num: '1', den: '3' };
  });
  tamper('daily cumulative fees', (report) => {
    report.grid.daily[5].cumulativeTradingFeesFen += 1;
  });
  tamper('daily cumulative dividends', (report) => {
    report.grid.daily[5].cumulativeNetDividendsFen += 1;
  });
  tamper('decomposition fee', (report) => {
    report.grid.decomposition.tradingFeesFen += 1;
  });
  tamper('initial cash', (report) => {
    report.control.initialCashFen += 1;
  });

  // Codex root fix: the actual persisted paired layout, read in a clean process.
  const synthGridRoot=path.join(WORK,'synthetic-grid');
  const synthPairRoot=path.join(WORK,'synthetic-paired');
  for(const [name,value] of Object.entries({fixture,journal:gridRun.journal,'final-state':gridRun.state,'rational-cash':built.rationalCash}))
    writeJsonExclusive(path.join(synthGridRoot,'real',`${name}.json`),value);
  for(const [name,value] of Object.entries({fixture:controlFixture,journal:controlRun.journal,'final-state':controlRun.state,'rational-cash':built.rationalCash}))
    writeJsonExclusive(path.join(synthPairRoot,'control',`${name}.json`),value);
  const syntheticReplay=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.js');
  writeJsonExclusive(path.join(synthPairRoot,'control/independent-replay-evidence.json'),syntheticReplay.v3ReplayJournal(controlFixture,controlRun.journal.events,built.rationalCash));
  const syntheticGate={gridRoot:synthGridRoot,gridManifestSha256:'a'.repeat(64),manifest:{stageId:'SYNTHETIC_ONLY_NO_REAL_CONTROL'}} as InputGate;
  const persistedPair={...pairedReport,auditFindings:[],economicFindings:[],mandatoryFailures:[],qualifications:{formalDataReady:false,pitQualified:false,completeCorporateActions:false,alphaQualified:false,forwardEvidence:false,productionEligible:false}};
  writeJsonExclusive(path.join(synthPairRoot,'report.json'),persistedPair);
  writeSealedLayout(synthPairRoot,path.join(synthPairRoot,'control'),syntheticGate);
  const childCode=`const fs=require('fs'); const m=require(process.argv[1]);m.verifyPairedSealedRoot(process.argv[2],process.argv[3],JSON.parse(process.argv[4])).then(r=>{console.log(JSON.stringify(r));if(r.mandatoryFailures.length)process.exitCode=3}).catch(e=>{console.error(String(e));process.exitCode=1});`;
  const childRead=()=>spawnSync(process.execPath,['-e',childCode,__filename,synthPairRoot,sha256File(path.join(synthPairRoot,'manifest.json')),JSON.stringify(syntheticGate)],{encoding:'utf8',timeout:120000});
  const goodRead=childRead();
  fs.writeFileSync(path.join(WORK,'synthetic-paired-readback-positive.log'),goodRead.stdout+goodRead.stderr,{flag:'wx'});
  test('persisted paired exact-set and economic readback succeeds in a new process',goodRead.status===0,goodRead.stdout+goodRead.stderr);
  const forgedPersisted=readJson<any>(path.join(synthPairRoot,'report.json'));forgedPersisted.paired.netIncrementPpm+=1;
  fs.writeFileSync(path.join(synthPairRoot,'report.json'),JSON.stringify(forgedPersisted,jsonReplacer,2)+'\n');
  // Re-sign the test package: semantic verification must refuse even coherent physical hashes.
  fs.unlinkSync(path.join(synthPairRoot,'manifest.json'));fs.unlinkSync(path.join(synthPairRoot,'SHA256SUMS'));
  writeSealedLayout(synthPairRoot,path.join(synthPairRoot,'control'),syntheticGate);
  const badRead=childRead();
  fs.writeFileSync(path.join(WORK,'synthetic-paired-readback-tamper.log'),badRead.stdout+badRead.stderr,{flag:'wx'});
  test('re-signed paired ppm tamper is refused by new-process readback',badRead.status===3 && badRead.stdout.includes('paired.netIncrementPpm'),badRead.stdout+badRead.stderr);
  for(const [name,change] of [
    ['daily core mark',(r:any)=>r.grid.daily[0].heldCoreFen+=1],
    ['paired nested arm',(r:any)=>r.paired.grid.finalNavFen+=1],
    ['paired identity',(r:any)=>r.paired.identities.allOk=false],
    ['paired rate',(r:any)=>r.paired.netIncrementRatio={num:'1',den:'2'}],
    ['coordinated dates',(r:any)=>{r.grid.daily[0].sessionDate='1900-01-01';r.control.daily[0].sessionDate='1900-01-01';r.paired.perSession[0].sessionDate='1900-01-01'}],
    ['allOk false',(r:any)=>r.grid.identities.allOk=false]
  ] as [string,(r:any)=>void][]) tamper(name,change);
  const persistedRoundtrip=JSON.parse(JSON.stringify(pairedReport,jsonReplacer));
  test('all persisted fractions and displays audit without string arithmetic',auditPairedReport({report:persistedRoundtrip,grid:pairedGrid,control:pairedControl}).length===0);
  test('negative zero fraction spelling is refused',rejects(()=>parsePersistedFraction({num:'-0',den:'1'},'test')));
  test('negative leading zero fraction spelling is refused',rejects(()=>parsePersistedFraction({num:'-01',den:'2'},'test')));

  // ---- R1: GA06 the persisted fraction round trip --------------------------------------------
  test('a persisted fraction round trips exactly', (() => {
    try {
      const parsed = parsePersistedFraction({ num: '110118', den: '2508445' }, 'test');
      return parsed.num === 110118n && parsed.den === 2508445n;
    } catch {
      return false;
    }
  })());
  test('a persisted fraction with a zero denominator is rejected', rejects(() => parsePersistedFraction({ num: '1', den: '0' }, 'test')));
  test('a persisted fraction with a negative denominator is rejected', rejects(() => parsePersistedFraction({ num: '1', den: '-2' }, 'test')));
  test('a persisted fraction that is not an integer is rejected', rejects(() => parsePersistedFraction({ num: '1.5', den: '2' }, 'test')));
  test('a persisted fraction that is not reduced is rejected', rejects(() => parsePersistedFraction({ num: '2', den: '4' }, 'test')));
  test('a persisted fraction that is not canonical is rejected', rejects(() => parsePersistedFraction({ num: '01', den: '2' }, 'test')));

  return { checks, failed: checks.filter((check) => !check.ok).length };
}

/* ------------------------------------------------------------------- entry point */

function argumentOf(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) return undefined;
  return value;
}

async function main(): Promise<void> {
  assertOfflineSandbox();
  const argv = process.argv.slice(2);
  const mode = argv[0];
  requireOk(
    ['unit', 'control', 'analyze', 'readback'].includes(mode ?? ''),
    'MODE_REQUIRED',
    'unit | control | analyze | readback',
  );
  if (mode === 'unit') {
    assertOfflineSandbox();
    const result = await runUnitTests();
    const summary = {
      schemaVersion: 'elg.grid-ablation.unit.v1',
      stageId: 'FIXED-POOL-GRID-ABLATION-20261113',
      attempt: 'C0',
      mode: 'unit',
      syntheticOnly: true,
      realControlProducerInvocations: 0,
      gridProducerInvocations: 0,
      network: 0,
      businessDatabase: 0,
      checks: result.checks,
      failed: result.failed,
      total: result.checks.length,
    };
    writeJsonExclusive(path.join(WORK, 'grid-ablation-unit.json'), summary);
    for (const check of result.checks) {
      process.stdout.write(`${check.ok ? 'PASS' : 'FAIL'} ${check.name}${check.detail ? ` :: ${check.detail}` : ''}\n`);
    }
    process.stdout.write(`UNIT_CHECKS=${result.checks.length} UNIT_FAILED=${result.failed}\n`);
    if (result.failed > 0) process.exitCode = 1;
    return;
  }

  const gate = verifyInputs();
  if (mode === 'control') {
    const receiptPath = argumentOf(argv, '--receipt');
    const report = await runControl(receiptPath, gate);
    process.stdout.write(
      `${JSON.stringify({ status: 'CONTROL_EXECUTED', mandatoryFailures: report.mandatoryFailures.length })}\n`,
    );
    return;
  }
  if (mode === 'analyze') {
    const controlRoot = argumentOf(argv, '--control-root');
    const report = await runAnalyze(gate, controlRoot);
    process.stdout.write(
      `${JSON.stringify({ status: 'ANALYZED', gridSessions: report.grid.sessions, mandatoryFailures: report.mandatoryFailures.length })}\n`,
    );
    return;
  }
  const root = argumentOf(argv, '--root');
  const manifestSha = argumentOf(argv, '--manifest-sha256');
  requireOk(root !== undefined && manifestSha !== undefined, 'READBACK_ARGUMENTS_REQUIRED');
  const readback = await runReadback(root, manifestSha);
  process.stdout.write(
    `${JSON.stringify({ status: 'READBACK', producerImported: readback.producerImported, mandatoryFailures: readback.mandatoryFailures.length })}\n`,
  );
}

if (require.main === module) main().catch((error) => {
  process.stderr.write(`${String(error && error.stack ? error.stack : error)}\n`);
  process.exitCode = 1;
});
