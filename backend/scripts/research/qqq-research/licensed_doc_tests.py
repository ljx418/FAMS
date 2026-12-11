"""Offline controls for the new document authorization delta; never public GETs."""
import copy
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from licensed_doc_authority import (AUTH,AUTH_SHA,BASE,PREFIX,SOURCES,authorization_inputs,
                                   batch_paths,digest,loads,regular,validate_plan,verify)
from licensed_doc_capture import capture

BATCH='L001'

class LicensedDocumentControls(unittest.TestCase):
    def inputs(self,batch=BATCH):return authorization_inputs('/repo',batch)

    def changed(self,change,batch=BATCH):
        inputs=self.inputs(batch);key=batch_paths(batch)['PLAN'];p=loads(inputs[key]);change(p)
        inputs[key]=json.dumps(p).encode();return inputs

    def test_six_exact_documents_and_new_baseline(self):
        for batch in ('L001','L002','L003'):
            inputs=self.inputs(batch);p,r=validate_plan(inputs,batch)
            self.assertEqual(len(p['requests']),2)
            self.assertEqual(r['budgetClass'],'licensedDocumentGET')
            self.assertEqual(r['priorDiscoveredConsumed'],15)
            self.assertEqual(r['priorLicensedConsumed'],0)
        current=loads(self.inputs()[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        baseline=loads(self.inputs()[BASE+'103_AUTHORIZATION_BASELINE_LEDGER.json'])
        self.assertEqual(current['discoveredOfficialGET']['budget'],34)
        self.assertEqual(baseline['discoveredOfficialGET']['budget'],24)

    def test_scope_schema_and_canonical_negatives(self):
        urls=('https://financialmodelingprep.com/stable/profile?symbol=QQQ',
              'https://api.tiingo.com/tiingo/daily/qqq/prices',
              'https://site.financialmodelingprep.com.evil.example/developer/docs',
              'https://site.financialmodelingprep.com/login',
              'https://site.financialmodelingprep.com/developer/docs?apiKey=secret',
              'https://site.financialmodelingprep.com/developer/docs?x=1&x=2',
              'https://site.financialmodelingprep.com/developer/%2e%2e/stable',
              'https://site.financialmodelingprep.com/developer/%250d',
              'https://user@site.financialmodelingprep.com/developer/docs',
              'http://site.financialmodelingprep.com/developer/docs','https://127.0.0.1/docs')
        for url in urls:
            with self.subTest(url=url),self.assertRaises(ValueError):
                validate_plan(self.changed(lambda p:p['requests'][0].update(url=url)),BATCH)
        for key,value in [('method','POST'),('budgetTrack','legacy_official'),('maxBodyBytes',8388609)]:
            with self.subTest(key=key),self.assertRaises(ValueError):
                validate_plan(self.changed(lambda p:p['requests'][0].update(**{key:value})),BATCH)
        with self.assertRaises(ValueError):
            validate_plan(self.changed(lambda p:p['requests'][0].update(url='https://data.sec.gov/submissions/CIK0000000001.json')),BATCH)
        with self.assertRaises(ValueError):batch_paths('../other')
        with self.assertRaises(ValueError):loads('{"x":1,"x":2}')

    def test_unreviewed_derived_link_and_actual_provenance(self):
        inputs=self.inputs();key=batch_paths(BATCH)['PLAN'];p=loads(inputs[key]);ledger=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        origin=ledger['documentRequestRegistry'][0]
        row={'id':'SYNTHETIC-DERIVED','method':'GET','url':'https://data.sec.gov/submissions/CIK0001067839-submissions-001.json',
             'purpose':'issuer_filing_index','maxBodyBytes':8388608,'budgetTrack':'licensed_document',
             'provenance':{'reviewer':'Codex','sourceRequestId':origin['id'],'sourceURL':origin['url'],
                           'sourceRawSha256':origin['sha256'],'linkLiteral':'https://data.sec.gov/submissions/CIK0001067839-submissions-001.json',
                           'symbol':'QQQ','cik':'0001067839','targetFact':'QQQ_EARLY_SPLIT'}}
        p.update(requests=[row],maximumGET=1,maximumBodyBytes=8388608);inputs[key]=json.dumps(p).encode()
        self.assertEqual(validate_plan(inputs,BATCH)[1]['count'],1)
        for mutate in ('missing','wrong_hash','wrong_literal','wrong_cik','wrong_ticker','failed_source'):
            changed=copy.deepcopy(inputs);plan=loads(changed[key]);proof=plan['requests'][0]['provenance']
            if mutate=='missing':plan['requests'][0].pop('provenance')
            elif mutate=='wrong_hash':proof['sourceRawSha256']='0'*64
            elif mutate=='wrong_literal':proof['linkLiteral']='https://evil.example/'
            elif mutate=='wrong_cik':proof['cik']='0000884394'
            elif mutate=='wrong_ticker':proof['symbol']='QQQM'
            else:
                book=loads(changed[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
                for collection in (book['documentRequestRegistry'],book['discoveredOfficialGET']['events']):
                    for item in collection:
                        if item['id']==origin['id']:item['httpStatus']=404
                changed[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
            changed[key]=json.dumps(plan).encode()
            with self.subTest(mutate=mutate),self.assertRaises(ValueError):validate_plan(changed,BATCH)

    def test_registry_and_current_not_historical_budget(self):
        inputs=self.inputs();book=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']);row=loads(inputs[batch_paths(BATCH)['PLAN']])['requests'][0]
        book['documentRequestRegistry'].append({'id':'SYNTHETIC-OLD-NAME','url':row['url'],'sha256':'a'*64})
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
        with self.assertRaises(ValueError):validate_plan(inputs,BATCH)
        inputs=self.inputs();book=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        for i in range(9):book['discoveredOfficialGET']['events'].append({'id':'SYNTHETIC-USED-'+str(i),'budgetTrack':'licensed_document'})
        book['discoveredOfficialGET'].update(consumed=24,remaining=10)
        book['discoveredOfficialGET']['licensedReplacement'].update(consumed=9,remaining=1)
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
        with self.assertRaisesRegex(ValueError,'exhausted'):validate_plan(inputs,BATCH)
        inputs=self.inputs();book=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        book['discoveredOfficialGET']['licensedReplacement'].update(consumed=1,remaining=9)
        inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']=json.dumps(book).encode()
        with self.assertRaises(ValueError):validate_plan(inputs,BATCH)

    def test_capture_partial_and_first_error(self):
        requests=validate_plan(self.inputs(),BATCH)[0]['requests']
        good=capture('/work/licensed-good',requests,lambda r:(200,{},iter([b'raw-no-parser'])),BATCH)
        self.assertEqual(good['status'],'captured');self.assertFalse(good['remoteBodyParsed'])
        with self.assertRaises(ValueError):capture('/work/licensed-drift',requests[::-1],lambda r:None,BATCH)
        def partial(row):
            def chunks():yield b'partial';raise TimeoutError('synthetic')
            return 200,{},chunks()
        result=capture('/work/licensed-partial',requests,partial,BATCH)
        self.assertEqual(len(result['requests']),1)
        self.assertEqual(result['requests'][0]['sha256'],digest(b'partial'))
        self.assertEqual(result['status'],'stopped')
        result=capture('/work/licensed-http',requests,lambda r:(403,{},iter([b'error'])),BATCH)
        self.assertEqual(len(result['requests']),1);self.assertEqual(result['status'],'stopped')
        result=capture('/work/licensed-overflow',requests,lambda r:(200,{},iter([b'x'*(r['maxBodyBytes']+1)])),BATCH)
        self.assertEqual(result['totalBytes'],8388608);self.assertEqual(result['status'],'stopped')

    def make_repo(self,name):
        repo=Path('/work')/('licensed-repo-'+name);work=Path('/work')/('licensed-job-'+name)
        repo.mkdir();work.mkdir()
        for rel,data in self.inputs().items():
            target=repo/rel;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
        for rel in SOURCES:
            target=repo/rel;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(regular('/repo',rel))
        key=BASE+'34_CAMPAIGN_NETWORK_LEDGER.json';book=loads((repo/key).read_bytes())
        for item in (book['discoveredOfficialGET'],book['discoveredOfficialGET']['licensedReplacement']):
            item.update(reserved=2,reservedJobId=work.name)
        (repo/key).write_text(json.dumps(book))
        inputs=authorization_inputs(repo,BATCH);p,reservation=validate_plan(inputs,BATCH);paths=batch_paths(BATCH);st=work.stat()
        receipt={'approved':True,'batchId':BATCH,'jobId':work.name,'stage':'QQQ-1','attempt':'C0','maxRequests':2,
                 'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'userDecisionEvidence':'SYNTHETIC_TEST_ONLY',
                 'requests':p['requests'],'budgetReservation':reservation,
                 'sources':{r:digest(regular(repo,r)) for r in SOURCES},'plans':{r:digest(v) for r,v in inputs.items()}}
        (repo/paths['RECEIPT']).write_text(json.dumps(receipt))
        (repo/paths['GATE']).write_text(json.dumps({'status':'USER_AUTHORIZED_LICENSED_DOCUMENT_GET',
             'batchId':BATCH,'jobId':work.name,'receiptSha256':digest((repo/paths['RECEIPT']).read_bytes())}))
        return repo,work

    def test_authority_receipt_source_native_and_bootstrap_guards(self):
        repo,work=self.make_repo('positive');self.assertEqual(verify(repo,BATCH,work.name,work)['maxRequests'],2)
        for name in ('auth','source','plan','native','gate','budget'):
            repo,work=self.make_repo(name);paths=batch_paths(BATCH)
            if name=='auth':(repo/AUTH).write_bytes(b'{}')
            elif name=='source':(repo/(PREFIX+'licensed_doc_capture.py')).write_bytes(b'tampered')
            elif name=='plan':
                key=paths['PLAN'];p=loads((repo/key).read_bytes());p['maximumGET']=1;(repo/key).write_text(json.dumps(p))
            elif name=='native':
                r=loads((repo/paths['RECEIPT']).read_bytes());r['nativeIdentity']['inode']+=1
                (repo/paths['RECEIPT']).write_text(json.dumps(r))
                gate=loads((repo/paths['GATE']).read_bytes());gate['receiptSha256']=digest((repo/paths['RECEIPT']).read_bytes())
                (repo/paths['GATE']).write_text(json.dumps(gate))
            elif name=='gate':(repo/paths['GATE']).write_bytes(b'{}')
            else:
                key=BASE+'34_CAMPAIGN_NETWORK_LEDGER.json';b=loads((repo/key).read_bytes())
                b['discoveredOfficialGET']['licensedReplacement']['reserved']=0;(repo/key).write_text(json.dumps(b))
            with self.subTest(name=name),self.assertRaises(ValueError):verify(repo,BATCH,work.name,work)
        script=Path('/repo/scripts/research-qqq-licensed-docs-sandbox.sh').read_text()
        authority=Path('/repo/'+PREFIX+'licensed_doc_authority.py').read_text()
        self.assertIn(authority,script)
        self.assertIn('if [[ $mode == fixture ]]; then nsflags=(--net); fi',script)
        self.assertNotIn('sys.path',script)
        self.assertIn('licensed_doc_capture.py; sandbox_kind=qqq-licensed-doc-relay-v1',script)

if __name__=='__main__':
    Path('/work/test-results').mkdir(exist_ok=True)
    with Path('/work/test-results/stdout-stderr.log').open('w') as log:
        result=unittest.TextTestRunner(stream=log,verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(LicensedDocumentControls))
    report={'status':'passed' if result.wasSuccessful() else 'failed','testGroups':result.testsRun,
            'failures':len(result.failures),'errors':len(result.errors),'networkRequests':0}
    Path('/work/test-results/result.json').write_text(json.dumps(report,sort_keys=True)+'\n')
    print(json.dumps(report));raise SystemExit(not result.wasSuccessful())
