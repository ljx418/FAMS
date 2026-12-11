"""Owner-authorized session, one guarded zero-cost UI export, isolated Playwright."""
import argparse,base64,hashlib,io,json,math,os,re,stat,sys,time,zipfile
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
SPEC={'tickers':['QQQ','SPY'],'freq':'day','from':'2016-01-01','to':'2025-12-31','adj':'none','sess':'ext','tz':'et'}
URL='https://marilux.dev/en/data?t=QQQ%2CSPY&f=day&from=2016-01-01&to=2025-12-31&adj=none&sess=ext&tz=et'
class Rejected(ValueError):pass
def check(ok,code):
    if not ok:raise Rejected(code)
def sha(b):return hashlib.sha256(b).hexdigest()
def write(name,obj):
    with Path('/work',name).open('x') as f:json.dump(obj,f,sort_keys=True);f.write('\n')
def cookies_from_fd(binding):
    raw=bytearray()
    try:
        s=os.fstat(0);check({'device':s.st_dev,'inode':s.st_ino,'mode':stat.S_IMODE(s.st_mode),'nlink':s.st_nlink}==binding['identity'],'COOKIE_FD_IDENTITY')
        while True:
            b=os.read(0,8192)
            if not b:break
            raw.extend(b);check(len(raw)<=65536,'COOKIE_LIMIT')
        check(sha(raw)==binding['sha256'],'COOKIE_HASH');x=json.loads(raw)
        rows=x if isinstance(x,list) else x.get('cookies',[]);check(0<len(rows)<=32,'COOKIE_SCHEMA');out=[]
        for r in rows:
            check(r.get('domain') in ('marilux.dev','.marilux.dev'),'COOKIE_DOMAIN')
            check(isinstance(r.get('name'),str) and isinstance(r.get('value'),str) and bool(r['name']),'COOKIE_FIELDS')
            c={k:r[k] for k in ('name','value','domain')};c['path']=r.get('path','/');check(isinstance(c['path'],str) and c['path'].startswith('/'),'COOKIE_PATH')
            for k in ('httpOnly','secure'):
                if k in r:check(type(r[k]) is bool,'COOKIE_BOOL');c[k]=r[k]
            same=str(r.get('sameSite') or '').lower()
            if same in ('strict','lax'):c['sameSite']=same.capitalize()
            elif same in ('none','no_restriction'):check(c.get('secure') is True,'COOKIE_SAMESITE');c['sameSite']='None'
            else:check(same in ('','unspecified'),'COOKIE_SAMESITE')
            exp=r.get('expires',r.get('expirationDate'))
            if not r.get('session') and exp is not None:
                check(type(exp) in (float,int) and math.isfinite(exp),'COOKIE_EXPIRY')
                if exp>0:c['expires']=float(exp)
            out.append(c)
        return out
    finally:
        os.close(0)
        for i in range(len(raw)):raw[i]=0

def safe_quote(q):
    check(isinstance(q,dict) and q.get('free') is True and q.get('packable') is True,'NOT_FREE')
    check(q.get('payCents')==0 and type(q.get('payCents')) is int and q.get('units')==1 and type(q.get('units')) is int,'NOT_ZERO_PRICE')
    check(type(q.get('freeLeft')) is int and (q['freeLeft']>=1 or bool(q.get('reuseJobId'))),'PAID_PACK_OR_NO_FREE_QUOTA')
    check((type(q.get('packLeft')) is int and q['packLeft']==0) or bool(q.get('reuseJobId')),'PAID_PACK_BALANCE_NOT_ALLOWED')
    rows=q.get('perTicker');check(isinstance(rows,list) and len(rows)==2,'QUOTE_RANGE')
    check({r.get('ticker') for r in rows}==set(SPEC['tickers']),'QUOTE_SYMBOLS')
    for r in rows:check(r.get('from')==SPEC['from'] and r.get('to')==SPEC['to'] and not r.get('oldHistory') and not r.get('noData'),'QUOTE_RANGE')
    return {k:q.get(k) for k in ('free','packable','payCents','units','freeLeft','packLeft','reuseJobId','rows','zipBytes')}

class Policy:
    def __init__(self):self.counts={};self.quote=None;self.quote_at=0;self.allow_generation=False;self.job=None;self.done=False;self.fatal=None;self.events=[]
    def take(self,k,maximum):
        self.counts[k]=self.counts.get(k,0)+1;check(self.counts[k]<=maximum,'REQUEST_BUDGET_'+k)
    def permit(self,method,url,body=None):
        u=urlsplit(url);check(u.scheme=='https' and u.netloc=='marilux.dev' and not u.fragment,'EGRESS_DOMAIN')
        p=u.path
        if method=='GET' and p=='/en/data':
            check(parse_qs(u.query)=={'t':['QQQ,SPY'],'f':['day'],'from':['2016-01-01'],'to':['2025-12-31'],'adj':['none'],'sess':['ext'],'tz':['et']},'PAGE_SPEC');self.take('page',1);return 'page'
        check(not u.query,'EGRESS_QUERY')
        if method=='GET' and (p.startswith('/assets/') or p.startswith('/fonts/') or p.startswith('/cdn-cgi/scripts/') or p in ('/favicon.ico','/icon.svg','/apple-touch-icon.png','/site.webmanifest')):
            self.take('static',120);return 'static'
        if method=='GET' and p=='/api/session':self.take('session',2);return 'session'
        if method=='POST' and p=='/api/datasets/quote':check(body==SPEC,'QUOTE_SPEC');self.take('quote',2);return 'quote'
        if method=='POST' and p=='/account/datasets':
            check(self.allow_generation and self.quote is not None,'GENERATION_NOT_ARMED');safe_quote(self.quote);check(time.monotonic()-self.quote_at<15,'STALE_ZERO_QUOTE');check(body==SPEC,'GENERATION_SPEC');self.take('generation',1);self.allow_generation=False;return 'generation'
        if self.job and method=='GET' and p=='/account/datasets/'+self.job:self.take('poll',120);return 'poll'
        if self.job and method=='GET' and p=='/account/datasets/'+self.job+'/download':check(self.done,'JOB_NOT_DONE');self.take('download',1);return 'download'
        raise Rejected('EGRESS_NOT_ALLOWED')
    def job_response(self,d):
        job=str(d.get('jobId',''));check(re.fullmatch('[A-Za-z0-9_-]{1,100}',job) is not None,'JOB_ID');check(self.job in (None,job),'JOB_CHANGED');check(not self.quote.get('reuseJobId') or str(self.quote['reuseJobId'])==job,'REUSE_JOB_CHANGED');self.job=job

def accept_response(pol,kind,status,data=None):
    check(status not in (401,403,429),'HTTP_'+str(status))
    check(not 300<=status<400,'REDIRECT_BLOCKED')
    check(200<=status<300,'HTTP_'+str(status))
    if kind=='quote':safe_quote(data);pol.quote=data;pol.quote_at=time.monotonic()
    if kind=='generation':pol.job_response(data)
    if kind=='poll':
        job=data.get('job',{});check(str(job.get('id'))==pol.job,'POLL_JOB_MISMATCH')
        check(job.get('packDownloads',0) in (0,None),'UNEXPECTED_PAID_PACK_USED')
        check(job.get('status') in ('queued','running','done'),'REMOTE_JOB_FAILED')
        pol.done=job['status']=='done'

def verify_runtime(runtime):
    prefix='/home/administrator/.local/lib/python3.12/site-packages/'
    mapping={prefix+n:Path('/runtime/packages')/n for n in ('playwright','pyee','greenlet','typing_extensions.py')}
    mapping['/home/administrator/.cache/ms-playwright/chromium_headless_shell-1228']=Path('/runtime/browsers/chromium_headless_shell-1228')
    check(set(runtime)==set(mapping),'RUNTIME_SET')
    for name,path in mapping.items():
        check(path.exists() and not path.is_symlink(),'RUNTIME_PATH')
        paths=sorted(p for p in path.rglob('*') if p.is_file() and '__pycache__' not in p.parts) if path.is_dir() else [path]
        h=hashlib.sha256()
        for p in paths:
            check(not p.is_symlink(),'RUNTIME_SYMLINK')
            h.update(str(p.relative_to(path) if path.is_dir() else p.name).encode()+b'\0');h.update(bytes.fromhex(sha(p.read_bytes())))
        check(runtime[name]=={'sha256':h.hexdigest(),'files':len(paths)},'RUNTIME_DRIFT')

def verify(mode):
    r=json.loads(Path('/work/receipt.json').read_bytes());g=json.loads(Path('/work/gate.json').read_bytes())
    check(r['mode']==mode and os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-marilux-browser-'+mode+'-v1','SANDBOX')
    check(g=={'approved':mode=='live','receiptSHA256':sha(Path('/work/receipt.json').read_bytes())},'GATE')
    check(set(r['sources'])=={'scripts/qqq-feedback-marilux-sandbox.sh','backend/scripts/research/qqq-research/feedback_revision/marilux_download.py'},'SOURCE_SET')
    verify_runtime(r['runtime'])
    for rel,h in r['sources'].items():check(sha(Path('/repo',rel).read_bytes())==h,'SOURCE_DRIFT')
    check(sha(Path('/repo/docs/audits/qqq-research/548_FEEDBACK_AND_VALIDATION_QA_FROZEN_CONTRACT.md').read_bytes())==r['contractSHA256'],'CONTRACT_DRIFT')
    l=json.loads(Path('/repo/docs/audits/qqq-research/551_MARILUX_VALIDATION_REQUEST_MANIFEST.json').read_bytes());check(sha(Path('/repo/docs/audits/qqq-research/551_MARILUX_VALIDATION_REQUEST_MANIFEST.json').read_bytes())==r['ledgerSHA256'],'LEDGER_DRIFT')
    st=Path('/work').stat();check(r['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino},'NATIVE_IDENTITY')
    check(l['owner']=='root' and l['spec']==SPEC and not l['halted429'] and l['USD']==0 and l['maxGeneration']==1 and l['maxDownload']==1 and l['requestBudget']['quote']==2,'AUTHORITY')
    if mode=='live':
        ready=json.loads(Path('/repo/docs/audits/qqq-research/552_MARILUX_VALIDATION_ENGINEERING_ACCEPTANCE.json').read_bytes())
        check(ready['verdict']=='ACCEPTED' and ready['sources']==r['sources'] and ready['runtime']==r['runtime'] and ready['contractSHA256']==r['contractSHA256'],'READINESS')
        check(l['reserved']==r['jobId'] and not l['attempts'],'LIVE_REPLAY')
    return r

def fixture_controls(q,runtime):
    passed=[]
    def rejects(name,fn):
        try:fn()
        except Rejected:passed.append(name);return
        raise Rejected('CONTROL_FAILED_'+name)
    damaged=json.loads(json.dumps(runtime));damaged[next(iter(damaged))]['sha256']='0'*64
    rejects('runtime_drift',lambda:verify_runtime(damaged))
    rejects('runtime_set',lambda:verify_runtime({}))
    safe_quote(q);passed.append('zero_price_positive')
    for key,value in [('payCents',1),('packLeft',1),('freeLeft',0),('units',True)]:
        rejects('quote_'+key,lambda k=key,v=value:safe_quote(dict(q,**{k:v})))
    rejects('cross_host',lambda:Policy().permit('GET','https://example.org/en/data'))
    rejects('body_changed',lambda:Policy().permit('POST','https://marilux.dev/api/datasets/quote',dict(SPEC,to='2025-01-01')))
    pol=Policy();pol.quote=q;pol.quote_at=time.monotonic();pol.allow_generation=True
    pol.permit('POST','https://marilux.dev/account/datasets',SPEC);passed.append('single_generation_positive')
    pol.allow_generation=True
    rejects('double_generation',lambda:pol.permit('POST','https://marilux.dev/account/datasets',SPEC))
    pol=Policy();pol.job='first';pol.done=True
    rejects('other_job',lambda:pol.permit('GET','https://marilux.dev/account/datasets/second/download'))
    pol.permit('GET','https://marilux.dev/account/datasets/first/download')
    rejects('double_download',lambda:pol.permit('GET','https://marilux.dev/account/datasets/first/download'))
    for kind in ('page','static','session','quote','generation','poll','download'):
        rejects('redirect_'+kind,lambda k=kind:accept_response(Policy(),k,302))
    for status in (401,403,429):rejects('http_'+str(status),lambda v=status:accept_response(Policy(),'static',v))
    pol=Policy();pol.job='expected'
    rejects('unfinished_download',lambda:pol.permit('GET','https://marilux.dev/account/datasets/expected/download'))
    rejects('poll_changed',lambda:accept_response(pol,'poll',200,{'job':{'id':'other','status':'done'}}))
    rejects('paid_pack_poll',lambda:accept_response(pol,'poll',200,{'job':{'id':'expected','status':'done','packDownloads':1}}))
    accept_response(pol,'poll',200,{'job':{'id':'expected','status':'done','packDownloads':0}});check(pol.done,'POLL_DONE_CONTROL');passed.append('poll_done_positive')
    cookie=Path('/tmp/negative-cookie.json');raw=json.dumps([{'name':'synthetic','value':'not-secret','domain':'other.example'}]).encode();cookie.write_bytes(raw)
    fd=os.open(cookie,os.O_RDONLY);os.dup2(fd,0)
    if fd!=0:os.close(fd)
    st=os.fstat(0);binding={'sha256':sha(raw),'identity':{'device':st.st_dev,'inode':st.st_ino,'mode':stat.S_IMODE(st.st_mode),'nlink':st.st_nlink}}
    rejects('cookie_domain',lambda:cookies_from_fd(binding));cookie.unlink()
    try:os.fstat(0)
    except OSError:passed.append('credential_fd_closed')
    else:raise Rejected('FD_STILL_OPEN')
    for target in ('/repo/backend/scripts/research/qqq-research/feedback_revision/marilux_download.py','/work/snapshot/scripts/qqq-feedback-marilux-sandbox.sh','/work/receipt.json'):
        try:
            with open(target,'ab'):pass
        except OSError:passed.append('readonly_'+target)
        else:raise Rejected('SOURCE_WRITABLE')
    check(not Path('/mnt').exists() and not Path('/home/administrator').exists() and not Path('/repo/backend/prisma').exists(),'HOST_VISIBLE');passed.append('host_and_business_hidden')
    check('CapEff:\t0000000000000000' in Path('/proc/self/status').read_text() and 'NoNewPrivs:\t1' in Path('/proc/self/status').read_text(),'PRIVILEGES');passed.append('caps_dropped_no_new_privs')
    return passed

def run(mode):
    r=verify(mode);cookies=cookies_from_fd(r['cookieBinding']);sys.path.insert(0,'/runtime/packages')
    from playwright.sync_api import sync_playwright
    pol=Policy();result={'mode':mode,'actualExportObtained':False,'QQQ1Accepted':False,'cookieValuesPersisted':False,'halted429':False};ctx=browser=None
    Path('/work/downloads').mkdir();Path('/work/browser-downloads').mkdir()
    fakezip=io.BytesIO()
    if mode=='fixture':
        with zipfile.ZipFile(fakezip,'w',zipfile.ZIP_DEFLATED) as z:
            for symbol in SPEC['tickers']:z.writestr(symbol+'_day_none.csv','time,open,high,low,close,volume\n2016-01-04,1,2,1,2,10\n')
    def fatal(code):
        if pol.fatal is None:pol.fatal=code;print(json.dumps({'fatal':code}),flush=True)
    fixture_quote={'free':True,'packable':True,'payCents':0,'units':1,'freeLeft':3,'packLeft':0,'reuseJobId':None,'rows':1,'zipBytes':len(fakezip.getvalue()),'perTicker':[{'ticker':s,'from':SPEC['from'],'to':SPEC['to'],'oldHistory':False} for s in SPEC['tickers']]}
    if mode=='fixture':result['controls']=fixture_controls(fixture_quote,r['runtime'])
    with sync_playwright() as p:
        try:
            browser=p.chromium.launch(headless=True,downloads_path='/work/browser-downloads',args=['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-extensions'])
            ctx=browser.new_context(accept_downloads=True,service_workers='block',viewport={'width':1440,'height':1000})
            ctx.add_cookies(cookies);cookies.clear();ctx.route_web_socket('**/*',lambda ws:ws.close())
            fixture_html='''<header class="site-header" data-auth="in"></header><div id="dlForm"><input id="dlFrom" value="2016-01-01"><input id="dlTo" value="2025-12-31"><div id="dlFreq"><button class="on" data-v="day">Daily</button></div><div id="dlAdj"><button class="on" data-v="none">Unadjusted</button></div><div id="dlTz"><button class="on" data-v="et">ET</button></div><div id="dlSess"><button class="on" data-v="ext">Hidden default</button></div><div id="dlTickers"><span class="tk">QQQ<button>x</button></span><span class="tk">SPY<button>x</button></span></div></div><div id="dlEst">Free 0<button id="dlGo" data-act="free" disabled>Download free</button></div><script>const S='''+json.dumps(SPEC)+''';fetch('/api/datasets/quote',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(S)}).then(r=>r.json()).then(()=>document.querySelector('#dlGo').disabled=false);document.querySelector('#dlGo').onclick=async()=>{let r=await fetch('/account/datasets',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(S)}).then(r=>r.json());await fetch('/account/datasets/'+r.jobId).then(r=>r.json());location.href='/account/datasets/'+r.jobId+'/download'}</script>'''
            def route_handler(route):
                req=route.request;u=urlsplit(req.url)
                if pol.fatal:route.abort();return
                try:
                    if u.netloc!='marilux.dev' or u.path in ('/api/datasets/preview','/api/client-error','/api/first-touch','/a/s.js'):
                        route.abort();return
                    body=req.post_data_json if req.method=='POST' else None;kind=pol.permit(req.method,req.url,body)
                    pol.events.append({'kind':kind,'method':req.method,'path':u.path});print(json.dumps({'requestKind':kind,'path':u.path}),flush=True)
                    if mode=='fixture':
                        if kind=='page':route.fulfill(status=200,content_type='text/html',body=fixture_html)
                        elif kind=='quote':route.fulfill(status=200,json=fixture_quote)
                        elif kind=='generation':
                            data={'jobId':'fixture_job','reused':False};pol.job_response(data);route.fulfill(status=200,json=data)
                        elif kind=='poll':
                            data={'job':{'id':'fixture_job','status':'done','rows':1,'bytes':len(fakezip.getvalue())}};accept_response(pol,kind,200,data);route.fulfill(status=200,json=data)
                        elif kind=='download':route.fulfill(status=200,headers={'content-type':'application/zip','content-disposition':'attachment; filename="synthetic.zip"'},body=fakezip.getvalue())
                        else:route.fulfill(status=200,body='{}')
                    else:
                        response=route.fetch(max_redirects=0,max_retries=0,timeout=45000)
                        data=response.json() if kind in ('quote','generation','poll') and 200<=response.status<300 else None
                        accept_response(pol,kind,response.status,data)
                        route.fulfill(response=response)
                except Exception as e:
                    fatal(str(e) if isinstance(e,Rejected) else 'ROUTE_FAILED');route.abort()
            ctx.route('**/*',route_handler);page=ctx.new_page()
            def response_handler(resp):
                try:
                    path=urlsplit(resp.url).path
                    if resp.status in (401,403,429):fatal('HTTP_'+str(resp.status));return
                    if path=='/api/datasets/quote' and resp.status==200:
                        q=resp.json();safe_quote(q);pol.quote=q;pol.quote_at=time.monotonic();result['quote']=safe_quote(q)
                    elif path=='/account/datasets' and resp.request.method=='POST' and 200<=resp.status<300:pol.job_response(resp.json())
                    elif pol.job and path=='/account/datasets/'+pol.job and resp.status==200:
                        job=resp.json().get('job',{});check(str(job.get('id'))==pol.job,'POLL_JOB_MISMATCH')
                        result['jobState']={k:job.get(k) for k in ('status','rows','bytes','doneUnits','totalUnits','packDownloads')};check(job.get('packDownloads',0) in (0,None),'UNEXPECTED_PAID_PACK_USED')
                        if job.get('status')=='failed':fatal('REMOTE_JOB_FAILED')
                except Exception as e:fatal(str(e) if isinstance(e,Rejected) else 'RESPONSE_FAILED')
            page.on('response',response_handler)
            page.goto(URL,wait_until='domcontentloaded',timeout=45000)
            deadline=time.monotonic()+45
            while time.monotonic()<deadline:
                if pol.fatal:raise Rejected(pol.fatal)
                if pol.quote is not None and page.locator('#dlGo').count() and page.locator('#dlGo').get_attribute('data-act') and not page.locator('#dlGo').is_disabled():break
                page.wait_for_timeout(200)
            check(pol.quote is not None,'NO_VALID_QUOTE')
            check(page.locator('.site-header').get_attribute('data-auth')=='in','LOGIN_REQUIRED')
            ui=page.evaluate("""() => ({tickers:[...document.querySelectorAll('#dlTickers .tk')].map(e=>e.firstChild.textContent.trim()),freq:document.querySelector('#dlFreq .on')?.dataset.v,from:document.querySelector('#dlFrom').value,to:document.querySelector('#dlTo').value,adj:document.querySelector('#dlAdj .on')?.dataset.v,sess:document.querySelector('#dlSess .on')?.dataset.v,tz:document.querySelector('#dlTz .on')?.dataset.v})""")
            check(ui==SPEC,'UI_SPEC_MISMATCH');check(page.locator('#dlGo').get_attribute('data-act')=='free','UI_NOT_FREE');check(not page.locator('#dlGo').is_disabled(),'UI_DISABLED')
            result['uiSpec']=ui;page.locator('#dlEst').screenshot(path='/work/zero-quote.png');safe_quote(pol.quote);pol.allow_generation=True
            received=[];page.on('download',lambda d:received.append(d))
            page.locator('#dlGo').click(timeout=15000)
            deadline=time.monotonic()+300
            while not received and time.monotonic()<deadline:
                check(not pol.fatal,pol.fatal or 'FATAL');page.wait_for_timeout(200)
            check(bool(received),'DOWNLOAD_TIMEOUT')
            download=received[0];check(not pol.fatal,pol.fatal or 'FATAL');check(pol.job is not None,'NO_JOB_ID')
            check(re.fullmatch(r'[A-Za-z0-9_.-]{1,180}',download.suggested_filename) is not None,'DOWNLOAD_NAME')
            target=Path('/work/downloads')/download.suggested_filename;download.save_as(str(target));check(download.failure() is None,'DOWNLOAD_FAILED');check(target.is_file() and 0<target.stat().st_size<=16*1024*1024,'DOWNLOAD_SIZE')
            result.update(actualExportObtained=mode=='live',syntheticOnly=mode=='fixture',file={'name':target.name,'bytes':target.stat().st_size,'sha256':sha(target.read_bytes())},jobId=pol.job,state='DOWNLOADED_ORIGINAL' if mode=='live' else 'SYNTHETIC_DELIVERY_PASSED')
        except Exception as e:
            result['state']='BLOCKED_OR_FAILED';result['error']=str(e) if isinstance(e,Rejected) else type(e).__name__;result['halted429']=pol.fatal=='HTTP_429';result['jobId']=pol.job
        finally:
            if ctx is not None:ctx.close()
            if browser is not None:browser.close()
            result['counts']=pol.counts;result['events']=pol.events;write('result.json',result);print(json.dumps({k:v for k,v in result.items() if k!='events'},sort_keys=True))
    return 0 if result.get('state') in ('DOWNLOADED_ORIGINAL','SYNTHETIC_DELIVERY_PASSED') else 3
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--mode',choices=['fixture','live'],required=True);a=p.parse_args()
    try:status=run(a.mode)
    except Exception as e:
        try:os.close(0)
        except OSError:pass
        result={'state':'FAILED_CLOSED','error':str(e) if isinstance(e,Rejected) else type(e).__name__,'actualExportObtained':False,'QQQ1Accepted':False};write('result.json',result);print(json.dumps(result));status=2
    raise SystemExit(status)
