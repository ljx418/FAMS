"""Independent raw/view checks, fixed descriptive gates and six-figure data exports."""
import sys,json,gzip,tarfile,math,importlib.util
from pathlib import Path
from collections import Counter,defaultdict
from fractions import Fraction as F
from functools import lru_cache
from types import SimpleNamespace
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation')
from context import authority,enc,sha,need,ROOT,CONFIGS

RULES={
 'Q0':'起投开盘买入最大可负担整数份QQQ，分红留现金，预定到期收盘清仓。',
 'Q1':'每月末收盘高于SMA200配置100%QQQ，否则现金；下一交易日开盘执行。',
 'Q2':'每月末高于SMA200的101%入场，低于99%退出，带内保留状态；初始现金。',
 'Q3':'Q1趋势过滤，20日样本波动年化，目标15%，权重上限100%；每月末再平衡。',
 'S0':'完整因果历史高点H回撤30%至70%，每5百分点买初始本金10%，最多90%；低点每反弹20%卖剩余15%；收复H退出，单轮不重启。',
 'S1':'沿S0生命周期；回撤15/20/25%各买5%，30/35/40%各买10%，45%买5%，最多50%；同反弹卖档及H恢复退出。',
 'S2':'H回撤10/20%买初始本金16.1304/9.5588%；相对含滑点成本涨20%卖60%，涨35%清仓；首次止盈取消余档，单轮不重启。',
 'CASH':'零息美元现金对照，不消费证券价格。',
 'STATIC_0256892_BH':'起投25.6892%本金买QQQ，余款现金，不再平衡，分红留现金。',
 'STATIC_0256892_M':'每月末恢复QQQ目标权重25.6892%，下一开盘按整数/成本约束执行。',
 'STATIC_050_M':'每月末恢复QQQ目标权重50%，原趋势臂统一资格静态对照。',
 'STATIC_090_M':'每月末恢复QQQ目标权重90%，原S0资格静态对照。',
 'SPY_BH':'起投全仓买最大可负担整数份SPY，分红留现金，预定到期收盘清仓。'}

def write(path,v):Path(path).write_bytes(enc(v))
def read(path):return json.loads(Path(path).read_bytes())
def unpack():
 total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for item in t:
   p=Path(item.name);need(item.isfile() and not p.is_absolute() and '..' not in p.parts and p.parts[0]=='result','RESULT_INPUT_PATH');total+=item.size;need(total<=4*1024**3,'RESULT_INPUT_SIZE');dest=ROOT/p;need(not dest.exists(),'RESULT_DUPLICATE');dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(t.extractfile(item).read())

def quant(v,p):return sorted(v)[max(0,math.ceil(len(v)*p)-1)] if v else None
def finite(v):return v is not None and math.isfinite(float(v))
def negative(fn,label):
 try:fn()
 except (ValueError,AssertionError,KeyError,TypeError):return label
 raise AssertionError('NEGATIVE_ACCEPTED:'+label)

def points_against_ledger(raw,view):
 a=raw['account'];need(len(view['points'])==len(a['daily'])+1,'VIEW_DAILY_COUNT');first=view['points'][0];need(first['phase']=='INITIAL_CASH' and F(first['nav'])==5000 and not first['holdings'],'INITIAL_CASH');peak=F(5000)
 for p,d in zip(view['points'][1:],a['daily']):
  need(p['date']==d['date'] and p['phase']=='CLOSE' and '2016-01-01'<=p['date']<='2025-12-31','VIEW_DATE');nav,cash,sec,recv=map(F,[d['total_nav'],d['cash'],d['securities'],d['receivable']]);need(cash+sec+recv==nav and nav>0,'VIEW_COMPONENTS');peak=max(peak,nav)
  for field,expected in [('nav',nav),('cash',cash),('securities',sec),('receivable',recv)]:need(F(p[field])==expected,'RAW_VIEW_MONEY')
  for field,expected in [('cumulativeReturn',nav/5000-1),('drawdown',nav/peak-1),('equityWeight',sec/nav),('cashWeight',cash/nav),('receivableWeight',recv/nav)]:need(abs(float(p[field])-float(expected))<1e-9,'VIEW_DERIVED_VALUE')
  need(abs(p['equityWeight']+p['cashWeight']+p['receivableWeight']-1)<1e-9,'WEIGHT_SUM');holdings=p['holdings'];need(len(holdings)==int(d['shares']>0),'ACTUAL_HOLDING_SET')
  if holdings:
   h=holdings[0];need(h['symbol']==a['symbol'] and h['name'] and h['shares']==d['shares'] and F(h['value'])==sec and abs(float(h['weight'])-float(sec/nav))<1e-9,'ACTUAL_HOLDING_IDENTITY')
 return len(a['daily'])

def paired_gates(rows,primary):
 groups={(c,h):[r for r in rows if r['config']==c and r.get('months')==h and r['completeHoldingPeriod']] for c in CONFIGS for h in (12,24,36)};out=[];primary={r['config']:r for r in primary}
 for c in ('Q1','Q2','Q3','S0','S1','S2'):
  control='STATIC_090_M' if c=='S0' else 'STATIC_0256892_M' if c=='S2' else 'STATIC_050_M';terms=[]
  for h in (12,24,36):
   a=groups[c,h];b={r['actualEntry']:r for r in groups['Q0',h]};s={r['actualEntry']:r for r in groups[control,h]};need(len(a)==len(b)==len(s),'PAIRED_COMPLETE_DENOMINATOR');pairs=[(r,b[r['actualEntry']],s[r['actualEntry']]) for r in a];cg=[float(x['metrics']['cagr'])-float(y['metrics']['cagr']) for x,y,z in pairs];static=[float(x['metrics']['cagr'])-float(z['metrics']['cagr']) for x,y,z in pairs];mdda=quant([abs(float(x['metrics']['mdd'])) for x,y,z in pairs],.5);mddb=quant([abs(float(y['metrics']['mdd'])) for x,y,z in pairs],.5);risk={}
   for field in ('sharpe_rf0','sortino_mar0'):
    diffs=[float(x['metrics'][field])-float(y['metrics'][field]) for x,y,z in pairs if finite(x['metrics'].get(field)) and finite(y['metrics'].get(field))];risk[field]={'finitePairs':len(diffs),'expectedPairs':len(pairs),'medianDifference':quant(diffs,.5),'completeFinite':len(diffs)==len(pairs)}
   riskpass=any(v['completeFinite'] and v['medianDifference'] is not None and v['medianDifference']>0 for v in risk.values());passed=len(pairs)>=12 and mdda<=.8*mddb and quant(cg,.5)>=-.02 and riskpass and quant(static,.5)>=0
   terms.append({'months':h,'pairs':len(pairs),'candidateMedianAbsMDD':mdda,'Q0MedianAbsMDD':mddb,'cagrDifferenceMedian':quant(cg,.5),'cagrDifferenceQ25':quant(cg,.25),'staticComparator':control,'staticCagrDifferenceMedian':quant(static,.5),'riskDifferences':risk,'primaryPeriodPass':passed,'staticTimingSupport':quant(static,.5)>=0})
  am,bm=primary[c]['metrics'],primary['Q0']['metrics'];continuousRisk=(abs(float(am['mdd']))<=.8*abs(float(bm['mdd'])) or float(am['cvar95'])<=.8*float(bm['cvar95']));retention=float(am['cagr'])>=.8*float(bm['cagr']) if float(bm['cagr'])>0 else float(am['cagr'])>=float(bm['cagr']);passed=sum(t['primaryPeriodPass'] for t in terms)>=2 and all(t['cagrDifferenceQ25']>=-.05 for t in terms) and continuousRisk and retention
  out.append({'config':c,'terms':terms,'continuousRiskImprovement':continuousRisk,'continuousCagrRetention':retention,'primaryDescriptiveGate':passed,'robustnessGate':'NOT_RUN_OUTSIDE_FIXED13_SCOPE','promotionAccepted':False,'interpretation':'PRIMARY_DESCRIPTIVE_ONLY_PENDING_REGISTERED_ROBUSTNESS' if passed else 'DOES_NOT_PASS_ALL_PRIMARY_DESCRIPTIVE_REQUIREMENTS'})
 return out

def benchmark_comparisons(root,rows,index):
 """Original paired benchmarks and capture/risk statistics, with no significance claims."""
 from adapter import Runtime as MetricsRuntime
 @lru_cache(maxsize=16)
 def account(key):return json.loads(gzip.decompress((root/'raw'/(key+'.json.gz')).read_bytes()))['account']
 baseline=next(r for r in rows if r['config']=='Q0' and r['kind']=='CONTINUOUS_2016_2025');ds=[r['date'] for r in account(baseline['key'])['daily']];ledger=read('/repo/docs/audits/qqq-research/475_REAL_RESEARCH_INPUTS_PROFILES_ATTEMPT_LEDGER.json');ctx=SimpleNamespace(ledger=ledger,rhash=index['inputReceiptSHA256'],ds=ds,monthends=set(),next_session=lambda d:None);runtime=MetricsRuntime(ctx)
 lookup={(r['config'],r['actualEntry'],r['actualEnd']):r for r in rows if r['completeHoldingPeriod']};n=0;primary=[]
 with (root/'benchmark-comparisons.jsonl').open('xb') as f:
  for r in rows:
   c=r['config']
   if c not in ('Q1','Q2','Q3','S0','S1','S2') or not r['completeHoldingPeriod'] or not (r.get('months') in (12,24,36) or r['kind']=='CONTINUOUS_2016_2025'):continue
   controls=['STATIC_0256892_M','STATIC_050_M','STATIC_090_M'] if c.startswith('Q') else ['STATIC_090_M' if c=='S0' else 'STATIC_050_M' if c=='S1' else 'STATIC_0256892_M']
   for control in ['Q0',*controls]:
    peer=lookup[control,r['actualEntry'],r['actualEnd']];a,b=account(r['key']),account(peer['key']);comparison=runtime.metrics.compare(a,b);proof=runtime.oracle.benchmark(a,b,comparison);out={'taskId':r['taskId'],'config':c,'benchmark':control,'entry':r['actualEntry'],'end':r['actualEnd'],'months':r.get('months'),'candidateKey':r['key'],'benchmarkKey':peer['key'],'metrics':comparison,'proof':proof,'significanceClaim':False};f.write(enc(out));n+=1
    if r['kind']=='CONTINUOUS_2016_2025':primary.append(out)
   if n and n%250==0:print(json.dumps({'phase':'PAIRED_BENCHMARKS_OBSERVED','comparisons':n}),flush=True)
 write(root/'primary-benchmark-comparisons.json',primary);return n

def main():
 m=authority()
 if '--staged' not in sys.argv:unpack()
 root=ROOT/'result'
 for n,v in m['fullResultIdentities'].items():
  b=(root/n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'FULL_RESULT_IDENTITY')
 index=read(root/'index.json');rows=[json.loads(s) for s in (root/'task-index.jsonl').read_bytes().splitlines()];canonical=[json.loads(s) for s in (root/'canonical-index.jsonl').read_bytes().splitlines()];need(len(rows)==7813 and len(canonical)==index['canonicalAccounts'],'TASK_EXACT_SET');need(dict(Counter(r['executionStatus'] for r in rows))==index['statusCounts'],'STATUS_COUNTS')
 spec=importlib.util.spec_from_file_location('_accepted_figure_observer','/repo/backend/scripts/research/qqq-research/six_chart/verify_delivery.py');observer=importlib.util.module_from_spec(spec);spec.loader.exec_module(observer);pointcount=0;controls=[];sample=None
 for i,meta in enumerate(canonical):
  rb=(root/'raw'/meta['path']).read_bytes();vb=(root/meta['projectedPath']).read_bytes();need(sha(rb)==meta['sha256'] and sha(vb)==meta['projectedSHA256'],'CANONICAL_BYTES');raw=json.loads(gzip.decompress(rb));view=json.loads(gzip.decompress(vb));need(sha(enc(raw['account']))==meta['accountSHA256'] and raw['economicKey']==view['key']==meta['key'],'CANONICAL_ACCOUNT_BINDING');need(raw['proof']['fractionLedger']['verdict']=='INDEPENDENT_FRACTION_EVENT_RECONSTRUCTION_PASSED' and raw['proof']['policyAndOrders']['verdict']=='INDEPENDENT_POLICY_ORDER_QUANTITY_PASSED','INDEPENDENT_FINANCE_PROOF');pointcount+=points_against_ledger(raw,view)
  if meta['completeHoldingPeriod']:observer.observe(view)
  else:need(view['status']=='CENSORED' and view['end'] is None and view['metrics']['complete_account_metrics'] is None and not any(f['tag']=='PREPLANNED_EXIT' for f in view['fills']),'CENSORED_NOT_COMPLETE')
  if sample is None and meta['completeHoldingPeriod']:sample=(raw,view)
  if (i+1)%250==0:print(json.dumps({'phase':'FIGURE_OBSERVER','accounts':i+1,'points':pointcount}),flush=True)
 import copy
 raw,view=sample;bad=copy.deepcopy(view);bad['points'][1]['cashWeight']+=.1;controls.append(negative(lambda:points_against_ledger(raw,bad),'incorrect weight'))
 bad=copy.deepcopy(view);bad['points'][1]['date']='2026-01-02';controls.append(negative(lambda:points_against_ledger(raw,bad),'future or mismatched holding point'))
 groups=defaultdict(list)
 for r in rows:
  if r['kind']=='MONTHLY_HORIZON':groups[r['config'],r['months'],int(r['actualEntry'][:4])].append(r)
 heat=[];dist=[]
 for (c,h,y),rs in sorted(groups.items()):
  good=[r for r in rs if r['completeHoldingPeriod']];cg=[float(r['metrics']['cagr']) for r in good];dd=[float(r['metrics']['mdd']) for r in good];heat.append({'config':c,'months':h,'year':y,'completeN':len(good),'scheduledN':len(rs),'statuses':dict(Counter(r['executionStatus'] for r in rs)),'cagrMedian':quant(cg,.5),'cagrWorst':min(cg) if cg else None,'mddMedian':quant(dd,.5),'mddWorst':min(dd) if dd else None,'keys':[r['key'] for r in good]})
 for c in CONFIGS:
  for h in (12,24,36,120):
   rs=[r for r in rows if r['config']==c and r.get('months')==h];good=[r for r in rs if r['completeHoldingPeriod']]
   for metric in ('cagr','mdd'):
    values=[float(r['metrics'][metric]) for r in good];dist.append({'config':c,'months':h,'metric':metric,'n':len(values),'scheduledN':len(rs),'statuses':dict(Counter(r['executionStatus'] for r in rs)),'box':None if not values else [min(values),quant(values,.25),quant(values,.5),quant(values,.75),max(values)]})
 primary=[r for r in rows if r['kind']=='CONTINUOUS_2016_2025'];annual=[r for r in rows if r['kind']=='MONTHLY_TO_END' and r['actualEntry'][5:7]=='01'];starts=sorted({r['actualEntry'] for r in rows});profiles=[{'config':c,'name':c,'description':RULES[c]} for c in CONFIGS];gates=paired_gates(rows,primary);comparisons=benchmark_comparisons(root,rows,index)
 dashboard={**index,'schema':'qqq.fixed.six.dashboard.v1','profiles':profiles,'primary':primary,'annual':annual,'heatmap':heat,'distributions':dist,'availableEntries':starts,'horizons':[12,24,36,120],'holdingsScope':'策略资产层QQQ/SPY及美元现金/应收；不伪造ETF成分股历史权重','overlapWarning':'重叠窗口及alias不是独立样本；无显著性/正式晋升结论','dataQualification':'Research R only; formalF=false','prehistoryUse':'1999..2015仅作因果预热；本包绩效为2016..2025','cohortRequests':'只读7813原计划；原计划外日期UNSEALED，不代换起点'}
 cohorts=defaultdict(list)
 for r in rows:
  label='CONTINUOUS' if r['kind']=='CONTINUOUS_2016_2025' else str(r['months']);cohorts[r['actualEntry']+'|'+label].append({'config':r['config'],'key':r['key'],'status':r['executionStatus'],'entry':r['actualEntry'],'end':r['actualEnd'],'targetEnd':r.get('targetEnd'),'completeHoldingPeriod':r['completeHoldingPeriod']})
 need(all(len(v)==13 for v in cohorts.values()),'COHORT_ALL13');write(root/'cohorts.json',cohorts)
 write(root/'dashboard.json',dashboard);write(root/'descriptive-gates.json',gates);write(root/'strategy-descriptions.json',profiles);write(root/'figure-verification.json',{'state':'PASSED','canonicalAccounts':len(canonical),'pointsObserved':pointcount,'taskRecords':len(rows),'pairedBenchmarkComparisons':comparisons,'negativeControls':controls,'completePredicate':'status in COMPLETE/NO_TRADE; never key existence','newHTTP':0});print(json.dumps({'phase':'SIX_FIGURE_DATA_PASSED','taskRecords':len(rows),'canonicalAccounts':len(canonical),'pointsObserved':pointcount,'pairedComparisons':comparisons}),flush=True)

if __name__=='__main__':main()
