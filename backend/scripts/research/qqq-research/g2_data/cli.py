"""Sandbox-only fixed G2 data entry; no host/application imports."""
import argparse,base64,json,hashlib,os,sys,traceback
from pathlib import Path
HERE=Path(__file__).resolve().parent;sys.path.insert(0,str(HERE))
def sha(b):return hashlib.sha256(b).hexdigest()
def save(n,b):
 p=Path('/work')/n;p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('xb') as f:f.write(b)
def main(a):
 if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('SANDBOX_REQUIRED')
 packet=json.load(sys.stdin);l=json.loads(Path('/repo/docs/audits/qqq-research/418_G2_INPUTS_ATTEMPT_EXECUTION_LEDGER.json').read_bytes());contract=Path('/repo/docs/audits/qqq-research/417_G2_PHYSICAL_PACKAGE_FROZEN_CONTRACT.md').read_bytes()
 if l['owner']!='root' or l['goalCreatedAt']!=1794803086 or l['stageId']!='QQQ-G2-PHYSICAL-PACKAGE' or sha(contract)!=l['contractSHA256']:raise ValueError('AUTHORITY_DRIFT')
 run=[r for r in l['runs'] if r['run_id']==a.run_id and r.get('mode')==a.mode]
 if len(run)!=1 or run[0]['state']!='RESERVED':raise ValueError('RUN_AUTHORITY')
 if set(packet['sources'])!={Path(p).name for p in l['allowedSources']}:raise ValueError('SOURCE_SET')
 for n,h in packet['sources'].items():
  b=(HERE/n).read_bytes()
  if sha(b)!=h or run[0]['sourceHashes'][n]!=h:raise ValueError('SOURCE_DRIFT')
  save('code/'+n,b)
 if set(packet['inputs'])!=set(l['inputs']):raise ValueError('INPUT_SET')
 raws={}
 for n,s in packet['inputs'].items():
  b=base64.b64decode(s,validate=True);v=l['inputs'][n]
  if sha(b)!=v['sha256'] or len(b)!=v['bytes']:raise ValueError('INPUT_HASH')
  raws[n]=b;save('inputs/'+n,b)
 save('contract.md',contract);save('authority-snapshot.json',json.dumps(l,indent=2).encode())
 import build,checks,verify
 if a.mode=='fixture':
  result=checks.fixture();save('fixture-result.json',build.encode(result));print(json.dumps(result),flush=True);return
 if a.mode=='verify':
  files={n:base64.b64decode(v,validate=True) for n,v in packet['files'].items()};result=verify.verify(raws,l['inputs'],files);save('readback.json',build.encode(result));save('verified-manifest.json',build.encode({'sha256':sha(files['manifest.json'])}));print(json.dumps(result),flush=True);return
 print(json.dumps({'phase':'FIXED_RAW_INPUTS_ACCEPTED','count':len(raws)}),flush=True)
 files=checks.signed(build.assemble(raws,l['inputs']));print(json.dumps({'phase':'PHYSICAL_PACKAGE_BUILT','payloads':len(files)-1}),flush=True)
 result=verify.verify(raws,l['inputs'],files);print(json.dumps(result),flush=True)
 controls=checks.negatives(raws,l['inputs'],files)
 for n,b in files.items():save('package/'+n,b)
 save('independent-verification.json',build.encode(result));save('negative-controls.json',build.encode(controls));print(json.dumps({'state':'G2_PHYSICAL_CANDIDATE','manifestSHA256':sha(files['manifest.json']),'negativeControls':len(controls['controls'])}),flush=True)
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--mode',choices=['fixture','real','verify'],required=True);p.add_argument('--run-id',required=True);a=p.parse_args()
 try:main(a)
 except Exception as e:
  failure={'state':'FAILED_CLOSED','error':type(e).__name__,'reason':str(e)[:300]}
  try:save('failure.json',(json.dumps(failure)+'\n').encode())
  except Exception:pass
  print(json.dumps(failure),flush=True);traceback.print_exc();sys.exit(2)
