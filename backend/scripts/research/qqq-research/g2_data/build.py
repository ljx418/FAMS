"""Physical projections/dependency inventories only. No strategy or return calculation."""
import calendar,csv,io,json,hashlib,zipfile,math,stat,bisect
from datetime import date
from decimal import Decimal,InvalidOperation
CONFIGS=['Q0','Q1','Q2','Q3','S0','S1','S2','CASH','STATIC_0256892_BH','STATIC_0256892_M','STATIC_050_M','STATIC_090_M','SPY_BH']
END='2015-12-31'
def need(ok,reason):
 if not ok:raise ValueError(reason)
def encode(v):return (json.dumps(v,sort_keys=True,ensure_ascii=False,allow_nan=False,indent=2)+'\n').encode()
def sha(b):return hashlib.sha256(b).hexdigest()
def lines(rows):return b''.join((json.dumps(r,sort_keys=True,ensure_ascii=False,allow_nan=False)+'\n').encode() for r in rows)
def day(s):need(type(s) is str and date.fromisoformat(s).isoformat()==s,'DATE');return s
def finite(v):
 try:x=Decimal(str(v));return x if x.is_finite() else None
 except (InvalidOperation,ValueError):return None
def quality(r):
 q=[];values={k:finite(r.get(k)) for k in ('open','high','low','close','volume')}
 for k,v in values.items():
  if v is None or (v<0 if k=='volume' else v<=0):q.append('INVALID_'+k.upper())
 if all(values[k] is not None for k in ('open','high','low','close')):
  if not values['low']<=min(values['open'],values['close'])<=max(values['open'],values['close'])<=values['high']:q.append('OHLC_ORDER')
 return q

def project_sources(raws,ids):
 manifest=json.loads(raws['legacy-manifest.json']);out={};audit={}
 for symbol in ('QQQ','SPY'):
  start='1999-03-10' if symbol=='QQQ' else '1999-01-01'
  for provider in ('LEAN','SINA','MARILUX'):
   if provider!='MARILUX':
    key=symbol+'.'+provider+'.development.json';v=json.loads(raws[key]);need(v['symbol']==symbol and v['provider']==provider and not v['nominalExecutionQualified'],'SOURCE_IDENTITY')
    need(manifest['files'][key]=={'bytes':len(raws[key]),'sha256':sha(raws[key])},'PARENT_MANIFEST')
    source=v['rows'];lineage=manifest['inputs'][('L' if provider=='LEAN' else 'S')+symbol];member=None
   else:
    key='prices.zip';member=symbol+'_day_none_2003-09-10_2015-12-31.csv'
    with zipfile.ZipFile(io.BytesIO(raws[key])) as z:
     infos=z.infolist();need(len(infos)<=16 and len({p.filename for p in infos})==len(infos) and sum(p.file_size for p in infos)<64*1024*1024,'ZIP_LIMITS')
     for i in infos:need(not i.filename.startswith('/') and '..' not in i.filename.split('/') and '\\' not in i.filename and not stat.S_ISLNK(i.external_attr>>16) and not i.flag_bits&1 and i.file_size<=max(i.compress_size,1)*200,'ZIP_UNSAFE')
     source=list(csv.DictReader(io.StringIO(z.read(member).decode('utf-8-sig'))))
    lineage={'source':'ORIGINAL_VENDOR_CSV_NONE','sha256':ids[key]['sha256']}
   rows=[]
   for n,r in enumerate(source):
    day(r['date']);need(start<=r['date']<=END,'SOURCE_OUTSIDE_DEVELOPMENT')
    flags=quality(r)
    rows.append({'symbol':symbol,'provider':provider,'date':r['date'],'open':str(r['open']),'close':str(r['close']),'oc_status':'INVALID_OC' if any(x in flags for x in ('INVALID_OPEN','INVALID_CLOSE')) else 'FINITE_POSITIVE_OC_ONLY','quality_flags':flags,'input':key,'input_sha256':ids[key]['sha256'],'locator':{'member':member,'csv_physical_line':n+2 if member else None,'json_rows_index':n if not member else None},'upstream_parent':lineage,'transform':'IDENTITY_OF_ACCEPTED_DECODED_DECIMAL_TEXT_NO_NEW_ADJUSTMENT'})
   dates=[r['date'] for r in rows];need(dates==sorted(set(dates)),'SOURCE_DATES')
   out[symbol+'.'+provider]=rows
 return out

def route(chain,symbol,d,indices):
 provider='LEAN' if chain=='B' or d<'2003-09-10' else 'MARILUX'
 if chain=='B' and symbol=='QQQ' and '2004-12-01'<=d<='2011-03-22' and d not in indices[symbol+'.LEAN']:provider='MARILUX'
 r=indices[symbol+'.'+provider].get(d)
 return provider,r

def target_month(start,months):
 x=date.fromisoformat(start);n=x.year*12+x.month-1+months;y,m=divmod(n,12);return date(y,m+1,min(x.day,calendar.monthrange(y,m+1)[1])).isoformat()
def month_starts(ds):return [d for i,d in enumerate(ds) if i==0 or d[:7]!=ds[i-1][:7]]

def assemble(raws,ids):
 for n,b in raws.items():need(len(b)==ids[n]['bytes'] and sha(b)==ids[n]['sha256'],'INPUT_HASH_'+n)
 sources=project_sources(raws,ids);calendar_rows=[]
 for line in raws['calendar.jsonl'].splitlines():
  if line:
   r=json.loads(line)
   if '1999-01-01'<=r['date']<=END:day(r['date']);calendar_rows.append(r)
 dates=[r['date'] for r in calendar_rows];need(dates==sorted(set(dates)),'CALENDAR_DATES')
 calendars={s:[d for d in dates if d>=('1999-03-10' if s=='QQQ' else '1999-01-01')] for s in ('QQQ','SPY')};indices={k:{r['date']:r for r in v} for k,v in sources.items()}
 files={};source_quality={}
 for k,rows in sources.items():
  symbol,provider=k.split('.');expected=calendars[symbol];ix=indices[k];files['sources/'+k+'.oc.jsonl']=lines(rows)
  source_quality[k]={'rows':len(rows),'first':rows[0]['date'] if rows else None,'last':rows[-1]['date'] if rows else None,'missing':sorted(set(expected)-ix.keys()),'extra':sorted(ix.keys()-set(expected)),'invalidOC':[r['date'] for r in rows if r['oc_status']=='INVALID_OC'],'qualityFlagRows':[{k:r[k] for k in ('date','quality_flags','locator')} for r in rows if r['quality_flags']],'nominalExecutionQualified':False,'numericTransform':'NO_NEW_SCALING','parentQualificationRetained':True}
 files['source-quality.json']=encode(source_quality)
 # Full pairwise overlap differences, never used for selection.
 diffs=[];overlap={}
 for symbol in ('QQQ','SPY'):
  for a,b in [('LEAN','SINA'),('LEAN','MARILUX'),('SINA','MARILUX')]:
   ia=indices[symbol+'.'+a];ib=indices[symbol+'.'+b];shared=sorted(ia.keys()&ib.keys());counts={'open':0,'close':0};invalid=0
   for d in shared:
    for field in ('open','close'):
     x,y=finite(ia[d][field]),finite(ib[d][field])
     if x is None or y is None:
      invalid+=1;diffs.append({'symbol':symbol,'date':d,'sourceA':a,'sourceB':b,'field':field,'valueA':ia[d][field],'valueB':ib[d][field],'absoluteDifference':None,'comparisonStatus':'BLOCKED_NONFINITE_INPUT'});continue
     if abs(x-y)>Decimal('.01'):counts[field]+=1;diffs.append({'symbol':symbol,'date':d,'sourceA':a,'sourceB':b,'field':field,'valueA':ia[d][field],'valueB':ib[d][field],'absoluteDifference':str(abs(x-y))})
   overlap[symbol+'.'+a+'.'+b]={'overlapSessions':len(shared),'outsideCent':counts,'nonfiniteComparisons':invalid,'independentLineageProven':False}
 files['overlap-differences.jsonl']=lines(diffs);files['overlap-summary.json']=encode(overlap)
 action_source=json.loads(raws['actions.json']);need(action_source['knownEventsOnlyNotCompletenessProof'] and not action_source['QQQ1Accepted'],'ACTION_SOURCE_SCOPE');actions=[];seen=set()
 for n,r in enumerate(action_source['rows']):
  if r['symbol'] not in calendars:continue
  unknown_ex=not isinstance(r.get('exDate'),str)
  if not unknown_ex and not calendars[r['symbol']][0]<=r['exDate']<=END:continue
  if not unknown_ex:day(r['exDate'])
  key=(r['symbol'],r.get('exDate'));need(key not in seen,'DUPLICATE_ACTION');seen.add(key)
  reasons=['BLOCKED_EVENT_EX_UNKNOWN_AFFECTS_ALL_ACCOUNTS'] if unknown_ex else []
  if finite(r.get('amount')) is None or finite(r['amount'])<=0:reasons.append('BLOCKED_EVENT_AMOUNT')
  if not unknown_ex and r['exDate'] not in calendars[r['symbol']]:reasons.append('BLOCKED_EX_NOT_SESSION')
  for field in ('recordDate','paymentDate'):
   if r[field] is not None:day(r[field])
  if not unknown_ex and r['paymentDate'] is not None and r['paymentDate']<r['exDate']:reasons.append('BLOCKED_PAY_BEFORE_EX')
  actions.append({'id':r['symbol']+':DIV:'+(r['exDate'] if not unknown_ex else 'UNKNOWN_EX_SOURCE_ROW_'+str(n)),'source_record':r,'input_sha256':ids['actions.json']['sha256'],'json_rows_index':n,'field_status':{'exDate':'BLOCKED_UNKNOWN_EX' if unknown_ex else 'VERIFIED_LISTED_CANDIDATE_FIELD','amount':'BLOCKED_FORMAL_CASH_BASIS_NOT_QUALIFIED','recordDate':'PRESENT_CANDIDATE' if r['recordDate'] else 'MISSING','paymentDate':'PRESENT_HISTORICAL_CANDIDATE_NOT_FORMAL' if r['paymentDate'] else 'UNKNOWN_KEEP_RECEIVABLE'},'known_input_blocks':reasons,'event_completeness_proven':False})
 actions.sort(key=lambda x:x['id']);files['actions/catalog.jsonl']=lines(actions);files['actions/original-parents.json']=encode(action_source['parents']);files['actions/split-fact.json']=raws['split-receipt.json']
 files['calendar/development.jsonl']=lines(calendar_rows)
 files['calendar/layers.json']=encode({'D0':'VERIFIED_DEVELOPMENT_DATE_SET_FACT_ONLY','D1':'BLOCKED_ALL_HISTORICAL_VENUES_UNVERIFIED','D2':'BLOCKED_ALL_HISTORICAL_EARLY_CLOSE_TIMES_UNVERIFIED','rows':len(dates),'earlyClose':[r for r in calendar_rows if r['earlyClose']],'evidence':'391','originalCalendarSHA256':ids['calendar.jsonl']['sha256']})
 # Metadata-only qualification registry derived from accepted evidence; never from returns.
 ev={}
 for number in ('348','350','357','381','385','391','397','398','400'):
  name=next(n for n in ids if ('-'+number+'_') in n);ev[number]={'input':name,'sha256':ids[name]['sha256']}
 qualification=[]
 for key in sources:
  symbol,provider=key.split('.')
  conditions=[('physical_identity','VERIFIED','Exact immutable candidate bytes and row locators',['357' if provider!='MARILUX' else '381']),('dates_and_OC','VERIFIED' if not source_quality[key]['invalidOC'] else 'BLOCKED','Only finite positive O/C; coverage separately listed',['385']),('symbol_alias','VERIFIED','QQQ/QQQQ corporate mapping fact does not prove each vendor historical symbol implementation',['350']),('as_traded_unit_and_split_pipeline','BLOCKED','Actual original unit/split state and causal combination not qualified; no new scale inferred',['357','385','398']),('internal_use_rights','VERIFIED' if provider=='MARILUX' else 'BLOCKED','Marilux internal research declaration; sample/public access alone is not full data-rights proof',['391','398']),('vendor_session_execution','APPROVED_ASSUMPTION','Daily vendor-bar scenario, not proven RTH',['400']),('independent_lineage','BLOCKED','Overlap agreement is not independent upstream lineage',['385','391']),('full_raw_OHLCV','BLOCKED','Physical preservation and flags do not qualify all raw fields',['385','398'])]
  for field,status,reason,refs in conditions:qualification.append({'source':key,'field':field,'status':status,'reason':reason,'evidence':[ev[n] for n in refs]})
 files['qualification/sources.json']=encode(qualification)
 chains={};chain_indices={};segments=[]
 for chain in ('A','B'):
  for symbol in ('QQQ','SPY'):
   key=chain+'.'+symbol;rows=[]
   for d in calendars[symbol]:
    provider,r=route(chain,symbol,d,indices);rows.append({'date':d,'symbol':symbol,'provider':provider,'source':symbol+'.'+provider,'source_input':None if r is None else r['input'],'source_locator':None if r is None else r['locator'],'source_sha256':None if r is None else r['input_sha256'],'status':'MISSING' if r is None else r['oc_status'],'economic_use_allowed':False})
   seg=[]
   for row in rows:
    signature=(row['provider'],row['status'])
    if not seg or signature!=(seg[-1]['provider'],seg[-1]['physicalStatus']):seg.append({'first':row['date'],'last':row['date'],'provider':row['provider'],'physicalStatus':row['status'],'sessionCount':1,'minimumUnitAndSplitStatus':'BLOCKED','economicUseAllowed':False})
    else:seg[-1]['last']=row['date'];seg[-1]['sessionCount']+=1
   segments.extend([{'chain':chain,'symbol':symbol,**s} for s in seg]);chain_indices[key]={r['date']:r for r in rows};files['chains/'+key+'.routing.jsonl']=lines(rows)
   chains[key]={'sessions':len(rows),'missing':[r['date'] for r in rows if r['status']=='MISSING'],'invalidOC':[r['date'] for r in rows if r['status']=='INVALID_OC'],'physicalCoverageComplete':all(r['status']=='FINITE_POSITIVE_OC_ONLY' for r in rows),'economicStatus':'BLOCKED_MINIMUM_UNIT_SPLIT_RIGHTS','researchRPassed':False,'formalFPassed':False,'segments':seg,'sharedSourceNotIndependentEvidence':True}
 files['chains/segments.jsonl']=lines(segments);files['chains/decisions.json']=encode(chains)
 accounts=[];counts={}
 for chain in ('A','B'):
  for config in CONFIGS:
   symbol='SPY' if config=='SPY_BH' else 'QQQ';ds=calendars[symbol];routing=chain_indices[chain+'.'+symbol];valid=[routing[d]['status']=='FINITE_POSITIVE_OC_ONLY' for d in ds];prefix=[0]
   for ok in valid:prefix.append(prefix[-1]+int(not ok))
   for months in (12,24,36):
    counter={'scheduled':0,'complete':0,'censored':0,'blocked':0,'no_trade':'NOT_EVALUATED_DATA_ONLY'}
    for start in month_starts(ds):
     target=target_month(start,months);censored=target>END;idx=bisect.bisect_left(ds,start);j=bisect.bisect_right(ds,target)-1;end=None if censored else ds[j];reasons=[];warm=None;bad=0 if config=='CASH' or censored else prefix[j+1]-prefix[idx]
     if not censored and config!='CASH':
      if bad:reasons.append('BLOCKED_OC_COVERAGE')
      if any(a['source_record']['symbol']==symbol and a['known_input_blocks'] and (not isinstance(a['source_record'].get('exDate'),str) or start<=a['source_record']['exDate']<=end) for a in actions):reasons.append('BLOCKED_EVENT_INPUT')
      if config in ('Q1','Q2','Q3'):
       prior_month=[i for i in range(idx) if ds[i][:7]<start[:7]];mi=prior_month[-1] if prior_month else -1;warm={'lastCompletedMonthEnd':ds[mi] if mi>=0 else None,'requiredSessions':200,'actualAvailablePriorSessions':mi+1,'start':ds[mi-199] if mi>=199 else None}
       if mi<199 or prefix[mi+1]-prefix[max(0,mi-199)]>0:reasons.append('BLOCKED_WARMUP')
      if config in ('S0','S1','S2'):
       warm={'HHistoryStart':'1999-03-10','HValue':'NOT_COMPUTED','requiredPriorSessions':idx,'invalidOrMissingPriorSessions':prefix[idx],'rawSplitHistoryQualified':False}
       reasons.append('BLOCKED_WARMUP')
      reasons.append('BLOCKED_CHAIN_MINIMUM_UNIT_SPLIT_RIGHTS')
     state='CENSORED' if censored else ('BLOCKED' if reasons else 'COMPLETE_DATA_DEPENDENCIES_ONLY')
     counter['scheduled']+=1;counter['censored' if censored else ('blocked' if reasons else 'complete')]+=1
     accounts.append({'id':chain+':'+config+':'+str(months)+':'+start,'chain':chain,'config':config,'symbol':None if config=='CASH' else symbol,'months':months,'start':start,'target':target,'end':end,'state':state,'reasons':reasons,'badHoldingOCSessions':bad,'warmup':warm,'calendarBasis':'D0_RULE_DATE_ONLY','formalCalendarQualified':False,'economicResultComputed':False,'requires':['calendar'] if config=='CASH' else ['symbol','currency','open','close','split-state','listed-actions','rights']})
    counts[chain+'.'+config+'.'+str(months)]=counter
 files['accounts/preflight.jsonl']=lines(accounts);files['accounts/denominators.json']=encode(counts)
 original_requirements=[('instrument_and_identity','350/357/381','PARTIAL','Alias facts/physical member identity do not prove all vendor semantics'),('raw_OHLCV_units_and_causal_splits','07/09/55/385','BLOCKED','Unknown units/pipeline and retained source anomalies'),('full_development_coverage','357/381/385','PHYSICAL_ROUTE_COMPLETE_ONLY','Route coverage cannot qualify raw values'),('independent_nominal_anchors','55/385','BLOCKED','Two fixed sessions and <=.01 USD, at least one open; unresolved value/lineage facts'),('actions_ex_amount_record_pay_splits','07/09/391','BLOCKED','114 listed rows; SPY2006pay null, historical pay/cash basis/fullness unqualified'),('source_rights_and_lineage','391/397','PARTIAL','Existing internal-use/parameter-reference declarations have limited scope'),('calendar_venue_timezone_earlyclose','391','PARTIAL','D0 accepted; D1/D2 unqualified'),('separate_validation_physical_qualification','55/403','BLOCKED_NOT_OPENED_IN_G2','No 2016+ prices parsed; opaque identity is not content qualification'),('rebuild_and_traceability','G2','CANDIDATE','Exact-set independent review/seal required; no formal data receipt')]
 matrix={'requirements':[{'requirement':name,'ruleEvidence':ref,'formalFStatus':status,'reason':reason} for name,ref,status,reason in original_requirements],'researchR':{k:'BLOCKED_MINIMUM_UNIT_SPLIT_RIGHTS' for k in chains},'researchRReceiptSigned':False,'formalFReceiptSigned':False,'eventCompletenessProven':False,'unmodelledEventEffect':'unquantified','G1AcceptedScopeNotExtended':True,'QQQ1Accepted':False,'QQQ2Activated':False}
 files['qualification/R_F_matrix.json']=encode(matrix)
 summary={'stage':'QQQ-G2-PHYSICAL-PACKAGE','state':'G2_PHYSICAL_CANDIDATE','sourceRows':{k:len(v) for k,v in sources.items()},'chains':chains,'actions':{s:sum(a['source_record']['symbol']==s for a in actions) for s in calendars},'unknownPay':[a['id'] for a in actions if a['source_record']['paymentDate'] is None],'calendarSessions':len(dates),'earlyCloseSessions':sum(r['earlyClose'] for r in calendar_rows),'accountRows':len(accounts),'accountCounts':{status:sum(a['state']==status for a in accounts) for status in ('CENSORED','BLOCKED','COMPLETE_DATA_DEPENDENCIES_ONLY')},'noTrade':'NOT_EVALUATED_DATA_ONLY','RPassed':False,'FPassed':False,'QQQ1Accepted':False,'QQQ2Activated':False,'newEconomicProfiles':0,'network':0,'inputIdentities':{n:{'bytes':v['bytes'],'sha256':v['sha256']} for n,v in ids.items()}}
 files['summary.json']=encode(summary)
 report='# G2 full development physical candidate\n\nData only. No strategy, return or validation-price calculation.\n\n'+json.dumps({k:summary[k] for k in ('sourceRows','actions','unknownPay','calendarSessions','accountRows','accountCounts')},indent=2,sort_keys=True)+'\n\nA/B routes follow preregistered physical coverage. Both remain blocked for economic use by unqualified minimum units, split state and rights. Finite O/C, complete dates and G1 short-window approval do not resolve these facts. All originals, anomalies and field provenance are preserved. R/F receipts are not signed. QQQ-1/2 are not accepted. Full R/F and account inventories accompany this report. G3 must audit original requirements independently; no generic new-source search is authorized.\n'
 files['report.md']=report.encode();return files
