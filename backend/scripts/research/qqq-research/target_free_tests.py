"""Decisive Range controls. Run only in disposable offline /work."""
import copy
import json
import tempfile
import os
import hashlib
import shutil
from pathlib import Path
from target_free_authority import validate_plan,INITIAL,SIZE
from target_free_capture import check_headers,capture
import ssl
import socket
from target_free_capture import RangeTransport

def authority_controls(module,checks):
    """Exercise the actual verify function against independently mutable signed fixtures."""
    alpha='alpha' in module.__name__;batch='A001' if alpha else 'R001'
    source_root=Path('/repo');template=Path(tempfile.mkdtemp(dir='/work'))
    repo=template/'repo';repo.mkdir();work=template/'work';work.mkdir()
    def put(root,name,value):
        f=root/name;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(value if isinstance(value,bytes) else json.dumps(value).encode())
    sha=lambda b:hashlib.sha256(b).hexdigest()
    for name in list(module.CONTRACTS)+[module.REGISTRY,module.LEDGER]+([module.DOC+'TARGET_ALPHA_CREDENTIAL_BINDING.json'] if alpha else []):put(repo,name,(source_root/name).read_bytes())
    sources={}
    for name in module.SOURCES:
        b=(source_root/name).read_bytes();sources[name]=sha(b);put(repo,module.ALIASES.get(name,name),b)
    put(repo,module.TARGET,(source_root/module.ENTRY).read_bytes())
    contracts={name:sha((repo/name).read_bytes()) for name in module.CONTRACTS}
    plan=json.loads((source_root/module.plan_path(batch)).read_text());r=plan['request'];proof=r['url'].encode();plan['proof']['sha256']=sha(proof)
    put(repo,module.plan_path(batch),plan);put(work,'proof.raw',proof)
    binding=json.loads((repo/(module.DOC+'TARGET_ALPHA_CREDENTIAL_BINDING.json')).read_text())['fingerprint'] if alpha else sha(module.PUBLIC_FD)
    receipt={'jobId':'UNIT','mode':'live','batch':batch,'request':r,'contracts':contracts,'sources':sources,'runtimePaths':module.ALIASES,'planSHA256':sha((repo/module.plan_path(batch)).read_bytes()),'registrySHA256':sha((repo/module.REGISTRY).read_bytes()),'credentialBinding':{'fingerprint':binding},'nativeIdentity':{'device':work.stat().st_dev,'inode':work.stat().st_ino}}
    ledger=json.loads((repo/module.LEDGER).read_text());ledger.update({'events':[],'consumed':{},'reserved':{'id':batch,'type':'ALPHA' if alpha else 'RANGE','jobId':'UNIT'},'authorizedPlans':{batch:receipt['planSHA256']},'halted429':False})
    ready={'verdict':'ACCEPTED','scope':'TARGET_ALPHA_ENGINEERING_ONLY' if alpha else 'TARGET_RANGE_ENGINEERING_ONLY','sources':sources,'contracts':contracts}
    put(repo,module.LEDGER,ledger);put(repo,module.READY,ready);put(work,'receipt.json',receipt)
    put(work,'gate.json',{'jobId':'UNIT','batch':batch,'approved':True,'receiptSHA256':sha((work/'receipt.json').read_bytes())})
    previous={k:os.environ.get(k) for k in ('FAMS_QQQ_CLOSURE_SCOPE','FAMS_RESEARCH_SANDBOX')}
    os.environ['FAMS_QQQ_CLOSURE_SCOPE']='live';os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-live-v1'
    def case(name,mutation,reject=True):
        d=Path(tempfile.mkdtemp(dir='/work'));rr=d/'repo';ww=d/'work';shutil.copytree(repo,rr);shutil.copytree(work,ww)
        rec=json.loads((ww/'receipt.json').read_text());rec['nativeIdentity']={'device':ww.stat().st_dev,'inode':ww.stat().st_ino}
        ll=json.loads((rr/module.LEDGER).read_text());mutation(rr,ww,rec,ll)
        put(ww,'receipt.json',rec);put(rr,module.LEDGER,ll)
        gate={'jobId':'UNIT','batch':rec['batch'],'approved':True,'receiptSHA256':sha((ww/'receipt.json').read_bytes())};put(ww,'gate.json',gate)
        if name=='wrong gate':put(ww,'gate.json',{**gate,'approved':False})
        try:module.verify(rec['batch'],str(ww),str(rr))
        except (AssertionError,ValueError,RuntimeError,FileNotFoundError,KeyError):assert reject,name
        else:assert not reject,name
        checks.append('verify '+name)
    try:
        case('positive exact signed',lambda *a:None,False)
        case('missing readiness',lambda rr,*a:(rr/module.READY).unlink())
        case('fake readiness',lambda rr,*a:put(rr,module.READY,{**ready,'scope':'fake'}))
        case('source drift',lambda rr,*a:put(rr,module.ALIASES.get(module.SOURCES[0],module.SOURCES[0]),b'drift'))
        case('contract drift',lambda rr,*a:put(rr,module.CONTRACTS[0],b'drift'))
        case('registry drift',lambda rr,*a:put(rr,module.REGISTRY,b'{}'))
        case('plan mismatch',lambda rr,ww,rec,ll:rec.update(planSHA256='0'*64))
        case('native mismatch',lambda rr,ww,rec,ll:rec.update(nativeIdentity={'device':0,'inode':0}))
        case('proof drift',lambda rr,ww,*a:put(ww,'proof.raw',b'drift'))
        case('wrong gate',lambda *a:None)
        case('wrong reservation',lambda rr,ww,rec,ll:ll.update(reserved={'id':batch,'type':'WRONG','jobId':'UNIT'}))
        case('unapproved PLAN',lambda rr,ww,rec,ll:ll.update(authorizedPlans={}))
        case('old URL',lambda rr,ww,rec,ll:ll.update(oldURLs=[r['url']]))
        case('halt429',lambda rr,ww,rec,ll:ll.update(halted429=True))
        if alpha:
            def drift_binding(rr,ww,rec,ll):
                name=module.DOC+'TARGET_ALPHA_CREDENTIAL_BINDING.json';b=json.loads((rr/name).read_text());b['fingerprint']='1'*64;put(rr,name,b);rec['credentialBinding']['fingerprint']='1'*64
            case('owner binding drift with unchanged285/readiness',drift_binding)
            def second(rr,ww,rec,ll,with_prior):
                b='A002';pp=json.loads((source_root/module.plan_path(b)).read_text());proof=pp['request']['url'].encode();pp['proof']['sha256']=sha(proof);put(rr,module.plan_path(b),pp);put(ww,'proof.raw',proof)
                rec.update(batch=b,request=pp['request'],planSHA256=sha((rr/module.plan_path(b)).read_bytes()))
                es=[{'id':'A001','type':'ALPHA','url':r['url'],'bodyBytes':29}] if with_prior else []
                ll.update(events=es,consumed={'alphaInitialGET':len(es),'alphaBytes':29 if es else 0},reserved={'id':b,'type':'ALPHA','jobId':'UNIT'},authorizedPlans={b:rec['planSHA256']})
            case('serial second requires first',lambda *a:second(*a,False))
            case('serial second after first allowed',lambda *a:second(*a,True),False)
        kind='ALPHA' if alpha else 'RANGE';counter='alphaInitialGET' if alpha else 'rangeWireAttempts';bcount='alphaBytes' if alpha else 'rangeBytes'
        event={'id':batch,'type':kind,'url':r['url'],'start':r.get('start',0),'end':r.get('end',0),'bodyBytes':0}
        case('replayed request',lambda rr,ww,rec,ll:ll.update(events=[event],consumed={counter:1,bcount:0}))
        n=4 if alpha else 12
        events=[{**event,'id':'prior'+str(i),'url':'https://release-assets.githubusercontent.com/github-production-release-asset/1/x','start':i,'end':i} for i in range(n)]
        case('request cap',lambda rr,ww,rec,ll:ll.update(events=events,consumed={counter:n,bcount:0}))
        case('byte cap',lambda rr,ww,rec,ll:ll.update(events=[{**event,'id':'prior','url':'https://release-assets.githubusercontent.com/github-production-release-asset/1/x','bodyBytes':16777216 if alpha else 8388608}],consumed={counter:1,bcount:16777216 if alpha else 8388608}))
        case('family stop',lambda rr,ww,rec,ll:ll.update(events=[{**event,'id':'prior','url':'https://release-assets.githubusercontent.com/github-production-release-asset/1/x','terminalFamilyStop':True}],consumed={counter:1,bcount:0}))
        if not alpha:
            url='https://release-assets.githubusercontent.com/github-production-release-asset/1234567890/asset'
            def redirects(rr,ww,rec,ll,number):
                pp=copy.deepcopy(plan);pp['request']['url']=url;pp['proof']['sha256']=sha(url.encode());put(rr,module.plan_path(batch),pp);put(ww,'proof.raw',url.encode())
                rec.update(request=pp['request'],planSHA256=sha((rr/module.plan_path(batch)).read_bytes()))
                es=[{**event,'id':'redirect'+str(i),'url':'https://release-assets.githubusercontent.com/github-production-release-asset/1/'+str(i),'httpStatus':302,'headers':{'location':url}} for i in range(number)]
                ll.update(events=es,consumed={counter:number,bcount:0},authorizedPlans={batch:rec['planSHA256']})
            case('two redirects allow final GET',lambda *a:redirects(*a,2),False)
            case('third redirect cannot follow',lambda *a:redirects(*a,3))
            def metadata(rr,ww,rec,ll,bad_tail=False):
                pp=copy.deepcopy(plan);pp['request'].update(url=url,purpose='FOOTER_METADATA',start=SIZE-24,end=SIZE-9,maxBodyBytes=16,etag='"v1"');pp['proof']['sha256']=sha(url.encode());put(rr,module.plan_path(batch),pp);put(ww,'proof.raw',url.encode())
                rec.update(request=pp['request'],planSHA256=sha((rr/module.plan_path(batch)).read_bytes()))
                raw=(16).to_bytes(4,'little')+b'PAR1';tail={'state':'ACCEPTED_TAIL_FACT','requestId':'tail','url':url,'rawHex':raw.hex(),'bodySHA256':sha(raw),'etag':'"v1"'};name=module.DOC+'TARGET_FREE_TAIL_RECEIPT.json';put(rr,name,tail)
                ev={**event,'id':'tail','url':url,'state':'RANGE_CAPTURED_UNQUALIFIED','bodySHA256':'0'*64 if bad_tail else sha(raw),'bodyBytes':8,'headers':{'etag':'"v1"'},'start':SIZE-8,'end':SIZE-1}
                ll.update(events=[ev],consumed={counter:1,bcount:8},authorizedPlans={batch:rec['planSHA256']},acceptedTailSHA256=sha((rr/name).read_bytes()))
            case('metadata actual tail/ETag exact binding allowed',lambda *a:metadata(*a),False)
            case('metadata mismatching actual tail denied',lambda *a:metadata(*a,True))
    finally:
        for k,v in previous.items():
            if v is None:os.environ.pop(k,None)
            else:os.environ[k]=v

def transport_controls(request,checks):
    for status in (206,200,302):
        handles=[];sent=[];reads=[]
        class Sock:
            def __init__(self):self.closed=False;handles.append(self)
            def version(self):return "TLSv1.3"
            def settimeout(self,n):pass
            def connect(self,a):assert a==('8.8.8.8',443)
            def sendall(self,wire):sent.append(wire)
            def close(self):self.closed=True
        class Context:
            check_hostname=True;verify_mode=ssl.CERT_REQUIRED
            def wrap_socket(self,s,server_hostname):assert server_hostname=='github.com';return Sock()
        class Response:
            def __init__(self,s):self.status=status;self.closed=False;handles.append(self)
            def begin(self):pass
            def getheaders(self):
                if status==302:return [('location','https://release-assets.githubusercontent.com/github-production-release-asset/1/x')]
                return [('content-range',f"bytes {request['start']}-{request['end']}/{request['total']}"),('content-length','8'),('etag','"v1"')]
            def read(self,n):reads.append(n);return b'\0\0\0\0PAR1' if len(reads)==1 else b''
            def close(self):self.closed=True
        q={**request,'etag':'"v1"'}
        t=RangeTransport(q,resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))],make_socket=lambda *a:Sock(),context=Context(),response_factory=Response)
        root=Path(tempfile.mkdtemp(dir='/work'))/'capture';result=capture(q,t,root)
        assert len(sent)==1 and f"Range: bytes={q['start']}-{q['end']}".encode() in sent[0]
        assert b'If-Match: "v1"' in sent[0] and b'Authorization:' not in sent[0]
        assert all(x.closed for x in handles)
        if status!=206:assert not reads
        else:assert result['state']=='RANGE_CAPTURED_UNQUALIFIED'
        checks.append('actual RangeTransport wire/handles '+str(status))

def run():
    registry=json.loads(Path('/repo/docs/audits/qqq-research/275_TARGET_SOURCE_DISCOVERY.json').read_text())
    plan=json.loads(Path('/repo/docs/audits/qqq-research/TARGET_FREE_PLANS/R001/PLAN.json').read_text())
    r=plan['request'];checks=[]
    def check(name,fn,reject=False):
        try:fn()
        except (AssertionError,ValueError,RuntimeError):
            assert reject,name
        else:assert not reject,name
        checks.append(name)
    check('exact plan',lambda:validate_plan(plan,'R001',registry))
    meta=copy.deepcopy(plan);meta['request'].update(purpose='FOOTER_METADATA',start=SIZE-24,end=SIZE-9,maxBodyBytes=16,etag='"v1"')
    raw=(16).to_bytes(4,'little')+b'PAR1';tail={'state':'ACCEPTED_TAIL_FACT','rawHex':raw.hex(),'bodySHA256':hashlib.sha256(raw).hexdigest(),'etag':'"v1"','url':r['url']}
    check('exact footer tail-derived bound',lambda:validate_plan(meta,'R001',registry,tail))
    check('metadata without tail denied',lambda:validate_plan(meta,'R001',registry),True)
    wrong=copy.deepcopy(meta);wrong['request'].update(start=SIZE-2097160,maxBodyBytes=2097152,etag=None)
    check('metadata cannot include arbitrary price bytes',lambda:validate_plan(wrong,'R001',registry,tail),True)
    for key,value in [('url','https://evil.example/file'),('url',INITIAL+'?extra=1'),('start',SIZE-9),('end',SIZE),('maxBodyBytes',2097153),('start',True),('etag','W/"x"'),('purpose','TARGET_PRICE_COLUMNS')]:
        q=copy.deepcopy(plan);q['request'][key]=value
        check('reject plan '+key+' '+str(value),lambda:validate_plan(q,'R001',registry),True)
    h={'content-range':f"bytes {r['start']}-{r['end']}/{SIZE}",'content-length':'8','etag':'"v1"'}
    check('exact206',lambda:check_headers(r,206,h))
    check('200 ignored Range rejected',lambda:check_headers(r,200,h),True)
    for k,v in [('content-range','bytes 0-7/235854103'),('content-length','235854103'),('content-encoding','gzip'),('etag','W/"v1"')]:
        z={**h,k:v};check('reject header '+k,lambda:check_headers(r,206,z),True)
    q={**r,'etag':'"old"'};check('ETag drift',lambda:check_headers(q,206,h),True)
    class Wire:
        audit=[]
        def __init__(self,status,headers,chunks):self.status=status;self.headers=headers;self.chunks=chunks;self.reads=0;self.closed=False
        def __call__(self,request):
            owner=self
            def gen():
                for c in owner.chunks:owner.reads+=1;yield c
            return self.status,self.headers,gen()
        def close(self):self.closed=True
    def case(name,status,headers,chunks,expected,readcount=None):
        t=Wire(status,headers,chunks);root=Path(tempfile.mkdtemp(dir='/work'))/'result';o=capture(r,t,root)
        assert o['state']==expected and t.closed
        if readcount is not None:assert t.reads==readcount
        checks.append(name);return o,root
    o,root=case('complete206',206,h,[b'\0\0\0\0PAR1'],'RANGE_CAPTURED_UNQUALIFIED',1)
    assert (root/'body.raw').read_bytes()==b'\0\0\0\0PAR1'
    case('200 no body read',200,{'content-length':'235854103'},[b'never-read'],'FAILED',0)
    case('bad206 no body read',206,{**h,'content-range':'wrong'},[b'never-read'],'FAILED',0)
    o,_=case('429 halts before body',429,{},[b'never-read'],'FAILED',0);assert o['halted429']
    loc='https://release-assets.githubusercontent.com/github-production-release-asset/1/a?x=y'
    case('redirect observed no body read',302,{'location':loc},[b'never-read'],'REDIRECT_OBSERVED',0)
    case('redirect foreign host rejected',302,{'location':'https://evil.example/x'},[b'never-read'],'FAILED',0)
    o,root=case('oversize preserves bounded partial',206,h,[b'123456789'],'FAILED',1)
    assert o['bodyBytes']==8 and (root/'body.partial.raw').stat().st_size==8
    o,root=case('truncated preserves partial',206,h,[b'1234'],'FAILED',1)
    assert o['bodyBytes']==4 and not (root/'body.raw').exists()
    import target_free_authority
    authority_controls(target_free_authority,checks)
    transport_controls(r,checks)
    result={'passed':True,'checks':checks,'count':len(checks),'network':False,'QQQ1Accepted':False}
    Path('/work/target-range-controls.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({'passed':True,'checks':len(checks)}))

if __name__=='__main__':run()
