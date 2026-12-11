"""Offline issuer-document reading; candidates are not accepted event patches."""
import argparse
import datetime
import importlib.util
import json
from pathlib import Path
import re
import zipfile

def load_normalizer():
    p=Path(__file__).with_name('normalize.py');spec=importlib.util.spec_from_file_location('canonical_normalizer',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def candidates(page,source_hash):
    text=page['text'];offsets=[i for i,c in enumerate(text) if not c.isspace()];compact=''.join(text[i] for i in offsets);day=r'(20\d{2})年(\d{1,2})月(\d{1,2})日'
    rules=[('RECORD_DATE',r'股权登记日(?:为|[:：])?'+day),('EX_DATE',r'(?:除权除息日|除息日|除权日)(?:为|[:：])?'+day),('PAY_DATE_CANDIDATE',r'(?:现金红利发放日|现金红利发放日期|派息日|现金红利到账日)(?:为|[:：])?'+day),('LIST_DATE',r'(?:上市时间|上市日期|新增股份上市日)(?:为|[:：])?'+day),('ALLOT_OR_REGISTRATION_CANDIDATE',r'(?:于|在)?'+day+r'[^。；]{0,35}(?:完成.*?股份登记|办理.*?登记手续|配发.*?股份)'),('PAYMENT_START_CANDIDATE',r'(?:缴款起始日|缴款开始日期)(?:为|[:：])?'+day),('PAYMENT_END_CANDIDATE',r'(?:缴款终止日|缴款截止日期)(?:为|[:：])?'+day)]
    rows=[]
    for role,pattern in rules:
        for match in re.finditer(pattern,compact):
            try:value=datetime.date(*map(int,match.groups()[:3])).isoformat()
            except ValueError:continue
            a=offsets[match.start()];b=offsets[match.end()-1]+1;left=offsets[max(0,match.start()-90)];right=offsets[min(len(offsets)-1,match.end()+90)]+1
            rows.append({'role':role,'value':value,'page':page['page'],'characterStart':a,'characterEnd':b,'originalQuote':text[a:b],'context':text[left:right],'sourceRawSha256':source_hash,'securityClass':'UNRESOLVED_MUST_CHECK_A_SHARE_SCOPE','eventIdentityMatched':False,'automaticFactPromotion':False})
    for match in re.finditer(r'(?:发行价格|配股价格|认购价格)(?:为|[:：])?(?:人民币)?([0-9]+(?:\.[0-9]+)?)元[/／]股',compact):
        a=offsets[match.start()];b=offsets[match.end()-1]+1;rows.append({'role':'SUBSCRIPTION_PRICE_PER_SHARE_CNY_CANDIDATE','value':match[1],'page':page['page'],'characterStart':a,'characterEnd':b,'originalQuote':text[a:b],'sourceRawSha256':source_hash,'automaticFactPromotion':False})
    return rows
def read_document(pdf):
    m=load_normalizer();rows=[];contexts=[]
    for page in pdf['pages']:
        text=page['text'];m.require(m.sha(text.encode())==page['textSha256'],'page_text_changed');rows.extend(candidates(page,pdf['sourceRawSha256']))
        offsets=[i for i,c in enumerate(text) if not c.isspace()];compact=''.join(text[i] for i in offsets)
        for match in re.finditer(r'股份登记|登记手续|配发|到账|缴款|退款|派发|配股|发行结果|特别分红|回购',compact):
            a=offsets[max(0,match.start()-70)];b=offsets[min(len(offsets)-1,match.end()+130)]+1;contexts.append({'page':page['page'],'characterStart':a,'characterEnd':b,'originalQuote':text[a:b],'sourceRawSha256':pdf['sourceRawSha256'],'searchLabel':match[0],'automaticFactPromotion':False})
    return {'symbol':pdf['symbol'],'batch':pdf.get('batch'),'sourceRawSha256':pdf['sourceRawSha256'],'pagesRead':len(pdf['pages']),'candidates':rows,'contexts':contexts[:100],'textReadable':pdf['textReadable'],'allotmentDateProven':False,'automaticFactPromotion':False}
def qualify_capture(plan,descriptor,authorization_sha):
    """Root supplies the trust anchor out of band; PDF text is still only evidence."""
    m=load_normalizer();need=m.require;sha=m.sha
    need(isinstance(authorization_sha,str) and re.fullmatch('[a-f0-9]{64}',authorization_sha),'root_authorization_required')
    rb=m.work('/work/root-authorization.json').read_bytes();need(sha(rb)==authorization_sha,'root_authorization_changed');root=json.loads(rb)
    cp=Path(__file__).with_name('capture.py');spec=importlib.util.spec_from_file_location('issuer_capture_identity',cp);capture=importlib.util.module_from_spec(spec);spec.loader.exec_module(capture)
    need(root['scopeId']==m.SCOPE and set(root['sourceHashes'])==set(capture.SOURCES),'root_scope_source_set')
    # A C0 correction must not erase real captures made by its earlier source
    # version. Root may bind their exact captured source preimages separately;
    # the current qualification code is then independently pinned out of band.
    captured_root=Path('/repo')
    if root.get('capturedSourceRoot') is not None:
        captured_root=m.work(root['capturedSourceRoot']);need(root.get('qualificationCodeSha256')==sha(Path(__file__).read_bytes()),'readback_qualification_code_changed')
    for path,pin in root['sourceHashes'].items():
        source=captured_root/path
        if captured_root!=Path('/repo'):source=m.work(str(source))
        need(sha(source.read_bytes())==pin,'root_source_changed:'+path)
    ab=m.work('/work/root-network-acceptance.json').read_bytes();need(sha(ab)==root['networkAcceptanceSha256'],'network_acceptance_changed');accept=json.loads(ab);need(accept['accepted'] is True and accept['sourceHashes']==root['sourceHashes'],'network_not_accepted')
    blobs={k:m.work(descriptor[k]['path']).read_bytes() for k in ('body','capture','envelope','receipt','consumed')}
    for k,b in blobs.items():need(sha(b)==descriptor[k]['sha256'],'capture_input_changed:'+k)
    meta,env,receipt,consumed=[json.loads(blobs[k]) for k in ('capture','envelope','receipt','consumed')];gate=receipt['gate'];body=blobs['body'];request=receipt['request']
    need(root['captureEvidenceClass']=='LIVE_ROOT_CAPTURE','live_root_required')
    need(root['receiptSha256']==sha(blobs['receipt']) and root['consumptionSha256']==sha(blobs['consumed']),'root_capture_binding')
    need(request==root['request']==gate['request']==meta['request']==env['request']==consumed['request'],'request_chain')
    need(root['nativeIdentity']==receipt['nativeIdentity']==env['nativeIdentity']==consumed['nativeIdentity'] and root['jobId']==gate['jobId']==consumed['jobId'],'root_job_binding')
    need(receipt['scopeId']==env['scopeId']==m.SCOPE and gate['authorized'] is True and gate['scopeId']==m.SCOPE,'stage_authority')
    need(gate['contractSha256']==capture.CONTRACT_SHA and gate['inputSha256']==m.INPUT_SHA and gate['networkAcceptanceSha256']==root['networkAcceptanceSha256'],'frozen_chain')
    need(receipt['sourceHashes']==env['sourceHashes']==gate['sourceHashes']==root['sourceHashes'],'source_chain')
    need(env['receiptSha256']==sha(blobs['receipt']) and env['legacyCaptureSha256']==sha(blobs['capture']) and env['consumptionSha256']==sha(blobs['consumed']),'envelope_chain')
    need(receipt['mode']==env['mode']==meta['mode']=='live','live_only')
    need(meta['bytes']==env['bytes']==len(body) and meta['sha256']==env['sha256']==sha(body),'raw_body_identity')
    spec=importlib.util.spec_from_file_location('issuer_wire_validation',Path('/repo')/capture.OLD);wire=importlib.util.module_from_spec(spec);spec.loader.exec_module(wire);wire.validate_request(request,'official')
    result={'scopeId':m.SCOPE,'request':request,'sourceMode':'live','sourceChainVerified':True,'sourceRawSha256':sha(body),'rawBytes':len(body),'economicReady':False,'automaticFactPromotion':False,'providerMayContinue':False,'transportRetryMayBeConsidered':False,'rootAuthorizationSha256':authorization_sha,'capturedEnvelopeSha256':sha(blobs['envelope']),'qualificationCodeSha256':sha(Path(__file__).read_bytes()),'capturedSourcePreimagesUsed':captured_root!=Path('/repo')}
    if meta['state']!='RAW_CAPTURED_UNQUALIFIED':
        result.update(state='TRANSPORT_OR_HTTP_FAILURE',transportRetryMayBeConsidered=bool(meta.get('httpStatus') is None and request['attempt']<2));return result
    if not body.startswith(b'%PDF'):
        result.update(state='NON_PDF_OR_CHALLENGE_PROVIDER_STOPPED');return result
    spec=importlib.util.spec_from_file_location('accepted_pdf_reader',Path('/repo')/'backend/scripts/research/equity-leader-grid-backtest/action-fields-v1/normalize.py');reader=importlib.util.module_from_spec(spec);spec.loader.exec_module(reader)
    pdf=reader.extract_pdf_body(plan,receipt['batchId'],body,meta,descriptor['body']['path']);result.update(state=pdf['state'],pdfEvidence=pdf,reading=read_document(pdf),providerMayContinue=bool(pdf.get('textReadable')));return result

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--out',required=True);parser.add_argument('--capture-input');parser.add_argument('--root-authorization-sha256');args=parser.parse_args();m=load_normalizer();plan=m.load_plan()
    if args.capture_input:
        result=qualify_capture(plan,json.loads(m.work(args.capture_input).read_bytes()),args.root_authorization_sha256);out=m.work(args.out);out.mkdir();(out/'qualification.json').write_bytes(m.encoded(result));print(json.dumps({k:v for k,v in result.items() if k not in ('pdfEvidence','reading')},ensure_ascii=False),flush=True);return
    archive=m.work('/work/archive.zip');m.require(m.sha(archive.read_bytes())==plan['acceptedReadbackArchive']['sha256'],'archive_changed');z=zipfile.ZipFile(archive,'r');pdfs=json.loads(z.read('pdf-and-cached/pdf-pages.json'));result=[]
    for pdf in pdfs:
        raw=z.read('raw/cached/'+pdf['batch']+'/response.raw');m.require(m.sha(raw)==pdf['sourceRawSha256'],'original_pdf_changed');result.append(read_document(pdf))
    out=m.work(args.out);out.mkdir();(out/'existing-pdf-reading.json').write_bytes(m.encoded(result));report={'stageId':m.SCOPE,'state':'EXISTING_OFFICIAL_PDF_CONTEXT_READ','pagesRead':sum(x['pagesRead'] for x in result),'documents':len(result),'fieldCandidates':sum(len(x['candidates']) for x in result),'contextSegments':sum(len(x['contexts']) for x in result),'newDownloads':0,'newEconomicRuns':0,'factsAutoPromoted':0};(out/'report.json').write_bytes(m.encoded(report));print(json.dumps(report,ensure_ascii=False),flush=True)
if __name__=='__main__':main()
