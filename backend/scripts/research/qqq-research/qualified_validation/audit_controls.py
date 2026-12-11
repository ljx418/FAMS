"""Small real-producer controls for the two consolidated review defects."""
import os,json,hashlib,subprocess,copy
from pathlib import Path
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
r=Path('/work');producer='/repo/backend/scripts/research/qqq-research/qualified_validation/qualification_audit.py'
def sha(b):return hashlib.sha256(b).hexdigest()
def run(name,change=None,drift=False):
 p=r/name;p.mkdir();(p/'inputs').mkdir()
 a={'ex_dividend_date':'2016-03-18','payment_date':'2016-03-31','amount':'1.0'}
 vals={'A001.raw':{'symbol':'QQQ','data':[copy.deepcopy(a)]},'A002.raw':{'symbol':'SPY','data':[copy.deepcopy(a)]},'SSGA.raw':[{'exDate':'03/18/2016','payableDate':'03/31/2016','dividend':'1.00'}],'A003.raw':{'symbol':'QQQ','data':[]},'A004.raw':{'symbol':'SPY','data':[]},'source-decisions.json':{'QQQ.SINA':{'economicPurpose':'QA_ONLY_FULL_ECONOMIC_PURPOSE_UNVERIFIED','basisStatus':'BASIS_NOT_DECLARED'}}}
 if change:change(vals)
 ids={}
 for n,v in vals.items():
  b=json.dumps(v).encode();(p/'inputs'/n).write_bytes(b);ids[n]={'bytes':len(b),'sha256':sha(b),'symbol':'SPY' if n in ('A002.raw','A004.raw','SSGA.raw') else 'QQQ','function':'SPLITS' if n in ('A003.raw','A004.raw') else 'DIVIDENDS'}
 (p/'inputs.json').write_text(json.dumps(ids))
 if drift:(p/'inputs/A001.raw').write_bytes(b'{}')
 x=subprocess.run(['python3',producer,str(p)],capture_output=True,text=True);(p/'stdout').write_text(x.stdout);(p/'stderr').write_text(x.stderr)
 if drift:assert x.returncode!=0 and 'INPUT_HASH:A001.raw'in x.stderr;return
 assert x.returncode==0,x.stderr
 m=json.loads((p/'qualification/qualification-matrix.json').read_text());rec=json.loads((p/'qualification/receipt.json').read_text());gate=next(q for q in m if q['gate']=='VALIDATION_ACTION_FIELDS')
 assert not rec['validationInputAccepted'] and rec['newFinancialExecutions']==0
 if name=='clean':assert gate['state']=='FIELD_CHECK_PASSED_NOT_CATALOG_ACCEPTED' and rec['SPYConflictCount']==0 and rec['SPYNumericEqualTextDifferenceCount']==1
 else:assert gate['state']=='BLOCKED_EXTERNAL',name
 return rec
results=[]
run('clean');results.append('clean/equivalent decimal representations pass field comparison, overall qualification remains blocked')
for name,modify in [('duplicate',lambda v:v['A001.raw']['data'].append(copy.deepcopy(v['A001.raw']['data'][0]))),('invalid',lambda v:v['A001.raw']['data'][0].update(amount='NaN')),('pay-order',lambda v:v['A001.raw']['data'][0].update(payment_date='2016-03-01')),('unknown-date',lambda v:v['A001.raw']['data'][0].update(ex_dividend_date='not-a-date')),('duplicate-spy',lambda v:v['A002.raw']['data'].append(copy.deepcopy(v['A002.raw']['data'][0]))),('both-pay-missing',lambda v:(v['A002.raw']['data'][0].update(payment_date=None),v['SSGA.raw'][0].update(payableDate=None)))]:
 run(name,modify);results.append(name+' field gate blocked')
run('wrong-hash',drift=True);results.append('wrong-hash deterministic rejection')
(r/'controls-receipt.json').write_text(json.dumps({'state':'PASSED','controls':results,'financeExecutions':0},indent=2)+'\n');print(json.dumps({'state':'PASSED','controls':len(results)}))
