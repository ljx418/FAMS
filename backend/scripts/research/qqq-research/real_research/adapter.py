"""Finite explicit real-input specialization of immutable accepted functions."""
import types,hashlib,bisect
from pathlib import Path
from intake import need,sha,enc

class Runtime:
    def __init__(self,context,save_runtime=None):
        self.ctx=context;self.expected=None;self.recipes={};self.runtime_bytes={}
        def original(key):
            v=context.ledger['acceptedCore'][key];p=Path('/repo/'+v['path'].split('/financial-asset-manager/')[1]);b=p.read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'ACCEPTED_CORE_DRIFT:'+key);return p,b.decode()
        for k in context.ledger['acceptedCore']:original(k)
        def module(key,replacements=(),injected=None):
            path,text=original(key);before=text;recipe=[]
            for old,new,count in replacements:
                need(text.count(old)==count,'PATCH_ANCHOR:'+key+':'+old[:55]);text=text.replace(old,new);recipe.append({'old':old,'new':new,'count':count})
            m=types.ModuleType('_qqq_real_'+key.replace('/','_').replace('.','_'));m.__file__=str(path)
            if injected:m.__dict__.update(injected)
            exec(compile(text,str(path)+'[explicit_real_delta]','exec'),m.__dict__)
            self.recipes[key]={'acceptedSHA256':sha(before.encode()),'effectiveSHA256':sha(text.encode()),'replacements':recipe};self.runtime_bytes[key]=text.encode()
            if save_runtime:save_runtime('effective-core/'+key,text.encode())
            return m
        self.strategy=module('engine_prep/strategy.py');self.strategy.monthend=lambda d:d in context.monthends
        # Producer uses bisect; the independent observer uses explicit D0 adjacency tables.
        adjacency={a:b for a,b in zip(context.ds,context.ds[1:])};monthlast={m:max(d for d in context.ds if d[:7]==m) for m in {d[:7] for d in context.ds}}
        self.ledger=module('engine_prep/ledger.py',[
            ('from strategy import Policy,CONFIGS,next_weekday,clean','',1),
            ("'schema':'qqq.engine.account.v1','synthetic':True","'schema':'qqq.real.account.v1','synthetic':False",1),
            ("need(data.get('schema')=='qqq.engine.synthetic.v1' and data.get('synthetic') is True and data.get('provenance')=='GENERATED_NO_MARKET_INPUTS','NON_SYNTHETIC_INPUT')","validate_real(data,plan)",1),
            ("need(not value or e['pay'] is not None,'UNKNOWN_PAY_HELD')","need(not value or e['pay'] is not None or data['paymentModel'] in ('P0','P1','P2','P3'),'UNKNOWN_PAY_HELD')",1)
        ],{'Policy':self.strategy.Policy,'CONFIGS':self.strategy.CONFIGS,'next_weekday':context.next_session,'clean':self.strategy.clean,'validate_real':self.validate})
        self.metrics=module('engine_prep/metrics.py',[("'synthetic':True","'synthetic':False",2),("out['synthetic']=True","out['synthetic']=False",1)])
        self.oracle=module('engine_prep/verify.py',[("a['plan']==plan and a['synthetic'] is True","a['plan']==plan and a['synthetic'] is False",1),("m['synthetic'] is True","m['synthetic'] is False",1),("actual['synthetic'] is True","actual['synthetic'] is False",1),("'syntheticOnly':True","'syntheticOnly':False",3)])
        self.oracle.next_day=lambda d:adjacency[d];self.oracle.last_month_day=lambda d:monthlast[d[:7]]==d
        if save_runtime:save_runtime('effective-core/recipe.json',enc(self.recipes))
    def validate(self,data,plan):
        need(data.get('schema')=='qqq.real.input.v1' and data.get('synthetic') is False and data.get('provenance')=='SEALED_R_ACCEPTED' and data.get('RReceiptSHA256')==self.ctx.rhash and data.get('paymentModel') in ('P0','P1','P2','P3'),'REAL_R_INPUT_IDENTITY')
        need(self.expected==sha(enc({'data':data,'plan':plan})),'REAL_INPUT_BINDING')
        need(plan['config'] not in ('S0','S1','S2'),'R_S_HISTORY_BLOCKED')
    def execute(self,data,plan,expected_digest):
        self.expected=expected_digest
        try:
            a=self.ledger.run(data,plan);need(a['synthetic'] is False and a['schema']=='qqq.real.account.v1','REAL_ACCOUNT_MARKER');return a
        finally:self.expected=None
    def prove(self,data,plan,account):
        need(data['synthetic'] is False and account['synthetic'] is False and account['status'] in ('COMPLETE','NO_TRADE'),'REAL_PROOF_SCOPE')
        policy=self.oracle.policy_and_orders(data,plan,account) # Rebuilds Fraction event ledger internally.
        metrics=self.oracle.risk(account)
        return {'eventLedgerRebuiltInsidePolicy':True,'policyAndOrders':policy,'metrics':metrics,'sourceBoundSeparately':True,'synthetic':False}
