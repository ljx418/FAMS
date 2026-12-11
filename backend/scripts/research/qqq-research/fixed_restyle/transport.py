"""Host stdlib byte transport only. Never imports application modules or dotenv."""
from pathlib import Path
import sys, os, json, hashlib, tarfile, io
repo = Path(__file__).resolve().parents[5]
docs = repo/'docs/audits/qqq-research'
ledger = docs/'647_LAYOUT_REPAIR_ATTEMPT_LEDGER.json'
sha = lambda b: hashlib.sha256(b).hexdigest()
def meta(p):
    assert p.is_file() and not p.is_symlink() and p.stat().st_nlink == 1
    b = p.read_bytes()
    return {'bytes':len(b), 'sha256':sha(b)}
if sys.argv[1] == 'freeze':
    m = json.loads(ledger.read_bytes())
    assert m['state'] == 'CONTRACT_PRE_REVIEW' and m['C0'] == 0
    prior = json.loads((docs/'631_FIXED_PRODUCT_ATTEMPT_LEDGER.json').read_bytes())
    m['frontendSnapshot'] = {n:meta(repo/n) for n in prior['frontendSnapshot']}
    dependencies = {}
    for root, dirs, files in os.walk(repo/'frontend/node_modules', followlinks=False):
        dirs[:] = [n for n in dirs if n != '.bin' and not (Path(root)/n).is_symlink()]
        for n in files:
            p = Path(root)/n
            if not p.is_symlink(): dependencies[str(p.relative_to(repo))] = meta(p)
    assert sum(x['bytes'] for x in dependencies.values()) < 600*1024**2
    m['dependencies'] = dependencies
    m['sourceIdentities'] = {str(p.relative_to(repo)):meta(p) for p in Path(__file__).parent.iterdir() if p.is_file()}
    for n in ['app_integration/accepted-app-adapter.mjs','deployment_v2/adapter.mjs','feedback_revision/adapter.mjs']:
        p = repo/'backend/scripts/research/qqq-research'/n
        m['sourceIdentities'][str(p.relative_to(repo))] = meta(p)
    m.update(state='C0_IMPLEMENTING', C0=1, job='qqq-layout-restyle-build-20261120a', packetManifestSHA256='894bbe7c0107de285140921723f39bdb90994902cecff05ccb0feebf272b71bc', resources={'memoryMax':'2GiB','swap':0,'CPU':'1','timeoutSeconds':3600,'candidateHTTP':'127.0.0.1:4399 (GET/HEAD static + exact read-only QQQ upstream4193)','browser':'one owned headless instance, exits finally; native screenshots/TMPDIR','cleanup':'close only owned candidate server/browser, retain artifacts'},preReviewSHA256='2a886fe36a2fd759f7da042747c2b6ad6e4f9083a880371eddf394c31a9ea017')
    ledger.write_text(json.dumps(m,indent=2)+'\n')
    print(json.dumps({'state':m['state'],'sources':len(m['frontendSnapshot']),'dependencies':len(dependencies),'dependencyBytes':sum(x['bytes'] for x in dependencies.values())}))
elif sys.argv[1] == 'stream':
    m = json.loads(ledger.read_bytes())
    assert m['state']=='C0_IMPLEMENTING' and m['C0']==1
    with tarfile.open(fileobj=sys.stdout.buffer,mode='w|') as archive:
        for name,v in {**m['frontendSnapshot'],**m['dependencies']}.items():
            p=repo/name; b=p.read_bytes()
            assert len(b)==v['bytes'] and sha(b)==v['sha256'],name
            item=tarfile.TarInfo(name);item.size=len(b);item.mode=p.stat().st_mode&0o700
            archive.addfile(item,io.BytesIO(b))
else: raise ValueError('MODE')
