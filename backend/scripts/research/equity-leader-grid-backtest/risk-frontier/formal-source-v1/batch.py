#!/usr/bin/env python3
"""Root-authorized fixed source batches; no URL/command input or new transport."""
from __future__ import annotations
import hashlib,json,os,re,sys,subprocess,shutil
from pathlib import Path
from urllib.parse import urlsplit
REPO=Path(__file__).resolve().parents[6]
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/batch.py','scripts/research-phase33-batch-sandbox.sh')
HOSTS={'www.capco.org.cn','sp.capco.org.cn','www.csrc.gov.cn','oss-ch.csindex.com.cn','www.csindex.com.cn','static.cninfo.com.cn','pypi.org','files.pythonhosted.org'}
ACCEPTED = {
 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'),
 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'),
 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/tests.py': (67502, '058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'),
 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'),
}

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

def validate_plan(p):
    keys={'schemaVersion','batchId','owner','fixtureJob','liveJob','requests','limits','formalDataAccepted','performanceAuthorized','productionAuthorized'}
    if not isinstance(p,dict) or set(p)!=keys:raise ValueError('plan keys')
    if p['schemaVersion']!='elg.phase33.source-batch.v1' or p['owner']!='Codex' or not isinstance(p['batchId'],str) or not re.fullmatch('[A-Z][A-Z0-9-]{1,63}',p['batchId']):raise ValueError('plan identity')
    for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized'):
        if p[k] is not False:raise ValueError('plan capability')
    for k in ('fixtureJob','liveJob'):
        if not isinstance(p[k],str) or not re.fullmatch(r'elg-phase33-[A-Za-z0-9][A-Za-z0-9._-]{0,63}',p[k]):raise ValueError('unsafe job')
    if p['fixtureJob']==p['liveJob']:raise ValueError('same jobs')
    rs=p['requests']
    if not isinstance(rs,list) or not 1<=len(rs)<=4:raise ValueError('request count')
    ids=[]
    for r in rs:
        if not isinstance(r,dict) or set(r)!={'id','url','method','expectedBodyKind','maxResponseBytes','timeoutSeconds','headers'}:raise ValueError('request keys')
        if not isinstance(r['id'],str) or not re.fullmatch('[A-Z0-9][A-Z0-9-]{2,63}',r['id']) or r['id'] in ids:raise ValueError('request id')
        ids.append(r['id'])
        u=r['url']
        if not isinstance(u,str) or len(u)>2048 or any(ord(c)<33 or ord(c)>126 for c in u) or '@' in u or '#' in u:raise ValueError('URL characters')
        v=urlsplit(u)
        if v.scheme!='https' or v.hostname not in HOSTS or v.port not in (None,443) or not v.path.startswith('/'):raise ValueError('URL scope')
        if r['method']!='GET' or r['expectedBodyKind'] not in ('json','pdf','quarantine_text'):raise ValueError('method/kind')
        if type(r['maxResponseBytes']) is not int or r['maxResponseBytes']!=8388608 or type(r['timeoutSeconds']) is not int or r['timeoutSeconds']!=25:raise ValueError('response limits')
        h=r['headers']
        if not isinstance(h,dict) or set(h)!={'User-Agent','Accept','Referer'}:raise ValueError('header keys')
        if any(not isinstance(x,str) or len(x.encode())>512 or any(ord(c)<32 or ord(c)>126 for c in x) for x in h.values()):raise ValueError('header value')
    limits={'attempts':len(rs),'aggregateBodyBytes':len(rs)*8388608,'jobSeconds':900,'retries':0,'redirectFollows':0}
    if p['limits']!=limits or any(type(v) is not int for v in p['limits'].values()):raise ValueError('batch limits')
    return p


def current_plan():
    fields=common.read_authority_block((REPO/common.CHECKPOINT_RELATIVE_PATH).read_text())
    relative=fields.get('activeBatchPlan','')
    if not re.fullmatch(r'phase33-source-batches/[0-9]{2}\.json',relative):raise ValueError('batch path')
    common.reject_symlink_ancestors(str(REPO/DOC/relative))
    raw=(REPO/DOC/relative).read_bytes()
    if len(raw)>524288 or digest(raw)!=fields.get('activeBatchPlanSha256'):raise ValueError('batch physical hash')
    return validate_plan(strict_json(raw)), relative, digest(raw)


def validate_gate(r,p,plan_sha):
    keys={'schemaVersion','batchId','owner','mode','jobId','planSha256','sourceClosure','sourceClosureSha256','engineeringReceiptSha256','nativeReceiptSha256','requestIds','limits','formalDataAccepted','performanceAuthorized','productionAuthorized'}
    if not isinstance(r,dict) or set(r)!=keys:raise ValueError('gate keys')
    expected={'schemaVersion':'elg.phase33.source-batch-live.v1','batchId':p['batchId'],'owner':'Codex','mode':'FIXED_SOURCE_BATCH','jobId':p['liveJob'],'planSha256':plan_sha}
    if any(r[k]!=v for k,v in expected.items()):raise ValueError('gate identity')
    if any(r[k] is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('gate capability')
    for k in ('engineeringReceiptSha256','nativeReceiptSha256'):
        if not isinstance(r[k],str) or not common.is_digest(r[k]):raise ValueError('gate receipt')
    if r['sourceClosure']!=closure() or r['sourceClosureSha256']!=digest(common.canonical_bytes(closure())):raise ValueError('gate source drift')
    if r['requestIds']!=sorted(x['id'] for x in p['requests']) or r['limits']!=p['limits']:raise ValueError('gate requests/limits')
    return r


def read_gate(p):
    actual,_,plan_sha=current_plan()
    if actual!=p:raise ValueError('current batch changed')
    fields=common.read_authority_block((REPO/common.CHECKPOINT_RELATIVE_PATH).read_text())
    if fields.get('activeBatchReceipt')!='PHASE33_SOURCE_BATCH_LIVE_GATE.json':raise ValueError('NO_BATCH_GATE')
    raw=(REPO/DOC/fields['activeBatchReceipt']).read_bytes()
    if digest(raw)!=fields.get('activeBatchReceiptSha256'):raise ValueError('gate physical hash')
    return validate_gate(strict_json(raw),p,plan_sha)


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
    budget.remaining_requests = len(p['requests'])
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
    summary = {'schemaVersion':'elg.phase33.batch-capture.v1','batchId':p['batchId'],'planSha256':current_plan()[2],'mode':mode,'envelopes':envelopes,'attempts':budget.http_requests,'bodyBytes':budget.body_bytes,'sourceClosure':closure(),'sourceClosureSha256':digest(common.canonical_bytes(closure())),'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
    with (out/'summary.json').open('xb') as f:
        f.write(common.canonical_bytes(summary))
    return summary


def readback(out, expected_mode):
    data = strict_json((out/'summary.json').read_bytes())
    p,_,plan_sha = current_plan()
    if (data.get('schemaVersion')!='elg.phase33.batch-capture.v1' or data.get('batchId')!=p['batchId'] or data.get('planSha256')!=plan_sha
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


def verify(p,out):
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline sandbox required')
    out.mkdir(parents=True,exist_ok=False);checks={}
    checks['B1_valid_plan']=validate_plan(p)==p
    mutations=[('extra_key',lambda x:x.update(extra=True)),('URL',lambda x:x['requests'][0].update(url='https://localhost/private')),('URL_length',lambda x:x['requests'][0].update(url='https://www.capco.org.cn/'+('a'*2048))),('CRLF',lambda x:x['requests'][0].update(url=x['requests'][0]['url']+'\r\n')),('job',lambda x:x.update(liveJob='../../escape')),('budget',lambda x:x['limits'].update(attempts=99)),('capability',lambda x:x.update(performanceAuthorized=True)),('duplicate_id',lambda x:x['requests'].append(dict(x['requests'][0])))]
    for label,fn in mutations:
        bad=json.loads(json.dumps(p));fn(bad)
        try:validate_plan(bad);checks['B1_'+label]=False
        except (ValueError,TypeError):checks['B1_'+label]=True
    try:strict_json('{"a":1,"a":2}');checks['B1_duplicate_json']=False
    except ValueError:checks['B1_duplicate_json']=True
    c=closure();plan_sha=current_plan()[2]
    g=dict(schemaVersion='elg.phase33.source-batch-live.v1',batchId=p['batchId'],owner='Codex',mode='FIXED_SOURCE_BATCH',jobId=p['liveJob'],planSha256=plan_sha,sourceClosure=c,sourceClosureSha256=digest(common.canonical_bytes(c)),engineeringReceiptSha256='a'*64,nativeReceiptSha256='b'*64,requestIds=sorted(x['id'] for x in p['requests']),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
    checks['B2_valid_gate']=validate_gate(g,p,plan_sha)==g
    for k,v in [('owner','OTHER'),('planSha256','0'*64),('sourceClosureSha256','0'*64),('formalDataAccepted',True)]:
        bad=dict(g);bad[k]=v
        try:validate_gate(bad,p,plan_sha);checks['B2_'+k]=False
        except ValueError:checks['B2_'+k]=True
    try:capture(p,'live',out/'denied');checks['B2_missing_gate']=False
    except ValueError:checks['B2_missing_gate']=not (out/'denied').exists()
    launcher=REPO/OWN[1]
    checks['B5_live_receipt_mapping']='${CHECKPOINT_RELATIVE%/*}/PHASE33_SOURCE_BATCH_LIVE_GATE.json' in launcher.read_text() and '${PLAN_RELATIVE%/*}/PHASE33_SOURCE_BATCH_LIVE_GATE.json' not in launcher.read_text()
    proc=subprocess.run(['bash',str(launcher),'--mode=live','--job='+p['liveJob'],'--out=/work/batch/capture'],capture_output=True,text=True,timeout=20)
    checks['B2_outer_missing_gate']=proc.returncode!=0 and 'NO_BATCH_GATE' in proc.stderr and not (Path.home()/'.local/share/fams-research/jobs'/p['liveJob']).exists()
    for label,args in [('job',['--mode=live','--job=OTHER','--out=/work/batch/capture']),('path',['--mode=fixture','--job='+p['fixtureJob'],'--out=/work/other'])]:
        proc=subprocess.run(['bash',str(launcher),*args],capture_output=True,text=True,timeout=20);checks['B5_'+label]=proc.returncode==2
    fake=out/'metadata';target=fake/common.CHECKPOINT_RELATIVE_PATH;target.parent.mkdir(parents=True,exist_ok=True)
    rel=current_plan()[1];plan_target=fake/DOC/rel;plan_target.parent.mkdir(parents=True,exist_ok=True);plan_target.write_bytes((REPO/DOC/rel).read_bytes())
    for relative in ACCEPTED:
        f=fake/relative;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes((REPO/relative).read_bytes())
    base='## 当前状态与唯一执行权威\n- activeBatchPlan: `'+rel+'`\n- activeBatchPlanSha256: `'+plan_sha+'`\n- activeBatchReceipt: `none`\n- activeBatchReceiptSha256: `none`\n'
    target.write_text(base+'\n## 历史\n- activeBatchReceipt: `PHASE33_SOURCE_BATCH_LIVE_GATE.json`\n- activeBatchReceiptSha256: `'+('a'*64)+'`\n')
    preflight=launcher.read_text().split("<<'PREFLIGHT'\n",1)[1].split('\nPREFLIGHT\n',1)[0]
    proc=subprocess.run([sys.executable,'-B','-c',preflight,str(fake),'live',p['liveJob']],capture_output=True,text=True,timeout=20)
    checks['B2_outer_history']=proc.returncode!=0 and 'NO_BATCH_GATE' in proc.stderr
    target.write_text(base.replace(plan_sha,'0'*64))
    proc=subprocess.run([sys.executable,'-B','-c',preflight,str(fake),'fixture',p['fixtureJob']],capture_output=True,text=True,timeout=20)
    checks['B1_outer_physical_hash']=proc.returncode!=0 and 'batch hash' in proc.stderr
    p4=json.loads(json.dumps(p));p4['requests']=[dict(p['requests'][0],id='COUNT-'+str(i)) for i in range(4)];p4['limits']=dict(p['limits'],attempts=4,aggregateBodyBytes=4*8388608)
    checks['B3_four_request_fixture']=validate_plan(p4)==p4 and capture(p4,'fixture',out/'count-four',native=False)['attempts']==4
    data=capture(p,'fixture',out/'fixture',native=False)
    expected=sum(r['expectedBodyKind']!='quarantine_text' for r in p['requests'])
    checks['B3_fixture']=data['attempts']==len(p['requests']) and sum(e['complete'] for e in data['envelopes'])==expected
    proc=subprocess.run([sys.executable,'-B',str(Path(__file__)),'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=20)
    checks['B4_new_process_readback']=proc.returncode==0
    try:capture(p,'fixture',out/'fixture',native=False);checks['B4_exclusive']=False
    except FileExistsError:checks['B4_exclusive']=True
    for kind in ('mode','url','plan','body','envelope'):
        d=out/('bad-'+kind);shutil.copytree(out/'fixture',d);s=strict_json((d/'summary.json').read_bytes());e=s['envelopes'][0]
        if kind=='mode':s['mode']='live'
        elif kind=='plan':s['planSha256']='0'*64
        elif kind=='url':
            e['url']+='&forged=1';(d/(e['requestId']+'.envelope.json')).write_bytes(common.canonical_bytes(e))
        elif kind=='body':
            with (d/Path(e['bodyPath']).name).open('ab') as f:f.write(b'changed')
        else:
            with (d/(e['requestId']+'.envelope.json')).open('ab') as f:f.write(b' ')
        (d/'summary.json').write_bytes(common.canonical_bytes(s))
        try:readback(d,'fixture');checks['B4_'+kind]=False
        except ValueError:checks['B4_'+kind]=True
    result={'checks':checks,'passed':all(checks.values()),'sourceClosure':closure(),'planSha256':plan_sha,'networkRequests':0,'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
    with (out/'verify.json').open('xb') as f:f.write(common.canonical_bytes(result))
    return result


def main():
    args={}
    for arg in sys.argv[1:]:
        if not arg.startswith('--') or '=' not in arg:raise ValueError('argument')
        k,v=arg[2:].split('=',1)
        if k in args:raise ValueError('duplicate argument')
        args[k]=v
    mode=args.get('mode');out=Path(args.get('out',''))
    if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('native output')
    expected_keys={'mode','out','expected'} if mode=='readback' else ({'mode','out'} if mode=='verify' else {'mode','out','job'})
    if set(args)!=expected_keys:raise ValueError('argument set')
    p,_,_=current_plan()
    if mode=='verify':
        r=verify(p,out);print(json.dumps({'passed':r['passed'],'checks':len(r['checks'])}));return 0 if r['passed'] else 3
    if mode=='readback':
        if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline readback only')
        readback(out,args['expected']);print('{"readback":true}');return 0
    if mode not in ('fixture','live') or str(out)!='/work/batch/capture' or args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed batch routing')
    r=capture(p,mode,out);print(json.dumps({'attempts':r['attempts'],'captured':sum(e['complete'] for e in r['envelopes']),'bodyBytes':r['bodyBytes']}));return 0

if __name__=='__main__':
    try:sys.exit(main())
    except (ValueError,AssertionError,RuntimeError,OSError) as e:print('BATCH_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
