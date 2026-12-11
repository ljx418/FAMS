"""Read back the three real boundary probes without any additional HTTP."""
import sys,json,base64,hashlib
from pathlib import Path
from decimal import Decimal as D
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/paper_runtime')
from core import canonical,need
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_delta')
from qualify import basic,overlap_statistics
bundle=json.loads(sys.stdin.buffer.read(1024*1024));source=bundle['probes'];old={r['date']:r for r in bundle['SPY']};facts=[];overlap=[]
need(len(source)==3 and {(x['result']['request']['symbol'],x['result']['request']['kind']) for x in source}=={('SPY','price'),('QQQ','split'),('SPY','split')},'LIVE_PROBE_SET')
for item in source:
 result=item['result'];raw=base64.b64decode(item['rawBase64'],validate=True);need(result['state']=='RAW_CAPTURED_UNQUALIFIED' and result['httpStatus']==200 and hashlib.sha256(raw).hexdigest()==result['rawSHA256'] and len(raw)==result['receivedBytes'],'LIVE_RAW_IDENTITY');rows=json.loads(raw);req=result['request'];need(isinstance(rows,list),'LIVE_JSON_ARRAY')
 if req['kind']=='split':need(rows==[],'UNEXPECTED_LISTED_ACTION')
 else:
  need(len(rows)==5 and [r['date'] for r in rows]==sorted({r['date'] for r in rows}),'LIVE_PRICE_DATES')
  for r in rows:
   need(req['begin']<=r['date']<=req['end'] and r['date'] in old,'LIVE_REQUEST_WINDOW');v=basic(r);relative={k:abs(v[k]-D(old[r['date']][k]))/D(old[r['date']][k]) for k in v};need(max(relative.values())<=D('.005'),'LIVE_SPY_PRICE_CONFLICT');overlap.append({'date':r['date'],'relativeOHLC':{k:str(v) for k,v in relative.items()}})
 facts.append({'id':result['id'],'kind':req['kind'],'symbol':req['symbol'],'httpStatus':200,'bytes':len(raw),'rawSHA256':result['rawSHA256'],'rows':len(rows),'newFullHistoricalEntitlementClaimed':False})
out={'state':'REAL_BOUNDARIES_VALIDATED_RECENT_WINDOW_ONLY','facts':facts,'SPYOverlapStatistics':overlap_statistics(overlap),'HTTPObserved':3,'budgetSlotsChargedIncludingPreDNSDefect':4,'newHTTPFromThisReadback':0,'seedDataChanged':False,'bankActions':0};Path('/work/network-evidence.json').write_bytes(canonical(out));print(json.dumps(out))
