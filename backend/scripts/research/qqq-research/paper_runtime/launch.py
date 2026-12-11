"""Host byte-transfer bridge only; never imports a financial/application module."""
import argparse,json,hashlib,os,re,subprocess,sys,tarfile,io
from datetime import datetime,timezone
from pathlib import Path
def need(ok,msg):
 if not ok:raise ValueError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def main():
 a=argparse.ArgumentParser();a.add_argument('mode',choices=['bootstrap','observe','prepare','assemble','apply','prepare-hf','apply-hf']);a.add_argument('job');a.add_argument('--now',default=datetime.now(timezone.utc).isoformat());a.add_argument('--parent');a.add_argument('--batch');a.add_argument('--captures');a.add_argument('--hf-bundle');a.add_argument('--scenario',action='store_true');args=a.parse_args()
 repo=Path(__file__).resolve().parents[5];need((repo/'scripts/research-sandbox.sh').is_file(),'REPO_ROOT')
 need(re.fullmatch(r'qqq-paper-runtime-[A-Za-z0-9._-]{1,64}',args.job),'JOB_ID')
 base=(Path.home()/'.local/share/fams-research/jobs').resolve(strict=True);job=base/args.job;need(not job.exists() and not str(base).startswith('/mnt/'),'EXCLUSIVE_NATIVE_JOB')
 doc=repo/'docs/audits/qqq-research';policy=json.loads((doc/'722_PAPER_RUNTIME_REQUEST_POLICY.json').read_text());files={};paths={};seedfiles={}
 def add(name,path):
  need(not path.is_symlink() and path.is_file() and path.stat().st_size<=64*1024*1024,'INPUT_FILE');b=path.read_bytes();need(sum(x['bytes'] for x in files.values())+len(b)<=80*1024*1024,'TOTAL_INPUT_BOUND');files[name]={'bytes':len(b),'sha256':sha(b)};paths[name]=path
 def native(p):
  q=Path(p);need(q.is_absolute() and not q.is_symlink(),'NATIVE_PATH');r=q.resolve(strict=True);need(r.is_relative_to(base) and len(r.parts)>len(base.parts) and r.parts[len(base.parts)].startswith('qqq-paper-runtime-'),'PARENT_SCOPE');need(r==q,'INPUT_ALIAS');return r
 if args.mode=='bootstrap':
  need(args.parent is None and args.batch is None,'BOOTSTRAP_ARGUMENTS');seed=Path(policy['seed']['path']);b=(seed/'manifest.json').read_bytes();need(sha(b)==policy['seed']['manifestSHA256'],'SEED_HASH');add('seed/manifest.json',seed/'manifest.json')
  for rel,meta in policy['seed']['files'].items():add('seed/'+rel,seed/rel);need(files['seed/'+rel]==meta,'SEED_FILE_PIN');seedfiles[rel]=meta
 else:
  need(args.parent is not None,'PARENT_REQUIRED');parent=native(args.parent);need(parent.name=='store','PARENT_STORE_DIRECTORY')
  b=(parent/'manifest.json').read_bytes();pm=json.loads(b);need(pm['schema']=='QQQ-PAPER-RUNTIME-v1','PARENT_SCHEMA');add('parent/manifest.json',parent/'manifest.json')
  allowed={'data/QQQ.jsonl','data/SPY.jsonl','sessions.jsonl','state.json'};need(set(pm['files'])==allowed,'PARENT_FILE_SET')
  entries=list(parent.rglob('*'));need(not any(p.is_symlink() for p in entries) and {str(p.relative_to(parent)) for p in entries if p.is_file()}==allowed|{'manifest.json'},'PARENT_UNEXPECTED_FILE_OR_LINK')
  for rel,meta in pm['files'].items():
   need(not any((parent/x).is_symlink() for x in [rel.split('/')[0],rel]),'PARENT_LINK');add('parent/'+rel,parent/rel);need(files['parent/'+rel]==meta,'PARENT_FILE_PIN')
 if args.mode=='apply':need(args.batch is not None,'BATCH_REQUIRED');add('batch.json',native(args.batch))
 else:need(args.batch is None,'UNEXPECTED_BATCH')
 if args.mode=='assemble':need(args.captures is not None,'CAPTURES_REQUIRED');add('captures.json',native(args.captures))
 else:need(args.captures is None,'UNEXPECTED_CAPTURES')
 if args.mode in ('prepare-hf','apply-hf'):
  need(args.hf_bundle is not None,'HF_BUNDLE_REQUIRED');descriptor=native(args.hf_bundle);h=json.loads(descriptor.read_text());add('hf/descriptor.json',descriptor);known=json.loads((doc/'723_PAPER_RUNTIME_HF_ACCEPTED_CACHE.json').read_text())['files']
  for name,meta in h['files'].items():
   need('/' not in name and '..' not in name,'HF_INPUT_NAME');p=Path(meta['path'])
   if str(p) not in known:p=native(str(p))
   else:need(meta['sha256']==known[str(p)]['sha256'] and meta['bytes']==known[str(p)]['bytes'],'HF_ACCEPTED_CACHE_PIN')
   add('hf/'+name,p);need(files['hf/'+name]=={'sha256':meta['sha256'],'bytes':meta['bytes']},'HF_FILE_PIN')
 else:need(args.hf_bundle is None,'UNEXPECTED_HF_BUNDLE')
 need(not args.scenario or args.mode in ('assemble','apply'),'SCENARIO_MODE')
 launch={'schema':'QQQ-PAPER-RUNTIME-v1','mode':args.mode,'now':args.now,'files':files,'seedFiles':seedfiles,'scenario':args.scenario,'parentManifestSHA256':files.get('parent/manifest.json',{}).get('sha256')}
 cmd=['bash',str(repo/'scripts/research-sandbox.sh'),args.job,'--','/usr/bin/python3','-I','-S','-B','/repo/backend/scripts/research/qqq-research/paper_runtime/entry.py',args.mode,args.now]
 child=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,cwd=repo)
 try:
  with tarfile.open(fileobj=child.stdin,mode='w|') as t:
   b=(json.dumps(launch,sort_keys=True)+'\n').encode();i=tarfile.TarInfo('launch.json');i.size=len(b);t.addfile(i,io.BytesIO(b))
   for name,path in paths.items():t.add(path,arcname=name,recursive=False)
  child.stdin.close();child.stdin=None;out,err=child.communicate()
 except BaseException:
  child.terminate()
  if child.stdin is not None:
   try:child.stdin.close()
   except OSError:pass
   child.stdin=None
  out,err=child.communicate()
  if job.is_dir():(job/'stdout.log').write_bytes(out);(job/'stderr.log').write_bytes(err)
  sys.stdout.buffer.write(out);sys.stderr.buffer.write(err);raise
 if job.is_dir():
  (job/'stdout.log').write_bytes(out);(job/'stderr.log').write_bytes(err);(job/'launch-terminal.json').write_text(json.dumps({'exitCode':child.returncode,'mode':args.mode,'hostFinancialImports':False})+'\n')
 sys.stdout.buffer.write(out);sys.stderr.buffer.write(err);return child.returncode
if __name__=='__main__':
 try:raise SystemExit(main())
 except (ValueError,OSError,KeyError,json.JSONDecodeError) as e:print('PAPER_RUNTIME_LAUNCH_REJECTED '+type(e).__name__,file=sys.stderr);raise SystemExit(2)
