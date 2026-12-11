"""Two owner-authorized recent-action requests, never a general EODHD client."""
import argparse, fcntl, json, os, re, ssl, stat, socket, http.client, math
from datetime import date
from closure_authority import SOURCES as OLD_SOURCES
from pathlib import Path
import tiingo_live_capture as common
from tiingo_credential_boundary import SecretFD, close_fd, close_handles, fail, sha, write_private
from supplement_doc_capture import DocumentTLS
D='docs/audits/qqq-research/'
P='backend/scripts/research/qqq-research/'
SOURCES=OLD_SOURCES+[P+'eodhd_free_capture.py',P+'eodhd_free_tests.py','scripts/research-qqq-eodhd-free-sandbox.sh']
ALIASES={P+'closure_capture.py':P+'public_capture_accepted.py'}
CONTRACTS={D+'313_EODHD_FREE_OWNER_ACCESS_CONTRACT.md',D+'EODHD_FREE_CREDENTIAL_BINDING.json'}

class EodSecretFD(SecretFD):
    def __init__(self,fd):
        self._value=bytearray()
        try:
            if type(fd) is not int:fail('TOKEN_FD')
            s=os.fstat(fd)
            if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_uid!=os.getuid() or stat.S_IMODE(s.st_mode)!=0o600:fail('TOKEN_PRIVATE_FILE')
            if fcntl.fcntl(fd,fcntl.F_GETFL)&os.O_ACCMODE!=os.O_RDONLY:fail('TOKEN_READONLY_FD')
            if not 16<=s.st_size<=200:fail('TOKEN_SIZE')
            os.lseek(fd,0,os.SEEK_SET);raw=os.read(fd,201)
            if len(raw)!=s.st_size or not re.fullmatch(rb'[A-Za-z0-9._-]{16,200}',raw):fail('TOKEN_FORMAT')
            end=os.fstat(fd)
            if (s.st_size,s.st_mtime_ns,s.st_ctime_ns,s.st_nlink)!=(end.st_size,end.st_mtime_ns,end.st_ctime_ns,end.st_nlink):fail('TOKEN_CHANGED')
            self._value.extend(raw)
        finally:close_fd(fd)

def fixed(batch):
    if batch not in ('F001','F002'):fail('BATCH')
    symbol={'F001':'QQQ','F002':'SPY'}[batch]
    return {'id':batch,'url':f'https://eodhd.com/api/div/{symbol}.US?from=2026-01-01&to=2026-11-11&fmt=json','symbol':symbol,'maxBodyBytes':1048576}

def inject(wire,secret,request):
    from urllib.parse import urlsplit
    if request!=fixed(request['id']):fail('REQUEST')
    p=urlsplit(request['url']);prefix=('GET '+p.path+'?'+p.query+' HTTP/1.1\r\nHost: eodhd.com\r\n').encode()
    if not wire.startswith(prefix) or wire.count(b' HTTP/1.1\r\n')!=1 or b'api_token=' in wire or b'Authorization:' in wire:fail('WIRE')
    if not secret._value:fail('TOKEN_CLOSED')
    return wire.replace(b' HTTP/1.1\r\n',b'&api_token='+bytes(secret._value)+b' HTTP/1.1\r\n',1)

class EodTLS:
    def __init__(self,r,secret,*,resolver=socket.getaddrinfo,make_socket=socket.socket,context=None,response_factory=http.client.HTTPResponse):
        assert r==fixed(r['id'])
        self.handles=[];owner=self
        class Wire:
            def __init__(self,s):self.s=s
            def __getattr__(self,n):return getattr(self.s,n)
            def sendall(self,b):self.s.sendall(inject(b,secret,r))
        class Context:
            def __init__(self):self.ctx=context or ssl.create_default_context()
            def __getattr__(self,n):return getattr(self.ctx,n)
            def wrap_socket(self,*a,**kw):
                s=self.ctx.wrap_socket(*a,**kw);owner.handles.append(s);return Wire(s)
        def tracked_socket(*a,**kw):
            h=make_socket(*a,**kw);self.handles.append(h);return h
        def tracked_response(*a,**kw):
            h=response_factory(*a,**kw);self.handles.append(h);return h
        self.inner=DocumentTLS([r],context=Context(),resolver=resolver,make_socket=tracked_socket,response_factory=tracked_response);self.audit=self.inner.audit
    def __call__(self,r):return self.inner(r)
    def close(self):close_handles(*self.handles);self.handles=[]

def summary(raw):
    try:x=json.loads(raw)
    except (ValueError,UnicodeDecodeError):return {'state':'INVALID_JSON'}
    if not isinstance(x,list) or not x:return {'state':'EMPTY_OR_ERROR_RESPONSE'}
    missing=invalid=0
    for e in x:
        try:
            assert isinstance(e,dict)
            d=e['date'];assert isinstance(d,str) and date.fromisoformat(d).isoformat()==d and '2026-01-01'<=d<='2026-11-11'
            v=e['value'];assert type(v) in (int,float) and math.isfinite(v) and v>=0
            pay=e.get('paymentDate')
            if pay in (None,'','None','0000-00-00'):missing+=1
            else:
                try:assert isinstance(pay,str) and date.fromisoformat(pay).isoformat()==pay
                except (ValueError,AssertionError):invalid+=1
        except (KeyError,ValueError,AssertionError,TypeError,OverflowError):return {'state':'INVALID_ACTION_SCHEMA'}
    if invalid:return {'state':'INVALID_ACTION_SCHEMA','invalidPay':invalid,'missingPay':missing}
    return {'state':'RECENT_ACTION_RESPONSE_UNQUALIFIED','rows':len(x),'missingPay':missing,'firstExDate':min(e['date'] for e in x),'lastExDate':max(e['date'] for e in x)}

def verify(batch,work='/work',repo='/repo'):
    root=Path(repo);w=Path(work);read=lambda rel:(root/rel).read_bytes()
    r=fixed(batch);receipt=json.loads((w/'receipt.json').read_bytes());raw=read(D+'314_EODHD_FREE_PROFILE_AND_LEDGER.json');profile=json.loads(raw)
    assert receipt['request']==r==profile['requests'][batch] and not profile['halted429'] and profile['owner']=='root' and profile['USD']==0
    assert receipt['registrySHA256']==receipt['planSHA256']==sha(raw)
    assert set(receipt['sources'])==set(SOURCES) and receipt['runtimePaths']==ALIASES
    assert set(receipt['contracts'])==CONTRACTS
    for rel,h in receipt['sources'].items():assert sha(read(ALIASES.get(rel,rel)))==h
    assert sha(read(P+'closure_capture.py'))==receipt['sources'][P+'eodhd_free_capture.py']
    for rel,h in receipt['contracts'].items():assert sha(read(rel))==h
    assert receipt['contracts'][D+'313_EODHD_FREE_OWNER_ACCESS_CONTRACT.md']==profile['contractSHA256']
    assert receipt['contracts'][D+'EODHD_FREE_CREDENTIAL_BINDING.json']==profile['credentialBindingSHA256']
    binding=json.loads(read(D+'EODHD_FREE_CREDENTIAL_BINDING.json'))
    assert binding['credentialRef']=='qqq-eodhd-owner-20261115a'
    s=w.stat();assert receipt['nativeIdentity']=={'device':s.st_dev,'inode':s.st_ino}
    assert receipt['mode'] in ('live','fixture') and os.environ['FAMS_QQQ_CLOSURE_SCOPE']==receipt['mode']
    assert os.environ['FAMS_RESEARCH_SANDBOX']=='qqq-tiingo-'+receipt['mode']+'-v1'
    if receipt['mode']=='live':
        ready=json.loads(read(D+'315_EODHD_FREE_ENGINEERING_ACCEPTANCE.json'))
        assert ready['verdict']=='ACCEPTED' and ready['scope']=='EODHD_FREE_RECENT_ACTIONS_ONLY'
        assert ready['sources']==receipt['sources'] and ready['contracts']==receipt['contracts']
        assert receipt['credentialBinding']['fingerprint']==binding['fingerprint']
        assert profile['reserved']=={'id':batch,'jobId':receipt['jobId']}
        assert [e['id'] for e in profile['consumed']]==['F001','F002'][:int(batch[-1])-1]
        assert all(e['httpStatus']==200 and e['applicationState']=='RECENT_ACTION_RESPONSE_UNQUALIFIED' for e in profile['consumed'])
    gate=json.loads((w/'gate.json').read_bytes());assert gate=={'jobId':receipt['jobId'],'approved':receipt['mode']=='live','receiptSHA256':sha((w/'receipt.json').read_bytes())}
    return receipt

def main():
    p=argparse.ArgumentParser();p.add_argument('--batch',required=True);a=p.parse_args();receipt=verify(a.batch);r=receipt['request'];mode=receipt['mode']
    write_private(Path('/work/.egress-consumed'),b'one exact EODHD free request\n')
    common.SecretFD=EodSecretFD
    def factory(secret):
        if mode=='live':return EodTLS(r,secret)
        class Fixture:
            audit=[]
            def __call__(self,q):
                assert q==r;b=b'[{"date":"2026-03-20","value":0.5,"paymentDate":"2026-03-27"}]'
                return 200,{'content-length':str(len(b))},iter([b])
            def close(self):pass
        return Fixture()
    report=common.capture(0,r,'/work/output',factory,binding=receipt['credentialBinding'],mode=mode)
    data=summary(Path('/work/output/response.raw').read_bytes()) if report['state']=='RAW_CAPTURED_UNQUALIFIED' else {'state':'CAPTURE_FAILED'}
    result={'httpStatus':report.get('httpStatus'),'captureState':report['state'],'bodyBytes':report['bodyBytes'],'bodySHA256':report['bodySHA256'],'applicationState':data.pop('state'),'actions':data,'halted429':report.get('httpStatus')==429,'QQQ1Accepted':False}
    write_private(Path('/work/result.json'),json.dumps(result).encode())
    if mode=='fixture':
        assert not Path('/repo/backend/prisma').exists() and not Path('/home/administrator/.local/share/fams-research/credentials').exists()
        assert not Path('/proc/net/route').read_text().splitlines()[1:]
        try:os.fstat(0)
        except OSError:pass
        else:raise ValueError('FD open')
        for n in ('/work/receipt.json','/work/gate.json','/repo/backend/scripts/research/qqq-research/closure_capture.py','/work/snapshot/backend/scripts/research/qqq-research/closure_capture.py'):
            try:fd=os.open(n,os.O_WRONLY)
            except OSError:continue
            os.close(fd);raise ValueError('snapshot writable')
        write_private(Path('/work/boundary.json'),b'{"readonly":true,"secretHidden":true,"FD0Closed":true,"routes":0}')
    print(json.dumps(result));return 0 if result['applicationState']=='RECENT_ACTION_RESPONSE_UNQUALIFIED' else 3
if __name__=='__main__':
    try:code=main()
    except BaseException:close_fd(0);print('{"state":"FAILED","error":"EODHD_FREE_REJECTED"}');code=2
    raise SystemExit(code)
