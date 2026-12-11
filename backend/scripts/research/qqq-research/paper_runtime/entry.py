"""720 default-network-off manual runtime entry, all writes under /work."""
import sys,json,tarfile,hashlib,traceback
from pathlib import Path,PurePosixPath
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/paper_runtime')
from core import *
from store import load_store,save_store,sha
from batch import assemble
ROOT=Path('/work');DOC=Path('/repo/docs/audits/qqq-research');SEED='154e2934e4ded0518adb392bbcf31ffc1bf57cd5aa7d510ba3f6d750588ea62f'
def main():
 mode,now=sys.argv[1:];need(mode in ('bootstrap','observe','prepare','assemble','apply','prepare-hf','apply-hf'),'MODE');utc(now)
 launch=None;got=set();total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for item in t:
   need(item.isfile() and item.name not in got,'TAR_FILE_TYPE');p=PurePosixPath(item.name);need(not p.is_absolute() and '..' not in p.parts,'TAR_PATH');total+=item.size;need(total<=(64 if mode in ('prepare-hf','apply-hf') else 16)*1024*1024 and len(got)<64,'INPUT_BOUND')
   b=t.extractfile(item).read()
   if item.name=='launch.json':
    need(launch is None and not got,'LAUNCH_FIRST');launch=json.loads(b);need(launch['mode']==mode and launch['now']==now,'LAUNCH_IDENTITY')
   else:
    need(launch and item.name in launch['files'],'INPUT_ALLOWLIST');meta=launch['files'][item.name];need(len(b)==meta['bytes'] and sha(b)==meta['sha256'],'INPUT_HASH')
   dest=ROOT/'intake'/str(p);dest.parent.mkdir(parents=True,exist_ok=True)
   with dest.open('xb') as f:f.write(b)
   got.add(item.name)
 need(launch and got==set(launch['files'])|{'launch.json'},'INPUT_MISSING')
 ledger=json.loads((DOC/'721_PAPER_RUNTIME_STAGE_LEDGER.json').read_text());need(ledger['stage']=='QQQ-PAPER-RUNTIME-720' and ledger['owner']=='root','STAGE')
 intake=ROOT/'intake';parent=None
 if mode=='bootstrap':
  seed=(intake/'seed/manifest.json').read_bytes();need(sha(seed)==SEED,'SEED_MANIFEST');sm=json.loads(seed)
  for name,meta in launch['seedFiles'].items():need(sha((intake/'seed'/name).read_bytes())==sm['files'][name]['sha256']==meta['sha256'],'SEED_FILE')
  data={s:[json.loads(x) for x in (intake/'seed/inputs'/(s+'.qualified.jsonl')).read_bytes().splitlines()] for s in ('QQQ','SPY')};sessions=[json.loads(x) for x in (intake/'seed/inputs/sessions.jsonl').read_bytes().splitlines()];paper=json.loads((intake/'seed/paper/paper-decision.json').read_bytes());state=new_state(paper,data,sessions)
 else:state,data,sessions,parent=load_store(intake/'parent',launch['parentManifestSHA256'])
 update=None
 if mode=='apply':
  batch=json.loads((intake/'batch.json').read_bytes());state,data,update=apply_delta(state,data,sessions,now,batch,allow_synthetic=launch.get('scenario',False))
 if mode=='apply-hf':
  from hf_adapter import apply_hf
  state,data,update=apply_hf(state,data,sessions,now,intake/'hf')
 hf_plan=None
 if mode=='prepare-hf':
  from hf_adapter import plan_hf
  hf_plan=plan_hf(state,data,sessions,now,intake/'hf');(ROOT/'hf-update-plan.json').write_bytes(canonical(hf_plan))
 if mode=='assemble':
  bundle=json.loads((intake/'captures.json').read_bytes());plan=plan_update(state,data,sessions,now);batch=assemble(plan,bundle['captures'],synthetic=launch.get('scenario',False) or bundle.get('syntheticOnly',False));need(not batch['syntheticOnly'] or launch.get('scenario',False),'SCENARIO_APPROVAL_REQUIRED');(ROOT/'batch.json').write_bytes(canonical(batch))
 if mode in ('prepare','prepare-hf','assemble'):report=hf_plan or plan_update(state,data,sessions,now)
 else:state,report=observe(state,data,sessions,now)
 manifest=save_store(ROOT/'store',state,data,sessions,parent)
 if update:(ROOT/'update-result.json').write_bytes(canonical(update))
 (ROOT/'observation.json').write_bytes(canonical(report));plan=plan_update(state,data,sessions,now);(ROOT/'update-plan.json').write_bytes(canonical(plan));summary={'state':'PAPER_RUNTIME_DEVELOPMENT_OUTPUT','mode':mode,'storeVersionId':manifest['versionId'],'dataVersion':state['dataVersion'],'parentVersionId':manifest['parentVersionId'],'journalRecords':len(state['journal']),'dataAsOf':{s:data[s][-1]['date'] for s in data},'updateState':plan['state'],'HTTPRequired':plan['HTTPRequired'],'actualNetworkCalls':0,'executionReady':False,'newJournalRecords':report.get('newJournalRecords',0)}
 summary['syntheticOnly']=state['syntheticOnly']
 if mode=='assemble':summary['preparedBatchSyntheticOnly']=batch['syntheticOnly']
 (ROOT/'result.json').write_bytes(canonical(summary));print(json.dumps(summary))
if __name__=='__main__':
 try:main()
 except Exception:
  error=str(sys.exc_info()[1])[:120];(ROOT/'failure.json').write_bytes(canonical({'state':'HALTED429_WAITING_HUMAN' if error=='HALTED429_WAITING_HUMAN' else 'FAILED_OR_PAUSED','oldStoreMutated':False,'error':error}));traceback.print_exc();raise SystemExit(3)
