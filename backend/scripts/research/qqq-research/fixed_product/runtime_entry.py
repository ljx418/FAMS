"""Future authorized runtime byte intake in the ordinary offline sandbox."""
import os,sys,tarfile,json,hashlib
from pathlib import Path
assert os.environ.get('FAMS_RESEARCH_SANDBOX') in ('offline-v1','offline-v1-product')
pin=sys.argv[1];assert len(pin)==64 and set(pin)<=set('0123456789abcdef')
root=Path('/work')
if len(sys.argv)>2:
 assert sys.argv[2:] == ['--fixture'] and os.environ['FAMS_RESEARCH_SANDBOX']=='offline-v1-product'
 root=Path('/work/runtime-fixture');root.mkdir(mode=0o700)
total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
 for item in archive:
  p=Path(item.name);assert not p.is_absolute() and '..' not in p.parts and p.parts[0] in ('candidate','sealed')
  if item.isdir():continue
  assert item.isfile();total+=item.size;assert total<=2*1024**3
  q=root/p;assert not q.exists();q.parent.mkdir(parents=True,exist_ok=True);q.write_bytes(archive.extractfile(item).read())
b=(root/'candidate/manifest.json').read_bytes();assert hashlib.sha256(b).hexdigest()==pin
m=json.loads(b)
for n,v in m['files'].items():
 p=Path(n);assert not p.is_absolute() and '..' not in p.parts
 b=(root/'candidate'/p).read_bytes();assert len(b)==v['bytes'] and hashlib.sha256(b).hexdigest()==v['sha256']
os.execv('/usr/bin/node',['/usr/bin/node','/repo/backend/scripts/research/qqq-research/fixed_product/server.mjs',pin,str(root)])
