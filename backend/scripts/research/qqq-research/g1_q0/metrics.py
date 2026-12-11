"""Single-account metrics only; no benchmark or strategy inference."""
import math
from datetime import date
from decimal import Decimal

def calculate(account):
    rows=account['daily'];v0=float(account['capital']);vals=[float(r['total_nav']) for r in rows];rets=[];previous=v0;peak=v0;draw=[]
    for value in vals:rets.append(value/previous-1);previous=value;peak=max(peak,value);draw.append(value/peak-1)
    n=len(rets);mean=math.fsum(rets)/n;variance=math.fsum((r-mean)**2 for r in rets)/(n-1) if n>1 else None;sd=math.sqrt(variance) if variance is not None else None
    downside=math.sqrt(math.fsum(min(r,0)**2 for r in rets)/n);mdd=min([0.0]+draw);days=(date.fromisoformat(rows[-1]['date'])-date.fromisoformat(rows[0]['date'])).days
    total=vals[-1]/v0-1;cagr=math.expm1(math.log(vals[-1]/v0)*365.2425/days) if days>0 else None;tail=math.ceil(.05*n);loss=sorted(-r for r in rets)
    values={'total_return':total,'cagr':cagr,'mdd':mdd,'annual_volatility':sd*math.sqrt(252) if sd is not None else None,'sharpe_rf0':mean/sd*math.sqrt(252) if sd else None,'sortino_mar0':mean/downside*math.sqrt(252) if downside else None,'calmar':cagr/abs(mdd) if cagr is not None and mdd else None,'var95':loss[math.ceil(.95*n)-1],'cvar95':math.fsum(loss[-tail:])/tail,'ulcer_index':math.sqrt(math.fsum((100*d)**2 for d in draw)/n),'mean_equity_exposure':math.fsum(float(r['securities'])/float(r['total_nav']) for r in rows)/n,'one_way_turnover':math.fsum(float(f['notional']) for f in account['fills'])/(math.fsum(vals)/n)}
    encoded={k:None if v is None else format(v,'.15g') for k,v in values.items()}
    reasons={k:('ZERO_CALENDAR_SPAN' if k=='cagr' else 'INSUFFICIENT_N_OR_ZERO_DENOMINATOR') for k,v in encoded.items() if v is None}
    return {**encoded,'null_reasons':reasons,'n_daily_returns':n,'n_sessions':n,'natural_days':days,'cvar_tail_count':tail,'start':rows[0]['date'],'end':rows[-1]['date'],'initial_capital':account['capital'],'final_total_nav':rows[-1]['total_nav'],'final_cash':rows[-1]['cash'],'final_securities':rows[-1]['securities'],'final_receivable':rows[-1]['receivable'],'slippage_cost_usd':account['slippage_cost'],'commission_usd':'0.00000000','rf':'0','cash_interest':'0','benchmark_metrics_status':'NOT_IN_G1_SCOPE'}
