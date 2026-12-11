/**
 * LEADER-RESULTS-READMODEL-API-20261114 — the sealed packet.
 *
 * The packet is the ONLY thing the API ever reads. It is written once, create-only, by the
 * offline preparation, and it is verified by an INDEPENDENT controller digest: the reader
 * never reads the manifest it is about to trust and computes that digest itself, because a
 * self-signed manifest only proves self-consistency, never provenance.
 *
 * The packet holds the catalog, one JSON file per profile case and a snapshot of the shared
 * schema. It never holds the legacy 40 MB independent replay evidence: the packet is a
 * projection of the consumed payloads, not a copy of the audit tree.
 */

import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, readdirSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import Ajv from 'ajv';

import {
  RESULTS_PRODUCT_DERIVATION_FIELDS,
  RESULTS_PRODUCT_MAX_PACKET_BYTES,
  RESULTS_PRODUCT_MAX_PACKET_FILES,
  RESULTS_PRODUCT_MAX_PAYLOAD_FILE_BYTES,
  RESULTS_PRODUCT_PACKET_SCHEMA_VERSION,
  type ResultsCaseData,
  type ResultsCatalog,
  type ResultsDerivation,
  type ResultsIdentity,
  type ResultsMetric,
  type ResultsPacketFile,
  type ResultsPacketManifest,
} from './contracts.js';
import {
  assertDescriptorMatchesPath,
  assertNoSymlinkAncestors,
  assertRegularSingleLink,
  openReadNoFollow,
  rawStatOf,
  readAllFromFd,
} from '../risk-frontier/publication/fs-guard.js';
import {
  compareSumsWithObserved,
  isSafeRelativePath,
  parseSha256SumsStrict,
  sha256SumsBytes,
  type ElgEr0PayloadEntry,
} from '../risk-frontier/publication/hash.js';
import { readFileBytes, assertAbsoluteAncestors, type PinnedSource } from './source-reader.js';

/** The refusal of a packet operation. */
export class ResultsPacketError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ResultsPacketError';
  }
}

/** The refusal of a runtime protocol check. */
export class ResultsValidationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ResultsValidationError';
  }
}

/** The frozen disk and wire definitions of 1018. */
export const RESULTS_PRODUCT_SCHEMA_DEFINITIONS = Object.freeze([
  'Catalog',
  'CaseData',
  'PacketManifest',
  'HealthResponse',
  'CatalogResponse',
  'ProfileResponse',
  'SessionResponse',
  'InstrumentResponse',
  'RowsResponse',
  'GridResponse',
  'EvidenceResponse',
  'ErrorResponse',
] as const);

/** One frozen definition name. */
export type ResultsSchemaDefinition = (typeof RESULTS_PRODUCT_SCHEMA_DEFINITIONS)[number];

/**
 * The compiled validators of the FROZEN shared schema.
 *
 * The coercion, the defaults and the additional-property removal are all OFF: the frozen
 * schema is executed exactly as 1018 was written. The validators are used by the reader, the
 * verify command, the server and the wire, never only by the tests.
 */
export class FrozenSchema {
  private readonly ajv: InstanceType<typeof Ajv>;
  private readonly validators = new Map<string, (value: unknown) => boolean>();


  constructor(
    readonly schema: unknown,
    readonly schemaSha256: string,
  ) {
    this.ajv = new Ajv({
      allErrors: false,
      coerceTypes: false,
      useDefaults: false,
      removeAdditional: false,
    });
    this.ajv.addSchema(schema as object, 'leader.results-product.v1');
  }

  /** The validator of one frozen definition. */
  validator(definition: string): (value: unknown) => boolean {
    const cached = this.validators.get(definition);
    if (cached !== undefined) return cached;
    if (!(RESULTS_PRODUCT_SCHEMA_DEFINITIONS as readonly string[]).includes(definition)) {
      throw new ResultsValidationError(
        'SCHEMA_DEFINITION_UNKNOWN',
        `the frozen schema has no definition ${definition}`,
      );
    }
    const compiled = this.ajv.compile({ $ref: `leader.results-product.v1#/definitions/${definition}` }) as (
      value: unknown,
    ) => boolean;
    this.validators.set(definition, compiled);
    return compiled;
  }

  /** Validate one value against one frozen definition. */
  validate(definition: ResultsSchemaDefinition, value: unknown, label: string): void {
    const validator = this.validator(definition);
    if (!validator(value)) {
      const detail = this.ajv.errorsText((validator as typeof validator & { errors?: Parameters<InstanceType<typeof Ajv>['errorsText']>[0] }).errors);
      throw new ResultsValidationError(
        'SCHEMA_VIOLATION',
        `${label} does not satisfy the frozen ${definition}: ${detail}`,
      );
    }
  }
}

/** The units that only accept a safe integer or an exact rational string. */
const EXACT_UNITS: ReadonlySet<string> = new Set(['FEN', 'COUNT', 'SHARES']);

/** The units that only accept a finite number. */
const RATIO_UNITS: ReadonlySet<string> = new Set(['PERCENT', 'RATIO']);

/** Is this an exact rational string? */
const isExactRational = (value: string): boolean =>
  /^-?[0-9]+(?:\/[1-9][0-9]*|\.[0-9]+)?$/u.test(value);

/** Is this a legal RFC6901 pointer? */
export const isLegalPointer = (pointer: string): boolean => {
  if (pointer === '') return true;
  if (!pointer.startsWith('/')) return false;
  for (const rawSegment of pointer.slice(1).split('/')) {
    let index = 0;
    while (index < rawSegment.length) {
      const character = rawSegment[index]!;
      if (character !== '~') {
        index += 1;
        continue;
      }
      const next = rawSegment[index + 1];
      if (next !== '0' && next !== '1') return false;
      index += 2;
    }
  }
  return true;
};

/** Resolve a relative RFC6901 field locator inside one object. */
const resolveField = (object: unknown, field: string): { found: boolean } => {
  if (field === '') return { found: true };
  if (!field.startsWith('/')) return { found: false };
  let current: unknown = object;
  for (const rawSegment of field.slice(1).split('/')) {
    const segment = rawSegment.replace(/~1/gu, '/').replace(/~0/gu, '~');
    if (segment === '__proto__' || segment === 'constructor' || segment === 'prototype') {
      return { found: false };
    }
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9][0-9]*)$/u.test(segment)) return { found: false };
      const index = Number(segment);
      if (index >= current.length) return { found: false };
      current = current[index];
      continue;
    }
    if (current === null || typeof current !== 'object') return { found: false };
    const record = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, segment)) return { found: false };
    current = record[segment];
  }
  return { found: true };
};

/** Validate the unit and the status of one metric. */
export const validateMetric = (metric: ResultsMetric, label: string): void => {
  const hasValue = metric.value !== null;
  if (metric.status === 'SEALED' || metric.status === 'DERIVED_VISUALISATION') {
    if (!hasValue) {
      throw new ResultsValidationError(
        'SEALED_METRIC_WITHOUT_VALUE',
        `${label} is ${metric.status} but carries no value`,
      );
    }
    if (metric.sourceRefs.length === 0) {
      throw new ResultsValidationError(
        'SEALED_METRIC_WITHOUT_SOURCE',
        `${label} is ${metric.status} but carries no source reference`,
      );
    }
  } else if (hasValue) {
    throw new ResultsValidationError(
      'UNKNOWN_METRIC_WITH_VALUE',
      `${label} has the status ${metric.status} but carries a value`,
    );
  }
  if (!hasValue) return;
  if (metric.unit === 'COUNT' && !((typeof metric.value === 'number' && Number.isSafeInteger(metric.value)) || (typeof metric.value === 'string' && /^-?(?:0|[1-9][0-9]*)$/.test(metric.value)))) throw new ResultsValidationError('METRIC_UNIT_VIOLATION', `${label} is not an integer count`);
  if (EXACT_UNITS.has(metric.unit)) {
    const exact =
      (typeof metric.value === 'number' && Number.isSafeInteger(metric.value)) ||
      (typeof metric.value === 'string' && isExactRational(metric.value));
    if (!exact) {
      throw new ResultsValidationError(
        'METRIC_UNIT_VIOLATION',
        `${label} is not an exact ${metric.unit} value`,
      );
    }
    return;
  }
  if (RATIO_UNITS.has(metric.unit)) {
    if (typeof metric.value !== 'number' || !Number.isFinite(metric.value)) {
      throw new ResultsValidationError(
        'METRIC_UNIT_VIOLATION',
        `${label} is not a finite ${metric.unit} value`,
      );
    }
    return;
  }
  if (metric.unit === 'CNY') {
    const exact =
      (typeof metric.value === 'string' && isExactRational(metric.value)) ||
      (typeof metric.value === 'number' && Number.isFinite(metric.value));
    if (!exact) {
      throw new ResultsValidationError(
        'METRIC_UNIT_VIOLATION',
        `${label} is not an exact CNY value`,
      );
    }
    return;
  }
  if (metric.unit === 'TEXT' && typeof metric.value !== 'string') {
    throw new ResultsValidationError('METRIC_UNIT_VIOLATION', `${label} is not a TEXT value`);
  }
};

/** Validate the lineage of one object. */
export const validateDerivations = (
  object: unknown,
  derivations: readonly ResultsDerivation[],
  label: string,
): void => {
  const seen = new Set<string>();
  for (const derivation of derivations) {
    const allowed = RESULTS_PRODUCT_DERIVATION_FIELDS[derivation.derivationId];
    if (allowed === undefined) {
      throw new ResultsValidationError(
        'DERIVATION_ID_UNKNOWN',
        `${label} declares the unregistered derivation ${derivation.derivationId}`,
      );
    }
    if (!allowed.includes(derivation.field)) {
      throw new ResultsValidationError(
        'DERIVATION_FIELD_NOT_ALLOWED',
        `${label} declares ${derivation.derivationId} for the field ${derivation.field}, which the registry does not allow`,
      );
    }
    if (derivation.field === '/derivations' || derivation.field.startsWith('/derivations/')) {
      throw new ResultsValidationError(
        'DERIVATION_FIELD_SELF_REFERENCE',
        `${label} declares a derivation for the derivation list itself`,
      );
    }
    if (seen.has(derivation.field)) {
      throw new ResultsValidationError(
        'DERIVATION_FIELD_DUPLICATE',
        `${label} declares more than one derivation for the field ${derivation.field}`,
      );
    }
    seen.add(derivation.field);
    if (!resolveField(object, derivation.field).found) {
      throw new ResultsValidationError(
        'DERIVATION_FIELD_MISSING',
        `${label} declares a derivation for the missing field ${derivation.field}`,
      );
    }
    if (derivation.sourceRefs.length === 0) {
      throw new ResultsValidationError(
        'DERIVATION_WITHOUT_SOURCE',
        `${label} declares a derivation without an input reference`,
      );
    }
  }
};

/** Collect every source reference of one object graph. */
const collectSourceRefs = (value: unknown, found: string[] = []): string[] => {
  if (Array.isArray(value)) {
    for (const item of value) collectSourceRefs(item, found);
    return found;
  }
  if (value === null || typeof value !== 'object') return found;
  const record = value as Record<string, unknown>;
  const refs = record['sourceRefs'];
  if (Array.isArray(refs)) {
    for (const ref of refs) if (typeof ref === 'string') found.push(ref);
  }
  for (const key of Object.keys(record)) {
    if (key === 'sourceRefs') continue;
    collectSourceRefs(record[key], found);
  }
  return found;
};

/** The identity of one packet. */
export interface PacketIdentity {
  contractSha256: string;
  schemaSha256: string;
  inputManifestSha256: string;
}

/** The input of the packet writer. */
export interface PacketWriteInput {
  /** The packet directory. It must not exist: the packet is create-only. */
  packetRoot: string;
  catalog: ResultsCatalog;
  cases: Array<{ profileId: string; caseId: string; data: ResultsCaseData }>;
  /** The physical bytes of the frozen shared schema snapshot. */
  schemaSnapshot: Buffer;
  identity: PacketIdentity;
}

/** The written packet. */
export interface WrittenPacket {
  packetRoot: string;
  manifestSha256: string;
  files: ResultsPacketFile[];
  payloadCount: number;
  payloadBytes: number;
}

/** Deterministic compact JSON preserves every field/row/ref within the frozen byte budget. */
const canonicalBytes = (value: unknown): Buffer => Buffer.from(`${JSON.stringify(value)}\n`, 'utf8');

/** The SHA-256 of a buffer. */
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/**
 * Write one packet, create-only.
 *
 * An existing packet directory is a refusal: a packet is never overwritten and never
 * appended, so a second preparation must use a new directory.
 */
export function writePacket(input: PacketWriteInput): WrittenPacket {
  const packetRoot = resolve(input.packetRoot);
  if (existsSync(packetRoot)) {
    throw new ResultsPacketError(
      'PACKET_ROOT_EXISTS',
      `the packet directory ${packetRoot} already exists; a packet is create-only`,
    );
  }
  mkdirSync(packetRoot, { recursive: false, mode: 0o700 });

  const payloadFiles: Array<{ relativePath: string; bytes: Buffer }> = [];
  const addPayload = (relativePath: string, bytes: Buffer): void => {
    if (!isSafeRelativePath(relativePath)) {
      throw new ResultsPacketError('PACKET_PATH_UNSAFE', `the payload path ${relativePath} is not a safe relative path`);
    }
    if (bytes.byteLength > RESULTS_PRODUCT_MAX_PAYLOAD_FILE_BYTES) {
      throw new ResultsPacketError(
        'PACKET_FILE_TOO_LARGE',
        `the payload ${relativePath} has ${bytes.byteLength} bytes and exceeds the single file limit`,
      );
    }
    const absolute = join(packetRoot, relativePath);
    mkdirSync(dirname(absolute), { recursive: true, mode: 0o700 });
    writeFileSync(absolute, bytes, { mode: 0o600, flag: 'wx' });
    payloadFiles.push({ relativePath, bytes });
  };

  addPayload('catalog.json', canonicalBytes(input.catalog));
  for (const entry of input.cases) {
    addPayload(`profiles/${entry.profileId}/${entry.caseId}.json`, canonicalBytes(entry.data));
  }
  addPayload('schema/shared-schema.json', input.schemaSnapshot);

  if (payloadFiles.length + 2 > RESULTS_PRODUCT_MAX_PACKET_FILES) {
    throw new ResultsPacketError(
      'PACKET_TOO_MANY_FILES',
      `the packet holds ${payloadFiles.length} payload files and exceeds the limit of ${RESULTS_PRODUCT_MAX_PACKET_FILES}`,
    );
  }
  const payloadBytes = payloadFiles.reduce((sum, file) => sum + file.bytes.byteLength, 0);
  if (payloadBytes > RESULTS_PRODUCT_MAX_PACKET_BYTES) {
    const largest = [...payloadFiles]
      .sort((left, right) => right.bytes.byteLength - left.bytes.byteLength)
      .slice(0, 8)
      .map((file) => `${file.relativePath}=${file.bytes.byteLength}`)
      .join(',');
    throw new ResultsPacketError(
      'PACKET_TOO_LARGE',
      `the packet holds ${payloadBytes} payload bytes and exceeds the limit of ${RESULTS_PRODUCT_MAX_PACKET_BYTES}; the largest payloads are ${largest}`,
    );
  }

  const files: ResultsPacketFile[] = payloadFiles
    .map((file) => ({ path: file.relativePath, bytes: file.bytes.byteLength, sha256: sha256(file.bytes) }))
    .sort((left, right) => left.path.localeCompare(right.path));

  const manifest: ResultsPacketManifest = {
    schemaVersion: RESULTS_PRODUCT_PACKET_SCHEMA_VERSION,
    contractSha256: input.identity.contractSha256,
    schemaSha256: input.identity.schemaSha256,
    inputManifestSha256: input.identity.inputManifestSha256,
    files,
    payloadCount: files.length,
    payloadBytes,
  };
  const manifestBytes = canonicalBytes(manifest);
  writeFileSync(join(packetRoot, 'manifest.json'), manifestBytes, { mode: 0o600, flag: 'wx' });

  const sumsEntries: ElgEr0PayloadEntry[] = files.map((file) => ({
    relativePath: file.path,
    fileSha256: file.sha256,
    byteLength: file.bytes,
  }));
  writeFileSync(join(packetRoot, 'SHA256SUMS'), sha256SumsBytes(sumsEntries), { mode: 0o600, flag: 'wx' });

  return { packetRoot, manifestSha256: sha256(manifestBytes), files, payloadCount: files.length, payloadBytes };
}

/** The immutable identity of one loaded packet file. */
export interface PacketFileState {
  path: string;
  dev: string;
  ino: string;
  size: number;
  mtimeNs: string;
  ctimeNs: string;
}

/** The loaded packet snapshot. */
export interface PacketSnapshot {
  packetRoot: string;
  manifest: ResultsPacketManifest;
  manifestSha256: string;
  /** The compiled validators of the frozen schema snapshot of this packet. */
  frozenSchema: FrozenSchema;
  /** The identity of the packet root and of its parent, re-checked on every request. */
  directoryStates: DirectoryState[];
  identity: ResultsIdentity;
  catalog: ResultsCatalog;
  /** The case data, keyed by profile id and then by case id. */
  cases: Map<string, Map<string, ResultsCaseData>>;
  /** The file identity of every packet file, for the per-request drift check. */
  fileStates: PacketFileState[];
}

/** The observed identity of one path. */
function observeState(packetRoot: string, relativePath: string): PacketFileState {
  const absolute = join(packetRoot, relativePath);
  const stat = lstatSync(absolute, { bigint: true });
  return {
    path: relativePath,
    dev: stat.dev.toString(10),
    ino: stat.ino.toString(10),
    size: Number(stat.size),
    mtimeNs: stat.mtimeNs.toString(10),
    ctimeNs: stat.ctimeNs.toString(10),
  };
}

/** Every relative file of a directory tree. */
function listPacketFiles(packetRoot: string): string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) throw new ResultsPacketError('PACKET_PATH_UNSAFE', 'the packet contains a non-regular path');
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      found.push(relative(packetRoot, absolute).split('\\').join('/'));
    }
  };
  walk(packetRoot);
  return found.sort();
}

/**
 * Read and verify one packet against an INDEPENDENT expected manifest digest.
 *
 * The expected digest is supplied by the controller. A re-signed or tampered packet produces
 * a different digest and is refused, even when its own manifest and sums agree.
 */
/**
 * Read one packet file through ONE no-follow descriptor and check that the descriptor still
 * refers to the checked path. The returned bytes are the bytes that are hashed AND parsed.
 */
export function readPacketFile(root: string, relativePath: string): { bytes: Buffer; sha256: string } {
  if (!isSafeRelativePath(relativePath)) throw new ResultsPacketError('PACKET_PATH_UNSAFE', 'unsafe relative packet path');
  const absolute = join(root, relativePath);
  const size = lstatSync(absolute, { bigint: true }).size;
  if (size > BigInt(RESULTS_PRODUCT_MAX_PAYLOAD_FILE_BYTES)) throw new ResultsPacketError('PACKET_FILE_TOO_LARGE', 'the file exceeds the single-file packet budget');
  assertAbsoluteAncestors(absolute);
  assertRegularSingleLink(absolute, { enforceSingleLink: true });
  const bytes = readFileBytes(absolute);
  return { bytes, sha256: sha256(bytes) };
}

/** The identity of one directory of the packet tree. */
export interface DirectoryState {
  path: string;
  dev: string;
  ino: string;
}

/** The observed identity of a directory. */
function observeDirectory(path: string): DirectoryState {
  const stat = lstatSync(path, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new ResultsPacketError('PACKET_ROOT_REPLACED', `the packet directory ${path} is a symbolic link`);
  }
  return { path, dev: stat.dev.toString(10), ino: stat.ino.toString(10) };
}

/** The catalog and case semantics of the frozen protocol. */
export function validateCatalogSemantics(catalog: ResultsCatalog, label: string): void {
  const permissions = catalog.permissions;
  for (const [key, value] of Object.entries(permissions)) {
    if (value !== false) {
      throw new ResultsValidationError(
        'PERMISSION_NOT_FALSE',
        `${label} declares the permission ${key} as ${String(value)}; every permission must be false`,
      );
    }
  }
  const profileIds = new Set<string>();
  const sourceIds = new Set<string>();
  for (const source of catalog.sources) {
    if (sourceIds.has(source.sourceId)) {
      throw new ResultsValidationError('SOURCE_ID_DUPLICATE', `${label} declares the source ${source.sourceId} twice`);
    }
    sourceIds.add(source.sourceId);
  }
  for (const profile of catalog.profiles) {
    if (profileIds.has(profile.profileId)) {
      throw new ResultsValidationError(
        'PROFILE_ID_DUPLICATE',
        `${label} declares the profile ${profile.profileId} twice`,
      );
    }
    profileIds.add(profile.profileId);
    const frozenModes: Record<string, string> = {
      'signals-fixed100': 'FIXED_UNIVERSE_STATELESS_SIGNAL', 'facts-fixed100': 'FACT_RECOVERY_ONLY',
      'conditional-5bp': 'CONDITIONAL_FIXED_POOL_DIAGNOSTIC', 'conditional-20bp': 'CONDITIONAL_FIXED_POOL_DIAGNOSTIC',
      'conditional-50bp': 'CONDITIONAL_FIXED_POOL_DIAGNOSTIC', 'engineering-shares': 'ENGINEERING_FIXTURE',
      'real-fixed100': 'BLOCKED_REAL_REPLAY',
    };
    if (frozenModes[profile.profileId] !== profile.mode) throw new ResultsValidationError('PROFILE_MODE_MISMATCH', `${label} changes the frozen interpretation of ${profile.profileId}`);
    if (
      profile.formalDataReady !== false ||
      profile.pitQualified !== false ||
      profile.alphaQualified !== false ||
      profile.forwardEvidence !== false ||
      profile.productionEligible !== false
    ) {
      throw new ResultsValidationError(
        'QUALIFICATION_NOT_FALSE',
        `${label} declares a qualification that is not false for the profile ${profile.profileId}`,
      );
    }
    const caseIds = new Set<string>();
    for (const entry of profile.cases) {
      if (caseIds.has(entry.caseId)) {
        throw new ResultsValidationError(
          'CASE_ID_DUPLICATE',
          `${label} declares the case ${entry.caseId} twice for the profile ${profile.profileId}`,
        );
      }
      caseIds.add(entry.caseId);
      if (entry.armIds.length === 0) {
        throw new ResultsValidationError(
          'CASE_WITHOUT_ARM',
          `${label} declares the case ${entry.caseId} without an arm`,
        );
      }
      for (const armId of entry.armIds) {
        if (!profile.arms.some((arm) => arm.armId === armId)) {
          throw new ResultsValidationError(
            'CASE_ARM_NOT_IN_PROFILE',
            `${label} declares the arm ${armId} of the case ${entry.caseId}, which the profile does not declare`,
          );
        }
      }
    }
    const armIds = new Set<string>();
    for (const arm of profile.arms) {
      if (armIds.has(arm.armId)) {
        throw new ResultsValidationError(
          'ARM_ID_DUPLICATE',
          `${label} declares the arm ${arm.armId} twice for the profile ${profile.profileId}`,
        );
      }
      armIds.add(arm.armId);
    }
    for (const sourceId of profile.sourceIds) {
      if (!sourceIds.has(sourceId)) {
        throw new ResultsValidationError(
          'PROFILE_SOURCE_UNKNOWN',
          `${label} declares the profile ${profile.profileId} with the unknown source ${sourceId}`,
        );
      }
    }
  }
}

/** The case semantics of the frozen protocol. */
export function validateCaseSemantics(
  caseData: ResultsCaseData,
  catalog: ResultsCatalog,
  label: string,
): void {
  const profile = catalog.profiles.find((entry) => entry.profileId === caseData.profileId);
  if (profile === undefined) {
    throw new ResultsValidationError(
      'CASE_PROFILE_UNKNOWN',
      `${label} belongs to the profile ${caseData.profileId}, which the catalog does not declare`,
    );
  }
  if (!profile.cases.some((entry) => entry.caseId === caseData.caseId)) {
    throw new ResultsValidationError(
      'CASE_UNKNOWN',
      `${label} is the case ${caseData.caseId}, which the profile ${profile.profileId} does not declare`,
    );
  }
  if (profile.mode === 'BLOCKED_REAL_REPLAY') {
    if (profile.state !== 'BLOCKED' || profile.observableCount !== null ||
        profile.cases.some(entry => entry.window.observedSessionCount !== 0) ||
        caseData.arms.some(arm => arm.summary.some(metric => metric.value !== null) ||
          [arm.curve, arm.episodes, arm.riskLabels, arm.instruments, arm.sessions, arm.rows, arm.grid].some(rows => rows.length !== 0))) {
      throw new ResultsValidationError('BLOCKED_REPLAY_ECONOMIC_DATA', `${label} has no accepted real replay: economic values must remain null and collections empty`);
    }
  }
  const evidenceIds = new Set<string>();
  for (const entry of caseData.evidence) {
    if (evidenceIds.has(entry.id)) {
      throw new ResultsValidationError('EVIDENCE_ID_DUPLICATE', `${label} declares the evidence ${entry.id} twice`);
    }
    evidenceIds.add(entry.id);
    if (!/^[a-f0-9]{64}$/u.test(entry.fileSha256)) {
      throw new ResultsValidationError(
        'EVIDENCE_FILE_DIGEST_INVALID',
        `${label} declares the evidence ${entry.id} with a malformed file digest`,
      );
    }
    if (entry.format === 'JSON' && entry.recordIndex !== null) {
      throw new ResultsValidationError(
        'EVIDENCE_FORMAT_MISMATCH',
        `${label} declares a JSON evidence with the record index ${String(entry.recordIndex)}`,
      );
    }
    if (entry.format === 'JSONL' && (entry.recordIndex === null || entry.recordIndex < 0)) {
      throw new ResultsValidationError(
        'EVIDENCE_FORMAT_MISMATCH',
        `${label} declares a JSONL evidence without a physical record index`,
      );
    }
    if (!isLegalPointer(entry.pointer)) {
      throw new ResultsValidationError(
        'EVIDENCE_POINTER_MALFORMED',
        `${label} declares the evidence ${entry.id} with the malformed pointer ${entry.pointer}`,
      );
    }
  }
  for (const ref of collectSourceRefs(caseData)) {
    if (!evidenceIds.has(ref)) {
      throw new ResultsValidationError(
        'SOURCE_REF_UNKNOWN',
        `${label} references the evidence ${ref}, which the case does not declare`,
      );
    }
  }
  if ([...new Set(caseData.sourceIds)].sort().join('\n') !== [...new Set(profile.sourceIds)].sort().join('\n') || caseData.sourceIds.length !== new Set(caseData.sourceIds).size) throw new ResultsValidationError('CASE_SOURCE_SCOPE_MISMATCH', `${label} has an incorrect source scope`);
  const declaredArms = profile.cases.find(c => c.caseId === caseData.caseId)!.armIds;
  if ([...declaredArms].sort().join('\n') !== caseData.arms.map(a => a.armId).sort().join('\n')) throw new ResultsValidationError('CASE_ARM_SET_MISMATCH', `${label} does not contain the complete declared arm set`);
  const unique = (keys: string[], kind: string): void => { if (new Set(keys).size !== keys.length) throw new ResultsValidationError('CASE_KEY_DUPLICATE', `${label} has duplicate ${kind}`); };
  const exactValue = (value: unknown, unit: ResultsMetric['unit'], sourceRefs: string[], where: string): void => { validateMetric({ key: 'field', label: 'field', value: value as ResultsMetric['value'], unit, status: value === null ? 'UNKNOWN' : 'SEALED', classification: value === null ? 'UNKNOWN' : 'SOURCE_FACT', sourceRefs, derivationId: null, note: '' }, where); };
  const armIds = new Set<string>();
  for (const arm of caseData.arms) {
    unique(arm.curve.map(p => p.date), 'curve dates'); unique(arm.sessions.map(p => p.date), 'session dates'); unique(arm.instruments.map(p => p.symbol), 'instrument symbols'); unique(arm.rows.map(p => p.kind + ':' + p.rowId), 'kind/row IDs');
    for (const p of arm.curve) { for (const [field, value] of Object.entries(p)) if (field.endsWith('Fen') || field === 'sessionIndex') exactValue(value, field === 'sessionIndex' ? 'COUNT' : 'FEN', p.sourceRefs, `${label}/curve/${p.date}/${field}`); }
    for (const session of arm.sessions) { exactValue(session.sessionIndex, 'COUNT', session.sourceRefs, `${label}/sessionIndex`); unique(session.holdings.map(h => h.symbol), 'holding symbols'); unique(session.targets.map(t => t.symbol), 'target symbols'); for (const h of session.holdings) { for (const k of ['economicQty', 'tradableQty', 'pendingListingQty', 'marketValueFen', 'basisFen'] as const) exactValue(h[k], k.endsWith('Fen') ? 'FEN' : 'SHARES', h.sourceRefs, `${label}/holding/${k}`); } for (const t of session.targets) for (const k of ['currentQty', 'targetQty', 'deltaQty'] as const) exactValue(t[k], 'SHARES', t.sourceRefs, `${label}/target/${k}`); }
    for (const i of arm.instruments) { unique(i.prices.map(p => p.date), 'instrument price dates'); for (const p of i.prices) exactValue(p.rawCloseFen, 'FEN', p.sourceRefs, `${label}/price`); }
    for (const r of arm.rows) for (const [key, unit] of Object.entries(r.units)) { if (!Object.prototype.hasOwnProperty.call(r.fields, key)) throw new ResultsValidationError('ROW_UNIT_FIELD_MISSING', `${label} declares a unit without a field`); exactValue(r.fields[key], unit, r.sourceRefs, `${label}/row/${r.rowId}/${key}`); }
    for (const g of arm.grid) for (const k of ['level', 'anchorPriceFen', 'ownedQty', 'ownedMarketValueFen', 'availableBuyReservationFen', 'realizedGrossPnlFen', 'unrealizedGrossPnlFen'] as const) exactValue(g[k], k === 'level' ? 'COUNT' : k === 'ownedQty' ? 'SHARES' : 'FEN', g.sourceRefs, `${label}/grid/${k}`);

    if (armIds.has(arm.armId)) {
      throw new ResultsValidationError('CASE_ARM_DUPLICATE', `${label} declares the arm ${arm.armId} twice`);
    }
    armIds.add(arm.armId);
    const declared = profile.cases.find((entry) => entry.caseId === caseData.caseId)?.armIds ?? [];
    if (!declared.includes(arm.armId)) {
      throw new ResultsValidationError(
        'CASE_ARM_NOT_DECLARED',
        `${label} carries the arm ${arm.armId}, which the case does not declare`,
      );
    }
    for (const metric of arm.summary) validateMetric(metric, `${label}/${arm.armId}/${metric.key}`);
    for (const point of arm.curve) {
      validateDerivations(point, point.derivations, `${label}/${arm.armId}/curve/${point.date}`);
    }
    for (const episode of arm.episodes) {
      validateDerivations(episode, episode.derivations, `${label}/${arm.armId}/episode`);
    }
    for (const instrument of arm.instruments) {
      validateDerivations(instrument, instrument.derivations, `${label}/${arm.armId}/instrument/${instrument.symbol}`);
      for (const price of instrument.prices) {
        validateDerivations(price, price.derivations, `${label}/${arm.armId}/price/${price.date}`);
      }
    }
    for (const session of arm.sessions) {
      validateDerivations(session, session.derivations, `${label}/${arm.armId}/session/${session.date}`);
      for (const holding of session.holdings) {
        validateDerivations(holding, holding.derivations, `${label}/${arm.armId}/holding/${holding.symbol}`);
      }
      if (session.signal !== null) {
        validateDerivations(session.signal, session.signal.derivations, `${label}/${arm.armId}/signal/${session.date}`);
      }
      for (const target of session.targets) {
        validateDerivations(target, target.derivations, `${label}/${arm.armId}/target/${target.symbol}`);
      }
    }
    for (const row of arm.rows) {
      validateDerivations(row, row.derivations, `${label}/${arm.armId}/row/${row.rowId}`);
    }
    for (const point of arm.grid) {
      validateDerivations(point, point.derivations, `${label}/${arm.armId}/grid/${point.chainId}/${point.date}`);
    }
  }
}

/**
 * Read and verify one packet against an INDEPENDENT expected manifest digest.
 *
 * The expected digest is supplied by the controller. A re-signed or tampered packet produces
 * a different digest and is refused, even when its own manifest and sums agree.
 */
/** Trust comes from the independent controller, never from the packet being checked. */
export interface PacketTrustContext {
  contractSha256: string;
  schemaSha256: string;
  inputManifestSha256: string;
  sources: readonly PinnedSource[];
}

export function readPacket(input: {
  packetRoot: string;
  expectedManifestSha256: string;
  trust: PacketTrustContext;
}): PacketSnapshot {
  const trust = input.trust;
  if (trust === undefined || ![trust.contractSha256, trust.schemaSha256, trust.inputManifestSha256, input.expectedManifestSha256].every(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h)) || !Array.isArray(trust.sources)) throw new ResultsPacketError('TRUST_CONTEXT_REQUIRED', 'an independent complete controller context is required');
  const packetRoot = resolve(input.packetRoot);
  const manifestFile = readPacketFile(packetRoot, 'manifest.json');
  if (manifestFile.sha256 !== input.expectedManifestSha256) {
    throw new ResultsPacketError(
      'PACKET_MANIFEST_IDENTITY_MISMATCH',
      `the packet manifest has the digest ${manifestFile.sha256} instead of the pinned ${input.expectedManifestSha256}`,
    );
  }
  const manifest = JSON.parse(manifestFile.bytes.toString('utf8')) as ResultsPacketManifest;
  if (manifest.schemaVersion !== RESULTS_PRODUCT_PACKET_SCHEMA_VERSION) {
    throw new ResultsPacketError('PACKET_SCHEMA_VERSION_MISMATCH', 'the packet manifest has an unknown schema version');
  }
  if (
    manifest.contractSha256 !== trust.contractSha256
  ) {
    throw new ResultsPacketError(
      'PACKET_CONTRACT_IDENTITY_MISMATCH',
      'the packet manifest does not carry the pinned contract digest',
    );
  }
  if (manifest.schemaSha256 !== trust.schemaSha256) {
    throw new ResultsPacketError(
      'PACKET_SCHEMA_IDENTITY_MISMATCH',
      'the packet manifest does not carry the pinned schema digest',
    );
  }
  if (
    manifest.inputManifestSha256 !== trust.inputManifestSha256
  ) {
    throw new ResultsPacketError(
      'PACKET_INPUT_IDENTITY_MISMATCH',
      'the packet manifest does not carry the pinned input manifest digest',
    );
  }

  if (!Array.isArray(manifest.files) || manifest.files.length < 1 || manifest.files.length + 2 > RESULTS_PRODUCT_MAX_PACKET_FILES || !Number.isSafeInteger(manifest.payloadBytes) || manifest.payloadBytes < 0 || manifest.payloadBytes > RESULTS_PRODUCT_MAX_PACKET_BYTES || manifest.payloadCount !== manifest.files.length || new Set(manifest.files.map(f => f.path)).size !== manifest.files.length || manifest.files.some(f => typeof f.path !== 'string' || !isSafeRelativePath(f.path) || !Number.isSafeInteger(f.bytes) || f.bytes < 0 || f.bytes > RESULTS_PRODUCT_MAX_PAYLOAD_FILE_BYTES || typeof f.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(f.sha256)) || manifest.files.reduce((n, f) => n + f.bytes, 0) !== manifest.payloadBytes) throw new ResultsPacketError('PACKET_MANIFEST_INVALID', 'the packet manifest metadata or budget is invalid');
  const allowedPayload = (p: string): boolean => p === 'catalog.json' || p === 'schema/shared-schema.json' || /^profiles\/[a-z0-9][a-z0-9_.-]{0,95}\/[a-z0-9][a-z0-9_.-]{0,95}\.json$/.test(p);
  if (manifest.files.some(f => !allowedPayload(f.path))) throw new ResultsPacketError('PACKET_PAYLOAD_UNDECLARED', 'the packet has an unregistered payload type');
  const sumsFile = readPacketFile(packetRoot, 'SHA256SUMS');
  const sums = parseSha256SumsStrict(sumsFile.bytes.toString('utf8'));
  if (!sums.ok) {
    throw new ResultsPacketError('PACKET_SUMS_INVALID', `the packet sums are invalid: ${sums.failures.join('; ')}`);
  }

  const observed: ElgEr0PayloadEntry[] = [];
  const payloads = new Map<string, Buffer>();
  for (const file of manifest.files) {
    if (!isSafeRelativePath(file.path)) {
      throw new ResultsPacketError('PACKET_PATH_UNSAFE', `the packet file ${file.path} is not a safe relative path`);
    }
    const read = readPacketFile(packetRoot, file.path);
    if (read.bytes.byteLength !== file.bytes) {
      throw new ResultsPacketError(
        'PACKET_FILE_BYTES_MISMATCH',
        `the packet file ${file.path} has ${read.bytes.byteLength} bytes instead of ${file.bytes}`,
      );
    }
    if (read.sha256 !== file.sha256) {
      throw new ResultsPacketError(
        'PACKET_FILE_DIGEST_MISMATCH',
        `the packet file ${file.path} has the digest ${read.sha256} instead of ${file.sha256}`,
      );
    }
    observed.push({ relativePath: file.path, fileSha256: read.sha256, byteLength: file.bytes });
    payloads.set(file.path, read.bytes);
  }
  const sumFailures = compareSumsWithObserved(sums.entries, observed);
  if (sumFailures.length > 0) {
    throw new ResultsPacketError('PACKET_SUMS_MISMATCH', `the packet sums do not match the payload: ${sumFailures.join('; ')}`);
  }

  const expectedFiles = [...manifest.files.map((file) => file.path), 'manifest.json', 'SHA256SUMS'].sort();
  const actualFiles = listPacketFiles(packetRoot);
  if (actualFiles.join('\n') !== expectedFiles.join('\n')) {
    throw new ResultsPacketError(
      'PACKET_FILE_SET_MISMATCH',
      `the packet holds ${actualFiles.length} files instead of the ${expectedFiles.length} declared files`,
    );
  }

  const schemaFile = payloads.get('schema/shared-schema.json');
  if (schemaFile === undefined) {
    throw new ResultsPacketError('PACKET_SCHEMA_SNAPSHOT_MISSING', 'the packet has no schema snapshot');
  }
  if (sha256(schemaFile) !== manifest.schemaSha256) {
    throw new ResultsPacketError(
      'PACKET_SCHEMA_SNAPSHOT_MISMATCH',
      'the schema snapshot of the packet does not match the pinned schema digest',
    );
  }
  const frozen = new FrozenSchema(JSON.parse(schemaFile.toString('utf8')), manifest.schemaSha256);
  frozen.validate('PacketManifest', manifest, 'the packet manifest');

  const catalogBytes = payloads.get('catalog.json');
  if (catalogBytes === undefined) {
    throw new ResultsPacketError('PACKET_CATALOG_MISSING', 'the packet has no catalog');
  }
  const catalog = JSON.parse(catalogBytes.toString('utf8')) as ResultsCatalog;
  frozen.validate('Catalog', catalog, 'the catalog of the packet');
  validateCatalogSemantics(catalog, 'the catalog of the packet');
  if (catalog.contractSha256 !== manifest.contractSha256) {
    throw new ResultsValidationError(
      'CATALOG_CONTRACT_IDENTITY_MISMATCH',
      'the catalog does not carry the contract digest of the manifest',
    );
  }
  if (catalog.schemaSha256 !== manifest.schemaSha256) {
    throw new ResultsValidationError(
      'CATALOG_SCHEMA_IDENTITY_MISMATCH',
      'the catalog does not carry the schema digest of the manifest',
    );
  }
  if (catalog.inputManifestSha256 !== manifest.inputManifestSha256) {
    throw new ResultsValidationError(
      'CATALOG_INPUT_IDENTITY_MISMATCH',
      'the catalog does not carry the input manifest digest of the manifest',
    );
  }

  const sourceDescriptors = trust.sources.map(s => ({ sourceId: s.sourceId, receiptPath: s.receiptPath, receiptSha256: s.receiptSha256, sealedRoot: s.sealedRoot, manifestSha256: s.manifestSha256, sumsSha256: s.sumsSha256, qualification: s.qualification }));
  for (const declared of catalog.sources) {
    const pinned = sourceDescriptors.find(s => s.sourceId === declared.sourceId);
    if (pinned === undefined || Object.keys(pinned).some(k => (pinned as unknown as Record<string, unknown>)[k] !== (declared as unknown as Record<string, unknown>)[k])) throw new ResultsValidationError('CATALOG_SOURCE_NOT_PINNED', 'a catalog source differs from the controller metadata');
  }
  const cases = new Map<string, Map<string, ResultsCaseData>>();
  for (const file of manifest.files) {
    if (!file.path.startsWith('profiles/')) continue;
    const segments = file.path.split('/');
    if (segments.length !== 3) {
      throw new ResultsPacketError('PACKET_CASE_PATH_INVALID', `the packet case path ${file.path} is invalid`);
    }
    const profileId = segments[1]!;
    const caseId = segments[2]!.replace(/\.json$/u, '');
    const bytes = payloads.get(file.path);
    if (bytes === undefined) {
      throw new ResultsPacketError('PACKET_CASE_MISSING', `the packet case ${file.path} is missing`);
    }
    const data = JSON.parse(bytes.toString('utf8')) as ResultsCaseData;
    frozen.validate('CaseData', data, `the case ${file.path}`);
    validateCaseSemantics(data, catalog, `the case ${file.path}`);
    const descriptor = catalog.profiles.find(p => p.profileId === data.profileId)!;
    for (const evidence of data.evidence) {
      const source: PinnedSource | undefined = trust.sources.find((s: PinnedSource) => s.sourceId === evidence.sourceId);
      const consumed = source?.consumedPayloads.find(p => p.path === evidence.path);
      if (!descriptor.sourceIds.includes(evidence.sourceId) || consumed === undefined || consumed.sha256 !== evidence.fileSha256 || (evidence.format === 'JSONL') !== evidence.path.endsWith('.jsonl')) throw new ResultsValidationError('EVIDENCE_NOT_PINNED', 'evidence is outside the pinned profile consumption set');
    }
    if (data.profileId !== profileId || data.caseId !== caseId) {
      throw new ResultsValidationError(
        'CASE_PATH_IDENTITY_MISMATCH',
        `the case ${file.path} declares the profile ${data.profileId} and the case ${data.caseId}`,
      );
    }
    const profileCases = cases.get(profileId) ?? new Map<string, ResultsCaseData>();
    profileCases.set(caseId, data);
    cases.set(profileId, profileCases);
  }
  for (const profile of catalog.profiles) {
    const profileCases = cases.get(profile.profileId);
    if (profileCases === undefined) {
      throw new ResultsValidationError(
        'PROFILE_WITHOUT_CASE',
        `the catalog declares the profile ${profile.profileId} without a case in the packet`,
      );
    }
    for (const declared of profile.cases) {
      if (!profileCases.has(declared.caseId)) {
        throw new ResultsValidationError(
          'PROFILE_CASE_MISSING',
          `the catalog declares the case ${declared.caseId} of the profile ${profile.profileId}, which the packet does not hold`,
        );
      }
    }
  }
  for (const [profileId, profileCases] of cases) {
    if (!catalog.profiles.some((profile) => profile.profileId === profileId)) {
      throw new ResultsValidationError(
        'CASE_PROFILE_UNKNOWN',
        `the packet holds the case of the undeclared profile ${profileId}`,
      );
    }
    for (const caseId of profileCases.keys()) {
      const profile = catalog.profiles.find((entry) => entry.profileId === profileId)!;
      if (!profile.cases.some((entry) => entry.caseId === caseId)) {
        throw new ResultsValidationError(
          'CASE_UNKNOWN',
          `the packet holds the case ${caseId} of the profile ${profileId}, which the catalog does not declare`,
        );
      }
    }
  }

  const fileStates = expectedFiles.map((relativePath) => observeState(packetRoot, relativePath));
  for (const state of fileStates) { const loaded = readPacketFile(packetRoot, state.path); const prior = state.path === 'manifest.json' ? manifestFile.bytes : state.path === 'SHA256SUMS' ? sumsFile.bytes : payloads.get(state.path); if (prior === undefined || !loaded.bytes.equals(prior)) throw new ResultsPacketError('PACKET_CHANGED_DURING_LOAD', 'packet bytes moved while loading'); const now = observeState(packetRoot, state.path); if (JSON.stringify(now) !== JSON.stringify(state)) throw new ResultsPacketError('PACKET_CHANGED_DURING_LOAD', 'packet identity moved while loading'); }
  const dirs = new Set<string>();
  for (let path = packetRoot; ; path = dirname(path)) { dirs.add(path); if (dirname(path) === path) break; }
  for (const file of expectedFiles) { for (let path = dirname(join(packetRoot, file)); path.startsWith(packetRoot); path = dirname(path)) { dirs.add(path); if (path === packetRoot) break; } }
  const directoryStates = [...dirs].map(observeDirectory);

  return {
    packetRoot,
    manifest,
    manifestSha256: manifestFile.sha256,
    frozenSchema: frozen,
    directoryStates,
    identity: {
      contractSha256: manifest.contractSha256,
      schemaSha256: manifest.schemaSha256,
      inputManifestSha256: manifest.inputManifestSha256,
      packetManifestSha256: manifestFile.sha256,
    },
    catalog,
    cases,
    fileStates,
  };
}

/**
 * The cheap per-request identity check of every packet file.
 *
 * A change of the existence, the device, the inode, the size, the modification time or the
 * change time of ANY packet file is a refusal: the service never reloads, never switches to
 * another root and never falls back to a cache or to a business API.
 */
export function assertPacketUnchanged(snapshot: PacketSnapshot): void {
  for (const state of snapshot.directoryStates) {
    let observed: DirectoryState;
    try {
      observed = observeDirectory(state.path);
    } catch {
      throw new ResultsPacketError(
        'SEALED_BUNDLE_CHANGED',
        `the packet directory ${state.path} is no longer a regular directory`,
      );
    }
    if (observed.dev !== state.dev || observed.ino !== state.ino) {
      throw new ResultsPacketError(
        'SEALED_BUNDLE_CHANGED',
        `the packet directory ${state.path} was replaced after the packet was loaded`,
      );
    }
  }
  for (const state of snapshot.fileStates) {
    let observed: PacketFileState;
    try {
      observed = observeState(snapshot.packetRoot, state.path);
    } catch {
      throw new ResultsPacketError('SEALED_BUNDLE_CHANGED', `the packet file ${state.path} is no longer present`);
    }
    if (
      observed.dev !== state.dev ||
      observed.ino !== state.ino ||
      observed.size !== state.size ||
      observed.mtimeNs !== state.mtimeNs ||
      observed.ctimeNs !== state.ctimeNs
    ) {
      throw new ResultsPacketError(
        'SEALED_BUNDLE_CHANGED',
        `the packet file ${state.path} changed after the packet was loaded`,
      );
    }
  }
  const expected = [...snapshot.fileStates.map((state) => state.path)].sort();
  const actual = listPacketFiles(snapshot.packetRoot);
  if (actual.join('\n') !== expected.join('\n')) {
    throw new ResultsPacketError(
      'SEALED_BUNDLE_CHANGED',
      `the packet holds ${actual.length} files instead of the ${expected.length} sealed files`,
    );
  }
}

/** Touch a packet file so that the drift control can be exercised deterministically. */
export function touchPacketFile(packetRoot: string, relativePath: string): void {
  const absolute = join(packetRoot, relativePath);
  const now = new Date();
  utimesSync(absolute, now, now);
}
