from pathlib import Path
import os,sys,tarfile,json,hashlib,stat,shutil,subprocess
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
root=Path('/work');total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
 for item in archive:
  p=Path(item.name);assert not p.is_absolute() and '..' not in p.parts and p.parts[0]=='backup'
  if item.isdir():continue
  assert item.isfile();total+=item.size;assert total<128*1024**2
  q=root/p;assert not q.exists();q.parent.mkdir(parents=True,exist_ok=True);q.write_bytes(archive.extractfile(item).read())
m=json.loads((root/'backup/metadata.json').read_bytes());dest=root/'restore-proof';dest.mkdir();count=0
for row in m['files']:
 p=dest/row['name']
 if row.get('existed') is False:
  assert not p.exists();continue
 b=(root/'backup/files'/row['name']).read_bytes();assert len(b)==row['bytes'] and hashlib.sha256(b).hexdigest()==row['sha256'];p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b);p.chmod(row['mode']);os.utime(p,ns=(row['atime_ns'],row['mtime_ns']));s=p.stat();assert s.st_mtime_ns==row['mtime_ns'] and stat.S_IMODE(s.st_mode)==row['mode'];count+=1
script="""import assert from 'node:assert/strict';import {assertBefore,assertOwnedNew} from '/repo/backend/scripts/research/qqq-research/weights_interaction/publication_guards.mjs';const patch={beforeExists:false,after:'a'},own={ino:1,dev:2,uid:1000},actual={regular:true,nlink:1,sha256:'a',ino:1,dev:2,uid:1000};assert(assertBefore(patch,null));assert.throws(()=>assertBefore(patch,actual));assert(assertOwnedNew(patch,own,actual));for(const changes of [{ino:3},{dev:4},{uid:1001},{uid:undefined},{ino:undefined},{dev:undefined},{sha256:'foreign'},{regular:false},{nlink:2}])assert.throws(()=>assertOwnedNew(patch,own,{...actual,...changes}));console.log('ABSENT_AND_FOREIGN_GUARDS_PASSED');"""
p=subprocess.run(['node','--input-type=module','-e',script],capture_output=True,text=True);(root/'guards.stdout').write_text(p.stdout);(root/'guards.stderr').write_text(p.stderr);assert p.returncode==0,p.stderr
(root/'proof.json').write_text(json.dumps({'state':'PASSED','restoredPhysicalFiles':count,'absentTargets':1,'newFileBeforeAbsenceAndForeignOwnershipGuards':True,'contentModeAndNanosecondTimestampsRestored':True,'productionMutation':False},indent=2)+'\n');print((root/'proof.json').read_text())
