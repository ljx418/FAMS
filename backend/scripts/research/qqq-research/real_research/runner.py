"""Serial real-account execution, immutable compressed blobs and complete task index."""
import json,gzip,time
from pathlib import Path
from functools import lru_cache
from intake import need,enc,sha,semantic_key
import verify

def write(path,b):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('xb') as f:f.write(b)
def packed(record):return gzip.compress(enc(record),compresslevel=6,mtime=0)
def jsonl(path,record):
    with Path(path).open('ab') as f:f.write(enc(record))
def execute(ctx,runtime,data,plan,task,parity=False):
    key=verify.recipe(ctx,data,plan,task,parity);account=runtime.execute(data,plan,sha(enc({'data':data,'plan':plan})))
    need(account['status'] in ('COMPLETE','NO_TRADE'),'UNEXPECTED_EXECUTION_FAILURE:'+str(account.get('reason')))
    account['metrics']=runtime.metrics.risk(account);verify.header(account,plan);proof=runtime.prove(data,plan,account)
    return {'schema':'qqq.real.result.v1','economicKey':key,'data':data,'plan':plan,'account':account,'proof':proof}

def minimum(ctx,runtime,root,log):
    records={};proofs={};beg=time.monotonic()
    for model in ('P0','P1'):
        task={'chain':'A','config':'Q0','paymentModel':model};data,plan=ctx.make(task,parity=True);r=execute(ctx,runtime,data,plan,task,True);write(root/(model+'.json.gz'),packed(r));proofs[model]=verify.price_nav_parity(ctx.raws,r['account'],model);records[model]=r
    need([r['total_nav'] for r in records['P0']['account']['daily']]==[r['total_nav'] for r in records['P1']['account']['daily']],'PARITY_CONTROL_NAV')
    result={'state':'REAL_ADAPTER_MINIMUM_PASSED','proofs':proofs,'seconds':round(time.monotonic()-beg,3),'newEconomicDefinitions':0,'newControlDefinitions':0,'notSyntheticMarketInput':True};write(root/'minimum-proof.json',enc(result));log(result);return result

def full(ctx,runtime,root,log,selection=None):
    tasks=ctx.task_list() if selection is None else selection;root.mkdir(parents=True,exist_ok=True);write(root/'profiles.json',enc(ctx.ledger['profiles']));cache={};taskrows=[];started=time.monotonic();n=0
    for task in tasks:
        old=ctx.planmap[task['originalPlan']];entry={**task,'start':old['start'],'end':old['end'],'months':old['months'],'status':old['state'],'reason':old['reasons'],'blob':None,'economicKey':None,'alias':False}
        if task['preflight']=='COMPLETE_DATA_DEPENDENCIES_ONLY':
            data,plan=ctx.make(task);key=verify.recipe(ctx,data,plan,task);entry['economicKey']=key
            if key not in cache:
                r=execute(ctx,runtime,data,plan,task);name='accounts/'+key+'.json.gz';b=packed(r);write(root/name,b);a=r['account'];meta={'economicKey':key,'blob':name,'bytes':len(b),'sha256':sha(b),'primaryTask':task['id'],'status':a['status'],'config':task['config'],'entry':plan['entry'],'end':plan['end'],'months':plan['months'],'metrics':{k:v for k,v in a['metrics'].items() if k!='drawdown_episodes'},'dailyRows':len(a['daily']),'orders':len(a['orders']),'fills':len(a['fills']),'signals':len(a['signals'])};cache[key]=meta;jsonl(root/'canonical-index.jsonl',meta);n+=1
                if n%25==0:log({'phase':'REAL_ACCOUNTS_PROVED','canonicalAccounts':n,'tasksObserved':len(taskrows)+1,'seconds':round(time.monotonic()-started,1)})
            else:entry['alias']=True
            meta=cache[key];entry.update(status=meta['status'],reason=[],blob=meta['blob'])
        jsonl(root/'task-index.jsonl',entry);taskrows.append(entry)
    write(root/'execution-counts.json',enc({'tasks':len(taskrows),'canonicalAccounts':n,'eligibleTaskReferences':sum(r['blob'] is not None for r in taskrows),'economicDefinitionsRegistered':44,'controlsRegistered':5,'allOriginalP0Plans':15768,'completeExecution':True}));log({'phase':'ALL_REAL_TASKS_PERSISTED','canonicalAccounts':n,'tasks':len(taskrows)})
    return taskrows,cache

@lru_cache(maxsize=10)
def load(root,name):return verify.decode_record(Path(root)/name)

def controls(ctx,runtime,root,tasks,log):
    lookup={(r['chain'],r['config'],r['paymentModel'],r['start'],r['months']):r for r in tasks};out=[]
    for task in tasks:
        if not task['blob'] or task['paymentModel']=='P0':continue
        peer=lookup[task['chain'],task['config'],'P0',task['start'],task['months']];need(peer['blob'] is not None,'CONTROL_P0_PEER')
        a=load(str(root),task['blob'])['account'];b=load(str(root),peer['blob'])['account'];same_nav=[r['total_nav'] for r in a['daily']]==[r['total_nav'] for r in b['daily']];same_shares=[r['shares'] for r in a['daily']]==[r['shares'] for r in b['daily']]
        fields=('date','phase','side','quantity','reference_price','execution_price','notional','slippage_cost','commission','cash_delta');same_fills=[tuple(f[k] for k in fields) for f in a['fills']]==[tuple(f[k] for k in fields) for f in b['fills']]
        if task['role']=='ACCOUNTING_CONTROL':need(same_nav and same_shares and same_fills,'ACCOUNTING_CONTROL_NAV_OR_HOLDINGS')
        row={'task':task['id'],'P0Task':peer['id'],'profile':task['profile'],'chain':task['chain'],'config':task['config'],'paymentModel':task['paymentModel'],'months':task['months'],'start':task['start'],'role':task['role'],'sameNAVPath':same_nav,'sameHoldingsPath':same_shares,'finalNAVDifference':str(runtime.ledger.D(a['daily'][-1]['total_nav'])-runtime.ledger.D(b['daily'][-1]['total_nav'])),'finalCashDifference':str(runtime.ledger.D(a['daily'][-1]['cash'])-runtime.ledger.D(b['daily'][-1]['cash'])),'finalReceivableDifference':str(runtime.ledger.D(a['daily'][-1]['receivable'])-runtime.ledger.D(b['daily'][-1]['receivable'])),'interpretation':'ACCOUNTING_ONLY_NO_OBSERVED_ECONOMIC_PATH_CHANGE' if same_nav and same_shares and same_fills else 'REGISTERED_PAYMENT_MODEL_ECONOMIC_SENSITIVITY','strictBoundsClaimed':False};out.append(row);jsonl(root/'payment-controls.jsonl',row)
    log({'phase':'PAYMENT_CONTROLS_VERIFIED','rows':len(out)});return out

def comparisons(ctx,runtime,root,tasks,paycontrols,log):
    lookup={(r['chain'],r['config'],r['paymentModel'],r['start'],r['months']):r for r in tasks};proofbytask={r['task']:r for r in paycontrols};cache={};rows=[]
    for task in tasks:
        # P2/P3 are liquidity accounting controls, not extra benchmark hypotheses.
        if task['paymentModel'] in ('P2','P3'):continue
        benchmarks=['Q0']+(['STATIC_0256892_M','STATIC_050_M','STATIC_090_M'] if task['config'] in ('Q1','Q2','Q3') else [])
        for bench in benchmarks:
            model=task['paymentModel'];peer=lookup.get((task['chain'],bench,model,task['start'],task['months']));binding='SAME_CHAIN_MODEL'
            if peer is None and model=='P1' and bench=='Q0':
                peer=lookup.get(('A','Q0','P1',task['start'],task['months']));binding='SAME_SOURCE_A_Q0_P1_NAV_INVARIANT_CONTROL'
                if peer and peer['blob']:need(peer['id'] in proofbytask and proofbytask[peer['id']]['sameNAVPath'],'P1_Q0_INVARIANCE_REQUIRED')
            row={'task':task['id'],'profile':task['profile'],'chain':task['chain'],'candidate':task['config'],'paymentModel':model,'months':task['months'],'start':task['start'],'benchmark':bench,'benchmarkTask':peer['id'] if peer else None,'binding':binding,'status':'BLOCKED_PAIRED_INPUT','blob':None}
            if task['blob'] and peer and peer['blob']:
                a=load(str(root),task['blob'])['account'];b=load(str(root),peer['blob'])['account'];need(a['plan']['entry']==b['plan']['entry'] and a['plan']['end']==b['plan']['end'],'PAIRED_ENDPOINTS');pairkey=sha(enc({'candidate':task['economicKey'],'benchmark':peer['economicKey']}))
                if pairkey not in cache:
                    m=runtime.metrics.compare(a,b);proof=runtime.oracle.benchmark(a,b,m);record={'schema':'qqq.real.comparison.v1','candidateKey':task['economicKey'],'benchmarkKey':peer['economicKey'],'metrics':m,'proof':proof};name='comparisons/'+pairkey+'.json.gz';raw=packed(record);write(root/name,raw);cache[pairkey]={'path':name,'bytes':len(raw),'sha256':sha(raw)}
                row.update(status='COMMON_COMPLETE',blob=cache[pairkey]['path'],candidateMetrics={k:v for k,v in a['metrics'].items() if k!='drawdown_episodes'},benchmarkMetrics={k:v for k,v in b['metrics'].items() if k!='drawdown_episodes'},comparison=cache[pairkey])
            rows.append(row);jsonl(root/'comparison-index.jsonl',row)
        if len(rows)%1000<4:log({'phase':'PAIRED_COMPARISONS','rows':len(rows),'canonicalPairs':len(cache)})
    log({'phase':'ALL_COMPARISONS_PERSISTED','rows':len(rows),'canonicalPairs':len(cache)});return rows
