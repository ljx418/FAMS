"""Offline figures: sealed account metrics, complete denominators, explicit grouping."""
import json,math,gzip,sys
from collections import Counter,defaultdict
from pathlib import Path
from research import ROOT,OUT,CONFIGS,load,write,enc,sha,need
FIELDS=['total_return','cagr','mdd','final_total_nav','net_profit_usd','max_observed_underwater_sessions','max_observed_underwater_calendar_days','unrecovered_episodes','sharpe_rf0','sortino_mar0','calmar','slippage_cost_usd','mean_equity_exposure','natural_days','n_sessions']
def quant(v,q):return sorted(v)[max(0,math.ceil(len(v)*q)-1)] if v else None
def build():
 index=load(OUT/'index.json');groups=defaultdict(list)
 for r in index['records']:
  if r['kind'] in ('LEGACY_MONTHLY','TEN_YEAR_MONTHLY'):groups[(r['config'],r['months'],int(r['entry'][:4]))].append(r)
 heat=[]
 for (c,m,y),rows in sorted(groups.items()):
  good=[r for r in rows if r['key']];cg=[float(r['metrics']['cagr']) for r in good if r['metrics'].get('cagr') is not None];dd=[float(r['metrics']['mdd']) for r in good if r['metrics'].get('mdd') is not None]
  heat.append({'config':c,'months':m,'year':y,'completeN':len(good),'scheduledN':len(rows),'statuses':dict(Counter(r['status'] for r in rows)),'cagrMedian':quant(cg,.5),'cagrWorst':min(cg) if cg else None,'mddMedian':quant(dd,.5),'mddWorst':min(dd) if dd else None,'keys':[r['key'] for r in good]})
 dist=[]
 for c in CONFIGS:
  for m in (12,24,36,120):
   rs=[r for r in index['records'] if r['kind'] in ('LEGACY_MONTHLY','TEN_YEAR_MONTHLY') and r['config']==c and r['months']==m]
   for metric in ('cagr','mdd'):
    values=[float(r['metrics'][metric]) for r in rs if r['key'] and r['metrics'].get(metric) is not None]
    dist.append({'config':c,'months':m,'metric':metric,'n':len(values),'scheduledN':len(rs),'statuses':dict(Counter(r['status'] for r in rs)),'box':None if not values else [min(values),quant(values,.25),quant(values,.5),quant(values,.75),max(values)]})
 def light(r):return {k:v for k,v in r.items() if k!='metrics'}|({'metrics':{k:r['metrics'].get(k) for k in FIELDS}} if r.get('metrics') else {})
 primary=[light(r) for r in index['records'] if r['kind']=='PRIMARY_TEN_YEAR'];annual=[light(r) for r in index['records'] if r['kind']=='ANNUAL_TO_END']
 dashboard={k:v for k,v in index.items() if k!='records'};dashboard.update(primary=primary,annual=annual,heatmap=heat,distributions=dist,legacySummary=load(ROOT/'old-result/summary.json'),scopeCounts=dict(Counter(r['status'] for r in index['records'])),records=len(index['records']),horizons=[12,24,36,120],overlapWarning='重叠起点不是独立试验；不提供显著性或正式晋升。',holdingsScope='策略资产层QQQ/SPY及现金/应收，不编造ETF成分股历史权重。')
 write(OUT/'dashboard.json',enc(dashboard));files={}
 for p in sorted(OUT.rglob('*')):
  if p.is_file():b=p.read_bytes();files[str(p.relative_to(OUT))]={'bytes':len(b),'sha256':sha(b)}
 write(OUT/'manifest.json',enc({'schema':'qqq.six.manifest.v1','files':files,'sourceResultSHA256':'57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e','formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False,'noValidationOpened':True}));print(json.dumps({'state':'SIX_FIGURES_DATA_READY','records':len(index['records']),'primaryComplete':sum(bool(r['key']) for r in primary),'payloadFiles':len(files),'manifestSHA256':sha((OUT/'manifest.json').read_bytes())}),flush=True)
if __name__=='__main__':build()
