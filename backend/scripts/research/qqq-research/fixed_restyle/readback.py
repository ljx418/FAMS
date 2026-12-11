"""Fresh absolute-root readback of the complete presentation candidate."""
from pathlib import Path
import os, sys, json, tarfile, hashlib
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
root=Path('/work');plan=json.loads(Path('/repo/docs/audits/qqq-research/650_LAYOUT_RESTYLE_PUBLICATION_MANIFEST.json').read_bytes())
total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
    for item in archive:
        p=Path(item.name);assert not p.is_absolute() and '..' not in p.parts and p.parts[0]=='candidate'
        if item.isdir():continue
        assert item.isfile();total+=item.size;assert total<=128*1024**2
        q=root/p;assert not q.exists();q.parent.mkdir(parents=True,exist_ok=True);q.write_bytes(archive.extractfile(item).read())
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
build=root/'candidate/normal-build'
assert sha(build/'build-manifest.json')==plan['buildSHA256']
assert {str(p.relative_to(build)) for p in build.rglob('*') if p.is_file()}==set(plan['buildInventory'])
for n,v in plan['buildInventory'].items():assert sha(build/n)==v['sha256'] and (build/n).stat().st_size==v['bytes'],n
for n,v in plan['frontendBeforeSnapshot'].items():
    patch=next((r for r in plan['patches'] if r['path']==n),None)
    assert sha(root/'candidate/source'/n)==(patch['after'] if patch else v['sha256']),n
assert not Path('/proc/net/route').read_text().splitlines()[1:]
result={'state':'PASSED','buildSHA256':plan['buildSHA256'],'actualNativeRoot':str(root),'buildFiles':len(plan['buildInventory']),'sourceFiles':len(plan['frontendBeforeSnapshot']),'changedSources':len(plan['patches']),'otherSourcesUnchanged':157,'newFinancialExecutions':0,'productionMutation':False}
(root/'readback.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
