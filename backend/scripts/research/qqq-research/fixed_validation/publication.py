"""Package verified research bytes, then independently read them in a fresh sandbox."""
import sys,json,hashlib,tarfile,gzip
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation')
from context import authority,need,sha,enc,ROOT

def unpack():
 total=0;seen=set()
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
  for item in archive:
   p=Path(item.name)
   need(not p.is_absolute() and '..' not in p.parts and p.parts[0] in ('result','evidence','source','docs','manifest.json'),'PUBLICATION_PATH')
   if item.isdir():continue
   need(item.isfile() and item.name not in seen,'PUBLICATION_TYPE_OR_DUPLICATE');seen.add(item.name)
   total+=item.size;need(total<=2*1024**3,'PUBLICATION_SIZE')
   dest=ROOT/'publication'/p;need(not dest.exists(),'PUBLICATION_COLLISION');dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(archive.extractfile(item).read())

def check(m,folder):
 result=folder/'result'
 for n,v in {**m['fullResultIdentities'],**m['chartResultIdentities']}.items():
  b=(result/n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'TRUSTED_RESULT:'+n)
 for n,v in m['sourceIdentities'].items():
  b=(folder/'source'/n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'PUBLICATION_SOURCE:'+n)
 index=json.loads((result/'index.json').read_bytes());need(index['taskRecords']==7813 and index['canonicalAccounts']==6864 and index['newHTTP']==0,'FINAL_DENOMINATOR')
 rows=[json.loads(s) for s in (result/'canonical-index.jsonl').read_bytes().splitlines()]
 for i,meta in enumerate(rows):
  need(sha((result/'raw'/meta['path']).read_bytes())==meta['sha256'],'FINAL_RAW_HASH')
  b=(result/meta['projectedPath']).read_bytes();need(sha(b)==meta['projectedSHA256'],'FINAL_VIEW_HASH')
  a=json.loads(gzip.decompress(b));need(all('2016-01-01'<=p['date']<='2025-12-31' for p in a['points']),'FINAL_NO_FUTURE_PRICES')
  if (i+1)%1000==0:print(json.dumps({'phase':'PUBLICATION_ACCOUNT_READBACK','accounts':i+1}),flush=True)
 preview=json.loads((result/'preview-manifest.json').read_bytes())
 for n,v in preview['files'].items():
  b=(result/n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'FINAL_PREVIEW_HASH')
 need(len(list((result/'figures').glob('*.svg')))==72,'FINAL_SVG_COUNT')
 for n in ('replay','aggregate','browser','controls'):
  receipt=json.loads((folder/'evidence'/n/'receipt.json').read_bytes());need(receipt['state']=='PASSED','FINAL_RECEIPT:'+n)
 need((result/'research-report.md').read_bytes()==(folder/'docs/624_FIXED_VALIDATION_RESEARCH_REPORT.md').read_bytes(),'REPORT_PUBLICATION_PARITY')
 return {'taskRecords':7813,'canonicalAccounts':6864,'sixFigureSVGs':72,'allRawAndProjectedHashes':True,'allPointDatesWithinValidationWindow':True,'formalF':False,'newHTTP':0,'feesUSD':0}

def main():
 m=authority();unpack();folder=ROOT/'publication'
 if len(sys.argv)==3 and sys.argv[1]=='readback':
  b=(folder/'manifest.json').read_bytes();need(sha(b)==sys.argv[2],'ROOT_PINNED_PUBLICATION_MANIFEST');manifest=json.loads(b)
  actual={str(p.relative_to(folder)) for p in folder.rglob('*') if p.is_file() and p!=folder/'manifest.json'}
  need(actual==set(manifest['files']),'READBACK_EXACT_FILE_SET')
  for n,v in manifest['files'].items():
   b=(folder/n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'READBACK_HASH:'+n)
  proof=check(m,folder);proof.update(state='PASSED',files=len(actual),manifestSHA256=sys.argv[2],freshNativeRoot=True)
  (ROOT/'readback.json').write_bytes(enc(proof));print(json.dumps(proof),flush=True)
 else:
  need(len(sys.argv)==1,'PUBLICATION_COMMAND');proof=check(m,folder)
  files={}
  for p in sorted(folder.rglob('*')):
   if p.is_file():
    b=p.read_bytes();files[str(p.relative_to(folder))]={'bytes':len(b),'sha256':sha(b)}
  manifest={'schema':'qqq.fixed.validation.publication.v1','stage':m['stage'],'attempt':'C0','inputManifestSHA256':'e150521daf3c121523cd67c66f29072bda82ce53fff08e226f20dc87aa4a26d6','files':files,'scope':'Fixed research and isolated six-figure preview; no live FAMS deployment','proof':proof}
  b=enc(manifest);(folder/'manifest.json').write_bytes(b)
  (ROOT/'publication-receipt.json').write_bytes(enc({'state':'PASSED','files':len(files),'manifestSHA256':sha(b),**proof}));print(json.dumps({'state':'SEALED','files':len(files),'manifestSHA256':sha(b)}),flush=True)

if __name__=='__main__':main()
