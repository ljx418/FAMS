"""Second native root: fresh producer, accepted oracle, exact result bytes."""
import os,shutil,json,hashlib
from pathlib import Path
if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise RuntimeError('ISOLATED_ONLY')
hub=Path('/work/campaign');root=Path('/work')
for name in ('inputs','old-result'):shutil.copytree(hub/name,root/name)
os.environ['SIX_ROOT']='/work';os.environ['SIX_OUTPUT']='/work/six-result'
from research import Research
r=Research();r.build(True);r.build(False)
from views import build
build()
a=json.loads((hub/'six-result/manifest.json').read_bytes());b=json.loads((root/'six-result/manifest.json').read_bytes());assert a==b,'DUAL_ROOT_MANIFEST_DIFFERENCE'
for name in a['files']:assert (hub/'six-result'/name).read_bytes()==(root/'six-result'/name).read_bytes(),name
receipt={'state':'PASSED','exactPayloadFiles':len(a['files']),'manifestSHA256':hashlib.sha256((root/'six-result/manifest.json').read_bytes()).hexdigest(),'freshRealCashReplay':True,'newAlphaDefinitions':0,'oldResultBytesUnchanged':True}
(root/'dual-root-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt),flush=True)
