"""Only the six-request sealed FRED configuration delta; synthetic inputs only."""
import copy
import json
import os
import socket
import subprocess
import sys
import unittest
from pathlib import Path
from fred_authority import (BASE, GATE, RECEIPT, SOURCES, authorization_inputs, digest,
                            fixed_requests, verify)
from fred_capture import FredTLS, LIMIT, capture
from fred_tests import Context, Sock, Response


class RemainingConfiguration(unittest.TestCase):
    def test_exact_original_six_and_development_extra_rejection(self):
        original = json.loads((Path('/repo')/(BASE+'29_CAMPAIGN_NETWORK_REQUESTS.json')).read_text())
        expected = [r for r in original['requests'] if r['host']=='fred.stlouisfed.org' and r['role']!='development']
        supplied = json.loads((Path('/repo')/(BASE+'74_FRED_REMAINING_REQUESTS.json')).read_text())
        self.assertEqual(fixed_requests(), expected)
        self.assertEqual(supplied['requests'], expected)
        self.assertEqual(len(expected), 6)
        for name, requests in [('extra', expected+[expected[0]]),
                               ('development', [r for r in original['requests'] if r['host']=='fred.stlouisfed.org'][:6])]:
            with self.assertRaises(ValueError):
                capture('/work/reject-'+name, requests, lambda r: self.fail('must reject before transport'))
        changed = copy.deepcopy(expected); changed[0]['host']='other.example'
        with self.assertRaises(ValueError):
            capture('/work/reject-host', changed, lambda r: self.fail('must reject before transport'))

    def test_six_raw_capture_first_failure_and_byte_limits(self):
        calls=[]
        def send(request):
            calls.append(request['id'])
            return 200, {}, iter([b'synthetic-sealed-bytes'])
        result=capture('/work/six-capture', fixed_requests(), send)
        self.assertEqual(result['status'],'captured')
        self.assertEqual(calls,[r['id'] for r in fixed_requests()])
        self.assertFalse(result['remoteBodyParsed'])
        failed=[]
        def stop(request):
            failed.append(request['id'])
            return 403, {}, iter([b'error'])
        result=capture('/work/first-failure', fixed_requests(), stop)
        self.assertEqual(result['status'],'stopped')
        self.assertEqual(len(failed),1)
        result=capture('/work/body-bound', fixed_requests(), lambda r:(200,{},iter([b'x'*(LIMIT+1)])))
        self.assertEqual(result['status'],'stopped')
        self.assertEqual(result['totalBytes'],LIMIT)
        result=capture('/work/total-bound', fixed_requests(), lambda r:(200,{},iter([b'x'*LIMIT])))
        self.assertEqual(result['status'],'captured')
        self.assertEqual(result['totalBytes'],6*LIMIT)

    def test_counter_delta_six_and_seventh_rejected(self):
        # Injected sockets exercise only the changed six-request counter, not a new TLS suite.
        transport=FredTLS(resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))],
                          make_socket=lambda *a:Sock(),context=Context(),response_factory=Response)
        for request in fixed_requests():
            _,_,chunks=transport(request)
            b''.join(chunks)
        self.assertEqual((transport.requests,transport.dns,transport.tcp),(6,6,6))
        with self.assertRaises(ValueError): transport(fixed_requests()[0])

    def fixture(self,name):
        repo,work=Path('/work')/('remaining-repo-'+name),Path('/work')/('remaining-job-'+name)
        repo.mkdir();work.mkdir()
        for rel,data in authorization_inputs('/repo').items():
            p=repo/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
        for rel in SOURCES:
            p=repo/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes((Path('/repo')/rel).read_bytes())
        p=repo/(BASE+'34_CAMPAIGN_NETWORK_LEDGER.json');ledger=json.loads(p.read_text())
        ledger['dataGET'].update(consumed=7,reserved=6,reservedJobId=work.name)
        ledger['dataGET']['fred'].update(consumed=3,reserved=6,reservedJobId=work.name)
        p.write_text(json.dumps(ledger));inputs=authorization_inputs(repo);st=work.stat()
        receipt={'approved':True,'jobId':work.name,'stage':'QQQ-1','attempt':'C0','maxRequests':6,
                 'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'userDecisionEvidence':'SYNTHETIC_ONLY',
                 'requests':fixed_requests(),'sources':{r:digest((repo/r).read_bytes()) for r in SOURCES},
                 'plans':{r:digest(v) for r,v in inputs.items()},
                 'budgetReservation':{'budgetClass':'fredGET','count':6,'requestIds':[r['id'] for r in fixed_requests()],
                                      'priorConsumed':3,'campaignConsumedBefore':7}}
        (repo/RECEIPT).write_text(json.dumps(receipt))
        (repo/GATE).write_text(json.dumps({'status':'USER_AUTHORIZED_FRED_SEALED_REMAINING_GET','jobId':work.name,
                                         'receiptSha256':digest((repo/RECEIPT).read_bytes())}))
        return repo,work

    def test_remaining_authority_and_metadata_bootstrap(self):
        repo,work=self.fixture('positive')
        verify(repo,work.name,work)
        script=Path('/repo/scripts/research-qqq-fred-sandbox.sh').read_text()
        bootstrap=script.split("<<'FRED_FREEZE'\n",1)[1].split('\nFRED_FREEZE',1)[0]
        result=subprocess.run([sys.executable,'-I','-S','-B','-',str(repo),str(work),work.name,'live'],
                              input=bootstrap.encode(),capture_output=True)
        self.assertEqual(result.returncode,0,result.stderr.decode())
        verify(work/'snapshot',work.name,work)
        self.assertTrue((work/'.launch-consumed').exists())
        repo,work=self.fixture('bad-reservation')
        r=json.loads((repo/RECEIPT).read_text());r['budgetReservation']['count']=3
        (repo/RECEIPT).write_text(json.dumps(r));g=json.loads((repo/GATE).read_text())
        g['receiptSha256']=digest((repo/RECEIPT).read_bytes());(repo/GATE).write_text(json.dumps(g))
        with self.assertRaises(ValueError):verify(repo,work.name,work)


if __name__=='__main__':
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise RuntimeError('offline sandbox required')
    unittest.main(verbosity=2)
