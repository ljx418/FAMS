#!/usr/bin/env python3
"""Private two-request public documentation POST. No general API capability."""
import hashlib,json,os,re,sys,subprocess,shutil,ssl
from pathlib import Path
from urllib.parse import urlsplit
from typing import Any,Mapping,Tuple,Dict
REPO=Path(__file__).resolve().parents[6]
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
PINNED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/batch.py': (19399, '611a7273d5548005f33581865fb73eebf9ad4b7663f28bd09dd08d38931fa703'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/tests.py': (67502, '058bffba00ec3ff695f9652c808acfd9b37fbbbf947179e60e523acc11bdb73b'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'scripts/research-phase33-batch-sandbox.sh': (11551, '4df4dc26da8971dc488bb44ee2e0b0df6cc083fda017b2cdcf8f59c81f3a1339')}
FROZEN_PLAN={'schemaVersion': 'elg.phase33.readonly-post-plan.v1', 'planId': 'PUBLIC-DOCUMENT-POST-01', 'owner': 'Codex', 'fixtureJob': 'elg-phase33-post-docs-native-final-20261112', 'liveJob': 'elg-phase33-post-docs-live-20261112', 'requests': [{'id': 'BAOSTOCK-DOC-MENU', 'url': 'https://www.baostock.com/helpdocs/api/menu', 'method': 'POST', 'bodyHex': '', 'bodyBytes': 0, 'bodySha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'headers': {'User-Agent': 'Mozilla/5.0', 'Accept': '*/*', 'Referer': 'https://www.baostock.com/', 'Content-Type': 'application/json', 'Content-Length': '0'}, 'maxResponseBytes': 8388608, 'timeoutSeconds': 25}, {'id': 'CNINFO-301718-IPO-INDEX', 'url': 'https://www.cninfo.com.cn/new/hisAnnouncement/query', 'method': 'POST', 'bodyHex': '73746f636b3d33303137313825324339393030303633323135267461624e616d653d66756c6c74657874267061676553697a653d333026706167654e756d3d3126636f6c756d6e3d737a73652663617465676f72793d26706c6174653d737a267365446174653d323032362d30392d30317e323032362d31302d3237267365617263686b65793d2545342542382538412545352542382538322545352538352541432545352539312538412545342542392541362673656369643d26736f72744e616d653d26736f7274547970653d266973484c7469746c653d74727565', 'bodyBytes': 222, 'bodySha256': 'c91cc1c5ed2b3c7a3109fc09c00449a8a16e970c1c992c8c523e8a0abe677b36', 'headers': {'User-Agent': 'Mozilla/5.0', 'Accept': '*/*', 'Referer': 'https://www.cninfo.com.cn/new/disclosure/stock?f002v=001001&stockCode=301718', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'Content-Length': '222'}, 'maxResponseBytes': 8388608, 'timeoutSeconds': 25}], 'limits': {'attempts': 2, 'aggregateBodyBytes': 16777216, 'jobSeconds': 900, 'retries': 0, 'redirectFollows': 0}, 'formalDataAccepted': False, 'performanceAuthorized': False, 'productionAuthorized': False}
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/post_documents.py','scripts/research-phase33-post-documents-sandbox.sh')
GATE_NAME='PHASE33_READONLY_POST_LIVE_GATE.json'
ENV_SCHEMA='elg.phase33.https-post-capture-envelope.v1'
for path,(size,sha) in PINNED.items():
 raw=(REPO/path).read_bytes()
 if len(raw)!=size or hashlib.sha256(raw).hexdigest()!=sha:raise RuntimeError('accepted source drift:'+path)
sys.path.insert(0,str(Path(__file__).parent))
import batch as b
import tests as accepted_tests
t=b.transport;c=b.common
b.ACCEPTED=PINNED;b.OWN=OWN
canonical=c.canonical_bytes
digest=b.digest
ByteReader=t.ByteReader;CaptureError=t.CaptureError;HttpFramingError=t.HttpFramingError
parse_response_head=t.parse_response_head;_read_head=t._read_head;_read_body=t._read_body;Response=t.Response

def validate_plan(p):
 if canonical(p)!=canonical(FROZEN_PLAN):raise ValueError('fixed POST plan identity')
 return p

def spec_for(id):
 return next(r for r in FROZEN_PLAN['requests'] if r['id']==id)
def validate_spec(spec):
 if canonical(spec)!=canonical(spec_for(spec.get('id'))):raise ValueError('fixed POST specification')
 return spec

def current_plan():
 fields=c.read_authority_block((REPO/c.CHECKPOINT_RELATIVE_PATH).read_text())
 rel=fields.get('activePostPlan','')
 if not re.fullmatch(r'phase33-readonly-post/[0-9]{2}\.json',rel):raise ValueError('POST plan path')
 path=REPO/DOC/rel;c.reject_symlink_ancestors(str(path));raw=path.read_bytes()
 if len(raw)>524288 or digest(raw)!=fields.get('activePostPlanSha256'):raise ValueError('POST plan physical hash')
 return validate_plan(b.strict_json(raw)),rel,digest(raw)

def validate_gate(g,p,sha):
 keys={'schemaVersion','planId','owner','mode','jobId','planSha256','sourceClosure','sourceClosureSha256','engineeringReceiptSha256','nativeReceiptSha256','requestIds','limits','formalDataAccepted','performanceAuthorized','productionAuthorized'}
 if not isinstance(g,dict) or set(g)!=keys:raise ValueError('POST gate keys')
 expected=dict(schemaVersion='elg.phase33.readonly-post-live.v1',planId=p['planId'],owner='Codex',mode='FIXED_READONLY_POST',jobId=p['liveJob'],planSha256=sha)
 if any(g[k]!=v for k,v in expected.items()):raise ValueError('POST gate identity')
 if any(g[k] is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('POST gate capability')
 if any(not c.is_digest(g[k]) for k in ('engineeringReceiptSha256','nativeReceiptSha256')):raise ValueError('POST gate receipt')
 if g['sourceClosure']!=b.closure() or g['sourceClosureSha256']!=digest(canonical(b.closure())):raise ValueError('POST gate source drift')
 if g['requestIds']!=sorted(r['id'] for r in p['requests']) or g['limits']!=p['limits']:raise ValueError('POST gate budget')
 return g

def read_gate(p):
 actual,_,sha=current_plan()
 if actual!=p:raise ValueError('POST current plan changed')
 f=c.read_authority_block((REPO/c.CHECKPOINT_RELATIVE_PATH).read_text())
 if f.get('activePostReceipt')!=GATE_NAME:raise ValueError('NO_POST_GATE')
 raw=(REPO/DOC/GATE_NAME).read_bytes()
 if digest(raw)!=f.get('activePostReceiptSha256'):raise ValueError('POST gate physical hash')
 return validate_gate(b.strict_json(raw),p,sha)

def transport_request(spec):
 return {k:spec[k] for k in ('id','url','method','headers','maxResponseBytes','timeoutSeconds')}|{'expectedBodyKind':None}

WIRE_EVIDENCE_KIND='DETERMINISTIC_HTTP_SERIALIZATION_VALIDATED_OFFLINE_NOT_TLS_PACKET_CAPTURE'
def request_wire_bytes(spec):
 u=urlsplit(spec['url']);target=u.path+('?' + u.query if u.query else '')
 return ('POST '+target+' HTTP/1.1\r\nHost: '+u.hostname+':443\r\n'+''.join(k+': '+v+'\r\n' for k,v in sorted(spec['headers'].items()))+'\r\n').encode('ascii')+bytes.fromhex(spec['bodyHex'])

BASE_BUILD=c.build_envelope
BASE_VALIDATE=c.validate_envelope
def post_build(request,*args,**kwargs):
 spec=spec_for(request['id'])
 if canonical(request)!=canonical(transport_request(spec)):raise ValueError('POST worker request binding')
 e=BASE_BUILD(request,*args,**kwargs)
 wire=request_wire_bytes(spec)
 e.update(schemaVersion=ENV_SCHEMA,requestBodySha256=spec['bodySha256'],requestBodyBytes=spec['bodyBytes'],requestSpecificationSha256=digest(canonical(spec)),requestWireSha256=digest(wire),requestWireBytes=len(wire),requestWireEvidenceKind=WIRE_EVIDENCE_KIND)
 return e
# Private process assembly only; immutable accepted worker calls this versioned builder.
c.build_envelope=post_build
t.detect_body_kind=lambda body,headers,expected:(None,'RAW_DOCUMENT_OFFLINE_REVIEW_REQUIRED')

def validate_envelope(e,spec):
 if set(e)!=set(c.ENVELOPE_KEYS)|{'requestBodySha256','requestBodyBytes','requestSpecificationSha256','requestWireSha256','requestWireBytes','requestWireEvidenceKind'}:raise ValueError('POST envelope keys')
 if e['schemaVersion']!=ENV_SCHEMA or e['method']!='POST' or e['url']!=spec['url'] or e['requestId']!=spec['id']:raise ValueError('POST envelope identity')
 if e['requestBodySha256']!=spec['bodySha256'] or e['requestBodyBytes']!=spec['bodyBytes'] or e['requestSpecificationSha256']!=digest(canonical(spec)):raise ValueError('POST body binding')
 wire=request_wire_bytes(spec)
 if e['requestWireSha256']!=digest(wire) or e['requestWireBytes']!=len(wire) or e['requestWireEvidenceKind']!=WIRE_EVIDENCE_KIND:raise ValueError('POST serialized wire binding')
 # Structural projection only; the emitted record and the actual wire remain POST.
 projected={k:e[k] for k in c.ENVELOPE_KEYS};projected.update(schemaVersion=c.ENVELOPE_SCHEMA_VERSION,method='GET')
 BASE_VALIDATE(projected)
 if e['expectedBodyKind'] is not None or e['complete'] is not False:raise ValueError('POST raw evidence only')
 return e

class PostTransport(t.LiveTransport):
    def __init__(self,spec,socket_factory=None,tls_context=None):
        self.spec=validate_spec(spec)
        super().__init__(socket_factory=socket_factory,tls_context=tls_context)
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
        import http.client
        u=urlsplit(self.spec['url'])
        if (host,path,query,dict(headers))!=(u.hostname,u.path,u.query,self.spec['headers']):
            raise ValueError('fixed POST target/headers drift before socket')

        self.connect_calls += 1
        self.actions.append("CONNECT_CALLED")
        raw = self._socket_factory(address, 443)
        try:
            raw.settimeout(5.0)
            raw.connect((address, 443))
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
        connection = http.client.HTTPConnection(host, 443, timeout=10.0)
        connection.sock = tls_socket
        try:
            connection.putrequest("POST", target, skip_host=False, skip_accept_encoding=True)
            for name, value in sorted(headers.items()):
                connection.putheader(name, value)
            connection.endheaders(bytes.fromhex(self.spec["bodyHex"]))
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


class WireSocket(accepted_tests.StubSocket):
 def __init__(self,response,path):super().__init__(response);self.path=path
 def sendall(self,data):
  with self.path.open('ab') as f:f.write(data)
  super().sendall(data)

class FixturePostTransport(PostTransport):
 def __init__(self,spec,out,status=200,length_delta=0,tls_failure=False):
  body=b'{"fixture":"public-document-only"}'
  response=('HTTP/1.1 '+str(status)+' Fixture\r\nContent-Type: application/json\r\nContent-Length: '+str(len(body)+length_delta)+'\r\n\r\n').encode()+body
  sock=WireSocket(response,out/(spec['id']+'.wire'))
  context=accepted_tests.StubTlsContext(failure=ssl.SSLCertVerificationError('fixture certificate rejected') if tls_failure else None)
  super().__init__(spec,socket_factory=lambda address,port:sock,tls_context=context)
 def resolve(self,host):
  self.resolver_calls+=1;self.actions.append('RESOLVER_CALLED');return [t.FIXTURE_ADDRESS]

def raw_eligible(e):
 return e['httpStatus']==200 and e['bodyBytes']>0 and e['error'] is None and e['quarantineReason']=='RAW_DOCUMENT_OFFLINE_REVIEW_REQUIRED'

def capture(p,mode,out,native=True):
 validate_plan(p)
 if mode=='live':read_gate(p)
 if native:b.require_native(mode)
 c.reject_symlink_ancestors(str(out));out.mkdir(parents=True,exist_ok=False)
 if native:t.record_native_boundary(str(out),mode)
 budget=t.Budget();budget.remaining_requests=len(p['requests']);budget.remaining_body_bytes=p['limits']['aggregateBodyBytes'];es=[]
 for spec in p['requests']:
  active=PostTransport(spec) if mode=='live' else FixturePostTransport(spec,out)
  e=t.capture_request(transport_request(spec),str(out),active,budget,str(out/'collector.log'));validate_envelope(e,spec);es.append(e)
 data=dict(schemaVersion='elg.phase33.readonly-post-capture.v1',planId=p['planId'],planSha256=current_plan()[2],mode=mode,envelopes=es,attempts=budget.http_requests,bodyBytes=budget.body_bytes,sourceClosure=b.closure(),sourceClosureSha256=digest(canonical(b.closure())),formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 with (out/'summary.json').open('xb') as f:f.write(canonical(data))
 return data

def readback(out,mode):
 s=b.strict_json((out/'summary.json').read_bytes());p,_,sha=current_plan()
 if s['schemaVersion']!='elg.phase33.readonly-post-capture.v1' or s['planId']!=p['planId'] or s['planSha256']!=sha or s['mode']!=mode or mode not in ('fixture','live'):raise ValueError('POST readback profile')
 if any(s[k] is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('POST readback capability')
 if s['sourceClosure']!=b.closure() or s['sourceClosureSha256']!=digest(canonical(b.closure())):raise ValueError('POST readback source')
 if [e['requestId'] for e in s['envelopes']]!=[r['id'] for r in p['requests']]:raise ValueError('POST readback ordered set')
 for e in s['envelopes']:
  validate_envelope(e,spec_for(e['requestId']))
  ep=out/(e['requestId']+'.envelope.json')
  if ep.is_symlink() or ep.read_bytes()!=canonical(e):raise ValueError('POST physical envelope')
  path=out/Path(e['bodyPath']).name
  if path.is_symlink() or path.name!=e['requestId']+'.body.partial':raise ValueError('POST physical body path')
  raw=path.read_bytes()
  if len(raw)!=e['bodyBytes'] or digest(raw)!=e['bodySha256']:raise ValueError('POST physical body hash')
  if mode=='fixture' and e['tls']['protocol'] not in ('STUB-TLS','UNKNOWN'):raise ValueError('POST fixture TLS')
  if mode=='live' and e['tls']['protocol'] in ('STUB-TLS','FIXTURE'):raise ValueError('POST live TLS')
 if s['attempts']!=len(es:=s['envelopes']) or s['bodyBytes']!=sum(e['bodyBytes'] for e in es):raise ValueError('POST summary budget')
 return s

def verify(out):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline only')
 out.mkdir(parents=True,exist_ok=False);p,_,sha=current_plan();checks={}
 checks['fixed_plan']=validate_plan(p)==p
 for label,change in [('url',lambda q:q['requests'][0].update(url='https://www.baostock.com/private')),('method',lambda q:q['requests'][0].update(method='GET')),('header',lambda q:q['requests'][0]['headers'].update(Authorization='forbidden')),('body',lambda q:q['requests'][1].update(bodyHex='00')),('order',lambda q:q['requests'].reverse()),('budget',lambda q:q['limits'].update(attempts=3))]:
  bad=json.loads(json.dumps(p));change(bad)
  try:validate_plan(bad);checks['deny_'+label]=False
  except ValueError:checks['deny_'+label]=True
 try:capture(p,'live',out/'denied',native=False);checks['no_gate_before_output']=False
 except ValueError:checks['no_gate_before_output']=not (out/'denied').exists()
 s=capture(p,'fixture',out/'fixture',native=False)
 checks['real_fetch_raw_records']=len(s['envelopes'])==2 and all(raw_eligible(e) for e in s['envelopes'])
 for spec in p['requests']:
  u=urlsplit(spec['url']);target=u.path+('?' + u.query if u.query else '')
  expected=request_wire_bytes(spec)
  wire=(out/'fixture'/(spec['id']+'.wire')).read_bytes();checks['exact_POST_wire_'+spec['id']]=wire==expected
  e=next(e for e in s['envelopes'] if e['requestId']==spec['id']);checks['separate_spec_and_actual_wire_SHA_'+spec['id']]=e['requestSpecificationSha256']==digest(canonical(spec)) and e['requestWireSha256']==digest(wire) and e['requestWireBytes']==len(wire) and e['requestSpecificationSha256']!=e['requestWireSha256']
  with (out/(spec['id']+'.expected-wire')).open('xb') as f:f.write(expected)
 proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=30)
 (out/'readback.stdout').write_text(proc.stdout);(out/'readback.stderr').write_text(proc.stderr);checks['new_process_readback']=proc.returncode==0
 d=out/'bad-order';shutil.copytree(out/'fixture',d);bad=b.strict_json((d/'summary.json').read_bytes());bad['envelopes'].reverse();(d/'summary.json').write_bytes(canonical(bad))
 order_proc=subprocess.run([sys.executable,'-B',__file__,'--mode=readback','--out='+str(d),'--expected=fixture'],capture_output=True,text=True,timeout=30)
 (out/'order-negative.stdout').write_text(order_proc.stdout);(out/'order-negative.stderr').write_text(order_proc.stderr);checks['new_process_reversed_order_denied']=order_proc.returncode==2 and 'POST readback ordered set' in order_proc.stderr
 e=json.loads(json.dumps(s['envelopes'][0]));e['requestWireSha256']='0'*64
 try:validate_envelope(e,p['requests'][0]);checks['forged_wire_SHA_denied']=False
 except ValueError:checks['forged_wire_SHA_denied']=True
 for kind in ('body','envelope'):
  d=out/('bad-'+kind);shutil.copytree(out/'fixture',d);e=s['envelopes'][0]
  path=d/(Path(e['bodyPath']).name if kind=='body' else e['requestId']+'.envelope.json');path.write_bytes(b'tampered')
  try:readback(d,'fixture');checks['deny_tampered_'+kind]=False
  except (ValueError,c.ContractError):checks['deny_tampered_'+kind]=True
 for fail,status,delta,tls in [('non200',404,0,False),('redirect',302,0,False),('framing',200,4,False),('tls',200,0,True)]:
  d=out/fail;d.mkdir();spec=p['requests'][0];active=FixturePostTransport(spec,d,status,delta,tls)
  e=t.capture_request(transport_request(spec),str(d),active,t.Budget(),str(d/'collector.log'));validate_envelope(e,spec);checks['real_'+fail+'_ineligible']=not raw_eligible(e)
 d=out/'before-socket';d.mkdir();spec=p['requests'][0];active=FixturePostTransport(spec,d)
 try:active.fetch(t.FIXTURE_ADDRESS,'www.baostock.com','/different','',spec['headers'],8388608);checks['target_before_socket']=False
 except ValueError:checks['target_before_socket']=active.connect_calls==0 and not (d/(spec['id']+'.wire')).exists()
 g=dict(schemaVersion='elg.phase33.readonly-post-live.v1',planId=p['planId'],owner='Codex',mode='FIXED_READONLY_POST',jobId=p['liveJob'],planSha256=sha,sourceClosure=b.closure(),sourceClosureSha256=digest(canonical(b.closure())),engineeringReceiptSha256='a'*64,nativeReceiptSha256='b'*64,requestIds=sorted(r['id'] for r in p['requests']),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 checks['valid_exact_gate']=validate_gate(g,p,sha)==g
 bad=dict(g,sourceClosureSha256='0'*64)
 try:validate_gate(bad,p,sha);checks['source_drift_denied']=False
 except ValueError:checks['source_drift_denied']=True
 launcher=REPO/OWN[1];checks['launcher_syntax']=subprocess.run(['bash','-n',str(launcher)],capture_output=True).returncode==0
 proc=subprocess.run(['bash',str(launcher),'--mode=live','--job='+p['liveJob'],'--out=/work/batch/capture'],capture_output=True,text=True,timeout=30);(out/'launcher-denial.stdout').write_text(proc.stdout);(out/'launcher-denial.stderr').write_text(proc.stderr);checks['outer_no_gate']=proc.returncode==2 and 'NO_POST_GATE' in proc.stderr
 try:t.capture_request(transport_request(p['requests'][0]),str(out/'fixture'),FixturePostTransport(p['requests'][0],out/'fixture'),t.Budget(),str(out/'duplicate.log'));checks['duplicate_unit_denied']=False
 except CaptureError:checks['duplicate_unit_denied']=True
 result=dict(checks=checks,passed=all(checks.values()),sourceClosure=b.closure(),planSha256=sha,networkRequests=0,formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
 (out/'verify.json').write_bytes(canonical(result));print(json.dumps(result));return 0 if result['passed'] else 3

def main():
 args={}
 for a in sys.argv[1:]:
  if not a.startswith('--') or '=' not in a:raise ValueError('arguments')
  k,v=a[2:].split('=',1)
  if k in args:raise ValueError('duplicate arguments')
  args[k]=v
 mode=args.get('mode');out=Path(args.get('out',''))
 if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('native output')
 if mode=='verify' and set(args)=={'mode','out'}:return verify(out)
 if mode=='readback' and set(args)=={'mode','out','expected'}:
  if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline readback')
  readback(out,args['expected']);print('{"readback":true}');return 0
 if set(args)!={'mode','job','out'} or mode not in ('fixture','live') or str(out)!='/work/batch/capture':raise ValueError('fixed arguments')
 p,_,_=current_plan()
 if args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed job')
 s=capture(p,mode,out);print(json.dumps({'attempts':s['attempts'],'bodyBytes':s['bodyBytes'],'rawEligible':sum(raw_eligible(e) for e in s['envelopes'])}));return 0

if __name__=='__main__':
 try:sys.exit(main())
 except (ValueError,AssertionError,RuntimeError,OSError,c.ContractError,StopIteration) as e:print('READONLY_POST_REFUSED:'+str(e),file=sys.stderr);sys.exit(2)
