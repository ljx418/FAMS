"""720 small immutable per-job store; no shared DB/head pointer or host writes."""
import json,hashlib
from pathlib import Path,PurePosixPath
from core import canonical,digest,need,journal_check,SCHEMA
FILES={'data/QQQ.jsonl','data/SPY.jsonl','sessions.jsonl','state.json'}
def sha(b):return hashlib.sha256(b).hexdigest()
def payloads(state,data,sessions):
 return {'state.json':canonical(state),'sessions.jsonl':b''.join(canonical(x) for x in sessions),**{'data/'+s+'.jsonl':b''.join(canonical(x) for x in data[s]) for s in ('QQQ','SPY')}}
def load_store(root,expected_manifest):
 root=Path(root);b=(root/'manifest.json').read_bytes();need(sha(b)==expected_manifest,'PARENT_MANIFEST_HASH');m=json.loads(b);need(m['schema']==SCHEMA and set(m['files'])==FILES,'STORE_SCHEMA');need(digest({k:v for k,v in m.items() if k!='versionId'})==m['versionId'],'STORE_VERSION_ID')
 actual={str(x.relative_to(root)) for x in root.rglob('*') if x.is_file()};need(actual==FILES|{'manifest.json'},'UNEXPECTED_STORE_FILE')
 for name,meta in m['files'].items():
  p=root/name;need(not p.is_symlink() and p.is_file(),'STORE_LINK');b=p.read_bytes();need(sha(b)==meta['sha256'] and len(b)==meta['bytes'],'STORE_FILE_HASH')
 state=json.loads((root/'state.json').read_bytes());need(m['dataVersion']==state['dataVersion'] and m['syntheticOnly']==state['syntheticOnly'],'STORE_STATE_IDENTITY');journal_check(state['journal']);data={s:[json.loads(x) for x in (root/('data/'+s+'.jsonl')).read_bytes().splitlines()] for s in ('QQQ','SPY')};sessions=[json.loads(x) for x in (root/'sessions.jsonl').read_bytes().splitlines()]
 return state,data,sessions,m
def save_store(root,state,data,sessions,parent=None):
 root=Path(root);root.mkdir();payload=payloads(state,data,sessions);files={n:{'sha256':sha(b),'bytes':len(b)} for n,b in payload.items()}
 if parent and files==parent['files']:m=parent
 else:
  m={'schema':SCHEMA,'files':files,'parentVersionId':parent['versionId'] if parent else None,'dataVersion':state['dataVersion'],'syntheticOnly':state['syntheticOnly']};m['versionId']=digest(m)
 for name,b in payload.items():
  p=root/name;p.parent.mkdir(exist_ok=True,parents=True)
  with p.open('xb') as f:f.write(b)
 with (root/'manifest.json').open('xb') as f:f.write(canonical(m))
 # Readback happens before any success return; parent is read-only and untouched.
 load_store(root,sha((root/'manifest.json').read_bytes()))
 for p in root.rglob('*'):
  if p.is_file():p.chmod(0o444)
 for p in sorted([p for p in root.rglob('*') if p.is_dir()],reverse=True):p.chmod(0o555)
 root.chmod(0o555)
 return m
