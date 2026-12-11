"""Bounded GitHub envelope identity and LEAN daily sample inspection, offline only."""
import base64,csv,hashlib,io,json,re,stat,zipfile
from datetime import datetime
from decimal import Decimal
class Rejected(ValueError):pass
def require(ok,why):
    if not ok:raise Rejected(why)
def pairs(xs):
    d={}
    for k,v in xs:
        require(k not in d,'DUPLICATE_JSON_KEY');d[k]=v
    return d
def reject_constant(value):raise Rejected('NONFINITE_JSON')
def decode(raw,request):
    require(len(raw)<=262144,'JSON_BYTES')
    j=json.loads(raw,object_pairs_hook=pairs,parse_constant=reject_constant)
    require(isinstance(j,dict) and j.get('sha')==request['expectedGitBlob'],'BLOB_ID')
    require(type(j.get('size')) is int and j['size']==request['expectedBytes'],'BLOB_SIZE')
    require(j.get('encoding')=='base64' and isinstance(j.get('content'),str),'ENCODING')
    content=j['content'];require(re.fullmatch(r'[A-Za-z0-9+/=\n\r]*',content) is not None,'BASE64_CHARS')
    b=base64.b64decode(content.replace('\n','').replace('\r',''),validate=True)
    require(len(b)==j['size'] and len(b)<=131072,'DECODED_SIZE')
    require(hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()==j['sha'],'GIT_BLOB_HASH')
    return b

def inspect_zip(data,symbol):
    require(symbol in ('QQQ','SPY'),'SYMBOL');out=[]
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        infos=z.infolist();require(len(infos)==1,'MEMBER_COUNT');i=infos[0]
        require(i.filename==symbol.lower()+'.csv','MEMBER_NAME')
        require(not i.flag_bits&1 and stat.S_IFMT(i.external_attr>>16) in (0,stat.S_IFREG),'MEMBER_TYPE')
        require(0<i.file_size<=8*1024*1024 and i.compress_size>0 and i.file_size/i.compress_size<200,'EXPANSION')
        with z.open(i) as f: body=f.read(8*1024*1024+1)
        require(len(body)==i.file_size,'EXPANSION_SIZE')
        text=body.decode('utf-8');rows=list(csv.reader(io.StringIO(text)))
        last='';opaque=0;all_dates=[]
        for row in rows:
            require(bool(row) and re.fullmatch(r'\d{8} 00:00',row[0]) is not None,'DATE_FORMAT')
            d=datetime.strptime(row[0],'%Y%m%d %H:%M').date().isoformat();require(d>last,'DATE_ORDER');last=d;all_dates.append(d)
            if d>'2015-12-31':opaque+=1;continue
            require(len(row)==6,'FIELDS')
            require(all(re.fullmatch(r'\d+',v) is not None for v in row[1:]),'INTEGER_FIELDS')
            o,h,l,c=[Decimal(v)/Decimal(10000) for v in row[1:5]];v=int(row[5])
            require(0<l<=min(o,c)<=max(o,c)<=h and v>=0,'OHLCV')
            out.append({'date':d,'open':str(o),'high':str(h),'low':str(l),'close':str(c),'volume':v})
    return {'symbol':symbol,'zipBytes':len(data),'zipSHA256':hashlib.sha256(data).hexdigest(),'member':i.filename,'memberBytes':len(body),'memberSHA256':hashlib.sha256(body).hexdigest(),'allRows':len(rows),'firstDate':all_dates[0] if rows else None,'lastDate':all_dates[-1] if rows else None,'developmentRows':len(out),'opaqueLaterRows':opaque,'priceUnit':'LEAN_INTEGER_DIV_10000_PENDING_NOMINAL_QUALIFICATION','nominalExecutionQualified':False,'QQQ1Accepted':False,'rows':out}
