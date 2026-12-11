"""Human-approved mechanical Arrow decode/filter; candidate data, never a backtest."""
import sys,os,json,re,hashlib,io
from pathlib import Path
from datetime import date
from decimal import Decimal,ROUND_HALF_UP
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
import physical_acquisition as p
from urllib.parse import urlsplit,parse_qs
from urllib.error import HTTPError
R=Path('/work');M=Path('/repo/docs/audits/qqq-research/606_HF_FILTERED_INPUT_MANIFEST.json')
SEAL='1e89307087fbbae4367efc788c7541c2baa9bbc3074208df714189065c102b75'
RANGES={278:(350921284,352048979),314:(396480643,397483777),315:(397634123,398836159)}
COLS=['open','close','high','low','volume']
def authority(live=False):
 b=M.read_bytes();m=json.loads(b);p.need(m['owner']=='root' and m['authorization']['route']=='A' and m['authorization']['userStatement']=='按推荐方案继续' and m['authorization']['mechanicalDecodeThenFilter'] is True and not m['halted429'],'AUTHORITY')
 for n,h in m['sourceIdentities'].items():p.need(p.sha(Path('/repo',n).read_bytes())==h,'SOURCE_IDENTITY')
 prior=Path('/repo',m['priorManifest']).read_bytes();p.need(p.sha(prior)==m['priorManifestSHA256'],'PRIOR_IDENTITY')
 if live:
  p.need(len(sys.argv)==3 and sys.argv[2]==p.sha(b),'MANIFEST_PIN');p.need(m['state']=='ENGINEERING_ACCEPTED_RESERVED' and m['reservedJob']==os.environ.get('FAMS_QQQ_PUBLIC_JOB') and m['preflight']['state']=='PASSED','LIVE_RESERVATION')
  p.need(m.get('reservedMode','live')==sys.argv[1],'RESERVED_MODE')
  groups=m['selectedGroups'];p.need(groups and len(groups)==len(set(groups)) and set(groups)<=set(RANGES) and not set(groups)&set(m['completedGroups']),'GROUP_REPLAY')
 return m
def selected(s,d):
 if s not in ('QQQ','SPY'):return False
 p.need(isinstance(d,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',d) and date.fromisoformat(d).isoformat()==d,'TARGET_DATE_SCHEMA')
 return '1999-03-10'<=d<='2025-12-31'
def immediate_filter(pf,i,pa):
 ids=pf.read_row_group(i,columns=['symbol','report_date'],use_threads=False).to_pylist()
 mask=pa.array([selected(r['symbol'],r['report_date']) for r in ids],type=pa.bool_())
 # The ONLY operation on the mechanically decoded economic table is filtering.
 # Python values, QA and statistics are created exclusively from filtered rows.
 return pf.read_row_group(i,use_threads=False).filter(mask).to_pylist()
def validate_price(r):
 p.need(selected(r['symbol'],r['report_date']),'OUTPUT_WINDOW');v={n:Decimal(str(r[n])) for n in ('open','close','high','low')}
 p.need(all(x.is_finite() and x>0 for x in v.values()),'PRICE_FINITE_POSITIVE');p.need(v['high']>=max(v['open'],v['close']) and v['low']<=min(v['open'],v['close']),'OHLC_ORDER');volume=r['volume'];p.need(type(volume) is int and volume>=0,'VOLUME')
 return {'symbol':r['symbol'],'date':r['report_date'],**{n:str(x) for n,x in v.items()},'volume':volume,'provider':'HF_DEFEATBETA_YAHOO','revision':p.REV,'basis':'UNQUALIFIED_VENDOR_OHLC'}
def validate_action(kind,row):
 p.need(selected(row['symbol'],row['report_date']),'ACTION_OUTPUT_SCOPE')
 if kind=='stock_dividend_events':
  value=Decimal(str(row['amount']));p.need(value.is_finite() and value>0,'DIVIDEND_FINITE_POSITIVE')
 else:
  factor=row['split_factor'];p.need(isinstance(factor,str) and re.fullmatch(r'[0-9]+:[0-9]+',factor),'SPLIT_FACTOR_FORMAT');a,b=factor.split(':');p.need(int(a)>0 and int(b)>0,'SPLIT_FACTOR_POSITIVE')
def prepare(unpack=True):
 if unpack:p.unpack_input()
 b=(R/'seal-manifest.json').read_bytes();p.need(p.sha(b)==SEAL,'OLD_SEAL');seal=json.loads(b)
 for f in seal['files']:p.need(p.sha((R/f['name']).read_bytes())==f['sha256'],'OLD_PAYLOAD_HASH')
 aliases={'wheel-pin.json':'qqq-physical-live-bootstrap-20261117a__wheel-pin.json','stock_prices.footer':'qqq-physical-live-bootstrap-20261117a__stock_prices.footer','layout.json':'qqq-physical-layout-20261117a__layout.json'}
 for short,long in aliases.items():p.need(not (R/short).exists(),'ALIAS_COLLISION');(R/short).write_bytes((R/long).read_bytes())
 footer=p.price_footer((R/'stock_prices.footer').read_bytes());pa,pq=p.arrow_load();size=p.FILES['stock_prices'][0];extents=[(size-len(footer),footer)]
 ids=json.loads((R/'qqq-physical-live-identifiers-20261117a__ranges.json').read_bytes())
 for entry in ids['ranges']:
  b=(R/('qqq-physical-live-identifiers-20261117a__'+entry['name'])).read_bytes();p.need(p.sha(b)==entry['sha256'],'OLD_ID_RANGE');extents.append((entry['start'],b))
 guard=p.Extents(size,extents);pf=pq.ParquetFile(guard,pre_buffer=False,buffer_size=0)
 for group,span in RANGES.items():
  md=pf.metadata.row_group(group);cols={md.column(j).path_in_schema:md.column(j) for j in range(md.num_columns)};a=min(min(v for v in [cols[n].dictionary_page_offset,cols[n].data_page_offset] if v is not None and v>=0) for n in COLS);z=max(min(v for v in [cols[n].dictionary_page_offset,cols[n].data_page_offset] if v is not None and v>=0)+cols[n].total_compressed_size-1 for n in COLS);p.need((a,z)==span,'ACTUAL_FOOTER_RANGE')
 return pa,pq,extents
def fixture(pa,pq):
 t=pa.table({'symbol':['QQQ','QQQ','SPY','OTHER'],'report_date':['2016-03-18','2026-01-02','2025-12-31','2016-01-04'],'open':['10','PROTECTED_SENTINEL','20','UNRELATED'],'close':['11','PROTECTED_SENTINEL','21','UNRELATED'],'high':['12','PROTECTED_SENTINEL','22','UNRELATED'],'low':['9','PROTECTED_SENTINEL','19','UNRELATED'],'volume':[1,1,2,1]});stream=io.BytesIO();pq.write_table(t,stream);stream.seek(0);pf=pq.ParquetFile(stream);rows=immediate_filter(pf,0,pa);out=[validate_price(r) for r in rows];p.need(len(out)==2 and 'PROTECTED_SENTINEL' not in json.dumps(out),'FILTER_BEFORE_CONVERSION')
 checks=['real Arrow mixed sentinel masked before Python economic conversion','actual footer offsets match','old seal and wheel verified']
 for fn in [lambda:selected('QQQ','2025-13-01'),lambda:validate_price(dict(rows[0],open='0')),lambda:validate_price(dict(rows[0],low='99')),lambda:validate_price(dict(rows[0],volume=-1)),lambda:p.Extents(8,[(4,b'1234')]).read(1)]:
  try:fn()
  except (ValueError,ArithmeticError):checks.append('negative rejected')
  else:raise ValueError('NEGATIVE_ACCEPTED')
 p.need(not selected('QQQ','2026-01-02') and not selected('SPY','1999-03-09'),'EXCLUDED_DATE');checks.append('date edges')
 class Mock:events=[]
 mock=Mock();guard=redirect_guard(lambda url,kind,derived:(url,kind,derived),mock);mock.events=[{'hop':0,'status':302}];p.need(guard('https://cdn.hf.co/file','data',True)[2],'FIRST_REDIRECT');checks.append('one redirect allowed');mock.events=[{'hop':1,'status':302}]
 try:guard('https://cdn.hf.co/second','data',True)
 except ValueError:checks.append('second redirect rejected before dispatch')
 else:raise ValueError('SECOND_REDIRECT_ACCEPTED')
 canonical=p.hf_url('stock_prices')+'?download=true';session=[];mock.events=[];rg=RecoveryGuard(lambda url,kind,derived:url,mock,canonical,session);p.need(rg(canonical,'data')==p.hf_url('stock_prices'),'CANONICAL_POSITIVE');session.append('https://cdn.hf.co/bound');mock.events=[{'urlSHA256':p.sha(canonical.encode()),'status':302}];p.need(rg(session[0],'data',True)==session[0],'DERIVED_POSITIVE');checks.append('canonical and actual bound CDN positive')
 for url in (canonical,'https://cdn.hf.co/unbound'):
  try:rg(url,'data')
  except ValueError:checks.append('canonical replay or unbound CDN rejected')
  else:raise ValueError('RECOVERY_GUARD_BYPASS')
 mock.events=[{'urlSHA256':p.sha(session[0].encode()),'status':302}]
 try:rg(session[0],'data',True)
 except ValueError:checks.append('CDN redirect rejected')
 else:raise ValueError('CDN_REDIRECT_ACCEPTED')
 validate_action('stock_split_events',{'symbol':'QQQ','report_date':'2000-03-20','split_factor':'2:1'});validate_action('stock_dividend_events',{'symbol':'QQQ','report_date':'2016-03-18','amount':'0.3178'});checks.append('action positive')
 for kind,row in [('stock_split_events',{'symbol':'QQQ','report_date':'2000-03-20','split_factor':'0:1'}),('stock_dividend_events',{'symbol':'QQQ','report_date':'2016-03-18','amount':'NaN'})]:
  try:validate_action(kind,row)
  except (ValueError,ArithmeticError):checks.append('invalid action rejected')
  else:raise ValueError('BAD_ACTION_ACCEPTED')
 footer=b'abc'+(3).to_bytes(4,'little')+b'PAR1';pin={'footerSize':3,'footerSHA256':p.sha(b'abc')};p.need(fresh_footer(footer,pin)==footer,'FRESH_FOOTER_POSITIVE');checks.append('fresh footer positive')
 try:fresh_footer(footer,dict(pin,footerSHA256='0'*64))
 except ValueError:checks.append('fresh footer tamper rejected')
 else:raise ValueError('FRESH_FOOTER_TAMPER_ACCEPTED')
 stream.seek(0);p.need(group_plan(pq.ParquetFile(stream),'QQQ')['group']==0 and group_plan(pq.ParquetFile(stream),'SPY') is None,'ACTUAL_GROUP_SELECTION');checks.append('fresh metadata group selection and partial')
 fresh='https://huggingface.co/datasets/defeatbeta/yahoo-finance-data/resolve/'+'c'*40+'/data/US/stock_prices.parquet';mock.events=[];guard=RecoveryGuard(lambda url,kind,derived:url,mock,fresh+'?download=true',[],fresh);p.need(guard(fresh+'?download=true','data')==fresh,'FRESH_CANONICAL');checks.append('fresh revision target positive')
 return checks
def preflight():
 authority();pa,pq,_=prepare();checks=fixture(pa,pq);p.write('preflight.json',{'state':'PASSED','checks':checks,'ranges':{str(g):list(v) for g,v in RANGES.items()},'economicValuesFromRealInputDecoded':0,'marketRequests':0});print(json.dumps({'state':'PASSED','checks':len(checks),'realPriceRows':0}))
class RecoveryGuard:
 def __init__(self,original,c,canonical,session_url,initial_url=None):self.original=original;self.c=c;self.canonical=canonical;self.session_url=session_url;self.initial_url=initial_url or p.hf_url('stock_prices')
 def __call__(self,url,kind,derived=False):
  p.need(kind=='data','RECOVERY_KIND')
  if url==self.canonical:
   p.need(not derived and not self.session_url and not any(e['urlSHA256']==p.sha(url.encode()) for e in self.c.events),'CANONICAL_SINGLE_USE');return self.original(self.initial_url,kind,False)
  p.need(self.session_url and url==self.session_url[0],'BOUND_DERIVED_URL')
  p.need(not (self.c.events and self.c.events[-1].get('status') in (301,302,303,307,308) and self.c.events[-1]['urlSHA256']!=p.sha(self.canonical.encode())),'CDN_NO_REDIRECT')
  return self.original(url,kind,True)
def redirect_guard(original,c):
 def guard(url,kind,derived=False):
  p.need(kind=='data','KIND')
  if not derived:p.need(url==p.hf_url('stock_prices'),'PRICE_TARGET_ONLY')
  else:p.need(not(c.events and c.events[-1].get('status') in (301,302,303,307,308) and c.events[-1]['hop']>=1),'ONE_REDIRECT_MAX')
  return original(url,kind,derived)
 return guard
def live():
 m=authority(True);proxy=p.proxy_read();os.close(0);c=p.Capture(proxy,m['cumulativeTotals']);entries=[];original=p.url_guard;factory=p.build_opener;session_url=[];diagnostics=[];canonical=p.hf_url('stock_prices')+'?download=true';recovery=m.get('canonicalRecovery') is True
 class Observe:
  def __init__(self,inner):self.inner=inner
  def open(self,*args,**kwargs):
   try:response=self.inner.open(*args,**kwargs)
   except HTTPError as ex:response=ex
   headers={k.lower():v for k,v in response.headers.items()};audit={'status':response.status,'date':headers.get('date'),'age':headers.get('age')}
   if response.status in (301,302,303,307,308) and args[0].full_url==canonical:
    location=headers.get('location','');original(location,'data',True);p.need(not session_url,'DERIVED_SINGLE');session_url.append(location);expires=parse_qs(urlsplit(location).query).get('Expires',[]);audit['signedExpiryEpoch']=int(expires[0]) if expires and expires[0].isdigit() else None
   if response.status==403:
    body=response.read(4096);c.events[-1]['bytes']+=len(body);lower=body.lower();audit['errorCategory']='EXPIRED' if b'expired' in lower else 'ACCESS_DENIED' if b'accessdenied' in lower or b'access denied' in lower else 'FORBIDDEN_UNCLASSIFIED'
   diagnostics.append(audit);p.write('handoff-diagnostics.json',diagnostics);return response
 p.url_guard=RecoveryGuard(original,c,canonical,session_url) if recovery else redirect_guard(original,c)
 if recovery:p.build_opener=lambda *args:Observe(factory(*args))
 try:
  for group in m['selectedGroups']:
   a,z=RANGES[group];p.need(len(c.events)<(4 if recovery else 6),'SCOPE_HTTP_LIMIT');target=(session_url[0] if session_url else canonical) if recovery else p.hf_url('stock_prices');b=c.get(target,'data',z-a+1,(a,z,p.FILES['stock_prices'][0]));name=f'econ-{group}.bin';(R/name).write_bytes(b);entries.append({'group':group,'name':name,'start':a,'end':z,'bytes':len(b),'sha256':p.sha(b)})
  p.write('ranges.json',{'state':'CAPTURED','ranges':entries,'totals':c.totals(),'actualNewHTTP':len(c.events),'priceValuesDecoded':0})
 except Exception as ex:p.write('ranges.json',{'state':'HALTED429' if c.halted else 'BLOCKED_EXTERNAL','error':type(ex).__name__,'ranges':entries,'totals':c.totals(),'actualNewHTTP':len(c.events),'priceValuesDecoded':0})
 finally:p.url_guard=original;p.build_opener=factory
 print((R/'ranges.json').read_text());return 0 if json.loads((R/'ranges.json').read_text())['state']=='CAPTURED' else 3
def action_rows(pa,pq):
 actions=[];schemas={}
 for key in ('stock_split_events','stock_dividend_events'):
  name='qqq-physical-live-actions-20261117a__'+key+'.parquet';b=(R/name).read_bytes();p.need(p.sha(b)==p.FILES[key][2],'ACTION_FILE_HASH');ap=pq.ParquetFile(io.BytesIO(b),pre_buffer=False,buffer_size=0);schemas[key]=str(ap.schema_arrow);p.write('action-schema.json',schemas);p.need('symbol' in ap.schema_arrow.names and 'report_date' in ap.schema_arrow.names,'ACTION_ID_SCHEMA')
  for i in range(ap.metadata.num_row_groups):
   for row in immediate_filter(ap,i,pa):
    row={k:str(v) if isinstance(v,Decimal) else v for k,v in row.items()};validate_action(key,row);actions.append({'kind':key,'sourceFields':row,'provider':'HF_DEFEATBETA_YAHOO','revision':p.REV})
 keys=[(r['kind'],r['sourceFields']['symbol'],r['sourceFields']['report_date']) for r in actions];p.need(len(keys)==len(set(keys)),'ACTION_DUPLICATE')
 actions.sort(key=lambda r:(r['kind'],r['sourceFields']['symbol'],r['sourceFields']['report_date']));(R/'actions.jsonl').write_text(''.join(json.dumps(r,sort_keys=True,allow_nan=False)+'\n' for r in actions));return actions
def actions_only():
 authority();pa,pq,_=prepare();actions=action_rows(pa,pq);counts={}
 for kind in ('stock_split_events','stock_dividend_events'):
  counts[kind]={}
  for symbol in ('QQQ','SPY'):
   rows=[r['sourceFields'] for r in actions if r['kind']==kind and r['sourceFields']['symbol']==symbol];counts[kind][symbol]={'rows':len(rows),'first':min((r['report_date'] for r in rows),default=None),'last':max((r['report_date'] for r in rows),default=None),'validationRows':sum(r['report_date']>='2016-01-01' for r in rows)}
 normalized=[]
 for r in actions:
  original=r['sourceFields'];kind='DIVIDEND' if r['kind']=='stock_dividend_events' else 'SPLIT';event={'id':p.sha((p.REV+'|'+kind+'|'+original['symbol']+'|'+original['report_date']).encode()),'symbol':original['symbol'],'date':original['report_date'],'kind':kind,'source':'HF_DEFEATBETA_YAHOO','revision':p.REV,'sourceFileSHA256':p.FILES[r['kind']][2],'sourceRecord':original,'economicEligible':False,'catalogCompletenessProven':False}
  if kind=='DIVIDEND':event.update(amount=original['amount'],paymentDate=None,qualificationBlocks=['PAYMENT_DATE_NOT_PROVIDED','AMOUNT_AND_CATALOG_NOT_ACCEPTED'])
  else:
   a,b=original['split_factor'].split(':');event.update(splitNumerator=int(a),splitDenominator=int(b),qualificationBlocks=['CAUSAL_PRICE_UNIT_AND_CATALOG_NOT_ACCEPTED'])
  normalized.append(event)
 (R/'normalized-actions.jsonl').write_text(''.join(json.dumps(r,sort_keys=True,allow_nan=False)+'\n' for r in normalized));result={'state':'ACTION_CANDIDATE_EXTRACTED','counts':counts,'actionsSHA256':p.sha((R/'actions.jsonl').read_bytes()),'normalizedActionsSHA256':p.sha((R/'normalized-actions.jsonl').read_bytes()),'normalizedActionRows':len(normalized),'inputQualificationAccepted':False,'protectedValuesResearchConsumed':False,'protectedValuesNeverDecodedClaim':False,'newPriceRows':0,'profilesExecuted':0};p.write('actions-candidate.json',result);print(json.dumps(result))
def probe_version():
 m=authority(True);proxy=p.proxy_read();os.close(0);c=p.Capture(proxy,m['cumulativeTotals']);original=p.url_guard;url='https://huggingface.co/api/datasets/defeatbeta/yahoo-finance-data/revision/main';allowed={url}
 def guard(target,kind,derived=False):
  u=urlsplit(target);p.need(not derived and kind=='data' and target in allowed and u.scheme=='https' and u.hostname=='huggingface.co' and u.port is None and not u.username and not u.fragment,'VERSION_FIXED_TARGET');return u
 p.url_guard=guard;result={'state':'BLOCKED_EXTERNAL','newPriceRows':0,'profilesExecuted':0}
 try:
  raw=c.get(url,'data',262144);(R/'current-metadata.raw').write_bytes(raw);meta=json.loads(raw);p.need(meta.get('id')=='defeatbeta/yahoo-finance-data' and isinstance(meta.get('sha'),str) and re.fullmatch(r'[0-9a-f]{40}',meta['sha']),'CURRENT_IDENTITY');revision=meta['sha'];result.update(currentRevision=revision,previousRevision=p.REV,changed=revision!=p.REV,metadataSHA256=p.sha(raw))
  if revision!=p.REV:
   spec_url=f'https://huggingface.co/datasets/defeatbeta/yahoo-finance-data/raw/{revision}/spec.json';allowed.add(spec_url);spec=c.get(spec_url,'data',262144);json.loads(spec);(R/'current-spec.raw').write_bytes(spec);result.update(state='NEW_REVISION_SPEC_CAPTURED_NOT_ACTIVATED',specSHA256=p.sha(spec))
  else:result['state']='SAME_REVISION_NO_REPEAT_SPEC'
 except Exception as ex:result.update(state='HALTED429' if c.halted else 'BLOCKED_EXTERNAL',errorType=type(ex).__name__)
 finally:p.url_guard=original;result['totals']=c.totals();p.write('version-report.json',result)
 print(json.dumps(result));return 0 if result['state'] in ('NEW_REVISION_SPEC_CAPTURED_NOT_ACTIVATED','SAME_REVISION_NO_REPEAT_SPEC') else 3
def source_doc():
 m=authority(True);proxy=p.proxy_read();os.close(0);c=p.Capture(proxy,m['cumulativeTotals']);original=p.url_guard;url=f'https://huggingface.co/datasets/defeatbeta/yahoo-finance-data/raw/{m["fresh"]["revision"]}/README.md';result={'state':'BLOCKED_EXTERNAL','newPriceRows':0,'profilesExecuted':0}
 def guard(target,kind,derived=False):
  u=urlsplit(target);p.need(target==url and kind=='data' and not derived,'SOURCE_DOC_TARGET');return u
 p.url_guard=guard
 try:
  raw=c.get(url,'data',262144);(R/'source-readme.raw').write_bytes(raw);result.update(state='SOURCE_README_CAPTURED_NOT_DATA_ACCEPTANCE',sha256=p.sha(raw),bytes=len(raw),revision=m['fresh']['revision'])
 except Exception as ex:result.update(state='HALTED429' if c.halted else 'BLOCKED_EXTERNAL',errorType=type(ex).__name__)
 finally:p.url_guard=original;result['totals']=c.totals();p.write('source-doc.json',result)
 print(json.dumps(result));return 0 if result['state']=='SOURCE_README_CAPTURED_NOT_DATA_ACCEPTANCE' else 3
def fresh_footer(b,f):
 p.need(len(b)==f['footerSize']+8 and b[-4:]==b'PAR1' and int.from_bytes(b[-8:-4],'little')==f['footerSize'] and p.sha(b[:-8])==f['footerSHA256'],'FRESH_FOOTER_ID');return b
def group_plan(pf,symbol):
 candidates=[]
 for i in range(pf.metadata.num_row_groups):
  md=pf.metadata.row_group(i);cols={md.column(j).path_in_schema:md.column(j) for j in range(md.num_columns)};p.need(set(cols)=={'symbol','report_date',*COLS},'FRESH_SCHEMA');s=cols['symbol'].statistics
  p.need(s is not None and s.has_min_max,'FRESH_SYMBOL_STATS')
  if s.min<=symbol<=s.max:
   a=min(min(v for v in (col.dictionary_page_offset,col.data_page_offset) if v is not None and v>=0) for col in cols.values());z=max(min(v for v in (col.dictionary_page_offset,col.data_page_offset) if v is not None and v>=0)+col.total_compressed_size-1 for col in cols.values());d=cols['report_date'].statistics;candidates.append({'group':i,'start':a,'end':z,'bytes':z-a+1,'symbolMin':s.min,'symbolMax':s.max,'dateMin':d.min if d and d.has_min_max else None,'dateMax':d.max if d and d.has_min_max else None,'target':symbol})
 if symbol=='QQQ':p.need(len(candidates)==1,'FRESH_QQQ_GROUP_AMBIGUOUS');return candidates[0]
 tail=[r for r in candidates if r['symbolMin']=='SPY' and r['dateMax'] and r['dateMax']>='2025-12-31'];return tail[0] if len(tail)==1 else None
def fresh_live():
 m=authority(True);f=m['fresh'];p.need(f['license']=='odc-by' and re.fullmatch(r'[0-9a-f]{40}',f['revision']),'FRESH_AUTHORITY');proxy=p.proxy_read();os.close(0);p.need(p.sha((R/'reader.whl').read_bytes())==f['wheelSHA256'],'FRESH_WHEEL');pa,pq=p.arrow_load();c=p.Capture(proxy,m['cumulativeTotals']);original=p.url_guard;factory=p.build_opener;url=f'https://huggingface.co/datasets/defeatbeta/yahoo-finance-data/resolve/{f["revision"]}/data/US/stock_prices.parquet';canonical=url+'?download=true';session=[];entries=[]
 def base_guard(target,kind,derived=False):
  if not derived:p.need(target==url and kind=='data','FRESH_INITIAL_TARGET');return urlsplit(target)
  return original(target,kind,True)
 class Observe:
  def __init__(self,inner):self.inner=inner
  def open(self,*a,**kw):
   try:response=self.inner.open(*a,**kw)
   except HTTPError as ex:response=ex
   if response.status in (301,302,303,307,308) and a[0].full_url==canonical:
    location=response.headers.get('Location','');original(location,'data',True);p.need(not session,'FRESH_SINGLE_DERIVED');session.append(location)
   return response
 p.url_guard=RecoveryGuard(base_guard,c,canonical,session,url);p.build_opener=lambda *a:Observe(factory(*a));result={'state':'BLOCKED_EXTERNAL','revision':f['revision'],'ranges':[],'priceValuesDecoded':0}
 try:
  size=f['fileSize'];a=size-f['footerSize']-8;b=c.get(canonical,'data',f['footerSize']+8,(a,size-1,size));fresh_footer(b,f);(R/'fresh.footer').write_bytes(b);p.need(bool(session),'FRESH_DERIVED_REQUIRED');pf=pq.ParquetFile(p.Extents(size,[(a,b)]),pre_buffer=False,buffer_size=0);qq=group_plan(pf,'QQQ');spy=group_plan(pf,'SPY');plan=[qq]+([spy] if spy and spy['group']!=qq['group'] else []);p.write('fresh-range-plan.json',{'revision':f['revision'],'ranges':plan,'source':'ACTUAL_FRESH_FOOTER','priceValuesDecoded':0})
  for entry in plan:
   length=entry['bytes'];p.need(length<=3*1024*1024,'FRESH_GROUP_SIZE');remaining=m['maxAdditionalBytes']-(c.totals()['dataBytes']-m['stageStartTotals']['dataBytes'])
   if length+1>remaining:
    p.need(bool(entries),'FRESH_BUDGET_BEFORE_QQQ');break
   p.need(len(c.events)<4,'FRESH_HTTP_LIMIT');raw=c.get(session[0],'data',length,(entry['start'],entry['end'],size));name=f'fresh-group-{entry["group"]}.bin';(R/name).write_bytes(raw);entries.append(dict(entry,name=name,sha256=p.sha(raw)))
  result.update(state='FRESH_RAW_RANGES_CAPTURED',ranges=entries,fullTwoSymbolHistoryClaim=False)
 except Exception as ex:result.update(state='HALTED429' if c.halted else 'BLOCKED_EXTERNAL',errorType=type(ex).__name__,ranges=entries)
 finally:p.url_guard=original;p.build_opener=factory;result['totals']=c.totals();p.write('fresh-ranges.json',result)
 print(json.dumps(result));return 0 if result['state']=='FRESH_RAW_RANGES_CAPTURED' else 3
def fresh_extract():
 m=authority();p.unpack_input();receipt=trusted_fresh_receipt((R/'fresh-ranges.json').read_bytes(),m);pa,pq,_=prepare(unpack=False);f=m['fresh'];footer=fresh_footer((R/'fresh.footer').read_bytes(),f);extents=[(f['fileSize']-len(footer),footer)]
 for entry in receipt['ranges']:
  raw=(R/entry['name']).read_bytes();p.need(len(raw)==entry['bytes']==entry['end']-entry['start']+1 and p.sha(raw)==entry['sha256'],'FRESH_RANGE_HASH');extents.append((entry['start'],raw))
 pf=pq.ParquetFile(p.Extents(f['fileSize'],extents),pre_buffer=False,buffer_size=0);out=[]
 for entry in receipt['ranges']:
  expected=group_plan(pf,entry['target']);p.need(expected and all(expected[n]==entry[n] for n in ('group','start','end','bytes')),'FRESH_ACTUAL_RANGE')
  for row in immediate_filter(pf,entry['group'],pa):
   record=validate_price(row);record['revision']=f['revision'];out.append(record)
 out.sort(key=lambda r:(r['symbol'],r['date']));keys=[(r['symbol'],r['date']) for r in out];p.need(len(keys)==len(set(keys)),'FRESH_DUPLICATE_PRICE');(R/'fresh-prices.jsonl').write_text(''.join(json.dumps(r,sort_keys=True,allow_nan=False)+'\n' for r in out));summary={}
 for symbol in ('QQQ','SPY'):
  rows=[r for r in out if r['symbol']==symbol]
  if rows:summary[symbol]={'rows':len(rows),'first':rows[0]['date'],'last':rows[-1]['date'],'validationRows':sum(r['date']>='2016-01-01' for r in rows)}
 p.need(summary.get('QQQ',{}).get('rows',0)>0,'FRESH_QQQ_EMPTY');p.write('fresh-qa-samples.json',[r for r in out if (r['symbol']=='QQQ' and '2000-03-16'<=r['date']<='2000-03-21') or '2016-03-14'<=r['date']<='2016-03-24']);result={'state':'FRESH_FILTERED_PRICE_CANDIDATE','revision':f['revision'],'symbols':summary,'rows':len(out),'sha256':p.sha((R/'fresh-prices.jsonl').read_bytes()),'inputQualificationAccepted':False,'basis':'UNQUALIFIED_VENDOR_OHLC','protectedValuesResearchConsumed':False,'protectedValuesNeverDecodedClaim':False,'profilesExecuted':0};p.write('fresh-candidate.json',result);print(json.dumps(result))
def trusted_fresh_receipt(raw,m):
 candidates=[r for r in m['attempts'] if r.get('state')=='FRESH_RAW_RANGES_CAPTURED' and r.get('newRevision')==m['fresh']['revision']];p.need(len(candidates)==1 and p.sha(raw)==candidates[0]['resultSHA256'],'TRUSTED_CAPTURE_RECEIPT_HASH');receipt=json.loads(raw);p.need(receipt['state']=='FRESH_RAW_RANGES_CAPTURED' and receipt['revision']==m['fresh']['revision'],'FRESH_CAPTURE_RECEIPT');return receipt
def safe_failure(ex):return {'state':'FAILED','errorType':type(ex).__name__,'errorCode':'FILTERED_INPUT_REJECTED'}
def basis_check():
 authority();p.unpack_input();raw=(R/'fresh-prices.jsonl').read_bytes();p.need(p.sha(raw)=='7efb46f1e3b7a941cb9d491b9059c360fa29dbe202fdbce303f3a07101abc065','FRESH_PRICE_ID');rows=[json.loads(s) for s in raw.splitlines()];p.need(all(r['symbol']=='QQQ' and selected(r['symbol'],r['date']) for r in rows),'QA_OUTPUT_WINDOW');fresh={r['date']:r for r in rows};ids=json.loads(Path('/repo/docs/audits/qqq-research/550_FEEDBACK_QA_INPUT_IDENTITIES.json').read_bytes())['dataQAInputs'];comparisons={};anchors=[]
 for name in ('QQQ.LEAN.development.json','QQQ.SINA.validation.json'):
  b=(R/name).read_bytes();p.need(p.sha(b)==ids[name]['sha256'] and len(b)==ids[name]['bytes'],'OLD_QA_ID');old=json.loads(b);old=old if isinstance(old,list) else old['rows'];index={r['date']:r for r in old};common=sorted(set(fresh)&set(index));periods={}
  for label,lo,hi in [('PRE_SPLIT','1999-03-10','2000-03-17'),('POST_SPLIT_DEVELOPMENT','2000-03-20','2015-12-31'),('VALIDATION','2016-01-01','2025-12-31')]:
   ds=[d for d in common if lo<=d<=hi]
   if not ds:continue
   result={}
   for field in ('open','close'):
    ratios=[];equal=0
    for d in ds:
     a=Decimal(str(fresh[d][field]));v=Decimal(str(index[d][field]));p.need(a>0 and v.is_finite() and v>0,'QA_PRICE');ratios.append(a/v);equal+=a==v
    ratios.sort();result[field]={'exactMatches':equal,'ratioMin':str(ratios[0]),'ratioMedian':str(ratios[len(ratios)//2]),'ratioMax':str(ratios[-1])}
   periods[label]={'dates':len(ds),'fields':result}
  comparisons[name]=periods
  for d in ('1999-03-10','2000-03-16','2000-03-17','2000-03-20','2000-03-21','2016-03-18'):
   if d in fresh and d in index:anchors.append({'date':d,'comparisonSource':name,'hfOpen':fresh[d]['open'],'hfClose':fresh[d]['close'],'comparisonOpen':str(index[d]['open']),'comparisonClose':str(index[d]['close'])})
 b=(R/'calendar.jsonl').read_bytes();p.need(p.sha(b)==ids['calendar.jsonl']['sha256'],'CALENDAR_ID');cal=[json.loads(s) for s in b.splitlines()];ds=[r['date'] if isinstance(r,dict) else r for r in cal];expected={d for d in ds if '1999-03-10'<=d<='2025-12-31'};actual=set(fresh);report={'state':'PRICE_QA_NOT_ECONOMIC_QUALIFICATION','priceRows':len(rows),'calendarMissingDates':sorted(expected-actual),'calendarExtraDates':sorted(actual-expected),'comparisons':comparisons,'splitNeighborhoodAnchors':anchors,'upstreamIndependenceProven':False,'executionBasisAccepted':False,'rawAsTradedClaim':False,'profilesExecuted':0,'newNetworkRequests':0};p.write('price-basis-check.json',report);print(json.dumps(report))
def compare_actions():
 authority();p.unpack_input();b=(R/'actions.jsonl').read_bytes();p.need(p.sha(b)=='d03d2faf93a1b663933c823b354bb00c45ef713ab1dd7ee567704d0e51b52725','FILTERED_ACTION_ID');hf=[json.loads(s) for s in b.splitlines()];old=(R/'old-audit-manifest.json').read_bytes();p.need(p.sha(old)=='ec13773dd209b01470e416b75e5d11314793d012716639a864963c1b156651ed','AUDIT_MANIFEST');om=json.loads(old);raw=(R/'old-events.json').read_bytes();p.need(p.sha(raw)==om['files']['events.json']['sha256'],'OLD_EVENTS_ID');events=json.loads(raw);report={}
 for symbol,source in [('QQQ','A001.raw'),('SPY','A002.raw')]:
  aa={r['exDate']:r for r in events if r['source']==source and '2016-01-01'<=r['exDate']<='2025-12-31'};bb={r['sourceFields']['report_date']:r['sourceFields'] for r in hf if r['kind']=='stock_dividend_events' and r['sourceFields']['symbol']==symbol and '2016-01-01'<=r['sourceFields']['report_date']<='2025-12-31'};matches=[];rounding=[];conflicts=[]
  for d in sorted(set(aa)&set(bb)):
   a=Decimal(aa[d]['amountOrFactor']);v=Decimal(str(bb[d]['amount']));p.need(a.is_finite() and v.is_finite() and a>0 and v>0,'DIVIDEND_AMOUNT')
   if a==v:matches.append(d)
   elif abs(a-v)<=Decimal('0.00005'):rounding.append({'date':d,'alphaAmount':str(a),'hfAmount':str(v),'classification':'FOUR_DECIMAL_PRECISION_DIFFERENCE_NOT_CASH_ACCEPTANCE'})
   else:conflicts.append({'date':d,'alphaAmount':str(a),'hfAmount':str(v)})
  compatible=[];beyond=[]
  for d in sorted(set(aa)&set(bb)):
   a=Decimal(aa[d]['amountOrFactor']);v=Decimal(str(bb[d]['amount']))
   if a==v:continue
   if v==v.quantize(Decimal('.001')) and a.quantize(Decimal('.001'),rounding=ROUND_HALF_UP)==v:compatible.append(d)
   else:beyond.append({'date':d,'alphaAmount':str(a),'hfAmount':str(v)})
  issuer=[]
  if symbol=='SPY':
   for difference in beyond:
    observed=[r for r in events if r['source']=='SSGA.raw' and r['symbol']=='SPY' and r['exDate']==difference['date']];issuer.append({'date':difference['date'],'issuerObservationCount':len(observed),'issuerAmount':observed[0]['amountOrFactor'] if len(observed)==1 else None,'issuerMatchesAlpha':len(observed)==1 and Decimal(observed[0]['amountOrFactor'])==Decimal(difference['alphaAmount'])})
  report[symbol]={'alphaValidationEvents':len(aa),'hfValidationEvents':len(bb),'exactAmountMatches':len(matches),'fourDecimalPrecisionDifferences':rounding,'literalAmountDifferencesAboveFourDecimalPrecision':conflicts,'threeDecimalRoundingCompatibleDates':compatible,'differencesBeyondThreeDecimalRounding':beyond,'issuerForDisputedDates':issuer,'roundingCompatibilityDoesNotAuthorizeCash':True,'alphaOnly':[aa[d] for d in sorted(set(aa)-set(bb))],'hfOnly':[bb[d] for d in sorted(set(bb)-set(aa))],'payFieldAbsentFromHF':True,'catalogCompletenessProven':False,'upstreamIndependenceProven':False}
 splits=[r['sourceFields'] for r in hf if r['kind']=='stock_split_events'];report['allowedSplits']=splits;report['profilesExecuted']=0;report['newNetworkRequests']=0;p.write('action-crosscheck.json',report);print(json.dumps({s:{'alphaEvents':report[s]['alphaValidationEvents'],'hfEvents':report[s]['hfValidationEvents'],'exactAmountMatches':report[s]['exactAmountMatches'],'threeDecimalRoundingCompatible':len(report[s]['threeDecimalRoundingCompatibleDates']),'beyondThreeDecimalRounding':report[s]['differencesBeyondThreeDecimalRounding'],'alphaOnlyDates':[r['exDate'] for r in report[s]['alphaOnly']]} for s in ('QQQ','SPY')}))
def extract():
 raise ValueError('LEGACY_UNBOUND_RECEIPT_PATH_DISABLED')
if __name__=='__main__':
 try:
  mode=sys.argv[1];p.need(mode in ('preflight','live','extract','actions','compare-actions','probe-version','fresh-live','fresh-extract','basis-check','source-doc'),'MODE');network=mode in ('live','probe-version','fresh-live','source-doc');p.need(os.environ.get('FAMS_RESEARCH_SANDBOX')==('qqq-feedback-bounded-v1' if network else 'offline-v1'),'SANDBOX')
  if not network:p.need(not Path('/proc/net/route').read_text().splitlines()[1:],'OFFLINE')
  code=live() if mode=='live' else source_doc() if mode=='source-doc' else basis_check() if mode=='basis-check' else fresh_live() if mode=='fresh-live' else fresh_extract() if mode=='fresh-extract' else probe_version() if mode=='probe-version' else preflight() if mode=='preflight' else actions_only() if mode=='actions' else compare_actions() if mode=='compare-actions' else extract()
 except BaseException as ex:
  failure=safe_failure(ex);p.write('failure.json',failure);print(json.dumps(failure),file=sys.stderr);raise SystemExit(2)
 if isinstance(code,int):raise SystemExit(code)
