/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the PRODUCER's phase.
 *
 * The phase reads the durable evidence of the capture, it derives the normalized
 * denominator with the accepted PURE normalizer of the predecessor and it writes the
 * canonical root of the producer. It never reads the verifier, it never opens a socket
 * and it never writes a persistent file itself: every byte reaches the disk through the
 * accountant.
 *
 * The phase streams: the evidence of ONE SYMBOL is loaded, it is normalized and it is
 * released before the next symbol is loaded, so the bounded buffer of one symbol never
 * exceeds 32 mebibytes.
 *
 * The phase runs in TWO modes:
 *
 *   count     the phase counts the canonical stream and it writes NOTHING. The capacity
 *             gate runs on the result of this mode, BEFORE the entities exist.
 *   write     the phase writes the canonical root of the producer.
 */

import { readFileSync } from 'node:fs';
import type {Phase31DataUnit} from '../../data-v1/contracts.js';

import {
  phase31ParseBars,
  phase31ParseCalendar,
  phase31ParseListing,
  phase31ParseActions,
  type Phase31BarRow,
  type Phase31ParsedEnvelope,
} from '../../data-v1/producer/parse.js';
import {
  phase31ProducerUnits,
  type Phase31NormalizeCounts,
  type Phase31NormalizeSymbol,
  type Phase31SourceReference,
} from '../../data-v1/producer/normalize.js';

import {
  Phase31CError,
  PHASE31C_WINDOW,
  phase31cCanonicalBytes,
} from '../contracts.js';
import { phase31cDenominator } from '../capacity.js';
import { Phase31cProducerCountingSink } from './counting.js';
import {
  phase31cIndexEvidence,
  phase31cProducerEnvelope,
  type Phase31cCapturedExchange,
  type Phase31cEvidenceIndex,
} from './loader.js';
import { Phase31cWriterClient } from '../writer.js';

/** The plan of the capture, as the pipeline wrote it for the roles. */
export interface Phase31cCapturePlan {
  readonly logicalP: number;
  readonly universe: { readonly path: string; readonly sha256: string };
  readonly calendarUnits: number;
  readonly denominatorDigest: string;
  readonly window: {
    readonly start: string;
    readonly end: string;
    readonly reportStart: string;
    readonly reportEnd: string;
    readonly targetMonths: number;
  };
  readonly units: Readonly<Record<string, {
    readonly logicalId: string;
    readonly method: string;
    readonly symbol: string;
    readonly kind: string;
    readonly code: string;
    readonly year?: string;
    readonly adjustflag?: string;
    readonly startDate?: string;
    readonly endDate?: string;
    readonly fields?: string;
  }>>;
  readonly symbols: readonly string[];
}

/** The outcome of the producer's phase. */
export interface Phase31cProducerResult {
  readonly mode: 'count' | 'write';
  readonly sessions: number;
  readonly actions: number;
  readonly units: number;
  readonly observed: number;
  readonly derived: number;
  readonly unknown: number;
  readonly rows: number;
  readonly bytes: number;
  readonly digest: string;
  readonly maxRowBytes: number;
  readonly shardCount: number;
  readonly shardIndex: readonly { readonly path: string; readonly bytes: number; readonly sha256: string }[];
  readonly unknownByReason: Readonly<Record<string, number>>;
  readonly axes: readonly string[];
  readonly symbolCount: number;
  readonly evidenceUnits: number;
  readonly ledgerRecords: number;
  readonly ledgerHead: string;
  readonly reportMonths: number;
  readonly peakSymbolBytes: number;
}

/** The parameters of the producer's phase. */
export interface Phase31cProducerPhaseInput {
  readonly evidenceRoot: string;
  readonly planPath: string;
  readonly namespace: string;
  readonly writer: Phase31cWriterClient;
  readonly rootPrefix: string;
  /** 'count' writes nothing, 'write' writes the canonical root */
  readonly mode: 'count' | 'write';
}

const DIVIDEND_YEARS: readonly number[] = Array.from({ length: 22 }, (_value, index) => 2005 + index);

/** C-only nullable facts. A's parser and its non-null contract remain immutable. */
export function producerNullableBars(envelope: Phase31ParsedEnvelope, code: string, adjust: string) {
  const facts = new Map<string, {date:string;open:number;high:number;low:number;close:number;volume:number|null;isST:string|null;tradestatus:string|null}>();
  if (envelope.status !== 'SUCCESS') return {facts, complete: [] as Phase31BarRow[]};
  const fields = envelope.fields;
  if (new Set(fields).size !== fields.length) throw new Phase31CError('bar', 'duplicate history columns');
  for (const name of ['date','code','adjustflag','open','high','low','close','volume','isST','tradestatus']) {
    if (!fields.includes(name)) throw new Phase31CError('bar', 'missing column '+name);
  }
  let last='';
  for (const row of envelope.rows) {
    if (row.length !== fields.length || row.some(v=>typeof v!=='string')) throw new Phase31CError('bar','history row shape');
    const get=(name:string)=>row[fields.indexOf(name)]!;
    const d=get('date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d+'T00:00:00Z'))||new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d||d<PHASE31C_WINDOW.start||d>PHASE31C_WINDOW.end||d<=last||get('code')!==code||get('adjustflag')!==adjust) throw new Phase31CError('bar','history identity/order');
    last=d;
    const number=(name:string):number|null=>{const raw=get(name);if(raw.trim()==='')return null;const n=Number(raw);if(!Number.isFinite(n))throw new Phase31CError('bar','invalid '+name);return n;};
    const open=number('open'),high=number('high'),low=number('low'),close=number('close'),volume=number('volume');
    if(open===null||high===null||low===null||close===null||Math.min(open,high,low,close)<=0||high<Math.max(open,close)||low>Math.min(open,close)||low>high||(volume!==null&&volume<0))throw new Phase31CError('bar','invalid OHLCV');
    const flag=(name:string):string|null=>{const v=get(name);if(v==='')return null;if(v!=='0'&&v!=='1')throw new Phase31CError('bar','invalid '+name);return v;};
    facts.set(d,{date:d,open,high,low,close,volume,isST:flag('isST'),tradestatus:flag('tradestatus')});
  }
  const complete:Phase31BarRow[]=[];
  for(const v of facts.values())if(v.volume!==null&&v.isST!==null&&v.tradestatus!==null)complete.push({...v,volume:v.volume,isST:v.isST,tradestatus:v.tradestatus});
  return {facts,complete};
}

export function producerProjectNullable(unit:Phase31DataUnit, facts:ReturnType<typeof producerNullableBars>['facts']):Phase31DataUnit {
  const fact=facts.get(String(unit.sessionDate));if(!fact)return unit;
  const axis=String(unit.axis);let reason:string|null=null,payload:Record<string,unknown>|null=null;
  if(axis==='raw_daily_bars'||axis==='qfq_daily_bars'){
    if(fact.volume===null)reason='provider_volume_missing';
    else payload={date:fact.date,open:fact.open,high:fact.high,low:fact.low,close:fact.close,volume:fact.volume};
  }else if(axis==='st_risk_warning'){
    if(fact.isST===null)reason='provider_isST_missing';else payload={isSt:fact.isST==='1',label:fact.isST==='1'?'ST':'NORMAL'};
  }else if(axis==='suspension_resume'){
    if(fact.tradestatus===null)reason='provider_tradestatus_missing';else payload={status:fact.tradestatus==='1'?'TRADABLE':'SUSPENDED',allowedActions:fact.tradestatus==='1'?['buy','sell']:[]};
  }else if(axis==='benchmark_p0_diagnostic')payload={date:fact.date,open:fact.open,high:fact.high,low:fact.low,close:fact.close};
  else return unit;
  return {...unit,payload,unknownReason:reason,valueKind:reason===null?'OBSERVED':'UNKNOWN',grade:reason===null?'C':'U'};
}

/**
 * The report months of the capture, DERIVED from the real calendar.
 *
 * The month is a report month of the capture when it lies between the report start and
 * the report end and when it carries at least one open session. The number of the
 * report months is a RESULT of the calendar and never a planned constant.
 */
export function phase31cDeriveReportMonths(
  sessions: readonly string[],
  reportStart: string,
  reportEnd: string,
): string[] {
  const months = new Set<string>();
  for (const session of sessions) {
    const month = session.slice(0, 7);
    if (month < reportStart || month > reportEnd) continue;
    months.add(month);
  }
  return [...months].sort();
}

/**
 * Execute the producer's phase.
 */
export function phase31cProducerPhase(
  input: Phase31cProducerPhaseInput,
): Phase31cProducerResult {
  const plan = JSON.parse(readFileSync(input.planPath, 'utf8')) as Phase31cCapturePlan;
  const index: Phase31cEvidenceIndex = phase31cIndexEvidence(input.evidenceRoot, input.namespace);
  const frozen=JSON.parse(readFileSync(plan.universe.path,'utf8')) as {symbols:{symbol:string;groupId:string}[]};
  const frozenSymbols=frozen.symbols.map(x=>x.symbol).sort();
  const expected=new Set<string>(['m0-calendar','p0-000300']);
  for(const symbol of frozenSymbols){for(const prefix of ['raw','qfq','basic','factor'])expected.add(prefix+'-'+symbol);for(let year=2005;year<=2026;year++)expected.add('div-'+symbol+'-'+year);}
  if(frozenSymbols.length!==100||new Set(frozenSymbols).size!==100||new Set(frozen.symbols.map(x=>x.groupId)).size!==13||JSON.stringify(frozenSymbols)!==JSON.stringify(plan.symbols)||expected.size!==2602||[...expected].some(id=>!index.terminal.has(id))||index.terminal.size!==expected.size||Object.keys(plan.units).sort().join(',')!==[...expected].sort().join(','))throw new Phase31CError('plan','producer requires the complete frozen P and M0');


  const envelopeOf = (logicalId: string): Phase31ParsedEnvelope | undefined => {
    const exchange: Phase31cCapturedExchange | undefined = index.terminal.get(logicalId);
    if (exchange === undefined) return undefined;
    return phase31cProducerEnvelope(exchange, input.namespace) as unknown as Phase31ParsedEnvelope;
  };

  // ---- the calendar M0 -------------------------------------------------------------------------
  const calendarEnvelope = envelopeOf('m0-calendar');
  if (calendarEnvelope === undefined) {
    throw new Phase31CError('calendar', 'the calendar of the capture is missing');
  }
  const sessions = phase31ParseCalendar(calendarEnvelope, PHASE31C_WINDOW);
  if (sessions.length === 0) {
    throw new Phase31CError('calendar', 'the calendar of the capture carries no open session');
  }
  // The report months are DERIVED from the real calendar.
  const reportMonths = phase31cDeriveReportMonths(
    sessions,
    plan.window.reportStart ?? PHASE31C_WINDOW.reportStart,
    plan.window.reportEnd ?? PHASE31C_WINDOW.reportEnd,
  );
  if(input.namespace==='public'&&reportMonths.length!==240)throw new Phase31CError('calendar','producer missing report month');

  let currentNullable: {raw:ReturnType<typeof producerNullableBars>['facts'];qfq:ReturnType<typeof producerNullableBars>['facts']}={raw:new Map(),qfq:new Map()};
  // ---- the diagnostic benchmark P0 --------------------------------------------------------------
  const benchmarkEnvelope = envelopeOf('p0-000300');
  const nullableBenchmark=benchmarkEnvelope&&input.namespace==='public'?producerNullableBars(benchmarkEnvelope,'sh.000300','3'):null;
  const benchmark: readonly Phase31BarRow[] = nullableBenchmark?.complete ?? (benchmarkEnvelope === undefined
    ? []
    : phase31ParseBars(benchmarkEnvelope, {
      code: 'sh.000300',
      adjustflag: '3',
      window: PHASE31C_WINDOW,
    }));
  const benchmarkStatus = benchmarkEnvelope?.status ?? 'FAILED';

  // ---- the symbols ------------------------------------------------------------------------------
  const symbols = plan.symbols;
  const counters: Phase31NormalizeCounts = {
    units: 0,
    observed: 0,
    derived: 0,
    unknown: 0,
    actions: 0,
    duplicateActions: 0,
    sessionCount: 0,
    symbolCount: 0,
    unknownByReason: new Map<string, number>(),
  };

  const sourceOf = (symbol: string | null, key: string): Phase31SourceReference => {
    if (key === 'universe') {
      return { path: plan.universe.path, sha256: plan.universe.sha256 };
    }
    if (key === 'rules') {
      // The dated rules of the stage are not available: the axis stays UNKNOWN and its
      // source reference stays empty, because there is no evidence of it.
      return { path: '', sha256: '' };
    }
    const logicalId = phase31cLogicalIdOfEvidenceKey(key, symbol);
    if (logicalId === '') return { path: '', sha256: '' };
    const exchange = index.terminal.get(logicalId);
    if (exchange === undefined) return { path: '', sha256: '' };
    return { path: exchange.responsePath, sha256: exchange.responseSha256 };
  };

  let peakSymbolBytes = 0;
  const loadSymbol = (symbol: string): Phase31NormalizeSymbol => {
    const providerCode = plan.units[`basic-${symbol}`]?.code ?? '';
    const listingEnvelope = envelopeOf(`basic-${symbol}`);
    const listing = listingEnvelope === undefined
      ? { code: providerCode, ipoDate: null, outDate: null }
      : phase31ParseListing(listingEnvelope, { code: providerCode });
    const rawEnvelope = envelopeOf(`raw-${symbol}`);
    const qfqEnvelope = envelopeOf(`qfq-${symbol}`);
    const nullableRaw=rawEnvelope&&input.namespace==='public'?producerNullableBars(rawEnvelope,providerCode,'3'):null;
    const nullableQfq=qfqEnvelope&&input.namespace==='public'?producerNullableBars(qfqEnvelope,providerCode,'2'):null;
    currentNullable={raw:nullableRaw?.facts??new Map(),qfq:nullableQfq?.facts??new Map()};
    const raw = nullableRaw?.complete ?? (rawEnvelope === undefined
      ? []
      : phase31ParseBars(rawEnvelope, { code: providerCode, adjustflag: '3', window: PHASE31C_WINDOW }));
    const qfq = nullableQfq?.complete ?? (qfqEnvelope === undefined
      ? []
      : phase31ParseBars(qfqEnvelope, { code: providerCode, adjustflag: '2', window: PHASE31C_WINDOW }));
    const actions = DIVIDEND_YEARS.map((year) => {
      const envelope = envelopeOf(`div-${symbol}-${String(year)}`);
      return {
        year,
        observationTime: envelope?.observationTime ?? '',
        status: envelope?.status ?? 'FAILED',
        candidates: envelope === undefined ? [] : phase31ParseActions(envelope, year),
      };
    });
    const bytes = [listingEnvelope, rawEnvelope, qfqEnvelope]
      .filter((entry) => entry !== undefined)
      .reduce((sum, entry) => sum + JSON.stringify(entry.rows).length, 0);
    if (bytes > peakSymbolBytes) peakSymbolBytes = bytes;
    return {
      symbol,
      ipoDate: listing.ipoDate,
      outDate: listing.outDate,
      observationTime: listingEnvelope?.observationTime ?? '',
      rawObservationTime: rawEnvelope?.observationTime ?? '',
      qfqObservationTime: qfqEnvelope?.observationTime ?? '',
      listingStatus: listingEnvelope?.status ?? 'FAILED',
      rawStatus: rawEnvelope?.status ?? 'FAILED',
      qfqStatus: qfqEnvelope?.status ?? 'FAILED',
      raw,
      qfq,
      actions,
      supplementaryTiming: new Map(),
    };
  };

  // ---- the canonical stream ---------------------------------------------------------------------
  const sink = new Phase31cProducerCountingSink();
  const shards: { path: string; bytes: number; sha256: string }[] = [];
  let shardIndex = 0;
  let shardBytes = 0;
  let shardRows = 0;
  let openPath = '';
  let openRows = 0;
  const rows: string[] = [];
  const maxShardBytes = 64 * 1024 * 1024;

  const flushShard = (): void => {
    if (openRows === 0) return;
    if (input.mode === 'write') {
      const payload = Buffer.from(rows.join(''), 'utf8');
      const answer = input.writer.appendOnlyFile(openPath, payload);
      shards.push({ path: openPath, bytes: answer.bytes, sha256: answer.sha256 });
    }
    rows.length = 0;
    openRows = 0;
    shardBytes = 0;
  };

  const projectedCounts={observed:0,derived:0,unknown:0,reasons:new Map<string,number>()};
  for (const produced of phase31ProducerUnits({
    sessions,
    symbols,
    loadSymbol,
    benchmark,
    benchmarkObservationTime: benchmarkEnvelope?.observationTime ?? '',
    benchmarkStatus,
    calendarObservationTime: calendarEnvelope.observationTime,
    inputObservationTime: calendarEnvelope.observationTime,
    counters,
    sourceOf,
  })) {
    const unit=input.namespace==='public'?producerProjectNullable(produced.unit,produced.unit.axis==='benchmark_p0_diagnostic'?(nullableBenchmark?.facts??new Map()):produced.unit.axis==='qfq_daily_bars'?currentNullable.qfq:currentNullable.raw):produced.unit;
    if(unit.valueKind==='OBSERVED')projectedCounts.observed++;else if(unit.valueKind==='DERIVED')projectedCounts.derived++;else if(unit.valueKind==='UNKNOWN'){projectedCounts.unknown++;const reason=String(unit.unknownReason);projectedCounts.reasons.set(reason,(projectedCounts.reasons.get(reason)??0)+1);}
    const payload = phase31cCanonicalBytes(unit);
    const axis = String(unit['axis']);
    sink.push(
      unit,
      axis === 'company_actions' ? 'action' : axis === 'trading_calendar' ? 'session' : 'other',
    );
    if (input.mode !== 'write') continue;
    if (shardBytes + payload.length > maxShardBytes && shardRows > 0) {
      flushShard();
    }
    if (openRows === 0) {
      shardIndex += 1;
      openPath = `${input.rootPrefix}/shard-${String(shardIndex).padStart(5, '0')}.jsonl`;
    }
    rows.push(payload.toString('utf8'));
    openRows += 1;
    shardRows += 1;
    shardBytes += payload.length;
  }
  flushShard();

  const counted = sink.result();
  if (counted.units !== phase31cDenominator(counted.sessions, counted.actions)) {
    throw new Phase31CError('capacity', 'the counted denominator is not 1104*N+A');
  }
  // The number of the ROWS is the denominator itself: a stream that carries fewer or
  // more rows than 1104*N+A is refused.
  if (counted.rows !== counted.units) {
    throw new Phase31CError(
      'capacity',
      `the stream carries ${String(counted.rows)} rows instead of ${String(counted.units)}`,
    );
  }
  return {
    mode: input.mode,
    sessions: counted.sessions,
    actions: counted.actions,
    units: counted.units,
    observed: projectedCounts.observed,
    derived: projectedCounts.derived,
    unknown: projectedCounts.unknown,
    rows: counted.rows,
    bytes: counted.bytes,
    digest: counted.digest,
    maxRowBytes: counted.maxRowBytes,
    shardCount: shards.length,
    shardIndex: shards,
    unknownByReason: Object.fromEntries(projectedCounts.reasons),
    axes: PHASE31C_AXES,
    symbolCount: symbols.length,
    evidenceUnits: index.unitCount,
    ledgerRecords: index.ledgerRecords,
    ledgerHead: index.head,
    reportMonths: reportMonths.length,
    peakSymbolBytes,
  };
}

/** The sixteen axes of the denominator. */
export const PHASE31C_AXES: readonly string[] = Object.freeze([
  'pit_membership',
  'industry_classification',
  'qfq_daily_bars',
  'raw_daily_bars',
  'trading_calendar',
  'listing_status',
  'st_risk_warning',
  'suspension_resume',
  'price_limit_status',
  'dated_order_lot_rule',
  'dated_price_limit_rule',
  'dated_regulatory_fee_schedule',
  'company_actions',
  'benchmark_b0',
  'benchmark_b1',
  'benchmark_p0_diagnostic',
]);

/**
 * The logical unit of one evidence key of the accepted producer.
 *
 * The mapping is the one of the accepted normalizer: the calendar, the diagnostic
 * benchmark, the listing of a symbol, the raw and the forward adjusted bars of a symbol
 * and the dividend of one symbol and one report year.
 */
export function phase31cLogicalIdOfEvidenceKey(key: string, symbol: string | null): string {
  if (key === 'calendar') return 'm0-calendar';
  if (key === 'benchmark-p0') return 'p0-000300';
  if (key === 'universe' || key === 'rules') return '';
  if (key.endsWith('-listing')) return `basic-${key.slice(0, key.length - '-listing'.length)}`;
  if (key.endsWith('-qfq')) return `qfq-${key.slice(0, key.length - '-qfq'.length)}`;
  if (key.endsWith('-raw')) return `raw-${key.slice(0, key.length - '-raw'.length)}`;
  if (key.startsWith('dividend-')) {
    const parts = key.split('-');
    const year = parts[parts.length - 1] ?? '';
    const name = parts.slice(1, parts.length - 1).join('-');
    return `div-${name}-${year}`;
  }
  if (symbol !== null) return symbol;
  return '';
}
