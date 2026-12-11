"""Independent raw projection + closed-form Q0 oracle. No producer finance imports."""
import csv,hashlib,io,json,math,statistics,zipfile
from datetime import date
from decimal import Decimal,ROUND_FLOOR,ROUND_HALF_EVEN,localcontext

def insist(ok,message):
    if not ok:raise ValueError('ORACLE_'+message)
def number(x):
    v=Decimal(str(x));insist(v.is_finite(),'NONFINITE');return v
def money(x):return format(x.quantize(Decimal('0.00000001'),rounding=ROUND_HALF_EVEN),'f')
def q8(x):return Decimal(money(x))
def original_projection(raws,projection,ids):
    insist(set(raws)==set(ids),'RAW_SET')
    for key,data in raws.items():insist(len(data)==ids[key]['bytes'] and hashlib.sha256(data).hexdigest()==ids[key]['sha256'],'RAW_IDENTITY_'+key)
    expected_dates=[]
    for line in raws['calendar.jsonl'].splitlines():
        if not line:continue
        r=json.loads(line)
        if '2014-01-02'<=r['date']<='2015-12-31':expected_dates.append(r['date'])
    with zipfile.ZipFile(io.BytesIO(raws['prices.zip'])) as archive:
        raw=archive.read('QQQ_day_none_2003-09-10_2015-12-31.csv').decode('utf-8-sig')
    pp=[]
    for row in csv.DictReader(io.StringIO(raw)):
        if '2014-01-02'<=row['date']<='2015-12-31':
            insist(number(row['open'])>0 and number(row['close'])>0,'RAW_PRICE');pp.append({k:row[k] for k in ('date','open','close')})
    insist([r['date'] for r in pp]==expected_dates and len(expected_dates)==len(set(expected_dates)),'RAW_CALENDAR')
    aa=[]
    for row in json.loads(raws['actions.json'])['rows']:
        if row['symbol']=='QQQ' and '2014-01-02'<=row['exDate']<='2015-12-31':
            insist(row['currency'] in ('USD','USD_CANDIDATE_BASIS_PENDING'),'ACTION_CURRENCY');aa.append({'id':'QQQ:DIV:'+row['exDate'],'symbol':'QQQ','currency':'USD','ex_date':row['exDate'],'amount':str(row['amount']),'payment_date':row['paymentDate'],'record_date':row['recordDate'],'field_sources':row['fieldSources'],'source_record':row})
    aa.sort(key=lambda r:(r['ex_date'],r['id']));split=json.loads(raws['split-receipt.json'])
    expected={'schema':'fams.qqq.g1.projected.v1','symbol':'QQQ','currency':'USD','start':'2014-01-02','end':'2015-12-31','prices':pp,'sessions':expected_dates,'dividends':aa,'splits':[],
              'source_identities':{k:{'sha256':v['sha256'],'bytes':v['bytes']} for k,v in sorted(ids.items())},
              'assumptions':{'event_model':'LISTED_CATALOG_CONDITIONAL','event_completeness_proven':False,'unmodelled_event_effect':'unquantified','price_basis':'VENDOR_DECLARED_NONE_DAILY_OC','currency_basis':'USD_RESEARCH_PROFILE_NOT_FORMAL_CSV_UNIT_QUALIFICATION','execution_price_assumption':'VENDOR_SESSION_BAR_NOT_VERIFIED_RTH','cash_amount_basis':'LISTED_CANDIDATE_USD_PER_SHARE_ASSUMPTION_NOT_FORMAL_QUALIFICATION','receivables':'NOMINAL_UNDISCOUNTED_NO_WRITEOFF_OR_INTEREST','historical_venue_and_early_close_fully_verified':False,'formal_price_qualification':False,'QQQ1Accepted':False,'QQQ2Activated':False},
              'known_split_receipt':{'sha256':ids['split-receipt.json']['sha256'],'issuerEffectedDate':split['issuerEffectedDate'],'window_applied':False,'original_ledger_application_allowed':split['ledgerApplicationAllowed']}}
    insist(expected==projection,'PROJECTION_EXACT_SET_OR_PROVENANCE');return {'prices':len(pp),'actions':len(aa),'sessions':len(expected_dates),'raw_exact_set':True}

def independent_metrics(a):
    rows=a['daily'];start=number(a['capital']);values=[number(r['total_nav']) for r in rows];rr=[];before=start;high=start;dd=[]
    for value in values:
        rr.append(float(value/before-1));before=value;high=max(high,value);dd.append(float(value/high-1))
    n=len(rr);mean=statistics.mean(rr);sd=statistics.stdev(rr) if n>=2 else None;down=math.sqrt(sum(min(x,0)**2 for x in rr)/n);worst=min([0.]+dd);days=(date.fromisoformat(rows[-1]['date'])-date.fromisoformat(rows[0]['date'])).days
    cagr=math.expm1(math.log(float(values[-1]/start))*365.2425/days) if days else None;losses=sorted(-x for x in rr);tail=int(math.ceil(n*.05))
    metrics={'total_return':float(values[-1]/start-1),'cagr':cagr,'mdd':worst,'annual_volatility':sd*math.sqrt(252) if sd is not None else None,'sharpe_rf0':mean/sd*math.sqrt(252) if sd else None,'sortino_mar0':mean/down*math.sqrt(252) if down else None,'calmar':cagr/abs(worst) if cagr is not None and worst else None,'var95':losses[math.ceil(.95*n)-1],'cvar95':statistics.mean(losses[-tail:]),'ulcer_index':math.sqrt(sum((100*x)**2 for x in dd)/n),'mean_equity_exposure':statistics.mean(float(number(r['securities'])/number(r['total_nav'])) for r in rows),'one_way_turnover':sum(float(number(f['notional'])) for f in a['fills'])/statistics.mean(float(v) for v in values)}
    return metrics,{'n_daily_returns':n,'n_sessions':n,'natural_days':days,'cvar_tail_count':tail}

def account(prices,dividends,splits,profile,actual):
    with localcontext() as ctx:
        ctx.prec=50
        return _account(prices,dividends,splits,profile,actual)

def _account(prices,dividends,splits,profile,a):
    insist(profile in ('P0','P1') and a['profile']==profile,'PROFILE');capital=number(a['capital']);fee=number(a['slippage']);insist(capital>0 and 0<=fee<1,'CAPITAL_FEE')
    first,last=prices[0]['date'],prices[-1]['date'];buy_reference=number(prices[0]['open']);buy_price=buy_reference*(1+fee);initial_q=int((capital/buy_price).to_integral_value(rounding=ROUND_FLOOR));buy_cost=q8(initial_q*buy_price);buy_slip=q8(initial_q*(buy_price-buy_reference));split_sorted=sorted(splits,key=lambda s:(s['date'],s['id']))
    def shares(day,before_entry=False):
        if before_entry and day==first:return 0
        q=Decimal(initial_q)
        for s in split_sorted:
            if first<s['date']<=day:
                q=q*s['numerator']/s['denominator'];insist(q==q.to_integral_value(),'FRACTIONAL_SPLIT')
        return int(q)
    rights={e['id']:q8(shares(e['ex_date'],True)*number(e['amount'])) for e in dividends}
    expected_orders=[{'id':'Q0-BUY','decision_phase':'PRE_FIRST_SESSION_PLAN','side':'BUY','session':first,'phase':'OPEN','quantity_rule':'MAX_AFFORDABLE_INTEGER','status':'FILLED' if initial_q else 'INSUFFICIENT_CASH'},
                     {'id':'Q0-EXIT','decision_phase':'PRE_FIRST_SESSION_PLAN','side':'SELL','session':last,'phase':'CLOSE','quantity_rule':'ALL_HOLDINGS','status':'FILLED' if initial_q else 'NO_POSITION'}]
    final_q=shares(last);sell_reference=number(prices[-1]['close']);sell_price=sell_reference*(1-fee);sale=q8(final_q*sell_price);sell_slip=q8(final_q*(sell_reference-sell_price))
    expected_fills=[]
    if initial_q:
        expected_fills=[{'id':'F1','order_id':'Q0-BUY','date':first,'phase':'OPEN','side':'BUY','quantity':initial_q,'reference_price':str(buy_reference),'execution_price':str(buy_price),'notional':money(buy_cost),'slippage_cost':money(buy_slip),'commission':'0.00000000','cash_delta':money(-buy_cost)},
                        {'id':'F2','order_id':'Q0-EXIT','date':last,'phase':'CLOSE','side':'SELL','quantity':final_q,'reference_price':str(sell_reference),'execution_price':str(sell_price),'notional':money(sale),'slippage_cost':money(sell_slip),'commission':'0.00000000','cash_delta':money(sale)}]
    insist(a['orders']==expected_orders,'ORDERS');insist(a['fills']==expected_fills,'FILLS')
    insist(a['slippage_cost']==money(buy_slip+sell_slip),'SLIPPAGE_COST');insist(a['status']==('COMPLETE' if initial_q else 'NO_TRADE'),'STATUS')
    expected_daily=[]
    for p in prices:
        day=p['date'];entitled=sum((rights[e['id']] for e in dividends if e['ex_date']<=day),Decimal(0));paid=sum((rights[e['id']] for e in dividends if profile=='P0' and e['payment_date'] is not None and e['payment_date']<=day),Decimal(0))
        cash=capital-buy_cost+paid+(sale if day==last else 0);q=0 if day==last else shares(day);mv=q8(q*number(p['close']));receivable=entitled-paid
        expected_daily.append({'date':day,'open':str(number(p['open'])),'close':str(number(p['close'])),'cash':money(cash),'shares':q,'securities':money(mv),'receivable':money(receivable),'total_nav':money(cash+mv+receivable)})
    insist(a['daily']==expected_daily,'DAILY_RECONSTRUCTION')
    pending=[{'source_id':e['id'],'amount':money(rights[e['id']]),'ex_date':e['ex_date'],'payment_date':e['payment_date'],'quantity':shares(e['ex_date'],True)} for e in sorted(dividends,key=lambda e:e['id']) if rights[e['id']]>0 and not (profile=='P0' and e['payment_date'] is not None and e['payment_date']<=last)]
    insist(a['receivables_end']==pending,'END_RECEIVABLES')
    # Expected corporate/transaction ledger built from source facts, not output events.
    seq=[]
    q=0
    for s in split_sorted:
        # first-session splits affect no pre-entry shares.
        if s['date']==first:before=after=0
        else:
            before=initial_q
            for prior in split_sorted:
                if first<prior['date']<s['date'] or (first<prior['date']==s['date'] and prior['id']<s['id']):before=before*prior['numerator']//prior['denominator']
            after=before*s['numerator']//s['denominator']
        seq.append({'date':s['date'],'phase':10,'kind':'SPLIT','source_id':s['id'],'quantity_before':before,'quantity_after':after,'numerator':s['numerator'],'denominator':s['denominator']})
    for e in dividends:
        seq.append({'date':e['ex_date'],'phase':20,'kind':'DIVIDEND_ACCRUAL','source_id':e['id'],'quantity':shares(e['ex_date'],True),'amount':money(rights[e['id']]),'per_share':str(e['amount']),'payment_date':e['payment_date']})
        if profile=='P0' and rights[e['id']]>0 and e['payment_date'] is not None and first<=e['payment_date']<=last:seq.append({'date':e['payment_date'],'phase':30,'kind':'DIVIDEND_PAYMENT','source_id':e['id'],'amount':money(rights[e['id']])})
    if initial_q:
        seq += [{'date':first,'phase':40,'kind':'BUY','source_id':'Q0-BUY','quantity':initial_q,'amount':money(buy_cost)},{'date':last,'phase':50,'kind':'SELL','source_id':'Q0-EXIT','quantity':final_q,'amount':money(sale)}]
    seq.sort(key=lambda e:(e['date'],e['phase'],e['source_id']));cash=capital;quantity=0;r=Decimal(0);expected_events=[]
    for e in seq:
        if e['kind']=='SPLIT':quantity=e['quantity_after']
        elif e['kind']=='DIVIDEND_ACCRUAL':r+=number(e['amount'])
        elif e['kind']=='DIVIDEND_PAYMENT':cash+=number(e['amount']);r-=number(e['amount'])
        elif e['kind']=='BUY':quantity=e['quantity'];cash-=number(e['amount'])
        elif e['kind']=='SELL':insist(quantity==e['quantity'],'NO_OVERSELL');quantity=0;cash+=number(e['amount'])
        insist(cash>=0 and quantity>=0 and r>=0,'ACCOUNT_NONNEGATIVE')
        expected_events.append({'id':'E'+str(len(expected_events)+1).zfill(6),**e,'cash_after':money(cash),'shares_after':quantity,'receivable_after':money(r)})
    insist(a['events']==expected_events,'EVENTS')
    calculated,denoms=independent_metrics(a);m=a['metrics'];max_delta=0.
    for key,value in calculated.items():
        if value is None:insist(m[key] is None and key in m['null_reasons'],'NULL_METRIC_'+key)
        else:
            insist(m[key] is not None,'MISSING_METRIC_'+key);delta=abs(float(m[key])-value);max_delta=max(max_delta,delta);insist(delta<=1e-9+1e-9*abs(value),'METRIC_'+key)
    for k,v in denoms.items():insist(m[k]==v,'DENOM_'+k)
    for k,v in {'start':first,'end':last,'initial_capital':a['capital'],'final_total_nav':expected_daily[-1]['total_nav'],'final_cash':expected_daily[-1]['cash'],'final_securities':expected_daily[-1]['securities'],'final_receivable':expected_daily[-1]['receivable'],'slippage_cost_usd':money(buy_slip+sell_slip),'commission_usd':'0.00000000','rf':'0','cash_interest':'0','benchmark_metrics_status':'NOT_IN_G1_SCOPE'}.items():insist(m[k]==v,'METADATA_'+k)
    return {'daily_rows':len(prices),'event_rows':len(expected_events),'fills':len(expected_fills),'max_money_delta':'0','max_share_delta':0,'max_metric_delta':format(max_delta,'.15g'),'independent_closed_form_reconstruction':True}

def verify(raws,ids,bundle):
    raw_delta=original_projection(raws,bundle['projection'],ids);p=bundle['projection'];insist(set(bundle['accounts'])=={'P0','P1'},'PROFILE_SET');result={}
    for mode,a in bundle['accounts'].items():
        insist(a['capital']=='5000.00000000' and Decimal(a['slippage'])==Decimal('0.0005'),'REAL_PROFILE_OVERRIDE')
        result[mode]=account(p['prices'],p['dividends'],p['splits'],mode,a)
    rows0=bundle['accounts']['P0']['daily'];rows1=bundle['accounts']['P1']['daily'];insist([r['total_nav'] for r in rows0]==[r['total_nav'] for r in rows1],'PAYMENT_NAV_INVARIANCE');insist(bundle['accounts']['P0']['metrics']==bundle['accounts']['P1']['metrics'] or all(bundle['accounts']['P0']['metrics'][k]==bundle['accounts']['P1']['metrics'][k] for k in bundle['accounts']['P0']['metrics'] if k not in ('final_cash','final_receivable')),'PAYMENT_METRICS')
    return {'verdict':'INDEPENDENT_RECONSTRUCTION_PASSED','projection':raw_delta,'profiles':result,'payment_nav_equal':True,'QQQ1Accepted':False,'QQQ2Activated':False}

def verify_package(raws,ids,files):
    """Cross-check all public leaf artifacts as well as bundle and self-signed seal."""
    required={'bundle.json','projection.json','pair-control.json','report.json','report.md'}|{m+'/'+n+'.json' for m in ('P0','P1') for n in ('orders','fills','events','daily','receivables_end','metrics','account-summary')}
    insist(set(files)==required|{'economic-manifest.json'},'PACKAGE_EXACT_SET')
    manifest=json.loads(files['economic-manifest.json']);insist(set(manifest['files'])==required,'MANIFEST_EXACT_SET');insist(manifest['schema']=='fams.qqq.g1.economic-seal.v1' and manifest['QQQ1Accepted'] is False and manifest['QQQ2Activated'] is False,'MANIFEST_SCOPE')
    for name in required:
        b=files[name];insist(manifest['files'][name]=={'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()},'FILE_HASH_'+name)
    b=json.loads(files['bundle.json']);insist(b['schema']=='fams.qqq.g1.bundle.v1','BUNDLE_SCHEMA');delta=verify(raws,ids,b)
    p=b['projection'];insist(manifest['inputIdentities']==p['source_identities'] and manifest['profileDefinitions']==['QQQ.Q0.P0.2014_2015','QQQ.Q0.P1.2014_2015'],'MANIFEST_INPUTS_PROFILES')
    insist(json.loads(files['projection.json'])==p,'PROJECTION_LEAF')
    for mode,a in b['accounts'].items():
        for name in ('orders','fills','events','daily','receivables_end','metrics'):insist(json.loads(files[mode+'/'+name+'.json'])==a[name],'LEAF_'+mode+'_'+name)
        insist(json.loads(files[mode+'/account-summary.json'])=={k:v for k,v in a.items() if k not in ('orders','fills','events','daily','receivables_end','metrics')},'ACCOUNT_SUMMARY')
    c={'status':'ACCOUNTING_INVARIANCE_PASSED','maximumTotalNAVDifference':'0E-8','dailyCashOrReceivableDiffer':any(r['cash']!=s['cash'] or r['receivable']!=s['receivable'] for r,s in zip(b['accounts']['P0']['daily'],b['accounts']['P1']['daily'])),'notEconomicPaymentRiskEvidence':True}
    insist(json.loads(files['pair-control.json'])==c,'CONTROL_LEAF')
    report={'state':'G1_TECHNICAL_CANDIDATE','profile':'CONDITIONAL_VENDOR_OC_LISTED_CATALOG','P0':b['accounts']['P0']['metrics'],'P1':b['accounts']['P1']['metrics'],'controls':c,'independentReconstruction':delta,'profileCount':{'economic':1,'accountingControl':1},'assumptions':p['assumptions'],'QQQ1Accepted':False,'QQQ2Activated':False}
    insist(json.loads(files['report.json'])==report,'REPORT_LEAF')
    m=b['accounts']['P0']['metrics']
    text='''# G1 conditional Q0 technical candidate

QQQ / 2014-01-02..2015-12-31 / USD5000 / integer shares / 5bps per side.
Observed vendor-bar O/C and LISTED_CATALOG_CONDITIONAL only. Not verified RTH,
not formal QQQ-1/QQQ-2 acceptance, not alpha or real-account execution evidence.
Event completeness is unproven; unmodelled-event effects remain unquantified.
Cash amounts are listed USD-per-share candidates, not formally qualified cash amounts.
No H/L/V correction, provider replacement, validation-price exposure or production action.

| Item | P0 |
|---|---:|
'''
    for key in ('n_daily_returns','natural_days','initial_capital','final_total_nav','final_cash','final_receivable','total_return','cagr','mdd','slippage_cost_usd'):text+='| '+key+' | '+str(m[key])+' |\n'
    text+='\nP1 cash/receivable timing is a bookkeeping control. Total NAV equals P0; this is not payment-risk performance evidence. Terminal receivables stay nominal and are not forced to cash. Cash-only terminal value is a liquidity measure.\n\nIndependent oracle reads original frozen raw sources before validating the projected exact set, reconstructs orders/fills/events/daily/receivables and all reported metrics without producer financial functions. See independent-delta.json and negative-controls.json. Benchmark-dependent metrics are NOT_IN_G1_SCOPE.\n'
    insist(files['report.md']==text.encode(),'MARKDOWN_REPORT_LEAF')
    return {'verdict':'PACKAGE_AND_INDEPENDENT_MATH_PASSED','economicFiles':len(required),'mathematicalDelta':delta,'selfSignedHashAloneNotAccepted':True,'QQQ1Accepted':False,'QQQ2Activated':False}
