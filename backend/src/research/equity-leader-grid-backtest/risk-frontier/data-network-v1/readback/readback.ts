/**
 * PHASE31B-PROVIDER-BOUNDARY — the THIRD, INDEPENDENT read-back.
 *
 * The read-back is a separate process with its own mount, PID and network namespace. It
 * never imports the producer or the verifier of this stage. It reads the retained protocol
 * bytes, it rebuilds the request denominator with its OWN construction, it derives the
 * complete set of canonical units from the evidence and it compares BOTH roots with its own
 * derivation.
 *
 * A producer and a verifier that are wrong together therefore fail: the read-back does not
 * compare the two roots with each other, it compares both of them with its own
 * reconstruction. It also verifies the causal chain of every attempt: the durable
 * reservation, the wire bytes of the page and the completion that carries the physical
 * digest of the envelope.
 */

import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  PHASE31B_MODULE_VERSION,
  PHASE31B_PACKAGE_VERSION,
  PHASE31B_SOFTWARE_MANIFEST_SHA256,
  Phase31BError,
  phase31bCanonicalDigest,
  phase31bCanonicalJson,
} from '../contracts.js';
import { phase31bEvidencePath, phase31bBoundedLines, phase31bReadBoundedBytes, phase31bPhysicalFileSha256, phase31bReadBoundedText } from '../io.js';
import { phase31bEnvelopeContentDigest, phase31bValidateLoadedEnvelope } from '../envelope.js';
import { thirdPlan, thirdProbes, thirdUniverse } from './plan.js';
import { phase31bVerifyRequestCrc, phase31bReadResponseFrame, phase31bProjectSdkString } from '../wire.js';

/** The unknown reasons of the frozen contract. */
const UNKNOWN_REASONS = Object.freeze({
  pitMembership: 'historical_pit_leader_membership_authority_missing',
  industryClassification: 'historical_industry_classification_authority_missing',
  benchmarkB0: 'official_b0_ohlc_authority_missing',
  benchmarkB1: 'target_specific_official_b1_identity_missing',
  datedRule: 'dated_rule_authority_missing',
  barAbsent: 'bar_row_absent_for_session',
  listingAbsent: 'listing_date_authority_missing',
  actionEmpty: 'company_action_verified_empty_or_unresolved',
  actionUnresolved: 'company_action_required_fields_missing',
  actionZero: 'company_action_zero_event',
  actionProviderFailed: 'company_action_provider_response_failed',
  actionMissing: 'company_action_provider_response_missing',
  actionIncomplete: 'company_action_provider_response_incomplete',
});

/** The separator of the protocol. */

/** The identity of one canonical unit. */
interface UnitIdentity {
  readonly axis: string;
  readonly symbol: string | null;
  readonly sessionDate: string | null;
  readonly adjustType: string;
  readonly actionKey: string | null;
}

/** One derived unit of the read-back. */
interface DerivedUnit {
  readonly identity: UnitIdentity;
  readonly valueKind: string;
  readonly grade: string;
  readonly unknownReason: string | null;
  readonly payload: Record<string, unknown> | null;
  readonly sourcePath: string | null;
  readonly sourceSha256: string | null;
  readonly observationTime: string | null;
  readonly effectiveTime: string | null;
}

/** The outcome of the read-back. */
export interface Phase31BReadbackResult {
  readonly ok: boolean;
  readonly findings: readonly string[];
  readonly envelopeCount: number;
  readonly wireCount: number;
  readonly ledgerRecords: number;
  readonly sessionCount: number;
  readonly symbolCount: number;
  readonly producerRows: number;
  readonly verifierRows: number;
  readonly denominatorUnits: number;
  readonly derivedUnits: number;
  readonly observedUnitsChecked: number;
  readonly axisCounts: Readonly<Record<string, number>>;
  readonly denominatorDigest: string;
}

/** The parameters of the read-back. */
export interface Phase31BReadbackInput {
  readonly envelopeRoot: string;
  readonly transportRoot: string;
  readonly wireRoot: string;
  readonly ledgerPath: string;
  readonly producerRoot: string;
  readonly verifierRoot: string;
  readonly universePath: string;
  readonly window: { readonly start: string; readonly end: string };
}

/** The midnight of a session, as the frozen contract defines it. */
function midnight(date: string): string {
  return `${date}T00:00:00+08:00`;
}

/** The identity digest of one unit. */
function unitIdOf(identity: UnitIdentity): string {
  return phase31bCanonicalDigest({
    axis: identity.axis,
    symbol: identity.symbol,
    sessionDate: identity.sessionDate,
    adjustType: identity.adjustType,
    actionKey: identity.actionKey,
  });
}

/** The reason of an absent bar or listing. */
function absentReason(kind: 'bar' | 'listing', status: string, ordinary: string): string {
  if (status === 'MISSING') return `${kind}_provider_response_missing`;
  if (status === 'FAILED') return `${kind}_provider_response_failed`;
  if (status === 'INCOMPLETE') return `${kind}_provider_response_incomplete`;
  return ordinary;
}

/** One bar of the read-back. */
interface Bar {
  readonly date: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly isST: string;
  readonly tradeStatus: string;
}

/** One report year of the actions of a symbol. */
interface ActionGroup {
  readonly status: string;
  readonly observationTime: string;
  readonly source: { path: string; sha256: string } | null;
  readonly rows: readonly string[][];
  readonly fields: readonly string[];
}

/** The facts of one symbol, as the read-back derives them. */
interface SymbolFacts {
  listingStatus: string;
  ipoDate: string | null;
  outDate: string | null;
  listingObservationTime: string;
  listingSource: { path: string; sha256: string } | null;
  rawStatus: string;
  rawObservationTime: string;
  rawSource: { path: string; sha256: string } | null;
  qfqStatus: string;
  qfqObservationTime: string;
  qfqSource: { path: string; sha256: string } | null;
  readonly raw: Map<string, Bar>;
  readonly qfq: Map<string, Bar>;
  readonly actions: Map<number, ActionGroup>;
}

/** The facts of a symbol before the evidence is read. */
function emptyFacts(): SymbolFacts {
  return {
    listingStatus: 'MISSING',
    ipoDate: null,
    outDate: null,
    listingObservationTime: '',
    listingSource: null,
    rawStatus: 'MISSING',
    rawObservationTime: '',
    rawSource: null,
    qfqStatus: 'MISSING',
    qfqObservationTime: '',
    qfqSource: null,
    raw: new Map(),
    qfq: new Map(),
    actions: new Map(),
  };
}

/** The rows of a canonical stream, read back one line at a time. */
function* streamRows(root: string, directory: string): Generator<Record<string, unknown>> {
  const indexPath = resolve(root, directory, 'shard-index.json');
  const index = JSON.parse(phase31bReadBoundedText(indexPath, 1024 * 1024)) as {
    indexSha256:string; totalBytes:number; totalRows:number; shardCount:number;
    shards: { relativePath: string; sha256: string; bytes: number; rows: number }[];
  };
  const body: Record<string,unknown>={...index}; delete body['indexSha256'];
  if (phase31bCanonicalDigest(body) !== index.indexSha256 || index.shards.length !== index.shardCount) throw new Phase31BError('readback','canonical shard index digest/count mismatch');
  let totalRows=0; let totalBytes=0;
  for (const [position,shard] of index.shards.entries()) {
    if (shard.relativePath !== `part-${String(position).padStart(6,'0')}.jsonl`) throw new Phase31BError('readback','shard path/sequence mismatch');
    let actualRows=0; let actualBytes=0;
    const path = resolve(root, directory, shard.relativePath);
    const digest = phase31bPhysicalFileSha256(path, 64 * 1024 * 1024);
    if (digest !== shard.sha256) {
      throw new Phase31BError('readback', `the shard ${shard.relativePath} carries another digest`);
    }
    for (const line of phase31bBoundedLines(path, 1024 * 1024, 64 * 1024 * 1024)) {
      if (line.length === 0) throw new Phase31BError('readback','empty canonical row');
      actualRows++; actualBytes += Buffer.byteLength(line,'utf8')+1;
      yield JSON.parse(line) as Record<string, unknown>;
    }
    if(actualRows!==shard.rows || actualBytes!==shard.bytes) throw new Phase31BError('readback','shard row/byte count mismatch');
    totalRows+=actualRows; totalBytes+=actualBytes;
  }
  if(totalRows!==index.totalRows || totalBytes!==index.totalBytes) throw new Phase31BError('readback','canonical index totals mismatch');
}

/** The number of the column of a header. */
function columnIndex(fields: readonly string[], name: string): number {
  return fields.indexOf(name);
}

/** Parse one bar row of the read-back. */
function parseBar(fields: readonly string[], row: readonly string[]): Bar | null {
  const date = row[columnIndex(fields, 'date')];
  const open = Number(row[columnIndex(fields, 'open')]);
  const high = Number(row[columnIndex(fields, 'high')]);
  const low = Number(row[columnIndex(fields, 'low')]);
  const close = Number(row[columnIndex(fields, 'close')]);
  const volume = Number(row[columnIndex(fields, 'volume')]);
  if (date === undefined || !Number.isFinite(open) || !Number.isFinite(high) ||
      !Number.isFinite(low) || !Number.isFinite(close) || !Number.isFinite(volume)) {
    return null;
  }
  return {
    date,
    open,
    high,
    low,
    close,
    volume,
    isST: row[columnIndex(fields, 'isST')] ?? '',
    tradeStatus: row[columnIndex(fields, 'tradestatus')] ?? '',
  };
}

/** A date of the evidence, or null. */
function parseDate(value: string | undefined): string | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return null;
  const parsed = new Date(text + 'T00:00:00Z');
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0,10) !== text) return null;
  return text;
}

/** A number of the evidence, or null. */
function parseNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (!/^-?\d+(\.\d+)?$/u.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/** One action candidate of the read-back. */
interface ActionCandidate {
  readonly actionKey: string;
  readonly sessionDate: string | null;
  readonly valueKind: string;
  readonly unknownReason: string | null;
  readonly payload: Record<string, unknown> | null;
  readonly effectiveTime: string;
}

/**
 * Parse the action candidates of one report year.
 *
 * The parser is the read-back's own: it reads the original provider rows and it derives the
 * identity, the kind and the value of every event without the producer's parser.
 */
function parseActionCandidates(
  symbol: string,
  fields: readonly string[],
  rows: readonly string[][],
  year: number,
): ActionCandidate[] {
  const candidates: ActionCandidate[] = [];
  const actionRows = new Map<string,string>();
  for (const [index, row] of rows.entries()) {
    const announcement = parseDate(row[columnIndex(fields, 'dividPlanDate')]);
    const record = parseDate(row[columnIndex(fields, 'dividRegDate')]);
    const ex = parseDate(row[columnIndex(fields, 'dividOperateDate')]);
    const pay = parseDate(row[columnIndex(fields, 'dividPayDate')]);
    const stockDate = parseDate(row[columnIndex(fields, 'dividStockMarketDate')]);
    const rawCash = parseNumber(row[columnIndex(fields, 'dividCashPsBeforeTax')]);
    const cash = rawCash !== null && rawCash >= 0 ? rawCash : null;
    const stocks = parseNumber(row[columnIndex(fields, 'dividStocksPs')]);
    const reserve = parseNumber(row[columnIndex(fields, 'dividReserveToStockPs')]);
    const shareRatio = (stocks !== null && stocks >= 0 && reserve !== null && reserve >= 0)
      ? stocks + reserve
      : null;
    const identityKnown = record !== null && ex !== null;
    const actionId = phase31bCanonicalDigest({
      symbol,
      reportYear: year,
      recordDate: record,
      exDate: ex,
    });
    const actionKey = identityKnown
      ? `${symbol}|${String(year)}|${actionId}`
      : `${symbol}|${String(year)}|UNRESOLVED_ROW:${String(index)}`;
    const oldRow = actionRows.get(actionKey);
    if (oldRow !== undefined) {
      if (oldRow !== phase31bCanonicalJson(row)) throw new Phase31BError('readback','conflicting duplicate action');
      continue;
    }
    actionRows.set(actionKey,phase31bCanonicalJson(row));
    const missing: string[] = [];
    if (announcement === null) missing.push('announcementDate');
    if (record === null) missing.push('recordDate');
    if (ex === null) missing.push('exDate');
    if (cash === null) missing.push('cashPerShareBeforeTax');
    if (shareRatio === null) missing.push('shareRatio');
    const effectiveTime = ex === null ? midnight(`${String(year)}-12-31`) : midnight(ex);
    if (missing.length > 0) {
      candidates.push({
        actionKey,
        sessionDate: ex,
        valueKind: 'UNKNOWN',
        unknownReason: `${UNKNOWN_REASONS.actionUnresolved}:${missing.slice().sort().join(',')}`,
        payload: null,
        effectiveTime,
      });
      continue;
    }
    const hasCash = (cash as number) > 0;
    const hasShare = (shareRatio as number) > 0;
    if (!hasCash && !hasShare) {
      candidates.push({
        actionKey,
        sessionDate: ex,
        valueKind: 'UNKNOWN',
        unknownReason: UNKNOWN_REASONS.actionZero,
        payload: null,
        effectiveTime,
      });
      continue;
    }
    let timingReason: string | null = null;
    if (hasCash && pay === null) timingReason = UNKNOWN_REASONS.actionUnresolved + ':payDate';
    else if (hasShare && stockDate === null) timingReason = UNKNOWN_REASONS.actionUnresolved + ':stockMarketDate';
    else if (!((announcement as string) <= (record as string) && (record as string) < (ex as string)) ||
      (pay !== null && pay < (ex as string)) || (stockDate !== null && stockDate < (ex as string))) timingReason = 'company_action_date_order_invalid';
    else if (hasCash && hasShare && pay !== stockDate) timingReason = 'company_action_multi_leg_timing_not_representable';
    if (timingReason !== null) {
      candidates.push({actionKey, sessionDate: ex, valueKind:'UNKNOWN',unknownReason:timingReason,payload:null,effectiveTime});
      continue;
    }
    candidates.push({
      actionKey,
      sessionDate: ex,
      valueKind: 'OBSERVED',
      unknownReason: null,
      payload: {
        actionId,
        actionType: hasCash && hasShare ? 'MIXED' : hasShare ? 'STOCK_DIVIDEND' : 'CASH_DIVIDEND',
        payDate: pay,
        cashPerShare: cash,
        shareRatio,
        exDate: ex,
        recordDate: record,
        announcementDate: announcement,
      },
      effectiveTime,
    });
  }
  return candidates;
}

/**
 * Execute the third read-back.
 */
export function phase31bReadback(input: Phase31BReadbackInput): Phase31BReadbackResult {
  const findings: string[] = [];

  // ---- the denominator, rebuilt with its own construction ------------------------------------
  const universe = thirdUniverse(input.universePath);
  const symbols = universe.map((entry) => entry.symbol);
  const planUnits = thirdPlan(universe);
  const probeUnits = thirdProbes();
  const denominatorIds = new Set(planUnits.map((unit) => unit.logicalId));
  const probeIds = new Set(probeUnits.map((unit) => unit.logicalId));
  const calendarArgs = { start_date: '2005-11-01', end_date: '2026-10-28' };
  const calendarLogicalId = phase31bCanonicalDigest({method:'query_trade_dates',args:calendarArgs});
  probeIds.add(calendarLogicalId);
  const planned = new Map([...planUnits,...probeUnits,{logicalId:calendarLogicalId,method:'query_trade_dates',args:calendarArgs}].map((u) => [u.logicalId,u]));
  const denominatorDigest = phase31bCanonicalDigest({
    denominatorCount: planUnits.length,
    logicalIds: [...denominatorIds].sort(),
  });

  // ---- the evidence ------------------------------------------------------------------------------
  const envelopeFiles = readdirSync(input.envelopeRoot).filter((name) => name.endsWith('.json')).sort();
  const symbolFiles = new Map<string, string[]>();
  let calendarSource: {path: string; sha256: string} | null = null;
  let inputObservationTime = '';
  const chosenLogicalIds = new Set<string>();
  const calendarRows: { date: string; open: string }[] = [];
  let benchmarkStatus = 'MISSING';
  let benchmarkObservationTime = '';
  let benchmarkSource: { path: string; sha256: string } | null = null;
  const benchmarkBars = new Map<string, Bar>();
  const seenLogicalIds = new Set<string>();
  const firstContents = new Map<string,string>();
  const expectedClassifications = new Map<string,{type:string;content:string;first:string}>();
  let wireCount = 0;

  for (const file of envelopeFiles) {
    const absolute = resolve(input.envelopeRoot, file);
    const raw = JSON.parse(phase31bReadBoundedText(absolute, 32 * 1024 * 1024)) as Record<string, unknown>;
    const failures = phase31bValidateLoadedEnvelope(raw, {
      softwareManifestSha256: PHASE31B_SOFTWARE_MANIFEST_SHA256,
      packageVersion: PHASE31B_PACKAGE_VERSION,
      moduleVersion: PHASE31B_MODULE_VERSION,
      transportDigestOf: (relativePath: string): string | null => {
        try {
          return phase31bPhysicalFileSha256(phase31bEvidencePath(input.envelopeRoot, relativePath), 1024 * 1024);
        } catch {
          return null;
        }
      },
    });
    if (failures.length > 0) {
      findings.push(`the envelope ${file} is refused: ${failures.join('; ')}`);
      continue;
    }
    const logicalId = String(raw['logicalId']);
    seenLogicalIds.add(logicalId);
    const method = String(raw['method']);
    const args = raw['args'] as Record<string, unknown>;
    const ownUnit = planned.get(logicalId);
    if (ownUnit === undefined || ownUnit.method !== method || phase31bCanonicalJson(ownUnit.args) !== phase31bCanonicalJson(args)) throw new Phase31BError('readback','envelope is outside independent request denominator');
    const fields = raw['fields'] as string[];
    const rows = raw['rows'] as string[][];
    const status = String(raw['status']);
    const observationTime = String(raw['completedAt']);
    const sourcePath = `evidence/envelopes/${file}`;
    const sourceSha256 = phase31bPhysicalFileSha256(absolute, 32 * 1024 * 1024);

    const recomputed = phase31bEnvelopeContentDigest({
      method,
      args,
      fields,
      rows,
      status,
      errorCode: String(raw['errorCode']),
    });
    if (recomputed !== raw['responseContentSha256']) {
      findings.push(`the envelope ${file} carries a content digest that does not match its content`);
    }

    const pages = raw['pages'] as {
      pageNumber: number;
      rowCount: number;
      complete: boolean;
      errorCode: string;
      transportEvidencePath: string;
      transportEvidenceSha256: string;
    }[];
    const wireRows: string[][] = [];
    let wireFields: string[] | null = null;
    for (const page of pages) {
      const transportPath = phase31bEvidencePath(input.envelopeRoot, page.transportEvidencePath);
      const transport = JSON.parse(phase31bReadBoundedText(transportPath, 1024 * 1024)) as Record<string, unknown>;
      if (phase31bPhysicalFileSha256(transportPath, 1024 * 1024) !== page.transportEvidenceSha256) throw new Phase31BError('readback','transport digest mismatch');
      if (transport['logicalId'] !== logicalId || transport['attemptId'] !== raw['attemptId'] || transport['pageNumber'] !== page.pageNumber) throw new Phase31BError('readback','page belongs to another logical attempt');
      const requestPath = phase31bEvidencePath(input.envelopeRoot, String(transport['requestBytesPath']));
      const responsePath = phase31bEvidencePath(input.envelopeRoot, String(transport['responseBytesPath']));
      const request = phase31bReadBoundedBytes(requestPath, 1024 * 1024);
      const response = phase31bReadBoundedBytes(responsePath, 16 * 1024 * 1024);
      if (phase31bPhysicalFileSha256(requestPath,1024*1024) !== transport['requestBytesSha256'] ||
          phase31bPhysicalFileSha256(responsePath,16*1024*1024) !== transport['responseBytesSha256']) throw new Phase31BError('readback','wire digest mismatch');
      wireCount += 1;
      const parsedRequest = phase31bVerifyRequestCrc(request);
      const prefix = [method, 'anonymous', String(page.pageNumber), '10000'];
      const suffix = method === 'query_stock_basic' ? [args['code'], ''] :
        method === 'query_trade_dates' ? [args['start_date'],args['end_date']] :
        method === 'query_adjust_factor' ? [args['code'],args['start_date'],args['end_date']] :
        method === 'query_dividend_data' ? [args['code'],args['year'],args['yearType']] :
        [args['code'],args['fields'],args['start_date'],args['end_date'],args['frequency'],args['adjustflag']];
      if (parsedRequest.body !== [...prefix,...suffix].join('\x01')) throw new Phase31BError('readback','wire request does not match frozen method/args/page');
      const projection = phase31bProjectSdkString(phase31bReadResponseFrame(response).sdkBody, method);
      if (projection.errorCode !== (page.errorCode || '0') || Number(projection.pageNumber) !== page.pageNumber) throw new Phase31BError('readback','wire page/error mismatch');
      const document = JSON.parse(projection.rowsJson) as {record: string[][]};
      if (!Array.isArray(document.record) || document.record.length !== page.rowCount) throw new Phase31BError('readback','wire row count mismatch');
      const currentFields = projection.fields.split(',');
      if (projection.errorCode === '0' && wireFields !== null && phase31bCanonicalJson(wireFields) !== phase31bCanonicalJson(currentFields)) throw new Phase31BError('readback','wire field drift');
      if(projection.errorCode === '0') wireFields = currentFields;
      wireRows.push(...document.record);
      if (String(transport['reservationId'] ?? '') === '') throw new Phase31BError('readback','missing reservation');
    }
    if ((status === 'SUCCESS' || status === 'VERIFIED_EMPTY') &&
        (phase31bCanonicalJson(wireRows) !== phase31bCanonicalJson(rows) || phase31bCanonicalJson(wireFields) !== phase31bCanonicalJson(fields))) {
      throw new Phase31BError('readback','retained wire differs from envelope');
    }

    if (status==='SUCCESS' || status==='VERIFIED_EMPTY') {
      const content=String(raw['responseContentSha256']);
      const first=firstContents.get(logicalId);
      if(first===undefined) firstContents.set(logicalId,content);
      else expectedClassifications.set(String(raw['attemptId']),{type:first===content?'REUSE':'CONFLICT',content,first});
    }
    if (denominatorIds.has(logicalId) && method === 'query_history_k_data_plus' && status === 'SUCCESS') {
      let previousDate = '';
      for (const row of rows) {
        const bar = parseBar(fields,row);
        if (bar === null || parseDate(bar.date) === null || bar.open<=0 || bar.high<=0 || bar.low<=0 || bar.close<=0 || bar.volume<0 ||
          bar.low>Math.min(bar.open,bar.close) || bar.high<Math.max(bar.open,bar.close) || bar.low>bar.high || bar.date <= previousDate || bar.date < input.window.start || bar.date > input.window.end ||
          row[columnIndex(fields,'code')] !== args['code'] || row[columnIndex(fields,'adjustflag')] !== args['adjustflag'] ||
          !['0','1'].includes(bar.isST) || !['0','1'].includes(bar.tradeStatus)) throw new Phase31BError('readback','bar code/basis/date/value mismatch');
        previousDate = bar.date;
      }
    }
    if (chosenLogicalIds.has(logicalId)) continue;
    if (status === 'SUCCESS' || status === 'VERIFIED_EMPTY') chosenLogicalIds.add(logicalId);
    if (method === 'query_trade_dates') {
      calendarSource = {path: sourcePath, sha256: sourceSha256};
      inputObservationTime = observationTime;
      const dateIndex = columnIndex(fields, 'calendar_date');
      const openIndex = columnIndex(fields, 'is_trading_day');
      if (dateIndex < 0 || openIndex < 0) {
        findings.push(`the calendar envelope ${file} lacks a column`);
      } else {
        for (const row of rows) {
          calendarRows.push({ date: row[dateIndex] as string, open: row[openIndex] as string });
        }
      }
      continue;
    }
    const code = typeof args['code'] === 'string' ? args['code'] : '';
    if (code === 'sh.000300') {
      benchmarkStatus = status;
      benchmarkObservationTime = observationTime;
      benchmarkSource = { path: sourcePath, sha256: sourceSha256 };
      for (const row of status === 'SUCCESS' ? rows : []) {
        const bar = parseBar(fields, row);
        if (bar !== null) benchmarkBars.set(bar.date, bar);
      }
      continue;
    }
    const symbol = code.replace(/^(sh|sz)\./u, '');
    const files = symbolFiles.get(symbol) ?? [];
    files.push(file);
    symbolFiles.set(symbol, files);
  }
  function loadFacts(symbol: string): SymbolFacts {
    const target = emptyFacts();
    let cacheBytes = 0;
    for (const file of symbolFiles.get(symbol) ?? []) {
      const absolute = resolve(input.envelopeRoot, file);
      const text = phase31bReadBoundedText(absolute, 32 * 1024 * 1024);
      cacheBytes += Buffer.byteLength(text);
      if (cacheBytes > 32 * 1024 * 1024) throw new Phase31BError('readback','symbol cache exceeded 32 MiB');
      const raw = JSON.parse(text) as Record<string, unknown>;
      const args = raw['args'] as Record<string, unknown>;
      const method = String(raw['method']);
      const fields = raw['fields'] as string[];
      const rows = raw['rows'] as string[][];
      const status = String(raw['status']);
      const observationTime = String(raw['completedAt']);
      const sourcePath = `evidence/envelopes/${file}`;
      const sourceSha256 = phase31bPhysicalFileSha256(absolute,32*1024*1024);

    if (method === 'query_stock_basic') {
      target.listingStatus = status;
      target.listingObservationTime = observationTime;
      target.listingSource = { path: sourcePath, sha256: sourceSha256 };
      const ipoIndex = columnIndex(fields, 'ipoDate');
      const outIndex = columnIndex(fields, 'outDate');
      const first = status === 'SUCCESS' ? rows[0] : undefined;
      if (first !== undefined && ipoIndex >= 0 && outIndex >= 0) {
        target.ipoDate = parseDate(first[ipoIndex]);
        target.outDate = parseDate(first[outIndex]);
      }
      continue;
    }
    if (method === 'query_history_k_data_plus') {
      const adjustflag = String(args['adjustflag']);
      const parsed = new Map<string, Bar>();
      for (const row of status === 'SUCCESS' ? rows : []) {
        const bar = parseBar(fields, row);
        if (bar !== null) parsed.set(bar.date, bar);
      }
      if (adjustflag === '3') {
        target.rawStatus = status;
        target.rawObservationTime = observationTime;
        target.rawSource = { path: sourcePath, sha256: sourceSha256 };
        for (const [date, bar] of parsed) target.raw.set(date, bar);
      } else if (adjustflag === '2') {
        target.qfqStatus = status;
        target.qfqObservationTime = observationTime;
        target.qfqSource = { path: sourcePath, sha256: sourceSha256 };
        for (const [date, bar] of parsed) target.qfq.set(date, bar);
      }
      continue;
    }
    if (method === 'query_dividend_data') {
      const year = Number(args['year']);
      target.actions.set(year, {
        status,
        observationTime,
        source: { path: sourcePath, sha256: sourceSha256 },
        rows,
        fields,
      });
    }
    }
    return target;
  }

  // ---- the sessions of the evidence ----------------------------------------------------------------
  let previousCalendarDate='';
  for(const row of calendarRows) {
    if(parseDate(row.date)===null || row.date<=previousCalendarDate || row.date<input.window.start || row.date>input.window.end || !['0','1'].includes(row.open)) throw new Phase31BError('readback','calendar date/order/open mismatch');
    previousCalendarDate=row.date;
  }
  const sessions = calendarRows
    .filter((row) => row.open === '1')
    .map((row) => row.date)
    .sort();

  // ---- the derived units ------------------------------------------------------------------------------
  const jobRoot = resolve(input.envelopeRoot, '../..');
  const physicalReference = {path: 'seals/physical-denominator.json', sha256: phase31bPhysicalFileSha256(resolve(jobRoot,'seals/physical-denominator.json'),1024*1024)};
  const universeReference = {path: 'seals/m1-universe.json', sha256: phase31bPhysicalFileSha256(resolve(jobRoot,'seals/m1-universe.json'),1024*1024)};
  function derive(symbolToLoad: string | null): Map<string, DerivedUnit> {
  const derived = new Map<string, DerivedUnit>();
  const put = (unit: DerivedUnit): void => {
    const axis = unit.identity.axis;
    const fallback = axis === 'pit_membership' || axis === 'industry_classification' ? universeReference : physicalReference;
    const reference = axis === 'trading_calendar' ? calendarSource : fallback;
    derived.set(unitIdOf(unit.identity), {
      ...unit, sourcePath: unit.sourcePath ?? reference?.path ?? null,
      sourceSha256: unit.sourceSha256 ?? reference?.sha256 ?? null,
      observationTime: unit.observationTime ?? inputObservationTime,
    });
  };
  let sessionIndex = 0;
  for (const session of sessions) {
    sessionIndex += 1;
    put({
      identity: { axis: 'trading_calendar', symbol: null, sessionDate: session, adjustType: 'none', actionKey: null },
      valueKind: 'OBSERVED',
      grade: 'C',
      unknownReason: null,
      payload: { date: session, isOpen: true, sessionIndex },
      sourcePath: null,
      sourceSha256: null,
      observationTime: null,
      effectiveTime: midnight(session),
    });
  }
  for (const axis of ['benchmark_b0', 'benchmark_b1'] as const) {
    for (const session of sessions) {
      put({
        identity: { axis, symbol: null, sessionDate: session, adjustType: 'none', actionKey: null },
        valueKind: 'UNKNOWN',
        grade: 'U',
        unknownReason: axis === 'benchmark_b0' ? UNKNOWN_REASONS.benchmarkB0 : UNKNOWN_REASONS.benchmarkB1,
        payload: null,
        sourcePath: null,
        sourceSha256: null,
        observationTime: null,
        effectiveTime: midnight(session),
      });
    }
  }
  for (const symbol of symbolToLoad === null ? [] : [symbolToLoad]) {
    const bundle = loadFacts(symbol);
    const barsOf = (adjustType: 'raw' | 'qfq'): Map<string, Bar> =>
      (adjustType === 'raw' ? bundle.raw : bundle.qfq);
    const statusOf = (adjustType: 'raw' | 'qfq'): string =>
      (adjustType === 'raw' ? bundle.rawStatus : bundle.qfqStatus);
    const observationOf = (adjustType: 'raw' | 'qfq'): string =>
      (adjustType === 'raw' ? bundle.rawObservationTime : bundle.qfqObservationTime);
    const sourceOf = (adjustType: 'raw' | 'qfq'): { path: string; sha256: string } | null =>
      (adjustType === 'raw' ? bundle.rawSource : bundle.qfqSource);
    for (const session of sessions) {
      const benchmarkBar = benchmarkBars.get(session);
      put({
        identity: { axis: 'benchmark_p0_diagnostic', symbol: null, sessionDate: session, adjustType: 'none', actionKey: null },
        valueKind: benchmarkBar === undefined ? 'UNKNOWN' : 'OBSERVED',
        grade: benchmarkBar === undefined ? 'U' : 'C',
        unknownReason: benchmarkBar === undefined
          ? absentReason('bar', benchmarkStatus, UNKNOWN_REASONS.barAbsent)
          : null,
        payload: benchmarkBar === undefined ? null : {
          date: benchmarkBar.date,
          open: benchmarkBar.open,
          high: benchmarkBar.high,
          low: benchmarkBar.low,
          close: benchmarkBar.close,
        },
        sourcePath: benchmarkSource?.path ?? null,
        sourceSha256: benchmarkSource?.sha256 ?? null,
        observationTime: benchmarkObservationTime === '' ? null : benchmarkObservationTime,
        effectiveTime: midnight(session),
      });
      put({
        identity: { axis: 'pit_membership', symbol, sessionDate: session, adjustType: 'none', actionKey: null },
        valueKind: 'UNKNOWN',
        grade: 'U',
        unknownReason: UNKNOWN_REASONS.pitMembership,
        payload: null,
        sourcePath: null,
        sourceSha256: null,
        observationTime: null,
        effectiveTime: midnight(session),
      });
      put({
        identity: { axis: 'industry_classification', symbol, sessionDate: session, adjustType: 'none', actionKey: null },
        valueKind: 'UNKNOWN',
        grade: 'U',
        unknownReason: UNKNOWN_REASONS.industryClassification,
        payload: null,
        sourcePath: null,
        sourceSha256: null,
        observationTime: null,
        effectiveTime: midnight(session),
      });
      for (const adjustType of ['raw', 'qfq'] as const) {
        const bar = barsOf(adjustType).get(session);
        const source = sourceOf(adjustType);
        put({
          identity: {
            axis: adjustType === 'raw' ? 'raw_daily_bars' : 'qfq_daily_bars',
            symbol,
            sessionDate: session,
            adjustType,
            actionKey: null,
          },
          valueKind: bar === undefined ? 'UNKNOWN' : 'OBSERVED',
          grade: bar === undefined ? 'U' : 'C',
          unknownReason: bar === undefined
            ? absentReason('bar', statusOf(adjustType), UNKNOWN_REASONS.barAbsent)
            : null,
          payload: bar === undefined ? null : {
            date: bar.date,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: bar.volume,
          },
          sourcePath: source?.path ?? null,
          sourceSha256: source?.sha256 ?? null,
          observationTime: observationOf(adjustType) === '' ? null : observationOf(adjustType),
          effectiveTime: midnight(session),
        });
      }
      const listed = bundle.ipoDate !== null && session >= bundle.ipoDate &&
        !(bundle.outDate !== null && session > bundle.outDate);
      const delisted = bundle.outDate !== null && session > bundle.outDate;
      put({
        identity: { axis: 'listing_status', symbol, sessionDate: session, adjustType: 'none', actionKey: null },
        valueKind: bundle.ipoDate === null ? 'UNKNOWN' : 'DERIVED',
        grade: bundle.ipoDate === null ? 'U' : 'C',
        unknownReason: bundle.ipoDate === null
          ? absentReason('listing', bundle.listingStatus, UNKNOWN_REASONS.listingAbsent)
          : null,
        payload: bundle.ipoDate === null ? null : {
          status: listed ? 'LISTED' : delisted ? 'DELISTED' : 'NOT_YET_LISTED',
          listingDate: bundle.ipoDate,
          delistingDate: bundle.outDate,
        },
        sourcePath: bundle.listingSource?.path ?? null,
        sourceSha256: bundle.listingSource?.sha256 ?? null,
        observationTime: bundle.listingObservationTime === '' ? null : bundle.listingObservationTime,
        effectiveTime: midnight(session),
      });
      for (const axis of ['st_risk_warning', 'suspension_resume'] as const) {
        const bar = bundle.raw.get(session);
        put({
          identity: { axis, symbol, sessionDate: session, adjustType: 'none', actionKey: null },
          valueKind: bar === undefined ? 'UNKNOWN' : 'OBSERVED',
          grade: bar === undefined ? 'U' : 'C',
          unknownReason: bar === undefined
            ? absentReason('bar', bundle.rawStatus, UNKNOWN_REASONS.barAbsent)
            : null,
          payload: bar === undefined ? null : (axis === 'st_risk_warning'
            ? { isSt: bar.isST === '1', label: bar.isST === '1' ? 'ST' : 'NORMAL' }
            : {
              status: bar.tradeStatus === '1' ? 'TRADABLE' : 'SUSPENDED',
              allowedActions: bar.tradeStatus === '1' ? ['buy', 'sell'] : [],
            }),
          sourcePath: bundle.rawSource?.path ?? null,
          sourceSha256: bundle.rawSource?.sha256 ?? null,
          observationTime: bundle.rawObservationTime === '' ? null : bundle.rawObservationTime,
          effectiveTime: midnight(session),
        });
      }
      for (const axis of ['price_limit_status', 'dated_order_lot_rule', 'dated_price_limit_rule',
        'dated_regulatory_fee_schedule'] as const) {
        put({
          identity: { axis, symbol, sessionDate: session, adjustType: 'none', actionKey: null },
          valueKind: 'UNKNOWN',
          grade: 'U',
          unknownReason: UNKNOWN_REASONS.datedRule,
          payload: null,
          sourcePath: null,
          sourceSha256: null,
          observationTime: null,
          effectiveTime: midnight(session),
        });
      }
    }
    for (const [year, group] of [...bundle.actions.entries()].sort((left, right) => left[0] - right[0])) {
      const yearEnd = `${String(year)}-12-31`;
      if (group.status !== 'SUCCESS' && group.status !== 'VERIFIED_EMPTY') {
        put({
          identity: {
            axis: 'company_actions',
            symbol,
            sessionDate: null,
            adjustType: 'none',
            actionKey: `${symbol}|${String(year)}|VERIFIED_EMPTY_OR_UNRESOLVED`,
          },
          valueKind: 'UNKNOWN',
          grade: 'U',
          unknownReason: group.status === 'MISSING' ? UNKNOWN_REASONS.actionMissing
            : group.status === 'INCOMPLETE' ? UNKNOWN_REASONS.actionIncomplete
              : UNKNOWN_REASONS.actionProviderFailed,
          payload: null,
          sourcePath: group.source?.path ?? null,
          sourceSha256: group.source?.sha256 ?? null,
          observationTime: group.observationTime === '' ? null : group.observationTime,
          effectiveTime: midnight(yearEnd),
        });
        continue;
      }
      const candidates = parseActionCandidates(symbol, group.fields, group.rows, year);
      if (candidates.length === 0) {
        put({
          identity: {
            axis: 'company_actions',
            symbol,
            sessionDate: null,
            adjustType: 'none',
            actionKey: `${symbol}|${String(year)}|VERIFIED_EMPTY_OR_UNRESOLVED`,
          },
          valueKind: 'UNKNOWN',
          grade: 'U',
          unknownReason: UNKNOWN_REASONS.actionEmpty,
          payload: null,
          sourcePath: group.source?.path ?? null,
          sourceSha256: group.source?.sha256 ?? null,
          observationTime: group.observationTime === '' ? null : group.observationTime,
          effectiveTime: midnight(yearEnd),
        });
        continue;
      }
      for (const candidate of candidates) {
        put({
          identity: {
            axis: 'company_actions',
            symbol,
            sessionDate: candidate.sessionDate,
            adjustType: 'none',
            actionKey: candidate.actionKey,
          },
          valueKind: candidate.valueKind,
          grade: candidate.valueKind === 'OBSERVED' ? 'C' : 'U',
          unknownReason: candidate.unknownReason,
          payload: candidate.payload,
          sourcePath: group.source?.path ?? null,
          sourceSha256: group.source?.sha256 ?? null,
          observationTime: group.observationTime === '' ? null : group.observationTime,
          effectiveTime: candidate.effectiveTime,
        });
      }
    }
  }

  return derived;
  }

  // ---- the comparison with the two roots ----------------------------------------------------------
  const axisCounts: Record<string, number> = {};
  let producerRows = 0;
  let verifierRows = 0;
  let observedChecked = 0;
  let derivedCount = 0;
  const axes = ['pit_membership','industry_classification','qfq_daily_bars','raw_daily_bars','trading_calendar','listing_status','st_risk_warning','suspension_resume','price_limit_status','dated_order_lot_rule','dated_price_limit_rule','dated_regulatory_fee_schedule','company_actions','benchmark_b0','benchmark_b1','benchmark_p0_diagnostic'];
  const left = streamRows(input.producerRoot,'data-units');
  const right = streamRows(input.verifierRoot,'verifier-data-units');
  for (const axis of axes) {
    const scopeSymbols: (string | null)[] = ['trading_calendar','benchmark_b0','benchmark_b1','benchmark_p0_diagnostic'].includes(axis) ? [null] : symbols;
    for (const symbol of scopeSymbols) {
      const block = derive(symbol ?? symbols[0]);
      for (const [id, unit] of block) if (unit.identity.axis !== axis || unit.identity.symbol !== symbol) block.delete(id);
      const remaining = new Set(block.keys());
      const expectedCount = block.size;
      derivedCount += expectedCount;
      for (let index = 0; index < expectedCount; ++index) {
        const l = left.next(); const r = right.next();
        if (l.done || r.done) throw new Phase31BError('readback','canonical denominator ended early');
        producerRows++; verifierRows++;
        const row = l.value;
        if (phase31bCanonicalJson(row) !== phase31bCanonicalJson(r.value)) throw new Phase31BError('readback','two roots disagree');
        const expectedFields = ['schemaVersion','strategyId','unitId','axis','symbol','sessionDate','adjustType','observationTime','effectiveTime','valueKind','grade','evidenceProfile','exposureStatus','sourcePath','sourceSha256','parserVersion','unknownReason','payload'];
        if (Object.keys(row).sort().join(',') !== expectedFields.sort().join(',') || row['schemaVersion'] !== 'fams.elg-risk-frontier.er0.v1' ||
          row['strategyId'] !== 'equity_leader_grid_backtest_v1' || row['parserVersion'] !== 'phase31.data.v1') throw new Phase31BError('readback','canonical schema/strategy/parser mismatch');
        const id = String(row['unitId']);
        const unit = block.get(id);
        if (unit === undefined || !remaining.delete(id)) throw new Phase31BError('readback',`unexpected or repeated unit in ${axis}/${symbol}: ${id}`);
        if (row['axis'] !== axis || row['symbol'] !== symbol || row['sessionDate'] !== unit.identity.sessionDate ||
            row['adjustType'] !== unit.identity.adjustType) throw new Phase31BError('readback','identity mismatch');
        for (const field of ['valueKind','grade','unknownReason','sourcePath','sourceSha256','observationTime','effectiveTime','payload'] as const) {
          const actual = phase31bCanonicalJson(row[field] ?? null);
          const expected = phase31bCanonicalJson(unit[field]);
          if (actual !== expected && findings.length < 128) findings.push(`${axis}/${symbol}/${id}: ${field} differs from independent derivation; actual=${actual.slice(0,512)} expected=${expected.slice(0,512)}`);
        }
        if (row['evidenceProfile'] !== 'DEVELOPMENT_REPLAY' || row['exposureStatus'] !== 'EXPOSED') throw new Phase31BError('readback','evidence classification mismatch');
        axisCounts[axis] = (axisCounts[axis] ?? 0) + 1;
        if (unit.valueKind !== 'UNKNOWN') observedChecked++;
      }
    }
  }
  if (!left.next().done || !right.next().done) throw new Phase31BError('readback','extra canonical units');

  // ---- the causal chain of the attempts ---------------------------------------------------------------
  const ledgerText = phase31bReadBoundedText(input.ledgerPath, 64 * 1024 * 1024);
  const records = ledgerText.split('\n').filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  let previous = '0'.repeat(64);
  for (const [index, record] of records.entries()) {
    const body = {
      seq: record['seq'],
      prevHash: record['prevHash'],
      type: record['type'],
      payload: record['payload'],
    };
    const digest = phase31bCanonicalDigest(body);
    if (record['seq'] !== index || record['prevHash'] !== previous || digest !== record['recordHash']) {
      findings.push(`the wire ledger breaks at the record ${index}`);
      break;
    }
    previous = String(record['recordHash']);
  }
  const reservations = new Map<string, { index: number; logicalId: unknown; attemptId: unknown }>();
  const consumedReservations = new Set<string>();
  const completedTransports = new Set<string>();
  for (const [index, record] of records.entries()) {
    const p = record['payload'] as Record<string, unknown>;
    if (record['type'] === 'RESERVATION') {
      const id = String(p['reservationId']);
      if (reservations.has(id)) throw new Phase31BError('readback','duplicate reservation');
      reservations.set(id,{index,logicalId:p['logicalId'],attemptId:p['attemptId']});
    }
    if (record['type'] === 'COMPLETION' && p['transportPath']) {
      const relative = String(p['transportPath']);
      const id = String(p['reservationId']);
      if ((!reservations.has(id) || (reservations.get(id)?.index ?? index) >= index) && !id.startsWith('no-wire-')) throw new Phase31BError('readback','transport without prior reservation');
      if (completedTransports.has(relative)) throw new Phase31BError('readback','duplicate transport completion');
      if (!id.startsWith('no-wire-')) {
        const reservation = reservations.get(id);
        if (consumedReservations.has(id) || reservation?.logicalId !== p['logicalId'] || reservation?.attemptId !== p['attemptId']) throw new Phase31BError('readback','reservation owner mismatch or reuse');
        consumedReservations.add(id);
      }
      completedTransports.add(relative);
      const path = phase31bEvidencePath(input.envelopeRoot, relative);
      if (phase31bPhysicalFileSha256(path,1024*1024) !== p['transportSha256']) throw new Phase31BError('readback','completion transport digest mismatch');
      const transport = JSON.parse(phase31bReadBoundedText(path,1024*1024)) as Record<string, unknown>;
      if (transport['reservationId'] !== id || transport['logicalId'] !== p['logicalId'] || transport['attemptId'] !== p['attemptId']) throw new Phase31BError('readback','transport completion identity mismatch');
      for (const kind of ['request','response']) {
        const wirePath = phase31bEvidencePath(input.envelopeRoot,String(transport[kind + 'BytesPath']));
        if (phase31bPhysicalFileSha256(wirePath, 16*1024*1024) !== transport[kind + 'BytesSha256']) throw new Phase31BError('readback','non-page wire digest mismatch');
        if (id.startsWith('no-wire-') && phase31bReadBoundedBytes(wirePath,16*1024*1024).length !== 0) throw new Phase31BError('readback','no-wire event contains actual wire bytes');
      }
      if (id.startsWith('no-wire-') && (transport['sendStatus'] !== 'NOT_SENT' || transport['receiveStatus'] !== 'REFUSED')) throw new Phase31BError('readback','no-wire event claims network success');
    }
  }
  for (const file of readdirSync(input.transportRoot).filter((f) => f.endsWith('.json'))) {
    if (!completedTransports.has('evidence/transport/' + file)) throw new Phase31BError('readback','transport was not durably completed');
  }
  for(const record of records) {
    if(record['type']!=='REUSE' && record['type']!=='CONFLICT') continue;
    const payload=record['payload'] as Record<string,unknown>;
    if(payload['reason']==='explicit_original_job_resume') continue;
    const expected=expectedClassifications.get(String(payload['attemptId']));
    if(!expected || expected.type!==record['type'] || expected.content!==payload['contentSha256'] || expected.first!==payload['firstContentSha256']) throw new Phase31BError('readback','attempt reuse/conflict classification mismatch');
    expectedClassifications.delete(String(payload['attemptId']));
  }
  if(expectedClassifications.size) throw new Phase31BError('readback','attempt classification missing');
  const envelopeCompletions = new Map<string, number>();
  for (const record of records) {
    if (record['type'] !== 'COMPLETION') continue;
    const payload = record['payload'] as Record<string, unknown> | undefined;
    if (payload === undefined) continue;
    const relative = String(payload['envelopePath'] ?? '');
    const expected = String(payload['envelopeSha256'] ?? '');
    if (relative === '' || expected === '') continue;
    envelopeCompletions.set(relative,(envelopeCompletions.get(relative) ?? 0)+1);
    let actual = '';
    try {
      actual = phase31bPhysicalFileSha256(phase31bEvidencePath(input.envelopeRoot, relative), 32 * 1024 * 1024);
    } catch {
      actual = '';
    }
    if (actual !== expected) {
      findings.push(`the completion of ${String(payload['logicalId'])} carries another envelope digest`);
    }
  }

  for (const file of envelopeFiles) {
    if (envelopeCompletions.get('evidence/envelopes/' + file) !== 1) throw new Phase31BError('readback','envelope lacks exactly one completion');
  }

  // ---- the denominator of the request units -------------------------------------------------------------
  for (const logicalId of denominatorIds) {
    if (!seenLogicalIds.has(logicalId)) {
      findings.push(`the evidence misses the logical unit ${logicalId} of the denominator`);
    }
  }
  for (const logicalId of seenLogicalIds) {
    if (!denominatorIds.has(logicalId) && !probeIds.has(logicalId)) {
      findings.push(`the evidence carries the foreign logical unit ${logicalId}`);
    }
  }

  return {
    ok: findings.length === 0,
    findings,
    envelopeCount: envelopeFiles.length,
    wireCount,
    ledgerRecords: records.length,
    sessionCount: sessions.length,
    symbolCount: symbols.length,
    producerRows,
    verifierRows,
    denominatorUnits: derivedCount,
    derivedUnits: derivedCount,
    observedUnitsChecked: observedChecked,
    axisCounts,
    denominatorDigest,
  };
}
