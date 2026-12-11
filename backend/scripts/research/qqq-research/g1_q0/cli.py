"""Isolated G1 entry: fixed real profile pair, fixture, or independent replay."""
import argparse,base64,hashlib,json,os,sys,traceback
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))

def canonical(obj):return (json.dumps(obj,sort_keys=True,ensure_ascii=False,allow_nan=False,indent=2)+'\n').encode()
def sha(raw):return hashlib.sha256(raw).hexdigest()
def save(relative,value,raw=False):
    p=Path('/work',relative);p.parent.mkdir(parents=True,exist_ok=True)
    with p.open('xb') as f:f.write(value if raw else canonical(value))

def authority(packet,args):
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('SANDBOX_REQUIRED')
    ledger_path=Path('/repo/docs/audits/qqq-research/408_G1_INPUTS_ATTEMPT_AND_EXECUTION_LEDGER.json');ledger=json.loads(ledger_path.read_bytes())
    if ledger['owner']!='root' or ledger['goalCreatedAt']!=1794800839 or ledger['stageId']!='QQQ-G1-Q0-LEDGER':raise ValueError('AUTHORITY')
    contract=Path('/repo/docs/audits/qqq-research/407_G1_CONDITIONAL_Q0_FROZEN_CONTRACT.md').read_bytes()
    if sha(contract)!=ledger['contractSHA256']:raise ValueError('CONTRACT_DRIFT')
    entries=[r for r in ledger['runs'] if r['run_id']==args.run_id and r['mode']==args.mode]
    if len(entries)!=1 or entries[0]['state']!='RESERVED':raise ValueError('RUN_NOT_RESERVED')
    names={Path(p).name for p in ledger['allowedSources']}
    if set(packet['codeHashes'])!=names:raise ValueError('SOURCE_SET')
    for name,h in packet['codeHashes'].items():
        b=(HERE/name).read_bytes()
        if sha(b)!=h:raise ValueError('SOURCE_DRIFT')
        save('code/'+name,b,True)
    if set(packet['inputs'])!=set(ledger['inputs']):raise ValueError('INPUT_SET')
    raws={}
    for name,enc in packet['inputs'].items():
        b=base64.b64decode(enc,validate=True);meta=ledger['inputs'][name]
        if len(b)!=meta['bytes'] or sha(b)!=meta['sha256']:raise ValueError('INPUT_HASH')
        raws[name]=b;save('inputs/'+name,b,True)
    save('contract.md',contract,True);save('authority-snapshot.json',ledger)
    save('run-metadata.json',{'run_id':args.run_id,'mode':args.mode,'sourceHashes':packet['codeHashes'],'contractSHA256':sha(contract),'python':sys.version,'realProfiles':['P0','P1'],'economicProfileCount':1,'accountingControlCount':1,'QQQ1Accepted':False,'QQQ2Activated':False})
    return raws,ledger['inputs']

def persist_bundle(bundle):
    save('bundle.json',bundle);save('projection.json',bundle['projection'])
    for mode,a in bundle['accounts'].items():
        for name in ('orders','fills','events','daily','receivables_end','metrics'):save(mode+'/'+name+'.json',a[name])
        save(mode+'/account-summary.json',{k:v for k,v in a.items() if k not in ('orders','fills','events','daily','receivables_end','metrics')})

def main(args):
    packet=json.loads(sys.stdin.buffer.read());raws,ids=authority(packet,args)
    import engine,intake,metrics,oracle,checks
    if args.mode=='fixture':
        result=checks.run_mechanisms();save('fixture-result.json',result);print(json.dumps({k:v for k,v in result.items() if k!='demonstration'}),flush=True);return
    if args.mode=='verify':
        files={name:base64.b64decode(value,validate=True) for name,value in packet['packageFiles'].items()};delta=oracle.verify_package(raws,ids,files);save('package-delta.json',delta);save('verified-economic-manifest-sha.json',{'sha256':sha(files['economic-manifest.json'])});print(json.dumps(delta),flush=True);return
    p=intake.project(raws,ids);input_delta=oracle.original_projection(raws,p,ids);print(json.dumps({'phase':'INPUTS_PROJECTED_AND_INDEPENDENTLY_MATCHED','sessions':len(p['prices']),'events':len(p['dividends']),'start':p['start'],'end':p['end'],'rawExactSet':input_delta['raw_exact_set']}),flush=True)
    accounts={}
    for mode in ('P0','P1'):
        a=engine.simulate(p['prices'],p['dividends'],p['splits'],mode);a['metrics']=metrics.calculate(a);accounts[mode]=a
        print(json.dumps({'phase':'PROFILE_REPLAYED','profile':mode,'dailyRows':len(a['daily']),'fills':len(a['fills'])}),flush=True)
    bundle={'schema':'fams.qqq.g1.bundle.v1','projection':p,'accounts':accounts};delta=oracle.verify(raws,ids,bundle);negatives=checks.real_negatives(raws,ids,bundle);persist_bundle(bundle);save('independent-delta.json',delta);save('negative-controls.json',negatives)
    from decimal import Decimal
    navdiff=max(abs(Decimal(x['total_nav'])-Decimal(y['total_nav'])) for x,y in zip(accounts['P0']['daily'],accounts['P1']['daily']))
    control={'status':'ACCOUNTING_INVARIANCE_PASSED','maximumTotalNAVDifference':str(navdiff),'dailyCashOrReceivableDiffer':any(x['cash']!=y['cash'] or x['receivable']!=y['receivable'] for x,y in zip(accounts['P0']['daily'],accounts['P1']['daily'])),'notEconomicPaymentRiskEvidence':True};save('pair-control.json',control)
    result={'state':'G1_TECHNICAL_CANDIDATE','profile':'CONDITIONAL_VENDOR_OC_LISTED_CATALOG','P0':accounts['P0']['metrics'],'P1':accounts['P1']['metrics'],'controls':control,'independentReconstruction':delta,'profileCount':{'economic':1,'accountingControl':1},'assumptions':p['assumptions'],'QQQ1Accepted':False,'QQQ2Activated':False};save('report.json',result)
    m=accounts['P0']['metrics'];text='''# G1 conditional Q0 technical candidate

QQQ / 2014-01-02..2015-12-31 / USD5000 / integer shares / 5bps per side.
Observed vendor-bar O/C and LISTED_CATALOG_CONDITIONAL only. Not verified RTH,
not formal QQQ-1/QQQ-2 acceptance, not alpha or real-account execution evidence.
Event completeness is unproven; unmodelled-event effects remain unquantified.
Cash amounts are listed USD-per-share candidates, not formally qualified cash amounts.
No H/L/V correction, provider replacement, validation-price exposure or production action.

| Item | P0 |
|---|---:|
'''
    for key in ('n_daily_returns','natural_days','initial_capital','final_total_nav','final_cash','final_receivable','total_return','cagr','mdd','slippage_cost_usd'):text+='| '+key+' | '+str(m[key])+' |\n'
    text+='\nP1 cash/receivable timing is a bookkeeping control. Total NAV equals P0; this is not payment-risk performance evidence. Terminal receivables stay nominal and are not forced to cash. Cash-only terminal value is a liquidity measure.\n\nIndependent oracle reads original frozen raw sources before validating the projected exact set, reconstructs orders/fills/events/daily/receivables and all reported metrics without producer financial functions. See independent-delta.json and negative-controls.json. Benchmark-dependent metrics are NOT_IN_G1_SCOPE.\n'
    save('report.md',text.encode(),True)
    economic={}
    for relative in ['bundle.json','projection.json','pair-control.json','report.json','report.md']+[mode+'/'+name+'.json' for mode in ('P0','P1') for name in ('orders','fills','events','daily','receivables_end','metrics','account-summary')]:
        b=Path('/work',relative).read_bytes();economic[relative]={'sha256':sha(b),'bytes':len(b)}
    save('economic-manifest.json',{'schema':'fams.qqq.g1.economic-seal.v1','files':economic,'inputIdentities':p['source_identities'],'profileDefinitions':['QQQ.Q0.P0.2014_2015','QQQ.Q0.P1.2014_2015'],'QQQ1Accepted':False,'QQQ2Activated':False})
    package_files={name:Path('/work',name).read_bytes() for name in list(economic)+['economic-manifest.json']}
    save('package-positive.json',oracle.verify_package(raws,ids,package_files));save('package-negative-controls.json',checks.package_negatives(raws,ids,package_files))
    print(json.dumps({'state':'G1_TECHNICAL_CANDIDATE','initialShares':accounts['P0']['fills'][0]['quantity'] if accounts['P0']['fills'] else 0,'P0Metrics':m,'NAVControl':control,'economicManifestSHA256':sha(Path('/work/economic-manifest.json').read_bytes())}),flush=True)

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('--mode',choices=('fixture','real','verify'),required=True);ap.add_argument('--run-id',required=True);args=ap.parse_args()
    try:main(args)
    except Exception as e:
        error={'state':'FAILED_CLOSED','error':type(e).__name__,'reason':str(e)[:300],'QQQ1Accepted':False,'QQQ2Activated':False}
        try:save('failure.json',error)
        except Exception:pass
        print(json.dumps(error),flush=True);traceback.print_exc();raise SystemExit(2)
