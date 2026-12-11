"""Goal-bound offline QA entry; no application imports or network."""
import argparse,base64,json,os,sys,traceback
from pathlib import Path
HERE=Path(__file__).resolve().parent;sys.path.insert(0,str(HERE))
from intake import need,sha,enc,load

def save(name,b):
    p=Path('/work')/name;p.parent.mkdir(parents=True,exist_ok=True)
    with p.open('xb') as f:f.write(b)
def main(a):
    need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','SANDBOX_REQUIRED')
    packet=json.load(sys.stdin);ledger=json.loads(Path('/repo/docs/audits/qqq-research/464_EMPIRICAL_R_QA_INPUTS_ATTEMPT_LEDGER.json').read_bytes());contract=Path('/repo/docs/audits/qqq-research/463_EMPIRICAL_R_QA_FROZEN_CONTRACT.md').read_bytes()
    need(ledger['goalCreatedAt']==1794817373 and ledger['owner']=='root' and ledger['stageId']=='QQQ-R-EMPIRICAL-QA' and sha(contract)==ledger['contract']['sha256'],'AUTHORITY_DRIFT')
    rr=[r for r in ledger['runs'] if r['run_id']==a.run_id and r['mode']==a.mode];need(len(rr)==1 and rr[0]['state']=='RESERVED','RUN_AUTHORITY');run=rr[0]
    need(set(packet['sources'])=={Path(p).name for p in ledger['allowedSources']},'SOURCE_SET')
    for n,h in packet['sources'].items():
        b=(HERE/n).read_bytes();need(sha(b)==h==run['sourceHashes'][n],'SOURCE_HASH');save('code/'+n,b)
    raws={n:base64.b64decode(v,validate=True) for n,v in packet['inputs'].items()}
    for n,b in raws.items():save('inputs/'+n,b)
    save('contract.md',contract);save('authority-snapshot.json',enc(ledger))
    import build,verify,checks
    if a.mode=='readback':
        load(raws,ledger,'full')
        files={n:base64.b64decode(v,validate=True) for n,v in packet['files'].items()};result=verify.verify(raws,ledger,files,'full');save('readback.json',enc(result));print(json.dumps(result),flush=True);return
    data=load(raws,ledger,a.mode);print(json.dumps({'phase':'EXACT_ACCEPTED_G2_PROJECTIONS_REBUILT','sourceRows':{k:len(v) for k,v in data['sources'].items()}}),flush=True)
    if a.mode=='minimal':
        save('decision-falsifiers.json',enc(checks.fixture(data,ledger)));save('input-negatives.json',enc(checks.input_negatives(raws,ledger,a.mode)));print(json.dumps({'phase':'DECISION_AND_INPUT_FALSIFIERS_PASSED'}),flush=True)
    files=checks.signed(build.assemble(data,ledger));print(json.dumps({'phase':'QA_PACKAGE_BUILT','payloads':len(files)-1}),flush=True)
    for n,b in files.items():save('package/'+n,b)
    result=verify.verify(raws,ledger,files,a.mode);save('independent-verification.json',enc(result));print(json.dumps(result),flush=True)
    if a.mode=='minimal':save('package-negatives.json',enc(checks.package_negatives(raws,ledger,files,a.mode)))
    print(json.dumps({'state':'QA_CANDIDATE','mode':a.mode,'manifestSHA256':sha(files['manifest.json'])}),flush=True)
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--mode',choices=['minimal','full','readback'],required=True);p.add_argument('--run-id',required=True);a=p.parse_args()
    try:main(a)
    except Exception as e:
        try:save('failure.json',enc({'state':'FAILED_CLOSED','reason':str(e)}))
        except Exception:pass
        traceback.print_exc();sys.exit(2)
