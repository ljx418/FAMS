"""07 metrics. Accepted G1 scalar metrics reused for positive complete accounts."""
import math,importlib.util
from decimal import Decimal
from pathlib import Path
from datetime import date
spec=importlib.util.spec_from_file_location('_accepted_g1_metrics',Path(__file__).resolve().parent.parent/'g1_q0/metrics.py');old=importlib.util.module_from_spec(spec);spec.loader.exec_module(old)
def f(v):return None if v is None else format(v,'.15g')
def returns(a):
 before=float(a['capital']);out=[]
 for r in a['daily']:
  value=float(r['total_nav']);out.append(value/before-1 if before>0 else None);before=value
 return out

def episodes(a):
 rr=a['daily'];peak=float(a['capital']);pi=-1;pd=a['plan']['entry'];active=None;out=[]
 for i,r in enumerate(rr):
  value=float(r['total_nav']);day=r['date']
  if value>=peak:
   if active is not None:
    active.update(recovery_date=day,recovery_index=i,right_censored=False);out.append(active);active=None
   peak=value;pi=i;pd=day
  else:
   if active is None:active={'peak_date':pd,'peak_index':pi,'peak_value':f(peak),'first_underwater_date':day,'trough_date':day,'trough_index':i,'trough_value':f(value)}
   elif value<float(active['trough_value']):active.update(trough_date=day,trough_index=i,trough_value=f(value))
 if active is not None:active.update(recovery_date=None,recovery_index=None,right_censored=True);out.append(active)
 for e in out:
  diff=lambda x,y:(date.fromisoformat(y)-date.fromisoformat(x)).days
  e['peak_to_trough_calendar_days']=diff(e['peak_date'],e['trough_date']);e['peak_to_trough_sessions']=e['trough_index']-e['peak_index'];e['trough_to_recovery_calendar_days']=None if e['right_censored'] else diff(e['trough_date'],e['recovery_date']);e['trough_to_recovery_sessions']=None if e['right_censored'] else e['recovery_index']-e['trough_index'];e['total_underwater_calendar_days']=None if e['right_censored'] else diff(e['peak_date'],e['recovery_date']);e['total_underwater_sessions']=None if e['right_censored'] else e['recovery_index']-e['peak_index'];e['observed_underwater_calendar_days']=diff(e['peak_date'],rr[-1]['date'] if e['right_censored'] else e['recovery_date']);e['observed_underwater_sessions']=(len(rr)-1 if e['right_censored'] else e['recovery_index'])-e['peak_index']
 return out

def risk(a):
 meta={'synthetic':True,'status':a['status'],'n_daily_returns':len(a['daily']),'n_sessions':len(a['daily']),'rf':'0','cash_interest':'0','slippage_cost_usd':a['slippage_cost'],'commission_usd':'0.00000000','null_reasons':{}}
 if a['status'] not in ('COMPLETE','NO_TRADE','BANKRUPT'):
  return {**meta,'complete_account_metrics':None,'reason':'INCOMPLETE_ACCOUNT_'+a['status'],'drawdown_episodes':episodes(a) if a['daily'] else []}
 if all(float(r['total_nav'])>0 for r in a['daily']):out=old.calculate(a)
 else:
  vals=[float(r['total_nav']) for r in a['daily']];r=returns(a);n=len(r);peak=float(a['capital']);dd=[]
  for v in vals:peak=max(peak,v);dd.append(v/peak-1)
  defined=all(x is not None for x in r);mean=sum(r)/n if defined else None;sd=math.sqrt(sum((x-mean)**2 for x in r)/(n-1)) if defined and n>1 else None;down=math.sqrt(sum(min(x,0)**2 for x in r)/n) if defined else None;loss=sorted(-x for x in r) if defined else [];tail=math.ceil(.05*n);mdd=min(dd);days=(date.fromisoformat(a['daily'][-1]['date'])-date.fromisoformat(a['daily'][0]['date'])).days
  vals2={'total_return':vals[-1]/float(a['capital'])-1,'cagr':None,'mdd':mdd,'annual_volatility':sd*math.sqrt(252) if sd is not None else None,'sharpe_rf0':mean/sd*math.sqrt(252) if sd else None,'sortino_mar0':mean/down*math.sqrt(252) if down else None,'calmar':None,'var95':loss[math.ceil(.95*n)-1] if defined else None,'cvar95':sum(loss[-tail:])/tail if defined else None,'ulcer_index':math.sqrt(sum((100*x)**2 for x in dd)/n),'mean_equity_exposure':None,'one_way_turnover':sum(float(x['notional']) for x in a['fills'])/(sum(vals)/n) if sum(vals)>0 else None};out={k:f(v) for k,v in vals2.items()};out.update(n_daily_returns=n,n_sessions=n,natural_days=days,cvar_tail_count=tail,start=a['daily'][0]['date'],end=a['daily'][-1]['date'],initial_capital=a['capital'],final_total_nav=a['daily'][-1]['total_nav'],final_cash=a['daily'][-1]['cash'],final_securities=a['daily'][-1]['securities'],final_receivable=a['daily'][-1]['receivable'],slippage_cost_usd=a['slippage_cost'],commission_usd='0.00000000',null_reasons={k:'BANKRUPT_OR_UNDEFINED_DENOMINATOR' for k,v in vals2.items() if v is None},rf='0',cash_interest='0')
 out['synthetic']=True;out['status']=a['status'];out.pop('benchmark_metrics_status',None);out['drawdown_episodes']=episodes(a);days=out['natural_days'];out['annualized_one_way_turnover']=f(float(out['one_way_turnover'])*365.2425/days) if days and out['one_way_turnover'] is not None else None
 gross=Decimal(out['final_total_nav'])-Decimal(a['capital'])+Decimal(a['slippage_cost']);out['gross_profit_actual_fills_cost_addback']=f(float(gross));out['fee_to_gross_profit']=f(float(Decimal(a['slippage_cost'])/gross)) if gross>0 else None
 if gross<=0:out['null_reasons']['fee_to_gross_profit']='NONPOSITIVE_GROSS_PROFIT'
 if out['annualized_one_way_turnover'] is None:out['null_reasons']['annualized_one_way_turnover']='ZERO_CALENDAR_SPAN_OR_UNDEFINED_NAV'
 return out

def compare(a,b):
 if a['currency']!=b['currency'] or Decimal(a['slippage'])!=Decimal(b['slippage']):raise ValueError('BENCHMARK_CURRENCY_OR_COST_MISMATCH')
 if [r['date'] for r in a['daily']]!=[r['date'] for r in b['daily']]:raise ValueError('BENCHMARK_DATE_MISMATCH')
 null={'up_capture':None,'down_capture':None,'information_ratio':None,'tracking_error':None,'alpha_annual':None,'beta':None,'r_squared':None,'alpha_annual_hac95':None,'beta_hac95':None};reasons={};n=len(a['daily']);out={'synthetic':True,'benchmark_config':b['config'],'n':n,'null_reasons':reasons,**null}
 if a['status'] not in ('COMPLETE','NO_TRADE') or b['status'] not in ('COMPLETE','NO_TRADE') or not n:
  reasons.update({k:'INCOMPLETE_OR_BANKRUPT_ACCOUNT' for k in null});return out
 y=returns(a);x=returns(b)
 for label,positive in [('up_capture',True),('down_capture',False)]:
  ix=[i for i,v in enumerate(x) if v>0] if positive else [i for i,v in enumerate(x) if v<0];den=sum(x[i] for i in ix)
  out[label]=f(100*sum(y[i] for i in ix)/den) if ix and den else None
  if out[label] is None:reasons[label]='EMPTY_STATE_OR_ZERO_BENCHMARK_DENOMINATOR'
 diff=[u-v for u,v in zip(y,x)];mean=sum(diff)/n;sd=math.sqrt(sum((v-mean)**2 for v in diff)/(n-1)) if n>1 else None;out['tracking_error']=f(sd*math.sqrt(252)) if sd is not None else None;out['information_ratio']=f(mean/sd*math.sqrt(252)) if sd else None
 if out['information_ratio'] is None:reasons['information_ratio']='INSUFFICIENT_N_OR_ZERO_TRACKING_ERROR'
 if sd is None:reasons['tracking_error']='INSUFFICIENT_N'
 mx=sum(x)/n;my=sum(y)/n;xx=sum((v-mx)**2 for v in x);yy=sum((v-my)**2 for v in y)
 if n<=7 or not xx:
  for k in ('alpha_annual','beta','r_squared','alpha_annual_hac95','beta_hac95'):reasons[k]='N_LE_7_OR_ZERO_BENCHMARK_VARIANCE'
  return out
 beta=sum((u-mx)*(v-my) for u,v in zip(x,y))/xx;alpha=my-beta*mx;res=[v-alpha-beta*u for u,v in zip(x,y)];out.update(alpha_annual=f(alpha*252),beta=f(beta),r_squared=f(1-sum(v*v for v in res)/yy) if yy else None)
 if not yy:reasons['r_squared']='ZERO_STRATEGY_VARIANCE'
 vectors=[(1.,u) for u in x];meat=[[sum(res[t]**2*vectors[t][i]*vectors[t][j] for t in range(n)) for j in range(2)] for i in range(2)]
 for lag in range(1,min(5,n-1)+1):
  w=1-lag/6
  for i in range(2):
   for j in range(2):meat[i][j]+=w*sum(res[t]*res[t-lag]*(vectors[t][i]*vectors[t-lag][j]+vectors[t-lag][i]*vectors[t][j]) for t in range(lag,n))
 sx=sum(x);sx2=sum(v*v for v in x);det=n*sx2-sx*sx;inv=[[sx2/det,-sx/det],[-sx/det,n/det]];cov=[[sum(inv[i][p]*meat[p][q]*inv[j][q] for p in range(2) for q in range(2)) for j in range(2)] for i in range(2)];z=1.959963984540054;sa=math.sqrt(max(0.,cov[0][0]));sb=math.sqrt(max(0.,cov[1][1]));out['alpha_annual_hac95']=[f((alpha-z*sa)*252),f((alpha+z*sa)*252)];out['beta_hac95']=[f(beta-z*sb),f(beta+z*sb)];out['hac_lag']=5;out['hac_scale']='HC0_NO_DOF_ADJUSTMENT';return out
