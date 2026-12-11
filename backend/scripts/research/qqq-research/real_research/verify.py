"""Source/model binding and independent accepted Fraction observer, not producer math."""
import json,math,bisect,gzip,io
from fractions import Fraction as F
from pathlib import Path
from intake import need,enc,sha,ASSUMPTIONS

def recipe(ctx,data,plan,task,parity=False):
    if parity:
        need(task['paymentModel'] in ('P0','P1') and task['config']=='Q0' and task['chain']=='A','PARITY_PROFILE')
        p={'config':'Q0','chain':'A','start':'2014-01-02','end':'2015-12-31','months':None,'state':'COMPLETE_DATA_DEPENDENCIES_ONLY'}
    else:
        prof=next((p for p in ctx.ledger['profiles'] if p['id']==task['profile']),None);need(prof is not None and all(task[k]==prof[k] for k in ('config','chain','paymentModel','role')),'PROFILE_BINDING');p=ctx.planmap[task['originalPlan']]
        need(p['chain']==task['chain'] and p['config']==task['config'] and p['state']=='COMPLETE_DATA_DEPENDENCIES_ONLY','PLAN_BINDING')
    c=p['config'];asset='SPY' if c=='SPY_BH' else 'QQQ';need(c not in ('S0','S1','S2'),'S_HISTORY_NOT_AUTHORIZED')
    lo=p['warmup']['start'] if c in ('Q1','Q2','Q3') else p['start'];days=[d for d in ctx.ds if lo<=d<=p['end']]
    need(plan=={'config':c,'capital':'5000','fee':'.0005','entry':p['start'],'end':p['end'],'months':p['months']},'FROZEN_FINANCIAL_PLAN')
    need(set(data)=={'schema','synthetic','provenance','RReceiptSHA256','paymentModel','sessions','bars','events','eventCompletenessProven','unmodelledEventEffect','assumptions'} and data['schema']=='qqq.real.input.v1' and data['synthetic'] is False and data['provenance']=='SEALED_R_ACCEPTED' and data['RReceiptSHA256']==ctx.rhash and data['paymentModel']==task['paymentModel'] and data['sessions']==days and data['assumptions']==ASSUMPTIONS and not data['eventCompletenessProven'] and data['unmodelledEventEffect']=='UNQUANTIFIED','REAL_INPUT_SCOPE_AND_RISKS')
    if c=='CASH':need(data['bars']=={} and data['events']==[],'CASH_NO_PRICE_CONSUMPTION')
    else:
        need(set(data['bars'])=={asset},'INPUT_ASSET');bars=data['bars'][asset];need(len(bars)==len(days),'INPUT_PRICE_COVERAGE')
        for d,b in zip(days,bars):
            r=ctx.routes[p['chain']+'.'+asset].get(d);need(r and r['source']==asset+'.MARILUX' and r['researchStatus']=='APPROVED_ASSUMPTION','UNQUALIFIED_SOURCE')
            original=ctx.sources[asset].get(d);need(original is not None and b=={k:original[k] for k in ('date','open','close','input_sha256','locator')},'ORIGINAL_PRICE_LINEAGE')
            for field in ('open','close'):
                q=ctx.fieldqa[asset+'.MARILUX',d,field];need(r['fields'][field]['researchEligible'] and q['researchEligible'] and F(b[field])>0 and r['fields'][field]['value']==b[field]==q['derivedValue']==q['originalValue'],'CONSUMED_FIELD_MASK')
        ev=[]
        for a in ctx.actions:
            s=a['source_record'];ex=s.get('exDate')
            if s['symbol']!=asset or not isinstance(ex,str) or not p['start']<=ex<=p['end']:continue
            need(not a['known_input_blocks'] and ex in days and F(str(s['amount']))>0,'KNOWN_EVENT_BLOCK')
            mode=task['paymentModel'];pay=s['paymentDate']
            if mode=='P1':pay=None
            if mode in ('P2','P3'):
                need(c=='SPY_BH' and p['chain']=='A','PAYMENT_CONTROL_ONLY')
                if ex=='2006-06-16':pay={'P2':'2006-06-16','P3':'2006-07-31'}[mode]
            ev.append({'kind':'DIVIDEND','symbol':asset,'date':ex,'pay':pay,'originalPay':s['paymentDate'],'amount':str(s['amount']),'id':a['id'],'source':'LISTED_CATALOG_CONDITIONAL','catalogInputSHA256':a['input_sha256'],'catalogRow':a['json_rows_index']})
        need(data['events']==ev,'ORIGINAL_EVENT_AND_RESEARCH_PAY_MODEL')
    return sha(enc({'data':{k:v for k,v in data.items() if k!='paymentModel'},'plan':plan}))

def price_nav_parity(raws,account,model):
    old=json.loads(raws['G1/'+model+'/daily.json']);need(len(account['daily'])==len(old)==504,'G1_DAILY_COUNT')
    for actual,expected in zip(account['daily'],old):
        for k,v in expected.items():
            need(actual[k]==v if k in ('date','shares') else F(actual[k])==F(v),'G1_EXACT_DAILY:'+k)
    oldfills=json.loads(raws['G1/'+model+'/fills.json']);need(len(account['fills'])==len(oldfills)==2,'G1_FILL_COUNT')
    for a,b in zip(account['fills'],oldfills):
        for k in ('date','phase','side','quantity'):need(a[k]==b[k],'G1_FILL_IDENTITY')
        for k in ('reference_price','execution_price','notional','slippage_cost','commission','cash_delta'):need(F(a[k])==F(b[k]),'G1_EXACT_FILL:'+k)
    metrics=json.loads(raws['G1/'+model+'/metrics.json'])
    for k in ('total_return','cagr','mdd','annual_volatility','sharpe_rf0','sortino_mar0','calmar','var95','cvar95','ulcer_index','mean_equity_exposure','one_way_turnover'):
        a,b=account['metrics'][k],metrics[k];need(a is None and b is None or a is not None and b is not None and abs(float(a)-float(b))<=1e-9+1e-9*abs(float(b)),'G1_METRIC:'+k)
    return {'accepted412Parity':True,'model':model,'dailyRows':504,'fills':2,'maxMoneyDifference':'0','oldG1BytesUnchanged':True}

def decode_record(path):
    b=Path(path).read_bytes();need(len(b)<=8*1024*1024,'COMPRESSED_RECORD_LIMIT')
    with gzip.GzipFile(fileobj=io.BytesIO(b)) as f:raw=f.read(32*1024*1024+1)
    need(len(raw)<=32*1024*1024,'RECORD_EXPANSION_LIMIT');return json.loads(raw)

def header(account,plan):
    fields={'schema','synthetic','config','symbol','currency','capital','slippage','plan','status','reason','orders','fills','events','signals','daily','receivables_end','slippage_cost','terminal_state','metrics'}
    symbol=None if plan['config']=='CASH' else 'SPY' if plan['config']=='SPY_BH' else 'QQQ'
    need(set(account)==fields and account['schema']=='qqq.real.account.v1' and account['synthetic'] is False and account['config']==plan['config'] and account['symbol']==symbol and account['currency']=='USD' and account['capital']=='5000.00000000' and F(account['capital'])==F(plan['capital']) and F(account['slippage'])==F(plan['fee'])==F(1,2000) and account['plan']==plan and account['reason'] is None and account['status'] in ('COMPLETE','NO_TRADE'),'REAL_FINANCIAL_HEADER_BINDING')

def account_record(ctx,runtime,record,task,parity=False):
    need(set(record)=={'schema','economicKey','data','plan','account','proof'} and record['schema']=='qqq.real.result.v1','RESULT_FIELDS')
    header(record['account'],record['plan'])
    key=recipe(ctx,record['data'],record['plan'],task,parity);need(record['economicKey']==key,'CANONICAL_ECONOMIC_INPUT_KEY')
    proof=runtime.prove(record['data'],record['plan'],record['account']);need(proof==record['proof'],'PROOF_NOT_SELF_REPORTED');return proof

def _same(got,want,label):
    if isinstance(want,dict):
        need(isinstance(got,dict) and set(got)==set(want),label+':FIELDS')
        for k,v in want.items():_same(got[k],v,label+':'+k)
    elif isinstance(want,list):
        need(isinstance(got,list) and len(got)==len(want),label+':LIST')
        for i,(a,b) in enumerate(zip(got,want)):_same(a,b,label+':'+str(i))
    elif isinstance(want,float):need(got is not None and not isinstance(got,bool) and abs(float(got)-want)<=1e-9+1e-9*abs(want),label+':FLOAT')
    else:need(type(got)==type(want) and got==want,label+':VALUE')

def full_package(ctx,runtime,root,log,scope='full'):
    from collections import Counter
    from functools import lru_cache
    root=Path(root)
    def js(n):return json.loads((root/n).read_bytes())
    def jl(n):return [json.loads(l) for l in (root/n).read_bytes().splitlines() if l]
    tasks=jl('task-index.jsonl');metas=jl('canonical-index.jsonl');controls=jl('payment-controls.jsonl');comp=jl('comparison-index.jsonl');summary=js('summary.json');manifest=js('manifest.json')
    expected_tasks=[{'id':p['id']+'::'+o['id'],'profile':p['id'],'originalPlan':o['id'],'chain':p['chain'],'config':p['config'],'paymentModel':p['paymentModel'],'role':p['role'],'preflight':o['state']} for p in ctx.ledger['profiles'] for o in ctx.plans if o['chain']==p['chain'] and o['config']==p['config']]
    if scope=='slice':expected_tasks=[t for t in expected_tasks if ctx.planmap[t['originalPlan']]['start']=='2014-01-02' and ctx.planmap[t['originalPlan']]['months']==12]
    need(len(tasks)==len(expected_tasks) and [r['id'] for r in tasks]==[r['id'] for r in expected_tasks],'TASK_EXACT_SET')
    need(js('profiles.json')==ctx.ledger['profiles'],'PROFILES_EXACT_SET')
    canonical={r['economicKey']:r for r in metas};need(len(canonical)==len(metas),'CANONICAL_DUPLICATE')
    pairpaths={r['blob'] for r in comp if r['blob']};static={'profiles.json','canonical-index.jsonl','task-index.jsonl','execution-counts.json','payment-controls.jsonl','comparison-index.jsonl','summary.json','report.md'};expected_payloads=static|{r['blob'] for r in metas}|pairpaths
    actual={str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()};need(actual==expected_payloads|{'manifest.json'} and set(manifest['files'])==expected_payloads,'PACKAGE_REQUIRED_EXACT_SET')
    need(set(manifest)=={'schema','synthetic','formalFAccepted','QQQ1Accepted','QQQ2Accepted','inputIdentities','contractSHA256','profiles','files'} and manifest['schema']=='qqq.real.conditional.manifest.v1' and manifest['synthetic'] is False and manifest['formalFAccepted'] is False and manifest['QQQ1Accepted'] is False and manifest['QQQ2Accepted'] is False and manifest['profiles']==49 and manifest['contractSHA256']==ctx.ledger['contract']['sha256'] and manifest['inputIdentities']=={n:{'bytes':v['bytes'],'sha256':v['sha256']} for n,v in ctx.ledger['inputs'].items()},'MANIFEST_SCOPE_AND_INPUTS')
    for n,v in manifest['files'].items():
        p=root/n;need(not p.is_symlink() and '..' not in Path(n).parts and not Path(n).is_absolute(),'PACKAGE_UNSAFE_PATH');b=p.read_bytes();need(v=={'bytes':len(b),'sha256':sha(b)},'PACKAGE_HASH:'+n)
    taskmap={t['id']:t for t in tasks};observed={};verified_keys=set();aliases=0
    @lru_cache(maxsize=6)
    def record(name):return decode_record(root/name)
    for i,(t,e) in enumerate(zip(tasks,expected_tasks)):
        old=ctx.planmap[e['originalPlan']]
        need(set(t)==set(e)|{'start','end','months','status','reason','blob','economicKey','alias'} and all(t[k]==v for k,v in e.items()) and t['start']==old['start'] and t['end']==old['end'] and t['months']==old['months'],'TASK_FIELDS_AND_PRECHECK')
        if e['preflight']!='COMPLETE_DATA_DEPENDENCIES_ONLY':need(t['status']==e['preflight'] and t['reason']==old['reasons'] and t['blob'] is None and t['economicKey'] is None and t['alias'] is False,'BLOCKED_CENSORED_NOT_EXECUTED');continue
        key=t['economicKey'];need(isinstance(key,str) and len(key)==64 and all(c in '0123456789abcdef' for c in key) and key in canonical and t['blob']=='accounts/'+key+'.json.gz','BLOB_KEY')
        m=canonical[key];r=record(t['blob']);primary=taskmap[m['primaryTask']];data={**r['data'],'paymentModel':t['paymentModel']}
        need(recipe(ctx,data,r['plan'],t)==key and t['reason']==[] and t['status']==r['account']['status'],'ALIAS_SOURCE_MODEL_BINDING')
        need(t['alias']==(key in observed),'ALIAS_FIRST_USE_ORDER');aliases+=int(t['alias'])
        if key not in observed:need(m['primaryTask']==t['id'],'CANONICAL_PRIMARY_TASK');observed[key]=t['id']
        if key not in verified_keys:
            account_record(ctx,runtime,r,primary);a=r['account'];b=(root/t['blob']).read_bytes();expected={'economicKey':key,'blob':t['blob'],'bytes':len(b),'sha256':sha(b),'primaryTask':primary['id'],'status':a['status'],'config':primary['config'],'entry':r['plan']['entry'],'end':r['plan']['end'],'months':r['plan']['months'],'metrics':{k:v for k,v in a['metrics'].items() if k!='drawdown_episodes'},'dailyRows':len(a['daily']),'orders':len(a['orders']),'fills':len(a['fills']),'signals':len(a['signals'])};need(m==expected,'CANONICAL_INDEX_METADATA');verified_keys.add(key)
            if len(verified_keys)%100==0:log({'phase':'INDEPENDENT_REAL_ACCOUNT_READBACK','canonicalAccounts':len(verified_keys),'taskRowsObserved':i+1})
    need(set(observed)==set(canonical),'CANONICAL_EXACT_REFERENCE_SET')
    counts=js('execution-counts.json');need(counts=={'tasks':len(tasks),'canonicalAccounts':len(canonical),'eligibleTaskReferences':sum(r['blob'] is not None for r in tasks),'economicDefinitionsRegistered':44,'controlsRegistered':5,'allOriginalP0Plans':15768,'completeExecution':True},'EXECUTION_COUNTS')
    lookup={(t['chain'],t['config'],t['paymentModel'],t['start'],t['months']):t for t in tasks};expected_control_tasks=[t for t in tasks if t['blob'] and t['paymentModel']!='P0'];need([r['task'] for r in controls]==[r['id'] for r in expected_control_tasks],'PAYMENT_CONTROL_EXACT_SET');controlmap={}
    for row,t in zip(controls,expected_control_tasks):
        p=lookup[t['chain'],t['config'],'P0',t['start'],t['months']];a,b=record(t['blob'])['account'],record(p['blob'])['account'];same_nav=[x['total_nav'] for x in a['daily']]==[x['total_nav'] for x in b['daily']];same_q=[x['shares'] for x in a['daily']]==[x['shares'] for x in b['daily']]
        fields=('date','phase','side','quantity','reference_price','execution_price','notional','slippage_cost','commission','cash_delta');same_fills=[tuple(f[k] for k in fields) for f in a['fills']]==[tuple(f[k] for k in fields) for f in b['fills']]
        expected={'task':t['id'],'P0Task':p['id'],'profile':t['profile'],'chain':t['chain'],'config':t['config'],'paymentModel':t['paymentModel'],'months':t['months'],'start':t['start'],'role':t['role'],'sameNAVPath':same_nav,'sameHoldingsPath':same_q,'interpretation':'ACCOUNTING_ONLY_NO_OBSERVED_ECONOMIC_PATH_CHANGE' if same_nav and same_q and same_fills else 'REGISTERED_PAYMENT_MODEL_ECONOMIC_SENSITIVITY','strictBoundsClaimed':False}
        need(set(row)==set(expected)|{'finalNAVDifference','finalCashDifference','finalReceivableDifference'} and all(row[k]==v for k,v in expected.items()),'PAYMENT_CONTROL_METADATA')
        for key,f in [('finalNAVDifference','total_nav'),('finalCashDifference','cash'),('finalReceivableDifference','receivable')]:need(F(row[key])==F(a['daily'][-1][f])-F(b['daily'][-1][f]),'PAYMENT_EXACT_DELTA')
        if t['role']=='ACCOUNTING_CONTROL':need(same_nav and same_q and same_fills,'NAV_INVARIANT_CONTROL')
        controlmap[t['id']]=row
    expected_pairs=[];pairverified=set()
    for t in tasks:
        if t['paymentModel'] in ('P2','P3'):continue
        for bench in ['Q0']+(['STATIC_0256892_M','STATIC_050_M','STATIC_090_M'] if t['config'] in ('Q1','Q2','Q3') else []):expected_pairs.append((t,bench))
    need(len(comp)==len(expected_pairs),'COMPARISON_EXACT_COUNT')
    for row,(t,bench) in zip(comp,expected_pairs):
        peer=lookup.get((t['chain'],bench,t['paymentModel'],t['start'],t['months']));binding='SAME_CHAIN_MODEL'
        if peer is None and t['paymentModel']=='P1' and bench=='Q0':
            peer=lookup.get(('A','Q0','P1',t['start'],t['months']));binding='SAME_SOURCE_A_Q0_P1_NAV_INVARIANT_CONTROL'
            if peer and peer['blob']:need(peer['id'] in controlmap and controlmap[peer['id']]['sameNAVPath'],'BENCHMARK_REUSE_PROOF')
        expected={'task':t['id'],'profile':t['profile'],'chain':t['chain'],'candidate':t['config'],'paymentModel':t['paymentModel'],'months':t['months'],'start':t['start'],'benchmark':bench,'benchmarkTask':peer['id'] if peer else None,'binding':binding,'status':'BLOCKED_PAIRED_INPUT','blob':None}
        if t['blob'] and peer and peer['blob']:
            key=sha(enc({'candidate':t['economicKey'],'benchmark':peer['economicKey']}));name='comparisons/'+key+'.json.gz';b=(root/name).read_bytes();expected.update(status='COMMON_COMPLETE',blob=name,candidateMetrics=canonical[t['economicKey']]['metrics'],benchmarkMetrics=canonical[peer['economicKey']]['metrics'],comparison={'path':name,'bytes':len(b),'sha256':sha(b)})
            if key not in pairverified:
                r=record(name);need(set(r)=={'schema','candidateKey','benchmarkKey','metrics','proof'} and r['schema']=='qqq.real.comparison.v1' and r['candidateKey']==t['economicKey'] and r['benchmarkKey']==peer['economicKey'],'PAIR_IDENTITY');a,bb=record(t['blob'])['account'],record(peer['blob'])['account'];need(r['proof']==runtime.oracle.benchmark(a,bb,r['metrics']),'PAIR_INDEPENDENT_PROOF');pairverified.add(key)
                if len(pairverified)%250==0:log({'phase':'INDEPENDENT_COMPARISON_READBACK','canonicalPairs':len(pairverified)})
        need(row==expected,'COMPARISON_BINDING_OR_METADATA')
    verify_summary(ctx,summary,tasks,canonical,controls,comp,scope)
    need((root/'report.md').read_bytes()==independent_report(summary),'REPORT_RISKS_AND_NUMBERS')
    return {'state':'INDEPENDENT_REAL_PACKAGE_PASSED','scope':scope,'taskRows':len(tasks),'canonicalAccounts':len(canonical),'canonicalComparisons':len(pairverified),'aliases':aliases,'sourceModelAndPolicyEventMetricBindings':True,'all13ConfigurationsRetained':True,'synthetic':False,'formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False,'manifestSHA256':sha((root/'manifest.json').read_bytes())}

def verify_summary(ctx,s,tasks,canonical,payments,comparisons,scope):
    from collections import Counter
    from intake import CONFIGS
    profiles={}
    for p in ctx.ledger['profiles']:
        rs=[t for t in tasks if t['profile']==p['id']];profiles[p['id']]={'chain':p['chain'],'config':p['config'],'paymentModel':p['paymentModel'],'role':p['role'],'scheduled':len(rs),'states':dict(Counter(t['status'] for t in rs)),'actualEconomicValuesOpened':any(t['blob'] for t in rs),'canonicalAccountReferences':sum(t['blob'] is not None for t in rs),'noTrade':sum(t['status']=='NO_TRADE' for t in rs),'months':{str(m):dict(Counter(t['status'] for t in rs if t['months']==m)) for m in (12,24,36)}}
    pairgroups={};metricfields=['total_return','cagr','mdd','sharpe_rf0','sortino_mar0','calmar','cvar95','mean_equity_exposure','one_way_turnover','slippage_cost_usd']
    grouprows={}
    for r in comparisons:grouprows.setdefault((r['chain'],r['paymentModel'],r['candidate'],r['benchmark'],r['months']),[]).append(r)
    def percentile(v,p):return sorted(v)[math.ceil(len(v)*p)-1] if v else None
    for group,rs in grouprows.items():
        c,mode,config,bench,months=group;ok=[r for r in rs if r['status']=='COMMON_COMPLETE'];deltas={}
        for field in metricfields:
            vs=[float(F(r['candidateMetrics'][field])-F(r['benchmarkMetrics'][field])) for r in ok if r['candidateMetrics'][field] is not None and r['benchmarkMetrics'][field] is not None];deltas[field]={'n':len(vs),'p25':percentile(vs,.25),'p50':percentile(vs,.5),'p75':percentile(vs,.75),'min':min(vs) if vs else None,'max':max(vs) if vs else None,'nullReason':None if vs else 'NO_COMMON_FINITE_VALUES'}
        pairgroups['|'.join(map(str,group))]={'chain':c,'paymentModel':mode,'candidate':config,'benchmark':bench,'months':months,'scheduled':len(rs),'pairedComplete':len(ok),'blockedPaired':len(rs)-len(ok),'firstCommonStart':min((r['start'] for r in ok),default=None),'lastCommonStart':max((r['start'] for r in ok),default=None),'pairedDeltaDistributions':deltas,'candidateMedianAbsMDD':percentile([abs(float(F(r['candidateMetrics']['mdd']))) for r in ok],.5),'benchmarkMedianAbsMDD':percentile([abs(float(F(r['benchmarkMetrics']['mdd']))) for r in ok],.5),'inference':'DESCRIPTIVE_OVERLAPPING_WINDOWS_NOT_INDEPENDENT','promotionAccepted':False}
    sensitivities={}
    for p in ctx.ledger['profiles']:
        rs=[r for r in payments if r['profile']==p['id']]
        if rs:sensitivities[p['id']]={'accounts':len(rs),'equalHoldingsPaths':sum(r['sameHoldingsPath'] for r in rs),'equalNAVPaths':sum(r['sameNAVPath'] for r in rs),'economicPathDifferences':sum(r['interpretation']!='ACCOUNTING_ONLY_NO_OBSERVED_ECONOMIC_PATH_CHANGE' for r in rs),'registeredRole':p['role'],'strictBoundsClaimed':False}
    want={'schema':'qqq.real.conditional.summary.v1','stage':'QQQ-RD-DEVELOPMENT-REAL','dataDecision':'SCOPED_R_ASSUMPTIONS_RETAINED','conclusion':'INCONCLUSIVE_FOR_ORIGINAL_FULL_FAMILY_CONDITIONAL_SUBSET_DESCRIPTIVE','all13Configurations':CONFIGS,'profiles':profiles,'taskScope':'COMPLETE_REGISTERED_MATRIX' if scope=='full' else 'REGISTERED_ENGINEERING_SLICE_NOT_FULL_MATRIX','totalTaskRows':len(tasks),'taskCounts':dict(Counter(t['status'] for t in tasks)),'canonicalAccounts':len(canonical),'aliasedEligibleTasks':sum(t['alias'] for t in tasks),'comparisonRows':len(comparisons),'pairGroups':pairgroups,'paymentSensitivity':sensitivities,'assumptions':ASSUMPTIONS,'fullOriginalDevelopmentReady':False,'eventCompletenessProven':False,'unmodelledEventEffect':'UNQUANTIFIED','A_BIndependentSourceEvidence':False,'sourceSensitivityLimit':'All currently economic-eligible A/B prices are MARILUX; matching overlapping inputs are aliases, not independent source evidence.','SFamilyStatus':'BLOCKED_1999_CAUSAL_HISTORY_NOT_QUALIFIED','formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False,'validationPricesOpened':False,'holdoutPricesOpened':False,'newAlphaOrTuning':False,'formalDiagnosticsExecuted':0,'pValuesOrSignificance':False,'budgets':{'oldEconomicConsumed':1,'oldControlsConsumed':1,'newEconomicRegistered':44,'newControlsRegistered':5,'remainingEconomicConservative':2,'remainingControlsConservative':0,'refunds':0},'USD':0,'network':0,'productionActions':0,'nextGate':'FAMS_SEALED_ONLY_ISOLATED_DEVELOPMENT'}
    _same(s,want,'INDEPENDENT_SUMMARY')

def independent_report(s):
    compact={k:s[k] for k in ('conclusion','totalTaskRows','taskCounts','canonicalAccounts','aliasedEligibleTasks','paymentSensitivity','assumptions','SFamilyStatus','sourceSensitivityLimit','budgets')}
    text='# QQQ真实条件研究报告\n\n仅对已接受R范围及预注册付款模型作描述性历史比较。原完整开发期/全部六候选资格仍不足；没有打开验证或holdout，不给显著性或正式晋升。\n\n'+'```json\n'+json.dumps(compact,ensure_ascii=False,sort_keys=True,indent=2)+'\n```\n\n主链A的P0，候选相对Q0（单位：CAGR差为百分点/年，MDD绝对值为百分比；中位数均nearest-rank）：\n\n|配置|期限月|共同完整账户|CAGR差中位|候选MDD绝对中位|Q0 MDD绝对中位|\n|---|---:|---:|---:|---:|---:|\n'
    def pct(v):return 'null' if v is None else format(v*100,'.3f')
    for c in ('Q1','Q2','Q3'):
        for m in (12,24,36):
            g=s['pairGroups'].get('|'.join(('A','P0',c,'Q0',str(m))))
            if g:text+='|'+c+'|'+str(m)+'|'+str(g['pairedComplete'])+'|'+pct(g['pairedDeltaDistributions']['cagr']['p50'])+'|'+pct(g['candidateMedianAbsMDD'])+'|'+pct(g['benchmarkMedianAbsMDD'])+'|\n'
    text+='\n完整比较含三个原静态月度对照、SPY、CASH及全部13配置/付款情景/原计划分母，见summary.json与comparison-index.jsonl。重叠起点不是独立样本；不按表现择源或增策略。风险控制改善不自动等于超额收益。付款路径相同只作账本控制；两情景不是严格收益上下界，不能消除漏事件风险。每个canonical blob保留实际输入、计划、orders/fills/events/signals/daily、指标及独立证明；alias仅复用相同有效输入，不增加独立证据。\n\n正式F及QQQ-1/2未接受。原5000USD、整数份额、next-open、每边5bps、零现金息/rf和理论结算假设保持；没有生产/服务/业务DB/订单发送/资金动作。下一批只可做sealed-only FAMS隔离开发，不继承上线或资金授权。\n'
    return text.encode()
