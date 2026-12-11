"""Same-C0 proof strengthening and null metadata repair; never calls producer.execute/run."""
import sys,os,json,tarfile,re,gzip,copy,traceback
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/hsbc_entry')
from fee_runtime import NetRuntime
from oracle import observe
from entry import Features,Context,summary,enc,sha,need,DOC
OUT=Path('/work')
def write(n,v):
 p=OUT/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(enc(v))
def unpack():
 for n in ('inputs','original','fixtures','accounts'):(OUT/n).mkdir()
 total=0;count=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for r in t:
   count+=1;total+=r.size;need(r.isfile() and re.fullmatch(r'[A-Za-z0-9_.-]+',r.name) and count<=3600 and total<=512*1024*1024,'PACKAGE_BOUNDARY')
   dest=OUT/('original' if r.name.startswith(('a__','producer_')) else 'fixtures' if r.name.startswith('negative__') else 'inputs')/r.name
   need(not dest.exists(),'DUPLICATE_INPUT');dest.write_bytes(t.extractfile(r).read())
def main():
 need(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1' and not Path('/proc/net/route').read_text().splitlines()[1:],'ISOLATION')
 stage=json.loads((DOC/'686_HSBC_NET_ATTEMPT_LEDGER.json').read_bytes());need(stage['state']=='CODEX_FIX_VALIDATION' and stage['owner']=='root' and stage['C0Used']==1 and not stage['halted429'],'AUTHORITY')
 need(sha((DOC/stage['contract']).read_bytes())==stage['contractSHA256'],'CONTRACT_ID')
 for n,v in stage['sourceIdentities'].items():
  b=Path('/repo',n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'SOURCE_ID:'+n);p=OUT/'source-snapshot'/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
 write('stage-at-start.json',stage);unpack();original=OUT/'original';pm=(original/'producer_manifest.json').read_bytes();need(sha(pm)==stage['producerManifestSHA256'],'PRODUCER_MANIFEST_ID');manifest=json.loads(pm)
 for p in (OUT/'inputs').iterdir():
  v=manifest['files']['inputs/'+p.name];b=p.read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'INPUT_ID')
 for new,old in [('producer_index.json','account-index.json'),('producer_summary.json','summary.json'),('producer_recipe.json','effective-recipe.json'),('producer_controls.json','controls.json'),('producer_minimum.json','minimum-receipt.json')]:
  p=original/new;v=manifest['files'][old];b=p.read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'C0_OUTPUT_ID')
 ctx=Context(OUT/'inputs',json.loads((DOC/'621_FIXED_VALIDATION_ATTEMPT_LEDGER.json').read_bytes()));ft=Features(ctx);runtime=NetRuntime(ctx,ft)
 need(runtime.delta['effectiveLedgerSHA256']==json.loads((original/'producer_recipe.json').read_bytes())['effectiveLedgerSHA256'],'NO_LEDGER_ECONOMIC_DELTA')
 # The original two falsifying ledgers must now fail before accepting the full set.
 negative_hashes={'missing-all-monthends':'2aa1f1ce4f8b5d3fb799852b9eddf33ecb6e42314b5fa0b2d0a48d4c685bea2c','missing-funded-second-tranche':'9395e0ae2b9c01c0c33fc7af8f33fc4709a913a8d09173a6f440fb28c4594ed1'};negative=[]
 for name,digest in negative_hashes.items():
  b=(OUT/'fixtures'/('negative__'+name+'.json.gz')).read_bytes();need(sha(b)==digest,'NEGATIVE_ID');r=json.loads(gzip.decompress(b))
  try:observe(ctx,ft,r['data'],r['plan'],r['account'],runtime.cost_oracle);raise AssertionError('FALSIFYING_LEDGER_ACCEPTED:'+name)
  except ValueError as e:negative.append({'case':name,'rejected':True,'reason':str(e)})
 write('strengthened-negative-controls.json',negative);print('ORIGINAL_TWO_FALSIFIERS_REJECTED',flush=True)
 rows=json.loads((original/'producer_index.json').read_bytes());need(len(rows)==3456 and len(set(r['key'] for r in rows))==3456,'ACCOUNT_SET');fixed=0;totaldays=0;null_negative=False;proofs=[]
 for i,row in enumerate(rows):
  oldbytes=(original/('a__'+row['key']+'.json.gz')).read_bytes();v=manifest['files'][row['path']];need(sha(oldbytes)==row['sha256']==v['sha256'] and len(oldbytes)==v['bytes'],'CANONICAL_ID');record=json.loads(gzip.decompress(oldbytes));a=record['account'];plan=record['plan'];data,base,_=ctx.make('Q0',row['entry'],row['end']);expected={**base,'config':row['arm'],'cost_profile':row['profile'],'fee_clock_anchor':'2026-11-23'}
  need(plan==expected and record['inputRecipeSHA256']==sha(enc({'data':data,'plan':plan})),'RECIPE_PARITY')
  before=sha(enc({k:v for k,v in a.items() if k!='metrics'}));old_metrics=copy.deepcopy(a['metrics']);changed=False
  if a['metrics']['fee_to_gross_profit'] is not None and 'fee_to_gross_profit' in a['metrics']['null_reasons']:
   a['metrics']['null_reasons'].pop('fee_to_gross_profit');fixed+=1;changed=True
  need(before==sha(enc({k:v for k,v in a.items() if k!='metrics'})) and enc({k:v for k,v in old_metrics.items() if k!='null_reasons'})==enc({k:v for k,v in a['metrics'].items() if k!='null_reasons'}),'METADATA_ONLY_CHANGE')
  proof=observe(ctx,ft,data,plan,a,runtime.cost_oracle)
  if changed and not null_negative:
   bad=copy.deepcopy(a);bad['metrics']['null_reasons']['fee_to_gross_profit']='NONPOSITIVE_GROSS_PROFIT'
   try:observe(ctx,ft,data,plan,bad,runtime.cost_oracle);raise AssertionError('STALE_NULL_REASON_ACCEPTED')
   except ValueError as e:need('METRIC_NULL_REASON_CONSISTENCY' in str(e),'NULL_REASON_NEGATIVE');null_negative=True
  record.update(proof=proof,proofRevision='HN685_ROOT_V2',originalC0ArtifactSHA256=sha(oldbytes),metadataCorrection=changed);b=gzip.compress(enc(record),mtime=0);dest=OUT/row['path'];dest.write_bytes(b);row['originalC0SHA256']=row['sha256'];row['sha256']=sha(b);row['proofRevision']='HN685_ROOT_V2';totaldays+=proof['dailyRows'];proofs.append({'key':row['key'],'dailyRows':proof['dailyRows'],'economicIdentitySHA256':before,'metadataCorrected':changed,'sha256':sha(b)})
  if (i+1)%144==0:print(json.dumps({'reobservedAccounts':i+1,'metadataCorrections':fixed}),flush=True)
 need(fixed==68 and null_negative,'EXACT_NULL_METADATA_DENOMINATOR');s=summary(rows);need(enc(s)==(original/'producer_summary.json').read_bytes(),'SUMMARY_ECONOMICS_UNCHANGED');write('summary.json',s);write('account-index.json',rows);write('proof-index.json',proofs)
 result={'state':'PASSED_CANONICAL_V2_REOBSERVATION','accounts':3456,'dailyRows':totaldays,'metadataCorrections':fixed,'economicPathsRerun':0,'allEconomicBytesUnchanged':True,'allNumericMetricsUnchanged':True,'originalTwoFalsifiersRejected':True,'staleNullReasonRejected':null_negative,'summaryByteParity':True,'remainingMustFix':0,'originalControlsReused':json.loads((original/'producer_controls.json').read_bytes()),'effectiveLedgerSHA256':runtime.delta['effectiveLedgerSHA256']};write('reobservation-receipt.json',result)
 files={str(p.relative_to(OUT)):{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in sorted(OUT.rglob('*')) if p.is_file() and '.sandbox-root' not in p.parts and p.name not in ('stdout.log','stderr.log','result-manifest.json')};write('result-manifest.json',{'files':files});print('ALL_3456_CANONICAL_V2_PASSED',flush=True)

if __name__=='__main__':
 originalOut,originalErr=sys.stdout,sys.stderr
 with (OUT/'stdout.log').open('x',buffering=1) as so,(OUT/'stderr.log').open('x',buffering=1) as se:
  class Tee:
   def __init__(self,c,f):self.c,self.f=c,f
   def write(self,s):self.c.write(s);self.f.write(s);return len(s)
   def flush(self):self.c.flush();self.f.flush()
  sys.stdout,sys.stderr=Tee(originalOut,so),Tee(originalErr,se)
  try:main()
  except BaseException as e:write('failure.json',{'type':type(e).__name__,'error':str(e)});traceback.print_exc();raise
  finally:sys.stdout.flush();sys.stderr.flush();sys.stdout,sys.stderr=originalOut,originalErr
