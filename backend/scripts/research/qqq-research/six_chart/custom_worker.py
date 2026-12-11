"""A single preregistered custom entry job, isolated from all business processes."""
import os,json,sys,gzip
from pathlib import Path
from research import Research,ROOT,OUT,enc,sha,write,need
job=Path(sys.argv[1]);request=json.loads((job/'request.json').read_bytes());need(request['scope']=='END_2015_P0_A','CUSTOM_SCOPE')
r=Research();records=[]
for config in request['configs']:records.append(r.account(config,request['entry'],kind='CUSTOM_END'))
for row in records:
 if row['key'] and not (OUT/'raw'/(row['key']+'.json.gz')).exists():
  old=r.old[(row['config'],row['entry'],row['end'])];write(OUT/'raw'/(row['key']+'.json.gz'),(ROOT/'old-result'/old['blob']).read_bytes())
files={}
for p in sorted(OUT.rglob('*')):
 if p.is_file():b=p.read_bytes();files[str(p.relative_to(OUT))]={'bytes':len(b),'sha256':sha(b)}
write(OUT/'cohort.json',enc({'requestedEntry':request['entry'],'records':records,'scope':request['scope']}));b=(OUT/'cohort.json').read_bytes();files['cohort.json']={'bytes':len(b),'sha256':sha(b)}
from verify_delivery import verify_custom
write(OUT/'verification.json',enc(verify_custom(OUT,request,r)));b=(OUT/'verification.json').read_bytes();files['verification.json']={'bytes':len(b),'sha256':sha(b)}
write(OUT/'manifest.json',enc({'schema':'qqq.six.custom.v1','requestSHA256':sha(enc(request)),'files':files,'independentlyVerified':True,'formalFAccepted':False}))
for p in OUT.rglob('*'):
 if p.is_file():p.chmod(0o444)
for p in sorted([p for p in OUT.rglob('*') if p.is_dir()],key=lambda p:len(p.parts),reverse=True):p.chmod(0o555)
OUT.chmod(0o555)
print(json.dumps({'state':'CUSTOM_SEALED_READY','records':len(records),'manifestSHA256':sha((OUT/'manifest.json').read_bytes())}),flush=True)
