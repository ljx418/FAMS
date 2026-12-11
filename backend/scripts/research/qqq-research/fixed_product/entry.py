"""Fixed offline product entry: transport/build/view only, never financial execution."""
import os,sys,json,hashlib,resource,tarfile,subprocess
from pathlib import Path
ROOT=Path('/work');REPO=Path('/repo');LEDGER=REPO/'docs/audits/qqq-research/631_FIXED_PRODUCT_ATTEMPT_LEDGER.json'
sha=lambda b:hashlib.sha256(b).hexdigest()

def main():
 b=LEDGER.read_bytes();m=json.loads(b);job=os.environ.get('FAMS_QQQ_PRODUCT_JOB');mode=m['currentJob']['mode']
 assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1-product' and sha(b)==os.environ.get('FAMS_QQQ_PRODUCT_PIN')
 assert m['owner']=='root' and m['state']=='C0_IMPLEMENTING' and m['C0Used']==1 and not m['halted429'] and m['networkHTTPMax']==m['feesUSD']==0
 assert m['currentJob']=={'job':job,'mode':job.split('-')[3]} and mode in ('slice','build','check','seal','readback')
 assert not Path('/proc/net/route').read_text().splitlines()[1:] and resource.getrlimit(resource.RLIMIT_AS)==(-1,-1)
 for n,v in {**m['sourceIdentities'],**m['toolchainIdentities'],**m['acceptedSourceIdentities']}.items():
  raw=(REPO/n).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256'],n
 for n,v in m['input']['receipts'].items():
  raw=(REPO/'docs/audits/qqq-research'/n).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256']
 os.sched_setaffinity(0,{min(os.sched_getaffinity(0))});(ROOT/'stage-at-start.json').write_bytes(b)
 sys.path.insert(0,str(REPO/'backend/scripts/research/qqq-research/fixed_validation'))
 from context import authority as financial_authority
 try:financial_authority()
 except ValueError:pass
 else:raise AssertionError('PRODUCT_FINANCIAL_EXECUTION_BYPASS')
 (ROOT/'profile.json').write_text(json.dumps({'state':'PASSED','profile':'offline-v1-product','virtualAddress':'unlimited','noRoutes':True,'cpuAffinity':len(os.sched_getaffinity(0)),'financialContextRejected':True})+'\n')
 total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
  for item in archive:
   p=Path(item.name);assert not p.is_absolute() and '..' not in p.parts and p.parts[0] in ('sealed','frontend','browser-modules','headless-shell','candidate','evidence','backup'),item.name
   if item.isdir():continue
   assert item.isfile();total+=item.size;assert total<=2*1024**3
   dest=ROOT/p;assert not dest.exists();dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(archive.extractfile(item).read());dest.chmod(item.mode&0o700)
 if mode in ('slice','build'):
  raw=(ROOT/'sealed/manifest.json').read_bytes();assert sha(raw)==m['input']['manifestSHA256']
 if mode=='build' and not m.get('refreshSiteOnly'):
  for n,v in m['frontendSnapshot'].items():
   raw=(ROOT/n).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256'],n
  (ROOT/'frontend/node_modules').symlink_to('/repo/frontend/node_modules',target_is_directory=True)
 if mode=='check':
  if m.get('checkScope')!='runtime':
   for n,v in m['browserDependencies'].items():
    raw=(ROOT/n).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256'],n
   (ROOT/'node_modules').symlink_to('/work/browser-modules',target_is_directory=True)
  assert sha((ROOT/'candidate/manifest.json').read_bytes())==m['candidate']['manifestSHA256']
  cm=json.loads((ROOT/'candidate/manifest.json').read_bytes())
  for n,v in cm['files'].items():
   raw=(ROOT/'candidate'/n).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256'],n
 name={'slice':'slice.mjs','build':'build.mjs','check':'browser_checks.mjs','seal':'publication.mjs','readback':'publication.mjs'}[mode]
 if mode=='check' and m.get('checkScope')=='runtime':name='runtime_checks.mjs'
 if mode=='build' and m.get('refreshSiteOnly'):
  assert sha((ROOT/'candidate/manifest.json').read_bytes())==m['candidate']['manifestSHA256'];name='refresh_site.mjs'
 with (ROOT/(mode+'.stdout')).open('x') as out,(ROOT/(mode+'.stderr')).open('x') as err:
  proc=subprocess.run(['/usr/bin/node',str(REPO/'backend/scripts/research/qqq-research/fixed_product'/name),mode],stdout=out,stderr=err)
 print((ROOT/(mode+'.stdout')).read_text(),flush=True)
 if proc.returncode:print((ROOT/(mode+'.stderr')).read_text(),flush=True);raise SystemExit(proc.returncode)

if __name__=='__main__':
 class Tee:
  def __init__(self,original,path):self.original=original;self.file=path.open('x')
  def write(self,s):self.original.write(s);self.file.write(s);self.file.flush()
  def flush(self):self.original.flush();self.file.flush()
 sys.stdout=Tee(sys.stdout,ROOT/'entry.stdout');sys.stderr=Tee(sys.stderr,ROOT/'entry.stderr');main()
