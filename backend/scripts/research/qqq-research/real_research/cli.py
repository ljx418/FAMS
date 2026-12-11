"""Goal-bound real research entry; offline sandbox and frozen receipts mandatory."""
import argparse,json,base64,sys,os,traceback
from pathlib import Path
HERE=Path(__file__).resolve().parent;sys.path.insert(0,str(HERE))
from intake import need,sha,enc,Context
from runner import write

def main(a):
    need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','SANDBOX_REQUIRED')
    ledger=json.loads(Path('/repo/docs/audits/qqq-research/475_REAL_RESEARCH_INPUTS_PROFILES_ATTEMPT_LEDGER.json').read_bytes());contract=Path('/repo/docs/audits/qqq-research/474_REAL_CONDITIONAL_RESEARCH_FROZEN_CONTRACT.md').read_bytes()
    need(ledger['stageId']=='QQQ-RD-DEVELOPMENT-REAL' and ledger['owner']=='root' and ledger['goalCreatedAt']==1794820841 and sha(contract)==ledger['contract']['sha256'],'CURRENT_STAGE_AUTHORITY')
    rr=[r for r in ledger['runs'] if r['run_id']==a.run_id and r['mode']==a.mode];need(len(rr)==1 and rr[0]['state']=='RESERVED','RUN_AUTHORITY');run=rr[0]
    packet=json.loads(sys.stdin.readline()) if a.mode in ('readback','attacks') else json.load(sys.stdin);need(set(packet['sources'])=={Path(p).name for p in ledger['allowedSources']},'SOURCE_SET')
    for n,h in packet['sources'].items():
        b=(HERE/n).read_bytes();need(sha(b)==h==run['sourceHashes'][n],'SOURCE_HASH');write('/work/code/'+n,b)
    for group in ('ruleInputs','acceptedCore'):
        for n,v in ledger[group].items():
            p=Path('/repo/'+v['path'].split('/financial-asset-manager/')[1]);b=p.read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'RULE_OR_CORE_DRIFT:'+n);write('/work/'+group+'/'+n,b)
    raws={n:base64.b64decode(s,validate=True) for n,s in packet['inputs'].items()}
    for n,b in raws.items():write('/work/inputs/'+n,b)
    write('/work/contract.md',contract);write('/work/authority-snapshot.json',enc(ledger));ctx=Context(raws,ledger)
    from adapter import Runtime
    import runner,checks,report
    runtime=Runtime(ctx,lambda n,b:write('/work/'+n,b));log=lambda x:print(json.dumps(x,ensure_ascii=False),flush=True)
    if a.mode=='minimum':runner.minimum(ctx,runtime,Path('/work/minimum'),log);return
    if a.mode=='checks':checks.run(ctx,runtime,Path('/work/checks'),log);return
    if a.mode in ('full','slice','replay'):
        selection=None if a.mode in ('full','replay') else [t for t in ctx.task_list() if ctx.planmap[t['originalPlan']]['start']=='2014-01-02' and ctx.planmap[t['originalPlan']]['months']==12]
        root=Path('/work/result');tasks,cache=runner.full(ctx,runtime,root,log,selection);payments=runner.controls(ctx,runtime,root,tasks,log);comp=runner.comparisons(ctx,runtime,root,tasks,payments,log);summary,manifest=report.publish(ctx,root,tasks,cache,payments,comp)
        if a.mode!='replay':
            import verify
            proof=verify.full_package(ctx,runtime,root,log,a.mode);write('/work/full-independent-verification.json',enc(proof));log(proof)
        log({'state':'CANONICAL_REPLAY_GENERATED_PENDING_HASH_COMPARISON_AND_FINAL_READBACK' if a.mode=='replay' else 'REAL_CONDITIONAL_CANDIDATE','tasks':len(tasks),'canonicalAccounts':len(cache),'manifestSHA256':sha((root/'manifest.json').read_bytes()),'conclusion':summary['conclusion']});return
    if a.mode in ('readback','attacks'):
        need(packet['resultManifestSHA256']==run['expectedManifestSHA256'],'PINNED_READBACK_MANIFEST')
        root=Path('/work/result')
        for line in sys.stdin:
            item=json.loads(line);n=item['name'];need(not Path(n).is_absolute() and '..' not in Path(n).parts and len(n)<200,'TRANSPORT_PATH');b=base64.b64decode(item['base64'],validate=True);need(len(b)<=128*1024*1024,'TRANSPORT_FILE_LIMIT');write(root/n,b)
        need(sha((root/'manifest.json').read_bytes())==run['expectedManifestSHA256'],'READBACK_PACKAGE_IDENTITY')
        import verify
        proof=verify.full_package(ctx,runtime,root,log,'full' if a.mode=='readback' else 'slice');write('/work/readback.json',enc(proof));log(proof)
        if a.mode=='attacks':checks.package_attacks(ctx,runtime,root,Path('/work/attacks'),log)
        return
    raise ValueError('MODE_NOT_IMPLEMENTED_FAIL_CLOSED')
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--mode',choices=['minimum','checks','slice','full','replay','readback','attacks'],required=True);p.add_argument('--run-id',required=True);a=p.parse_args()
    try:main(a)
    except Exception as e:
        try:write('/work/failure.json',enc({'state':'FAILED_CLOSED','error':type(e).__name__,'reason':str(e)}))
        except Exception:pass
        traceback.print_exc();sys.exit(2)
