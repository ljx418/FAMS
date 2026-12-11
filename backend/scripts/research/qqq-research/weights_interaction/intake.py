"""Same offline limits; reuse pinned native dependencies and current frontend snapshot."""
from pathlib import Path
import os,sys,json,hashlib,tarfile,subprocess
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
assert not Path('/proc/net/route').read_text().splitlines()[1:]
os.sched_setaffinity(0,{min(os.sched_getaffinity(0))})
root=Path('/work');code=Path('/repo/backend/scripts/research/qqq-research/weights_interaction');ledger=json.loads(Path('/repo/docs/audits/qqq-research/662_CAPITAL_WEIGHTS_ATTEMPT_LEDGER.json').read_bytes());assert ledger['state']=='C0_IMPLEMENTING' and ledger['C0']==1
for n,v in ledger['sourceIdentities'].items():assert hashlib.sha256((Path('/repo')/n).read_bytes()).hexdigest()==v['sha256'],n
(root/'stage-at-start.json').write_text(json.dumps(ledger,indent=2))
total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
 for item in archive:
  p=Path(item.name);assert not p.is_absolute() and '..' not in p.parts and p.parts[0] in ['frontend','backend']
  if item.isdir():continue
  assert item.isfile();total+=item.size;assert total<600*1024**2
  dest=root/p;assert not dest.exists();dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(archive.extractfile(item).read());dest.chmod(item.mode&0o700)
for n,v in {**ledger['frontendSnapshot'],**ledger['dependencies']}.items():
 b=(root/n).read_bytes();assert len(b)==v['bytes'] and hashlib.sha256(b).hexdigest()==v['sha256'],n
assert not (root/ledger['newSource']['path']).exists()
(root/'frontend/src/qqq-app-integration/UsIndexResearchPage.tsx').write_bytes((code/'Panel.tsx').read_bytes())
(root/ledger['newSource']['path']).write_bytes((code/'CapitalWeights.ts').read_bytes())
with (root/'build.stdout').open('x') as out,(root/'build.stderr').open('x') as err:
 proc=subprocess.run(['node','--disable-wasm-trap-handler',str(code/'build.mjs')],stdout=out,stderr=err)
print((root/'build.stdout').read_text(),flush=True)
if proc.returncode:print((root/'build.stderr').read_text(),flush=True)
raise SystemExit(proc.returncode)
