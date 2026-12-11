"""Two public evaluation requests only; independent of legacy provider authority."""
import os
import re
import stat
import time
from pathlib import Path
from closure_authority import SOURCES as OLD_SOURCES, PUBLIC_FD
from tiingo_live_authority import read, loads, sha, require

DOC = 'docs/audits/qqq-research/'
PREFIX = 'backend/scripts/research/qqq-research/'
CONTRACTS = {
    DOC+'230_NEW_PROVIDER_SAMPLE_QUALIFICATION_CONTRACT.md': 'b175580b05ac88c9d9970cadc6368e5f28a752827ece7b01c1ae62889152b8d8',
    DOC+'233_EXACT_PUBLIC_DEMO_PROFILE_CONTRACT.md': '3c42e95f24b640c6690b5fa3f964d201df0926b7fd64e14fca7b9aa6b5b52871',
}
PROOF_SHA = '35be0ad67e9e6850d259c3a1b6d90252a60b554c839bd509ac0574fa36258cb8'
URLS = {
    'demo_prices': 'https://eodhd.com/api/eod/AAPL.US?api_token=demo&from=2014-01-02&to=2014-01-03&period=d&fmt=json',
    'demo_dividends': 'https://eodhd.com/api/div/AAPL.US?api_token=demo&from=2014-02-01&to=2014-02-28&fmt=json',
}
SOURCES = OLD_SOURCES + [PREFIX+n for n in (
    'new_provider_sample_authority.py', 'new_provider_sample_capture.py',
    'new_provider_sample_tests.py')] + ['scripts/research-qqq-new-provider-sandbox.sh']
# These private snapshot aliases are explicit, never accepted legacy entry bytes.
RUNTIME_PATHS = {PREFIX+'closure_capture.py': PREFIX+'public_capture_accepted.py'}
ENTRY_SOURCE = PREFIX+'new_provider_sample_capture.py'
ENTRY_TARGET = PREFIX+'closure_capture.py'
LEDGER = DOC+'231_NEW_PROVIDER_SAMPLE_LEDGER.json'
READY = DOC+'235_EXACT_PUBLIC_DEMO_PROFILE_READINESS.json'


def plan_path(batch):
    require(isinstance(batch, str) and re.fullmatch('P00[1-4]', batch), 'BATCH')
    return DOC+'NEW_PROVIDER_SAMPLE_BATCHES/'+batch+'/PLAN.json'


def validate_plan(plan, batch):
    plan_path(batch)
    require(set(plan) == {'batch', 'owner', 'profile', 'maximumGET', 'retry', 'redirect', 'request'}, 'PLAN_KEYS')
    require(plan['batch'] == batch and plan['owner'] == 'root'
            and plan['profile'] == 'EXACT_PUBLIC_DEMO'
            and plan['maximumGET'] == 1 and plan['retry'] == 0 and plan['redirect'] == 0, 'PLAN')
    r = plan['request']
    require(set(r) == {'id', 'logicalId', 'role', 'symbol', 'url', 'method', 'class',
                      'maxBodyBytes', 'attempt', 'sourceEvidence'}, 'REQUEST_KEYS')
    require(r['role'] in URLS and r['url'] == URLS[r['role']] and r['symbol'] == 'AAPL.US'
            and r['logicalId'] == r['role'] and r['id'] == 'NP-'+batch
            and r['method'] == 'GET' and r['class'] == 'PUBLIC_DEMO', 'EXACT_REQUEST')
    require(type(r['attempt']) is int and r['attempt'] in (1, 2)
            and type(r['maxBodyBytes']) is int and r['maxBodyBytes'] == 1048576, 'LIMIT')
    proof = r['sourceEvidence']
    require(set(proof) == {'kind', 'nativeFile', 'sha256'}
            and proof['kind'] == 'literal' and proof['sha256'] == PROOF_SHA
            and isinstance(proof['nativeFile'], str)
            and proof['nativeFile'].startswith('/home/administrator/.local/share/fams-research/jobs/'), 'PROOF')
    return plan


def validate_ledger(plan, ledger, job, now=None):
    r = plan['request']
    require(ledger['goalCreatedAt'] == 1794649572 and ledger['owner'] == 'root'
            and not ledger['halted429'] and not ledger.get('familyHalted', False), 'GOAL_HALT')
    b, c = ledger['budgets'], ledger['consumed']
    require(b['sampleGET'] == 4 and b['initialSampleGET'] == 2
            and b['maximumSampleBytesPerGET'] == 1048576
            and b['USD'] == 0, 'BUDGET')
    rows = [e for e in ledger['events'] if e.get('type') == 'sampleGET']
    require(c['sampleGET'] == len(rows) and c['initialSampleGET'] ==
            sum(e['request']['attempt'] == 1 for e in rows)
            and 0 <= c['sampleGET'] < 4, 'COUNTERS')
    require(ledger['reserved'] == 1 and ledger['reservedJobId'] == job
            and not any(e['request']['id'] == r['id'] for e in rows), 'RESERVATION_REPLAY')
    prior = [e for e in rows if e['request']['role'] == r['role']]
    if r['attempt'] == 1:
        require(not prior and c['initialSampleGET'] < 2, 'INITIAL_REPLAY')
    else:
        require(len(prior) == 1 and prior[0]['request']['attempt'] == 1
                and prior[0].get('retryableTransient') is True
                and prior[0]['request']['url'] == r['url']
                and (time.time() if now is None else now) >= prior[0]['finishedAtUnix']+30, 'RETRY')
    if r['role'] == 'demo_dividends':
        binding = ledger.get('demoPriceReadback', {})
        price = [e for e in rows if e['request']['role'] == 'demo_prices'
                 and e.get('mode') == 'live' and e.get('httpStatus') == 200
                 and e.get('state') == 'RAW_CAPTURED_UNQUALIFIED']
        require(len(price) == 1 and ledger.get('demoPriceReadbackAccepted') is True, 'PRICE_SLICE_FIRST')
        event = price[0]
        require(binding.get('jobId') == event.get('jobId')
                and isinstance(binding.get('jobId'), str)
                and re.fullmatch(r'qqq-new-provider-live-P00[1-4]-[A-Za-z0-9._-]+', binding['jobId'])
                and binding.get('requestId') == event['request']['id']
                and event['request']['url'] == URLS['demo_prices']
                and binding.get('captureSHA256') == event.get('captureSHA256')
                and all(isinstance(binding.get(k), str) and re.fullmatch('[0-9a-f]{64}', binding[k])
                        for k in ('captureSHA256', 'readbackSHA256')), 'PRICE_BINDING')


def verify(batch, work='/work', repo='/repo'):
    receipt = loads(read(work, 'receipt.json'))
    plan = validate_plan(loads(read(repo, plan_path(batch))), batch)
    for rel, digest in CONTRACTS.items():
        require(sha(read(repo, rel)) == digest, 'CONTRACT_DRIFT')
    require(receipt['contracts'] == CONTRACTS and receipt['batch'] == batch
            and receipt['request'] == plan['request']
            and receipt['planSHA256'] == sha(read(repo, plan_path(batch))), 'RECEIPT')
    mode = receipt['mode']
    require(mode in ('fixture', 'live')
            and os.environ.get('FAMS_QQQ_CLOSURE_SCOPE') == mode
            and os.environ.get('FAMS_RESEARCH_SANDBOX') == 'qqq-tiingo-'+mode+'-v1', 'NAMESPACE')
    require(loads(read(work, 'gate.json')) == {
        'jobId': receipt['jobId'], 'batch': batch, 'approved': mode == 'live',
        'receiptSHA256': sha(read(work, 'receipt.json'))}, 'GATE')
    st = Path(work).stat()
    require(receipt['nativeIdentity'] == {'device': st.st_dev, 'inode': st.st_ino}, 'NATIVE_IDENTITY')
    require(set(receipt['sources']) == set(SOURCES) and receipt['runtimePaths'] == RUNTIME_PATHS, 'SOURCE_SET')
    for rel, digest in receipt['sources'].items():
        require(sha(read(repo, RUNTIME_PATHS.get(rel, rel))) == digest, 'SOURCE_DRIFT')
    aliases = {ENTRY_TARGET: {'source': ENTRY_SOURCE, 'sha256': receipt['sources'][ENTRY_SOURCE]}}
    require(receipt['entryAliases'] == aliases
            and sha(read(repo, ENTRY_TARGET)) == receipt['sources'][ENTRY_SOURCE], 'ENTRY_ALIAS')
    proof = read(work, 'proof.raw')
    require(sha(proof) == PROOF_SHA and plan['request']['url'].encode() in proof, 'PROOF_BYTES')
    require(receipt['credentialBinding']['fingerprint'] == sha(PUBLIC_FD), 'PUBLIC_ONLY')
    for name in ('receipt.json', 'gate.json', 'proof.raw'):
        s = (Path(work)/name).stat()
        require(stat.S_IMODE(s.st_mode) == 0o600 and s.st_nlink == 1, 'PRIVATE_METADATA')
    ledger = loads(read(repo, LEDGER))
    require(ledger['goalCreatedAt'] == 1794649572 and ledger['owner'] == 'root'
            and not ledger['halted429'] and not ledger.get('familyHalted', False)
            and ledger['contractSHA256'] == CONTRACTS[DOC+'230_NEW_PROVIDER_SAMPLE_QUALIFICATION_CONTRACT.md']
            and ledger['nextContractSHA256'] == CONTRACTS[DOC+'233_EXACT_PUBLIC_DEMO_PROFILE_CONTRACT.md'], 'CURRENT_GOAL')
    if mode == 'live':
        ready = loads(read(repo, READY))
        require(ready['status'] == 'ACCEPTED_EXACT_PUBLIC_DEMO_PROFILE'
                and ready['sources'] == receipt['sources'] and ready['contracts'] == CONTRACTS
                and ready['proofSHA256'] == PROOF_SHA, 'READINESS')
        validate_ledger(plan, ledger, receipt['jobId'])
        if plan['request']['role'] == 'demo_dividends':
            binding = ledger['demoPriceReadback']
            require(receipt.get('priceEvidence') == {
                'captureSHA256': binding['captureSHA256'],
                'readbackSHA256': binding['readbackSHA256']}, 'PRICE_INPUTS')
            capraw, rbraw = read(work, 'price-capture.json'), read(work, 'price-readback.json')
            require(sha(capraw) == binding['captureSHA256']
                    and sha(rbraw) == binding['readbackSHA256'], 'PRICE_INPUT_HASH')
            cap, rb = loads(capraw), loads(rbraw)
            event = next(e for e in ledger['events'] if e.get('type') == 'sampleGET'
                         and e['request']['id'] == binding['requestId'])
            require(cap['evidenceMode'] == 'LIVE_OBSERVATION'
                    and cap['state'] == 'RAW_CAPTURED_UNQUALIFIED' and cap['httpStatus'] == 200
                    and cap['request'] == event['request']
                    and cap['bodySHA256'] == event['sha256'] and cap['bodyBytes'] == event['bytes']
                    and rb['status'] == 'ACCEPTED_DEMO_PRICE_READBACK_ONLY'
                    and rb['mode'] == 'live' and rb['role'] == 'demo_prices'
                    and rb['requestId'] == binding['requestId']
                    and rb['sourceCaptureSHA256'] == binding['captureSHA256']
                    and rb['rawSHA256'] == cap['bodySHA256'] and rb['rawBytes'] == cap['bodyBytes']
                    and rb['symbol'] == 'AAPL.US' and rb['rows'] == 2
                    and rb['dates'] == ['2014-01-02', '2014-01-03']
                    and rb['QQQ1Accepted'] is False and rb['QQQ2Activated'] is False, 'PRICE_READBACK')
        else:
            require(receipt.get('priceEvidence') == {}, 'UNEXPECTED_PRICE_INPUTS')
    return receipt
