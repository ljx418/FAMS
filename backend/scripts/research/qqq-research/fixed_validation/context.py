"""Hash-pinned fixed-validation context; accepted policies and money engine stay immutable."""
import os,sys,json,hashlib,tarfile,re,bisect,copy
from pathlib import Path
from decimal import Decimal

BASE=Path('/repo/backend/scripts/research/qqq-research')
sys.path.insert(0,str(BASE/'real_research'))
from intake import need,enc,sha,CONFIGS
from adapter import Runtime as AcceptedRuntime
ROOT=Path('/work');LEDGER=Path('/repo/docs/audits/qqq-research/621_FIXED_VALIDATION_ATTEMPT_LEDGER.json')

def authority():
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','OFFLINE_SANDBOX')
 need(not Path('/proc/net/route').read_text().splitlines()[1:],'NO_NETWORK')
 m=json.loads(LEDGER.read_bytes());need(m['owner']=='root' and m['state']=='C0_IMPLEMENTING' and m['C0Used']==1 and not m['halted429'] and m['networkHTTPMax']==0,'STAGE_AUTHORITY')
 for n,v in m['sourceIdentities'].items():
  b=Path('/repo',n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'SOURCE_ID:'+n)
 for n,v in m['authorityReceipts'].items():
  b=Path('/repo/docs/audits/qqq-research',n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'RECEIPT_ID')
 return m

def unpack():
 folder=ROOT/'inputs';folder.mkdir();total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for item in t:
   need(item.isfile() and re.fullmatch(r'[A-Za-z0-9_.-]+',item.name),'INPUT_PATH');total+=item.size;need(total<=40*1024*1024,'INPUT_BOUND');p=folder/item.name;need(not p.exists(),'INPUT_DUPLICATE');p.write_bytes(t.extractfile(item).read())
 return folder

class Context:
 def __init__(self,folder,m):
  self.root,self.stage=Path(folder),m;read=lambda n:(self.root/n).read_bytes()
  b=read('seal-manifest.json');need(sha(b)==m['inputSeal']['manifestSHA256'],'SEALED_PARENT');seal=json.loads(b)
  staged=[p.name for p in self.root.iterdir() if p.name not in ('seal-manifest.json','original-plan.json','original-profiles.json','original-tasks.jsonl')]
  for n in staged:
   v=seal['files'][n];b=read(n);need(sha(b)==v['sha256'] and len(b)==v['bytes'],'SEALED_PAYLOAD:'+n)
  for n,original in [('original-plan.json','plan.json'),('original-profiles.json','profiles.json'),('original-tasks.jsonl','tasks.jsonl')]:
   b=read(n);v=m['planFiles'][original];need(len(b)==v['bytes'] and sha(b)==v['sha256'],'ORIGINAL_PLAN_ID')
  receipt=json.loads(read('doc__615_QUALIFIED_INPUT_ACCEPTANCE_RECEIPT.json'));need(receipt['verdict']=='ACCEPTED_RESEARCH_R' and not receipt['formalFAccepted'],'ACCEPTED_RESEARCH_SCOPE');self.rhash=sha(read('doc__615_QUALIFIED_INPUT_ACCEPTANCE_RECEIPT.json'))
  manifest=read('q__manifest.json');need(sha(manifest)==receipt['manifestSHA256']=='e150521daf3c121523cd67c66f29072bda82ce53fff08e226f20dc87aa4a26d6','ACCEPTED_INPUT_MANIFEST');qm=json.loads(manifest);raws={n:read('q__'+n) for n in qm['files']}
  sys.path.insert(0,str(BASE/'qualified_validation'));from qualification_q0 import checked_pack,split_catalog_check
  self.historyDates,self.prices,self.events=checked_pack(raws,qm);self.priceIndex={s:{r['date']:r for r in rs} for s,rs in self.prices.items()}
  provenance=json.loads(raws['provenance.json']);old=read('private__input__old-events.json');need(sha(old)==provenance['inputs']['old-events.json']['sha256'],'SPLIT_SOURCE_ID');old=json.loads(old);split_catalog_check(old);self.earlySplit=next(r for r in old if r['kind']=='SPLIT')
  cb=read('private__input__calendar.jsonl');need(sha(cb)==provenance['inputs']['calendar.jsonl']['sha256'],'CALENDAR_SOURCE');cal=[json.loads(s) for s in cb.splitlines()];calendarDates=[r['date'] if isinstance(r,dict) else r for r in cal];need(calendarDates==sorted(set(calendarDates)),'RULE_CALENDAR_ORDER');future=[d for d in calendarDates if d>'2025-12-31'];need(future,'NEXT_SESSION_METADATA');self.nextMetadata=future[0]
  self.ds=self.historyDates+[self.nextMetadata];self.position={d:i for i,d in enumerate(self.ds)};self.monthends={d for i,d in enumerate(self.historyDates) if self.ds[i+1][:7]!=d[:7]};self.validationDates=[d for d in self.historyDates if d>='2016-01-01']
  self.tasks=[json.loads(s) for s in read('original-tasks.jsonl').splitlines()];self.profiles=json.loads(read('original-profiles.json'));need(len(self.tasks)==7813 and [p['config'] for p in self.profiles]==CONFIGS,'ORIGINAL_PROFILE_AND_TASK_SET')
  self.allowed={(t['config'],t['actualEntry'],t['actualEnd']) for t in self.tasks};self.recipes={};self.ledger=json.loads(Path('/repo/docs/audits/qqq-research/475_REAL_RESEARCH_INPUTS_PROFILES_ATTEMPT_LEDGER.json').read_bytes())
  self.baselineInput=json.loads(read('acct__input.json'));self.baseline=json.loads(read('acct__account.json'));need(sha(read('acct__account.json'))=='95f6dc6db9608a4a7bd0b3527aa60970b995e23d8888f97c42e2641625ca08cd','ACCEPTED_Q0_BASELINE')
  need(self.baselineInput['data']['RReceiptSHA256']==self.rhash,'Q0_BASELINE_INPUT_RECEIPT');self.limits=json.loads(raws['field-qualification.json'])['limitations']

 def next_session(self,d):
  i=bisect.bisect_right(self.ds,d);need(i<len(self.ds),'NEXT_SESSION_METADATA_MISSING');return self.ds[i]

 def make(self,c,entry,end):
  need((c,entry,end) in self.allowed,'UNREGISTERED_ACCOUNT');need('2016-01-01'<=entry<='2025-12-31' and (end is None or entry<=end<='2025-12-31'),'ACCOUNT_RANGE');limit=end or '2025-12-31'
  plan={'config':c,'capital':'5000','fee':'.0005','entry':entry,'end':end,'months':None}
  if c=='Q0' and entry==self.validationDates[0] and end==self.validationDates[-1]:data=copy.deepcopy(self.baselineInput['data']);need(plan==self.baselineInput['plan'],'BASELINE_PLAN_PARITY')
  else:
   lo=entry
   if c in ('S0','S1','S2'):lo=self.historyDates[0]
   elif c in ('Q1','Q2','Q3'):
    prior=max(d for d in self.monthends if d<entry);i=self.position[prior];need(i>=199,'SMA_WARMUP');lo=self.ds[i-199]
   dates=[d for d in self.historyDates if lo<=d<=limit];symbol='SPY' if c=='SPY_BH' else 'QQQ';bars={};events=[]
   if c!='CASH':
    bars[symbol]=[{k:self.priceIndex[symbol][d][k] for k in ('date','open','close')} for d in dates];events=[dict(e) for e in self.events if e['symbol']==symbol and entry<=e['date']<=limit]
    if c in ('S0','S1','S2'):
     s=self.earlySplit;events.insert(0,{'kind':'SPLIT','symbol':'QQQ','date':s['exDate'],'numerator':2,'denominator':1,'id':'QQQ.SPLIT.2000-03-20','source':'ALPHA_LISTED_SPLIT','sourceSHA256':s['sourceSHA256']})
   data={'schema':'qqq.real.input.v1','synthetic':False,'provenance':'SEALED_R_ACCEPTED','RReceiptSHA256':self.rhash,'paymentModel':'P0','sessions':dates,'bars':bars,'events':events,'eventCompletenessProven':False,'unmodelledEventEffect':'UNQUANTIFIED','assumptions':self.limits}
  digest=sha(enc({'data':data,'plan':plan}));self.recipes[c,entry,end]=digest;return data,plan,digest

class Runtime(AcceptedRuntime):
 def validate(self,data,plan):
  need(data.get('schema')=='qqq.real.input.v1' and data.get('synthetic') is False and data.get('provenance')=='SEALED_R_ACCEPTED' and data.get('RReceiptSHA256')==self.ctx.rhash and data.get('paymentModel')=='P0','ACCEPTED_VALIDATION_SCOPE')
  key=plan['config'],plan['entry'],plan['end'];need(plan['months'] is None and plan['capital']=='5000' and plan['fee']=='.0005' and self.expected==sha(enc({'data':data,'plan':plan}))==self.ctx.recipes.get(key),'SOURCE_BOUND_RECIPE')
  need(data['sessions'] and all(d<='2025-12-31' for d in data['sessions']),'NO_FUTURE_ECONOMIC_SESSION')
  if plan['config'] in ('S0','S1','S2'):
   need(data['sessions'][0]=='1999-03-10' and len([e for e in data['events'] if e['kind']=='SPLIT'])==1,'FULL_S_HISTORY');s=next(e for e in data['events'] if e['kind']=='SPLIT');need(s['date']=='2000-03-20' and s['numerator']==2 and s['denominator']==1,'CAUSAL_SPLIT')
  for e in data['events']:
   if e['kind']=='DIVIDEND':need(e['pay'] is not None and e['pay']>=e['date'],'P0_KNOWN_PAYMENT_REQUIRED')

 def prove(self,data,plan,account):
  need(account['synthetic'] is False and account['status'] in ('COMPLETE','NO_TRADE','CENSORED'),'PROOF_STATUS')
  return {'fractionLedger':self.oracle.ledger(data,plan,account),'policyAndOrders':self.oracle.policy_and_orders(data,plan,account),'metrics':self.oracle.risk(account),'synthetic':False}
