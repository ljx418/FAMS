"""Offline falsification of the new boundary and source projection. No socket opens.

The embedded launcher preflight is executed unchanged with only its external FS
locations injected. A separate fixture run proves the real namespace boundary.
"""
import builtins
import datetime
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import types

PREFIX='backend/scripts/research/equity-leader-grid-backtest/action-fields-v1/'
def module(name,relative):
    spec=importlib.util.spec_from_file_location(name,Path('/repo')/relative);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def require(v,s):
    if not v:raise AssertionError(s)
def dump(p,v):p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(v,sort_keys=True)+'\n')
checks=[]
def check(name,fn):fn();checks.append(name)
def rejects(fn,reason):
    try:fn()
    except (ValueError,FileExistsError,FileNotFoundError) as e:require(reason in str(e),(reason,str(e)));return
    raise AssertionError('accepted forbidden operation:'+reason)
def main():
    require(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','offline_only')
    n=module('new_action_normalizer',PREFIX+'normalize.py');c=module('new_action_capture',PREFIX+'capture.py');plan=n.load_inputs();q=n.old_qualifier(plan);wire=c.accepted_wire()
    raw=n.cached(plan,'evidence/samples/P001/response.raw');meta=json.loads(n.cached(plan,'evidence/samples/P001/capture.json'))
    def observed():
        result=n.normalize_html(raw,meta,q,True);require(result['sourcePageVerified'] and result['providerMayContinue'],'actual source verified');require(len(result['fieldObservations'])>0 and not result['economicReady'] and not result['completeActionDomainProven'],'field proof only')
    check('cached real page yields observations, never economic/domain readiness',observed)
    def wrong_title():
        text,encoding=q.decode(raw);text=text.replace('<title>','<title>OTHER ',1)
        import re
        text=re.sub(r'<title>.*?</title>','<title>另一股票(999999)</title>',text,flags=re.S)
        b=text.encode(encoding);m={**meta,'bytes':len(b),'sha256':n.sha(b)};r=n.normalize_html(b,m,q,True);require(r['state']=='PAGE_IDENTITY_UNVERIFIED' and not r['providerMayContinue'],'ad code insufficient')
    check('advertising/body code cannot replace requested issuer title',wrong_title)
    for status in (401,403,407,429):
        check('provider HTTP '+str(status)+' stops',lambda status=status:require(n.normalize_html(raw,{**meta,'httpStatus':status},q,True)['state']=='PROVIDER_STOP','status'))
    def challenge():
        b=b'<title>000002</title>captcha';m={**meta,'bytes':len(b),'sha256':n.sha(b)};r=n.normalize_html(b,m,q,True);require(r['state']=='PROVIDER_STOP' and not r['providerMayContinue'],'challenge')
    check('HTTP 200 challenge stops provider',challenge)
    check('raw tamper refuses',lambda:rejects(lambda:n.normalize_html(raw+b'x',meta,q,True),'capture_body_identity'))
    check('fixture never becomes verified real page',lambda:require(not n.normalize_html(raw,{**meta,'mode':'fixture'},q,True)['sourcePageVerified'],'fixture'))
    check('missing source chain cannot continue',lambda:require(not n.normalize_html(raw,meta,q,False)['providerMayContinue'],'chain'))
    for a,b,den in [('1.016613','10.1661',10),('1.045102','10.451',10)]:
        check('source precision interval preserves '+a,lambda a=a,b=b,den=den:require(n.compare_quotes(a,b,1,den)['state']=='QUANTIZATION_COMPATIBLE' and not n.compare_quotes(a,b,1,den)['exactObservedValuesEqual'] and not n.compare_quotes(a,b,1,den)['overwritesSource'],'interval'))
    check('incompatible source remains conflict',lambda:require(n.compare_quotes('1.01','12.01',1,10)['state']=='UNRESOLVED_SOURCE_CONFLICT','conflict'))
    check('blank source remains unknown',lambda:require(n.compare_quotes('','0')['state']=='UNKNOWN_NUMERIC','unknown'))
    check('undeclared denominator refused',lambda:rejects(lambda:n.quantization_interval('1',100),'explicit_unit'))
    def pdf():
        for batch in ('O001','O002'):
            r=n.extract_pdf(plan,batch);require(r['textReadable'] and len(r['pages'])>0,'readable original PDF');require(not r['economicReady'],'no admission')
            for field in r['fieldCandidates']:
                page=r['pages'][field['page']-1];require(page['text'][field['characterStart']:field['characterEnd']]==field['originalQuote'] and field['sourceRawSha256']==r['sourceRawSha256'],'original evidence spans')
    check('both original PDFs readable with byte-bound page character spans',pdf)
    def pdf_corrupt_dependency():
        p=Path('/work/vendor')/plan['pdfDependency']['files'][0]['relativePath'];b=p.read_bytes()
        try:p.write_bytes(b+b'x');rejects(lambda:n.extract_pdf(plan,'O001'),'pdf_dependency_changed')
        finally:p.write_bytes(b)
    check('PDF dependency tamper refuses before parse',pdf_corrupt_dependency)
    def page_labels():
        text='股权 登记日：2022年8月24日 每10股派发现金红利9.761257元 发行价格14.43元/股'
        fields=n.page_field_candidates({'text':text,'page':1},'a'*64);require({x['field'] for x in fields}>={'recordDate','cashGrossPer10SharesCny','subscriptionPricePerShareCny'},'labels');require(all(text[x['characterStart']:x['characterEnd']]==x['originalQuote'] for x in fields),'offset projection')
        require(not n.page_field_candidates({'text':'发行费用0.05元/股','page':1},'b'*64),'issuer fee not price')
    check('whitespace label mapping excludes issuer expense as price',page_labels)
    request=plan['requests'][0]
    check('frozen request count is exact97',lambda:require(len(plan['requests'])==97 and len({x['symbol'] for x in plan['requests']})==97,'exact97'))
    check('approved URL accepted',lambda:wire.validate_request(request,'sina'))
    for url in ('http://vip.stock.finance.sina.com.cn/x','https://127.0.0.1/x',request['url']+'?x=1',request['url'].replace('.phtml','%2ephtml')):
        check('unapproved URL refused '+url,lambda url=url:rejects(lambda:wire.validate_request({**request,'url':url},'sina'),'_'))
    check('non GET refused',lambda:rejects(lambda:wire.validate_request({**request,'method':'POST'},'sina'),'fixed_get_only'))
    for address in ('127.0.0.1','169.254.169.254','10.0.0.1','::1'):
        check('private DNS address refused '+address,lambda address=address:rejects(lambda:wire.public_address(address),'non_public_address'))
    def mixed_dns():
        import socket
        def no_socket(*a,**k):raise AssertionError('TCP before full DNS validation')
        transport=wire.FixedTLS(resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443)),(socket.AF_INET,socket.SOCK_STREAM,6,'',('10.0.0.1',443))],make_socket=no_socket)
        rejects(lambda:transport.stream(request,'sina'),'non_public_address');require(transport.audit[0]['tcp']==0,'zero TCP')
    check('mixed DNS rejected before any TCP',mixed_dns)
    def captured_chain(negative=None):
        folder=Path('/work/chain-'+str(negative));folder.mkdir();text,encoding=q.decode(raw);body=text.replace('000002',request['symbol']).encode(encoding)
        metadata={**meta,'request':request,'bytes':len(body),'sha256':n.sha(body),'mode':'live'}
        consumed={'request':request,'jobId':'synthetic-chain-only','nativeIdentity':{'device':'1','inode':'9007199254740993'}}
        sources={rel:n.sha((Path('/repo')/rel).read_bytes()) for rel in c.SOURCES}
        if negative=='capture_source':sources[PREFIX+'capture.py']='0'*64
        if negative=='launcher_source':sources[c.SOURCES[0]]='0'*64
        if negative=='source_set':sources.pop(c.SOURCES[-1])
        acceptance={'accepted':True,'sourceHashes':sources};dump(Path('/work/root-engineering-acceptance.json'),acceptance);acceptance_sha=n.sha(Path('/work/root-engineering-acceptance.json').read_bytes())
        receipt={'scopeId':c.SCOPE,'batchId':'D0001','request':request,'provider':'sina','mode':'live','sourceHashes':sources,'nativeIdentity':consumed['nativeIdentity'],'gate':{'authorized':True,'jobId':consumed['jobId'],'request':request,'contractSha256':c.CONTRACT_SHA,'inputSha256':c.INPUT_SHA,'engineeringAcceptanceSha256':acceptance_sha}}
        receipt['gate']['sourceHashes']=receipt['sourceHashes']
        if negative=='contract':receipt['gate']['contractSha256']='0'*64
        for name,value in [('capture',metadata),('consumed',consumed),('receipt',receipt)]:dump(folder/(name+'.json'),value)
        (folder/'body.raw').write_bytes(body)
        envelope={'scopeId':c.SCOPE,'request':request,'mode':'live','nativeIdentity':consumed['nativeIdentity'],'sourceHashes':receipt['sourceHashes'],'bytes':len(body),'sha256':n.sha(body),'receiptSha256':n.sha((folder/'receipt.json').read_bytes()),'legacyCaptureSha256':n.sha((folder/'capture.json').read_bytes()),'consumptionSha256':n.sha((folder/'consumed.json').read_bytes())}
        if negative=='native':envelope['nativeIdentity']={**consumed['nativeIdentity'],'inode':'9007199254740992'}
        if negative=='chain':envelope['receiptSha256']='0'*64
        dump(folder/'envelope.json',envelope)
        desc={key:{'path':str(folder/filename),'sha256':n.sha((folder/filename).read_bytes())} for key,filename in [('body','body.raw'),*[ (x,x+'.json') for x in ('capture','envelope','receipt','consumed')]]}
        authority={'scopeId':c.SCOPE,'captureEvidenceClass':'OFFLINE_FIXTURE','sourceHashes':sources,'engineeringAcceptanceSha256':acceptance_sha,'receiptSha256':n.sha((folder/'receipt.json').read_bytes()),'consumptionSha256':n.sha((folder/'consumed.json').read_bytes()),'request':request,'nativeIdentity':consumed['nativeIdentity'],'jobId':consumed['jobId']};dump(Path('/work/root-authorization.json'),authority);anchor=n.sha(Path('/work/root-authorization.json').read_bytes())
        if negative=='self_signed':return n.normalize_capture(plan,desc)
        if negative=='acceptance':dump(Path('/work/root-engineering-acceptance.json'),{'accepted':False,'sourceHashes':sources})
        if negative=='root_anchor':dump(Path('/work/root-authorization.json'),{**authority,'captureEvidenceClass':'LIVE_ROOT_CAPTURE'})
        if negative=='consumption':
            dump(folder/'consumed.json',{**consumed,'jobId':'forged'});desc['consumed']['sha256']=n.sha((folder/'consumed.json').read_bytes())
        if negative=='body':(folder/'body.raw').write_bytes(body+b'x')
        result=n.normalize_capture(plan,desc,anchor);require(result['sourceChainVerified'] and result['sourceMode']=='fixture' and not result['providerMayContinue'] and not result['sourcePageVerified'],'fixture cannot authorize live continuation');require(not result['economicReady'] and all(f['classification']=='UNKNOWN' for f in result['fieldObservations']),'no source/economic promotion')
    check('independently bound fixture chain remains fixture and cannot open next live request',lambda:captured_chain())
    for negative,reason in [('self_signed','root_authorization_required'),('capture_source','root_capture_source_changed'),('launcher_source','root_capture_source_changed'),('source_set','root_capture_source_exact_set'),('acceptance','root_engineering_acceptance_changed'),('consumption','root_authoritative_capture_binding'),('root_anchor','root_authorization_changed'),('body','run_input_changed:body'),('contract','captured_frozen_binding'),('native','captured_native_identity'),('chain','captured_chain_identity')]:
        check('captured chain refuses '+negative,lambda negative=negative,reason=reason:rejects(lambda:captured_chain(negative),reason))
    # Actual preflight source, unchanged; inject filesystem location only.
    script=Path('/repo/scripts/research-leader-action-fields-sandbox.sh').read_text();preflight=script.split("<<'FREEZE'\n",1)[1].split('\nFREEZE',1)[0]
    source_hashes={rel:n.sha((Path('/repo')/rel).read_bytes()) for rel in c.SOURCES};old_import=builtins.__import__;counter=0
    resource_path=plan['campaignPrior']['resourceReceipt']['path'];resource_copy=Path('/work/prior-resource.json')
    require(n.sha(resource_copy.read_bytes())==plan['campaignPrior']['resourceReceipt']['sha256'],'staged resource receipt')
    def case(kind):
        nonlocal counter;counter+=1;base=Path('/work/preflight')/str(counter);home=base/'home';root=home/'.local/share/fams-research/documents/leader-action-fields-rights-20261116';job=base/'leader-action-fields-live-test';job.mkdir(parents=True);root.mkdir(parents=True)
        folder=root/'requests/D0001';folder.mkdir(parents=True);p={'request':request,'provider':'sina','maxBodyBytes':2097152};dump(folder/'plan.json',p);dump(root/'engineering-acceptance.json',{'accepted':True,'sourceHashes':source_hashes});dump(root/'start.json',{'startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()})
        st=job.stat();gate={'scopeId':c.SCOPE,'authorized':True,'batchId':'D0001','sourceHashes':source_hashes,'contractSha256':c.CONTRACT_SHA,'inputSha256':c.INPUT_SHA,'planSha256':n.sha((folder/'plan.json').read_bytes()),'engineeringAcceptanceSha256':n.sha((root/'engineering-acceptance.json').read_bytes()),'jobId':job.name,'nativeIdentity':{'device':str(st.st_dev),'inode':str(st.st_ino)},'expiresAtEpoch':9999999999,'request':request}
        if kind=='identity':gate['nativeIdentity']['inode']='1'
        if kind=='source':gate['sourceHashes']={**source_hashes,c.SOURCES[0]:'0'*64}
        if kind=='expired':gate['expiresAtEpoch']=0
        if kind=='request':gate['request']={**request,'symbol':'999999'}
        dump(folder/'gate.json',gate)
        if kind in ('duplicate','unsettled','challenge','actual','budget'):
            count=17 if kind=='actual' else 1
            for i in range(count):
                req={**request,'id':'PREVIOUS-'+str(i),'url':'https://old/'+str(i)}
                if kind=='duplicate':req=request
                entry={'request':req,'fileName':f'{i+1:04d}.json','provider':'sina','maxBodyBytes':2097152};dump(root/'consumed'/entry['fileName'],entry)
                if kind=='unsettled':continue
                size=33554431 if kind=='budget' else 100
                if kind=='budget':entry['maxBodyBytes']=33554431;dump(root/'consumed'/entry['fileName'],entry)
                qualification={'request':req,'sourceMode':'live','sourceChainVerified':True,'sourceRawSha256':'a'*64,'rawBytes':size,'providerMayContinue':kind!='challenge'};qp=root/f'q{i}.json';dump(qp,qualification)
                settlement={'consumptionSha256':n.sha((root/'consumed'/entry['fileName']).read_bytes()),'qualificationPath':str(qp),'qualificationSha256':n.sha(qp.read_bytes()),'rawBytes':size,'rawSha256':'a'*64};dump(root/'settled'/entry['fileName'],settlement)
                dump(folder/'previous-review.json',{'settlementSha256':n.sha((root/'settled'/entry['fileName']).read_bytes()),'approvedNextRequest':request})
        def path_factory(*args):return resource_copy if len(args)==1 and str(args[0])==resource_path else Path(*args)
        path_factory.home=lambda:home
        def import_hook(name,*a,**k):return types.SimpleNamespace(Path=path_factory) if name=='pathlib' else old_import(name,*a,**k)
        argv=sys.argv
        try:
            sys.argv=['-', '/repo',str(job),'live','D0001'];scope={'__builtins__':{**vars(builtins),'__import__':import_hook}};exec(compile(preflight,'actual-launcher-preflight','exec'),scope)
        finally:sys.argv=argv
        records=list((root/'consumed').glob('*.json'));require(len(records)==(18 if kind=='actual' else 1),'exclusive consumed once');require((job/'receipt.json').is_file(),'receipt after consume')
    check('real launcher preflight accepts bound job and consumes exactly once',lambda:case('good'))
    for kind,reason in [('identity','job_identity'),('source','source_input_gate_binding'),('expired','gate_expired'),('request','request_gate'),('duplicate','request_already_consumed'),('unsettled','unsettled_request_blocks_reentry'),('challenge','provider_stopped_or_unverified'),('budget','raw_actual_plus_next_reservation_budget')]:
        check('launcher rejects '+kind,lambda kind=kind,reason=reason:rejects(lambda:case(kind),reason))
    check('17 settled tiny bodies do NOT retain seventeen maximum reservations',lambda:case('actual'))
    subprocess.run(['bash','-n','/repo/scripts/research-leader-action-fields-sandbox.sh'],check=True)
    for relative in [PREFIX+n+'.py' for n in ('capture','normalize','tests')]:compile((Path('/repo')/relative).read_bytes(),relative,'exec')
    result={'state':'PASSED','checks':checks,'checksPassed':len(checks),'newNetwork':0,'newEconomicRuns':0,'fullNamespaceFixtureRequiredSeparately':True};Path('/work/action-controls.json').write_text(json.dumps(result,ensure_ascii=False,sort_keys=True)+'\n');print(json.dumps(result,ensure_ascii=False),flush=True)
if __name__=='__main__':main()
