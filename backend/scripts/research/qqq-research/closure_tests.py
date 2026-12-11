"""Offline negative controls for the new public relay; no remote calls."""
import copy
import json
from pathlib import Path
import socket
import os
import stat
import tempfile
import unittest
from unittest.mock import patch
import closure_authority as a
from closure_capture import PublicTransport
from supplement_doc_capture import DocumentTLS
from tiingo_live_capture import capture

class Controls(unittest.TestCase):
    def setUp(self):
        self.plan=a.plan_for('/repo','C001');self.r=self.plan['request'];self.job='qqq-closure-live-c0-C001-test'
        self.bucket={'budget':96,'consumed':0,'remaining':96,'reserved':1,'reservedJobId':self.job,
                     'maximumDistinct':64,'maximumBytes':536870912,'bytesConsumed':0,'events':[]}
        self.ledger={'dataGET':{'events':[]},'discoveredOfficialGET':{
            'budget':148,'consumed':23,'remaining':125,'reserved':1,'reservedJobId':self.job,
            'closurePublicEvidence':self.bucket,'events':[]}}
    def budget(self,now=1000):
        with patch.object(a,'plan_for',return_value=self.plan),patch.object(a,'read',return_value=json.dumps(self.ledger).encode()):
            return a.validate_budget('/repo','C001',self.job,now=now)
    def reject(self,fn):
        with self.assertRaises((ValueError,KeyError)):fn()
    def test_real_pins_and_plan(self):
        self.assertEqual(a.verify_inputs('/repo')['version'],json.loads(Path('/repo/'+a.DOC+'183_ONE_TIME_EVIDENCE_CLOSURE_MANIFEST.json').read_text())['version'])
        self.assertEqual(self.r['class'],'DOC')
        read=a.read
        def drift(root,rel):return b'{}' if rel.endswith('186_ONE_TIME_EVIDENCE_USER_AUTHORIZATION_RECEIPT.json') else read(root,rel)
        with patch.object(a,'read',side_effect=drift):self.reject(lambda:a.verify_inputs('/repo'))
    def test_url_boundaries(self):
        for url in ['https://huggingface.co/datasets/defeatbeta/yahoo-finance-data/blob/main/README.md?code=true',
                    'https://www.tiingo.com/tos/','https://www.sec.gov/Archives/edgar/data/1067839/x.txt',
                    'https://raw.githubusercontent.com/gerrymanoim/exchange_calendars/main/README.md']:
            a.allowed_url(url)
        for url in ['http://www.tiingo.com/tos/','https://127.0.0.1/','https://www.tiingo.com:443/tos/',
                    'https://user@www.tiingo.com/tos/','https://www.tiingo.com/tos/?apiKey=x',
                    'https://www.tiingo.com/tos/?a=1&a=2','https://api.tiingo.com/tiingo/daily/qqq',
                    'https://www.tiingo.com/account/','https://www.tiingo.com/%2e%2e/tos/',
                    'https://www.sec.gov/Archives/edgar/data/1234/x.txt','https://github.com/evil/repo',
                    'https://api.github.com/repos/gerrymanoim/exchange_calendars-evil',
                    'https://huggingface.co/datasets/other/yahoo-finance-data/blob/main/README.md',
                    'https://huggingface.co/defeatbeta/yahoo-finance-data/blob/main/README.md',
                    'https://huggingface.co/datasets/defeatbeta/yahoo-finance-data/resolve/main/full.parquet',
                    'https://finance.sina.com.cn/us_stock/company/hisdata/klc_kl_QQQ.js']:
            with self.subTest(url=url):self.reject(lambda:a.allowed_url(url))
    def test_budget_and_reservation_limits(self):
        self.assertEqual(self.budget(),self.plan)
        for key,value in [('reserved',0),('reservedJobId','other'),('budget',97),('maximumDistinct',65),
                          ('maximumBytes',536870913),('bytesConsumed',536870912),('remaining',0)]:
            old=self.bucket[key];self.bucket[key]=value
            with self.subTest(key=key):self.reject(self.budget)
            self.bucket[key]=old
        self.ledger['closureCampaign']={'halted429':True};self.reject(self.budget)
    def test_replay_and_old_source(self):
        event={'id':self.r['id'],'url':self.r['url'],'logicalId':self.r['logicalId']}
        self.ledger['discoveredOfficialGET']['events']=[event];self.reject(self.budget)
        event['id']='old';event['logicalId']='old';self.reject(self.budget)
    def test_transient_retry_clock_and_403(self):
        event={'id':'prior','url':self.r['url'],'logicalId':self.r['logicalId'],'class':'DOC',
               'retryableTransient':True,'finishedAtUnix':980}
        self.ledger['discoveredOfficialGET']['events']=[event];self.r['attempt']=2
        self.reject(self.budget);self.budget(now=1010)
        event['retryableTransient']=False;event['httpStatus']=403;self.reject(lambda:self.budget(now=1200))
        event['retryableTransient']=True;event['url']='https://www.tiingo.com/products/corporate-actions';self.reject(lambda:self.budget(now=1200))
    def test_unknown_package_and_wrong_profile(self):
        plan=copy.deepcopy(self.plan);plan['profile']='AUTHENTICATED'
        with patch.object(a,'read',return_value=json.dumps(plan).encode()),patch.object(a,'verify_inputs',return_value={}):
            self.reject(lambda:a.plan_for('/repo','C001'))
        plan['profile']='PUBLIC';r=plan['request'];r.update({'class':'PACKAGE','url':'https://files.pythonhosted.org/x.whl',
             'packageName':'unknown','version':'1','expectedSHA256':'0'*64})
        def rd(root,rel):return json.dumps({'packages':{}} if rel.endswith('CLOSURE_PACKAGE_REGISTRY.json') else plan).encode()
        with patch.object(a,'read',side_effect=rd),patch.object(a,'verify_inputs',return_value={}):self.reject(lambda:a.plan_for('/repo','C001'))
    def test_receipt_proof_source_and_native_tampering(self):
        # Adversarial input changes under an otherwise valid synthetic receipt.
        proof=b'public document https://www.tiingo.com/tos/'
        plan=copy.deepcopy(self.plan);plan['request']['sourceEvidence']={'kind':'literal','sha256':a.sha(proof)}
        with tempfile.TemporaryDirectory(dir='/work') as d:
            root=Path(d);st=root.stat()
            receipt={'batch':'C001','jobId':self.job,'profile':'PUBLIC','mode':'fixture',
                'planSHA256':a.sha(a.read('/repo',a.paths('C001'))),'request':plan['request'],
                'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},
                'sources':{rel:a.sha(a.read('/repo',rel)) for rel in a.SOURCES},
                'extraInputs':{},'credentialBinding':{'fingerprint':a.sha(a.PUBLIC_FD)}}
            def write(r,body=proof,alter_gate=False):
                raw=json.dumps(r).encode();gate={'jobId':r['jobId'],'batch':'C001','approved':False,'receiptSHA256':a.sha(raw)}
                if alter_gate:gate['approved']=True
                for name,data in [('receipt.json',raw),('gate.json',json.dumps(gate).encode()),('proof.raw',body)]:
                    p=root/name;p.write_bytes(data);p.chmod(0o600)
            env={'FAMS_QQQ_CLOSURE_SCOPE':'fixture','FAMS_RESEARCH_SANDBOX':'qqq-tiingo-fixture-v1'}
            with patch.dict(os.environ,env),patch.object(a,'plan_for',return_value=plan):
                write(receipt);self.assertEqual(a.verify('C001',work=d,repo='/repo'),receipt)
                mutations=[lambda r:r.update(planSHA256='0'*64),
                    lambda r:r['nativeIdentity'].update(inode=st.st_ino+1),
                    lambda r:r['credentialBinding'].update(fingerprint='0'*64),
                    lambda r:r['sources'].update({a.SOURCES[0]:'0'*64}),
                    lambda r:r['sources'].pop(a.SOURCES[0]),
                    lambda r:r['extraInputs'].update({'unapproved':'0'*64})]
                for mutate in mutations:
                    r=copy.deepcopy(receipt);mutate(r);write(r);self.reject(lambda:a.verify('C001',work=d,repo='/repo'))
                write(receipt,alter_gate=True);self.reject(lambda:a.verify('C001',work=d,repo='/repo'))
                write(receipt,body=b'tampered');self.reject(lambda:a.verify('C001',work=d,repo='/repo'))
                write(receipt);(root/'proof.raw').chmod(0o644);self.reject(lambda:a.verify('C001',work=d,repo='/repo'))
    def test_public_tls_wire_and_private_dns(self):
        sent=[];closed=[]
        class Sock:
            def settimeout(self,t):pass
            def connect(self,addr):pass
            def sendall(self,data):sent.append(data)
            def close(self):closed.append('socket')
            def version(self):return 'TLSv1.3'
        class Context:
            import ssl
            check_hostname=True;verify_mode=ssl.CERT_REQUIRED
            def wrap_socket(self,sock,server_hostname):return sock
        class Response:
            status=200
            def __init__(self,sock):self.done=False
            def begin(self):pass
            def getheaders(self):return [('content-length','2')]
            def read(self,n):
                if self.done:return b''
                self.done=True;return b'{}'
            def close(self):closed.append('response')
        def resolver(host,port,**kw):return [(socket.AF_INET,socket.SOCK_STREAM,0,'',('8.8.8.8',443))]
        transport=DocumentTLS([self.r],resolver=resolver,make_socket=lambda *args:Sock(),context=Context(),response_factory=Response)
        status,headers,body=transport(self.r);self.assertEqual(b''.join(body),b'{}');self.assertEqual(status,200)
        self.assertNotIn(b'Authorization:',sent[0]);self.assertNotIn(a.PUBLIC_FD,sent[0]);self.assertIn('response',closed)
        self.reject(lambda:transport(self.r))
        def private(host,port,**kw):return [(socket.AF_INET,socket.SOCK_STREAM,0,'',('127.0.0.1',443))]
        bad=DocumentTLS([self.r],resolver=private,make_socket=lambda *args:Sock(),context=Context(),response_factory=Response)
        self.reject(lambda:bad(self.r));self.assertEqual(len(sent),1)
        class BadHeader(Response):
            def getheaders(self):return [('content-length','\x01')]
        for response_type,expected in [(BadHeader,'FAILED'),(Response,'RAW_CAPTURED_UNQUALIFIED')]:
            with self.subTest(response=response_type.__name__),tempfile.TemporaryDirectory(dir='/work') as d:
                token=Path(d)/'public';token.write_bytes(a.PUBLIC_FD);token.chmod(0o600)
                fd=os.open(token,os.O_RDONLY);st=os.fstat(fd)
                binding={'fingerprint':a.sha(a.PUBLIC_FD),'identity':{'device':st.st_dev,'inode':st.st_ino,
                    'mode':stat.S_IMODE(st.st_mode),'nlink':st.st_nlink}}
                before=closed.count('response')
                def factory(secret):return PublicTransport(self.r,resolver=resolver,make_socket=lambda *args:Sock(),
                                    context=Context(),response_factory=response_type)
                with patch.dict(os.environ,{'FAMS_RESEARCH_SANDBOX':'qqq-tiingo-fixture-v1'}):
                    result=capture(fd,self.r,str(Path(d)/'out'),factory,binding=binding,mode='fixture')
                self.assertEqual(result['state'],expected)
                if expected=='FAILED':self.assertEqual(result['error'],'HEADER_SCHEMA')
                self.assertGreater(closed.count('response'),before)
                with self.assertRaises(OSError):os.fstat(fd)

if __name__=='__main__':unittest.main(verbosity=2)
