"""Targeted mechanism and independently falsifying controls, not strategy trials."""
import copy
from decimal import Decimal
import engine,metrics,oracle

def fixture():
    dates=['2014-01-02','2014-01-03','2014-01-06','2014-01-07','2014-01-08','2014-01-09']
    values=['100','50','49','49','48.5','48.25'];prices=[{'date':d,'open':v,'close':v} for d,v in zip(dates,values)]
    dividends=[{'id':'D1','symbol':'QQQ','currency':'USD','ex_date':dates[2],'amount':'1','payment_date':dates[3]}, {'id':'D2','symbol':'QQQ','currency':'USD','ex_date':dates[4],'amount':'0.5','payment_date':dates[4]}, {'id':'D3','symbol':'QQQ','currency':'USD','ex_date':dates[5],'amount':'0.25','payment_date':'2014-01-10'}]
    splits=[{'id':'S1','date':dates[1],'numerator':2,'denominator':1}];return prices,dividends,splits

def run_mechanisms():
    passed=[]
    def check(name,ok):
        if not ok:raise ValueError('CHECK_FAILED_'+name)
        passed.append(name)
    def rejects(name,fn):
        try:fn()
        except (ValueError,KeyError):passed.append(name);return
        raise ValueError('NEGATIVE_ACCEPTED_'+name)
    def build(p,d,s,mode='P0',cap='1000',fee='0'):
        a=engine.simulate(p,d,s,mode,cap,fee);a['metrics']=metrics.calculate(a);oracle.account(p,d,s,mode,a);return a
    p,d,s=fixture();a=build(p,d,s);b=build(p,d,s,'P1')
    check('zero_fee_split_dividend_conservation',all(Decimal(r['total_nav'])==1000 for r in a['daily']))
    check('P0_P1_NAV_equal_cash_R_different',[r['total_nav'] for r in a['daily']]==[r['total_nav'] for r in b['daily']] and a['daily'][-1]['cash']!=b['daily'][-1]['cash'])
    check('same_day_pay_after_accrual',[e['kind'] for e in a['events'] if e['date']=='2014-01-08']==['DIVIDEND_ACCRUAL','DIVIDEND_PAYMENT'])
    check('after_end_pay_not_auto_cash',a['receivables_end'][0]['source_id']=='D3' and a['daily'][-1]['receivable']=='5.00000000')
    constant=[{'date':r['date'],'open':'100','close':'100'} for r in p];c=build(constant,[],[],fee='0.0005')
    check('fees_only_reduce_once',Decimal(c['daily'][-1]['total_nav'])==Decimal(1000)-Decimal(c['slippage_cost']) and len(c['fills'])==2)
    check('integer_affordability',c['fills'][0]['quantity']==9 and all(Decimal(r['cash'])>=0 for r in c['daily']))
    empty=build(constant,[],[],cap='1');check('no_trade_retained',empty['status']=='NO_TRADE' and len(empty['daily'])==6 and not empty['fills'])
    check('zero_variance_null',empty['metrics']['sharpe_rf0'] is None and empty['metrics']['n_daily_returns']==6)
    for field,value,name in [('open','0','nonpositive_open'),('close','NaN','nonfinite_close')]:
        pp=copy.deepcopy(p);pp[0][field]=value;rejects(name,lambda pp=pp:engine.simulate(pp,d,s,'P0'))
    pp=copy.deepcopy(p);del pp[0]['open'];rejects('missing_open',lambda:engine.simulate(pp,d,s,'P0'))
    rejects('duplicate_session',lambda:engine.simulate(p+[p[-1]],d,s,'P0'));rejects('duplicate_event',lambda:engine.simulate(p,d+[d[0]],s,'P0'))
    rejects('negative_capital',lambda:engine.simulate(p,d,s,'P0','-1'))
    rejects('fractional_split',lambda:engine.simulate(constant,[],[{'id':'F','date':p[1]['date'],'numerator':1,'denominator':2}],'P0','1000','0.0005'))
    pp=copy.deepcopy(p)
    for row in pp:row.update(high='0',low='-999',volume='invalid unused field')
    check('unused_HLV_invariant',build(pp,d,s)==a)
    pp=copy.deepcopy(p);pp[-1]['close']='200';future=build(pp,d,s);check('future_close_no_past_fill_effect',future['fills'][0]==a['fills'][0] and future['daily'][:-1]==a['daily'][:-1])
    first_ex=[{'id':'FIRST','symbol':'QQQ','currency':'USD','ex_date':p[0]['date'],'amount':'1','payment_date':p[0]['date']}]
    aa=build(constant,first_ex,[]);check('entry_not_eligible_for_same_day_ex',aa['events'][0]['kind']=='DIVIDEND_ACCRUAL' and aa['events'][0]['quantity']==0 and aa['daily'][0]['receivable']=='0.00000000')
    week=[{'id':'W','symbol':'QQQ','currency':'USD','ex_date':p[1]['date'],'amount':'1','payment_date':'2014-01-04'}]
    aa=build(constant,week,[]);check('non_session_pay_actual_date',any(e['date']=='2014-01-04' and e['kind']=='DIVIDEND_PAYMENT' for e in aa['events']) and Decimal(aa['daily'][2]['cash'])==10)
    unknown=copy.deepcopy(week);unknown[0]['payment_date']=None;aa=build(constant,unknown,[]);check('unknown_pay_remains_R',aa['daily'][-1]['receivable']=='10.00000000')
    # Accrue before a later split; currency rights must not multiply with shares.
    rr=[dict(r,open=v,close=v) for r,v in zip(p,['100','99','49.5','49.5','49.5','49.5'])]
    aa=build(rr,[{'id':'PRIOR','symbol':'QQQ','currency':'USD','ex_date':p[1]['date'],'amount':'1','payment_date':None}],[{'id':'AFTER','date':p[2]['date'],'numerator':2,'denominator':1}]);check('prior_receivable_not_split_scaled',aa['daily'][-1]['receivable']=='10.00000000' and aa['daily'][-1]['total_nav']=='1000.00000000')
    for name,mutate in [('negative_cash',lambda z:z['daily'][1].update(cash='-1')),('oversell',lambda z:z['fills'][-1].update(quantity=999999)),('missing_daily_row',lambda z:z['daily'].pop(1)),('missing_event',lambda z:z['events'].pop(1)),('false_return',lambda z:z['metrics'].update(total_return='0.25')),('same_bar_order',lambda z:z['orders'][0].update(decision_phase='AFTER_FIRST_CLOSE'))]:
        altered=copy.deepcopy(a);mutate(altered);rejects('oracle_'+name,lambda altered=altered:oracle.account(p,d,s,'P0',altered))
    return {'verdict':'MECHANISM_CONTROLS_PASSED','controls':passed,'count':len(passed),'syntheticOnly':True,'demonstration':{'P0':a,'P1':b}}

def real_negatives(raws,ids,bundle):
    passed=[]
    def rejects(name,fn):
        try:fn()
        except (ValueError,KeyError):passed.append(name);return
        raise ValueError('REAL_NEGATIVE_ACCEPTED_'+name)
    altered=copy.deepcopy(bundle);p=altered['projection'];engine.require(bool(p['dividends']),'NO_DIVIDEND_FOR_NEGATIVE')
    p['dividends'].pop(0)
    for mode in ('P0','P1'):
        account=engine.simulate(p['prices'],p['dividends'],p['splits'],mode);account['metrics']=metrics.calculate(account);altered['accounts'][mode]=account
    # A self-consistent ledger with a missing source event still fails original exact-set.
    rejects('deleted_catalog_coherent_ledger_resigned_rejected',lambda:oracle.verify(raws,ids,altered))
    altered=copy.deepcopy(bundle);altered['accounts']['P0']['daily'].pop(2);rejects('deleted_daily_row_resigned_rejected',lambda:oracle.verify(raws,ids,altered))
    altered=copy.deepcopy(bundle);altered['accounts']['P0']['metrics']['total_return']='9';rejects('changed_return_resigned_rejected',lambda:oracle.verify(raws,ids,altered))
    altered=copy.deepcopy(bundle);altered['projection']['assumptions']['event_completeness_proven']=True;rejects('false_source_promotion_rejected',lambda:oracle.verify(raws,ids,altered))
    bad=dict(raws);bad['actions.json']=raws['actions.json']+b'X';rejects('raw_hash_drift_rejected',lambda:oracle.verify(bad,ids,bundle))
    return {'verdict':'REAL_NEGATIVE_CONTROLS_PASSED','controls':passed,'knownInvalidTestCasesNotAdditionalResearchProfiles':True}

def package_negatives(raws,ids,files):
    import hashlib,json
    encode=lambda x:(json.dumps(x,sort_keys=True,ensure_ascii=False,allow_nan=False,indent=2)+'\n').encode()
    passed=[]
    def resign(ff):
        manifest=json.loads(ff['economic-manifest.json'])
        for name in manifest['files']:
            b=ff[name];manifest['files'][name]={'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}
        ff['economic-manifest.json']=encode(manifest)
    def denied(name,ff,reason):
        resign(ff)
        try:oracle.verify_package(raws,ids,ff)
        except ValueError as e:
            if reason not in str(e):raise ValueError('WRONG_NEGATIVE_REASON_'+name+':'+str(e))
            passed.append({'name':name,'rejection':str(e),'newManifestSHA256':hashlib.sha256(ff['economic-manifest.json']).hexdigest()});return
        raise ValueError('PACKAGE_NEGATIVE_ACCEPTED_'+name)
    ff=copy.deepcopy(files);b=json.loads(ff['bundle.json']);p=b['projection'];p['dividends'].pop(0)
    for mode in ('P0','P1'):
        a=engine.simulate(p['prices'],p['dividends'],p['splits'],mode);a['metrics']=metrics.calculate(a);b['accounts'][mode]=a
        for name in ('orders','fills','events','daily','receivables_end','metrics'):ff[mode+'/'+name+'.json']=encode(a[name])
        ff[mode+'/account-summary.json']=encode({k:v for k,v in a.items() if k not in ('orders','fills','events','daily','receivables_end','metrics')})
    ff['bundle.json']=encode(b);ff['projection.json']=encode(p)
    report=json.loads(ff['report.json']);report['P0']=b['accounts']['P0']['metrics'];report['P1']=b['accounts']['P1']['metrics'];ff['report.json']=encode(report)
    denied('missing_raw_action_coherent_financial_outputs_and_resigned_manifest',ff,'ORACLE_PROJECTION_EXACT_SET_OR_PROVENANCE')
    ff=copy.deepcopy(files);r=json.loads(ff['P0/daily.json']);r.pop(2);ff['P0/daily.json']=encode(r);denied('daily_leaf_deleted_resigned',ff,'ORACLE_LEAF_P0_daily')
    ff=copy.deepcopy(files);r=json.loads(ff['report.json']);r['P0']['total_return']='9';ff['report.json']=encode(r);denied('report_return_forged_resigned',ff,'ORACLE_REPORT_LEAF')
    ff=copy.deepcopy(files);ff['report.md']+=b'\nFalse extra conclusion';denied('markdown_forged_resigned',ff,'ORACLE_MARKDOWN_REPORT_LEAF')
    ff=copy.deepcopy(files);ff['other-strategy.json']=b'{}';denied('unexpected_package_payload',ff,'ORACLE_PACKAGE_EXACT_SET')
    return {'verdict':'SELF_SIGNED_PACKAGE_NEGATIVES_REJECTED','controls':passed,'newResearchProfileCount':0,'executionType':'KNOWN_INVALID_COUNTEREXAMPLES'}
