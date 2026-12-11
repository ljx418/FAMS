"""Finite descriptive comparison only; no validation, promotion or significance."""
import math,json
from collections import Counter
from intake import enc,sha,ASSUMPTIONS,CONFIGS
from runner import write
METRICS=['total_return','cagr','mdd','sharpe_rf0','sortino_mar0','calmar','cvar95','mean_equity_exposure','one_way_turnover','slippage_cost_usd']
def quant(vals,p):return sorted(vals)[math.ceil(len(vals)*p)-1] if vals else None

def summaries(ctx,tasks,canonical,payments,comparisons):
    profiles={}
    for p in ctx.ledger['profiles']:
        rs=[r for r in tasks if r['profile']==p['id']];profiles[p['id']]={'chain':p['chain'],'config':p['config'],'paymentModel':p['paymentModel'],'role':p['role'],'scheduled':len(rs),'states':dict(sorted(Counter(r['status'] for r in rs).items())),'actualEconomicValuesOpened':any(r['blob'] for r in rs),'canonicalAccountReferences':sum(r['blob'] is not None for r in rs),'noTrade':sum(r['status']=='NO_TRADE' for r in rs),'months':{str(m):dict(sorted(Counter(r['status'] for r in rs if r['months']==m).items())) for m in (12,24,36)}}
    pairs={}
    for r in comparisons:
        key='|'.join(map(str,(r['chain'],r['paymentModel'],r['candidate'],r['benchmark'],r['months'])));g=pairs.setdefault(key,{'chain':r['chain'],'paymentModel':r['paymentModel'],'candidate':r['candidate'],'benchmark':r['benchmark'],'months':r['months'],'scheduled':0,'pairedComplete':0,'blockedPaired':0,'deltas':{k:[] for k in METRICS},'candidateAbsMDD':[],'benchmarkAbsMDD':[],'firstCommonStart':None,'lastCommonStart':None})
        g['scheduled']+=1
        if r['status']!='COMMON_COMPLETE':g['blockedPaired']+=1;continue
        g['pairedComplete']+=1;g['firstCommonStart']=min(g['firstCommonStart'] or r['start'],r['start']);g['lastCommonStart']=max(g['lastCommonStart'] or r['start'],r['start'])
        for k in METRICS:
            a,b=r['candidateMetrics'][k],r['benchmarkMetrics'][k]
            if a is not None and b is not None:g['deltas'][k].append(float(a)-float(b))
        g['candidateAbsMDD'].append(abs(float(r['candidateMetrics']['mdd'])));g['benchmarkAbsMDD'].append(abs(float(r['benchmarkMetrics']['mdd'])))
    for g in pairs.values():
        g['pairedDeltaDistributions']={k:{'n':len(v),'p25':quant(v,.25),'p50':quant(v,.5),'p75':quant(v,.75),'min':min(v) if v else None,'max':max(v) if v else None,'nullReason':None if v else 'NO_COMMON_FINITE_VALUES'} for k,v in g.pop('deltas').items()};g['candidateMedianAbsMDD']=quant(g.pop('candidateAbsMDD'),.5);g['benchmarkMedianAbsMDD']=quant(g.pop('benchmarkAbsMDD'),.5);g['inference']='DESCRIPTIVE_OVERLAPPING_WINDOWS_NOT_INDEPENDENT';g['promotionAccepted']=False
    sensitivity={}
    for p in ctx.ledger['profiles']:
        rs=[r for r in payments if r['profile']==p['id']]
        if not rs:continue
        sensitivity[p['id']]={'accounts':len(rs),'equalHoldingsPaths':sum(r['sameHoldingsPath'] for r in rs),'equalNAVPaths':sum(r['sameNAVPath'] for r in rs),'economicPathDifferences':sum(r['interpretation']!='ACCOUNTING_ONLY_NO_OBSERVED_ECONOMIC_PATH_CHANGE' for r in rs),'registeredRole':p['role'],'strictBoundsClaimed':False}
    summary={'schema':'qqq.real.conditional.summary.v1','stage':'QQQ-RD-DEVELOPMENT-REAL','dataDecision':'SCOPED_R_ASSUMPTIONS_RETAINED','conclusion':'INCONCLUSIVE_FOR_ORIGINAL_FULL_FAMILY_CONDITIONAL_SUBSET_DESCRIPTIVE','all13Configurations':CONFIGS,'profiles':profiles,'taskScope':'COMPLETE_REGISTERED_MATRIX' if len(tasks)==len(ctx.task_list()) else 'REGISTERED_ENGINEERING_SLICE_NOT_FULL_MATRIX','totalTaskRows':len(tasks),'taskCounts':dict(sorted(Counter(r['status'] for r in tasks).items())),'canonicalAccounts':len(canonical),'aliasedEligibleTasks':sum(r['alias'] for r in tasks),'comparisonRows':len(comparisons),'pairGroups':pairs,'paymentSensitivity':sensitivity,'assumptions':ASSUMPTIONS,'fullOriginalDevelopmentReady':False,'eventCompletenessProven':False,'unmodelledEventEffect':'UNQUANTIFIED','A_BIndependentSourceEvidence':False,'sourceSensitivityLimit':'All currently economic-eligible A/B prices are MARILUX; matching overlapping inputs are aliases, not independent source evidence.','SFamilyStatus':'BLOCKED_1999_CAUSAL_HISTORY_NOT_QUALIFIED','formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False,'validationPricesOpened':False,'holdoutPricesOpened':False,'newAlphaOrTuning':False,'formalDiagnosticsExecuted':0,'pValuesOrSignificance':False,'budgets':{'oldEconomicConsumed':1,'oldControlsConsumed':1,'newEconomicRegistered':44,'newControlsRegistered':5,'remainingEconomicConservative':2,'remainingControlsConservative':0,'refunds':0},'USD':0,'network':0,'productionActions':0,'nextGate':'FAMS_SEALED_ONLY_ISOLATED_DEVELOPMENT'}
    return summary

def text(summary):
    intro='# QQQ真实条件研究报告\n\n仅对已接受R范围及预注册付款模型作描述性历史比较。原完整开发期/全部六候选资格仍不足；没有打开验证或holdout，不给显著性或正式晋升。\n\n'
    compact={k:summary[k] for k in ('conclusion','totalTaskRows','taskCounts','canonicalAccounts','aliasedEligibleTasks','paymentSensitivity','assumptions','SFamilyStatus','sourceSensitivityLimit','budgets')}
    out=intro+'```json\n'+json.dumps(compact,ensure_ascii=False,sort_keys=True,indent=2)+'\n```\n\n主链A的P0，候选相对Q0（单位：CAGR差为百分点/年，MDD绝对值为百分比；中位数均nearest-rank）：\n\n|配置|期限月|共同完整账户|CAGR差中位|候选MDD绝对中位|Q0 MDD绝对中位|\n|---|---:|---:|---:|---:|---:|\n'
    def fmt(v):return 'null' if v is None else f'{v*100:.3f}'
    for c in ('Q1','Q2','Q3'):
        for m in (12,24,36):
            g=summary['pairGroups'].get(f'A|P0|{c}|Q0|{m}')
            if g:out+=f"|{c}|{m}|{g['pairedComplete']}|{fmt(g['pairedDeltaDistributions']['cagr']['p50'])}|{fmt(g['candidateMedianAbsMDD'])}|{fmt(g['benchmarkMedianAbsMDD'])}|\n"
    out+='\n完整比较含三个原静态月度对照、SPY、CASH及全部13配置/付款情景/原计划分母，见summary.json与comparison-index.jsonl。重叠起点不是独立样本；不按表现择源或增策略。风险控制改善不自动等于超额收益。付款路径相同只作账本控制；两情景不是严格收益上下界，不能消除漏事件风险。每个canonical blob保留实际输入、计划、orders/fills/events/signals/daily、指标及独立证明；alias仅复用相同有效输入，不增加独立证据。\n\n正式F及QQQ-1/2未接受。原5000USD、整数份额、next-open、每边5bps、零现金息/rf和理论结算假设保持；没有生产/服务/业务DB/订单发送/资金动作。下一批只可做sealed-only FAMS隔离开发，不继承上线或资金授权。\n'
    return out.encode()

def publish(ctx,root,tasks,canonical,payments,comparisons):
    summary=summaries(ctx,tasks,canonical,payments,comparisons);write(root/'summary.json',enc(summary));write(root/'report.md',text(summary))
    payload={str(p.relative_to(root)):{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in sorted(root.rglob('*')) if p.is_file()}
    manifest={'schema':'qqq.real.conditional.manifest.v1','synthetic':False,'formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False,'inputIdentities':{k:{'bytes':v['bytes'],'sha256':v['sha256']} for k,v in ctx.ledger['inputs'].items()},'contractSHA256':ctx.ledger['contract']['sha256'],'profiles':49,'files':payload};write(root/'manifest.json',enc(manifest));return summary,manifest
