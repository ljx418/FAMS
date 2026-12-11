"""Offline bounded public-dataset metadata readback. Never loads market Parquet."""
import hashlib
import json
from pathlib import Path
from chart_source import unique_object

def loads(raw):
    return json.loads(raw,object_pairs_hook=unique_object,parse_constant=lambda s:(_ for _ in ()).throw(ValueError('nonfinite JSON')))
def verified(folder):
    folder=Path(folder);entry=loads((folder/'capture.json').read_bytes());p=folder/'response.raw'
    raw=p.read_bytes() if p.exists() else b''
    if len(raw)!=entry['bytes'] or hashlib.sha256(raw).hexdigest()!=entry['sha256']:raise ValueError('captured raw identity')
    return entry,raw
def inspect(batch,raw):
    value=loads(raw)
    if batch=='M001':
        if not isinstance(value,dict) or value.get('id')!='defeatbeta/yahoo-finance-data':raise ValueError('dataset identity')
        revision=value.get('sha')
        if not isinstance(revision,str) or len(revision)!=40 or any(c not in '0123456789abcdef' for c in revision):raise ValueError('dataset revision')
        card=value.get('cardData',{})
        return {'state':'PUBLIC_REPOSITORY_METADATA','id':value['id'],'revision':revision,'private':value.get('private'),
                'gated':value.get('gated'),'license':card.get('license') if isinstance(card,dict) else None,
                'cardViewer':card.get('viewer') if isinstance(card,dict) else None,
                'siblingCount':len(value.get('siblings',[])),'pricesPresence':any(x.get('rfilename')=='data/US/stock_prices.parquet' for x in value.get('siblings',[]) if isinstance(x,dict))}
    if batch=='M002':
        if not isinstance(value,dict) or not value.get('update_time') or not isinstance(value.get('files'),(dict,list)) or not isinstance(value.get('hashes'),dict):raise ValueError('spec schema')
        files=value['files'];hashes=value['hashes']
        keys=['US/stock_prices.parquet','US/stock_dividend_events.parquet','US/stock_split_events.parquet']
        return {'state':'SPEC_METADATA_ONLY','updateTime':value['update_time'],'fields':sorted(value),
                'selectedFiles':{k:files.get(k) if isinstance(files,dict) else k in files for k in keys},
                'selectedHashes':{k:hashes.get(k) for k in keys},'sameRevisionAsM001Established':False}
    if batch=='M003':
        if not isinstance(value,list):raise ValueError('tree schema')
        chosen=[]
        for row in value:
            if not isinstance(row,dict) or not isinstance(row.get('path'),str) or not row['path'].startswith('data/US/'):raise ValueError('tree path')
            if not isinstance(row.get('size'),int) or isinstance(row['size'],bool) or row['size']<0:raise ValueError('tree size')
            if any(x in row['path'] for x in ('stock_prices.','stock_dividend_events.','stock_split_events.','company_tickers.')):
                chosen.append({k:row.get(k) for k in ('path','size','oid','lfs') if k in row})
        return {'state':'FILE_METADATA_ONLY','fileCount':len(value),'selectedFiles':chosen,'sameRevisionAsM001Established':False}
    raise ValueError('unknown metadata batch')
def selftest():
    good={'id':'defeatbeta/yahoo-finance-data','sha':'a'*40,'private':False,'gated':False,'siblings':[{'rfilename':'data/US/stock_prices.parquet'}]}
    assert inspect('M001',json.dumps(good).encode())['pricesPresence']
    failures=0
    for batch,raw in [('M001',b'{"id":"other","sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'),('M001',b'{"id":"defeatbeta/yahoo-finance-data","sha":"bad"}'),('M003',b'[{"path":"../file","size":1}]'),('M003',b'[{"path":"data/US/a","size":-1}]'),('M002',b'{"files":{},"hashes":{}}'),('M001',b'{"id":1,"id":2}')]:
        try:inspect(batch,raw)
        except ValueError:failures+=1
        else:raise AssertionError('negative metadata control')
    return {'positive':1,'negative':failures}
def main():
    out={'controls':selftest(),'dataGETActivated':False,'parquetDownloaded':False,'QQQ1Accepted':False,'documents':{}}
    for batch in ['M001','M002','M003']:
        folder=Path('/work/input')/batch
        if not (folder/'capture.json').exists():out['documents'][batch]={'state':'NOT_TESTED'};continue
        entry,raw=verified(folder);result={k:entry[k] for k in ['id','url','bytes','sha256','state','httpStatus'] if k in entry}
        if entry.get('state')!='raw_bytes_captured_unqualified' or entry.get('httpStatus')!=200:result['diagnostic']='TRANSPORT_NOT_ACCEPTED'
        else:
            try:result.update(inspect(batch,raw))
            except (ValueError,TypeError,KeyError) as exc:result.update(diagnostic='METADATA_SCHEMA_NOT_ACCEPTED',reason=str(exc))
        out['documents'][batch]=result
    Path('/work/metadata-readback.json').write_text(json.dumps(out,indent=2)+'\n');print(json.dumps(out))
if __name__=='__main__':main()
