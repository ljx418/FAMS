"""Only new real-boundary controls; immutable engine suites are reused."""
import copy,json,importlib.util,sys
from pathlib import Path
from intake import need,sha,enc
import verify
from runner import execute,write,packed

def run(ctx,runtime,root,log):
    out=[]
    need(ctx.next_session('2004-05-28')=='2004-06-01' and '2004-05-28' in ctx.monthends,'D0_HOLIDAY_MONTH_END');need(ctx.next_session('2014-07-03')=='2014-07-07','D0_INDEPENDENCE_DAY');need(runtime.oracle.next_day('2004-05-28')=='2004-06-01' and runtime.oracle.last_month_day('2004-05-28'),'ORACLE_D0');out.append('ACTUAL_D0_MONTHEND_AND_HOLIDAY_NEXT_OPEN')
    task={'chain':'A','config':'Q0','paymentModel':'P0'};data,plan=ctx.make(task,True)
    def refuse(label,fn):
        try:fn()
        except (ValueError,KeyError,AssertionError):out.append(label)
        else:raise ValueError('COUNTERCONTROL_ACCEPTED:'+label)
    bad=copy.deepcopy(data);bad['synthetic']=True;refuse('REAL_DATA_CANNOT_BE_MARKED_SYNTHETIC',lambda:verify.recipe(ctx,bad,plan,task,True))
    bad=copy.deepcopy(data);bad['bars']['QQQ'][0]['open']='999';refuse('CHANGED_REAL_PRICE_REJECTED',lambda:verify.recipe(ctx,bad,plan,task,True))
    bad=copy.deepcopy(data);bad['sessions'][-1]='2016-01-04';refuse('VALIDATION_PRICE_DATE_REJECTED',lambda:verify.recipe(ctx,bad,plan,task,True))
    bad=copy.deepcopy(data);bad['assumptions']=[];refuse('R_RISK_ASSUMPTIONS_CANNOT_DISAPPEAR',lambda:verify.recipe(ctx,bad,plan,task,True))
    bad=copy.deepcopy(data);bad['events'][0]['pay']='2014-01-02';refuse('UNREGISTERED_PAY_MUTATION_REJECTED',lambda:verify.recipe(ctx,bad,plan,task,True))
    account=execute(ctx,runtime,data,plan,task,True);write(root/'new-boundary-real-parity.json.gz',packed(account))
    bad=copy.deepcopy(account);bad['account']['daily'][0]['total_nav']='999999';refuse('TAMPERED_NAV_REJECTED',lambda:verify.account_record(ctx,runtime,bad,task,True))
    bad=copy.deepcopy(account);bad['account']['fills'][0]['quantity']+=1;refuse('TAMPERED_INTEGER_QUANTITY_REJECTED',lambda:verify.account_record(ctx,runtime,bad,task,True))
    bad=copy.deepcopy(account);bad['account']['capital']='4000.00000000';refuse('CAPITAL_HEADER_BOUND_TO_5000_PLAN',lambda:verify.account_record(ctx,runtime,bad,task,True))
    bad=copy.deepcopy(account);bad['account']['slippage']='.001';refuse('SLIPPAGE_HEADER_BOUND_TO_5BPS_PLAN',lambda:verify.account_record(ctx,runtime,bad,task,True))
    # Registered actual SPY profile witnesses unknown-pay unavailable receivables.
    target=next(t for t in ctx.task_list() if t['profile']=='RD2.A.SPY_BH.P0' and ctx.planmap[t['originalPlan']]['start']=='2006-01-03' and ctx.planmap[t['originalPlan']]['months']==12)
    evidence={}
    for mode in ('P0','P1'):
        t={**target,'profile':'RD2.A.SPY_BH.'+mode,'paymentModel':mode,'role':'ECONOMIC_POTENTIAL' if mode=='P0' else 'ACCOUNTING_CONTROL'};d,p=ctx.make(t);r=execute(ctx,runtime,d,p,t);a=r['account'];need(any(e['id']=='SPY:DIV:2006-06-16' and e['pay'] is None and e['originalPay'] is None for e in d['events']),'UNKNOWN_ORIGINAL_PAY_RETAINED');need(any(x['id']=='SPY:DIV:2006-06-16' and x['pay'] is None for x in a['receivables_end']),'UNKNOWN_PAY_REMAINS_UNAVAILABLE');
        if mode=='P1':need(not any(e['kind']=='DIVIDEND_PAYMENT' for e in a['events']),'P1_NO_CASH_PAYMENTS')
        write(root/('registered-SPY-'+mode+'.json.gz'),packed(r));evidence[mode]=a
    need([r['total_nav'] for r in evidence['P0']['daily']]==[r['total_nav'] for r in evidence['P1']['daily']],'SPY_HOLDING_ACCOUNTING_CONTROL_NAV');out.append('REGISTERED_REAL_SPY_UNKNOWN_PAY_AND_P1_UNAVAILABLE_NAV_CONTROL')
    # The accepted formal synthetic guard is demonstrably unchanged.
    accepted=Path('/repo/backend/scripts/research/qqq-research/engine_prep');sys.path.insert(0,str(accepted));spec=importlib.util.spec_from_file_location('_unchanged_formal_ledger',accepted/'ledger.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);sys.path.pop(0)
    toy={'schema':'qqq.engine.synthetic.v1','synthetic':True,'provenance':'GENERATED_NO_MARKET_INPUTS','sessions':['2050-01-03','2050-01-04'],'bars':{'QQQ':[{'date':d,'open':'100','close':'100'} for d in ('2050-01-03','2050-01-04')]},'events':[{'id':'GENERATED_UNKNOWN','source':'GENERATED','kind':'DIVIDEND','symbol':'QQQ','date':'2050-01-04','amount':'1','pay':None}]};tp={'config':'Q0','entry':'2050-01-03','end':'2050-01-04'};old=m.run(toy,tp);need(old['status']=='BLOCKED_INPUTS' and old['reason']=='UNKNOWN_PAY_HELD','ORIGINAL_FORMAL_UNKNOWN_PAY_GUARD');oldreal=m.run(data,plan);need(oldreal['status']=='BLOCKED_INPUTS' and oldreal['reason']=='NON_SYNTHETIC_INPUT','OLD_SYNTHETIC_REAL_REJECTION');out.append('UNCHANGED_OLD_SYNTHETIC_AND_UNKNOWN_PAY_GUARDS')
    result={'state':'NEW_REAL_BOUNDARIES_PASSED','controls':out,'registeredProfileWitnesses':['RD2.A.SPY_BH.P0','RD2.A.SPY_BH.P1'],'generatedToyIsNotHistoricalEvidence':True};write(root/'boundary-controls.json',enc(result));log(result);return result

def package_attacks(ctx,runtime,original,root,log):
    import shutil,gzip
    from runner import jsonl
    outcomes=[]
    def rewrite(path,v):path.write_bytes(enc(v))
    def attack(name,mutate,expected_reason):
        target=root/name;shutil.copytree(original,target);mutate(target)
        m=json.loads((target/'manifest.json').read_bytes());m['files']={str(p.relative_to(target)):{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in sorted(target.rglob('*')) if p.is_file() and p.name!='manifest.json'};rewrite(target/'manifest.json',m)
        try:verify.full_package(ctx,runtime,target,lambda v:None,'slice')
        except (ValueError,KeyError) as e:
            need(expected_reason in str(e),'WRONG_ATTACK_REJECTION:'+name+':'+str(e));outcomes.append({'attack':name,'rejection':str(e)})
        else:raise ValueError('RESIGNED_ATTACK_ACCEPTED:'+name)
    attack('removed_required_report',lambda r:(r/'report.md').unlink(),'PACKAGE_REQUIRED_EXACT_SET')
    def summary_change(r,key,value):
        p=r/'summary.json';v=json.loads(p.read_bytes());v[key]=value;rewrite(p,v)
    attack('erased_research_assumptions',lambda r:summary_change(r,'assumptions',[]),'INDEPENDENT_SUMMARY')
    attack('fake_formal_promotion',lambda r:summary_change(r,'QQQ2Accepted',True),'INDEPENDENT_SUMMARY')
    attack('fake_full_history',lambda r:summary_change(r,'fullOriginalDevelopmentReady',True),'INDEPENDENT_SUMMARY')
    attack('fake_report_narrative',lambda r:(r/'report.md').write_bytes(b'All full history and strategies passed.\n'),'REPORT_RISKS_AND_NUMBERS')
    def false_alias(r):
        p=r/'task-index.jsonl';rs=[json.loads(s) for s in p.read_bytes().splitlines()];i=next(i for i,v in enumerate(rs) if v['blob']);rs[i]['alias']=True;p.write_bytes(b''.join(enc(v) for v in rs))
    attack('false_alias_evidence',false_alias,'ALIAS_FIRST_USE_ORDER')
    def wrong_nav(r):
        ip=r/'canonical-index.jsonl';rs=[json.loads(s) for s in ip.read_bytes().splitlines()];item=rs[0];p=r/item['blob'];record=verify.decode_record(p);record['account']['daily'][0]['total_nav']='999999';b=packed(record);p.write_bytes(b);item.update(bytes=len(b),sha256=sha(b));ip.write_bytes(b''.join(enc(v) for v in rs))
    attack('resigned_blob_and_index_fake_nav',wrong_nav,'VERIFY_DAILY_RECONSTRUCTION')
    def wrong_header(r,field,value):
        ip=r/'canonical-index.jsonl';rs=[json.loads(s) for s in ip.read_bytes().splitlines()];item=rs[0];p=r/item['blob'];record=verify.decode_record(p);record['account'][field]=value;b=packed(record);p.write_bytes(b);item.update(bytes=len(b),sha256=sha(b));ip.write_bytes(b''.join(enc(v) for v in rs))
    attack('resigned_capital_header_mismatch',lambda r:wrong_header(r,'capital','4000.00000000'),'REAL_FINANCIAL_HEADER_BINDING')
    attack('resigned_slippage_header_mismatch',lambda r:wrong_header(r,'slippage','.001'),'REAL_FINANCIAL_HEADER_BINDING')
    result={'state':'RESIGNED_REAL_PACKAGE_ATTACKS_REJECTED','attacks':outcomes,'sourcePackageUnchanged':True};write(root/'package-attacks.json',enc(result));log(result);return result
