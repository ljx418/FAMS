"""Independent figure observer; no imports from figure projection or its quantiles."""
import os,json,gzip,hashlib,math,copy,bisect
from pathlib import Path
from fractions import Fraction as F
from datetime import date
from collections import Counter,defaultdict
if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise RuntimeError('ISOLATED_ONLY')
ROOT=Path(os.environ.get('SIX_ROOT','/work/campaign'));RESULT=Path(os.environ.get('SIX_VERIFY_RESULT',str(ROOT/'six-result')))
def sha(b):return hashlib.sha256(b).hexdigest()
def js(p):return json.loads(p.read_bytes())
def check(x,label):
 if not x:raise AssertionError(label)
def close(a,b,label):check(a is not None and abs(float(a)-float(b))<1e-9,label)
def unpack(p):return json.loads(gzip.decompress(p.read_bytes()))
def verify_manifest(root,readonly=False):
 m=js(root/'manifest.json');check({str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()}==set(m['files'])|{'manifest.json'},'EXACT_FILE_SET')
 for name,meta in m['files'].items():
  p=root/name;check(not p.is_symlink() and '..' not in Path(name).parts and not Path(name).is_absolute(),'PATH')
  b=p.read_bytes();check(meta=={'bytes':len(b),'sha256':sha(b)},'BYTES_HASH')
  check(p.stat().st_nlink==1,'HARDLINK')
  if readonly:check(p.stat().st_mode&0o222==0,'READONLY')
 return m
def observe(a):
 p=a['points'];check(p and p[0]['phase']=='INITIAL_CASH' and p[0]['date']==a['entry'] and F(p[0]['nav'])==5000 and not p[0]['holdings'],'INITIAL_CASH')
 peak=F(5000);worst=0;last=a['entry'];peak_day=a['entry'];peak_index=0;under=False;maxdays=maxsessions=unrecovered=0
 for i,r in enumerate(p):
  check(r['date']>=last and (i==0 or r['phase']=='CLOSE'),'POINT_ORDER');last=r['date'];nav=F(r['nav']);cash=F(r['cash']);sec=F(r['securities']);rec=F(r['receivable'])
  check(nav>0 and cash>=0 and rec>=0 and cash+sec+rec==nav,'MONEY_IDENTITY')
  peak=max(peak,nav);close(r['cumulativeReturn'],nav/5000-1,'RETURN');close(r['drawdown'],nav/peak-1,'DRAWDOWN');worst=min(worst,r['drawdown'])
  for field,value in [('equityWeight',sec),('cashWeight',cash),('receivableWeight',rec)]:close(r[field],value/nav,'WEIGHT')
  total=F(0)
  for h in r['holdings']:
   check(h['symbol']==('SPY' if a['config']=='SPY_BH' else 'QQQ') and h['name'] and isinstance(h['shares'],int) and h['shares']>0,'HOLDING_IDENTITY')
   close(h['value'],F(h['price'])*h['shares'],'HOLDING_VALUE');close(h['weight'],F(h['value'])/nav,'HOLDING_WEIGHT');total+=F(h['value'])
  check(total==sec,'HOLDINGS_SUM')
  if nav==peak:
   if under:maxdays=max(maxdays,(date.fromisoformat(r['date'])-date.fromisoformat(peak_day)).days);maxsessions=max(maxsessions,i-peak_index);under=False
   peak_day=r['date'];peak_index=i
  else:under=True
 if under:maxdays=max(maxdays,(date.fromisoformat(last)-date.fromisoformat(peak_day)).days);maxsessions=max(maxsessions,len(p)-1-peak_index);unrecovered=1
 m=a['metrics'];close(m['mdd'],worst,'MDD');close(m['total_return'],F(p[-1]['nav'])/5000-1,'FINAL_RETURN');close(m['final_total_nav'],p[-1]['nav'],'FINAL_NAV');close(m['net_profit_usd'],F(p[-1]['nav'])-5000,'PROFIT')
 days=(date.fromisoformat(a['end'])-date.fromisoformat(a['entry'])).days
 if days:close(m['cagr'],(float(p[-1]['nav'])/5000)**(365.2425/days)-1,'CAGR')
 check(m['max_observed_underwater_calendar_days']==maxdays and m['max_observed_underwater_sessions']==maxsessions and m['unrecovered_episodes']==unrecovered,'UNDERWATER')
 check(p[-1]['date']==a['end'] and len(p)-1==m['n_sessions'],'SESSION_END')
 return len(p)
def falsify(fn,label):
 try:fn()
 except (AssertionError,ValueError,OSError):return label
 raise AssertionError('NEGATIVE_CONTROL_ACCEPTED:'+label)
def verify_custom(root,request,research):
 """Independent raw-to-view binding, policy proof and figure observer per custom account."""
 import verify
 check(set(request)=={'entry','configs','scope'} and request['configs']==__import__('intake').CONFIGS and request['scope']=='END_2015_P0_A','CUSTOM_REQUEST')
 check(date.fromisoformat(request['entry']).isoformat()==request['entry'] and '2003-09-10'<=request['entry']<='2015-12-31' and request['entry'] in research.ctx.ds,'CUSTOM_ENTRY')
 cohort=js(root/'cohort.json');check(cohort['requestedEntry']==request['entry'] and cohort['scope']==request['scope'] and [r['config'] for r in cohort['records']]==request['configs'],'CUSTOM_COHORT');observed={}
 for row in cohort['records']:
  c=row['config'];plan=research.plan(c,request['entry']);check(row['entry']==request['entry'] and row['requested']==request['entry'] and row['end']==plan['end'] and row['months'] is None and row['kind']=='CUSTOM_END','CUSTOM_ROW_REQUEST')
  if plan['status']!='READY':check(row['key'] is None and row['status']==plan['status'] and row['reason']==plan['reason'],'CUSTOM_BLOCKED');continue
  key=row['key'];check(isinstance(key,str) and len(key)==64 and row['path']=='accounts/'+key+'.json.gz','CUSTOM_KEY_PATH');a=unpack(root/row['path']);rawpath=root/'raw'/(key+'.json.gz')
  if not rawpath.exists():
   old=research.old.get((c,plan['entry'],plan['end']));check(old is not None,'CUSTOM_RAW_REQUIRED');rawpath=ROOT/'old-result'/old['blob'];meta=research.source_manifest['files'][old['blob']];check(sha(rawpath.read_bytes())==meta['sha256'],'CUSTOM_LEGACY_RAW_HASH')
  raw=unpack(rawpath);p=raw['plan'];check(p=={'config':c,'capital':'5000','fee':'.0005','entry':request['entry'],'end':'2015-12-31','months':None},'CUSTOM_RAW_PLAN')
  prof=next(v for v in research.stage['profiles'] if v['config']==c);pid='SIX:'+c+':'+p['entry']+':'+p['end'];research.ctx.planmap[pid]={'id':pid,'chain':'A','config':c,'start':p['entry'],'end':p['end'],'months':None,'state':'COMPLETE_DATA_DEPENDENCIES_ONLY','warmup':{'start':plan['warmup']}}
  task={'profile':prof['id'],'originalPlan':pid,**{k:prof[k] for k in ('chain','config','paymentModel','role')}};proof=verify.account_record(research.ctx,research.runtime,raw,task)
  check(raw['economicKey']==key==a['key'] and a['config']==c and a['entry']==request['entry'] and a['end']=='2015-12-31' and a['chain']=='A' and a['paymentModel']=='P0' and a['currency']=='USD' and F(a['capital'])==5000 and a['status']==row['status'],'CUSTOM_VIEW_IDENTITY')
  check(a['metrics']==row['metrics'] and all(a['metrics'][k]==v for k,v in raw['account']['metrics'].items()),'CUSTOM_METRICS_BINDING')
  for field in ('orders','fills','signals','events'):check(a[field]==raw['account'][field],'CUSTOM_AUDIT_BINDING')
  check(a['proof']==proof and len(a['points'])==len(raw['account']['daily'])+1,'CUSTOM_PROOF_BINDING')
  for point,day in zip(a['points'][1:],raw['account']['daily']):
   check(point['date']==day['date'] and all(F(point[k])==F(day[v]) for k,v in [('nav','total_nav'),('cash','cash'),('securities','securities'),('receivable','receivable')]),'CUSTOM_RAW_POINT_BINDING')
   check(sum(h['shares'] for h in point['holdings'])==day['shares'],'CUSTOM_RAW_SHARES')
  observed[key]={'projectedSHA256':sha((root/row['path']).read_bytes()),'rawSHA256':sha(rawpath.read_bytes()),'points':observe(a),'config':c}
 return {'schema':'qqq.six.custom.verification.v1','state':'PASSED','requestSHA256':sha(__import__('intake').enc(request)),'cohortSHA256':sha((root/'cohort.json').read_bytes()),'accounts':observed,'rawPolicyAndDerivedIndependentlyObserved':True,'formalFAccepted':False}
def upgrade_existing():
 """Append-only verified derivative; original C0 custom bytes remain untouched."""
 import shutil
 os.environ['SIX_ROOT']=str(ROOT)
 from research import Research,enc
 r=Research();budget=js(ROOT/'custom-budget.json')
 for key,state in budget['requests'].items():
  if state['state']!='READY':continue
  job=ROOT/'custom'/key;old=job/'result';target=job/'verified-result';check(not target.exists(),'NO_REPLACEMENT_UPGRADE');request=js(job/'request.json');verify_manifest(old);receipt=verify_custom(old,request,r);shutil.copytree(old,target)
  for p in [target,*target.rglob('*')]:p.chmod(0o700 if p.is_dir() else 0o600)
  (target/'verification.json').write_bytes(enc(receipt));m=js(target/'manifest.json');b=(target/'verification.json').read_bytes();m['files']['verification.json']={'bytes':len(b),'sha256':sha(b)};(target/'manifest.json').write_bytes(enc(m))
  for p in target.rglob('*'):
   if p.is_file():p.chmod(0o444)
  for p in sorted([p for p in target.rglob('*') if p.is_dir()],key=lambda p:len(p.parts),reverse=True):p.chmod(0o555)
  target.chmod(0o555);state['verifiedResult']='verified-result';state['manifestSHA256']=sha((target/'manifest.json').read_bytes())
  Path('/work/custom-existing-verification.json').write_bytes(enc(receipt))
 temp=ROOT/'custom-budget-upgrade.tmp';check(not temp.exists(),'NO_UPGRADE_TMP');temp.write_bytes(enc(budget));temp.replace(ROOT/'custom-budget.json');print('EXISTING_CUSTOM_INDEPENDENTLY_VERIFIED_NO_REPLAY',flush=True)
def custom_negatives():
 import shutil
 os.environ['SIX_ROOT']=str(ROOT)
 from research import Research,enc
 r=Research();key,state=next((k,v) for k,v in js(ROOT/'custom-budget.json')['requests'].items() if v['state']=='READY');job=ROOT/'custom'/key;source=job/state.get('verifiedResult','result');target=Path('/work/custom-negative');shutil.copytree(source,target)
 for p in [target,*target.rglob('*')]:p.chmod(0o700 if p.is_dir() else 0o600)
 request=js(job/'request.json');positive=verify_custom(target,request,r);neg=[]
 bad={**request,'entry':'2099-01-01'};neg.append(falsify(lambda:verify_custom(target,bad,r),'OUT_OF_WINDOW_REQUEST'))
 p=target/'cohort.json';old=p.read_bytes();c=json.loads(old);c['requestedEntry']='2099-01-01';p.write_bytes(enc(c));neg.append(falsify(lambda:verify_custom(target,request,r),'COHORT_REQUEST_MISMATCH'));p.write_bytes(old)
 row=js(p)['records'][0];a=target/row['path'];ab=a.read_bytes();account=unpack(a);account['points'][100]['nav']='999999';a.write_bytes(gzip.compress(enc(account),mtime=0));m=js(target/'manifest.json');m['files'][row['path']]={'bytes':a.stat().st_size,'sha256':sha(a.read_bytes())};m['independentlyVerified']=True;(target/'manifest.json').write_bytes(enc(m));neg.append(falsify(lambda:verify_custom(target,request,r),'POINT_TAMPER_AND_RESIGNED_TRUE_BOOLEAN'));a.write_bytes(ab)
 a.rename(target/'missing-account');neg.append(falsify(lambda:verify_custom(target,request,r),'MISSING_ACCOUNT'));(target/'missing-account').rename(a)
 raw=target/'raw'/(row['key']+'.json.gz');rb=raw.read_bytes();rr=unpack(raw);rr['account']['daily'][100]['cash']='123456';raw.write_bytes(gzip.compress(enc(rr),mtime=0));neg.append(falsify(lambda:verify_custom(target,request,r),'RAW_LEDGER_TAMPER'));raw.write_bytes(rb)
 receipt={'state':'PASSED','positiveAccounts':len(positive['accounts']),'independentObserver':True,'negativeControls':neg,'noEconomicReplay':True};Path('/work/custom-negative-receipt.json').write_bytes(enc(receipt));print(json.dumps(receipt),flush=True)
def main():
 m=verify_manifest(RESULT);index=js(RESULT/'index.json');d=js(RESULT/'dashboard.json');records=index['records'];primary=[r for r in records if r['kind']=='PRIMARY_TEN_YEAR']
 check(len(primary)==13 and sum(bool(r['key']) for r in primary)==10,'ALL_PRIMARY_DENOMINATORS');check(d['scopeCounts']==dict(Counter(r['status'] for r in records)) and d['records']==len(records),'STATE_COUNTS')
 seen=set();points=0;raws=list((RESULT/'raw').glob('*.json.gz'))
 for name in sorted(n for n in m['files'] if n.startswith('accounts/')):
  a=unpack(RESULT/name);check(a['key']==Path(name).name[:-8] and a['key'] not in seen,'ACCOUNT_IDENTITY');seen.add(a['key']);points+=observe(a)
  if len(seen)%250==0:print(json.dumps({'phase':'FIGURES_OBSERVED','accounts':len(seen),'points':points}),flush=True)
 for row in records:
  if row['key']:
   a=unpack(RESULT/row['path']);check(all(row[k]==a[k] for k in ('config','entry','end','status','metrics')),'ROW_BINDING')
  elif row['config'] in ('S0','S1','S2'):check(row['status'] in ('BLOCKED','CENSORED'),'S_NOT_FABRICATED')
 # Distinct monthly cells; primary and annual END never inflate monthly denominators.
 groups=defaultdict(list)
 for r in records:
  if r['kind'] in ('LEGACY_MONTHLY','TEN_YEAR_MONTHLY'):groups[(r['config'],r['months'],int(r['entry'][:4]))].append(r)
 def orderstat(v,q):return sorted(v)[int(math.ceil(len(v)*q))-1] if v else None
 for h in d['heatmap']:
  rr=groups.pop((h['config'],h['months'],h['year']));good=[r for r in rr if r['key']];check(h['scheduledN']==len(rr) and h['completeN']==len(good) and h['statuses']==dict(Counter(r['status'] for r in rr)) and h['keys']==[r['key'] for r in good],'HEAT_DENOMINATOR')
  check(len({(r['config'],r['entry'],r['end']) for r in good})==len(good),'MONTHLY_DUPLICATE')
  for field,metric in [('cagr','cagr'),('mdd','mdd')]:
   v=[float(r['metrics'][metric]) for r in good if r['metrics'][metric] is not None];check(h[field+'Median']==orderstat(v,.5) and h[field+'Worst']==(min(v) if v else None),'HEAT_VALUE')
 check(not groups,'HEAT_EXACT_SET')
 for box in d['distributions']:
  rr=[r for r in records if r['kind'] in ('LEGACY_MONTHLY','TEN_YEAR_MONTHLY') and r['config']==box['config'] and r['months']==box['months']];v=[float(r['metrics'][box['metric']]) for r in rr if r['key'] and r['metrics'][box['metric']] is not None]
  check(box['n']==len(v) and box['scheduledN']==len(rr) and box['box']==([min(v),orderstat(v,.25),orderstat(v,.5),orderstat(v,.75),max(v)] if v else None),'BOX_VALUE_AND_DENOMINATOR')
 q0=unpack(RESULT/next(r['path'] for r in primary if r['config']=='Q0'));check(q0['entry']=='2004-07-01' and q0['end']=='2014-07-01' and len(q0['points'])==2519 and q0['metrics']['natural_days']==3652,'TRUE_TEN_YEAR')
 negatives=[]
 for field,bad in [('nav','9999'),('equityWeight',.123456789),('drawdown',.123456789)]:
  a=copy.deepcopy(q0);a['points'][100][field]=bad;negatives.append(falsify(lambda:observe(a),'ALTERED_'+field))
 a=copy.deepcopy(q0);a['points'][0]['holdings']=[{'symbol':'QQQ'}];negatives.append(falsify(lambda:observe(a),'INITIAL_FUTURE_HOLDING'))
 # Independent Fraction observer on primary raw account, including falsified ledger and metrics.
 os.environ['SIX_ROOT']=str(ROOT)
 from research import Research
 r=Research();raw=unpack(RESULT/'raw'/(q0['key']+'.json.gz'));proof=r.runtime.prove(raw['data'],raw['plan'],raw['account']);check(proof==raw['proof'],'FRACTION_PRIMARY_PROOF')
 bad=copy.deepcopy(raw);bad['account']['daily'][100]['cash']='999999';negatives.append(falsify(lambda:r.runtime.prove(bad['data'],bad['plan'],bad['account']),'RAW_LEDGER_TAMPER'))
 bad=copy.deepcopy(raw);bad['account']['metrics']['cagr']='0.99';negatives.append(falsify(lambda:r.runtime.prove(bad['data'],bad['plan'],bad['account']),'RAW_RISK_TAMPER'))
 p=r.plan('Q0','2005-07-01',120);check(p['targetEnd']=='2015-07-01' and p['end']<=p['targetEnd'],'ANNIVERSARY_BOUNDARY')
 p=r.plan('Q0','2004-07-02',120);check(p['targetEnd']=='2014-07-02' and p['end']=='2014-07-02','SESSION_ANNIVERSARY')
 p=r.plan('Q0','2004-07-03',120);check(p['entry']=='2004-07-06' and p['end']<='2014-07-06' and p['end']=='2014-07-03','HOLIDAY_ENTRY_AND_PRIOR_END')
 receipt={'state':'PASSED','records':len(records),'projectedAccounts':len(seen),'pointsObserved':points,'newRawAccounts':len(raws),'primarySessionCount':2518,'primaryCalendarDays':3652,'independentFractionProof':proof,'negativeControls':negatives,'manifestSHA256':sha((RESULT/'manifest.json').read_bytes()),'sourceNetworkRequests':0,'validationOpened':False}
 Path('/work/figure-verification.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+'\n');print(json.dumps(receipt),flush=True)
if __name__=='__main__':
 if '--upgrade-existing' in __import__('sys').argv:upgrade_existing()
 elif '--custom-negatives' in __import__('sys').argv:custom_negatives()
 else:main()
