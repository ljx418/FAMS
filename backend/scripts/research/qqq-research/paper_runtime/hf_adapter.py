"""720 HF fallback import. Reuse pinned Arrow/extent/mask, preserve campaign."""
import sys,json,hashlib,copy,io,shutil,re
from pathlib import Path
from decimal import Decimal as D
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/paper_runtime')
from core import *
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_delta')
from cache import filtered,normalize
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/qualified_validation')
import physical_acquisition as primitive
def plan_hf(state,data,sessions,now,root):
 root=Path(root);m=json.loads((root/'descriptor.json').read_text());need(m['dataset']=='defeatbeta/yahoo-finance-data','HF_DATASET');meta=json.loads((root/'metadata.json').read_text());spec=json.loads((root/'spec.json').read_text());need(meta['id']==m['dataset'] and meta['sha']==m['revision'] and re.fullmatch('[a-f0-9]{40}',m['revision']),'HF_REVISION')
 for name in ('metadata.json','spec.json','footer.raw','reader.whl','wheel-pin.json'):
  b=(root/name).read_bytes();need(hashlib.sha256(b).hexdigest()==m['files'][name]['sha256'] and len(b)==m['files'][name]['bytes'],'HF_METADATA_PIN')
 need(m['files']['reader.whl']['sha256']=='4250e28a22302ce8692d3a0e8ec9d9dde54ec00d237cff4dfa9c1fbf79e472a8','ACCEPTED_ARROW_ONLY')
 ordinary=plan_update(state,data,sessions,now)
 if not ordinary['requests']:return {'state':'NO_NEW_SESSION','requests':[],'HTTPRequired':0}
 reader=Path('/work/hf-plan-reader');reader.mkdir();shutil.copyfile(root/'reader.whl',reader/'reader.whl');shutil.copyfile(root/'wheel-pin.json',reader/'wheel-pin.json');old=primitive.ROOT;primitive.ROOT=reader
 try:pa,pq=primitive.arrow_load()
 finally:primitive.ROOT=old
 f=spec['footer_index']['US/stock_prices.parquet'];footer=(root/'footer.raw').read_bytes();need(footer[-4:]==b'PAR1' and len(footer)==f['footer_size']+8 and hashlib.sha256(footer[:-8]).hexdigest()==f['footer_sha256'],'HF_FOOTER')
 pf=pq.ParquetFile(primitive.Extents(f['file_size'],[(f['file_size']-len(footer),footer)]),pre_buffer=False,buffer_size=0);requests=[];revision=m['revision'];latest=ordinary['latestCompletedSession'];url=f'https://huggingface.co/datasets/defeatbeta/yahoo-finance-data/resolve/{revision}/data/US/stock_prices.parquet?download=true'
 for sym in sorted({r['symbol'] for r in ordinary['requests']}):
  found=[]
  for i in range(pf.metadata.num_row_groups):
   md=pf.metadata.row_group(i);cols={md.column(j).path_in_schema:md.column(j) for j in range(md.num_columns)};s=cols['symbol'].statistics;d=cols['report_date'].statistics;need(s and d and s.has_min_max and d.has_min_max,'HF_COLUMN_STATISTICS')
   if s.min<=sym<=s.max and d.max>=data[sym][-5]['date'] and d.min<=latest:
    start=min(min(v for v in (c.dictionary_page_offset,c.data_page_offset) if v is not None and v>=0) for c in cols.values());end=max(min(v for v in (c.dictionary_page_offset,c.data_page_offset) if v is not None and v>=0)+c.total_compressed_size-1 for c in cols.values());need(end-start+1<=2097152,'HF_RESPONSE_BOUND');found.append({'id':f'HF_{sym}_{i}','kind':'hf_range','symbol':sym,'begin':data[sym][-5]['date'],'end':latest,'url':url,'method':'GET','maxBytes':end-start+1,'maxHops':2,'range':[start,end,f['file_size']],'group':i})
  need(1<=len(found)<=2,'HF_RANGE_AMBIGUOUS');requests.extend(found)
 return {'state':'HF_EXACT_RANGES_PREPARED_NOT_AUTHORIZED','dataset':m['dataset'],'revision':revision,'parentDataVersion':state['dataVersion'],'latestCompletedSession':latest,'requests':requests,'HTTPRequiredUpperBound':sum(r['maxHops'] for r in requests),'splitCatalogRequiredBeforeImport':True,'newEconomicValuesDecoded':False}
def apply_hf(state,data,sessions,now,root):
 root=Path(root);m=json.loads((root/'descriptor.json').read_text());need(m['dataset']=='defeatbeta/yahoo-finance-data','HF_DATASET')
 need({r['symbol'] for r in m['ranges']}<= {'QQQ','SPY'} and 1<=len(m['ranges'])<=4 and len({r['group'] for r in m['ranges']})==len(m['ranges']) and all(sum(r['symbol']==s for r in m['ranges'])<=2 for s in ('QQQ','SPY')),'HF_RANGE_SYMBOLS')
 need(set(m['files'])=={'metadata.json','spec.json','footer.raw','split.raw','reader.whl','wheel-pin.json'}|{r['file'] for r in m['ranges']},'HF_INPUT_FILE_SET')
 need(m['files']['reader.whl']['sha256']=='4250e28a22302ce8692d3a0e8ec9d9dde54ec00d237cff4dfa9c1fbf79e472a8','ACCEPTED_ARROW_ONLY')
 for name,f in m['files'].items():
  need('/' not in name and '..' not in name,'HF_FILE_NAME');b=(root/name).read_bytes();need(len(b)==f['bytes'] and hashlib.sha256(b).hexdigest()==f['sha256'],'HF_FILE_HASH')
 artifact=digest({'dataset':m['dataset'],'revision':m['revision'],'files':m['files']})
 if artifact in state['appliedBatchIds']:return copy.deepcopy(state),copy.deepcopy(data),{'state':'DUPLICATE_HF_ARTIFACT_NOOP','dataVersion':state['dataVersion']}
 plan=plan_update(state,data,sessions,now)
 if not plan['requests']:return copy.deepcopy(state),copy.deepcopy(data),{'state':'NO_NEW_SESSION','dataVersion':state['dataVersion'],'HTTPRequired':0}
 meta=json.loads((root/'metadata.json').read_text());spec=json.loads((root/'spec.json').read_text());need(meta['id']=='defeatbeta/yahoo-finance-data' and meta['sha']==m['revision'],'HF_REVISION')
 reader=Path('/work/hf-reader');reader.mkdir();shutil.copyfile(root/'reader.whl',reader/'reader.whl');shutil.copyfile(root/'wheel-pin.json',reader/'wheel-pin.json');old=primitive.ROOT;primitive.ROOT=reader
 try:pa,pq=primitive.arrow_load()
 finally:primitive.ROOT=old
 f=spec['footer_index']['US/stock_prices.parquet'];footer=(root/'footer.raw').read_bytes();need(footer[-4:]==b'PAR1' and len(footer)==f['footer_size']+8 and int.from_bytes(footer[-8:-4],'little')==f['footer_size'] and hashlib.sha256(footer[:-8]).hexdigest()==f['footer_sha256'],'HF_FOOTER')
 spans=[(f['file_size']-len(footer),footer)]
 for r in m['ranges']:
  b=(root/r['file']).read_bytes();need(len(b)==r['end']-r['start']+1 and r['size']==f['file_size'],'HF_RANGE_SIZE');spans.append((r['start'],b))
 pf=pq.ParquetFile(primitive.Extents(f['file_size'],spans),pre_buffer=False,buffer_size=0)
 split=(root/'split.raw').read_bytes();need(hashlib.sha256(split).hexdigest()==spec['hashes']['US/stock_split_events.parquet'],'HF_SPLIT_PIN');sp=pq.ParquetFile(io.BytesIO(split));ids=sp.read(columns=['symbol','report_date'],use_threads=False).to_pylist();latest=plan['latestCompletedSession'];needed={r['symbol'] for r in plan['requests']}
 need(not any(x['symbol'] in needed and data[x['symbol']][-1]['date']<x['report_date']<=latest for x in ids),'NEW_ACTION_REQUIRES_UNIT_REVIEW')
 updated=copy.deepcopy(data);stats={};ds=[x['date'] for x in sessions]
 for sym in sorted(needed):
  ranges=[x for x in m['ranges'] if x['symbol']==sym];need(ranges,'HF_SYMBOL_RANGE_MISSING');begin=data[sym][-5]['date'];rows=[]
  for r in ranges:
   md=pf.metadata.row_group(r['group']);cols=[md.column(i) for i in range(md.num_columns)];start=min(min(v for v in (c.dictionary_page_offset,c.data_page_offset) if v is not None and v>=0) for c in cols);end=max(min(v for v in (c.dictionary_page_offset,c.data_page_offset) if v is not None and v>=0)+c.total_compressed_size-1 for c in cols);need((start,end)==(r['start'],r['end']),'HF_RANGE_FOOTER_BINDING')
   rows.extend(normalize(x,m['revision'],begin,latest) for x in filtered(pf,r['group'],pa,begin,latest) if x['symbol']==sym)
  rows.sort(key=lambda x:x['date']);need(rows and len({r['date'] for r in rows})==len(rows),'HF_EMPTY_OR_DUPLICATE_SLICE');oldrows=copy.deepcopy({x['date']:x for x in data[sym]});overlap=[]
  for x in rows:
   d=x['date']
   if d in oldrows:
    relative={k:abs(D(x[k])-D(oldrows[d][k]))/D(oldrows[d][k]) for k in ('open','high','low','close')};need(max(relative.values())<=D('.005'),'HF_SOURCE_CONFLICT');overlap.append({'date':d,'relativeOHLC':{k:str(v) for k,v in relative.items()}})
   else:oldrows[d]=x
  need(len(overlap)>=5,'HF_OVERLAP_MIN5');new=[oldrows[d] for d in sorted(oldrows)];need(validate_rows(new,sym,sessions)==latest,'HF_STILL_LAGGING');updated[sym]=new;stats[sym]=overlap_statistics(overlap)
 result=copy.deepcopy(state);result['dataVersion']=data_version(updated);result['splitCatalogThrough']=latest;result['appliedBatchIds'].append(artifact)
 return result,updated,{'state':'HF_FIXED_SNAPSHOT_DELTA_APPLIED','dataVersion':result['dataVersion'],'parentDataVersion':state['dataVersion'],'revision':m['revision'],'overlapStatistics':stats,'campaignAnchorPreserved':result['campaign']==state['campaign'],'publisherFullPriceFileHashClaim':False,'rawRangesOnly':True}
