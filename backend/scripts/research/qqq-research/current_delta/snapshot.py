"""708 pinned updated footer planning / masked recent extraction, offline only."""
import sys,json,tarfile,hashlib,re,traceback
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_delta')
from cache import filtered,normalize
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
import physical_acquisition as p
ROOT=Path('/work');DOC=Path('/repo/docs/audits/qqq-research');sha=lambda b:hashlib.sha256(b).hexdigest()
def main():
 mode=sys.argv[1];assert mode in ('plan','extract')
 l=json.loads((DOC/'710_CURRENT_DELTA_NETWORK_LEDGER.json').read_text());m=json.loads((DOC/'709_CURRENT_DELTA_CACHE_MANIFEST.json').read_text());expected={k:v['sha256'] for k,v in m['files'].items() if k in ('reader.whl','wheel-pin.json')}
 for attempt in l['attempts']:
  if 'result' in attempt and attempt['result']['state']=='RAW_CAPTURED_UNQUALIFIED':expected[attempt['id']+'.raw']=attempt['result']['rawSHA256']
 got=set();total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for item in t:
   assert item.isfile() and item.name in expected and item.name not in got;total+=item.size;assert total<70*1024*1024;b=t.extractfile(item).read();assert sha(b)==expected[item.name];(ROOT/item.name).write_bytes(b);got.add(item.name)
 assert {'reader.whl','wheel-pin.json','M002.raw','HF_FOOTER.raw'}<=got
 pa,pq=p.arrow_load();spec=json.loads((ROOT/'M002.raw').read_text());f=spec['footer_index']['US/stock_prices.parquet'];footer=(ROOT/'HF_FOOTER.raw').read_bytes();assert len(footer)==f['footer_size']+8 and footer[-4:]==b'PAR1' and int.from_bytes(footer[-8:-4],'little')==f['footer_size'] and sha(footer[:-8])==f['footer_sha256']
 extents=[(f['file_size']-len(footer),footer)]
 if mode=='extract':
  for a in l['attempts']:
   if a['id'].startswith('HF_PRICE_') and a.get('result',{}).get('state')=='RAW_CAPTURED_UNQUALIFIED':
    r=l['requestManifest'][a['id']];b=(ROOT/(a['id']+'.raw')).read_bytes();assert len(b)==r['range'][1]-r['range'][0]+1;extents.append((r['range'][0],b))
 pf=pq.ParquetFile(p.Extents(f['file_size'],extents),pre_buffer=False,buffer_size=0);plans=[]
 for sym in ('QQQ','SPY'):
  candidates=[]
  for i in range(pf.metadata.num_row_groups):
   md=pf.metadata.row_group(i);cols={md.column(j).path_in_schema:md.column(j) for j in range(md.num_columns)};assert set(cols)=={'symbol','report_date','open','close','high','low','volume'}
   s,d=cols['symbol'].statistics,cols['report_date'].statistics;assert s and d and s.has_min_max and d.has_min_max
   if s.min<=sym<=s.max and d.max>=m['begin'] and d.min<=m['asOfSession']:
    start=min(min(v for v in (c.dictionary_page_offset,c.data_page_offset) if v is not None and v>=0) for c in cols.values());end=max(min(v for v in (c.dictionary_page_offset,c.data_page_offset) if v is not None and v>=0)+c.total_compressed_size-1 for c in cols.values());assert 0<end-start+1<=4194304
    candidates.append({'symbol':sym,'group':i,'range':[start,end,f['file_size']],'bytes':end-start+1,'rowGroupDateMax':d.max})
  assert candidates and len(candidates)<=2;plans.extend(candidates)
 output={'stage':l['stage'],'mode':mode,'revision':l['currentRevision'],'sourceSpecSHA256':sha((ROOT/'M002.raw').read_bytes()),'ranges':plans,'priceValuesDecoded':mode=='extract'}
 if mode=='extract':
  output['symbols']={}
  for sym in ('QQQ','SPY'):
   rows=[]
   for r in plans:
    if r['symbol']==sym:
     rows.extend(normalize(x,l['currentRevision'],m['begin'],m['asOfSession']) for x in filtered(pf,r['group'],pa,m['begin'],m['asOfSession']) if x['symbol']==sym)
   rows.sort(key=lambda x:x['date']);assert rows and len(rows)==len({x['date'] for x in rows});raw=(''.join(json.dumps(x,sort_keys=True)+'\n' for x in rows)).encode();(ROOT/f'{sym}.recent.jsonl').write_bytes(raw)
   output['symbols'][sym]={'rows':len(rows),'first':rows[0]['date'],'last':rows[-1]['date'],'sha256':sha(raw),'currentAsOfCovered':rows[-1]['date']==m['asOfSession'],'qualified':False}
 (ROOT/'snapshot-result.json').write_text(json.dumps(output,indent=2)+'\n');(ROOT/'stdout.log').write_text(json.dumps(output)+'\n');(ROOT/'stderr.log').write_text('');print(json.dumps(output))
if __name__=='__main__':
 try:main()
 except Exception:
  (ROOT/'stderr.log').write_text(traceback.format_exc());raise
