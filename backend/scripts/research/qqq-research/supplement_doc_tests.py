"""Synthetic controls for the new fixed Dnnn metadata/purpose/budget boundary."""
import copy
import json
import os
import socket
import ssl
from types import SimpleNamespace
import subprocess
import sys
import unittest
from pathlib import Path
from supplement_doc_authority import (BASE,AUTH,SOURCES,authorization_inputs,batch_paths,digest,
                                      fixed_requests,regular,validate_plan,verify)
from supplement_doc_capture import capture, DocumentTLS

BATCH='D001'


class DocumentBatchControls(unittest.TestCase):
    def inputs(self):return authorization_inputs('/repo',BATCH)

    def test_legacy_original_subdomain_and_published_distribution_identity(self):
        def legacy(inputs):
            p=json.loads(inputs[batch_paths(BATCH)['PLAN']])
            row=p['requests'][0]
            row.update(url='https://dng-api.invesco.com/cache/v1/accounts/en_US/shareclasses/46090E103/distribution?idType=cusip&productType=ETF',
                       budgetTrack='legacy_official',purpose='fund_actions',symbol='QQQ',
                       issuerBinding={'symbol':'QQQ','cusip':'46090E103','identifierType':'cusip','locale':'en_US',
                                      'rawSha256':'77dd224676a02d3d9047ec414af53a27cefde11b3aeabe090f3e3035baf1af01'})
            inputs[batch_paths(BATCH)['PLAN']]=json.dumps(p).encode()
            return p
        inputs=self.inputs();p=legacy(inputs)
        self.assertEqual(validate_plan(inputs,BATCH)[1]['tracks']['legacy_official'],2)
        for change in ('new-track','lookalike','price-endpoint','wrong-cusip'):
            inputs=self.inputs();p=legacy(inputs);row=p['requests'][0]
            if change=='new-track':row['budgetTrack']='consolidated_document'
            elif change=='lookalike':row['url']=row['url'].replace('.invesco.com/','.invesco.com.evil.example/')
            elif change=='price-endpoint':row['url']=row['url'].replace('/distribution?','/prices?')
            else:row['issuerBinding']['cusip']='000000000'
            inputs[batch_paths(BATCH)['PLAN']]=json.dumps(p).encode()
            with self.subTest(change=change),self.assertRaises(ValueError):validate_plan(inputs,BATCH)

    def test_wire_request_target_exact_with_and_without_query(self):
        for suffix in ('','?x=1'):
            sent=[]
            sock=SimpleNamespace(settimeout=lambda v:None,connect=lambda a:None,
                                 sendall=lambda b:sent.append(b),close=lambda:None,version=lambda:'TLSv1.3')
            ctx=SimpleNamespace(check_hostname=True,verify_mode=ssl.CERT_REQUIRED,
                                wrap_socket=lambda raw,server_hostname:sock)
            response=SimpleNamespace(status=200,begin=lambda:None,getheaders=lambda:[],read=lambda n:b'',close=lambda:None)
            request={'url':'https://www.nasdaq.com/market-activity/quotes/historical'+suffix,'id':'wire'}
            transport=DocumentTLS([request],resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))],
                                  make_socket=lambda *a:sock,context=ctx,response_factory=lambda s:response)
            status,headers,chunks=transport(request);self.assertEqual(b''.join(chunks),b'')
            self.assertEqual(sent[0].split(b'\r\n')[0],('GET /market-activity/quotes/historical'+suffix+' HTTP/1.1').encode())

    def mutated_plan(self,change):
        inputs=self.inputs();key=batch_paths(BATCH)['PLAN'];plan=json.loads(inputs[key]);change(plan)
        inputs[key]=json.dumps(plan).encode();return inputs

    def test_plan_scope_positive_and_url_track_negatives(self):
        plan,reservation=validate_plan(self.inputs(),BATCH)
        self.assertEqual(reservation['tracks'],{'consolidated_document':3,'legacy_official':1,'fixed_official':0})
        self.assertEqual(len(plan['requests']),4)
        for url in ('https://not-official.example/report.pdf','https://invesco.com.evil.example/report.pdf',
                    'https://api.nasdaq.com/api/quote/QQQ/historical','https://www.invesco.com/account/login',
                    'https://www.invesco.com/a?token=secret','https://user@www.invesco.com/a',
                    'http://www.invesco.com/a','https://127.0.0.1/a'):
            inputs=self.mutated_plan(lambda p:p['requests'][0].update(url=url))
            with self.subTest(url=url),self.assertRaises(ValueError):validate_plan(inputs,BATCH)
        inputs=self.mutated_plan(lambda p:p['requests'][1].update(budgetTrack='legacy_official'))
        with self.assertRaises(ValueError):validate_plan(inputs,BATCH)
        inputs=self.mutated_plan(lambda p:p.update(requests=p['requests']*2,maximumGET=8))
        with self.assertRaises(ValueError):validate_plan(inputs,BATCH)
        inputs=self.mutated_plan(lambda p:p['requests'][0].update(url='https://raw.githubusercontent.com/gerrymanoim/exchange_calendars/main/LICENSE'))
        with self.assertRaises(ValueError):validate_plan(inputs,BATCH)
        inputs=self.inputs();p=json.loads(inputs[batch_paths(BATCH)['PLAN']]);scope=json.loads(inputs[BASE+'84_CONSOLIDATED_SUPPLEMENT_SCOPE.json'])
        p['requests']=[dict(p['requests'][0],id='CODE-LICENSE',url=scope['githubCalendarSource']['urls'][-1],purpose='license')]
        p.update(maximumGET=1,maximumBodyBytes=8388608);inputs[batch_paths(BATCH)['PLAN']]=json.dumps(p).encode()
        self.assertEqual(validate_plan(inputs,BATCH)[1]['tracks']['consolidated_document'],1)

    def test_fixed_seven_exception_and_registry_budget_guards(self):
        inputs=self.inputs();scope=json.loads(inputs[BASE+'31_OFFICIAL_DOCUMENT_SCOPE.json'])
        p=json.loads(inputs[batch_paths(BATCH)['PLAN']]);p['requests']=[dict(p['requests'][0],id='FIXED-HSBC',url=scope['fixedGET'][0]['url'],purpose='terms',budgetTrack='fixed_official')]
        p.update(maximumGET=1,maximumBodyBytes=8388608);inputs[batch_paths(BATCH)['PLAN']]=json.dumps(p).encode()
        self.assertEqual(validate_plan(inputs,BATCH)[1]['tracks']['fixed_official'],1)
        p['requests'][0]['url']='https://www.hsbc.com.hk/not-an-original-page'
        inputs[batch_paths(BATCH)['PLAN']]=json.dumps(p).encode()
        with self.assertRaises(ValueError):validate_plan(inputs,BATCH)
        inputs=self.inputs();ledger=json.loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        first=json.loads(inputs[batch_paths(BATCH)['PLAN']])['requests'][0]
        ledger['documentRequestRegistry']=[{'id':'previous-name','url':first['url'],'batchId':'D000','state':'consumed'}]
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(ledger).encode()
        with self.assertRaises(ValueError):validate_plan(inputs,BATCH)
        inputs=self.inputs();ledger=json.loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        ledger['discoveredOfficialGET']['consumed']=24;ledger['discoveredOfficialGET']['remaining']=0
        ledger['discoveredOfficialGET']['consolidatedSupplement'].update(consumed=12,remaining=0)
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(ledger).encode()
        with self.assertRaises(ValueError):validate_plan(inputs,BATCH)
        with self.assertRaises(ValueError):batch_paths('../../outside')

    def test_raw_capture_fixed_list_partial_and_first_error(self):
        requests=fixed_requests('/repo',BATCH);calls=[]
        def send(row):calls.append(row['id']);return 200,{},iter([b'not parsed as HTML or JSON'])
        result=capture('/work/doc-positive',requests,send,BATCH)
        self.assertEqual(result['status'],'captured');self.assertFalse(result['remoteBodyParsed'])
        self.assertEqual(len(calls),4)
        altered=copy.deepcopy(requests);altered[0]['url']='https://www.invesco.com/not-root-frozen'
        with self.assertRaises(ValueError):capture('/work/doc-url-drift',altered,send,BATCH)
        with self.assertRaises(ValueError):capture('/work/doc-extra',requests+[requests[0]],send,BATCH)
        def partial(row):
            def chunks():yield b'partial';raise TimeoutError('synthetic timeout')
            return 200,{},chunks()
        result=capture('/work/doc-partial',requests,partial,BATCH)
        self.assertEqual(len(result['requests']),1);self.assertEqual(result['status'],'stopped')
        self.assertEqual(result['requests'][0]['sha256'],digest(b'partial'))
        result=capture('/work/doc-error',requests,lambda r:(404,{'location':'https://evil.example/'},iter([b'error'])),BATCH)
        self.assertEqual(len(result['requests']),1);self.assertEqual(result['status'],'stopped')
        self.assertEqual(result['requests'][0]['headers']['location'],'https://evil.example/')
        result=capture('/work/doc-body-overflow',requests,
                       lambda r:(200,{},iter([b'x'*(r['maxBodyBytes']+1)])),BATCH)
        self.assertEqual(result['status'],'stopped');self.assertEqual(len(result['requests']),1)
        self.assertEqual(result['totalBytes'],requests[0]['maxBodyBytes'])

    def fixture(self,name):
        repo,work=Path('/work')/('doc-repo-'+name),Path('/work')/('doc-job-'+name)
        repo.mkdir();work.mkdir()
        for rel,data in self.inputs().items():
            p=repo/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
        for rel in SOURCES:
            p=repo/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(regular('/repo',rel))
        key=BASE+'34_CAMPAIGN_NETWORK_LEDGER.json';ledger=json.loads((repo/key).read_text())
        ledger['discoveredOfficialGET'].update(reserved=4,reservedJobId=work.name)
        ledger['discoveredOfficialGET']['consolidatedSupplement'].update(reserved=3,reservedJobId=work.name)
        ledger['fixedOfficialGET'].update(reserved=0,reservedJobId=None)
        (repo/key).write_text(json.dumps(ledger))
        inputs=authorization_inputs(repo,BATCH);plan,reservation=validate_plan(inputs,BATCH);paths=batch_paths(BATCH);st=work.stat()
        r={'approved':True,'batchId':BATCH,'jobId':work.name,'stage':'QQQ-1','attempt':'C0','maxRequests':4,
           'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'userDecisionEvidence':'SYNTHETIC_ONLY',
           'requests':plan['requests'],'budgetReservation':reservation,
           'sources':{p:digest(regular(repo,p)) for p in SOURCES},'plans':{p:digest(v) for p,v in inputs.items()}}
        (repo/paths['RECEIPT']).write_text(json.dumps(r))
        (repo/paths['GATE']).write_text(json.dumps({'status':'USER_AUTHORIZED_SUPPLEMENT_DOCUMENT_GET','batchId':BATCH,
             'jobId':work.name,'receiptSha256':digest((repo/paths['RECEIPT']).read_bytes())}))
        return repo,work

    def test_authority_bootstrap_drift_native_and_replay(self):
        repo,work=self.fixture('positive');verify(repo,BATCH,work.name,work)
        script=Path('/repo/scripts/research-qqq-supplement-docs-sandbox.sh').read_text()
        bootstrap=script.split("<<'SUPPLEMENT_DOC_FREEZE'\n",1)[1].split('\nSUPPLEMENT_DOC_FREEZE',1)[0]
        result=subprocess.run([sys.executable,'-I','-S','-B','-',str(repo),str(work),work.name,'live',BATCH],
                              input=bootstrap.encode(),capture_output=True)
        self.assertEqual(result.returncode,0,result.stderr.decode());verify(work/'snapshot',BATCH,work.name,work)
        result=subprocess.run([sys.executable,'-I','-S','-B','-',str(repo),str(work),work.name,'live',BATCH],
                              input=bootstrap.encode(),capture_output=True)
        self.assertNotEqual(result.returncode,0)
        other=Path('/work/doc-other');other.mkdir()
        with self.assertRaises(ValueError):verify(repo,BATCH,work.name,other)
        for name,rel in [('auth',AUTH),('baseline',BASE+'87_AUTHORIZATION_BASELINE_LEDGER.json'),('plan',batch_paths(BATCH)['PLAN'])]:
            repo,work=self.fixture(name);(repo/rel).write_text('{}')
            with self.assertRaises((ValueError,KeyError)):verify(repo,BATCH,work.name,work)


if __name__=='__main__':
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise RuntimeError('offline sandbox required')
    unittest.main(verbosity=2)
