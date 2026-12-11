"""Offline, bounded document qualification. Neither parsing nor HTTP promotes facts."""
import argparse
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys

def sha(b):return hashlib.sha256(b).hexdigest()
def need(v,s):
    if not v:raise ValueError(s)
def load_capture():
    p=Path(__file__).with_name('capture.py');s=importlib.util.spec_from_file_location('policy_issuer_v2',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def extract(body,pages):
    need(type(pages) is list and 0<len(pages)<=40 and len(set(pages))==len(pages) and all(type(p) is int and 1<=p<=1000 for p in pages),'selected_page_bound')
    sys.path.insert(0,'/work/vendor');import pypdf
    need(pypdf.__version__=='6.14.2','pdf_runtime_version')
    reader=pypdf.PdfReader(io.BytesIO(body),strict=True);need(not reader.is_encrypted,'encrypted_pdf')
    total=len(reader.pages);need(0<total<=1000 and max(pages)<=total,'pdf_tree_or_selected_page_bound')
    output=[];text_bytes=0
    for number in pages:
        text=reader.pages[number-1].extract_text() or '';text_bytes+=len(text.encode());need(len(text.encode())<=1048576 and text_bytes<=2097152,'page_or_aggregate_text_bound')
        output.append({'page':number,'text':text,'textSha256':sha(text.encode())})
    return {'totalPages':total,'selectedPages':pages,'pages':output,'textReadable':any(p['text'].strip() for p in output)}
def qualify(root,blobs,pages):
    c=load_capture();need(root['schemaVersion']=='leader.policy-issuer.root.v2' and root['scopeId']==c.SCOPE and root['captureEvidenceClass']=='LIVE_ROOT_CAPTURE','root_scope')
    need(root['qualificationCodeSha256']==sha(Path(__file__).read_bytes()),'qualification_source_changed')
    need(set(blobs)=={'body','capture','envelope','receipt','consumed','acceptance'},'blob_exact_set')
    for key,data in blobs.items():need(sha(data)==root['files'][key]['sha256'],'root_file_binding:'+key)
    meta,env,receipt,consumed,accept=[json.loads(blobs[k]) for k in ('capture','envelope','receipt','consumed','acceptance')]
    c.validate(root['request']);need(root['request']==meta['request']==env['request']==receipt['request']==consumed['request'],'request_chain')
    need(root['sourceHashes']==env['sourceHashes']==receipt['sourceHashes']==accept['sourceHashes'],'source_chain')
    need(set(root['sourceHashes'])==set(c.SOURCES) and accept['accepted'] is True,'source_acceptance')
    for rel,pin in root['sourceHashes'].items():need(sha((Path('/repo')/rel).read_bytes())==pin,'qualification_support_source_changed')
    need(receipt['scopeId']==env['scopeId']==root['scopeId'] and receipt['mode']==env['mode']==meta['mode']=='live','live_chain')
    need(root['nativeIdentity']==env['nativeIdentity']==receipt['nativeIdentity']==consumed['nativeIdentity'],'native_chain')
    need(env['receiptSha256']==sha(blobs['receipt']) and env['captureSha256']==sha(blobs['capture']) and env['consumptionSha256']==receipt['consumptionSha256']==sha(blobs['consumed']),'envelope_chain')
    gate=receipt['gate'];need(gate['authorized'] is True and gate['bFreezeSha256']==c.FREEZE_SHA and gate['networkAcceptanceSha256']==sha(blobs['acceptance']) and gate['request']==root['request'] and gate['sourceHashes']==root['sourceHashes'],'capture_authority_chain')
    need(root['jobId']==gate['jobId']==consumed['jobId'] and gate['nativeIdentity']==root['nativeIdentity'],'capture_job_chain')
    body=blobs['body'];need(len(body)==meta['bytes']==env['bytes'] and sha(body)==meta['sha256']==env['sha256'],'body_identity')
    result={'scopeId':c.SCOPE,'request':root['request'],'sourceChainVerified':True,'sourceRawSha256':sha(body),'rawBytes':len(body),'httpHealthy':False,'documentReadable':False,'providerMayContinue':False,'rootReviewRequiredForContinuation':True,'economicReady':False,'automaticFactPromotion':False,'rootAuthorizationSha256':root['authorizationSha256']}
    if meta['state']!='RAW_CAPTURED_UNQUALIFIED':result.update(state='TRANSPORT_OR_HTTP_FAILED',transportError=meta.get('error'));return result
    result['httpHealthy']=True
    if not body.startswith(b'%PDF'):result.update(state='NON_PDF_OR_CHALLENGE_PROVIDER_STOPPED');return result
    try:
        runtime=root['pdfRuntime'];need(runtime['name']=='pypdf' and runtime['version']=='6.14.2','pinned_runtime')
        for pin in runtime['files']:
            rel=Path(pin['relativePath']);need(not rel.is_absolute() and '..' not in rel.parts,'runtime_path')
            p=Path('/work/vendor')/rel;need(not p.is_symlink() and p.is_file() and p.stat().st_size==pin['bytes'] and sha(p.read_bytes())==pin['sha256'],'runtime_file_changed')
        # External timeout plus accepted signal deadline bounds page-tree and text parsing.
        spec=importlib.util.spec_from_file_location('pdf_deadline',Path('/repo')/c.WIRE);wire=importlib.util.module_from_spec(spec);spec.loader.exec_module(wire)
        with wire.deadline(30):pdf=extract(body,pages)
        result.update(state='SELECTED_PAGES_READ' if pdf['textReadable'] else 'SELECTED_PAGES_IMAGE_ONLY',documentReadable=pdf['textReadable'],pdfEvidence=pdf)
    except Exception as error:result.update(state='DOCUMENT_EXTRACTION_FAILED',documentError=type(error).__name__+':'+str(error))
    return result
def main():
    need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','offline_qualification_required')
    p=argparse.ArgumentParser();p.add_argument('--root',required=True);p.add_argument('--root-sha256',required=True);p.add_argument('--out',required=True);a=p.parse_args()
    rp=Path(a.root);need(rp.is_relative_to('/work') and not rp.is_symlink(),'root_work_path');raw=rp.read_bytes();need(sha(raw)==a.root_sha256,'external_root_digest')
    root=json.loads(raw);root['authorizationSha256']=a.root_sha256;blobs={}
    for key,v in root['files'].items():
        q=Path(v['path']);need(q.is_relative_to('/work') and not q.is_symlink() and q.stat().st_size<=8388608,'bounded_work_input');blobs[key]=q.read_bytes()
    result=qualify(root,blobs,root['selectedPages']);out=Path(a.out);need(out.is_relative_to('/work'),'output_path')
    with out.open('x') as f:json.dump(result,f,ensure_ascii=False,sort_keys=True)
    print(json.dumps({k:v for k,v in result.items() if k!='pdfEvidence'},ensure_ascii=False))
if __name__=='__main__':main()
