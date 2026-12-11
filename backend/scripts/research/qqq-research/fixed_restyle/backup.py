"""Read-only frontend byte backup for the proposed new publication."""
from pathlib import Path
import json, hashlib, stat, sys
repo=Path(__file__).resolve().parents[5]
base=Path.home()/'.local/share/fams-research/jobs'
out=base/'qqq-layout-restyle-backup-20261120b'
if sys.argv[1]=='capture':
    out.mkdir(mode=0o700)
    names=['frontend/postcss.config.js','frontend/tailwind.config.js','frontend/src/qqq-app-integration/UsIndexResearchPage.tsx']
    names += [str(p.relative_to(repo)) for p in sorted((repo/'frontend/dist').rglob('*')) if p.is_file()]
    rows=[]
    for name in names:
        p=repo/name;s=p.stat();assert p.is_file() and not p.is_symlink() and s.st_nlink==1
        b=p.read_bytes();q=out/'backup/files'/name;q.parent.mkdir(parents=True,exist_ok=True);q.write_bytes(b)
        rows.append({'name':name,'target':str(p),'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest(),'mode':stat.S_IMODE(s.st_mode),'atime_ns':s.st_atime_ns,'mtime_ns':s.st_mtime_ns,'uid':s.st_uid,'gid':s.st_gid})
    m=out/'backup/metadata.json';m.write_text(json.dumps({'schema':'qqq.live.backup.v1','files':rows,'productionMutated':False},indent=2)+'\n')
    print(json.dumps({'state':'CAPTURED','files':len(rows),'metadataSHA256':hashlib.sha256(m.read_bytes()).hexdigest(),'path':str(out)}))
else: raise ValueError('MODE')
