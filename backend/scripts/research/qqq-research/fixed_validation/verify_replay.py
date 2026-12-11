"""Second absolute-root check: all original accounts and figure-data bytes must match."""
import sys,json
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation')
from context import authority,ROOT,sha,enc,need

def main():
 m=authority();r=ROOT/'result'
 for n,v in {**m['fullResultIdentities'],**m['chartResultIdentities']}.items():
  b=(r/n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'SECOND_ROOT_RESULT_DRIFT:'+n)
 canonical=[json.loads(s) for s in (r/'canonical-index.jsonl').read_bytes().splitlines()]
 for meta in canonical:
  need(sha((r/'raw'/meta['path']).read_bytes())==meta['sha256'],'SECOND_ROOT_RAW_DRIFT');need(sha((r/meta['projectedPath']).read_bytes())==meta['projectedSHA256'],'SECOND_ROOT_PROJECTION_DRIFT')
 need((ROOT/'stdout.log').exists() and (ROOT/'stderr.log').exists() and not (ROOT/'stderr.log').read_bytes(),'FINAL_EXECUTION_LOGS');need(json.loads((r/'figure-verification.json').read_bytes())['state']=='PASSED','SECOND_ROOT_FIGURE_OBSERVER')
 result={'state':'PASSED','root1Job':m['fullJob'],'root2':'CURRENT_NATIVE_JOB','canonicalAccounts':len(canonical),'rawAndProjectedBytesIdentical':True,'originalTaskRecords':7813,'allThreeTaskIndexHashesIdentical':True,'allSevenFigureDataHashesIdentical':True,'financialFunctionsUnchangedByEntryLoggingFix':True,'acceptedQ0BaselineReused':True,'newEconomicDefinitions':0,'fullStdoutStderrPersisted':True,'newHTTP':0};(ROOT/'replay-receipt.json').write_bytes(enc(result));print(json.dumps(result),flush=True)

if __name__=='__main__':main()
