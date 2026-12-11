"""Authorized production byte backup only; no application or database imports."""
from pathlib import Path
import sys,json,hashlib,stat,shutil,os
r=Path(__file__).resolve().parents[5];op=Path(sys.argv[1]);base=Path.home()/'.local/share/fams-research/jobs'
assert op.parent==base and op.name=='qqq-fixed-deploy-operation-20261120a' and op.is_dir()
plan=json.loads((r/'docs/audits/qqq-research/635_FIXED_PRODUCT_DEPLOYMENT_MANIFEST.json').read_bytes());mb=(Path(plan['backup']['path'])/'metadata.json').read_bytes();assert hashlib.sha256(mb).hexdigest()==plan['backup']['metadataSHA256'];old=json.loads(mb);rows=[]
for item in old['files']:
 p=Path(item['target']);s=p.stat();assert p.is_file() and not p.is_symlink() and s.st_nlink==1;b=p.read_bytes();assert hashlib.sha256(b).hexdigest()==item['sha256']
 row={**item,'atime_ns':s.st_atime_ns,'mtime_ns':s.st_mtime_ns,'mode':stat.S_IMODE(s.st_mode),'uid':s.st_uid,'gid':s.st_gid};q=op/'backup/files'/item['name'];q.parent.mkdir(parents=True,exist_ok=True);assert not q.exists();q.write_bytes(b);rows.append(row)
(op/'backup/metadata.json').write_text(json.dumps({'schema':'qqq.live.backup.v1','files':rows,'productionMutated':False},indent=2)+'\n')
print(json.dumps({'state':'BACKUP_CAPTURED','files':len(rows),'metadataSHA256':hashlib.sha256((op/'backup/metadata.json').read_bytes()).hexdigest()}))
