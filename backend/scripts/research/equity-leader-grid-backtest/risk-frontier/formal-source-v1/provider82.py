#!/usr/bin/env python3
"""Root-authorized fixed source batches; no URL/command input or new transport."""
from __future__ import annotations
import hashlib,json,os,re,sys,subprocess,shutil
from pathlib import Path
from urllib.parse import urlsplit
REPO=Path(__file__).resolve().parents[6]
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/provider82.py','scripts/research-phase33-provider82-sandbox.sh')
URLS={
 'https://sp.capco.org.cn:82/file/202603/hangyefenlei/2025shangban/hangyefenleigupiaodaima.pdf',
 'https://sp.capco.org.cn:82/file/202604/hangyefenlei/2025xiaban/2025xiabangupiaodaima.pdf',
 'https://sp.capco.org.cn:82/file/202609/gwfile/2026shangbangupiaodaima.pdf',
}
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



def validate_provider_url(url, where):
    if not isinstance(url,str) or url not in URLS:
        raise common.ContractError('PROVIDER82_URL_SCOPE', where+' must be an exact original official HTTPS82 PDF URL')
    v=urlsplit(url)
    return {'url':url,'host':'sp.capco.org.cn','port':82,'path':v.path,'query':''}

# This binding is deliberately confined to this dedicated private process.
common.validate_url = validate_provider_url

CaptureError=transport.CaptureError
ByteReader=transport.ByteReader
Response=transport.Response
HttpFramingError=transport.HttpFramingError
parse_response_head=transport.parse_response_head
_read_head=transport._read_head
_read_body=transport._read_body
import socket,ssl,ast,textwrap,inspect
from typing import Mapping,Tuple,Dict,Any

class Provider82Transport(transport.LiveTransport):
    def resolve(self,host):
        if host != 'sp.capco.org.cn':
            raise CaptureError('PROVIDER82_HOST_SCOPE','unexpected host')
        self.resolver_calls+=1
        self.actions.append('RESOLVER_CALLED')
        infos=socket.getaddrinfo(host,82,0,socket.SOCK_STREAM)
        addresses=[]
        for family,_type,_proto,_canon,sockaddr in infos:
            if family not in (socket.AF_INET,socket.AF_INET6):continue
            if sockaddr[0] not in addresses:addresses.append(sockaddr[0])
        return addresses
    def fetch(
        self,
        address: str,
        host: str,
        path: str,
        query: str,
        headers: Mapping[str, str],
        reader_limit: int,
    ) -> Tuple[Response, Dict[str, Any], str]:
        """Connect to the selected address and verify TLS against the original host.

        The request is written with http.client. The response head and the body are read
        with the strict framing of this stage: the status line, the header block, the
        Content-Length, the chunked framing and the early end of the stream are all
        checked while the bytes arrive.
        """
        if host != 'sp.capco.org.cn':
            raise CaptureError('PROVIDER82_HOST_SCOPE','unexpected host')
        import http.client

        self.connect_calls += 1
        self.actions.append("CONNECT_CALLED")
        raw = self._socket_factory(address, 82)
        try:
            raw.settimeout(5.0)
            raw.connect((address, 82))
            context = self._tls_context
            if context is None:
                context = ssl.create_default_context(cafile="/etc/ssl/certs/ca-certificates.crt")
                context.check_hostname = True
                context.verify_mode = ssl.CERT_REQUIRED
            tls_socket = context.wrap_socket(raw, server_hostname=host)
            self.actions.append("TLS_ESTABLISHED")
        except ssl.SSLCertVerificationError as error:
            self.actions.append("TLS_VERIFY_FAILED")
            try:
                raw.close()
            except OSError:
                pass
            raise CaptureError("TLS_VERIFY_FAILED", str(error)) from error
        except OSError as error:
            self.actions.append("CONNECT_FAILED")
            try:
                raw.close()
            except OSError:
                pass
            raise CaptureError("CONNECT_FAILED", str(error)) from error
        tls_info = {
            "peerAddress": address,
            "protocol": tls_socket.version() or "UNKNOWN",
            "cipher": (tls_socket.cipher() or ("UNKNOWN", 0, 0))[0],
        }
        target = path + (("?" + query) if query else "")
        connection = http.client.HTTPConnection(host, 82, timeout=10.0)
        connection.sock = tls_socket
        try:
            connection.putrequest("GET", target, skip_host=False, skip_accept_encoding=True)
            for name, value in headers.items():
                connection.putheader(name, value)
            connection.endheaders()
        except OSError as error:
            raise CaptureError("REQUEST_FAILED", str(error)) from error
        reader = ByteReader(lambda size: tls_socket.recv(size))
        try:
            parsed = parse_response_head(_read_head(reader))
            body, complete, framing_reason = _read_body(reader, parsed, reader_limit, getattr(self, "body_sink", None))
        except HttpFramingError as error:
            raise CaptureError(error.code, error.detail) from error
        finally:
            try:
                connection.close()
            except OSError:
                pass
        actions = ";".join(self.actions)
        return (
            Response(parsed.status, parsed.reason, parsed.headers, body, framing_reason),
            tls_info,
            actions,
        )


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
    if not isinstance(rs,list) or not 1<=len(rs)<=3:raise ValueError('request count')
    ids=[];urls=[]
    for r in rs:
        if not isinstance(r,dict) or set(r)!={'id','url','method','expectedBodyKind','maxResponseBytes','timeoutSeconds','headers'}:raise ValueError('request keys')
        if not isinstance(r['id'],str) or not re.fullmatch('[A-Z0-9][A-Z0-9-]{2,63}',r['id']) or r['id'] in ids:raise ValueError('request id')
        ids.append(r['id'])
        if r['url'] in urls:raise ValueError('duplicate URL')
        urls.append(r['url'])
        u=r['url']
        if not isinstance(u,str) or len(u)>2048 or any(ord(c)<33 or ord(c)>126 for c in u) or '@' in u or '#' in u:raise ValueError('URL characters')
        v=urlsplit(u)
        if u not in URLS or v.scheme!='https' or v.hostname!='sp.capco.org.cn' or v.port!=82:raise ValueError('URL scope')
        if r['method']!='GET' or r['expectedBodyKind']!='pdf':raise ValueError('method/kind')
        if type(r['maxResponseBytes']) is not int or r['maxResponseBytes']!=8388608 or type(r['timeoutSeconds']) is not int or r['timeoutSeconds']!=25:raise ValueError('response limits')
        h=r['headers']
        if not isinstance(h,dict) or set(h)!={'User-Agent','Accept','Referer'}:raise ValueError('header keys')
        if any(not isinstance(x,str) or len(x.encode())>512 or any(ord(c)<32 or ord(c)>126 for c in x) for x in h.values()):raise ValueError('header value')
    limits={'attempts':len(rs),'aggregateBodyBytes':len(rs)*8388608,'jobSeconds':900,'retries':0,'redirectFollows':0}
    if p['limits']!=limits or any(type(v) is not int for v in p['limits'].values()):raise ValueError('batch limits')
    return p


def current_plan():
    fields=common.read_authority_block((REPO/common.CHECKPOINT_RELATIVE_PATH).read_text())
    relative=fields.get('activeProvider82Plan','')
    if not re.fullmatch(r'phase33-provider82/[0-9]{2}\.json',relative):raise ValueError('batch path')
    common.reject_symlink_ancestors(str(REPO/DOC/relative))
    raw=(REPO/DOC/relative).read_bytes()
    if len(raw)>524288 or digest(raw)!=fields.get('activeProvider82PlanSha256'):raise ValueError('batch physical hash')
    return validate_plan(strict_json(raw)), relative, digest(raw)


def validate_gate(r,p,plan_sha):
    keys={'schemaVersion','batchId','owner','mode','jobId','planSha256','sourceClosure','sourceClosureSha256','engineeringReceiptSha256','nativeReceiptSha256','requestIds','limits','formalDataAccepted','performanceAuthorized','productionAuthorized'}
    if not isinstance(r,dict) or set(r)!=keys:raise ValueError('gate keys')
    expected={'schemaVersion':'elg.phase33.provider82-live.v1','batchId':p['batchId'],'owner':'Codex','mode':'FIXED_PROVIDER82_BATCH','jobId':p['liveJob'],'planSha256':plan_sha}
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
    if fields.get('activeProvider82Receipt')!='PHASE33_PROVIDER82_LIVE_GATE.json':raise ValueError('NO_PROVIDER82_GATE')
    raw=(REPO/DOC/fields['activeProvider82Receipt']).read_bytes()
    if digest(raw)!=fields.get('activeProvider82ReceiptSha256'):raise ValueError('gate physical hash')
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
            body = b'%PDF-1.4\nprovider82 fixture; not market evidence\n%%EOF\n'
            script = {urlsplit(r['url']).hostname: {'status':200, 'headers':[('Content-Type', 'application/pdf'),('Content-Length',str(len(body)))], 'bodyChunks':[body]}}
            active = transport.FixtureTransport(script)
        else:
            active = Provider82Transport()
        e = transport.capture_request(r, str(out), active, budget, str(out/'collector.log'))
        common.validate_envelope(e)
        if quarantine and (e['complete'] or e['outcome'] == transport.OUTCOME_CAPTURED):
            raise ValueError('static text must stay quarantined')
        envelopes.append(e)
    summary = {'schemaVersion':'elg.phase33.provider82-capture.v1','batchId':p['batchId'],'planSha256':current_plan()[2],'mode':mode,'envelopes':envelopes,'attempts':budget.http_requests,'bodyBytes':budget.body_bytes,'sourceClosure':closure(),'sourceClosureSha256':digest(common.canonical_bytes(closure())),'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
    with (out/'summary.json').open('xb') as f:
        f.write(common.canonical_bytes(summary))
    return summary


def readback(out, expected_mode):
    data = strict_json((out/'summary.json').read_bytes())
    p,_,plan_sha = current_plan()
    if (data.get('schemaVersion')!='elg.phase33.provider82-capture.v1' or data.get('batchId')!=p['batchId'] or data.get('planSha256')!=plan_sha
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
    def refused(label,fn):
        try:fn();checks[label]=False
        except (ValueError,AssertionError,OSError,common.ContractError,CaptureError):checks[label]=True
    checks['E1_valid_plan']=validate_plan(p)==p
    for label,fn in [
        ('extra',lambda x:x.update(extra=True)),
        ('443',lambda x:x['requests'][0].update(url=x['requests'][0]['url'].replace(':82',''))),
        ('host',lambda x:x['requests'][0].update(url='https://localhost:82/private')),
        ('port',lambda x:x['requests'][0].update(url=x['requests'][0]['url'].replace(':82',':83'))),
        ('query',lambda x:x['requests'][0].update(url=x['requests'][0]['url']+'?x=1')),
        ('job',lambda x:x.update(liveJob='../../escape')),
        ('capability',lambda x:x.update(formalDataAccepted=True)),
        ('budget',lambda x:x['limits'].update(attempts=99)),
        ('duplicate_url',lambda x:x['requests'].append(dict(x['requests'][0],id='OTHER-ID'))),
        ('method',lambda x:x['requests'][0].update(method='POST'))]:
        bad=json.loads(json.dumps(p));fn(bad);refused('E1_'+label,lambda:validate_plan(bad))
    refused('E1_duplicate_json',lambda:strict_json('{"a":1,"a":2}'))
    for url in URLS:checks['E1_supported_'+str(sorted(URLS).index(url))]=validate_provider_url(url,'test')['port']==82
    # Prove exactly three port deltas and one host assertion; no HTTP reimplementation.
    original=ast.parse(textwrap.dedent(inspect.getsource(transport.LiveTransport.fetch)))
    adapted=ast.parse(textwrap.dedent(inspect.getsource(Provider82Transport.fetch)))
    fn=adapted.body[0];assert isinstance(fn.body[1],ast.If);fn.body.pop(1)
    ports=[n for n in ast.walk(adapted) if isinstance(n,ast.Constant) and n.value==82]
    for n in ports:n.value=443
    checks['E2_fetch_AST_exact_delta']=len(ports)==3 and ast.dump(original)==ast.dump(adapted)
    import tests as accepted_tests
    raw=accepted_tests.StubSocket(accepted_tests.http_response(headers=(('Content-Type','application/pdf'),('Content-Length','9')),body=b'%PDF-1.4\n'))
    tls=accepted_tests.StubTlsContext();calls=[]
    def factory(address,port):calls.append((address,port));return raw
    t=Provider82Transport(socket_factory=factory,tls_context=tls)
    response,_,_=t.fetch('93.184.216.34','sp.capco.org.cn','/file/x.pdf','',{},8388608)
    checks['E2_connect_host_SNI']=raw.connected==('93.184.216.34',82) and calls==[('93.184.216.34',82)] and b'Host: sp.capco.org.cn:82\r\n' in raw.written and tls.server_hostnames==['sp.capco.org.cn'] and response.body==b'%PDF-1.4\n'
    failedraw=accepted_tests.StubSocket();failedtls=accepted_tests.StubTlsContext(failure=ssl.SSLCertVerificationError('fixture rejected'))
    t=Provider82Transport(socket_factory=lambda a,p:failedraw,tls_context=failedtls)
    try:t.fetch('93.184.216.34','sp.capco.org.cn','/','',{},8388608);checks['E2_TLS_fail_no_retry']=False
    except CaptureError as e:checks['E2_TLS_fail_no_retry']=e.code=='TLS_VERIFY_FAILED' and t.connect_calls==1 and failedraw.connected==('93.184.216.34',82)
    dns=[];old=socket.getaddrinfo
    try:
        socket.getaddrinfo=lambda *args:(dns.append(args) or [(socket.AF_INET,socket.SOCK_STREAM,6,'',('93.184.216.34',82))])
        t=Provider82Transport();addresses=t.resolve('sp.capco.org.cn')
        checks['E2_resolve82_once']=addresses==['93.184.216.34'] and len(dns)==1 and dns[0][1]==82 and t.resolver_calls==1
        refused('E2_wrong_host_no_DNS',lambda:t.resolve('www.capco.org.cn'))
        checks['E2_wrong_host_resolver_unchanged']=len(dns)==1
    finally:socket.getaddrinfo=old
    c=closure();plan_sha=current_plan()[2]
    g=dict(schemaVersion='elg.phase33.provider82-live.v1',batchId=p['batchId'],owner='Codex',mode='FIXED_PROVIDER82_BATCH',jobId=p['liveJob'],planSha256=plan_sha,sourceClosure=c,sourceClosureSha256=digest(common.canonical_bytes(c)),engineeringReceiptSha256='a'*64,nativeReceiptSha256='b'*64,requestIds=sorted(x['id'] for x in p['requests']),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
    checks['E3_valid_gate']=validate_gate(g,p,plan_sha)==g
    for k,v in [('owner','OTHER'),('planSha256','0'*64),('sourceClosureSha256','0'*64),('formalDataAccepted',True)]:
        bad=dict(g);bad[k]=v;refused('E3_'+k,lambda:validate_gate(bad,p,plan_sha))
    refused('E3_inner_missing_gate',lambda:capture(p,'live',out/'denied'))
    checks['E3_no_denied_output']=not (out/'denied').exists()
    launcher=REPO/OWN[1]
    checks['E5_gate_metadata_location']='${CHECKPOINT_RELATIVE%/*}/PHASE33_PROVIDER82_LIVE_GATE.json' in launcher.read_text()
    proc=subprocess.run(['bash',str(launcher),'--mode=live','--job='+p['liveJob'],'--out=/work/provider82/capture'],capture_output=True,text=True,timeout=20)
    checks['E3_outer_missing_gate']=proc.returncode!=0 and 'NO_PROVIDER82_GATE' in proc.stderr and not (Path.home()/'.local/share/fams-research/jobs'/p['liveJob']).exists()
    for label,args in [('job',['--mode=live','--job=OTHER','--out=/work/provider82/capture']),('path',['--mode=fixture','--job='+p['fixtureJob'],'--out=/work/other']),('URL',['--url='+p['requests'][0]['url']])]:
        proc=subprocess.run(['bash',str(launcher),*args],capture_output=True,text=True,timeout=20);checks['E5_CLI_'+label]=proc.returncode==2
    fake=out/'metadata';target=fake/common.CHECKPOINT_RELATIVE_PATH;target.parent.mkdir(parents=True,exist_ok=True)
    rel=current_plan()[1];plan_target=fake/DOC/rel;plan_target.parent.mkdir(parents=True,exist_ok=True);plan_target.write_bytes((REPO/DOC/rel).read_bytes())
    for relative in list(ACCEPTED)+list(OWN):
        f=fake/relative;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes((REPO/relative).read_bytes())
    base='## 当前状态与唯一执行权威\n- activeProvider82Plan: `'+rel+'`\n- activeProvider82PlanSha256: `'+plan_sha+'`\n- activeProvider82Receipt: `none`\n- activeProvider82ReceiptSha256: `none`\n'
    target.write_text(base+'\n## 历史\n- activeProvider82Receipt: `PHASE33_PROVIDER82_LIVE_GATE.json`\n- activeProvider82ReceiptSha256: `'+('a'*64)+'`\n')
    preflight=launcher.read_text().split("<<'PREFLIGHT'\n",1)[1].split('\nPREFLIGHT\n',1)[0]
    def outer(mode):return subprocess.run([sys.executable,'-B','-c',preflight,str(fake),mode,p['fixtureJob' if mode=='fixture' else 'liveJob']],capture_output=True,text=True,timeout=20)
    proc=outer('live');checks['E3_outer_history']=proc.returncode!=0 and 'NO_PROVIDER82_GATE' in proc.stderr
    target.write_text(base.replace('`none`','`PHASE33_PROVIDER82_LIVE_GATE.json`',1).replace('`none`','`'+digest(common.canonical_bytes(g))+'`',1))
    gate=fake/DOC/'PHASE33_PROVIDER82_LIVE_GATE.json';gate.write_bytes(common.canonical_bytes(g))
    checks['E3_outer_valid_gate']=outer('live').returncode==0
    original=gate.read_bytes();gate.write_bytes(original+b' ');checks['E3_outer_physical_digest']=outer('live').returncode!=0;gate.write_bytes(original)
    source=fake/OWN[0];source.write_bytes(source.read_bytes()+b'\n# drift\n');checks['E3_outer_source_drift']=outer('live').returncode!=0
    target.write_text(base.replace(plan_sha,'0'*64));proc=outer('fixture');checks['E1_outer_plan_digest']=proc.returncode!=0 and 'batch hash' in proc.stderr
    data=capture(p,'fixture',out/'fixture',native=False)
    checks['E4_PDF_fixture']=data['attempts']==len(p['requests']) and all(e['complete'] and e['url']==p['requests'][i]['url'] and e['detectedBodyKind']=='pdf' for i,e in enumerate(data['envelopes']))
    proc=subprocess.run([sys.executable,'-B',str(Path(__file__)),'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=20)
    checks['E4_new_process_readback']=proc.returncode==0
    refused('E4_exclusive',lambda:capture(p,'fixture',out/'fixture',native=False))
    for label,script in [('missing_bytes',{'status':200,'headers':[('Content-Type','application/pdf'),('Content-Length','99')],'bodyChunks':[b'%PDF-short']}),('wrong_MIME',{'status':200,'headers':[('Content-Type','application/json')],'bodyChunks':[b'{"not":"pdf"}']})]:
        d=out/label;d.mkdir();budget=transport.Budget();e=transport.capture_request(p['requests'][0],str(d),transport.FixtureTransport({'sp.capco.org.cn':script}),budget,str(d/'collector.log'))
        checks['E4_'+label]=not e['complete'] and e['outcome']!=transport.OUTCOME_CAPTURED
    for kind in ('mode','url','plan','body','envelope'):
        d=out/('bad-'+kind);shutil.copytree(out/'fixture',d);s=strict_json((d/'summary.json').read_bytes());e=s['envelopes'][0]
        if kind=='mode':s['mode']='live'
        elif kind=='plan':s['planSha256']='0'*64
        elif kind=='url':
            e['url']=e['url'].replace(':82','');(d/(e['requestId']+'.envelope.json')).write_bytes(common.canonical_bytes(e))
        elif kind=='body':
            with (d/Path(e['bodyPath']).name).open('ab') as f:f.write(b'changed')
        else:
            with (d/(e['requestId']+'.envelope.json')).open('ab') as f:f.write(b' ')
        (d/'summary.json').write_bytes(common.canonical_bytes(s));refused('E4_'+kind,lambda:readback(d,'fixture'))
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
    if mode not in ('fixture','live') or str(out)!='/work/provider82/capture' or args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed batch routing')
    r=capture(p,mode,out);print(json.dumps({'attempts':r['attempts'],'captured':sum(e['complete'] for e in r['envelopes']),'bodyBytes':r['bodyBytes']}));return 0

if __name__=='__main__':
    try:sys.exit(main())
    except (ValueError,AssertionError,RuntimeError,OSError) as e:print('BATCH_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
