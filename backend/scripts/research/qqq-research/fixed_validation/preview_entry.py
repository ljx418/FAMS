"""Only fixed Chromium blank probe or fixed read-only preview, never economic execution."""
import os,sys,json,hashlib,resource,runpy,subprocess,time
from pathlib import Path
R=Path('/work');repo=Path('/repo');b=(repo/'docs/audits/qqq-research/621_FIXED_VALIDATION_ATTEMPT_LEDGER.json').read_bytes();m=json.loads(b);job=os.environ.get('FAMS_QQQ_PREVIEW_JOB');sha=lambda b:hashlib.sha256(b).hexdigest()
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1-preview' and sha(b)==os.environ.get('FAMS_QQQ_PREVIEW_PIN')
assert m['state']=='C0_IMPLEMENTING' and m['owner']=='root' and m['C0Used']==1 and not m['halted429'] and m['networkHTTPMax']==0
assert m['previewReservation']['job']==job and m['previewReservation']['mode'] in ('probe','check')
for n,v in m['sourceIdentities'].items():
 raw=(repo/n).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256']
assert not Path('/proc/net/route').read_text().splitlines()[1:]
assert resource.getrlimit(resource.RLIMIT_AS)==(resource.RLIM_INFINITY,resource.RLIM_INFINITY)
(R/'manifest-at-dispatch.json').write_bytes(b)
os.sched_setaffinity(0,{min(os.sched_getaffinity(0))})
(R/'preview-profile.json').write_text(json.dumps({'profile':'offline-v1-preview','job':job,'virtualAddress':'unlimited','cpuAffinityCount':len(os.sched_getaffinity(0)),'noExternalRoutes':True})+'\n')
runpy.run_path('/repo/backend/scripts/research/qqq-research/fixed_validation/stage.py')
for n,v in m['browserDependencies'].items():
 raw=(R/n).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256']
if not (R/'node_modules').exists():(R/'node_modules').symlink_to(R/'browser-modules',target_is_directory=True)
assert os.readlink(R/'node_modules')=='/work/browser-modules'
if m['previewReservation']['mode']=='probe':
 # Financial entry must continue to reject this marker before reading economic input.
 sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation');from context import authority
 try:authority()
 except ValueError:pass
 else:raise ValueError('PREVIEW_FINANCIAL_BYPASS')
 code="""import fs from 'node:fs';import {launchBrowser} from '/repo/backend/scripts/research/qqq-research/sealed_product/browser.mjs';const b=await launchBrowser();try{const p=await b.newPage();await p.setContent('<title>QQQ isolated probe</title>');if(await p.title()!=='QQQ isolated probe')throw Error('TITLE');fs.writeFileSync('/work/probe.json',JSON.stringify({state:'PASSED',realBrowser:true,financialContextRejected:true}));console.log('FIXED_CHROMIUM_PROFILE_PROBE_PASSED')}finally{await b.close()}"""
 command=['/usr/bin/node','--input-type=module','-e',code]
else:
 # Refresh only changed UI assets in this private candidate copy, never sealed inputs.
 public=R/'result';base=(public/'preview-manifest.json').read_bytes();identity=m['previewBaseIdentity']
 assert len(base)==identity['bytes'] and sha(base)==identity['sha256']
 manifest=json.loads(base)
 for name,v in {**m['fullResultIdentities'],**m['chartResultIdentities']}.items():
  raw=(public/name).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256']
 for name,v in manifest['files'].items():
  raw=(public/name).read_bytes();assert len(raw)==v['bytes'] and sha(raw)==v['sha256']
 for name in ('preview_client.mjs','plot_options.mjs'):
  raw=(repo/'backend/scripts/research/qqq-research/fixed_validation'/name).read_bytes();target='assets/'+name;(public/target).write_bytes(raw);manifest['files'][target]={'bytes':len(raw),'sha256':sha(raw)}
 raw=(repo/'backend/scripts/research/qqq-research/fixed_validation/preview_patch.css').read_bytes();target='assets/preview_patch.css';(public/target).write_bytes(raw);manifest['files'][target]={'bytes':len(raw),'sha256':sha(raw)}
 html=(public/'preview.html').read_text();needle='</head>';assert html.count(needle)==1;html=html.replace(needle,'<link rel="stylesheet" href="assets/preview_patch.css"></head>');raw=html.encode();(public/'preview.html').write_bytes(raw);manifest['files']['preview.html']={'bytes':len(raw),'sha256':sha(raw)}
 (public/'preview-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
 command=['/usr/bin/node','/repo/backend/scripts/research/qqq-research/fixed_validation/browser_checks.mjs']
with (R/'preview.stdout').open('x') as out,(R/'preview.stderr').open('x') as err:
 result=subprocess.run(command,stdout=out,stderr=err)
print((R/'preview.stdout').read_text(),flush=True)
if result.returncode:raise SystemExit(result.returncode)
if m['previewReservation']['mode']=='probe':time.sleep(10)  # Keep this specific scope live for host resource witness.
