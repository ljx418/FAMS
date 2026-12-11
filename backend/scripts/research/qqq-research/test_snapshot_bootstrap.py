"""Execute the actual shell-embedded metadata bootstrap, never network code."""
import hashlib
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from source_authority import PREFIX, REQUIRED, verify

BASE = 'docs/audits/qqq-research/'
REPO = Path('/repo')
LAUNCHER = REPO/'scripts/research-qqq-source-sandbox.sh'
BOOTSTRAP = LAUNCHER.read_text().split("<<'FREEZE'\n", 1)[1].split('\nFREEZE', 1)[0]


class SnapshotControls(unittest.TestCase):
    def fixture(self, tag):
        repo = Path('/work') / ('repo-' + tag)
        repo.mkdir()
        job = Path('/work') / ('job-' + tag)
        job.mkdir()
        paths = {PREFIX+n for n in REQUIRED} | {'scripts/research-qqq-source-sandbox.sh'}
        plans = {BASE+n for n in [
            '12_MINIMAL_SOURCE_QUALIFICATION_PLAN.md', '13_SOURCE_REQUEST_SET.json',
            '07_COMMON_ACCOUNTING_METRICS_CONTRACT_DRAFT.md', '09_SCHEME_C_RESEARCH_CONTRACT.md',
            '10_SCHEME_C_TRIAL_REGISTRY.json', 'SCHEME_C_FROZEN_MANIFEST.json', '46_MARKET_SOURCE_BLOCKER_AND_AMENDMENT.md', '47_ALTERNATE_ENDPOINT_REQUESTS.json', '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json', '49_USER_SOURCE_AMENDMENT_RECEIPT.json',
            '11_SCHEME_C_CONTRACT_REVIEW.md']}
        for relative in paths | plans:
            at=repo/relative;at.parent.mkdir(parents=True,exist_ok=True)
            at.write_bytes((REPO/relative).read_bytes())
        sha=lambda rel:hashlib.sha256((repo/rel).read_bytes()).hexdigest()
        st=job.stat()
        receipt={'approved':True,'stage':'QQQ-1','attempt':'C0','jobId':job.name,
                 'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'maxRequests':2,
                 'userDecisionEvidence':'SYNTHETIC_OFFLINE_NOT_LIVE_AUTHORIZATION',
                 'sources':{p:sha(p) for p in paths},
                 'plans':{p:sha(p) for p in plans if not p.endswith('11_SCHEME_C_CONTRACT_REVIEW.md')}}
        rp=repo/BASE/'51_QUERY2_SOURCE_RECEIPT.json';rp.write_text(json.dumps(receipt))
        gate={'status':'USER_AUTHORIZED_TWO_GET','jobId':job.name,'receiptSha256':hashlib.sha256(rp.read_bytes()).hexdigest()}
        (repo/BASE/'51_QUERY2_SOURCE_GATE.json').write_text(json.dumps(gate))
        return repo,job

    def bootstrap(self, repo, job):
        return subprocess.run([sys.executable,'-I','-S','-B','-',str(repo),str(job),job.name],
                              input=BOOTSTRAP.encode(),capture_output=True)

    def test_snapshot_and_replay(self):
        repo,job=self.fixture('snapshot')
        result=self.bootstrap(repo,job)
        self.assertEqual(result.returncode,0,result.stderr.decode())
        snap=job/'snapshot';gate=snap/BASE/'51_QUERY2_SOURCE_GATE.json'
        self.assertEqual(verify(snap,job.name,gate,job)['jobId'],job.name)
        (repo/PREFIX/'live_capture.py').write_text('raise RuntimeError("HOST_MUTATION")')
        verify(snap,job.name,gate,job)  # Original changing source cannot alter snapshot.
        self.assertNotEqual(self.bootstrap(repo,job).returncode,0)
        other=Path('/work/wrong-root');other.mkdir()
        with self.assertRaises(ValueError):verify(snap,job.name,gate,other)

    def test_drift_before_snapshot(self):
        repo,job=self.fixture('drift')
        (repo/PREFIX/'live_capture.py').write_bytes(b'changed')
        self.assertNotEqual(self.bootstrap(repo,job).returncode,0)
        self.assertFalse((job/'snapshot').exists())

    def test_symlink_rejected(self):
        repo,job=self.fixture('link')
        at=repo/PREFIX/'live_capture.py';raw=at.read_bytes();at.unlink()
        elsewhere=Path('/work/linked-source');elsewhere.write_bytes(raw);at.symlink_to(elsewhere)
        self.assertNotEqual(self.bootstrap(repo,job).returncode,0)

    def test_internal_entry_refuses_direct_replay(self):
        repo,job=self.fixture('inside')
        self.assertEqual(self.bootstrap(repo,job).returncode,0)
        result=subprocess.run(['bash',str(LAUNCHER),'__inside',str(job/'snapshot'),str(job)],capture_output=True)
        self.assertNotEqual(result.returncode,0)
        self.assertFalse((job/'.egress-consumed').exists())

    def test_runtime_masks(self):
        self.assertEqual(os.environ['FAMS_RESEARCH_SANDBOX'],'offline-v1')
        for name in ('ANTHROPIC_API_KEY','OPENAI_API_KEY','HTTP_PROXY','HTTPS_PROXY'):
            self.assertNotIn(name,os.environ)
        self.assertFalse(Path('/repo/backend/prisma/dev.db').exists())
        self.assertEqual(Path('/proc/self/status').read_text().split('CapEff:\t')[1].splitlines()[0],'0000000000000000')
        with self.assertRaises(OSError):Path('/repo/scripts/qqq-forbidden-write').write_text('no')


if __name__ == '__main__':unittest.main(verbosity=2)
