/**
 * ELG-PHASE41 — the dataset manifest of the date-rule historical adapter.
 *
 * The manifest is the ONLY way facts enter the adapter. It is a CLOSED schema: an unknown
 * field, a non-finite number, a duplicated key, an illegal date, a traversing path, a
 * symlink and a non-regular file are all refusals, never defaults.
 *
 * The manifest also carries the exact-set of the shards. A shard set that carries an extra
 * file, misses a file, or changes the byte length or the digest of a file is refused. The
 * ORDER and the SIZE of the shards never change the economic identity: the adapter derives
 * the identity from the content digests only.
 */

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertNoSymlinkAncestors } from '../publication/fs-guard.js';

import {
  ELG_PHASE41_EXPOSURE_REAL,
  ELG_PHASE41_EXPOSURE_SYNTHETIC,
  ELG_PHASE41_FINANCIAL_CONSUMPTION_FIELDS,
  ELG_PHASE41_MANIFEST_SCHEMA_ID,
  ELG_PHASE41_MODEL_ID,
  ELG_PHASE41_REQUIRED_AXES,
} from './constants.js';
import { readPhase41StrictJson } from './strict-json.js';

/** The refusal of the manifest layer. */
export class Phase41ManifestError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_MANIFEST_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41ManifestError';
  }
}

/** The reference of one accepted upstream input. */
export interface Phase41InputAcceptanceRef {
  readonly kind: string;
  readonly path: string;
  readonly sha256: string;
}

/** The reference of one shard of the exact-set. */
export interface Phase41ShardRef {
  readonly path: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly axis: string;
  readonly rowCount: number;
}

/** The parent-set declaration of the manifest. */
export interface Phase41ParentSetRef {
  readonly listingEpisodeRegistryPath: string;
  readonly listingEpisodeRegistrySha256: string;
  readonly evidenceRefs: readonly Phase41InputAcceptanceRef[];
}

/** The dataset manifest of the new model. */
export interface Phase41DatasetManifest {
  readonly schemaVersion: string;
  readonly researchVersion: string;
  readonly modelId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly exposureLevel: string;
  readonly authorityBinding: {
    readonly activationSha256: string;
    readonly contractSha256: string;
    readonly inputManifestSha256: string;
  };
  readonly calendar: {
    readonly decisionDate: string;
    readonly executionDate: string;
    readonly signalCutoff: string;
    readonly sessions: readonly string[];
    readonly sessionsSha256: string;
  };
  readonly axes: readonly string[];
  readonly financialConsumptionFields: readonly string[];
  readonly parentSet: Phase41ParentSetRef;
  readonly trustedRuleRefs: readonly Phase41InputAcceptanceRef[];
  readonly shards: readonly Phase41ShardRef[];
}

/** The closed key set of the manifest. */
const MANIFEST_KEYS: readonly string[] = Object.freeze([
  'schemaVersion',
  'researchVersion',
  'modelId',
  'stageId',
  'attempt',
  'exposureLevel',
  'authorityBinding',
  'calendar',
  'axes',
  'financialConsumptionFields',
  'parentSet',
  'trustedRuleRefs',
  'shards',
]);

/** The closed key set of the calendar block. */
const CALENDAR_KEYS: readonly string[] = Object.freeze([
  'decisionDate',
  'executionDate',
  'signalCutoff',
  'sessions',
  'sessionsSha256',
]);

/** The closed key set of the parent-set block. */
const PARENT_SET_KEYS: readonly string[] = Object.freeze([
  'listingEpisodeRegistryPath',
  'listingEpisodeRegistrySha256',
  'evidenceRefs',
]);

/** The closed key set of a shard reference. */
const SHARD_KEYS: readonly string[] = Object.freeze(['path', 'byteLength', 'sha256', 'axis', 'rowCount']);

/** The closed key set of an acceptance reference. */
const ACCEPTANCE_KEYS: readonly string[] = Object.freeze(['kind', 'path', 'sha256']);

/** Is this an ISO calendar date? */
export function isPhase41IsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

/** Is this an ISO instant? */
export function isPhase41IsoInstant(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)) return false;
  return !Number.isNaN(new Date(value).getTime());
}

/**
 * Is this a safe relative path?
 *
 * The path may not be absolute, may not carry a `..` segment, may not carry a backslash and
 * may not carry an empty segment.
 */
export function isPhase41SafeRelativePath(candidate: string): boolean {
  if (candidate.length === 0) return false;
  if (candidate.startsWith('/')) return false;
  if (candidate.includes('\\')) return false;
  const segments = candidate.split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    return false;
  }
  return true;
}

/** Refuse an unknown key of a closed object. */
function assertClosedKeys(value: Record<string, unknown>, allowed: readonly string[], at: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new Phase41ManifestError('unknown_field', `${at}.${key} is not allowed`);
    }
  }
  for (const key of allowed) {
    if (value[key] === undefined) {
      throw new Phase41ManifestError('missing_field', `${at}.${key} is missing`);
    }
  }
}

/** Read a non-empty text field. */
function textField(value: unknown, at: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Phase41ManifestError('field_type', `${at} is not a non-empty text`);
  }
  return value;
}

/** Read a positive integer field. */
function intField(value: unknown, at: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Phase41ManifestError('field_type', `${at} is not a positive safe integer`);
  }
  return value;
}

/** Read a digest field. */
function digestField(value: unknown, at: string): string {
  const text = textField(value, at);
  if (!/^[0-9a-f]{64}$/u.test(text)) {
    throw new Phase41ManifestError('field_type', `${at} is not a lower-case sha256 digest`);
  }
  return text;
}

/** Read a list of texts. */
function textListField(value: unknown, at: string): string[] {
  if (!Array.isArray(value)) {
    throw new Phase41ManifestError('field_type', `${at} is not an array`);
  }
  return value.map((entry, index) => textField(entry, `${at}[${index}]`));
}

/** Read a list of acceptance references. */
function acceptanceListField(value: unknown, at: string): Phase41InputAcceptanceRef[] {
  if (!Array.isArray(value)) {
    throw new Phase41ManifestError('field_type', `${at} is not an array`);
  }
  return value.map((entry, index) => {
    const at2 = `${at}[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Phase41ManifestError('field_type', `${at2} is not an object`);
    }
    const record = entry as Record<string, unknown>;
    assertClosedKeys(record, ACCEPTANCE_KEYS, at2);
    return {
      kind: textField(record.kind, `${at2}.kind`),
      path: textField(record.path, `${at2}.path`),
      sha256: digestField(record.sha256, `${at2}.sha256`),
    };
  });
}

/**
 * Parse the dataset manifest.
 *
 * The parser is STRICT. It refuses an unknown field, a wrong type, a duplicated shard path,
 * a traversing shard path, an illegal date, a duplicated session and a missing axis.
 */
export function parsePhase41DatasetManifest(bytes: Buffer): Phase41DatasetManifest {
  let parsed: unknown;
  try {
    // The STRICT reader: a duplicate or a conflicting key is a refusal, never a silent
    // last-one-wins overwrite.
    parsed = readPhase41StrictJson(bytes.toString('utf8')).value;
  } catch (error) {
    throw new Phase41ManifestError('unreadable', (error as Error).message);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Phase41ManifestError('shape', 'the manifest is not an object');
  }
  const record = parsed as Record<string, unknown>;
  assertClosedKeys(record, MANIFEST_KEYS, 'manifest');

  const schemaVersion = textField(record.schemaVersion, 'manifest.schemaVersion');
  if (schemaVersion !== ELG_PHASE41_MANIFEST_SCHEMA_ID) {
    throw new Phase41ManifestError(
      'schema_version',
      `the manifest schema is ${schemaVersion} instead of ${ELG_PHASE41_MANIFEST_SCHEMA_ID}`,
    );
  }
  const modelId = textField(record.modelId, 'manifest.modelId');
  if (modelId !== ELG_PHASE41_MODEL_ID) {
    throw new Phase41ManifestError('model_id', `the manifest model is ${modelId} instead of ${ELG_PHASE41_MODEL_ID}`);
  }

  const exposureLevel = textField(record.exposureLevel, 'manifest.exposureLevel');
  if (exposureLevel !== ELG_PHASE41_EXPOSURE_SYNTHETIC && exposureLevel !== ELG_PHASE41_EXPOSURE_REAL) {
    throw new Phase41ManifestError('exposure_level', `the exposure level ${exposureLevel} is unknown`);
  }

  const binding = record.authorityBinding;
  if (binding === null || typeof binding !== 'object' || Array.isArray(binding)) {
    throw new Phase41ManifestError('field_type', 'manifest.authorityBinding is not an object');
  }
  const bindingRecord = binding as Record<string, unknown>;
  assertClosedKeys(
    bindingRecord,
    ['activationSha256', 'contractSha256', 'inputManifestSha256'],
    'manifest.authorityBinding',
  );

  const calendar = record.calendar;
  if (calendar === null || typeof calendar !== 'object' || Array.isArray(calendar)) {
    throw new Phase41ManifestError('field_type', 'manifest.calendar is not an object');
  }
  const calendarRecord = calendar as Record<string, unknown>;
  assertClosedKeys(calendarRecord, CALENDAR_KEYS, 'manifest.calendar');
  const decisionDate = textField(calendarRecord.decisionDate, 'manifest.calendar.decisionDate');
  const executionDate = textField(calendarRecord.executionDate, 'manifest.calendar.executionDate');
  const signalCutoff = textField(calendarRecord.signalCutoff, 'manifest.calendar.signalCutoff');
  if (!isPhase41IsoDate(decisionDate)) {
    throw new Phase41ManifestError('date', 'the decision date is not an ISO date');
  }
  if (!isPhase41IsoDate(executionDate)) {
    throw new Phase41ManifestError('date', 'the execution date is not an ISO date');
  }
  if (!isPhase41IsoInstant(signalCutoff)) {
    throw new Phase41ManifestError('date', 'the signal cutoff is not an ISO instant');
  }
  const sessions = textListField(calendarRecord.sessions, 'manifest.calendar.sessions');
  if (sessions.length < 2) {
    throw new Phase41ManifestError('calendar', 'the calendar carries fewer than two sessions');
  }
  const seenSessions = new Set<string>();
  for (const session of sessions) {
    if (!isPhase41IsoDate(session)) {
      throw new Phase41ManifestError('date', `the session ${session} is not an ISO date`);
    }
    if (seenSessions.has(session)) {
      throw new Phase41ManifestError('calendar', `the session ${session} is listed more than once`);
    }
    seenSessions.add(session);
  }
  for (let index = 1; index < sessions.length; index += 1) {
    if (sessions[index]! <= sessions[index - 1]!) {
      throw new Phase41ManifestError('calendar', 'the sessions are not in ascending order');
    }
  }
  const decisionIndex = sessions.indexOf(decisionDate);
  const executionIndex = sessions.indexOf(executionDate);
  if (decisionIndex < 0) {
    throw new Phase41ManifestError('calendar', 'the decision date is not a session of the calendar');
  }
  if (executionIndex !== decisionIndex + 1) {
    throw new Phase41ManifestError(
      'calendar',
      'the execution date is not the next confirmed session after the decision date',
    );
  }
  const sessionsSha256 = digestField(calendarRecord.sessionsSha256, 'manifest.calendar.sessionsSha256');
  const computedSessionsSha256 = createHash('sha256').update(`${sessions.join('\n')}\n`).digest('hex');
  if (computedSessionsSha256 !== sessionsSha256) {
    throw new Phase41ManifestError(
      'calendar_digest',
      `the session list hashes to ${computedSessionsSha256} instead of ${sessionsSha256}`,
    );
  }

  const axes = textListField(record.axes, 'manifest.axes');
  for (const axis of ELG_PHASE41_REQUIRED_AXES) {
    if (!axes.includes(axis)) {
      throw new Phase41ManifestError('axis_missing', `the manifest does not declare the axis ${axis}`);
    }
  }
  const financialConsumptionFields = textListField(
    record.financialConsumptionFields,
    'manifest.financialConsumptionFields',
  );
  for (const field of financialConsumptionFields) {
    if (!ELG_PHASE41_FINANCIAL_CONSUMPTION_FIELDS.includes(field)) {
      throw new Phase41ManifestError(
        'financial_consumption',
        `the manifest consumes the financial field ${field}; the frozen set is empty`,
      );
    }
  }

  const parentSet = record.parentSet;
  if (parentSet === null || typeof parentSet !== 'object' || Array.isArray(parentSet)) {
    throw new Phase41ManifestError('field_type', 'manifest.parentSet is not an object');
  }
  const parentRecord = parentSet as Record<string, unknown>;
  assertClosedKeys(parentRecord, PARENT_SET_KEYS, 'manifest.parentSet');
  const parentSetRef: Phase41ParentSetRef = {
    listingEpisodeRegistryPath: textField(
      parentRecord.listingEpisodeRegistryPath,
      'manifest.parentSet.listingEpisodeRegistryPath',
    ),
    listingEpisodeRegistrySha256: digestField(
      parentRecord.listingEpisodeRegistrySha256,
      'manifest.parentSet.listingEpisodeRegistrySha256',
    ),
    evidenceRefs: acceptanceListField(parentRecord.evidenceRefs, 'manifest.parentSet.evidenceRefs'),
  };
  if (!isPhase41SafeRelativePath(parentSetRef.listingEpisodeRegistryPath)) {
    throw new Phase41ManifestError('path', 'the listing-episode registry path is unsafe');
  }

  const trustedRuleRefs = acceptanceListField(record.trustedRuleRefs, 'manifest.trustedRuleRefs');

  const shardsRaw = record.shards;
  if (!Array.isArray(shardsRaw) || shardsRaw.length === 0) {
    throw new Phase41ManifestError('field_type', 'manifest.shards is not a non-empty array');
  }
  const seenShardPaths = new Set<string>();
  const shards: Phase41ShardRef[] = shardsRaw.map((entry, index) => {
    const at = `manifest.shards[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Phase41ManifestError('field_type', `${at} is not an object`);
    }
    const shardRecord = entry as Record<string, unknown>;
    assertClosedKeys(shardRecord, SHARD_KEYS, at);
    const path = textField(shardRecord.path, `${at}.path`);
    if (!isPhase41SafeRelativePath(path)) {
      throw new Phase41ManifestError('path', `${at}.path is unsafe`);
    }
    if (seenShardPaths.has(path)) {
      throw new Phase41ManifestError('duplicate_shard', `the shard ${path} is listed more than once`);
    }
    seenShardPaths.add(path);
    const axis = textField(shardRecord.axis, `${at}.axis`);
    if (!(ELG_PHASE41_REQUIRED_AXES as readonly string[]).includes(axis)) {
      throw new Phase41ManifestError('axis_unknown', `${at}.axis names the unknown axis ${axis}`);
    }
    return {
      path,
      byteLength: intField(shardRecord.byteLength, `${at}.byteLength`),
      sha256: digestField(shardRecord.sha256, `${at}.sha256`),
      axis,
      rowCount: (() => {
        const count = shardRecord.rowCount;
        if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
          throw new Phase41ManifestError('field_type', `${at}.rowCount is not a non-negative integer`);
        }
        return count;
      })(),
    };
  });

  return {
    schemaVersion,
    researchVersion: textField(record.researchVersion, 'manifest.researchVersion'),
    modelId,
    stageId: textField(record.stageId, 'manifest.stageId'),
    attempt: textField(record.attempt, 'manifest.attempt'),
    exposureLevel,
    authorityBinding: {
      activationSha256: digestField(bindingRecord.activationSha256, 'manifest.authorityBinding.activationSha256'),
      contractSha256: digestField(bindingRecord.contractSha256, 'manifest.authorityBinding.contractSha256'),
      inputManifestSha256: digestField(
        bindingRecord.inputManifestSha256,
        'manifest.authorityBinding.inputManifestSha256',
      ),
    },
    calendar: { decisionDate, executionDate, signalCutoff, sessions, sessionsSha256 },
    axes,
    financialConsumptionFields,
    parentSet: parentSetRef,
    trustedRuleRefs,
    shards,
  };
}

/** The result of one shard-set verification. */
export interface Phase41ShardVerification {
  readonly ok: boolean;
  readonly failures: readonly string[];
  readonly verified: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number }[];
}

/**
 * Assert that the manifest carries the TRUSTED authority binding.
 *
 * The binding is the three digests that the lifecycle checkpoint pins for this stage. A
 * manifest that carries another activation, another contract or another input manifest is
 * refused BEFORE any fact is read, so a caller cannot re-sign its own input.
 */
export function assertPhase41AuthorityBinding(
  manifest: Phase41DatasetManifest,
  binding: {
    readonly activationSha256: string;
    readonly contractSha256: string;
    readonly inputManifestSha256: string;
  },
): void {
  if (manifest.authorityBinding.activationSha256 !== binding.activationSha256) {
    throw new Phase41ManifestError(
      'authority_binding',
      `the manifest binds the activation ${manifest.authorityBinding.activationSha256} instead of ${binding.activationSha256}`,
    );
  }
  if (manifest.authorityBinding.contractSha256 !== binding.contractSha256) {
    throw new Phase41ManifestError(
      'authority_binding',
      `the manifest binds the contract ${manifest.authorityBinding.contractSha256} instead of ${binding.contractSha256}`,
    );
  }
  if (manifest.authorityBinding.inputManifestSha256 !== binding.inputManifestSha256) {
    throw new Phase41ManifestError(
      'authority_binding',
      `the manifest binds the input manifest ${manifest.authorityBinding.inputManifestSha256} instead of ${binding.inputManifestSha256}`,
    );
  }
}

/**
 * Assert that a path has no symlink ancestor and is a regular single-link file.
 *
 * The check walks every ancestor of the path, refuses a symlink at any level and refuses a
 * non-regular file. The path may not leave the base directory.
 */
export function assertPhase41RegularFile(baseDir: string, relativePath: string): string {
  if (!isPhase41SafeRelativePath(relativePath)) {
    throw new Phase41ManifestError('path', `the path ${relativePath} is unsafe`);
  }
  const base = resolve(baseDir);
  assertNoSymlinkAncestors('/work', base);
  const absolute = resolve(base, relativePath);
  if (absolute !== base && !absolute.startsWith(`${base}/`)) {
    throw new Phase41ManifestError('path_escape', `the path ${relativePath} leaves the base directory`);
  }
  const segments = relativePath.split('/');
  let current = base;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] as string;
    current = resolve(current, segment);
    let stat;
    try {
      stat = lstatSync(current, { bigint: true });
    } catch (error) {
      throw new Phase41ManifestError(
        'missing_file',
        `${relativePath} is absent at ${segment} (${(error as Error).message})`,
      );
    }
    if (stat.isSymbolicLink()) {
      throw new Phase41ManifestError('symlink', `${relativePath} passes through the symlink ${current}`);
    }
    const isLast = index === segments.length - 1;
    if (isLast) {
      if (!stat.isFile()) {
        throw new Phase41ManifestError('not_regular', `${relativePath} is not a regular file`);
      }
      if (stat.nlink !== 1n) {
        throw new Phase41ManifestError('hardlink', `${relativePath} carries ${stat.nlink} links`);
      }
      continue;
    }
    if (!stat.isDirectory()) {
      throw new Phase41ManifestError(
        'not_directory',
        `${relativePath} traverses ${current}, which is not a directory`,
      );
    }
  }
  return absolute;
}

/**
 * Verify the exact-set of the shards.
 *
 * The verification is BIDIRECTIONAL: an undeclared file in a shard directory is a failure
 * and a declared file that is absent is a failure. The byte length and the digest of every
 * declared shard must match the manifest.
 */
export function verifyPhase41ShardExactSet(
  manifest: Phase41DatasetManifest,
  baseDir: string,
): Phase41ShardVerification {
  const failures: string[] = [];
  const verified: { path: string; sha256: string; byteLength: number }[] = [];
  const declaredDirectories = new Map<string, Set<string>>();
  for (const shard of manifest.shards) {
    const parent = dirname(shard.path);
    if (!declaredDirectories.has(parent)) declaredDirectories.set(parent, new Set<string>());
    declaredDirectories.get(parent)!.add(shard.path.split('/').pop() as string);
  }
  for (const shard of manifest.shards) {
    try {
      const absolute = assertPhase41RegularFile(baseDir, shard.path);
      const bytes = readFileSync(absolute);
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (bytes.length !== shard.byteLength) {
        failures.push(`the shard ${shard.path} carries ${bytes.length} bytes instead of ${shard.byteLength}`);
        continue;
      }
      if (digest !== shard.sha256) {
        failures.push(`the shard ${shard.path} hashes to ${digest} instead of ${shard.sha256}`);
        continue;
      }
      verified.push({ path: shard.path, sha256: digest, byteLength: bytes.length });
    } catch (error) {
      failures.push((error as Error).message);
    }
  }
  // The exact-set: no undeclared file may sit next to the declared shards.
  for (const [directory, declaredNames] of declaredDirectories) {
    const absoluteDirectory = resolve(baseDir, directory);
    let observed: string[];
    try {
      observed = readdirSync(absoluteDirectory);
    } catch {
      continue;
    }
    for (const name of observed.sort()) {
      if (!declaredNames.has(name)) {
        failures.push(`the file ${directory === '.' ? name : `${directory}/${name}`} is not declared in the manifest`);
      }
    }
  }
  return { ok: failures.length === 0, failures, verified };
}

/**
 * The DECLARED identity of a shard set.
 *
 * The identity is the sorted list of the DECLARED content digests. It binds the manifest
 * to its own declaration; it is NOT the economic identity of the facts, because the
 * economic identity must not depend on the shard layout.
 */
export function phase41ShardSetIdentity(manifest: Phase41DatasetManifest): string {
  const digests = manifest.shards.map((shard) => shard.sha256).sort();
  return createHash('sha256').update(`${digests.join('\n')}\n`).digest('hex');
}

/** One physical shard as it was actually read. */
export interface Phase41PhysicalShard {
  readonly path: string;
  readonly bytes: Buffer;
  readonly rowCount: number;
}

/**
 * Verify the physical shards against the manifest.
 *
 * Every shard must carry the declared byte length, the declared SHA-256 and the declared
 * row count, and the declared axis must be one of the fourteen required axes. Every one of
 * the fourteen required axes must be covered by at least one shard: a manifest that
 * declares fourteen axes with five shards is refused.
 */
export function verifyPhase41PhysicalShards(
  manifest: Phase41DatasetManifest,
  shards: readonly Phase41PhysicalShard[],
): { readonly ok: boolean; readonly failures: readonly string[] } {
  const failures: string[] = [];
  const declared = new Map(manifest.shards.map((shard) => [shard.path, shard]));
  const observedPaths = new Set<string>();
  for (const shard of shards) {
    if (observedPaths.has(shard.path)) {
      failures.push(`the shard ${shard.path} was read more than once`);
      continue;
    }
    observedPaths.add(shard.path);
    const declaration = declared.get(shard.path);
    if (declaration === undefined) {
      failures.push(`the shard ${shard.path} is not declared in the manifest`);
      continue;
    }
    if (shard.bytes.length !== declaration.byteLength) {
      failures.push(
        `the shard ${shard.path} carries ${shard.bytes.length} bytes instead of ${declaration.byteLength}`,
      );
      continue;
    }
    const digest = createHash('sha256').update(shard.bytes).digest('hex');
    if (digest !== declaration.sha256) {
      failures.push(`the shard ${shard.path} hashes to ${digest} instead of ${declaration.sha256}`);
      continue;
    }
    if (shard.rowCount !== declaration.rowCount) {
      failures.push(
        `the shard ${shard.path} carries ${shard.rowCount} rows instead of ${declaration.rowCount}`,
      );
    }
  }
  for (const path of declared.keys()) {
    if (!observedPaths.has(path)) {
      failures.push(`the declared shard ${path} was not read`);
    }
  }
  const coveredAxes = new Set(manifest.shards.map((shard) => shard.axis));
  for (const axis of ELG_PHASE41_REQUIRED_AXES) {
    if (!coveredAxes.has(axis)) {
      failures.push(`no shard covers the required axis ${axis}`);
    }
  }
  return { ok: failures.length === 0, failures };
}
