/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the VERIFIER's phase.
 *
 * The verifier rebuilds the canonical root of the stage on its own. It never imports the
 * producer's loader, its bridge or its counting sink: it reads the same durable
 * evidence with its own reader, it decodes the raw bytes with its own bridge and it
 * counts the canonical bytes with its own sink.
 *
 * The verifier enumerates the PLANNED units first and it fills them afterwards, while
 * the producer derives the units from the facts. The two implementations therefore fail
 * independently, and a row that both of them produce must carry the same bytes.
 */

import { readFileSync } from 'node:fs';
import type {Phase31DataUnit} from '../../data-v1/contracts.js';

type NullableVerifierBar={date:string;open:number;high:number;low:number;close:number;volume:number|null;tradestatus:string|null;isST:string|null};
/** Independent C verifier: never substitutes a sentinel for absent provider values. */
export function verifierNullableBars(e:Phase31VerifierEnvelope,code:string,adjust:string){
  const facts=new Map<string,NullableVerifierBar>(),complete:Phase31VerifierBar[]=[];
  if(e.status!=='SUCCESS')return {facts,complete};
  const required=['date','code','open','high','low','close','volume','adjustflag','tradestatus','isST'];
  const indexes=required.map(k=>e.columns.get(k));
  if(indexes.some(i=>i===undefined)||e.columns.size!==new Set([...e.columns.values()]).size)throw new Phase31CError('bar','verifier history schema');
  const at=(r:readonly string[],k:string)=>r[e.columns.get(k)!]!;
  let previous:string|undefined;
  for(const r of e.rows){
    if(r.length!==e.columns.size||r.some(x=>typeof x!=='string'))throw new Phase31CError('bar','verifier history shape');
    const day=at(r,'date'),millis=Date.parse(day+'T00:00:00Z');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(millis)||new Date(millis).toISOString().substring(0,10)!==day||day<'2005-11-01'||day>'2026-10-28'||(previous!==undefined&&previous>=day)||at(r,'code')!==code||at(r,'adjustflag')!==adjust)throw new Phase31CError('bar','verifier history identity');
    previous=day;
    const values=['open','high','low','close','volume'].map(k=>{const text=at(r,k);if(text.trim().length===0)return null;const n=Number(text);if(!Number.isFinite(n))throw new Phase31CError('bar','verifier finite number');return n;});
    const [open,high,low,close,volume]=values;
    if(open==null||high==null||low==null||close==null||open<=0||high<=0||low<=0||close<=0||high<open||high<close||low>open||low>close||low>high||(volume!=null&&volume<0))throw new Phase31CError('bar','verifier OHLCV');
    const flags=['tradestatus','isST'].map(k=>{const text=at(r,k);if(text==='')return null;if(text==='0'||text==='1')return text;throw new Phase31CError('bar','verifier flag');});
    const value:NullableVerifierBar={date:day,open,high,low,close,volume:volume??null,tradestatus:flags[0]??null,isST:flags[1]??null};facts.set(day,value);
    if(value.volume!==null&&value.isST!==null&&value.tradestatus!==null)complete.push({...value,volume:value.volume,isST:value.isST,tradestatus:value.tradestatus});
  }
  return {facts,complete};
}

export function verifierProjectNullable(unit:Phase31DataUnit,facts:Map<string,NullableVerifierBar>):Phase31DataUnit{
  const value=facts.get(unit.sessionDate??'');if(value===undefined)return unit;
  let missing:string|null=null,payload:Record<string,unknown>|null=null;
  switch(unit.axis){
    case 'raw_daily_bars':case 'qfq_daily_bars':
      if(value.volume===null)missing='provider_volume_missing';else payload={date:value.date,open:value.open,high:value.high,low:value.low,close:value.close,volume:value.volume};break;
    case 'st_risk_warning':
      if(value.isST===null)missing='provider_isST_missing';else payload={isSt:value.isST==='1',label:value.isST==='0'?'NORMAL':'ST'};break;
    case 'suspension_resume':
      if(value.tradestatus===null)missing='provider_tradestatus_missing';else payload={status:value.tradestatus==='0'?'SUSPENDED':'TRADABLE',allowedActions:value.tradestatus==='0'?[]:['buy','sell']};break;
    case 'benchmark_p0_diagnostic':payload={date:value.date,open:value.open,high:value.high,low:value.low,close:value.close};break;
    default:return unit;
  }
  return {...unit,payload,valueKind:missing===null?'OBSERVED':'UNKNOWN',grade:missing===null?'C':'U',unknownReason:missing};
}

import {
  phase31VerifierPlannedUnits,
  phase31VerifierFill,
  type Phase31VerifierCounts,
  type Phase31VerifierReference,
} from '../../data-v1/verifier/rebuild.js';
import {
  phase31VerifierBars,
  phase31VerifierCalendar,
  phase31VerifierListing,
  phase31VerifierActions,
  phase31VerifierColumns,
  type Phase31VerifierBar,
  type Phase31VerifierEnvelope,
} from '../../data-v1/verifier/parse.js';

import {
  Phase31CError,
  PHASE31C_WINDOW,
  phase31cCanonicalBytes,
} from '../contracts.js';
import { phase31cDenominator } from '../capacity.js';
import { Phase31cVerifierCountingSink } from './counting.js';
import { Phase31cWriterClient } from '../writer.js';

/** One captured exchange, as the verifier reads it. */
export interface Phase31cVerifierExchange {
  readonly logicalId: string;
  readonly observedAt: string;
  readonly status: string;
  readonly errorCode: string;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly responsePath: string;
  readonly responseSha256: string;
  readonly attempt: number;
  readonly page: number;
  readonly outcome: string;
}

/** The index of the durable evidence of the verifier. */
export interface Phase31cVerifierIndex {
  readonly terminal: ReadonlyMap<string, Phase31cVerifierExchange>;
  readonly attempts: ReadonlyMap<string, readonly Phase31cVerifierExchange[]>;
  readonly unitCount: number;
  readonly ledgerRecords: number;
  readonly head: string;
}

/** The reader of the durable evidence of the verifier. */
export type Phase31cVerifierReader = (
  evidenceRoot: string,
  namespace: string,
) => Phase31cVerifierIndex;

/** The result of the verifier's phase. */
export interface Phase31cVerifierResult {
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
  readonly axes: readonly string[];
  readonly symbolCount: number;
  readonly unknownByReason: Readonly<Record<string, number>>;
}

/** The parameters of the verifier's phase. */
export interface Phase31cVerifierPhaseInput {
  readonly evidenceRoot: string;
  readonly planPath: string;
  readonly namespace: string;
  readonly writer: Phase31cWriterClient;
  readonly rootPrefix: string;
  readonly reader: Phase31cVerifierReader;
  /** 'count' writes nothing, 'write' writes the canonical root */
  readonly mode: 'count' | 'write';
}

/** Execute the verifier's phase. */
export function phase31cVerifierPhase(
  input: Phase31cVerifierPhaseInput,
): Phase31cVerifierResult {
  const plan = JSON.parse(readFileSync(input.planPath, 'utf8')) as {
    readonly units: Readonly<Record<string, { readonly code: string }>>;
    readonly symbols: readonly string[];
    readonly universe: { readonly path: string; readonly sha256: string };
  };
  const captured = input.reader(input.evidenceRoot, input.namespace);
  const universe=JSON.parse(readFileSync(plan.universe.path,'utf8')) as {symbols:{symbol:string;groupId:string}[]};
  const names=universe.symbols.map(x=>String(x.symbol)).sort();
  const ordered=['m0-calendar','p0-000300'];
  for(const name of names){ordered.push('basic-'+name,'factor-'+name,'qfq-'+name,'raw-'+name);for(let year=2026;year>=2005;year--)ordered.push('div-'+name+'-'+year);}
  ordered.sort();
  if(names.length!==100||new Set(names).size!==100||new Set(universe.symbols.map(x=>x.groupId)).size!==13||names.join('|')!==plan.symbols.join('|')||ordered.length!==2602||Object.keys(plan.units).sort().join('|')!==ordered.join('|')||[...captured.terminal.keys()].sort().join('|')!==ordered.join('|'))throw new Phase31CError('plan','verifier incomplete or changed request denominator');

  const exchangeOf = (logicalId: string): Phase31cVerifierExchange | undefined =>
    captured.terminal.get(logicalId);

  const envelopeOf = (
    logicalId: string,
    method: string,
  ): Phase31VerifierEnvelope | undefined => {
    const exchange = exchangeOf(logicalId);
    if (exchange === undefined) return undefined;
    return {
      logicalId: exchange.logicalId,
      method,
      args: {},
      observationTime: exchange.observedAt,
      sourcePath: exchange.responsePath,
      sourceSha256: exchange.responseSha256,
      status: exchange.status,
      errorCode: exchange.errorCode,
      columns: phase31VerifierColumns(exchange.fields),
      rows: exchange.rows,
    };
  };

  // ---- the calendar M0 -------------------------------------------------------------------------
  const calendarEnvelope = envelopeOf('m0-calendar', 'query_trade_dates');
  if (calendarEnvelope === undefined) {
    throw new Phase31CError('calendar', 'the calendar of the capture is missing');
  }
  const sessions = phase31VerifierCalendar(calendarEnvelope, PHASE31C_WINDOW);
  if (sessions.length === 0) {
    throw new Phase31CError('calendar', 'the calendar of the capture carries no open session');
  }

  if(input.namespace==='public'&&new Set(sessions.filter(s=>s>='2006-11-01'&&s<='2026-10-28').map(s=>s.slice(0,7))).size!==240)throw new Phase31CError('calendar','verifier missing report month');

  // ---- the diagnostic benchmark P0 --------------------------------------------------------------
  const benchmarkEnvelope = envelopeOf('p0-000300', 'query_history_k_data_plus');
  let currentNullable:{raw:ReturnType<typeof verifierNullableBars>['facts'];qfq:ReturnType<typeof verifierNullableBars>['facts']}={raw:new Map(),qfq:new Map()};
  const nullableBenchmark=benchmarkEnvelope&&input.namespace==='public'?verifierNullableBars(benchmarkEnvelope,'sh.000300','3'):null;
  const benchmark = nullableBenchmark?.complete ?? (benchmarkEnvelope === undefined
    ? []
    : phase31VerifierBars(benchmarkEnvelope, {
      code: 'sh.000300',
      adjustflag: '3',
      window: PHASE31C_WINDOW,
    }));

  const sourceOf = (symbol: string | null, key: string): Phase31VerifierReference => {
    const logicalId = phase31cVerifierLogicalIdOfEvidenceKey(key, symbol);
    if (logicalId === '') {
      if (key === 'universe') {
        return { path: plan.universe.path, sha256: plan.universe.sha256 };
      }
      return { path: '', sha256: '' };
    }
    const exchange = exchangeOf(logicalId);
    if (exchange === undefined) return { path: '', sha256: '' };
    return { path: exchange.responsePath, sha256: exchange.responseSha256 };
  };

  const loadSymbol = (symbol: string) => {
    const providerCode = plan.units[`basic-${symbol}`]?.code ?? '';
    const listingEnvelope = envelopeOf(`basic-${symbol}`, 'query_stock_basic');
    const listing = listingEnvelope === undefined
      ? { code: providerCode, ipo: null, out: null }
      : phase31VerifierListing(listingEnvelope, { code: providerCode });
    const rawEnvelope = envelopeOf(`raw-${symbol}`, 'query_history_k_data_plus');
    const qfqEnvelope = envelopeOf(`qfq-${symbol}`, 'query_history_k_data_plus');
    const nullableRaw=rawEnvelope&&input.namespace==='public'?verifierNullableBars(rawEnvelope,providerCode,'3'):null;
    const nullableQfq=qfqEnvelope&&input.namespace==='public'?verifierNullableBars(qfqEnvelope,providerCode,'2'):null;
    currentNullable={raw:nullableRaw?.facts??new Map(),qfq:nullableQfq?.facts??new Map()};
    const raw = nullableRaw?.complete ?? (rawEnvelope === undefined
      ? []
      : phase31VerifierBars(rawEnvelope, { code: providerCode, adjustflag: '3', window: PHASE31C_WINDOW }));
    const qfq = nullableQfq?.complete ?? (qfqEnvelope === undefined
      ? []
      : phase31VerifierBars(qfqEnvelope, { code: providerCode, adjustflag: '2', window: PHASE31C_WINDOW }));
    const actions = Array.from({ length: 22 }, (_value, index) => 2005 + index).map((year) => {
      const envelope = envelopeOf(`div-${symbol}-${String(year)}`, 'query_dividend_data');
      return {
        year,
        observationTime: envelope?.observationTime ?? '',
        status: envelope?.status ?? 'FAILED',
        actions: envelope === undefined ? [] : phase31VerifierActions(envelope, year),
      };
    });
    return {
      symbol,
      providerCode,
      listing,
      observationTime: listingEnvelope?.observationTime ?? '',
      rawObservationTime: rawEnvelope?.observationTime ?? '',
      qfqObservationTime: qfqEnvelope?.observationTime ?? '',
      listingStatus: listingEnvelope?.status ?? 'FAILED',
      rawStatus: rawEnvelope?.status ?? 'FAILED',
      qfqStatus: qfqEnvelope?.status ?? 'FAILED',
      bars: new Map<string, readonly Phase31VerifierBar[]>([
        ['raw', raw],
        ['qfq', qfq],
      ]),
      actions,
      supplementaryTiming: new Map(),
      evidence: new Map(),
      bytes: 0,
    };
  };

  const counts: Phase31VerifierCounts = {
    units: 0,
    observed: 0,
    derived: 0,
    unknown: 0,
    actions: 0,
    duplicateActions: 0,
    sessionCount: 0,
    symbolCount: 0,
    plannedStockUnits: 0,
    plannedMarketUnits: 0,
    unknownByReason: new Map<string, number>(),
  };

  const sink = new Phase31cVerifierCountingSink();
  const shards: { path: string; bytes: number; sha256: string }[] = [];
  const rows: string[] = [];
  let shardIndex = 0;
  let shardBytes = 0;
  let shardRows = 0;
  let openPath = '';
  let openRows = 0;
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

  for (const yielded of phase31VerifierPlannedUnits({
    sessions,
    symbols: plan.symbols,
    loadSymbol,
    benchmark,
    benchmarkObservationTime: benchmarkEnvelope?.observationTime ?? '',
    benchmarkStatus: benchmarkEnvelope?.status ?? 'FAILED',
    calendarObservationTime: calendarEnvelope.observationTime,
    inputObservationTime: calendarEnvelope.observationTime,
    sourceOf,
  }, counts)) {
    const filled = phase31VerifierFill(yielded.planned, {
      sessions,
      benchmark,
      benchmarkObservationTime: benchmarkEnvelope?.observationTime ?? '',
      benchmarkStatus: benchmarkEnvelope?.status ?? 'FAILED',
      calendarObservationTime: calendarEnvelope.observationTime,
      inputObservationTime: calendarEnvelope.observationTime,
      sourceOf,
    }, yielded.symbol, yielded.resolved);
    const unit=input.namespace==='public'?verifierProjectNullable(filled,filled.axis==='benchmark_p0_diagnostic'?(nullableBenchmark?.facts??new Map()):filled.axis==='qfq_daily_bars'?currentNullable.qfq:currentNullable.raw):filled;
    if(unit.valueKind==='OBSERVED')counts.observed++;
    else if(unit.valueKind==='DERIVED')counts.derived++;
    else if(unit.valueKind==='UNKNOWN'){counts.unknown++;const reason=String(unit.unknownReason);counts.unknownByReason.set(reason,(counts.unknownByReason.get(reason)??0)+1);}
    const payload = phase31cCanonicalBytes(unit);
    const axis = String(unit['axis']);
    sink.push(
      unit,
      axis === 'company_actions' ? 'action' : axis === 'trading_calendar' ? 'session' : 'other',
    );
    if (input.mode !== 'write') continue;
    if (shardBytes + payload.length > maxShardBytes && shardRows > 0) flushShard();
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
    throw new Phase31CError('capacity', 'the counted denominator of the verifier is not 1104*N+A');
  }
  if (counted.rows !== counted.units) {
    throw new Phase31CError(
      'capacity',
      `the stream of the verifier carries ${String(counted.rows)} rows instead of ${String(counted.units)}`,
    );
  }
  return {
    mode: input.mode,
    sessions: counted.sessions,
    actions: counted.actions,
    units: counted.units,
    observed: counts.observed,
    derived: counts.derived,
    unknown: counts.unknown,
    rows: counted.rows,
    bytes: counted.bytes,
    digest: counted.digest,
    maxRowBytes: counted.maxRowBytes,
    shardCount: shards.length,
    shardIndex: shards,
    axes: [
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
    ],
    symbolCount: plan.symbols.length,
    unknownByReason: Object.fromEntries(counts.unknownByReason),
  };
}

/**
 * The logical unit of one evidence key of the accepted reconstruction.
 *
 * The mapping is the one of the accepted verifier: the calendar, the diagnostic
 * benchmark, the listing of a symbol, the raw and the forward adjusted bars of a symbol
 * and the dividend of one symbol and one report year.
 */
export function phase31cVerifierLogicalIdOfEvidenceKey(key: string, symbol: string | null): string {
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
