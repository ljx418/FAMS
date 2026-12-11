/**
 * PHASE31-DATA-ADAPTER — the independent reading of a sealed candidate.
 *
 * The reader runs in a new process and it never trusts the reports of the run. It rebuilds
 * the facts of the candidate from the sealed package ALONE: it reads the sealed raw
 * evidence, the three seals and the attempt ledger, it recomputes the request tuples, the
 * calendar, the company actions, the unknown denominator and the COMPLETE canonical stream,
 * and it compares that stream row by row with the two sealed roots.
 *
 * The reader owns its own reconstruction: it does not import the producer and it does not
 * import the verifier. A root that was changed in both places while the raw evidence stayed
 * the same is therefore refused, even when the local digests of the two roots were
 * recomputed.
 *
 * The reader also verifies the external identity of the package: the payload file set, the
 * digest of every payload file, the seals, the ledger chain, the reservation of every
 * exchange, the page of every response and the physical digest of every source that a unit
 * references. The external identity and the semantic rebuild are two separate proofs and
 * they are reported separately.
 */

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { Phase31IoError, phase31ReadBoundedText, phase31BoundedLines } from './io.js';

import {
  PHASE31_AXIS_ORDER,
  PHASE31_MAX_SYMBOL_CACHE_BYTES,
  phase31ValidateEnvelope,
  Phase31ContractError,
  phase31CanonicalDigest,
  phase31CanonicalJson,
  phase31LogicalId,
  phase31UnitId,
  phase31ValidateDataUnit,
} from './contracts.js';
import { phase31ReadLedger, phase31OrderResponseFiles } from './ledger.js';
import { phase31AssertSourceContextShape, phase31EnumerateSourceClosure, phase31CompilerFiles, phase31AssertSourceClosureAllowed } from './authority.js';
import { Phase31ShardIndex } from './shards.js';
import { phase31ReadSeal, PHASE31_SEAL_SCHEMA } from './seals.js';
import {
  phase31CompareIndependentRoots,
  phase31DigestFile,
  phase31ReadRootSummary,
  phase31ShardRowStream,
} from './roots.js';
import { phase31LogicalIdOfFileName, type Phase31Envelope } from './transport.js';

/** The relative path of the raw evidence inside the candidate. */
export const PHASE31_READBACK_EVIDENCE_PREFIX = 'raw-evidence';

/** The parameters of the independent reading. */
export interface Phase31ReadBackInput {
  /** the root of the published candidate */
  readonly publishedPath: string;
  readonly stageId: string;
  readonly attempt: string;
}

/** The outcome of the independent reading. */
export interface Phase31ReadBackResult {
  readonly ok: boolean;
  /** the violations of the external identity of the package */
  readonly identityViolations: readonly string[];
  /** the violations of the semantic rebuild */
  readonly semanticViolations: readonly string[];
  readonly violations: readonly string[];
  readonly units: number;
  readonly rebuiltUnits: number;
  readonly sessions: number;
  readonly actions: number;
  readonly denominator: number;
  readonly envelopes: number;
  readonly logicalUnits: number;
  readonly ledgerRecords: number;
  readonly reservations: number;
  readonly completions: number;
  readonly sourcesVerified: number;
  readonly unitFailures: number;
  readonly schemaFailures: number;
  readonly shardFirstKeys: number;
  readonly shardLastKeys: number;
  readonly streamComparisons: readonly {
    readonly root: string;
    readonly rows: number;
    readonly identical: boolean;
  }[];
}

/** Third, independent reconstruction of the frozen P tuples; never imports plan/verifier. */
export function phase31ReadbackRequests(symbols: readonly string[]): readonly {
  readonly logicalId: string; readonly method: string; readonly args: Record<string, unknown>; readonly orderKey: string;
}[] {
  if (symbols.length !== 100 || new Set(symbols).size !== 100) throw new Phase31ContractError('request-denominator', 'expected exactly 100 distinct symbols');
  const rows: { logicalId: string; method: string; args: Record<string, unknown>; orderKey: string }[] = [];
  const add = (method: string, args: Record<string, unknown>) => rows.push({ logicalId: phase31CanonicalDigest({ method, args }), method, args,
    orderKey: `${method} ${String(args['code'] ?? '')} ${String(args['year'] ?? '')} ${String(args['adjustflag'] ?? '')}` });
  const history = (code: string, adjustflag: string) => add('query_history_k_data_plus', { code,
    fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
    start_date: '2005-11-01', end_date: '2026-10-28', frequency: 'd', adjustflag });
  for (const symbol of symbols) {
    if (!/^[036][0-9]{5}$/u.test(symbol)) throw new Phase31ContractError('request-denominator', 'invalid symbol prefix');
    const code = `${symbol[0] === '6' ? 'sh' : 'sz'}.${symbol}`;
    add('query_stock_basic', { code }); history(code, '3'); history(code, '2');
    add('query_adjust_factor', { code, start_date: '2005-11-01', end_date: '2026-10-28' });
    for (let year = 2005; year <= 2026; year += 1) add('query_dividend_data', { code, year: String(year), yearType: 'report' });
  }
  history('sh.000300', '3');
  return rows.sort((a, b) => a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0);
}

/** Independent audit of the descriptive report; it imports no diagnostic builder/parser. */
export function phase31VerifyFactorDiagnostics(input: {
  readonly rawRoot: string; readonly reportPath: string; readonly symbols: readonly string[];
  readonly physicalDenominator: { readonly path: string; readonly sha256: string }; readonly inputObservationTime: string;
}): number {
  const reader = new ReadBackReader(input.rawRoot);
  const expected = [...input.symbols].sort();
  let index = 0;
  for (const { line } of phase31BoundedLines(input.reportPath)) {
    const observed = JSON.parse(line) as Record<string, unknown>;
    const symbol = expected[index];
    if (symbol === undefined || observed['symbol'] !== symbol || !/^[036][0-9]{5}$/u.test(symbol)) throw new Phase31ContractError('factor-diagnostic', 'factor diagnostic set/order differs');
    const code = `${symbol[0] === '6' ? 'sh' : 'sz'}.${symbol}`;
    const args = (flag: string) => ({ code, fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
      start_date: '2005-11-01', end_date: '2026-10-28', frequency: 'd', adjustflag: flag });
    const ids = ['3', '2'].map((flag) => phase31LogicalId('query_history_k_data_plus', args(flag)));
    ids.push(phase31LogicalId('query_adjust_factor', { code, start_date: '2005-11-01', end_date: '2026-10-28' }));
    let cacheBytes = 0;
    for (const id of ids) for (const file of reader.filesOf.get(id) ?? []) cacheBytes += statSync(resolve(input.rawRoot, file)).size;
    if (cacheBytes > PHASE31_MAX_SYMBOL_CACHE_BYTES) throw new Phase31IoError('read-limit', 'factor audit symbol cache exceeds 32MiB');
    const rawEnvelope = reader.read(ids[0]!), qfqEnvelope = reader.read(ids[1]!), factor = reader.read(ids[2]!);
    const source = (envelope: ReadBackEnvelope | null) => envelope === null
      ? { status: 'MISSING', observationTime: input.inputObservationTime, sourcePath: input.physicalDenominator.path, sourceSha256: input.physicalDenominator.sha256 }
      : { status: envelope.status, observationTime: envelope.observationTime, sourcePath: `raw-evidence/${envelope.fileName}`, sourceSha256: envelope.sha256 };
    const sources = { raw: source(rawEnvelope), qfq: source(qfqEnvelope), factor: source(factor) };
    const range = { start: '2005-11-01', end: '2026-10-28' };
    const raw = rebuildBars(reader, rawEnvelope, code, '3', range), qfq = rebuildBars(reader, qfqEnvelope, code, '2', range);
    const pairedSessions: Record<string, unknown>[] = [];
    const rawOnlyDates: string[] = [], qfqOnlyDates: string[] = [];
    let min: number | null = null, max: number | null = null, previous: number | null = null, exactRatioChanges = 0;
    for (const date of [...raw.keys()].sort()) {
      if (!qfq.has(date)) { rawOnlyDates.push(date); continue; }
      const rawClose = raw.get(date)!['close'] as number, qfqClose = qfq.get(date)!['close'] as number;
      const computed = qfqClose / rawClose;
      const ratio = rawClose !== 0 && Number.isFinite(computed) ? computed : null;
      pairedSessions.push({ sessionDate: date, rawClose, qfqClose, qfqToRawRatio: ratio });
      if (ratio !== null) { min = min === null || ratio < min ? ratio : min; max = max === null || ratio > max ? ratio : max; }
      if (previous !== null && ratio !== null && previous !== ratio) exactRatioChanges += 1;
      previous = ratio;
    }
    for (const date of [...qfq.keys()].sort()) if (!raw.has(date)) qfqOnlyDates.push(date);
    const factorRows: Record<string, unknown>[] = [];
    const finite = (value: string | undefined) => {
      if (value === undefined || value.trim().length === 0) return null;
      const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null;
    };
    if (factor?.status === 'SUCCESS') for (let rowIndex = 0; rowIndex < factor.rows.length; rowIndex += 1) {
      const row = factor.rows[rowIndex]!;
      const value = (column: string) => row[factor.fields.indexOf(column)];
      factorRows.push({ providerRowIndex: rowIndex, effectiveDateRaw: value('dividOperateDate') ?? null, providerCodeRaw: value('code') ?? null,
        foreAdjustFactor: finite(value('foreAdjustFactor')), backAdjustFactor: finite(value('backAdjustFactor')), adjustFactor: finite(value('adjustFactor')) });
    }
    const rebuilt = { schemaVersion: 'phase31.factor-continuity.v1', sourceKind: 'FIXTURE', symbol,
      assessment: 'DESCRIPTIVE_ONLY_NO_PIT_OR_FORMAL_ELIGIBILITY', sources, pairedSessions, rawOnlyDates, qfqOnlyDates, factorRows,
      ratioRange: { min, max }, exactRatioChanges };
    if (phase31CanonicalJson(observed) !== phase31CanonicalJson(rebuilt)) throw new Phase31ContractError('factor-diagnostic', `factor diagnostic differs from independent source reconstruction for ${symbol}`);
    index += 1;
  }
  if (index !== expected.length) throw new Phase31ContractError('factor-diagnostic', 'factor diagnostic symbols were lost');
  return index;
}

/** Independently bind M1 to its physical projection and three original visible authorities. */
export function phase31InspectUniverseEvidence(input: {
  readonly inputsRoot: string; readonly m1: unknown; readonly stageId: string; readonly attempt: string;
}): readonly string[] {
  const reject = (detail: string): never => { throw new Phase31ContractError('universe-binding', detail); };
  const inputSeal = JSON.parse(phase31ReadBoundedText(resolve(input.inputsRoot, 'input-seal.json'))) as Record<string, unknown>;
  const body = { ...inputSeal }; delete body['sealSha256'];
  if (inputSeal['schemaVersion'] !== 'phase31.input-seal.v1' || inputSeal['stageId'] !== input.stageId || inputSeal['attempt'] !== input.attempt ||
      phase31CanonicalDigest(body) !== inputSeal['sealSha256']) reject('input seal identity or body digest differs');
  if (!Array.isArray(inputSeal['rows'])) reject('input seal has no physical source rows');
  const rows = inputSeal['rows'] as { relativePath: string; sha256: string; bytes: number }[];
  if (new Set(rows.map((row) => row.relativePath)).size !== rows.length) reject('input seal repeats a source identity');
  const read = (name: string): Record<string, unknown> => {
    const path = resolve(input.inputsRoot, 'phase31-inputs', name);
    const text = phase31ReadBoundedText(path);
    const declared = rows.find((row) => row.relativePath === `phase31-inputs/${name}`);
    if (declared === undefined || declared.sha256 !== createHash('sha256').update(text, 'utf8').digest('hex') || declared.bytes !== Buffer.byteLength(text)) reject(`unbound authority bytes: ${name}`);
    return JSON.parse(text) as Record<string, unknown>;
  };
  const projection = read('universe.json');
  if (Object.keys(projection).sort().join(',') !== 'historicalPitMembership,schemaVersion,sourceEffectiveAsOf,sourceSha256,sourceUniverseVersion,symbols' ||
      projection['historicalPitMembership'] !== false || !Array.isArray(projection['symbols'])) reject('projection is expanded or claims historical PIT membership');
  const symbols = projection['symbols'] as Record<string, unknown>[];
  const membership = new Map<string, string>();
  const groups = new Map<string, string>();
  let previous = '';
  for (const row of symbols) {
    if (Object.keys(row).sort().join(',') !== 'groupId,groupName,name,symbol' ||
        ['symbol', 'name', 'groupId', 'groupName'].some((key) => typeof row[key] !== 'string' || row[key] === '')) reject('invalid projection row');
    const symbol = row['symbol'] as string, group = row['groupId'] as string, groupName = row['groupName'] as string;
    if (!/^[036][0-9]{5}$/u.test(symbol) || symbol <= previous || membership.has(symbol)) reject('projection symbols are invalid, repeated or unordered');
    if (groups.has(group) && groups.get(group) !== groupName) reject('a group has conflicting names');
    previous = symbol; membership.set(symbol, group); groups.set(group, groupName);
  }
  if (membership.size !== 100 || groups.size !== 13) reject('projection is not the frozen 100-symbol/13-group shape');
  const expected = { sourceSha256: projection['sourceSha256'], sourceEffectiveAsOf: projection['sourceEffectiveAsOf'], historicalPitMembership: false,
    symbols, groups: [...groups].map(([groupId, groupName]) => ({ groupId, groupName })).sort((a, b) => a.groupId < b.groupId ? -1 : a.groupId > b.groupId ? 1 : 0) };
  if (phase31CanonicalJson(expected) !== phase31CanonicalJson(input.m1)) reject('M1 differs from the original projection');
  const authorities = ['authority-groups.json', 'dataset-groups.json', 'universe-lock-groups.json'];
  for (const name of authorities) {
    const source = read(name);
    const pairs: [string, string][] = [];
    if (source['groupOf'] !== undefined) {
      if (source['groupOf'] === null || typeof source['groupOf'] !== 'object' || Array.isArray(source['groupOf'])) reject('invalid groupOf authority');
      pairs.push(...Object.entries(source['groupOf'] as Record<string, string>));
    } else {
      if (!Array.isArray(source['symbols'])) reject('authority has no membership rows');
      for (const row of source['symbols'] as { symbol: string; groupId: string }[]) pairs.push([row.symbol, row.groupId]);
    }
    if (pairs.length !== 100 || new Set(pairs.map(([symbol]) => symbol)).size !== 100 ||
        pairs.some(([symbol, group]) => membership.get(symbol) !== group)) reject(`group authority disagrees: ${name}`);
    if (source['groupCount'] !== 13) reject(`group count disagrees: ${name}`);
    if (name === 'universe-lock-groups.json' && source['sourceSha256'] !== projection['sourceSha256']) reject('universe-lock original source hash differs');
    if (name === 'authority-groups.json' && source['universeVersion'] !== projection['sourceUniverseVersion']) reject('group authority universe version differs');
  }
  const provenance = read('INPUT_PROVENANCE.json');
  if (!Array.isArray(provenance['files'])) reject('provenance has no source entries');
  for (const name of ['universe.json', ...authorities]) {
    const entries = (provenance['files'] as { sandboxPath?: string; sha256?: string; originalSha256?: string }[])
      .filter((row) => row.sandboxPath?.endsWith(`/phase31-inputs/${name}`));
    const declared = rows.find((row) => row.relativePath === `phase31-inputs/${name}`);
    if (entries.length !== 1 || entries[0]!.sha256 !== declared?.sha256 ||
        (name === 'universe.json' && entries[0]!.originalSha256 !== projection['sourceSha256'])) reject(`provenance does not bind ${name}`);
  }
  return [...membership.keys()];
}

/** The main candidate must retain every report month, independent of fixture size checks. */
export function phase31AssertReadbackCalendarCoverage(sessions: readonly string[]): void {
  const months = new Set(sessions.map((date) => date.slice(0, 7)));
  for (let offset = 0; offset < 240; offset += 1) {
    const monthIndex = 2006 * 12 + 10 + offset;
    const month = `${Math.floor(monthIndex / 12)}-${String(monthIndex % 12 + 1).padStart(2, '0')}`;
    if (!months.has(month)) throw new Phase31ContractError('calendar-coverage', `missing required report month ${month}`);
  }
}

/** Independent post-publication request/page/attempt binding, also exercised on small fixtures. */
export function phase31InspectAttemptEvidence(input: {
  readonly rawRoot: string;
  readonly ledgerPath: string;
  readonly budgetPath: string;
  readonly requests: readonly { readonly logicalId: string; readonly method: string; readonly args: Readonly<Record<string, unknown>> }[];
  readonly expectedLastHash?: string;
}): { readonly records: number; readonly reservations: number; readonly completions: number; readonly failures: number; readonly terminals: number } {
  const reject = (detail: string): never => { throw new Phase31ContractError('attempt-binding', detail); };
  const expected = new Map(input.requests.map((request) => [request.logicalId, request]));
  if (expected.size !== input.requests.length) reject('duplicate logical request in expected denominator');
  for (const request of input.requests) {
    if (phase31CanonicalDigest({ method: request.method, args: request.args }) !== request.logicalId) reject('request tuple disagrees with its logical identity');
  }
  const ledger = phase31ReadLedger(input.ledgerPath);
  if (input.expectedLastHash !== undefined && ledger.lastHash !== input.expectedLastHash) reject('ledger terminal hash differs from the signed input seal');
  let paid = 0;
  for (const { line } of existsSync(input.budgetPath) ? phase31BoundedLines(input.budgetPath) : []) {
    if (!/^[0-9a-f]{64}$/u.test(line)) reject('malformed wire debit');
    paid += 1;
    if (paid > 10_000) reject('wire debit count exceeds the frozen budget');
  }
  const reservations = new Map<string, (typeof ledger.records)[number]>();
  const terminalAttempts = new Set<string>();
  const entities = new Set<string>();
  const firstSuccess = new Map<string, string>();
  let spent = 0;
  let completions = 0;
  let failures = 0;
  for (const record of ledger.records) {
    const request = expected.get(record.logicalId);
    if (request === undefined || record.requestHash !== record.logicalId ||
        !Number.isSafeInteger(record.attemptNo) || record.attemptNo < 1) reject('record has a foreign request or invalid attempt');
    const key = `${record.logicalId}:${record.attemptNo}`;
    if (record.type === 'RESERVATION') {
      if (record.wireReservationId === null || reservations.has(record.wireReservationId) || terminalAttempts.has(key) ||
          record.budgetBefore !== spent || record.budgetAfter !== spent + 1 ||
          record.envelopePath !== null || record.envelopeSha256 !== null || record.responseContentSha256 !== null) reject('reservation is reused, late, undercharged or carries a response');
      const pageDetail = /^wire:page:(\d+):([0-2])$/u.exec(record.detail) ?? /^the reservation of the page (\d+) attempt ([0-2])$/u.exec(record.detail);
      const handshakeDetail = /^wire:(login|relogin|logout)$/u.exec(record.detail);
      const derived = pageDetail !== null
        ? phase31CanonicalDigest({ logicalId: record.logicalId, pageNumber: Number(pageDetail[1]), spent: record.budgetBefore, attempt: Number(pageDetail[2]) }).slice(0, 32)
        : handshakeDetail !== null ? phase31CanonicalDigest({ logicalId: record.logicalId, wireKind: handshakeDetail[1], spent: record.budgetBefore, attemptNo: record.attemptNo }).slice(0, 32) : null;
      if (derived === null || derived !== record.wireReservationId) reject('reservation kind/page/retry does not match its identity');
      reservations.set(record.wireReservationId!, record);
      spent += 1;
      continue;
    }
    if (!['COMPLETION', 'FAILURE', 'DUPLICATE', 'CONFLICT'].includes(record.type)) reject('unrecognized ledger terminal type');
    if (terminalAttempts.has(key)) reject('one request attempt has multiple terminal records');
    terminalAttempts.add(key);
    const fileName = `${record.logicalId}.a${String(record.attemptNo).padStart(3, '0')}.json`;
    if (record.envelopePath !== fileName || entities.has(fileName)) reject('terminal references a foreign, reused or escaping response entity');
    if (record.budgetAfter !== spent || record.budgetBefore > spent) reject('terminal wire total disagrees with reservations');
    const path = resolve(input.rawRoot, fileName);
    const text = phase31ReadBoundedText(path, PHASE31_MAX_SYMBOL_CACHE_BYTES);
    const envelope = JSON.parse(text) as Phase31Envelope;
    if (phase31ValidateEnvelope(envelope).length !== 0 || text !== `${phase31CanonicalJson(envelope)}\n`) reject('terminal response is not a canonical valid envelope');
    if (createHash('sha256').update(text, 'utf8').digest('hex') !== record.envelopeSha256 || envelope.logicalId !== record.logicalId ||
        envelope.method !== request!.method || phase31CanonicalJson(envelope.args) !== phase31CanonicalJson(request!.args)) reject('response bytes or request tuple differs from its terminal record');
    const contentHash = phase31CanonicalDigest({ method: envelope.method, args: envelope.args, fields: envelope.fields,
      rows: envelope.rows, status: envelope.status, errorCode: envelope.errorCode });
    if (contentHash !== record.responseContentSha256) reject('response content digest differs from the actual response');
    const used = new Set<string>();
    for (const page of envelope.pages) {
      const reservation = reservations.get(page.wireReservationId);
      if (reservation === undefined || used.has(page.wireReservationId) || reservation.logicalId !== record.logicalId ||
          reservation.attemptNo !== record.attemptNo || reservation.requestHash !== record.requestHash || reservation.seq >= record.seq) reject('response page has no unique preceding reservation for this request/attempt');
      let possible = false;
      for (let retry = 0; retry <= 2; retry += 1) {
        if (phase31CanonicalDigest({ logicalId: record.logicalId, pageNumber: page.pageNumber, spent: reservation!.budgetBefore, attempt: retry }).slice(0, 32) === page.wireReservationId) possible = true;
      }
      if (!possible) reject('page reservation does not bind the declared page number');
      used.add(page.wireReservationId);
    }
    if (record.wireReservationId !== (envelope.pages.at(-1)?.wireReservationId ?? null)) reject('terminal reservation is not the response final-page reservation');
    const successful = envelope.status === 'SUCCESS' || envelope.status === 'VERIFIED_EMPTY';
    const prior = firstSuccess.get(record.logicalId);
    if (record.type === 'COMPLETION') {
      if (!successful || prior !== undefined) reject('completion is not a first complete success');
      firstSuccess.set(record.logicalId, contentHash);
      completions += 1;
    } else if (record.type === 'FAILURE') {
      if (successful) reject('failure record conceals a successful response');
      failures += 1;
    } else if (record.type === 'DUPLICATE') {
      if (!successful || prior !== contentHash) reject('duplicate does not match a previous successful fact');
    } else {
      if (!successful || prior === undefined || prior === contentHash) reject('conflict does not represent two different successful facts');
    }
    entities.add(fileName);
  }
  if (spent !== paid) reject('wire debits and durable reservations differ');
  const actual = readdirSync(input.rawRoot).filter((name) => name !== 'supplementary-listing-timing.json');
  if (actual.length !== entities.size || actual.some((name) => !entities.has(name))) reject('response entities and ledger terminal records are not an exact set');
  return { records: ledger.records.length, reservations: reservations.size, completions, failures, terminals: terminalAttempts.size };
}

/** The maximum number of reported failures of one kind. */
const PHASE31_READBACK_MAX_FAILURES = 12;

/**
 * The physical digest of one file, read in blocks.
 *
 * The digest of a shard of 64 mebibytes is never computed over one value: the file is read
 * in blocks of one mebibyte.
 */
function fileDigest(path: string): string {
  return phase31DigestFile(path);
}

/**
 * The file set of one directory.
 */
function walkFiles(directory: string, prefix: string): readonly string[] {
  const names: string[] = [];
  for (const name of readdirSync(directory).sort()) {
    const absolute = resolve(directory, name);
    const relativePath = prefix === '' ? name : `${prefix}/${name}`;
    const metadata = lstatSync(absolute);
    if (metadata.isSymbolicLink()) throw new Phase31ContractError('readback-identity', 'payload tree contains a symlink');
    if (metadata.isDirectory()) {
      names.push(...walkFiles(absolute, relativePath));
      continue;
    }
    names.push(relativePath);
  }
  return names;
}

/**
 * One response of the sealed raw evidence, as the reader sees it.
 */
interface ReadBackEnvelope {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly observationTime: string;
  readonly status: string;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly fileName: string;
  readonly sha256: string;
}

/**
 * One rebuilt action of the reader.
 */
interface ReadBackAction {
  readonly actionKey: string;
  readonly sessionDate: string | null;
  readonly effectiveTime: string;
  readonly valueKind: 'OBSERVED' | 'UNKNOWN';
  readonly payload: Record<string, unknown> | null;
  readonly unknownReason: string | null;
}

/**
 * The reader of the sealed package.
 */
class ReadBackReader {
  readonly envelopes = new Map<string, ReadBackEnvelope>();
  readonly filesOf = new Map<string, string[]>();

  constructor(readonly rawRoot: string) {
    for (const name of phase31OrderResponseFiles(rawRoot, readdirSync(rawRoot))) {
      if (!name.endsWith('.json')) continue;
      if (name === 'supplementary-listing-timing.json') continue;
      const logicalId = phase31LogicalIdOfFileName(name);
      const known = this.filesOf.get(logicalId) ?? [];
      known.push(name);
      this.filesOf.set(logicalId, known);
    }
  }

  /** The first successful response of one logical unit. */
  read(logicalId: string): ReadBackEnvelope | null {
    const files = this.filesOf.get(logicalId);
    if (files === undefined || files.length === 0) {
      return null;
    }
    let fallback: ReadBackEnvelope | null = null;
    for (const file of files) {
      const path = resolve(this.rawRoot, file);
      const raw = JSON.parse(phase31ReadBoundedText(path, PHASE31_MAX_SYMBOL_CACHE_BYTES)) as {
        logicalId: string;
        method: string;
        args: Record<string, unknown>;
        observationTime: string;
        fields: string[];
        rows: (string[])[];
        status: string;
      };
      const errors = phase31ValidateEnvelope(raw);
      if (errors.length > 0 || raw.logicalId !== logicalId) {
        throw new Phase31ContractError('envelope', errors.join('; ') || 'response identity differs from the requested slot');
      }
      const envelope: ReadBackEnvelope = {
        logicalId: raw.logicalId,
        method: raw.method,
        args: raw.args,
        observationTime: raw.observationTime,
        status: raw.status,
        fields: raw.fields,
        rows: raw.rows,
        fileName: file,
        sha256: fileDigest(path),
      };
      if (fallback === null) fallback = envelope;
      if (envelope.status === 'SUCCESS' || envelope.status === 'VERIFIED_EMPTY') {
        return envelope;
      }
    }
    return fallback as ReadBackEnvelope;
  }

  /** The column index of one field. */
  column(envelope: ReadBackEnvelope, name: string): number {
    return envelope.fields.indexOf(name);
  }
}

/**
 * The midnight of one date in Shanghai.
 */
function midnight(date: string): string {
  return `${date}T00:00:00+08:00`;
}

/**
 * The unknown reasons of the reader.
 */
const REASONS = Object.freeze({
  pitMembership: 'historical_pit_leader_membership_authority_missing',
  industryClassification: 'historical_industry_classification_authority_missing',
  benchmarkB0: 'official_b0_ohlc_authority_missing',
  benchmarkB1: 'target_specific_official_b1_identity_missing',
  datedRule: 'dated_rule_authority_missing',
  barAbsent: 'bar_row_absent_for_session',
  listingAbsent: 'listing_date_authority_missing',
  actionEmpty: 'company_action_verified_empty_or_unresolved',
  actionUnresolved: 'company_action_required_fields_missing',
  actionDateOrder: 'company_action_date_order_invalid',
  actionMultiLeg: 'company_action_multi_leg_timing_not_representable',
  actionZero: 'company_action_zero_event',
  actionProviderFailed: 'company_action_provider_response_failed',
  actionMissing: 'company_action_provider_response_missing',
  actionIncomplete: 'company_action_provider_response_incomplete',
});

/**
 * The identity of one action, as the reader computes it.
 */
function actionIdentity(input: {
  readonly symbol: string;
  readonly reportYear: number;
  readonly recordDate: string | null;
  readonly exDate: string | null;
}): string {
  return phase31CanonicalDigest({
    symbol: input.symbol,
    reportYear: input.reportYear,
    recordDate: input.recordDate,
    exDate: input.exDate,
  });
}

/**
 * A strict date, as the reader reads it.
 */
function strictDate(value: string | undefined): string | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return null;
  const [year, month, day] = text.split('-') as [string, string, string];
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year)) return null;
  if (date.getUTCMonth() !== Number(month) - 1) return null;
  if (date.getUTCDate() !== Number(day)) return null;
  return text;
}

/**
 * A strict number, as the reader reads it.
 */
function strictNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (text.length === 0) return null;
  if (!/^-?\d+(\.\d+)?$/u.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The facts of one symbol, as the reader rebuilds them.
 */
interface ReadBackSymbolFacts {
  readonly symbol: string;
  readonly providerCode: string;
  readonly ipo: string | null;
  readonly out: string | null;
  readonly listingTime: string;
  readonly listingStatus: string;
  readonly rawStatus: string;
  readonly qfqStatus: string;
  readonly listingSource: { readonly path: string; readonly sha256: string };
  readonly rawTime: string;
  readonly rawSource: { readonly path: string; readonly sha256: string };
  readonly qfqTime: string;
  readonly qfqSource: { readonly path: string; readonly sha256: string };
  readonly raw: ReadonlyMap<string, Record<string, number | string>>;
  readonly qfq: ReadonlyMap<string, Record<string, number | string>>;
  readonly actions: ReadonlyMap<
    number,
    {
      readonly observationTime: string;
      readonly status: string;
      readonly envelope: ReadBackEnvelope | null;
    }
  >;
}

/**
 * The source reference of one response.
 */
function sourceOfEnvelope(envelope: ReadBackEnvelope): {
  readonly path: string;
  readonly sha256: string;
} {
  return {
    path: `${PHASE31_READBACK_EVIDENCE_PREFIX}/${envelope.fileName}`,
    sha256: envelope.sha256,
  };
}

/**
 * Load the facts of one symbol from the sealed raw evidence.
 */
function loadSymbolFacts(
  reader: ReadBackReader,
  symbol: string,
  window: { readonly start: string; readonly end: string },
  inputTime: string,
  missingSource: { readonly path: string; readonly sha256: string },
): ReadBackSymbolFacts {
  const prefix = symbol.startsWith('6') ? 'sh' : /^(0|3)/u.test(symbol) ? 'sz' : '';
  if (prefix === '') throw new Phase31ContractError('provider-code', 'invalid frozen symbol');
  const code = `${prefix}.${symbol}`;
  const basicId = phase31LogicalId('query_stock_basic', { code });
  const historyIds = ['3', '2'].map((flag) => phase31LogicalId('query_history_k_data_plus', {
    code, fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
    start_date: window.start, end_date: window.end, frequency: 'd', adjustflag: flag,
  }));
  const annualIds = Array.from({ length: 22 }, (_, index) => phase31LogicalId('query_dividend_data', {
    code, year: String(2005 + index), yearType: 'report',
  }));
  let size = 0;
  for (const id of [basicId, ...historyIds, ...annualIds]) {
    for (const name of reader.filesOf.get(id) ?? []) size += statSync(resolve(reader.rawRoot, name)).size;
  }
  if (size > PHASE31_MAX_SYMBOL_CACHE_BYTES) throw new Phase31IoError('symbol-cache', 'raw symbol cache exceeds32MiB before reading');
  const basic = reader.read(basicId);
  let ipo: string | null = null;
  let out: string | null = null;
  if (basic?.status === 'SUCCESS') {
    const first = basic.rows[0];
    if (first === undefined || first[reader.column(basic, 'code')] !== code) {
      throw new Phase31ContractError('listing-code', 'listing belongs to another symbol');
    }
    ipo = strictDate(first[reader.column(basic, 'ipoDate')]);
    out = strictDate(first[reader.column(basic, 'outDate')]);
    if (ipo !== null && out !== null && out < ipo) throw new Phase31ContractError('listing-dates', 'unordered listing dates');
  }
  const rawEnvelope = reader.read(historyIds[0] as string);
  const qfqEnvelope = reader.read(historyIds[1] as string);
  const actions = new Map<number, { observationTime: string; status: string; envelope: ReadBackEnvelope | null }>();
  for (let index = 0; index < annualIds.length; index += 1) {
    const envelope = reader.read(annualIds[index] as string);
    actions.set(2005 + index, { observationTime: envelope?.observationTime ?? inputTime,
      status: envelope?.status ?? 'MISSING', envelope });
  }
  return {
    symbol, providerCode: code, ipo, out, listingStatus: basic?.status ?? 'MISSING',
    listingTime: basic?.observationTime ?? inputTime, listingSource: basic === null ? missingSource : sourceOfEnvelope(basic),
    rawStatus: rawEnvelope?.status ?? 'MISSING', qfqStatus: qfqEnvelope?.status ?? 'MISSING',
    rawTime: rawEnvelope?.observationTime ?? inputTime, qfqTime: qfqEnvelope?.observationTime ?? inputTime,
    rawSource: rawEnvelope === null ? missingSource : sourceOfEnvelope(rawEnvelope),
    qfqSource: qfqEnvelope === null ? missingSource : sourceOfEnvelope(qfqEnvelope),
    raw: rebuildBars(reader, rawEnvelope, code, '3', window),
    qfq: rebuildBars(reader, qfqEnvelope, code, '2', window), actions,
  };
}

/** Independent bar parser of the post-publication reader, not either normalizer's parser. */
function rebuildBars(reader: ReadBackReader, envelope: ReadBackEnvelope | null, code: string,
  flag: string, window: { readonly start: string; readonly end: string }): Map<string, Record<string, number | string>> {
  const result = new Map<string, Record<string, number | string>>();
  if (envelope === null || envelope.status !== 'SUCCESS') return result;
  const required = ['date', 'code', 'adjustflag', 'open', 'high', 'low', 'close', 'volume', 'tradestatus', 'isST'];
  if (required.some((name) => reader.column(envelope, name) < 0)) throw new Phase31ContractError('bar-columns', 'missing bar column');
  let previous = '';
  for (const row of envelope.rows) {
    const at = (name: string) => row[reader.column(envelope, name)];
    const date = strictDate(at('date'));
    if (at('code') !== code || at('adjustflag') !== flag) throw new Phase31ContractError('bar-identity', 'bar source identity differs');
    if (date === null || date < window.start || date > window.end || date <= previous) throw new Phase31ContractError('bar-date', 'bar date is invalid, duplicate or unordered');
    const open = strictNumber(at('open')), high = strictNumber(at('high'));
    const low = strictNumber(at('low')), close = strictNumber(at('close')), volume = strictNumber(at('volume'));
    if (open === null || high === null || low === null || close === null || volume === null || volume < 0 ||
        low > high || open < low || open > high || close < low || close > high) throw new Phase31ContractError('bar-values', 'invalid bar values');
    if (!['0', '1'].includes(at('tradestatus') ?? '') || !['0', '1'].includes(at('isST') ?? '')) throw new Phase31ContractError('bar-status', 'invalid dated status');
    result.set(date, { open, high, low, close, volume, tradestatus: at('tradestatus') as string, isST: at('isST') as string });
    previous = date;
  }
  return result;
}
function readerAbsentReason(status: string, kind: string, fallback: string): string {
  const suffix = status === 'MISSING' ? 'missing' : status === 'FAILED' ? 'failed' : status === 'INCOMPLETE' ? 'incomplete' : null;
  return suffix === null ? fallback : `${kind}_provider_response_${suffix}`;
}

/**
 * Rebuild the complete canonical stream of the sealed package.
 *
 * The rebuild is independent of the producer and of the verifier: it reads the sealed raw
 * evidence, it derives the calendar, the bars, the listing and the actions and it emits the
 * canonical units in the order of §7.
 *
 * The stream is a GENERATOR: the reader never materializes the complete canonical row set
 * and it compares its stream with the sealed root row by row.
 */
export interface Phase31RawRebuildInput {
  readonly rawRoot: string;
  readonly symbols: readonly string[];
  readonly window: { readonly start: string; readonly end: string };
  readonly inputObservationTime: string;
  readonly physicalDenominator: { readonly path: string; readonly sha256: string };
  readonly universeSeal: { readonly path: string; readonly sha256: string };
  readonly supplementary?: ReadonlyMap<string, { readonly date: string; readonly path: string; readonly sha256: string }>;
  readonly supplementarySha256?: string;
}
/** Same independent semantic entry used by the sealed reader and component falsification. */
export function* phase31RebuildRawUnits(input: Phase31RawRebuildInput): Generator<{ key: string; unit: Record<string, unknown> }> {
  yield* rebuildStream({ ...input, reader: new ReadBackReader(input.rawRoot),
    supplementary: input.supplementary ?? new Map(), supplementarySha256: input.supplementarySha256 ?? '' });
}

function* rebuildStream(input: {
  readonly reader: ReadBackReader;
  readonly symbols: readonly string[];
  readonly window: { readonly start: string; readonly end: string };
  readonly inputObservationTime: string;
  readonly physicalDenominator: { readonly path: string; readonly sha256: string };
  readonly universeSeal: { readonly path: string; readonly sha256: string };
  readonly supplementary: ReadonlyMap<
    string,
    { readonly date: string; readonly path: string; readonly sha256: string }
  >;
  readonly supplementarySha256: string;
}): Generator<{ key: string; unit: Record<string, unknown> }> {
  const { reader } = input;
  const symbols = [...input.symbols].sort();

  // ---- the calendar ----------------------------------------------------------------------------
  const calendar = reader.read(
    phase31LogicalId('query_trade_dates', {
      start_date: input.window.start,
      end_date: input.window.end,
    }),
  );
  if (calendar === null || calendar.status !== 'SUCCESS') throw new Phase31ContractError('calendar-unavailable', 'no successful calendar');
  const calendarDate = reader.column(calendar, 'calendar_date');
  const calendarOpen = reader.column(calendar, 'is_trading_day');
  const sessions: string[] = [];
  let previousCalendarDate = '';
  for (const row of calendar.rows) {
    const date = strictDate(row[calendarDate]);
    if (date === null || date < input.window.start || date > input.window.end || date <= previousCalendarDate) {
      throw new Phase31ContractError('calendar', 'invalid, duplicate or unordered calendar date');
    }
    if (row[calendarOpen] !== '0' && row[calendarOpen] !== '1') throw new Phase31ContractError('calendar', 'invalid open flag');
    previousCalendarDate = date;
    if (row[calendarOpen] === '1') sessions.push(date);
  }
  if (sessions.length === 0) throw new Phase31ContractError('calendar-empty', 'calendar confirms no session');
  const calendarSource = sourceOfEnvelope(calendar);

  // ---- the diagnostic benchmark ------------------------------------------------------------------
  const benchmark = reader.read(
    phase31LogicalId('query_history_k_data_plus', {
      code: 'sh.000300',
      fields:
        'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
      start_date: input.window.start,
      end_date: input.window.end,
      frequency: 'd',
      adjustflag: '3',
    }),
  );
  const benchmarkSource = benchmark === null ? input.physicalDenominator : sourceOfEnvelope(benchmark);
  const benchmarkRows = rebuildBars(reader, benchmark, 'sh.000300', '3', input.window);

  // Retain one symbol only. The old all-symbol Map broke the raw cache bound.
  let held: ReadBackSymbolFacts | null = null;
  const facts = { get(symbol: string): ReadBackSymbolFacts {
    if (held === null || held.symbol !== symbol) held = loadSymbolFacts(reader, symbol, input.window,
      input.inputObservationTime, input.physicalDenominator);
    return held;
  } };

  const makeUnit = (input2: {
    readonly axis: string;
    readonly symbol: string | null;
    readonly sessionDate: string | null;
    readonly adjustType: string;
    readonly observationTime: string;
    readonly effectiveTime: string;
    readonly valueKind: string;
    readonly grade: string;
    readonly sourcePath: string;
    readonly sourceSha256: string;
    readonly unknownReason: string | null;
    readonly payload: Record<string, unknown> | null;
    readonly actionKey?: string | null;
  }): { key: string; unit: Record<string, unknown> } => {
    const unitId = phase31UnitId({
      axis: input2.axis,
      symbol: input2.symbol,
      sessionDate: input2.sessionDate,
      adjustType: input2.adjustType,
      actionKey: input2.actionKey ?? null,
    });
    return {
      key: phase31CanonicalJson([
        input2.axis,
        input2.symbol,
        input2.sessionDate,
        input2.adjustType,
        input2.actionKey ?? null,
      ]),
      unit: {
        schemaVersion: 'fams.elg-risk-frontier.er0.v1',
        strategyId: 'equity_leader_grid_backtest_v1',
        unitId,
        axis: input2.axis,
        symbol: input2.symbol,
        sessionDate: input2.sessionDate,
        adjustType: input2.adjustType,
        observationTime: input2.observationTime,
        effectiveTime: input2.effectiveTime,
        valueKind: input2.valueKind,
        grade: input2.grade,
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: input2.sourcePath,
        sourceSha256: input2.sourceSha256,
        parserVersion: 'phase31.data.v1',
        unknownReason: input2.unknownReason,
        payload: input2.payload,
      },
    };
  };
  const makeUnknown = (input2: {
    readonly axis: string;
    readonly symbol: string | null;
    readonly sessionDate: string;
    readonly adjustType: string;
    readonly observationTime: string;
    readonly sourcePath: string;
    readonly sourceSha256: string;
    readonly reason: string;
  }): { key: string; unit: Record<string, unknown> } => {
    return makeUnit({
      axis: input2.axis,
      symbol: input2.symbol,
      sessionDate: input2.sessionDate,
      adjustType: input2.adjustType,
      observationTime: input2.observationTime,
      effectiveTime: midnight(input2.sessionDate),
      valueKind: 'UNKNOWN',
      grade: 'U',
      sourcePath: input2.sourcePath,
      sourceSha256: input2.sourceSha256,
      unknownReason: input2.reason,
      payload: null,
    });
  };

  // ---- the axes in the canonical order of §7 ----------------------------------------------------------
  for (const axis of PHASE31_AXIS_ORDER) {
    if (axis === 'trading_calendar') {
      for (const [index, session] of sessions.entries()) {
        yield makeUnit({
          axis,
          symbol: null,
          sessionDate: session,
          adjustType: 'none',
          observationTime: calendar.observationTime,
          effectiveTime: midnight(session),
          valueKind: 'OBSERVED',
          grade: 'C',
          sourcePath: calendarSource.path,
          sourceSha256: calendarSource.sha256,
          unknownReason: null,
          payload: { date: session, isOpen: true, sessionIndex: index + 1 },
        });
      }
      continue;
    }
    if (axis === 'benchmark_b0' || axis === 'benchmark_b1') {
      for (const session of sessions) {
        yield makeUnknown({
          axis,
          symbol: null,
          sessionDate: session,
          adjustType: 'none',
          observationTime: input.inputObservationTime,
          sourcePath: input.physicalDenominator.path,
          sourceSha256: input.physicalDenominator.sha256,
          reason: axis === 'benchmark_b0' ? REASONS.benchmarkB0 : REASONS.benchmarkB1,
        });
      }
      continue;
    }
    if (axis === 'benchmark_p0_diagnostic') {
      for (const session of sessions) {
        const row = benchmarkRows.get(session);
        if (row === undefined) {
          yield makeUnknown({
            axis,
            symbol: null,
            sessionDate: session,
            adjustType: 'none',
            observationTime: benchmark?.observationTime ?? input.inputObservationTime,
            sourcePath: benchmarkSource.path,
            sourceSha256: benchmarkSource.sha256,
            reason: readerAbsentReason(benchmark?.status ?? 'MISSING', 'bar', REASONS.barAbsent),
          });
          continue;
        }
        yield makeUnit({
          axis,
          symbol: null,
          sessionDate: session,
          adjustType: 'none',
          observationTime: benchmark?.observationTime ?? input.inputObservationTime,
          effectiveTime: midnight(session),
          valueKind: 'OBSERVED',
          grade: 'C',
          sourcePath: benchmarkSource.path,
          sourceSha256: benchmarkSource.sha256,
          unknownReason: null,
          payload: {
            date: session,
            open: row.open,
            high: row.high,
            low: row.low,
            close: row.close,
          },
        });
      }
      continue;
    }
    if (axis === 'company_actions') {
      for (const symbol of symbols) {
        const symbolFacts = facts.get(symbol);
        if (symbolFacts === undefined) continue;
        for (const entry of rebuildActions(symbolFacts, input.supplementary)) {
          const source = entry.useSupplementary
            ? {
                path: `${PHASE31_READBACK_EVIDENCE_PREFIX}/supplementary-listing-timing.json`,
                sha256: input.supplementarySha256,
              }
            : entry.envelope === null ? input.physicalDenominator : sourceOfEnvelope(entry.envelope);
          yield makeUnit({
            axis,
            symbol,
            sessionDate: entry.action.sessionDate,
            adjustType: 'none',
            observationTime: entry.observationTime,
            effectiveTime: entry.action.effectiveTime,
            valueKind: entry.action.valueKind,
            grade: entry.action.valueKind === 'OBSERVED' ? 'C' : 'U',
            sourcePath: source.path,
            sourceSha256: source.sha256,
            unknownReason: entry.action.unknownReason,
            payload: entry.action.payload,
            actionKey: entry.action.actionKey,
          });
        }
      }
      continue;
    }
    // ---- the stock axes -------------------------------------------------------------------------
    for (const symbol of symbols) {
      const symbolFacts = facts.get(symbol);
      if (symbolFacts === undefined) continue;
      for (const session of sessions) {
        switch (axis) {
          case 'pit_membership':
            yield makeUnknown({
              axis,
              symbol,
              sessionDate: session,
              adjustType: 'none',
              observationTime: input.inputObservationTime,
              sourcePath: input.universeSeal.path,
              sourceSha256: input.universeSeal.sha256,
              reason: REASONS.pitMembership,
            });
            break;
          case 'industry_classification':
            yield makeUnknown({
              axis,
              symbol,
              sessionDate: session,
              adjustType: 'none',
              observationTime: input.inputObservationTime,
              sourcePath: input.universeSeal.path,
              sourceSha256: input.universeSeal.sha256,
              reason: REASONS.industryClassification,
            });
            break;
          case 'qfq_daily_bars':
          case 'raw_daily_bars': {
            const adjustType = axis === 'qfq_daily_bars' ? 'qfq' : 'raw';
            const rows = adjustType === 'qfq' ? symbolFacts.qfq : symbolFacts.raw;
            const source = adjustType === 'qfq' ? symbolFacts.qfqSource : symbolFacts.rawSource;
            const time = adjustType === 'qfq' ? symbolFacts.qfqTime : symbolFacts.rawTime;
            const row = rows.get(session);
            if (row === undefined) {
              yield makeUnknown({
                axis,
                symbol,
                sessionDate: session,
                adjustType,
                observationTime: time,
                sourcePath: source.path,
                sourceSha256: source.sha256,
                reason: readerAbsentReason(adjustType === 'qfq' ? symbolFacts.qfqStatus : symbolFacts.rawStatus, 'bar', REASONS.barAbsent),
              });
              break;
            }
            yield makeUnit({
              axis,
              symbol,
              sessionDate: session,
              adjustType,
              observationTime: time,
              effectiveTime: midnight(session),
              valueKind: 'OBSERVED',
              grade: 'C',
              sourcePath: source.path,
              sourceSha256: source.sha256,
              unknownReason: null,
              payload: {
                date: session,
                open: row.open,
                high: row.high,
                low: row.low,
                close: row.close,
                volume: row.volume,
              },
            });
            break;
          }
          case 'listing_status': {
            if (symbolFacts.ipo === null) {
              yield makeUnknown({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                observationTime: symbolFacts.listingTime,
                sourcePath: symbolFacts.listingSource.path,
                sourceSha256: symbolFacts.listingSource.sha256,
                reason: readerAbsentReason(symbolFacts.listingStatus, 'listing', REASONS.listingAbsent),
              });
              break;
            }
            const delisted = symbolFacts.out !== null && session > symbolFacts.out;
            const listed = session >= symbolFacts.ipo && !delisted;
            yield makeUnit({
              axis,
              symbol,
              sessionDate: session,
              adjustType: 'none',
              observationTime: symbolFacts.listingTime,
              effectiveTime: midnight(session),
              valueKind: 'DERIVED',
              grade: 'C',
              sourcePath: symbolFacts.listingSource.path,
              sourceSha256: symbolFacts.listingSource.sha256,
              unknownReason: null,
              payload: {
                status: listed ? 'LISTED' : delisted ? 'DELISTED' : 'NOT_YET_LISTED',
                listingDate: symbolFacts.ipo,
                delistingDate: symbolFacts.out,
              },
            });
            break;
          }
          case 'st_risk_warning':
          case 'suspension_resume': {
            const row = symbolFacts.raw.get(session);
            if (row === undefined) {
              yield makeUnknown({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                observationTime: symbolFacts.rawTime,
                sourcePath: symbolFacts.rawSource.path,
                sourceSha256: symbolFacts.rawSource.sha256,
                reason: readerAbsentReason(symbolFacts.rawStatus, 'bar', REASONS.barAbsent),
              });
              break;
            }
            if (axis === 'st_risk_warning') {
              yield makeUnit({
                axis,
                symbol,
                sessionDate: session,
                adjustType: 'none',
                observationTime: symbolFacts.rawTime,
                effectiveTime: midnight(session),
                valueKind: 'OBSERVED',
                grade: 'C',
                sourcePath: symbolFacts.rawSource.path,
                sourceSha256: symbolFacts.rawSource.sha256,
                unknownReason: null,
                payload: {
                  isSt: row.isST === '1',
                  label: row.isST === '1' ? 'ST' : 'NORMAL',
                },
              });
              break;
            }
            yield makeUnit({
              axis,
              symbol,
              sessionDate: session,
              adjustType: 'none',
              observationTime: symbolFacts.rawTime,
              effectiveTime: midnight(session),
              valueKind: 'OBSERVED',
              grade: 'C',
              sourcePath: symbolFacts.rawSource.path,
              sourceSha256: symbolFacts.rawSource.sha256,
              unknownReason: null,
              payload: {
                status: row.tradestatus === '1' ? 'TRADABLE' : 'SUSPENDED',
                allowedActions: row.tradestatus === '1' ? ['buy', 'sell'] : [],
              },
            });
            break;
          }
          default:
            yield makeUnknown({
              axis,
              symbol,
              sessionDate: session,
              adjustType: 'none',
              observationTime: input.inputObservationTime,
              sourcePath: input.physicalDenominator.path,
              sourceSha256: input.physicalDenominator.sha256,
              reason: REASONS.datedRule,
            });
            break;
        }
      }
    }
  }
}

/**
 * Rebuild the company actions of one symbol.
 *
 * The actions are sorted by the session date and by the action key, and the two rows of one
 * event with a different content are a conflict.
 */
function rebuildActions(
  facts: ReadBackSymbolFacts,
  supplementary: ReadonlyMap<
    string,
    { readonly date: string; readonly path: string; readonly sha256: string }
  >,
): readonly {
  readonly action: ReadBackAction;
  readonly observationTime: string;
  readonly envelope: ReadBackEnvelope | null;
  readonly useSupplementary: boolean;
}[] {
  const collected: {
    readonly action: ReadBackAction;
    readonly observationTime: string;
    readonly envelope: ReadBackEnvelope | null;
    readonly useSupplementary: boolean;
  }[] = [];
  for (const [year, group] of [...facts.actions.entries()].sort()) {
    const envelope = group.envelope;
    if (group.status !== 'SUCCESS' && group.status !== 'VERIFIED_EMPTY') {
      collected.push({
        action: {
          actionKey: `${facts.symbol}|${String(year)}|VERIFIED_EMPTY_OR_UNRESOLVED`,
          sessionDate: null,
          effectiveTime: midnight(`${String(year)}-12-31`),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: group.status === 'MISSING' ? REASONS.actionMissing
            : group.status === 'INCOMPLETE' ? REASONS.actionIncomplete : REASONS.actionProviderFailed,
        },
        observationTime: group.observationTime,
        envelope,
        useSupplementary: false,
      });
      continue;
    }
    if (envelope === null) throw new Phase31ContractError('action-evidence', 'successful action group has no response');
    const column = (name: string): number => envelope.fields.indexOf(name);
    const at = (row: readonly string[], name: string): string => {
      const index = column(name);
      return index >= 0 ? (row[index] as string) : '';
    };
    const seen = new Map<string, { readonly action: ReadBackAction; readonly raw: readonly string[] }>();
    const resolved: {
      readonly action: ReadBackAction;
      readonly useSupplementary: boolean;
    }[] = [];
    for (const [rowIndex, row] of envelope.rows.entries()) {
      const announce = strictDate(at(row, 'dividPlanDate'));
      const record = strictDate(at(row, 'dividRegDate'));
      const ex = strictDate(at(row, 'dividOperateDate'));
      const pay = strictDate(at(row, 'dividPayDate'));
      const cashRaw = strictNumber(at(row, 'dividCashPsBeforeTax'));
      const stocksRaw = strictNumber(at(row, 'dividStocksPs'));
      const reserveRaw = strictNumber(at(row, 'dividReserveToStockPs'));
      const cash = cashRaw !== null && cashRaw >= 0 ? cashRaw : null;
      const stocks = stocksRaw !== null && stocksRaw >= 0 ? stocksRaw : null;
      const reserve = reserveRaw !== null && reserveRaw >= 0 ? reserveRaw : null;
      const ratio = stocks !== null && reserve !== null ? stocks + reserve : null;
      const listing = strictDate(at(row, 'dividStockMarketDate'));
      const identityKnown = record !== null && ex !== null;
      const actionId = actionIdentity({
        symbol: facts.symbol,
        reportYear: year,
        recordDate: record,
        exDate: ex,
      });
      const actionKey = identityKnown
        ? `${facts.symbol}|${String(year)}|${actionId}`
        : `${facts.symbol}|${String(year)}|UNRESOLVED_ROW:${String(rowIndex)}`;
      const missing: string[] = [];
      if (announce === null) missing.push('announcementDate');
      if (record === null) missing.push('recordDate');
      if (ex === null) missing.push('exDate');
      if (cash === null) missing.push('cashPerShareBeforeTax');
      if (ratio === null) missing.push('shareRatio');
      const supplementaryRow = supplementary.get(`${facts.symbol}|${String(year)}`);
      const listingDate = listing ?? supplementaryRow?.date ?? null;
      // The supplementary evidence is the source of the event only when the event really
      // uses the listing timing of the supplementary table.
      const useSupplementary = listing === null && supplementaryRow !== undefined;
      let action: ReadBackAction;
      let supplementaryEvidence = false;
      if (missing.length > 0) {
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: ex === null ? midnight(`${String(year)}-12-31`) : midnight(ex),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: `${REASONS.actionUnresolved}:${missing.slice().sort().join(',')}`,
        };
      } else if ((cash as number) === 0 && (ratio as number) === 0) {
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: midnight(ex as string),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: REASONS.actionZero,
        };
      } else if ((cash as number) > 0 && pay === null) {
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: midnight(ex as string),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: `${REASONS.actionUnresolved}:payDate`,
        };
      } else if ((ratio as number) > 0 && listingDate === null) {
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: midnight(ex as string),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: `${REASONS.actionUnresolved}:stockMarketDate`,
        };
      } else if (
        !((announce as string) <= (record as string) && (record as string) < (ex as string))
      ) {
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: midnight(ex as string),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: REASONS.actionDateOrder,
        };
      } else if (pay !== null && pay < (ex as string)) {
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: midnight(ex as string),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: REASONS.actionDateOrder,
        };
      } else if (listingDate !== null && listingDate < (ex as string)) {
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: midnight(ex as string),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: REASONS.actionDateOrder,
        };
        supplementaryEvidence = useSupplementary;
      } else if (
        (cash as number) > 0 &&
        (ratio as number) > 0 &&
        pay !== null &&
        pay !== listingDate
      ) {
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: midnight(ex as string),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: REASONS.actionMultiLeg,
        };
        supplementaryEvidence = useSupplementary;
      } else {
        const actionType =
          (cash as number) > 0
            ? (ratio as number) > 0
              ? 'MIXED'
              : 'CASH_DIVIDEND'
            : 'STOCK_DIVIDEND';
        action = {
          actionKey,
          sessionDate: ex,
          effectiveTime: midnight(ex as string),
          valueKind: 'OBSERVED',
          payload: {
            actionId,
            actionType,
            announcementDate: announce,
            recordDate: record,
            exDate: ex,
            payDate: pay,
            cashPerShare: cash as number,
            shareRatio: ratio as number,
          },
          unknownReason: null,
        };
        supplementaryEvidence = useSupplementary;
      }
      const rawNamedRow = envelope.fields.flatMap((field, position) => [field, row[position] as string]);
      const known = seen.get(actionKey);
      if (known !== undefined) {
        const same =
          known.raw.length === rawNamedRow.length &&
          known.raw.every((value, index) => value === rawNamedRow[index]);
        if (!same) {
          throw new Phase31ContractError(
            'action-conflict',
            `the symbol ${facts.symbol} carries two rows with the identity ${actionKey} and a different content`,
          );
        }
        continue;
      }
      seen.set(actionKey, { action, raw: rawNamedRow });
      resolved.push({ action, useSupplementary: supplementaryEvidence });
    }
    if (resolved.length === 0) {
      collected.push({
        action: {
          actionKey: `${facts.symbol}|${String(year)}|VERIFIED_EMPTY_OR_UNRESOLVED`,
          sessionDate: null,
          effectiveTime: midnight(`${String(year)}-12-31`),
          valueKind: 'UNKNOWN',
          payload: null,
          unknownReason: REASONS.actionEmpty,
        },
        observationTime: group.observationTime,
        envelope,
        useSupplementary: false,
      });
      continue;
    }
    for (const entry of resolved) {
      collected.push({
        action: entry.action,
        observationTime: group.observationTime,
        envelope,
        useSupplementary: entry.useSupplementary,
      });
    }
  }
  collected.sort((left, right) => {
    const leftDate = left.action.sessionDate ?? '';
    const rightDate = right.action.sessionDate ?? '';
    if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
    return left.action.actionKey < right.action.actionKey
      ? -1
      : left.action.actionKey > right.action.actionKey
        ? 1
        : 0;
  });
  return collected;
}

/**
 * Read the sealed candidate and rebuild its facts.
 */
export function phase31ReadBackCandidate(
  input: Phase31ReadBackInput,
): Phase31ReadBackResult {
  const identityViolations: string[] = [];
  const semanticViolations: string[] = [];
  const root = input.publishedPath;

  // ---- the payload file set ------------------------------------------------------------------------
  const observed = walkFiles(root, '').filter(
    (name) =>
      name !== 'SHA256SUMS' &&
      name !== 'candidate-seal.json' &&
      name !== 'payload-manifest.json',
  );
  const observedSorted = [...observed].sort();
  const manifestPath = resolve(root, 'payload-manifest.json');
  let expected: readonly string[] = [];
  if (!existsSync(manifestPath)) {
    identityViolations.push('the sealed package carries no payload manifest');
  } else {
    const manifest = JSON.parse(phase31ReadBoundedText(manifestPath)) as {
      schemaVersion?: unknown;
      files?: readonly { relativePath?: unknown; sha256?: unknown }[];
    };
    if (manifest.schemaVersion !== 'phase31.payload-manifest.v1') {
      identityViolations.push('the payload manifest carries an unknown schema');
    }
    const rows = manifest.files ?? [];
    expected = rows.map((row) => String(row.relativePath));
    for (const row of rows) {
      const relativePath = String(row.relativePath);
      const absolute = resolve(root, relativePath);
      try {
        const digest = fileDigest(absolute);
        if (digest !== String(row.sha256)) {
          identityViolations.push(`the sealed file ${relativePath} carries another digest`);
        }
      } catch {
        identityViolations.push(`the sealed package misses the payload file ${relativePath}`);
      }
    }
  }
  if (observedSorted.length !== expected.length) {
    identityViolations.push(
      `the sealed package carries ${String(observedSorted.length)} payload files instead of ${String(expected.length)}`,
    );
  }
  for (const name of expected) {
    if (!observedSorted.includes(name)) {
      identityViolations.push(`the sealed package misses the payload file ${name}`);
    }
  }

  // ---- the seals -----------------------------------------------------------------------------------
  const sealPaths = [
    'seals/m0-calendar.json',
    'seals/m1-universe.json',
    'seals/p-request-denominator.json',
    'seals/physical-denominator.json',
  ];
  const seals = new Map<string, { readonly fileSha256: string; readonly payload: unknown }>();
  for (const relativePath of sealPaths) {
    try {
      const read = phase31ReadSeal(resolve(root, relativePath));
      seals.set(relativePath, { fileSha256: read.fileSha256, payload: read.seal.payload });
    } catch (error) {
      identityViolations.push(`the seal ${relativePath} is unusable: ${(error as Error).message}`);
    }
  }
  const requestSeal = seals.get('seals/p-request-denominator.json');
  const logicalUnits = (() => {
    const payload = requestSeal?.payload as { readonly logicalUnits?: readonly unknown[] } | undefined;
    return payload?.logicalUnits ?? [];
  })();
  if (logicalUnits.length !== 2601) {
    identityViolations.push(
      `the request denominator seal carries ${String(logicalUnits.length)} logical units`,
    );
  }
  const universeSeal = seals.get('seals/m1-universe.json');
  const universePayload = universeSeal?.payload as
    | { readonly symbols?: readonly { readonly symbol?: unknown }[] }
    | undefined;
  const symbols = (universePayload?.symbols ?? [])
    .map((row) => String(row.symbol ?? ''))
    .sort();
  if (symbols.length !== 100) {
    identityViolations.push(`the universe seal carries ${String(symbols.length)} symbols`);
  }
  let rebuiltRequests: ReturnType<typeof phase31ReadbackRequests> = [];
  try {
    rebuiltRequests = phase31ReadbackRequests(symbols);
    if (phase31CanonicalJson(logicalUnits) !== phase31CanonicalJson(rebuiltRequests)) identityViolations.push('P tuples or their frozen order differ from independent reconstruction');
    const payload = requestSeal?.payload as { logicalUnitCount?: unknown } | undefined;
    if (payload?.logicalUnitCount !== 2601) identityViolations.push('P declared logical count is not 2601');
    const m0 = { logicalId: phase31LogicalId('query_trade_dates', { start_date: '2005-11-01', end_date: '2026-10-28' }),
      method: 'query_trade_dates', args: { start_date: '2005-11-01', end_date: '2026-10-28' },
      window: { start: '2005-11-01', end: '2026-10-28' } };
    if (phase31CanonicalJson(seals.get('seals/m0-calendar.json')?.payload) !== phase31CanonicalJson(m0)) identityViolations.push('M0 tuple or window differs from the frozen calendar request');
  } catch (error) { identityViolations.push(`request denominator cannot be reconstructed: ${String(error)}`); }
  try {
    const boundSymbols = phase31InspectUniverseEvidence({ inputsRoot: resolve(root, 'inputs'),
      m1: universeSeal?.payload, stageId: input.stageId, attempt: input.attempt });
    if (phase31CanonicalJson(boundSymbols) !== phase31CanonicalJson(symbols)) identityViolations.push('M1 symbols differ from the physical authorities');
  } catch (error) { identityViolations.push(`universe source binding failed: ${String(error)}`); }
  const physicalSeal = seals.get('seals/physical-denominator.json');
  // The observation time of the rows without a response is the observation time of the
  // sealed input seal.
  let inputObservationTime = PHASE31_READBACK_INPUT_TIME;
  try {
    const inputSeal = JSON.parse(
      phase31ReadBoundedText(resolve(root, 'inputs', 'input-seal.json')),
    ) as { observationTime?: unknown };
    if (typeof inputSeal.observationTime === 'string') {
      inputObservationTime = inputSeal.observationTime;
    } else {
      identityViolations.push('the sealed input seal carries no observation time');
    }
  } catch {
    identityViolations.push('the sealed package carries no input seal');
  }

  // ---- the source context ----------------------------------------------------------------------------
  // The reader verifies the sealed source context: its own digest, its permissions and the
  // physical digest of every file of the closure that it names.
  try {
    const context = JSON.parse(
      phase31ReadBoundedText(resolve(root, 'source-context.json')),
    ) as Record<string, unknown>;
    phase31AssertSourceContextShape(context, { stageId: input.stageId, attempt: input.attempt, owner: input.attempt === 'CODEX_FIX' ? 'Codex' : 'ClaudeCode' });
    const declared = String(context['contextSha256'] ?? '');
    const body = { ...context };
    delete body['contextSha256'];
    const computed = phase31CanonicalDigest(body);
    if (computed !== declared) {
      identityViolations.push(
        'the sealed source context carries another digest',
      );
    }
    const permissions = (context['permissions'] ?? {}) as Record<string, unknown>;
    for (const [name, value] of Object.entries(permissions)) {
      if (value !== false) {
        identityViolations.push(`the sealed source context carries the capability ${name}`);
      }
    }
    const files = (context['files'] ?? []) as { relativePath?: unknown; sha256?: unknown }[];
    for (const row of files) {
      const relativePath = String(row.relativePath ?? '');
      const absolute = resolve(root, 'source-snapshot', relativePath);
      try {
        const digest = fileDigest(absolute);
        if (digest !== String(row.sha256 ?? '')) {
          identityViolations.push(
            `the sealed closure file ${relativePath} carries another digest`,
          );
        }
      } catch {
        identityViolations.push(`the sealed closure misses the file ${relativePath}`);
      }
    }
    const sourceRoot = resolve(root, 'source-snapshot');
    const declaredPaths = files.map((row) => String(row.relativePath));
    if (phase31CanonicalJson([...declaredPaths].sort()) !== phase31CanonicalJson([...walkFiles(sourceRoot, '')].sort())) identityViolations.push('source/context file set is not exact');
    const closure = phase31EnumerateSourceClosure(sourceRoot, [
      'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acceptance.ts',
      'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/phase.ts',
      'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/phase.ts',
      'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/acceptance.ts',
    ]);
    const baselinePath = resolve(root, 'inputs/preimplementation-manifest.json');
    const baseline = JSON.parse(phase31ReadBoundedText(baselinePath)) as { inputs: { path: string; sha256: string }[] };
    if (fileDigest(baselinePath) !== context['manifestSha256']) identityViolations.push('sealed source baseline does not match source context');
    phase31AssertSourceClosureAllowed(closure, baseline.inputs);
    const sharedHashes = new Map(baseline.inputs.map((row) => [row.path, row.sha256]));
    for (const name of closure) if (name.includes('/risk-frontier/contract/') || name.includes('/risk-frontier/publication/')) {
      if (sharedHashes.get(name) !== fileDigest(resolve(sourceRoot, name))) identityViolations.push(`accepted ER0 primitive ${name} drifted`);
    }
    const requiredPaths = [...closure, ...closure.filter((name) => name.endsWith('.ts')).map((name) => `build/${name.slice('backend/'.length).replace(/\.ts$/u, '.js')}`),
      'build/package.json', 'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-sdk-pagination.py',
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-budget-bootstrap.py'].sort();
    if (phase31CanonicalJson([...declaredPaths].sort()) !== phase31CanonicalJson(requiredPaths)) identityViolations.push('source context differs from the actual transitive entrypoint closure');
    const compilation = JSON.parse(phase31ReadBoundedText(resolve(root, 'inputs/compilation-accounting.json'))) as {
      compilerMode: string; allCompilerWritesPrepaid: boolean; bootstrapSourceSha256: string; compilerFiles: unknown;
      files: { path: string; sha256: string; bytes: number }[]; compilerArguments: string[]; pythonVersion: string };
    const actualCompiler = phase31CompilerFiles('/repo/backend').map((row) => ({ path: row.relativePath, sha256: row.sha256 }));
    if (compilation.compilerMode !== 'compile' || compilation.allCompilerWritesPrepaid !== true ||
        phase31CanonicalJson(compilation.compilerFiles) !== phase31CanonicalJson(actualCompiler) ||
        compilation.bootstrapSourceSha256 !== fileDigest(resolve(sourceRoot, 'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-budget-bootstrap.py'))) identityViolations.push('actual compiler/bootstrap differs from compilation evidence');
    const compiled = new Map(compilation.files.map((row) => [row.path, row]));
    for (const row of files) {
      const name = String(row.relativePath);
      if (!name.startsWith('build/') || !name.endsWith('.js')) continue;
      if (compiled.get(name)?.sha256 !== row.sha256) identityViolations.push(`compiled snapshot ${name} is not the compiler's paid output`);
    }
    const declaredTools = context['toolchain'] as { name: string; version: string; sha256?: string; arguments?: string[] }[];
    const tsTool = declaredTools.find((row) => row.name === 'typescript');
    if (tsTool?.sha256 !== actualCompiler[0]?.sha256 || phase31CanonicalJson(tsTool?.arguments) !== phase31CanonicalJson(compilation.compilerArguments)) identityViolations.push('source context TypeScript executable/arguments disagree with actual compilation');
    if (declaredTools.find((row) => row.name === 'node')?.version !== process.version) identityViolations.push('actual Node runtime differs from source context');
    if (declaredTools.find((row) => row.name === 'python')?.version !== compilation.pythonVersion || !/^3\.[0-9]+\.[0-9]+$/u.test(compilation.pythonVersion)) identityViolations.push('actual Python version is not bound to the paid compiler bootstrap receipt');
    const toolchain = (context['toolchain'] ?? []) as {
      name?: unknown;
      sha256?: unknown;
    }[];
    for (const row of toolchain) {
      if (typeof row.sha256 !== 'string' || row.sha256 === 'UNKNOWN') continue;
      if (!/^[0-9a-f]{64}$/u.test(row.sha256)) {
        identityViolations.push(
          `the sealed toolchain row ${String(row.name)} carries no physical digest`,
        );
      }
    }
  } catch {
    identityViolations.push('the sealed package carries no source context');
  }

  // ---- the raw evidence ----------------------------------------------------------------------------
  const evidenceRoot = resolve(root, PHASE31_READBACK_EVIDENCE_PREFIX);
  let envelopes = 0;
  if (statSync(evidenceRoot).isDirectory()) {
    const names = readdirSync(evidenceRoot).filter((name) => name.endsWith('.json'));
    envelopes = names.length;
    const known = new Set(logicalUnits.map((unit) => (unit as { logicalId?: string }).logicalId));
    const calendarId = phase31LogicalId('query_trade_dates', {
      start_date: '2005-11-01',
      end_date: '2026-10-28',
    });
    for (const name of names) {
      if (name === 'supplementary-listing-timing.json') continue;
      const logicalId = phase31LogicalIdOfFileName(name);
      if (!known.has(logicalId) && logicalId !== calendarId) {
        identityViolations.push(`the sealed evidence carries the unknown logical unit ${logicalId}`);
      }
    }

  } else {
    identityViolations.push('the sealed package carries no raw evidence');
  }

  // ---- the ledger and its bindings --------------------------------------------------------------------
  let ledgerRecords = 0;
  let reservations = 0;
  let completions = 0;
  try {
    const calendar = { method: 'query_trade_dates', args: { start_date: '2005-11-01', end_date: '2026-10-28' } };
    const anchoredHash = (physicalSeal?.payload as { ledgerLastHash?: unknown } | undefined)?.ledgerLastHash;
    if (typeof anchoredHash !== 'string' || !/^[0-9a-f]{64}$/u.test(anchoredHash)) throw new Phase31ContractError('attempt-binding', 'physical denominator lacks a ledger anchor');
    const binding = phase31InspectAttemptEvidence({ rawRoot: evidenceRoot,
      ledgerPath: resolve(root, 'attempt-ledger.jsonl'), budgetPath: resolve(root, 'wire-budget.jsonl'),
      requests: [...rebuiltRequests,
        { ...calendar, logicalId: phase31CanonicalDigest(calendar) }],
      expectedLastHash: anchoredHash });
    ledgerRecords = binding.records; reservations = binding.reservations;
    completions = binding.completions;
  } catch (error) {
    identityViolations.push(`the sealed ledger is unusable: ${(error as Error).message}`);
  }

  try {
    phase31VerifyFactorDiagnostics({ rawRoot: evidenceRoot, reportPath: resolve(root, 'reports/factor-continuity.jsonl'), symbols,
      physicalDenominator: { path: 'seals/physical-denominator.json', sha256: physicalSeal?.fileSha256 ?? '' }, inputObservationTime });
  } catch (error) { identityViolations.push(`factor continuity diagnostic failed: ${String(error)}`); }

  // ---- the semantic rebuild ---------------------------------------------------------------------------
  let rebuiltUnits = 0;
  let sessions = 0;
  let actions = 0;
  let denominator = 0;
  let sourcesVerified = 0;
  let unitFailures = 0;
  let schemaFailures = 0;
  let shardFirstKeys = 0;
  let shardLastKeys = 0;
  const streamComparisons: {
    readonly root: string;
    readonly rows: number;
    readonly identical: boolean;
  }[] = [];

  const supplementaryPath = resolve(evidenceRoot, 'supplementary-listing-timing.json');
  const supplementary = new Map<
    string,
    { readonly date: string; readonly path: string; readonly sha256: string }
  >();
  let supplementarySha256 = '';
  if (existsSync(supplementaryPath)) {
    supplementarySha256 = fileDigest(supplementaryPath);
    const raw = JSON.parse(phase31ReadBoundedText(supplementaryPath)) as {
      rows?: readonly {
        symbol?: unknown;
        reportYear?: unknown;
        stockMarketDate?: unknown;
      }[];
    };
    for (const row of raw.rows ?? []) {
      supplementary.set(`${String(row.symbol)}|${String(row.reportYear)}`, {
        date: String(row.stockMarketDate),
        path: `${PHASE31_READBACK_EVIDENCE_PREFIX}/supplementary-listing-timing.json`,
        sha256: supplementarySha256,
      });
    }
  }

  // ---- the semantic rebuild ---------------------------------------------------------------------------
  // The rebuild is a GENERATOR: the reader never materializes the complete canonical row
  // set and it compares its stream with the two sealed roots row by row.
  const sourceDigests = new Map<string, string>();
  const rootStreams: {
    readonly name: string;
    readonly rows: (() => Record<string, unknown> | null)[];
    readonly index: Phase31ShardIndex | null;
    readonly positions: number[];
  }[] = [];
  for (const [rootName, directory] of [
    ['root-a', 'data-units'],
    ['root-b', 'verifier-data-units'],
  ] as const) {
    const rootPath = resolve(root, rootName);
    const indexPath = resolve(rootPath, directory, 'shard-index.json');
    if (!existsSync(indexPath)) {
      semanticViolations.push(`the sealed root ${rootName} carries no shard index`);
      continue;
    }
    const index = JSON.parse(phase31ReadBoundedText(indexPath)) as Phase31ShardIndex;
    // The rows are pulled one at a time out of the streaming generator: a row is never read
    // twice and the complete stream is never materialized.
    const generator = phase31ShardRowStream(rootPath, directory);
    const pull = (): Record<string, unknown> | null => {
      const next = generator.next();
      return next.done === true ? null : (next.value as Record<string, unknown>);
    };
    rootStreams.push({ name: rootName, rows: [pull], index, positions: [] });
  }

  const generator = phase31RebuildRawUnits({
    rawRoot: evidenceRoot,
    symbols,
    window: { start: '2005-11-01', end: '2026-10-28' },
    inputObservationTime,
    physicalDenominator: {
      path: 'seals/physical-denominator.json',
      sha256: physicalSeal?.fileSha256 ?? '',
    },
    universeSeal: {
      path: 'seals/m1-universe.json',
      sha256: universeSeal?.fileSha256 ?? '',
    },
    supplementary,
    supplementarySha256,
  });

  // The boundary rows of the shards are known before the pass: the index of every shard
  // carries its row count.
  const boundaryKeys = new Map<number, string>();
  for (const state of rootStreams) {
    if (state.index === null) continue;
    let rowIndex = 0;
    for (const shard of state.index.shards) {
      boundaryKeys.set(rowIndex, '');
      boundaryKeys.set(rowIndex + shard.rows - 1, '');
      rowIndex += shard.rows;
    }
  }

  let position = 0;
  const calendarDates: string[] = [];
  let calendarUnits = 0;
  let actionUnits = 0;
  const comparisons: { root: string; rows: number; identical: boolean }[] = [];
  const rootState = rootStreams.map((entry) => ({
    name: entry.name,
    identical: true,
    rows: 0,
    pull: entry.rows[0],
    index: entry.index,
  }));
  try {
    for (const rebuilt of generator) {
      const unit = rebuilt.unit;
      const axis = String(unit['axis']);
      if (axis === 'trading_calendar') { calendarUnits += 1; calendarDates.push(String(unit['sessionDate'])); }
      if (axis === 'company_actions') actionUnits += 1;
      // The identity, the schema and the source of every rebuilt unit.
      const failures = phase31ValidateDataUnit(unit);
      if (failures.length > 0) {
        schemaFailures += 1;
        if (unitFailures < PHASE31_READBACK_MAX_FAILURES) {
          unitFailures += 1;
          semanticViolations.push(
            `the rebuilt unit ${String(unit['unitId'])} is invalid: ${failures.slice(0, 2).join('; ')}`,
          );
        }
      }
      const sourcePath = String(unit['sourcePath']);
      let digest = sourceDigests.get(sourcePath);
      if (digest === undefined) {
        const absolute = resolve(root, sourcePath);
        if (!absolute.startsWith(`${root}/`)) {
          semanticViolations.push(`the rebuilt unit ${String(unit['unitId'])} escapes the package`);
          continue;
        }
        try {
          digest = fileDigest(absolute);
          sourceDigests.set(sourcePath, digest);
        } catch {
          semanticViolations.push(
            `the rebuilt unit ${String(unit['unitId'])} references the missing source ${sourcePath}`,
          );
          continue;
        }
      }
      if (digest !== String(unit['sourceSha256'])) {
        semanticViolations.push(
          `the rebuilt unit ${String(unit['unitId'])} references ${sourcePath} with another digest`,
        );
      } else {
        sourcesVerified += 1;
      }
      // The row by row comparison with the two sealed roots.
      for (const state of rootState) {
        const row = state.pull();
        if (row === null) {
          state.identical = false;
          semanticViolations.push(
            `the sealed root ${state.name} carries fewer rows than the rebuild`,
          );
          continue;
        }
        state.rows += 1;
        if (phase31CanonicalJson(row) !== phase31CanonicalJson(unit)) {
          state.identical = false;
          if (semanticViolations.length < PHASE31_READBACK_MAX_FAILURES) {
            // The diagnostic names the fields that differ: the difference is located
            // without a second pass over the stream.
            const differing = Object.keys(unit)
              .filter((key) => phase31CanonicalJson(row[key]) !== phase31CanonicalJson(unit[key]))
              .sort();
            semanticViolations.push(
              `the sealed root ${state.name} differs from the rebuild at the row ${String(position)} in the fields ${differing.join(',')}`,
            );
          }
        }
      }
      if (boundaryKeys.has(position)) boundaryKeys.set(position, rebuilt.key);
      position += 1;
    }
  } catch (error) {
    semanticViolations.push(`the rebuild of the stream failed: ${(error as Error).message}`);
  }
  rebuiltUnits = position;
  sessions = calendarUnits;
  try { phase31AssertReadbackCalendarCoverage(calendarDates); }
  catch (error) { semanticViolations.push(`main calendar coverage failed: ${String(error)}`); }
  actions = actionUnits;
  denominator = 1104 * sessions + actions;
  if (rebuiltUnits !== denominator) {
    semanticViolations.push(
      `the rebuilt denominator ${String(denominator)} differs from the ${String(rebuiltUnits)} rebuilt units`,
    );
  }
  for (const state of rootState) {
    const extra = state.pull();
    if (extra !== null) {
      state.identical = false;
      semanticViolations.push(`the sealed root ${state.name} carries more rows than the rebuild`);
    }
    comparisons.push({ root: state.name, rows: state.rows, identical: state.identical });
    streamComparisons.push({
      root: state.name,
      rows: state.rows,
      identical: state.identical,
    });
  }
  // The ordering tuples of the shards: the index of the shard and the rows of the shard must
  // describe the same order.
  for (const state of rootState) {
    if (state.index === null) continue;
    let rowIndex = 0;
    for (const shard of state.index.shards) {
      const first = rowIndex;
      const last = rowIndex + shard.rows - 1;
      rowIndex += shard.rows;
      shardFirstKeys += 1;
      shardLastKeys += 1;
      const firstKey = boundaryKeys.get(first) ?? '';
      const lastKey = boundaryKeys.get(last) ?? '';
      if (shard.firstKey !== firstKey) {
        semanticViolations.push(
          `the sealed shard ${shard.relativePath} of ${state.name} carries another first tuple`,
        );
      }
      if (shard.lastKey !== lastKey) {
        semanticViolations.push(
          `the sealed shard ${shard.relativePath} of ${state.name} carries another last tuple`,
        );
      }
    }
  }

  // ---- the two roots of the sealed package ------------------------------------------------------------
  try {
    const producerReport = JSON.parse(
      phase31ReadBoundedText(resolve(root, 'reports', 'producer-phase.json')),
    ) as { processId?: number };
    const verifierReport = JSON.parse(
      phase31ReadBoundedText(resolve(root, 'reports', 'verifier-phase.json')),
    ) as { processId?: number };
    const left = phase31ReadRootSummary(
      resolve(root, 'root-a'),
      'data-units',
      producerReport.processId ?? 0,
    );
    const right = phase31ReadRootSummary(
      resolve(root, 'root-b'),
      'verifier-data-units',
      verifierReport.processId ?? 0,
    );
    for (const failure of phase31CompareIndependentRoots(left, right)) {
      identityViolations.push(failure);
    }
  } catch (error) {
    identityViolations.push(`the two sealed roots cannot be compared: ${(error as Error).message}`);
  }

  const violations = [...identityViolations, ...semanticViolations];
  return {
    ok: violations.length === 0,
    identityViolations,
    semanticViolations,
    violations,
    units: rebuiltUnits,
    rebuiltUnits,
    sessions,
    actions,
    denominator,
    envelopes,
    logicalUnits: logicalUnits.length,
    ledgerRecords,
    reservations,
    completions,
    sourcesVerified,
    unitFailures,
    schemaFailures,
    shardFirstKeys,
    shardLastKeys,
    streamComparisons,
  };
}

/** The observation time of the sealed input of the read-back. */
const PHASE31_READBACK_INPUT_TIME = '2026-11-05T00:00:00.000Z';

/**
 * The digest of the canonical bytes of one value, exposed for the reports.
 */
export function phase31ReadBackDigest(value: unknown): string {
  return phase31CanonicalDigest(value);
}

/**
 * The schema version of one seal, exposed for the reports.
 */
export const PHASE31_READBACK_SEAL_SCHEMA = PHASE31_SEAL_SCHEMA;
