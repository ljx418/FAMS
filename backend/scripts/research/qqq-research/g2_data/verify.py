"""Independent raw-source/leaf inventory verifier. No producer imports."""
import json,csv,io,zipfile,hashlib,calendar,collections
from datetime import date
from decimal import Decimal

def check(ok,name):
 if not ok:raise ValueError('VERIFY_'+name)
def sha(b):return hashlib.sha256(b).hexdigest()
def decode_lines(b):return [json.loads(x) for x in b.splitlines() if x]
def verify(raws,ids,files):
 manifest=json.loads(files['manifest.json']);check(set(files)==set(manifest['files'])|{'manifest.json'},'FILE_SET')
 required={'source-quality.json','overlap-differences.jsonl','overlap-summary.json','actions/catalog.jsonl','actions/original-parents.json','actions/split-fact.json','calendar/development.jsonl','calendar/layers.json','qualification/sources.json','chains/segments.jsonl','chains/decisions.json','accounts/preflight.jsonl','accounts/denominators.json','qualification/R_F_matrix.json','summary.json','report.md'}|{'sources/'+s+'.'+p+'.oc.jsonl' for s in ('QQQ','SPY') for p in ('LEAN','SINA','MARILUX')}|{'chains/'+c+'.'+s+'.routing.jsonl' for c in ('A','B') for s in ('QQQ','SPY')}
 check(set(manifest['files'])==required,'REQUIRED_PAYLOAD_SET')
 check(manifest['QQQ1Accepted'] is False and manifest['QQQ2Activated'] is False,'MANIFEST_QUALIFICATION')
 for n,b in raws.items():check(len(b)==ids[n]['bytes'] and sha(b)==ids[n]['sha256'],'RAW_HASH')
 for n,m in manifest['files'].items():check({'bytes':len(files[n]),'sha256':sha(files[n])}==m,'PAYLOAD_HASH')
 def flags(row):
  vals={};ff=[]
  for k in ('open','high','low','close','volume'):
   try:v=Decimal(str(row[k]));v=v if v.is_finite() else None
   except Exception:v=None
   vals[k]=v
   if v is None or (v<0 if k=='volume' else v<=0):ff.append('INVALID_'+k.upper())
  if all(vals[x] is not None for x in ('open','high','low','close')) and not(vals['low']<=vals['open']<=vals['high'] and vals['low']<=vals['close']<=vals['high']):ff.append('OHLC_ORDER')
  return ff
 old_manifest=json.loads(raws['legacy-manifest.json']);originals={};projections={};source_stats={}
 for sym in ('QQQ','SPY'):
  for provider in ('LEAN','SINA','MARILUX'):
   key=sym+'.'+provider;member=None
   if provider=='MARILUX':
    inp='prices.zip';member=sym+'_day_none_2003-09-10_2015-12-31.csv'
    with zipfile.ZipFile(io.BytesIO(raws[inp])) as z:rows=list(csv.DictReader(io.StringIO(z.read(member).decode('utf-8-sig'))))
    upstream={'source':'ORIGINAL_VENDOR_CSV_NONE','sha256':ids[inp]['sha256']}
   else:
    inp=key+'.development.json';rows=json.loads(raws[inp])['rows'];upstream=old_manifest['inputs'][('L' if provider=='LEAN' else 'S')+sym]
   expected=[]
   for i,r in enumerate(rows):
    ff=flags(r);expected.append({'symbol':sym,'provider':provider,'date':r['date'],'open':str(r['open']),'close':str(r['close']),'oc_status':'INVALID_OC' if any(x in ff for x in ('INVALID_OPEN','INVALID_CLOSE')) else 'FINITE_POSITIVE_OC_ONLY','quality_flags':ff,'input':inp,'input_sha256':ids[inp]['sha256'],'locator':{'member':member,'csv_physical_line':i+2 if member else None,'json_rows_index':i if not member else None},'upstream_parent':upstream,'transform':'IDENTITY_OF_ACCEPTED_DECODED_DECIMAL_TEXT_NO_NEW_ADJUSTMENT'})
   actual=decode_lines(files['sources/'+key+'.oc.jsonl']);check(actual==expected,'OC_RAW_EXACT_SET_'+key);originals[key]={r['date']:r for r in rows};projections[key]={r['date']:r for r in expected}
   check([r['date'] for r in actual]==sorted(set(r['date'] for r in actual)),'ORDERED_DATES')
 cal=[r for r in decode_lines(raws['calendar.jsonl']) if '1999-01-01'<=r['date']<='2015-12-31'];check(decode_lines(files['calendar/development.jsonl'])==cal,'CALENDAR_EXACT')
 dates={sym:[r['date'] for r in cal if r['date']>=('1999-03-10' if sym=='QQQ' else '1999-01-01')] for sym in ('QQQ','SPY')}
 for key,ix in projections.items():
  sym=key.split('.')[0];rows=list(ix.values());source_stats[key]={'rows':len(rows),'first':rows[0]['date'] if rows else None,'last':rows[-1]['date'] if rows else None,'missing':sorted(set(dates[sym])-ix.keys()),'extra':sorted(ix.keys()-set(dates[sym])),'invalidOC':[r['date'] for r in rows if r['oc_status']=='INVALID_OC'],'qualityFlagRows':[{k:r[k] for k in ('date','quality_flags','locator')} for r in rows if r['quality_flags']],'nominalExecutionQualified':False,'numericTransform':'NO_NEW_SCALING','parentQualificationRetained':True}
 check(json.loads(files['source-quality.json'])==source_stats,'SOURCE_QUALITY')
 actions=[];source=json.loads(raws['actions.json'])
 for i,r in enumerate(source['rows']):
  if r['symbol'] in dates and (not isinstance(r.get('exDate'),str) or dates[r['symbol']][0]<=r['exDate']<='2015-12-31'):actions.append((i,r))
 actual=decode_lines(files['actions/catalog.jsonl']);check(len(actual)==len(actions),'ACTION_COUNT');mapped={r['id']:r for r in actual}
 for i,r in actions:
  unknown=not isinstance(r.get('exDate'),str);a=mapped.get(r['symbol']+':DIV:'+(r['exDate'] if not unknown else 'UNKNOWN_EX_SOURCE_ROW_'+str(i)));check(a is not None and a['source_record']==r and a['json_rows_index']==i and a['input_sha256']==ids['actions.json']['sha256'] and a['event_completeness_proven'] is False,'ACTION_RAW_EXACT_SET')
  expected_fields={'exDate':'BLOCKED_UNKNOWN_EX' if unknown else 'VERIFIED_LISTED_CANDIDATE_FIELD','amount':'BLOCKED_FORMAL_CASH_BASIS_NOT_QUALIFIED','recordDate':'PRESENT_CANDIDATE' if r['recordDate'] else 'MISSING','paymentDate':'PRESENT_HISTORICAL_CANDIDATE_NOT_FORMAL' if r['paymentDate'] else 'UNKNOWN_KEEP_RECEIVABLE'};check(a['field_status']==expected_fields,'ACTION_FIELD_STATUS')
  expected_blocks=[]
  if unknown:expected_blocks.append('BLOCKED_EVENT_EX_UNKNOWN_AFFECTS_ALL_ACCOUNTS')
  try:amount=Decimal(str(r.get('amount')));invalid_amount=not amount.is_finite() or amount<=0
  except Exception:invalid_amount=True
  if invalid_amount:expected_blocks.append('BLOCKED_EVENT_AMOUNT')
  if not unknown and r['exDate'] not in dates[r['symbol']]:expected_blocks.append('BLOCKED_EX_NOT_SESSION')
  if not unknown and r['paymentDate'] is not None and r['paymentDate']<r['exDate']:expected_blocks.append('BLOCKED_PAY_BEFORE_EX')
  check(a['known_input_blocks']==expected_blocks,'ACTION_BLOCKS_EXACT_FROM_RAW')
 check(json.loads(files['actions/original-parents.json'])==source['parents'] and files['actions/split-fact.json']==raws['split-receipt.json'],'EVENT_PARENTS_SPLIT')
 chain_index={};decision=json.loads(files['chains/decisions.json']);allseg=[]
 for chain in ('A','B'):
  for sym in ('QQQ','SPY'):
   key=chain+'.'+sym;rr=[];seg=[]
   for d in dates[sym]:
    provider='LEAN'
    if chain=='A' and d>='2003-09-10':provider='MARILUX'
    if chain=='B' and sym=='QQQ' and '2004-12-01'<=d<='2011-03-22' and d not in originals[sym+'.LEAN']:provider='MARILUX'
    p=projections[sym+'.'+provider].get(d);state='MISSING' if p is None else p['oc_status'];rr.append({'date':d,'symbol':sym,'provider':provider,'source':sym+'.'+provider,'source_input':None if p is None else p['input'],'source_locator':None if p is None else p['locator'],'source_sha256':None if p is None else p['input_sha256'],'status':state,'economic_use_allowed':False})
    if not seg or (seg[-1]['provider'],seg[-1]['physicalStatus'])!=(provider,state):seg.append({'first':d,'last':d,'provider':provider,'physicalStatus':state,'sessionCount':1,'minimumUnitAndSplitStatus':'BLOCKED','economicUseAllowed':False})
    else:seg[-1]['last']=d;seg[-1]['sessionCount']+=1
   check(decode_lines(files['chains/'+key+'.routing.jsonl'])==rr,'ROUTE_RAW_'+key);chain_index[key]={r['date']:r for r in rr};allseg.extend({'chain':chain,'symbol':sym,**r} for r in seg)
   expected={'sessions':len(rr),'missing':[r['date'] for r in rr if r['status']=='MISSING'],'invalidOC':[r['date'] for r in rr if r['status']=='INVALID_OC'],'physicalCoverageComplete':all(r['status']=='FINITE_POSITIVE_OC_ONLY' for r in rr),'economicStatus':'BLOCKED_MINIMUM_UNIT_SPLIT_RIGHTS','researchRPassed':False,'formalFPassed':False,'segments':seg,'sharedSourceNotIndependentEvidence':True};check(decision[key]==expected,'CHAIN_DECISION')
 check(decode_lines(files['chains/segments.jsonl'])==allseg,'SEGMENTS')
 diff=[];stats={}
 for sym in ('QQQ','SPY'):
  for pa,pb in [('LEAN','SINA'),('LEAN','MARILUX'),('SINA','MARILUX')]:
   a,b=originals[sym+'.'+pa],originals[sym+'.'+pb];common=sorted(a.keys()&b.keys());counts={'open':0,'close':0};invalid=0
   for d in common:
    for field in ('open','close'):
     x,y=Decimal(str(a[d][field])),Decimal(str(b[d][field]))
     if not x.is_finite() or not y.is_finite():
      invalid+=1;diff.append({'symbol':sym,'date':d,'sourceA':pa,'sourceB':pb,'field':field,'valueA':str(a[d][field]),'valueB':str(b[d][field]),'absoluteDifference':None,'comparisonStatus':'BLOCKED_NONFINITE_INPUT'});continue
     delta=abs(x-y)
     if delta>Decimal('.01'):counts[field]+=1;diff.append({'symbol':sym,'date':d,'sourceA':pa,'sourceB':pb,'field':field,'valueA':str(a[d][field]),'valueB':str(b[d][field]),'absoluteDifference':str(delta)})
   stats[sym+'.'+pa+'.'+pb]={'overlapSessions':len(common),'outsideCent':counts,'nonfiniteComparisons':invalid,'independentLineageProven':False}
 check(decode_lines(files['overlap-differences.jsonl'])==diff and json.loads(files['overlap-summary.json'])==stats,'FULL_OVERLAP')
 # Account IDs, dates, holding coverage and warmup reconstructed independently.
 configs=['Q0','Q1','Q2','Q3','S0','S1','S2','CASH','STATIC_0256892_BH','STATIC_0256892_M','STATIC_050_M','STATIC_090_M','SPY_BH'];expected_accounts=[];expected_counts={}
 for chain in ('A','B'):
  for config in configs:
   sym='SPY' if config=='SPY_BH' else 'QQQ';ds=dates[sym];starts=list(dict.fromkeys(d[:7] for d in ds));starts=[next(d for d in ds if d[:7]==m) for m in starts];route_rows=chain_index[chain+'.'+sym]
   for months in (12,24,36):
    count={'scheduled':0,'complete':0,'censored':0,'blocked':0,'no_trade':'NOT_EVALUATED_DATA_ONLY'}
    for start in starts:
     x=date.fromisoformat(start);year=x.year+(x.month-1+months)//12;month=(x.month-1+months)%12+1;t=date(year,month,min(x.day,calendar.monthrange(year,month)[1])).isoformat();censored=t>'2015-12-31';end=None if censored else max(d for d in ds if d<=t);holding=[d for d in ds if start<=d<=t] if not censored else [];bad=0 if config=='CASH' else sum(route_rows[d]['status']!='FINITE_POSITIVE_OC_ONLY' for d in holding);reasons=[];warm=None
     if not censored and config!='CASH':
      if bad:reasons.append('BLOCKED_OC_COVERAGE')
      def invalid_action(r):
       if not isinstance(r.get('exDate'),str):return True
       try:amount=Decimal(str(r.get('amount')));bad_amount=not amount.is_finite() or amount<=0
       except Exception:bad_amount=True
       return bad_amount or r['exDate'] not in ds or (r['paymentDate'] is not None and r['paymentDate']<r['exDate'])
      if any(r['symbol']==sym and invalid_action(r) and (not isinstance(r.get('exDate'),str) or start<=r['exDate']<=end) for i,r in actions):reasons.append('BLOCKED_EVENT_INPUT')
      if config in ('Q1','Q2','Q3'):
       prior=[d for d in ds if d[:7]<start[:7]];last=prior[-1] if prior else None;selected=prior[-200:];warm={'lastCompletedMonthEnd':last,'requiredSessions':200,'actualAvailablePriorSessions':len(prior),'start':selected[0] if len(prior)>=200 else None}
       if len(prior)<200 or any(route_rows[d]['status']!='FINITE_POSITIVE_OC_ONLY' for d in selected):reasons.append('BLOCKED_WARMUP')
      if config in ('S0','S1','S2'):
       prior=[d for d in ds if d<start];warm={'HHistoryStart':'1999-03-10','HValue':'NOT_COMPUTED','requiredPriorSessions':len(prior),'invalidOrMissingPriorSessions':sum(route_rows[d]['status']!='FINITE_POSITIVE_OC_ONLY' for d in prior),'rawSplitHistoryQualified':False};reasons.append('BLOCKED_WARMUP')
      reasons.append('BLOCKED_CHAIN_MINIMUM_UNIT_SPLIT_RIGHTS')
     state='CENSORED' if censored else 'BLOCKED' if reasons else 'COMPLETE_DATA_DEPENDENCIES_ONLY';count['scheduled']+=1;count['censored' if censored else 'blocked' if reasons else 'complete']+=1
     expected_accounts.append({'id':chain+':'+config+':'+str(months)+':'+start,'chain':chain,'config':config,'symbol':None if config=='CASH' else sym,'months':months,'start':start,'target':t,'end':end,'state':state,'reasons':reasons,'badHoldingOCSessions':bad,'warmup':warm,'calendarBasis':'D0_RULE_DATE_ONLY','formalCalendarQualified':False,'economicResultComputed':False,'requires':['calendar'] if config=='CASH' else ['symbol','currency','open','close','split-state','listed-actions','rights']})
    expected_counts[chain+'.'+config+'.'+str(months)]=count
 check(decode_lines(files['accounts/preflight.jsonl'])==expected_accounts,'ALL_ACCOUNT_EXACT_SET');check(json.loads(files['accounts/denominators.json'])==expected_counts,'ACCOUNT_DENOMINATORS')
 qualifiers=json.loads(files['qualification/sources.json']);check(len(qualifiers)==48 and all(r['status'] in ('VERIFIED','APPROVED_ASSUMPTION','BLOCKED') for r in qualifiers),'QUAL_STATUS')
 for r in qualifiers:
  if r['field'] in ('as_traded_unit_and_split_pipeline','independent_lineage','full_raw_OHLCV'):check(r['status']=='BLOCKED','NO_SOURCE_PROMOTION')
  for e in r['evidence']:check(e['sha256']==ids[e['input']]['sha256'],'EVIDENCE_IDENTITY')
 expected_fields={'physical_identity','dates_and_OC','symbol_alias','as_traded_unit_and_split_pipeline','internal_use_rights','vendor_session_execution','independent_lineage','full_raw_OHLCV'}
 check({(r['source'],r['field']) for r in qualifiers}=={(k,f) for k in originals for f in expected_fields},'SOURCE_QUAL_EXACT_SET')
 for r in qualifiers:
  expected_status='BLOCKED' if r['field'] in ('as_traded_unit_and_split_pipeline','independent_lineage','full_raw_OHLCV') or (r['field']=='internal_use_rights' and not r['source'].endswith('MARILUX')) else 'APPROVED_ASSUMPTION' if r['field']=='vendor_session_execution' else 'BLOCKED' if r['field']=='dates_and_OC' and source_stats[r['source']]['invalidOC'] else 'VERIFIED'
  check(r['status']==expected_status,'QUAL_STATUS_EXACT')
 rf=json.loads(files['qualification/R_F_matrix.json']);check(rf['researchR']=={k:'BLOCKED_MINIMUM_UNIT_SPLIT_RIGHTS' for k in decision} and rf['researchRReceiptSigned'] is False and rf['formalFReceiptSigned'] is False and rf['QQQ1Accepted'] is False and rf['QQQ2Activated'] is False,'NO_RF_PROMOTION')
 expected_rf={'instrument_and_identity':'PARTIAL','raw_OHLCV_units_and_causal_splits':'BLOCKED','full_development_coverage':'PHYSICAL_ROUTE_COMPLETE_ONLY','independent_nominal_anchors':'BLOCKED','actions_ex_amount_record_pay_splits':'BLOCKED','source_rights_and_lineage':'PARTIAL','calendar_venue_timezone_earlyclose':'PARTIAL','separate_validation_physical_qualification':'BLOCKED_NOT_OPENED_IN_G2','rebuild_and_traceability':'CANDIDATE'}
 check(len(rf['requirements'])==9 and {r['requirement']:r['formalFStatus'] for r in rf['requirements']}==expected_rf and rf['eventCompletenessProven'] is False and rf['unmodelledEventEffect']=='unquantified' and rf['G1AcceptedScopeNotExtended'] is True,'FORMAL_REQUIREMENT_MATRIX')
 cc=json.loads(files['calendar/layers.json']);check(cc=={'D0':'VERIFIED_DEVELOPMENT_DATE_SET_FACT_ONLY','D1':'BLOCKED_ALL_HISTORICAL_VENUES_UNVERIFIED','D2':'BLOCKED_ALL_HISTORICAL_EARLY_CLOSE_TIMES_UNVERIFIED','rows':len(cal),'earlyClose':[r for r in cal if r['earlyClose']],'evidence':'391','originalCalendarSHA256':ids['calendar.jsonl']['sha256']},'CALENDAR_LAYERS')
 summary=json.loads(files['summary.json']);check(summary['sourceRows']=={k:len(v) for k,v in originals.items()} and summary['chains']==decision and summary['accountRows']==len(expected_accounts) and summary['accountCounts']==dict(collections.Counter(r['state'] for r in expected_accounts)),'SUMMARY_COUNTS')
 check(summary['actions']=={sym:sum(r['symbol']==sym for i,r in actions) for sym in ('QQQ','SPY')} and summary['unknownPay']==[a['id'] for a in sorted(actual,key=lambda x:x['id']) if a['source_record']['paymentDate'] is None] and summary['calendarSessions']==len(cal) and summary['earlyCloseSessions']==sum(r['earlyClose'] for r in cal),'SUMMARY_FACTS')
 check(summary['RPassed'] is False and summary['FPassed'] is False and summary['QQQ1Accepted'] is False and summary['QQQ2Activated'] is False and summary['newEconomicProfiles']==0 and summary['network']==0,'SUMMARY_SCOPE')
 check(summary['inputIdentities']=={n:{'bytes':v['bytes'],'sha256':v['sha256']} for n,v in ids.items()},'SUMMARY_INPUTS')
 expected_report='# G2 full development physical candidate\n\nData only. No strategy, return or validation-price calculation.\n\n'+json.dumps({k:summary[k] for k in ('sourceRows','actions','unknownPay','calendarSessions','accountRows','accountCounts')},indent=2,sort_keys=True)+'\n\nA/B routes follow preregistered physical coverage. Both remain blocked for economic use by unqualified minimum units, split state and rights. Finite O/C, complete dates and G1 short-window approval do not resolve these facts. All originals, anomalies and field provenance are preserved. R/F receipts are not signed. QQQ-1/2 are not accepted. Full R/F and account inventories accompany this report. G3 must audit original requirements independently; no generic new-source search is authorized.\n';check(files['report.md']==expected_report.encode(),'REPORT')
 return {'verdict':'INDEPENDENT_RAW_AND_DEPENDENCY_RECONSTRUCTION_PASSED','sourceRows':sum(len(v) for v in originals.values()),'actions':len(actions),'accountRows':len(expected_accounts),'payloads':len(required),'financialFunctionsImported':False,'QQQ1Accepted':False,'QQQ2Activated':False}
