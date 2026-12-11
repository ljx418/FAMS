import os,sys,tarfile,runpy
from pathlib import Path
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
 for item in archive:
  p=Path(item.name);assert not p.is_absolute() and '..' not in p.parts and p.parts[0]=='backup'
  if item.isdir():continue
  assert item.isfile();total+=item.size;assert total<=128*1024**2
  q=Path('/work')/p;assert not q.exists();q.parent.mkdir(parents=True,exist_ok=True);q.write_bytes(archive.extractfile(item).read())
runpy.run_path('/repo/backend/scripts/research/qqq-research/fixed_product/backup_verify.py')
