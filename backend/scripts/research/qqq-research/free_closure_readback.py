"""Bounded ZIP/CSV qualification. Never computes returns or exposes later prices."""
import csv
import hashlib
import io
import json
import re
import stat
import zipfile
from datetime import datetime
from decimal import Decimal


def inspect_sample(data,symbol,expected_blob=None,expected_bytes=None):
    if len(data)>131072:raise ValueError('compressed limit')
    blob=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
    if expected_blob is not None and blob!=expected_blob:raise ValueError('wrong blob')
    if expected_bytes is not None and len(data)!=expected_bytes:raise ValueError('wrong bytes')
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        files=z.infolist()
        if len(files)!=1:raise ValueError('zip member count')
        f=files[0]
        if f.filename!=symbol.lower()+'.csv' or f.is_dir() or f.flag_bits&1:raise ValueError('zip name/encryption')
        if stat.S_ISLNK(f.external_attr>>16) or f.file_size>8388608:raise ValueError('zip expansion/link')
        content=z.read(f) # CRC and declared decompressed size checked by zipfile.
    if len(content)>8388608:raise ValueError('expansion limit')
    rows=csv.reader(io.StringIO(content.decode('utf-8-sig')))
    previous=None;dev=[];future=0;all_dates=[]
    for row in rows:
        if not row:continue
        if len(row)!=6 or not re.fullmatch(r'\d{8} \d{2}:\d{2}',row[0]):raise ValueError('CSV shape/date')
        stamp=datetime.strptime(row[0],'%Y%m%d %H:%M')
        day=stamp.strftime('%Y-%m-%d')
        if previous is not None and day<=previous:raise ValueError('date duplicate/order')
        previous=day;all_dates.append(day)
        if day>'2015-12-31':
            future+=1;continue # Do not parse/report any future OHLCV values.
        values=[Decimal(v)/10000 for v in row[1:5]]
        if any(not v.is_finite() or v<=0 for v in values):raise ValueError('OHLC positive finite')
        op,hi,lo,cl=values
        if hi<max(op,cl,lo) or lo>min(op,cl,hi):raise ValueError('OHLC envelope')
        if not row[5].isascii() or not row[5].isdecimal():raise ValueError('volume integer')
        dev.append({'date':day,'open':str(op),'high':str(hi),'low':str(lo),'close':str(cl),'volume':int(row[5])})
    if not dev:raise ValueError('no development rows')
    dates={r['date'] for r in dev}
    anchors=[r for r in dev if r['date'] in ('2014-01-02','2014-01-03')]
    return {'symbol':symbol,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'gitBlob':blob,
        'rows':len(all_dates),'developmentRows':len(dev),'laterSealedRows':future,
        'firstDate':all_dates[0],'lastDate':all_dates[-1],'developmentFirstDate':dev[0]['date'],
        'developmentLastDate':dev[-1]['date'],'countsByDevelopmentYear':{str(y):sum(r['date'].startswith(str(y)) for r in dev) for y in range(1993,2016)},
        'anchors2014':anchors,'has2015LastSession': '2015-12-31' in dates,
        'declaredPriceUnit':'LEAN_SCALE_10000_ONLY_RAW_BASIS_UNPROVEN',
        'payDatesProvided':False,'corporateActionsProvided':False,'QQQ1Accepted':False,'QQQ2Activated':False}


if __name__=='__main__':
    import argparse
    from pathlib import Path
    p=argparse.ArgumentParser();p.add_argument('--input',required=True);p.add_argument('--symbol',choices=['QQQ','SPY'],required=True)
    p.add_argument('--blob',required=True);p.add_argument('--bytes',type=int,required=True);p.add_argument('--output',required=True)
    a=p.parse_args();raw=Path(a.input).read_bytes()
    r=inspect_sample(raw,a.symbol,a.blob,a.bytes)
    out=Path(a.output)
    assert out.is_absolute() and out.is_relative_to('/work') and not out.exists()
    out.write_text(json.dumps(r,indent=2)+'\n');print(json.dumps(r))
