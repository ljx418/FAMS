/**
 * Fixed eight-symbol cost robustness — thin wiring (stage FIXED-POOL-COST-ROBUSTNESS-20261114,
 * attempt C0).
 *
 * This file only wires the accepted components together:
 *   - the accepted rational producer session and the accepted independent rational replay;
 *   - the accepted `fixed-pool-rational/verify` economic verification;
 *   - the accepted grid-ablation `metrics` and `independent-audit` metric implementations.
 *
 * It adds no second metric implementation, no new framework and no new economic kernel.
 * The four real cells (20bp/grid, 20bp/control, 50bp/grid, 50bp/control) may only be
 * executed by Codex under a signed batch receipt; ClaudeCode never executes them.
 *
 * Contract: docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/869_COST_ROBUSTNESS_FROZEN_CONTRACT.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assertOfflineSandbox, workMountRootFromMountInfo } from '../grid-ablation/run.js';
import { computeArmReport, computePairedReport, type ArmReport } from '../grid-ablation/metrics.js';
import { auditArm, auditPairedReport, auditReport } from '../grid-ablation/independent-audit.js';

const REPO = '/repo';
const WORK = '/work';
const DOC = path.join(REPO, 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux');
const INPUT_MANIFEST_PATH = path.join(DOC, '870_COST_ROBUSTNESS_INPUT_MANIFEST.json');
const CONTRACT_PATH = path.join(DOC, '869_COST_ROBUSTNESS_FROZEN_CONTRACT.md');
const PROMPT_PATH = path.join(DOC, '871_CLAUDE_COST_ROBUSTNESS_C0_PROMPT.md');
const CHECKPOINT_PATH = path.join(DOC, 'CURRENT_STAGE_CHECKPOINT.md');
const EXPECTED_INPUT_MANIFEST_SHA256 = 'b66e61ee318be0dcf8bd46fb91d312191c303969b5f93bef159efc935d6f7328';
const EXPECTED_CONTRACT_SHA256 = '6613e6fe85e9c66233a6b59cf3eb68e8ef13571302fd7459125aee14e5acc178';
const EXPECTED_PROMPT_SHA256 = '23c897dd6c63b6a7ee1cddee083d8fae2aef71c7e36bf847496e583057df859d';
/** True once the producer module has been imported in this process. */
let producerImported = false;

export const SELF_FILES: readonly string[] = [
  'backend/scripts/research/equity-leader-grid-backtest/cost-robustness/run.ts',
  'backend/scripts/research/equity-leader-grid-backtest/cost-robustness/tests.ts',
];

/** The frozen cost slices: the engine's single-sided all-in basis points. */
export const COST_SLICE_BPS: Readonly<Record<string, number>> = Object.freeze({ '5bp': 5, '20bp': 20, '50bp': 50 });
/** The frozen cell order of the batch. */
export const CELL_ORDER: readonly string[] = Object.freeze(['20bp-grid', '20bp-control', '50bp-grid', '50bp-control']);

export interface CostCell {
  readonly cellKey: string;
  readonly costSliceId: string;
  readonly arm: 'grid' | 'control';
  readonly fixtureId: string;
  readonly cellId: string;
  readonly producerMaximum: number;
}

export function fail(code: string, detail?: string): never {
  throw new Error(detail ? `${code}:${detail}` : code);
}

export function requireOk(ok: unknown, code: string, detail?: string): asserts ok {
  if (!ok) fail(code, detail);
}

export function sha256Bytes(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function sha256File(file: string): string {
  return sha256Bytes(fs.readFileSync(file));
}

export function readJson<T = any>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

export function canonicalJson(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(',')}}`;
}

export function canonicalSha256(value: unknown): string {
  return sha256Bytes(canonicalJson(value));
}

export function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

export function writeJsonExclusive(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, jsonReplacer, 2)}\n`, { flag: 'wx' });
}

/** Deep clone that keeps BigInt exact. */
export function cloneExact<T>(value: T): T {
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

/** Every leaf path at which two JSON values differ. */
export function differencePaths(left: unknown, right: unknown, prefix = ''): string[] {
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

/* ------------------------------------------------------------------ input gate */

/** Verify a sealed package: manifest identity, every file, the checksum set and the exact set. */
export function validateSealedPackage(root: string, expectedManifestSha256: string): number {
  requireOk(sha256File(path.join(root, 'manifest.json')) === expectedManifestSha256, 'SEALED_MANIFEST_CHANGED', root);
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

export interface InputGate {
  readonly manifest: any;
  readonly manifestSha256: string;
  readonly contractSha256: string;
  readonly promptSha256: string;
  readonly gridRoot: string;
  readonly gridManifestSha256: string;
  readonly pairedRoot: string;
  readonly pairedManifestSha256: string;
  readonly cells: readonly CostCell[];
  readonly acceptedSourceCount: number;
  readonly sealedFileCount: number;
  readonly baselineGrid: Record<string, string>;
  readonly baselineControl: Record<string, string>;
  readonly launcherSha256: string;
  readonly priorAcceptanceSha256: string;
  readonly priorInputsSha256: string;
  readonly qualificationSha256: string;
}

/** A1: every frozen input identity is verified before anything else happens. */
export function verifyInputs(): InputGate {
  const manifestSha256 = sha256File(INPUT_MANIFEST_PATH);
  requireOk(manifestSha256 === EXPECTED_INPUT_MANIFEST_SHA256, 'INPUT_MANIFEST_CHANGED');
  const manifest = readJson<any>(INPUT_MANIFEST_PATH);
  requireOk(manifest.contractSha256 === EXPECTED_CONTRACT_SHA256, 'MANIFEST_CONTRACT_BINDING_CHANGED');
  requireOk(
    manifest.promptSha256 === undefined || manifest.promptSha256 === EXPECTED_PROMPT_SHA256,
    'MANIFEST_PROMPT_BINDING_CHANGED',
  );
  requireOk(sha256File(CONTRACT_PATH) === EXPECTED_CONTRACT_SHA256, 'CONTRACT_CHANGED');
  requireOk(sha256File(PROMPT_PATH) === EXPECTED_PROMPT_SHA256, 'PROMPT_CHANGED');

  const priorAcceptancePath = path.join(REPO, manifest.priorAcceptance.path);
  requireOk(sha256File(priorAcceptancePath) === manifest.priorAcceptance.sha256, 'PRIOR_ACCEPTANCE_CHANGED');
  const priorInputsPath = path.join(REPO, manifest.priorInputs.path);
  requireOk(sha256File(priorInputsPath) === manifest.priorInputs.sha256, 'PRIOR_INPUTS_CHANGED');

  const gridRoot = path.join(REPO, manifest.gridRoot);
  const gridFiles = validateSealedPackage(gridRoot, manifest.gridManifestSha256);
  const pairedRoot = path.join(REPO, manifest.pairedRoot);
  const pairedFiles = validateSealedPackage(pairedRoot, manifest.pairedManifestSha256);

  const launcherPath = path.join(REPO, manifest.launcher.path);
  requireOk(sha256File(launcherPath) === manifest.launcher.sha256, 'LAUNCHER_CHANGED');

  for (const source of manifest.acceptedSources as any[]) {
    const file = path.join(REPO, source.path);
    requireOk(fs.existsSync(file), 'ACCEPTED_SOURCE_MISSING', source.path);
    requireOk(sha256File(file) === source.sha256, 'ACCEPTED_SOURCE_CHANGED', source.path);
    if (source.byteLength !== undefined) {
      requireOk(fs.statSync(file).size === Number(source.byteLength), 'ACCEPTED_SOURCE_SIZE_CHANGED', source.path);
    }
  }

  // The baseline 5bp originals must be byte-identical to the frozen bindings.
  const baselineGrid = manifest.baselineGrid as Record<string, string>;
  requireOk(sha256File(path.join(gridRoot, 'real/fixture.json')) === baselineGrid.fixtureSha256, 'BASELINE_GRID_FIXTURE_CHANGED');
  requireOk(sha256File(path.join(gridRoot, 'real/journal.json')) === baselineGrid.journalSha256, 'BASELINE_GRID_JOURNAL_CHANGED');
  requireOk(sha256File(path.join(gridRoot, 'real/final-state.json')) === baselineGrid.stateSha256, 'BASELINE_GRID_STATE_CHANGED');
  requireOk(sha256File(path.join(gridRoot, 'real/rational-cash.json')) === baselineGrid.rationalCashSha256, 'BASELINE_GRID_RATIONALCASH_CHANGED');
  const baselineControl = manifest.baselineControl as Record<string, string>;
  for (const name of ['fixture.json', 'journal.json', 'final-state.json', 'rational-cash.json']) {
    requireOk(
      sha256File(path.join(pairedRoot, 'control', name)) === baselineControl[name],
      'BASELINE_CONTROL_CHANGED',
      name,
    );
  }

  const cells = (manifest.cells as any[]).map((cell) => ({
    cellKey: String(cell.cellKey),
    costSliceId: String(cell.costSliceId),
    arm: cell.arm as 'grid' | 'control',
    fixtureId: String(cell.fixtureId),
    cellId: String(cell.cellId),
    producerMaximum: Number(cell.producerMaximum),
  })) as CostCell[];
  requireOk(cells.length === CELL_ORDER.length, 'CELL_COUNT_MISMATCH', String(cells.length));
  requireOk(cells.map((cell) => cell.cellKey).join('|') === CELL_ORDER.join('|'), 'CELL_ORDER_MISMATCH');
  for (const cell of cells) {
    requireOk(COST_SLICE_BPS[cell.costSliceId] !== undefined, 'CELL_COST_SLICE_UNKNOWN', cell.costSliceId);
    requireOk(cell.fixtureId === `cost-robustness-${cell.costSliceId}-${cell.arm}-C0`, 'CELL_FIXTURE_ID_RULE', cell.cellKey);
    requireOk(cell.cellId === `fixed-eight-cost-${cell.costSliceId}-${cell.arm}`, 'CELL_CELL_ID_RULE', cell.cellKey);
    requireOk(cell.producerMaximum === 1, 'CELL_PRODUCER_MAXIMUM', cell.cellKey);
  }

  return {
    manifest,
    manifestSha256,
    contractSha256: EXPECTED_CONTRACT_SHA256,
    promptSha256: EXPECTED_PROMPT_SHA256,
    gridRoot,
    gridManifestSha256: manifest.gridManifestSha256,
    pairedRoot,
    pairedManifestSha256: manifest.pairedManifestSha256,
    cells,
    acceptedSourceCount: (manifest.acceptedSources as any[]).length,
    sealedFileCount: gridFiles + pairedFiles,
    baselineGrid,
    baselineControl,
    launcherSha256: manifest.launcher.sha256,
    priorAcceptanceSha256: manifest.priorAcceptance.sha256,
    priorInputsSha256: manifest.priorInputs.sha256,
    qualificationSha256: String(manifest.qualificationSha256 ?? ''),
  };
}

/* --------------------------------------------------------------- cost fixtures */

/**
 * The pure cost delta: exactly `fixtureId`, `cellId` and `costSliceId` change; the arm and
 * every economic field stay identical to the accepted 5bp baseline of the same arm.
 */
export function deriveCostFixture(baseFixture: any, cell: CostCell): any {
  const copy = cloneExact(baseFixture);
  copy.fixtureId = cell.fixtureId;
  copy.cellId = cell.cellId;
  copy.costSliceId = cell.costSliceId;
  const paths = differencePaths(baseFixture, copy);
  const expected = ['cellId', 'costSliceId', 'fixtureId'];
  requireOk(
    paths.length === expected.length && expected.every((name) => paths.includes(name)),
    'COST_FIXTURE_DELTA_NOT_EXACT',
    JSON.stringify(paths),
  );
  requireOk(copy.armId === baseFixture.armId, 'COST_FIXTURE_ARM_CHANGED');
  requireOk(
    copy.armId === (cell.arm === 'grid' ? 'ELG-C4-D3-ATR15' : 'ELG-C4-CONTROL'),
    'COST_FIXTURE_ARM_UNEXPECTED',
    String(copy.armId),
  );
  requireOk(copy.costSliceId === cell.costSliceId, 'COST_FIXTURE_COST_SLICE_MISMATCH');
  return copy;
}

/** Assert that a candidate fixture differs from its baseline in exactly the three cost fields. */
export function assertExactCostDelta(baseFixture: any, candidate: any, cell: CostCell): string[] {
  const paths = differencePaths(baseFixture, candidate);
  const expected = ['cellId', 'costSliceId', 'fixtureId'];
  requireOk(
    paths.length === expected.length && expected.every((name) => paths.includes(name)),
    'COST_FIXTURE_DELTA_NOT_EXACT',
    JSON.stringify(paths),
  );
  requireOk(candidate.fixtureId === cell.fixtureId, 'COST_FIXTURE_ID_RULE');
  requireOk(candidate.cellId === cell.cellId, 'COST_FIXTURE_CELL_ID_RULE');
  requireOk(candidate.costSliceId === cell.costSliceId, 'COST_FIXTURE_COST_SLICE_RULE');
  requireOk(candidate.armId === baseFixture.armId, 'COST_FIXTURE_ARM_CHANGED');
  return paths;
}

/* -------------------------------------------------------------------- fees */

/**
 * The engine's single-sided all-in fee, recomputed independently with BigInt:
 * round-half-up(rawNotionalFen * bps / 10000) to the fen.
 */
export function halfUpCostFen(rawNotionalFen: number, bps: number): number {
  const numerator = BigInt(rawNotionalFen) * BigInt(bps);
  const denominator = 10000n;
  const rounded = (2n * numerator + denominator) / (2n * denominator);
  return Number(rounded);
}

/** Recompute every fill fee independently and report the mismatches. */
export function auditFillFees(events: readonly any[], bps: number): { fills: number; mismatches: string[]; totalFen: number } {
  const mismatches: string[] = [];
  let totalFen = 0;
  let fills = 0;
  for (const event of events) {
    if (event.kind !== 'ORDER_FILL_COMMITTED') continue;
    const fill = event.payload?.fill ?? {};
    fills += 1;
    const expected = halfUpCostFen(Number(fill.rawNotionalFen ?? 0), bps);
    totalFen += expected;
    if (expected !== Number(fill.costFen)) {
      mismatches.push(`FILL_FEE_MISMATCH:${String(fill.fillId)}:${expected}!=${String(fill.costFen)}`);
    }
    if (Number(fill.costBps) !== bps) {
      mismatches.push(`FILL_COST_BPS_MISMATCH:${String(fill.fillId)}:${String(fill.costBps)}!=${bps}`);
    }
  }
  return { fills, mismatches, totalFen };
}

/* -------------------------------------------------------------- authorisation */

/**
 * The current stage block of the checkpoint: the FIRST heading block, and only that block.
 * A historical hash anywhere else in the file is never an authorisation.
 */
export function currentCostStageBlock(checkpointText: string, stageId: string): { text: string; fields: Map<string, string> } {
  const start = checkpointText.indexOf('\n## ');
  requireOk(start >= 0, 'CHECKPOINT_CURRENT_BLOCK_MISSING');
  const from = start + 1;
  const next = checkpointText.indexOf('\n## ', from + 1);
  const text = next < 0 ? checkpointText.slice(from) : checkpointText.slice(from, next);
  requireOk(text.includes(stageId), 'CHECKPOINT_CURRENT_BLOCK_IS_NOT_THIS_STAGE', stageId);
  const fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*-\s*([A-Za-z0-9_]+)\s*[:：]\s*(.*)$/);
    if (!match) continue;
    fields.set(match[1], match[2].trim().replace(/^`|`$/g, ''));
  }
  return { text, fields };
}

export interface BatchAuthorizationContext {
  readonly checkpointText: string;
  readonly receiptAbsolutePath: string;
  readonly receiptFileSha256: string;
  readonly receipt: any;
  readonly mountRoot: string | null;
  readonly nowMs: number;
  readonly stageId: string;
  readonly sourceSha256: ReadonlyMap<string, string>;
  readonly inputSha256: ReadonlyMap<string, string>;
  readonly cells: readonly CostCell[];
}

export interface BatchAuthorization {
  readonly receipt: any;
  readonly receiptPath: string;
  readonly receiptSha256: string;
  readonly jobId: string;
  readonly workMountRoot: string;
}

/** The batch authorisation decision is a pure function of an injected context. */
export function evaluateBatchAuthorization(context: BatchAuthorizationContext): { ok: true; authorization: BatchAuthorization } | { ok: false; code: string; detail: string } {
  const deny = (code: string, detail = ''): { ok: false; code: string; detail: string } => ({ ok: false, code, detail });
  let block: { text: string; fields: Map<string, string> };
  try {
    block = currentCostStageBlock(context.checkpointText, context.stageId);
  } catch (error) {
    return deny('CHECKPOINT_CURRENT_BLOCK_MISSING', String(error));
  }
  const fields = block.fields;
  const stage = fields.get('stage') ?? '';
  if (!stage.startsWith(context.stageId)) return deny('CHECKPOINT_STAGE_MISMATCH', stage);
  const receiptPath = fields.get('batchExecutionReceiptPath');
  const receiptSha = fields.get('batchExecutionReceiptSha256');
  const state = fields.get('batchExecutionState');
  const remaining = fields.get('batchProducerRemaining');
  if (!receiptPath || !receiptSha) return deny('CHECKPOINT_BATCH_RECEIPT_NOT_BOUND', `path=${receiptPath} sha=${receiptSha}`);
  if (state !== 'RESERVED') return deny('CHECKPOINT_BATCH_STATE_NOT_RESERVED', String(state));
  if (remaining !== '1') return deny('CHECKPOINT_BATCH_BUDGET_NOT_ONE', String(remaining));
  if (context.receiptFileSha256 !== receiptSha) return deny('BATCH_RECEIPT_HASH_MISMATCH', context.receiptFileSha256);
  const receipt = context.receipt;
  if (receipt === null || typeof receipt !== 'object') return deny('BATCH_RECEIPT_MISSING');
  if (receipt.stageId !== context.stageId) return deny('BATCH_RECEIPT_STAGE_MISMATCH', String(receipt.stageId));
  if (receipt.attempt !== 'C0') return deny('BATCH_RECEIPT_ATTEMPT_MISMATCH', String(receipt.attempt));
  if (receipt.controller !== 'Codex') return deny('BATCH_RECEIPT_CONTROLLER_INVALID', String(receipt.controller));
  if (receipt.authorization !== 'ONE_BATCH_FOUR_CELL_EXECUTION') {
    return deny('BATCH_RECEIPT_AUTHORIZATION_INVALID', String(receipt.authorization));
  }
  const expiresAt = Date.parse(String(receipt.expiresAt));
  if (!Number.isFinite(expiresAt)) return deny('BATCH_RECEIPT_EXPIRED', String(receipt.expiresAt));
  if (expiresAt <= context.nowMs) return deny('BATCH_RECEIPT_EXPIRED', String(receipt.expiresAt));
  const receiptCells = receipt.cells;
  if (!Array.isArray(receiptCells) || receiptCells.length !== context.cells.length) {
    return deny('BATCH_RECEIPT_CELL_SET_MISMATCH', String(Array.isArray(receiptCells) ? receiptCells.length : 'none'));
  }
  for (const cell of context.cells) {
    const found = receiptCells.find((entry: any) => entry.cellKey === cell.cellKey);
    if (!found) return deny('BATCH_RECEIPT_CELL_MISSING', cell.cellKey);
    if (found.costSliceId !== cell.costSliceId || found.arm !== cell.arm || found.fixtureId !== cell.fixtureId || found.cellId !== cell.cellId) {
      return deny('BATCH_RECEIPT_CELL_IDENTITY_MISMATCH', cell.cellKey);
    }
    if (Number(found.remaining) !== 1) return deny('BATCH_RECEIPT_CELL_REMAINING_NOT_ONE', cell.cellKey);
  }
  if (!Array.isArray(receipt.sources)) return deny('BATCH_RECEIPT_SOURCE_SET_MISSING');
  for (const source of receipt.sources as any[]) {
    const expected = context.sourceSha256.get(String(source.path));
    if (expected === undefined) return deny('BATCH_RECEIPT_SOURCE_UNKNOWN', String(source.path));
    if (expected !== source.sha256) return deny('BATCH_RECEIPT_SOURCE_HASH_MISMATCH', String(source.path));
  }
  for (const name of SELF_FILES) {
    if (!(receipt.sources as any[]).some((source: any) => source.path === name)) {
      return deny('BATCH_RECEIPT_SOURCE_SET_INCOMPLETE', name);
    }
  }
  const inputs = receipt.inputs ?? {};
  for (const [key, expected] of context.inputSha256) {
    if (inputs[key] !== expected) return deny('BATCH_RECEIPT_INPUT_HASH_MISMATCH', key);
  }
  if (context.mountRoot === null) return deny('WORK_MOUNT_ROOT_UNAVAILABLE');
  if (receipt.expectedWorkMountRoot !== context.mountRoot) {
    return deny('BATCH_RECEIPT_JOB_ROOT_MISMATCH', `${String(receipt.expectedWorkMountRoot)} != ${context.mountRoot}`);
  }
  const jobId = path.basename(context.mountRoot);
  if (receipt.expectedJobId !== jobId) return deny('BATCH_RECEIPT_JOB_ID_MISMATCH', `${String(receipt.expectedJobId)} != ${jobId}`);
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

function authorizeBatch(gate: InputGate): BatchAuthorization {
  const checkpointText = fs.readFileSync(CHECKPOINT_PATH, 'utf8');
  const block = currentCostStageBlock(checkpointText, gate.manifest.stageId);
  const receiptRelative = block.fields.get('batchExecutionReceiptPath');
  requireOk(receiptRelative !== undefined, 'CHECKPOINT_BATCH_RECEIPT_NOT_BOUND');
  const absolute = path.isAbsolute(receiptRelative) ? receiptRelative : path.join(REPO, receiptRelative);
  requireOk(fs.existsSync(absolute), 'BATCH_RECEIPT_MISSING', absolute);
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
    ['contractSha256', gate.contractSha256],
    ['inputManifestSha256', gate.manifestSha256],
    ['priorAcceptanceSha256', gate.priorAcceptanceSha256],
    ['priorInputsSha256', gate.priorInputsSha256],
    ['gridManifestSha256', gate.gridManifestSha256],
    ['pairedManifestSha256', gate.pairedManifestSha256],
    ['launcherSha256', gate.launcherSha256],
  ]);
  const mountRoot = workMountRootFromMountInfo(fs.readFileSync('/proc/self/mountinfo', 'utf8'));
  const verdict = evaluateBatchAuthorization({
    checkpointText,
    receiptAbsolutePath: absolute,
    receiptFileSha256: receiptSha256,
    receipt,
    mountRoot,
    nowMs: Date.now(),
    stageId: gate.manifest.stageId,
    sourceSha256,
    inputSha256,
    cells: gate.cells,
  });
  requireOk(verdict.ok, verdict.ok ? '' : verdict.code, verdict.ok ? '' : verdict.detail);
  return verdict.authorization;
}

/** The batch right is consumed with `wx` BEFORE the producer is imported or called. */
export function consumeBatchOnce(authorization: BatchAuthorization): string {
  const consumptionPath = path.join(WORK, 'batch-consumption', `${authorization.receiptSha256}.json`);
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
          batchRightConsumed: true,
          actualProducerInvocations: 0,
          gridProducerInvocations: 0,
          network: 0,
        },
        null,
        2,
      )}\n`,
      { flag: 'wx' },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('BATCH_CONSUMPTION_ALREADY_RECORDED', consumptionPath);
    throw error;
  }
  return consumptionPath;
}

/** Each cell is consumed with `wx` before it is executed. */
export function consumeCellOnce(cellKey: string): string {
  const consumptionPath = path.join(WORK, 'cell-consumption', `${cellKey}.json`);
  fs.mkdirSync(path.dirname(consumptionPath), { recursive: true });
  try {
    fs.writeFileSync(
      consumptionPath,
      `${JSON.stringify({ cellKey, consumedAt: new Date().toISOString(), producerInvocations: 0 }, null, 2)}\n`,
      { flag: 'wx' },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('CELL_CONSUMPTION_ALREADY_RECORDED', cellKey);
    throw error;
  }
  return consumptionPath;
}

/* --------------------------------------------------------------- six arm set */

/** The six arms of the frozen package.  The denominators come from the input gate, never
 * from a stored report. */
export interface SixArmDefinition {
  readonly key: string;
  readonly arm: 'grid' | 'control';
  readonly costSliceId: string;
  readonly baseline: boolean;
}

export function sixArmDefinitions(gate: InputGate): SixArmDefinition[] {
  const definitions: SixArmDefinition[] = [];
  for (const cost of ['5bp', '20bp', '50bp']) {
    for (const arm of ['grid', 'control'] as const) {
      definitions.push({ key: `${cost}-${arm}`, arm, costSliceId: cost, baseline: cost === '5bp' });
    }
  }
  for (const cell of gate.cells) {
    const found = definitions.find((definition) => definition.key === cell.cellKey);
    requireOk(found !== undefined, 'SIX_ARM_SET_MISMATCH', cell.cellKey);
    requireOk(found.costSliceId === cell.costSliceId && found.arm === cell.arm, 'SIX_ARM_CELL_IDENTITY_MISMATCH', cell.cellKey);
  }
  requireOk(definitions.length === 6, 'SIX_ARM_COUNT', String(definitions.length));
  return definitions;
}

/** The exact set of arm keys the package must contain. */
export function expectedArmKeys(gate: InputGate): string[] {
  return sixArmDefinitions(gate).map((definition) => definition.key);
}

/* --------------------------------------------------------------------- arms */

export interface ArmBundle {
  readonly fixture: any;
  readonly journal: any;
  readonly state: any;
  readonly rationalCash: any;
}

/** The accepted 5bp baseline arms, read only. */
export function loadBaselineArms(gate: InputGate): { grid: ArmBundle; control: ArmBundle } {
  const grid: ArmBundle = {
    fixture: readJson<any>(path.join(gate.gridRoot, 'real/fixture.json')),
    journal: readJson<any>(path.join(gate.gridRoot, 'real/journal.json')),
    state: readJson<any>(path.join(gate.gridRoot, 'real/final-state.json')),
    rationalCash: readJson<any>(path.join(gate.gridRoot, 'real/rational-cash.json')),
  };
  const control: ArmBundle = {
    fixture: readJson<any>(path.join(gate.pairedRoot, 'control/fixture.json')),
    journal: readJson<any>(path.join(gate.pairedRoot, 'control/journal.json')),
    state: readJson<any>(path.join(gate.pairedRoot, 'control/final-state.json')),
    rationalCash: readJson<any>(path.join(gate.pairedRoot, 'control/rational-cash.json')),
  };
  return { grid, control };
}

/**
 * The independent economic verification of one cell.  The ACTUAL cost fixture is used; the
 * fixture is never switched back to 5bp to make a verification pass.
 */
export async function verifyCellEconomics(cell: CostCell, arm: ArmBundle): Promise<string[]> {
  const findings: string[] = [];
  const events = arm.journal.events as readonly any[];
  for (const event of events) {
    if (String(event.fixtureId) !== String(arm.fixture.fixtureId)) {
      findings.push('CELL_JOURNAL_FIXTURE_ID_MISMATCH');
      break;
    }
  }
  const bps = COST_SLICE_BPS[cell.costSliceId];
  const fees = auditFillFees(events, bps);
  findings.push(...fees.mismatches);
  if (arm.fixture.costSliceId !== cell.costSliceId) findings.push('CELL_FIXTURE_COST_SLICE_MISMATCH');
  const verifier = await import('../fixed-pool-rational/verify.js');
  try {
    const verification = verifier.verify(arm.fixture, events, arm.state, arm.rationalCash);
    if (!verification.ok) findings.push('CELL_INDEPENDENT_REPLAY_FAILED');
    const conservation = verification.cashShareConservation as any;
    if (conservation && conservation.allDailyErrorsZero === false) findings.push('CELL_CASH_SHARE_CONSERVATION_FAILED');
    if (Number(conservation?.finalCashErrorFen ?? 0) !== 0) findings.push('CELL_FINAL_CASH_ERROR');
  } catch (error) {
    findings.push(`CELL_VERIFICATION_ERROR:${String(error)}`);
  }
  return findings;
}

/* ------------------------------------------------------------ arm statistics */

/**
 * The execution statistics of one arm, computed from the raw journal and the projected
 * state.  This is an independent path: it does not use the metric module and it makes no
 * assumption about monotone fees or quantities.
 */
export interface ArmStatistics {
  readonly fillCount: number;
  readonly orderCount: number;
  readonly chainCount: number;
  readonly turnoverFen: number;
  readonly tradingFeesFen: number;
  readonly reservationCount: number;
  readonly reservedPeakFen: number;
  readonly heldQty: number;
  readonly heldValueFen: number;
  readonly availableCashFen: number;
  readonly reservedCashFen: number;
  readonly pendingCashFen: number;
  readonly receivablesFen: number;
  readonly navFen: number;
  readonly receivableCount: number;
  readonly netDividendsFen: number;
}

export function computeArmStatistics(journal: any, state: any): ArmStatistics {
  let fillCount = 0;
  let turnoverFen = 0;
  let tradingFeesFen = 0;
  let reservedPeakFen = 0;
  let reservedCashFen = 0;
  let receivableCount = 0;
  let netDividendsFen = 0;
  for (const event of journal.events as readonly any[]) {
    if (event.kind === 'ORDER_FILL_COMMITTED') {
      fillCount += 1;
      turnoverFen += Number(event.payload?.fill?.rawNotionalFen ?? 0);
      tradingFeesFen += Number(event.payload?.fill?.costFen ?? 0);
    }
    if (event.kind === 'RESERVATION_CREATED') {
      reservedCashFen += Number(event.payload?.availableCashDecreaseFen ?? 0);
      if (reservedCashFen > reservedPeakFen) reservedPeakFen = reservedCashFen;
    }
    if (event.kind === 'ORDER_TERMINATED') {
      reservedCashFen -= Number(event.payload?.reservationReleasedFen ?? 0);
    }
    if ((event.kind==='ORDER_FILL_COMMITTED' || event.kind==='ORDER_NO_FILL_TERMINATED') && typeof event.payload?.reservedCashAfterFen==='number') reservedCashFen=event.payload.reservedCashAfterFen;
    reservedPeakFen=Math.max(reservedPeakFen,reservedCashFen);
    if (event.kind === 'COMPANY_ACTION_APPLIED' && event.payload?.createdReceivable) {
      receivableCount += 1;
      netDividendsFen += Number(event.payload.createdReceivable.netFen ?? 0);
    }
  }
  const heldQty = (state.lots as readonly any[]).reduce((total, lot) => total + Number(lot.qty ?? 0), 0);
  const heldValueFen = (state.sessionCloses[state.sessionCloses.length - 1] as any).markedCoreFen +
    (state.sessionCloses[state.sessionCloses.length - 1] as any).markedTacticalFen;
  return {
    fillCount,
    orderCount: (state.orders as readonly any[]).length,
    chainCount: (state.chains as readonly any[]).length,
    turnoverFen,
    tradingFeesFen,
    reservationCount: (state.reservations as readonly any[]).length,
    reservedPeakFen,
    heldQty,
    heldValueFen,
    availableCashFen: Number(state.availableCashFen),
    reservedCashFen: Number(state.reservedCashFen),
    pendingCashFen: Number(state.pendingCashCreditFen),
    receivablesFen: Number(state.receivablesFen),
    navFen: Number(state.sessionCloses[state.sessionCloses.length - 1].navFen),
    receivableCount,
    netDividendsFen,
  };
}

/* ------------------------------------------------------------------- batch mode */

/** The producer call is injected so the same executor can be driven by a failing stub. */
export type ProducerRunner = (
  cell: CostCell,
  fixture: any,
  rationalCash: any,
  capture: (partial: { journal: any; state: any; error?: string }) => void,
) => Promise<{ journal: any; state: any }>;

async function defaultProducerRunner(
  _cell: CostCell,
  fixture: any,
  rationalCash: any,
  capture: (partial: { journal: any; state: any; error?: string }) => void,
): Promise<{ journal: any; state: any }> {
  producerImported = true;
  const projector = await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.js');
  const producer = await import(
    '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/rational-cash-v1/producer-session.js'
  );
  let work: any = null;
  try {
    work = projector.e3InitialWorking(fixture);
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
    // CR05: every stage after the work object exists is inside the capture.
    let partialState: any = null;
    if (work !== null) {
      try {
        partialState = projector.e3ProjectState(work);
      } catch {
        partialState = null;
      }
    }
    capture({
      journal: work === null ? null : { fixtureId: fixture.fixtureId, events: work.events },
      state: partialState,
      error: String(error),
    });
    throw error;
  }
}

export interface CellOutcome {
  readonly cellKey: string;
  readonly attempted: boolean;
  readonly executed: boolean;
  readonly producerInvocations: number;
  readonly findings: string[];
  readonly error: string | null;
}

export interface BatchOutcome {
  readonly outcomes: CellOutcome[];
  readonly attempted: string[];
  readonly executed: string[];
  readonly notAttempted: string[];
  readonly actualProducerInvocations: number;
  readonly mandatoryFailures: string[];
  readonly payloads: Record<string, ArmPayload>;
  readonly arms: Record<string, any>;
  readonly summary: any;
}

/**
 * The atomic batch flow.  A mandatory error (the replay throws or is not ok, the economic
 * verification fails, the independent audit has findings) stops the remaining cells at once.
 * Nothing is refunded and nothing is re-run; the executed and not-attempted sets are exact.
 */
export async function executeCostCells(
  gate: InputGate,
  baseline: { grid: ArmBundle; control: ArmBundle },
  outRoot: string,
  runner: ProducerRunner = defaultProducerRunner,
): Promise<BatchOutcome> {
  const outcomes: CellOutcome[] = [];
  const attempted: string[] = [];
  const executed: string[] = [];
  const payloads: Record<string, ArmPayload> = {};
  const arms: Record<string, any> = {};
  const mandatoryFailures: string[] = [];
  let actualProducerInvocations = 0;
  let stopped = false;
  let progressRevision=0;
  const progress=(phase:string,error:string|null=null):void=>{
    const value={phase,error,attemptedCells:[...attempted],executedCells:[...executed],
      notAttemptedCells:gate.cells.map(c=>c.cellKey).filter(k=>!attempted.includes(k)),
      actualProducerInvocations,mandatoryFailures:[...mandatoryFailures],outcomes:[...outcomes]};
    fs.mkdirSync(outRoot,{recursive:true});
    fs.writeFileSync(path.join(outRoot,`execution-progress-${progressRevision++}.json`),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
    fs.writeFileSync(path.join(outRoot,'execution-progress.json'),JSON.stringify(value,null,2)+'\n');
  };
  progress('initialized');

  // The baseline arms are the accepted byte copies.
  payloads['5bp-grid'] = {
    files: {
      'fixture.json': fs.readFileSync(path.join(gate.gridRoot, 'real/fixture.json')),
      'journal.json': fs.readFileSync(path.join(gate.gridRoot, 'real/journal.json')),
      'final-state.json': fs.readFileSync(path.join(gate.gridRoot, 'real/final-state.json')),
      'rational-cash.json': fs.readFileSync(path.join(gate.gridRoot, 'real/rational-cash.json')),
    },
  };
  payloads['5bp-control'] = {
    files: {
      'fixture.json': fs.readFileSync(path.join(gate.pairedRoot, 'control/fixture.json')),
      'journal.json': fs.readFileSync(path.join(gate.pairedRoot, 'control/journal.json')),
      'final-state.json': fs.readFileSync(path.join(gate.pairedRoot, 'control/final-state.json')),
      'rational-cash.json': fs.readFileSync(path.join(gate.pairedRoot, 'control/rational-cash.json')),
    },
  };

  for (const cell of gate.cells) {
    if (stopped) {
      outcomes.push({ cellKey: cell.cellKey, attempted: false, executed: false, producerInvocations: 0, findings: [], error: null });
      continue;
    }
    attempted.push(cell.cellKey);
    const cellDir = path.join(outRoot, 'cells', cell.cellKey);
    const findings: string[] = [];
    let error: string | null = null;
    let producerInvocations = 0;
    progress('cell_attempt_started');
    try {
    const base = cell.arm === 'grid' ? baseline.grid : baseline.control;
    const fixture = deriveCostFixture(base.fixture, cell);
    // CR05: the inputs are stored before the producer is called.
    fs.mkdirSync(cellDir, { recursive: true });
    fs.writeFileSync(path.join(cellDir, 'fixture.json'), `${JSON.stringify(fixture, jsonReplacer, 2)}\n`);
    fs.writeFileSync(
      path.join(cellDir, 'rational-cash.json'),
      cell.arm === 'grid'
        ? fs.readFileSync(path.join(gate.gridRoot, 'real/rational-cash.json'))
        : fs.readFileSync(path.join(gate.pairedRoot, 'control/rational-cash.json')),
    );
    const capture = (partial: { journal: any; state: any; error?: string }): void => {
      const write = (name: string, value: unknown): void => {
        try {
          fs.writeFileSync(path.join(cellDir, name), `${JSON.stringify(value, jsonReplacer, 2)}\n`);
        } catch {
          /* the partial is best effort */
        }
      };
      write('partial-journal.json', partial.journal);
      write('partial-state.json', partial.state);
      write('partial-error.json', { error: partial.error ?? null, at: new Date().toISOString() });
    };
    let run: { journal: any; state: any } | null = null;
    try {
      consumeCellOnce(cell.cellKey);
      producerInvocations += 1;
      actualProducerInvocations += 1;
      progress('producer_invoked');
      run = await runner(cell, fixture, base.rationalCash, capture);
      executed.push(cell.cellKey);
      progress('producer_returned');
    } catch (producerError) {
      error = String(producerError);
      findings.push(`CELL_PRODUCER_FAILED:${cell.cellKey}`);
    }
    if (run === null) {
      outcomes.push({ cellKey: cell.cellKey, attempted: true, executed: false, producerInvocations, findings, error });
      mandatoryFailures.push(...findings);
      stopped = true; // CR04: the remaining cells are never started.
      progress('producer_failed',error);
      continue;
    }
    // The complete originals are stored before any verification.
    fs.writeFileSync(path.join(cellDir, 'journal.json'), `${JSON.stringify(run.journal, jsonReplacer, 2)}\n`);
    fs.writeFileSync(path.join(cellDir, 'final-state.json'), `${JSON.stringify(run.state, jsonReplacer, 2)}\n`);
    let replay: any = null;
    try {
      const replayModule = await import(
        '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.js'
      );
      replay = replayModule.v3ReplayJournal(fixture, run.journal.events, base.rationalCash);
      fs.writeFileSync(path.join(cellDir, 'independent-replay-evidence.json'), `${JSON.stringify(replay, jsonReplacer, 2)}\n`);
      if (!replay.ok) findings.push(`CELL_REPLAY_NOT_OK:${cell.cellKey}`);
    } catch (replayError) {
      findings.push(`CELL_REPLAY_ERROR:${cell.cellKey}:${String(replayError)}`);
      fs.writeFileSync(path.join(cellDir, 'replay-error.json'), `${JSON.stringify({ error: String(replayError) }, jsonReplacer, 2)}\n`);
    }
    findings.push(...(await verifyCellEconomics(cell, { fixture, journal: run.journal, state: run.state, rationalCash: base.rationalCash })));
    const report = computeArmReport({ fixture, events: run.journal.events, state: run.state });
    const audit = auditReport(report, { fixture, events: run.journal.events, state: run.state });
    findings.push(...audit.map((finding) => `${cell.cellKey}:${finding.field}:${finding.expected}!=${finding.actual}`));
    if (!report.identities.allOk) findings.push(`${cell.cellKey}:IDENTITY_FAILED`);
    const statistics = computeArmStatistics(run.journal, run.state);
    fs.writeFileSync(
      path.join(cellDir, 'report.json'),
      `${JSON.stringify({ cell, report, statistics, auditFindings: audit }, jsonReplacer, 2)}\n`,
    );
    payloads[cell.cellKey] = {
      files: {
        'fixture.json': fs.readFileSync(path.join(cellDir, 'fixture.json')),
        'journal.json': fs.readFileSync(path.join(cellDir, 'journal.json')),
        'final-state.json': fs.readFileSync(path.join(cellDir, 'final-state.json')),
        'rational-cash.json': fs.readFileSync(path.join(cellDir, 'rational-cash.json')),
        'independent-replay-evidence.json': fs.readFileSync(path.join(cellDir, 'independent-replay-evidence.json')),
        'report.json': fs.readFileSync(path.join(cellDir, 'report.json')),
      },
    };
    arms[cell.cellKey] = { arm: cell.arm, costSliceId: cell.costSliceId, baseline: false, report, statistics, auditFindings: audit };
    outcomes.push({ cellKey: cell.cellKey, attempted: true, executed: true, producerInvocations, findings, error });
    if (findings.length > 0) {
      mandatoryFailures.push(...findings);
      stopped = true; // CR04: any mandatory error stops the remaining cells.
    }
    progress(findings.length?'cell_verification_failed':'cell_completed');
    } catch(postError) {
      error=String(postError); findings.push(`CELL_POSTPROCESS_ERROR:${cell.cellKey}:${error}`);
      mandatoryFailures.push(...findings);
      if(!outcomes.some(o=>o.cellKey===cell.cellKey)) outcomes.push({cellKey:cell.cellKey,attempted:true,
        executed:executed.includes(cell.cellKey),producerInvocations,findings,error});
      stopped=true;
      progress('cell_postprocess_failed',error);
    }
  }

  // The baseline arms are audited as well, so the six arm set is complete when it can be.
  for (const key of ['5bp-grid', '5bp-control']) {
    if (arms[key] !== undefined) continue;
    const bundle = key === '5bp-grid' ? baseline.grid : baseline.control;
    const report = computeArmReport({ fixture: bundle.fixture, events: bundle.journal.events, state: bundle.state });
    const statistics = computeArmStatistics(bundle.journal, bundle.state);
    const audit = auditReport(report, { fixture: bundle.fixture, events: bundle.journal.events, state: bundle.state });
    mandatoryFailures.push(...audit.map((finding) => `${key}:${finding.field}`));
    arms[key] = { arm: key.endsWith('grid') ? 'grid' : 'control', costSliceId: '5bp', baseline: true, report, statistics, auditFindings: audit };
  }

  const summary = buildSixArmSummary(gate, arms, {
    attempted,
    executed,
    actualProducerInvocations,
    mandatoryFailures,
  });
  return {
    outcomes,
    attempted,
    executed,
    notAttempted: gate.cells.map((cell) => cell.cellKey).filter((key) => !attempted.includes(key)),
    actualProducerInvocations,
    mandatoryFailures,
    payloads,
    arms,
    summary,
  };
}

/** The six arm summary: the arms, the full paired block per cost, the deltas and the state. */
export function buildSixArmSummary(gate: InputGate, arms: Record<string, any>, execution: any): any {
  const pairedByCost: Record<string, any> = {};
  for (const cost of ['5bp', '20bp', '50bp']) {
    const grid = arms[`${cost}-grid`]?.report;
    const control = arms[`${cost}-control`]?.report;
    if (!grid || !control) continue;
    pairedByCost[cost] = computePairedReport(grid, control);
  }
  const versusBaseline: Record<string, any> = {};
  for (const key of Object.keys(arms)) {
    if (key.startsWith('5bp-')) continue;
    const cell = arms[key];
    const base = arms[`5bp-${cell.arm}`];
    if (!base) continue;
    versusBaseline[key] = {
      netPnlDeltaFen: cell.report.netPnlFen - base.report.netPnlFen,
      finalNavDeltaFen: cell.report.finalNavFen - base.report.finalNavFen,
      corePricePnlDeltaFen: cell.report.decomposition.corePricePnlFen - base.report.decomposition.corePricePnlFen,
      tacticalPricePnlDeltaFen: cell.report.decomposition.tacticalPricePnlFen - base.report.decomposition.tacticalPricePnlFen,
      netDividendsDeltaFen: cell.report.decomposition.netDividendsFen - base.report.decomposition.netDividendsFen,
      tradingFeesDeltaFen: cell.report.decomposition.tradingFeesFen - base.report.decomposition.tradingFeesFen,
      identityFen:
        cell.report.decomposition.corePricePnlFen - base.report.decomposition.corePricePnlFen +
        (cell.report.decomposition.tacticalPricePnlFen - base.report.decomposition.tacticalPricePnlFen) +
        (cell.report.decomposition.netDividendsFen - base.report.decomposition.netDividendsFen) -
        (cell.report.decomposition.tradingFeesFen - base.report.decomposition.tradingFeesFen) -
        (cell.report.netPnlFen - base.report.netPnlFen),
      occupancyRate: {
        cell: cell.report.occupancy.averageOccupancyRate,
        baseline: base.report.occupancy.averageOccupancyRate,
      },
      statistics: {
        fillCount: cell.statistics.fillCount - base.statistics.fillCount,
        orderCount: cell.statistics.orderCount - base.statistics.orderCount,
        chainCount: cell.statistics.chainCount - base.statistics.chainCount,
        turnoverFen: cell.statistics.turnoverFen - base.statistics.turnoverFen,
        tradingFeesFen: cell.statistics.tradingFeesFen - base.statistics.tradingFeesFen,
        reservationCount: cell.statistics.reservationCount - base.statistics.reservationCount,
        reservedPeakFen: cell.statistics.reservedPeakFen - base.statistics.reservedPeakFen,
        heldQty: cell.statistics.heldQty - base.statistics.heldQty,
        heldValueFen: cell.statistics.heldValueFen - base.statistics.heldValueFen,
        availableCashFen: cell.statistics.availableCashFen - base.statistics.availableCashFen,
        navFen: cell.statistics.navFen - base.statistics.navFen,
      },
      note: 'mechanical cost counterfactual on the same opened conditional sample; not equal-exposure alpha, not a constant-path fee deduction and no monotonicity assumption',
    };
  }
  return {
    schemaVersion: 'elg.cost-robustness.report.v2',
    stageId: gate.manifest.stageId,
    attempt: 'C0',
    layout: 'cells/<armKey>/{fixture,journal,final-state,rational-cash}.json for all six arms; independent-replay-evidence.json and report.json for the four new arms; report.json; manifest.json; SHA256SUMS',
    arms,
    pairedByCost,
    versusBaseline,
    execution: {
      attemptedCells: execution.attempted,
      executedCells: execution.executed,
      notAttemptedCells: gate.cells.map((cell) => cell.cellKey).filter((key: string) => !execution.attempted.includes(key)),
      actualProducerInvocations: execution.actualProducerInvocations,
      producerBudgetMaximum: 4,
      mandatoryFailures: execution.mandatoryFailures,
      status: execution.mandatoryFailures.length === 0 ? 'COMPLETED' : 'STOPPED_ON_MANDATORY_FAILURE',
    },
    qualifications: {
      openedConditionalSample: true,
      formalDataReady: false,
      pitQualified: false,
      completeCorporateActions: false,
      alphaQualified: false,
      forwardEvidence: false,
      productionEligible: false,
    },
  };
}

async function runBatch(gate: InputGate): Promise<any> {
  assertOfflineSandbox();
  const authorization = authorizeBatch(gate);
  // The batch right is consumed before the producer module is imported.
  consumeBatchOnce(authorization);
  const baseline = loadBaselineArms(gate);
  const outRoot = path.join(WORK, 'cost-robustness-root');
  let outcome: BatchOutcome;
  try {
    outcome = await executeCostCells(gate, baseline, outRoot);
  } catch (error) {
    // The report construction or the sealing failed: the already written originals stay.
    const progressPath=path.join(outRoot,'execution-progress.json');
    const execution=fs.existsSync(progressPath)?readJson(progressPath):{attemptedCells:[],executedCells:[],notAttemptedCells:gate.cells.map(c=>c.cellKey),actualProducerInvocations:0};
    const failure = { status: 'FAILED_BEFORE_SEAL', error: String(error), execution, at: new Date().toISOString() };
    try {
      writeJsonExclusive(path.join(outRoot, 'top-level-failure.json'), failure);
    } catch {
      /* best effort */
    }
    process.exitCode = 3;
    return failure;
  }
  const summary = { ...outcome.summary, execution: { ...outcome.summary.execution, batchReceiptSha256: authorization.receiptSha256, jobId: authorization.jobId, workMountRoot: authorization.workMountRoot, batchRightConsumed: true } };
  writeJsonExclusive(path.join(outRoot,'batch-outcome.json'),summary);
  try {
    writeCostSeal(outRoot, gate, outcome.payloads, summary);
  } catch (error) {
    const failure = { status: 'SEAL_FAILED', error: String(error), execution: summary.execution, at: new Date().toISOString() };
    writeJsonExclusive(path.join(outRoot, 'top-level-failure.json'), failure);
    process.exitCode = 3;
    return failure;
  }
  if (outcome.mandatoryFailures.length > 0) process.exitCode = 3;
  return summary;
}

export interface ArmPayload {
  /** The exact bytes of every file of the arm, keyed by its name inside the cell folder. */
  readonly files: Readonly<Record<string, Buffer>>;
}

/**
 * The one and only writer of the frozen layout:
 *   cells/<armKey>/{fixture,journal,final-state,rational-cash}.json for all six arms, plus
 *   independent-replay-evidence.json and report.json for the four new arms, plus the summary
 *   report.json, the manifest.json and the SHA256SUMS.
 */
export function writeCostSeal(outRoot: string, gate: InputGate, payloads: Record<string, ArmPayload>, summary: unknown): void {
  const definitions = sixArmDefinitions(gate);
  for (const definition of definitions) {
    const payload = payloads[definition.key];
    requireOk(payload !== undefined, 'SIX_ARM_PAYLOAD_MISSING', definition.key);
    const dir = path.join(outRoot, 'cells', definition.key);
    fs.mkdirSync(dir, { recursive: true });
    for (const name of Object.keys(payload.files).sort()) {
      fs.writeFileSync(path.join(dir, name), payload.files[name]);
    }
  }
  fs.writeFileSync(path.join(outRoot, 'report.json'), `${JSON.stringify(summary, jsonReplacer, 2)}\n`);
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const walk = (dir: string, relative: string): void => {
    for (const name of fs.readdirSync(dir).sort()) {
      const absolute = path.join(dir, name);
      const rel = relative === '' ? name : `${relative}/${name}`;
      if (fs.statSync(absolute).isDirectory()) walk(absolute, rel);
      else if (rel !== 'manifest.json' && rel !== 'SHA256SUMS') {
        files.push({ path: rel, bytes: fs.statSync(absolute).size, sha256: sha256File(absolute) });
      }
    }
  };
  walk(outRoot, '');
  const manifest = {
    schemaVersion: 'elg.cost-robustness.seal.v2',
    stageId: gate.manifest.stageId,
    layout: 'cells/<armKey>/{fixture,journal,final-state,rational-cash}.json for all six arms; independent-replay-evidence.json and report.json for the four new arms; report.json; manifest.json; SHA256SUMS',
    trustedInputs: {
      contractSha256: gate.contractSha256,
      inputManifestSha256: gate.manifestSha256,
      priorAcceptanceSha256: gate.priorAcceptanceSha256,
      priorInputsSha256: gate.priorInputsSha256,
      gridManifestSha256: gate.gridManifestSha256,
      pairedManifestSha256: gate.pairedManifestSha256,
      launcherSha256: gate.launcherSha256,
    },
    cells: gate.cells.map((cell) => ({
      cellKey: cell.cellKey,
      costSliceId: cell.costSliceId,
      arm: cell.arm,
      fixtureId: cell.fixtureId,
      cellId: cell.cellId,
      producerMaximum: cell.producerMaximum,
    })),
    arms: definitions.map((definition) => ({ key: definition.key, arm: definition.arm, costSliceId: definition.costSliceId, baseline: definition.baseline })),
    baselineBindings: { grid: gate.baselineGrid, control: gate.baselineControl },
    files,
  };
  fs.writeFileSync(path.join(outRoot, 'manifest.json'), `${JSON.stringify(manifest, jsonReplacer, 2)}\n`);
  const sums = files
    .map((file) => `${file.sha256}  ${file.path}`)
    .concat([`${sha256File(path.join(outRoot, 'manifest.json'))}  manifest.json`])
    .join('\n');
  fs.writeFileSync(path.join(outRoot, 'SHA256SUMS'), `${sums}\n`);
}

/**
 * The new-process, sealed-only readback.  The denominators, the arm set, the cell
 * definitions and the trusted identities come from the input gate, never from the stored
 * report.  A stored report with an empty arm set, a forged net increment, a forged
 * qualification flag or a re-signed manifest is rejected.
 */
export async function readbackSealedRoot(
  root: string,
  manifestSha256: string,
  gate: InputGate | undefined,
  outputName = 'cost-robustness-readback.json',
): Promise<any> {
  requireOk(gate !== undefined, 'READBACK_GATE_REQUIRED');
  requireOk(!producerImported, 'READBACK_PRODUCER_MUST_NOT_BE_IMPORTED');
  validateSealedPackage(root, manifestSha256);
  const findings: string[] = [];
  const manifest = readJson<any>(path.join(root, 'manifest.json'));

  if (manifest.schemaVersion !== 'elg.cost-robustness.seal.v2') findings.push('SEAL_SCHEMA_MISMATCH');
  if (manifest.stageId !== gate.manifest.stageId) findings.push('SEAL_STAGE_MISMATCH');
  const trusted: Record<string, string> = {
    contractSha256: gate.contractSha256,
    inputManifestSha256: gate.manifestSha256,
    priorAcceptanceSha256: gate.priorAcceptanceSha256,
    priorInputsSha256: gate.priorInputsSha256,
    gridManifestSha256: gate.gridManifestSha256,
    pairedManifestSha256: gate.pairedManifestSha256,
    launcherSha256: gate.launcherSha256,
  };
  for (const [key, expected] of Object.entries(trusted)) {
    if (String(manifest.trustedInputs?.[key]) !== expected) findings.push(`SEAL_TRUSTED_INPUT_MISMATCH:${key}`);
  }
  const manifestCells = (manifest.cells ?? []) as any[];
  if (manifestCells.length !== gate.cells.length) findings.push('SEAL_CELL_COUNT_MISMATCH');
  for (const cell of gate.cells) {
    const found = manifestCells.find((entry) => entry.cellKey === cell.cellKey);
    if (!found) {
      findings.push(`SEAL_CELL_MISSING:${cell.cellKey}`);
      continue;
    }
    if (
      found.costSliceId !== cell.costSliceId ||
      found.arm !== cell.arm ||
      found.fixtureId !== cell.fixtureId ||
      found.cellId !== cell.cellId ||
      Number(found.producerMaximum) !== 1
    ) {
      findings.push(`SEAL_CELL_IDENTITY_MISMATCH:${cell.cellKey}`);
    }
  }
  const expectedKeys = expectedArmKeys(gate).slice().sort();
  const cellsDir = path.join(root, 'cells');
  const actualKeys = fs.existsSync(cellsDir) ? fs.readdirSync(cellsDir).sort() : [];
  if (actualKeys.join('|') !== expectedKeys.join('|')) {
    findings.push(`SEAL_ARM_SET_MISMATCH:${actualKeys.join('|')}`);
  }

  const stored = readJson<any>(path.join(root, 'report.json'));
  if(Object.keys(stored.arms??{}).sort().join('|')!==expectedKeys.join('|')) findings.push('STORED_ARM_SET_MISMATCH');
  if(stored.schemaVersion!=='elg.cost-robustness.report.v2' || stored.stageId!==gate.manifest.stageId) findings.push('STORED_REPORT_IDENTITY_MISMATCH');
  const arms: Record<string, any> = {};
  const armInputs: Record<string, any> = {};
  const definitions = sixArmDefinitions(gate);

  for (const definition of definitions) {
    const key = definition.key;
    const dir = path.join(cellsDir, key);
    if (!fs.existsSync(dir)) {
      findings.push(`ARM_DIRECTORY_MISSING:${key}`);
      continue;
    }
    const fixture = readJson<any>(path.join(dir, 'fixture.json'));
    const journal = readJson<any>(path.join(dir, 'journal.json'));
    const state = readJson<any>(path.join(dir, 'final-state.json'));
    const cash = readJson<any>(path.join(dir, 'rational-cash.json'));
    armInputs[key] = { fixture, events: journal.events, state };
    if (definition.baseline) {
      const bindings = definition.arm === 'grid' ? gate.baselineGrid : gate.baselineControl;
      const expected: Record<string, string | undefined> = {
        'fixture.json': bindings.fixtureSha256 ?? (bindings as any)['fixture.json'],
        'journal.json': bindings.journalSha256 ?? (bindings as any)['journal.json'],
        'final-state.json': bindings.stateSha256 ?? (bindings as any)['final-state.json'],
        'rational-cash.json': bindings.rationalCashSha256 ?? (bindings as any)['rational-cash.json'],
      };
      for (const [name, sha] of Object.entries(expected)) {
        if (sha === undefined) {
          findings.push(`BASELINE_BINDING_MISSING:${key}:${name}`);
          continue;
        }
        if (sha256File(path.join(dir, name)) !== sha) findings.push(`BASELINE_BYTE_MISMATCH:${key}:${name}`);
      }
    } else {
      const cell = gate.cells.find((entry) => entry.cellKey === key);
      if (cell === undefined) {
        findings.push(`CELL_DEFINITION_MISSING:${key}`);
      } else {
        const baselineFixture = cell.arm === 'grid'
          ? readJson<any>(path.join(gate.gridRoot, 'real/fixture.json'))
          : readJson<any>(path.join(gate.pairedRoot, 'control/fixture.json'));
        try {
          assertExactCostDelta(baselineFixture, fixture, cell);
        } catch (error) {
          findings.push(`COST_DELTA_MISMATCH:${key}:${String(error)}`);
        }
        const baselineCashBytes = cell.arm === 'grid'
          ? fs.readFileSync(path.join(gate.gridRoot, 'real/rational-cash.json'))
          : fs.readFileSync(path.join(gate.pairedRoot, 'control/rational-cash.json'));
        if (!baselineCashBytes.equals(fs.readFileSync(path.join(dir,'rational-cash.json')))) {
          findings.push(`SIDE_TABLE_MISMATCH:${key}`);
        }
      }
    }
    const bps = COST_SLICE_BPS[definition.costSliceId];
    findings.push(...auditFillFees(journal.events as readonly any[], bps).mismatches.map((entry) => `${key}:${entry}`));
    const replayModule = await import(
      '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.js'
    );
    try {
      const replay = replayModule.v3ReplayJournal(fixture, journal.events, cash);
      if (!replay.ok) findings.push(`ARM_REPLAY_NOT_OK:${key}`);
    } catch (error) {
      findings.push(`ARM_REPLAY_ERROR:${key}:${String(error)}`);
    }
    const verifier = await import('../fixed-pool-rational/verify.js');
    try {
      const verification = verifier.verify(fixture, journal.events, state, cash);
      if (!verification.ok) findings.push(`ARM_VERIFY_FAILED:${key}`);
      const conservation = verification.cashShareConservation as any;
      if (conservation && conservation.allDailyErrorsZero === false) findings.push(`ARM_CONSERVATION_FAILED:${key}`);
      if (Number(conservation?.finalCashErrorFen ?? 0) !== 0) findings.push(`ARM_FINAL_CASH_ERROR:${key}`);
    } catch (error) {
      findings.push(`ARM_VERIFY_ERROR:${key}:${String(error)}`);
    }
    const recomputed = computeArmReport({ fixture, events: journal.events, state });
    if (!recomputed.identities.allOk) findings.push(`ARM_IDENTITY_FAILED:${key}`);
    const storedArm = stored.arms?.[key];
    if (!storedArm) {
      findings.push(`STORED_ARM_MISSING:${key}`);
      continue;
    }
    if(storedArm.arm!==definition.arm || storedArm.costSliceId!==definition.costSliceId || storedArm.baseline!==definition.baseline) findings.push(`STORED_ARM_METADATA_MISMATCH:${key}`);
    findings.push(
      ...auditReport(storedArm.report, { fixture, events: journal.events, state }).map(
        (finding) => `${key}:${finding.field}:${finding.expected}!=${finding.actual}`,
      ),
    );
    const statistics = computeArmStatistics(journal, state);
    for (const field of Object.keys(statistics)) {
      if (String((storedArm.statistics ?? {})[field]) !== String((statistics as any)[field])) {
        findings.push(`STORED_STATISTICS_MISMATCH:${key}:${field}`);
      }
    }
    arms[key] = { arm: definition.arm, costSliceId: definition.costSliceId, baseline: definition.baseline, report: recomputed, statistics };
  }

  for (const cost of ['5bp', '20bp', '50bp']) {
    const grid = arms[`${cost}-grid`];
    const control = arms[`${cost}-control`];
    if (!grid || !control) {
      findings.push(`PAIRED_ARM_MISSING:${cost}`);
      continue;
    }
    const storedPaired = stored.pairedByCost?.[cost];
    if (!storedPaired) {
      findings.push(`PAIRED_BLOCK_MISSING:${cost}`);
      continue;
    }
    findings.push(
      ...auditPairedReport({
        report: { grid: grid.report, control: control.report, paired: storedPaired },
        grid: armInputs[`${cost}-grid`],
        control: armInputs[`${cost}-control`],
      }).map((finding) => `${cost}:${finding.field}:${finding.expected}!=${finding.actual}`),
    );
    const recomputedPaired = computePairedReport(grid.report, control.report);
    if (canonicalSha256(recomputedPaired.netIncrementFen) !== canonicalSha256(storedPaired.netIncrementFen)) {
      findings.push(`PAIRED_NET_INCREMENT_MISMATCH:${cost}`);
    }
    if (canonicalSha256(recomputedPaired.components) !== canonicalSha256(storedPaired.components)) {
      findings.push(`PAIRED_COMPONENTS_MISMATCH:${cost}`);
    }
    if (canonicalSha256(recomputedPaired.perSession) !== canonicalSha256(storedPaired.perSession)) {
      findings.push(`PAIRED_PER_SESSION_MISMATCH:${cost}`);
    }
  }

  const executionStored = stored.execution ?? {};
  const recomputedSummary = buildSixArmSummary(gate, arms, {
    attempted: executionStored.attemptedCells ?? [],
    executed: executionStored.executedCells ?? [],
    actualProducerInvocations: Number(executionStored.actualProducerInvocations ?? 0),
    mandatoryFailures: executionStored.mandatoryFailures ?? [],
  });
  if (canonicalSha256(recomputedSummary.versusBaseline) !== canonicalSha256(stored.versusBaseline ?? {})) {
    findings.push('VERSUS_BASELINE_MISMATCH');
  }
  const qualifications = stored.qualifications ?? {};
  if (qualifications.openedConditionalSample !== true) findings.push('QUALIFICATION_SAMPLE_FLAG');
  for (const flag of ['formalDataReady', 'pitQualified', 'completeCorporateActions', 'alphaQualified', 'forwardEvidence', 'productionEligible']) {
    if (qualifications[flag] !== false) findings.push(`QUALIFICATION_MUST_BE_FALSE:${flag}`);
  }
  const executedKeys = definitions.filter((definition) => !definition.baseline).map((definition) => definition.key);
  const storedExecuted = (executionStored.executedCells ?? []) as string[];
  for (const key of storedExecuted) {
    if (!executedKeys.includes(key)) findings.push(`EXECUTION_UNKNOWN_CELL:${key}`);
  }
  const storedNotAttempted = (executionStored.notAttemptedCells ?? []) as string[];
  for (const key of executedKeys) {
    if (!storedExecuted.includes(key) && !storedNotAttempted.includes(key)) {
      findings.push(`EXECUTION_CELL_UNACCOUNTED:${key}`);
    }
  }
  if (Number(executionStored.actualProducerInvocations ?? -1) !== storedExecuted.length) {
    findings.push('EXECUTION_PRODUCER_COUNT_MISMATCH');
  }
  if (Number(executionStored.actualProducerInvocations ?? 0) > 4) findings.push('EXECUTION_PRODUCER_BUDGET_EXCEEDED');
  const fullOrder=gate.cells.map(c=>c.cellKey);
  if(executionStored.status!=='COMPLETED' || executionStored.actualProducerInvocations!==4 ||
    canonicalSha256(executionStored.attemptedCells)!==canonicalSha256(fullOrder) ||
    canonicalSha256(executionStored.executedCells)!==canonicalSha256(fullOrder) ||
    !Array.isArray(executionStored.notAttemptedCells) || executionStored.notAttemptedCells.length!==0 ||
    !Array.isArray(executionStored.mandatoryFailures) || executionStored.mandatoryFailures.length!==0 ||
    executionStored.producerBudgetMaximum!==4) findings.push('EXECUTION_NOT_COMPLETE_SUCCESS');
    if (executionStored.status !== 'COMPLETED' && executionStored.status !== 'STOPPED_ON_MANDATORY_FAILURE') {
    findings.push('EXECUTION_STATUS_INVALID');
  }

  const readback = {
    schemaVersion: 'elg.cost-robustness.readback.v2',
    root,
    manifestSha256,
    producerImported: false,
    storedReportSha256: sha256File(path.join(root, 'report.json')),
    expectedArmKeys:expectedKeys,
    actualArmKeys: actualKeys,
    recomputedArms: arms,
    mandatoryFailures: findings,
  };
  writeJsonExclusive(path.join(WORK, outputName), readback);
  if (findings.length > 0) process.exitCode = 3;
  return readback;
}

/* --------------------------------------------------------------------- modes */

function argumentOf(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) return undefined;
  return value;
}

/** Reporting only: runBatch stores the execution summary under `execution`. */
export function batchConsoleSummary(report:any):{status:string;actualProducerInvocations:number;mandatoryFailures:number} {
  const execution=report?.execution;
  const failures=Array.isArray(execution?.mandatoryFailures)?execution.mandatoryFailures:[];
  const complete=execution?.status==='COMPLETED' && execution.actualProducerInvocations===4 && failures.length===0;
  return {status:complete?'BATCH_EXECUTED':'BATCH_STOPPED',
    actualProducerInvocations:Number.isSafeInteger(execution?.actualProducerInvocations)?execution.actualProducerInvocations:0,
    mandatoryFailures:failures.length || (complete?0:1)};
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const mode = argv[0];
  requireOk(['unit', 'batch', 'analyze', 'readback'].includes(mode ?? ''), 'MODE_REQUIRED', 'unit | batch | analyze | readback');
  assertOfflineSandbox();
  if (mode === 'unit') {
    const suite = await import('./tests.js');
    const result = await suite.runCostRobustnessTests();
    const summary = {
      schemaVersion: 'elg.cost-robustness.unit.v1',
      stageId: 'FIXED-POOL-COST-ROBUSTNESS-20261114',
      attempt: 'C0',
      mode: 'unit',
      syntheticOnly: true,
      realProducerInvocations: 0,
      network: 0,
      checks: result.checks,
      failed: result.failed,
      total: result.checks.length,
    };
    writeJsonExclusive(path.join(WORK, 'cost-robustness-unit.json'), summary);
    for (const check of result.checks) {
      process.stdout.write(`${check.ok ? 'PASS' : 'FAIL'} ${check.name}${check.detail ? ` :: ${check.detail}` : ''}\n`);
    }
    process.stdout.write(`UNIT_CHECKS=${result.checks.length} UNIT_FAILED=${result.failed}\n`);
    // The unit mode owns the exit code; the intentional tamper negatives inside it set
    // their own readback exit codes and must not leak into the suite result.
    process.exitCode = result.failed > 0 ? 1 : 0;
    return;
  }
  const gate = verifyInputs();
  if (mode === 'batch') {
    const report = await runBatch(gate);
    const output=batchConsoleSummary(report);
    if(output.status!=='BATCH_EXECUTED') process.exitCode=3;
    process.stdout.write(JSON.stringify(output)+'\n');
    return;
  }
  if (mode === 'analyze') {
    const baseline = loadBaselineArms(gate);
    const arms: Record<string, any> = {};
    for (const [key, bundle] of [['5bp-grid', baseline.grid], ['5bp-control', baseline.control]] as [string, ArmBundle][]) {
      const report = computeArmReport({ fixture: bundle.fixture, events: bundle.journal.events, state: bundle.state });
      const statistics = computeArmStatistics(bundle.journal, bundle.state);
      const audit = auditReport(report, { fixture: bundle.fixture, events: bundle.journal.events, state: bundle.state });
      arms[key] = { arm: key.endsWith('grid') ? 'grid' : 'control', costSliceId: '5bp', baseline: true, report, statistics, auditFindings: audit };
    }
    const report = buildSixArmSummary(gate, arms, { attempted: [], executed: [], actualProducerInvocations: 0, mandatoryFailures: [] });
    writeJsonExclusive(path.join(WORK, 'cost-robustness-analyze.json'), report);
    process.stdout.write(
      `${JSON.stringify({ status: 'ANALYZED', arms: Object.keys(report.arms).length, pairedCosts: Object.keys(report.pairedByCost) })}\n`,
    );
    return;
  }
  const root = argumentOf(argv, '--root');
  const manifestSha = argumentOf(argv, '--manifest-sha256');
  requireOk(root !== undefined && manifestSha !== undefined, 'READBACK_ARGUMENTS_REQUIRED');
  const readback = await readbackSealedRoot(root, manifestSha, gate);
  process.stdout.write(
    `${JSON.stringify({ status: 'READBACK', producerImported: readback.producerImported, mandatoryFailures: readback.mandatoryFailures.length })}\n`,
  );
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${String(error && error.stack ? error.stack : error)}\n`);
    process.exitCode = 1;
  });
}
