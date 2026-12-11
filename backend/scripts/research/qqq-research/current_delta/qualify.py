"""708 deterministic field qualification and primary-HF / EOD-gap-only merge."""
import sys,json,tarfile,hashlib,traceback,io
from decimal import Decimal as D
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
import physical_acquisition as p
ROOT=Path('/work');DOC=Path('/repo/docs/audits/qqq-research');sha=lambda b:hashlib.sha256(b).hexdigest()
def need(v,m):
 if not v:raise ValueError(m)
def load(name):return json.loads((ROOT/name).read_text())
def lines(name):return [json.loads(x) for x in (ROOT/name).read_bytes().splitlines()]
def basic(r):
 vals={k:D(str(r[k])) for k in ('open','high','low','close')}
 need(all(x.is_finite() and x>0 for x in vals.values()),'FINITE_PRICE')
 need(vals['low']<=min(vals['open'],vals['close'])<=max(vals['open'],vals['close'])<=vals['high'],'OHLC')
 need(type(r['volume']) is int and r['volume']>=0,'VOLUME');return vals
def overlap_statistics(overlap):
 values=sorted(D(v) for row in overlap for v in row['relativeOHLC'].values());n=len(values)
 median=(values[(n-1)//2]+values[n//2])/2 if n else None
 return {'overlapDates':len(overlap),'OHLCComparisons':n,'maxRelativeOHLC':str(values[-1]) if n else None,'medianRelativeOHLC':str(median) if n else None,'maxBasisPoints':str(values[-1]*10000) if n else None,'medianBasisPoints':str(median*10000) if n else None,'fixedRejectionThresholdRelative':'0.005','fixedRejectionThresholdBasisPoints':'50','noOverlapDoesNotMeanZeroDifference':True}
def merge(primary,tail,symbol,expected,splits):
 need(primary and [x['date'] for x in primary]==sorted({x['date'] for x in primary}),'PRIMARY_DATES')
 source={x['date']:dict(x) for x in primary};overlap=[];inserted=[];used={}
 for r in primary:
  need(r['symbol']==symbol and r['date'] in expected,'PRIMARY_SCOPE');basic(r)
  used[r['date']]={'provider':'HF_DEFEATBETA_YAHOO','revision':r['revision']}
 for r in tail:
  day=r['date'];need(day in expected and day not in inserted,'TAIL_DATE');vals=basic(r)
  future=D(1)
  for a in splits:
   if a['symbol']==symbol and day<a['date']<=expected[-1]:future*=D(a['numerator'])/D(a['denominator'])
  adjusted={k:vals[k]/future for k in vals}
  n={'symbol':symbol,'date':day,**{k:str(v) for k,v in adjusted.items()},'volume':r['volume'],'provider':'EODHD_OWNER_FREE_ACTUAL_ENDPOINT','basis':'RAW_EODHD_NORMALIZED_BY_LISTED_EFFECTIVE_SPLITS','vendorOriginal':{k:str(v) for k,v in vals.items()}}
  if day in source:
   diffs={k:abs(adjusted[k]-D(source[day][k]))/D(source[day][k]) for k in adjusted};need(max(diffs.values())<=D('.005'),'CROSS_SOURCE_OVERLAP_CONFLICT')
   overlap.append({'date':day,'relativeOHLC':{k:str(v) for k,v in diffs.items()},'HF':{k:source[day][k] for k in adjusted},'EODHDAdjusted':{k:str(v) for k,v in adjusted.items()}})
  else:source[day]=n;inserted.append(day);used[day]={'provider':'EODHD_OWNER_FREE_ACTUAL_ENDPOINT','request':'EOD_QQQ'}
 if tail:need(len(overlap)>=5,'OVERLAP_MIN5')
 rows=[source[d] for d in sorted(source)];actual=[r['date'] for r in rows]
 missing=[d for d in expected if d not in source];extra=[d for d in actual if d not in expected]
 qualified=not missing and not extra and len(rows)>=252 and actual[-1]==expected[-1]
 return rows,{'qualified':qualified,'first':actual[0],'last':actual[-1],'rows':len(rows),'missingSessions':missing,'extraSessions':extra,'overlap':overlap,'overlapStatistics':overlap_statistics(overlap),'EODGapDates':inserted,'perDateSources':used}
def main():
 m=json.loads((DOC/'713_CURRENT_DELTA_QUALIFICATION_INPUTS.json').read_text());got=set();total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for item in t:
   need(item.isfile() and item.name in m['files'] and item.name not in got,'INPUT_SCOPE');f=m['files'][item.name];total+=item.size;need(total<70*1024*1024 and item.size==f['bytes'],'INPUT_SIZE');b=t.extractfile(item).read();need(sha(b)==f['sha256'],'INPUT_HASH');(ROOT/item.name).write_bytes(b);got.add(item.name)
 need(got==set(m['files']),'MISSING_INPUT');pa,pq=p.arrow_load()
 spec=load('spec.json');split=(ROOT/'HF_SPLIT.raw').read_bytes();need(sha(split)==spec['hashes']['US/stock_split_events.parquet'],'SPLIT_FILE_PIN')
 pf=pq.ParquetFile(io.BytesIO(split));ids=pf.read(columns=['symbol','report_date'],use_threads=False).to_pylist();mask=pa.array([x['symbol'] in ('QQQ','SPY') and m['begin']<=x['report_date']<=m['asOfSession'] for x in ids],type=pa.bool_());events=pf.read(use_threads=False).filter(mask).to_pylist();splits=[]
 for e in events:
  a,b=e['split_factor'].split(':');need(int(a)>0 and int(b)>0,'SPLIT_RATIO');splits.append({'symbol':e['symbol'],'date':e['report_date'],'numerator':a,'denominator':b})
 sessions=lines('sessions.jsonl');need([x['date'] for x in sessions]==sorted({x['date'] for x in sessions}),'CALENDAR_ORDER')
 expected=[x['date'] for x in sessions if m['begin']<=x['date']<=m['asOfSession']];need(expected and expected[-1]==m['asOfSession'],'ASOF_SESSION')
 eod=load('EOD_QQQ.raw');need(isinstance(eod,list) and eod,'EOD_NOT_PRICE_ARRAY');need([x['date'] for x in eod]==sorted({x['date'] for x in eod}),'EOD_DUPLICATE_OR_ORDER')
 need(all('2026-09-01'<=x['date']<=m['asOfSession'] for x in eod),'EOD_REQUEST_WINDOW')
 reports={};features={}
 for sym in ('QQQ','SPY'):
  primary=lines(sym+'.recent.jsonl');rows,report=merge(primary,eod if sym=='QQQ' else [],sym,expected,splits)
  raw=(''.join(json.dumps(x,sort_keys=True,allow_nan=False)+'\n' for x in rows)).encode();(ROOT/(sym+'.qualified.jsonl')).write_bytes(raw);report['sha256']=sha(raw);reports[sym]=report
  if report['qualified']:
   cs=[D(x['close']) for x in rows];features[sym]={'qualifiedForResearchPaper':True,'currency':'USD','exchangeTimezone':'America/New_York','sessionType':'VENDOR_DAILY_REGULAR_SESSION_RESEARCH_R','asOfSession':m['asOfSession'],'P0':str(cs[-1]),'SMA200':str(sum(cs[-200:])/200),'high252':str(max(cs[-252:])),'last252FirstDate':rows[-252]['date'],'basis':'SPLIT_NORMALIZED_TO_ASOF_NO_CASH_DIVIDEND_ADJUSTMENT','sourceSHA256':sha(raw),'formalFAccepted':False}
  else:features[sym]={'qualifiedForResearchPaper':False,'P0':None,'SMA200':None,'high252':None,'reason':'MISSING_OR_EXTRA_SESSION'}
 out={'stage':'QQQ-CURRENT-DELTA-708','state':'CURRENT_DELTA_RESEARCH_INPUT_QUALIFIED' if all(x['qualified'] for x in reports.values()) else 'PARTIAL_CURRENT_DELTA_WITH_EXACT_BLOCKER','begin':m['begin'],'asOfSession':m['asOfSession'],'reports':reports,'features':features,'recentTargetSplits':splits,'sameUpstreamHFYahoo':True,'independenceOfEODHDUpstream':'UNKNOWN_NOT_CLAIMED','oldEconomicReruns':0,'cashEventConsumers':0,'formalFAccepted':False,'calendarTier':'GENERATED_RULE_CALENDAR_WITH_PARTIAL_OFFICIAL_CORROBORATION_RESEARCH_R','limitations':['Vendor daily OHLC not exchange auction certification','No actual bank balance/fee/risk verification','No alpha promotion','Unknown extraordinary future closures require plan pause and refresh']}
 (ROOT/'qualification.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n');line=json.dumps({'state':out['state'],'features':features,'coverage':{s:{k:v for k,v in r.items() if k not in ('overlap','perDateSources','EODGapDates')} for s,r in reports.items()},'recentTargetSplits':splits});(ROOT/'stdout.log').write_text(line+'\n');(ROOT/'stderr.log').write_text('');print(line)
if __name__=='__main__':
 try:main()
 except Exception:
  (ROOT/'stderr.log').write_text(traceback.format_exc());raise
