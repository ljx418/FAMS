"""Targeted offline controls for official adapter; not source acceptance."""
import copy
import hashlib
import json
import socket
import ssl
import subprocess
import sys
import unittest
from pathlib import Path
from official_capture import capture,fixed_requests,verify,SOURCES,PLANS,BASE,OfficialTLS


class Sock:
    def __init__(self):self.closed=False;self.sent=b''
    def settimeout(self,value):pass
    def connect(self,address):pass
    def sendall(self,data):self.sent+=data
    def close(self):self.closed=True
    def version(self):return 'TLSv1.3'

class Context:
    check_hostname=True;verify_mode=ssl.CERT_REQUIRED
    def wrap_socket(self,sock,server_hostname):self.host=server_hostname;return sock

class Response:
    status=200
    def __init__(self,sock):self.done=False
    def begin(self):pass
    def getheaders(self):return [('Content-Type','text/html')]
    def read(self,size):
        if self.done:return b''
        self.done=True;return b'<html/>'
    def close(self):pass


class OfficialControls(unittest.TestCase):
    def test_fixed_three_raw_documents_and_replay(self):
        calls=[]
        def send(request):calls.append(request);return 200,{'Set-Cookie':'SECRET'},iter([b'<html>not json</html>'])
        root=Path('/work/doc-positive');r=capture(root,fixed_requests(),send)
        self.assertEqual(r['status'],'captured');self.assertEqual(len(calls),3)
        for i in range(3):
            self.assertEqual(hashlib.sha256((root/f'{i}.raw').read_bytes()).hexdigest(),r['requests'][i]['sha256'])
        self.assertNotIn('SECRET',(root/'capture.json').read_text())
        with self.assertRaises(FileExistsError):capture(root,fixed_requests(),send)
        self.assertEqual(len(calls),3)

    def test_request_drift_before_dispatch(self):
        for i,key in enumerate(('url','method','retry')):
            requests=copy.deepcopy(fixed_requests());requests[0][key]='invalid'
            calls=[]
            with self.assertRaises(ValueError):capture('/work/drift-'+str(i),requests,lambda r:calls.append(r))
            self.assertEqual(calls,[])

    def test_independent_http_errors_and_429_stop(self):
        for status in (301,403,429):
            calls=[]
            def send(request):calls.append(request);return status,{},iter([b'error-body'])
            root=Path('/work/status-'+str(status));r=capture(root,fixed_requests(),send)
            self.assertEqual(len(calls),1 if status==429 else 3)
            self.assertEqual(r['status'],'stopped_http429' if status==429 else 'partial')
            self.assertEqual((root/'0.raw').read_bytes(),b'error-body')

    def test_partial_byte_and_deadline(self):
        def send(request):
            def body():yield b'partial';raise TimeoutError('synthetic')
            return 200,{},body()
        root=Path('/work/partial-doc');r=capture(root,fixed_requests(),send)
        self.assertEqual(r['status'],'partial')
        self.assertEqual(r['requests'][0]['sha256'],hashlib.sha256(b'partial').hexdigest())
        huge=b'a'*(4*1024*1024+1)
        r=capture('/work/huge-doc',fixed_requests(),lambda request:(200,{},iter([huge])))
        self.assertEqual(r['totalBytes'],3*4*1024*1024)
        self.assertTrue(all(x['state']=='failed' for x in r['requests']))
        now=[0]
        def late(request):now[0]+=31;return 200,{},iter([b'x'])
        r=capture('/work/late-doc',fixed_requests(),late,clock=lambda:now[0]);self.assertEqual(r['status'],'partial')

    def test_transport_host_sni_and_budget(self):
        sockets=[];hosts=[];context=Context()
        def factory(*args):s=Sock();sockets.append(s);return s
        def resolver(host,port,**kwargs):hosts.append(host);return [(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))]
        transport=OfficialTLS(resolver=resolver,make_socket=factory,context=context,response_factory=Response)
        for request in fixed_requests():
            status,headers,chunks=transport(request);self.assertEqual(b''.join(chunks),b'<html/>')
            self.assertIn(('Host: '+context.host).encode(),sockets[-1].sent)
        self.assertEqual(hosts,['www.ssga.com','www.nasdaqtrader.com','www.nasdaqtrader.com'])
        self.assertEqual((transport.requests,transport.dns,transport.tcp),(3,3,3))
        with self.assertRaises(ValueError):transport(fixed_requests()[0])
        self.assertTrue(all(s.closed for s in sockets))

    def fixture(self,name):
        repo=Path('/work')/('official-repo-'+name);repo.mkdir()
        work=Path('/work')/('official-job-'+name);work.mkdir()
        for rel in SOURCES|PLANS:
            p=repo/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes((Path('/repo')/rel).read_bytes())
        sha=lambda rel:hashlib.sha256((repo/rel).read_bytes()).hexdigest()
        st=work.stat()
        r={'approved':True,'jobId':work.name,'stage':'QQQ-1','attempt':'C0','maxRequests':3,'userDecisionEvidence':'SYNTHETIC_TEST_ONLY','nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'sources':{p:sha(p) for p in SOURCES},'plans':{p:sha(p) for p in PLANS},'budgetReservation':{'budgetClass':'discoveredOfficialGET','count':3,'requestIds':[x['id'] for x in fixed_requests()]}}
        receipt=repo/(BASE+'42_OFFICIAL_FILE_RECEIPT.json');receipt.write_text(json.dumps(r))
        gate=repo/(BASE+'42_OFFICIAL_FILE_GATE.json');gate.write_text(json.dumps({'status':'USER_AUTHORIZED_OFFICIAL_DOCUMENT_GET','jobId':work.name,'receiptSha256':hashlib.sha256(receipt.read_bytes()).hexdigest()}))
        return repo,work

    def test_authority_source_root_and_receipt(self):
        repo,work=self.fixture('authority');verify(repo,work.name,work)
        with self.assertRaises(ValueError):verify(repo,'other-job',work)
        wrong=Path('/work/official-wrong-root');wrong.mkdir()
        with self.assertRaises(ValueError):verify(repo,work.name,wrong)
        source=repo/'backend/scripts/research/qqq-research/official_capture.py';source.write_text('tamper')
        with self.assertRaises(ValueError):verify(repo,work.name,work)
        repo,work=self.fixture('receipt')
        (repo/(BASE+'42_OFFICIAL_FILE_RECEIPT.json')).write_text('{}')
        with self.assertRaises(ValueError):verify(repo,work.name,work)
        with self.assertRaises(FileNotFoundError):verify('/work/no-authority',work.name,work)

    def test_private_dns_before_socket(self):
        sockets=[]
        t=OfficialTLS(resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('127.0.0.1',443))],
                      make_socket=lambda *a:sockets.append(a),context=Context())
        with self.assertRaises(ValueError):t(fixed_requests()[0])
        self.assertEqual(sockets,[])
        self.assertEqual(t.audit[0]['stage'],'dns')

    def test_actual_bootstrap_source_drift_rejected(self):
        repo,work=self.fixture('bootstrap-drift')
        for manifest in ('30_CAMPAIGN_PROPOSAL_MANIFEST.json','SCHEME_C_FROZEN_MANIFEST.json'):
            original=Path('/repo')/(BASE+manifest)
            at=repo/(BASE+manifest);at.parent.mkdir(parents=True,exist_ok=True);at.write_bytes(original.read_bytes())
            for item in json.loads(original.read_text())['files']:
                target=repo/item['path'];target.parent.mkdir(parents=True,exist_ok=True)
                target.write_bytes((Path('/repo')/item['path']).read_bytes())
        (repo/'backend/scripts/research/qqq-research/official_capture.py').write_text('source drift')
        script=Path('/repo/scripts/research-qqq-official-documents-sandbox.sh').read_text()
        bootstrap=script.split("<<'OFFICIAL_FREEZE'\n",1)[1].split('\nOFFICIAL_FREEZE',1)[0]
        result=subprocess.run([sys.executable,'-I','-S','-B','-',str(repo),str(work),work.name,'live'],
                              input=bootstrap.encode(),capture_output=True)
        self.assertNotEqual(result.returncode,0)
        self.assertFalse((work/'snapshot').exists())

    def test_actual_missing_gate_preflight(self):
        r=subprocess.run(['bash','/repo/scripts/research-qqq-official-documents-sandbox.sh','qqq-official-c0-no-gate'],capture_output=True)
        self.assertNotEqual(r.returncode,0);self.assertIn(b'42_OFFICIAL_FILE_GATE.json',r.stderr)


if __name__=='__main__':unittest.main(verbosity=2)
