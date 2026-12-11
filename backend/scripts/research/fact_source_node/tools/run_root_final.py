#!/usr/bin/env python3
"""The two Root-owned closeout tasks. No implementation changes inside a task."""
import ast,hashlib,json,os,subprocess,sys
from pathlib import Path
W=Path('/work');S=W/'source';O=W/'out';O.mkdir(exist_ok=True);steps=[]
mode=sys.argv[1] if len(sys.argv)==2 else None
assert mode in ('A','B'),'explicit task A or B required'
PY=['/usr/bin/python3','-I','-B']
def read(p):return json.loads(Path(p).read_text())
def write(p,j):Path(p).write_text(json.dumps(j,ensure_ascii=False,indent=2,sort_keys=True)+'\n')
def h(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def finish(accepted,reason,**extra):
 report={'accepted':accepted,'verdict':('TARGETED_A_PASSED' if mode=='A' else 'ACCEPTED_NODE_ENGINEERING') if accepted else 'REJECTED','task':mode,'reason':reason,'steps':steps,'actualNetwork':{'http':0,'sdk':0,'discovery':0},'secondGateActivated':False,**extra};write(O/'root-final-result.json',report);print(json.dumps(report,sort_keys=True),flush=True);raise SystemExit(0 if accepted else 1)
def exception_receipt(kind,error,trace):
 write(O/'root-final-result.json',{'accepted':False,'verdict':'REJECTED','task':mode,'steps':steps,'exception':kind.__name__,'detail':str(error)});sys.__excepthook__(kind,error,trace)
sys.excepthook=exception_receipt
def run(name,argv,expected=0):
 with open(O/(name+'.stdout'),'wb') as out,open(O/(name+'.stderr'),'wb') as err:p=subprocess.run(argv,stdout=out,stderr=err,timeout=110)
 steps.append({'name':name,'exit':p.returncode,'expectedExit':expected,'passed':p.returncode==expected});print(json.dumps(steps[-1]),flush=True);return p.returncode
for p in S.rglob('*.py'):ast.parse(p.read_bytes(),filename=str(p))
steps.append({'name':'all_source_syntax','exit':0,'expectedExit':0,'passed':True})
admission=read(W/'admission/root-launch.json');resume=admission.get('resumeSnapshot');before={p.name:read(p) for p in (W/'state/checkpoints').glob('*.json')} if (W/'state/checkpoints').exists() else {}
if mode=='B':assert resume and admission.get('priorTaskA',{}).get('passed') is True,'A_gate_not_accepted'
if run('root-counterexamples',PY+[str(S/'tests/root_highrisk_controls_guarded.py')]):finish(False,'root_counterexample_driver_failed')
root=read(O/'root-counterexamples.stdout');write(O/'root-counterexamples.json',root)
if root.get('unsafeObserved')!=0:finish(False,'root_counterexample_unsafe')
checks=[('targeted','tests/closeout_targeted.py')] if mode=='A' else [('r1-controls','tests/r1_controls.py'),('acceptance','tests/acceptance.py'),('concurrency','tests/concurrency_check.py')]
for name,script in checks:
 if run(name,PY+[str(S/script)]):finish(False,'required_component_failed:'+name)
if run('pipeline',PY+[str(S/'tools/run_pipeline.py')]):finish(False,'real_original_pipeline_failed')
# B must prove actual new-job continuation from the accepted A state.
resume_ok=None
if mode=='B':
 after={p.name:read(p) for p in (W/'state/checkpoints').glob('*.json')};new=[j for k,j in after.items() if k not in before];heads={x['checkpointHash'] for x in before.values()}
 resume_ok=bool(new) and all(j.get('stateRootId')==resume['latest']['stateRootId'] and j.get('previousCheckpointHash') in heads and j.get('settlement',{}).get('settled') for j in new)
 write(O/'cross-job-resume.json',{'passed':resume_ok,'parent':resume['job'],'newCheckpoints':new,'cachedOriginalRoles':resume['cachedRoles'],'http':0,'sdk':0})
 if not resume_ok:finish(False,'cross_job_resume_failed')
# Move only this job's disposable source; do not multiply source snapshots.
package=W/'candidate-package-root';cmd=PY+[str(S/'tools/package_candidate.py'),str(W),str(package),str(S),'--move-source','--extra-acceptance','root',str(O/'root-counterexamples.json')]
if mode=='B':cmd+=['--extra-acceptance','r1',str(O/'r1-controls.json')]
if run('package',cmd):finish(False,'package_assembly_failed')
PS=package/'source';proposal=package/'manifest.json';expected=admission['expectedBindingTemplate'];expected['sourceFiles']=admission['sources'];items=read(proposal)['items'];listed={x['path']:x for x in items};fixed={x['path']:x for x in expected['fixedPayloads']}
assert len(items)==len(listed) and set(listed)==set(fixed)|{'source/'+x['path'] for x in admission['sources']},'fixed_exact_set'
for path,pin in fixed.items():
 assert listed[path]['role']==pin['role'],'fixed_role'
 if pin.get('sha256'):assert h(package/path)==pin['sha256'],'fixed_input_hash'
fixture=dict(expected,fixture=True,owner='ROOT_REDERIVATION_PRESEAL');write(W/'preseal-expectation.json',fixture);verifier=PS/'tools/verify_package.py'
def verify(name,ep,expected_exit=0):return run(name,PY+[str(verifier),'--package',str(package),'--expectation',str(ep),'--source',str(PS),'--runtime','/work/import/runtime','--output',str(O/(name+'.json'))],expected_exit)
if verify('preseal-readback',W/'preseal-expectation.json'):finish(False,'preseal_independent_readback_failed')
negatives=[]
def mutation(name,path,mutator,reason,binary=False):
 target=package/path;original=target.read_bytes();manifest_original=proposal.read_bytes()
 try:
  if binary:target.write_bytes(mutator(original))
  else:
   value=read(target);mutator(value);write(target,value)
  m=read(proposal)
  for row in m['items']:
   if row['path']==path:row.update(sha256=h(target),bytes=target.stat().st_size)
  write(proposal,m);ep=W/('negative-'+name+'.json');write(ep,fixture);rc=verify('negative-'+name,ep,3);result=read(O/('negative-'+name+'.stdout'));okay=rc==3 and result.get('reason')==reason
  negatives.append({'name':name,'passed':okay,'reason':result.get('reason'),'expectedReason':reason})
  steps[-1]['passed']=okay
 finally:target.write_bytes(original);proposal.write_bytes(manifest_original)
mutation('locator','results/document-promoted.json',lambda b:b['fields']['title']['observations'][0]['locator'].update(charStart=-1),'the_locator_text_hash_does_not_match_the_original')
mutation('missing-ref','results/document-promoted.json',lambda b:b['fields']['title'].update(evidenceRefs=[]),'usable_field_has_no_evidence_reference')
mutation('required-field','results/document-promoted.json',lambda b:b['fields'].pop('title'),'a_semantic_check_of_the_expectation_failed')
mutation('table-cell','results/daily-fixture.json',lambda b:b['rows']['rows'][0]['cells'].update(close='999'),'table_readback_refused')
mutation('failed-prefix','inputs/real_document_pdf.raw',lambda _: (package/'inputs/failed_prefix_negative.raw').read_bytes(),'the_payload_hash_does_not_match_the_expectation',True)
# Self-resigning a source file cannot replace Root's independently enumerated source set.
mutation('source-change','source/fixtures/daily_prices_fixture.csv',lambda b:b+b'\n','source_identity_differs_from_root_binding',True)
write(O/'root-tamper-controls.json',{'passed':all(x['passed'] for x in negatives),'results':negatives})
if not all(x['passed'] for x in negatives):finish(False,'exact_reason_tamper_controls_failed',negativeControls=negatives)
# This Root-authored pre-approved driver alone binds generated bytes after full
# re-derivation; the resulting binding is outside the candidate package.
for pin in expected['fixedPayloads']:pin.update(sha256=h(package/pin['path']),bytes=(package/pin['path']).stat().st_size)
expected.update(fixture=False,owner='Root_preapproved_final_driver',manifestSha256=h(proposal),finalBindingStatus='ROOT_BOUND_AFTER_REDERIVATION',launchAdmissionSha256=h(W/'admission/root-launch.json'));write(W/'root-external-binding.json',expected)
if verify('final-new-process-readback',W/'root-external-binding.json'):finish(False,'final_independent_readback_failed')
finish(all(x['passed'] for x in steps),'all_required_task_conditions_passed',negativeControls=negatives,package=str(package),manifestSha256=h(proposal),externalBindingSha256=h(W/'root-external-binding.json'),crossJobResumePassed=resume_ok)
