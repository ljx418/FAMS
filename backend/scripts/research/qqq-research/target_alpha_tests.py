"""Offline target and query-secret controls; real owner key never read here."""
import copy
import hashlib
import json
import os
import tempfile
from pathlib import Path
from target_alpha_authority import validate_plan
from target_alpha_capture import inject_key,application_state
from tiingo_live_capture import capture
from tiingo_credential_boundary import SecretFD
from target_alpha_capture import AlphaTransport
import socket
import ssl

def run():
    doc=Path('/repo/docs/audits/qqq-research');registry=json.loads((doc/'TARGET_ALPHA_REQUESTS.json').read_text())
    plan=json.loads((doc/'TARGET_FREE_PLANS/A001/PLAN.json').read_text());r=plan['request'];checks=[]
    def check(name,fn,reject=False):
        try:fn()
        except (AssertionError,ValueError,RuntimeError):assert reject,name
        else:assert not reject,name
        checks.append(name)
    for b in registry:check('exact '+b,lambda b=b:validate_plan(json.loads((doc/f'TARGET_FREE_PLANS/{b}/PLAN.json').read_text()),b,registry))
    for key,value in [('url',r['url']+'&apikey=wrong'),('symbol','IBM'),('function','TIME_SERIES_DAILY'),('attempt',2),('maxBodyBytes',4194305)]:
        q=copy.deepcopy(plan);q['request'][key]=value;check('reject '+key,lambda:validate_plan(q,'A001',registry),True)
    token=b'synthetic_alpha_fixture_token_1234'
    def fresh():
        folder=Path(tempfile.mkdtemp(dir='/work'));f=folder/'key';f.write_bytes(token);f.chmod(0o600);fd=os.open(f,os.O_RDONLY);s=os.fstat(fd)
        binding={'fingerprint':hashlib.sha256(token).hexdigest(),'identity':{'device':s.st_dev,'inode':s.st_ino,'mode':0o600,'nlink':1}}
        return fd,binding,folder
    fd,_,_=fresh();secret=SecretFD(fd)
    wire=b'GET /query?function=DIVIDENDS&symbol=QQQ&datatype=json HTTP/1.1\r\nHost: www.alphavantage.co\r\nConnection: close\r\n\r\n'
    actual=inject_key(wire,secret);assert b'&apikey='+token in actual and b'Authorization:' not in actual and token not in wire
    checks.append('secret query injected only in wire')
    check('wrong host rejected',lambda:inject_key(wire.replace(b'www.alphavantage.co',b'evil.example'),secret),True)
    check('duplicate apikey rejected',lambda:inject_key(actual,secret),True);secret.close();assert not secret._value
    class Transport:
        audit=[]
        def __init__(self,status,parts):self.status=status;self.parts=parts;self.closed=False
        def __call__(self,q):assert q==r;return self.status,{'content-length':str(sum(map(len,self.parts)))},iter(self.parts)
        def close(self):self.closed=True
    def observe(name,status,parts):
        fd,binding,folder=fresh();t=Transport(status,parts)
        o=capture(fd,r,folder/'output',lambda s:t,binding=binding,mode='fixture');assert t.closed
        try:os.fstat(fd)
        except OSError:pass
        else:raise AssertionError('secret FD leaked')
        assert token not in (folder/'output/capture.json').read_bytes();checks.append(name);return o,folder/'output'
    raw=b'{"symbol":"QQQ","data":[]}'
    o,out=observe('exact200 persisted key-free',200,[raw]);assert o['state']=='RAW_CAPTURED_UNQUALIFIED' and (out/'response.raw').read_bytes()==raw
    o,out=observe('reflected key omitted across chunks',200,[b'{"echo":"'+token[:10],token[10:]+b'"}']);assert o['rawBodyOmitted'] and not (out/'response.raw').exists() and not (out/'response.partial.raw').exists()
    o,out=observe('HTTP429 captured truthfully',429,[b'{"Note":"limit"}']);assert o['httpStatus']==429 and o['state']=='FAILED'
    assert application_state(raw,r)=='TARGET_RESPONSE_OBSERVED_UNQUALIFIED';checks.append('empty response not completeness proof')
    for x in [b'{"Information":"premium"}',b'{"Note":"daily limit"}',b'{"Error Message":"bad"}']:
        assert application_state(x,r)=='PROVIDER_MESSAGE_STOP';checks.append('provider200 message stops family')
    assert application_state(b'{"symbol":"SPY","data":[]}',r)=='UNEXPECTED_TARGET_SCHEMA';checks.append('wrong target fails')
    assert application_state(b'not json',r)=='INVALID_JSON';checks.append('invalid JSON fails')
    for header_failure in (False,True):
        handles=[];sent=[]
        class Sock:
            def __init__(self):self.closed=False;handles.append(self)
            def version(self):return "TLSv1.3"
            def settimeout(self,n):pass
            def connect(self,a):assert a==('8.8.8.8',443)
            def sendall(self,b):sent.append(b)
            def close(self):self.closed=True
        class Context:
            check_hostname=True;verify_mode=ssl.CERT_REQUIRED
            def wrap_socket(self,s,server_hostname):assert server_hostname=='www.alphavantage.co';return Sock()
        class Response:
            status=200
            def __init__(self,s):self.closed=False;self.reads=0;handles.append(self)
            def begin(self):
                if header_failure:raise ValueError('synthetic headers failure')
            def getheaders(self):return [('content-length',str(len(raw)))]
            def read(self,n):self.reads+=1;return raw if self.reads==1 else b''
            def close(self):self.closed=True
        fd,binding,folder=fresh()
        def factory(secret):return AlphaTransport(r,secret,resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))],make_socket=lambda *a:Sock(),context=Context(),response_factory=Response)
        o=capture(fd,r,folder/'output',factory,binding=binding,mode='fixture')
        assert len(sent)==1 and b'&apikey='+token in sent[0] and b'Authorization:' not in sent[0]
        assert all(h.closed for h in handles) and token not in (folder/'output/capture.json').read_bytes()
        assert o['state']==('FAILED' if header_failure else 'RAW_CAPTURED_UNQUALIFIED')
        try:os.fstat(fd)
        except OSError:pass
        else:raise AssertionError('FD leaked')
        checks.append('actual AlphaTransport wire/headers/FD cleanup '+str(header_failure))
    import target_alpha_authority
    from target_free_tests import authority_controls
    authority_controls(target_alpha_authority,checks)
    Path('/work/target-alpha-controls.json').write_text(json.dumps({'passed':True,'checks':checks,'count':len(checks),'realKeyUsed':False,'network':False},indent=2)+'\n');print(json.dumps({'passed':True,'checks':len(checks)}))

if __name__=='__main__':
    os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-fixture-v1';run()
