"""Known-data withholding recovery fixture; no new or invented market evidence."""
import sys,json
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/paper_runtime')
from core import *
from store import save_store
inp=json.loads(sys.stdin.buffer.read(4*1024*1024));data=inp['data'];sessions=inp['sessions'];paper=inp['paper'];state=new_state(paper,data,sessions);need(data['SPY'][-1]['date']=='2026-11-20','FIXTURE_SEED');data['SPY']=data['SPY'][:-1];state['dataVersion']=data_version(data);state['syntheticOnly']=True;state,report=observe(state,data,sessions,'2026-11-21T14:27:05Z');need(not report['dataFresh'],'WITHHELD_DAY');m=save_store(Path('/work/store'),state,data,sessions);out={'state':'KNOWN_DATA_WITHHELD_HF_RECOVERY_FIXTURE','syntheticOnly':True,'marketEvidenceAdded':False,'withheldSymbol':'SPY','withheldDate':'2026-11-20','campaignAnchorUnchanged':True,'storeVersionId':m['versionId']};Path('/work/result.json').write_bytes(canonical(out));print(json.dumps(out))
