#!/usr/bin/env python3
"""One frozen four-request profile; reuse the accepted transport without editing it."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import shutil

REPO = Path(__file__).resolve().parents[6]
DOC = Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
PLAN = DOC / '313_PHASE_3_3_FORMAL_SOURCE_PROFILE_01.json'
PLAN_HASH = '2594c4513f909ee40b1e861baab19fbb577ec9e68f4bd5a12542527c62c862f9'
ACCEPTED = {
 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'),
 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'),
 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/tests.py': (67502, '058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'),
 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'),
}
OWN = ('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/profile.py', 'scripts/research-phase33-profile-sandbox.sh')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def strict_json(data):
    def pairs(items):
        result = {}
        for k, v in items:
            if k in result:
                raise ValueError('duplicate JSON key')
            result[k] = v
        return result
    def constant(_):
        raise ValueError('nonstandard JSON constant')
    return json.loads(data, object_pairs_hook=pairs, parse_constant=constant)


# Do not import the accepted modules until all their source bytes have been checked.
for relative, (size, sha) in ACCEPTED.items():
    raw = (REPO / relative).read_bytes()
    if len(raw) != size or digest(raw) != sha:
        raise RuntimeError('accepted source drift: ' + relative)
sys.path.insert(0, str(Path(__file__).parent))
import collector as transport  # checked, accepted code only
import contracts as common


def closure():
    return [{'path': str(p), 'bytes': (REPO/p).stat().st_size, 'sha256': digest((REPO/p).read_bytes())}
            for p in sorted(list(ACCEPTED) + list(OWN))]


def load_profile_bytes(raw):
    if digest(raw) != PLAN_HASH:
        raise ValueError('profile hash drift')
    p = strict_json(raw)
    assert p['profileId'] == 'FORMAL-SOURCE-01' and len(p['requests']) == 4
    for key in ('formalDataAccepted', 'performanceAuthorized', 'productionAuthorized'):
        assert p[key] is False
    c = p['calendarInput']
    for path_key, hash_key in [('path', 'sha256'), ('sourceReceiptPath', 'sourceReceiptSha256'), ('reviewReceiptPath', 'reviewReceiptSha256')]:
        assert digest((REPO/c[path_key]).read_bytes()) == c[hash_key], 'calendar identity'
    for r in p['requests']:
        common.validate_url(r['url'], 'profile.request.url')
    return p


def validate_gate(r, p):
    expected = {'schemaVersion','profileId','owner','mode','jobId','planSha256','sourceClosure','sourceClosureSha256','engineeringReceiptSha256','nativeBoundaryReceiptSha256','requestIds','limits','formalDataAccepted','performanceAuthorized','productionAuthorized'}
    if set(r) != expected:
        raise ValueError('gate keys')
    for key, value in {'schemaVersion':'elg.phase33.profile-live-receipt.v1','profileId':'FORMAL-SOURCE-01','owner':'Codex','mode':'LIVE_PROFILE_CAPTURE','jobId':'elg-phase33-profile01-live-20261112','planSha256':PLAN_HASH}.items():
        if r[key] != value:
            raise ValueError('gate ' + key)
    for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized'):
        if r[k] is not False:
            raise ValueError('gate capability')
    for k in ('engineeringReceiptSha256', 'nativeBoundaryReceiptSha256'):
        if not isinstance(r[k], str) or not common.is_digest(r[k]):
            raise ValueError('gate receipt hash')
    if r['sourceClosure'] != closure() or r['sourceClosureSha256'] != digest(common.canonical_bytes(closure())):
        raise ValueError('gate source drift')
    if r['requestIds'] != sorted(x['id'] for x in p['requests']) or r['limits'] != p['limits']:
        raise ValueError('gate requests/limits')
    return r


def read_gate(p):
    fields = common.read_authority_block((REPO/common.CHECKPOINT_RELATIVE_PATH).read_text())
    if fields.get('activeProfileReceipt') != 'PHASE33_PROFILE01_LIVE_SOURCE_GATE.json':
        raise ValueError('NO_PROFILE_GATE')
    path = REPO/DOC/fields['activeProfileReceipt']
    raw = path.read_bytes()
    if digest(raw) != fields.get('activeProfileReceiptSha256'):
        raise ValueError('gate physical hash')
    return validate_gate(strict_json(raw), p)


def require_native(mode):
    status = Path('/proc/self/status').read_text()
    if (os.environ.get('FAMS_PHASE33_SANDBOX') != mode or os.getpid() != 1
            or 'CapEff:\t0000000000000000' not in status or 'NoNewPrivs:\t1' not in status):
        raise ValueError('native boundary required')


def capture(p, mode, out, native=True):
    if mode == 'live':
        read_gate(p)  # before any writable directory or transport
        require_native(mode)
    elif native:
        require_native(mode)
    common.reject_symlink_ancestors(str(out))
    out.mkdir(parents=True, exist_ok=False)
    if native:
        transport.record_native_boundary(str(out), mode)
    budget = transport.Budget()
    budget.remaining_requests = 4
    budget.remaining_body_bytes = p['limits']['aggregateBodyBytes']
    envelopes = []
    for source in p['requests']:
        r = {k: v for k, v in source.items() if k != 'purpose'}
        quarantine = r['expectedBodyKind'] == 'quarantine_text'
        if quarantine:
            r['expectedBodyKind'] = None
        if mode == 'fixture':
            from urllib.parse import urlsplit
            body = b'/* static text; never execute */' if quarantine else b'{"fixture":true}'
            script = {urlsplit(r['url']).hostname: {'status':200, 'headers':[('Content-Type', 'application/javascript' if quarantine else 'application/json'),('Content-Length',str(len(body)))], 'bodyChunks':[body]}}
            active = transport.FixtureTransport(script)
        else:
            active = transport.LiveTransport()
        e = transport.capture_request(r, str(out), active, budget, str(out/'collector.log'))
        common.validate_envelope(e)
        if quarantine and (e['complete'] or e['outcome'] == transport.OUTCOME_CAPTURED):
            raise ValueError('static text must stay quarantined')
        envelopes.append(e)
    summary = {'schemaVersion':'elg.phase33.profile-capture.v1','profileId':p['profileId'],'mode':mode,'envelopes':envelopes,'attempts':budget.http_requests,'bodyBytes':budget.body_bytes,'sourceClosure':closure(),'sourceClosureSha256':digest(common.canonical_bytes(closure())),'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
    with (out/'summary.json').open('xb') as f:
        f.write(common.canonical_bytes(summary))
    return summary


def readback(out, expected_mode):
    data = strict_json((out/'summary.json').read_bytes())
    p = load_profile_bytes((REPO/PLAN).read_bytes())
    if (data.get('schemaVersion')!='elg.phase33.profile-capture.v1' or data.get('profileId')!='FORMAL-SOURCE-01'
            or data.get('mode')!=expected_mode or expected_mode not in ('fixture','live')
            or any(data.get(k) is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized'))):
        raise ValueError('readback profile/mode/capability')
    if data['sourceClosure'] != closure() or data['sourceClosureSha256'] != digest(common.canonical_bytes(closure())):
        raise ValueError('readback source drift')
    expected_ids = sorted(r['id'] for r in p['requests'])
    if sorted(e['requestId'] for e in data['envelopes']) != expected_ids:
        raise ValueError('readback ids')
    requests={r['id']:r for r in p['requests']}
    for e in data['envelopes']:
        common.validate_envelope(e)
        r=requests[e['requestId']]
        kind=None if r['expectedBodyKind']=='quarantine_text' else r['expectedBodyKind']
        if (e['url']!=r['url'] or e['method']!=r['method'] or e['expectedBodyKind']!=kind
                or (expected_mode=='fixture' and e['tls']['protocol']!='FIXTURE')
                or (expected_mode=='live' and e['tls']['protocol'] in ('FIXTURE','STUB-TLS'))):
            raise ValueError('readback request/mode identity')
        envelope_path = out/(e['requestId']+'.envelope.json')
        if envelope_path.is_symlink() or envelope_path.read_bytes() != common.canonical_bytes(e):
            raise ValueError('physical envelope identity')
        path = out/Path(e['bodyPath']).name
        if path.name not in (e['requestId']+'.body', e['requestId']+'.body.partial') or path.is_symlink():
            raise ValueError('body path')
        raw = path.read_bytes()
        if len(raw) != e['bodyBytes'] or digest(raw) != e['bodySha256']:
            raise ValueError('body identity')
    return data


def verify(p, out):
    if os.environ.get('FAMS_RESEARCH_SANDBOX') != 'offline-v1':
        raise ValueError('offline sandbox required')
    out.mkdir(parents=True, exist_ok=False)
    checks = {}
    checks['P1_profile_accepted'] = load_profile_bytes((REPO/PLAN).read_bytes()) == p
    for label, raw in [('changed_url', (REPO/PLAN).read_bytes().replace(b'indexCode=H00300',b'indexCode=H00999')), ('extra_key', (REPO/PLAN).read_bytes()+b' '), ('duplicate_json', b'{"a":1,"a":2}')]:
        try:
            if label == 'duplicate_json': strict_json(raw)
            else: load_profile_bytes(raw)
            checks['P1_'+label] = False
        except (ValueError, AssertionError): checks['P1_'+label] = True
    c = closure()
    gate = dict(schemaVersion='elg.phase33.profile-live-receipt.v1',profileId='FORMAL-SOURCE-01',owner='Codex',mode='LIVE_PROFILE_CAPTURE',jobId='elg-phase33-profile01-live-20261112',planSha256=PLAN_HASH,sourceClosure=c,sourceClosureSha256=digest(common.canonical_bytes(c)),engineeringReceiptSha256='a'*64,nativeBoundaryReceiptSha256='b'*64,requestIds=sorted(x['id'] for x in p['requests']),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
    checks['P2_gate_positive'] = validate_gate(gate,p) is gate
    forged_closure = json.loads(json.dumps(gate));forged_closure['sourceClosure'][0]['sha256']='0'*64
    try:validate_gate(forged_closure,p);checks['P3_closure_drift']=False
    except ValueError:checks['P3_closure_drift']=True
    for key,value in [('owner','ClaudeCode'),('sourceClosureSha256','0'*64),('formalDataAccepted',True),('requestIds',[])]:
        bad = dict(gate);bad[key]=value
        try:validate_gate(bad,p);checks['P2_'+key]=False
        except ValueError:checks['P2_'+key]=True
    # A bounded disposable source tree proves the pre-import byte gate for real.
    fake = out/'source-drift'
    for relative in list(ACCEPTED)+[OWN[0]]:
        target=fake/relative;target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes((REPO/relative).read_bytes())
    with (fake/next(iter(ACCEPTED))).open('ab') as f:f.write(b'\n# changed\n')
    proc=subprocess.run([sys.executable,'-B',str(fake/OWN[0]),'--mode=verify','--out=/work/never-created'],capture_output=True,text=True,timeout=20)
    checks['P3_preimport_actual_drift'] = proc.returncode != 0 and 'accepted source drift' in proc.stderr and not Path('/work/never-created').exists()
    launcher=REPO/OWN[1]
    for label,args in [('job',['--mode=live','--job=arbitrary','--plan='+str(PLAN),'--out=/work/profile01/capture']),('path',['--mode=fixture','--job=elg-phase33-profile01-native-20261112','--plan='+str(PLAN),'--out=/work/other']),('duplicate',['--mode=fixture','--mode=live','--job=elg-phase33-profile01-native-20261112','--plan='+str(PLAN),'--out=/work/profile01/capture'])]:
        proc=subprocess.run(['bash',str(launcher),*args],capture_output=True,text=True,timeout=20)
        checks['P6_'+label]=proc.returncode==2
    fixed_live=['--mode=live','--job=elg-phase33-profile01-live-20261112','--plan='+str(PLAN),'--out=/work/profile01/capture']
    proc=subprocess.run(['bash',str(launcher),*fixed_live],capture_output=True,text=True,timeout=20)
    checks['P2_outer_no_gate']=proc.returncode!=0 and 'NO_PROFILE_GATE' in proc.stderr and not (Path.home()/'.local/share/fams-research/jobs/elg-phase33-profile01-live-20261112').exists()
    # The exact fixed host preflight is exercised against disposable metadata, offline.
    for relative in ACCEPTED:
        (fake/relative).write_bytes((REPO/relative).read_bytes())
    c=p['calendarInput']
    for relative in [str(PLAN),c['path'],c['sourceReceiptPath'],c['reviewReceiptPath']]:
        target=fake/relative;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((REPO/relative).read_bytes())
    checkpoint=fake/common.CHECKPOINT_RELATIVE_PATH
    checkpoint.write_text('## 当前状态与唯一执行权威\n- activeProfileReceipt: `none`\n- activeProfileReceiptSha256: `none`\n\n## 历史\n- activeProfileReceipt: `PHASE33_PROFILE01_LIVE_SOURCE_GATE.json`\n- activeProfileReceiptSha256: `'+('a'*64)+'`\n')
    preflight=launcher.read_text().split("<<'PYHOST'\n",1)[1].split('\nPYHOST\n',1)[0]
    proc=subprocess.run([sys.executable,'-B','-c',preflight,str(fake),'live'],capture_output=True,text=True,timeout=20)
    checks['P2_outer_history_cannot_override']=proc.returncode!=0 and 'NO_PROFILE_GATE' in proc.stderr
    denied = out/'denied'
    try:capture(p,'live',denied);checks['P2_live_missing_gate']=False
    except ValueError:checks['P2_live_missing_gate']=not denied.exists()
    data = capture(p,'fixture',out/'fixture',native=False)
    checks['P4_fixture'] = len(data['envelopes'])==4 and sum(e['complete'] for e in data['envelopes'])==3 and data['envelopes'][2]['outcome']=='QUARANTINED'
    try:capture(p,'fixture',out/'fixture',native=False);checks['P5_exclusive']=False
    except FileExistsError:checks['P5_exclusive']=True
    process = subprocess.run([sys.executable,'-B',str(Path(__file__)),'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=20)
    checks['P5_new_process_readback'] = process.returncode==0
    shutil.copytree(out/'fixture', out/'tampered')
    body = out/'tampered'/Path(data['envelopes'][0]['bodyPath']).name
    with body.open('ab') as f:f.write(b'tampered')
    try:readback(out/'tampered','fixture');checks['P5_tamper']=False
    except ValueError:checks['P5_tamper']=True
    shutil.copytree(out/'fixture', out/'envelope-tampered')
    envelope_path=out/'envelope-tampered'/(data['envelopes'][0]['requestId']+'.envelope.json')
    with envelope_path.open('ab') as f:f.write(b' ')
    try:readback(out/'envelope-tampered','fixture');checks['P5_envelope_tamper']=False
    except ValueError:checks['P5_envelope_tamper']=True
    for case in ('mode','url'):
        copied=out/('relabel-'+case);shutil.copytree(out/'fixture',copied)
        summary=strict_json((copied/'summary.json').read_bytes())
        if case=='mode':summary['mode']='live'
        else:
            summary['envelopes'][0]['url']+='&forged=1'
            (copied/(summary['envelopes'][0]['requestId']+'.envelope.json')).write_bytes(common.canonical_bytes(summary['envelopes'][0]))
        (copied/'summary.json').write_bytes(common.canonical_bytes(summary))
        try:readback(copied,'fixture');checks['P5_relabel_'+case]=False
        except ValueError:checks['P5_relabel_'+case]=True
    result={'checks':checks,'passed':all(checks.values()),'sourceClosure':closure(),'networkRequests':0,'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
    with (out/'verify.json').open('xb') as f:f.write(common.canonical_bytes(result))
    return result


def main():
    args={}
    for arg in sys.argv[1:]:
        if not arg.startswith('--') or '=' not in arg:raise ValueError('arguments')
        k,v=arg[2:].split('=',1)
        if k in args:raise ValueError('duplicate argument')
        args[k]=v
    mode=args.get('mode');out=Path(args.get('out',''))
    if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('native output path')
    allowed={'mode','out','expected'} if mode=='readback' else ({'mode','out'} if mode=='verify' else {'mode','out','plan'})
    if set(args)!=allowed:raise ValueError('argument set')
    p=load_profile_bytes((REPO/PLAN).read_bytes())
    if mode=='verify':
        result=verify(p,out);print(json.dumps({'passed':result['passed'],'checks':len(result['checks'])}));return 0 if result['passed'] else 3
    if mode=='readback':
        if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline only')
        readback(out,args['expected']);print('{"readback":true}');return 0
    if mode not in ('live','fixture') or str(out)!='/work/profile01/capture' or args['plan']!='/repo/'+str(PLAN):raise ValueError('fixed routing')
    data=capture(p,mode,out);print(json.dumps({'attempts':data['attempts'],'captured':sum(e['complete'] for e in data['envelopes']),'bodyBytes':data['bodyBytes']}));return 0

if __name__=='__main__':
    try:sys.exit(main())
    except (ValueError,AssertionError,RuntimeError,OSError) as error:
        print('PROFILE_REFUSED: '+str(error),file=sys.stderr);sys.exit(2)
