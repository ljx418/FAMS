/**
 * DLV3 attempt event log (final).
 *
 * Strict append-only event log:
 *   - Each event has a unique eventId (UUID v4) and a shared attemptId.
 *   - Schema fields are a closed set; unknown keys are rejected.
 *   - errorCode is restricted to the protocol-frozen 7 codes.
 *   - progressAttempt / closeAttempt re-read the active ledger before
 *     writing and refuse if the attempt is unknown, terminal, or its
 *     taskId / phase / attemptStartedAt do not match the first event.
 *   - Lifecycle transitions (started -> in_progress -> succeeded/failed/
 *     blocked/timeout) are enforced server-side; caller-supplied
 *     previousStatus is NOT trusted.
 *
 * Storage path: backend/data/gpt-audit/dividend-low-vol-stock-v3/attempts.jsonl
 * (cwd-independent). Test callers may inject a temp path via setLedgerPath().
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

export type Dlv3AttemptPhase = 'P0' | 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7';
export type Dlv3AttemptStatus =
  | 'started'
  | 'in_progress'
  | 'succeeded'
  | 'failed'
  | 'blocked'
  | 'timeout';
export type Dlv3EventType =
  | 'attempt_started'
  | 'attempt_progress'
  | 'attempt_succeeded'
  | 'attempt_failed'
  | 'attempt_blocked'
  | 'attempt_timeout';
export type Dlv3DataLevel = 'L0' | 'L1' | 'L2';
export type Dlv3ErrorCode =
  | 'DLV3_DATA_BLOCKED'
  | 'DLV3_PIT_VIOLATION'
  | 'DLV3_LEDGER_MISMATCH'
  | 'DLV3_UNSUPPORTED_ACTION'
  | 'DLV3_PROVIDER_RATE_LIMIT'
  | 'DLV3_ARTIFACT_INVALID'
  | 'DLV3_PROMOTION_BLOCKED';

export interface Dlv3AttemptEvent {
  schemaVersion: 'dividend_low_vol_stock_v3.attempt_event.v1';
  eventId: string;
  eventType: Dlv3EventType;
  attemptId: string;
  taskId: string;
  phase: Dlv3AttemptPhase;
  occurredAt: string;
  attemptStartedAt: string;
  status: Dlv3AttemptStatus;
  protocolHash: string | null;
  dataLevel: Dlv3DataLevel | null;
  errorCode: Dlv3ErrorCode | null;
  command: string | null;
  exitCode: number | null;
  summary: string | null;
  artifacts: string[] | null;
  warnings: string[] | null;
  inputSha256: string | null;
  metadata: Record<string, unknown> | null;
}

export interface Dlv3AttemptSummary {
  attemptId: string;
  taskId: string;
  phase: Dlv3AttemptPhase;
  attemptStartedAt: string;
  lastOccurredAt: string;
  status: Dlv3AttemptStatus;
  protocolHash: string | null;
  dataLevel: Dlv3DataLevel | null;
  errorCode: Dlv3ErrorCode | null;
  exitCode: number | null;
  summary: string | null;
  artifacts: string[];
  warnings: string[];
  eventCount: number;
  events: Dlv3AttemptEvent[];
}

// ---- Constants ---------------------------------------------------------

const SCHEMA_VERSION = 'dividend_low_vol_stock_v3.attempt_event.v1' as const;

// The EXACT taskId prefix of the 6 pre-final-rework P0 test events
// in `backend/data/gpt-audit/dividend-low-vol-stock-v3/attempts.jsonl`.
// New writes MUST use the closed-set EVENT_KEYS schema; legacy
// tolerance is granted ONLY for rows with this exact taskId prefix
// (which uses the older `runId`/`startedAt`/`endedAt` keys instead of
// `eventId`/`occurredAt`/`attemptStartedAt`). Adding new prefixes here
// is a schema change and requires explicit review.
const LEGACY_ACCEPTED_TASKID = 'DLV3-VERIFY';

const EVENT_KEYS = [
  'schemaVersion',
  'eventId',
  'eventType',
  'attemptId',
  'taskId',
  'phase',
  'occurredAt',
  'attemptStartedAt',
  'status',
  'protocolHash',
  'dataLevel',
  'errorCode',
  'command',
  'exitCode',
  'summary',
  'artifacts',
  'warnings',
  'inputSha256',
  'metadata',
] as const;

// Pre-final-rework P0 test records used these legacy fields. The strict
// closed-set EVENT_KEYS above is used for NEW writes. Read paths accept
// these legacy keys ONLY for the 6 specific pre-final-rework P0 rows
// identified by taskId='DLV3-VERIFY' and the presence of the `runId`
// key. Any other legacy-looking row MUST be rejected. See
// P1_LEDGER_INCIDENT.md for the rationale.
//
// LEGACY_ACCEPTED_TASKID is the EXACT taskId prefix of the 6 legacy
// rows. Adding new prefixes here is a SCHEMA CHANGE and must be
// approved by P7 promotion; do not generalize.

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
// Two accepted task-id families:
//   - original P0-P6 plan tasks: DLV3-001 .. DLV3-708
//   - data workstream subtasks:   DLV3-DATA-001 .. DLV3-DATA-305
// Both are closed sets; no other shape is accepted.
const TASK_ID_RE = /^(?:DLV3-\d{3}|DLV3-DATA-\d{3})$/;
const ERROR_CODE_PATTERN = /^DLV3_[A-Z_]+$/;

const ALLOWED_PHASES: Dlv3AttemptPhase[] = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
const ALLOWED_STATUSES: Dlv3AttemptStatus[] = [
  'started',
  'in_progress',
  'succeeded',
  'failed',
  'blocked',
  'timeout',
];
const ALLOWED_EVENT_TYPES: Dlv3EventType[] = [
  'attempt_started',
  'attempt_progress',
  'attempt_succeeded',
  'attempt_failed',
  'attempt_blocked',
  'attempt_timeout',
];
const ALLOWED_DATA_LEVELS: Dlv3DataLevel[] = ['L0', 'L1', 'L2'];
const ALLOWED_ERROR_CODES: Dlv3ErrorCode[] = [
  'DLV3_DATA_BLOCKED',
  'DLV3_PIT_VIOLATION',
  'DLV3_LEDGER_MISMATCH',
  'DLV3_UNSUPPORTED_ACTION',
  'DLV3_PROVIDER_RATE_LIMIT',
  'DLV3_ARTIFACT_INVALID',
  'DLV3_PROMOTION_BLOCKED',
];

const LIFECYCLE: Record<Dlv3AttemptStatus, Dlv3AttemptStatus[]> = {
  started: ['in_progress', 'succeeded', 'failed', 'blocked', 'timeout'],
  in_progress: ['succeeded', 'failed', 'blocked', 'timeout'],
  succeeded: [],
  failed: [],
  blocked: [],
  timeout: [],
};

const EVENT_TYPE_STATUS: Record<Dlv3EventType, Dlv3AttemptStatus> = {
  attempt_started: 'started',
  attempt_progress: 'in_progress',
  attempt_succeeded: 'succeeded',
  attempt_failed: 'failed',
  attempt_blocked: 'blocked',
  attempt_timeout: 'timeout',
};

// ---- Path resolution ---------------------------------------------------

const DEFAULT_LEDGER_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'data',
  'gpt-audit',
  'dividend-low-vol-stock-v3',
  'attempts.jsonl',
);

let activeLedgerPath: string = DEFAULT_LEDGER_PATH;

export function getLedgerPath(): string {
  return activeLedgerPath;
}

export function setLedgerPath(p: string): void {
  activeLedgerPath = p;
}

export function resetLedgerPath(): void {
  activeLedgerPath = DEFAULT_LEDGER_PATH;
}

// ---- Validation ------------------------------------------------------

export class SchemaError extends Error {
  public readonly hint: string | undefined;
  constructor(msg: string, hint?: string) {
    super(hint ? `${msg} (${hint})` : msg);
    this.name = 'SchemaError';
    this.hint = hint;
  }
}

function isIso8601(s: string): boolean {
  if (typeof s !== 'string') return false;
  const re =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (!re.test(s)) return false;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return false;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return false;
  const [, y, mo, d] = m;
  if (
    Number(y) !== new Date(t).getUTCFullYear() ||
    Number(mo) !== new Date(t).getUTCMonth() + 1 ||
    Number(d) !== new Date(t).getUTCDate()
  ) {
    return false;
  }
  return true;
}

function validateEvent(e: unknown, lineHint?: string): asserts e is Dlv3AttemptEvent {
  if (!e || typeof e !== 'object' || Array.isArray(e)) {
    throw new SchemaError('attempt event must be a non-array object', lineHint);
  }
  const o = e as Record<string, unknown>;

  // Legacy detection: pre-final-rework P0 rows have `runId` instead of
  // `eventId`. They are immutable audit history and must NOT block new
  // progress/close events. We accept them ONLY when the row's taskId
  // matches the EXACT LEGACY_ACCEPTED_TASKID prefix that identifies
  // the 6 pre-final-rework P0 test rows. Any other row carrying
  // `runId` MUST be rejected (it would mean legacy schema has leaked
  // into new writes, which the protocol forbids).
  if ('runId' in o) {
    const legacyTaskId = typeof o['taskId'] === 'string' ? o['taskId'] : null;
    if (legacyTaskId !== LEGACY_ACCEPTED_TASKID) {
      throw new SchemaError(
        `legacy row taskId='${String(legacyTaskId)}' not in accept list (only '${LEGACY_ACCEPTED_TASKID}')`,
        lineHint,
      );
    }
    return;  // Accept only this specific legacy prefix.
  }

  // Strict new-event checks: closed-set keys and all required fields present.
  for (const k of Object.keys(o)) {
    if (!(EVENT_KEYS as readonly string[]).includes(k)) {
      throw new SchemaError(`unknown event key '${k}'`, lineHint);
    }
  }
  for (const k of EVENT_KEYS) {
    if (!(k in o)) throw new SchemaError(`missing required event key '${k}'`, lineHint);
  }

  if (o.schemaVersion !== SCHEMA_VERSION) {
    throw new SchemaError(
      `schemaVersion must be ${SCHEMA_VERSION}, got ${String(o.schemaVersion)}`,
      lineHint,
    );
  }
  if (typeof o.eventId !== 'string' || !UUID_V4_RE.test(o.eventId)) {
    throw new SchemaError(`eventId must be RFC4122 UUIDv4, got ${String(o.eventId)}`, lineHint);
  }
  if (typeof o.attemptId !== 'string' || !UUID_V4_RE.test(o.attemptId)) {
    throw new SchemaError(`attemptId must be RFC4122 UUIDv4, got ${String(o.attemptId)}`, lineHint);
  }
  if (typeof o.taskId !== 'string' || !TASK_ID_RE.test(o.taskId)) {
    throw new SchemaError(`taskId must match ${TASK_ID_RE.source}, got ${String(o.taskId)}`, lineHint);
  }
  if (!ALLOWED_PHASES.includes(o.phase as Dlv3AttemptPhase)) {
    throw new SchemaError(`phase invalid: ${String(o.phase)}`, lineHint);
  }
  if (!ALLOWED_EVENT_TYPES.includes(o.eventType as Dlv3EventType)) {
    throw new SchemaError(`eventType invalid: ${String(o.eventType)}`, lineHint);
  }
  if (!ALLOWED_STATUSES.includes(o.status as Dlv3AttemptStatus)) {
    throw new SchemaError(`status invalid: ${String(o.status)}`, lineHint);
  }
  if (!isIso8601(o.occurredAt as string)) {
    throw new SchemaError(`occurredAt must be ISO-8601, got ${String(o.occurredAt)}`, lineHint);
  }
  if (!isIso8601(o.attemptStartedAt as string)) {
    throw new SchemaError(`attemptStartedAt must be ISO-8601, got ${String(o.attemptStartedAt)}`, lineHint);
  }
  if (
    o.protocolHash !== null &&
    (typeof o.protocolHash !== 'string' || !SHA256_HEX_RE.test(o.protocolHash))
  ) {
    throw new SchemaError(`protocolHash must be sha256 hex or null, got ${String(o.protocolHash)}`, lineHint);
  }
  if (o.dataLevel !== null && !ALLOWED_DATA_LEVELS.includes(o.dataLevel as Dlv3DataLevel)) {
    throw new SchemaError(`dataLevel invalid: ${String(o.dataLevel)}`, lineHint);
  }
  if (o.errorCode !== null) {
    if (typeof o.errorCode !== 'string' || !ERROR_CODE_PATTERN.test(o.errorCode)) {
      throw new SchemaError(
        `errorCode must match ${ERROR_CODE_PATTERN.source} or null, got ${String(o.errorCode)}`,
        lineHint,
      );
    }
    if (!ALLOWED_ERROR_CODES.includes(o.errorCode as Dlv3ErrorCode)) {
      throw new SchemaError(
        `errorCode not in frozen protocol set: ${String(o.errorCode)}`,
        lineHint,
      );
    }
  }
  if (
    o.exitCode !== null &&
    (typeof o.exitCode !== 'number' ||
      !Number.isInteger(o.exitCode) ||
      o.exitCode < -1 ||
      o.exitCode > 255)
  ) {
    throw new SchemaError(`exitCode out of range: ${String(o.exitCode)}`, lineHint);
  }
  if (o.summary !== null && typeof o.summary !== 'string') {
    throw new SchemaError('summary must be string|null', lineHint);
  }
  if (o.command !== null && typeof o.command !== 'string') {
    throw new SchemaError('command must be string|null', lineHint);
  }
  if (o.artifacts !== null) {
    if (!Array.isArray(o.artifacts)) {
      throw new SchemaError('artifacts must be string[]|null', lineHint);
    }
    for (const a of o.artifacts) {
      if (typeof a !== 'string') throw new SchemaError('artifacts entries must be strings', lineHint);
    }
  }
  if (o.warnings !== null) {
    if (!Array.isArray(o.warnings)) {
      throw new SchemaError('warnings must be string[]|null', lineHint);
    }
    for (const w of o.warnings) {
      if (typeof w !== 'string') throw new SchemaError('warnings entries must be strings', lineHint);
    }
  }
  if (o.inputSha256 !== null) {
    if (typeof o.inputSha256 !== 'string' || !SHA256_HEX_RE.test(o.inputSha256)) {
      throw new SchemaError(`inputSha256 must be sha256 hex or null, got ${String(o.inputSha256)}`, lineHint);
    }
  }
  if (o.metadata !== null && (typeof o.metadata !== 'object' || Array.isArray(o.metadata))) {
    throw new SchemaError('metadata must be object|null', lineHint);
  }
  const expectedStatus = EVENT_TYPE_STATUS[o.eventType as Dlv3EventType];
  if (expectedStatus !== o.status) {
    throw new SchemaError(
      `eventType ${o.eventType} requires status ${expectedStatus}, got ${o.status}`,
      lineHint,
    );
  }
}

// ---- I/O helpers -----------------------------------------------------

function ensureParent(file: string): void {
  const parent = dirname(file);
  if (!existsSync(parent)) {
    mkdirSync(parent, { recursive: true });
  }
}

function newUuidV4(): string {
  return randomUUID();
}

function nowIso(): string {
  return new Date().toISOString();
}

function appendValidatedEvent(event: Dlv3AttemptEvent, path: string = activeLedgerPath): void {
  validateEvent(event);
  ensureParent(path);
  appendFileSync(path, JSON.stringify(event) + '\n', { encoding: 'utf8' });
}

interface AttemptHead {
  taskId: string;
  phase: Dlv3AttemptPhase;
  attemptStartedAt: string;
  lastStatus: Dlv3AttemptStatus;
}

function readAttemptHead(
  attemptId: string,
  path: string = activeLedgerPath,
): AttemptHead {
  if (!existsSync(path)) {
    throw new SchemaError(`attempt ${attemptId} has no events (ledger empty)`);
  }
  const raw = readFileSync(path, 'utf8');
  if (!raw.trim()) {
    throw new SchemaError(`attempt ${attemptId} has no events (ledger empty)`);
  }
  const lines = raw.split('\n');
  let head: { taskId: string; phase: Dlv3AttemptPhase; attemptStartedAt: string } | null = null;
  let lastStatus: Dlv3AttemptStatus | null = null;
  let prev: Dlv3AttemptStatus | null = null;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (e) {
      throw new SchemaError(`JSON parse error: ${(e as Error).message}`, `line ${i + 1}`);
    }
    validateEvent(parsed, `line ${i + 1}`);
    const ev = parsed as Dlv3AttemptEvent;
    if (ev.attemptId !== attemptId) continue;
    if (head === null) {
      head = {
        taskId: ev.taskId,
        phase: ev.phase,
        attemptStartedAt: ev.attemptStartedAt,
      };
    }
    if (prev !== null) {
      const allowed: Dlv3AttemptStatus[] = LIFECYCLE[prev] as Dlv3AttemptStatus[];
      if (!allowed.includes(ev.status)) {
        throw new SchemaError(
          `invalid lifecycle ${prev} -> ${ev.status} for attempt ${attemptId} at ${ev.occurredAt}`,
        );
      }
    }
    prev = ev.status;
    lastStatus = ev.status;
  }
  if (head === null || lastStatus === null) {
    throw new SchemaError(`attempt ${attemptId} not found in ledger`);
  }
  return { ...head, lastStatus };
}

// ---- Public API ------------------------------------------------------

export interface OpenAttemptResult {
  attemptId: string;
  attemptStartedAt: string;
}

export function openAttempt(input: {
  taskId: string;
  phase: Dlv3AttemptPhase;
  protocolHash?: string | null;
  dataLevel?: Dlv3DataLevel | null;
  command?: string | null;
  summary?: string | null;
  metadata?: Record<string, unknown> | null;
}): OpenAttemptResult {
  if (!TASK_ID_RE.test(input.taskId)) {
    throw new SchemaError(`taskId must match ${TASK_ID_RE.source}, got ${input.taskId}`);
  }
  if (!ALLOWED_PHASES.includes(input.phase)) {
    throw new SchemaError(`phase invalid: ${input.phase}`);
  }
  if (
    input.protocolHash !== undefined &&
    input.protocolHash !== null &&
    !SHA256_HEX_RE.test(input.protocolHash)
  ) {
    throw new SchemaError(`protocolHash must be sha256 hex or null, got ${input.protocolHash}`);
  }
  const attemptId = newUuidV4();
  const startedAt = nowIso();
  const event: Dlv3AttemptEvent = {
    schemaVersion: SCHEMA_VERSION,
    eventId: newUuidV4(),
    eventType: 'attempt_started',
    attemptId,
    taskId: input.taskId,
    phase: input.phase,
    occurredAt: startedAt,
    attemptStartedAt: startedAt,
    status: 'started',
    protocolHash: input.protocolHash ?? null,
    dataLevel: input.dataLevel ?? null,
    errorCode: null,
    command: input.command ?? null,
    exitCode: null,
    summary: input.summary ?? null,
    artifacts: null,
    warnings: null,
    inputSha256: null,
    metadata: input.metadata ?? null,
  };
  appendValidatedEvent(event);
  return { attemptId, attemptStartedAt: startedAt };
}

export function progressAttempt(input: {
  attemptId: string;
  summary?: string | null;
  metadata?: Record<string, unknown> | null;
}): void {
  const head = readAttemptHead(input.attemptId);
  if (head.lastStatus !== 'started') {
    throw new SchemaError(
      `cannot progress attempt ${input.attemptId}: current status ${head.lastStatus} (only 'started' can transition to in_progress)`,
    );
  }
  // Lifecycle invariant (server-side): started -> in_progress.
  const allowed: Dlv3AttemptStatus[] = LIFECYCLE[head.lastStatus];
  if (!allowed.includes('in_progress')) {
    throw new SchemaError(`invalid lifecycle transition ${head.lastStatus} -> in_progress`);
  }
  const event: Dlv3AttemptEvent = {
    schemaVersion: SCHEMA_VERSION,
    eventId: newUuidV4(),
    eventType: 'attempt_progress',
    attemptId: input.attemptId,
    taskId: head.taskId,
    phase: head.phase,
    occurredAt: nowIso(),
    attemptStartedAt: head.attemptStartedAt,
    status: 'in_progress',
    protocolHash: null,
    dataLevel: null,
    errorCode: null,
    command: null,
    exitCode: null,
    summary: input.summary ?? null,
    artifacts: null,
    warnings: null,
    inputSha256: null,
    metadata: input.metadata ?? null,
  };
  appendValidatedEvent(event);
}

export function closeAttempt(input: {
  attemptId: string;
  finalStatus: Exclude<Dlv3AttemptStatus, 'started' | 'in_progress'>;
  protocolHash?: string | null;
  dataLevel?: Dlv3DataLevel | null;
  errorCode?: Dlv3ErrorCode | null;
  command?: string | null;
  exitCode?: number | null;
  summary?: string | null;
  artifacts?: string[] | null;
  warnings?: string[] | null;
  inputSha256?: string | null;
  metadata?: Record<string, unknown> | null;
}): void {
  const head = readAttemptHead(input.attemptId);
  const allowed: Dlv3AttemptStatus[] = LIFECYCLE[head.lastStatus];
  if (!allowed.includes(input.finalStatus)) {
    throw new SchemaError(
      `invalid lifecycle ${head.lastStatus} -> ${input.finalStatus} for attempt ${input.attemptId}`,
    );
  }
  const eventType: Dlv3EventType =
    input.finalStatus === 'succeeded'
      ? 'attempt_succeeded'
      : input.finalStatus === 'failed'
        ? 'attempt_failed'
        : input.finalStatus === 'blocked'
          ? 'attempt_blocked'
          : 'attempt_timeout';
  const event: Dlv3AttemptEvent = {
    schemaVersion: SCHEMA_VERSION,
    eventId: newUuidV4(),
    eventType,
    attemptId: input.attemptId,
    taskId: head.taskId,
    phase: head.phase,
    occurredAt: nowIso(),
    attemptStartedAt: head.attemptStartedAt,
    status: input.finalStatus,
    protocolHash: input.protocolHash ?? null,
    dataLevel: input.dataLevel ?? null,
    errorCode: input.errorCode ?? null,
    command: input.command ?? null,
    exitCode: input.exitCode ?? null,
    summary: input.summary ?? null,
    artifacts: input.artifacts ?? null,
    warnings: input.warnings ?? null,
    inputSha256: input.inputSha256 ?? null,
    metadata: input.metadata ?? null,
  };
  appendValidatedEvent(event);
}

// ---- Read-side API ---------------------------------------------------

export function readAllEvents(path: string = activeLedgerPath): Dlv3AttemptEvent[] {
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, 'utf8');
  if (!raw.trim()) return [];
  const events: Dlv3AttemptEvent[] = [];
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) continue;
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (e) {
      throw new SchemaError(`JSON parse error: ${(e as Error).message}`, `line ${i + 1}`);
    }
    validateEvent(parsed, `line ${i + 1}`);
    events.push(parsed);
  }
  return events;
}

export function readAttemptsLatest(path: string = activeLedgerPath): Dlv3AttemptSummary[] {
  const events = readAllEvents(path);
  const byAttempt = new Map<string, Dlv3AttemptEvent[]>();
  const eventIds = new Set<string>();
  for (const e of events) {
    // Legacy rows carry `runId` instead of `eventId`; they are not
    // comparable on eventId. Skip the duplicate check for them; the
    // legacy branch in validateEvent already gates them.
    if (typeof e.eventId === 'string' && e.eventId.length > 0) {
      if (eventIds.has(e.eventId)) {
        throw new SchemaError(`duplicate eventId ${e.eventId} in ledger`);
      }
      eventIds.add(e.eventId);
    }
    const list = byAttempt.get(e.attemptId) ?? [];
    list.push(e);
    byAttempt.set(e.attemptId, list);
  }
  const summaries: Dlv3AttemptSummary[] = [];
  for (const [attemptId, list] of byAttempt) {
    list.sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : 0));
    let prev: Dlv3AttemptStatus | null = null;
    for (const e of list) {
      if (prev !== null) {
        const allowed: Dlv3AttemptStatus[] = LIFECYCLE[prev] as Dlv3AttemptStatus[];
        if (!allowed.includes(e.status)) {
          throw new SchemaError(
            `invalid lifecycle ${prev} -> ${e.status} for attempt ${attemptId} at ${e.occurredAt}`,
          );
        }
      }
      prev = e.status;
    }
    const head = list[0] as Dlv3AttemptEvent;
    const tail = list[list.length - 1] as Dlv3AttemptEvent;
    const artifactsSet = new Set<string>();
    const warningsSet = new Set<string>();
    for (const e of list) {
      if (e.artifacts) for (const a of e.artifacts) artifactsSet.add(a);
      if (e.warnings) for (const w of e.warnings) warningsSet.add(w);
    }
    summaries.push({
      attemptId,
      taskId: head.taskId,
      phase: head.phase,
      attemptStartedAt: head.attemptStartedAt,
      lastOccurredAt: tail.occurredAt,
      status: tail.status,
      protocolHash: tail.protocolHash ?? head.protocolHash,
      dataLevel: tail.dataLevel ?? head.dataLevel,
      errorCode: tail.errorCode,
      exitCode: tail.exitCode,
      summary: tail.summary,
      artifacts: Array.from(artifactsSet),
      warnings: Array.from(warningsSet),
      eventCount: list.length,
      events: list,
    });
  }
  summaries.sort((a, b) =>
    a.attemptStartedAt < b.attemptStartedAt ? 1 : a.attemptStartedAt > b.attemptStartedAt ? -1 : 0,
  );
  return summaries;
}

export function attemptsFileSize(path: string = activeLedgerPath): number {
  if (!existsSync(path)) return 0;
  return statSync(path).size;
}

export function ledgerExists(path: string = activeLedgerPath): boolean {
  return existsSync(path);
}

export { SCHEMA_VERSION as DLV3_EVENT_SCHEMA_VERSION };
export { ALLOWED_ERROR_CODES as DLV3_ERROR_CODES };
export const DLV3_LEDGER_MISMATCH = 'DLV3_LEDGER_MISMATCH' as const;