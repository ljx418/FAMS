"""610 goal: exact bounded evidence acquisition and qualified-input/Q0 work only."""
import sys,os,json,ssl,re,io,hashlib,ast
from pathlib import Path
from urllib.parse import urlsplit,urljoin
from urllib.request import Request,build_opener,HTTPSHandler
from urllib.error import HTTPError
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
import physical_acquisition as p
R=Path('/work');M=Path('/repo/docs/audits/qqq-research/612_QUALIFICATION_Q0_REQUEST_MANIFEST.json')
def write(n,v):p.write(n,v)
def authority(live=False):
 b=M.read_bytes();m=json.loads(b);p.need(m['owner']=='root' and not m['halted429'],'AUTHORITY')
 for n,h in m['sourceIdentities'].items():p.need(p.sha(Path('/repo',n).read_bytes())==h,'SOURCE_ID')
 p.need(p.sha(Path('/repo',m['priorManifest']).read_bytes())==m['priorManifestSHA256'],'PRIOR_ID')
 if live:p.need(m['state']=='RESERVED' and m['reservation']=={'id':sys.argv[2],'job':os.environ.get('FAMS_QQQ_PUBLIC_JOB')} and len(sys.argv)==4 and sys.argv[3]==p.sha(b),'RESERVATION')
 return m
class GoalCapture:
 def __init__(self,proxy,m,request,opener_factory=build_opener):self.proxy=proxy;self.m=m;self.request=request;self.events=[];self.halted=False;self.factory=opener_factory
 def totals(self):
  t=dict(self.m['totals']);t['dataRequests']+=len(self.events);t['dataBytes']+=sum(e.get('bytes',0) for e in self.events);t['halted429']=self.halted or t['halted429'];return t
 def get(self):
  request=self.request;url=request['url'];limit=request['maxBodyBytes'];span=request.get('range');derived=False
  for hop in range(request['maxRedirects']+1):
   t=self.totals();p.need(not self.halted and not t['halted429'],'HALTED429');p.need(t['dataRequests']<32 and t['dataBytes']-self.m['startTotals']['dataBytes']+limit+1<=8388608,'GOAL_BUDGET');u=urlsplit(url);p.need(u.scheme=='https' and u.port in (None,443) and not u.username and not u.password and not u.fragment,'URL_SCOPE')
   if not derived:p.need(url==request['url'],'EXACT_INITIAL')
   else:p.need(request['id']=='SPY' and u.hostname.endswith('.hf.co'),'DERIVED_HOST')
   event={'id':request['id'],'hop':hop,'host':u.hostname,'path':u.path,'urlSHA256':p.sha(url.encode()),'bytes':0};self.events.append(event);write('http-journal.json',{'events':self.events,'totals':self.totals()});response=None
   try:
    context=ssl.create_default_context();p.need(context.check_hostname and context.verify_mode==ssl.CERT_REQUIRED,'TLS');opener=self.factory(p.Tunnel(self.proxy,url),HTTPSHandler(context=context),p.NoRedirect());headers={'Accept-Encoding':'identity','User-Agent':'fams-qqq-qualification/1'}
    if span:headers['Range']=f'bytes={span[0]}-{span[1]}'
    with p.deadline(45):
     try:response=opener.open(Request(url,headers=headers),timeout=45)
     except HTTPError as ex:response=ex
     status=response.status;h={k.lower():v for k,v in response.headers.items()};event['status']=status
     if status==429:self.halted=True;raise ValueError('HALTED429')
     if status in (301,302,303,307,308):
      p.need(hop<request['maxRedirects'] and h.get('location'),'REDIRECT_LIMIT');destination=urljoin(url,h['location']);v=urlsplit(destination);p.need(v.scheme=='https' and v.hostname.endswith('.hf.co') and v.port in (None,443) and not v.username and not v.fragment,'REDIRECT_SCOPE');event['locationSHA256']=p.sha(destination.encode());url=destination;derived=True;continue
     if span:p.range_headers(status,h,*span)
     else:p.need(status==200 and h.get('content-encoding','identity').lower() in ('','identity'),'HTTP_STATUS')
     if h.get('content-length'):p.need(int(h['content-length'])<=limit,'HEADER_LIMIT')
     body=bytearray()
     while True:
      chunk=response.read(min(65536,limit-len(body)+1))
      if not chunk:break
      event['bytes']+=len(chunk);p.need(len(body)+len(chunk)<=limit,'BODY_LIMIT');body.extend(chunk)
     if span:p.need(len(body)==span[1]-span[0]+1,'BODY_LENGTH')
     raw=bytes(body);event.update(sha256=p.sha(raw),contentRange=h.get('content-range'),etag=h.get('etag'));return raw
   except Exception as ex:
    if re.search(r'Tunnel connection failed:\s*429\b',str(getattr(ex,'reason',ex))):self.halted=True
    event['errorType']=type(ex).__name__;raise RuntimeError('CAPTURE_REJECTED') from None
   finally:
    if response:response.close()
    write('http-journal.json',{'events':self.events,'totals':self.totals()})
  raise ValueError('REDIRECT_LIMIT')
def live():
 m=authority(True);rid=sys.argv[2];request=m['requests'][rid];p.need(request['state']=='READY' and not any(a['id']==rid for a in m['attempts']),'REQUEST_REPLAY');proxy=p.proxy_read();os.close(0);capture=GoalCapture(proxy,m,request);result={'id':rid,'state':'BLOCKED_EXTERNAL','newFinancialExecutions':0}
 try:
  raw=capture.get();(R/'response.raw').write_bytes(raw);result.update(state='RAW_CAPTURED_UNQUALIFIED',bodyBytes=len(raw),bodySHA256=p.sha(raw))
 except Exception as ex:result.update(state='HALTED429' if capture.halted else 'BLOCKED_EXTERNAL',errorType=type(ex).__name__)
 result['totals']=capture.totals();result['requestCount']=len(capture.events);write('result.json',result);print(json.dumps(result));return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 3
def inspect_inputs():
 m=authority();p.unpack_input();report={}
 for a in m['attempts']:
  if a['state']!='RAW_CAPTURED_UNQUALIFIED':continue
  rid=a['id'];b=(R/(rid+'.result.json')).read_bytes();p.need(p.sha(b)==a['resultSHA256'],'CAPTURE_RECEIPT_ID');result=json.loads(b);raw=(R/(rid+'.raw')).read_bytes();p.need(p.sha(raw)==a['bodySHA256']==result['bodySHA256'] and len(raw)==result['bodyBytes'],'RAW_ID')
  if rid=='SPY':
   import filtered_input as fi
   wheel=(R/'reader.whl').read_bytes();p.need(p.sha(wheel)=='4250e28a22302ce8692d3a0e8ec9d9dde54ec00d237cff4dfa9c1fbf79e472a8','READER_ID');pa,pq=p.arrow_load();footer=fi.fresh_footer((R/'fresh.footer').read_bytes(),{'footerSize':299512,'footerSHA256':'483e40a90ab4900f63470e79a149e6326edf54f0ed0d8b389f6e16947387480b'});span=m['requests']['SPY']['range'];guard=p.Extents(span[2],[(span[2]-len(footer),footer),(span[0],raw)]);pf=pq.ParquetFile(guard,pre_buffer=False,buffer_size=0);rows=[]
   for r in fi.immediate_filter(pf,315,pa):
    p.need(r['symbol']=='SPY','SPY_GROUP');v=fi.validate_price(r);v['revision']='c9fbec276a61f9e06ac2a989afdab3235ae10a59';rows.append(v)
   rows.sort(key=lambda r:r['date']);p.need(len({r['date'] for r in rows})==len(rows),'DUPLICATE_DATE');out=R/'SPY.prices.jsonl';out.write_text(''.join(json.dumps(r,sort_keys=True)+'\n' for r in rows));report[rid]={'rows':len(rows),'first':rows[0]['date'],'last':rows[-1]['date'],'validationRows':sum(r['date']>='2016-01-01' for r in rows),'sha256':p.sha(out.read_bytes())}
  elif rid=='I002':
   obj=json.loads(raw,parse_float=str,parse_int=str);kept=[];schemas=[]
   def visit(x):
    if isinstance(x,dict):
     if 'exDate' in x:
      schemas.append(sorted(x));d=x['exDate'];p.need(isinstance(d,str),'ISSUER_DATE_TYPE');d=d[:10]
      if re.fullmatch(r'\d{4}-\d{2}-\d{2}',d) and '1999-03-10'<=d<='2025-12-31':kept.append(x)
     else:
      for v in x.values():visit(v)
    elif isinstance(x,list):
     for v in x:visit(v)
   visit(obj);write('issuer.allowed.json',kept);report[rid]={'rootKeys':sorted(obj) if isinstance(obj,dict) else None,'recordSchemas':sorted({tuple(s) for s in schemas}),'allowedRecords':len(kept)}
  else:
   (R/(rid+'.document.txt')).write_bytes(raw);report[rid]={'bytes':len(raw),'sha256':p.sha(raw)}
 if (R/'old-events.json').exists():
  from decimal import Decimal
  raw=(R/'old-events.json').read_bytes();p.need(p.sha(raw)=='df032e556004ced076ca21f46770900e74697fbf9ff77b53015df1f76f1ea14b','ACCEPTED_EVENT_ID');events=json.loads(raw);issuer=json.loads((R/'issuer.allowed.json').read_bytes());iv=[r for r in issuer if '2016-01-01'<=r['exDate']<='2025-12-31'];ii={r['exDate']:r for r in iv};p.need(len(ii)==len(iv),'ISSUER_DUPLICATE');alpha={r['exDate']:r for r in events if r['source']=='A001.raw' and '2016-01-01'<=r['exDate']<='2025-12-31'};conflicts=[]
  for d in sorted(set(ii)&set(alpha)):
   a,b=ii[d],alpha[d];p.need(Decimal(a['distributionAmountPerUnit'])>0 and a['payDate']>=d,'ISSUER_AMOUNT_PAY');diff={}
   if Decimal(a['distributionAmountPerUnit'])!=Decimal(b['amountOrFactor']):diff['amount']={'issuer':a['distributionAmountPerUnit'],'alpha':b['amountOrFactor']}
   if b.get('paymentDate') is not None and b['paymentDate']!=a['payDate']:diff['pay']={'issuer':a['payDate'],'alpha':b['paymentDate']}
   if diff:conflicts.append({'exDate':d,'differences':diff})
  write('issuer-alpha-crosscheck.json',{'issuerValidationRecords':len(iv),'alphaValidationRecords':len(alpha),'issuerOnly':sorted(set(ii)-set(alpha)),'alphaOnly':sorted(set(alpha)-set(ii)),'conflicts':conflicts,'resolved20160318':ii.get('2016-03-18'),'qualificationAccepted':False})
 if (R/'calendar.jsonl').exists() and (R/'SPY.prices.jsonl').exists():
  raw=(R/'calendar.jsonl').read_bytes();p.need(p.sha(raw)=='3bf9261a2c9d1f06d2d01980f630c510e118e586ef659d755e7fceadf5c99faa','CALENDAR_ID');ds=[json.loads(s) for s in raw.splitlines()];ds=[r['date'] if isinstance(r,dict) else r for r in ds];expected={d for d in ds if '1999-03-10'<=d<='2025-12-31'};actual={json.loads(s)['date'] for s in (R/'SPY.prices.jsonl').read_bytes().splitlines()};report['SPY'].update(calendarMissing=sorted(expected-actual),calendarExtra=sorted(actual-expected))
 write('inspection.json',report);print(json.dumps(report))
def fixture():
 m=authority();request=dict(m['requests']['D001']);checks=[]
 class Response:
  status=200;headers={'content-length':'2'}
  def __init__(self):self.body=b'{}'
  def read(self,n):out=self.body[:n];self.body=self.body[n:];return out
  def close(self):pass
 class Opener:
  def __init__(self,response):self.response=response
  def open(self,*a,**kw):return self.response
 factory=lambda *a:Opener(Response());c=GoalCapture('http://127.0.0.1:10808',m,request,factory);p.need(c.get()==b'{}' and c.totals()['dataRequests']==m['totals']['dataRequests']+1,'POSITIVE');checks.append('new HTTP budget inherits old 24')
 exhausted=dict(m,totals=dict(m['totals'],dataRequests=32))
 try:GoalCapture('unused',exhausted,request,factory).get()
 except ValueError:checks.append('32 hard cap before dispatch')
 else:raise ValueError('BUDGET_RESET')
 class Limited(Response):status=429
 c=GoalCapture('unused',m,request,lambda *a:Opener(Limited()))
 try:c.get()
 except RuntimeError:p.need(c.halted and len(c.events)==1,'429')
 else:raise ValueError('429_NOT_HALTED')
 try:c.get()
 except ValueError:p.need(len(c.events)==1,'429_REDISPATCH');checks.append('429 stops next request')
 else:raise ValueError('429_CONTINUED')
 bad=dict(request,url='http://127.0.0.1/')
 try:GoalCapture('unused',m,bad,factory).get()
 except ValueError:checks.append('non HTTPS rejected')
 else:raise ValueError('BAD_TARGET')
 write('fixture.json',{'state':'PASSED','checks':checks,'liveRequests':0});print(json.dumps({'state':'PASSED','checks':len(checks)}))
def bundle():
 m=authority();p.unpack_input();raws={}
 for n,v in m['qualificationInputs'].items():
  b=(R/n).read_bytes();p.need(len(b)==v['bytes'] and p.sha(b)==v['sha256'],'QUALIFICATION_INPUT_ID');raws[n]=b
 return m,raws
def split_catalog_check(events):
 from decimal import Decimal
 splits=[r for r in events if r['kind']=='SPLIT'];p.need(len(splits)==1 and splits[0]['symbol']=='QQQ' and splits[0]['exDate']=='2000-03-20' and Decimal(splits[0]['amountOrFactor'])==2,'LISTED_SPLIT_CATALOG_AND_RATIO')
def qualify():
 from decimal import Decimal
 from datetime import date
 import filtered_input as fi
 m,raws=bundle();out=R/'qualified';out.mkdir();payloads={}
 def emit(name,obj,jsonl=False):
  b=(''.join(json.dumps(r,sort_keys=True)+'\n' for r in obj) if jsonl else json.dumps(obj,sort_keys=True,indent=2)+'\n').encode();(out/name).write_bytes(b);payloads[name]={'bytes':len(b),'sha256':p.sha(b)}
 issuer=json.loads(raws['I002.raw'],parse_float=str,parse_int=str);p.need(issuer['cusip']=='46090E103' and issuer['currencyCode']=='USD','ISSUER_IDENTITY_USD');issuerRows=json.loads(raws['issuer.allowed.json']);p.need(isinstance(issuer['distributions'],list),'ISSUER_CATALOG');filtered=[r for r in issuer['distributions'] if isinstance(r.get('exDate'),str) and '1999-03-10'<=r['exDate']<='2025-12-31'];p.need(filtered==issuerRows,'ISSUER_ALLOWED_BINDING')
 calendar=[json.loads(s) for s in raws['calendar.jsonl'].splitlines()];ds=[r['date'] if isinstance(r,dict) else r for r in calendar];ds=[d for d in ds if '1999-03-10'<=d<='2025-12-31'];p.need(ds==sorted(set(ds)),'CALENDAR');emit('sessions.json',ds)
 events=json.loads(raws['old-events.json']);split_catalog_check(events)
 basis=json.loads(raws['price-basis-check.json']);p.need(basis['comparisons']['QQQ.LEAN.development.json']['PRE_SPLIT']['fields']['open']['ratioMedian']=='0.5000' and basis['comparisons']['QQQ.SINA.validation.json']['VALIDATION']['fields']['close']['exactMatches']==2499,'ACCEPTED_UNIT_ANCHORS');p.need(b'auto_adjust=False' in raws['D001.raw'] and b'split-adjusted OHLC' in raws['D001.raw'] and b'historical split events' in raws['D002.raw'],'PROVIDER_DEFINITIONS');readme=raws['source-readme.raw'];p.need(b'license: odc-by' in readme and b'intended for research and educational purposes' in readme and b'finance.yahoo.com/quote/${symbol}/chart' in readme,'PUBLISHER_SCOPE')
 counts={}
 for symbol in ('QQQ','SPY'):
  rs=[json.loads(s) for s in raws[symbol+'.prices.jsonl'].splitlines()];p.need([r['date'] for r in rs]==ds,'PRICE_CALENDAR');normalized=[]
  for r in rs:
   p.need(r['symbol']==symbol and fi.selected(symbol,r['date']),'PRICE_IDENTITY_WINDOW');fi.validate_price({'symbol':symbol,'report_date':r['date'],**{k:(int(r[k]) if k=='volume' else r[k]) for k in ('open','close','high','low','volume')}})
   mult=Decimal(2) if symbol=='QQQ' and r['date']<'2000-03-20' else Decimal(1);past=Decimal(2) if symbol=='QQQ' and r['date']>='2000-03-20' else Decimal(1);v={**r,'vendorBasis':'SPLIT_ADJUSTED_NOT_TOTAL_RETURN','basis':'RESEARCH_R_RECONSTRUCTED_AS_TRADED_UNIT','rawFactor':str(mult),'pastSplitFactor':str(past),'vendorOriginal':{k:r[k] for k in ('open','close','high','low')}}
   for k in ('open','close','high','low'):v[k]=str(Decimal(r[k])*mult)
   v['causalSignalClose']=str(Decimal(v['close'])*past);p.need(Decimal(v['causalSignalClose'])==Decimal(r['close'])*(2 if symbol=='QQQ' else 1),'CAUSAL_UNIT');normalized.append(v)
  emit(symbol+'.prices.jsonl',normalized,True);counts[symbol]={'rows':len(rs),'validationRows':sum(d>='2016-01-01' for d in ds)}
 qv={r['exDate']:r for r in issuerRows if '2016-01-01'<=r['exDate']<='2025-12-31'};av={r['exDate']:r for r in events if r['source']=='A001.raw' and '2016-01-01'<=r['exDate']<='2025-12-31'};p.need(len(qv)==41 and set(qv)==set(av),'QQQ_CATALOG');cash=[];diff=[]
 for d,r in sorted(qv.items()):
  if Decimal(r['distributionAmountPerUnit'])!=Decimal(av[d]['amountOrFactor']):diff.append({'date':d,'issuer':r['distributionAmountPerUnit'],'alpha':av[d]['amountOrFactor'],'selected':'ISSUER'})
  if av[d]['paymentDate'] is not None:p.need(av[d]['paymentDate']==r['payDate'],'ISSUER_PAY_CONFLICT')
  cash.append({'kind':'DIVIDEND','symbol':'QQQ','date':d,'pay':r['payDate'],'amount':r['distributionAmountPerUnit'],'id':'QQQ.DIV.'+d,'source':'INVESCO_CUSIP_46090E103','sourceSHA256':p.sha(raws['I002.raw'])})
 for r in events:
  if r['source']!='A002.raw' or not '2016-01-01'<=r['exDate']<='2025-12-31':continue
  matches=[v for v in events if v['source']=='SSGA.raw' and v['exDate']==r['exDate']];p.need(len(matches)==1 and Decimal(matches[0]['amountOrFactor'])==Decimal(r['amountOrFactor']) and matches[0]['paymentDate']==r['paymentDate'],'SPY_ISSUER_CROSSCHECK');cash.append({'kind':'DIVIDEND','symbol':'SPY','date':r['exDate'],'pay':r['paymentDate'],'amount':r['amountOrFactor'],'id':'SPY.DIV.'+r['exDate'],'source':'ALPHA_CROSSCHECKED_SSGA','sourceSHA256':r['sourceSHA256']})
 p.need(sum(r['symbol']=='SPY' for r in cash)==40 and len({r['id'] for r in cash})==len(cash),'ACTION_COUNTS_DUPLICATE')
 for r in cash:p.need(r['date'] in ds and date.fromisoformat(r['pay']).isoformat()==r['pay'] and r['pay']>=r['date'] and Decimal(r['amount']).is_finite() and Decimal(r['amount'])>0,'CASH_FIELDS')
 p.need(qv['2016-03-18']['payDate']=='2016-04-29','MISSING_PAY_RESOLVED');emit('validation.events.json',cash);emit('amount-differences.json',diff)
 emit('field-qualification.json',{'researchR':'QUALIFIED_CANDIDATE_PENDING_ROOT_ACCEPTANCE','formalF':False,'priceUnit':'VENDOR_SPLIT_ADJUSTED_RECONSTRUCTED_BY_LISTED_SPLITS','cashQQQ':'ISSUER','cashSPY':'ALPHA_CROSSCHECKED_SSGA','catalogScope':'PROVIDER_HISTORICAL_AND_ISSUER_SINCE_INCEPTION_APPLICABLE_RESEARCH_SCOPE','H':'RAW_TIMES_ONLY_EFFECTIVE_SPLITS','limitations':['vendor daily bar; exchange auction not certified','upstream correlation unknown','numeric errors not excluded','formal complete catalog not certified','zero cash interest and rf scenario'],'counts':counts})
 emit('provenance.json',{'inputs':m['qualificationInputs'],'requests':m['attempts'],'adjudication':'614_RESEARCH_INPUT_FIELD_ADJUDICATION.md','protectedEconomicConsumption':False})
 manifest={'schema':'qqq.qualified.input.manifest.v1','state':'QUALIFIED_CANDIDATE_PENDING_ROOT_ACCEPTANCE','files':payloads,'researchR':True,'formalF':False,'sourceRevision':'c9fbec276a61f9e06ac2a989afdab3235ae10a59','validation':['2016-01-01','2025-12-31'],'economicExecutions':0};(out/'manifest.json').write_text(json.dumps(manifest,sort_keys=True,indent=2)+'\n');print(json.dumps({'state':manifest['state'],'manifestSHA256':p.sha((out/'manifest.json').read_bytes()),'counts':counts,'cashEvents':len(cash)}))
def checked_pack(raws,manifest):
 from decimal import Decimal
 from datetime import date
 for n,v in manifest['files'].items():p.need(len(raws[n])==v['bytes'] and p.sha(raws[n])==v['sha256'],'PACK_HASH')
 ds=json.loads(raws['sessions.json']);p.need(ds==sorted(set(ds)) and ds[0]=='1999-03-10' and ds[-1]=='2025-12-31','PACK_CALENDAR');prices={}
 for symbol in ('QQQ','SPY'):
  rs=[json.loads(s) for s in raws[symbol+'.prices.jsonl'].splitlines()];p.need([r['date'] for r in rs]==ds,'PACK_PRICE_DATES')
  for r in rs:
   mult=Decimal(2) if symbol=='QQQ' and r['date']<'2000-03-20' else Decimal(1);past=Decimal(2) if symbol=='QQQ' and r['date']>='2000-03-20' else Decimal(1);p.need(r['symbol']==symbol and Decimal(r['rawFactor'])==mult and Decimal(r['pastSplitFactor'])==past,'PACK_SPLIT_FACTORS')
   for k in ('open','close','high','low'):p.need(Decimal(r[k]).is_finite() and Decimal(r[k])>0 and Decimal(r[k])==Decimal(r['vendorOriginal'][k])*mult,'PACK_RAW_UNIT')
   p.need(Decimal(r['causalSignalClose'])==Decimal(r['close'])*past,'PACK_CAUSAL_H')
  prices[symbol]=rs
 events=json.loads(raws['validation.events.json']);p.need(len(events)==81 and len({(r['symbol'],r['date']) for r in events})==81 and len({r['id'] for r in events})==81,'PACK_DUPLICATE_ACTION')
 for r in events:p.need(r['kind']=='DIVIDEND' and r['symbol'] in prices and r['date'] in ds and '2016-01-01'<=r['date']<='2025-12-31' and isinstance(r['pay'],str) and date.fromisoformat(r['pay']).isoformat()==r['pay'] and r['pay']>=r['date'] and Decimal(r['amount']).is_finite() and Decimal(r['amount'])>0,'PACK_EVENT_FIELDS')
 return ds,prices,events
def pack_inputs():
 m=authority();p.unpack_input();b=(R/'q__manifest.json').read_bytes();p.need(p.sha(b)==m['qualifiedCandidate']['manifestSHA256'],'PACK_MANIFEST_PIN');manifest=json.loads(b);raws={n:(R/('q__'+n)).read_bytes() for n in manifest['files']};return m,manifest,raws
def controls():
 import copy
 m,manifest,raws=pack_inputs();checked_pack(raws,manifest);checks=['complete real pack positive']
 def changed(name,mutate):
  rr=dict(raws);mm=copy.deepcopy(manifest);rows=[json.loads(s) for s in rr[name].splitlines()] if name.endswith('.jsonl') else json.loads(rr[name]);mutate(rows);b=(''.join(json.dumps(r)+'\n' for r in rows) if name.endswith('.jsonl') else json.dumps(rows)).encode();rr[name]=b;mm['files'][name]={'bytes':len(b),'sha256':p.sha(b)};return rr,mm
 bad=[('QQQ.prices.jsonl',lambda rows:rows[0].update(open=rows[0]['vendorOriginal']['open']),'pre split raw factor omitted'),('QQQ.prices.jsonl',lambda rows:rows[-1].update(causalSignalClose=rows[-1]['close']),'past split omitted from H'),('QQQ.prices.jsonl',lambda rows:rows[-1].update(date='2026-01-02'),'protected date rejected'),('validation.events.json',lambda rows:rows.__setitem__(-1,rows[0]),'duplicate action rejected'),('validation.events.json',lambda rows:rows[0].update(pay=None),'unknown pay rejected'),('QQQ.prices.jsonl',lambda rows:rows[-1].update(open='0'),'bad active price rejected')]
 for name,mutate,label in bad:
  rr,mm=changed(name,mutate)
  try:checked_pack(rr,mm)
  except (ValueError,TypeError,ArithmeticError):checks.append(label)
  else:raise ValueError('NEGATIVE_PACK_ACCEPTED')
 rr=dict(raws);rr['sessions.json']+=b' '
 try:checked_pack(rr,manifest)
 except ValueError:checks.append('payload hash drift rejected')
 else:raise ValueError('HASH_DRIFT_ACCEPTED')
 sample=[{'kind':'SPLIT','symbol':'QQQ','exDate':'2000-03-20','amountOrFactor':'2.0000'}];split_catalog_check(sample)
 for bad in ([dict(sample[0],amountOrFactor='3')],sample+[dict(sample[0],symbol='SPY')],sample+sample):
  try:split_catalog_check(bad)
  except ValueError:pass
  else:raise ValueError('INVALID_SPLIT_CATALOG_ACCEPTED')
 checks.append('actual qualification split helper rejects wrong ratio or extra split')
 global M
 original=M;changedManifest=copy.deepcopy(m);changedManifest['sourceIdentities']['backend/scripts/research/qqq-research/qualified_validation/filtered_input.py']='0'*64;write('helper-drift-manifest.json',changedManifest);M=R/'helper-drift-manifest.json'
 try:
  try:authority()
  except ValueError:checks.append('actual authority rejects helper hash drift')
  else:raise ValueError('HELPER_DRIFT_ACCEPTED')
 finally:M=original
 write('qualification-controls.json',{'state':'PASSED','checks':checks,'economicExecutions':0});print(json.dumps({'state':'PASSED','checks':checks}))
def q0():
 import bisect
 from types import SimpleNamespace
 m,manifest,raws=pack_inputs();receipt=Path('/repo/docs/audits/qqq-research/615_QUALIFIED_INPUT_ACCEPTANCE_RECEIPT.json').read_bytes();p.need(p.sha(receipt)==m['inputAcceptanceReceiptSHA256'],'INPUT_RECEIPT_PIN');receipt=json.loads(receipt);p.need(receipt['verdict']=='ACCEPTED_RESEARCH_R' and receipt['manifestSHA256']==m['qualifiedCandidate']['manifestSHA256'] and m['QQQ1Accepted'] and m['economicReservation']=='Q0_CONTINUOUS_2016_2025','DATA_GATE_BEFORE_RETURN');ds,prices,events=checked_pack(raws,manifest);ds=[d for d in ds if d>='2016-01-01'];p.need(len(ds)==2514,'VALIDATION_SESSIONS');sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/real_research');from adapter import Runtime
 from intake import enc,sha
 ledger=json.loads(Path('/repo/docs/audits/qqq-research/475_REAL_RESEARCH_INPUTS_PROFILES_ATTEMPT_LEDGER.json').read_bytes());ctx=SimpleNamespace(ledger=ledger,rhash=m['inputAcceptanceReceiptSHA256'],ds=ds,monthends={d for i,d in enumerate(ds) if i==len(ds)-1 or ds[i+1][:7]!=d[:7]});ctx.next_session=lambda d:ds[bisect.bisect_right(ds,d)]
 def save(n,b):
  dest=R/'q0'/n;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(b)
 runtime=Runtime(ctx,save)
 data={'schema':'qqq.real.input.v1','synthetic':False,'provenance':'SEALED_R_ACCEPTED','RReceiptSHA256':ctx.rhash,'paymentModel':'P0','sessions':ds,'bars':{'QQQ':[{k:r[k] for k in ('date','open','close')} for r in prices['QQQ'] if r['date']>='2016-01-01']},'events':[r for r in events if r['symbol']=='QQQ'],'eventCompletenessProven':False,'unmodelledEventEffect':'UNQUANTIFIED','assumptions':json.loads(raws['field-qualification.json'])['limitations']}
 plan={'config':'Q0','capital':'5000','fee':'.0005','entry':ds[0],'end':ds[-1],'months':None};digest=sha(enc({'data':data,'plan':plan}));save('input.json',enc({'data':data,'plan':plan}))
 account=runtime.execute(data,plan,digest);p.need(account['status']=='COMPLETE','Q0_ACCOUNT_BLOCKED');account['metrics']=runtime.metrics.risk(account);proof=runtime.prove(data,plan,account);proof['fractionLedger']=runtime.oracle.ledger(data,plan,account)
 import copy
 negative=[]
 for label,mutate in [('incorrect fee',lambda a:a['fills'][0].update(execution_price=a['fills'][0]['reference_price'])),('incorrect entry phase',lambda a:a['fills'][0].update(phase='CLOSE')),('incorrect NAV',lambda a:a['daily'][0].update(total_nav='5000.00000000'))]:
  bad=copy.deepcopy(account);mutate(bad)
  try:runtime.prove(data,plan,bad)
  except (ValueError,KeyError):negative.append(label)
  else:raise ValueError('INDEPENDENT_OBSERVER_ACCEPTED_TAMPER')
 bad=copy.deepcopy(data);bad['bars']['QQQ'][0]['open']='1'
 blocked=runtime.execute(bad,plan,digest);p.need(blocked['status']=='BLOCKED_INPUTS','RUNTIME_HASH_DRIFT_ACCEPTED');negative.append('runtime input digest drift')
 save('account.json',enc(account));save('proof.json',enc(proof));save('negative-controls.json',enc({'state':'PASSED','rejected':negative,'additionalEconomicProfiles':0}))
 replay=runtime.execute(data,plan,digest);replay['metrics']=runtime.metrics.risk(replay);p.need(enc(account)==enc(replay),'DETERMINISTIC_REPLAY')
 write('q0-summary.json',{'state':'Q0_CANDIDATE_PROVED_PENDING_FINAL_REVIEW','inputReceiptSHA256':ctx.rhash,'inputManifestSHA256':m['qualifiedCandidate']['manifestSHA256'],'accountSHA256':sha(enc(account)),'replayIdentical':True,'economicProfiles':1,'metrics':{k:v for k,v in account['metrics'].items() if k!='drawdown_episodes'},'maximumObservedUnderwaterCalendarDays':max(e['observed_underwater_calendar_days'] for e in account['metrics']['drawdown_episodes']),'fills':account['fills'],'proof':proof})
 print(json.dumps({'state':'Q0_CANDIDATE_PROVED_PENDING_FINAL_REVIEW','accountSHA256':sha(enc(account)),'sessions':len(account['daily']),'finalNAV':account['daily'][-1]['total_nav']}))
if __name__=='__main__':
 try:
  mode=sys.argv[1];p.need(mode in ('fixture','inspect','qualify','controls','q0','live'),'MODE');p.need(os.environ.get('FAMS_RESEARCH_SANDBOX')==('qqq-feedback-bounded-v1' if mode=='live' else 'offline-v1'),'SANDBOX')
  if mode!='live':
   p.need(not Path('/proc/net/route').read_text().splitlines()[1:],'OFFLINE');{'fixture':fixture,'qualify':qualify,'inspect':inspect_inputs,'controls':controls,'q0':q0}[mode]()
  else:raise SystemExit(live())
 except SystemExit:raise
 except BaseException as ex:write('failure.json',{'state':'FAILED','errorType':type(ex).__name__});print(json.dumps({'state':'FAILED','errorType':type(ex).__name__}),file=sys.stderr);raise SystemExit(2)
