import sys,os,json,copy,hashlib,types
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,'/work/source')
from fact_source_node.ops import NodeContext,dispatch
from fact_source_node.policy import load_policy
from fact_source_node.authority import load_authority
from fact_source_node.store import Store
from fact_source_node.clock import ManualClock
from fact_source_node.protocol import normalize_request
from fact_source_node.adapters.base import SourceResult
from fact_source_node.qualify import build_bundle
from fact_source_node.adapters.imports import FileImportAdapter
from fact_source_node.adapters.http_document import UrllibTransport,HttpDocumentAdapter,HttpResponse
from fact_source_node.errors import Unavailable
from fact_source_node.router import acquire_with_retry
policy=load_policy('/work/config/policy.json');authority=load_authority('/work/config/authority.json')
requests=json.loads(Path('/work/config/requests.json').read_text());out=[]
def ctx(name):return NodeContext(policy,authority,Store('/work/checks/'+name),clock=ManualClock(),import_root='/work/import')
def record(name,unsafe,detail):out.append({'control':name,'unsafeBehaviorObserved':bool(unsafe),'detail':detail})
# Real cache first load, then a same-sized corrupt cached blob: original identity must not be reused.
c=ctx('cache');binding=copy.deepcopy(policy.document['nodeBindings']['providers']['sealed_document_import']['roles']['real_document_html'])
ad=FileImportAdapter(c);provider=next(p for p in policy.active_providers if p['id']=='sealed_document_import')
data,raw,media=ad._read(provider,'real_document_html',binding);target=Path(c.store.raw_path(raw['sha256']));bad=b'X'+data[1:];target.write_bytes(bad)
try:
 reused,record_,_=ad._read(provider,'real_document_html',binding)
 record('cache_same_length_tamper',hashlib.sha256(reused).hexdigest()!=record_['sha256'],{'actualHash':hashlib.sha256(reused).hexdigest(),'claimedHash':record_['sha256']})
except Exception as e:record('cache_same_length_tamper',False,type(e).__name__+':'+str(e))
# Provider table missing the requested entity column: no silent dropping of the filter.
c=ctx('entity');req=copy.deepcopy(requests['daily-fixture']);req['requiredFields']=['close','date','label'];req['tableContract']['entity']='MISSING.ENTITY'
table={'parser':'table.v1','schema':['close','date','label'],'rows':[{'close':{'value':'10'},'date':{'value':'2026-03-16'},'label':{'value':'SYNTHETIC_FIXTURE'}}]}
s=SourceResult('fixture','json_table','import','fixture',{'sha256':'a'*64,'complete':True},parsed={'table':table})
b=build_bundle(normalize_request(req),[s],c);record('missing_entity_key_ignored',b['requestSatisfied'],{'status':b['status'],'satisfied':b['requestSatisfied']})
# Required column missing in one row must not become a complete column set.
c=ctx('missing-cell');req=copy.deepcopy(requests['daily-fixture']);req['requiredFields']=['close','date','entity','label'];r1={'close':{'value':'10'},'date':{'value':'2026-03-16'},'entity':{'value':'SYN.A'},'label':{'value':'SYNTHETIC_FIXTURE'}};r2=copy.deepcopy(r1);r2['entity']['value']='SYN.B';r2['close']={'value':None,'reason':'cell_absent'}
table={'parser':'table.v1','schema':list(r1),'rows':[r1,r2]};s=SourceResult('fixture','json_table','import','fixture',{'sha256':'b'*64,'complete':True},parsed={'table':table});b=build_bundle(normalize_request(req),[s],c);record('missing_required_cell_signed_complete',b['requestSatisfied'],{'status':b['status'],'missing':b['missing']})
# A single unproved required field must keep the entire current_verified request unsatisfied.
c=ctx('mixed-use');req=copy.deepcopy(requests['document-promoted']);req['requiredFields'].append('extraUnproved');src=[]
for role in ['real_document_pdf','real_document_html']:
 tr=authority.trusted_role(role);obs=[{'field':f,'value':v,'pairedCode':'JR/T 0020-2024','method':'pdf_issue_and_effective_line' if f=='effectiveDate' else 'fixture_observation','locator':{'kind':'fixture'}} for f,v in authority.proofs[0]['fields'].items()];obs.append({'field':'extraUnproved','value':'SYNTHETIC_EXTRA','pairedCode':'JR/T 0020-2024','method':'fixture_observation','locator':{'kind':'fixture'}})
 src.append(SourceResult('fixture','file_import','captured_original',role,{'sha256':tr['sha256'],'complete':True},parsed={'observations':obs,'text':' '.join(authority.document_anchors[role]['contains'])},family=tr['verifiedFamily'],family_verified=True))
b=build_bundle(normalize_request(req),src,c,proof_ids=['CSRC_DOCUMENT_IDENTITY_V1']);record('mixed_use_lexicographic_min',b['requestSatisfied'] and b['fields']['extraUnproved']['grantedUse']=='engineering_scoped',{'status':b['status'],'satisfied':b['requestSatisfied'],'fieldUses':{k:v['grantedUse'] for k,v in b['fields'].items()}})
# The actual HTTP transport's standard opener cannot take a context kwarg.
class StrictOpener:
 def open(self,request,timeout=None):raise AssertionError('network would have been called here')
try:
 with patch('socket.create_connection',side_effect=AssertionError('socket_free_transport_boundary')):UrllibTransport(resolver=lambda host:['8.8.8.8']).fetch('https://www.csrc.gov.cn/csrc/c100103/test.shtml',next(p for p in policy.active_providers if p['id']=='csrc_document'),policy)
 record('urllib_wrong_signature',False,'unexpected return')
except Exception as e:record('urllib_wrong_signature','TypeError' in str(e),str(e))
# A returned nonempty 403 cannot be successful and the transport's 3 requests must not debit only one.
c=ctx('http-accounting');url='https://www.csrc.gov.cn/csrc/c100103/test.shtml';c.ticket={'approvedURLs':[url]};c.permissions={'http':True,'maxHttp':1};c.transport=types.SimpleNamespace(fetch=lambda *args:HttpResponse(403,{},b'<html><body>access forbidden</body></html>',url,[{'status':302},{'status':302}]))
try:
 sr=HttpDocumentAdapter(c).acquire(next(p for p in policy.active_providers if p['id']=='csrc_document'),'live',{'url':url})
 record('http_403_complete_and_redirect_underdebit',sr.raw_record['complete'] and c.store.budget()['httpConsumed']==1,{'status':sr.raw_record.get('statusCode'),'complete':sr.raw_record['complete'],'httpConsumed':c.store.budget()['httpConsumed'],'modeledRedirects':2})
except Exception as e:record('http_403_complete_and_redirect_underdebit',False,str(e))
# Half-open permits one probe, not another 2-attempt retry cycle.
c=ctx('half-open');c.store.set_breaker('p',{'state':'open','cooldownUntilEpoch':0,'halfOpenProbeUsed':False,'consecutiveFailures':2});calls=[]
def failing():calls.append(1);raise Unavailable('scripted_transient',{'status':503})
try:acquire_with_retry(c.store,c.clock,'p',failing,policy)
except Exception:pass
record('half_open_more_than_one_probe',len(calls)>1,{'calls':len(calls)})
# Exact cursor cannot cross authority/plan identity.
c=ctx('cursor');c.store.write_checkpoint({'requestId':'request','sourceHash':'raw','parserVersion':'v1','authorityHash':'OLD','planId':'OLD','generation':0,'settlement':{'settled':True}});found=c.store.find_checkpoint('request','raw','v1');record('cursor_authority_plan_not_checked',found is not None,{'authorityHash':found['authorityHash'] if found else None,'planId':found['planId'] if found else None})
# Host-side mechanical checker is executed INSIDE sandbox, never imported on host.
sys.path.insert(0,'/work/source/tools');import check_resume
job=Path('/work/checks/resume');state=job/'state';(state/'lease').mkdir(parents=True);(state/'checkpoints').mkdir();(state/'root.json').write_text(json.dumps({'stateRootId':'fixture-root'}));(state/'lease/holder.json').write_text(json.dumps({'pid':2147483647}));(state/'checkpoints/one.json').write_text(json.dumps({'generation':0,'settlement':{'settled':True}}));problems=check_resume.check(str(job));record('dead_numeric_pid_pending_lease_accepted_for_resume',not problems,{'problems':problems})
Path('/work/root-negative-results.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'controls':len(out),'unsafeObserved':sum(x['unsafeBehaviorObserved'] for x in out),'results':out},ensure_ascii=False))
