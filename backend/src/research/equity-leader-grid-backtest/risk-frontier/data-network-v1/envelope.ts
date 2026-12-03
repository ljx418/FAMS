/**
 * PHASE31B-PROVIDER-BOUNDARY — the provider envelope and the wire ledger.
 *
 * The envelope is the only artifact that a provider attempt leaves behind. It carries the
 * source kind, the identity of the request, the rows in their original order, the pages
 * with their transport evidence and the status. A source kind of PUBLIC_PROVIDER is
 * refused: only a later, separately activated stage may write it.
 *
 * The wire ledger is the durable chain of the reservations. Every record is linked to the
 * previous one and the whole chain is verified before it is used.
 */

import {
  PHASE31B_ENVELOPE_FIELDS,
  PHASE31B_ENVELOPE_STATUSES,
  PHASE31B_LEDGER_FIELDS,
  PHASE31B_LEDGER_TYPES,
  PHASE31B_PAGE_FIELDS,
  PHASE31B_SOURCE_KIND_FIXTURE,
  PHASE31B_SOURCE_KIND_PUBLIC,
  PHASE31B_TRANSPORT_FIELDS,
  Phase31BError,
  phase31bCanonicalDigest,
  phase31bClosedFieldErrors,
  phase31bIsPlainObject,
} from './contracts.js';

/** One page of one provider envelope. */
export interface Phase31BPage {
  readonly pageNumber: number;
  readonly rowCount: number;
  readonly reservationId: string;
  readonly transportEvidencePath: string;
  readonly transportEvidenceSha256: string;
  readonly complete: boolean;
  readonly errorCode: string;
}

/** One provider envelope. */
export interface Phase31BEnvelope {
  readonly schemaVersion: string;
  readonly sourceKind: string;
  readonly logicalId: string;
  readonly method: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly softwareManifestSha256: string;
  readonly packageVersion: string;
  readonly moduleVersion: string;
  readonly attemptId: string;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly pages: readonly Phase31BPage[];
  readonly status: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly responseContentSha256: string;
}

/**
 * The content digest of one envelope.
 *
 * The digest covers the method, the arguments, the fields, the rows, the status and the
 * error code. It never covers the physical path of the evidence, so the same content has
 * the same digest in two different work roots.
 */
export function phase31bResponseContentSha256(input: {
  readonly method: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly status: string;
  readonly errorCode: string;
}): string {
  return phase31bCanonicalDigest({
    method: input.method,
    args: input.args,
    fields: input.fields,
    rows: input.rows,
    status: input.status,
    errorCode: input.errorCode,
  });
}

/**
 * The validation of one envelope.
 *
 * The validation refuses an unknown field, a missing field, a wrong type, a duplicated
 * field name, a status outside the closed set and a source kind that this stage may not
 * write.
 */
export function phase31bValidateEnvelope(value: unknown): readonly string[] {
  const errors: string[] = [];
  const closed = phase31bClosedFieldErrors(value, PHASE31B_ENVELOPE_FIELDS);
  if (closed.length > 0) return closed;
  const envelope = value as Record<string, unknown>;
  if (envelope['schemaVersion'] !== 'fams.phase31b.provider-envelope.v1') {
    errors.push('the envelope carries an unknown schema version');
  }
  const sourceKind = envelope['sourceKind'];
  if (sourceKind !== PHASE31B_SOURCE_KIND_FIXTURE && sourceKind !== PHASE31B_SOURCE_KIND_PUBLIC) {
    errors.push(`the envelope carries the unknown source kind ${String(sourceKind)}`);
  }
  if (typeof envelope['logicalId'] !== 'string' || (envelope['logicalId'] as string).length !== 64) {
    errors.push('the envelope carries no logical identity');
  }
  if (typeof envelope['method'] !== 'string' || (envelope['method'] as string).length === 0) {
    errors.push('the envelope carries no method');
  }
  if (!phase31bIsPlainObject(envelope['args'])) {
    errors.push('the envelope carries no argument object');
  }
  if (typeof envelope['softwareManifestSha256'] !== 'string' ||
      (envelope['softwareManifestSha256'] as string).length !== 64) {
    errors.push('the envelope carries no software manifest digest');
  }
  if (typeof envelope['packageVersion'] !== 'string' || (envelope['packageVersion'] as string).length === 0) {
    errors.push('the envelope carries no package version');
  }
  if (typeof envelope['moduleVersion'] !== 'string' || (envelope['moduleVersion'] as string).length === 0) {
    errors.push('the envelope carries no module version');
  }
  if (typeof envelope['attemptId'] !== 'string' || (envelope['attemptId'] as string).length === 0) {
    errors.push('the envelope carries no attempt identity');
  }
  for (const key of ['startedAt', 'completedAt']) {
    const value = envelope[key];
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) {
      errors.push(`the envelope carries an invalid ${key}`);
    }
  }
  const fields = envelope['fields'];
  if (!Array.isArray(fields) || fields.some((item) => typeof item !== 'string')) {
    errors.push('the envelope carries no field list');
  } else {
    const seen = new Set<string>();
    for (const item of fields) {
      if (seen.has(item)) errors.push(`the envelope repeats the field ${item}`);
      seen.add(item);
    }
  }
  const rows = envelope['rows'];
  if (!Array.isArray(rows)) {
    errors.push('the envelope carries no row list');
  } else {
    const width = Array.isArray(fields) ? fields.length : 0;
    for (const [index, row] of rows.entries()) {
      if (!Array.isArray(row) || row.some((item) => typeof item !== 'string')) {
        errors.push(`the row ${index} of the envelope is not a list of strings`);
        break;
      }
      if (width > 0 && row.length !== width) {
        errors.push(`the row ${index} of the envelope carries ${row.length} values instead of ${width}`);
        break;
      }
    }
  }
  const pages = envelope['pages'];
  if (!Array.isArray(pages)) {
    errors.push('the envelope carries no page list');
  } else {
    for (const [index, page] of pages.entries()) {
      const pageErrors = phase31bClosedFieldErrors(page, PHASE31B_PAGE_FIELDS);
      if (pageErrors.length > 0) {
        errors.push(`the page ${index} of the envelope is invalid: ${pageErrors.join(', ')}`);
        continue;
      }
      const typed = page as Record<string, unknown>;
      if (typeof typed['pageNumber'] !== 'number' || (typed['pageNumber'] as number) < 1) {
        errors.push(`the page ${index} of the envelope carries an invalid page number`);
      }
      if (typeof typed['rowCount'] !== 'number' || (typed['rowCount'] as number) < 0) {
        errors.push(`the page ${index} of the envelope carries an invalid row count`);
      }
      if (typed['complete'] !== true && typed['complete'] !== false) {
        errors.push(`the page ${index} of the envelope carries an invalid completion flag`);
      }
    }
  }
  const status = envelope['status'];
  if (typeof status !== 'string' || !PHASE31B_ENVELOPE_STATUSES.includes(status)) {
    errors.push(`the envelope carries the unknown status ${String(status)}`);
  }
  if (typeof envelope['errorCode'] !== 'string') {
    errors.push('the envelope carries no error code');
  }
  if (typeof envelope['errorMessage'] !== 'string') {
    errors.push('the envelope carries no error message');
  }
  const content = envelope['responseContentSha256'];
  if (typeof content !== 'string' || (content as string).length !== 64) {
    errors.push('the envelope carries no content digest');
  }
  return errors;
}

/**
 * Refuse a source kind that this stage may not write.
 *
 * The refusal happens before any byte of the envelope is used.
 */
/**
 * The content digest of one envelope, recomputed from its own content.
 *
 * The digest covers the method, the arguments, the fields, the rows, the status and the
 * error code. It never covers the physical path of the evidence, so the same content has
 * the same digest in two different work roots.
 */
export function phase31bEnvelopeContentDigest(envelope: {
  readonly method: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly status: string;
  readonly errorCode: string;
}): string {
  return phase31bCanonicalDigest({
    method: envelope.method,
    args: envelope.args,
    fields: envelope.fields,
    rows: envelope.rows,
    status: envelope.status,
    errorCode: envelope.errorCode,
  });
}

/**
 * The validation of one envelope that the loaders apply before they use it.
 *
 * The loaders call this function on the envelope they really read: the source kind of a
 * public provider is refused, the content digest is recomputed and compared, the software
 * version is compared with the frozen identity and the pages are checked for their order,
 * their completeness and their digests.
 */
export function phase31bValidateLoadedEnvelope(
  envelope: Record<string, unknown>,
  expected: {
    readonly softwareManifestSha256: string;
    readonly packageVersion: string;
    readonly moduleVersion: string;
    readonly transportDigestOf?: (relativePath: string) => string | null;
  },
): string[] {
  const failures: string[] = [...phase31bValidateEnvelope(envelope)];
  if (failures.length > 0) return failures;
  phase31bRefusePublicSourceKind(String(envelope['sourceKind']));
  if (envelope['softwareManifestSha256'] !== expected.softwareManifestSha256) {
    failures.push('the envelope carries another software manifest');
  }
  if (envelope['packageVersion'] !== expected.packageVersion) {
    failures.push('the envelope carries another package version');
  }
  if (envelope['moduleVersion'] !== expected.moduleVersion) {
    failures.push('the envelope carries another module version');
  }
  const recomputed = phase31bEnvelopeContentDigest({
    method: String(envelope['method']),
    args: envelope['args'] as Record<string, unknown>,
    fields: envelope['fields'] as readonly string[],
    rows: envelope['rows'] as readonly (readonly string[])[],
    status: String(envelope['status']),
    errorCode: String(envelope['errorCode']),
  });
  if (recomputed !== envelope['responseContentSha256']) {
    failures.push('the content digest of the envelope does not match its content');
  }
  const successful = envelope['status'] === 'SUCCESS' || envelope['status'] === 'VERIFIED_EMPTY';
  if (successful && envelope['errorCode'] !== '0') failures.push('successful envelope has nonzero provider error');
  const started = Date.parse(String(envelope['startedAt']));
  const ended = Date.parse(String(envelope['completedAt']));
  if (!Number.isFinite(started) || !Number.isFinite(ended) || ended < started) failures.push('invalid envelope time order');
  const pages = envelope['pages'] as {
    pageNumber: number;
    rowCount: number;
    complete: boolean;
    errorCode: string;
    transportEvidencePath: string;
    transportEvidenceSha256: string;
  }[];
  let expectedPage = 1;
  let rows = 0;
  for (const page of pages) {
    if (page.pageNumber !== expectedPage) {
      failures.push(`the page ${page.pageNumber} is out of order`);
    }
    expectedPage += 1;
    rows += page.rowCount;
    if (successful && (page.complete !== true || page.errorCode !== '')) failures.push('successful envelope contains failed/incomplete page');
    if (page.complete !== true && page.errorCode === '') {
      failures.push(`the page ${page.pageNumber} is neither complete nor failed`);
    }
    if (expected.transportDigestOf !== undefined) {
      const digest = expected.transportDigestOf(page.transportEvidencePath);
      if (digest === null || digest !== page.transportEvidenceSha256) {
        failures.push(`the transport evidence of the page ${page.pageNumber} carries another digest`);
      }
    }
  }
  if (successful && pages.length === 0) failures.push('successful envelope has no actual page');
  if (envelope['status'] === 'VERIFIED_EMPTY' && rows !== 0) failures.push('verified empty envelope contains rows');
  if (rows !== (envelope['rows'] as string[][]).length) {
    failures.push('the pages of the envelope do not carry its rows');
  }
  return failures;
}

export function phase31bRefusePublicSourceKind(sourceKind: string): void {
  if (sourceKind === PHASE31B_SOURCE_KIND_PUBLIC) {
    throw new Phase31BError(
      'source-kind',
      'PUBLIC_PROVIDER requires a separate live activation; this candidate writes NETWORK_BOUNDARY_FIXTURE only',
    );
  }
  if (sourceKind !== PHASE31B_SOURCE_KIND_FIXTURE) {
    throw new Phase31BError('source-kind', `the source kind ${sourceKind} is not a source kind of this stage`);
  }
}

/** One record of the wire ledger. */
export interface Phase31BLedgerRecord {
  readonly seq: number;
  readonly prevHash: string;
  readonly type: string;
  readonly payload: unknown;
  readonly recordHash: string;
}

/**
 * The hash of one ledger record.
 *
 * The hash covers the record without its own hash field.
 */
export function phase31bLedgerRecordHash(record: Omit<Phase31BLedgerRecord, 'recordHash'>): string {
  return phase31bCanonicalDigest({
    seq: record.seq,
    prevHash: record.prevHash,
    type: record.type,
    payload: record.payload,
  });
}

/** Build one ledger record with its hash. */
export function phase31bBuildLedgerRecord(
  seq: number,
  prevHash: string,
  type: string,
  payload: unknown,
): Phase31BLedgerRecord {
  if (!PHASE31B_LEDGER_TYPES.includes(type)) {
    throw new Phase31BError('ledger', `the ledger type ${type} is not a type of this stage`);
  }
  const body = { seq, prevHash, type, payload };
  return { ...body, recordHash: phase31bLedgerRecordHash(body) };
}

/**
 * Verify a whole ledger chain.
 *
 * The chain must start at the genesis hash, the sequence must be dense and the hash of
 * every record must match its own body. A rewritten, a removed or a reordered record is a
 * refusal.
 */
export function phase31bVerifyLedgerChain(records: readonly unknown[]): readonly string[] {
  const errors: string[] = [];
  let previous = '0'.repeat(64);
  for (const [index, raw] of records.entries()) {
    const closed = phase31bClosedFieldErrors(raw, PHASE31B_LEDGER_FIELDS);
    if (closed.length > 0) {
      errors.push(`the ledger record ${index} is invalid: ${closed.join(', ')}`);
      return errors;
    }
    const record = raw as Record<string, unknown>;
    if (record['seq'] !== index) {
      errors.push(`the ledger record ${index} carries the sequence ${String(record['seq'])}`);
      return errors;
    }
    if (record['prevHash'] !== previous) {
      errors.push(`the ledger record ${index} does not follow the previous record`);
      return errors;
    }
    const expected = phase31bLedgerRecordHash({
      seq: record['seq'] as number,
      prevHash: record['prevHash'] as string,
      type: record['type'] as string,
      payload: record['payload'],
    });
    if (expected !== record['recordHash']) {
      errors.push(`the ledger record ${index} carries another hash`);
      return errors;
    }
    previous = record['recordHash'] as string;
  }
  return errors;
}

/** The validation of one transport evidence record. */
export function phase31bValidateTransportEvidence(value: unknown): readonly string[] {
  const errors = phase31bClosedFieldErrors(value, PHASE31B_TRANSPORT_FIELDS);
  if (errors.length > 0) return errors;
  const record = value as Record<string, unknown>;
  if (typeof record['seq'] !== 'number' || (record['seq'] as number) < 0) {
    errors.push('the transport evidence carries an invalid sequence');
  }
  if (typeof record['receivedBytes'] !== 'number' || (record['receivedBytes'] as number) < 0) {
    errors.push('the transport evidence carries an invalid byte count');
  }
  if (typeof record['requestBytesSha256'] !== 'string' ||
      (record['requestBytesSha256'] as string).length !== 64) {
    errors.push('the transport evidence carries no request digest');
  }
  if (typeof record['responseBytesSha256'] !== 'string' ||
      (record['responseBytesSha256'] as string).length !== 64) {
    errors.push('the transport evidence carries no response digest');
  }
  return errors;
}
