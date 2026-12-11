"""Resume the same C0 from verified native staged bytes, preserving the failed run."""
import os, sys, json, hashlib, tarfile, subprocess
from pathlib import Path
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
root=Path('/work');ledger=json.loads(Path('/repo/docs/audits/qqq-research/647_LAYOUT_REPAIR_ATTEMPT_LEDGER.json').read_bytes())
assert ledger['state']=='C0_IMPLEMENTING' and ledger['C0']==1 and ledger['resumeJob']=='qqq-layout-restyle-build-20261120d'
assert not Path('/proc/net/route').read_text().splitlines()[1:]
os.sched_setaffinity(0,{min(os.sched_getaffinity(0))})
total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
    for item in archive:
        p=Path(item.name);assert not p.is_absolute() and '..' not in p.parts and p.parts[0] in ('frontend','backend','stage-at-start.json')
        if item.isdir():continue
        assert item.isfile();total+=item.size;assert total<=600*1024**2
        dest=root/p;assert not dest.exists();dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(archive.extractfile(item).read());dest.chmod(item.mode&0o700)
for n,v in {**ledger['resumeFrontendSnapshot'],**ledger['dependencies']}.items():
    b=(root/n).read_bytes();assert len(b)==v['bytes'] and hashlib.sha256(b).hexdigest()==v['sha256'],n
for n,v in ledger['sourceIdentities'].items():
    assert hashlib.sha256((Path('/repo')/n).read_bytes()).hexdigest()==v['sha256'],n
code=Path('/repo/backend/scripts/research/qqq-research/fixed_restyle')
(root/'frontend/src/qqq-app-integration/UsIndexResearchPage.tsx').write_bytes((code/'Panel.tsx').read_bytes())
(root/'frontend/postcss.config.js').write_bytes((code/'Postcss.js').read_bytes())
probe=subprocess.run(['node','--disable-wasm-trap-handler',str(code/'probe.mjs')],capture_output=True,text=True)
(root/'probe.stdout').write_text(probe.stdout);(root/'probe.stderr').write_text(probe.stderr)
assert probe.returncode==0, probe.stderr
print(probe.stdout,flush=True)
with (root/'build.stdout').open('x') as out,(root/'build.stderr').open('x') as err:
    proc=subprocess.run(['node','--disable-wasm-trap-handler','/repo/backend/scripts/research/qqq-research/fixed_restyle/build.mjs'],stdout=out,stderr=err)
print((root/'build.stdout').read_text(),flush=True)
if proc.returncode:print((root/'build.stderr').read_text(),flush=True)
raise SystemExit(proc.returncode)
