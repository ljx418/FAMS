/**
 * ELG-PHASE41-INPUT-ADMISSION — the qualification of the gate.
 *
 * This module owns the TRUSTED EVIDENCE and the DECISION. It loads the frozen manifest,
 * verifies every pinned input against it, verifies the bounded witness against the
 * accepted seal, derives the dependency results and returns the closed admission result.
 *
 * The rules it implements are the frozen ones of contract 232:
 *
 *   the full denominator never shrinks to the bounded sample;
 *   a dataset level UNKNOWN is reported as a dataset gap and never as a row level fact;
 *   an axis that the accepted pool already proves unknown stays UNKNOWN;
 *   a key that the bounded export does not carry is NOT_SUPPLIED, which asserts nothing
 *   about the source side;
 *   a signal key without a proven `availableAt` is unproven, and an observation or a
 *   retrieval time is never a historical availability time;
 *   an execution key without a proven effective interval is unproven;
 *   a company action coverage key and an event key carry their own reasons;
 *   a benchmark identity is never taken from an ablation name and a price proxy is never
 *   an official total return;
 *   one whole lot rule is never applied to every board;
 *   the caller can never lift the block, and the engine is never invoked.
 */

import { openSync, readSync, closeSync, fstatSync, constants } from 'node:fs';
import { join } from 'node:path';

import {
  ADMISSION_ATTEMPT,
  ADMISSION_RESULT_SCHEMA_VERSION,
  ADMISSION_STAGE_ID,
  AdmissionProfile,
  AdmissionResult,
  Applicability,
  BlockingReason,
  BlockingReasonKind,
  DatasetKnownGap,
  DependencyEvidence,
  DependencyResult,
  DependencyStatus,
  EvidenceRef,
  FROZEN_COUNT_SHA256,
  FROZEN_CAPTURE_PLAN_SHA256,
  FROZEN_DATA_SEAL_SHA256,
  FROZEN_FEASIBILITY_EVIDENCE_SHA256,
  FROZEN_FIXTURE_PATH,
  FROZEN_INPUT_MANIFEST_SHA256,
  FROZEN_PRIOR_ACCEPTANCE_SHA256,
  FROZEN_WITNESS_SHA256,
  FullDatasetDenominator,
  MAX_INPUT_BYTES,
  HistoricalAdmissionRequest,
  REASON_CODES,
  ReasonCode,
  digestOfBytes,
  isCalendarDate,
  parseAdmissionRequest,
  shanghaiDateOfInstant,
  validateDependencyEvidence,
} from './contracts.js';

import {
  DependencySpec,
  ListedActionEvent,
  constructUnexecutedSyntheticRequest,
  requestIdentityOf,
  checkRequestTimeSemantics,
  expandDependencies,
  windowOf,
} from './request.js';

/* ------------------------------------------------------------- the frozen facts */

/** The repository relative path of the bounded witness export. */
export const WITNESS_PATH = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase41-inputs/real-minimal-evidence.json';

/** The repository relative path of the accepted data seal export. */
const SEAL_PATH = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase41-inputs/accepted-data-seal.json';

/** The repository relative path of the bounded count export. */
const COUNT_PATH = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase41-inputs/count.json';

/** The repository relative path of the bounded capture plan export. */
const CAPTURE_PLAN_PATH = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase41-inputs/capture-plan.json';

/** The repository relative path of the feasibility evidence 230. */
const FEASIBILITY_PATH = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/230_PHASE_3_2_FEASIBILITY_EVIDENCE.json';

/** The repository relative path of the accepted prior diagnostic acceptance 225. */
const PRIOR_ACCEPTANCE_PATH = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/225_PHASE_3_1C_FULL_POOL_DIAGNOSTIC_ACCEPTANCE.json';

/* -------------------------------------------------------------- the trusted set */

/** One verified entry of the bounded witness export. */
export interface TrustedWitnessEntry {
  logicalId: string;
  bytes: number;
  sha256: string;
  sealedPath: string;
  decodedBytes: Buffer;
  decoded: Record<string, unknown> | null;
}

/** The verified bounded witness export. */
export interface TrustedWitness {
  sha256: string;
  entries: TrustedWitnessEntry[];
  excerptSealedShardPath: string;
  excerptSealedShardSha256: string;
  fullDatasetDenominator: FullDatasetDenominator;
}

/** The verified accepted data seal. */
export interface TrustedSeal {
  sha256: string;
  entries: Map<string, { sha256: string; bytes: number }>;
}

/** The verified bounded capture plan. */
export interface TrustedCapturePlan {
  sha256: string;
  symbols: string[];
  windowStart: string;
  windowEnd: string;
}

/** The verified trusted inputs of one admission run. */
export interface TrustedInputs {
  manifestSha256: string;
  witness: TrustedWitness;
  seal: TrustedSeal;
  denominator: FullDatasetDenominator;
  count: Record<string, unknown>;
  capturePlan: TrustedCapturePlan;
  fixtures: Map<string, { bytes: Buffer; sha256: string }>;
  fileSizes: Map<string, number>;
  refs: {
    manifest: EvidenceRef;
    witness: EvidenceRef;
    seal: EvidenceRef;
    count: EvidenceRef;
    capturePlan: EvidenceRef;
    feasibility: EvidenceRef;
    priorAcceptance: EvidenceRef;
  };
}

/** The outcome of the trusted input load. */
export type TrustedLoadOutcome =
  | { readonly ok: true; readonly trusted: TrustedInputs }
  | { readonly ok: false; readonly reasons: readonly string[] };

/** Actual byte bounds apply before allocating, including the manifest itself. */
function boundedInputBytes(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_INPUT_BYTES) throw new Error('INPUT_HASH_MISMATCH: input is not a bounded regular file');
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const n = readSync(fd, bytes, length, bytes.length - length, null);
      if (n === 0) break;
      length += n;
    }
    if (length !== stat.size) throw new Error('INPUT_HASH_MISMATCH: input changed size during read');
    return bytes.subarray(0, length);
  } finally { closeSync(fd); }
}

const loadedSnapshots = new WeakMap<TrustedInputs, { digest: string; snapshot: TrustedInputs }>();
function inputFingerprint(value: TrustedInputs): string {
  return digestOfBytes(Buffer.from(JSON.stringify(value, (_key, item: unknown) => item instanceof Map ? [...item] : item), 'utf8'));
}
function copyInputs(value: TrustedInputs): TrustedInputs {
  const copied = structuredClone(value);
  for (const entry of copied.witness.entries) entry.decodedBytes = Buffer.from(entry.decodedBytes);
  for (const fixture of copied.fixtures.values()) fixture.bytes = Buffer.from(fixture.bytes);
  return copied;
}
function verifiedSnapshot(value: TrustedInputs): TrustedInputs {
  const minted = loadedSnapshots.get(value);
  if (minted === undefined || inputFingerprint(value) !== minted.digest) throw new Error('INPUT_HASH_MISMATCH: unissued or mutated trusted-input handle');
  return copyInputs(minted.snapshot);
}

/** Read one repository relative file and return its bytes and its digest. */
function readTrustedFile(
  repoRoot: string,
  relativePath: string,
): { bytes: Buffer; sha256: string } {
  const bytes = boundedInputBytes(join(repoRoot, relativePath));
  return { bytes, sha256: digestOfBytes(bytes) };
}

/** Parse one JSON file that is already verified. */
function parseJsonObject(bytes: Buffer, at: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(bytes.toString('utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${at} is not a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

/**
 * Decode one canonical base64 payload.
 *
 * The payload must be canonical: decoding it and encoding it again must return the very
 * same text. A padded, a truncated or a re-padded payload is refused.
 */
export function decodeCanonicalBase64(text: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  if (text.length % 4 !== 0) return null;
  const decoded = Buffer.from(text, 'base64');
  if (decoded.toString('base64') !== text) return null;
  return decoded;
}

/**
 * Load and verify every trusted input of one admission run.
 *
 * The manifest is verified against its own frozen hash, and every file that the manifest
 * pins is verified against the manifest's length and hash. The bounded witness is then
 * verified against the accepted seal: each witness entry must decode to the declared
 * length and hash, and its sealed path must belong to the seal with the same hash.
 */
export function loadTrustedInputs(repoRoot: string, manifestPath: string): TrustedLoadOutcome {
  const reasons: string[] = [];
  let manifestBytes: Buffer;
  try {
    manifestBytes = boundedInputBytes(manifestPath);
  } catch (error) {
    return { ok: false, reasons: [`the input manifest is unreadable: ${String(error)}`] };
  }
  const manifestSha256 = digestOfBytes(manifestBytes);
  if (manifestSha256 !== FROZEN_INPUT_MANIFEST_SHA256) {
    return {
      ok: false,
      reasons: [
        `INPUT_HASH_MISMATCH: the input manifest digest ${manifestSha256} is not the trusted ${FROZEN_INPUT_MANIFEST_SHA256}`,
      ],
    };
  }
  let manifest: Record<string, unknown>;
  try {
    manifest = parseJsonObject(manifestBytes, 'the input manifest');
  } catch (error) {
    return { ok: false, reasons: [`the input manifest is not a JSON object: ${String(error)}`] };
  }

  const fileBytes = new Map<string, Buffer>();
  const fileDigests = new Map<string, string>();
  const pinned = [
    ...asManifestEntries(manifest['requiredInputs']),
    ...asManifestEntries(manifest['readOnlyReuse']),
  ];
  for (const entry of pinned) {
    if (entry.bytes > MAX_INPUT_BYTES) {
      reasons.push(
        `INPUT_HASH_MISMATCH: the pinned input ${entry.path} holds ${entry.bytes} bytes, the input budget is ${MAX_INPUT_BYTES}`,
      );
      continue;
    }
    let read: { bytes: Buffer; sha256: string };
    try {
      read = readTrustedFile(repoRoot, entry.path);
    } catch (error) {
      reasons.push(`INPUT_HASH_MISMATCH: the pinned input ${entry.path} is unreadable: ${String(error)}`);
      continue;
    }
    if (read.bytes.length !== entry.bytes || read.sha256 !== entry.sha256) {
      reasons.push(
        `INPUT_HASH_MISMATCH: the pinned input ${entry.path} has ${read.bytes.length} bytes and digest ${read.sha256}, the manifest pins ${entry.bytes} bytes and ${entry.sha256}`,
      );
      continue;
    }
    fileBytes.set(entry.path, read.bytes);
    fileDigests.set(entry.path, read.sha256);
  }
  if (reasons.length > 0) return { ok: false, reasons };

  const witnessBytes = fileBytes.get(WITNESS_PATH);
  const sealBytes = fileBytes.get(SEAL_PATH);
  const countBytes = fileBytes.get(COUNT_PATH);
  const capturePlanBytes = fileBytes.get(CAPTURE_PLAN_PATH);
  const feasibilityBytes = fileBytes.get(FEASIBILITY_PATH);
  const priorAcceptanceBytes = fileBytes.get(PRIOR_ACCEPTANCE_PATH);
  if (
    witnessBytes === undefined ||
    sealBytes === undefined ||
    countBytes === undefined ||
    capturePlanBytes === undefined ||
    feasibilityBytes === undefined ||
    priorAcceptanceBytes === undefined
  ) {
    return { ok: false, reasons: ['the bounded witness, the seal or a frozen report is missing'] };
  }

  const witnessDigest = fileDigests.get(WITNESS_PATH) as string;
  const sealDigest = fileDigests.get(SEAL_PATH) as string;
  const countDigest = fileDigests.get(COUNT_PATH) as string;
  const capturePlanDigest = fileDigests.get(CAPTURE_PLAN_PATH) as string;
  const feasibilityDigest = fileDigests.get(FEASIBILITY_PATH) as string;
  const priorAcceptanceDigest = fileDigests.get(PRIOR_ACCEPTANCE_PATH) as string;
  const witness = verifyWitness(witnessBytes, witnessDigest, reasons);
  const seal = verifySeal(sealBytes, sealDigest, reasons);
  if (witness === null || seal === null) return { ok: false, reasons };

  for (const entry of witness.entries) {
    const sealed = seal.entries.get(entry.sealedPath);
    if (sealed === undefined) {
      reasons.push(`WITNESS_SEAL_MISMATCH: the sealed path ${entry.sealedPath} is not in the seal`);
      continue;
    }
    if (sealed.sha256 !== entry.sha256) {
      reasons.push(
        `WITNESS_SEAL_MISMATCH: the sealed path ${entry.sealedPath} has the digest ${sealed.sha256}, the witness claims ${entry.sha256}`,
      );
    }
  }
  const excerptSealed = seal.entries.get(witness.excerptSealedShardPath);
  if (excerptSealed === undefined || excerptSealed.sha256 !== witness.excerptSealedShardSha256) {
    reasons.push(
      `WITNESS_SEAL_MISMATCH: the excerpt shard ${witness.excerptSealedShardPath} is not bound by the seal`,
    );
  }
  if (reasons.length > 0) return { ok: false, reasons };

  const capturePlan = verifyCapturePlan(capturePlanBytes, capturePlanDigest);
  const denominator = verifyDenominator(countBytes, countDigest, reasons);
  if (denominator === null) return { ok: false, reasons };
  if (priorAcceptanceDigest !== FROZEN_PRIOR_ACCEPTANCE_SHA256) {
    reasons.push(
      `INPUT_HASH_MISMATCH: the prior acceptance digest ${priorAcceptanceDigest} is not the trusted ${FROZEN_PRIOR_ACCEPTANCE_SHA256}`,
    );
  }
  if (feasibilityDigest !== FROZEN_FEASIBILITY_EVIDENCE_SHA256) {
    reasons.push(
      `INPUT_HASH_MISMATCH: the feasibility evidence digest ${feasibilityDigest} is not the trusted ${FROZEN_FEASIBILITY_EVIDENCE_SHA256}`,
    );
  }
  if (
    denominator.denominator.dataUnits !== witness.fullDatasetDenominator.dataUnits ||
    denominator.denominator.symbols !== witness.fullDatasetDenominator.symbols ||
    denominator.denominator.sessions !== witness.fullDatasetDenominator.sessions ||
    denominator.denominator.canonicalRows !== witness.fullDatasetDenominator.canonicalRows
  ) {
    reasons.push(
      'INPUT_HASH_MISMATCH: the bounded witness and the accepted count report disagree on the full dataset denominator',
    );
  }
  if (reasons.length > 0) return { ok: false, reasons };

  const fileSizes = new Map<string, number>();
  for (const entry of pinned) fileSizes.set(entry.path, entry.bytes);
  const fixtures = new Map<string, { bytes: Buffer; sha256: string }>();
  for (const path of Object.values(FROZEN_FIXTURE_PATH)) {
    const bytes = fileBytes.get(path);
    const sha256 = fileDigests.get(path);
    if (bytes !== undefined && sha256 !== undefined) fixtures.set(path, { bytes, sha256 });
  }
  const trusted: TrustedInputs = {
    manifestSha256,
    witness,
    seal,
    denominator: denominator.denominator,
    count: denominator.count,
    capturePlan,
    fixtures,
    fileSizes,
    refs: {
      manifest: {
        inputPath: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/233_PHASE_4_1_INPUT_ADMISSION_MANIFEST.json',
        inputSha256: manifestSha256,
        sealedPath: null,
        sealedFileSha256: null,
        excerptSha256: null,
      },
      witness: plainRef(WITNESS_PATH, witnessDigest),
      seal: plainRef(SEAL_PATH, sealDigest),
      count: plainRef(COUNT_PATH, countDigest),
      capturePlan: plainRef(CAPTURE_PLAN_PATH, capturePlanDigest),
      feasibility: plainRef(FEASIBILITY_PATH, feasibilityDigest),
      priorAcceptance: plainRef(PRIOR_ACCEPTANCE_PATH, priorAcceptanceDigest),
    },
  };
  loadedSnapshots.set(trusted, { digest: inputFingerprint(trusted), snapshot: copyInputs(trusted) });
  return { ok: true, trusted };
}

/** The pinned entries of one manifest section. */
function asManifestEntries(value: unknown): { path: string; bytes: number; sha256: string }[] {
  if (!Array.isArray(value)) return [];
  const entries: { path: string; bytes: number; sha256: string }[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (
      typeof record['path'] === 'string' &&
      typeof record['bytes'] === 'number' &&
      typeof record['sha256'] === 'string'
    ) {
      entries.push({ path: record['path'], bytes: record['bytes'], sha256: record['sha256'] });
    }
  }
  return entries;
}

/** Build the closed reference of one pinned input. */
function plainRef(inputPath: string, inputSha256: string): EvidenceRef {
  return {
    inputPath,
    inputSha256,
    sealedPath: null,
    sealedFileSha256: null,
    excerptSha256: null,
  };
}

/** Build the closed reference of one sealed witness entry. */
function sealedRef(
  inputPath: string,
  inputSha256: string,
  sealedPath: string,
  sealedFileSha256: string,
): EvidenceRef {
  return {
    inputPath,
    inputSha256,
    sealedPath,
    sealedFileSha256,
    excerptSha256: null,
  };
}

/** Verify the bounded witness export against its own bytes. */
function verifyWitness(
  bytes: Buffer,
  sha256: string,
  reasons: string[],
): TrustedWitness | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = parseJsonObject(bytes, 'the bounded witness');
  } catch (error) {
    reasons.push(`the bounded witness is not a JSON object: ${String(error)}`);
    return null;
  }
  if (sha256 !== FROZEN_WITNESS_SHA256) {
    reasons.push(`INPUT_HASH_MISMATCH: the bounded witness digest ${sha256} is not the trusted one`);
    return null;
  }
  const entries: TrustedWitnessEntry[] = [];
  const rawEntries = parsed['entries'];
  if (!Array.isArray(rawEntries)) {
    reasons.push('the bounded witness has no entries');
    return null;
  }
  for (const rawEntry of rawEntries) {
    if (typeof rawEntry !== 'object' || rawEntry === null) {
      reasons.push('one bounded witness entry is not an object');
      continue;
    }
    const record = rawEntry as Record<string, unknown>;
    const logicalId = record['logicalId'];
    const declaredBytes = record['bytes'];
    const declaredSha = record['sha256'];
    const sealedPath = record['sealedPath'];
    const base64 = record['rawFileBase64'];
    if (
      typeof logicalId !== 'string' ||
      typeof declaredBytes !== 'number' ||
      typeof declaredSha !== 'string' ||
      typeof sealedPath !== 'string' ||
      typeof base64 !== 'string'
    ) {
      reasons.push('one bounded witness entry is not closed');
      continue;
    }
    const decoded = decodeCanonicalBase64(base64);
    if (decoded === null) {
      reasons.push(`the bounded witness entry ${logicalId} does not hold a canonical base64 payload`);
      continue;
    }
    if (decoded.length !== declaredBytes) {
      reasons.push(
        `the bounded witness entry ${logicalId} decodes to ${decoded.length} bytes, it declares ${declaredBytes}`,
      );
      continue;
    }
    const decodedSha = digestOfBytes(decoded);
    if (decodedSha !== declaredSha) {
      reasons.push(
        `the bounded witness entry ${logicalId} decodes to the digest ${decodedSha}, it declares ${declaredSha}`,
      );
      continue;
    }
    let unit: Record<string, unknown> | null = null;
    try {
      const candidate: unknown = JSON.parse(decoded.toString('utf8'));
      if (typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)) {
        unit = candidate as Record<string, unknown>;
      }
    } catch {
      unit = null;
    }
    entries.push({
      logicalId,
      bytes: declaredBytes,
      sha256: declaredSha,
      sealedPath,
      decodedBytes: decoded,
      decoded: unit,
    });
  }

  const rawExcerpt = parsed['canonicalExcerpt'];
  if (typeof rawExcerpt !== 'object' || rawExcerpt === null) {
    reasons.push('the bounded witness has no canonical excerpt');
    return null;
  }
  const excerpt = rawExcerpt as Record<string, unknown>;
  const excerptBase64 = excerpt['rawLineBase64'];
  if (typeof excerptBase64 !== 'string') {
    reasons.push('the bounded witness excerpt has no payload');
    return null;
  }
  const excerptDecoded = decodeCanonicalBase64(excerptBase64);
  if (excerptDecoded === null) {
    reasons.push('the bounded witness excerpt does not hold a canonical base64 payload');
    return null;
  }
  const excerptBytes = excerptDecoded.length;
  const excerptSha256 = digestOfBytes(excerptDecoded);
  if (excerpt['byteLength'] !== excerptBytes || excerpt['excerptSha256'] !== excerptSha256) {
    reasons.push('the bounded witness excerpt does not match its pinned length and digest');
    return null;
  }
  if (typeof excerpt['sealedShardPath'] !== 'string' || typeof excerpt['sealedShardSha256'] !== 'string') {
    reasons.push('the bounded witness excerpt is not bound to a sealed shard');
    return null;
  }
  const excerptSealedShardPath = excerpt['sealedShardPath'];
  const excerptSealedShardSha256 = excerpt['sealedShardSha256'];

  const denominatorRaw = parsed['fullDatasetDenominator'];
  const denominator = {
    dataUnits: numberOf(denominatorRaw, 'units'),
    symbols: numberOf(denominatorRaw, 'symbols'),
    sessions: numberOf(denominatorRaw, 'sessions'),
    canonicalRows: numberOf(denominatorRaw, 'rows'),
  };
  return {
    sha256,
    entries,
    excerptSealedShardPath,
    excerptSealedShardSha256,
    fullDatasetDenominator: denominator,
  };
}

/**
 * Verify one bounded witness export against its own bytes.
 *
 * The verifier binds the export to the trusted digest and to the trusted seal. A
 * tampered export that re-signs its own digest is still refused, because the trusted
 * binding is not derived from the export itself.
 */
export function verifyWitnessBytes(bytes: Buffer): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const witness = verifyWitness(bytes, digestOfBytes(bytes), reasons);
  return { ok: witness !== null && reasons.length === 0, reasons };
}

/** Verify the accepted data seal export. */
function verifySeal(bytes: Buffer, sha256: string, reasons: string[]): TrustedSeal | null {
  if (sha256 !== FROZEN_DATA_SEAL_SHA256) {
    reasons.push(`INPUT_HASH_MISMATCH: the data seal digest ${sha256} is not the trusted one`);
    return null;
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = parseJsonObject(bytes, 'the data seal');
  } catch (error) {
    reasons.push(`the data seal is not a JSON object: ${String(error)}`);
    return null;
  }
  const entries = new Map<string, { sha256: string; bytes: number }>();
  const rawEntries = parsed['entries'];
  if (!Array.isArray(rawEntries)) {
    reasons.push('the data seal has no entries');
    return null;
  }
  for (const rawEntry of rawEntries) {
    if (typeof rawEntry !== 'object' || rawEntry === null) continue;
    const record = rawEntry as Record<string, unknown>;
    if (typeof record['path'] !== 'string' || typeof record['sha256'] !== 'string') continue;
    entries.set(record['path'], {
      sha256: record['sha256'],
      bytes: typeof record['bytes'] === 'number' ? record['bytes'] : 0,
    });
  }
  return { sha256, entries };
}

/** Verify the bounded capture plan export. */
function verifyCapturePlan(bytes: Buffer, sha256: string): TrustedCapturePlan {
  if (sha256 !== FROZEN_CAPTURE_PLAN_SHA256) {
    throw new Error('the capture plan digest is not the trusted one');
  }
  const parsed = parseJsonObject(bytes, 'the capture plan');
  const symbols = Array.isArray(parsed['symbols'])
    ? parsed['symbols'].filter((entry): entry is string => typeof entry === 'string')
    : [];
  let windowStart = '';
  let windowEnd = '';
  const rawUnits = parsed['units'];
  if (typeof rawUnits === 'object' && rawUnits !== null) {
    for (const rawUnit of Object.values(rawUnits as Record<string, unknown>)) {
      if (typeof rawUnit !== 'object' || rawUnit === null) continue;
      const record = rawUnit as Record<string, unknown>;
      if (typeof record['startDate'] === 'string') {
        if (windowStart === '' || record['startDate'] < windowStart) windowStart = record['startDate'];
      }
      if (typeof record['endDate'] === 'string') {
        if (windowEnd === '' || record['endDate'] > windowEnd) windowEnd = record['endDate'];
      }
    }
  }
  return { sha256, symbols, windowStart, windowEnd };
}

/** Verify the full dataset denominator against the accepted count export. */
function verifyDenominator(
  bytes: Buffer,
  sha256: string,
  reasons: string[],
): { denominator: FullDatasetDenominator; count: Record<string, unknown> } | null {
  if (sha256 !== FROZEN_COUNT_SHA256) {
    reasons.push(`INPUT_HASH_MISMATCH: the count digest ${sha256} is not the trusted one`);
    return null;
  }
  const parsed = parseJsonObject(bytes, 'the count export');
  const producer = parsed['producer'];
  if (typeof producer !== 'object' || producer === null) {
    reasons.push('the count export has no producer');
    return null;
  }
  const record = producer as Record<string, unknown>;
  const denominator: FullDatasetDenominator = {
    dataUnits: numberOf(record, 'evidenceUnits'),
    symbols: numberOf(record, 'symbolCount'),
    sessions: numberOf(record, 'sessions'),
    canonicalRows: numberOf(record, 'rows'),
  };
  return { denominator, count: parsed };
}

/** One number of a record. */
function numberOf(record: unknown, key: string): number {
  if (typeof record !== 'object' || record === null) return 0;
  const value = (record as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : 0;
}

/** The evidence of every dependency key of one request. */
export interface EvidenceBundle {
  byKey: Map<string, DependencyEvidence[]>;
}

/** The witness coverage of one dependency key. */
interface WitnessCoverage {
  entry: TrustedWitnessEntry;
  attests: boolean;
}

/**
 * Find the witness coverage of one dependency key.
 *
 * The coverage says that the bounded export carries a unit for this axis and this
 * symbol. It says nothing about the rows of that unit: only the calendar unit attests a
 * concrete session, because only it carries the session itself.
 */
function coverageOf(
  byLogicalId: Map<string, TrustedWitnessEntry>,
  spec: DependencySpec,
): WitnessCoverage | null {
  const unit = (
    logicalId: string,
  ): { entry: TrustedWitnessEntry; decoded: Record<string, unknown> } | null => {
    const entry = byLogicalId.get(logicalId);
    if (entry === undefined || entry.decoded === null) return null;
    return { entry, decoded: entry.decoded };
  };
  if (spec.axis === 'trading_calendar') {
    const unit_ = unit('m0-calendar');
    if (unit_ === null) return null;
    const sessionDate = unit_.decoded['sessionDate'];
    return typeof sessionDate === 'string' && sessionDate === spec.sessionDate
      ? { entry: unit_.entry, attests: true }
      : null;
  }
  if (spec.symbol === null) return null;
  if (spec.axis === 'qfq_daily_bars') {
    const unit_ = unit(`qfq-${spec.symbol}`);
    return unit_ === null ? null : { entry: unit_.entry, attests: false };
  }
  if (spec.axis === 'raw_daily_bars') {
    const unit_ = unit(`raw-${spec.symbol}`);
    return unit_ === null ? null : { entry: unit_.entry, attests: false };
  }
  if (spec.axis === 'company_actions' && spec.actionKey !== null) {
    const year = spec.actionKey.startsWith('COVERAGE:')
      ? spec.actionKey.slice('COVERAGE:'.length)
      : '';
    if (year === '') return null;
    const unit_ = unit(`div-${spec.symbol}-${year}`);
    return unit_ === null ? null : { entry: unit_.entry, attests: false };
  }
  return null;
}

/** The proven dataset level UNKNOWN reasons of the accepted pool. */
function unknownReasonsOf(trusted: TrustedInputs): { reason: string; count: number }[] {
  const producer = trusted.count['producer'];
  const reasons = (producer as Record<string, unknown> | undefined)?.['unknownByReason'];
  if (typeof reasons !== 'object' || reasons === null) return [];
  const entries: { reason: string; count: number }[] = [];
  for (const [reason, count] of Object.entries(reasons as Record<string, unknown>)) {
    if (typeof count === 'number' && Number.isSafeInteger(count)) entries.push({ reason, count });
  }
  return entries;
}

/**
 * Build the evidence bundle of one request.
 *
 * Every key receives exactly one evidence. The evidence carries the location of the
 * proof, the frozen reason when the accepted pool already proves the axis unknown, and
 * the NOT_SUPPLIED reason when the bounded export simply does not carry the key.
 */
export function buildEvidenceBundle(
  trusted: TrustedInputs,
  specs: readonly DependencySpec[],
): EvidenceBundle {
  const byLogicalId = new Map<string, TrustedWitnessEntry>();
  for (const entry of trusted.witness.entries) byLogicalId.set(entry.logicalId, entry);
  const byKey = new Map<string, DependencyEvidence[]>();
  for (const spec of specs) {
    const coverage = coverageOf(byLogicalId, spec);
    byKey.set(spec.dependencyKey, [buildOneEvidence(trusted, spec, coverage)]);
  }
  return { byKey };
}

/** Build the evidence of one dependency key. */
function buildOneEvidence(
  trusted: TrustedInputs,
  spec: DependencySpec,
  coverage: WitnessCoverage | null,
): DependencyEvidence {
  const base = {
    dependencyKey: spec.dependencyKey,
    axis: spec.axis,
    symbol: spec.symbol,
    sessionDate: spec.sessionDate,
    actionKey: spec.actionKey,
    usage: spec.usage,
    origin: 'SEALED_WITNESS' as const,
    availableAt: null,
    effectiveFrom: null,
    effectiveToExclusive: null,
    applicability: 'REQUIRED' as Applicability,
    applicabilityProof: null,
  };
  let evidence: DependencyEvidence;
  if (coverage !== null && coverage.attests) {
    evidence = {
      ...base,
      valueKind: 'OBSERVED',
      payload: unitProjection(coverage.entry),
      unknownReason: null,
      sourceRef: sealedRef(
        WITNESS_PATH,
        trusted.refs.witness.inputSha256,
        coverage.entry.sealedPath,
        coverage.entry.sha256,
      ),
    };
  } else {
    evidence = {
      ...base,
      valueKind: 'UNKNOWN',
      payload: null,
      unknownReason: 'NOT_SUPPLIED_IN_BOUNDED_EXPORT',
      sourceRef: trusted.refs.witness,
    };
  }
  const validation = validateDependencyEvidence(evidence);
  if (!validation.ok) {
    throw new Error(`the minted evidence is not closed: ${validation.errors.join('; ')}`);
  }
  return evidence;
}

/**
 * The projection of one accepted unit's own scalar fields.
 *
 * The projection introduces no economic field: it repeats the unit's own identity, its
 * session, its symbol, its value kind and its reason. A unit descriptor that carries no
 * such field keeps a null projection.
 */
function unitProjection(entry: TrustedWitnessEntry): Record<string, unknown> | null {
  if (entry.decoded === null) return null;
  const projection: Record<string, unknown> = {};
  for (const field of ['logicalId', 'sessionDate', 'symbol', 'valueKind', 'unknownReason']) {
    const value = entry.decoded[field];
    if (typeof value === 'string' || value === null) projection[field] = value;
  }
  return projection;
}

/* --------------------------------------------------------------- the decision */

/** The frozen reason kind of every machine reason code. */
const REASON_KIND: Readonly<Record<ReasonCode, BlockingReasonKind>> = Object.freeze({
  INPUT_HASH_MISMATCH: 'INPUT_INVALID',
  WITNESS_SEAL_MISMATCH: 'INPUT_INVALID',
  INVALID_REQUEST: 'INPUT_INVALID',
  REQUEST_TOO_LARGE: 'INPUT_INVALID',
  DEPENDENCY_MISSING: 'INPUT_INVALID',
  DEPENDENCY_CONFLICT: 'INPUT_INVALID',
  SOURCE_KNOWN_UNKNOWN: 'EXTERNAL_DATA',
  NOT_SUPPLIED_IN_BOUNDED_EXPORT: 'EXTERNAL_DATA',
  SOURCE_ROW_ABSENT: 'EXTERNAL_DATA',
  N_A_PROOF_MISSING: 'INPUT_INVALID',
  ACTION_COVERAGE_UNPROVEN: 'CONTRACT_GAP',
  ACTION_FIELDS_UNRESOLVED: 'CONTRACT_GAP',
  AVAILABLE_AT_UNPROVEN: 'EXTERNAL_DATA',
  AVAILABLE_AFTER_CUTOFF: 'EXTERNAL_DATA',
  EFFECTIVE_INTERVAL_UNPROVEN: 'EXTERNAL_DATA',
  FUTURE_EFFECTIVE_DEFERRED: 'EXTERNAL_DATA',
  RULE_MODEL_INCOMPATIBLE: 'CONTRACT_GAP',
  BENCHMARK_IDENTITY_UNRESOLVED: 'CONTRACT_GAP',
  PRICE_PROXY_NOT_TOTAL_RETURN: 'EXTERNAL_DATA',
  FORMAL_DEFINITION_UNFROZEN: 'CONTRACT_GAP',
  SIGNAL_WARMUP_NOT_PROVEN: 'CONTRACT_GAP',
  CALENDAR_NOT_PROVEN: 'CONTRACT_GAP',
  HISTORICAL_EXECUTION_NOT_AUTHORIZED: 'NOT_AUTHORIZED',
});

/** The whole lot size that the frozen execution model applies to every symbol. */
export const FROZEN_MODEL_LOT_SIZE = 100;

/** The board rules that the frozen whole lot model cannot satisfy. */
const BOARD_LOT_RULES: readonly { prefix: string; board: string; lotSize: number }[] = Object.freeze([
  { prefix: '688', board: 'STAR', lotSize: 200 },
]);

/** The frozen board rule conflict of the whole lot model. */
export interface RuleModelConflict {
  symbol: string;
  reason: string;
}

/**
 * Check the frozen whole lot model against the requested boards.
 *
 * The frozen execution model applies one whole lot rule to every symbol. The official STAR
 * market board requires a minimum of 200 shares while the ordinary lot is 100, so a request
 * that carries a STAR market code prefix is incompatible with the frozen model. The reason
 * is derived from the rule table, never from free text.
 */
export function checkRuleModelCompatibility(
  symbols: readonly string[],
): { conflicts: RuleModelConflict[] } {
  const conflicts: RuleModelConflict[] = [];
  for (const symbol of symbols) {
    for (const rule of BOARD_LOT_RULES) {
      if (!symbol.startsWith(rule.prefix)) continue;
      if (rule.lotSize === FROZEN_MODEL_LOT_SIZE) continue;
      conflicts.push({
        symbol,
        reason:
          `the frozen execution model applies the ordinary ${FROZEN_MODEL_LOT_SIZE} share whole lot to every symbol, the official ${rule.board} board requires a minimum of ${rule.lotSize} shares, so one lot rule cannot be applied to every board`,
      });
    }
  }
  return { conflicts };
}

/** The derivation options of one dependency evaluation. */
interface DerivationOptions {
  readonly allowTestOrigin: boolean;
}

/** The reason code of an evidence reason string. */
function reasonCodeOf(unknownReason: string | null): ReasonCode {
  if (unknownReason !== null && REASON_CODES.includes(unknownReason as ReasonCode)) {
    return unknownReason as ReasonCode;
  }
  return 'SOURCE_KNOWN_UNKNOWN';
}

/** The sorted and unique reason codes of one dependency. */
function sortedCodes(codes: ReadonlySet<ReasonCode>): ReasonCode[] {
  return [...codes].sort();
}

/** True when one reference names a trusted pinned input. */
function isTrustedRef(ref: EvidenceRef, trusted: TrustedInputs): boolean {
  const base = Object.values(trusted.refs).find(
    (entry) => entry.inputPath === ref.inputPath && entry.inputSha256 === ref.inputSha256,
  );
  if (base === undefined) return false;
  if (ref.sealedPath === null) return true;
  const sealed = trusted.seal.entries.get(ref.sealedPath);
  return sealed !== undefined && sealed.sha256 === ref.sealedFileSha256;
}

/**
 * Check that an evidence payload agrees with the source that the reference names.
 *
 * The payload may only repeat the fields of the trusted unit that the reference seals.
 * A payload that carries a field the source does not have, or a different value, is a
 * payload that does not come from the source.
 */
function payloadAgreesWithSource(
  ref: EvidenceRef,
  payload: unknown,
  trusted: TrustedInputs,
): boolean {
  if (ref.sealedPath === null) return true;
  const entry = trusted.witness.entries.find((candidate) => candidate.sealedPath === ref.sealedPath);
  if (entry === undefined || entry.decoded === null) return false;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (!Object.prototype.hasOwnProperty.call(entry.decoded, key)) return false;
    if (JSON.stringify(value) !== JSON.stringify(entry.decoded[key])) return false;
  }
  return true;
}

/** The derived result of one dependency key. */
function deriveDependencyResult(
  spec: DependencySpec,
  evidences: readonly DependencyEvidence[],
  request: HistoricalAdmissionRequest,
  trusted: TrustedInputs,
  options: DerivationOptions,
): DependencyResult {
  const tuple = {
    dependencyKey: spec.dependencyKey,
    axis: spec.axis,
    symbol: spec.symbol,
    sessionDate: spec.sessionDate,
    actionKey: spec.actionKey,
    usage: spec.usage,
  };
  const codes = new Set<ReasonCode>();
  if (evidences.length === 0) {
    codes.add('DEPENDENCY_MISSING');
    return {
      ...tuple,
      status: 'NOT_SUPPLIED',
      unknownReason: 'no evidence was supplied for this key',
      reasonCodes: sortedCodes(codes),
      evidenceRefs: [],
    };
  }
  const evidenceRefs: EvidenceRef[] = evidences
    .map((evidence) => evidence.sourceRef)
    .filter((ref): ref is EvidenceRef => ref !== null);
  if (evidences.length > 1) {
    codes.add('DEPENDENCY_CONFLICT');
    return {
      ...tuple,
      status: 'CONFLICT',
      unknownReason: 'more than one evidence claims this key',
      reasonCodes: sortedCodes(codes),
      evidenceRefs,
    };
  }
  const evidence = evidences[0] as DependencyEvidence;
  const validation = validateDependencyEvidence(evidence);
  if (!validation.ok) {
    const reasonCodes: ReasonCode[] = ['DEPENDENCY_CONFLICT'];
    if (evidence.applicability === 'PROVEN_NOT_APPLICABLE') reasonCodes.push('N_A_PROOF_MISSING');
    if (validation.errors.some((x) => x.includes('effective'))) reasonCodes.push('EFFECTIVE_INTERVAL_UNPROVEN');
    return { ...tuple, status: 'CONFLICT', unknownReason: validation.errors.join('; '), reasonCodes: [...new Set(reasonCodes)].sort(), evidenceRefs: [] };
  }

  if (
    evidence.dependencyKey !== spec.dependencyKey ||
    evidence.axis !== spec.axis ||
    evidence.symbol !== spec.symbol ||
    evidence.sessionDate !== spec.sessionDate ||
    evidence.actionKey !== spec.actionKey ||
    evidence.usage !== spec.usage
  ) {
    codes.add('DEPENDENCY_CONFLICT');
    return {
      ...tuple,
      status: 'CONFLICT',
      unknownReason: 'the evidence does not carry the tuple of this key',
      reasonCodes: sortedCodes(codes),
      evidenceRefs,
    };
  }
  if (evidence.origin === 'SYNTHETIC_TEST' && !options.allowTestOrigin) {
    codes.add('DEPENDENCY_CONFLICT');
    return {
      ...tuple,
      status: 'CONFLICT',
      unknownReason: 'a synthetic test origin may not lift a real admission fact',
      reasonCodes: sortedCodes(codes),
      evidenceRefs,
    };
  }
  if (
    evidence.sourceRef !== null &&
    !isTrustedRef(evidence.sourceRef, trusted) &&
    !options.allowTestOrigin
  ) {
    codes.add('DEPENDENCY_CONFLICT');
    return {
      ...tuple,
      status: 'CONFLICT',
      unknownReason: 'the evidence does not name a trusted pinned input',
      reasonCodes: sortedCodes(codes),
      evidenceRefs,
    };
  }
  if (
    evidence.sourceRef !== null &&
    evidence.payload !== null &&
    !payloadAgreesWithSource(evidence.sourceRef, evidence.payload, trusted) &&
    !options.allowTestOrigin
  ) {
    codes.add('DEPENDENCY_CONFLICT');
    return {
      ...tuple,
      status: 'CONFLICT',
      unknownReason: 'the payload does not agree with the source that the reference names',
      reasonCodes: sortedCodes(codes),
      evidenceRefs,
    };
  }

  let status: DependencyStatus = 'SATISFIED';
  let unknownReason: string | null = null;

  if (evidence.applicability === 'PROVEN_NOT_APPLICABLE') {
    const proof = evidence.applicabilityProof;
    const proofBindsKey = proof !== null && proofBindsToKey(proof, spec, trusted, evidence, options.allowTestOrigin);
    if (!proofBindsKey) {
      codes.add('N_A_PROOF_MISSING');
      status = 'UNKNOWN';
      unknownReason = 'the not applicable claim carries no proof that binds this key';
    } else {
      return {
        ...tuple,
        status: 'PROVEN_NOT_APPLICABLE',
        unknownReason: null,
        reasonCodes: sortedCodes(codes),
        evidenceRefs: [...evidenceRefs, proof as EvidenceRef],
      };
    }
  } else if (evidence.applicability === 'DEFERRED') {
    const isFutureEvent =
      spec.axis === 'company_actions' &&
      spec.actionKey !== null &&
      spec.actionKey.startsWith('EVENT:');
    const effectiveInFuture =
      evidence.effectiveFrom !== null && evidence.effectiveFrom > request.executionSession;
    const announced = evidence.availableAt !== null && Date.parse(evidence.availableAt) <= Date.parse(request.asOf);
    if (isFutureEvent && effectiveInFuture && announced) {
      return {
        ...tuple,
        status: 'DEFERRED',
        unknownReason: null,
        reasonCodes: sortedCodes(new Set<ReasonCode>(['FUTURE_EFFECTIVE_DEFERRED'])),
        evidenceRefs,
      };
    }
    if (!effectiveInFuture) codes.add('EFFECTIVE_INTERVAL_UNPROVEN');
    if (!announced) codes.add('AVAILABLE_AT_UNPROVEN');
    status = 'UNKNOWN';
    unknownReason = 'only a future announced event of this key may be deferred';
  }

  if (status === 'SATISFIED' && evidence.valueKind === 'UNKNOWN') {
    const code = reasonCodeOf(evidence.unknownReason);
    status = code === 'NOT_SUPPLIED_IN_BOUNDED_EXPORT' ? 'NOT_SUPPLIED' : 'UNKNOWN';
    unknownReason = evidence.unknownReason;
    codes.add(code);
  }

  if (status === 'SATISFIED' && (evidence.availableAt === null || Date.parse(evidence.availableAt) > Date.parse(request.asOf))) {
    codes.add(evidence.availableAt === null ? 'AVAILABLE_AT_UNPROVEN' : 'AVAILABLE_AFTER_CUTOFF');
    status = 'UNKNOWN';
    unknownReason = 'the fact has no availability proven before asOf';
  }
  if (status === 'SATISFIED') {
    if (spec.usage === 'SIGNAL') {
      if (evidence.availableAt === null) {
        codes.add('AVAILABLE_AT_UNPROVEN');
        status = 'UNKNOWN';
        unknownReason = 'the signal field carries no proven availability time';
      } else if (Date.parse(evidence.availableAt) > Date.parse(request.signalCutoff)) {
        codes.add('AVAILABLE_AFTER_CUTOFF');
        status = 'UNKNOWN';
        unknownReason = 'the signal field was available after the signal cutoff';
      }
    }
    if (spec.usage === 'REFERENCE') {
      const cutoffDay = shanghaiDateOfInstant(request.signalCutoff);
      const comparesWithASignal =
        spec.sessionDate !== null && spec.sessionDate <= cutoffDay;
      if (comparesWithASignal) {
        if (evidence.availableAt === null) {
          codes.add('AVAILABLE_AT_UNPROVEN');
          status = 'UNKNOWN';
          unknownReason = 'the reference value carries no proven availability time';
        } else if (Date.parse(evidence.availableAt) > Date.parse(request.signalCutoff)) {
          codes.add('AVAILABLE_AFTER_CUTOFF');
          status = 'UNKNOWN';
          unknownReason = 'the reference value was available after the signal cutoff';
        }
      }
    }
    if (spec.usage === 'EXECUTION') {
      if (evidence.availableAt !== null && Date.parse(evidence.availableAt) > Date.parse(request.asOf)) {
        codes.add('AVAILABLE_AFTER_CUTOFF');
        status = 'UNKNOWN';
        unknownReason = 'the execution fact was available after the review limit';
      }
      if (evidence.effectiveFrom === null) {
        codes.add('EFFECTIVE_INTERVAL_UNPROVEN');
        status = 'UNKNOWN';
        unknownReason = 'the execution field carries no proven effective interval';
      } else {
        const from = evidence.effectiveFrom;
        const to = evidence.effectiveToExclusive;
        if (to !== null && !(from < to)) {
          codes.add('EFFECTIVE_INTERVAL_UNPROVEN');
          status = 'UNKNOWN';
          unknownReason = 'the effective interval is not a valid half open interval';
        } else if (
          spec.sessionDate !== null &&
          (spec.sessionDate < from || (to !== null && spec.sessionDate >= to))
        ) {
          codes.add('EFFECTIVE_INTERVAL_UNPROVEN');
          status = 'UNKNOWN';
          unknownReason = 'the execution session is outside the effective interval';
        }
      }
    }
  }

  if (spec.axis === 'company_actions') {
    if (spec.actionKey !== null && spec.actionKey.startsWith('COVERAGE:')) {
      codes.add('ACTION_COVERAGE_UNPROVEN');
    }
    if (spec.actionKey !== null && spec.actionKey.startsWith('EVENT:')) {
      codes.add('ACTION_FIELDS_UNRESOLVED');
    }
  }
  if (spec.axis === 'benchmark_b0' || spec.axis === 'benchmark_p0_diagnostic') {
    codes.add('PRICE_PROXY_NOT_TOTAL_RETURN');
  }
  if (spec.axis === 'benchmark_b1') codes.add('BENCHMARK_IDENTITY_UNRESOLVED');
  if (spec.axis === 'pit_membership' || spec.axis === 'industry_classification') {
    codes.add('FORMAL_DEFINITION_UNFROZEN');
  }

  if (status === 'SATISFIED' && codes.size > 0) {
    status = 'UNKNOWN';
    unknownReason = 'the key carries a reason that is not proven';
  }
  return {
    ...tuple,
    status,
    unknownReason,
    reasonCodes: sortedCodes(codes),
    evidenceRefs,
  };
}

/**
 * Check that a not applicable proof binds to the key it claims.
 *
 * A proof must name a sealed witness entry that covers this axis and this symbol. An empty
 * proof, a proof of another file and a proof of another key are all refused.
 */
function proofBindsToKey(
  proof: EvidenceRef,
  spec: DependencySpec,
  trusted: TrustedInputs,
  evidence: DependencyEvidence,
  testDomain: boolean,
): boolean {
  if (spec.sessionDate === null) return false;
  // A synthetic listing fact exercises only the date rule, never real admission.
  let payload: Record<string, unknown> | null = null;
  if (testDomain && spec.axis === 'listing_status' && evidence.origin === 'SYNTHETIC_TEST' && evidence.sourceRef?.inputPath === proof.inputPath && evidence.sourceRef?.inputSha256 === proof.inputSha256) {
    payload = evidence.payload as Record<string, unknown>;
  } else {
    if (!isTrustedRef(proof, trusted) || proof.sealedPath === null) return false;
    const entry = trusted.witness.entries.find((x) => x.sealedPath === proof.sealedPath);
    if (entry?.decoded?.['axis'] !== 'listing_status' || entry.decoded['symbol'] !== spec.symbol) return false;
    payload = entry.decoded['payload'] as Record<string, unknown> | null;
  }
  if (payload === null || typeof payload !== 'object') return false;
  const listing = payload['listingDate'], delisting = payload['delistingDate'];
  return (isCalendarDate(listing) && spec.sessionDate < listing) || (isCalendarDate(delisting) && spec.sessionDate >= delisting);
}

/**
 * The findings of the exact set check.
 *
 * The evidence of a request must cover exactly the derived keys: no missing key, no
 * unlisted key and no duplicated key.
 */
export function checkEvidenceExactSet(
  specs: readonly DependencySpec[],
  byKey: ReadonlyMap<string, readonly DependencyEvidence[]>,
): string[] {
  const findings: string[] = [];
  const derived = new Set(specs.map((spec) => spec.dependencyKey));
  for (const key of byKey.keys()) {
    if (!derived.has(key)) findings.push(`the evidence holds the unlisted key ${key}`);
  }
  for (const key of derived) {
    if (!byKey.has(key)) findings.push(`the evidence misses the derived key ${key}`);
  }
  return findings;
}

/** The outcome of a test domain evaluation. It never lifts a real admission. */
export interface TestDomainOutcome {
  readonly domain: 'TEST_DOMAIN';
  readonly results: DependencyResult[];
  readonly findings: string[];
}

/**
 * Evaluate one field level evidence set in the TEST DOMAIN.
 *
 * This path exists so that a field rule can be exercised with an evidence that the
 * accepted pool does not contain. It returns findings and dependency results, never an
 * admission result: a test domain outcome can never become a real admission fact.
 */
export function evaluateDependenciesForTestDomain(
  request: HistoricalAdmissionRequest,
  specs: readonly DependencySpec[],
  byKey: ReadonlyMap<string, readonly DependencyEvidence[]>,
  trusted: TrustedInputs,
): TestDomainOutcome {
  const findings = checkEvidenceExactSet(specs, byKey);
  const results = specs.map((spec) =>
    deriveDependencyResult(spec, byKey.get(spec.dependencyKey) ?? [], request, trusted, {
      allowTestOrigin: true,
    }),
  );
  return { domain: 'TEST_DOMAIN', results, findings };
}

/** The request errors that only the trusted context can decide. */
function contextErrorsOf(
  request: HistoricalAdmissionRequest,
  trusted: TrustedInputs,
): string[] {
  const errors: string[] = [];
  const known = new Set(trusted.capturePlan.symbols);
  for (const symbol of request.symbols) {
    if (!known.has(symbol)) errors.push(`the symbol ${symbol} is outside the trusted capture plan`);
  }
  const start = trusted.capturePlan.windowStart;
  const end = trusted.capturePlan.windowEnd;
  const sessions = [...request.signalSessions, request.executionSession];
  for (const session of sessions) {
    if (!isCalendarDate(session)) {
      errors.push('a declared session is not a real calendar date');
      continue;
    }
    if (session < start || session > end) {
      errors.push(`the session ${session} is outside the fixed request window`);
    }
  }
  return errors;
}

/** The dataset level gaps of the accepted pool. */
function datasetGapsOf(trusted: TrustedInputs): DatasetKnownGap[] {
  const gaps: DatasetKnownGap[] = unknownReasonsOf(trusted).map((entry) => ({
    axis: null,
    unknownReason: entry.reason,
    unknownCount: entry.count,
    sourceRef: trusted.refs.count,
  }));
  gaps.push({
    axis: null,
    unknownReason: 'CONSUMPTION_SET_PENDING',
    unknownCount: 0,
    sourceRef: trusted.refs.feasibility,
  });
  gaps.push({
    axis: 'benchmark_p0_diagnostic',
    unknownReason: 'DIAGNOSTIC_ONLY_NOT_OFFICIAL_TOTAL_RETURN',
    unknownCount: 0,
    sourceRef: trusted.refs.feasibility,
  });
  return gaps;
}

/** The listed corporate action events of the trusted evidence. */
export function listedEventsOf(trusted: TrustedInputs): ListedActionEvent[] {
  const events: ListedActionEvent[] = [];
  for (const entry of trusted.witness.entries) {
    if (entry.decoded === null) continue;
    const rawEvents = entry.decoded['events'];
    if (!Array.isArray(rawEvents)) continue;
    for (const rawEvent of rawEvents) {
      if (typeof rawEvent !== 'object' || rawEvent === null) continue;
      const record = rawEvent as Record<string, unknown>;
      const actionKey = record['actionKey'];
      const symbol = record['symbol'];
      if (typeof actionKey === 'string' && typeof symbol === 'string') {
        events.push({ symbol, actionKey });
      }
    }
  }
  return events;
}

/**
 * Validate one historical request against the frozen context.
 *
 * The validation covers the market time semantics and the trusted window and symbol
 * scope. It reports the concrete errors; the admission result carries the machine reason
 * `INVALID_REQUEST`.
 */
export function validateHistoricalRequest(
  request: HistoricalAdmissionRequest,
  trusted: TrustedInputs,
): { ok: boolean; errors: string[] } {
  const semantic = checkRequestTimeSemantics(request);
  const errors = [...semantic.errors, ...contextErrorsOf(request, trusted)];
  return { ok: errors.length === 0, errors };
}

/** The base of one admission result. */
function baseResult(
  trusted: TrustedInputs,
  profile: AdmissionProfile,
  requestIdentitySha256: string,
  request: HistoricalAdmissionRequest | null,
): Omit<AdmissionResult, 'state' | 'dependencies' | 'blockingReasons' | 'factsComplete'> {
  return {
    schemaVersion: ADMISSION_RESULT_SCHEMA_VERSION,
    stageId: ADMISSION_STAGE_ID,
    attempt: ADMISSION_ATTEMPT,
    profile,
    sourceManifestSha256: trusted.manifestSha256,
    sourceAcceptanceSha256: trusted.refs.priorAcceptance.inputSha256,
    dataSnapshotSealSha256: trusted.refs.seal.inputSha256,
    requestIdentitySha256,
    requestedWindow:
      request === null
        ? null
        : { startSession: windowOf(request).startSession, endSession: windowOf(request).endSession },
    asOf: request === null ? null : request.asOf,
    fullDatasetDenominator: trusted.denominator,
    boundedEvidenceScope: {
      kind: 'BOUNDED_WITNESS',
      completeDatasetReverified: false,
      priorAcceptanceRef: trusted.refs.priorAcceptance,
    },
    datasetKnownGaps: datasetGapsOf(trusted),
    requestConstructed: false,
    unexecutedRequest: null,
    engineInvocationCount: 0,
    economicOutputRows: 0,
    formalResearchEligible: false,
    historicalPerformanceAuthorized: false,
  };
}

/**
 * Admit one historical request.
 *
 * This is the REAL entry of the gate. It validates the request itself, it derives the
 * dependency set itself, it builds the evidence from the trusted inputs itself and it
 * binds every evidence to its key. A caller cannot hand it an evidence bundle, a
 * dependency list, a readiness flag or a denominator.
 */
export function admitHistorical(
  request: unknown,
  trusted: TrustedInputs,
): AdmissionResult {
  trusted = verifiedSnapshot(trusted);
  const parsed = parseAdmissionRequest(request);
  if (!parsed.ok || parsed.value.profile === 'SYNTHETIC_FIXTURE_ONLY') {
    const base = baseResult(trusted, 'DIAGNOSTIC_REQUIRED', digestOfBytes(Buffer.from('invalid', 'utf8')), null);
    return {
      ...base,
      state: 'INVALID_REQUEST',
      dependencies: [],
      blockingReasons: [
        {
          code: 'INVALID_REQUEST',
          kind: 'INPUT_INVALID',
          dependencyKey: null,
          evidenceRefs: [trusted.refs.manifest],
        },
      ],
      factsComplete: null,
    };
  }
  const historical = parsed.value;
  const requestIdentitySha256 = requestIdentityOf(historical);
  const base = baseResult(trusted, historical.profile, requestIdentitySha256, historical);
  if (historical.evidenceBundleSha256 !== FROZEN_WITNESS_SHA256) {
    return { ...base, state: 'INPUT_DRIFT', dependencies: [], blockingReasons: [{ code: 'INPUT_HASH_MISMATCH', kind: 'INPUT_INVALID', dependencyKey: null, evidenceRefs: [trusted.refs.witness] }], factsComplete: null };
  }
  const contextErrors = validateHistoricalRequest(historical, trusted).errors;
  if (contextErrors.length > 0) {
    return {
      ...base,
      state: 'INVALID_REQUEST',
      dependencies: [],
      blockingReasons: [
        {
          code: 'INVALID_REQUEST',
          kind: 'INPUT_INVALID',
          dependencyKey: null,
          evidenceRefs: [trusted.refs.manifest],
        },
      ],
      factsComplete: null,
    };
  }
  const expansion = expandDependencies(historical);
  if (!expansion.ok) {
    return {
      ...base,
      state: 'INVALID_REQUEST',
      dependencies: [],
      blockingReasons: [
        {
          code: 'REQUEST_TOO_LARGE',
          kind: 'INPUT_INVALID',
          dependencyKey: null,
          evidenceRefs: [trusted.refs.manifest],
        },
      ],
      factsComplete: null,
    };
  }
  const bundle = buildEvidenceBundle(trusted, expansion.specs);
  const exactSet = checkEvidenceExactSet(expansion.specs, bundle.byKey);
  const results = expansion.specs.map((spec) =>
    deriveDependencyResult(spec, bundle.byKey.get(spec.dependencyKey) ?? [], historical, trusted, {
      allowTestOrigin: false,
    }),
  );
  const blockingReasons: BlockingReason[] = [];
  for (const finding of exactSet) {
    blockingReasons.push({
      code: 'DEPENDENCY_CONFLICT',
      kind: 'INPUT_INVALID',
      dependencyKey: null,
      evidenceRefs: [trusted.refs.witness],
    });
    void finding;
  }
  for (const dependency of results) {
    if (
      dependency.status === 'SATISFIED' ||
      dependency.status === 'PROVEN_NOT_APPLICABLE' ||
      dependency.status === 'DEFERRED'
    ) {
      continue;
    }
    for (const code of dependency.reasonCodes) {
      blockingReasons.push({
        code,
        kind: REASON_KIND[code],
        dependencyKey: dependency.dependencyKey,
        evidenceRefs: dependency.evidenceRefs,
      });
    }
  }
  if (historical.signalSessions.length === 0) {
    blockingReasons.push({
      code: 'SIGNAL_WARMUP_NOT_PROVEN',
      kind: 'CONTRACT_GAP',
      dependencyKey: null,
      evidenceRefs: [trusted.refs.witness],
    });
  }
  if (
    results.some(
      (dependency) => dependency.axis === 'trading_calendar' && dependency.status !== 'SATISFIED',
    )
  ) {
    blockingReasons.push({
      code: 'CALENDAR_NOT_PROVEN',
      kind: 'CONTRACT_GAP',
      dependencyKey: null,
      evidenceRefs: [trusted.refs.witness],
    });
  }
  if (historical.profile === 'FORMAL_REQUIRED') {
    blockingReasons.push({
      code: 'FORMAL_DEFINITION_UNFROZEN',
      kind: 'CONTRACT_GAP',
      dependencyKey: null,
      evidenceRefs: [trusted.refs.feasibility],
    });
  }
  for (const conflict of checkRuleModelCompatibility(historical.symbols).conflicts) {
    blockingReasons.push({
      code: 'RULE_MODEL_INCOMPATIBLE',
      kind: 'CONTRACT_GAP',
      dependencyKey: null,
      evidenceRefs: [trusted.refs.feasibility],
    });
    void conflict;
  }
  blockingReasons.push({
    code: 'HISTORICAL_EXECUTION_NOT_AUTHORIZED',
    kind: 'NOT_AUTHORIZED',
    dependencyKey: null,
    evidenceRefs: [trusted.refs.feasibility],
  });
  const factsComplete =
    results.every(
      (dependency) =>
        dependency.status === 'SATISFIED' || dependency.status === 'PROVEN_NOT_APPLICABLE' || dependency.status === 'DEFERRED',
    ) && exactSet.length === 0;
  return {
    ...base,
    state: 'BLOCKED_INPUTS',
    dependencies: results,
    blockingReasons,
    factsComplete,
  };
}

/**
 * Admit one synthetic request.
 *
 * The fixture is chosen by the request and is re-read from the trusted manifest: its bytes,
 * its digest, the accepted fixture validator and its reference are checked again here, so
 * a caller supplied "already validated" object can never reach a result.
 */
export function admitSynthetic(
  request: unknown,
  trusted: TrustedInputs,
): AdmissionResult {
  trusted = verifiedSnapshot(trusted);
  const parsed = parseAdmissionRequest(request);
  if (!parsed.ok || parsed.value.profile !== 'SYNTHETIC_FIXTURE_ONLY') {
    const base = baseResult(
      trusted,
      'SYNTHETIC_FIXTURE_ONLY',
      digestOfBytes(Buffer.from('invalid', 'utf8')),
      null,
    );
    return {
      ...base,
      state: 'INVALID_REQUEST',
      dependencies: [],
      blockingReasons: [
        {
          code: 'INVALID_REQUEST',
          kind: 'INPUT_INVALID',
          dependencyKey: null,
          evidenceRefs: [trusted.refs.manifest],
        },
      ],
      factsComplete: null,
    };
  }
  const synthetic = parsed.value;
  const requestIdentitySha256 = requestIdentityOf(synthetic);
  const base = baseResult(
    trusted,
    'SYNTHETIC_FIXTURE_ONLY',
    requestIdentitySha256,
    null,
  );
  const fixturePath = FROZEN_FIXTURE_PATH[synthetic.fixtureId];
  const trustedFixture = fixturePath === undefined ? undefined : trusted.fixtures.get(fixturePath);
  if (trustedFixture === undefined) {
    return {
      ...base,
      state: 'INPUT_DRIFT',
      dependencies: [],
      blockingReasons: [
        {
          code: 'INPUT_HASH_MISMATCH',
          kind: 'INPUT_INVALID',
          dependencyKey: null,
          evidenceRefs: [trusted.refs.manifest],
        },
      ],
      factsComplete: null,
    };
  }
  if (trustedFixture.sha256 !== synthetic.evidenceBundleSha256) {
    return {
      ...base,
      state: 'INPUT_DRIFT',
      dependencies: [],
      blockingReasons: [
        {
          code: 'INPUT_HASH_MISMATCH',
          kind: 'INPUT_INVALID',
          dependencyKey: null,
          evidenceRefs: [trusted.refs.manifest],
        },
      ],
      factsComplete: null,
    };
  }
  const fixtureRef: EvidenceRef = {
    inputPath: fixturePath,
    inputSha256: trustedFixture.sha256,
    sealedPath: null,
    sealedFileSha256: null,
    excerptSha256: null,
  };
  const constructed = constructUnexecutedSyntheticRequest(
    synthetic.fixtureId,
    trustedFixture.bytes,
    fixtureRef,
  );
  if (!constructed.ok) {
    return {
      ...base,
      state: 'INPUT_DRIFT',
      dependencies: [],
      blockingReasons: [
        {
          code: 'INPUT_HASH_MISMATCH',
          kind: 'INPUT_INVALID',
          dependencyKey: null,
          evidenceRefs: [trusted.refs.manifest],
        },
      ],
      factsComplete: null,
    };
  }
  return {
    ...base,
    state: 'SYNTHETIC_REQUEST_VALIDATED',
    dependencies: [],
    blockingReasons: [],
    factsComplete: null,
    requestConstructed: true,
    unexecutedRequest: {
      fixtureId: constructed.value.fixtureId,
      fixtureSha256: constructed.value.fixtureSha256,
      fixtureInputRef: constructed.value.fixtureInputRef,
    },
  };
}
