"""Root-bound opaque issuer transport. Old accepted wire bytes remain immutable."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import time
from urllib.parse import urlsplit

SCOPE='LEADER_POLICY_BASELINE_20261116'
FREEZE_SHA='5c7a59cc0be389e5576c000e56478a015940ffaf61e8fe8f4822f9f327354ce1'
CONTRACT_SHA='cf81ddd85b88892a403401e15b1f1e120ec776e254d0b4266d8fad589446e484'
INPUT_SHA='644b95a8eb9b1004b52a9073e33f489e4f2c01a9790197cd079218d12a147fdc'
DOC='docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/'
PREFIX='backend/scripts/research/equity-leader-grid-backtest/issuer-evidence-v2/'
WIRE='backend/scripts/research/equity-leader-grid-backtest/ten-year-data/capture.py'
SOURCES=[PREFIX+'capture.py',PREFIX+'qualify.py','scripts/research-leader-issuer-evidence-v2-sandbox.sh',WIRE]
HOSTS={'static.cninfo.com.cn','www.cninfo.com.cn','www.sse.com.cn','www.szse.cn','disc.static.szse.cn'}
DISC_PATH='/disc/disk03/finalpage/2026-04-15/a033b72d-34e0-4757-9056-3e415ac30fb9.PDF'
def sha(b):return hashlib.sha256(b).hexdigest()
def need(v,s):
    if not v:raise ValueError(s)
def read(p):
    def pairs(xs):
        d={}
        for k,v in xs:need(k not in d,'duplicate_json_key');d[k]=v
        return d
    return json.loads(Path(p).read_bytes(),object_pairs_hook=pairs)
def once(p,v):
    with Path(p).open('xb') as f:f.write((json.dumps(v,sort_keys=True,ensure_ascii=False)+'\n').encode());f.flush();os.fsync(f.fileno())
def validate(request):
    need(isinstance(request,dict) and set(request)=={'id','symbol','eventIds','method','url','attempt'},'exact_request_schema')
    need(re.fullmatch(r'[A-Z][A-Z0-9_-]{1,50}',str(request['id'])) and re.fullmatch(r'[0-9]{6}',str(request['symbol'])),'request_identity')
    need(isinstance(request['eventIds'],list) and len(request['eventIds'])>0 and all(re.fullmatch(r'[a-f0-9]{64}',s) for s in request['eventIds']) and len(set(request['eventIds']))==len(request['eventIds']),'event_set')
    need(request['method']=='GET' and type(request['attempt']) is int and 1<=request['attempt']<=2,'method_attempt')
    u=request['url'];need(isinstance(u,str) and u.isascii() and len(u)<3000 and not any(ord(c)<33 for c in u) and '\\' not in u,'unsafe_url')
    p=urlsplit(u);need(p.scheme=='https' and p.hostname in HOSTS and p.port in (None,443) and p.username is None and p.password is None and not p.query and not p.fragment,'issuer_host')
    need(p.path.startswith('/') and p.path.rsplit('/',1)[-1] and '%' not in p.path and '..' not in p.path,'issuer_path')
    if p.hostname=='disc.static.szse.cn':need(p.path==DISC_PATH and request['symbol']=='300750','exact_disc_path_symbol')
    return p
def check():
    w=Path('/work');r=read(w/'receipt.json');need(r['scopeId']==SCOPE and r['mode'] in ('fixture','live'),'scope_mode')
    need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='leader-policy-issuer-'+r['mode']+'-v2','isolated_entry')
    st=w.stat();need(r['nativeIdentity']=={'device':str(st.st_dev),'inode':str(st.st_ino)},'native_identity')
    need(set(r['sourceHashes'])==set(SOURCES),'source_exact_set')
    for rel,pin in r['sourceHashes'].items():need(sha((Path('/repo')/rel).read_bytes())==pin,'source_changed')
    for rel,pin in [('b-freeze.json',FREEZE_SHA),(DOC+'1236_POLICY_BASELINE_CONTRACT.md',CONTRACT_SHA),(DOC+'1237_POLICY_BASELINE_INPUTS.json',INPUT_SHA)]:need(sha((Path('/repo')/rel).read_bytes())==pin,'frozen_input_changed')
    validate(r['request']);need(sha(Path('/repo/request-plan.json').read_bytes())==r['requestPlanSha256'],'request_plan_changed')
    plan=read('/repo/request-plan.json');need(plan['request']==r['request'] and plan['maxBodyBytes']==r['maxBodyBytes'],'exact_request_binding')
    need(type(r['maxBodyBytes']) is int and 0<r['maxBodyBytes']<=8388608,'body_limit')
    if r['mode']=='live':
        g=r['gate'];need(g['authorized'] is True and g['request']==r['request'] and g['sourceHashes']==r['sourceHashes'] and g['bFreezeSha256']==FREEZE_SHA and g['requestPlanSha256']==r['requestPlanSha256'] and g['nativeIdentity']==r['nativeIdentity'] and time.time()<=g['expiresAtEpoch'],'live_gate')
        cb=(w/'consumed.json').read_bytes();c=json.loads(cb);need(sha(cb)==r['consumptionSha256'] and c['request']==r['request'] and c['nativeIdentity']==r['nativeIdentity'],'pre_dns_consumption')
        ab=Path('/repo/network-acceptance.json').read_bytes();a=json.loads(ab);need(sha(ab)==g['networkAcceptanceSha256'] and a['accepted'] is True and a['sourceHashes']==r['sourceHashes'],'network_not_accepted')
    return r
def main():
    r=check();spec=importlib.util.spec_from_file_location('accepted_wire_v1',Path('/repo')/WIRE);wire=importlib.util.module_from_spec(spec);spec.loader.exec_module(wire)
    # Explicit compatibility extension: only this v2 receipt can add the one pinned
    # SZSE path, already checked above. TLS, DNS, deadlines and capture stay reused.
    wire.HOSTS=wire.HOSTS|{'disc.static.szse.cn'}
    transport=None
    if r['mode']=='fixture':
        checks={'businessHidden':not Path('/repo/backend/prisma').exists(),'hostHidden':not Path('/mnt').exists(),'noCredentialsOrProxy':not any('TOKEN' in k or k.lower().endswith('proxy') for k in os.environ),'capabilitiesDropped':next(x for x in Path('/proc/self/status').read_text().splitlines() if x.startswith('CapEff:')).split()[1]=='0000000000000000'}
        try:
            with (Path('/work/snapshot')/SOURCES[0]).open('ab'):pass
            checks['snapshotReadOnly']=False
        except OSError:checks['snapshotReadOnly']=True
        try:socket.create_connection(('1.1.1.1',443),timeout=1);checks['fixtureOffline']=False
        except OSError:checks['fixtureOffline']=True
        once('/work/namespace-checks.json',checks);need(all(checks.values()),'namespace_fixture')
        body=b'%PDF-1.4 explicit opaque fixture, not issuer evidence';call=lambda *_:(200,{'content-length':str(len(body))},iter([body]))
    else:transport=wire.FixedTLS();call=transport.stream
    try:result=wire.capture_one({**r,'provider':'official'},Path('/work'),call)
    finally:once('/work/transport-audit.json',transport.audit if transport else [])
    env={'scopeId':SCOPE,'request':r['request'],'mode':r['mode'],'nativeIdentity':r['nativeIdentity'],'sourceHashes':r['sourceHashes'],'receiptSha256':sha(Path('/work/receipt.json').read_bytes()),'consumptionSha256':r.get('consumptionSha256'),'captureSha256':sha(Path('/work/capture.json').read_bytes()),'bytes':result['bytes'],'sha256':result['sha256'],'transportState':result['state'],'remoteBodyParsed':False,'economicReady':False}
    once('/work/envelope.json',env);print(json.dumps(env),flush=True);return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 1
if __name__=='__main__':raise SystemExit(main())
