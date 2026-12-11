import hashlib
import json
import subprocess
import unittest
from pathlib import Path
from source_authority import verify, PREFIX, REQUIRED


class AuthorityControls(unittest.TestCase):
    def test_missing_gate_denied_before_job(self):
        # Offline outer namespace means even a regression cannot reach public DNS.
        command = ['bash', '/repo/scripts/research-qqq-source-sandbox.sh', 'qqq-source-c0-unauthorized-probe']
        result = subprocess.run(command, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'51_QUERY2_SOURCE_GATE.json', result.stderr)

    def test_exact_closure_and_tamper(self):
        repo = Path('/work/authority-fixture'); repo.mkdir()
        sources = {PREFIX+n: hashlib.sha256(b'fixture').hexdigest() for n in REQUIRED}
        sources['scripts/research-qqq-source-sandbox.sh'] = hashlib.sha256(b'fixture').hexdigest()
        plans = {'docs/audits/qqq-research/'+n: hashlib.sha256(b'fixture').hexdigest() for n in (
            '12_MINIMAL_SOURCE_QUALIFICATION_PLAN.md', '13_SOURCE_REQUEST_SET.json',
            '07_COMMON_ACCOUNTING_METRICS_CONTRACT_DRAFT.md', '09_SCHEME_C_RESEARCH_CONTRACT.md',
            '10_SCHEME_C_TRIAL_REGISTRY.json', 'SCHEME_C_FROZEN_MANIFEST.json', '46_MARKET_SOURCE_BLOCKER_AND_AMENDMENT.md', '47_ALTERNATE_ENDPOINT_REQUESTS.json', '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json', '49_USER_SOURCE_AMENDMENT_RECEIPT.json')}
        for name in {**sources, **plans}:
            path=repo/name;path.parent.mkdir(parents=True, exist_ok=True);path.write_bytes(b'fixture')
        receipt=repo/'docs/audits/qqq-research/51_QUERY2_SOURCE_RECEIPT.json'
        r={'approved':True,'jobId':'fixture','stage':'QQQ-1','attempt':'C0',
           'userDecisionEvidence':'SYNTHETIC_NOT_AUTHORIZATION','maxRequests':2,'sources':sources,'plans':plans}
        receipt.write_text(json.dumps(r));gate=repo/'gate.json'
        gate.write_text(json.dumps({'status':'USER_AUTHORIZED_TWO_GET','jobId':'fixture',
                                   'receiptSha256':hashlib.sha256(receipt.read_bytes()).hexdigest()}))
        self.assertEqual(verify(repo,'fixture',gate)['maxRequests'],2)
        with self.assertRaises(ValueError): verify(repo,'other-job',gate)
        path=repo/(PREFIX+'live_capture.py');path.write_bytes(b'tampered')
        with self.assertRaises(ValueError): verify(repo,'fixture',gate)
        path.write_bytes(b'fixture')
        receipt.write_text('{}')
        with self.assertRaises(ValueError): verify(repo,'fixture',gate)


if __name__ == '__main__': unittest.main(verbosity=2)
