"""Closed deterministic synthetic generator, never reads market files."""
from datetime import date,timedelta
from decimal import Decimal as D
import calendar,copy
from strategy import CONFIGS

def sessions(first,last):
 out=[];d=date.fromisoformat(first)
 while d.isoformat()<=last:
  if d.weekday()<5:out.append(d.isoformat())
  d+=timedelta(days=1)
 return out

def target(start,months):
 d=date.fromisoformat(start);y,m=divmod(d.year*12+d.month-1+months,12);return date(y,m+1,min(d.day,calendar.monthrange(y,m+1)[1])).isoformat()
def plan(data,config,entry,months=12,capital='5000',fee='.0005',end_override=None):
 t=target(entry,months);end=max((d for d in data['sessions'] if d<=t),default=None) if t<=data['sessions'][-1] else None
 if end_override is not None:end=end_override;t=end_override
 return {'fixture_id':data['fixture_id'],'config':config,'entry':entry,'months':months,'target':t,'end':end,'capital':capital,'fee':fee,'synthetic':True}
def wrap(id,ds,qqq,spy=None,events=None):return {'schema':'qqq.engine.synthetic.v1','synthetic':True,'provenance':'GENERATED_NO_MARKET_INPUTS','fixture_id':id,'sessions':ds,'bars':{'QQQ':qqq,'SPY':spy if spy is not None else copy.deepcopy(qqq)},'events':events or []}
def div(id,symbol,day,amount,pay):return {'source':'SYNTH','id':id,'symbol':symbol,'kind':'DIVIDEND','date':day,'amount':amount,'pay':pay}
def split(id,symbol,day,n=2,d=1):return {'source':'SYNTH','id':id,'symbol':symbol,'kind':'SPLIT','date':day,'numerator':n,'denominator':d}
def micro():
 ds=sessions('2051-01-02','2051-01-09')[:6];vals=['100','50','49','49','48.5','48.25'];rr=[{'date':d,'open':p,'close':p} for d,p in zip(ds,vals)];ev=[split('S1','QQQ',ds[1]),div('D1','QQQ',ds[2],'1',ds[3]),div('D2','QQQ',ds[4],'.5',ds[4]),div('D3','QQQ',ds[5],'.25',(date.fromisoformat(ds[-1])+timedelta(days=5)).isoformat())];return wrap('micro_q0',ds,rr,events=ev)
def main():
 ds=sessions('2050-01-03','2054-06-30');entries=[next(d for d in ds if d[:7]==m) for m in ('2051-04','2051-05')];entry=entries[0];start=ds.index(entry);split_at=start+95;factor=D(1);bars={'QQQ':[],'SPY':[]}
 for i,d in enumerate(ds):
  if i==split_at:factor*=2
  if i<start-25:n=D(100)+D(100)*i/max(1,start-26)
  elif i<start:n=D(200)
  else:
   j=i-start
   if j<=80:n=D(190)-D('1.8')*j
   elif j<=120:n=D(46)+D('5.5')*(j-80)
   elif j<=220:n=D(266)-D(2)*(j-120)
   elif j<=300:n=D(66)+D(2)*(j-220)
   else:n=D(180)+D((j//21)%4-1)*D(25)+D(j%21-10)
  raw=(n/factor).quantize(D('.0001'));op=(raw*(D('1.01') if i%17==0 else D('.995'))).quantize(D('.0001'));bars['QQQ'].append({'date':d,'open':str(op),'close':str(raw)})
  sp=(D(70)+D(i%83)/D(5)+D(i)/D(100)).quantize(D('.0001'));bars['SPY'].append({'date':d,'open':str(sp+D('.07')),'close':str(sp)})
 events=[split('EQ_SPLIT','QQQ',ds[split_at])]
 for sym in ('QQQ','SPY'):
  events.extend([div(sym+'D1',sym,ds[start+60],'.6',ds[start+65]),div(sym+'D2',sym,ds[start+95],'.3',ds[start+95])])
  for i,entry in enumerate(entries):
   for months in (12,24,36):
    t=target(entry,months);end=max(d for d in ds if d<=t);ex=ds[ds.index(end)-2];pay=(date.fromisoformat(end)+timedelta(days=10)).isoformat();events.append(div(sym+'END'+str(i)+'_'+str(months),sym,ex,'.1',pay))
 data=wrap('fixed_main_path',ds,bars['QQQ'],bars['SPY'],events);return data,[plan(data,c,e,h) for e in entries for h in (12,24,36) for c in CONFIGS]
def flat(id='flat_main_fee',count=520,price='100'):
 ds=sessions('2050-01-03','2053-12-31')[:count];rr=[{'date':d,'open':price,'close':price} for d in ds];return wrap(id,ds,rr)
