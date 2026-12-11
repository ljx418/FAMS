/**
 * ELG-RESEARCH-RUNNER — the external authority and the execution context.
 *
 * The runner never derives its own authority. It reads a TRUSTED receipt from a trusted
 * path, validates it against a single strict schema and it composes the execution CONTEXT
 * from that receipt, from the computed input and source manifests and from the frozen
 * roots of contract 107. A candidate can never assert its own owner, its own roots or its own
 * manifest identities: every one of them comes from the trusted entry.
 *
 * The context is a CLOSED object: an unknown key or a wrong type is refused. The mode
 * mapping is fixed by the context, so a mode can never select an unregistered root.
 */

import { createHash } from 'node:crypto';
import { isAbsolute, resolve, sep } from 'node:path';

import {
  e3CanonicalBytes,
  e3CanonicalJson,
} from '../shared-v3/canonical.js';

/** The context schema version of contract 107. */
export const RUNNER_CONTEXT_SCHEMA_VERSION = 'elg.runner.context.v1';

/** The authority receipt schema version of contract 107. */
export const RUNNER_AUTHORITY_SCHEMA_VERSION = 'elg.runner.authority.v1';

/** The activation receipt schema version of contract 107. */
export const RUNNER_ACTIVATION_SCHEMA_VERSION = 'elg.runner.activation.v1';

/** The two execution modes of the runner. */
export type RunnerMode = 'REHEARSAL' | 'FORMAL';

/** The seven capability flags of the context. Every one of them is false. */
export interface RunnerCapabilities {
  readonly network: false;
  readonly production: false;
  readonly performance: false;
  readonly orders: false;
  readonly capital: false;
  readonly deployment: false;
  readonly services: false;
}

/** The budgets of the stage. */
export interface RunnerBudgets {
  readonly formalPublications: 1;
  readonly formalEconomicCandidates: 0;
}

/** The execution context of the runner. */
export interface RunnerContext {
  readonly schemaVersion: 'elg.runner.context.v1';
  readonly stageId: string;
  readonly attempt: 'C0' | 'R1';
  readonly owner: string;
  readonly contractHash: string;
  readonly activationReceiptHash: string;
  readonly inputManifestHash: string;
  readonly sourceManifestHash: string;
  readonly formalRoot: string;
  readonly rehearsalRoot: string;
  readonly capabilities: RunnerCapabilities;
  readonly budgets: RunnerBudgets;
  readonly modeMapping: { readonly REHEARSAL: string; readonly FORMAL: string };
}

/** The trusted runner authority receipt of contract 107. */
export interface RunnerAuthorityReceipt {
  readonly schemaVersion: 'elg.runner.authority.v1';
  readonly stageId: string;
  readonly attempt: 'C0' | 'R1';
  readonly owner: string;
  readonly contractHash: string;
  readonly inputManifestHash: string;
  readonly sourceManifestHash: string;
  readonly formalRoot: string;
  readonly rehearsalRoot: string;
  readonly capabilities: RunnerCapabilities;
}

/** The trusted activation receipt of the stage. */
export interface RunnerActivationReceipt {
  readonly schemaVersion: 'elg.runner.activation.v1';
  readonly stageId: string;
  readonly attempt: 'C0' | 'R1';
  readonly implementationOwner: string;
  readonly implementationAuthorized: true;
  readonly contractSha256: string;
  readonly baselineSha256: string;
  readonly budgets: RunnerBudgets;
}

/** The rejection of an input that is not trusted. */
export class RunnerAuthorityError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`AUTHORITY_REJECTED ${rule}: ${detail}`);
    this.name = 'RunnerAuthorityError';
  }
}

/** The SHA-256 of a text. */
export function runnerSha256(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

/** Is the value a non-empty string? */
function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Is the value a canonical lowercase 64 character hexadecimal digest? */
function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
}

/** Is the value a canonical absolute path? */
export function isCanonicalAbsolutePath(value: unknown): value is string {
  if (!isText(value)) return false;
  if (!isAbsolute(value)) return false;
  if (value.includes('..')) return false;
  if (value.includes('//')) return false;
  if (value.endsWith(sep)) return false;
  return resolve(value) === value;
}

/** Do two absolute paths overlap? */
export function pathsOverlap(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return a === b || a.startsWith(`${b}${sep}`) || b.startsWith(`${a}${sep}`);
}

/** The exact capability keys of the context, in their canonical order. */
const CAPABILITY_KEYS = [
  'network',
  'production',
  'performance',
  'orders',
  'capital',
  'deployment',
  'services',
] as const;

/** Parse the capabilities of a receipt or a context. */
function parseCapabilities(value: unknown, where: string): RunnerCapabilities {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RunnerAuthorityError('capabilities', `${where} is not an object`);
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const expected = [...CAPABILITY_KEYS].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    throw new RunnerAuthorityError(
      'capabilities',
      `${where} carries [${keys.join(',')}] instead of the exact capability set`,
    );
  }
  for (const key of CAPABILITY_KEYS) {
    if (record[key] !== false) {
      throw new RunnerAuthorityError('capabilities', `${where}.${key} is not false`);
    }
  }
  return Object.freeze({
    network: false,
    production: false,
    performance: false,
    orders: false,
    capital: false,
    deployment: false,
    services: false,
  });
}

/** Parse the budgets of a receipt. */
function parseBudgets(value: unknown): RunnerBudgets {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RunnerAuthorityError('budgets', 'the budgets are not an object');
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (
    keys.length !== 2 ||
    keys[0] !== 'formalEconomicCandidates' ||
    keys[1] !== 'formalPublications'
  ) {
    throw new RunnerAuthorityError(
      'budgets',
      `the budgets carry [${keys.join(',')}] instead of the exact budget set`,
    );
  }
  if (record['formalPublications'] !== 1) {
    throw new RunnerAuthorityError('budgets', 'the formal publication budget is not one');
  }
  if (record['formalEconomicCandidates'] !== 0) {
    throw new RunnerAuthorityError('budgets', 'the formal economic candidate budget is not zero');
  }
  return Object.freeze({ formalPublications: 1, formalEconomicCandidates: 0 });
}

/** The exact keys of the activation receipt. */
const ACTIVATION_KEYS: readonly string[] = [
  'baselineSha256',
  'budgets',
  'contractSha256',
  'implementationAuthorized',
  'implementationOwner',
  'schemaVersion',
  'stageId',
  'attempt',
] as const;

/**
 * Parse the trusted activation receipt.
 *
 * The receipt is a CLOSED object: a missing key, an unknown key, a wrong type or a
 * non-canonical digest is refused.
 */
export function parseRunnerActivationReceipt(text: string): RunnerActivationReceipt {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw new RunnerAuthorityError('receipt', `the receipt is not JSON: ${(error as Error).message}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RunnerAuthorityError('receipt', 'the receipt is not an object');
  }
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const expected = [...ACTIVATION_KEYS].sort();
  for (const key of expected) {
    if (!keys.includes(key)) {
      throw new RunnerAuthorityError('receipt', `the receipt misses ${key}`);
    }
  }
  for (const key of keys) {
    if (!expected.includes(key)) {
      throw new RunnerAuthorityError('receipt', `the receipt carries the unknown key ${key}`);
    }
  }
  if (record['schemaVersion'] !== RUNNER_ACTIVATION_SCHEMA_VERSION) {
    throw new RunnerAuthorityError('receipt', 'the receipt carries an unknown schema version');
  }
  const stageId = record['stageId'];
  const attempt = record['attempt'];
  const implementationOwner = record['implementationOwner'];
  const contractSha256 = record['contractSha256'];
  const baselineSha256 = record['baselineSha256'];
  if (!isText(stageId)) {
    throw new RunnerAuthorityError('receipt', 'the receipt stage id is not a non-empty string');
  }
  if (attempt !== 'C0' && attempt !== 'R1') {
    throw new RunnerAuthorityError('receipt', 'the receipt attempt is neither C0 nor R1');
  }
  if (!isText(implementationOwner)) {
    throw new RunnerAuthorityError('receipt', 'the receipt owner is not a non-empty string');
  }
  if (record['implementationAuthorized'] !== true) {
    throw new RunnerAuthorityError('receipt', 'the receipt does not authorize the implementation');
  }
  if (!isDigest(contractSha256)) {
    throw new RunnerAuthorityError('receipt', 'the receipt contract digest is not canonical');
  }
  if (!isDigest(baselineSha256)) {
    throw new RunnerAuthorityError('receipt', 'the receipt baseline digest is not canonical');
  }
  return Object.freeze({
    schemaVersion: RUNNER_ACTIVATION_SCHEMA_VERSION,
    stageId,
    attempt,
    implementationOwner,
    implementationAuthorized: true,
    contractSha256,
    baselineSha256,
    budgets: parseBudgets(record['budgets']),
  });
}

/** The exact keys of the runner authority receipt. */
const AUTHORITY_KEYS: readonly string[] = [
  'attempt',
  'capabilities',
  'contractHash',
  'formalRoot',
  'inputManifestHash',
  'owner',
  'rehearsalRoot',
  'schemaVersion',
  'sourceManifestHash',
  'stageId',
] as const;

/**
 * Parse the trusted runner authority receipt.
 *
 * The receipt is the external entry of the runner: it carries the stage, the attempt, the
 * owner, the contract digest, the two manifest digests, the two roots and the capabilities.
 */
export function parseRunnerAuthorityReceipt(text: string): RunnerAuthorityReceipt {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw new RunnerAuthorityError('receipt', `the receipt is not JSON: ${(error as Error).message}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RunnerAuthorityError('receipt', 'the receipt is not an object');
  }
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const expected = [...AUTHORITY_KEYS].sort();
  for (const key of expected) {
    if (!keys.includes(key)) {
      throw new RunnerAuthorityError('receipt', `the receipt misses ${key}`);
    }
  }
  for (const key of keys) {
    if (!expected.includes(key)) {
      throw new RunnerAuthorityError('receipt', `the receipt carries the unknown key ${key}`);
    }
  }
  if (record['schemaVersion'] !== RUNNER_AUTHORITY_SCHEMA_VERSION) {
    throw new RunnerAuthorityError('receipt', 'the receipt carries an unknown schema version');
  }
  const stageId = record['stageId'];
  const attempt = record['attempt'];
  const owner = record['owner'];
  const contractHash = record['contractHash'];
  const inputManifestHash = record['inputManifestHash'];
  const sourceManifestHash = record['sourceManifestHash'];
  const formalRoot = record['formalRoot'];
  const rehearsalRoot = record['rehearsalRoot'];
  if (!isText(stageId)) {
    throw new RunnerAuthorityError('receipt', 'the receipt stage id is not a non-empty string');
  }
  if (attempt !== 'C0' && attempt !== 'R1') {
    throw new RunnerAuthorityError('receipt', 'the receipt attempt is neither C0 nor R1');
  }
  if (!isText(owner)) {
    throw new RunnerAuthorityError('receipt', 'the receipt owner is not a non-empty string');
  }
  if (!isDigest(contractHash)) {
    throw new RunnerAuthorityError('receipt', 'the receipt contractHash is not a canonical digest');
  }
  if (!isDigest(inputManifestHash)) {
    throw new RunnerAuthorityError(
      'receipt',
      'the receipt inputManifestHash is not a canonical digest',
    );
  }
  if (!isDigest(sourceManifestHash)) {
    throw new RunnerAuthorityError(
      'receipt',
      'the receipt sourceManifestHash is not a canonical digest',
    );
  }
  if (!isCanonicalAbsolutePath(formalRoot)) {
    throw new RunnerAuthorityError(
      'receipt',
      'the receipt formalRoot is not a canonical absolute path',
    );
  }
  if (!isCanonicalAbsolutePath(rehearsalRoot)) {
    throw new RunnerAuthorityError(
      'receipt',
      'the receipt rehearsalRoot is not a canonical absolute path',
    );
  }
  if (pathsOverlap(formalRoot, rehearsalRoot)) {
    throw new RunnerAuthorityError('receipt', 'the formal root and the rehearsal root overlap');
  }
  return Object.freeze({
    schemaVersion: RUNNER_AUTHORITY_SCHEMA_VERSION,
    stageId,
    attempt,
    owner,
    contractHash,
    inputManifestHash,
    sourceManifestHash,
    formalRoot,
    rehearsalRoot,
    capabilities: parseCapabilities(record['capabilities'], 'the receipt capabilities'),
  });
}

/** The exact keys of the execution context. */
const CONTEXT_KEYS: readonly string[] = [
  'activationReceiptHash',
  'attempt',
  'budgets',
  'capabilities',
  'contractHash',
  'formalRoot',
  'inputManifestHash',
  'modeMapping',
  'owner',
  'rehearsalRoot',
  'schemaVersion',
  'sourceManifestHash',
  'stageId',
] as const;

/**
 * Validate an execution context.
 *
 * The context is a CLOSED object: an unknown key or a wrong type is refused. The formal and
 * the rehearsal root must be canonical, different and non-overlapping, and the mode mapping
 * must be exactly the two roots.
 */
export function validateRunnerContext(value: unknown): RunnerContext {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RunnerAuthorityError('context', 'the context is not an object');
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const expected = [...CONTEXT_KEYS].sort();
  for (const key of expected) {
    if (!keys.includes(key)) {
      throw new RunnerAuthorityError('context', `the context misses ${key}`);
    }
  }
  for (const key of keys) {
    if (!expected.includes(key)) {
      throw new RunnerAuthorityError('context', `the context carries the unknown key ${key}`);
    }
  }
  if (record['schemaVersion'] !== RUNNER_CONTEXT_SCHEMA_VERSION) {
    throw new RunnerAuthorityError('context', 'the context carries an unknown schema version');
  }
  const stageId = record['stageId'];
  const attempt = record['attempt'];
  const owner = record['owner'];
  const contractHash = record['contractHash'];
  const activationReceiptHash = record['activationReceiptHash'];
  const inputManifestHash = record['inputManifestHash'];
  const sourceManifestHash = record['sourceManifestHash'];
  const formalRoot = record['formalRoot'];
  const rehearsalRoot = record['rehearsalRoot'];
  if (!isText(stageId)) {
    throw new RunnerAuthorityError('context', 'the context stage id is not a non-empty string');
  }
  if (attempt !== 'C0' && attempt !== 'R1') {
    throw new RunnerAuthorityError('context', 'the context attempt is neither C0 nor R1');
  }
  if (!isText(owner)) {
    throw new RunnerAuthorityError('context', 'the context owner is not a non-empty string');
  }
  if (!isDigest(contractHash)) {
    throw new RunnerAuthorityError('context', 'the context contractHash is not a canonical digest');
  }
  if (!isDigest(activationReceiptHash)) {
    throw new RunnerAuthorityError(
      'context',
      'the context activationReceiptHash is not a canonical digest',
    );
  }
  if (!isDigest(inputManifestHash)) {
    throw new RunnerAuthorityError(
      'context',
      'the context inputManifestHash is not a canonical digest',
    );
  }
  if (!isDigest(sourceManifestHash)) {
    throw new RunnerAuthorityError(
      'context',
      'the context sourceManifestHash is not a canonical digest',
    );
  }
  if (!isCanonicalAbsolutePath(formalRoot)) {
    throw new RunnerAuthorityError(
      'context',
      'the context formalRoot is not a canonical absolute path',
    );
  }
  if (!isCanonicalAbsolutePath(rehearsalRoot)) {
    throw new RunnerAuthorityError(
      'context',
      'the context rehearsalRoot is not a canonical absolute path',
    );
  }
  if (pathsOverlap(formalRoot, rehearsalRoot)) {
    throw new RunnerAuthorityError('context', 'the formal root and the rehearsal root overlap');
  }
  const capabilities = parseCapabilities(record['capabilities'], 'the context capabilities');
  const budgets = parseBudgets(record['budgets']);
  const mapping = record['modeMapping'];
  if (typeof mapping !== 'object' || mapping === null || Array.isArray(mapping)) {
    throw new RunnerAuthorityError('context', 'the mode mapping is not an object');
  }
  const mappingRecord = mapping as Record<string, unknown>;
  const mappingKeys = Object.keys(mappingRecord).sort();
  if (
    mappingKeys.length !== 2 ||
    mappingKeys[0] !== 'FORMAL' ||
    mappingKeys[1] !== 'REHEARSAL'
  ) {
    throw new RunnerAuthorityError(
      'context',
      `the mode mapping carries [${mappingKeys.join(',')}] instead of the exact mode set`,
    );
  }
  if (mappingRecord['FORMAL'] !== formalRoot) {
    throw new RunnerAuthorityError('context', 'the FORMAL mapping is not the formal root');
  }
  if (mappingRecord['REHEARSAL'] !== rehearsalRoot) {
    throw new RunnerAuthorityError('context', 'the REHEARSAL mapping is not the rehearsal root');
  }
  return Object.freeze({
    schemaVersion: RUNNER_CONTEXT_SCHEMA_VERSION,
    stageId,
    attempt,
    owner,
    contractHash,
    activationReceiptHash,
    inputManifestHash,
    sourceManifestHash,
    formalRoot,
    rehearsalRoot,
    capabilities,
    budgets,
    modeMapping: Object.freeze({ REHEARSAL: rehearsalRoot, FORMAL: formalRoot }),
  });
}

/**
 * Compose the execution context from the TRUSTED AUTHORITY RECEIPT.
 *
 * The context NEVER takes its stage, attempt, owner, roots or manifest identities from the
 * candidate: they all come from the receipt, whose own digest is fixed by the external
 * entry. The capabilities are always false and the budgets are the frozen ones.
 */
export function buildRunnerContext(input: {
  readonly receipt: RunnerAuthorityReceipt;
  readonly activationReceiptHash: string;
}): RunnerContext {
  return validateRunnerContext({
    schemaVersion: RUNNER_CONTEXT_SCHEMA_VERSION,
    stageId: input.receipt.stageId,
    attempt: input.receipt.attempt,
    owner: input.receipt.owner,
    contractHash: input.receipt.contractHash,
    activationReceiptHash: input.activationReceiptHash,
    inputManifestHash: input.receipt.inputManifestHash,
    sourceManifestHash: input.receipt.sourceManifestHash,
    formalRoot: input.receipt.formalRoot,
    rehearsalRoot: input.receipt.rehearsalRoot,
    capabilities: {
      network: false,
      production: false,
      performance: false,
      orders: false,
      capital: false,
      deployment: false,
      services: false,
    },
    budgets: { formalPublications: 1, formalEconomicCandidates: 0 },
    modeMapping: { REHEARSAL: input.receipt.rehearsalRoot, FORMAL: input.receipt.formalRoot },
  });
}

/** The canonical bytes of the context: the ER0 canonical JSON and one final LF. */
export function runnerContextBytes(context: RunnerContext): Buffer {
  return e3CanonicalBytes(context);
}

/** The physical digest of the context bytes. */
export function runnerContextHash(context: RunnerContext): string {
  return createHash('sha256').update(runnerContextBytes(context)).digest('hex');
}

/**
 * Resolve the root of one mode.
 *
 * The mode is a CALL PARAMETER: it selects one of the two registered roots and it can never
 * override a path.
 */
export function resolveModeRoot(context: RunnerContext, mode: RunnerMode): string {
  if (mode === 'REHEARSAL') return context.modeMapping.REHEARSAL;
  if (mode === 'FORMAL') return context.modeMapping.FORMAL;
  throw new RunnerAuthorityError('mode', `the mode ${String(mode)} is not registered`);
}

/**
 * Assert that a path may be written under a registered root.
 *
 * A path that escapes the root, that is an alias of the root or that lies outside the root
 * is refused before anything is written.
 */
export function assertUnderRoot(root: string, path: string): string {
  const resolvedRoot = resolve(root);
  const resolvedPath = resolve(path);
  if (resolvedPath !== resolvedRoot && !resolvedPath.startsWith(`${resolvedRoot}${sep}`)) {
    throw new RunnerAuthorityError(
      'root',
      `the path ${resolvedPath} lies outside the registered root ${resolvedRoot}`,
    );
  }
  return resolvedPath;
}

/** The canonical JSON of one value, for the manifests and the reports. */
export function runnerCanonicalJson(value: unknown): string {
  return e3CanonicalJson(value);
}
