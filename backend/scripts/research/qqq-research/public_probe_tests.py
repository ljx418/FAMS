"""Offline, bounded controls for the frozen public probe delta."""
import copy
import io
import json
import unittest
from pathlib import Path
from public_probe_authority import (AUTH,BASE,BINDING,FREEZE,PREFIX,SCOPE,SOURCES,
    authorization_inputs,batch_paths,canonical_url,digest,loads,regular,validate_plan,verify)
from public_probe_capture import capture,probe_wire

class PublicProbeControls(unittest.TestCase):
    def inputs(self,batch='P001'):return authorization_inputs('/repo',batch)

    def changed_plan(self,change):
        inputs=self.inputs();key=batch_paths('P001')['PLAN'];p=loads(inputs[key]);change(p)
        inputs[key]=json.dumps(p).encode();return inputs

    def test_fixed_batches_and_public_token_only(self):
        for batch,n in [('P001',2),('P002',2),('P003',1)]:
            plan,res=validate_plan(self.inputs(batch),batch)
            self.assertEqual(len(plan['requests']),n);self.assertEqual(res['priorProbeConsumed'],0)
        row=validate_plan(self.inputs(),'P001')[0]['requests'][0]
        wire=probe_wire(row)
        self.assertIn(b'GET /api/suggest/get?input=QQQ&type=14&token=D43BF722C8E33BDC906FB84D85E326E8&count=5 HTTP/1.1\r\n',wire)
        self.assertIn(b'Host: searchadapter.eastmoney.com\r\n',wire)
        self.assertIn(b'Referer: https://quote.eastmoney.com/\r\n',wire)
        self.assertIn(b'Accept-Encoding: identity\r\n',wire)
        self.assertTrue(wire.endswith(b'Connection: close\r\n\r\n'))
        for url in [row['url'].replace('D43BF722C8E33BDC906FB84D85E326E8','private'),
                    row['url'].replace('searchadapter.','searchapi.'),
                    'https://api.tiingo.com/tiingo/daily/qqq/prices?token=private',
                    'https://127.0.0.1/x','http://finance.sina.com.cn/x']:
            with self.subTest(url=url),self.assertRaises(ValueError):canonical_url(url)

    def test_fixed_url_header_method_and_denominator_negatives(self):
        bad_urls=('https://financialmodelingprep.com/stable/profile?symbol=QQQ',
                  'https://searchadapter.eastmoney.com.evil.example/api/suggest/get',
                  'https://searchadapter.eastmoney.com/api/suggest/get?callback=x',
                  'https://finance.sina.com.cn/staticdata/us/AAPL')
        for value in bad_urls:
            with self.assertRaises(ValueError):validate_plan(self.changed_plan(lambda p:p['requests'][0].update(url=value)),'P001')
        for key,value in [('method','POST'),('provider','fmp'),('maxBodyBytes',4194305)]:
            with self.assertRaises(ValueError):validate_plan(self.changed_plan(lambda p:p['requests'][0].update(**{key:value})),'P001')
        for headers in ({'Authorization':'Bearer secret'}, {'Accept-Encoding':'gzip'}, {'User-Agent':'x\r\nCookie: secret','Accept-Encoding':'identity'}):
            row=validate_plan(self.inputs(),'P001')[0]['requests'][0];row=copy.deepcopy(row);row['headers']=headers
            with self.assertRaises(ValueError):probe_wire(row)
        with self.assertRaises(ValueError):batch_paths('P005')
        with self.assertRaises(ValueError):loads('{"x":1,"x":2}')

    def binding_inputs(self):
        inputs=self.inputs();scope=loads(inputs[SCOPE]);key=batch_paths('P004')['PLAN']
        inputs[key]=regular('/repo',key)
        book=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']);market=book['dataGET'];new=market['publicProbe']
        for i,row in enumerate(scope['batches']['P001']):
            market['events'].append({'id':row['id'],'url':row['url'],'budgetTrack':'public_probe','state':'raw_bytes_captured_unqualified',
                                     'httpStatus':200,'bytes':100,'sha256':('a' if i==0 else 'b')*64})
        market.update(consumed=17,remaining=35);new.update(consumed=2,remaining=6,batchResults={'P001':{'status':'captured'}})
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
        binding={'sourceRequestId':'PRB-EM-QQQ-identity','rawSha256':'a'*64,'symbol':'QQQ','quoteId':'105.QQQ',
                 'market':'105','providerName':'纳指100ETF-Invesco','issuerEvidenceSha256':scope['identityBinding']['issuerEvidenceSha256'],
                 'reviewer':'Codex','sourceBatchId':'P001','sourceBatchStatus':'captured','providerContinuationAllowed':True}
        inputs[BINDING]=json.dumps(binding).encode();return inputs

    def test_P004_actual_binding_and_provider_failure_propagation(self):
        with self.assertRaises(ValueError):self.inputs('P004')
        inputs=self.binding_inputs();p,res=validate_plan(inputs,'P004')
        self.assertEqual(res['count'],3);self.assertTrue(all('secid=105.QQQ&' in r['url'] for r in p['requests']))
        for key,value in [('market','1'),('quoteId','106.QQQ'),('providerName','eastmoney'),('providerName','Invesco QQQ Trust+'),('symbol','QQQM'),
                          ('rawSha256','c'*64),('issuerEvidenceSha256','0'*64),('providerContinuationAllowed',False),('sourceBatchStatus','partial')]:
            trial=copy.deepcopy(inputs);b=loads(trial[BINDING]);b[key]=value;trial[BINDING]=json.dumps(b).encode()
            with self.subTest(key=key),self.assertRaises(ValueError):validate_plan(trial,'P004')
        for key,value in [('httpStatus',403),('state','failed'),('bytes',0),('error','partial')]:
            trial=copy.deepcopy(inputs);book=loads(trial[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
            book['dataGET']['events'][-1][key]=value;trial[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
            with self.subTest(key=key),self.assertRaises(ValueError):validate_plan(trial,'P004')
        trial=copy.deepcopy(inputs);book=loads(trial[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        book['dataGET']['publicProbe']['batchResults']={};trial[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
        with self.assertRaises(ValueError):validate_plan(trial,'P004')

    def test_current_budget_and_duplicate_URL(self):
        inputs=self.inputs();book=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        # One old identity with the same candidate URL must not permit a new ID.
        book['dataGET']['events'][0]['url']=loads(inputs[batch_paths('P001')['PLAN']])['requests'][0]['url']
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
        with self.assertRaises(ValueError):validate_plan(inputs,'P001')
        inputs=self.inputs();book=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']);book['dataGET']['publicProbe']['consumed']=1
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
        with self.assertRaises(ValueError):validate_plan(inputs,'P001')
        inputs=self.inputs();book=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']);book['dataGET']['licensedReplacement']['consumed']=1
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
        with self.assertRaises(ValueError):validate_plan(inputs,'P001')

    def test_capture_raw_partial_and_first_error(self):
        rows=validate_plan(self.inputs(),'P001')[0]['requests']
        good=capture('/work/probe-good',rows,lambda r:(200,{},iter([b'raw-probe'])),'P001')
        self.assertEqual(good['status'],'captured');self.assertFalse(good['remoteBodyParsed'])
        self.assertEqual(good['requests'][0]['budgetTrack'],'public_probe')
        def partial(row):
            def chunks():yield b'partial';raise TimeoutError('synthetic')
            return 200,{},chunks()
        result=capture('/work/probe-partial',rows,partial,'P001')
        self.assertEqual(len(result['requests']),1);self.assertEqual(result['requests'][0]['sha256'],digest(b'partial'))
        self.assertEqual(result['status'],'stopped')
        result=capture('/work/probe-http',rows,lambda r:(403,{},iter([b'denied'])),'P001')
        self.assertEqual(len(result['requests']),1);self.assertEqual(result['status'],'stopped')
        result=capture('/work/probe-overflow',rows,lambda r:(200,{},iter([b'x'*4194305])),'P001')
        self.assertEqual(result['totalBytes'],4194304);self.assertEqual(result['status'],'stopped')

    def make_repo(self,name):
        repo=Path('/work')/('probe-repo-'+name);work=Path('/work')/('probe-job-'+name);repo.mkdir();work.mkdir()
        for rel,data in self.inputs().items():
            target=repo/rel;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
        for rel in SOURCES:
            target=repo/rel;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(regular('/repo',rel))
        key=BASE+'34_CAMPAIGN_NETWORK_LEDGER.json';book=loads((repo/key).read_bytes())
        for item in (book['dataGET'],book['dataGET']['publicProbe']):item.update(reserved=2,reservedJobId=work.name)
        (repo/key).write_text(json.dumps(book));inputs=authorization_inputs(repo,'P001');p,res=validate_plan(inputs,'P001');paths=batch_paths('P001');st=work.stat()
        receipt={'approved':True,'batchId':'P001','jobId':work.name,'stage':'QQQ-1','attempt':'C0','maxRequests':2,
                 'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'userDecisionEvidence':'SYNTHETIC_TEST_ONLY',
                 'requests':p['requests'],'budgetReservation':res,'sources':{r:digest(regular(repo,r)) for r in SOURCES},
                 'plans':{r:digest(v) for r,v in inputs.items()}}
        (repo/paths['RECEIPT']).write_text(json.dumps(receipt));(repo/paths['GATE']).write_text(json.dumps({
            'status':'USER_AUTHORIZED_PUBLIC_SOURCE_PROBE','batchId':'P001','jobId':work.name,
            'receiptSha256':digest((repo/paths['RECEIPT']).read_bytes())}))
        return repo,work

    def test_authority_root_hash_and_snapshot_guards(self):
        repo,work=self.make_repo('positive');self.assertEqual(verify(repo,'P001',work.name,work)['maxRequests'],2)
        for name in ('auth','freeze','source','plan','native','budget','gate'):
            repo,work=self.make_repo(name);paths=batch_paths('P001')
            if name=='auth':(repo/AUTH).write_bytes(b'{}')
            elif name=='freeze':(repo/FREEZE).write_bytes(b'{}')
            elif name=='source':(repo/(PREFIX+'public_probe_capture.py')).write_bytes(b'wrong')
            elif name=='plan':
                p=loads((repo/paths['PLAN']).read_bytes());p['maximumGET']=1;(repo/paths['PLAN']).write_text(json.dumps(p))
            elif name=='native':
                r=loads((repo/paths['RECEIPT']).read_bytes());r['nativeIdentity']['inode']+=1
                (repo/paths['RECEIPT']).write_text(json.dumps(r));g=loads((repo/paths['GATE']).read_bytes())
                g['receiptSha256']=digest((repo/paths['RECEIPT']).read_bytes());(repo/paths['GATE']).write_text(json.dumps(g))
            elif name=='budget':
                key=BASE+'34_CAMPAIGN_NETWORK_LEDGER.json';b=loads((repo/key).read_bytes());b['dataGET']['publicProbe']['reserved']=0;(repo/key).write_text(json.dumps(b))
            else:(repo/paths['GATE']).write_bytes(b'{}')
            with self.subTest(name=name),self.assertRaises(ValueError):verify(repo,'P001',work.name,work)
        self.assertIn(Path('/repo/'+PREFIX+'public_probe_authority.py').read_text(),Path('/repo/scripts/research-qqq-public-probe-sandbox.sh').read_text())

if __name__=='__main__':
    folder=Path('/work/test-results');folder.mkdir(exist_ok=True)
    with (folder/'stdout-stderr.log').open('w') as log:
        r=unittest.TextTestRunner(stream=log,verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(PublicProbeControls))
    report={'status':'passed' if r.wasSuccessful() else 'failed','testGroups':r.testsRun,'failures':len(r.failures),'errors':len(r.errors),'networkRequests':0}
    (folder/'result.json').write_text(json.dumps(report,sort_keys=True)+'\n');print(json.dumps(report));raise SystemExit(not r.wasSuccessful())
