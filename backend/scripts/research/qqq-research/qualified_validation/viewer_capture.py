"""One public HF splits request, then one fixed-window server filter. No pagination."""
import sys,os,json,re,hashlib
from pathlib import Path
from urllib.parse import urlencode,urlsplit,parse_qs
from datetime import date
from decimal import Decimal
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
import physical_acquisition as p
R=Path('/work');M=Path('/repo/docs/audits/qqq-research/598_HF_SERVER_FILTER_MANIFEST.json')
DATASET='defeatbeta/yahoo-finance-data';META='https://datasets-server.huggingface.co/splits?dataset=defeatbeta%2Fyahoo-finance-data'
WHERE='"symbol"=\'QQQ\' AND "report_date">=\'2016-03-14\' AND "report_date"<=\'2016-03-24\''
def load(b):return json.loads(b,parse_float=str,parse_int=str,parse_constant=lambda s:s)
def choose(m):
 rows=m.get('splits',[]);p.need(isinstance(rows,list) and not m.get('pending') and not m.get('failed'),'SPLITS_NOT_READY')
 choices=[r for r in rows if r.get('dataset')==DATASET and r.get('config') in ('stock_prices','US_stock_prices','US-stock_prices','default') and isinstance(r.get('split'),str) and re.fullmatch(r'[A-Za-z0-9_-]{1,80}',r['split'])]
 p.need(len(choices)==1,'CONFIG_AMBIGUOUS_OR_ABSENT');return choices[0]
def filter_url(row):return 'https://datasets-server.huggingface.co/filter?'+urlencode({'dataset':DATASET,'config':row['config'],'split':row['split'],'where':WHERE,'orderby':'"report_date"','offset':0,'length':100})
def validate_sample(m):
 rows=m.get('rows');p.need(isinstance(rows,list) and 0<len(rows)<=100,'ROWS_EMPTY_OR_LIMIT');seen=set();accepted=[]
 # Validate ALL identities/dates before reading any price field.
 for item in rows:
  r=item.get('row',{});s=r.get('symbol');d=r.get('report_date');p.need(s=='QQQ' and isinstance(d,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',d),'IDENTITY_DATE');date.fromisoformat(d);p.need('2016-03-14'<=d<='2016-03-24','DATE_WINDOW');p.need(d not in seen,'DUPLICATE_DATE');seen.add(d);p.need(not item.get('truncated_cells'),'TRUNCATED_CELL')
 for item in rows:
  r=item['row'];v={k:Decimal(str(r[k])) for k in ('open','close','high','low')};p.need(all(x.is_finite() and x>0 for x in v.values()) and v['high']>=max(v['open'],v['close']) and v['low']<=min(v['open'],v['close']),'OHLC');accepted.append({'symbol':'QQQ','date':r['report_date'],**{k:str(v[k]) for k in v}})
 return accepted
def qualification(headers,expected):return 'SAMPLE_CAPTURED_REVISION_MATCHED' if headers.get('x-revision')==expected else 'RAW_UNQUALIFIED'
def fixture():
 checks=[];r={'dataset':DATASET,'config':'stock_prices','split':'train'};p.need(choose({'splits':[r]})==r,'CONFIG_POSITIVE');u=filter_url(r);p.need(parse_qs(urlsplit(u).query)['where']==[WHERE],'WHERE_ENCODING');checks+=['actual config positive','fixed where encoding']
 for m in ({'splits':[]},{'splits':[r,r]},{'splits':[r],'pending':[{}]}):
  try:choose(m)
  except ValueError:checks.append('no filter for unsupported metadata')
  else:raise ValueError('BAD_CONFIG_ACCEPTED')
 row={'row':{'symbol':'QQQ','report_date':'2016-03-18','open':'100','close':'101','high':'102','low':'99'},'truncated_cells':[]};p.need(len(validate_sample({'rows':[row]}))==1,'SAMPLE_POSITIVE');checks.append('sample positive')
 for rows in ([dict(row,row=dict(row['row'],report_date='2026-03-18'))],[dict(row,row=dict(row['row'],symbol='SPY'))],[row,row],[dict(row,row=dict(row['row'],report_date='2016-03-99'))]):
  try:validate_sample({'rows':rows})
  except ValueError:checks.append('whole sample rejected')
  else:raise ValueError('BAD_SAMPLE_ACCEPTED')
 p.need(qualification({},p.REV)=='RAW_UNQUALIFIED' and qualification({'x-revision':'wrong'},p.REV)=='RAW_UNQUALIFIED' and qualification({'x-revision':p.REV},p.REV)=='SAMPLE_CAPTURED_REVISION_MATCHED','REVISION_GUARD');checks.append('response revision required');p.write('fixture.json',{'state':'PASSED','controls':checks});print(json.dumps({'state':'PASSED','controls':len(checks)}))
def live():
 b=M.read_bytes();m=json.loads(b);p.need(m['owner']=='root' and m['state']=='ENGINEERING_ACCEPTED_RESERVED' and m['reservedJob']==os.environ.get('FAMS_QQQ_PUBLIC_JOB') and not m['halted429'],'AUTHORITY')
 for name,h in m['sourceIdentities'].items():p.need(p.sha(Path('/repo',name).read_bytes())==h,'SOURCE_HASH')
 p.need(p.sha(Path('/repo',m['priorManifest']).read_bytes())==m['priorManifestSHA256'],'PRIOR_MANIFEST');prior=json.loads(Path('/repo',m['priorManifest']).read_text())['cumulativeTotals'];proxy=p.proxy_read();os.close(0);c=p.Capture(proxy,prior);allowed={META};captured_headers=[]
 # Adapt only fixed target validation and response-header observation. The accepted
 # transport still owns TLS, CONNECT, time/byte budgets, no redirects and 429 stop.
 original_guard=p.url_guard;original_factory=p.build_opener
 def guard(url,kind,derived=False):
  q=urlsplit(url);p.need(not derived and kind=='data' and url in allowed and q.scheme=='https' and q.hostname=='datasets-server.huggingface.co' and q.port is None and not q.username and not q.fragment,'VIEWER_FIXED_TARGET');return q
 class Observe:
  def __init__(self,inner):self.inner=inner
  def open(self,*args,**kw):
   response=self.inner.open(*args,**kw);captured_headers.append({k.lower():v for k,v in response.headers.items() if k.lower() in ('x-revision','etag')});return response
 p.url_guard=guard;p.build_opener=lambda *args:Observe(original_factory(*args))
 try:
  meta=c.get(META,'data',2*1024*1024);(R/'splits.raw').write_bytes(meta);row=choose(load(meta));url=filter_url(row);allowed.add(url);p.write('derived-filter-plan.json',{'url':url,'sha256':p.sha(url.encode()),'config':row['config'],'split':row['split'],'literalWhere':WHERE,'remainingLogicalRequests':1})
  sample=c.get(url,'data',2*1024*1024);(R/'filter.raw').write_bytes(sample);accepted=validate_sample(load(sample));p.write('sample.json',accepted);state=qualification(captured_headers[-1],p.REV);p.write('result.json',{'state':state,'sampleRows':len(accepted),'first':min(r['date'] for r in accepted),'last':max(r['date'] for r in accepted),'responseRevision':captured_headers[-1].get('x-revision'),'totals':c.totals(),'inputQualificationAccepted':False,'profilesExecuted':0,'fees':0})
 except Exception as ex:p.write('result.json',{'state':'HALTED429' if c.halted else 'BLOCKED_EXTERNAL','error':type(ex).__name__+':'+str(ex),'totals':c.totals(),'sampleRows':0,'profilesExecuted':0,'fees':0})
 finally:p.url_guard=original_guard;p.build_opener=original_factory
 print((R/'result.json').read_text());return 0 if json.loads((R/'result.json').read_text())['state'] in ('SAMPLE_CAPTURED_REVISION_MATCHED','RAW_UNQUALIFIED') else 3
if __name__=='__main__':
 mode=sys.argv[1];p.need(mode in ('fixture','live'),'MODE');p.need(os.environ.get('FAMS_RESEARCH_SANDBOX')==('offline-v1' if mode=='fixture' else 'qqq-feedback-bounded-v1'),'SANDBOX')
 if mode=='fixture':p.need(not Path('/proc/net/route').read_text().splitlines()[1:],'OFFLINE');fixture()
 else:raise SystemExit(live())
