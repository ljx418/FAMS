"""1293/1294 fixed metadata sample. Root-owned, stdlib, no SDK/application imports.
Host prepare/settle perform only authority bookkeeping; collect runs only inside namespace.
"""
import datetime
import fcntl
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import sys
import time
import zlib

STAGE = 'POLICY_DATA_FEASIBILITY_20261120'
PREFIX = 'policy-feasibility-20261120-'
DOC = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/'
FEATURE = 'backend/scripts/research/policy-cycle-leader/feasibility/'
SELF = FEATURE + 'baostock_sample.py'
WRAPPER = 'scripts/research-policy-financial-sample-sandbox.sh'
SOURCES = [FEATURE+n for n in ('capture.py', 'qualify.py', 'tests.py', 'baostock_sample.py')] + [
    'scripts/research-policy-cycle-feasibility-sandbox.sh', WRAPPER]
CONTRACTS = [DOC+n for n in ('1281_POLICY_DATA_FEASIBILITY_CONTRACT.md',
    '1293_FINANCIAL_PROVIDER_BOUNDARY_AMENDMENT.md', '1299_FINANCIAL_UNSENT_CONTINUATION_CONTRACT.md', '1300_EXACT_UNSENT_FINANCIAL_CONTINUATION_PLAN.json')]
PLAN_SHA = 'ec6b0af0acebe6ec71e0ec0c29e464eaab5e055f3226404a2e9bd6c9f0c7320f'
TYPES = {'login':('00','01'), 'logout':('02','03'), 'query_trade_dates':('33','34'),
 'query_stock_basic':('45','46'), 'query_all_stock':('35','36'),
 'query_stock_industry':('59','60'), 'query_profit_data':('17','18')}
SEP = '\x01'
TERM = b'<![CDATA[]]>\n'


def need(ok, reason):
    if not ok: raise ValueError(reason)


def sha(raw): return hashlib.sha256(raw).hexdigest()


def pairs(items):
    out = {}
    for k,v in items:
        need(k not in out, 'duplicate_json_key'); out[k] = v
    return out


def parse(raw): return json.loads(raw, object_pairs_hook=pairs,
    parse_constant=lambda x: (_ for _ in ()).throw(ValueError('nonfinite_json')))


def blob(p):
    p = Path(p)
    need(not any(x.is_symlink() for x in (p,*p.parents)), 'symlink')
    need(p.is_file(), 'missing_file:'+p.name)
    return p.read_bytes()


def put(p, value, binary=False):
    raw = value if binary else (json.dumps(value,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
    with Path(p).open('xb') as f: f.write(raw); f.flush(); os.fsync(f.fileno())
    return sha(raw)


def identity(p):
    st=Path(p).stat(); return {'device':str(st.st_dev),'inode':str(st.st_ino)}


def size(p):
    return sum(f.stat().st_size for f in p.rglob('*') if f.is_file() and not f.is_symlink()) if p.exists() else 0


def units(entries):
    out=0
    for e in entries:
        u=e.get('debitUnits',1);need(type(u) is int and u>0,'invalid_debit_units');out+=u
    return out


def validate_plan(p):
    need(p['stageId']==STAGE and p['host']=='public-api.baostock.com' and p['port']==10030
         and p['tls'] is False,'fixed_endpoint')
    need(len(p['frames'])==42 and len({f['id'] for f in p['frames']})==42,'fixed_frames')
    need(p['budget']['chargedUnitsForBatch']==43 and p['budget']['maximumFrames']==42,'fixed_budget')
    for f in p['frames']:
        need(f['method'] in TYPES and tuple((f['requestType'],f['responseType']))==TYPES[f['method']], 'fixed_type')
        expected = [f['method'],'anonymous','1','10000']+f['arguments']
        if f['method']=='login': expected=['login','anonymous','123456','0']
        if f['method']=='logout': expected=['logout','anonymous','{SDK_TIMESTAMP_14_DIGITS}']
        need(f['bodySegments']==expected and f['page']==1 and f['perPage']==10000,'fixed_body')
        need(all(isinstance(x,str) and SEP not in x and '\n' not in x for x in expected),'body_segments')
    return True


def encode(f, stamp=None):
    seg=list(f['bodySegments'])
    if f['method']=='logout':
        need(bool(re.fullmatch('[0-9]{14}',stamp or '')),'logout_timestamp');seg[-1]=stamp
    body=SEP.join(seg);h=('00.9.10'+SEP+f['requestType']+SEP+str(len(body)).zfill(10)).encode()
    need(len(h)==21,'header_length');hb=h+body.encode()
    return hb+SEP.encode()+str(zlib.crc32(hb)&0xffffffff).encode()+b'\n'


def decode(raw,f):
    need(len(raw)<=2097152 and raw.endswith(TERM),'response_bound_terminator')
    head=raw[:21];need(head.isascii(),'header_ascii');parts=head.decode().split(SEP)
    need(len(parts)==3 and parts[0]=='00.9.10' and re.fullmatch('[0-9]{10}',parts[2]),'header_version_length')
    need(parts[1] in (f['responseType'],'04'),'response_type')
    text=raw[21:-len(TERM)].decode('utf8');n=int(parts[2]);need(len(text)>=n,'body_length')
    body=text[:n];suffix=text[n:]
    if suffix:
        need(re.fullmatch('\x01(0|[1-9][0-9]{0,9})',suffix) is not None,'crc_suffix_or_second_frame')
        crc=int(suffix[1:]);need(crc<=0xffffffff and crc==(zlib.crc32(head+body.encode())&0xffffffff),'crc_mismatch')
    a=body.split(SEP);need(len(a)>=2,'error_fields')
    if a[0]!='0': return {'errorCode':a[0],'errorMessage':a[1],'fields':[],'rows':[]}
    need(parts[1]==f['responseType'] and len(a)>=4 and a[2:4]==[f['method'],'anonymous'],'method_user_echo')
    if f['method'] in ('login','logout'):
        return {'errorCode':'0','fields':[],'rows':[],'extraSessionSegments':a[4:]}
    fi=f['fieldIndex'];need(len(a)==fi+1 and a[4]=='1','response_dimensions_page')
    need(re.fullmatch('[1-9][0-9]{0,4}',a[5]) is not None and int(a[5])<=10000,'per_page_echo')
    need(a[7:fi]==f['arguments'],'argument_echo')
    raw_fields=a[fi].split(',') if a[fi] else []
    fields=[x.strip() for x in raw_fields]
    need(fields and all(x and x.strip()==x for x in fields) and len(set(fields))==len(fields),'unique_field_set')
    record=parse(a[6]);need(isinstance(record,dict) and set(record)=={'record'} and isinstance(record['record'],list),'record_schema')
    rows=record['record'];need(len(rows)<=int(a[5]),'row_count_page')
    need(all(isinstance(r,list) and len(r)==len(fields) and all(type(v) in (str,int,float,type(None)) for v in r) for r in rows),'row_dimension')
    return {'errorCode':'0','fields':fields,'rows':rows,'observedPerPage':a[5],'rawFields':raw_fields}


def mark_frame_failure(row,error):
    if row is not None and row['state']!='NOT_ATTEMPTED':
        row['state']='SENT_FAILED';row['error']=type(error).__name__+':'+str(error)


def calendar_matches(result,cycle):
    fields=result['fields']
    if result['errorCode']!='0' or not {'calendar_date','is_trading_day'}<=set(fields):return False
    ds=sorted(str(r[fields.index('calendar_date')]) for r in result['rows']
              if str(r[fields.index('is_trading_day')])=='1'
              and str(r[fields.index('calendar_date')])>cycle['sourcePublicationDate'])
    return ds[:2]==[cycle['expectedDConditionalOnCalendar'],cycle['expectedEConditionalOnCalendar']]


def asof_rows(result,day):
    fs=result['fields']
    if not {'pubDate','statDate'}<=set(fs):return {'state':'MISSING_PIT_FIELDS','eligibleRows':0}
    rs=[dict(zip(fs,r)) for r in result['rows']]
    good=[r for r in rs if re.fullmatch('[0-9]{4}-[0-9]{2}-[0-9]{2}',str(r['pubDate']))
          and re.fullmatch('[0-9]{4}-[0-9]{2}-[0-9]{2}',str(r['statDate']))
          and r['pubDate']<=day and r['statDate']<=day]
    return {'state':'CANDIDATE_NOT_PIT_ACCEPTED','eligibleRows':len(good),
            'excludedRows':len(rs)-len(good),'latestStatDate':max((r['statDate'] for r in good),default=None),
            'unitsVerified':False,'historicalRevisionChainVerified':False}


def public_addresses(infos):
    need(infos and all(ipaddress.ip_address(i[4][0]).is_global for i in infos),'nonpublic_dns')
    return infos


def gate_valid(g,act,acc,plan_raw,job,hashes,now):
    need(g.get('authorized') is True and act.get('financialLeaseOpen') is True,'financial_lease_closed')
    need(g.get('planSha256')==sha(plan_raw)==PLAN_SHA,'plan_hash')
    need(g.get('sourceHashes')==act.get('sourceHashes')==acc.get('sourceHashes')==hashes,'source_hashes')
    need(acc.get('deterministicAccepted') is True,'engineering_not_accepted')
    need(g.get('jobNativeIdentity')==identity(job) and g.get('jobId')==job.name,'job_identity')
    need(type(g.get('expiresAtEpoch')) in (int,float) and now<g['expiresAtEpoch']<=now+900,'gate_expiry')


def prepare(repo,job,snap,mode):
    N=Path.home()/'.local/share/fams-research/documents/policy-feasibility-20261120'
    need(job.parent==N.parent.parent/'jobs' and job.name.startswith(PREFIX),'native_job')
    need(not any(x.is_symlink() for x in (job,*job.parents)) and not (job/'.launch-consumed').exists(),'job_reused')
    plan_raw=blob(repo/CONTRACTS[-1]);need(sha(plan_raw)==PLAN_SHA,'frozen_plan');plan=parse(plan_raw);validate_plan(plan)
    sources={r:blob(repo/r) for r in SOURCES};hashes={r:sha(b) for r,b in sources.items()}
    controls={r:blob(repo/r) for r in CONTRACTS}
    need(sha(controls[CONTRACTS[0]])==plan['mainContractSha256'] and sha(controls[CONTRACTS[1]])==plan['amendmentSha256'],'contract_hash')
    J=job.parent
    js=[p for p in J.glob(PREFIX+'*') if p.is_dir() and not p.is_symlink()]
    ss=[p for p in (J/'.pf-snapshots').glob(PREFIX+'*') if p.is_dir() and not p.is_symlink()]
    modes={}
    for p in js:
        marker=p/'.launch-consumed'
        modes[p.name]=parse(blob(marker)).get('mode') if marker.is_file() else (mode if p==job else 'fixture')
    engineering=sum(size(p) for p in js+ss if modes.get(p.name)!='live')
    engineering+=sum(size(N/n) for n in ('claude-c0','claude-r1'))+sum(map(len,sources.values()))
    need(engineering+(2621440 if mode=='fixture' else 0)<=25165824,'engineering_bytes')
    used=size(N)+sum(size(p) for p in js+ss)+sum(map(len,sources.values()))
    need(used+(16777216 if mode=='live' else 2621440)<=100663296,'stage_bytes')
    if mode=='live':
        F=N/'financial-probe';ar=blob(F/'activation.json');er=blob(F/'engineering-acceptance.json');gr=blob(F/'gate.json')
        act,acc,g=parse(ar),parse(er),parse(gr)
        need(g.get('activationSha256')==sha(ar) and g.get('engineeringAcceptanceSha256')==sha(er),'authority_files')
        need(act.get('contractHashes')==acc.get('contractHashes')=={r:sha(b) for r,b in controls.items()},'contract_binding')
        root_ar=blob(N/'activation.json');root_er=blob(N/'engineering-acceptance.json')
        need(act.get('rootActivationSha256')==sha(root_ar) and act.get('rootEngineeringAcceptanceSha256')==sha(root_er),'root_chain_files')
        root_act,root_acc=parse(root_ar),parse(root_er)
        for kind,value,alias in [('activation',root_act,root_ar),('acceptance',root_acc,root_er)]:
            prior=plan['priorRootVersions'][kind];version=value.get('version')
            need(type(version) is int and version>=prior['minimumNewVersion'],'root_immutable_version')
            need(sha(blob(N/prior['path']))==prior['sha256'],'prior_version_not_preserved')
            path=('plans/activation-v%03d.json' if kind=='activation' else 'engineering-acceptance-v%03d.json')%version
            need(blob(N/path)==alias and value.get('supersedesFileSha256')==prior['sha256'],'root_version_alias_or_parent')
        need(root_act.get('sourceHashes')==root_acc.get('sourceHashes')=={r:hashes[r] for r in SOURCES if r not in (SELF,WRAPPER)},'root_four_source_chain')
        need(root_acc.get('deterministicAccepted') is True and root_act.get('sourceAcceptanceSha256')==sha(root_er),'root_engineering_chain')
        gate_valid(g,act,acc,plan_raw,job,hashes,time.time())
        ledger=parse(blob(N/'stage-ledger.json'));need(ledger.get('networkLeaseOpen') is False,'policy_http_lease_must_close')
        entries=[]
        for c in sorted((N/'consumed').glob('*.json')):
            row=parse(blob(c));settle=parse(blob(N/'settled'/c.name));need(settle.get('consumptionSha256')==sha(blob(c)) and settle.get('state') in ('FAILED','RAW_CAPTURED_UNQUALIFIED'),'unsettled_consumption')
            entries.append(row)
        prior=plan['priorFailedBatch']
        for item in prior.values():need(sha(blob(item['path']))==item['sha256'],'prior_failure_binding')
        batches=[x for x in entries if x.get('financialBatch')]
        need(len(batches)==1 and sha(blob(N/'consumed'/batches[0]['fileName']))==prior['consumption']['sha256'],'only_one_failed_prior_batch')
        need(units(entries)+43<=128,'attempt_budget')
        J=job.parent; js=[p for p in J.glob(PREFIX+'*') if p.is_dir() and not p.is_symlink()]
        ss=[p for p in (J/'.pf-snapshots').glob(PREFIX+'*') if p.is_dir()]
        used=size(N)+sum(size(p) for p in js+ss)+sum(map(len,sources.values()))
        need(used+16777216<=100663296,'stage_bytes')
        name='%04d.json'%(len(entries)+1)
        consumption={'fileName':name,'jobId':job.name,'financialBatch':True,'debitUnits':43,'request':{'id':'PF_FINANCIAL_CONTINUATION','attempt':1,'url':'tcp://public-api.baostock.com:10030/fixed-unsent-continuation'},'mode':'live','nativeIdentity':identity(job),'allocatedBefore':used,'reservation':16777216,'planSha256':PLAN_SHA,'at':time.time()}
        put(N/'consumed'/name,consumption)
        controls.update({'gate.json':gr,'financial-activation.json':ar,'financial-acceptance.json':er})
    else:name=None
    cache=plan['cachedCalendar'];cache_raw=blob(cache['path']);need(sha(cache_raw)==cache['sha256'],'cache_raw_hash')
    need(calendar_matches(decode(cache_raw,cache['frame']),plan['cycles'][0]),'cache_calendar_decode')
    controls[cache['snapshotPath']]=cache_raw
    snap.mkdir(parents=True,exist_ok=False)
    for r,b in {**sources,**controls}.items():
        dest=snap/r;dest.parent.mkdir(parents=True,exist_ok=True);put(dest,b,True)
    put(snap/'receipt.json',{'stageId':STAGE,'mode':mode,'jobId':job.name,'jobNativeIdentity':identity(job),'sourceHashes':hashes,'contractHashes':{r:sha(b) for r,b in controls.items()},'consumption':name,'planSha256':PLAN_SHA})
    put(job/'.launch-consumed',{'mode':mode,'financialBatch':True})
    print(json.dumps({'prepared':True,'consumption':name,'networkUsed':False}))


def collect(mode):
    need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='policy-financial-'+mode+'-v1','namespace_required')
    receipt=parse(blob('/repo/receipt.json'));need(receipt['mode']==mode and receipt['jobNativeIdentity']==identity('/work'),'receipt_mode_identity')
    for r,h in receipt['sourceHashes'].items():need(sha(blob(Path('/repo')/r))==h,'snapshot_source')
    for r,h in receipt['contractHashes'].items():need(sha(blob(Path('/repo')/r))==h,'snapshot_control')
    raw=blob(Path('/repo')/CONTRACTS[-1]);need(sha(raw)==PLAN_SHA,'snapshot_plan');plan=parse(raw);validate_plan(plan)
    if mode=='fixture':return selftest(plan)
    gate=parse(blob('/repo/gate.json'));need(gate['expiresAtEpoch']>time.time() and gate['authorized'] is True,'child_gate')
    need(not Path('/mnt').exists() and not Path('/repo/backend/prisma').exists(),'business_visible')
    cap=[l for l in Path('/proc/self/status').read_text().splitlines() if l.startswith('CapEff:')][0]
    need(int(cap.split()[1],16)==0,'capabilities')
    signal.signal(signal.SIGALRM,lambda *_:(_ for _ in ()).throw(TimeoutError('session_deadline')));signal.alarm(240)
    output=Path('/work');frames=[];schemas={};cal={};sock=None;raw_total=0
    audit={'dnsCalls':0,'connectCalls':0,'sentFrames':0,'chargedUnits':43,'tls':False,'authenticatedProvider':False}
    cache=plan['cachedCalendar'];cached=blob(Path('/repo')/cache['snapshotPath']);need(sha(cached)==cache['sha256'],'cached_calendar_hash')
    cal[cache['cycle']]=calendar_matches(decode(cached,cache['frame']),plan['cycles'][0])
    audit['cachedCalendarReused']=cal[cache['cycle']]
    err=None;logged=False;row=None
    try:
        audit['dnsCalls']=1;audit['dnsAttempted']=True;audit['dnsReturned']=False
        infos=socket.getaddrinfo(plan['host'],plan['port'],type=socket.SOCK_STREAM);audit['dnsReturned']=True
        infos=public_addresses(infos)
        audit['resolvedPublicAddresses']=sorted({i[4][0] for i in infos});af,st,pr,_,address=infos[0]
        sock=socket.socket(af,st,pr);sock.settimeout(15);audit['connectCalls']=1;sock.connect(address)
        for f in plan['frames']:
            row={'id':f['id'],'method':f['method'],'state':'NOT_ATTEMPTED'};frames.append(row)
            if f.get('requireCalendarMatch') and not cal.get(f['cycle'],False):row['reason']='calendar_not_verified';continue
            if f['method']=='logout' and not logged:row['reason']='login_not_successful';continue
            request=encode(f,datetime.datetime.now().strftime('%Y%m%d%H%M%S'))
            need(raw_total+len(request)<8388608,'batch_raw_before_send')
            row['requestSha256']=put(output/(f['id']+'.request.raw'),request,True)
            row['requestBytes']=len(request);row['startedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat()
            response=bytearray();deadline=time.monotonic()+15
            try:
                row['state']='SEND_ATTEMPTED';audit['sentFrames']+=1;sock.sendall(request)
                while not response.endswith(TERM):
                    remaining=deadline-time.monotonic();need(remaining>0,'frame_deadline');sock.settimeout(remaining)
                    room=min(2097152-len(response),8388608-raw_total-len(request)-len(response))
                    need(room>0,'response_or_batch_limit')
                    chunk=sock.recv(min(65536,room));need(chunk,'unexpected_eof');response.extend(chunk)
                    need(len(response)<=2097152,'frame_byte_limit')
            finally:
                b=bytes(response);row['responseSha256']=put(output/(f['id']+'.response.raw'),b,True);row['responseBytes']=len(b)
                raw_total+=len(request)+len(b);need(raw_total<=8388608 and size(output)<=15728640,'batch_persistence_limit')
            result=decode(b,f);row.update({'state':'RAW_CAPTURED_UNQUALIFIED','errorCode':result['errorCode'],'fields':result['fields'],'rowCount':len(result['rows'])})
            row['rawFields']=result.get('rawFields',[]);row['observedPerPage']=result.get('observedPerPage');row['extraSessionSegments']=result.get('extraSessionSegments',[])
            if result['errorCode']=='0' and result['fields']:
                schema=sha(json.dumps(result['fields'],ensure_ascii=False,separators=(',',':')).encode())
                need(schemas.get(f['method'],schema)==schema,'response_schema_drift');schemas[f['method']]=schema;row['schemaSha256']=schema
            if f['method']=='login':need(result['errorCode']=='0','login_failed');logged=True
            if f['method']=='query_trade_dates':
                y=f['id'][-4:];c=next(c for c in plan['cycles'] if c['cycle']==y);cal[y]=calendar_matches(result,c);row['calendarMatch']=cal[y]
            if f['method']=='query_profit_data':
                c=next(c for c in plan['cycles'] if c['cycle']==f['cycle']);row['asof']=asof_rows(result,c['expectedDConditionalOnCalendar'])
            if f['method']=='query_stock_industry':
                row['historicalPitAccepted']=False;row['vintageFieldPresent']='updateDate' in result['fields']
                if row['vintageFieldPresent']:
                    idx=result['fields'].index('updateDate');d=f['arguments'][1]
                    row['vintageNoLaterThanAsOfRows']=sum(isinstance(r[idx],str) and bool(re.fullmatch('[0-9]{4}-[0-9]{2}-[0-9]{2}',r[idx])) and r[idx]<=d for r in result['rows'])
                    row['futureOrUnknownVintageRows']=len(result['rows'])-row['vintageNoLaterThanAsOfRows']
                else:row['gap']='MISSING_INDUSTRY_VINTAGE_FIELD'
    except Exception as e:err=type(e).__name__+':'+str(e);mark_frame_failure(row,e)
    finally:
        signal.alarm(0)
        if sock is not None:sock.close()
        seen={r['id'] for r in frames}
        for f in plan['frames']:
            if f['id'] not in seen:frames.append({'id':f['id'],'method':f['method'],'state':'NOT_ATTEMPTED','reason':'batch_aborted'})
        report={'stageId':STAGE,'planSha256':PLAN_SHA,'state':'FAILED' if err else 'RAW_CAPTURED_UNQUALIFIED','error':err,'audit':audit,'rawBytes':raw_total,'schemas':schemas,'frames':frames,'economicAdmission':False,'independentDomainAdmission':False,'socketClosed':True,'exposureChanged':False}
        put(output/'financial-capture.json',report);print(json.dumps({'state':report['state'],'audit':audit,'error':err}))
    return 1 if err else 0


def fixture_response(f,fields=None,rows=None,crc=False):
    if f['method'] in ('login','logout'):parts=['0','success',f['method'],'anonymous']
    else:parts=['0','success',f['method'],'anonymous','1','10000',json.dumps({'record':rows or []},separators=(',',':'))]+f['arguments']+[','.join(fields or ['code'])]
    body=SEP.join(parts);head=('00.9.10'+SEP+f['responseType']+SEP+str(len(body)).zfill(10)).encode();raw=head+body.encode()
    return raw+(SEP.encode()+str(zlib.crc32(raw)&0xffffffff).encode() if crc else b'')+TERM


def selftest(plan):
    checks=[]
    def ok(cond,name):need(cond,name);checks.append(name)
    def reject(fn,name):
        try:fn()
        except (ValueError,UnicodeError,KeyError):checks.append(name);return
        raise ValueError('negative_control_failed:'+name)
    validate_plan(plan)
    for f in plan['frames']:
        req=encode(f,'20261120120000');ok(req.endswith(b'\n') and req[8:10]==f['requestType'].encode(),'request_'+f['id'])
        raw=fixture_response(f,crc=True);ok(decode(raw,f)['errorCode']=='0','response_'+f['id'])
    f=next(f for f in plan['frames'] if f['method']=='query_profit_data');raw=fixture_response(f,['code','pubDate','statDate'],[['sh.600519','2011-03-18','2010-12-31']],True)
    for label,b in [('version',b'99.9.99'+raw[7:]),('type',raw[:8]+b'60'+raw[10:]),('length',raw[:11]+b'9999999999'+raw[21:]),('terminator',raw[:-1]),('crc',raw[:-14]+b'0'+raw[-13:]),('second_frame',raw+raw)]:reject(lambda b=b:decode(b,f),label)
    reject(lambda:decode(fixture_response(f,['x','x'],[['a','b']]),f),'duplicate_fields')
    reject(lambda:decode(fixture_response(f,['x'],[['a','b']]),f),'row_dimension')
    reject(lambda:parse('{"record":[],"record":[]}'),'duplicate_json_key')
    other=dict(f);other['arguments']=['sz.000651','2010','4'];reject(lambda:decode(raw,other),'argument_echo')
    other=dict(f);other['method']='query_stock_basic';reject(lambda:decode(raw,other),'method_echo')
    def reframed(body,typ):
        hb=('00.9.10'+SEP+typ+SEP+str(len(body)).zfill(10)).encode()+body.encode()
        return hb+SEP.encode()+str(zlib.crc32(hb)&0xffffffff).encode()+TERM
    parts=fixture_response(f,['x'],[['a']])[21:-len(TERM)].decode().split(SEP)
    parts[5]='500';ok(decode(reframed(SEP.join(parts),f['responseType']),f)['observedPerPage']=='500','clamped_page_echo_retained')
    parts[6]='{"record":[],"record":[]}'
    reject(lambda:decode(reframed(SEP.join(parts),f['responseType']),f),'duplicate_json_frame_length_crc_valid')
    login=plan['frames'][0]
    ok(decode(reframed(SEP.join(['0','success','login','anonymous','extension']),login['responseType']),login)['extraSessionSegments']==['extension'],'session_extension_retained')
    sent={'state':'SEND_ATTEMPTED'}
    try:decode(raw[:-1],f)
    except ValueError as error:mark_frame_failure(sent,error)
    ok(sent['state']=='SENT_FAILED' and 'response_bound_terminator' in sent['error'],'sent_decode_rejection_never_unattempted')
    ok(asof_rows(decode(raw,f),'2011-03-17')['eligibleRows']==0,'future_pubdate_excluded')
    ok(asof_rows({'fields':['code'],'rows':[]},'2011-03-17')['state']=='MISSING_PIT_FIELDS','missing_dates_gap')
    ok(units([{}]*25)+44==69,'budget_25_plus44')
    ok(units([{}]*85)+44>128,'budget_85_plus44_refused')
    reject(lambda:units([{'debitUnits':True}]),'boolean_weight')
    reject(lambda:units([{'debitUnits':0}]),'zero_weight')
    c=plan['cycles'][0];ok(not calendar_matches({'errorCode':'0','fields':[],'rows':[]},c),'calendar_gap_skips')
    validcal={'errorCode':'0','fields':['calendar_date','is_trading_day'],
              'rows':[[c['expectedDConditionalOnCalendar'],'1'],[c['expectedEConditionalOnCalendar'],'1']]}
    ok(calendar_matches(validcal,c),'calendar_expected_pair')
    validcal['rows'][0][0]='2011-03-18';ok(not calendar_matches(validcal,c),'calendar_wrong_pair')
    cache=plan['cachedCalendar'];cached=blob(Path('/repo')/cache['snapshotPath'])
    ok(sha(cached)==cache['sha256'] and calendar_matches(decode(cached,cache['frame']),c),'actual_2011_calendar_cache_recovered_without_network')
    ok(decode(cached,cache['frame'])['rawFields']==['calendar_date',' is_trading_day'],'original_spaced_field_retained')
    reject(lambda:public_addresses([(socket.AF_INET,socket.SOCK_STREAM,6,'',('127.0.0.1',10030))]),'private_dns')
    reject(lambda:public_addresses([(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',10030)),(socket.AF_INET,socket.SOCK_STREAM,6,'',('127.0.0.1',10030))]),'mixed_dns')
    badplan=parse(json.dumps(plan));badplan['host']='example.com';reject(lambda:validate_plan(badplan),'alternate_host')
    badplan=parse(json.dumps(plan));badplan['port']=443;reject(lambda:validate_plan(badplan),'alternate_port')
    badplan=parse(json.dumps(plan));badplan['frames'][1]['bodySegments'][1]='personal';reject(lambda:validate_plan(badplan),'unplanned_identity')
    h={'sample':'0123'};job=Path('/work');now=time.time()
    g={'authorized':True,'planSha256':PLAN_SHA,'sourceHashes':h,'jobNativeIdentity':identity(job),'jobId':job.name,'expiresAtEpoch':now+60}
    a={'financialLeaseOpen':True,'sourceHashes':h};e={'deterministicAccepted':True,'sourceHashes':h}
    pr=blob(Path('/repo')/CONTRACTS[-1]);gate_valid(g,a,e,pr,job,h,now);checks.append('exact_gate_positive')
    for field,val in [('authorized',False),('planSha256','wrong'),('sourceHashes',{}),('expiresAtEpoch',now-1),('jobNativeIdentity',{'device':'1','inode':'2'}),('jobId','other')]:
        gg=dict(g);gg[field]=val;reject(lambda gg=gg:gate_valid(gg,a,e,pr,job,h,now),'gate_'+field)
    reject(lambda:gate_valid(g,dict(a,financialLeaseOpen=False),e,pr,job,h,now),'financial_lease_closed')
    import importlib.util
    spec=importlib.util.spec_from_file_location('policy_capture',Path('/repo')/(FEATURE+'capture.py'))
    engine=importlib.util.module_from_spec(spec);spec.loader.exec_module(engine)
    rows=[{'fileName':str(i),'jobId':'old','request':{'id':'ID'+str(i),'attempt':1,'url':'https://www.gov.cn/'+str(i)},'consumptionSha256':'h'} for i in range(25)]
    rows.append({'fileName':'batch','jobId':'batch','request':{'id':'PF_FINANCIAL_CONTINUATION','attempt':1,'url':'tcp://public-api.baostock.com:10030/fixed-unsent-continuation'},'consumptionSha256':'h','debitUnits':44})
    settlements={r['fileName']:{'state':'FAILED','consumptionSha256':'h'} for r in rows}
    request={'id':'NEW','attempt':1,'url':'https://www.gov.cn/new'}
    ledger={'maxAttempts':128,'maxBodyBytesTotal':100663296,'priorRequestHistory':[]}
    engine.plan_consumption(rows,settlements,ledger,request,{},0,1,'fixture','fixture');checks.append('http_default_one_after_weighted_batch')
    rows[-1]['debitUnits']=104
    reject(lambda:engine.plan_consumption(rows,settlements,ledger,request,{},0,1,'fixture','fixture'),'http_weighted_budget_blocks')
    rows[-1]['debitUnits']=True
    reject(lambda:engine.plan_consumption(rows,settlements,ledger,request,{},0,1,'fixture','fixture'),'http_invalid_weight_blocks')
    rows[-1]['debitUnits']=44;settlements.pop('batch')
    reject(lambda:engine.plan_consumption(rows,settlements,ledger,request,{},0,1,'fixture','fixture'),'unsettled_batch_blocks_http')
    ok(not Path('/repo/backend/prisma').exists() and not Path('/mnt').exists(),'business_paths_absent')
    try:socket.create_connection(('1.1.1.1',443),0.2)
    except OSError:checks.append('fixture_network_denied')
    else:raise ValueError('fixture_network_available')
    record={'checks':checks,'count':len(checks),'passed':True,'synthetic':True,'liveConsumedUnits':0,'economicAdmission':False}
    put('/work/fixture-verification.json',record)
    # Persist actual encoded/decoded bytes and a fresh-process readback target.
    put('/work/fixture.request.raw',encode(f),True);put('/work/fixture.response.raw',raw,True)
    put('/work/fixture-frame.json',f)
    child=subprocess.run([sys.executable,'-I','-B','/repo/'+SELF,'readback'],capture_output=True,text=True,timeout=20)
    need(child.returncode==0,'fresh_process_readback:'+child.stderr)
    put('/work/readback-command.json',{'exitCode':child.returncode,'stdout':child.stdout,'stderr':child.stderr})
    print(json.dumps({'fixturePassed':True,'checks':len(checks)}));return 0


def settle(job,snap,mode,code):
    report=parse(blob(job/'financial-capture.json')) if (job/'financial-capture.json').is_file() else {'state':'FAILED','error':'no_capture'}
    if mode=='fixture' and (job/'fixture-verification.json').is_file():
        v=parse(blob(job/'fixture-verification.json'))
        report={'state':'FIXTURE_PASSED' if code==0 and v.get('passed') is True else 'FIXTURE_FAILED','checks':v['count']}
    receipt=parse(blob(snap/'receipt.json'))
    put(job/'terminal.json',{'exitCode':code,'mode':mode,'capturedState':report['state']})
    if mode=='live':
        N=Path.home()/'.local/share/fams-research/documents/policy-feasibility-20261120';name=receipt['consumption'];c=blob(N/'consumed'/name)
        put(N/'settled'/name,{'consumptionSha256':sha(c),'requestId':'PF_FINANCIAL_CONTINUATION','attempt':1,'jobId':job.name,'state':report['state'],'retryAllowed':False,'debitUnits':43,'actual':report.get('audit',{}),'captureSha256':sha(blob(job/'financial-capture.json')) if (job/'financial-capture.json').exists() else None,'settledAt':time.time()})


if __name__=='__main__':
    try:
        command=sys.argv[1]
        if command=='prepare':prepare(Path(sys.argv[2]),Path(sys.argv[3]),Path(sys.argv[4]),sys.argv[5]);code=0
        elif command=='collect':code=collect(sys.argv[2])
        elif command=='readback':
            need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='policy-financial-fixture-v1','readback_namespace')
            frame=parse(blob('/work/fixture-frame.json'));raw=blob('/work/fixture.response.raw')
            decoded=decode(raw,frame)
            need(encode(frame)==blob('/work/fixture.request.raw'),'readback_request_bytes')
            need(asof_rows(decoded,'2011-03-17')['eligibleRows']==0,'readback_asof')
            put('/work/fresh-readback.json',{'pid':os.getpid(),'responseSha256':sha(raw),'fields':decoded['fields'],'rows':len(decoded['rows']),'passed':True})
            print('fresh_readback_passed');code=0
        elif command=='settle':settle(Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],int(sys.argv[5]));code=0
        else:raise ValueError('unknown_command')
    except Exception as e:print('REJECT:'+type(e).__name__+':'+str(e),file=sys.stderr);code=2
    sys.exit(code)
