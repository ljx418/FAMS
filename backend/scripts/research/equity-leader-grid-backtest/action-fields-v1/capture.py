"""Fixed-request opaque relay. All content interpretation belongs to offline normalize.py."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import time

SCOPE='LEADER_ACTION_FIELDS_RIGHTS_20261116'
CONTRACT_SHA='416ff1d1c5d75c347eef1cd2cb6e8e5043d6c75ad43298c76cf429d3bf46efe7'
INPUT_SHA='124bf52540815fffb9d3542b6aff84c6189f426b2234a46d4f4467c46e876316'
DOC='docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/'
OLD='backend/scripts/research/equity-leader-grid-backtest/ten-year-data/capture.py'
PREFIX='backend/scripts/research/equity-leader-grid-backtest/action-fields-v1/'
SOURCES=['scripts/research-leader-action-fields-sandbox.sh',*[PREFIX+n+'.py' for n in ['capture','normalize','tests']],
 *['backend/src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/'+n+'.ts' for n in ['contracts','state','independent-audit']],
 'backend/scripts/research/equity-leader-grid-backtest/rights-lifecycle-v1/verify.ts',OLD,
 'backend/scripts/research/equity-leader-grid-backtest/ten-year-data/qualify.py']
def sha(b):return hashlib.sha256(b).hexdigest()
def require(x,s):
    if not x:raise ValueError(s)
def read(path):return json.loads(Path(path).read_text())
def once(path,obj):
    with Path(path).open('xb') as f:f.write((json.dumps(obj,ensure_ascii=False,sort_keys=True)+'\n').encode());f.flush();os.fsync(f.fileno())
def check_receipt(work=Path('/work'),repo=Path('/repo')):
    raw=(work/'receipt.json').read_bytes();r=json.loads(raw)
    require(r['scopeId']==SCOPE and r['mode'] in ('fixture','live'),'stage_mode')
    require(os.environ.get('FAMS_RESEARCH_SANDBOX')=='leader-action-fields-'+r['mode']+'-v1','isolated_entry_only')
    st=work.stat();require(r['nativeIdentity']=={'device':str(st.st_dev),'inode':str(st.st_ino)},'native_identity')
    require(set(r['sourceHashes'])==set(SOURCES),'source_exact_set')
    for rel,pin in r['sourceHashes'].items():
        p=repo/rel;require(p.is_file() and not any(x.is_symlink() for x in [p,*p.parents]) and sha(p.read_bytes())==pin,'source_changed')
    require(sha((repo/DOC/'1224_ACTION_FIELDS_RIGHTS_FROZEN_CONTRACT.md').read_bytes())==CONTRACT_SHA,'contract_changed')
    planraw=(repo/DOC/'1225_ACTION_FIELDS_RIGHTS_INPUTS.json').read_bytes();require(sha(planraw)==INPUT_SHA,'input_changed');inputs=json.loads(planraw)
    for entry in inputs['readonlySources']:
        if entry['path'] in r['sourceHashes']:require(r['sourceHashes'][entry['path']]==entry['sha256'],'accepted_source_pin_changed')
    request=r['request'];gate=r['gate'];require(request==gate['request'],'gate_request_identity')
    require(type(request['attempt']) is int and 1<=request['attempt']<=2,'attempt_limit')
    allowed=inputs['requests'] if r['provider']=='sina' else r.get('officialRequests',[])
    expected=[q for q in allowed if q['id']==request['id']];require(len(expected)==1,'request_not_frozen')
    require(set(request)==set(expected[0]) and all(request[k]==expected[0][k] for k in request if k!='attempt'),'request_differs_from_frozen')
    require(type(r['maxBodyBytes']) is int and 0<r['maxBodyBytes']<=(2097152 if r['provider']=='sina' else 8388608),'body_limit')
    if r['mode']=='live':
        require(gate['authorized'] is True and gate['sourceHashes']==r['sourceHashes'] and gate['contractSha256']==CONTRACT_SHA and gate['inputSha256']==INPUT_SHA,'root_live_gate')
        require(time.time()<=gate['expiresAtEpoch'],'gate_expired')
        consume_bytes=(work/'consumed.json').read_bytes();require(sha(consume_bytes)==r['consumptionSha256'],'consumption_record_changed');consumed=json.loads(consume_bytes)
        require(consumed['request']==request and consumed['jobId']==gate['jobId'] and consumed['nativeIdentity']==r['nativeIdentity'],'consumption_request_job_identity')
        accepted=(repo/'engineering-acceptance.json').read_bytes();require(sha(accepted)==gate['engineeringAcceptanceSha256'],'engineering_acceptance_binding')
        acceptance=json.loads(accepted);require(acceptance['accepted'] is True and acceptance['sourceHashes']==r['sourceHashes'],'engineering_not_accepted')
    return r
def accepted_wire(repo=Path('/repo')):
    spec=importlib.util.spec_from_file_location('accepted_opaque_tls',repo/OLD);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
def main():
    work=Path('/work');r=check_receipt();wire=accepted_wire();wire.validate_request(r['request'],r['provider']);transport=None
    if r['mode']=='fixture':
        checks={'productionNotMounted':not Path('/repo/backend/prisma').exists(),'hostPathNotMounted':not Path('/mnt').exists(),'noProxyOrCredentialEnv':not any(k.lower().endswith('proxy') or 'TOKEN' in k for k in os.environ),'capabilitiesDropped':next(x for x in Path('/proc/self/status').read_text().splitlines() if x.startswith('CapEff:')).split()[1]=='0000000000000000'}
        try:
            with (work/'snapshot'/SOURCES[0]).open('ab'):pass
            checks['snapshotReadOnly']=False
        except OSError:checks['snapshotReadOnly']=True
        try:socket.create_connection(('1.1.1.1',443),timeout=1);checks['networkDisabled']=False
        except OSError:checks['networkDisabled']=True
        once(work/'namespace-checks.json',checks);require(all(checks.values()),'fixture_namespace_failed')
        body=b'<html><title>fixture</title></html>';call=lambda *_:(200,{'content-length':str(len(body))},iter([body]))
    else:transport=wire.FixedTLS();call=transport.stream
    try:result=wire.capture_one(r,work,call)
    finally:once(work/'transport-audit.json',transport.audit if transport else [])
    envelope={'scopeId':SCOPE,'legacyImplementationScope':result['scopeId'],'request':r['request'],'mode':r['mode'],'provider':r['provider'],
      'nativeIdentity':r['nativeIdentity'],'receiptSha256':sha((work/'receipt.json').read_bytes()),'legacyCaptureSha256':sha((work/'capture.json').read_bytes()),
      'consumptionSha256':r.get('consumptionSha256'),'sourceHashes':r['sourceHashes'],'state':result['state'],'bytes':result['bytes'],'sha256':result['sha256'],'remoteBodyParsed':False,'economicReady':False}
    once(work/'envelope.json',envelope);print(json.dumps(envelope,ensure_ascii=False),flush=True)
    return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 1
if __name__=='__main__':raise SystemExit(main())
