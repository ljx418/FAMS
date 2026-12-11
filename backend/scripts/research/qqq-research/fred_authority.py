"""Fixed FRED remaining sealed-batch authority; standard-library metadata only."""
import hashlib
import json
from pathlib import Path
from urllib.parse import urlencode

BASE = 'docs/audits/qqq-research/'
PREFIX = 'backend/scripts/research/qqq-research/'
RECEIPT = BASE + '74_FRED_REMAINING_RECEIPT.json'
GATE = BASE + '74_FRED_REMAINING_GATE.json'
AUTHORIZATION_SHA256 = 'b69bd6d55894b69c0366632c55281d67e6e627a23fbb0ecc5c491f8165235b0e'
SOURCE_NAMES = ('fred_authority.py', 'fred_capture.py', 'fred_parse.py',
                'tls_transport.py', 'source_capture.py', 'chart_source.py')
SOURCES = {PREFIX + name for name in SOURCE_NAMES} | {'scripts/research-qqq-fred-sandbox.sh'}
DIRECT_PLANS = {BASE + name for name in (
    '33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json', '34_CAMPAIGN_NETWORK_LEDGER.json',
    '29_CAMPAIGN_NETWORK_REQUESTS.json',
    '49_USER_SOURCE_AMENDMENT_RECEIPT.json', '55_EASTMONEY_SOURCE_AMENDMENT.md',
    '56_EASTMONEY_REQUESTS.json', '57_EASTMONEY_PROPOSAL_MANIFEST.json',
    '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json', '69_FRED_INDEPENDENT_CAPTURE_HANDOFF.md',
    '74_FRED_REMAINING_REQUESTS.json', '75_FRED_REMAINING_CONFIGURATION_HANDOFF.md',
    '30_CAMPAIGN_PROPOSAL_MANIFEST.json', '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json',
    'SCHEME_C_FROZEN_MANIFEST.json')}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def regular(repo, relative):
    if not isinstance(relative, str) or not relative or Path(relative).is_absolute() or '..' in Path(relative).parts:
        raise ValueError('unsafe input path')
    at = Path(repo)
    for part in Path(relative).parts:
        at = at / part
        if at.is_symlink():
            raise ValueError('symlink input')
    if not at.is_file() or at.stat().st_size > 4 * 1024 * 1024:
        raise ValueError('missing/oversized input')
    return at.read_bytes()


def fixed_requests():
    result = []
    for series in ('NASDAQXNDX', 'DTB3', 'DEXCHUS'):
        for role, start, end in (('validation', '2016-01-01', '2025-12-31'),
                                 ('recent_diagnostic', '2026-01-01', '2026-11-11')):
            params = {'id': series, 'cosd': start, 'coed': end}
            result.append({'id': series + '-' + role, 'role': role, 'method': 'GET',
                           'host': 'fred.stlouisfed.org', 'port': 443, 'path': '/graph/fredgraph.csv',
                           'params': params, 'url': 'https://fred.stlouisfed.org/graph/fredgraph.csv?' + urlencode(params),
                           'startInclusive': start, 'endInclusive': end})
    return result


def authorization_inputs(repo):
    """Return the exact transitive, hash-verified metadata closure, never URLs from bodies."""
    inputs = {name: regular(repo, name) for name in DIRECT_PLANS}
    if digest(inputs[BASE + '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json']) != AUTHORIZATION_SHA256:
        raise ValueError('user authorization identity')
    auth = json.loads(inputs[BASE + '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json'])
    if auth.get('approved') is not True or auth.get('status') != 'USER_AUTHORIZED_EASTMONEY_SOURCE_AMENDMENT':
        raise ValueError('user authorization closed')
    if auth.get('eastmoneyMaximumGET') != 17 or auth.get('campaignDataMaximumGET') != 28:
        raise ValueError('user authorization budget')
    links = [('57_EASTMONEY_PROPOSAL_MANIFEST.json', auth['proposalManifestSha256']),
             ('33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json', auth['priorCampaignReceiptSha256']),
             ('49_USER_SOURCE_AMENDMENT_RECEIPT.json', auth['priorSourceAmendmentReceiptSha256'])]
    for name, expected in links:
        if digest(inputs[BASE + name]) != expected:
            raise ValueError('authorization link identity')
    campaign = json.loads(inputs[BASE + '33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json'])
    previous = json.loads(inputs[BASE + '49_USER_SOURCE_AMENDMENT_RECEIPT.json'])
    if (campaign.get('status') != 'USER_AUTHORIZED_SERIAL_CAMPAIGN' or not campaign.get('userDecisionEvidence')
            or previous.get('approved') is not True):
        raise ValueError('prior user authority')
    if (campaign['proposalManifestSha256'] != digest(inputs[BASE + '30_CAMPAIGN_PROPOSAL_MANIFEST.json'])
            or previous['amendmentManifestSha256'] != digest(inputs[BASE + '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json'])
            or previous['priorCampaignReceiptSha256'] != digest(inputs[BASE + '33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json'])):
        raise ValueError('prior manifest linkage')
    for name in ('57_EASTMONEY_PROPOSAL_MANIFEST.json', '30_CAMPAIGN_PROPOSAL_MANIFEST.json',
                 '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json', 'SCHEME_C_FROZEN_MANIFEST.json'):
        manifest = json.loads(inputs[BASE + name])
        seen = set()
        for item in manifest['files']:
            rel = item['path']
            if rel in seen or not rel.startswith(BASE):
                raise ValueError('manifest path scope')
            seen.add(rel)
            raw = inputs.setdefault(rel, regular(repo, rel))
            if digest(raw) != item['sha256']:
                raise ValueError('manifest input identity')
    for rel, expected in auth['authorizedFiles'].items():
        if rel not in inputs or digest(inputs[rel]) != expected:
            raise ValueError('authorized document identity')
    plan = json.loads(inputs[BASE + '29_CAMPAIGN_NETWORK_REQUESTS.json'])
    actual = [row for row in plan['requests'] if row['host'] == 'fred.stlouisfed.org' and row['role'] != 'development']
    if actual != fixed_requests() or len([row for row in plan['requests'] if row['host'] == 'fred.stlouisfed.org']) != 9:
        raise ValueError('fixed FRED request plan')
    remaining = json.loads(inputs[BASE + '74_FRED_REMAINING_REQUESTS.json'])
    if (remaining['requests'] != actual or remaining['maxGET'] != 6
            or remaining['remoteBodyParsed'] is not False
            or remaining['valueAccess'] != 'SEALED_RAW_ONLY_NO_STRATEGY_VALUE_OPEN'):
        raise ValueError('remaining sealed request identity')
    if auth.get('preservedFREDMaximumGET') != 9:
        raise ValueError('FRED authorization budget')
    return inputs


def verify(repo, job_id, work, fixture=False):
    inputs = authorization_inputs(repo)
    gate_raw, receipt_raw = regular(repo, GATE), regular(repo, RECEIPT)
    gate, receipt = json.loads(gate_raw), json.loads(receipt_raw)
    status = 'OFFLINE_FRED_FIXTURE_ONLY' if fixture else 'USER_AUTHORIZED_FRED_SEALED_REMAINING_GET'
    if gate.get('status') != status or gate.get('jobId') != job_id or gate.get('receiptSha256') != digest(receipt_raw):
        raise ValueError('batch gate scope')
    if (receipt.get('approved') is not (not fixture) or receipt.get('jobId') != job_id
            or receipt.get('stage') != 'QQQ-1' or receipt.get('attempt') != 'C0'
            or receipt.get('maxRequests') != 6 or not receipt.get('userDecisionEvidence')
            or receipt.get('requests') != fixed_requests()):
        raise ValueError('batch receipt scope')
    root = Path(work)
    st = root.stat()
    if root.is_symlink() or receipt.get('nativeIdentity') != {'device': st.st_dev, 'inode': st.st_ino}:
        raise ValueError('native work identity')
    sources = SOURCES | ({PREFIX + 'fred_fixture.py'} if fixture else set())
    if set(receipt['sources']) != sources or set(receipt['plans']) != set(inputs):
        raise ValueError('input closure')
    for rel, expected in {**receipt['sources'], **receipt['plans']}.items():
        if digest(regular(repo, rel)) != expected:
            raise ValueError('source/plan identity')
    reservation = {'budgetClass': 'fredGET', 'count': 6,
                   'requestIds': [x['id'] for x in fixed_requests()],
                   'priorConsumed': 3, 'campaignConsumedBefore': 7}
    if receipt.get('budgetReservation') != reservation:
        raise ValueError('batch budget reservation')
    if not fixture:
        ledger = json.loads(inputs[BASE + '34_CAMPAIGN_NETWORK_LEDGER.json'])['dataGET']
        fred = ledger['fred']
        if (ledger['budget'] != 28 or ledger['consumed'] != 7 or ledger['reserved'] != 6
                or ledger['reservedJobId'] != job_id or fred['budget'] != 9 or fred['consumed'] != 3
                or fred.get('reserved') != 6 or fred.get('reservedJobId') != job_id):
            raise ValueError('cumulative budget reservation')
    return receipt
