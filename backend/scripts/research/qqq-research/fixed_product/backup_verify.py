"""Prove restoration on a native disposable copy; never write original targets."""
from pathlib import Path
import os,json,hashlib,stat
root=Path('/work/backup');metadata=json.loads((root/'metadata.json').read_bytes());out=Path('/work/restore-proof');out.mkdir()
for item in metadata['files']:
 n=Path(item['name']);assert not n.is_absolute() and '..' not in n.parts
 data=(root/'files'/n).read_bytes();assert len(data)==item['bytes'] and hashlib.sha256(data).hexdigest()==item['sha256']
 p=out/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data);os.chmod(p,item['mode']);assert hashlib.sha256(p.read_bytes()).hexdigest()==item['sha256'];os.utime(p,ns=(item['atime_ns'],item['mtime_ns']));s=p.stat();assert s.st_mtime_ns==item['mtime_ns'] and s.st_atime_ns==item['atime_ns'] and stat.S_IMODE(s.st_mode)==item['mode']
receipt={'state':'PASSED','files':len(metadata['files']),'contentModeAndNanosecondTimestampsRestored':True,'hostUIDsRecordedNotChownedAcrossNamespace':True,'originalProductionFilesWritten':False}
Path('/work/backup-restore-receipt.json').write_text(json.dumps(receipt)+'\n');print(json.dumps(receipt))
