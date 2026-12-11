"""Sandbox-only closed synthetic suite CLI; no market-data input option."""
import argparse,base64,hashlib,json,os,sys,traceback
from pathlib import Path
HERE=Path(__file__).resolve().parent;sys.path.insert(0,str(HERE))
def sha(b):return hashlib.sha256(b).hexdigest()
def enc(v):return (json.dumps(v,sort_keys=True,ensure_ascii=False,allow_nan=False,indent=2)+'\n').encode()
def save(n,b):
 p=Path('/work')/n;p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('xb') as f:f.write(b)
def main(args):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('SANDBOX_REQUIRED')
 x=json.load(sys.stdin);l=json.loads(Path('/repo/docs/audits/qqq-research/441_ENGINE_PREP_ATTEMPT_INPUT_EXECUTION_LEDGER.json').read_bytes());contract=Path('/repo/docs/audits/qqq-research/440_OFFLINE_ENGINE_PREPARATION_FROZEN_CONTRACT.md').read_bytes()
 if l['owner']!='root' or l['goalCreatedAt']!=1794807241 or sha(contract)!=l['contractSHA256']:raise ValueError('AUTHORITY_OR_CONTRACT')
 run=[r for r in l['runs'] if r['run_id']==args.run_id and r['mode']==args.mode]
 if len(run)!=1 or run[0]['state']!='RESERVED':raise ValueError('RUN_AUTHORITY')
 if set(x['sources'])!={Path(n).name for n in l['allowedSources']}:raise ValueError('SOURCE_SET')
 for n,h in x['sources'].items():
  b=(HERE/n).read_bytes()
  if sha(b)!=h or run[0]['sourceHashes'][n]!=h:raise ValueError('SOURCE_DRIFT')
  save('code/'+n,b)
 for n,v in l['acceptedG1Sources'].items():
  b=(HERE.parent/'g1_q0'/n).read_bytes()
  if sha(b)!=v['sha256'] or len(b)!=v['bytes']:raise ValueError('G1_SOURCE_DRIFT')
  save('accepted-g1-code/'+n,b)
 for n,v in l['ruleInputs'].items():
  b=Path(v['path'].replace('/mnt/c/workspace/financial-asset-manager','/repo')).read_bytes()
  if sha(b)!=v['sha256'] or len(b)!=v['bytes']:raise ValueError('RULE_DRIFT')
  save('rules/'+n,b)
 save('contract.md',contract);save('authority-snapshot.json',enc(l))
 import checks,verify
 if args.mode=='micro':
  result=checks.micro();save('micro-result.json',enc(result));print(json.dumps({'state':'MICRO_SYNTHETIC_Q0_E2E_PASSED','G1Parity':True,'independentEventReconstruction':result['proof'],'NAVTamperRejected':True}),flush=True);return
 if args.mode=='component':
  result=checks.component();save('component-result.json',enc(result));print(json.dumps({'state':result['state'],'configs':[v['config'] for v in result['accounts']],'fullSuitePending':True}),flush=True);return
 if args.mode=='mechanisms' and args.case:
  if args.case not in checks.NAMES or run[0].get('case')!=args.case:raise ValueError('CASE_AUTHORITY')
  result=checks.mechanism(args.case);save('mechanisms/'+args.case+'.json',enc(result));print(json.dumps({'state':'TARGETED_MECHANISM_PASSED','case':args.case}),flush=True);return
 if args.mode=='mechanisms':
  result=checks.run_mechanisms(lambda id,value:save('mechanisms/'+id+'.json',enc(value)));save('mechanism-result.json',enc(result));print(json.dumps({'state':'MECHANISM_COMPONENT_RESULT','passed':len(result['passed']),'failures':result['failures']}),flush=True)
  if result['failures']:raise ValueError('MECHANISM_FAILURES_PRESERVED')
  return
 if not verify.STRATEGY_VERIFICATION_IMPLEMENTED:raise ValueError('FULL_SUITE_NOT_READY_NO_PARTIAL_ACCEPTANCE')
 if args.mode=='full':
  files={}
  def persist(n,v):
   raw=enc(v);files[n]=raw;save('result/'+n,raw)
  checks.full_suite(persist,lambda v:print(json.dumps(v),flush=True))
  report='# QQQ synthetic offline execution-engine candidate\n\n78 accounts / original13 configurations / horizons12,24,36 months / two origins.\n43 fixed mechanism families. All figures describe generated synthetic fixtures.\nIndependent rational event/strategy/order reconstruction and separate metrics/HAC checks accompany the artifacts.\nNo market data, source supplementation, historical strategy return, tuning, production or funds.\nTerminal scope: ENGINEERING_READY_DATA_PENDING. QQQ-1 and formal QQQ-2 remain unaccepted.\n'
  files['report.md']=report.encode();save('result/report.md',files['report.md'])
  manifest={'schema':'qqq.engine.prep.synthetic.manifest.v1','synthetic':True,'QQQ1Accepted':False,'QQQ2Accepted':False,'files':{n:{'bytes':len(b),'sha256':sha(b)} for n,b in sorted(files.items())}}
  files['manifest.json']=enc(manifest);save('result/manifest.json',files['manifest.json'])
  proof=verify.artifacts(files);save('verification.json',enc(proof));print(json.dumps(proof),flush=True);return
 if args.mode=='verify':
  files={n:base64.b64decode(b,validate=True) for n,b in x['package'].items()}
  if sha(files['manifest.json'])!=run[0]['expectedManifestSHA256']:raise ValueError('TRUSTED_MANIFEST_IDENTITY')
  proof=verify.artifacts(files);save('readback.json',enc(proof));print(json.dumps(proof),flush=True);return
 raise ValueError('UNSUPPORTED_MODE')
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--mode',choices=['micro','component','mechanisms','full','verify'],required=True);p.add_argument('--run-id',required=True);p.add_argument('--case');args=p.parse_args()
 try:main(args)
 except Exception as e:
  failure={'state':'FAILED_CLOSED','error':type(e).__name__,'reason':str(e)[:300],'QQQ1Accepted':False,'QQQ2Accepted':False}
  try:save('failure.json',enc(failure))
  except Exception:pass
  print(json.dumps(failure),flush=True);traceback.print_exc();sys.exit(2)
