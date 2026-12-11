"""Frozen 09 signal FSM; prices are split-only causal signal units."""
from decimal import Decimal,localcontext,ROUND_HALF_EVEN
from datetime import date,timedelta
D=Decimal
CONFIGS=['Q0','Q1','Q2','Q3','S0','S1','S2','CASH','STATIC_0256892_BH','STATIC_0256892_M','STATIC_050_M','STATIC_090_M','SPY_BH']
WEIGHTS={'STATIC_0256892_BH':D('.256892'),'STATIC_0256892_M':D('.256892'),'STATIC_050_M':D('.5'),'STATIC_090_M':D('.9')}
def next_weekday(day):
 d=date.fromisoformat(day)+timedelta(days=1)
 while d.weekday()>4:d+=timedelta(days=1)
 return d.isoformat()
def monthend(day):return next_weekday(day)[:7]!=day[:7]
def clean(v):
 if isinstance(v,D):return format(v,'f')
 if isinstance(v,set):return sorted(clean(x) for x in v)
 if isinstance(v,list):return [clean(x) for x in v]
 if isinstance(v,dict):return {k:clean(x) for k,x in v.items()}
 return v
class Policy:
 def __init__(self,config):
  if config not in CONFIGS:raise ValueError('CONFIG')
  self.config=config;self.state={'H':None,'L':None,'armed':False,'terminated':False,'buys':set(),'sells':set(),'tp1':False,'tp2':False,'cancel_buys':False,'trend':False}
 def initialize(self,history,capital,factor,qty,average):
  c=self.config
  if c=='CASH':return [],None
  if c in ('Q0','SPY_BH'):return [{'type':'BUY_BUDGET','tag':'ENTRY','fraction':'1'}],None
  if c=='STATIC_0256892_BH':return [{'type':'BUY_BUDGET','tag':'ENTRY','fraction':str(WEIGHTS[c])}],None
  if c in WEIGHTS:return [{'type':'TARGET','tag':'ENTRY','weight':str(WEIGHTS[c])}],None
  if c.startswith('S'):
   if not history:raise ValueError('BLOCKED_WARMUP')
   self.state['H']=max(v for d,v in history)
   return self.decide(history,qty,average,factor,initial=True),history[-1][0]
  prior=[i for i,(d,v) in enumerate(history) if monthend(d)]
  if not prior:raise ValueError('BLOCKED_WARMUP')
  i=prior[-1]
  return self.decide(history[:i+1],qty,average,factor,initial=True),history[i][0]
 def decide(self,history,qty,average,factor,initial=False):
  c=self.config;s=self.state;day,value=history[-1]
  if s['terminated'] or c in ('CASH','Q0','SPY_BH','STATIC_0256892_BH'):return []
  if c in WEIGHTS:
   return [{'type':'TARGET','tag':'MONTH_END','weight':str(WEIGHTS[c])}] if monthend(day) else []
  if c.startswith('Q'):
   if not initial and not monthend(day):return []
   if len(history)<200:raise ValueError('BLOCKED_WARMUP')
   sma=sum((v for d,v in history[-200:]),D(0))/200
   if c=='Q2':
    if value>sma*D('1.01'):s['trend']=True
    elif value<sma*D('.99'):s['trend']=False
   else:s['trend']=value>sma
   w=D(1) if s['trend'] else D(0)
   if c=='Q3' and w:
    rr=[history[j][1]/history[j-1][1]-1 for j in range(len(history)-20,len(history))];mean=sum(rr,D(0))/20;var=sum(((x-mean)**2 for x in rr),D(0))/19;vol=var.sqrt()*D(252).sqrt();w=min(D(1),D('.15')/vol) if vol else D(1)
   w=w.quantize(D('1e-18'),rounding=ROUND_HALF_EVEN)
   return [{'type':'TARGET','tag':'INITIAL_MONTH_END' if initial else 'MONTH_END','weight':str(w)}]
  if s['H'] is None:s['H']=value
  if not s['armed']:s['H']=max(s['H'],value)
  if c in ('S0','S1') and s['armed'] and value>=s['H']:
   s['terminated']=True;s['cancel_buys']=True
   return [{'type':'SELL_ALL','tag':'H_RECOVERY'}]
  if s['armed'] and (s['L'] is None or value<s['L']):s['L']=value;s['sells'].clear()
  actions=[]
  if c=='S2' and qty and average:
   # Both current close and execution average converted to same signal units.
   cost=average*factor;tp2=value>=cost*D('1.35') and not s['tp2'];tp1=value>=cost*D('1.20') and not s['tp1']
   if tp1 or tp2:
    s['cancel_buys']=True
    if tp2:
     s['tp1']=True;s['tp2']=True;s['terminated']=True;actions.append({'type':'SELL_ALL','tag':'TP1_TP2' if tp1 else 'TP2'})
    else:s['tp1']=True;actions.append({'type':'SELL_PCT','tag':'TP1','fraction':'.6'})
  if c in ('S0','S1') and s['armed']:
   k=1
   while value>=s['L']*(1+D('.2')*k):
    if k not in s['sells']:s['sells'].add(k);actions.append({'type':'SELL_PCT','tag':'REBOUND_'+str(k),'fraction':'.15'})
    k+=1
  levels=([(D('.30')+D('.05')*i,D('.1')) for i in range(9)] if c=='S0' else [(D(a),D(b)) for a,b in [('.15','.05'),('.20','.05'),('.25','.05'),('.30','.10'),('.35','.10'),('.40','.10'),('.45','.05')]] if c=='S1' else [(D('.10'),D('.161304')),(D('.20'),D('.095588'))])
  if not s['cancel_buys']:
   for i,(level,fraction) in enumerate(levels):
    if i not in s['buys'] and 1-value/s['H']>=level:
     s['buys'].add(i)
     if not s['armed']:s['armed']=True;s['L']=value
     actions.append({'type':'BUY_BUDGET','tag':'DIP_'+str(i),'fraction':str(fraction)})
  return actions
