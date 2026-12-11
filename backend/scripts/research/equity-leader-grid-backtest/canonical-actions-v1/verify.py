"""Small offline falsifiers for canonical grouping and issuer-field labels."""
from pathlib import Path
import copy
import importlib.util
import json
import os

def load(name):
    p=Path(__file__).with_name(name+'.py');s=importlib.util.spec_from_file_location('canonical_'+name,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def main():
    assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1';n=load('normalize');pdf=load('pdf_fields');plan=n.load_plan();quotes=n.quote_module(plan);checks=[]
    def check(name,value):
        if not value:raise AssertionError(name)
        checks.append(name)
    def obs(id='o1',source='BAOSTOCK_RETAINED_QUERY',cash='1.000000',divisor=1):
        return {'observationId':id,'source':source,'type':'DIVIDEND','symbol':'000002','recordDate':'2022-08-24','exDate':'2022-08-25','announcementDate':'2022-08-18','sourceOriginal':{'rawCash':cash,'role':'synthetic explicit single-event quote'},'fields':{'cashPerShare':{'raw':cash,'denominator':divisor},'bonusRatio':{'raw':'0','denominator':1},'reserveRatio':{'raw':'0','denominator':1},'payDate':{'value':'2022-08-25'},'listingDate':{'value':None}}}
    rows=[obs(),obs('o2'),obs('sina','SINA_IMPLEMENTED_TABLE','10.00000',10)];groups,mapping,duplicates=n.group_observations(rows,quotes)
    check('identical provider payloads retain both source ids and one group',len(groups)==1 and len(mapping)==3 and duplicates[0]['classification']=='IDENTICAL_PROVIDER_PAYLOAD_ALIASES')
    check('candidate group never authorizes double or single booking',not groups[0]['bookingAllowed'])
    check('pure cash listing date is not a required blocker',groups[0]['canonicalFactsReady'] and 'listingDate' not in groups[0]['missingRequiredFields'])
    changed=obs('o2');changed['sourceOriginal']['role']='different instalment';g,_,d=n.group_observations([obs(),changed,rows[-1]],quotes);check('same date distinct source payload is not called proven duplicate',d[0]['classification']=='SAME_KEY_PROVIDER_VARIANTS_RETAINED' and len(d[0]['differingProviderFields'])==1)
    changed=obs('o2',cash='1.4');g,_,_=n.group_observations([changed,obs('s','SINA_IMPLEMENTED_TABLE','4',10)],quotes);check('same date cash1.4 vs0.4 stays conflict and cannot book',g[0]['state']=='SOURCE_CONFLICT' and g[0]['fields']['cashPerShare']['value'] is None and not g[0]['canonicalFactsReady'])
    a=obs('s1','SINA_IMPLEMENTED_TABLE');b=copy.deepcopy(a);b['observationId']='s2';b['announcementDate']='2022-08-19';g,_,_=n.group_observations([a,b],quotes);check('same dates multiple implementation announcements not silently merged',g[0]['state']=='UNRESOLVED_MULTIPLE_IMPLEMENTATION_ROWS' and not g[0]['canonicalFactsReady'])
    a=obs('a','SINA_IMPLEMENTED_TABLE');b=copy.deepcopy(a);b['observationId']='r';b['type']='RIGHTS';g,_,_=n.group_observations([a,b],quotes);check('rights and dividend remain distinct types',len(g)==2 and {x['type'] for x in g}=={'DIVIDEND','RIGHTS'})
    a=obs('a','SINA_IMPLEMENTED_TABLE');a['fields']['payDate']['value']=None;g,_,_=n.group_observations([a],quotes);check('positive cash requires payment fact; ex-date is not substituted','payDate' in g[0]['missingRequiredFields'] and g[0]['fields']['payDate']['value'] is None)
    a=obs('a','SINA_IMPLEMENTED_TABLE',cash='0');a['fields']['payDate']['value']=None;g,_,_=n.group_observations([a],quotes);check('explicit zero cash does not invent a required cash payment','payDate' not in g[0]['requiredFields'])
    a['fields']['reserveRatio']={'raw':'4','denominator':10};g,_,_=n.group_observations([a],quotes);check('positive share issuance requires listing fact','listingDate' in g[0]['missingRequiredFields'])
    a=obs('a','SINA_IMPLEMENTED_TABLE');a['fields']['reserveRatio']={'raw':'','denominator':1};g,_,_=n.group_observations([a],quotes);check('blank reserve remains unknown not zero',g[0]['fields']['reserveRatio']['value'] is None and 'reserveRatio' in g[0]['missingRequiredFields'])
    a=obs('a','SINA_IMPLEMENTED_TABLE');a['fields']['cashPerShare']={'raw':'10','denominator':None};g,_,_=n.group_observations([a],quotes);check('missing per-column unit cannot create cash fact',g[0]['fields']['cashPerShare']['state']=='UNKNOWN')
    try:n.group_observations([obs(),obs()],quotes)
    except ValueError as e:check('duplicate source identity refused','duplicate_observation_id' in str(e))
    else:raise AssertionError('duplicate observation accepted')
    a=obs('a','SINA_IMPLEMENTED_TABLE');b=obs('b','SINA_IMPLEMENTED_TABLE');b['symbol']='600030';g,_,_=n.group_observations([a,b],quotes);check('two symbols never collapse into one event',len(g)==2)
    a=obs('new','SINA_IMPLEMENTED_TABLE');g,_,_=n.group_observations([a],quotes);check('positive new key retained even without old provider row',g[0]['positiveNewKey'] and len(g[0]['observationIds'])==1)
    text='股权 登记日：2022年8月24日。除息日：2022年8月25日。现金红利发放日：2022年8月26日。发行费用0.05元/股。';candidates=pdf.candidates({'page':1,'text':text},'a'*64)
    role={x['role']:x['value'] for x in candidates};check('issuer payment and ex dates have distinct roles',role['PAY_DATE_CANDIDATE']=='2022-08-26' and role['EX_DATE']=='2022-08-25')
    check('issuer expense does not become subscription price',not any(x['role']=='SUBSCRIPTION_PRICE_PER_SHARE_CNY_CANDIDATE' for x in candidates))
    check('whitespace mapping preserves exact original quote',all(text[x['characterStart']:x['characterEnd']]==x['originalQuote'] for x in candidates))
    check('label candidate never auto-promotes fact',all(not x['automaticFactPromotion'] for x in candidates))
    bad=Path('/work/wrong-archive.zip');bad.write_bytes(b'not accepted preimage')
    try:n.normalize_archive(plan,bad)
    except ValueError as e:check('wrong accepted preimage rejected before parsing','accepted_archive_identity' in str(e))
    else:raise AssertionError('tampered archive accepted')
    try:pdf.qualify_capture(plan,{},None)
    except ValueError as e:check('a self contained issuer descriptor has no Root trust authority','root_authorization_required' in str(e))
    else:raise AssertionError('unanchored issuer descriptor accepted')
    wire_path=Path('/repo/backend/scripts/research/equity-leader-grid-backtest/ten-year-data/capture.py');spec=importlib.util.spec_from_file_location('accepted_issuer_transport',wire_path);wire=importlib.util.module_from_spec(spec);spec.loader.exec_module(wire)
    good={'id':'ISSUER-SF-TEST','symbol':'002352','method':'GET','attempt':1,'url':'https://static.cninfo.com.cn/finalpage/2024-10-31/1221573964.PDF'}
    check('official exact GET is accepted before any DNS',wire.validate_request(good,'official').hostname=='static.cninfo.com.cn')
    for label,patch in [('foreign host',{'url':'https://example.com/file.PDF'}),('redirect target credentials',{'url':'https://x@static.cninfo.com.cn/file.PDF'}),('encoded path',{'url':'https://static.cninfo.com.cn/%2e/file.PDF'}),('mutation method',{'method':'POST'}),('unbudgeted third attempt',{'attempt':3})]:
        try:wire.validate_request({**good,**patch},'official')
        except ValueError:check(label+' is refused without a socket',True)
        else:raise AssertionError(label+' accepted')
    for address in ('127.0.0.1','10.0.0.1','::1','::ffff:127.0.0.1'):
        try:wire.public_address(address)
        except ValueError:check('private or mapped DNS '+address+' is refused',True)
        else:raise AssertionError('private address accepted')
    # Execute only the launcher's protocol-review predicate, inside this offline
    # namespace. No host preflight or capture entry point is run by the test.
    import ast,re
    launcher=Path('/repo/scripts/research-leader-issuer-evidence-sandbox.sh').read_text();embedded=launcher.split("<<'FREEZE'\n",1)[1].split('\nFREEZE',1)[0];tree=ast.parse(embedded);fn=next(node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='reviewed_scanned_pdf')
    def opaque_read(p):return p.read_bytes()
    context={'Path':Path,'re':re,'json':json,'need':n.require,'sha':n.sha,'raw':opaque_read};exec(compile(ast.Module(body=[fn],type_ignores=[]),'fixed-scanned-review-predicate','exec'),context)
    review_dir=Path('/work/scanned-review-controls');review_dir.mkdir(exist_ok=True);image=Path('/work/leader-canonical-scanned-fixture.bin');image.write_bytes(b'explicit offline image fixture')
    q={'state':'PDF_TEXT_UNUSABLE','pdfEvidence':{'pages':[{'page':1}]} };qb=n.encoded(q);settlement={'rawSha256':'c'*64};review={'state':'SCANNED_OFFICIAL_DOCUMENT_VISUALLY_READ_DIAGNOSTIC_ONLY','sourceRawSha256':'c'*64,'qualificationSha256':n.sha(qb),'economicReady':False,'images':[{'path':str(image),'sha256':n.sha(image.read_bytes())}]};review_path=review_dir/'issuer-I0002-scanned-observation.json';review_path.write_bytes(n.encoded(review));previous={'documentReviewFile':review_path.name,'documentReviewSha256':n.sha(review_path.read_bytes())}
    predicate=context['reviewed_scanned_pdf'];args=[q,settlement,qb,previous,{'url':'https://static.cninfo.com.cn/next.pdf'},{'url':'https://static.cninfo.com.cn/old.pdf'},review_dir,Path('/work')]
    check('a valid image-only PDF needs a separately bound Root visual review',predicate(*args) is True)
    for state in ('NON_PDF_OR_CHALLENGE_PROVIDER_STOPPED','TRANSPORT_OR_HTTP_FAILURE','PDF_EXTRACTION_FAILED'):
        bad=list(args);bad[0]={**q,'state':state};check(state+' cannot use a scanned-PDF continuation',predicate(*bad) is False)
    bad=list(args);bad[4]=bad[5];check('a reviewed unreadable file cannot be retried through the continuation',predicate(*bad) is False)
    bad=list(args);bad[3]={**previous,'documentReviewSha256':'0'*64}
    try:predicate(*bad)
    except ValueError as e:check('changed Root visual review is refused','scanned_review_changed' in str(e))
    else:raise AssertionError('changed scanned review accepted')
    image.write_bytes(b'changed fixture image')
    try:predicate(*args)
    except ValueError as e:check('changed image cannot carry the previous review authority','scanned_review_image_changed' in str(e))
    else:raise AssertionError('changed image accepted')
    for name in ('normalize','pdf_fields','verify','capture'):compile(Path(__file__).with_name(name+'.py').read_bytes(),name,'exec')
    result={'state':'CANONICAL_AND_ISSUER_LABEL_CONTROLS_PASSED','checks':checks,'passed':len(checks),'newNetwork':0,'newEconomicRuns':0};Path('/work/canonical-controls.json').write_bytes(n.encoded(result));print(json.dumps(result,ensure_ascii=False),flush=True)
if __name__=='__main__':main()
