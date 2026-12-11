"""708 cache-first extraction. No network; only target masked rows leave Arrow."""
import sys,json,tarfile,hashlib,re,traceback
from pathlib import Path
from decimal import Decimal as D
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
import physical_acquisition as p
ROOT=Path('/work');DOC=Path('/repo/docs/audits/qqq-research')
def sha(b):return hashlib.sha256(b).hexdigest()
def need(v,m):
 if not v:raise ValueError(m)
def output(name,obj):
 (ROOT/name).write_text(json.dumps(obj,ensure_ascii=False,indent=2,allow_nan=False)+'\n')
def selected(symbol,day,begin,end):
 return symbol in ('QQQ','SPY') and isinstance(day,str) and begin<=day<=end
def filtered(pf,group,pa,begin,end):
 ids=pf.read_row_group(group,columns=['symbol','report_date'],use_threads=False).to_pylist()
 mask=pa.array([selected(r['symbol'],r['report_date'],begin,end) for r in ids],type=pa.bool_())
 return pf.read_row_group(group,use_threads=False).filter(mask).to_pylist()
def normalize(r,revision,begin,end):
 need(selected(r['symbol'],r['report_date'],begin,end),'OUTPUT_SCOPE')
 vals={k:D(str(r[k])) for k in ('open','close','high','low')}
 need(all(v.is_finite() and v>0 for v in vals.values()),'FINITE_PRICE')
 need(vals['low']<=min(vals['open'],vals['close'])<=max(vals['open'],vals['close'])<=vals['high'],'OHLC')
 need(type(r['volume']) is int and r['volume']>=0,'VOLUME')
 return {'symbol':r['symbol'],'date':r['report_date'],**{k:str(v) for k,v in vals.items()},'volume':r['volume'],'provider':'HF_DEFEATBETA_YAHOO','revision':revision,'basis':'SPLIT_ADJUSTED_VENDOR_OHLC_RESEARCH_R_PRIOR_DEFINITION'}
def main():
 m=json.loads((DOC/'709_CURRENT_DELTA_CACHE_MANIFEST.json').read_text());need(m['stage']=='QQQ-CURRENT-DELTA-708' and m['owner']=='root','AUTHORITY')
 need(sha((DOC/'708_CURRENT_DELTA_EXECUTION_CONTRACT.md').read_bytes())==m['contractSHA256'],'CONTRACT')
 for rel,h in m['sourceIdentities'].items():need(sha(Path('/repo',rel).read_bytes())==h,'SOURCE_DRIFT')
 got=set();total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for member in t:
   need(member.isfile() and member.name in m['files'] and member.name not in got,'TAR_SCOPE');meta=m['files'][member.name]
   total+=member.size;need(total<=100*1024*1024 and member.size==meta['bytes'],'INPUT_SIZE')
   b=t.extractfile(member).read();need(sha(b)==meta['sha256'],'INPUT_HASH');(ROOT/member.name).write_bytes(b);got.add(member.name)
 need(got==set(m['files']),'MISSING_INPUT')
 pa,pq=p.arrow_load();f=m['snapshot'];footer=(ROOT/'fresh.footer').read_bytes()
 need(footer[-4:]==b'PAR1' and len(footer)==f['footerBytes'] and sha(footer[:-8])==f['footerSHA256'],'FOOTER')
 extents=[(f['size']-len(footer),footer)]
 for sym,r in m['ranges'].items():
  b=(ROOT/r['file']).read_bytes();need(len(b)==r['end']-r['start']+1,'RANGE_LENGTH');extents.append((r['start'],b))
 guard=p.Extents(f['size'],extents);pf=pq.ParquetFile(guard,pre_buffer=False,buffer_size=0)
 # Positive/falsifying filter slice has the identical Arrow boundary as real reads.
 import io
 fixture=pa.table({'symbol':['QQQ','SPY','OTHER','QQQ'],'report_date':['2026-01-02','2026-01-02','2026-01-02','2026-11-23'],'open':['10','20','UNRELATED','FUTURE'],'close':['10','20','UNRELATED','FUTURE'],'high':['10','20','UNRELATED','FUTURE'],'low':['10','20','UNRELATED','FUTURE'],'volume':[1,2,3,4]})
 stream=io.BytesIO();pq.write_table(fixture,stream);stream.seek(0)
 rows=filtered(pq.ParquetFile(stream),0,pa,m['begin'],m['asOfSession']);need(len(rows)==2,'MASK_NEGATIVE')
 try:p.Extents(20,[(10,b'123')]).read(1)
 except ValueError:pass
 else:raise ValueError('UNACQUIRED_EXTENT_NEGATIVE')
 summary={}
 for sym,r in m['ranges'].items():
  md=pf.metadata.row_group(r['group']);cols=[md.column(j) for j in range(md.num_columns)]
  a=min(min(x for x in (c.dictionary_page_offset,c.data_page_offset) if x is not None and x>=0) for c in cols)
  z=max(min(x for x in (c.dictionary_page_offset,c.data_page_offset) if x is not None and x>=0)+c.total_compressed_size-1 for c in cols)
  need((a,z)==(r['start'],r['end']),'FOOTER_RANGE_BINDING')
  selected_rows=filtered(pf,r['group'],pa,m['begin'],m['asOfSession'])
  rows=[normalize(x,f['revision'],m['begin'],m['asOfSession']) for x in selected_rows if x['symbol']==sym]
  rows.sort(key=lambda x:x['date']);need(rows and len({x['date'] for x in rows})==len(rows),'EMPTY_OR_DUPLICATE')
  payload=(''.join(json.dumps(x,sort_keys=True)+'\n' for x in rows)).encode();(ROOT/f'{sym}.recent.jsonl').write_bytes(payload)
  old=[json.loads(x) for x in (ROOT/f'{sym}.old.jsonl').read_bytes().splitlines()];oldmap={x['date']:x for x in old}
  overlap=[x for x in rows if x['date'] in oldmap];different=[x['date'] for x in overlap if any(D(x[k])!=D(oldmap[x['date']][k]) for k in ('open','close','high','low'))]
  summary[sym]={'rows':len(rows),'first':rows[0]['date'],'last':rows[-1]['date'],'sha256':sha(payload),'oldOverlapRows':len(overlap),'oldOverlapOHLCDifferentDates':different,'currentAsOfCovered':rows[-1]['date']==m['asOfSession'],'inputQualified':False,'unitStatus':'PRIOR_VENDOR_DEFINITION_REUSED_RECENT_SPLIT_CATALOG_CHECK_PENDING'}
 output('coverage.json',{'stage':m['stage'],'state':'CACHED_RECENT_VALUES_EXTRACTED_PENDING_QUALIFICATION','asOfSession':m['asOfSession'],'symbols':summary,'networkRequests':0,'otherSymbolOrFutureValuesOutput':False,'oldEconomicRuns':0,'fixtureMaskAndExtentGuardsPassed':True,'readRanges':guard.reads})
 line=json.dumps({'state':'CACHED_RECENT_VALUES_EXTRACTED_PENDING_QUALIFICATION','symbols':summary,'networkRequests':0});(ROOT/'stdout.log').write_text(line+'\n');(ROOT/'stderr.log').write_text('');print(line)
if __name__=='__main__':
 try:main()
 except Exception:
  (ROOT/'stderr.log').write_text(traceback.format_exc());raise
