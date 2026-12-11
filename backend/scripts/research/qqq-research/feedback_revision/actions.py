"""Reuse existing raw action facts; filter dates before consuming event values. No prices/performance."""
import json,os,hashlib
from pathlib import Path
from datetime import datetime,date
from decimal import Decimal,InvalidOperation
from collections import Counter
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
r=Path('/work');ids=json.loads((r/'input-identities.json').read_bytes());out=r/'actions-package';out.mkdir();sha=lambda b:hashlib.sha256(b).hexdigest()
def dump(n,v):(out/n).write_text(json.dumps(v,ensure_ascii=False,sort_keys=True,indent=2)+'\n')
def iso(v,us=False):
 if v in (None,'','None','null'):return None
 try:return datetime.strptime(v,'%m/%d/%Y' if us else '%Y-%m-%d').date().isoformat()
 except (ValueError,TypeError):return None
def amount(v):
 try:
  x=Decimal(str(v));return str(x) if x.is_finite() and x>0 else None
 except (InvalidOperation,ValueError):return None
records=[];source=[]
for n,m in ids['dataQAInputs'].items():
 b=(r/'inputs'/n).read_bytes();assert len(b)==m['bytes'] and sha(b)==m['sha256'];doc=json.loads(b);rows=doc if isinstance(doc,list) else doc.get('data',[]);seen=set();count=Counter();valid=[]
 for i,row in enumerate(rows):
  assert isinstance(row,dict)
  d=iso(row.get('effective_date') if m.get('function')=='SPLITS' else row.get('exDate') if n=='SSGA.raw' else row.get('ex_dividend_date'),n=='SSGA.raw')
  if d is None:count['unresolvedDate']+=1;continue
  if not ('2016-01-01'<=d<='2025-12-31' or m.get('symbol')=='QQQ' and '1999-03-10'<=d<='2003-09-09'):
   count['dateOutsideTargetQuarantined']+=1;continue
  assert d not in seen,'DUPLICATE_ACTION';seen.add(d)
  if m.get('function')=='SPLITS':
   ratio=amount(row.get('split_factor'));records.append({'symbol':m['symbol'],'effectiveDate':d,'exDate':d,'eventType':'SPLIT','splitFactor':ratio,'source':n,'inputSHA256':m['sha256'],'jsonRowsIndex':i,'qualification':'CANDIDATE_FIELD_FACTS_ONLY'});count['targetRows']+=1;count['splitFactorMissing']+=int(ratio is None);continue
  a=amount(row.get('dividend') if n=='SSGA.raw' else row.get('amount'));pay=iso(row.get('payableDate') if n=='SSGA.raw' else row.get('payment_date'),n=='SSGA.raw');rec=iso(row.get('recordDate') if n=='SSGA.raw' else row.get('record_date'),n=='SSGA.raw')
  event={'symbol':m['symbol'],'exDate':d,'amount':a,'paymentDate':pay,'recordDate':rec,'source':n,'inputSHA256':m['sha256'],'jsonRowsIndex':i,'sourceAmountText':row.get('dividend') if n=='SSGA.raw' else row.get('amount'),'qualification':'CANDIDATE_FIELD_FACTS_ONLY','completeCatalogProven':False}
  records.append(event);valid.append(event);count['targetRows']+=1
  if a is None:count['amountMissing']+=1
  if pay is None:count['payMissing']+=1
 source.append({'input':n,'sourceRows':len(rows),'firstRowKeys':list(rows[0]) if rows else [],'counts':dict(count),'payloadKeys':list(doc) if isinstance(doc,dict) else None,'errorResponse':isinstance(doc,dict) and not isinstance(doc.get('data'),list),'byTargetYear':dict(sorted(Counter(x['exDate'][:4] for x in valid).items()))})
# Exact same-date SPY source comparison: agreement is not independent lineage.
alpha={x['exDate']:x for x in records if x['source']=='A002.raw'};issuer={x['exDate']:x for x in records if x['source']=='SSGA.raw'};comp=[]
for d in sorted(set(alpha)|set(issuer)):
 a,b=alpha.get(d),issuer.get(d);comp.append({'exDate':d,'alphaPresent':bool(a),'issuerPresent':bool(b),'amountExact':bool(a and b and a['amount'] and Decimal(a['amount'])==Decimal(b['amount'])),'payExact':bool(a and b and a['paymentDate'] and a['paymentDate']==b['paymentDate']),'alphaPay':a['paymentDate'] if a else None,'issuerPay':b['paymentDate'] if b else None})
(out/'events.jsonl').write_bytes(b''.join((json.dumps(x,sort_keys=True,ensure_ascii=False)+'\n').encode() for x in records));dump('sources.json',source);dump('SPY-source-comparison.json',comp)
receipt={'state':'PASSED','existingRawOnly':True,'newProviderRequests':0,'keysOrCredentialsRead':False,'targetFieldRecords':len(records),'perSourceCounts':{x['input']:x['counts'] for x in source},'completeCatalogProven':False,'validationInputAccepted':False,'financialExecutions':0,'outsideTargetValuesConsumed':False};dump('action-receipt.json',receipt);files={p.name:{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in sorted(out.iterdir()) if p.is_file()};dump('manifest.json',{'files':files,'inputsSHA256':sha((r/'input-identities.json').read_bytes()),'financialExecutions':0});print(json.dumps(receipt),flush=True)
