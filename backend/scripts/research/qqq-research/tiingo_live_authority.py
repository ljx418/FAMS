"""Fixed Tiingo observation authority. No credentials or network in this module."""
import hashlib
import json
import os
from pathlib import Path
import stat

PREFIX = 'backend/scripts/research/qqq-research/'
DOC = 'docs/audits/qqq-research/'
PINNED = {
    DOC+'157_TIINGO_SPY_ONE_RECOVERY_PROPOSAL.json': '54c11ede609e2b9626daa0938daa43f47135f55f59fbe29c3a8c625bf1a41c7b',
    DOC+'160_SPY_RECOVERY_USER_AUTHORIZATION_RECEIPT.json': 'e30aa8e6dfc36ae02438d2e7392570f8272896dfb5ca1b726884bf3652a4f897',
    DOC+'161_SPY_RECOVERY_DELTA_CONTRACT.md': '3f009b6c83173ca1cb0d4b3a234397946ae4b91ceb4d1539bf0ab30253b2dc49',
    DOC+'149_TIINGO_LIVE_RELAY_CONTRACT.md': 'af20fcd6916aba6c07e0fe136a28f7f1d5bcaba07eb183c9f5d96b55c5c4864f',
    DOC+'150_TIINGO_LIVE_REQUESTS.json': 'ae903ef0a47dafb5d37b8236ea4aa1f4f53887c12f522bb991e91db26bbe62a2',
    DOC+'151_TIINGO_TOKEN_USER_RECEIPT.json': '18e6410b481665bea148ae28d6cb29d4ffdd0c95cde17ee432eb27b8d91e58c1',
}
SOURCES = [PREFIX+n for n in (
    'tiingo_live_authority.py', 'tiingo_live_capture.py', 'tiingo_live_readback.py',
    'tiingo_credential_boundary.py', 'source_capture.py', 'chart_source.py', 'tls_transport.py',
)] + ['scripts/research-qqq-tiingo-live-sandbox.sh']

class AuthorityError(ValueError):
    pass

def require(ok, code):
    if not ok:
        raise AuthorityError(code)

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def read(root, relative):
    root = Path(root)
    p = Path(relative)
    require(not p.is_absolute() and '..' not in p.parts, 'RELATIVE_PATH')
    for part in p.parts:
        root /= part
        require(not root.is_symlink(), 'SOURCE_SYMLINK')
    require(root.is_file(), 'SOURCE_MISSING')
    return root.read_bytes()

def unique(pairs):
    out = {}
    for k, v in pairs:
        require(k not in out, 'DUPLICATE_KEY')
        out[k] = v
    return out

def loads(raw):
    return json.loads(raw, object_pairs_hook=unique)

def fixed_request(batch, repo='/repo'):
    for rel, digest in PINNED.items():
        require(sha(read(repo, rel)) == digest, 'FROZEN_CONTRACT')
    if batch == 'R001':
        approval = loads(read(repo, DOC+'160_SPY_RECOVERY_USER_AUTHORIZATION_RECEIPT.json'))
        require(approval['status'] == 'USER_AUTHORIZED_ONE_SPY_RECOVERY' and approval['maximumRecoveryAttempts'] == 1, 'RECOVERY_APPROVAL')
        return {'id':'TG-METADATA-SPY-RECOVERY-ONE',
                'url':'https://api.tiingo.com/tiingo/daily/spy','symbol':'SPY',
                'purpose':'identity_and_account_access','activation':'RELAY_READINESS_AND_USER_TOKEN',
                'maxBodyBytes':4194304,'budgetClass':'tiingoLive'}
    plan = loads(read(repo, DOC+'150_TIINGO_LIVE_REQUESTS.json'))
    require(batch in plan['requests'], 'REQUEST_NOT_ALLOWED')
    return plan['requests'][batch]

def evidence(repo, item):
    require(isinstance(item, dict) and set(item) >= {'path', 'sha256'}, 'EVIDENCE_SCHEMA')
    require(item['path'].startswith(DOC), 'EVIDENCE_NAMESPACE')
    require(sha(read(repo, item['path'])) == item['sha256'], 'EVIDENCE_HASH')

def prerequisites(repo, batch):
    request = fixed_request(batch, repo)
    readiness = loads(read(repo, DOC+'163_SPY_RECOVERY_RELAY_READINESS.json'))
    require(readiness['status'] == 'ACCEPTED_RELAY_READINESS', 'READINESS_NOT_ACCEPTED')
    require(set(readiness['sources']) == set(SOURCES), 'READINESS_SOURCE_SET')
    for rel, digest in readiness['sources'].items():
        require(sha(read(repo, rel)) == digest, 'READINESS_SOURCE_DRIFT')
    if request['activation'] == 'BOTH_METADATA_ACCEPTED':
        identity = loads(read(repo, DOC+'TIINGO_IDENTITY_BINDING.json'))
        require(identity['status'] == 'ACCEPTED_BOTH_METADATA', 'IDENTITY_NOT_ACCEPTED')
        for symbol in ('QQQ', 'SPY'):
            evidence(repo, identity[symbol])
    if request['activation'] == 'ACCEPTED_MINIMAL_SOURCE_GATE':
        spec = loads(read(repo, DOC+'150_TIINGO_LIVE_REQUESTS.json'))['minimalGateContract']
        gate = loads(read(repo, spec['receiptPath']))
        require(gate['status'] == spec['status'], 'MINIMAL_NOT_ACCEPTED')
        for name in spec['requiredChecks']:
            require(gate['checks'].get(name) is True, 'MINIMAL_CHECK_MISSING')
            items = gate['evidence'].get(name)
            require(isinstance(items, list) and len(items) > 0, 'MINIMAL_EVIDENCE_MISSING')
            for item in items:
                evidence(repo, item)

def verify(batch, work='/work', repo='/repo'):
    work = Path(work)
    receipt = loads(read(work, 'receipt.json'))
    gate_raw = read(work, 'gate.json')
    gate = loads(gate_raw)
    request = fixed_request(batch, repo)
    mode = receipt['mode']
    require(mode in ('fixture', 'live'), 'MODE')
    require(os.environ.get('FAMS_RESEARCH_SANDBOX') == 'qqq-tiingo-'+mode+'-v1', 'SANDBOX')
    require(receipt['batch'] == batch and receipt['request'] == request, 'REQUEST_BINDING')
    require(gate == {'jobId': receipt['jobId'], 'batch': batch, 'approved': mode == 'live',
                     'receiptSHA256': sha(read(work, 'receipt.json'))}, 'GATE_BINDING')
    st = work.stat()
    require(receipt['nativeIdentity'] == {'device': st.st_dev, 'inode': st.st_ino}, 'NATIVE_IDENTITY')
    require(set(receipt['sources']) == set(SOURCES), 'SOURCE_SET')
    for rel, digest in receipt['sources'].items():
        require(sha(read(repo, rel)) == digest, 'SOURCE_DRIFT')
    for name in ('receipt.json', 'gate.json'):
        st = (work/name).stat()
        require(stat.S_IMODE(st.st_mode) == 0o600 and st.st_nlink == 1, 'PRIVATE_RECEIPT')
    if mode == 'live':
        prerequisites(repo, batch)
        ledger = loads(read(repo, DOC+'34_CAMPAIGN_NETWORK_LEDGER.json'))['dataGET']
        for budget in (ledger, ledger['tiingoLive']):
            require(budget['reserved'] == 1 and budget['reservedJobId'] == receipt['jobId']
                    and budget['remaining'] > 0, 'BUDGET_RESERVATION')
            require(not any(e['id'] == request['id'] for e in budget['events']), 'REQUEST_ALREADY_USED')
        require(ledger['budget'] == 81 and ledger['tiingoLive']['budget'] == 19, 'BUDGET_LIMIT')
    return receipt
