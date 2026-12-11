"""Plan 209 metadata transport; no attachment/snapshot routes exist."""
import hashlib,ipaddress,json,os,re,signal,socket,subprocess,sys,time
from pathlib import Path
from urllib.parse import urlencode,urlsplit,parse_qs
from datetime import datetime,timezone,timedelta
BASE=Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
D=BASE/'productization-2026-10-26'
W=Path('/work')
PLAN='209_C1T_SELF_ACQUISITION_INDEX_DISCOVERY_DRAFT.json'
ACT='210_C1T_INDEX_DISCOVERY_ACTIVATION.json'
PIN='eecbc408d399a28e636db49927d507188dcee4882f903b90402e96e8ceb3aa1e'
JOB='c1t-209-index-live-20261122'
SRC='/repo/backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-209-index.py'
SH='/repo/scripts/research-c1t-209-index-sandbox.sh'
CA='/etc/ssl/certs/ca-certificates.crt'
SYMS=('000100','002460','600460','601238')
LOOK='https://www.cninfo.com.cn/new/information/topSearch/query'
HIST='https://www.cninfo.com.cn/new/hisAnnouncement/query'
END=20251231065959
CAP=1048576
TOTAL=16777216
CST_CUTOFF_MS=int(datetime(2025,12,31,7,tzinfo=timezone.utc).timestamp()*1000)
def require(ok,m):
    if not ok:raise ValueError(m)
def sha(b):return hashlib.sha256(b).hexdigest()
def file(p):return sha(Path(p).read_bytes())
def save(n,b):
    with (W/n).open('xb') as f:f.write(b);f.flush();os.fsync(f.fileno())
def dump(n,v):save(n,(json.dumps(v,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode())
def load(n,pin):
    b=(D/n).read_bytes();require(sha(b)==pin,'PIN');return json.loads(b)
def check(pin):
    a=load(ACT,pin);p=load(PLAN,PIN)
    require(a['planSha256']==PIN and a['owner']=='Codex' and a['jobId']==JOB,'ACTIVATION')
    for path,k in ((SRC,'sourceSha256'),(SH,'launcherSha256'),('/usr/bin/curl','curlSha256'),(sys.executable,'pythonSha256'),(CA,'caBundleSha256')):
        require(file(path)==a[k],'CLOSURE')
    cp=(BASE/'CURRENT_STAGE_CHECKPOINT.md').read_text().split('\nc1tQualification2026:\n')
    require(len(cp)==2,'CP')
    lines=re.split(r'\n(?=\S)',cp[1],maxsplit=1)[0].splitlines()
    for s in ('selfAcquisitionIndexDiscoveryAuthorized: true','selfAcquisitionIndexDiscoveryActivationSha256: '+pin,
              'actualValueOpenAllowed: false','realNetworkAllowed: false','productionAndTradingAllowed: false','formalAttemptsConsumed: 0'):
        require(lines.count('  '+s)==1,'CP_SCOPE')
    b,c=p['branches']
    require(tuple(b['symbols'])==SYMS and b['lookup']['url']==LOOK and b['history']['url']==HIST and b['history']['maxPagesPerIssuer']==8,'PLAN_ROUTES')
    require(len(c['exactGetUrls'])==2 and p['limits']['totalRequests']==38 and p['limits']['totalBytes']==TOTAL and p['limits']['perResponseBytes']==CAP,'PLAN_CAP')
    return c['exactGetUrls']

def target(method,url,body,archive_urls):
    if method=='GET':
        require(url in archive_urls and body is None and urlsplit(url).hostname=='web.archive.org','GET_SCOPE')
    else:
        require(method=='POST' and url in (LOOK,HIST) and isinstance(body,dict),'POST_SCOPE')
        if url==LOOK:require(set(body)=={'keyWord','maxNum'} and body['keyWord'] in SYMS and body['maxNum']=='10','LOOK_SCOPE')
        else:
            sym,_,oid=body.get('stock','').partition(',')
            require(sym in SYMS and re.fullmatch('[A-Za-z0-9_-]{1,60}',oid or '') and
                    body==form(sym,oid,int(body['pageNum'])),'HIST_SCOPE')
def form(sym,oid,n):
    require(1<=n<=8,'PAGE_SCOPE')
    return dict(pageNum=str(n),pageSize='30',column='szse' if sym[0]=='0' else 'sse',
        tabName='fulltext',plate='',stock=sym+','+oid,searchkey='',secid='',category='',trade='',
        seDate='2024-01-01~2025-12-31',sortName='',sortType='',isHLtitle='false')

class Ledger:
    def __init__(self,urls):
        self.urls=tuple(urls);self.rows=[];self.left=TOTAL;self.end=time.monotonic()+275;self.visited=set()
    def fetch(self,label,method,url,body=None):
        target(method,url,body,self.urls)
        k=(method,url,urlencode(body or {}))
        require(k not in self.visited and len(self.rows)<38,'NO_REPEAT')
        self.visited.add(k)
        if not self.left or time.monotonic()>=self.end:
            return None,'BODY_OR_WALL_LIMIT'
        entry={'label':label,'method':method,'url':url,'body':body,'bytes':0};self.rows.append(entry)
        print('START',label,flush=True)
        path=W/(label+'.body')
        limit=min(self.left,CAP)
        host=urlsplit(url).hostname
        try:
            signal.setitimer(signal.ITIMER_REAL,3)
            try: infos=socket.getaddrinfo(host,443,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
            finally:signal.setitimer(signal.ITIMER_REAL,0)
            ips=sorted({i[4][0] for i in infos if ipaddress.ip_address(i[4][0]).is_global})
            require(ips,'PUBLIC_DNS')
            entry.update(peer=ips[0],httpsCommandStarted=True)
            seconds=min(8,max(.1,self.end-time.monotonic()))
            args=['/usr/bin/curl','-q','--silent','--show-error','--proto','=https','--max-redirs','0','--proxy','','--retry','0','--ipv4',
                  '--connect-timeout','5','--max-time',str(seconds),'--max-filesize',str(limit),'--cacert',CA,
                  '--resolve',host+':443:'+ips[0],'-H','Accept: application/json','--output',str(path),'--write-out','%{http_code}']
            if method=='POST':args+=['--data',urlencode(body),'-H','Origin: https://www.cninfo.com.cn','-H','Referer: https://www.cninfo.com.cn/']
            r=subprocess.run(args+[url],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=seconds+1)
            entry.update(exitCode=r.returncode,httpStatus=r.stdout.decode('ascii','replace'),transportError=r.stderr.decode('utf8','replace')[:500])
        except (ValueError,OSError,subprocess.TimeoutExpired) as e:
            entry['error']=str(e)[:240]
        size=path.stat().st_size if path.exists() else 0
        require(size<=limit,'RESPONSE_CAP')
        raw=path.read_bytes() if path.exists() else b''
        self.left-=size;entry.update(bytes=size,sha256=sha(raw) if path.exists() else None)
        if entry.get('exitCode')==0 and entry.get('httpStatus')=='200':
            try:
                decoded=json.loads(raw)
                print('DONE',label,'HTTP 200 JSON',size,flush=True)
                return decoded,None
            except (UnicodeError,ValueError):entry['error']='NOT_JSON'
        why=entry.get('error') or ('CURL_'+str(entry.get('exitCode'))+'_HTTP_'+str(entry.get('httpStatus')))
        print('DONE',label,why,flush=True)
        return None,why
def identity(x,sym):
    require(isinstance(x,list),'LOOK_RESULT')
    rows=[r for r in x if isinstance(r,dict) and r.get('code')==sym]
    require(len(rows)==1,'LOOK_NOT_UNIQUE')
    r=rows[0];org=r.get('orgId')
    require(isinstance(org,str) and re.fullmatch(r'[A-Za-z0-9_-]{1,60}',org),'ORG_ID')
    expected={'000100':'TCL科技','002460':'赣锋锂业','600460':'士兰微','601238':'广汽集团'}
    name=r.get('zwjc') or r.get('shortname') or r.get('secName') or ''
    require(re.sub(r'\s+','',name)==expected[sym],'ISSUER_NAME')
    return org
def issuer(l,s):
    found,err=l.fetch(s+'-identity','POST',LOOK,dict(keyWord=s,maxNum='10'))
    if err:return {'symbol':s,'state':'IDENTITY_TRANSPORT_FAILED','reason':err,'coverageComplete':False}
    try:oid=identity(found,s)
    except (ValueError,TypeError) as e:return {'symbol':s,'state':str(e),'coverageComplete':False}
    seen=set();hits=[];total=None;page_count=0;reason='PAGE_CAP'
    for n in range(1,9):
        x,err=l.fetch(s+'-page-'+str(n),'POST',HIST,form(s,oid,n))
        if err:reason=err;break
        try:
            require(isinstance(x,dict) and type(x.get('totalAnnouncement')) is int and x['totalAnnouncement']>=0 and type(x.get('hasMore')) is bool,'PAGE_SCHEMA')
            entries=x.get('announcements')
            if entries is None and x['totalAnnouncement']==0:entries=[]
            require(isinstance(entries,list) and len(entries)<=30,'PAGE_ROWS')
            require(total is None or total==x['totalAnnouncement'],'TOTAL_DRIFT');total=x['totalAnnouncement']
            for r in entries:
                aid=r.get('announcementId')
                require(r.get('secCode')==s and aid and aid not in seen,'IDENTITY_OR_DUPLICATE')
                seen.add(aid)
                title=r.get('announcementTitle') or ''
                t=r.get('announcementTime')
                require(isinstance(title,str) and type(t) is int,'ANNOUNCEMENT_FIELDS')
                if any(w in title for w in ('年度报告','年报','会计差错','追溯','股利','利润分配','权益分派','分红','派息','更正','取消','撤销')):
                    hits.append({'id':aid,'title':title,'timestampMs':t,'attachmentPointer':r.get('adjunctUrl'),
                        'preCutoffCandidate':t<CST_CUTOFF_MS,'sameCivilDayRequiresTimeProof':datetime.fromtimestamp(t/1000,timezone(timedelta(hours=8))).strftime('%Y-%m-%d')=='2025-12-31'})
            page_count+=1
            if not x['hasMore']:
                reason='COMPLETE' if len(seen)==total else 'FINAL_COUNT_MISMATCH';break
        except (ValueError,TypeError,AttributeError,KeyError,OverflowError) as e:
            reason=str(e);break
    return {'symbol':s,'state':reason,'coverageComplete':reason=='COMPLETE','pageCount':page_count,
            'declaredTotal':total,'uniqueAnnouncementCount':len(seen),'unadmittedCandidateMetadata':hits}
def archive(l,k,url):
    x,err=l.fetch('archive-'+str(k),'GET',url)
    if err:return {'state':'TRANSPORT_OR_SCHEMA_FAILED','reason':err}
    if x==[]:return {'state':'NO_ROWS_REPORTED','candidates':[]}
    expected=parse_qs(urlsplit(url).query)['url'][0]
    try:
        require(isinstance(x,list) and 1<=len(x)<=21 and x[0]==['timestamp','original','statuscode','digest','mimetype'],'CDX_SCHEMA')
        rows=[]
        for r in x[1:]:
            require(isinstance(r,list) and len(r)==5 and all(isinstance(f,str) for f in r),'CDX_ROW')
            t,origin,code,digest,mime=r
            require(re.fullmatch(r'[0-9]{14}',t) and int(t)<=END and origin==expected and code=='200' and digest not in ('','-'),'CDX_IDENTITY')
            rows.append({'capture':t,'original':origin,'digest':digest,'type':mime})
        return {'state':'CAPTURE_CANDIDATES' if rows else 'NO_ROWS_REPORTED','candidates':rows,'capReached':len(rows)==20}
    except ValueError as e:return {'state':'UNVERIFIABLE_INDEX','reason':str(e)}
def live(pin):
    require(os.getenv('FAMS_C1T_209')=='live' and not Path('/repo/backend/data').exists() and not Path('/repo/backend/prisma').exists(),'ISOLATION')
    urls=check(pin)
    save('authority-consumed',(pin+'\n').encode())
    def alarm(*_):raise TimeoutError('DNS_TIMEOUT')
    signal.signal(signal.SIGALRM,alarm)
    l=Ledger(urls)
    ii=[issuer(l,s) for s in SYMS];aa=[archive(l,n,u) for n,u in enumerate(urls,1)]
    out={'job':JOB,'activationSha256':pin,'attemptCount':len(l.rows),'httpsCommandsStarted':sum(bool(r.get('httpsCommandStarted')) for r in l.rows),
        'bodyBytes':TOTAL-l.left,'issuerResults':ii,'archiveResults':aa,'transport':l.rows,
        'attachmentsDownloaded':0,'snapshotBodiesDownloaded':0,'admittedSources':0,'actualMarketValueOpens':0,'annualSlotsConsumed':0}
    dump('index-summary.json',out)
    save('SHA256SUMS',''.join(file(p)+'  '+p.name+'\n' for p in sorted(W.iterdir()) if p.is_file()).encode())
    print('SEALED',out['attemptCount'],'attempts',out['bodyBytes'],'bytes',flush=True)
    return 0 if all(x['coverageComplete'] for x in ii) and any(x.get('candidates') for x in aa) else 2
def fixture():
    assert identity([{'code':'000100','orgId':'test','zwjc':'TCL科技'}],'000100')=='test'
    f=form('000100','test',1);target('POST',HIST,f,[])
    for m,u,b in [('GET',LOOK,None),('POST',LOOK,{'keyWord':'000101','maxNum':'10'}),('POST',HIST,{**f,'pageSize':'31'})]:
        try:target(m,u,b,[])
        except ValueError:pass
        else:raise AssertionError('SCOPE_ACCEPTED')
    print('PASS metadata URL, securities, identity and page cap')
if __name__=='__main__':
    if sys.argv[1:]==['fixture']:fixture()
    elif len(sys.argv)==3 and sys.argv[1]=='live' and re.fullmatch('[a-f0-9]{64}',sys.argv[2]):sys.exit(live(sys.argv[2]))
    else:sys.exit(2)
