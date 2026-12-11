"""Independent raw-to-persisted QA audit; never imports producer quality functions."""
import os,json,hashlib,shutil,subprocess,sys
from pathlib import Path
from fractions import Fraction
from collections import Counter
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
r=Path('/work');sha=lambda b:hashlib.sha256(b).hexdigest();stage=r/'candidate';ids=json.loads((stage/'input-identities.json').read_bytes());out=stage/'qa-package';m=json.loads((out/'manifest.json').read_bytes());assert {str(p.relative_to(out)) for p in out.rglob('*') if p.is_file()}==set(m['files'])|{'manifest.json'}
for n,v in m['files'].items():
 b=(out/n).read_bytes();assert v=={'bytes':len(b),'sha256':sha(b)}
cal={json.loads(x)['date'] for x in (stage/'inputs/calendar.jsonl').read_bytes().splitlines()};sources=json.loads((out/'sources.json').read_bytes());yearly=json.loads((out/'yearly-coverage.json').read_bytes());observed=0
for n,s in sources.items():
 raw=json.loads((stage/'inputs'/n).read_bytes());raw=raw if isinstance(raw,list) else raw['rows'];rs=[json.loads(x) for x in (out/(n+'.qa.jsonl')).read_bytes().splitlines()];assert len(raw)==len(rs)==s['rows'];dates=[]
 for i,row in enumerate(rs):
  assert row['raw']==raw[i] and row['jsonIndex']==i and row['date']==raw[i]['date'];assert row['inputSHA256']==ids['dataQAInputs'][n]['sha256'];dates.append(row['date']);observed+=1
 assert dates==sorted(set(dates));lo,hi=('2016-01-01','2025-12-31') if '.validation.'in n else ('1999-03-10' if n.startswith('QQQ') else '1999-01-01','2015-12-31');assert all(lo<=d<=hi for d in dates);expected={d for d in cal if lo<=d<=hi};assert sorted(expected-set(dates))==s['missingRuleSessions'];assert sorted(set(dates)-expected)==s['extraDates'];assert s['economicUsable'] is False
 for y in [v for v in yearly if v['input']==n]:
  wanted={d for d in expected if d.startswith(str(y['year']))};got={d for d in dates if d.startswith(str(y['year']))};assert y['actual']==len(got) and y['expectedRuleCalendar']==len(wanted) and y['missing']==len(wanted-got) and y['extra']==len(got-wanted)
receipt=json.loads((out/'qa-receipt.json').read_bytes());assert receipt['validationPriceExposed'] and not receipt['validationInputAccepted'] and receipt['financialExecutions']==0
# Actual producer main rejects altered identity before it can create a package.
neg=r/'negative';shutil.copytree(stage/'inputs',neg/'inputs');shutil.copyfile(stage/'input-identities.json',neg/'input-identities.json');p=neg/'inputs/QQQ.SINA.validation.json';p.chmod(0o600);p.write_bytes(p.read_bytes()+b'\n')
cmd="import importlib.util;from pathlib import Path;s=importlib.util.spec_from_file_location('q','/repo/backend/scripts/research/qqq-research/feedback_revision/qa.py');q=importlib.util.module_from_spec(s);s.loader.exec_module(q);q.ROOT=Path('/work/negative');q.main()";x=subprocess.run([sys.executable,'-c',cmd],capture_output=True,text=True);assert x.returncode!=0 and 'INPUT_IDENTITY:QQQ.SINA.validation.json'in x.stderr and not (neg/'qa-package').exists();(r/'negative.stdout').write_text(x.stdout);(r/'negative.stderr').write_text(x.stderr)
# Independent action values and exact date filtering against the cached originals.
from datetime import datetime
from decimal import Decimal
ar=r/'action-candidate';ai=json.loads((ar/'input-identities.json').read_bytes());events=[json.loads(b) for b in (ar/'actions-package/events.jsonl').read_bytes().splitlines()];raws={n:json.loads((ar/'inputs'/n).read_bytes()) for n in ai['dataQAInputs']};action_matches=0
for e in events:
 original=raws[e['source']];original=original if isinstance(original,list) else original['data'];row=original[e['jsonRowsIndex']];ssga=e['source']=='SSGA.raw';split=e.get('eventType')=='SPLIT';key='effective_date' if split else 'exDate' if ssga else 'ex_dividend_date';d=datetime.strptime(row[key],'%m/%d/%Y' if ssga else '%Y-%m-%d').date().isoformat();assert d==e['exDate'] and ('2016-01-01'<=d<='2025-12-31' or e['symbol']=='QQQ' and '1999-03-10'<=d<='2003-09-09');assert e['inputSHA256']==ai['dataQAInputs'][e['source']]['sha256']
 if split:assert Decimal(e['splitFactor'])==Decimal(str(row['split_factor']))
 else:
  assert Decimal(e['amount'])==Decimal(str(row['dividend' if ssga else 'amount']))
  pay=row.get('payableDate' if ssga else 'payment_date');expected=None if pay in (None,'','None','null') else datetime.strptime(pay,'%m/%d/%Y' if ssga else '%Y-%m-%d').date().isoformat();assert expected==e['paymentDate']
 action_matches+=1
result={'state':'PASSED','sourceRowsIndependentlyMatched':observed,'cachedActionFieldsIndependentlyMatched':action_matches,'yearlyRowsIndependentlyMatched':len(yearly),'exactPackageInventory':True,'rawValuesUnchanged':True,'economicEligibilityNotPromoted':True,'wrongInputHashActuallyRejected':True,'financialExecution':0};(r/'independent-local-receipt.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result),flush=True)
