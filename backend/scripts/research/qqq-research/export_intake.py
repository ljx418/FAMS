"""Offline, owner-pinned FMP/Tiingo export intake. No network or application imports."""
import argparse
from datetime import date
from decimal import Decimal, InvalidOperation
import hashlib
import json
import os
from pathlib import Path
import re
import stat
from urllib.parse import urlsplit
from chart_source import unique_object

BASE=Path('/repo/docs/audits/qqq-research')
LIMIT=4194304
PREREQUISITES={
 'after_docs_entitlement_and_readiness':{'DOCS_ENTITLEMENT_READINESS'},
 'after_both_identities_accepted':{'DOCS_ENTITLEMENT_READINESS','BOTH_IDENTITIES_ACCEPTED'},
 'after_minimal_samples_structurally_qualified':{'DOCS_ENTITLEMENT_READINESS','BOTH_IDENTITIES_ACCEPTED','MINIMAL_SAMPLES_STRUCTURALLY_QUALIFIED'},
 'after_terms_identity_lineage_and_readiness':{'TIINGO_TERMS_IDENTITY_LINEAGE_READINESS'},
}
class IntakeError(ValueError):pass
def fail(code):raise IntakeError(code)
def digest(raw):return hashlib.sha256(raw).hexdigest()
def loads(raw):
    try:return json.loads(raw,object_pairs_hook=unique_object,parse_float=Decimal,
                          parse_constant=lambda _:fail('NONFINITE_JSON'))
    except (ValueError,UnicodeError):fail('JSON_INVALID')
def keys(value,expected):
    if not isinstance(value,dict) or set(value)!=set(expected):fail('METADATA_KEYS')
def valid_hash(value):return isinstance(value,str) and re.fullmatch('[0-9a-f]{64}',value) is not None
def basename(value):
    if not isinstance(value,str) or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9._-]{0,119}',value) or '..' in value:fail('FILE_NAME')
    return value
def inspect_regular(path,limit,size=None):
    path=Path(path)
    if not path.is_absolute() or '..' in path.parts or not path.is_relative_to('/work'):fail('WORK_PATH')
    at=Path('/')
    try:
        for part in path.parts[1:]:
            at=at/part
            if at.is_symlink():fail('SYMLINK')
        before=path.lstat()
        if not stat.S_ISREG(before.st_mode) or before.st_nlink!=1:fail('REGULAR_SINGLE_LINK')
        if before.st_size>limit or (size is not None and before.st_size!=size):fail('FILE_SIZE')
        return before
    except OSError:fail('FILE_UNAVAILABLE')
def read_regular(path,limit,expected=None,size=None):
    path=Path(path);before=inspect_regular(path,limit,size)
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        try:
            st=os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or st.st_nlink!=1 or (st.st_dev,st.st_ino)!=(before.st_dev,before.st_ino):fail('FILE_CHANGED')
            chunks=[];total=0
            while True:
                chunk=os.read(fd,min(65536,limit+1-total))
                if not chunk:break
                chunks.append(chunk);total+=len(chunk)
                if total>limit:fail('FILE_SIZE')
            end=os.fstat(fd)
            if (end.st_size,end.st_mtime_ns,end.st_ctime_ns,end.st_nlink)!=(st.st_size,st.st_mtime_ns,st.st_ctime_ns,1):fail('FILE_CHANGED')
            raw=b''.join(chunks)
        finally:os.close(fd)
    except OSError:fail('FILE_UNAVAILABLE')
    if len(raw)!=before.st_size or (size is not None and len(raw)!=size):fail('FILE_SIZE')
    if expected is not None and (not valid_hash(expected) or digest(raw)!=expected):fail('FILE_HASH')
    return raw
def source_requests():
    raw=(BASE/'102_LICENSED_SOURCE_REPLACEMENT_REQUESTS.json').read_bytes()
    if digest(raw)!='f965ff591a8bab8bc87bce47c958aee2e1726bfc3c503494eb67f3729d1683be':fail('FROZEN_REQUESTS')
    if digest((BASE/'105_LICENSED_SOURCE_USER_AUTHORIZATION_RECEIPT.json').read_bytes())!='e6c07aeab7e896e650e1adcc89b5c5006d5be6147bcc206c12853bec9fc160dd':fail('AUTHORIZATION_RECEIPT')
    ledger=loads((BASE/'34_CAMPAIGN_NETWORK_LEDGER.json').read_bytes())
    return {r['id']:r for r in loads(raw)['marketRequests']},set(ledger.get('licensedExportFulfillments',{}))
def file_ref(value,maximum):
    keys(value,{'file','bytes','sha256'});basename(value['file'])
    if type(value['bytes']) is not int or not 0<value['bytes']<=maximum or not valid_hash(value['sha256']):fail('FILE_REFERENCE')
def session(value):
    if not isinstance(value,str):fail('DATE')
    match=re.fullmatch(r'(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.000)?Z)?',value)
    try:
        if not match or date.fromisoformat(match[1]).isoformat()!=match[1]:fail('DATE')
    except ValueError:fail('DATE')
    return match[1]
def number(value,positive=False,integer=False):
    if isinstance(value,bool) or not isinstance(value,(int,Decimal)):fail('NUMBER')
    try:n=Decimal(value)
    except (InvalidOperation,ValueError):fail('NUMBER')
    if not n.is_finite() or (n<=0 if positive else n<0) or (n and abs(n.adjusted())>28) or (integer and n!=n.to_integral_value()):fail('NUMBER')
    return n
def prices(raw,item):
    rows=loads(raw)
    if not isinstance(rows,list) or not 1<=len(rows)<=20000:fail('PRICE_ROWS')
    required={'date','open','high','low','close','volume'}
    optional={'symbol'} if item['format']=='fmp-nonsplit-json' else {'symbol','adjOpen','adjHigh','adjLow','adjClose','adjVolume','divCash','splitFactor'}
    normalized=[];last='';observed_dividends=observed_splits=0
    for row in rows:
        if not isinstance(row,dict) or not required<=set(row) or set(row)-required-optional:fail('PRICE_SCHEMA_RAW_REQUIRED')
        if item['format']=='fmp-nonsplit-json' and row.get('symbol')!=item['symbol']:fail('PRICE_SYMBOL')
        if 'symbol' in row and row['symbol']!=item['symbol']:fail('PRICE_SYMBOL')
        day=session(row['date'])
        if day<=last or not item['declaredStart']<=day<=item['declaredEnd']:fail('PRICE_DATE_RANGE_ORDER')
        last=day;v={k:number(row[k],positive=True) for k in ('open','high','low','close')}
        v['volume']=number(row['volume'],integer=True)
        if not v['low']<=min(v['open'],v['close'])<=max(v['open'],v['close'])<=v['high']:fail('PRICE_ENVELOPE')
        for key in ('adjOpen','adjHigh','adjLow','adjClose'):
            if key in row:number(row[key],positive=True)
        if 'adjVolume' in row:number(row['adjVolume'],integer=True)
        if 'divCash' in row and number(row['divCash'])>0:observed_dividends+=1
        if 'splitFactor' in row and number(row['splitFactor'],positive=True)!=1:observed_splits+=1
        normalized.append({'session':day,'symbol':item['symbol'],'expectedCurrency':'USD',**{k:str(x) for k,x in v.items()}})
    return normalized,{'rowCount':len(rows),'start':normalized[0]['session'],'end':normalized[-1]['session'],
                      'dividendExDateObservations':observed_dividends,'splitFactorObservations':observed_splits,
                      'paymentDatesAccepted':False,'actionCompletenessAccepted':False}
def prepare(manifest_path,pinned_sha,fixture):
    manifest_path=Path(manifest_path);raw=read_regular(manifest_path,131072,pinned_sha)
    m=loads(raw);keys(m,{'schema','evidenceMode','entitlement','activationReceipt','payloads'})
    mode='SYNTHETIC_FIXTURE_ONLY' if fixture else 'REAL_ENTITLED_EXPORT'
    if m['schema']!='qqq.licensed-export-intake.v1' or m['evidenceMode']!=mode:fail('MODE_SCHEMA')
    e=m['entitlement'];keys(e,{'status','providers','researchAllowed','exportAllowed','reviewEvidence'})
    if e['status']!='OWNER_REVIEWED' or e['researchAllowed'] is not True or e['exportAllowed'] is not True:fail('ENTITLEMENT_PENDING')
    if not isinstance(e['providers'],list) or not e['providers'] or len(set(e['providers']))!=len(e['providers']) or set(e['providers'])-{'fmp','tiingo'}:fail('ENTITLEMENT_PROVIDER')
    file_ref(e['reviewEvidence'],1048576);file_ref(m['activationReceipt'],131072)
    names=[basename(manifest_path.name),e['reviewEvidence']['file'],m['activationReceipt']['file']]
    if len(set(names))!=len(names):fail('FILE_ALIAS')
    requests,closed=source_requests();payloads=m['payloads']
    if not isinstance(payloads,list) or not 1<=len(payloads)<=29:fail('PAYLOAD_COUNT')
    seen=set();total=0
    for item in payloads:
        keys(item,{'logicalId','provider','symbol','file','sha256','bytes','sourceURL','format','declaredStart','declaredEnd'})
        identity=item['logicalId'];r=requests.get(identity)
        if not r or identity in seen or identity in closed:fail('LOGICAL_ID')
        seen.add(identity)
        if r['activation'] not in PREREQUISITES or r.get('symbol')=='QQQM':fail('DORMANT_FULL_OR_OPTIONAL')
        if item['provider']!=r['provider'] or item['provider'] not in e['providers'] or item['symbol']!=r.get('symbol'):fail('SOURCE_BINDING')
        p=r['params'];start=p.get('from',p.get('startDate'));end=p.get('to',p.get('endDate'))
        if (item['declaredStart'],item['declaredEnd'])!=(start,end):fail('DECLARED_WINDOW')
        expected='https://'+r['host']+r['path'];u=urlsplit(item['sourceURL']) if isinstance(item['sourceURL'],str) else None
        if not u or item['sourceURL']!=expected or u.query or u.fragment or u.username or u.password:fail('SOURCE_URL')
        file_ref({k:item[k] for k in ('file','bytes','sha256')},LIMIT);names.append(item['file']);total+=item['bytes']
        if item['format'] not in ('tiingo-eod-json','fmp-nonsplit-json','opaque'):fail('FORMAT')
        if item['format']=='tiingo-eod-json' and (r['provider']!='tiingo' or not r['path'].endswith('/prices')):fail('FORMAT_ROLE')
        if item['format']=='fmp-nonsplit-json' and (r['provider']!='fmp' or r['path']!='/stable/historical-price-eod/non-split-adjusted'):fail('FORMAT_ROLE')
    if len(names)!=len(set(names)) or total>29*LIMIT:fail('FILE_ALIAS_OR_TOTAL')
    parent=manifest_path.parent
    proof=read_regular(parent/e['reviewEvidence']['file'],1048576,e['reviewEvidence']['sha256'],e['reviewEvidence']['bytes'])
    activation_raw=read_regular(parent/m['activationReceipt']['file'],131072,m['activationReceipt']['sha256'],m['activationReceipt']['bytes'])
    activation=loads(activation_raw);keys(activation,{'schema','evidenceMode','grants'})
    if activation['schema']!='qqq.export-activation.v1' or activation['evidenceMode']!=mode or not isinstance(activation['grants'],list):fail('ACTIVATION_RECEIPT')
    grants={}
    for grant in activation['grants']:
        keys(grant,{'logicalId','activation','acceptedPrerequisites','evidenceHashes'})
        g=grant['logicalId']
        if g in grants or g not in seen:fail('ACTIVATION_GRANTS')
        r=requests[g];needed=PREREQUISITES[r['activation']]
        if grant['activation']!=r['activation'] or not isinstance(grant['acceptedPrerequisites'],list) or set(grant['acceptedPrerequisites'])!=needed:fail('ACTIVATION_PREREQUISITES')
        if not isinstance(grant['evidenceHashes'],list) or not grant['evidenceHashes'] or not all(valid_hash(x) for x in grant['evidenceHashes']):fail('ACTIVATION_EVIDENCE')
        grants[g]=grant
    if set(grants)!=seen:fail('ACTIVATION_GRANTS')
    for item in payloads:inspect_regular(parent/item['file'],LIMIT,item['bytes'])
    return m,raw,proof,activation_raw
def canonical(value):return (json.dumps(value,sort_keys=True,ensure_ascii=False,allow_nan=False,separators=(',',':'))+'\n').encode()
def intake(manifest_path,pinned_sha,out,fixture=False):
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':fail('OFFLINE_SANDBOX_REQUIRED')
    out=Path(out)
    if not out.is_absolute() or '..' in out.parts or not out.is_relative_to('/work') or out.exists() or out.is_symlink():fail('OUTPUT_PATH_OR_REPLAY')
    # Parent realpath check before mkdir, including dangling and parent symlink rejection.
    for at in [out.parent,*out.parent.parents]:
        if at.is_symlink():fail('SYMLINK')
    m,raw,proof,activation=prepare(manifest_path,pinned_sha,fixture)
    out.mkdir(mode=0o700);(out/'raw').mkdir(mode=0o700);(out/'prices').mkdir(mode=0o700)
    for name,content in [('intake.json',raw),('entitlement.proof',proof),('activation.receipt.json',activation)]:
        with (out/name).open('xb') as f:f.write(content)
    report={'schema':'qqq.export-intake-result.v1','evidenceMode':m['evidenceMode'],'intakeSHA256':pinned_sha,
            'state':'IMPORTED_CANDIDATE_ONLY','QQQ1Accepted':False,'QQQ2Activated':False,'nominalExecutionQualified':False,
            'missingGates':['ACTUAL_PROVIDER_IDENTITY','UPSTREAM_INDEPENDENCE','INDEPENDENT_NOMINAL_ANCHORS','EARLY_SPLIT_REFERENCE','COMPLETE_ACTIONS_AND_PAY_DATES','ACTUAL_CALENDAR'],
            'payloads':[],'proposedFulfillments':[],'logicalIdsClosed':[],'marketGETDelta':0}
    current=None
    try:
        for item in m['payloads']:
            current=item['logicalId'];body=read_regular(Path(manifest_path).parent/item['file'],LIMIT,item['sha256'],item['bytes'])
            raw_name=current+'.raw'
            with (out/'raw'/raw_name).open('xb') as f:f.write(body)
            entry={**item,'rawFile':'raw/'+raw_name,'state':'SEALED_UNPARSED'}
            if item['format']!='opaque':
                rows,quality=prices(body,item);norm=canonical(rows);name=current+'.json'
                with (out/'prices'/name).open('xb') as f:f.write(norm)
                entry.update(state='PARSED_PRICE_CANDIDATE',normalizedFile='prices/'+name,normalizedSHA256=digest(norm),quality=quality)
            report['payloads'].append(entry);report['proposedFulfillments'].append(current)
    except IntakeError as e:
        report.update(state='FAILED_CORRECTNESS',error=str(e),failedLogicalId=current,proposedFulfillments=[])
    (out/'intake-result.json').write_bytes(canonical(report))
    return report
def main():
    p=argparse.ArgumentParser();p.add_argument('--manifest',required=True);p.add_argument('--sha256',required=True);p.add_argument('--out',required=True);p.add_argument('--fixture',action='store_true');a=p.parse_args()
    try:
        result=intake(a.manifest,a.sha256,a.out,a.fixture)
        print(json.dumps({'state':result['state'],'payloadCount':len(result['payloads']),'QQQ1Accepted':False,'marketGETDelta':0}))
        return 0 if result['state']=='IMPORTED_CANDIDATE_ONLY' else 1
    except IntakeError as e:print(json.dumps({'state':'BLOCKED_INPUTS','error':str(e),'QQQ1Accepted':False}));return 1
    except Exception:print(json.dumps({'state':'FAILED_CORRECTNESS','error':'INTAKE_INTERNAL_ERROR','QQQ1Accepted':False}));return 1
if __name__=='__main__':raise SystemExit(main())
