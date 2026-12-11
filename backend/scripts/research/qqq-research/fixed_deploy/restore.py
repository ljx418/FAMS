"""Restore only the three authorized source/unit targets from this operation backup."""
from pathlib import Path
import json,os,sys,hashlib,tempfile
repo=Path(__file__).resolve().parents[5];op=Path(sys.argv[1]);assert op.parent==Path.home()/'.local/share/fams-research/jobs' and op.name=='qqq-fixed-deploy-operation-20261120a'
plan=json.loads((repo/'docs/audits/qqq-research/635_FIXED_PRODUCT_DEPLOYMENT_MANIFEST.json').read_bytes());meta=json.loads((op/'backup/metadata.json').read_bytes());names=[p['path'] for p in plan['frontendPatches']]+['systemd/fams-qqq-research-sidecar.service']
for name in names:
 item=next(v for v in meta['files'] if v['name']==name);target=Path(item['target']);data=(op/'backup/files'/name).read_bytes();assert hashlib.sha256(data).hexdigest()==item['sha256'];allowed={item['sha256']}
 if name.startswith('frontend/'):allowed.add(next(p['after'] for p in plan['frontendPatches'] if p['path']==name))
 else:allowed.add(plan['researchUnit']['proposedSourceSHA256'])
 assert not target.is_symlink() and hashlib.sha256(target.read_bytes()).hexdigest() in allowed
 fd,tmp=tempfile.mkstemp(prefix='.qqq635-restore-',dir=target.parent)
 with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
 os.chmod(tmp,item['mode']);os.replace(tmp,target);os.utime(target,ns=(item['atime_ns'],item['mtime_ns']))
print('EXACT_TARGET_BYTES_AND_NANOSECOND_METADATA_RESTORED')
