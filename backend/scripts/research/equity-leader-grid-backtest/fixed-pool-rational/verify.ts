/** Independent audit: no producer economics or caller projection imported. */
import { createHash } from 'node:crypto';
import { e3CanonicalDigest } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import { v3ReplayJournal } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.js';
import type { V3Fixture, V3Event, V3ProjectedState } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/types.js';
function check(x:unknown,m:string):asserts x {if(!x)throw new Error(m);}
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function independentProjection(q:any, fixture:V3Fixture, rationalCash:Record<string,any>, engineeringSessionLimit?:number) {
  // Independent expected-input construction. No caller functions, defaults or economics imported.
  const symbols=['sh.600000','sh.600276','sh.600519','sh.601318','sz.000001','sz.000002','sz.000651','sz.300750'];
  const policy={profile:'CONDITIONAL_OBSERVED_ACTIONS_RAW_SIGNAL_PROXY_RATIONAL_CASH_V1',initialCashFen:10000000,warmup:20,arm:'ELG-C4-D3-ATR15',cost:'5bp',depth:'BASE',duration:'OFF',weightPpm:125000,maxFillQty:1000000,signalBasis:'MODELED_RAW_SIGNAL_PROXY_NOT_QFQ',ruleProvenance:'SYNTHETIC_ENGINEERING',provenance:'RETROSPECTIVE_NOT_FORWARD',corporateActionsComplete:false,capacityVerified:false,formalDataReady:false,original281Passed:false};
  const integerFen=(t:string)=>{check(/^\d+(\.\d+)?$/.test(t),'AUDIT_NON_DECIMAL');const [a,b='']=t.split('.');const den=10n**BigInt(b.length);const n=(BigInt(a)*den+BigInt(b||'0'))*100n;check(n%den===0n,'AUDIT_FRACTIONAL_FEN');const value=Number(n/den);check(Number.isSafeInteger(value),'AUDIT_UNSAFE_PRICE');return value;};
  const rows=new Map<string,{v:Record<string,string>;ref:any}>();const dates:string[]=[];const basics=new Set<string>();const actions=new Map<string,any>();let synthetic=true;
  for(const f of Object.values(q.factsByRequest) as any[])for(const row of f.rows){
    check(row.values.length===f.fields.length,'AUDIT_ROW_WIDTH');const v:any=Object.fromEntries(f.fields.map((k:string,i:number)=>[k,row.values[i]]));
    if(f.method==='query_trade_dates'&&v.is_trading_day==='1')dates.push(v.calendar_date);
    if(f.method==='query_stock_basic'){check(symbols.includes(v.code)&&v.ipoDate<='2026-03-03','AUDIT_BASIC');basics.add(v.code);}
    if(f.method==='query_history_k_data_plus'){
      check(v.adjustflag==='3'&&symbols.includes(v.code),'AUDIT_RAW_BASIS_OR_SYMBOL');const key=v.code+'|'+v.date;check(!rows.has(key),'AUDIT_DUPLICATE');
      const [open,high,low,close,preclose]=['open','high','low','close','preclose'].map(k=>integerFen(v[k]));
      check(low>0&&preclose>0&&low<=open&&open<=high&&low<=close&&close<=high,'AUDIT_OHLC');
      check(['0','1'].includes(v.isST)&&['0','1'].includes(v.tradestatus)&&v.volume!==''&&Number.isSafeInteger(Number(v.volume))&&Number(v.volume)>=0,'AUDIT_STATE_OR_VOLUME');
      rows.set(key,{v,ref:row.sourceRefs});synthetic=synthetic&&row.sourceRefs.kind==='SYNTHETIC_ENGINEERING';
    }
    if(f.method==='query_dividend_data'){
      const a={key:[v.code,v.dividRegistDate,v.dividOperateDate,v.dividPayDate].join('|'),symbol:v.code,announced:v.dividPlanAnnounceDate,record:v.dividRegistDate,ex:v.dividOperateDate,pay:v.dividPayDate,amount:v.dividCashPsBeforeTax,stocks:v.dividStocksPs,refs:[row.sourceRefs]};
      check(symbols.includes(a.symbol)&&[a.announced,a.record,a.ex,a.pay].every(x=>/^\d{4}-\d{2}-\d{2}$/.test(x))&&a.announced<=a.ex&&a.record<a.ex&&a.pay>=a.ex,'AUDIT_ACTION_DATES');
      const old=actions.get(a.key);if(old){check(old.amount===a.amount&&old.stocks===a.stocks,'AUDIT_ACTION_CONFLICT');old.refs.push(...a.refs);}else actions.set(a.key,a);
    }
  }
  dates.sort();check(dates.length===161&&new Set(dates).size===161&&dates[0]==='2026-03-03'&&dates[160]==='2026-10-28'&&basics.size===8&&rows.size===1288,'AUDIT_SCOPE_OR_CALENDAR');
  for(const symbol of symbols)for(const date of dates)check(rows.has(symbol+'|'+date),'AUDIT_MISSING_BAR');
  const orderedActions=[...actions.values()].sort((a,b)=>a.ex.localeCompare(b.ex)||a.key.localeCompare(b.key));
  const sideRows:Record<string,any>={};
  const perShares=new Map<string,number|null>();
  for(const a of orderedActions){
    check(/^\d+(\.\d+)?$/.test(a.amount),'AUDIT_CASH_AMOUNT');const [before,after='']=a.amount.split('.');let n=BigInt(before+after)*100n,d=10n**BigInt(after.length);let first=n,second=d;while(second!==0n){[first,second]=[second,first%second];}n/=first;d/=first;
    const numeratorFen=n.toString(),denominator=d.toString();const factSha256=e3CanonicalDigest({sourceAction:a,precisionPolicy:'AGGREGATE_HALF_UP_FEN_V1',numeratorFen,denominator});sideRows[a.key]={actionId:a.key,sourceActionSha256:e3CanonicalDigest(a),sourceAmountCny:a.amount,numeratorFen,denominator,factSha256};const legacy=d===1n?Number(n):null;check(legacy===null||Number.isSafeInteger(legacy),'AUDIT_PER_SHARE_RANGE');perShares.set(a.key,legacy);
  }
  check(e3CanonicalDigest(rationalCash)===e3CanonicalDigest(sideRows),'AUDIT_RATIONAL_CASH_SIDE_TABLE');
  const blocked=orderedActions.filter(a=>a.ex>=dates[0]&&a.ex<=dates.at(-1)!).filter(a=>a.stocks===''||Number(a.stocks)!==0);
  const eligible=dates.slice(19).filter(date=>!blocked.length||date<blocked[0].ex);
  if(engineeringSessionLimit!==undefined)check(synthetic&&Number.isSafeInteger(engineeringSessionLimit)&&engineeringSessionLimit>=2&&engineeringSessionLimit<=eligible.length,'AUDIT_ENGINEERING_LIMIT_FORBIDDEN');
  const selected=engineeringSessionLimit===undefined?eligible:eligible.slice(0,engineeringSessionLimit);
  check(fixture.sessions.length===selected.length,'AUDIT_INCOMPLETE_OR_OVERLONG_PREFIX');
  const empty={initialCashFen:10000000,orders:[],reservations:[],attemptResolutions:[],fills:[],lots:[],chains:[],receivables:[],liabilities:[],appliedActions:[],positionPolicies:[],riskStates:[]};
  check(e3CanonicalDigest(fixture.initialization)===e3CanonicalDigest(empty),'AUDIT_INITIALIZATION');
  check(fixture.schemaVersion==='fams.elg-e3.fixture.v1'&&fixture.fixtureId==='fixed-eight-rational-C0'&&fixture.sourceFixturePath==='sealed:807/qualification.json'&&fixture.armId===policy.arm&&fixture.cellId==='fixed-eight-conditional-not-alpha'&&fixture.costSliceId==='5bp'&&fixture.depthProfileId==='BASE'&&fixture.durationPolicyId==='OFF','AUDIT_MODEL_IDENTITY');
  let compared=0;
  for(let index=0;index<selected.length;index++){
    const date=selected[index];const sourceIndex=dates.indexOf(date);const s=fixture.sessions[index];check(s.sessionIndex===index&&s.sessionDate===date&&s.sessionCloseAt===date+'T15:00:00+08:00'&&s.isCanonicalSession,'AUDIT_SESSION_ORDER');
    const sf={factId:'modeled-session|'+date,factSha256:e3CanonicalDigest({date,policy}),sessionIndex:index,sessionDate:date,sessionCloseAt:date+'T15:00:00+08:00',isCanonicalSession:true,regime:'riskOn',breadth20Ppm:1000000,breadth60Ppm:1000000,selectedSymbols:symbols,symbolWeights:symbols.map(symbol=>({symbol,weightPpm:125000}))};
    check(e3CanonicalDigest(s.sessionFact)===e3CanonicalDigest(sf)&&s.expectedVectorId===e3CanonicalDigest({date,policy}),'AUDIT_SESSION_MODEL');
    check(s.symbolFacts.length===8&&s.symbolFacts.every((b,i)=>b.symbol===symbols[i]),'AUDIT_EXACT_UNIVERSE');
    for(const b of s.symbolFacts){
      const raw=rows.get(b.symbol+'|'+date)!;const v=raw.v;const f=integerFen;
      const bar={date:v.date,code:v.code,open:f(v.open),high:f(v.high),low:f(v.low),close:f(v.close),preclose:f(v.preclose),volume:Number(v.volume),isSt:v.isST==='1',isSuspended:v.tradestatus==='0',refs:raw.ref};
      let tr=0;for(let k=sourceIndex-19;k<=sourceIndex;k++){const r=rows.get(b.symbol+'|'+dates[k])!.v;tr+=Math.max(f(r.high)-f(r.low),Math.abs(f(r.high)-f(r.preclose)),Math.abs(f(r.low)-f(r.preclose)));}
      const atr=Math.floor((tr+10)/20);const limit=bar.isSt?5:b.symbol==='sz.300750'?20:10;
      const expected={factId:'raw|'+b.symbol+'|'+date,factSha256:e3CanonicalDigest({bar,model:policy.signalBasis,atr}),symbol:b.symbol,observedAt:String(raw.ref.observedAt),effectiveAt:date+'T15:00:00+08:00',isSt:bar.isSt,isSuspended:bar.isSuspended,grade:'D',trendValid:true,rawOpenFen:bar.open,rawHighFen:bar.high,rawLowFen:bar.low,rawCloseFen:bar.close,rawVolume:bar.volume,rawProvenanceId:String(raw.ref.rowSha256),qfqOpenFen:bar.open,qfqHighFen:bar.high,qfqLowFen:bar.low,qfqCloseFen:bar.close,qfqAtr20Fen:atr,qfqProvenanceId:policy.signalBasis,upperLimitFen:Math.floor((bar.preclose*(100+limit)+50)/100),lowerLimitFen:Math.floor((bar.preclose*(100-limit)+50)/100),maxFillQty:1000000};
      check(e3CanonicalDigest(b)===e3CanonicalDigest(expected),'AUDIT_PRICE_MODEL_ATR_LIMIT_OR_SOURCE');compared+=4;
      const rule={ruleId:'modeled-rule|'+b.symbol,exchange:b.symbol.startsWith('sh.')?'SSE':'SZSE',board:b.symbol==='sz.300750'?'CHINEXT':'MAIN',effectiveFrom:dates[0],effectiveTo:null,minBuyQty:100,buyQtyStep:100,minSellQty:100,sellQtyStep:100,oddLotSellPolicy:'REQUIRE_WHOLE_LOT',tickSizeFen:1,priceLimitMode:'HAS_PRICE_LIMIT',provenance:'SYNTHETIC_ENGINEERING',sourceRef:{path:'MODELED_POLICY_NOT_OFFICIAL_EXCHANGE_EVIDENCE',sha256:e3CanonicalDigest(policy),effectiveFrom:dates[0]}};
      check(e3CanonicalDigest(fixture.quantityRulesBySession?.[index]?.[b.symbol])===e3CanonicalDigest(rule),'AUDIT_QUANTITY_RULE');
    }
    const expectedActions=orderedActions.filter(a=>a.ex===date).map(a=>({factId:'action|'+a.key,factSha256:sideRows[a.key].factSha256,actionId:a.key,symbol:a.symbol,actionType:'CASH_DIVIDEND',announcedAt:a.announced+'T00:00:00+08:00',recordDate:a.record,exDate:a.ex,payDate:a.pay,dividendPerShareFen:perShares.get(a.key)??null,shareFactorNumerator:null,shareFactorDenominator:null}));
    check(e3CanonicalDigest(s.companyActionFacts)===e3CanonicalDigest(expectedActions),'AUDIT_COMPANY_ACTION_PROJECTION');
  }
  return {ok:true,rawCount:rows.size,comparedPrices:compared,verifiedSessions:selected.length,earliestBlock:blocked[0]?{date:blocked[0].ex,symbol:blocked[0].symbol,amount:blocked[0].amount}:null,uniqueObservedActions:orderedActions.length,fixtureSha256:digest(fixture)};
}
export function verify(fixture:V3Fixture, events:readonly V3Event[], finalState:V3ProjectedState, rationalCash:Record<string,any>) {
  const replay=v3ReplayJournal(fixture,events,rationalCash);
  check(replay.ok,`INDEPENDENT_REPLAY_FAILED:${JSON.stringify(replay.checks.filter(x=>!x.ok))}`);
  check(JSON.stringify(replay.state)===JSON.stringify(finalState),'INDEPENDENT_FINAL_STATE_MISMATCH');
  let cash=fixture.initialization.initialCashFen,pending=0,receivables=0,cost=0; const shares=new Map<string,number>(); const byDate:any[]=[];
  for(const e of events){const p=e.payload as any;
    if(e.kind==='ORDER_FILL_COMMITTED'){const f=p.fill;check(Number.isSafeInteger(f.rawNotionalFen)&&Number.isSafeInteger(f.costFen),'NON_INTEGER_FILL');const sign=f.side==='buy'?1:-1;shares.set(f.symbol,(shares.get(f.symbol)||0)+sign*f.qty);cash-=sign*f.rawNotionalFen+f.costFen;cost+=f.costFen;}
    if(e.kind==='COMPANY_ACTION_APPLIED'){
      for(const t of p.lotTransforms||[]){const symbol=p.symbol;shares.set(symbol,(shares.get(symbol)||0)+t.qtyAfter-t.qtyBefore);}
      if(p.createdReceivable)receivables+=p.createdReceivable.netFen;
    }
    if(e.kind==='RECEIVABLE_TO_PENDING'){receivables-=p.netFen;pending+=p.netFen;}
    if(e.kind==='PENDING_CASH_CREDITED'){pending-=p.netFen;cash+=p.netFen;}
    if(e.kind==='SESSION_CLOSED'){
      const session=fixture.sessions[e.sessionIndex];let marked=0;
      for(const b of session.symbolFacts)marked+=(shares.get(b.symbol)||0)*b.rawCloseFen;
      const derivedNav=cash+pending+receivables+marked;
      check(derivedNav===p.navFen,'DAILY_CASH_SHARE_CONSERVATION_FAILED');
      check([cash,pending,receivables,marked,cost,derivedNav,...shares.values()].every(Number.isSafeInteger),'UNSAFE_ECONOMIC_INTEGER');
      byDate.push({date:e.sessionDate,cashFen:cash,pendingFen:pending,receivablesFen:receivables,markedSharesFen:marked,derivedNavFen:derivedNav,declaredNavFen:p.navFen,errorFen:derivedNav-p.navFen,shares:Object.fromEntries(shares)});
    }
  }
  check(cash===finalState.availableCashFen+finalState.reservedCashFen,'FINAL_CASH_CONSERVATION_FAILED');
  check(pending===finalState.pendingCashCreditFen&&receivables===finalState.receivablesFen&&cost===finalState.cumulativeCostFen,'FINAL_BUCKET_CONSERVATION_FAILED');
  for(const symbol of new Set([...shares.keys(),...finalState.lots.map(l=>l.symbol)]))check((shares.get(symbol)||0)===finalState.lots.filter(l=>l.symbol===symbol).reduce((n,l)=>n+l.qty,0),'FINAL_SHARE_CONSERVATION_FAILED');
  return {ok:true,independentReplay:{ok:replay.ok,checks:replay.checks.length,verifiedBoundaryCount:replay.verifiedBoundaryCount,failedCheckIds:replay.failedCheckIds},cashShareConservation:{ok:true,byDate,finalCashErrorFen:cash-finalState.availableCashFen-finalState.reservedCashFen,allDailyErrorsZero:byDate.every(r=>r.errorFen===0)},fills:finalState.fills.length,sessionCount:byDate.length};
}
export function rejects(f:()=>unknown){try{f();return false;}catch{return true;}}
