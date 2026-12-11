"""Pure Q0 event ledger. H/L/V are intentionally not economic inputs."""
from datetime import date,timedelta
from decimal import Decimal,localcontext,ROUND_HALF_EVEN,ROUND_FLOOR

Q=Decimal('0.00000001')
def require(ok,reason):
    if not ok:raise ValueError(reason)
def D(x):
    require(type(x) in (str,int,Decimal),'DECIMAL_TYPE')
    v=Decimal(x);require(v.is_finite(),'NON_FINITE');return v
def cashfmt(x):return format(x.quantize(Q,rounding=ROUND_HALF_EVEN),'f')
def iso(s):
    require(isinstance(s,str) and len(s)==10 and date.fromisoformat(s).isoformat()==s,'DATE');return s

def simulate(prices,dividends,splits,profile,capital='5000',slippage='0.0005'):
    with localcontext() as ctx:
        ctx.prec=40
        return _simulate(prices,dividends,splits,profile,D(capital),D(slippage))

def _simulate(prices,dividends,splits,profile,capital,fee):
    require(profile in ('P0','P1'),'PROFILE');require(capital>0 and 0<=fee<1,'CAPITAL_OR_FEE')
    require(isinstance(prices,list) and bool(prices),'NO_PRICES')
    dates=[iso(p['date']) for p in prices];require(dates==sorted(set(dates)),'DUPLICATE_OR_UNORDERED_DATE');first,last=dates[0],dates[-1]
    quotes={p['date']:{k:D(p[k]) for k in ('open','close')} for p in prices}
    require(all(v>0 for p in quotes.values() for v in p.values()),'NON_POSITIVE_PRICE')
    require(len({e['id'] for e in dividends+splits})==len(dividends)+len(splits),'DUPLICATE_EVENT_ID')
    require(len({e['ex_date'] for e in dividends})==len(dividends),'DUPLICATE_EX_DATE')
    for e in dividends:
        require(e.get('symbol')=='QQQ' and e.get('currency')=='USD','ACTION_IDENTITY');iso(e['ex_date'])
        require(e['ex_date'] in quotes and D(e['amount'])>0,'DIVIDEND_INPUT')
        if e['payment_date'] is not None:
            iso(e['payment_date']);require(e['payment_date']>=e['ex_date'],'PAY_BEFORE_EX_UNSUPPORTED')
    for e in splits:
        iso(e['date']);require(e['date'] in quotes,'SPLIT_SESSION')
        require(type(e['numerator']) is int and type(e['denominator']) is int and e['numerator']>0 and e['denominator']>0,'SPLIT_RATIO')
    qty=0;cash=capital.quantize(Q);pending={};events=[];fills=[];daily=[];slip_total=Decimal(0)
    orders=[{'id':'Q0-BUY','decision_phase':'PRE_FIRST_SESSION_PLAN','side':'BUY','session':first,'phase':'OPEN','quantity_rule':'MAX_AFFORDABLE_INTEGER','status':'PLANNED'},
            {'id':'Q0-EXIT','decision_phase':'PRE_FIRST_SESSION_PLAN','side':'SELL','session':last,'phase':'CLOSE','quantity_rule':'ALL_HOLDINGS','status':'PLANNED'}]
    def receivable():return sum((r['amount'] for r in pending.values()),Decimal(0)).quantize(Q)
    def log(day,phase,kind,source,**fields):
        events.append({'id':'E'+str(len(events)+1).zfill(6),'date':day,'phase':phase,'kind':kind,'source_id':source,**fields,'cash_after':cashfmt(cash),'shares_after':qty,'receivable_after':cashfmt(receivable())})
        require(cash>=0 and qty>=0 and type(qty) is int and receivable()>=0,'NEGATIVE_ACCOUNT')
    cursor=date.fromisoformat(first);finish=date.fromisoformat(last)
    while cursor<=finish:
        day=cursor.isoformat()
        for e in sorted((e for e in splits if e['date']==day),key=lambda e:e['id']):
            before=qty;new=Decimal(qty)*e['numerator']/e['denominator'];require(new==new.to_integral_value(),'FRACTIONAL_SPLIT');qty=int(new)
            log(day,10,'SPLIT',e['id'],quantity_before=before,quantity_after=qty,numerator=e['numerator'],denominator=e['denominator'])
        for e in sorted((e for e in dividends if e['ex_date']==day),key=lambda e:e['id']):
            value=(Decimal(qty)*D(e['amount'])).quantize(Q,rounding=ROUND_HALF_EVEN)
            if value:pending[e['id']]={'amount':value,'payment_date':e['payment_date'],'ex_date':day,'quantity':qty,'per_share':str(e['amount'])}
            log(day,20,'DIVIDEND_ACCRUAL',e['id'],quantity=qty,amount=cashfmt(value),per_share=str(e['amount']),payment_date=e['payment_date'])
        if profile=='P0':
            for key in sorted(k for k,r in pending.items() if r['payment_date']==day):
                value=pending.pop(key)['amount'];cash+=value;log(day,30,'DIVIDEND_PAYMENT',key,amount=cashfmt(value))
        if day==first:
            base=quotes[day]['open'];execution=base*(1+fee);qty=int((cash/execution).to_integral_value(rounding=ROUND_FLOOR))
            if qty:
                notional=(execution*qty).quantize(Q,rounding=ROUND_HALF_EVEN);cost=((execution-base)*qty).quantize(Q,rounding=ROUND_HALF_EVEN);cash-=notional;slip_total+=cost
                fills.append({'id':'F1','order_id':'Q0-BUY','date':day,'phase':'OPEN','side':'BUY','quantity':qty,'reference_price':str(base),'execution_price':str(execution),'notional':cashfmt(notional),'slippage_cost':cashfmt(cost),'commission':'0.00000000','cash_delta':cashfmt(-notional)})
                orders[0]['status']='FILLED';log(day,40,'BUY','Q0-BUY',quantity=qty,amount=cashfmt(notional))
            else:orders[0]['status']='INSUFFICIENT_CASH'
        if day==last:
            if qty:
                base=quotes[day]['close'];execution=base*(1-fee);sold=qty;notional=(execution*sold).quantize(Q,rounding=ROUND_HALF_EVEN);cost=((base-execution)*sold).quantize(Q,rounding=ROUND_HALF_EVEN)
                cash+=notional;qty=0;slip_total+=cost;fills.append({'id':'F2','order_id':'Q0-EXIT','date':day,'phase':'CLOSE','side':'SELL','quantity':sold,'reference_price':str(base),'execution_price':str(execution),'notional':cashfmt(notional),'slippage_cost':cashfmt(cost),'commission':'0.00000000','cash_delta':cashfmt(notional)})
                orders[1]['status']='FILLED';log(day,50,'SELL','Q0-EXIT',quantity=sold,amount=cashfmt(notional))
            else:orders[1]['status']='NO_POSITION'
        if day in quotes:
            mv=(Decimal(qty)*quotes[day]['close']).quantize(Q,rounding=ROUND_HALF_EVEN);r=receivable();nav=(cash+mv+r).quantize(Q)
            require(cash>=0 and qty>=0 and nav>0,'INVALID_DAILY_ACCOUNT')
            daily.append({'date':day,'open':str(quotes[day]['open']),'close':str(quotes[day]['close']),'cash':cashfmt(cash),'shares':qty,'securities':cashfmt(mv),'receivable':cashfmt(r),'total_nav':cashfmt(nav)})
        cursor+=timedelta(days=1)
    unpaid=[{'source_id':k,'amount':cashfmt(r['amount']),'ex_date':r['ex_date'],'payment_date':r['payment_date'],'quantity':r['quantity']} for k,r in sorted(pending.items())]
    return {'profile':profile,'capital':cashfmt(capital),'slippage':str(fee),'orders':orders,'fills':fills,'events':events,'daily':daily,'receivables_end':unpaid,'slippage_cost':cashfmt(slip_total),'status':'NO_TRADE' if not fills else 'COMPLETE'}
