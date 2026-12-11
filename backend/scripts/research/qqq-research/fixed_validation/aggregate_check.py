"""Independent exact-rational checks of cohort counts and nearest-rank figure statistics."""
import sys,json,math
from fractions import Fraction as F
from pathlib import Path
from collections import defaultdict
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation')
from context import authority,ROOT,enc,sha,need,CONFIGS
from analyze import unpack

def main():
 m=authority()
 if '--staged' not in sys.argv:unpack()
 r=ROOT/'result'
 for n,v in {**m['fullResultIdentities'],**m['chartResultIdentities']}.items():
  b=(r/n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'AGGREGATE_INPUT_ID')
 rows=[json.loads(s) for s in (r/'task-index.jsonl').read_bytes().splitlines()];dashboard=json.loads((r/'dashboard.json').read_bytes());catalog=json.loads((r/'cohorts.json').read_bytes());cells=defaultdict(list);periods=defaultdict(list)
 for t in rows:
  if t['kind']=='MONTHLY_HORIZON':cells[t['config'],t['months'],int(t['actualEntry'][:4])].append(t);periods[t['config'],t['months']].append(t)
 def rank(values,numerator,denominator):
  arr=sorted(F(str(v)) for v in values);return None if not arr else arr[(len(arr)*numerator+denominator-1)//denominator-1]
 def same(a,b,label):need((a is None and b is None) or (a is not None and b is not None and abs(float(a)-float(b))<1e-12),label)
 for cell in dashboard['heatmap']:
  ts=cells[cell['config'],cell['months'],cell['year']];good=[t for t in ts if t['executionStatus'] in ('COMPLETE','NO_TRADE')];need(cell['scheduledN']==len(ts) and cell['completeN']==len(good),'HEAT_DENOMINATOR')
  for metric,out in [('cagr','cagrMedian'),('mdd','mddMedian')]:same(cell[out],rank([t['metrics'][metric] for t in good],1,2),'HEAT_NEAREST_RANK')
  need(cell['keys']==[t['key'] for t in good],'HEAT_SOURCE_ACCOUNTS')
 for dist in dashboard['distributions']:
  ts=periods[dist['config'],dist['months']];good=[t for t in ts if t['executionStatus'] in ('COMPLETE','NO_TRADE')];values=[F(t['metrics'][dist['metric']]) for t in good];need(dist['n']==len(good) and dist['scheduledN']==len(ts),'DISTRIBUTION_DENOMINATOR')
  if not values:need(dist['box'] is None,'CENSORED_DISTRIBUTION_NOT_ZERO')
  else:
   expected=[min(values),rank(values,1,4),rank(values,1,2),rank(values,3,4),max(values)]
   for a,b in zip(dist['box'],expected):same(a,b,'DISTRIBUTION_NEAREST_RANK')
 need(len(catalog)==601 and sum(map(len,catalog.values()))==7813,'ALL_COHORTS')
 for k,ts in catalog.items():
  need([t['config'] for t in ts]==CONFIGS,'COHORT_CONFIGS');entry,label=k.split('|');need(all(t['entry']==entry for t in ts),'COHORT_EXACT_ENTRY')
  for t in ts:need(t['completeHoldingPeriod']==(t['status'] in ('COMPLETE','NO_TRADE')),'COHORT_PARTIAL_NOT_COMPLETE')
 need(all(c['completeN']==0 and c['cagrMedian'] is None and c['mddMedian'] is None for c in dashboard['heatmap'] if c['months']==120),'120_MONTHS_NOT_CONTINUOUS_SUBSTITUTE')
 result={'state':'PASSED','heatCells':len(dashboard['heatmap']),'distributionGroups':len(dashboard['distributions']),'cohorts':len(catalog),'taskReferences':7813,'exactRationalNearestRank':True,'statusBasedCompleteness':True,'rolling120MonthEmptyNotZero':True,'additionalProfiles':0};(ROOT/'aggregate-receipt.json').write_bytes(enc(result));print(json.dumps(result),flush=True)

if __name__=='__main__':main()
