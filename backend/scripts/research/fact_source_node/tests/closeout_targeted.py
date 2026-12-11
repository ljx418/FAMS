#!/usr/bin/env python3
"""Focused controls for the already recorded defects; only canonical /work."""
from pathlib import Path
import copy,json,os,shutil,subprocess,sys
S=Path('/work/source');O=Path('/work/out');O.mkdir(exist_ok=True)
sys.path[:0]=[str(S),str(S/'tests')]
import acceptance as a
import r1_controls as r
from fact_source_node.ops import dispatch,exit_code_for
from fact_source_node.protocol import normalize_request
from fact_source_node.adapters.base import SourceResult
from fact_source_node.qualify import build_bundle
from fact_source_node.store import Store
from fact_source_node.canonical import sha256_hex
results=[]
def check(name,fn):
 try:
  okay,detail=fn();results.append({'control':name,'passed':bool(okay),'detail':detail})
 except Exception as e:results.append({'control':name,'passed':False,'detail':type(e).__name__+':'+str(e)})
# These are existing assertions, now run before any final matrix.
for f in (a.row_e,a.row_f,a.row_h):f()
results.extend(a.RESULTS)
r.m2_controls();results.extend(r.RESULTS)
def wrong_document():
 c=a.make_context(state_path='/work/checks/target-wrong-doc');request=normalize_request(a.requests()['document-initial'])
 source=SourceResult('fixture','file_import','captured_original','foreign',{'sha256':'f'*64,'complete':True},parsed={'observations':[{'field':'standardCode','value':'JR/T 9999-2024'},{'field':'effectiveDate','value':'2024-11-20','method':'html_announcement_signature_date'}]},basis=request['scope'])
 b=build_bundle(request,[source],c)
 return (b['requestSatisfied'] is False and b['fields']['effectiveDate']['value'] is None,{'status':b['status'],'date':b['fields']['effectiveDate']['value']})
check('foreign document cannot donate an unlinked signature date',wrong_document)
def actual_resume():
 state='/work/checks/target-real-resume';req=Path('/work/target-resume-request.json');req.write_text(json.dumps({'request':a.requests()['document-initial']}))
 cmd=['/usr/bin/python3','-I','-B',str(S/'ENTRY.py'),'resolve','--input',str(req),'--policy','/work/config/policy.json','--authority','/work/config/authority.json','--state',state,'--output','/work/target-resume.json']
 first=subprocess.run(cmd,env=dict(os.environ,FSNS_PDF_PAGE_LIMIT='1'),capture_output=True,timeout=35)
 st=Store(state);c0=st.latest_checkpoint();second=subprocess.run(cmd,env={k:v for k,v in os.environ.items() if k!='FSNS_PDF_PAGE_LIMIT'},capture_output=True,timeout=35);c1=st.latest_checkpoint()
 return (first.returncode==0 and second.returncode==0 and c0['generation']==0 and len(c0['completedPages'])==1 and c1['generation']==1 and len(c1['completedPages'])==48 and c1['previousCheckpointHash']==c0['checkpointHash'],{'exits':[first.returncode,second.returncode],'firstPages':len(c0['completedPages']),'secondPages':len(c1['completedPages']),'generations':[c0['generation'],c1['generation']]})
check('real pinned PDF resumes in a new process with the same verified cursor',actual_resume)
def layout():
 dest=Path('/work/promoted-layout/backend/scripts/research/fact_source_node');dest.mkdir(parents=True)
 shutil.copyfile(S/'ENTRY.py',dest/'ENTRY.py');shutil.copytree(S/'fact_source_node',dest/'fact_source_node',ignore=shutil.ignore_patterns('__pycache__'))
 req=Path('/work/layout-request.json');req.write_text(json.dumps({'request':a.requests()['document-initial']}))
 p=subprocess.run(['/usr/bin/python3','-I','-B',str(dest/'ENTRY.py'),'resolve','--input',str(req),'--policy','/work/config/policy.json','--authority','/work/config/authority.json','--state','/work/layout-state','--output','/work/layout-result.json'],capture_output=True,timeout=35)
 j=json.loads(Path('/work/layout-result.json').read_text());return p.returncode==0 and j['result']['requestSatisfied'],{'exit':p.returncode,'entry':str(dest/'ENTRY.py'),'status':j.get('outcome')}
check('actual target-layout entry resolves the pinned original without application imports',layout)
report={'schema':'fams.fact-source-node.acceptance.v1','scope':'TARGETED_A_NOT_FULL_A_TO_L','controls':len(results),'passed':sum(x['passed'] for x in results),'failed':sum(not x['passed'] for x in results),'results':results}
(O/'acceptance.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');(O/'targeted-controls.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'controls':report['controls'],'passed':report['passed'],'failed':report['failed']}));raise SystemExit(bool(report['failed']))
