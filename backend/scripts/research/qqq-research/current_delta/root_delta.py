"""708 same-C0 correction: failure-budget controls + metadata-only stats patch."""
import sys,json,hashlib,copy,os
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_delta')
import eod_tail as e
from qualify import overlap_statistics
ROOT=Path('/work')
def main():
 bundle=json.loads(sys.stdin.buffer.read(2*1024*1024));original=bundle['qualification'];assert hashlib.sha256(json.dumps(original,sort_keys=True).encode()).hexdigest()==bundle['qualificationCanonicalSHA256']
 patched=copy.deepcopy(original)
 for r in patched['reports'].values():r['overlapStatistics']=overlap_statistics(r['overlap'])
 assert patched['features']==original['features']
 check=copy.deepcopy(patched)
 for r in check['reports'].values():r.pop('overlapStatistics')
 assert check==original
 (ROOT/'qualification.json').write_text(json.dumps(patched,ensure_ascii=False,indent=2)+'\n')
 ledger=json.loads(Path('/repo/docs/audits/qqq-research/710_CURRENT_DELTA_NETWORK_LEDGER.json').read_text());binding=json.loads(Path('/repo/docs/audits/qqq-research/EODHD_FREE_CREDENTIAL_BINDING.json').read_text());request=ledger['requestManifest']['EOD_QQQ'];fake=b'synthetic.current_delta.only_1234';oldsha=e.sha;e.sha=lambda b:binding['fingerprint'] if bytes(b)==fake else oldsha(b)
 os.environ['FAMS_QQQ_PUBLIC_JOB']='synthetic-negative-control';ledger['reservation']={'id':'EOD_QQQ','jobId':'synthetic-negative-control'}
 class Secret:
  def __init__(self,fd):self._value=bytearray(fake)
  def reflected(self,b):return fake in b
  def close(self):self._value.clear()
 e.EodSecretFD=Secret;results={}
 for name in ('positive','partial','limit','reflection'):
  case=ROOT/('case-'+name);case.mkdir();e.ROOT=case;req=copy.deepcopy(request)
  if name=='limit':req['maxBytes']=1
  class Transport:
   audit=[{'mock':True,'realNetwork':False}]
   def __init__(self,*a):pass
   def __call__(self,r):
    def chunks():
     yield fake if name=='reflection' else b'{}'
     if name=='partial':raise OSError('synthetic stream interruption')
    return 200,{},chunks()
   def close(self):pass
  e.BoundTLS=Transport;r=e.run(ledger,req,'live');results[name]=r
  expected=len(fake) if name=='reflection' else 2;assert r['bytes']==expected
  if name=='positive':assert r['state']=='RAW_CAPTURED_UNQUALIFIED' and r['bodyPersisted'] and (case/'response.raw').read_bytes()==b'{}'
  else:assert r['state']=='FAILED' and not r['bodyPersisted'] and r['rawSHA256'] is None and not (case/'response.raw').exists()
 e.sha=oldsha
 out={'state':'PASSED_ROOT_CORRECTION_DELTA','findingsClosed':['CD708-01','CD708-02'],'failureBytesCases':{k:{'reportedBytes':v['bytes'],'state':v['state'],'bodyPersisted':v['bodyPersisted']} for k,v in results.items()},'actualFeaturesUnchanged':True,'allOriginalQualificationFieldsUnchanged':True,'overlapStatistics':patched['reports']['QQQ']['overlapStatistics'],'networkCalls':0,'oldEconomicReruns':0,'syntheticSecretOnly':True}
 (ROOT/'root-delta.json').write_text(json.dumps(out,indent=2)+'\n');(ROOT/'stdout.log').write_text(json.dumps(out)+'\n');(ROOT/'stderr.log').write_text('');print(json.dumps(out))
if __name__=='__main__':main()
