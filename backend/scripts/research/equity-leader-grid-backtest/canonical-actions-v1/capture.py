"""One opaque, Root-bound issuer-file request; no document parser runs here."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import time

SCOPE='LEADER_CANONICAL_ACTIONS_RUNNER_20261116'
DOC='docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/'
CONTRACT_SHA='d076d98f941f1e11724b8c9f309fc60ae759c3ededfbb5390a592b64939fd4e2'
INPUT_SHA='ea8d11eeda2772ab9b280041069acdd958b0f66ecf5104094fab45a275a2aff7'
PREFIX='backend/scripts/research/equity-leader-grid-backtest/canonical-actions-v1/'
OLD='backend/scripts/research/equity-leader-grid-backtest/ten-year-data/capture.py'
SOURCES=['scripts/research-leader-issuer-evidence-sandbox.sh',*[PREFIX+n+'.py' for n in ('capture','normalize','pdf_fields','verify')],OLD,'backend/scripts/research/equity-leader-grid-backtest/action-fields-v1/normalize.py','backend/scripts/research/equity-leader-grid-backtest/ten-year-data/qualify.py']
def sha(b):return hashlib.sha256(b).hexdigest()
def require(v,s):
    if not v:raise ValueError(s)
def read(p):return json.loads(Path(p).read_text())
def once(p,v):
    with Path(p).open('xb') as f:f.write((json.dumps(v,ensure_ascii=False,sort_keys=True)+'\n').encode());f.flush();os.fsync(f.fileno())
def check():
    r=read('/work/receipt.json');require(r['scopeId']==SCOPE and r['mode'] in ('fixture','live'),'scope_mode');require(os.environ.get('FAMS_RESEARCH_SANDBOX')=='leader-issuer-'+r['mode']+'-v1','isolated_entry');s=Path('/work').stat();require(r['nativeIdentity']=={'device':str(s.st_dev),'inode':str(s.st_ino)},'native_identity');require(set(r['sourceHashes'])==set(SOURCES),'capture_source_exact_set')
    for rel,pin in r['sourceHashes'].items():
        p=Path('/repo')/rel;require(not any(a.is_symlink() for a in [p,*p.parents]) and sha(p.read_bytes())==pin,'capture_source_changed')
    require(sha((Path('/repo')/DOC/'1230_CANONICAL_ACTIONS_RUNNER_CONTRACT.md').read_bytes())==CONTRACT_SHA,'contract_changed');pb=(Path('/repo')/DOC/'1231_CANONICAL_ACTIONS_RUNNER_INPUTS.json').read_bytes();require(sha(pb)==INPUT_SHA,'input_changed');plan=json.loads(pb)
    for pin in plan['readonlySources']:
        if pin['path'] in r['sourceHashes']:require(r['sourceHashes'][pin['path']]==pin['sha256'],'accepted_source_changed')
    requests=read('/repo/request-plan.json');require(sha(Path('/repo/request-plan.json').read_bytes())==r['requestPlanSha256'],'request_plan_changed');matches=[x for x in requests['requests'] if x['id']==r['request']['id']];require(len(matches)==1 and set(matches[0])==set(r['request']) and all(r['request'][k]==matches[0][k] for k in r['request'] if k!='attempt'),'request_outside_exact_list')
    require(r['provider']=='official' and type(r['maxBodyBytes']) is int and 0<r['maxBodyBytes']<=8388608,'provider_or_body_limit')
    if r['mode']=='live':
        g=r['gate'];require(g['authorized'] is True and g['request']==r['request'] and g['sourceHashes']==r['sourceHashes'] and g['contractSha256']==CONTRACT_SHA and g['inputSha256']==INPUT_SHA and time.time()<=g['expiresAtEpoch'],'root_live_gate');b=Path('/work/consumed.json').read_bytes();require(sha(b)==r['consumptionSha256'],'consumption_changed');consumed=json.loads(b);require(consumed['request']==r['request'] and consumed['nativeIdentity']==r['nativeIdentity'] and consumed['jobId']==g['jobId'],'consumption_job_binding');a=Path('/repo/network-acceptance.json').read_bytes();require(sha(a)==g['networkAcceptanceSha256'] and json.loads(a)['sourceHashes']==r['sourceHashes'] and json.loads(a)['accepted'] is True,'network_acceptance')
    return r
def main():
    r=check();spec=importlib.util.spec_from_file_location('accepted_issuer_wire',Path('/repo')/OLD);wire=importlib.util.module_from_spec(spec);spec.loader.exec_module(wire);url=wire.validate_request(r['request'],'official');require(url.hostname in ('static.cninfo.com.cn','www.cninfo.com.cn','www.sse.com.cn','www.szse.cn'),'issuer_host');transport=None
    if r['mode']=='fixture':
        checks={'productionHidden':not Path('/repo/backend/prisma').exists(),'hostHidden':not Path('/mnt').exists(),'noCredentialsOrProxy':not any('TOKEN' in k or k.lower().endswith('proxy') for k in os.environ),'capabilitiesDropped':next(s for s in Path('/proc/self/status').read_text().splitlines() if s.startswith('CapEff:')).split()[1]=='0000000000000000'}
        try:
            with (Path('/work/snapshot')/SOURCES[0]).open('ab'):pass
            checks['snapshotReadOnly']=False
        except OSError:checks['snapshotReadOnly']=True
        try:socket.create_connection(('1.1.1.1',443),timeout=1);checks['networkDisabled']=False
        except OSError:checks['networkDisabled']=True
        once('/work/namespace-checks.json',checks);require(all(checks.values()),'namespace_fixture');body=b'%PDF-1.4 offline fixture, not issuer evidence';call=lambda *args:(200,{'content-length':str(len(body))},iter([body]))
    else:transport=wire.FixedTLS();call=transport.stream
    try:result=wire.capture_one(r,Path('/work'),call)
    finally:once('/work/transport-audit.json',transport.audit if transport else [])
    envelope={'scopeId':SCOPE,'legacyImplementationScope':result['scopeId'],'request':r['request'],'providerKey':url.hostname,'mode':r['mode'],'nativeIdentity':r['nativeIdentity'],'sourceHashes':r['sourceHashes'],'receiptSha256':sha(Path('/work/receipt.json').read_bytes()),'legacyCaptureSha256':sha(Path('/work/capture.json').read_bytes()),'consumptionSha256':r.get('consumptionSha256'),'bytes':result['bytes'],'sha256':result['sha256'],'state':result['state'],'remoteBodyParsed':False,'economicReady':False};once('/work/envelope.json',envelope);print(json.dumps(envelope),flush=True);return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 1
if __name__=='__main__':raise SystemExit(main())
