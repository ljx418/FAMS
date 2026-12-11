"""Disposable CLI acceptance; synthetic inputs never establish source qualification."""
import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from export_intake import PREREQUISITES, canonical, digest, source_requests

ENTRY='/repo/backend/scripts/research/qqq-research/export_intake.py'
REQUESTS,_=source_requests()
MODE='SYNTHETIC_FIXTURE_ONLY'
checks=[]
def packet(root,provider='tiingo',logical='LQ-QQQ-independent-anchor',rows=None):
    root=Path(root);root.mkdir(parents=True)
    r=REQUESTS[logical]
    if rows is None:rows=[{'date':'2014-01-02T00:00:00.000Z','open':100,'high':102,'low':99,'close':101,'volume':1000,'adjClose':50,'divCash':1,'splitFactor':1},
                            {'date':'2014-01-03T00:00:00.000Z','open':101,'high':103,'low':100,'close':102,'volume':1200,'adjClose':51,'divCash':0,'splitFactor':1}]
    raw=canonical(rows);(root/'prices.json').write_bytes(raw);proof=b'SYNTHETIC ONLY; no data entitlement asserted\n';(root/'proof.txt').write_bytes(proof)
    grant={'logicalId':logical,'activation':r['activation'],'acceptedPrerequisites':sorted(PREREQUISITES.get(r['activation'],set())), 'evidenceHashes':[digest(proof)]}
    activation=canonical({'schema':'qqq.export-activation.v1','evidenceMode':MODE,'grants':[grant]});(root/'activation.json').write_bytes(activation)
    params=r['params'];m={'schema':'qqq.licensed-export-intake.v1','evidenceMode':MODE,
      'entitlement':{'status':'OWNER_REVIEWED','providers':[provider],'researchAllowed':True,'exportAllowed':True,'reviewEvidence':{'file':'proof.txt','bytes':len(proof),'sha256':digest(proof)}},
      'activationReceipt':{'file':'activation.json','bytes':len(activation),'sha256':digest(activation)},
      'payloads':[{'logicalId':logical,'provider':provider,'symbol':r.get('symbol'),'file':'prices.json','bytes':len(raw),'sha256':digest(raw),
      'sourceURL':'https://'+r['host']+r['path'],'format':'tiingo-eod-json' if provider=='tiingo' else 'fmp-nonsplit-json',
      'declaredStart':params.get('from',params.get('startDate')),'declaredEnd':params.get('to',params.get('endDate'))}]}
    save(root,m);return m
def save(root,m):(Path(root)/'intake.json').write_bytes(canonical(m))
def call(root,out,fixture=True,pin=None):
    cmd=[sys.executable,'-B',ENTRY,'--manifest',str(Path(root)/'intake.json'),'--sha256',pin or digest((Path(root)/'intake.json').read_bytes()),'--out',str(out)]
    if fixture:cmd.append('--fixture')
    result=subprocess.run(cmd,capture_output=True,text=True,timeout=15)
    if 'SENTINEL_CREDENTIAL_DO_NOT_LOG' in result.stdout+result.stderr:raise AssertionError('secret leaked')
    return result
def accepted(name,root,out):
    r=call(root,out);assert r.returncode==0,(name,r.stdout,r.stderr);checks.append(name);return json.loads((Path(out)/'intake-result.json').read_text())
def rejected(name,change=None,rows=None,fixture=True,pin=None,provider='tiingo',logical='LQ-QQQ-independent-anchor'):
    root=Path('/work/cases')/name;m=packet(root,provider,logical,rows)
    if change:change(root,m);save(root,m)
    r=call(root,root/'out',fixture,pin);assert r.returncode!=0,(name,r.stdout);checks.append(name)
    if (root/'out/intake-result.json').exists():assert json.loads((root/'out/intake-result.json').read_text())['QQQ1Accepted'] is False
    return r

def main():
    root=Path('/work/a');packet(root);result=accepted('tiingo_actual_cli_fixture',root,'/work/result-a')
    assert result['nominalExecutionQualified'] is False and result['marketGETDelta']==0 and result['logicalIdsClosed']==[]
    entry=result['payloads'][0];rows=json.loads((Path('/work/result-a')/entry['normalizedFile']).read_text())
    assert rows[0]['open']=='100' and rows[0]['close']=='101' and rows[0]['session']=='2014-01-02'
    assert entry['quality']['paymentDatesAccepted'] is False and entry['quality']['dividendExDateObservations']==1
    assert digest((Path('/work/result-a')/entry['rawFile']).read_bytes())==entry['sha256'];assert digest((Path('/work/result-a')/entry['normalizedFile']).read_bytes())==entry['normalizedSHA256']
    b=Path('/work/b');packet(b);accepted('second_absolute_root',b,'/work/result-b')
    assert (Path('/work/result-a/intake-result.json').read_bytes()==Path('/work/result-b/intake-result.json').read_bytes());checks.append('deterministic_roots')
    r=call(root,'/work/result-a');assert r.returncode!=0;checks.append('output_replay_rejected')
    fmp=[{'symbol':'QQQ','date':'2014-01-02','open':100,'high':102,'low':99,'close':101,'volume':1000}]
    f=Path('/work/fmp');packet(f,'fmp','LQ-QQQ-minimal-raw',fmp);accepted('fmp_nonsplit_raw_fields',f,'/work/result-fmp')
    rejected('real_cli_rejects_fixture_manifest',fixture=False)
    rejected('wrong_manifest_pin',pin='0'*64)
    rejected('entitlement_pending',lambda p,m:m['entitlement'].__setitem__('status','PENDING'))
    rejected('research_not_allowed',lambda p,m:m['entitlement'].__setitem__('researchAllowed',False))
    rejected('wrong_provider',lambda p,m:m['payloads'][0].__setitem__('provider','fmp'))
    rejected('wrong_symbol',lambda p,m:m['payloads'][0].__setitem__('symbol','SPY'))
    rejected('credential_query',lambda p,m:m['payloads'][0].__setitem__('sourceURL',m['payloads'][0]['sourceURL']+'?token=SENTINEL_CREDENTIAL_DO_NOT_LOG'))
    rejected('wrong_raw_hash',lambda p,m:m['payloads'][0].__setitem__('sha256','0'*64))
    rejected('wrong_window',lambda p,m:m['payloads'][0].__setitem__('declaredStart','1999-01-01'))
    rejected('traversal',lambda p,m:m['payloads'][0].__setitem__('file','../prices.json'))
    rejected('duplicate_ids',lambda p,m:m['payloads'].append(copy.deepcopy(m['payloads'][0])))
    rejected('file_alias',lambda p,m:m['payloads'][0].__setitem__('file','proof.txt'))
    rejected('full_dormant',provider='fmp',logical='LQ-QQQ-development',rows=fmp)
    rejected('optional_dormant',provider='fmp',logical='LQ-QQQM-validation',rows=fmp)
    def activation_gap(p,m):
        value=json.loads((p/'activation.json').read_text());value['grants'][0]['acceptedPrerequisites']=[]
        raw=canonical(value);(p/'activation.json').write_bytes(raw);m['activationReceipt'].update(bytes=len(raw),sha256=digest(raw))
    rejected('activation_prerequisites_missing',activation_gap)
    def symlink(p,m):(p/'prices.json').unlink();(p/'prices.json').symlink_to('/work/a/prices.json')
    rejected('payload_symlink',symlink)
    def hardlink(p,m):os.link(p/'prices.json',p/'alias.json')
    rejected('payload_hardlink',hardlink)
    os.symlink('/work/a','/work/input-parent-link');r=call('/work/input-parent-link','/work/parent-link-out');assert r.returncode!=0;checks.append('parent_symlink')
    good=[{'date':'2014-01-02T00:00:00.000Z','open':100,'high':102,'low':99,'close':101,'volume':1000}]
    for name,row in [('only_adjusted',{'date':'2014-01-02','adjOpen':100,'adjHigh':102,'adjLow':99,'adjClose':101,'adjVolume':1000}),
                     ('bad_envelope',{**good[0],'open':98}),('fractional_volume',{**good[0],'volume':1.5}),
                     ('future_date',{**good[0],'date':'2016-01-01'}),('bad_date',{**good[0],'date':'2014-02-30'}),
                     ('wrong_row_symbol',{**good[0],'symbol':'SPY'}),('unknown_column',{**good[0],'payDate':'2014-01-02'})]:
        rejected(name,rows=[row])
    rejected('duplicate_sessions',rows=good+good)
    def replace_raw(payload):
        def change(p,m):(p/'prices.json').write_bytes(payload);m['payloads'][0].update(bytes=len(payload),sha256=digest(payload))
        return change
    rejected('duplicate_json_keys',replace_raw(b'[{"date":"2014-01-02","open":1,"open":2}]'))
    rejected('nonfinite_json',replace_raw(b'[{"date":"2014-01-02","open":NaN}]'))
    rejected('provider_error_secret_not_logged',replace_raw(b'{"error":"SENTINEL_CREDENTIAL_DO_NOT_LOG"}'))
    output={'status':'PASS_OFFLINE_SYNTHETIC_READINESS_ONLY','checks':checks,'realProviderPayloads':0,'QQQ1Accepted':False,'marketGETDelta':0}
    Path('/work/intake-acceptance.json').write_bytes(canonical(output));print(json.dumps({'status':output['status'],'checks':len(checks),'realProviderPayloads':0}))
if __name__=='__main__':main()
