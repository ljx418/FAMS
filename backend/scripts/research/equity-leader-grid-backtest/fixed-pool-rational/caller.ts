/** Conditional mechanism caller. Observed raw facts and modeled signal/rules are distinct. */
import { e3CanonicalDigest } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import type { E3Fixture, E3Session, E3CompanyActionFact } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/types.js';
import type { Phase41DateRule } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/date-rules.js';
export const SYMBOLS = ['sh.600000','sh.600276','sh.600519','sh.601318','sz.000001','sz.000002','sz.000651','sz.300750'];
export const POLICY = Object.freeze({profile:'CONDITIONAL_OBSERVED_ACTIONS_RAW_SIGNAL_PROXY_RATIONAL_CASH_V1',initialCashFen:10_000_000,warmup:20,arm:'ELG-C4-D3-ATR15',cost:'5bp',depth:'BASE',duration:'OFF',weightPpm:125000,maxFillQty:1_000_000,signalBasis:'MODELED_RAW_SIGNAL_PROXY_NOT_QFQ',ruleProvenance:'SYNTHETIC_ENGINEERING',provenance:'RETROSPECTIVE_NOT_FORWARD',corporateActionsComplete:false,capacityVerified:false,formalDataReady:false,original281Passed:false});
type Row = {values:string[];sourceRefs:Record<string,unknown>};
type Fact = {fields:string[];method:string;rows:Row[]};
export type Qualification = {factsByRequest:Record<string,Fact>};
export function requireTrue(ok:unknown,why:string):asserts ok { if(!ok) throw new Error(why); }
export function fen(text:string):number {
  requireTrue(/^\d+(\.\d+)?$/.test(text),'NON_DECIMAL_PRICE_OR_AMOUNT');
  const [a,b='']=text.split('.'); const den=10n**BigInt(b.length); const n=BigInt(a)*den+BigInt(b||'0');
  requireTrue((n*100n)%den===0n,`ENGINE_INPUT_PRECISION_UNSUPPORTED:${text}`);
  const v=Number(n*100n/den); requireTrue(Number.isSafeInteger(v),'UNSAFE_INTEGER_AMOUNT'); return v;
}
function obj(f:Fact,r:Row):Record<string,string> {requireTrue(r.values.length===f.fields.length,'ROW_WIDTH');return Object.fromEntries(f.fields.map((k,i)=>[k,r.values[i]]));}
export type Bar={date:string;code:string;open:number;high:number;low:number;close:number;preclose:number;volume:number;isSt:boolean;isSuspended:boolean;refs:Record<string,unknown>};
export type Action={key:string;symbol:string;announced:string;record:string;ex:string;pay:string;amount:string;stocks:string;refs:Record<string,unknown>[]};
export function project(q:Qualification) {
  const bars=new Map<string,Bar[]>(); const dates:string[]=[]; const actionMap=new Map<string,Action>();
  const basic=new Set<string>();
  for(const f of Object.values(q.factsByRequest)) {
    if(f.method==='query_trade_dates') for(const r of f.rows) {const v=obj(f,r); if(v.is_trading_day==='1')dates.push(v.calendar_date);}
    if(f.method==='query_stock_basic') for(const r of f.rows) {const v=obj(f,r); requireTrue(SYMBOLS.includes(v.code)&&v.ipoDate<='2026-03-03','BASIC_IDENTITY_OR_LISTING');basic.add(v.code);}
    if(f.method==='query_history_k_data_plus') for(const r of f.rows) {
      const v=obj(f,r); requireTrue(SYMBOLS.includes(v.code)&&v.adjustflag==='3','RAW_BASIS_OR_UNIVERSE');
      requireTrue(['0','1'].includes(v.tradestatus)&&['0','1'].includes(v.isST),'UNKNOWN_DAILY_STATUS');
      const b:Bar={date:v.date,code:v.code,open:fen(v.open),high:fen(v.high),low:fen(v.low),close:fen(v.close),preclose:fen(v.preclose),volume:Number(v.volume),isSt:v.isST==='1',isSuspended:v.tradestatus==='0',refs:r.sourceRefs};
      requireTrue(b.low>0&&b.preclose>0&&b.low<=b.open&&b.open<=b.high&&b.low<=b.close&&b.close<=b.high,'OHLC_INVALID');
      requireTrue(v.volume!==''&&Number.isSafeInteger(b.volume)&&b.volume>=0,'VOLUME_INVALID');
      const xs=bars.get(v.code)||[];xs.push(b);bars.set(v.code,xs);
    }
    if(f.method==='query_dividend_data') for(const r of f.rows) {
      const v=obj(f,r);requireTrue(SYMBOLS.includes(v.code),'ACTION_SYMBOL');
      const key=[v.code,v.dividRegistDate,v.dividOperateDate,v.dividPayDate].join('|');
      const a:Action={key,symbol:v.code,announced:v.dividPlanAnnounceDate,record:v.dividRegistDate,ex:v.dividOperateDate,pay:v.dividPayDate,amount:v.dividCashPsBeforeTax,stocks:v.dividStocksPs,refs:[r.sourceRefs]};
      requireTrue([a.announced,a.record,a.ex,a.pay].every(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)),'ACTION_DATE_MISSING');
      requireTrue(a.announced<=a.ex&&a.record<a.ex&&a.pay>=a.ex,'ACTION_DATE_ORDER');
      const old=actionMap.get(key); if(old) {requireTrue(old.amount===a.amount&&old.stocks===a.stocks,'ACTION_ECONOMIC_CONFLICT');old.refs.push(...a.refs);}else actionMap.set(key,a);
    }
  }
  dates.sort();requireTrue(dates.length===161&&new Set(dates).size===161&&dates[0]==='2026-03-03'&&dates[160]==='2026-10-28','CALENDAR_NOT_160_PLUS_ONE');
  requireTrue(basic.size===8&&bars.size===8,'UNIVERSE_NOT_EIGHT');
  for(const symbol of SYMBOLS) {const xs=bars.get(symbol)!;xs.sort((a,b)=>a.date.localeCompare(b.date));requireTrue(xs.length===161&&xs.every((b,i)=>b.date===dates[i]),`MISSING_DUPLICATE_OR_MISDATED_BAR:${symbol}`);}
  return {bars,dates,actions:[...actionMap.values()].sort((a,b)=>a.ex.localeCompare(b.ex)||a.key.localeCompare(b.key))};
}
export function rationalRow(a:Action) {
  requireTrue(/^\d+(\.\d+)?$/.test(a.amount),'MISSING_OR_INVALID_CASH_AMOUNT');
  const [whole,part='']=a.amount.split('.');let denominator=10n**BigInt(part.length);let numerator=(BigInt(whole)*denominator+BigInt(part||'0'))*100n;let x=numerator,y=denominator;while(y){const z=x%y;x=y;y=z;}numerator/=x;denominator/=x;
  const numeratorFen=String(numerator),den=String(denominator);const factSha256=e3CanonicalDigest({sourceAction:a,precisionPolicy:'AGGREGATE_HALF_UP_FEN_V1',numeratorFen,denominator:den});
  const perShare=denominator===1n?Number(numerator):null;requireTrue(perShare===null||Number.isSafeInteger(perShare),'UNSAFE_PER_SHARE_AMOUNT');
  return {row:{actionId:a.key,sourceActionSha256:e3CanonicalDigest(a),sourceAmountCny:a.amount,numeratorFen,denominator:den,factSha256},perShare};
}
export function build(q:Qualification, sourceSha:string) {
  const p=project(q); const blockers:{date:string;symbol:string;reason:string;sourceRefs:unknown}[]=[];
  for(const a of p.actions.filter(a=>a.ex>=p.dates[0]&&a.ex<=p.dates.at(-1)!)) {
    try {rationalRow(a);requireTrue(a.stocks!==''&&Number(a.stocks)===0,'NONZERO_OR_UNKNOWN_SHARE_ACTION');}
    catch(e){blockers.push({date:a.ex,symbol:a.symbol,reason:String(e),sourceRefs:a.refs});}
  }
  blockers.sort((a,b)=>a.date.localeCompare(b.date)||a.symbol.localeCompare(b.symbol));
  const end=blockers[0]?.date; const sessions:E3Session[]=[];
  const ruleMaps=new Map<string,ReadonlyMap<string,Phase41DateRule>>(); const quantityRulesBySession:Record<number,Record<string,Phase41DateRule>>={};
  for(let i=POLICY.warmup-1;i<p.dates.length;i++) {
    const date=p.dates[i];if(end&&date>=end)break;
    const index=sessions.length;const rules:Record<string,Phase41DateRule>={};
    const symbolFacts=SYMBOLS.map(symbol=>{
      const xs=p.bars.get(symbol)!;const b=xs[i]; const range=xs.slice(i-19,i+1);
      const atr=Math.round(range.reduce((sum,v)=>sum+Math.max(v.high-v.low,Math.abs(v.high-v.preclose),Math.abs(v.low-v.preclose)),0)/20);
      const limit=b.isSt?5:symbol==='sz.300750'?20:10;
      const id=`raw|${symbol}|${date}`;
      rules[symbol]={ruleId:`modeled-rule|${symbol}`,exchange:symbol.startsWith('sh.')?'SSE':'SZSE',board:symbol==='sz.300750'?'CHINEXT':'MAIN',effectiveFrom:p.dates[0],effectiveTo:null,minBuyQty:100,buyQtyStep:100,minSellQty:100,sellQtyStep:100,oddLotSellPolicy:'REQUIRE_WHOLE_LOT',tickSizeFen:1,priceLimitMode:'HAS_PRICE_LIMIT',provenance:'SYNTHETIC_ENGINEERING',sourceRef:{path:'MODELED_POLICY_NOT_OFFICIAL_EXCHANGE_EVIDENCE',sha256:e3CanonicalDigest(POLICY),effectiveFrom:p.dates[0]}};
      return {factId:id,factSha256:e3CanonicalDigest({bar:b,model:POLICY.signalBasis,atr}),symbol,observedAt:String(b.refs.observedAt),effectiveAt:`${date}T15:00:00+08:00`,isSt:b.isSt,isSuspended:b.isSuspended,grade:'D',trendValid:true,rawOpenFen:b.open,rawHighFen:b.high,rawLowFen:b.low,rawCloseFen:b.close,rawVolume:b.volume,rawProvenanceId:String(b.refs.rowSha256),qfqOpenFen:b.open,qfqHighFen:b.high,qfqLowFen:b.low,qfqCloseFen:b.close,qfqAtr20Fen:atr,qfqProvenanceId:POLICY.signalBasis,upperLimitFen:Math.floor((b.preclose*(100+limit)+50)/100),lowerLimitFen:Math.floor((b.preclose*(100-limit)+50)/100),maxFillQty:POLICY.maxFillQty};
    });
    const sessionFact={factId:`modeled-session|${date}`,factSha256:e3CanonicalDigest({date,policy:POLICY}),sessionIndex:index,sessionDate:date,sessionCloseAt:`${date}T15:00:00+08:00`,isCanonicalSession:true,regime:'riskOn',breadth20Ppm:1000000,breadth60Ppm:1000000,selectedSymbols:SYMBOLS.slice(),symbolWeights:SYMBOLS.map(symbol=>({symbol,weightPpm:POLICY.weightPpm}))};
    const actions:E3CompanyActionFact[]=p.actions.filter(a=>a.ex===date).map(a=>({factId:`action|${a.key}`,factSha256:rationalRow(a).row.factSha256,actionId:a.key,symbol:a.symbol,actionType:'CASH_DIVIDEND',announcedAt:`${a.announced}T00:00:00+08:00`,recordDate:a.record,exDate:a.ex,payDate:a.pay,dividendPerShareFen:rationalRow(a).perShare,shareFactorNumerator:null,shareFactorDenominator:null}));
    sessions.push({sessionIndex:index,sessionDate:date,sessionCloseAt:sessionFact.sessionCloseAt,isCanonicalSession:true,sessionFact,symbolFacts,companyActionFacts:actions,expectedVectorId:e3CanonicalDigest({date,policy:POLICY})});ruleMaps.set(date,new Map(Object.entries(rules)));quantityRulesBySession[index]=rules;
  }
  requireTrue(sessions.length>=2,'NO_REPLAYABLE_PREFIX');
  const fixture:E3Fixture={schemaVersion:'fams.elg-e3.fixture.v1',fixtureId:'fixed-eight-rational-C0',sourceFixturePath:'sealed:807/qualification.json',sourceFixtureSha256:sourceSha,armId:POLICY.arm,cellId:'fixed-eight-conditional-not-alpha',costSliceId:POLICY.cost,depthProfileId:POLICY.depth,durationPolicyId:POLICY.duration,initialization:{initialCashFen:POLICY.initialCashFen,orders:[],reservations:[],attemptResolutions:[],fills:[],lots:[],chains:[],receivables:[],liabilities:[],appliedActions:[],positionPolicies:[],riskStates:[]},sessions};
  return {fixture,ruleMaps,quantityRulesBySession,rationalCash:Object.fromEntries(p.actions.map(a=>[a.key,rationalRow(a).row])),projection:{dates:p.dates,symbols:SYMBOLS,rawCount:1288,actionCount:p.actions.length,actions:p.actions},blockers,policy:POLICY};
}
