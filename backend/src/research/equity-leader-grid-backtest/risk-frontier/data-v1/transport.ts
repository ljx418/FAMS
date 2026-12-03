/**
 * PHASE31-DATA-ADAPTER — the offline fake transport.
 *
 * The transport NEVER opens a socket. It exchanges with an injected offline provider and it
 * accounts every wire exchange against a persistent budget. The durable reservation of one
 * exchange is appended and fsynced BEFORE the exchange happens, so an interrupted attempt
 * always leaves a reservation behind.
 *
 * The retry policy is the one of contract 121 §5: only a timeout, a reset and a transient
 * failure are retried, at most twice, with an injected clock and the fixed backoff. A
 * schema, an argument or a page semantic error is never retried. Every retry is a wire
 * exchange of its own: it carries its own durable reservation and it is charged against the
 * budget again.
 *
 * The response of every attempt is an append-only entity: the file of an attempt is never
 * rewritten, the first success of a logical unit stays the published reference and a
 * conflicting second success is preserved as its own file and refused.
 */

import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  fstatSync,
  mkdirSync,
  openSync,
  writeSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  PHASE31_EXCHANGE_TIMEOUT_MS,
  PHASE31_MAX_RETRIES,
  PHASE31_RETRY_BACKOFF_MS,
  PHASE31_WIRE_BUDGET,
  PHASE31_SDK_PACKAGE_VERSION,
  PHASE31_SDK_MODULE_VERSION,
  PHASE31_SOURCE_KIND,
  Phase31ContractError,
  phase31CanonicalBytes,
  phase31CanonicalDigest,
  phase31ResponseContentSha256,
  phase31ValidateEnvelope,
  phase31ValidateRequest,
} from './contracts.js';
import { Phase31DiskBudget } from './budget.js';
import { phase31AppendLedger, phase31ReadLedger } from './ledger.js';
import { phase31PhysicalFileSha256, phase31ReadBoundedText, phase31BoundedLines } from './io.js';
import { fsyncDirectory } from '../publication/fs-guard.js';

/** The outcome classes of one exchange. */
export type Phase31ExchangeOutcome =
  | 'SUCCESS'
  | 'VERIFIED_EMPTY'
  | 'TIMEOUT'
  | 'RESET'
  | 'TRANSIENT'
  | 'PERMANENT'
  | 'SEMANTIC';

/** The injectable clock of the transport. */
export interface Phase31Clock {
  /** the current time in milliseconds */
  readonly now: () => number;
  /** the sleep of the injected clock; it never sleeps in real time */
  readonly sleep: (milliseconds: number) => void;
}

/** The fixed clock of the deterministic tests. */
export function phase31FixedClock(start = 0): Phase31Clock {
  let current = start;
  return {
    now: () => current,
    sleep: (milliseconds: number) => {
      current += milliseconds;
    },
  };
}

/** One page of one exchange, as the provider returns it. */
export interface Phase31ProviderPage {
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly outcome: Phase31ExchangeOutcome;
  readonly errorCode: string;
  readonly errorMessage: string;
  /** whether the provider signalled that more pages follow */
  readonly morePages: boolean;
  /** the completion time of this response, when the provider carries one */
  readonly observationTime?: string;
  /** the duration of the exchange, for the injected timeout */
  readonly durationMs?: number;
}

/** The offline provider of the stage. */
export interface Phase31Provider {
  /** Optional offline handshake callbacks; every attempted callback is independently paid. */
  readonly login?: () => Pick<Phase31ProviderPage, 'outcome' | 'errorCode' | 'errorMessage' | 'durationMs' | 'observationTime'>;
  readonly relogin?: () => Pick<Phase31ProviderPage, 'outcome' | 'errorCode' | 'errorMessage' | 'durationMs' | 'observationTime'>;
  readonly logout?: () => Pick<Phase31ProviderPage, 'outcome' | 'errorCode' | 'errorMessage' | 'durationMs' | 'observationTime'>;
  /** the page of one logical unit; the page number starts at one */
  readonly page: (
    logicalId: string,
    method: string,
    args: Readonly<Record<string, unknown>>,
    pageNumber: number,
  ) => Phase31ProviderPage;
}

/** The persistent budget of one attempt. */
export interface Phase31Budget {
  readonly limit: number;
  readonly spent: number;
}

/** Read the persistent budget of one attempt. */
export function phase31ReadBudget(path: string, limit: number): Phase31Budget {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > PHASE31_WIRE_BUDGET) throw new Phase31ContractError('wire-budget-ledger', 'invalid wire limit');
  if (!existsSync(path)) return { limit, spent: 0 };
  let spent = 0;
  for (const { line } of phase31BoundedLines(path)) {
    if (!/^[0-9a-f]{64}$/u.test(line)) throw new Phase31ContractError('wire-budget-ledger', 'invalid wire debit record');
    spent += 1;
    if (spent > limit) throw new Phase31ContractError('wire-budget-ledger', 'wire counter exceeds its declared limit');
  }
  return { limit, spent };
}

/**
 * Append one budget debit and fsync it.
 *
 * The debit is durable before the exchange happens: an interrupted attempt never leaves an
 * exchange that was not charged.
 */
function phase31DebitBudget(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const created = !existsSync(path);
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Phase31ContractError('wire-budget-ledger', 'wire counter is not a regular single-link file');
    const bytes = Buffer.from(`${phase31CanonicalDigest({ spentAt: process.pid })}\n`, 'utf8');
    let offset = 0;
    while (offset < bytes.length) { const written = writeSync(fd, bytes, offset, bytes.length - offset, null); if (written <= 0) throw new Error('short wire debit write'); offset += written; }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (created) fsyncDirectory(dirname(path));
}

/** The envelope of one logical unit. */
export interface Phase31Envelope {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly packageVersion: string;
  readonly moduleVersion: string;
  readonly attemptId: string;
  readonly observationTime: string;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly pages: readonly {
    readonly pageNumber: number;
    readonly rowCount: number;
    readonly wireReservationId: string;
    readonly complete: boolean;
    readonly errorCode: string;
  }[];
  readonly status: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly sourceKind: string;
}

/** The result of one logical request. */
export interface Phase31RequestOutcome {
  readonly envelope: Phase31Envelope | null;
  /** the physical digest of the sealed envelope file */
  readonly envelopeSha256: string | null;
  /** the relative path of the sealed envelope file */
  readonly envelopePath: string | null;
  /** the digest of the FACT: it excludes the attempt, the time and the reservation */
  readonly responseContentSha256: string | null;
  readonly exchanges: number;
  readonly status: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly complete: boolean;
  /** 'EXECUTED' when the fact was fetched, 'REUSED' when a prior success carried it */
  readonly resolution: 'EXECUTED' | 'REUSED' | 'CONFLICTING_SUCCESS';
  readonly failures: readonly string[];
}

/** The parameters of one logical request. */
export interface Phase31RequestParameters {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly attemptId: string;
  readonly attemptNo: number;
  /** the fallback completion time, when the provider carries none */
  readonly observationTime: string;
  readonly packageVersion: string;
  readonly moduleVersion: string;
  readonly sourceKind: string;
  readonly provider: Phase31Provider;
  readonly clock: Phase31Clock;
  readonly ledgerPath: string;
  readonly budgetPath: string;
  readonly envelopeRoot: string;
  readonly budgetLimit: number;
  /** the job wide disk accountant; the envelope write is charged against it */
  readonly diskBudget?: Phase31DiskBudget;
  /**
   * 'resume' reuses the fact of a prior successful attempt when the content hash is
   * identical and it refuses a conflict when the content hash differs.
   */
  readonly mode?: 'execute' | 'resume';
}

/**
 * The file name of the response of one attempt of one logical unit.
 *
 * The name carries the attempt, so the response of every attempt is its own append-only
 * entity and the first success of a logical unit is never replaced.
 */
export function phase31EnvelopeFileName(logicalId: string, attemptNo: number): string {
  return `${logicalId}.a${String(attemptNo).padStart(3, '0')}.json`;
}

/**
 * The logical identity that a response file carries.
 *
 * The file name of a response is the logical identity and the attempt number: the reader
 * recovers the identity from the name and it verifies it against the content of the file.
 */
export function phase31LogicalIdOfFileName(fileName: string): string {
  return fileName.replace(/\.a\d{3,}\.json$/u, '');
}

/**
 * The prior successful content hash of one request hash.
 *
 * The lookup reads the append-only ledger, so a resume can only ever reuse a fact that was
 * really sealed before.
 */
export function phase31PriorContentSha256(
  ledgerPath: string,
  requestHash: string,
  envelopeRoot: string,
): string | null {
  if (!existsSync(ledgerPath)) return null;
  const state = phase31ReadLedger(ledgerPath);
  for (const record of state.records) {
    if (record.type !== 'COMPLETION') continue;
    if (record.requestHash !== requestHash) continue;
    if (record.responseContentSha256 === null || record.envelopeSha256 === null || record.envelopePath === null ||
        record.logicalId !== requestHash || record.envelopePath !== phase31EnvelopeFileName(record.logicalId, record.attemptNo)) {
      throw new Phase31ContractError('resume-evidence', 'the prior completion has incomplete or mismatched response identity');
    }
    const path = resolve(envelopeRoot, record.envelopePath);
    if (!existsSync(path)) throw new Phase31ContractError('resume-evidence', 'the original successful response is missing');
    const text = phase31ReadBoundedText(path, 32 * 1024 * 1024);
    const raw: unknown = JSON.parse(text);
    const errors = phase31ValidateEnvelope(raw);
    if (errors.length > 0) throw new Phase31ContractError('resume-evidence', errors.join('; '));
    const envelope = raw as Phase31Envelope;
    const actualHash = createHash('sha256').update(text, 'utf8').digest('hex');
    if ((envelope.status !== 'SUCCESS' && envelope.status !== 'VERIFIED_EMPTY') ||
        envelope.logicalId !== requestHash || actualHash !== record.envelopeSha256 ||
        phase31ResponseContentSha256(envelope) !== record.responseContentSha256 ||
        phase31CanonicalBytes(envelope).toString('utf8') !== text) {
      throw new Phase31ContractError('resume-evidence', 'the prior success is not backed by the original response bytes');
    }
    return record.responseContentSha256;
  }
  return null;
}

/**
 * Perform one logical request over the offline fake transport.
 *
 * Every wire exchange is charged against the persistent budget AFTER its durable
 * reservation was written, and a retry is a wire exchange of its own. The response of the
 * attempt is sealed before it is parsed, and its physical hash is recorded in the ledger.
 */
export async function phase31Request(
  parameters: Phase31RequestParameters,
): Promise<Phase31RequestOutcome> {
  const failures: string[] = [];
  const requestHash = phase31CanonicalDigest({
    method: parameters.method,
    args: parameters.args,
  });
  const invalid = [...phase31ValidateRequest(parameters.method, parameters.args)];
  if (parameters.logicalId !== requestHash) invalid.push('logicalId differs from the frozen request');
  if (parameters.packageVersion !== PHASE31_SDK_PACKAGE_VERSION ||
      parameters.moduleVersion !== PHASE31_SDK_MODULE_VERSION ||
      parameters.sourceKind !== PHASE31_SOURCE_KIND) invalid.push('provider version or source kind differs');
  if (!Number.isSafeInteger(parameters.attemptNo) || parameters.attemptNo < 1) invalid.push('invalid attempt number');
  if (typeof parameters.attemptId !== 'string' || parameters.attemptId.length === 0 || !Number.isFinite(Date.parse(parameters.observationTime))) invalid.push('invalid attempt identity or observation time');
  if (!Number.isSafeInteger(parameters.budgetLimit) || parameters.budgetLimit < 0 ||
      parameters.budgetLimit > PHASE31_WIRE_BUDGET) invalid.push('invalid wire budget');
  if (invalid.length > 0) throw new Phase31ContractError('request', invalid.join('; '));
  // A retry/resume is a new attempt identity. Reusing an already sealed identity must
  // never issue a fresh exchange and then silently lose or overwrite its response.
  if (existsSync(resolve(parameters.envelopeRoot, phase31EnvelopeFileName(parameters.logicalId, parameters.attemptNo)))) {
    throw new Phase31ContractError('attempt-already-sealed', 'use a new attempt number to resume this logical request');
  }
  const pages: {
    readonly pageNumber: number;
    readonly rowCount: number;
    readonly wireReservationId: string;
    readonly complete: boolean;
    readonly errorCode: string;
  }[] = [];
  const rows: (readonly string[])[] = [];
  let fields: readonly string[] = [];
  let status = 'SUCCESS';
  let errorCode = '0';
  let errorMessage = '';
  let complete = false;
  let exchanges = 0;
  let pageNumber = 1;
  let budgetExhausted = false;
  let observationTime = parameters.observationTime;
  // The budget before the FIRST exchange of this request: the completion carries it, so the
  // counters of the ledger never fall back.
  let budgetAtStart: number | null = null;

  const reserveWire = (kind: string, page: number, retry: number): string | null => {
    let budget = phase31ReadBudget(parameters.budgetPath, parameters.budgetLimit);
    const history = phase31ReadLedger(parameters.ledgerPath);
    let charged = 0;
    for (const record of history.records) {
      if (record.type === 'RESERVATION') {
        if (record.budgetBefore !== charged || record.budgetAfter !== charged + 1) throw new Phase31ContractError('wire-budget-ledger', 'reservation accounting is not contiguous');
        charged += 1;
      } else if (record.budgetAfter !== charged) throw new Phase31ContractError('wire-budget-ledger', 'terminal accounting differs from reservations');
    }
    if (charged > parameters.budgetLimit) throw new Phase31ContractError('wire-budget-ledger', 'reservations exceed the configured wire limit');
    if (budget.spent > charged) throw new Phase31ContractError('wire-budget-ledger', 'a wire debit has no preceding durable reservation');
    // A crash after reservation and before debit cannot refund a paid exchange.
    while (budget.spent < charged) { phase31DebitBudget(parameters.budgetPath); budget = phase31ReadBudget(parameters.budgetPath, parameters.budgetLimit); }
    if (budget.spent >= budget.limit) {
      failures.push('the wire exchange budget is exhausted'); status = pages.length > 0 ? 'INCOMPLETE' : 'FAILED';
      errorCode = 'BUDGET_EXHAUSTED'; errorMessage = 'the wire exchange budget is exhausted'; complete = false; budgetExhausted = true; return null;
    }
    if (budgetAtStart === null) budgetAtStart = budget.spent;
    const id = kind === 'page' ? phase31ReservationId(parameters.logicalId, page, budget.spent, retry)
      : phase31CanonicalDigest({ logicalId: parameters.logicalId, wireKind: kind, spent: budget.spent, attemptNo: parameters.attemptNo }).slice(0, 32);
    phase31AppendLedger(parameters.ledgerPath, { type: 'RESERVATION', logicalId: parameters.logicalId, attemptNo: parameters.attemptNo, requestHash,
      wireReservationId: id, envelopeSha256: null, envelopePath: null, responseContentSha256: null,
      budgetBefore: budget.spent, budgetAfter: budget.spent + 1, detail: kind === 'page' ? `wire:page:${page}:${retry}` : `wire:${kind}` });
    phase31DebitBudget(parameters.budgetPath); exchanges += 1; return id;
  };
  const handshake = (kind: 'login' | 'relogin' | 'logout'): boolean => {
    const callback = parameters.provider[kind];
    if (callback === undefined) return true;
    if (reserveWire(kind, 0, 0) === null) return false;
    const start = parameters.clock.now();
    const result = callback();
    if (result.durationMs !== undefined) {
      if (!Number.isFinite(result.durationMs) || result.durationMs < 0) throw new Phase31ContractError('page-schema', 'invalid handshake duration');
      parameters.clock.sleep(result.durationMs);
    }
    observationTime = result.observationTime ?? observationTime;
    if (parameters.clock.now() - start > PHASE31_EXCHANGE_TIMEOUT_MS || result.outcome !== 'SUCCESS' || result.errorCode !== '0') {
      status = pages.length > 0 ? 'INCOMPLETE' : 'FAILED'; complete = false;
      errorCode = parameters.clock.now() - start > PHASE31_EXCHANGE_TIMEOUT_MS ? 'TIMEOUT' : result.errorCode;
      errorMessage = `${kind}: ${result.errorMessage || 'handshake unavailable'}`; return false;
    }
    return true;
  };
  const preserveFailedPage = (observed: Phase31ProviderPage, reservation: string, code: string) => {
    if (observed.rows.length === 0) return;
    if (new Set(observed.fields).size !== observed.fields.length || observed.fields.some((field) => typeof field !== 'string' || field === '') ||
        observed.rows.some((row) => row.length !== observed.fields.length || row.some((value) => typeof value !== 'string'))) throw new Phase31ContractError('page-schema', 'failed response rows are malformed');
    if (pages.length > 0 && (fields.length !== observed.fields.length || fields.some((field, index) => field !== observed.fields[index]))) throw new Phase31ContractError('page-fields', 'failed response changes field mapping');
    fields = observed.fields; for (const row of observed.rows) rows.push(row);
    pages.push({ pageNumber, rowCount: observed.rows.length, wireReservationId: reservation, complete: false, errorCode: code });
    observationTime = observed.observationTime ?? observationTime;
  };
  let relogged = false;
  try {
    const ready = handshake('login');
    while (ready) {
    let attempt = 0;
    let page: Phase31ProviderPage | null = null;
    let pageReservationId = '';
    let attemptFailed = false;
    while (attempt <= PHASE31_MAX_RETRIES) {
      // ---- the durable reservation of this exchange ------------------------------------------------
      const reservationId = reserveWire('page', pageNumber, attempt);
      if (reservationId === null) { attemptFailed = true; break; }

      // ---- the exchange ------------------------------------------------------------------------------
      const started = parameters.clock.now();
      const observed = parameters.provider.page(
        parameters.logicalId,
        parameters.method,
        parameters.args,
        pageNumber,
      );
      if (observed.durationMs !== undefined) {
        if (!Number.isFinite(observed.durationMs) || observed.durationMs < 0) throw new Phase31ContractError('page-schema', 'invalid page duration');
        parameters.clock.sleep(observed.durationMs);
      }
      const elapsed = parameters.clock.now() - started;
      // The exchange timeout of 40 seconds is a property of the transport and it is checked
      // with the INJECTED clock: no real sleep ever happens.
      if (elapsed > PHASE31_EXCHANGE_TIMEOUT_MS) {
        failures.push(
          `the exchange of the page ${String(pageNumber)} exceeded the timeout of ${String(PHASE31_EXCHANGE_TIMEOUT_MS)} milliseconds`,
        );
        errorCode = 'TIMEOUT';
        errorMessage = 'the exchange exceeded the frozen timeout';
        if (attempt >= PHASE31_MAX_RETRIES) {
          preserveFailedPage(observed, reservationId, 'TIMEOUT');
          status = pages.length > 0 ? 'INCOMPLETE' : 'FAILED';
          attemptFailed = true;
          break;
        }
        const backoff = PHASE31_RETRY_BACKOFF_MS[attempt] ?? PHASE31_RETRY_BACKOFF_MS[0] ?? 5;
        parameters.clock.sleep(backoff);
        attempt += 1;
        continue;
      }
      if (observed.outcome === 'SUCCESS' || observed.outcome === 'VERIFIED_EMPTY') {
        // A success label cannot conceal a malformed page. Refuse at this exchange,
        // before another page/retry can run or overwrite the first page's field mapping.
        if (observed.errorCode !== '0' || typeof observed.morePages !== 'boolean' ||
            !Array.isArray(observed.fields) || !Array.isArray(observed.rows) ||
            observed.fields.some((field) => typeof field !== 'string' || field.length === 0) ||
            new Set(observed.fields).size !== observed.fields.length ||
            observed.rows.some((row) => !Array.isArray(row) || row.length !== observed.fields.length || row.some((value) => typeof value !== 'string')) ||
            (observed.outcome === 'VERIFIED_EMPTY' && (observed.rows.length !== 0 || observed.morePages))) {
          throw new Phase31ContractError('page-schema', 'the successful provider page has inconsistent fields, rows, status or error');
        }
        if (parameters.method === 'query_history_k_data_plus' && observed.rows.length > 0 && observed.fields.join(',') !== parameters.args['fields']) {
          throw new Phase31ContractError('page-fields', 'history response fields differ from the requested fields');
        }
        if (pages.length > 0 && (observed.fields.length !== fields.length ||
            observed.fields.some((field, index) => field !== fields[index]))) {
          throw new Phase31ContractError('page-fields', 'field names and order changed between pages');
        }
        errorCode = '0'; errorMessage = '';
        page = observed;
        pageReservationId = reservationId;
        observationTime = observed.observationTime ?? observationTime;
        break;
      }
      if (
        observed.outcome === 'TIMEOUT' ||
        observed.outcome === 'RESET' ||
        observed.outcome === 'TRANSIENT'
      ) {
        if (attempt >= PHASE31_MAX_RETRIES) {
          errorCode = observed.errorCode;
          errorMessage = observed.errorMessage;
          preserveFailedPage(observed, reservationId, observed.errorCode);
          status = pages.length > 0 ? 'INCOMPLETE' : 'FAILED';
          attemptFailed = true;
          break;
        }
        if (observed.outcome === 'RESET' && parameters.provider.relogin !== undefined && !relogged) {
          relogged = true;
          if (!handshake('relogin')) { attemptFailed = true; break; }
        }
        const backoff = PHASE31_RETRY_BACKOFF_MS[attempt] ?? PHASE31_RETRY_BACKOFF_MS[0] ?? 5;
        parameters.clock.sleep(backoff);
        attempt += 1;
        continue;
      }
      // A provider failure is a SEALED FACT and not an error of the attempt: the response is
      // written with its status FAILED, the ledger carries the failure and the slot of the
      // logical unit stays in the denominator with the reason of the failure.
      errorCode = observed.errorCode;
      errorMessage = observed.errorMessage;
      preserveFailedPage(observed, reservationId, observed.errorCode);
      status = pages.length > 0 ? 'INCOMPLETE' : 'FAILED';
      attemptFailed = true;
      break;
    }
    if (budgetExhausted) break;
    if (attemptFailed) break;
    if (page === null || pageReservationId === '') break;
    fields = page.fields;
    for (const row of page.rows) {
      rows.push(row);
    }
    pages.push({
      pageNumber,
      rowCount: page.rows.length,
      wireReservationId: pageReservationId,
      complete: !page.morePages,
      errorCode: page.errorCode,
    });
    if (!page.morePages) {
      complete = true;
      break;
    }
    pageNumber += 1;
  }

  } finally {
    if (!budgetExhausted) handshake('logout');
  }

  // A page that was not received is never promoted to a complete page: an interrupted
  // request stays INCOMPLETE and it keeps the rows that were really received.
  if (!complete && pages.length > 0 && status === 'SUCCESS') {
    status = 'INCOMPLETE';
  }
  if (complete && rows.length === 0 && status === 'SUCCESS') {
    status = 'VERIFIED_EMPTY';
  }

  const envelope: Phase31Envelope = {
    logicalId: parameters.logicalId,
    method: parameters.method,
    args: { ...parameters.args },
    packageVersion: parameters.packageVersion,
    moduleVersion: parameters.moduleVersion,
    attemptId: parameters.attemptId,
    observationTime,
    fields,
    rows,
    pages: status === 'SUCCESS' || status === 'VERIFIED_EMPTY' ? pages : pages.map((page) => ({ ...page, complete: false })),
    status,
    errorCode,
    errorMessage,
    sourceKind: parameters.sourceKind,
  };
  const envelopeFailures = phase31ValidateEnvelope(envelope);
  if (envelopeFailures.length > 0) {
    failures.push(...envelopeFailures);
  }
  const bytes = phase31CanonicalBytes(envelope);
  const contentSha256 = phase31ResponseContentSha256(envelope);
  // The physical digest of the sealed file and the digest of the fact are two different
  // digests: the first covers the bytes of the file, the second covers the fact only.
  const envelopeSha256 = createHash('sha256').update(bytes).digest('hex');
  const fileName = phase31EnvelopeFileName(parameters.logicalId, parameters.attemptNo);
  const envelopePath = resolve(parameters.envelopeRoot, fileName);

  // ---- the sealed response ------------------------------------------------------------------------------
  // The response of the attempt is written once and it is never rewritten: a file that
  // already exists means that this attempt was sealed before.
  mkdirSync(dirname(envelopePath), { recursive: true });
  let written = false;
  if (existsSync(envelopePath)) {
    if (phase31PhysicalFileSha256(envelopePath, bytes.byteLength) !== envelopeSha256) {
      throw new Phase31ContractError('envelope-conflict', 'the existing attempt has different response bytes');
    }
  } else {
    parameters.diskBudget?.reserve(bytes.byteLength, `the envelope of ${parameters.logicalId}`);
    const fd = openSync(envelopePath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      let offset = 0;
      while (offset < bytes.byteLength) {
        const count = writeSync(fd, bytes, offset, bytes.byteLength - offset, offset);
        if (count <= 0) throw new Phase31ContractError('envelope-write', 'short response write');
        offset += count;
      }
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    fsyncDirectory(dirname(envelopePath));
    written = true;
  }

  // ---- the resume of an interrupted attempt ---------------------------------------------------------
  const resume = parameters.mode === 'resume';
  const priorContentSha256 = resume && (status === 'SUCCESS' || status === 'VERIFIED_EMPTY')
    ? phase31PriorContentSha256(parameters.ledgerPath, requestHash, parameters.envelopeRoot)
    : null;
  if (priorContentSha256 !== null) {
    if (priorContentSha256 === contentSha256) {
      // The same fact in a different attempt, with a different observation time and a
      // different reservation: the first success stays the published source.
      phase31AppendLedger(parameters.ledgerPath, {
        type: 'DUPLICATE',
        logicalId: parameters.logicalId,
        attemptNo: parameters.attemptNo,
        requestHash,
        wireReservationId:
          pages.length > 0
            ? (pages[pages.length - 1] as { wireReservationId: string }).wireReservationId
            : null,
        envelopeSha256,
        envelopePath: fileName,
        responseContentSha256: contentSha256,
        budgetBefore: phase31ReadBudget(parameters.budgetPath, parameters.budgetLimit).spent,
        budgetAfter: phase31ReadBudget(parameters.budgetPath, parameters.budgetLimit).spent,
        detail: 'the resume reused the sealed content hash of the prior success',
      });
      return {
        envelope,
        envelopeSha256,
        envelopePath: fileName,
        responseContentSha256: contentSha256,
        exchanges,
        status,
        errorCode,
        errorMessage,
        complete,
        resolution: 'REUSED',
        failures,
      };
    }
    phase31AppendLedger(parameters.ledgerPath, {
      type: 'CONFLICT',
      logicalId: parameters.logicalId,
      attemptNo: parameters.attemptNo,
      requestHash,
      wireReservationId:
        pages.length > 0
          ? (pages[pages.length - 1] as { wireReservationId: string }).wireReservationId
          : null,
      envelopeSha256,
      envelopePath: fileName,
      responseContentSha256: contentSha256,
      budgetBefore: phase31ReadBudget(parameters.budgetPath, parameters.budgetLimit).spent,
      budgetAfter: phase31ReadBudget(parameters.budgetPath, parameters.budgetLimit).spent,
      detail: 'the resume observed a different content hash for the same request',
    });
    failures.push('CONFLICTING_SUCCESS the same request produced a different content hash');
    return {
      envelope,
      envelopeSha256,
      envelopePath: fileName,
      responseContentSha256: contentSha256,
      exchanges,
      status,
      errorCode: 'CONFLICTING_SUCCESS',
      errorMessage: 'the same request produced a different content hash',
      complete,
      resolution: 'CONFLICTING_SUCCESS',
      failures,
    };
  }

  const spent = phase31ReadBudget(parameters.budgetPath, parameters.budgetLimit).spent;
  phase31AppendLedger(parameters.ledgerPath, {
    type: status === 'SUCCESS' || status === 'VERIFIED_EMPTY' ? 'COMPLETION' : 'FAILURE',
    logicalId: parameters.logicalId,
    attemptNo: parameters.attemptNo,
    requestHash,
    wireReservationId:
      pages.length > 0
        ? (pages[pages.length - 1] as { wireReservationId: string }).wireReservationId
        : null,
    envelopeSha256,
    envelopePath: fileName,
    responseContentSha256: contentSha256,
    budgetBefore: budgetAtStart ?? spent,
    budgetAfter: spent,
    detail: `the completion of the logical unit with ${String(rows.length)} rows${
      written ? '' : ' (the response of this attempt was already sealed)'
    }`,
  });
  return {
    envelope,
    envelopeSha256,
    envelopePath: fileName,
    responseContentSha256: contentSha256,
    exchanges,
    status,
    errorCode,
    errorMessage,
    complete,
    resolution: 'EXECUTED',
    failures,
  };
}

/** The identity of one wire reservation. */
export function phase31ReservationId(
  logicalId: string,
  pageNumber: number,
  spent: number,
  attempt = 0,
): string {
  return phase31CanonicalDigest({ logicalId, pageNumber, spent, attempt }).slice(0, 32);
}

/** The default wire exchange budget of one attempt. */
export const PHASE31_DEFAULT_BUDGET = PHASE31_WIRE_BUDGET;

/** The default exchange timeout in milliseconds. */
export const PHASE31_DEFAULT_TIMEOUT_MS = PHASE31_EXCHANGE_TIMEOUT_MS;

/**
 * Refuse a request that carries an unknown argument.
 *
 * The request arguments are a closed set per method: an unknown argument is a semantic
 * error and it is never retried.
 */
export function phase31AssertKnownArguments(
  method: string,
  args: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
): void {
  for (const key of Object.keys(args).sort()) {
    if (!allowed.includes(key)) {
      throw new Phase31ContractError(
        'request-args',
        `the request ${method} carries the unknown argument ${key}`,
      );
    }
  }
}
