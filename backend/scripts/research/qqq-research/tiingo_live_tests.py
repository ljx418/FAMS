"""Decisive offline controls for the new relay; synthetic credentials only."""
import copy
import json
import os
from pathlib import Path
import socket
import ssl
import tempfile
import time
import unittest
from unittest.mock import patch

import tiingo_live_authority as authority
import tiingo_live_capture as relay
from tiingo_live_readback import metadata, observation

TOKEN = b'synthetic_test_token_9876543210'

class Controls(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work'); self.root = Path(self.tmp.name)
        self.key = self.root/'key'; self.key.write_bytes(TOKEN); self.key.chmod(0o600)
        s = self.key.stat()
        self.binding = {'fingerprint': authority.sha(TOKEN), 'identity':
                        {'device': s.st_dev, 'inode': s.st_ino, 'mode': 0o600, 'nlink': 1}}
        self.request = authority.fixed_request('T001')
        self.env = patch.dict(os.environ, {'FAMS_RESEARCH_SANDBOX': 'qqq-tiingo-fixture-v1'})
        self.env.start()

    def tearDown(self):
        self.env.stop(); self.tmp.cleanup()

    def capture(self, status=200, headers=None, chunks=None, binding=None):
        class Transport:
            def __call__(self, request):
                return status, headers or {}, iter(chunks if chunks is not None else [b'{}'])
            def close(self): pass
        self.secret = None
        def factory(secret): self.secret = secret; return Transport()
        return relay.capture(os.open(self.key, os.O_RDONLY), self.request, self.root/'output', factory,
                             binding=binding or self.binding, mode='fixture')

    def test_capture_success_closed_private(self):
        r = self.capture(); self.assertEqual(r['state'], 'RAW_CAPTURED_UNQUALIFIED')
        self.assertFalse(self.secret._value)
        self.assertEqual((self.root/'output/response.raw').stat().st_mode & 0o777, 0o600)

    def test_capture_falsifications(self):
        cases = [(403, {}, [b'no'], 'HTTP_NOT_200'), (429, {}, [b'quota'], 'HTTP_NOT_200'),
                 (200, {'content-length': '2'}, [b'x'], 'CONTENT_LENGTH'),
                 (200, {'content-encoding': 'gzip'}, [b'x'], 'COMPRESSED_RESPONSE'),
                 (200, {}, [b'x'*4194305], 'BODY_LIMIT'),
                 (200, {}, [TOKEN[:10], TOKEN[10:]], 'SENSITIVE_RESPONSE_OMITTED'),
                 (200, {'content-type': TOKEN.decode()}, [b'{}'], 'SENSITIVE_RESPONSE_OMITTED')]
        for i, (status, h, b, err) in enumerate(cases):
            with self.subTest(case=i):
                if (self.root/'output').exists():
                    import shutil; shutil.rmtree(self.root/'output')
                result = self.capture(status, h, b)
                self.assertEqual(result['state'], 'FAILED'); self.assertEqual(result['error'], err)
                self.assertFalse(self.secret._value)
                for p in (self.root/'output').iterdir(): self.assertNotIn(TOKEN, p.read_bytes())

    def test_bad_binding_closes_fd(self):
        b = copy.deepcopy(self.binding); b['identity']['inode'] += 1
        fd = os.open(self.key, os.O_RDONLY)
        with self.assertRaises(Exception):
            relay.capture(fd, self.request, self.root/'output', lambda _: None, binding=b, mode='fixture')
        with self.assertRaises(OSError): os.fstat(fd)
        self.assertFalse((self.root/'output').exists())

    def test_wrong_fingerprint_no_factory(self):
        b = copy.deepcopy(self.binding); b['fingerprint'] = '0'*64
        calls = []
        r = relay.capture(os.open(self.key, os.O_RDONLY), self.request, self.root/'output',
                          lambda _: calls.append(1), binding=b, mode='fixture')
        self.assertEqual(r['state'], 'FAILED'); self.assertEqual(calls, [])

    def test_disk_failure_still_closes_secret(self):
        with patch.object(relay, 'write_private', side_effect=OSError(TOKEN.decode())):
            with self.assertRaisesRegex(relay.BoundaryError, '^CAPTURE_PERSISTENCE_FAILURE$'):
                self.capture()
        self.assertFalse(self.secret._value)

    def test_wire_and_transport(self):
        secret = relay.SecretFD(os.open(self.key, os.O_RDONLY))
        self.addCleanup(secret.close)
        wire = relay.wire(self.request, secret)
        self.assertTrue(wire.startswith(b'GET /tiingo/daily/qqq HTTP/1.1\r\n'))
        self.assertEqual(wire.count(TOKEN), 1)
        calls = []
        class Sock:
            def settimeout(self, n): pass
            def connect(self, a): calls.append(('connect', a))
            def sendall(self, b): calls.append(('send', len(b)))
            def close(self): pass
        class Context:
            check_hostname = True; verify_mode = ssl.CERT_REQUIRED
            def wrap_socket(self, raw, server_hostname):
                self.host = server_hostname; return raw
        class Response:
            status = 200
            def __init__(self, s): pass
            def begin(self): pass
            def getheaders(self): return [('Content-Length', '2')]
            def read(self, n):
                if getattr(self, 'done', False): return b''
                self.done = True; return b'{}'
            def close(self): pass
        def resolver(*a, **kw): return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 443))]
        transport = relay.LiveTLS(self.request, secret, resolver, lambda *a: Sock(), Response, Context())
        status, h, chunks = transport(self.request)
        self.assertEqual(b''.join(chunks), b'{}'); self.assertEqual(status, 200)
        with self.assertRaises(Exception): transport(self.request)
        self.assertEqual(sum(c[0]=='connect' for c in calls), 1)
        calls.clear()
        def mixed(*a, **kw): return resolver()+[(socket.AF_INET,socket.SOCK_STREAM,6,'',('127.0.0.1',443))]
        transport = relay.LiveTLS(self.request, secret, mixed, lambda *a: Sock(), Response, Context())
        with self.assertRaises(Exception): transport(self.request)
        self.assertEqual(calls, [])
        ctx = Context(); ctx.check_hostname = False
        with self.assertRaises(Exception): relay.LiveTLS(self.request,secret,resolver,Sock,Response,ctx)

    def test_authority_positive_and_negative(self):
        st = self.root.stat()
        r = {'mode': 'fixture', 'jobId':'test','batch':'T001','request':self.request,
             'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},
             'sources':{p:authority.sha(authority.read('/repo',p)) for p in authority.SOURCES}}
        def publish(candidate):
            raw = json.dumps(candidate).encode(); (self.root/'receipt.json').write_bytes(raw)
            (self.root/'gate.json').write_text(json.dumps({'jobId':'test','batch':'T001','approved':False,'receiptSHA256':authority.sha(raw)}))
            for p in ('receipt.json','gate.json'): (self.root/p).chmod(0o600)
        publish(r); self.assertEqual(authority.verify('T001',self.root)['mode'],'fixture')
        for field in ('batch','nativeIdentity','sources','request'):
            with self.subTest(field=field):
                bad=copy.deepcopy(r);bad[field]={} if field!='batch' else 'T002';publish(bad)
                with self.assertRaises(Exception): authority.verify('T001',self.root)
        publish(r)
        with patch.dict(os.environ,{'FAMS_RESEARCH_SANDBOX':'offline-v1'}):
            with self.assertRaises(Exception):authority.verify('T001',self.root)
        with self.assertRaises(Exception):authority.fixed_request('T019')
        with self.assertRaises(Exception):authority.prerequisites('/repo','T011')

    def test_live_authority_and_every_dependency(self):
        st = self.root.stat()
        sources = {p:authority.sha(authority.read('/repo',p)) for p in authority.SOURCES}
        ledger = {'budget':81,'reserved':1,'reservedJobId':'test','remaining':54,'events':[],
                  'tiingoLive':{'budget':19,'reserved':1,'reservedJobId':'test','remaining':18,'events':[]}}
        fact_raw = b'{"synthetic":true}'
        fact = {'path':authority.DOC+'SYNTHETIC_ONLY.json','sha256':authority.sha(fact_raw)}
        spec = authority.loads(authority.read('/repo',authority.DOC+'150_TIINGO_LIVE_REQUESTS.json'))['minimalGateContract']
        ready = {'status':'ACCEPTED_RELAY_READINESS','sources':sources}
        identity = {'status':'ACCEPTED_BOTH_METADATA','QQQ':fact,'SPY':fact}
        minimal = {'status':spec['status'],'checks':{n:True for n in spec['requiredChecks']},
                   'evidence':{n:[fact] for n in spec['requiredChecks']}}
        documents = {authority.DOC+'163_SPY_RECOVERY_RELAY_READINESS.json':ready,
                     authority.DOC+'34_CAMPAIGN_NETWORK_LEDGER.json':{'dataGET':ledger},
                     authority.DOC+'TIINGO_IDENTITY_BINDING.json':identity,
                     spec['receiptPath']:minimal}
        original_read = authority.read
        def mocked_read(root, relative):
            if str(root)=='/repo':
                if relative==fact['path']:return fact_raw
                if relative in documents:return json.dumps(documents[relative]).encode()
            return original_read(root,relative)
        def publish(batch):
            r={'mode':'live','jobId':'test','batch':batch,'request':authority.fixed_request(batch),
               'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'sources':sources}
            raw=json.dumps(r).encode();(self.root/'receipt.json').write_bytes(raw)
            (self.root/'gate.json').write_text(json.dumps({'jobId':'test','batch':batch,'approved':True,'receiptSHA256':authority.sha(raw)}))
            for p in ('receipt.json','gate.json'):(self.root/p).chmod(0o600)
        with patch.object(authority,'read',side_effect=mocked_read),patch.dict(os.environ,{'FAMS_RESEARCH_SANDBOX':'qqq-tiingo-live-v1'}):
            for batch in ('T001','T003','T011','R001'):
                publish(batch);self.assertEqual(authority.verify(batch,self.root)['mode'],'live')
            publish('T001')
            for target in (ledger,ledger['tiingoLive']):
                for key,bad in [('reserved',0),('reservedJobId','wrong'),('remaining',0),
                                ('events',[{'id':self.request['id']}])]:
                    with self.subTest(budget=key):
                        old=target[key];target[key]=bad
                        with self.assertRaises(Exception):authority.verify('T001',self.root)
                        target[key]=old
            gate_path=self.root/'gate.json';raw=gate_path.read_bytes()
            g=json.loads(raw);g['approved']=False;gate_path.write_text(json.dumps(g))
            with self.assertRaises(Exception):authority.verify('T001',self.root)
            gate_path.write_bytes(raw)
            publish('T003');identity['status']='PENDING'
            with self.assertRaises(Exception):authority.verify('T003',self.root)
            identity['status']='ACCEPTED_BOTH_METADATA'
            identity['QQQ']={'path':fact['path'],'sha256':'0'*64}
            with self.assertRaises(Exception):authority.verify('T003',self.root)
            identity['QQQ']=fact
            publish('T011')
            for name in spec['requiredChecks']:
                for bad in (False,None):
                    minimal['checks'][name]=bad
                    with self.assertRaises(Exception):authority.verify('T011',self.root)
                minimal['checks'][name]=True
                minimal['evidence'][name]=[]
                with self.assertRaises(Exception):authority.verify('T011',self.root)
                minimal['evidence'][name]=[{'path':fact['path'],'sha256':'0'*64}]
                with self.assertRaises(Exception):authority.verify('T011',self.root)
                minimal['evidence'][name]=[fact]
            self.assertEqual(authority.verify('T011',self.root)['mode'],'live')
            publish('R001')
            for target in (ledger,ledger['tiingoLive']):
                old=target['events'];target['events']=[{'id':'TG-METADATA-SPY-RECOVERY-ONE'}]
                with self.assertRaisesRegex(Exception,'REQUEST_ALREADY_USED'):
                    authority.verify('R001',self.root)
                target['events']=old
            ledger['budget']=80
            with self.assertRaisesRegex(Exception,'BUDGET_LIMIT'):authority.verify('R001',self.root)
            ledger['budget']=81
            self.assertEqual(authority.verify('R001',self.root)['request']['symbol'],'SPY')

    def test_recovery_mapping_and_authorization_pins(self):
        old=authority.loads(authority.read('/repo',authority.DOC+'150_TIINGO_LIVE_REQUESTS.json'))['requests']
        self.assertEqual(len(old),18)
        for batch,request in old.items():self.assertEqual(authority.fixed_request(batch),request)
        r=authority.fixed_request('R001')
        self.assertEqual(r['url'],'https://api.tiingo.com/tiingo/daily/spy')
        self.assertEqual(r['id'],'TG-METADATA-SPY-RECOVERY-ONE')
        self.assertEqual(r['maxBodyBytes'],4194304)
        with self.assertRaises(Exception):authority.fixed_request('R002')
        original=authority.read
        for relative in ('157_TIINGO_SPY_ONE_RECOVERY_PROPOSAL.json',
                         '160_SPY_RECOVERY_USER_AUTHORIZATION_RECEIPT.json',
                         '161_SPY_RECOVERY_DELTA_CONTRACT.md'):
            def changed(root,path):
                return b'{}' if path==authority.DOC+relative else original(root,path)
            with patch.object(authority,'read',side_effect=changed):
                with self.assertRaisesRegex(Exception,'FROZEN_CONTRACT'):authority.fixed_request('R001')

    def test_actual_alarm_deadline_and_cleanup(self):
        secret_holder=[]
        def slow_resolver(*a,**kw):time.sleep(.1);return []
        def factory(secret):
            secret_holder.append(secret)
            return relay.LiveTLS(self.request,secret,slow_resolver,
                                 lambda *a: self.fail('No TCP after DNS deadline'),None)
        real_deadline=relay.deadline
        with patch.object(relay,'deadline',side_effect=lambda _:real_deadline(.01)):
            r=relay.capture(os.open(self.key,os.O_RDONLY),self.request,self.root/'output',factory,
                            binding=self.binding,mode='fixture')
        self.assertEqual(r['error'],'TRANSPORT_FAILURE');self.assertFalse(secret_holder[0]._value)
        self.assertEqual(r['transportAudit'][0]['stage'],'dns')
        self.assertLess(r['elapsedSeconds'],1)
        self.assertTrue(r['captureStartedAt'].endswith('Z') and r['captureFinishedAt'].endswith('Z'))

    def test_partial_body_timeout_cleanup(self):
        closed=[];held=[]
        class Transport:
            def __call__(self,request):
                def chunks():
                    yield b'partial'
                    with relay.deadline(.01):time.sleep(.1)
                return 200,{},chunks()
            def close(self):closed.append(True)
        def factory(secret):held.append(secret);return Transport()
        r=relay.capture(os.open(self.key,os.O_RDONLY),self.request,self.root/'output',factory,
                        binding=self.binding,mode='fixture')
        self.assertEqual(r['state'],'FAILED');self.assertEqual(r['error'],'CAPTURE_FAILURE')
        self.assertEqual((self.root/'output/response.partial.raw').read_bytes(),b'partial')
        self.assertTrue(closed);self.assertFalse(held[0]._value)

    def test_metadata_positive_negative(self):
        m={'ticker':'qqq','name':'Invesco QQQ Trust Series 1','exchangeCode':'NASDAQ',
           'startDate':'1999-03-10','endDate':'2026-11-11'}
        self.assertTrue(metadata(m,'QQQ')['identityAccepted'])
        for key,value in [('ticker','QQQM'),('name','Invesco QQQ Trust extra'),('exchangeCode','LSE'),
                          ('currency','CNY'),('startDate','not-a-date')]:
            with self.subTest(key=key):
                bad=dict(m);bad[key]=value
                with self.assertRaises(Exception):metadata(bad,'QQQ')

    def test_price_falsifications(self):
        row={'date':'2014-01-02T00:00:00.000Z','open':10,'high':11,'low':9,'close':10,
             'volume':100,'adjOpen':10,'adjHigh':11,'adjLow':9,'adjClose':10,'adjVolume':100,
             'divCash':0,'splitFactor':1}
        request=authority.fixed_request('T003')
        self.assertEqual(observation([row],request)['rows'],1)
        for key,value in [('low',12),('open','NaN'),('volume',-1),('date','2016-01-02T00:00:00Z')]:
            bad=dict(row);bad[key]=value
            with self.assertRaises(Exception):observation([bad],request)
        with self.assertRaises(Exception):observation([row,row],request)
        with self.assertRaises(Exception):observation([],request)

if __name__=='__main__':
    unittest.main()
