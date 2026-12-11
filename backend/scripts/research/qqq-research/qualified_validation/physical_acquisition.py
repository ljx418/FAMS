"""Bounded immutable HF ranges; offline Arrow reader with acquired-extent guard."""
import sys, os, io, json, hashlib, ssl, re, tarfile, zipfile, struct
from pathlib import Path
from urllib.parse import urlsplit, urljoin
from urllib.request import ProxyHandler, HTTPSHandler, HTTPRedirectHandler, Request, build_opener
from urllib.error import HTTPError
sys.path.insert(0, '/repo/backend/scripts/research/qqq-research')
from tls_transport import deadline

ROOT=Path('/work'); REV='8b68b07b094cdf156bb317b94d466bfe16eca98a'
PROXY_SHA='9a9d663c538e2d9e91f7d3e631e009cd1e346c52e3bfb901452a0e7be0c2ba0c'
FILES={
 'stock_prices':(475497108,298773,'eb196d888ca54384a452b1639dcaf053c5e2aaf464da5434a6959a3b3fb0c7e6','a23bca684acd0922020d8a9cdb84f5635b46db5f16b47b86d60fee1776cb0d25'),
 'stock_split_events':(69966,771,'d43350ac3a31c40227e681ebda44c8e6665292f31730fa7448948cff5b9a4657','b68e0f6f539cf0606ef87faf7baefcf6cea539432c3ff9b21f14842836dfc352'),
 'stock_dividend_events':(740679,1809,'ecaee537362516be1ca771055e7936ec76d2ad4304be194126589825e5e8fffb','74459774f2f6f65aa859ebe2a9d9151d68b1ca5a95790df98f0bf27e45a3336d')}
def sha(b):return hashlib.sha256(b).hexdigest()
def need(v,s):
 if not v:raise ValueError(s)
def write(name,v): (ROOT/name).write_text(json.dumps(v,indent=2,default=str)+'\n')
def hf_url(key):return f'https://huggingface.co/datasets/defeatbeta/yahoo-finance-data/resolve/{REV}/data/US/{key}.parquet'
def url_guard(url,kind,derived=False):
 u=urlsplit(url);need(u.scheme=='https' and u.port in (None,443) and not u.username and not u.password and not u.fragment,'URL_SCOPE')
 if kind=='data':need((derived and u.hostname.endswith('.hf.co')) or (not derived and url in [hf_url(k) for k in FILES]),'HF_TARGET')
 elif kind=='history':
  m=json.loads(Path('/repo/docs/audits/qqq-research/595_PHYSICAL_ACQUISITION_MANIFEST.json').read_text());need(url in m.get('historyURLs',[]),'HISTORY_EXACT_TARGET')
 elif kind=='metadata':need(url=='https://pypi.org/pypi/pyarrow/20.0.0/json','PYPI_TARGET')
 else:need(u.hostname=='files.pythonhosted.org' and u.path.startswith('/packages/') and not u.query,'WHEEL_TARGET')
 return u
class NoRedirect(HTTPRedirectHandler):
 def redirect_request(self,*args,**kw):return None
class Tunnel(ProxyHandler):
 def __init__(self,proxy,url):self.fixed=proxy;self.url=url;super().__init__({'https':proxy})
 def proxy_open(self,req,proxy,kind):
  need(proxy==self.fixed and req.full_url==self.url and req.type=='https' and req.get_method()=='GET','TUNNEL_SCOPE')
  host=urlsplit(self.url).hostname;req.set_proxy(urlsplit(proxy).netloc,'http');need(req._tunnel_host==host,'TUNNEL_TARGET');return None
def proxy_read():
 b=sys.stdin.buffer.readline(4097);need(len(b)<=4096,'PROXY_SIZE');s=b.decode('ascii').strip();u=urlsplit(s)
 need(u.scheme=='http' and u.hostname and u.port==10808 and not u.username and not u.password and u.path in ('','/') and not u.query and not u.fragment,'PROXY_SCOPE')
 need(sha((u.scheme+'://'+u.hostname+':'+str(u.port)).encode())==PROXY_SHA,'PROXY_ID');return s
def range_headers(status,h,start,end,size):
 need(status==206,'RANGE_STATUS');need(h.get('content-range')==f'bytes {start}-{end}/{size}','CONTENT_RANGE')
 need(h.get('content-encoding','identity').lower() in ('','identity'),'ENCODING')
 if h.get('content-length'):need(int(h['content-length'])==end-start+1,'CONTENT_LENGTH')
class Capture:
 def __init__(self,proxy,prior=None):
  self.proxy=proxy;self.events=[];self.prior=prior or {'dataRequests':0,'dependencyRequests':0,'dataBytes':0,'dependencyBytes':0,'halted429':False};need(not self.prior['halted429'],'HALTED429');self.halted=False
 def totals(self):
  d=dict(self.prior)
  for e in self.events:
   k='data' if e['kind'] in ('data','history') else 'dependency';d[k+'Requests']+=1;d[k+'Bytes']+=e.get('bytes',0)
  d['halted429']=self.halted or d['halted429'];return d
 def get(self,url,kind,limit,span=None,expected=None):
  need(not self.halted,'HALTED429');initial=url
  for hop in range(3):
   u=url_guard(url,kind,hop>0);counts=self.totals();k='data' if kind in ('data','history') else 'dependency'
   need(counts[k+'Requests']<(24 if k=='data' else 3) and counts[k+'Bytes']+limit<=64*1024*1024,'BUDGET')
   e={'n':len(self.events)+1,'kind':kind,'host':u.hostname,'path':u.path,'urlSHA256':sha(url.encode()),'hop':hop,'range':span,'bytes':0};self.events.append(e);write('http-journal.json',{'events':self.events,'totals':self.totals()})
   headers={'Accept-Encoding':'identity','User-Agent':'fams-qqq-physical/1'}
   if span:headers['Range']=f'bytes={span[0]}-{span[1]}'
   context=ssl.create_default_context();need(context.check_hostname and context.verify_mode==ssl.CERT_REQUIRED,'TLS')
   opener=build_opener(Tunnel(self.proxy,url),HTTPSHandler(context=context),NoRedirect());response=None
   try:
    with deadline(45):
     try:response=opener.open(Request(url,headers=headers),timeout=45)
     except HTTPError as ex:response=ex
     status=response.status;h={k.lower():v for k,v in response.headers.items()};e['status']=status
     if status==429:self.halted=True;raise ValueError('HTTP_429_HALT')
     if status in (301,302,303,307,308):
      need(kind=='data' and hop<2 and h.get('location'),'REDIRECT_SCOPE');dest=urljoin(url,h['location']);url_guard(dest,kind,True);e['locationSHA256']=sha(dest.encode());url=dest;continue
     if span:range_headers(status,h,*span)
     else:need(status==200,'HTTP_NON200');need(h.get('content-encoding','identity').lower() in ('','identity'),'ENCODING')
     if h.get('content-length'):need(int(h['content-length'])<=limit,'BODY_HEADER_LIMIT')
     out=bytearray()
     while True:
      b=response.read(min(65536,limit-len(out)+1))
      if not b:break
      e['bytes']+=len(b);need(len(out)+len(b)<=limit,'BODY_LIMIT');out.extend(b)
     if span:need(len(out)==span[1]-span[0]+1,'BODY_LENGTH')
     data=bytes(out);e['sha256']=sha(data);e['etag']=h.get('etag');e['contentRange']=h.get('content-range')
     if expected:need(sha(data)==expected,'BODY_SHA256')
     return data
   except Exception as ex:
    if re.search(r'Tunnel connection failed:\s*429\b',str(getattr(ex,'reason',ex))):self.halted=True
    e['error']=type(ex).__name__;raise RuntimeError('CAPTURE_'+type(ex).__name__+('_429_HALT' if self.halted else '')) from None
   finally:
    if response:response.close()
    write('http-journal.json',{'events':self.events,'totals':self.totals()})
  raise ValueError('REDIRECT_LIMIT')

class Extents(io.RawIOBase):
 def __init__(self,size,extents):self.size=size;self.extents=sorted(extents);self.pos=0;self.reads=[]
 def readable(self):return True
 def seekable(self):return True
 def tell(self):return self.pos
 def seek(self,offset,whence=0):
  p=offset if whence==0 else self.pos+offset if whence==1 else self.size+offset;need(0<=p<=self.size,'SEEK');self.pos=p;return p
 def read(self,n=-1):
  n=self.size-self.pos if n<0 else min(n,self.size-self.pos);start=self.pos;end=start+n;out=bytearray();p=start
  for a,b in self.extents:
   if a<=p<a+len(b):take=min(end-p,a+len(b)-p);out.extend(b[p-a:p-a+take]);p+=take
   if p==end:break
  need(p==end,'UNACQUIRED_EXTENT');self.pos=end;self.reads.append([start,end]);return bytes(out)
 def readinto(self,b):v=self.read(len(b));b[:len(v)]=v;return len(v)
def economic_group_allowed(lo,hi):return lo is not None and hi is not None and str(lo)>='1999-03-10' and str(hi)<='2025-12-31'
def unpack_input():
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as tar:
  total=0
  for item in tar:
   need(item.isfile() and re.fullmatch(r'[A-Za-z0-9_.-]+',item.name),'INPUT_NAME');total+=item.size;need(total<=140*1024*1024,'INPUT_SIZE');dest=ROOT/item.name;need(not dest.exists(),'INPUT_DUPLICATE');dest.write_bytes(tar.extractfile(item).read())
def arrow_load():
 p=json.loads((ROOT/'wheel-pin.json').read_text());b=(ROOT/'reader.whl').read_bytes();need(sha(b)==p['sha256'] and len(b)==p['size'],'WHEEL_HASH');dest=ROOT/'reader';dest.mkdir()
 with zipfile.ZipFile(io.BytesIO(b)) as z:
  for name in z.namelist():need(not name.startswith('/') and '..' not in Path(name).parts,'WHEEL_PATH')
  z.extractall(dest)
 sys.path.insert(0,str(dest));import pyarrow as pa;import pyarrow.parquet as pq
 need(pa.__version__=='20.0.0','READER_VERSION');return pa,pq
def bootstrap_capture(proxy,manifest):return Capture(proxy,manifest['cumulativeTotals'])
def price_footer(b):
 size,foot,_,fh=FILES['stock_prices'];need(len(b)==foot+8 and b[-4:]==b'PAR1' and struct.unpack('<I',b[-8:-4])[0]==foot and sha(b[:-8])==fh,'FOOTER_ID');return b
def bootstrap():
 m=json.loads(Path('/repo/docs/audits/qqq-research/595_PHYSICAL_ACQUISITION_MANIFEST.json').read_text());c=bootstrap_capture(proxy_read(),m);write('result.json',{'state':'RUNNING'})
 try:
  meta=c.get('https://pypi.org/pypi/pyarrow/20.0.0/json','metadata',2*1024*1024);(ROOT/'pypi.raw').write_bytes(meta);m=json.loads(meta)
  matches=[v for v in m['urls'] if 'cp312-cp312-manylinux_2_28_x86_64.whl' in v['filename']];need(len(matches)==1,'ONE_WHEEL');v=matches[0];pin={'url':v['url'],'size':v['size'],'sha256':v['digests']['sha256'],'filename':v['filename']};write('wheel-pin.json',pin)
  (ROOT/'reader.whl').write_bytes(c.get(pin['url'],'wheel',pin['size'],expected=pin['sha256']))
  size,foot,_,fh=FILES['stock_prices'];start=size-foot-8;b=c.get(hf_url('stock_prices'),'data',foot+8,(start,size-1,size));(ROOT/'stock_prices.footer').write_bytes(b);need(b[-4:]==b'PAR1' and struct.unpack('<I',b[-8:-4])[0]==foot,'FOOTER_LAYOUT');need(sha(b[:-8])==fh,'FOOTER_HASH');(ROOT/'stock_prices.footer').write_bytes(b)
  write('result.json',{'state':'BOOTSTRAP_CAPTURED','revision':REV,'footerSHA256':sha(b[:-8]),'totals':c.totals(),'economicRows':0})
 except Exception as ex:write('result.json',{'state':'BLOCKED_EXTERNAL','error':str(ex),'totals':c.totals(),'economicRows':0});raise
def metadata():
 unpack_input();b=price_footer((ROOT/'stock_prices.footer').read_bytes());pa,pq=arrow_load();size=FILES['stock_prices'][0];guard=Extents(size,[(size-len(b),b)])
 pf=pq.ParquetFile(guard,pre_buffer=False,buffer_size=0);md=pf.metadata;groups=[];candidates=[]
 for i in range(md.num_row_groups):
  group=md.row_group(i);cols={}
  for j in range(group.num_columns):
   col=group.column(j);st=col.statistics if col.path_in_schema in ('symbol','date','report_date') else None;cols[col.path_in_schema]={'min':str(st.min) if st and st.has_min_max else None,'max':str(st.max) if st and st.has_min_max else None,'offset':min(v for v in [col.dictionary_page_offset,col.data_page_offset] if v is not None and v>=0),'bytes':col.total_compressed_size}
  symbol=cols.get('symbol',{});matches=[s for s in ['QQQ','SPY'] if symbol.get('min') is None or symbol['min']<=s<=symbol['max']];date=cols.get('date',cols.get('report_date',{}));entry={'i':i,'rows':group.num_rows,'symbols':matches,'columns':cols,'economicAllowed':economic_group_allowed(date.get('min'),date.get('max'))}
  if matches:candidates.append(entry)
  # Only symbol/date metadata is exported, never unrelated price min/max.
  groups.append({'i':i,'rows':group.num_rows,'symbolMin':symbol.get('min'),'symbolMax':symbol.get('max'),'targets':matches})
 plan={'revision':REV,'totalRows':md.num_rows,'numRowGroups':md.num_row_groups,'schema':str(pf.schema_arrow),'candidateGroups':candidates,'groups':groups,'footerReads':guard.reads,'state':'METADATA_PARSED','economicRows':0}
 # Strip non-identifier/date stats even in candidate entries.
 for e in candidates:
  for name,col in e['columns'].items():
   if name not in ('symbol','date','report_date'):col.pop('min');col.pop('max')
 write('layout.json',plan);print(json.dumps({'state':plan['state'],'numRowGroups':md.num_row_groups,'candidateGroups':len(candidates),'schema':str(pf.schema_arrow)}))
def ranges():
 m=json.loads(Path('/repo/docs/audits/qqq-research/595_PHYSICAL_ACQUISITION_MANIFEST.json').read_text());c=Capture(proxy_read(),m['cumulativeTotals']);entries=[]
 try:
  for r in m['rangePlan']:
   need(r['file'] in FILES and re.fullmatch(r'[A-Za-z0-9_.-]+',r['name']),'PLAN_SCOPE');size=FILES[r['file']][0];a,z=r['start'],r['end'];need(0<=a<=z<size and z-a+1<=8*1024*1024,'PLAN_RANGE')
   b=c.get(hf_url(r['file']),'data',z-a+1,(a,z,size));(ROOT/r['name']).write_bytes(b);entries.append(dict(r,sha256=sha(b)))
  write('ranges.json',{'state':'RANGES_CAPTURED','ranges':entries,'totals':c.totals(),'economicRows':0});print(json.dumps({'state':'RANGES_CAPTURED','ranges':len(entries),'totals':c.totals()}))
 except Exception as ex:write('ranges.json',{'state':'BLOCKED_EXTERNAL','ranges':entries,'totals':c.totals(),'error':str(ex),'economicRows':0});raise
def history():
 m=json.loads(Path('/repo/docs/audits/qqq-research/595_PHYSICAL_ACQUISITION_MANIFEST.json').read_text());c=Capture(proxy_read(),m['cumulativeTotals'])
 try:
  url=m['historyURLs'][m['historyIndex']];b=c.get(url,'history',2*1024*1024);(ROOT/'history.raw').write_bytes(b);write('result.json',{'state':'HISTORY_CAPTURED','url':url,'bytes':len(b),'sha256':sha(b),'totals':c.totals(),'economicRows':0})
 except Exception as ex:write('result.json',{'state':'BLOCKED_EXTERNAL','error':str(ex),'totals':c.totals(),'economicRows':0});raise
def identifiers():
 unpack_input();footer=price_footer((ROOT/'stock_prices.footer').read_bytes());pa,pq=arrow_load();layout=json.loads((ROOT/'layout.json').read_text());receipt=json.loads((ROOT/'ranges.json').read_text());size=FILES['stock_prices'][0];extents=[(size-len(footer),footer)]
 for r in receipt['ranges']:
  need(r['file']=='stock_prices','IDENTIFIER_FILE');b=(ROOT/r['name']).read_bytes();need(sha(b)==r['sha256'] and len(b)==r['end']-r['start']+1,'RANGE_HASH');extents.append((r['start'],b))
 guard=Extents(size,extents);pf=pq.ParquetFile(guard,pre_buffer=False,buffer_size=0);out=[];counts={s:{'rows':0,'first':None,'last':None,'validationRows':0} for s in ('QQQ','SPY')}
 for group in layout['candidateGroups']:
  # Only identifier/date columns: mixed 2026 economic blocks remain inaccessible.
  table=pf.read_row_group(group['i'],columns=['symbol','report_date'],use_threads=False)
  for row in table.to_pylist():
   s=row['symbol'];d=row['report_date']
   if s not in counts or not '1999-03-10'<=d<='2025-12-31':continue
   counts[s]['rows']+=1;counts[s]['validationRows']+=int(d>='2016-01-01');counts[s]['first']=min(counts[s]['first'] or d,d);counts[s]['last']=max(counts[s]['last'] or d,d);out.append({'symbol':s,'date':d,'rowGroup':group['i']})
 keys=[(r['symbol'],r['date']) for r in out];need(len(keys)==len(set(keys)),'DUPLICATE_IDENTIFIER')
 write('target-identifiers.json',out);write('coverage.json',{'state':'IDENTIFIERS_VERIFIED','counts':counts,'economicRows':0,'readRanges':guard.reads,'mixedGroupsSkippedForEconomics':[g['i'] for g in layout['candidateGroups'] if not g['economicAllowed']]});print(json.dumps({'state':'IDENTIFIERS_VERIFIED','counts':counts,'economicRows':0}))
def fixture():
 checks=[]
 range_headers(206,{'content-range':'bytes 10-13/100','content-length':'4'},10,13,100);checks.append('range positive')
 for fn in [lambda:range_headers(200,{},0,3,100),lambda:range_headers(206,{'content-range':'bytes 0-4/100'},0,3,100),lambda:range_headers(206,{'content-range':'bytes 0-3/100','content-length':'5'},0,3,100),lambda:url_guard('https://127.0.0.1/x','data',True),lambda:Extents(10,[(0,b'ab')]).read(3),lambda:need(economic_group_allowed('2025-01-01','2026-01-01'),'MIXED_GROUP'),lambda:need(sha(b'bad')=='0'*64,'WHEEL_HASH')]:
  try:fn()
  except ValueError:checks.append('negative rejected')
  else:raise ValueError('NEGATIVE_ACCEPTED')
 g=Extents(4,[(0,b'ab'),(2,b'cd')]);need(g.read(4)==b'abcd','EXTENT_JOIN');need(economic_group_allowed('2016-01-01','2025-12-31'),'DATE_POSITIVE');checks+=['extent positive','date positive']
 class Response:
  status=429;headers={}
  def close(self):pass
 class Opener:
  def open(self,*a,**kw):return Response()
 original=globals()['build_opener'];globals()['build_opener']=lambda *a:Opener()
 try:
  c=Capture('http://127.0.0.1:10808')
  try:c.get(hf_url('stock_prices'),'data',4,(0,3,FILES['stock_prices'][0]))
  except RuntimeError:need(c.halted and len(c.events)==1,'429_NOT_HALTED')
  else:raise ValueError('429_ACCEPTED')
  try:c.get(hf_url('stock_prices'),'data',4,(0,3,FILES['stock_prices'][0]))
  except ValueError:need(len(c.events)==1,'429_REDISPATCH')
  else:raise ValueError('429_CONTINUED')
  checks.append('429 halts before next dispatch')
 finally:globals()['build_opener']=original
 prior={'dataRequests':13,'dependencyRequests':2,'dataBytes':1570704,'dependencyBytes':42350914,'halted429':False};c=bootstrap_capture('unused',{'cumulativeTotals':prior});need(c.totals()==prior,'BOOTSTRAP_PRIOR');checks.append('bootstrap cumulative positive')
 try:bootstrap_capture('unused',{'cumulativeTotals':dict(prior,halted429=True)})
 except ValueError:checks.append('bootstrap prior429 rejected')
 else:raise ValueError('BOOTSTRAP_429_RESET')
 try:price_footer(b'bad')
 except ValueError as ex:need(str(ex)=='FOOTER_ID','WRONG_FOOTER_GUARD');checks.append('footer rejected before parser')
 else:raise ValueError('BAD_FOOTER_ACCEPTED')
 write('fixture.json',{'state':'PASSED','controls':checks});print(json.dumps({'state':'PASSED','controls':len(checks)}))
if __name__=='__main__':
 need(os.environ.get('FAMS_RESEARCH_SANDBOX') in ('offline-v1','qqq-feedback-bounded-v1'),'SANDBOX')
 mode=sys.argv[1];need(mode in ('bootstrap','ranges','history','metadata','identifiers','fixture'),'MODE')
 if mode not in ('bootstrap','ranges','history'):need(not Path('/proc/net/route').read_text().splitlines()[1:],'OFFLINE_NETWORK')
 {'bootstrap':bootstrap,'ranges':ranges,'history':history,'metadata':metadata,'identifiers':identifiers,'fixture':fixture}[mode]()
