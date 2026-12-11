"""Copy owner-pinned result/dependency bytes into native /work, never the application."""
import os,sys,tarfile,re
from pathlib import Path
if os.environ.get('FAMS_RESEARCH_SANDBOX') not in ('offline-v1','offline-v1-preview'):raise ValueError('OFFLINE_ONLY')
root=Path('/work');total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
 for item in archive:
  p=Path(item.name)
  if p.is_absolute() or '..' in p.parts or not p.parts or p.parts[0] not in ('result','deps','browser-modules','headless-shell'):raise ValueError('STAGING_PATH')
  dest=root/p
  if item.isdir():dest.mkdir(parents=True,exist_ok=True);continue
  if not item.isfile() or dest.exists():raise ValueError('STAGING_TYPE_OR_COLLISION')
  total+=item.size
  if total>4*1024**3:raise ValueError('STAGING_BOUND')
  dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(archive.extractfile(item).read());dest.chmod(item.mode&0o700)
print('PINNED_RESULT_AND_REUSED_DEPENDENCIES_STAGED',flush=True)
