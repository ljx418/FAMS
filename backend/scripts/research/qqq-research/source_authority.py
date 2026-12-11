"""Static source authority check. No network/application imports."""
import hashlib
import json
from pathlib import Path

PREFIX = 'backend/scripts/research/qqq-research/'
REQUIRED = {'source_authority.py', 'source_capture.py', 'tls_transport.py',
            'chart_source.py', 'live_capture.py'}


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def verify(repo, job_id, gate_path, work=None):
    repo = Path(repo).resolve()
    gate = json.loads(Path(gate_path).read_text())
    if gate['status'] != 'USER_AUTHORIZED_TWO_GET' or gate['jobId'] != job_id:
        raise ValueError('live source gate closed')
    receipt = repo / 'docs/audits/qqq-research/51_QUERY2_SOURCE_RECEIPT.json'
    if sha(receipt) != gate['receiptSha256']:
        raise ValueError('receipt identity')
    r = json.loads(receipt.read_text())
    if (r['approved'] is not True or r['jobId'] != job_id or
            r['stage'] != 'QQQ-1' or r['attempt'] != 'C0' or
            not r['userDecisionEvidence'] or r['maxRequests'] != 2):
        raise ValueError('receipt scope')
    if work is not None:
        st = Path(work).stat()
        if r['nativeIdentity'] != {'device': st.st_dev, 'inode': st.st_ino}:
            raise ValueError('native work identity')
    # Required source closure, not an arbitrary receipt-supplied list.
    sources = r['sources']
    expected = {PREFIX + name for name in REQUIRED} | {'scripts/research-qqq-source-sandbox.sh'}
    if set(sources) != expected:
        raise ValueError('source closure')
    for relative, digest in sources.items():
        path = repo / relative
        if path.is_symlink() or sha(path) != digest:
            raise ValueError('source identity')
    plans = r['plans']
    expected_plans = {'docs/audits/qqq-research/' + name for name in ['12_MINIMAL_SOURCE_QUALIFICATION_PLAN.md', '13_SOURCE_REQUEST_SET.json', '07_COMMON_ACCOUNTING_METRICS_CONTRACT_DRAFT.md', '09_SCHEME_C_RESEARCH_CONTRACT.md', '10_SCHEME_C_TRIAL_REGISTRY.json', 'SCHEME_C_FROZEN_MANIFEST.json', '46_MARKET_SOURCE_BLOCKER_AND_AMENDMENT.md', '47_ALTERNATE_ENDPOINT_REQUESTS.json', '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json', '49_USER_SOURCE_AMENDMENT_RECEIPT.json']}
    if set(plans) != expected_plans:
        raise ValueError('plan closure')
    for relative, digest in plans.items():
        if sha(repo / relative) != digest:
            raise ValueError('plan identity')
    return r
