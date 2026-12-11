"""720 pure incremental/paper state machine; no bank/order/position implementation."""
import sys,json,hashlib,copy,base64
from datetime import datetime,date
from decimal import Decimal as D
from pathlib import Path
from zoneinfo import ZoneInfo
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_paper')
from model import budget_quote,month_add
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_delta')
from qualify import basic,overlap_statistics
SCHEMA='QQQ-PAPER-RUNTIME-v1'
FEE_PATHS=('/repo/backend/scripts/research/qqq-research/hsbc_entry/costs.py','/repo/backend/scripts/research/qqq-research/current_paper/model.py')
def canonical(obj):return (json.dumps(obj,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)+'\n').encode()
def digest(obj):return hashlib.sha256(canonical(obj)).hexdigest()
def need(ok,reason):
 if not ok:raise ValueError(reason)
def strict_json(raw):
 def pairs(items):
  out={}
  for k,v in items:need(k not in out,'DUPLICATE_JSON_KEY');out[k]=v
  return out
 def constant(v):raise ValueError('NONFINITE_JSON_CONSTANT')
 return json.loads(raw,object_pairs_hook=pairs,parse_constant=constant)
def utc(value):
 dt=datetime.fromisoformat(value.replace('Z','+00:00'));need(dt.tzinfo is not None and dt.utcoffset().total_seconds()==0,'UTC_REQUIRED');return dt
def calendar_check(sessions):
 ds=[x['date'] for x in sessions];need(ds==sorted(set(ds)) and bool(ds),'CALENDAR_UNIQUE_ORDER')
 for r in sessions:
  need(date.fromisoformat(r['date']).isoformat()==r['date'],'CALENDAR_DATE')
  need(utc(r['openUTC'])<utc(r['closeUTC']),'CALENDAR_HOURS')
  op=utc(r['openUTC']).astimezone(ZoneInfo('America/New_York'));cl=utc(r['closeUTC']).astimezone(ZoneInfo('America/New_York'))
  need(op.date().isoformat()==r['date']==cl.date().isoformat() and op.strftime('%H:%M:%S')=='09:30:00' and cl.strftime('%H:%M:%S') in ('13:00:00','16:00:00'),'CALENDAR_TIMEZONE_OR_HOURS')
 return ds
def latest_completed(sessions,now):
 calendar_check(sessions);t=utc(now);completed=[r['date'] for r in sessions if utc(r['closeUTC'])<=t]
 need(completed and t<=utc(sessions[-1]['closeUTC']),'CALENDAR_OUT_OF_SCOPE');return completed[-1]
def next_open(sessions,signal_day):
 ds=[r['date'] for r in sessions];i=ds.index(signal_day);need(i+1<len(ds),'NEXT_SESSION_MISSING');return ds[i+1]
def validate_rows(rows,symbol,sessions):
 ds=[r['date'] for r in rows];need(ds and ds==sorted(set(ds)),'PRICE_DATES')
 expected=[r['date'] for r in sessions if ds[0]<=r['date']<=ds[-1]];need(ds==expected and len(ds)>=252,'PRICE_GAPS_OR_SHORT')
 for r in rows:need(r.get('symbol')==symbol,'PRICE_SYMBOL');basic(r)
 return ds[-1]
def features(rows,symbol,sessions):
 last=validate_rows(rows,symbol,sessions);cs=[D(r['close']) for r in rows]
 return {'symbol':symbol,'currency':'USD','exchangeTimezone':'America/New_York','asOfSession':last,'P0':str(cs[-1]),'SMA200':str(sum(cs[-200:])/200),'high252':str(max(cs[-252:])),'priceRows':len(rows),'tier':'RESEARCH_R_VENDOR_DAILY_NOT_EXCHANGE_CERTIFICATION'}
def data_version(data):return digest({s:data[s] for s in ('QQQ','SPY')})
def new_state(seed_paper,data,sessions):
 ds=calendar_check(sessions);entry=seed_paper['schedule']['entryDate'];deadline=seed_paper['schedule']['deadlineDate'];need(ds[ds.index(entry)+62]==deadline,'SEED_DEADLINE')
 refs=FEE_PATHS
 c={'schema':SCHEMA,'seedPlanId':seed_paper['planId'],'anchorSession':seed_paper['marketAsOfSession'],'P0':seed_paper['features']['QQQ']['P0'],'firstSession':entry,'deadlineDate':deadline,'deadlineSessionOrdinal':63,'batches':seed_paper['schedule']['batches'],'researchBucketUSD':'5000','feeProfiles':['STANDARD18','TTC_REGULAR','TTC_SELECTED'],'calendarTier':seed_paper['calendarTier'],'feeSourceIdentities':{p:hashlib.sha256(Path(p).read_bytes()).hexdigest() for p in refs}};c['campaignId']=digest(c)
 state={'campaign':c,'dataVersion':data_version(data),'lastEvaluatedSession':None,'firstSignals':{'E2':None,'E3':None},'journal':[],'appliedBatchIds':[],'syntheticOnly':False,'splitCatalogThrough':seed_paper['marketAsOfSession']}
 return state
def journal_check(journal):
 previous=None;ids=set()
 for i,event in enumerate(journal):
  need(event['sequence']==i and event['previousHash']==previous and event['eventId'] not in ids,'JOURNAL_CHAIN')
  body={k:v for k,v in event.items() if k!='eventHash'};need(digest(body)==event['eventHash'],'JOURNAL_HASH');ids.add(event['eventId']);previous=event['eventHash']
def append_event(state,payload):
 journal=state['journal'];journal_check(journal)
 event_id=digest({k:payload[k] for k in ('campaignId','dataVersion','expectedSession','arm','kind','targetDate','status')})
 if any(e['eventId']==event_id for e in journal):return False
 event={'sequence':len(journal),'previousHash':journal[-1]['eventHash'] if journal else None,'eventId':event_id,'payload':payload};event['eventHash']=digest(event);journal.append(event);return True
def observe(state,data,sessions,now):
 state=copy.deepcopy(state);journal_check(state['journal']);c=state['campaign'];ds=calendar_check(sessions);expected=latest_completed(sessions,now);t=utc(now)
 need(digest({k:v for k,v in c.items() if k!='campaignId'})==c['campaignId'],'CAMPAIGN_IDENTITY')
 if state['journal']:need(t>=max(utc(e['payload']['observedUTC']) for e in state['journal']),'CLOCK_BEFORE_COMMITTED_OBSERVATION')
 need(set(c.get('feeSourceIdentities',{}))==set(FEE_PATHS) and all(hashlib.sha256(Path(p).read_bytes()).hexdigest()==h for p,h in c['feeSourceIdentities'].items()),'FEE_MODEL_IDENTITY_CHANGED')
 need(all(data[s] and data[s][-1]['date']<=expected for s in ('QQQ','SPY')),'FUTURE_PRICE_AFTER_OBSERVATION')
 fs={s:features(data[s],s,sessions) for s in ('QQQ','SPY')};fresh=all(x['asOfSession']==expected for x in fs.values());need(state['dataVersion']==data_version(data),'DATA_VERSION_DRIFT')
 if state['syntheticOnly']:
  for f in fs.values():f['tier']='SYNTHETIC_SCENARIO_NOT_MARKET'
 need(ds[ds.index(c['firstSession'])+62]==c['deadlineDate'],'CAMPAIGN_CALENDAR_CHANGED')
 rows=data['QQQ'];bydate={r['date']:i for i,r in enumerate(rows)};version=state['dataVersion'];new_records=0
 if fresh:
  for i,r in enumerate(rows):
   d=r['date']
   if d<c['anchorSession'] or (state['lastEvaluatedSession'] is not None and d<=state['lastEvaluatedSession']):continue
   if d>=c['deadlineDate']:break
   price=D(r['close']);sma=sum(D(x['close']) for x in rows[i-199:i+1])/200
   if not state['firstSignals']['E2'] and price<=D(c['P0'])*D('.95'):state['firstSignals']['E2']={'closeDate':d,'targetOpenDate':next_open(sessions,d),'reason':'CLOSE_LE_FIXED_0_95_P0','sourceDataVersion':version,'firstObservedUTC':now}
   if not state['firstSignals']['E3'] and price>sma:state['firstSignals']['E3']={'closeDate':d,'targetOpenDate':next_open(sessions,d),'reason':'CLOSE_GT_CONTEMPORANEOUS_SMA200','sourceDataVersion':version,'firstObservedUTC':now}
  state['lastEvaluatedSession']=expected
  prior_deadline=ds[ds.index(c['deadlineDate'])-1]
  if expected>=prior_deadline:
   for arm in ('E2','E3'):
    if not state['firstSignals'][arm]:state['firstSignals'][arm]={'closeDate':prior_deadline,'targetOpenDate':c['deadlineDate'],'reason':'SESSION63_DEADLINE','sourceDataVersion':version,'firstObservedUTC':now}
 reports=[]
 account_pause=['ACTUAL_SETTLED_CASH_UNVERIFIED','ACTUAL_FEE_PROFILE_UNVERIFIED','PERSONAL_RISK_POLICY_UNVERIFIED','FUTURE_OPEN_UNKNOWN','PRIOR_ACTUAL_FILLS_UNVERIFIED']
 for arm in ('E0','E1','E2','E3'):
  signal=state['firstSignals'].get(arm);targets=[c['firstSession']] if arm=='E0' else [b['date'] for b in c['batches']] if arm=='E1' else [signal['targetOpenDate']] if signal else []
  pending=[d for d in targets if utc(next(r['openUTC'] for r in sessions if r['date']==d))>t]
  target=pending[0] if pending else targets[-1] if targets else None
  target_time=utc(next(r['openUTC'] for r in sessions if r['date']==target)) if target else None
  status='PAUSED_DATA_STALE' if not fresh else 'WAIT_CONDITION' if target is None else 'LATE_PAPER_OBSERVATION_UNCONFIRMED' if t>=target_time else 'PAPER_CONDITIONAL_NEXT_WINDOW'
  upcoming=next((r['date'] for r in sessions if utc(r['openUTC'])>t),None)
  if arm=='E1' and fresh and target and target_time>t and target!=upcoming:status='WAIT_SCHEDULE'
  cap='1250' if arm=='E1' else '5000';estimates=[]
  if fresh and target and target_time>t:
   for profile in c['feeProfiles']:
    estimates.append({'profile':profile,'eligibilityConditional':profile!='STANDARD18','referenceOnly':True,'actualOrderShares':None,'priorBatchCashUnknown':arm=='E1',**budget_quote(profile,target,month_add(c['firstSession'],12),fs['QQQ']['P0'],'5000',cap)})
  reason=signal['reason'] if signal else 'FIXED_ENTRY_CALENDAR' if arm in ('E0','E1') else 'NO_INITIAL_OR_SUBSEQUENT_TRIGGER'
  payload={'campaignId':c['campaignId'],'dataVersion':version,'expectedSession':expected,'arm':arm,'kind':'PAPER_CONDITION_OBSERVATION','targetDate':target,'status':status,'reason':reason,'sourceAsOfSession':fs['QQQ']['asOfSession'],'observedUTC':now,'actualOrderShares':None,'actualPositionWeight':None}
  new_records+=int(append_event(state,payload));past_batches=[]
  if arm=='E1':
   for batch in c['batches']:
    if t>=utc(next(r['openUTC'] for r in sessions if r['date']==batch['date'])):
     past={**payload,'kind':'PAPER_BATCH_WINDOW','targetDate':batch['date'],'status':'LATE_PAPER_OBSERVATION_UNCONFIRMED','reason':'SCHEDULED_BATCH_OPEN_ELAPSED_NO_ACTUAL_FILL_EVIDENCE'}
     new_records+=int(append_event(state,past));past_batches.append({**past,'batch':batch['batch'],'actualFillConfirmed':False})
  reports.append({**payload,'pastBatchWindows':past_batches,'conditions':{'fixedE2AnchorP0':c['P0'],'E2Threshold':str(D(c['P0'])*D('.95')),'currentClose':fs['QQQ']['P0'] if fresh else None,'currentSMA200':fs['QQQ']['SMA200'] if fresh else None,'strictE3Above':D(fs['QQQ']['P0'])>D(fs['QQQ']['SMA200']) if fresh else None},'referenceBudgetEstimates':estimates,'pauseReasons':(['DATA_NOT_LATEST_COMPLETED_SESSION'] if not fresh else [])+account_pause})
 result={'schema':SCHEMA,'campaignId':c['campaignId'],'dataVersion':version,'dataFresh':fresh,'expectedLatestSession':expected,'features':fs,'rules':reports,'firstSignals':state['firstSignals'],'fixedCampaign':c,'newJournalRecords':new_records,'journalRecords':len(state['journal']),'executionReady':False,'actualSettledCashUSD':None,'actualPositions':None,'bankOrders':0,'moneyActions':0,'syntheticOnly':state['syntheticOnly']}
 return state,result
def plan_update(state,data,sessions,now):
 need(state['dataVersion']==data_version(data),'DATA_VERSION_DRIFT')
 latest=latest_completed(sessions,now);lasts={s:validate_rows(data[s],s,sessions) for s in ('QQQ','SPY')}
 if all(d==latest for d in lasts.values()):return {'schema':SCHEMA,'state':'NO_NEW_SESSION','latestCompletedSession':latest,'requests':[],'HTTPRequired':0,'parentDataVersion':state['dataVersion']}
 need(all(d<=latest and (date.fromisoformat(latest)-date.fromisoformat(d)).days<=31 for d in lasts.values()),'GAP_REQUIRES_REPLAN')
 requests=[]
 for sym in ('QQQ','SPY'):
  if lasts[sym]==latest:continue
  begin=data[sym][-5]['date']
  for kind,path in [('price','eod'),('split','splits')]:
   start=begin if kind=='price' else lasts[sym];query=f'from={start}&to={latest}'+('&period=d' if kind=='price' else '')+'&fmt=json'
   requests.append({'id':f'{sym}_{kind.upper()}','symbol':sym,'kind':kind,'begin':start,'end':latest,'url':f'https://eodhd.com/api/{path}/{sym}.US?{query}','maxBytes':262144,'method':'GET'})
 return {'schema':SCHEMA,'state':'EXACT_DELTA_REQUESTS_PREPARED_NOT_AUTHORIZED','latestCompletedSession':latest,'requests':requests,'HTTPRequired':len(requests),'parentDataVersion':state['dataVersion'],'freeEntitlement':'Existing owner account; no upgrade; actual response qualification required'}
def apply_delta(state,data,sessions,now,batch,allow_synthetic=False):
 if batch.get('halted429') or any(r.get('httpStatus')==429 for r in batch['responses'].values()):raise RuntimeError('HALTED429_WAITING_HUMAN')
 batch_id=digest(batch)
 if batch_id in state['appliedBatchIds']:return copy.deepcopy(state),copy.deepcopy(data),{'state':'DUPLICATE_BATCH_NOOP','dataVersion':state['dataVersion'],'newVersion':False}
 plan=plan_update(state,data,sessions,now);need(plan['requests'],'NO_DELTA_REQUESTED');need(batch['parentDataVersion']==state['dataVersion'] and batch['requests']==plan['requests'],'BATCH_PLAN_IDENTITY')
 need(not batch.get('syntheticOnly',False) or allow_synthetic,'SYNTHETIC_NOT_MARKET');need(set(batch['responses'])=={r['id'] for r in plan['requests']},'INCOMPLETE_BATCH')
 updated=copy.deepcopy(data);stats={};latest=plan['latestCompletedSession']
 for req in plan['requests']:
  r=batch['responses'][req['id']];need(r['httpStatus']==200 and not r.get('halted429',False),'PROVIDER_FAILURE_OR_429');need(r['request']==req and hashlib.sha256(canonical(r['body'])).hexdigest()==r['canonicalBodySHA256'],'RAW_REQUEST_OR_HASH')
  need(not r.get('sourceSyntheticOnly',False) or batch.get('syntheticOnly',False),'SYNTHETIC_EVIDENCE_DOWNGRADE')
  raw=base64.b64decode(r['rawBodyBase64'],validate=True);need(len(raw)<=req['maxBytes'] and hashlib.sha256(raw).hexdigest()==r['wireBodySHA256'] and strict_json(raw)==r['body'],'WIRE_BODY_IDENTITY')
  if req['kind']=='split':need(isinstance(r['body'],list) and not r['body'],'NEW_ACTION_REQUIRES_UNIT_REVIEW');continue
  rows=r['body'];need(isinstance(rows,list) and bool(rows),'EMPTY_DELTA');days=[x['date'] for x in rows];need(days==sorted(set(days)) and all(req['begin']<=d<=req['end'] for d in days),'DELTA_DATES')
  sym=req['symbol'];old=copy.deepcopy({r['date']:r for r in data[sym]});overlap=[]
  for row in rows:
   need(set(row)<={'date','open','high','low','close','volume','adjusted_close','symbol','currency','exchangeTimezone','basis'},'DELTA_UNKNOWN_FIELDS')
   need(row.get('currency','USD')=='USD' and row.get('symbol',sym) in (sym,sym+'.US') and row.get('exchangeTimezone','America/New_York')=='America/New_York','DELTA_SYMBOL_CURRENCY_TIMEZONE')
   need(row.get('basis','RAW') in ('RAW','UNADJUSTED','AS_TRADED'),'DELTA_PRICE_BASIS')
   vals=basic(row);d=row['date']
   if d in old:
    relative={k:abs(v-D(old[d][k]))/D(old[d][k]) for k,v in vals.items()};need(max(relative.values())<=D('.005'),'SOURCE_CONFLICT');overlap.append({'date':d,'relativeOHLC':{k:str(v) for k,v in relative.items()}})
   else:old[d]={'symbol':sym,'date':d,**{k:str(v) for k,v in vals.items()},'volume':row['volume'],'provider':'EODHD_OWNER_FREE_INCREMENTAL','requestId':req['id'],'basis':'RAW_NO_NEW_LISTED_SPLIT_RESEARCH_R'}
  need(len(overlap)>=5,'OVERLAP_MIN5');new=[old[d] for d in sorted(old)];need(validate_rows(new,sym,sessions)==latest,'INCOMPLETE_DELTA');updated[sym]=new;stats[sym]=overlap_statistics(overlap)
 newstate=copy.deepcopy(state);newstate['dataVersion']=data_version(updated);newstate['splitCatalogThrough']=latest;newstate['syntheticOnly']=state['syntheticOnly'] or batch.get('syntheticOnly',False);newstate['appliedBatchIds'].append(batch_id)
 return newstate,updated,{'state':'DELTA_APPLIED_NEW_VERSION','parentDataVersion':state['dataVersion'],'dataVersion':newstate['dataVersion'],'overlapStatistics':stats,'syntheticOnly':newstate['syntheticOnly'],'oldRowsPreserved':True}
