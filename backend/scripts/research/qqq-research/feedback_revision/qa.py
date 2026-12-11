"""Data-only QA. No strategy, signal, account, NAV or performance imports."""
import os,json,hashlib,math,copy
from pathlib import Path
from decimal import Decimal,InvalidOperation
from datetime import date
from collections import Counter
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
ROOT=Path('/work');sha=lambda b:hashlib.sha256(b).hexdigest()
def need(x,c):
 if not x:raise ValueError(c)
def encoded(x):return (json.dumps(x,sort_keys=True,ensure_ascii=False,allow_nan=False,indent=2)+'\n').encode()
def read(name):return json.loads((ROOT/'inputs'/name).read_bytes())
def valid_date(d):
 try:return isinstance(d,str) and date.fromisoformat(d).isoformat()==d
 except (TypeError,ValueError):return False
def numeric(x,positive=True):
 try:
  d=Decimal(str(x));return d.is_finite() and (d>0 if positive else d>=0)
 except (InvalidOperation,TypeError):return False
def inspect(rows,lo,hi):
 need(isinstance(rows,list),'ROWS_SCHEMA');seen=set();out=[]
 for i,r in enumerate(rows):
  need(isinstance(r,dict) and valid_date(r.get('date')),'DATE_SCHEMA');d=r['date'];need(lo<=d<=hi,'PARTITION_BOUNDARY');need(d not in seen,'DUPLICATE_DATE');seen.add(d)
  need(all(k in r for k in ['open','high','low','close','volume']),'MISSING_FIELD');flags=[k.upper()+'_INVALID' for k in ['open','high','low','close'] if not numeric(r[k])]
  if not numeric(r['volume'],False):flags.append('VOLUME_INVALID')
  if not flags and not Decimal(str(r['low']))<=min(Decimal(str(r['open'])),Decimal(str(r['close'])))<=max(Decimal(str(r['open'])),Decimal(str(r['close'])))<=Decimal(str(r['high'])):flags.append('OHLC_ENVELOPE')
  out.append({'date':d,'jsonIndex':i,'raw':r,'flags':flags,'ocUsableForQA':not any(k in flags for k in ['OPEN_INVALID','CLOSE_INVALID'])})
 need([r['date'] for r in out]==sorted(seen),'DATE_ORDER');return out
def scale_supported(xs,ys):
 if len(xs)<40 or len(xs)!=len(ys):return False
 ratios=sorted(Decimal(str(x))/Decimal(str(y)) for x,y in zip(xs,ys));median=ratios[math.ceil(len(ratios)*.5)-1]
 return abs(median-1)<=Decimal('.02') and sum(Decimal('.8')<=x<=Decimal('1.2') for x in ratios)*100>=99*len(ratios)
def controls():
 good={'date':'2016-01-04','open':1,'high':2,'low':.5,'close':1.5,'volume':1};need(inspect([good],'2016-01-01','2025-12-31')[0]['ocUsableForQA'],'POSITIVE')
 for name,rows,code in [('duplicate',[good,good],'DUPLICATE_DATE'),('2026',[dict(good,date='2026-01-02')],'PARTITION_BOUNDARY'),('wrong-date',[dict(good,date='2016-02-30')],'DATE_SCHEMA')]:
  try:inspect(rows,'2016-01-01','2025-12-31')
  except ValueError as e:need(str(e)==code,'NEGATIVE_REASON:'+name)
  else:raise ValueError('NEGATIVE_ACCEPTED:'+name)
 bad=inspect([dict(good,open=0)],'2016-01-01','2025-12-31')[0];need(not bad['ocUsableForQA'] and 'OPEN_INVALID'in bad['flags'],'INVALID_OPEN_NOT_ZERO');need(scale_supported(list(range(1,41)),list(range(1,41))),'SCALE_POSITIVE');need(not scale_supported([2*x for x in range(1,41)],list(range(1,41))),'CORRELATION_NOT_UNIT')
 return ['valid','duplicate rejected','2026 rejected','bad calendar date rejected','invalid open masked','level x2 rejected despite perfect correlation']
def main():
 ids=json.loads((ROOT/'input-identities.json').read_bytes());identities=ids['dataQAInputs']
 for name,item in identities.items():
  b=(ROOT/'inputs'/name).read_bytes();need(len(b)==item['bytes'] and sha(b)==item['sha256'],'INPUT_IDENTITY:'+name)
 # No inputs/recent or newly parsed2026 price records are permitted.
 need(not any('recent'in n for n in identities),'RECENT_INPUT_FORBIDDEN');out=ROOT/'qa-package';out.mkdir();allcal=[json.loads(x) for x in (ROOT/'inputs/calendar.jsonl').read_bytes().splitlines() if x];cal=[r['date'] if isinstance(r,dict) else r for r in allcal];need(all(valid_date(d) for d in cal) and cal==sorted(set(cal)),'CALENDAR_SCHEMA')
 results={};source_files={};yearly=[]
 for name in identities:
  if not (name.endswith('.validation.json') or '.LEAN.development.json' in name):continue
  raw=read(name);rows=raw if isinstance(raw,list) else raw['rows'];validation='.validation.'in name;lo,hi=('2016-01-01','2025-12-31') if validation else ('1999-03-10' if name.startswith('QQQ') else '1999-01-01','2015-12-31');rs=inspect(rows,lo,hi);symbol=name.split('.')[0];dates={r['date'] for r in rs};expected={d for d in cal if lo<=d<=hi};bad=[r for r in rs if r['flags']];missing=sorted(expected-dates);extra=sorted(dates-expected)
  for y in range(int(lo[:4]),int(hi[:4])+1):
   exp={d for d in expected if d.startswith(str(y))};got={d for d in dates if d.startswith(str(y))};yearly.append({'input':name,'symbol':symbol,'year':y,'actual':len(got),'expectedRuleCalendar':len(exp),'missing':len(exp-got),'extra':len(got-exp),'invalidOC':sum(not r['ocUsableForQA'] for r in rs if r['date'].startswith(str(y)))})
  payload=[{**r,'inputName':name,'inputSHA256':identities[name]['sha256']} for r in rs];p=out/(name+'.qa.jsonl');p.write_bytes(b''.join((json.dumps(r,sort_keys=True,ensure_ascii=False,allow_nan=False)+'\n').encode() for r in payload));source_files[name]=p.name
  early=[r for r in rs if r['date']<='2003-09-09'];early_dates={r['date'] for r in early};expected_early={d for d in expected if d<='2003-09-09'}
  results[name]={'symbol':symbol,'rows':len(rs),'first':rs[0]['date'] if rs else None,'last':rs[-1]['date'] if rs else None,'missingRuleSessions':missing,'extraDates':extra,'qualityFlagCounts':dict(Counter(f for r in bad for f in r['flags'])),'inputSHA256':identities[name]['sha256'],'phase':'VALIDATION_QA_ONLY' if validation else 'DEVELOPMENT_EARLY_H_QA','basis':'UNKNOWN_PROVIDER_NATIVE' if validation else 'PENDING_NOMINAL_QUALIFICATION','economicPurpose':'QA_ONLY_FULL_ECONOMIC_PURPOSE_UNVERIFIED','economicUsable':False,'sourceIndependence':'UNPROVEN','earlyH':None if validation or symbol!='QQQ' else {'rows':len(early),'missingRuleSessions':sorted(expected_early-early_dates),'closeInvalid':sum('CLOSE_INVALID'in r['flags'] for r in early),'causalSplitUnitQualificationRequired':True,'usableForStrategy':False}}
  if validation:
   sl=[r for r in rs if '2016-01-04'<=r['date']<='2016-01-08'];need(len(sl)>0,'MINIMUM_SLICE_EMPTY');(out/(symbol+'.minimum-slice.json')).write_bytes(encoded({'scope':'2016-01-04..2016-01-08 QA only','rows':sl}));print('LOCAL_MINIMUM_QA',symbol,len(sl),flush=True)
 (out/'yearly-coverage.json').write_bytes(encoded(yearly));(out/'sources.json').write_bytes(encoded(results))
 acts=[json.loads(x) for x in (ROOT/'inputs/actions.jsonl').read_bytes().splitlines() if x];need(all(isinstance(a,dict) for a in acts),'ACTION_SCHEMA');eventdates=[]
 for a in acts:
  sr=a.get('source_record',a);d=sr.get('exDate',a.get('exDate',a.get('date')))
  if valid_date(d):eventdates.append(d)
 (out/'actions-existing.jsonl').write_bytes((ROOT/'inputs/actions.jsonl').read_bytes());(out/'action-gap.json').write_bytes(encoded({'existingCatalogRecords':len(acts),'existingDatedCount':len(eventdates),'observedExDatesFirst':min(eventdates) if eventdates else None,'observedExDatesLast':max(eventdates) if eventdates else None,'existingValidationEventRecords':sum('2016-01-01'<=d<='2025-12-31' for d in eventdates),'completeCatalogProven':False,'missingValidationEventCoverage':True,'missingExAmountPayMustNotBeZero':True,'next':'Need actual2016..2025 event directory/ex/amount/pay coverage; no invented zero-event years'}))
 report={'state':'PASSED','verdict':'LOCAL_DATA_QA_COMPLETE_NOT_VALIDATION_INPUT_ACCEPTED','validationPriceExposed':True,'strategyPerformanceOpened':False,'financialExecutions':0,'sourceRows':{k:v['rows'] for k,v in results.items()},'validationRows':{k:v['rows'] for k,v in results.items() if v['phase']=='VALIDATION_QA_ONLY'},'HReady':False,'validationInputAccepted':False,'formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False,'controls':controls(),'gaps':['SINA price basis and economic purpose unverified','LEAN early history economic purpose unverified and split basis not automatically promoted','2016..2025 complete cash/split event catalog and payment facts missing','independent source QA comparison for validation not yet available'],'next':'Bounded Marilux then optional singleHF and exactissuer evidence per548'};(out/'qa-receipt.json').write_bytes(encoded(report));files={str(p.relative_to(out)):{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in sorted(out.rglob('*')) if p.is_file()};(out/'manifest.json').write_bytes(encoded({'schema':'qqq.feedback.qa-package.v1','files':files,'inputIdentitiesSHA256':sha((ROOT/'input-identities.json').read_bytes()),'validationInputAccepted':False,'financialExecutions':0}));print(json.dumps(report),flush=True)
if __name__=='__main__':main()
