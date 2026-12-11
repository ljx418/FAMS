"""Guarded fee-only specialization of the accepted real monetary ledger (unique module name)."""
import types,sys
from decimal import Decimal as D
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/first_entry')
from run import EntryRuntime,EntryPolicy,enc,sha,need
from costs import Costs,text

class NetRuntime(EntryRuntime):
 def __init__(self,ctx,ft):
  super().__init__(ctx);self.ft=ft;source=self.runtime_bytes['engine_prep/ledger.py'].decode();recipe=[]
  def patch(old,new,count=1):
   nonlocal source
   need(source.count(old)==count,'COST_PATCH_ANCHOR:'+old[:70]);source=source.replace(old,new);recipe.append({'old':old,'new':new,'count':count})
  patch("cost=Decimal(0);policy=Policy(config)","cost=Decimal(0);costs=make_costs(plan);policy=Policy(config)")
  patch("execution=price*(1+fee if side=='BUY' else 1-fee);notional=q8(quantity*execution);slip=q8(quantity*price*fee)","execution,notional,slip,charges=costs.quote(day,price,quantity,side,fee);extra=sum(charges.values(),Decimal(0))")
  patch("need(notional<=cash,'NEGATIVE_CASH');average=(average*qty+notional)/(qty+quantity);cash-=notional;qty+=quantity","need(notional+extra<=costs.available(cash),'NEGATIVE_AVAILABLE_CASH');average=(average*qty+notional+extra)/(qty+quantity);cash-=notional+extra;qty+=quantity")
  patch("else:cash+=notional;qty-=quantity;average=average if qty else Decimal(0)","else:cash+=notional-extra;qty-=quantity;average=average if qty else Decimal(0)")
  patch("'commission':'0.00000000','cash_delta':fmt(-notional if side=='BUY' else notional)","'commission':fmt(charges['commission']),'sec':fmt(charges['sec']),'taf':fmt(charges['taf']),'fee_date':costs.virtual(day).isoformat(),'cash_delta':fmt(-notional-extra if side=='BUY' else notional-extra)")
  patch("account['fills'].append(f);event(day,40", "costs.trade(day,quantity,side,notional,charges,f['id']);account['fills'].append(f);event(day,40")
  patch("n=int((budget/(price*(1+fee))).to_integral_value(rounding=ROUND_FLOOR))","n=costs.max_buy(cash,price,budget,day,fee)")
  patch("day=cursor.isoformat()","day=cursor.isoformat()\n   for settled in costs.roll(day):event(day,5,'SETTLEMENT',settled['fillId'],settlement_side=settled['side'],amount=fmt(settled['amount']))")
  helper=""" def maintenance(day):
  nonlocal cash
  r=costs.maintenance(day,qty)
  if r is not None:
   amount=Decimal(r['amount']);need(cash>=amount,'CUSTODY_FUNDING');cash-=amount
   event(day,55,'CUSTODY_FEE',r['month'],amount=fmt(amount),fee_date=r['feeDate'],waived=not bool(amount))
"""
  patch(" def execute(o,price,day):",helper+" def execute(o,price,day):")
  patch("mv=q8(qty*close);nav=", "maintenance(day)\n    mv=q8(qty*close);nav=")
  patch("'factor':str(factor)})\n    if nav<=0", "'factor':str(factor),**costs.daily(cash)})\n    if nav<=0")
  patch("cursor+=timedelta(days=1)","if day not in sessions:maintenance(day)\n   cursor+=timedelta(days=1)")
  patch("account['terminal_state']=clean(policy.state);return account","account['terminal_state']=clean(policy.state);account.update(costs.finish());account['total_cost']=fmt(cost+sum(costs.totals.values()));return account")
  # Existing zero-cost metrics observer remains independently implemented; only fee metadata/addback expands.
  observer=self.runtime_bytes['engine_prep/verify.py'].decode()
  changes=[("gross=vals[-1]-v0+F(a['slippage_cost'])","gross=vals[-1]-v0+F(a['total_cost'])"),("float(F(a['slippage_cost'])/gross)","float(F(a['total_cost'])/gross)"),("'commission_usd':'0.00000000'","'commission_usd':a['commission_cost']")]
  for old,new in changes:need(observer.count(old)==1,'COST_METRIC_ANCHOR');observer=observer.replace(old,new)
  module=types.ModuleType('_hsbc_money');module.__file__=str(Path(self.ledger.__file__))
  module.__dict__.update(Policy=lambda arm:EntryPolicy(arm,self.activeEntry,self.ft),CONFIGS=['E0','E1','E2','E3'],next_weekday=ctx.next_session,clean=self.strategy.clean,validate_real=self.validate,make_costs=lambda p:Costs(p,ctx.ds,getattr(self,'zero',False)))
  exec(compile(source,module.__file__+'[hsbc-fee-delta]','exec'),module.__dict__);self.ledger=module
  self.cost_oracle=types.ModuleType('_hsbc_metric_observer');exec(compile(observer,'[hsbc-metric-observer]','exec'),self.cost_oracle.__dict__)
  self.delta={'acceptedEffectiveLedgerSHA256':sha(self.runtime_bytes['engine_prep/ledger.py']),'effectiveLedgerSHA256':sha(source.encode()),'ledgerReplacements':recipe,'metricReplacements':changes,'effectiveMetricObserverSHA256':sha(observer.encode())}
  self.effective_source=source;self.effective_observer=observer
 def validate(self,data,plan):
  super().validate(data,plan);need(plan['cost_profile'] in ('STANDARD18','TTC_REGULAR','TTC_SELECTED') and plan['fee_clock_anchor']=='2026-11-23','COST_PROFILE')
 def run(self,data,plan):
  self.activeEntry=plan['entry'];self.recipe=sha(enc({'data':data,'plan':plan}));a=self.execute(data,plan,self.recipe)
  need(a['status']=='COMPLETE','COST_ACCOUNT:'+str(a.get('reason')))
  m=self.metrics.risk(a);m.update(commission_usd=a['commission_cost'],sec_usd=a['sec_cost'],taf_usd=a['taf_cost'],custody_usd=a['custody_cost'],total_cost_usd=a['total_cost'],tax_status='PRE_PERSONAL_TAX')
  gross=D(a['daily'][-1]['total_nav'])-D(a['capital'])+D(a['total_cost']);m['gross_profit_actual_fills_cost_addback']=self.metrics.f(float(gross));m['fee_to_gross_profit']=self.metrics.f(float(D(a['total_cost'])/gross)) if gross>0 else None
  if gross>0:m['null_reasons'].pop('fee_to_gross_profit',None)
  else:m['null_reasons']['fee_to_gross_profit']='NONPOSITIVE_GROSS_PROFIT'
  a['metrics']=m;return a
