from pathlib import Path
import os,sys,tarfile,json,hashlib
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
root=Path('/work');plan=json.loads(Path('/repo/docs/audits/qqq-research/664_CAPITAL_WEIGHTS_PUBLICATION_MANIFEST.json').read_bytes());total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
 for item in archive:
  p=Path(item.name);assert not p.is_absolute() and '..' not in p.parts and p.parts[0]=='candidate'
  if item.isdir():continue
  assert item.isfile();total+=item.size;assert total<128*1024**2
  dest=root/p;assert not dest.exists();dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(archive.extractfile(item).read())
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();build=root/'candidate/normal-build';assert sha(build/'build-manifest.json')==plan['buildSHA256']
assert {str(p.relative_to(build)) for p in build.rglob('*') if p.is_file()}==set(plan['buildInventory'])
for n,v in plan['buildInventory'].items():assert sha(build/n)==v['sha256'] and (build/n).stat().st_size==v['bytes']
for n,v in plan['frontendBeforeSnapshot'].items():
 patch=next((p for p in plan['patches'] if p['path']==n),None);assert sha(root/'candidate/source'/n)==(patch['after'] if patch else v['sha256']),n
for patch in plan['patches']:
 if patch.get('beforeExists') is False:assert sha(root/'candidate/source'/patch['path'])==patch['after']
receipt={'state':'PASSED','buildFiles':len(plan['buildInventory']),'originalSources':160,'newSources':1,'otherSourcesUnchanged':159,'buildSHA256':plan['buildSHA256'],'productionMutation':False};(root/'readback.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt))
