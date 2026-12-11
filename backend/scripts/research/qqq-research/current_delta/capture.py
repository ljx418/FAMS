"""708 fixed proxy, pinned request, bounded streaming and explicit redirects."""
import sys,os,json,hashlib,time,ssl,re,traceback
from pathlib import Path
from urllib.parse import urlsplit,urljoin
from urllib.request import build_opener,HTTPSHandler,Request
from urllib.error import HTTPError
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
from physical_acquisition import Tunnel,NoRedirect,proxy_read
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from tls_transport import deadline
ROOT=Path('/work');DOC=Path('/repo/docs/audits/qqq-research')
def sha(b):return hashlib.sha256(b).hexdigest()
def need(v,msg):
 if not v:raise ValueError(msg)
def main():
 rid,mode=sys.argv[1:];need(mode in ('fixture','live') and os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-current-delta-v1','PROFILE')
 l=json.loads((DOC/'710_CURRENT_DELTA_NETWORK_LEDGER.json').read_text());req=l['requestManifest'][rid]
 need(l['stage']=='QQQ-CURRENT-DELTA-708' and l['owner']=='root' and l['state']=='C0_IMPLEMENTING' and not l['halted429'],'AUTHORITY')
 for p,h in l['sourceIdentities'].items():need(sha(Path('/repo',p).read_bytes())==h,'SOURCE_DRIFT')
 need(0<req['maxBytes']<=4194304 and req['slots'] in (1,2),'REQUEST_BUDGET')
 if req.get('kind')=='EODHD_TAIL':
  sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_delta')
  from eod_tail import run
  return run(l,req,mode)
 u=urlsplit(req['url']);need(u.scheme=='https' and u.hostname in ('huggingface.co','www.nasdaq.com') and not u.username and u.port is None and not u.fragment,'DESTINATION')
 if u.hostname=='huggingface.co':need(u.path.startswith(('/api/datasets/defeatbeta/yahoo-finance-data/','/datasets/defeatbeta/yahoo-finance-data/')),'HF_SCOPE')
 if mode=='live':
  need(l['fixturePassed'] and l['reservation']=={'id':rid,'jobId':os.environ['FAMS_QQQ_PUBLIC_JOB']},'RESERVATION')
  need(sum(a['id']==rid for a in l['attempts'])==1,'DUPLICATE_REQUEST')
  need(l['totals']['http']+req['slots']<=20 and l['totals']['bytes']+req['maxBytes']<=16777216 and l['totals']['seconds']<900,'GLOBAL_BUDGET')
 (ROOT/'consumed.json').open('x').write(json.dumps({'id':rid,'requestSHA256':sha(json.dumps(req,sort_keys=True).encode()),'mode':mode}))
 result={'id':rid,'state':'FAILED','httpRequests':0,'bytes':0,'httpStatus':None,'halted429':False,'proxyUsed':True,'credentialsUsed':False,'events':[],'startedUTC':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())};start=time.monotonic();out=bytearray();response=None
 try:
  if mode=='fixture':
   need(not Path('/proc/net/route').read_text().splitlines()[1:] and not Path('/repo/backend/prisma').exists(),'ISOLATION')
   try:Path('/repo/AGENTS.md').open('ab')
   except OSError:pass
   else:raise ValueError('SOURCE_WRITABLE')
   from configured_proxy_transport import fixture
   checks=fixture({'url':'https://huggingface.co/api/datasets/defeatbeta/yahoo-finance-data/revision/main','method':'GET'})
   result.update(state='FIXTURE_PASSED',fixtureChecks=checks,rawSHA256=sha(b''));return result
  proxy=proxy_read();os.close(0);url=req['url']
  for hop in range(req['slots']):
   u=urlsplit(url);need(hop==0 or (u.scheme=='https' and u.hostname.endswith('.hf.co') and u.username is None and u.port in (None,443) and not u.fragment),'DERIVED_CDN_SCOPE')
   event={'hop':hop,'host':u.hostname,'path':u.path,'urlSHA256':sha(url.encode()),'bytes':0};result['events'].append(event);result['httpRequests']+=1
   context=ssl.create_default_context();need(context.check_hostname and context.verify_mode==ssl.CERT_REQUIRED,'TLS')
   opener=build_opener(Tunnel(proxy,url),HTTPSHandler(context=context),NoRedirect())
   headers={'Accept-Encoding':'identity','User-Agent':'fams-qqq-current-delta/1'}
   if 'range' in req:headers['Range']=f"bytes={req['range'][0]}-{req['range'][1]}"
   with deadline(45):
    try:response=opener.open(Request(url,headers=headers),timeout=45)
    except HTTPError as e:response=e
    status=response.status;event['status']=status;result['httpStatus']=status
    if status==429:result['halted429']=True
    if status in (301,302,303,307,308):
     need(u.hostname=='huggingface.co' and hop==0 and req['slots']==2,'REDIRECT_DENIED')
     dest=urljoin(url,response.headers.get('Location',''));v=urlsplit(dest);need(v.scheme=='https' and v.hostname and v.hostname.endswith('.hf.co') and not v.username and v.port in (None,443) and not v.fragment,'REDIRECT_SCOPE')
     response.close();response=None;url=dest;continue
    need(response.headers.get('Content-Encoding','identity').lower() in ('identity',''),'ENCODING')
    if response.headers.get('Content-Length'):need(int(response.headers['Content-Length'])<=req['maxBytes'],'BODY_HEADER_LIMIT')
    with (ROOT/'response.raw').open('xb') as f:
     while True:
      b=response.read(65536)
      if not b:break
      need(len(out)+len(b)<=req['maxBytes'],'BODY_LIMIT');out.extend(b);f.write(b);event['bytes']+=len(b)
    if 'range' in req:
     need(status==206 and response.headers.get('Content-Range')==f"bytes {req['range'][0]}-{req['range'][1]}/{req['range'][2]}" and len(out)==req['range'][1]-req['range'][0]+1,'RANGE_IDENTITY')
    result.update(state='RAW_CAPTURED_UNQUALIFIED' if status in (200,206) else 'PROVIDER_NON200');break
   response.close();response=None
 except Exception as e:
  msg=str(e)
  if re.search(r'(?:Tunnel connection failed:|HTTP Error)\s*429\b',msg):result['halted429']=True
  result.update(errorType=type(e).__name__,errorCode='PROXY_OR_CAPTURE_REJECTED' if not isinstance(e,ValueError) else msg[:100])
 finally:
  if response:response.close()
  result.update(bytes=len(out),rawSHA256=sha(out),elapsedSeconds=round(time.monotonic()-start,4))
  if result['halted429']:result['state']='HALTED429_WAITING_HUMAN'
  line=json.dumps(result,ensure_ascii=False,indent=2);(ROOT/'result.json').write_text(line+'\n');(ROOT/'stdout.log').write_text(line+'\n');(ROOT/'stderr.log').write_text('');print(line,flush=True)
 return result
if __name__=='__main__':
 r=main();raise SystemExit(0 if r['state'] in ('FIXTURE_PASSED','RAW_CAPTURED_UNQUALIFIED') else 3)
