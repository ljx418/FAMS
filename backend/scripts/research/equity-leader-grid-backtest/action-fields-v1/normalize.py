"""Offline source observations, PDF page evidence and exact quote-precision intervals.

No record emitted here is a complete-action/PIT assertion or an economic admission.
"""
import argparse
import contextlib
import datetime
from decimal import Decimal, localcontext
import hashlib
from html.parser import HTMLParser
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import sys

SCOPE='LEADER_ACTION_FIELDS_RIGHTS_20261116'
INPUT_SHA='124bf52540815fffb9d3542b6aff84c6189f426b2234a46d4f4467c46e876316'
CONTRACT_SHA='416ff1d1c5d75c347eef1cd2cb6e8e5043d6c75ad43298c76cf429d3bf46efe7'
OLD_QUALIFIER='backend/scripts/research/equity-leader-grid-backtest/ten-year-data/qualify.py'

def sha(raw):return hashlib.sha256(raw).hexdigest()
def require(value,reason):
    if not value:raise ValueError(reason)
def json_bytes(value):return (json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n').encode()
def work_path(value):
    p=Path(value).absolute();require(Path('/work') in p.parents,'work_path_required')
    require(not any(x.is_symlink() for x in [p,*p.parents]),'symlink_input');return p
def load_inputs():
    require(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','offline_only')
    raw=Path('/work/input/manifest.json').read_bytes();require(sha(raw)==INPUT_SHA,'frozen_input_changed');return json.loads(raw)
def cached(plan,relative):
    expected=next((e for e in plan['cachedInputs'] if e['relativePath']==relative),None);require(expected is not None,'unbound_cached_input')
    path=work_path('/work/input/cache/'+relative);raw=path.read_bytes();require(len(raw)==expected['bytes'] and sha(raw)==expected['sha256'],'cached_input_changed');return raw
def old_qualifier(plan):
    expected=next(e for e in plan['readonlySources'] if e['path']==OLD_QUALIFIER)
    path=Path('/repo')/OLD_QUALIFIER;require(sha(path.read_bytes())==expected['sha256'],'readonly_qualifier_changed')
    spec=importlib.util.spec_from_file_location('accepted_action_html',path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

class PageIdentity(HTMLParser):
    def __init__(self):super().__init__();self.title=[];self.in_title=False
    def handle_starttag(self,tag,attrs):
        if tag=='title':self.in_title=True
    def handle_endtag(self,tag):
        if tag=='title':self.in_title=False
    def handle_data(self,data):
        if self.in_title:self.title.append(data)

def normalize_html(raw,metadata,qualifier,source_chain_verified=False):
    record=qualifier.classify(raw,metadata)
    result={'scopeId':SCOPE,'sourceRawSha256':sha(raw),'request':metadata['request'],'sourceMode':metadata.get('mode','unknown'),'sourceChainVerified':bool(source_chain_verified),'record':record,'fieldObservations':[],'economicReady':False,'completeActionDomainProven':False}
    if record['state']=='PROVIDER_STOP':result.update(state='PROVIDER_STOP',providerMayContinue=False);return result
    if metadata.get('state')!='RAW_CAPTURED_UNQUALIFIED':result.update(state='CAPTURE_FAILED',providerMayContinue=False);return result
    text,encoding=qualifier.decode(raw);identity=PageIdentity();identity.feed(text);title=' '.join(identity.title).strip();symbol=metadata['request']['symbol']
    identity_ok=bool(re.search(r'(?<!\d)'+re.escape(symbol)+r'(?!\d)',title))
    result.update(pageTitle=title,encoding=encoding,sourcePageVerified=bool(identity_ok and source_chain_verified and metadata.get('mode')=='live'))
    if not identity_ok:result.update(state='PAGE_IDENTITY_UNVERIFIED',providerMayContinue=False);return result
    for index,event in enumerate(record.get('events',[])):
        if event.get('kind')!='DIVIDEND' or not event.get('implemented'):continue
        for field,key,raw_key in [('cashPerShareBeforeTax','cashPerShare','cashRaw'),('bonusRatio','bonusPerShare','bonusRaw'),('reserveRatio','reservePerShare','reserveRaw')]:
            value=event.get(key)
            result['fieldObservations'].append({'symbol':symbol,'exDate':event['exDate'],'recordDate':event['recordDate'],'announcementDate':event['announcementDate'],'shareListingDate':event['listingDate'],'field':field,'value':value,'rawValue':event.get(raw_key),'classification':'OBSERVED_SOURCE_FIELD' if value is not None and result['sourcePageVerified'] else 'UNKNOWN','sourceRawSha256':sha(raw),'eventIndex':index,'originalHeaderRows':event.get('originalHeaderRows'),'originalHeaders':event['originalHeaders'],'originalRow':event['originalRow'],'unitEvidence':event['unitEvidence'],'informationTimeProven':False})
    result.update(state='VERIFIED_FIELD_PAGE' if result['sourcePageVerified'] and record.get('tables') else 'UNPROVEN_FIELD_PAGE',providerMayContinue=bool(result['sourcePageVerified'] and record.get('tables')))
    return result

def quantization_interval(text,denominator=1):
    require(denominator in (1,10),'explicit_unit_denominator_required')
    if not isinstance(text,str) or not re.fullmatch(r'(?:0|[1-9]\d*)(?:\.\d+)?',text.strip()):return None
    text=text.strip();digits=len(text.partition('.')[2]) if '.' in text else 0
    with localcontext() as context:
        context.prec=80;value=Decimal(text)/denominator;half=Decimal(1).scaleb(-digits)/denominator/2
        return {'rawText':text,'unitDenominator':denominator,'quotedDecimalPlaces':digits,'valuePerShare':str(value),'lower':str(max(Decimal(0),value-half)),'upper':str(value+half),'rule':'CLOSED_HALF_LAST_QUOTED_UNIT_INTERVAL_NOT_EXACT_EQUALITY'}
def compare_quotes(left,right,left_denominator=1,right_denominator=1):
    a=quantization_interval(left,left_denominator);b=quantization_interval(right,right_denominator)
    if a is None or b is None:return {'state':'UNKNOWN_NUMERIC','left':a,'right':b,'overwritesSource':False}
    overlap=max(Decimal(a['lower']),Decimal(b['lower']))<=min(Decimal(a['upper']),Decimal(b['upper']))
    return {'state':'QUANTIZATION_COMPATIBLE' if overlap else 'UNRESOLVED_SOURCE_CONFLICT','left':a,'right':b,'overwritesSource':False,'exactObservedValuesEqual':Decimal(a['valuePerShare'])==Decimal(b['valuePerShare'])}

def page_field_candidates(page,source_sha):
    text=page['text'];offsets=[i for i,c in enumerate(text) if not c.isspace()];compact=''.join(text[i] for i in offsets)
    day=r'(20\d{2})年(\d{1,2})月(\d{1,2})日'
    rules=[
        ('recordDate',r'股权登记日(?:为|[:：])?'+day,'DATE'),
        ('exDate',r'(?:除权除息日|除息日|除权日)(?:为|[:：])?'+day,'DATE'),
        ('listingDate',r'(?:股票上市日期|上市日期|上市时间|新增股份上市日)(?:为|[:：])?'+day,'DATE'),
        ('cashGrossPer10SharesCny',r'每10股[^。]{0,28}?现金(?:红利|股息)[^。]{0,18}?([0-9]+(?:\.[0-9]+)?)元','DECIMAL'),
        ('subscriptionPricePerShareCny',r'(?:配股价格|发行价格|认购价格)(?:为|[:：])?(?:人民币)?([0-9]+(?:\.[0-9]+)?)元(?:/股|／股)','DECIMAL'),
        ('rightsSharesPer10',r'每10股(?:配售|配|可配售)([0-9]+(?:\.[0-9]+)?)股','DECIMAL'),
    ]
    result=[]
    for name,pattern,kind in rules:
        for match in re.finditer(pattern,compact):
            if kind=='DATE':
                try:value=datetime.date(*map(int,match.groups())).isoformat()
                except ValueError:continue
            else:value=match[1]
            start=offsets[match.start()];end=offsets[match.end()-1]+1
            result.append({'field':name,'value':value,'page':page['page'],'characterStart':start,'characterEnd':end,'originalQuote':text[start:end],'sourceRawSha256':source_sha,'classification':'EXPLICIT_LABEL_SOURCE_CANDIDATE_REQUIRES_EVENT_RECONCILIATION','automaticEconomicAdmission':False})
    return result

@contextlib.contextmanager
def bounded(seconds):
    def expired(_s,_f):raise TimeoutError('pdf_parse_deadline')
    require(signal.getitimer(signal.ITIMER_REAL)==(0.0,0.0),'nested_deadline');old=signal.signal(signal.SIGALRM,expired);signal.setitimer(signal.ITIMER_REAL,seconds)
    try:yield
    finally:signal.setitimer(signal.ITIMER_REAL,0);signal.signal(signal.SIGALRM,old)

def extract_pdf_body(plan,batch,raw,meta,body):
    dependency=plan['pdfDependency'];require(dependency['name']=='pypdf' and dependency['version']=='6.14.2','pinned_pdf_dependency')
    for entry in dependency['files']:
        path=work_path('/work/vendor/'+entry['relativePath']);dependency_raw=path.read_bytes();require(sha(dependency_raw)==entry['sha256'] and len(dependency_raw)==entry['bytes'],'pdf_dependency_changed')
    require(raw.startswith(b'%PDF'),'pdf_magic');symbol=meta['request']['symbol'];body=work_path(body)
    require(sha(body.read_bytes())==sha(raw),'pdf_body_path_changed')
    result={'batch':batch,'symbol':symbol,'sourceRawSha256':sha(raw),'libraryVersion':dependency['version'],'dependencyManifestSha256':sha(json_bytes(dependency['files'])),'pages':[],'economicReady':False,'completeActionDomainProven':False,'fieldCandidates':[]}
    sys.path.insert(0,'/work/vendor')
    try:
        import pypdf
        require(pypdf.__version__==dependency['version'],'pdf_runtime_version')
        with bounded(30):
            reader=pypdf.PdfReader(body,strict=True);require(not reader.is_encrypted,'encrypted_pdf_not_unlocked');require(len(reader.pages)<=100,'pdf_page_bound')
            for page_index,page in enumerate(reader.pages):
                text=page.extract_text() or '';require(len(text.encode())<=2097152,'pdf_text_page_limit')
                result['pages'].append({'page':page_index+1,'text':text,'textSha256':sha(text.encode()),'sourceRawSha256':sha(raw)})
            joined='\n'.join(p['text'] for p in result['pages']);result['symbolInText']=symbol in re.sub(r'\s+','',joined)
            result['chineseCharacterCount']=len(re.findall(r'[\u4e00-\u9fff]',joined));result['textReadable']=bool(result['symbolInText'] and result['chineseCharacterCount']>=30)
            if result['textReadable']:result['fieldCandidates']=[candidate for page in result['pages'] for candidate in page_field_candidates(page,sha(raw))]
            result['state']='PDF_TEXT_READABLE_NOT_ECONOMIC_ADMITTED' if result['textReadable'] else 'PDF_TEXT_UNUSABLE'
    except Exception as error:result.update(state='PDF_EXTRACTION_FAILED',error=type(error).__name__+':'+str(error),textReadable=False)
    finally:
        if sys.path and sys.path[0]=='/work/vendor':sys.path.pop(0)
    return result

def extract_pdf(plan,batch):
    raw=cached(plan,'evidence/samples/'+batch+'/response.raw');meta=json.loads(cached(plan,'evidence/samples/'+batch+'/capture.json'))
    return extract_pdf_body(plan,batch,raw,meta,'/work/input/cache/evidence/samples/'+batch+'/response.raw')

def normalize_capture(plan,descriptor,root_authorization_sha256=None):
    """Only root-staged, hash-bound live/fixture evidence; body never executes."""
    # The trust anchor is supplied by Root in the invocation, never inside the
    # descriptor/envelope being judged. Self-consistent objects are not authority.
    require(isinstance(root_authorization_sha256,str) and re.fullmatch('[a-f0-9]{64}',root_authorization_sha256),'root_authorization_required')
    root_bytes=work_path('/work/root-authorization.json').read_bytes();require(sha(root_bytes)==root_authorization_sha256,'root_authorization_changed');root=json.loads(root_bytes)
    acceptance_bytes=work_path('/work/root-engineering-acceptance.json').read_bytes();require(sha(acceptance_bytes)==root['engineeringAcceptanceSha256'],'root_engineering_acceptance_changed');acceptance=json.loads(acceptance_bytes)
    capture_path=Path(__file__).with_name('capture.py');capture_relative='backend/scripts/research/equity-leader-grid-backtest/action-fields-v1/capture.py'
    require(root['sourceHashes'].get(capture_relative)==sha(capture_path.read_bytes()),'root_capture_source_changed')
    spec=importlib.util.spec_from_file_location('fixed_capture_source_set',capture_path);capture=importlib.util.module_from_spec(spec);spec.loader.exec_module(capture)
    require(root['scopeId']==SCOPE and root['captureEvidenceClass'] in ('LIVE_ROOT_CAPTURE','OFFLINE_FIXTURE'),'root_scope_or_evidence_class')
    require(set(root['sourceHashes'])==set(capture.SOURCES),'root_capture_source_exact_set')
    for relative,pin in root['sourceHashes'].items():require(sha((Path('/repo')/relative).read_bytes())==pin,'root_capture_source_changed')
    for pin in plan['readonlySources']:
        if pin['path'] in root['sourceHashes']:require(root['sourceHashes'][pin['path']]==pin['sha256'],'root_accepted_source_changed')
    require(acceptance['accepted'] is True and acceptance['sourceHashes']==root['sourceHashes'],'root_engineering_acceptance_invalid')
    objects={};bytes_by_key={}
    for key in ('body','capture','envelope','receipt','consumed'):
        item=descriptor[key];b=work_path(item['path']).read_bytes();require(sha(b)==item['sha256'],'run_input_changed:'+key);bytes_by_key[key]=b
        if key!='body':objects[key]=json.loads(b)
    meta=objects['capture'];env=objects['envelope'];receipt=objects['receipt'];consumed=objects['consumed'];body=bytes_by_key['body']
    require(sha(bytes_by_key['receipt'])==root['receiptSha256'] and sha(bytes_by_key['consumed'])==root['consumptionSha256'],'root_authoritative_capture_binding')
    require(receipt['request']==root['request'] and receipt['nativeIdentity']==root['nativeIdentity'] and consumed['jobId']==root['jobId'],'root_actual_request_job_binding')
    require(receipt['gate']['engineeringAcceptanceSha256']==root['engineeringAcceptanceSha256'] and receipt['sourceHashes']==root['sourceHashes'],'root_accepted_capture_binding')
    require(env['scopeId']==SCOPE and receipt['scopeId']==SCOPE,'captured_stage_identity')
    require(receipt['gate']['inputSha256']==INPUT_SHA and receipt['gate']['contractSha256']==CONTRACT_SHA,'captured_frozen_binding')
    require(env['request']==meta['request']==receipt['request']==consumed['request']==receipt['gate']['request'],'captured_request_identity')
    request=receipt['request'];allowed=plan['requests'] if receipt['provider']=='sina' else receipt['officialRequests']
    fixed=[x for x in allowed if x['id']==request['id']]
    require(len(fixed)==1 and set(request)==set(fixed[0]) and all(request[k]==fixed[0][k] for k in request if k!='attempt') and type(request['attempt']) is int and 1<=request['attempt']<=2,'captured_request_not_frozen')
    require(env['receiptSha256']==sha(bytes_by_key['receipt']) and env['legacyCaptureSha256']==sha(bytes_by_key['capture']) and env['consumptionSha256']==sha(bytes_by_key['consumed']),'captured_chain_identity')
    require(env['nativeIdentity']==receipt['nativeIdentity']==consumed['nativeIdentity'],'captured_native_identity')
    require(receipt['gate']['jobId']==consumed['jobId'] and receipt['gate']['authorized'] is True,'root_authorized_job')
    require(receipt['mode']==env['mode']==meta['mode']=='live','live_capture_required')
    require(env['sourceHashes']==receipt['sourceHashes']==receipt['gate']['sourceHashes'],'captured_source_identity')
    rel='backend/scripts/research/equity-leader-grid-backtest/action-fields-v1/normalize.py'
    require(sha(Path(__file__).read_bytes())==receipt['sourceHashes'][rel],'normalizer_source_changed_since_capture')
    require(meta['bytes']==env['bytes']==len(body) and meta['sha256']==env['sha256']==sha(body),'captured_body_identity')
    is_real=root['captureEvidenceClass']=='LIVE_ROOT_CAPTURE'
    if body.startswith(b'%PDF') and meta['state']=='RAW_CAPTURED_UNQUALIFIED':
        pdf=extract_pdf_body(plan,receipt['batchId'],body,meta,descriptor['body']['path'])
        result={'scopeId':SCOPE,'request':meta['request'],'sourceMode':'live' if is_real else 'fixture','sourceChainVerified':True,'sourceRawSha256':sha(body),'economicReady':False,'state':pdf['state'],'providerMayContinue':bool(is_real and pdf.get('textReadable')),'fieldObservations':[],'pdfEvidence':pdf}
    else:result=normalize_html(body,{**meta,'mode':'live' if is_real else 'fixture'},old_qualifier(plan),True)
    result['rawBytes']=len(body);result['transportRetryMayBeConsidered']=result.get('record',{}).get('transportRetryMayBeConsidered',False)
    result['rootAuthorizationSha256']=root_authorization_sha256;result['capturedEnvelopeSha256']=sha(bytes_by_key['envelope']);return result

def main():
    parser=argparse.ArgumentParser();mode=parser.add_mutually_exclusive_group(required=True);mode.add_argument('--cached',action='store_true');mode.add_argument('--capture-input');parser.add_argument('--root-authorization-sha256');parser.add_argument('--out',required=True);args=parser.parse_args();plan=load_inputs();out=work_path(args.out);out.mkdir()
    if args.capture_input:
        result=normalize_capture(plan,json.loads(work_path(args.capture_input).read_text()),args.root_authorization_sha256);(out/'normalization.json').write_bytes(json_bytes(result));(out/'manifest.json').write_bytes(json_bytes({'files':{'normalization.json':{'bytes':(out/'normalization.json').stat().st_size,'sha256':sha((out/'normalization.json').read_bytes())}}}));print(json.dumps({'state':result['state'],'rawBytes':result['rawBytes'],'fieldObservations':len(result['fieldObservations']),'economicReady':False}),flush=True);return
    qualifier=old_qualifier(plan);html=[]
    for batch in ('P001','P002','P003'):
        raw=cached(plan,'evidence/samples/'+batch+'/response.raw');metadata=json.loads(cached(plan,'evidence/samples/'+batch+'/capture.json'));html.append(normalize_html(raw,metadata,qualifier,True))
    pdf=[extract_pdf(plan,batch) for batch in ('O001','O002')]
    for name,value in [('html-pages.json',html),('pdf-pages.json',pdf)]: (out/name).write_bytes(json_bytes(value))
    report={'scopeId':SCOPE,'state':'CACHED_SOURCE_READ_COMPLETE','htmlStates':[x['state'] for x in html],'pdfStates':[x['state'] for x in pdf],'pdfPages':[len(x['pages']) for x in pdf],'sourceFieldObservations':sum(len(x['fieldObservations']) for x in html),'economicReady':False,'newNetwork':0,'newEconomicRuns':0}
    (out/'report.json').write_bytes(json_bytes(report));(out/'manifest.json').write_bytes(json_bytes({'files':{p.name:{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in out.iterdir() if p.is_file()}}));print(json.dumps(report,ensure_ascii=False),flush=True)

if __name__=='__main__':main()
