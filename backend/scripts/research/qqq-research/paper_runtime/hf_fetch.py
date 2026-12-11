"""720 fixed-proxy HF backup transport, activated only by exact finite policy."""
import sys,os,json,time,ssl,re,hashlib,http.client
from pathlib import Path
from urllib.parse import urlsplit,urljoin
from urllib.request import Request,build_opener,HTTPSHandler
from urllib.error import HTTPError
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
from physical_acquisition import Tunnel,NoRedirect,proxy_read
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from tls_transport import deadline
def scope(req):
 u=urlsplit(req['url']);assert req['method']=='GET' and u.scheme=='https' and u.hostname=='huggingface.co' and u.username is None and u.password is None and not u.fragment and u.port is None
 prefix='/datasets/defeatbeta/yahoo-finance-data/'
 if req['kind']=='hf_metadata':assert u.path=='/api/datasets/defeatbeta/yahoo-finance-data/revision/main' and not u.query
 elif req['kind']=='hf_spec':assert re.fullmatch(prefix+r'raw/[a-f0-9]{40}/spec.json',u.path) and not u.query
 else:
  name='stock_split_events' if req['kind']=='hf_split' else 'stock_prices';assert re.fullmatch(prefix+r'resolve/[a-f0-9]{40}/data/US/'+name+r'\.parquet',u.path) and u.query in ('','download=true')
 assert req['kind'] in ('hf_metadata','hf_spec','hf_footer','hf_range','hf_split') and 0<req['maxBytes']<=2097152 and req['maxHops'] in (1,2)
 if 'range' in req:assert len(req['range'])==3 and 0<=req['range'][0]<=req['range'][1]<req['range'][2] and req['range'][1]-req['range'][0]+1<=req['maxBytes']
def run(policy,req,mode):
 scope(req);root=Path('/work');rid=req['id']
 if mode=='live':
  assert policy['state']=='LIVE_AUTHORIZED' and policy['fixturePassed'] and policy['reservation']=={'id':rid,'jobId':os.environ['FAMS_QQQ_PUBLIC_JOB']}
  assert sum(a['id']==rid for a in policy['attempts'])==1 and policy['totals']['http']+req['maxHops']<=policy['maxHTTP'] and policy['totals']['bytes']+req['maxBytes']<=policy['maxBytes'] and policy['totals']['seconds']<policy['maxSeconds'] and req['end']<=policy['frozenLatestCompletedSession']
 (root/'consumed.json').open('x').write(json.dumps({'request':req,'mode':mode}))
 result={'id':rid,'request':req,'state':'FAILED','actualHTTP':0,'httpAttemptBudgetConsumed':0,'receivedBytes':0,'halted429':False,'rawSHA256':None,'secretLoaded':False,'proxyUsed':True,'events':[]};start=time.monotonic();raw=bytearray();response=None
 try:
  if mode=='fixture':
   assert not Path('/proc/net/route').read_text().splitlines()[1:]
   from configured_proxy_transport import fixture
   checks=fixture({'url':req['url'],'method':'GET'});result.update(state='FIXTURE_PASSED',realNetworkCalls=0,checks=checks);return result
  proxy=proxy_read();os.close(0);url=req['url']
  for hop in range(req['maxHops']):
   u=urlsplit(url);assert hop==0 or (u.scheme=='https' and u.hostname.endswith('.hf.co') and u.username is None and not u.fragment and u.port in (None,443))
   event={'hop':hop,'host':u.hostname,'path':u.path,'urlSHA256':hashlib.sha256(url.encode()).hexdigest()};result['events'].append(event);result['httpAttemptBudgetConsumed']+=1
   context=ssl.create_default_context();opener=build_opener(Tunnel(proxy,url),HTTPSHandler(context=context),NoRedirect());headers={'Accept-Encoding':'identity','User-Agent':'fams-qqq-paper-runtime/1'}
   if 'range' in req:headers['Range']=f"bytes={req['range'][0]}-{req['range'][1]}"
   with deadline(45):
    try:response=opener.open(Request(url,headers=headers),timeout=45)
    except HTTPError as e:response=e
    status=response.status;event['status']=status;result['actualHTTP']+=1;result['httpStatus']=status
    if status==429:result['halted429']=True
    if status in (301,302,303,307,308):
     assert hop==0 and req['maxHops']==2;dest=urljoin(url,response.headers.get('Location',''));v=urlsplit(dest);assert v.scheme=='https' and v.hostname and v.hostname.endswith('.hf.co') and not v.username and v.port in (None,443) and not v.fragment;response.close();response=None;url=dest;continue
    assert response.headers.get('Content-Encoding','identity').lower() in ('','identity')
    while True:
     left=req['maxBytes']-result['receivedBytes']
     if left<=0:
      declared=response.headers.get('Content-Length');assert (declared is not None and int(declared)==result['receivedBytes']) or ('range' in req and result['receivedBytes']==req['range'][1]-req['range'][0]+1),'BODY_CAP_WITHOUT_EOF_PROOF';break
     try:b=response.read(min(65536,left))
     except http.client.IncompleteRead as e:result['receivedBytes']+=len(e.partial);raise
     if not b:break
     result['receivedBytes']+=len(b);assert result['receivedBytes']<=req['maxBytes'];raw.extend(b)
    if 'range' in req:assert status==206 and response.headers.get('Content-Range')==f"bytes {req['range'][0]}-{req['range'][1]}/{req['range'][2]}" and len(raw)==req['range'][1]-req['range'][0]+1
    (root/'response.raw').write_bytes(raw);result['rawSHA256']=hashlib.sha256(raw).hexdigest();result['state']='RAW_CAPTURED_UNQUALIFIED' if status in (200,206) else 'FAILED_OR_PROVIDER_REJECTED';break
 except Exception as e:
  if re.search(r'Tunnel connection failed:\s*429\b',str(e)):result['halted429']=True
  result['errorCode']='HF_FIXED_PROXY_CAPTURE_REJECTED'
 finally:
  if response:response.close()
  if result['halted429']:result['state']='HALTED429_WAITING_HUMAN'
  result['elapsedSeconds']=round(time.monotonic()-start,4);b=json.dumps(result,indent=2)+'\n';(root/'result.json').write_text(b);(root/'stdout.log').write_text(b);(root/'stderr.log').write_text('');print(b)
 return result
