"""Fresh offline full readback of an externally sealed finite artifact set."""
import sys,tarfile,json,hashlib
from pathlib import Path,PurePosixPath
expected=sys.argv[1];assert len(expected)==64
observed={};manifest=None;total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
 for item in archive:
  assert item.isfile() and not item.issym() and not item.islnk()
  name=item.name;p=PurePosixPath(name)
  assert not p.is_absolute() and '..' not in p.parts and name not in observed and len(observed)<150
  total+=item.size;assert item.size<=12*1024*1024 and total<=32*1024*1024
  f=archive.extractfile(item);h=hashlib.sha256();chunks=[] if name=='manifest.json' else None
  while True:
   b=f.read(65536)
   if not b:break
   h.update(b)
   if chunks is not None:chunks.append(b)
  observed[name]={'sha256':h.hexdigest(),'bytes':item.size}
  if name=='manifest.json':
   assert h.hexdigest()==expected;manifest=json.loads(b''.join(chunks))
assert manifest and manifest['stage']=='QQQ-CURRENT-PAPER-697'
assert observed.pop('manifest.json')['sha256']==expected
assert observed==manifest['files']
out={'state':'PASSED_FRESH_FULL_READBACK','manifestSHA256':expected,'files':len(observed),'bytes':sum(x['bytes'] for x in observed.values()),'networkCalls':0,'economicReplays':0}
Path('/work/readback.json').write_text(json.dumps(out,indent=2)+'\n');print(json.dumps(out))
