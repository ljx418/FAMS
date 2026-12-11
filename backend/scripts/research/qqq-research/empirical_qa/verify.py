"""Independent Fraction/float oracle. Never imports producer statistics or decisions."""
import json,math,hashlib,bisect
from fractions import Fraction as F
from decimal import Decimal
from itertools import combinations
from intake import need,sha,readlines,lines,enc
FIELDS=('open','close')
FACTORS=[F(1,10000),F(1,10),F(1,5),F(1,4),F(1,2),F(1),F(2),F(4),F(5),F(10),F(10000)]

def value(v):
    try:
        z=F(str(v));return z if z>0 else None
    except (ValueError,ZeroDivisionError):return None
def close(a,b,tag):
    if b is None:need(a is None,tag);return
    need(a is not None and abs(float(a)-float(b))<=1e-9+1e-9*abs(float(b)),tag)
def quant(v,p):return sorted(v)[max(0,math.ceil(len(v)*p)-1)] if v else None
def descriptive(a,vs,tag):
    need(a['n']==len(vs),tag+':n');close(a['signedMean'],sum(vs)/len(vs) if vs else None,tag+':mean')
    need(a['emptyReason']==(None if vs else 'NO_VALID_OVERLAP'),tag+':empty')
    for p in (.5,.9,.95,.99,1):close(a['absoluteQuantiles'][str(p)],quant([abs(x) for x in vs],p),tag+':quantile')
    need(a['aboveBps']=={str(t):sum(abs(x)>t for x in vs) for t in (5,25,100,2000)},tag+':threshold')
def correlation(a,x,y,tag):
    if len(x)<2:need(a=={'value':None,'reason':'INSUFFICIENT_PAIRS'},tag);return
    xx=[float(v) for v in x];yy=[float(v) for v in y];mx=sum(xx)/len(xx);my=sum(yy)/len(yy)
    u=sum((v-mx)**2 for v in xx);v=sum((z-my)**2 for z in yy)
    result=sum((i-mx)*(j-my) for i,j in zip(xx,yy))/math.sqrt(u*v) if u and v else None
    close(a['value'],result,tag);need(a['reason']==(None if u and v else 'ZERO_VARIANCE'),tag)

def verify(raws,ledger,files,mode):
    expected_payloads={'scope.json','calendar.jsonl','actions.jsonl','source-groups.json','source-decisions.json','pairwise/differences.jsonl','pairwise/summary.json','pairwise/scale-tests.json','split-tests.json','event-windows.jsonl','field-quality.jsonl','anomalies.jsonl','R/segments.jsonl','accounts/preflight.jsonl','accounts/denominators.json','source-coverage.json','action-quality.jsonl','R/receipt.json','report.md'}|{'sources/'+s+'.'+p+'.oc.jsonl' for s in ('QQQ','SPY') for p in ('LEAN','SINA','MARILUX')}|{'chains/'+c+'.'+s+'.jsonl' for c in ('A','B') for s in ('QQQ','SPY')}
    manifest=json.loads(files['manifest.json']);need(set(manifest)=={'schema','files'} and manifest['schema']=='qqq.empirical.qa.v1' and set(manifest['files'])==expected_payloads and set(files)==expected_payloads|{'manifest.json'},'PACKAGE_SET')
    for n,v in manifest['files'].items():need(v=={'bytes':len(files[n]),'sha256':sha(files[n])},'PACKAGE_HASH:'+n)
    def js(n):return json.loads(files[n])
    def jl(n):return readlines(files[n])
    scope={'mode':mode,'first':'2014-01-02' if mode=='minimal' else '1999-01-01','last':'2014-02-28' if mode=='minimal' else '2015-12-31','originalFullWindowEvaluated':mode=='full'}
    need(js('scope.json')==scope,'SCOPE')
    for n,v in ledger['inputs'].items():need(sha(raws[n])==v['sha256'] and len(raws[n])==v['bytes'],'INPUT_HASH')
    sources={};sourcekeys=[s+'.'+p for s in ('QQQ','SPY') for p in ('LEAN','SINA','MARILUX')]
    for k in sourcekeys:
        original=readlines(raws['accepted/sources/'+k+'.oc.jsonl'])
        expected=[r for r in original if scope['first']<=r['date']<=scope['last']]
        need(jl('sources/'+k+'.oc.jsonl')==expected,'SOURCE_EXACT:'+k);sources[k]=expected
    ix={k:{r['date']:r for r in rs} for k,rs in sources.items()}
    calendar=[r for r in readlines(raws['accepted/calendar/development.jsonl']) if scope['first']<=r['date']<=scope['last']]
    need(jl('calendar.jsonl')==calendar,'CALENDAR_EXACT');ds=[r['date'] for r in calendar];prev={d:ds[i-1] if i else None for i,d in enumerate(ds)}
    actions=[a for a in readlines(raws['accepted/actions/catalog.jsonl']) if mode=='full' or isinstance(a['source_record'].get('exDate'),str) and scope['first']<=a['source_record']['exDate']<=scope['last']]
    need(jl('actions.jsonl')==actions,'ACTIONS_EXACT')
    gr=js('source-groups.json');leaders={k:k for k in sources};fps={};parents={}
    def root(k):
        while leaders[k]!=k:k=leaders[k]
        return k
    for k,rs in sources.items():
        normalized=[{'symbol':r['symbol'],'date':r['date'],'open':str(Decimal(r['open']).normalize()) if value(r['open']) else r['open'],'close':str(Decimal(r['close']).normalize()) if value(r['close']) else r['close']} for r in rs]
        fps[k]=sha(lines(normalized));parents[k]=sorted({h for r in rs for h in [r['input_sha256'],r.get('upstream_parent',{}).get('sha256')] if isinstance(h,str) and len(h)==64})
    for a,b in combinations(sorted(sources),2):
        if a.split('.')[0]==b.split('.')[0] and sources[a] and sources[b] and (fps[a]==fps[b] or set(parents[a])&set(parents[b])):leaders[root(b)]=root(a)
    group={k:root(k) for k in sources};counts={s:len({group[k] for k in sources if k.startswith(s+'.') and sources[k]}) for s in ('QQQ','SPY')}
    need(gr=={'groupBySource':group,'contentFingerprints':fps,'parentHashes':parents,'acquisitionGroupCountByAsset':counts,'provenIndependentUpstreamGroups':0,'ultimateLineage':'UNKNOWN_OR_CORRELATED'},'CLONE_GROUPS')
    diffs=jl('pairwise/differences.jsonl');summaries=js('pairwise/summary.json');scales=js('pairwise/scale-tests.json');cursor=0;expectedpairs=[]
    for symbol in ('QQQ','SPY'):
        keys=sorted(k for k in sources if k.startswith(symbol+'.'))
        for a,b in combinations(keys,2):
            pk=a+'|'+b;expectedpairs.append(pk);shared=sorted(ix[a].keys()&ix[b].keys());sm=summaries[pk]
            need(sm['sharedSessions']==len(shared) and sm['onlyA']==sorted(ix[a].keys()-ix[b].keys()) and sm['onlyB']==sorted(ix[b].keys()-ix[a].keys()),'PAIR_DENOMINATOR')
            ratios={f:[] for f in FIELDS}
            for f in FIELDS:
                rb=[];lb=[];ad=[];dr=[];xa=[];xb=[];lx=[];ly=[]
                for d in shared:
                    r=diffs[cursor];cursor+=1
                    need({k:r[k] for k in ('symbol','sourceA','sourceB','date','field','valueA','valueB')}==dict(symbol=symbol,sourceA=a,sourceB=b,date=d,field=f,valueA=ix[a][d][f],valueB=ix[b][d][f]),'DIFF_IDENTITY')
                    x,y=value(ix[a][d][f]),value(ix[b][d][f]);daily=None
                    if x and y:
                        ratio=x/y;v=10000*(ratio-1);log=10000*math.log(float(ratio));rb.append(v);lb.append(log);ad.append(abs(x-y));ratios[f].append(ratio);lx.append(x);ly.append(y)
                        need(F(r['absoluteDifference'])==abs(x-y),'EXACT_ABSOLUTE_DIFF');close(r['relativeBps'],v,'RELATIVE');close(r['logBps'],log,'LOG')
                        p=prev[d]
                        if p in ix[a] and p in ix[b]:
                            px,py=value(ix[a][p][f]),value(ix[b][p][f])
                            if px and py:
                                va=x/px-1;vb=y/py-1;daily=10000*(va-vb);dr.append(daily);xa.append(va);xb.append(vb)
                    else:need(r['relativeBps'] is None and r['absoluteDifference'] is None and r['logBps'] is None,'INVALID_DIFF')
                    close(r['dailyChangeDifferenceBps'],daily,'ADJACENT_DAILY')
                st=sm['fields'][f];descriptive(st['relativeBps'],rb,'REL_SUM');descriptive(st['logBps'],lb,'LOG_SUM');descriptive(st['dailyChangeDifferenceBps'],dr,'DAILY_SUM')
                for p in (.5,.9,.95,.99,1):close(st['absoluteDifferenceQuantiles'][str(p)],quant(ad,p),'ABS_QUANT')
                close(st['medianRatio'],quant(ratios[f],.5),'MEDIAN_RATIO');need(st['within20Percent']==sum(F(4,5)<=v<=F(6,5) for v in ratios[f]),'RATIO_COVERAGE');correlation(st['dailyChangeCorrelation'],xa,xb,'DAILY_CORR');correlation(st['levelCorrelation'],lx,ly,'LEVEL_CORR')
            sc=scales[pk];need(len(sc['factors'])==len(FACTORS),'FACTOR_SET');win=[]
            for row,factor in zip(sc['factors'],FACTORS):
                need(F(row['factor'])==factor,'FACTOR_IDENTITY');cc={f:sum(abs(v/factor-1)*10000<=25 for v in ratios[f]) for f in FIELDS};need(row['counts']==cc,'FACTOR_COUNT')
                for f in FIELDS:close(row['support'][f],F(cc[f],len(ratios[f])) if ratios[f] else None,'FACTOR_SUPPORT')
                if factor!=1 and all(len(ratios[f])>=40 and F(cc[f],len(ratios[f]))>=F(19,20) and abs(quant(ratios[f],.5)-1)>F(1,5) for f in FIELDS):win.append(factor)
            need(sc['status']==('SCALE_CONFLICT' if len(win)==1 else 'NO_UNIQUE_NONUNIT_SCALE'),'SCALE_DECISION');need((F(sc['winner']) if sc['winner'] else None)==(win[0] if len(win)==1 else None),'SCALE_WINNER')
    need(cursor==len(diffs) and set(summaries)==set(expectedpairs)==set(scales),'PAIR_EXACT_SET')
    splits=js('split-tests.json');need(len(splits)==6 and {(r['source'],r['date']) for r in splits}=={('QQQ.'+p,d) for p in ('LEAN','SINA','MARILUX') for d in ('2000-03-20','2000-03-17')},'SPLIT_SET')
    for r in splits:
        k,d=r['source'],r['date'];p=prev.get(d);x=value(ix[k].get(d,{}).get('close'));y=value(ix[k].get(p,{}).get('close'));status='NOT_OBSERVED';raw=adj=None
        if x and y:
            raw=abs(math.log(float(2*x/y)));adj=abs(math.log(float(x/y)));status='RAW_SPLIT_PATTERN' if raw<=.25 and adj-raw>=.25 else ('ALREADY_ADJUSTED_PATTERN' if adj<=.25 and raw-adj>=.25 else 'UNRESOLVED')
        need(r['status']==status and r['previousSession']==p and r['officialDate']==(d=='2000-03-20'),'SPLIT_DECISION');close(r['rawError'],raw,'SPLIT_RAW');close(r['adjustedError'],adj,'SPLIT_ADJUSTED')
    decisions=js('source-decisions.json');need(set(decisions)==set(sources),'SOURCE_DECISION_SET')
    for k,rs in sources.items():
        dec=decisions[k];symbol,provider=k.split('.');refs=[symbol+'.'+p for p in ('MARILUX','LEAN','SINA') if symbol+'.'+p!=k and group[symbol+'.'+p]!=group[k] and sources[symbol+'.'+p]];ref=refs[0] if refs else None
        need(set(dec)=={'source','rows','reference','referenceCloneExcluded','priceLevelStatus','basisStatus','technicalBasisSupported','scaleConflict','officialSplitPattern','economicPurpose','economicPurposeSupported','currency','vendorSession','ratioChecks'} and dec['source']==k and dec['currency']=='USD_CONDITIONAL_EXISTING_DECLARATIONS' and dec['vendorSession']=='DAILY_VENDOR_BAR_RTH_UNPROVEN','SOURCE_QUALIFICATION_METADATA')
        need(dec['reference']==ref and dec['referenceCloneExcluded'],'REFERENCE_NO_SELF_CLONE')
        rr={f:[value(ix[k][d][f])/value(ix[ref][d][f]) for d in sorted(ix[k].keys()&ix[ref].keys()) if value(ix[k][d][f]) and value(ix[ref][d][f])] if ref else [] for f in FIELDS}
        conflict=bool(ref and scales['|'.join(sorted((k,ref)))]['status']=='SCALE_CONFLICT');compat=bool(ref) and not conflict and all(len(v)>=40 and abs(quant(v,.5)-1)<=F(1,50) and sum(F(4,5)<=x<=F(6,5) for x in v)*100>=99*len(v) for v in rr.values())
        st=next((r['status'] for r in splits if r['source']==k and r['officialDate']),'NOT_OBSERVED');basis='INSUFFICIENT_PRICE_BASIS_EVIDENCE'
        if compat:
            if provider=='MARILUX':basis='DECLARED_AS_TRADED_SUPPORTED'
            elif provider=='LEAN' and st not in ('ALREADY_ADJUSTED_PATTERN','UNRESOLVED'):basis='RAW_EXPECTED_EMPIRICALLY_SUPPORTED'
            elif provider=='SINA':basis='BASIS_NOT_DECLARED'
        if conflict:basis='SCALE_CONFLICT'
        need(dec['rows']==len(rs) and dec['basisStatus']==basis and dec['scaleConflict']==conflict and dec['priceLevelStatus']==('PRICE_LEVEL_COMPATIBLE' if compat else 'INSUFFICIENT_OR_CONFLICTING_EVIDENCE') and dec['officialSplitPattern']==st,'SOURCE_BASIS')
        need(dec['technicalBasisSupported']==(basis in ('DECLARED_AS_TRADED_SUPPORTED','RAW_EXPECTED_EMPIRICALLY_SUPPORTED')) and dec['economicPurposeSupported']==(provider=='MARILUX') and dec['economicPurpose']==('INTERNAL_RESEARCH_DECLARED' if provider=='MARILUX' else 'QA_ONLY_FULL_ECONOMIC_PURPOSE_UNVERIFIED'),'SOURCE_USE')
        for f,v in rr.items():need(dec['ratioChecks'][f]['n']==len(v) and dec['ratioChecks'][f]['within20Percent']==sum(F(4,5)<=z<=F(6,5) for z in v),'SOURCE_RATIO_N');close(dec['ratioChecks'][f]['median'],quant(v,.5),'SOURCE_RATIO_MEDIAN')
    fieldrows=jl('field-quality.jsonl');need(len(fieldrows)==sum(len(v) for v in sources.values())*2,'FIELD_SET');fq={};expected_anomalies=[]
    for q in fieldrows:
        k,d,f=q['source'],q['date'],q['field'];need((k,d,f) not in fq and k in ix and d in ix[k] and f in FIELDS,'FIELD_IDENTITY');r=ix[k][d];need(q['originalValue']==q['derivedValue']==r[f] and q['locator']==r['locator'] and q['sourceSHA256']==r['input_sha256'] and q['numericRevision']=='NONE' and q['unconsumedQualityFlags']==r['quality_flags'],'FIELD_ORIGINAL')
        x=value(r[f]);reasons=[];flags=set();corro=[]
        if x is None:reasons.append('INVALID_'+f.upper())
        if decisions[k]['scaleConflict']:reasons.append('SCALE_CONFLICT')
        if not decisions[k]['technicalBasisSupported']:reasons.append('BASIS_NOT_SUPPORTED')
        others=[v for v in sources if v.startswith(k.split('.')[0]+'.') and v!=k and group[v]!=group[k]]
        if x:
            for a,b in combinations(others,2):
                av,bv=value(ix[a].get(d,{}).get(f)),value(ix[b].get(d,{}).get(f))
                if group[a]!=group[b] and av and bv and abs(av/bv-1)*10000<=25 and abs(x/av-1)*10000>2000 and abs(x/bv-1)*10000>2000:corro=[a,b];break
            if corro:reasons.append('CORROBORATED_GROSS_OUTLIER')
            for a in others:
                y=value(ix[a].get(d,{}).get(f))
                if y:
                    v=abs(x/y-1)*10000;flags.update('PAIR_DIFF_ABOVE_'+str(t)+'BPS' for t in (5,25,100,2000) if v>t)
                    if v>2000 and not corro:flags.add('UNRESOLVED_PAIR_CONFLICT')
        use=reasons+([] if decisions[k]['economicPurposeSupported'] else ['PURPOSE_QA_ONLY'])
        need(q['technicalReasons']==sorted(set(reasons)) and q['researchReasons']==sorted(set(use)) and q['technicalEligible']==(not reasons) and q['researchEligible']==(not use) and q['materialityFlags']==sorted(flags) and q['corroborators']==corro,'FIELD_DECISION')
        fq[k,d,f]=q
        if reasons or flags or r['quality_flags']:expected_anomalies.append(q)
    need(jl('anomalies.jsonl')==expected_anomalies,'ANOMALY_EXACT_SET')
    chains={};expectedsegments=[]
    for chain in ('A','B'):
        for symbol in ('QQQ','SPY'):
            key=chain+'.'+symbol;rs=jl('chains/'+key+'.jsonl');expected_dates=[d for d in ds if symbol=='SPY' or d>='1999-03-10'];need([r['date'] for r in rs]==expected_dates,'CHAIN_DATES');current=None
            for r in rs:
                d=r['date'];p='LEAN' if chain=='B' or d<'2003-09-10' else 'MARILUX'
                if chain=='B' and symbol=='QQQ' and '2004-12-01'<=d<='2011-03-22' and d not in ix['QQQ.LEAN']:p='MARILUX'
                source=symbol+'.'+p;original=ix[source].get(d)
                need(r['chain']==chain and r['symbol']==symbol and r['source']==source and r['numericRevision']=='NONE' and r['sourceSHA256']==(original['input_sha256'] if original else None) and r['locator']==(original['locator'] if original else None),'CHAIN_LINEAGE')
                for f in FIELDS:
                    q=fq.get((source,d,f));expected={'value':original[f] if original else None,'technicalEligible':bool(q and q['technicalEligible']),'researchEligible':bool(q and q['researchEligible']),'reasons':q['researchReasons'] if q else ['MISSING_CONSUMED_FIELD'],'technicalReasons':q['technicalReasons'] if q else ['MISSING_CONSUMED_FIELD']};need(r['fields'][f]==expected,'CHAIN_FIELD')
                status='APPROVED_ASSUMPTION' if all(v['researchEligible'] for v in r['fields'].values()) else 'BLOCKED';need(r['researchStatus']==status,'CHAIN_STATUS')
                sig=(source,status,tuple((f,tuple(r['fields'][f]['reasons'])) for f in FIELDS))
                if current is None or sig!=current[0]:
                    seg={'chain':chain,'symbol':symbol,'source':source,'first':d,'last':d,'sessions':1,'RStatus':status,'fieldDecisions':{f:{'status':'APPROVED_ASSUMPTION' if r['fields'][f]['researchEligible'] else 'BLOCKED','reasons':r['fields'][f]['reasons']} for f in FIELDS}};expectedsegments.append(seg);current=(sig,seg)
                else:current[1]['last']=d;current[1]['sessions']+=1
            chains[key]=rs
    need(jl('R/segments.jsonl')==expectedsegments,'R_SEGMENTS')
    originals=readlines(raws['accepted/accounts/preflight.jsonl']) if mode=='full' else [];accounts=jl('accounts/preflight.jsonl');need(len(accounts)==len(originals),'ACCOUNT_DENOMINATOR');ci={k:{r['date']:r for r in rs} for k,rs in chains.items()};den={}
    for a,o in zip(accounts,originals):
        for k in o:
            if k not in ('state','reasons','warmup'):need(a[k]==o[k],'ACCOUNT_ORIGINAL:'+k)
        reasons=[];bad={'open':0,'close':0};warm=o['warmup'];aff=[]
        if o['state']=='CENSORED':status='CENSORED'
        elif o['config']=='CASH':status='COMPLETE_DATA_DEPENDENCIES_ONLY'
        else:
            k=o['chain']+'.'+o['symbol'];rows=chains[k];dates=[r['date'] for r in rows];i=bisect.bisect_left(dates,o['start']);j=bisect.bisect_right(dates,o['end'])
            for f in FIELDS:
                bad[f]=sum(not r['fields'][f]['researchEligible'] for r in rows[i:j])
                if bad[f]:reasons.append('BLOCKED_'+f.upper()+'_INPUT_OR_PURPOSE')
            aff=[v['id'] for v in actions if v['source_record']['symbol']==o['symbol'] and v['known_input_blocks'] and (not isinstance(v['source_record'].get('exDate'),str) or o['start']<=v['source_record']['exDate']<=o['end'])]
            if aff:reasons.append('BLOCKED_KNOWN_EVENT_INPUT')
            if o['config'] in ('Q1','Q2','Q3'):
                m=bisect.bisect_right(dates,warm['lastCompletedMonthEnd']) if warm['lastCompletedMonthEnd'] else 0;n=sum(not r['fields']['close']['researchEligible'] for r in rows[max(0,m-200):m]);warm={**warm,'unusablePriorCloseSessions':n}
                if m<200 or n:reasons.append('BLOCKED_WARMUP')
            if o['config'] in ('S0','S1','S2'):
                n=sum(not r['fields']['close']['researchEligible'] for r in rows[:i]);ok=n==0 and bool(dates) and dates[0]=='1999-03-10';warm={**warm,'invalidOrMissingPriorSessions':n,'rawSplitHistoryQualified':ok}
                if not ok:reasons.append('BLOCKED_WARMUP')
            status='BLOCKED' if reasons else 'COMPLETE_DATA_DEPENDENCIES_ONLY'
        need(a['state']==a['dataDependencyStatus']==status and a['reasons']==sorted(set(reasons)) and a['warmup']==warm and a['badHoldingFields']==bad and a['affectedKnownEvents']==aff and a['oldG2State']==o['state'],'ACCOUNT_DECISION')
        need(not a['economicResultComputed'] and a['engineActivation']=='DORMANT' and not a['eventCompletenessProven'] and a['eventModel']=='LISTED_CATALOG_CONDITIONAL' and a['unknownPayModel']=='KEEP_UNAVAILABLE_RECEIVABLE','ACCOUNT_BOUNDARY')
        k=a['chain']+'.'+a['config']+'.'+str(a['months']);v=den.setdefault(k,{'scheduled':0,'CENSORED':0,'BLOCKED':0,'COMPLETE_DATA_DEPENDENCIES_ONLY':0,'noTrade':'NOT_EVALUATED_DATA_ONLY'});v['scheduled']+=1;v[status]+=1
    need(js('accounts/denominators.json')==den,'ACCOUNT_GROUP_DENOMINATORS')
    windows=jl('event-windows.jsonl');expectedids=[a['id'] for a in actions if a['source_record']['exDate'] in ds];need([r['id'] for r in windows]==expectedids,'EVENT_WINDOW_SET')
    for w in windows:
        a=next(a for a in actions if a['id']==w['id']);ar=a['source_record'];d=ar['exDate'];i=ds.index(d);p=ds[i-1] if i else None;wd=ds[max(0,i-1):i+2];sr={k:[ix[k][t] for t in wd if t in ix[k]] for k in sources if k.startswith(ar['symbol']+'.')}
        need(w['windowDates']==wd and w['sourceRows']==sr and w['source_record']==ar and w['exDate']==d and not w['eventCompletenessProven'],'EVENT_WINDOW_ORIGINAL');expectedchecks=[]
        for ka,kb in combinations(sorted(sr),2):
            for f in FIELDS:
                vv=[value(ix[k].get(t,{}).get(f)) for k,t in ((ka,d),(ka,p),(kb,d),(kb,p))]
                if not all(vv):continue
                x,px,y,py=vv;jump=10000*((x/y)/(px/py)-1);amount=value(ar.get('amount'));dy=10000*amount/px if amount else None;ok=dy is not None and abs(jump)>2 and min(abs(jump-dy),abs(jump+dy))<=max(F(1),abs(dy)/4)
                expectedchecks.append((ka,kb,f,jump,dy,10000*(x/px-1),10000*(y/py-1),'CONSISTENT_WITH_LISTED_DIVIDEND_BASIS_DIFFERENCE' if ok else 'NO_LISTED_DIVIDEND_BASIS_EXPLANATION_ESTABLISHED'))
        need(len(w['pairChecks'])==len(expectedchecks),'EVENT_PAIR_N')
        for got,exp in zip(w['pairChecks'],expectedchecks):
            ka,kb,f,jump,dy,va,vb,status=exp;need(got['sourceA']==ka and got['sourceB']==kb and got['field']==f and got['status']==status,'EVENT_PAIR_ID')
            for field,v in [('ratioJumpBps',jump),('listedYieldBpsA',dy),('changeBpsA',va),('changeBpsB',vb)]:close(got[field],v,'EVENT_PAIR_NUMERIC')
    expected_coverage={}
    for k,rs in sources.items():
        expected=[d for d in ds if k.startswith('SPY.') or d>='1999-03-10'];present={r['date'] for r in rs}
        expected_coverage[k]={'rows':len(rs),'first':rs[0]['date'] if rs else None,'last':rs[-1]['date'] if rs else None,'expectedSessions':len(expected),'missingSessions':sorted(set(expected)-present),'extraSessions':sorted(present-set(expected)),'invalidConsumedFields':[{'date':r['date'],'field':f,'value':r[f]} for r in rs for f in FIELDS if value(r[f]) is None],'unconsumedFlagRows':[{'date':r['date'],'flags':r['quality_flags'],'locator':r['locator']} for r in rs if r['quality_flags']]}
    need(js('source-coverage.json')==expected_coverage,'SOURCE_COVERAGE')
    expected_actions=[]
    for a in actions:
        ar=a['source_record'];expected_actions.append({'id':a['id'],'inputSHA256':a['input_sha256'],'jsonRowsIndex':a['json_rows_index'],'source_record':ar,'RFields':{'exDate':'VERIFIED_BY_CHECK' if ar.get('exDate') and ar['exDate'] in ds else 'BLOCKED','amount':'APPROVED_ASSUMPTION' if value(ar.get('amount')) else 'BLOCKED','recordDate':'PRESENT_CANDIDATE' if ar.get('recordDate') else 'UNKNOWN','paymentDate':'PRESENT_CANDIDATE_NOT_ACTUAL_CLOCK_PROOF' if ar.get('paymentDate') else 'UNKNOWN_KEEP_UNAVAILABLE_RECEIVABLE'},'knownBlocks':a['known_input_blocks'],'eventCompletenessProven':False,'unlistedEffect':'UNQUANTIFIED','numericRevision':'NONE'})
    need(jl('action-quality.jsonl')==expected_actions,'ACTION_R_FIELDS')
    receipt=js('R/receipt.json');scopes={k:{'sessions':len(rs),'usableSessions':sum(r['researchStatus']!='BLOCKED' for r in rs),'blockedSessions':sum(r['researchStatus']=='BLOCKED' for r in rs),'fullWindowReady':mode=='full' and all(r['researchStatus']!='BLOCKED' for r in rs)} for k,rs in chains.items()};available=any(v['usableSessions'] for v in scopes.values())
    need(receipt['scope']==scope and receipt['researchR']['chainScopes']==scopes and receipt['researchR']['scopedInputAvailable']==available and receipt['researchR']['fullOriginalDevelopmentReady']==(mode=='full' and all(v['fullWindowReady'] for v in scopes.values())) and receipt['researchR']['decision']==('APPROVED_ASSUMPTION_WITH_SCOPED_BLOCKS' if available else 'BLOCKED_ALL_PRICE_SCOPES'),'R_RECEIPT')
    need(receipt['accountRows']==len(accounts) and receipt['accountCounts']=={st:sum(a['state']==st for a in accounts) for st in ('CENSORED','BLOCKED','COMPLETE_DATA_DEPENDENCIES_ONLY')} and receipt['sourceRows']=={k:len(v) for k,v in sources.items()} and receipt['knownActions']==len(actions) and receipt['unknownPay']==[a['id'] for a in actions if a['source_record']['paymentDate'] is None],'RECEIPT_COUNTS')
    need(not receipt['formalF']['accepted'] and not receipt['QQQ1Accepted'] and not receipt['QQQ2Activated'] and not receipt['strategyResultsComputed'] and receipt['engineActivation']=='DORMANT' and receipt['economicBudgetConsumed']==0 and receipt['provenIndependentUpstreamGroups']==0,'FORMAL_BOUNDARIES')
    need(receipt['contractSHA256']==ledger['contract']['sha256'] and receipt['inputIdentities']=={n:{'bytes':v['bytes'],'sha256':v['sha256']} for n,v in ledger['inputs'].items()},'RECEIPT_INPUTS')
    expected_receipt={'stage':'QQQ-R-EMPIRICAL-QA','scope':scope,'dataQualityTechnicalAcceptance':'CANDIDATE_REQUIRES_REVIEW','researchR':{'scopedInputAvailable':available,'fullOriginalDevelopmentReady':mode=='full' and all(v['fullWindowReady'] for v in scopes.values()),'chainScopes':scopes,'decision':'APPROVED_ASSUMPTION_WITH_SCOPED_BLOCKS' if available else 'BLOCKED_ALL_PRICE_SCOPES','assumptions':['USD_EXISTING_DECLARATIONS','DAILY_VENDOR_BAR_NOT_VERIFIED_RTH','LISTED_CATALOG_NOT_PROVEN_COMPLETE','UNKNOWN_PAY_UNAVAILABLE_RECEIVABLE','UPSTREAM_CORRELATION_UNKNOWN','NUMERIC_ERRORS_NOT_EXCLUDED_BY_AGREEMENT']},'formalF':{'accepted':False,'originalNineChecksLimitedPassed':2,'originalNineChecksNotPassed':7,'sourceReceipt':'434_G3_FINAL_R_F_DATA_INSUFFICIENCY_RECEIPT.json','gaps':['raw_full_OHLCV_causal_pipeline','independent_nominal_anchors','complete_actions_actual_payments','full_source_rights_lineage','venue_earlyclose_clock','separate_validation_prices_not_opened'],'originalReceiptsUnchanged':True},'QQQ1Accepted':False,'QQQ2Activated':False,'strategyResultsComputed':False,'engineActivation':'DORMANT','accountRows':len(accounts),'accountCounts':{st:sum(a['state']==st for a in accounts) for st in ('CENSORED','BLOCKED','COMPLETE_DATA_DEPENDENCIES_ONLY')},'sourceRows':{k:len(v) for k,v in sources.items()},'knownActions':len(actions),'unknownPay':[a['id'] for a in actions if a['source_record']['paymentDate'] is None],'eventCompletenessProven':False,'unmodelledEventEffect':'UNQUANTIFIED','provenIndependentUpstreamGroups':0,'economicBudgetConsumed':0,'inputIdentities':{n:{'bytes':v['bytes'],'sha256':v['sha256']} for n,v in ledger['inputs'].items()},'contractSHA256':ledger['contract']['sha256']}
    need(receipt==expected_receipt,'RECEIPT_QUALIFICATION_SEMANTICS')
    report=('# Empirical research input QA\n\n'+json.dumps({k:expected_receipt[k] for k in ('scope','researchR','accountCounts','sourceRows','unknownPay')},ensure_ascii=False,indent=2,sort_keys=True)+'\n\nNo strategy returns computed. Price values unchanged; field-level masks and lineage retained. R is conditional/scoped; formal F and QQQ-1/2 are not accepted. Source independence and unlisted-event effects remain unproved.\n').encode()
    need(files['report.md']==report,'REPORT_SEMANTICS')
    return {'state':'INDEPENDENT_QA_VERIFIED','scope':scope,'sourceRows':sum(len(v) for v in sources.values()),'pairedFieldRows':len(diffs),'fieldMasks':len(fieldrows),'accountRows':len(accounts),'exactPriceAndAbsoluteDifferenceErrors':0,'floatTolerance':'1e-9 + 1e-9*abs(expected)','producerStatisticsOrDecisionsImported':False,'manifestSHA256':sha(files['manifest.json'])}
