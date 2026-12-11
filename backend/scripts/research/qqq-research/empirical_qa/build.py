"""Research input masks and scoped receipts. No economic execution."""
import bisect
from decimal import Decimal as D
from itertools import combinations
from intake import enc,lines,sha,positive
import stats

def source_decisions(sources,grouping,scales,splits):
    out={}
    for key,rs in sources.items():
        symbol,provider=key.split('.');ix={r['date']:r for r in rs}
        refs=[symbol+'.'+p for p in ('MARILUX','LEAN','SINA') if symbol+'.'+p in sources and symbol+'.'+p!=key and grouping['groupBySource'][symbol+'.'+p]!=grouping['groupBySource'][key]]
        ref=next((k for k in refs if sources[k]),None);ratios={f:[] for f in stats.FIELDS}
        if ref:
            ri={r['date']:r for r in sources[ref]}
            for d in sorted(ix.keys()&ri.keys()):
                for f in stats.FIELDS:
                    a,b=positive(ix[d][f]),positive(ri[d][f])
                    if a and b:ratios[f].append(a/b)
        conflict=False
        if ref:conflict=scales['|'.join(sorted((key,ref)))]['status']=='SCALE_CONFLICT'
        compatible=bool(ref) and not conflict and all(len(v)>=40 and abs(D(stats.quant(v,.5))-1)<=D('.02') and sum(D('.8')<=x<=D('1.2') for x in v)*100>=99*len(v) for v in ratios.values())
        st=next((r['status'] for r in splits if r['source']==key and r['officialDate']), 'NOT_OBSERVED')
        basis='INSUFFICIENT_PRICE_BASIS_EVIDENCE'
        if compatible:
            if provider=='MARILUX':basis='DECLARED_AS_TRADED_SUPPORTED'
            elif provider=='LEAN' and st not in ('ALREADY_ADJUSTED_PATTERN','UNRESOLVED'):basis='RAW_EXPECTED_EMPIRICALLY_SUPPORTED'
            elif provider=='SINA':basis='BASIS_NOT_DECLARED'
        if conflict:basis='SCALE_CONFLICT'
        supported=basis in ('DECLARED_AS_TRADED_SUPPORTED','RAW_EXPECTED_EMPIRICALLY_SUPPORTED')
        out[key]={'source':key,'rows':len(rs),'reference':ref,'referenceCloneExcluded':True,'priceLevelStatus':'PRICE_LEVEL_COMPATIBLE' if compatible else 'INSUFFICIENT_OR_CONFLICTING_EVIDENCE','basisStatus':basis,'technicalBasisSupported':supported,'scaleConflict':conflict,'officialSplitPattern':st,'economicPurpose':'INTERNAL_RESEARCH_DECLARED' if provider=='MARILUX' else 'QA_ONLY_FULL_ECONOMIC_PURPOSE_UNVERIFIED','economicPurposeSupported':provider=='MARILUX','currency':'USD_CONDITIONAL_EXISTING_DECLARATIONS','vendorSession':'DAILY_VENDOR_BAR_RTH_UNPROVEN','ratioChecks':{f:{'n':len(v),'median':stats.quant(v,.5),'within20Percent':sum(D('.8')<=x<=D('1.2') for x in v)} for f,v in ratios.items()}}
    return out

def field_flags(sources,grouping,decisions):
    ix={k:{r['date']:r for r in rs} for k,rs in sources.items()};out={};anomalies=[]
    for k,rs in sources.items():
        symbol=k.split('.')[0];others=[x for x in sources if x.startswith(symbol+'.') and x!=k and grouping['groupBySource'][x]!=grouping['groupBySource'][k]]
        for r in rs:
            for f in stats.FIELDS:
                reasons=[];flags=[];x=positive(r[f])
                if x is None:reasons.append('INVALID_'+f.upper())
                if decisions[k]['scaleConflict']:reasons.append('SCALE_CONFLICT')
                if not decisions[k]['technicalBasisSupported']:reasons.append('BASIS_NOT_SUPPORTED')
                corroborators=[]
                if x:
                    for a,b in combinations(others,2):
                        if grouping['groupBySource'][a]==grouping['groupBySource'][b]:continue
                        av=positive(ix[a].get(r['date'],{}).get(f));bv=positive(ix[b].get(r['date'],{}).get(f))
                        if av and bv and abs(av/bv-1)*10000<=25 and abs(x/av-1)*10000>2000 and abs(x/bv-1)*10000>2000:corroborators=[a,b];break
                    if corroborators:reasons.append('CORROBORATED_GROSS_OUTLIER')
                    for other in others:
                        y=positive(ix[other].get(r['date'],{}).get(f))
                        if y:
                            v=abs(x/y-1)*10000
                            flags.extend('PAIR_DIFF_ABOVE_'+str(t)+'BPS' for t in (5,25,100,2000) if v>t)
                            if v>2000 and not corroborators:flags.append('UNRESOLVED_PAIR_CONFLICT')
                technical=not reasons
                use_reasons=list(reasons)
                if not decisions[k]['economicPurposeSupported']:use_reasons.append('PURPOSE_QA_ONLY')
                item={'source':k,'date':r['date'],'field':f,'originalValue':r[f],'derivedValue':r[f],'sourceSHA256':r['input_sha256'],'locator':r['locator'],'technicalEligible':technical,'researchEligible':not use_reasons,'technicalReasons':sorted(set(reasons)),'researchReasons':sorted(set(use_reasons)),'materialityFlags':sorted(set(flags)),'corroborators':corroborators,'unconsumedQualityFlags':r['quality_flags'],'numericRevision':'NONE'}
                out[k,r['date'],f]=item
                if reasons or flags or r['quality_flags']:anomalies.append(item)
    return out,anomalies

def routes(sources,calendar,fieldqa):
    ix={k:{r['date']:r for r in rs} for k,rs in sources.items()};out={};segments=[]
    for chain in ('A','B'):
        for symbol in ('QQQ','SPY'):
            key=chain+'.'+symbol;rs=[]
            for cr in calendar:
                d=cr['date']
                if symbol=='QQQ' and d<'1999-03-10':continue
                p='LEAN' if chain=='B' or d<'2003-09-10' else 'MARILUX'
                if chain=='B' and symbol=='QQQ' and '2004-12-01'<=d<='2011-03-22' and d not in ix['QQQ.LEAN']:p='MARILUX'
                source=symbol+'.'+p;r=ix[source].get(d);fields={}
                for f in stats.FIELDS:
                    q=fieldqa.get((source,d,f))
                    fields[f]={'value':r[f] if r else None,'technicalEligible':bool(q and q['technicalEligible']),'researchEligible':bool(q and q['researchEligible']),'reasons':q['researchReasons'] if q else ['MISSING_CONSUMED_FIELD'],'technicalReasons':q['technicalReasons'] if q else ['MISSING_CONSUMED_FIELD']}
                row={'chain':chain,'symbol':symbol,'date':d,'source':source,'sourceSHA256':r['input_sha256'] if r else None,'locator':r['locator'] if r else None,'fields':fields,'researchStatus':'APPROVED_ASSUMPTION' if all(v['researchEligible'] for v in fields.values()) else 'BLOCKED','numericRevision':'NONE'};rs.append(row)
            out[key]=rs;current=None
            for r in rs:
                sig=(r['source'],r['researchStatus'],tuple((f,tuple(r['fields'][f]['reasons'])) for f in stats.FIELDS))
                if current is None or sig!=current[0]:
                    seg={'chain':chain,'symbol':symbol,'source':r['source'],'first':r['date'],'last':r['date'],'sessions':1,'RStatus':r['researchStatus'],'fieldDecisions':{f:{'status':'APPROVED_ASSUMPTION' if r['fields'][f]['researchEligible'] else 'BLOCKED','reasons':r['fields'][f]['reasons']} for f in stats.FIELDS}};segments.append(seg);current=(sig,seg)
                else:current[1]['last']=r['date'];current[1]['sessions']+=1
    return out,segments

def account_dependencies(plans,chains,actions):
    indexes={k:{r['date']:r for r in rs} for k,rs in chains.items()};dates={k:list(v) for k,v in indexes.items()};prefix={}
    for k,rs in chains.items():
        for f in ('open','close'):
            arr=[0]
            for r in rs:arr.append(arr[-1]+int(not r['fields'][f]['researchEligible']))
            prefix[k,f]=arr
    out=[]
    for old in plans:
        row={**old};reasons=[];bad={'open':0,'close':0};warm=old['warmup'];affected=[]
        if old['state']=='CENSORED':status='CENSORED'
        elif old['config']=='CASH':status='COMPLETE_DATA_DEPENDENCIES_ONLY'
        else:
            k=old['chain']+'.'+old['symbol'];ds=dates[k];i=bisect.bisect_left(ds,old['start']);j=bisect.bisect_right(ds,old['end'])
            for f in stats.FIELDS:
                bad[f]=prefix[k,f][j]-prefix[k,f][i]
                if bad[f]:reasons.append('BLOCKED_'+f.upper()+'_INPUT_OR_PURPOSE')
            for a in actions:
                ar=a['source_record'];ex=ar.get('exDate')
                if ar['symbol']==old['symbol'] and a['known_input_blocks'] and (not isinstance(ex,str) or old['start']<=ex<=old['end']):affected.append(a['id'])
            if affected:reasons.append('BLOCKED_KNOWN_EVENT_INPUT')
            if old['config'] in ('Q1','Q2','Q3'):
                m=bisect.bisect_right(ds,warm['lastCompletedMonthEnd']) if warm['lastCompletedMonthEnd'] else 0
                nbad=prefix[k,'close'][m]-prefix[k,'close'][max(0,m-200)]
                warm={**warm,'unusablePriorCloseSessions':nbad}
                if m<200 or nbad:reasons.append('BLOCKED_WARMUP')
            if old['config'] in ('S0','S1','S2'):
                nbad=prefix[k,'close'][i];split_history_ok=nbad==0 and bool(ds) and ds[0]=='1999-03-10'
                warm={**warm,'invalidOrMissingPriorSessions':nbad,'rawSplitHistoryQualified':split_history_ok}
                if not split_history_ok:reasons.append('BLOCKED_WARMUP')
            status='BLOCKED' if reasons else 'COMPLETE_DATA_DEPENDENCIES_ONLY'
        row.update(state=status,reasons=sorted(set(reasons)),warmup=warm,badHoldingFields=bad,affectedKnownEvents=affected,dataDependencyStatus=status,economicResultComputed=False,engineActivation='DORMANT',eventCompletenessProven=False,eventModel='LISTED_CATALOG_CONDITIONAL',unknownPayModel='KEEP_UNAVAILABLE_RECEIVABLE',oldG2State=old['state']);out.append(row)
    return out

def assemble(data,ledger):
    sources,cal,actions,plans=(data[k] for k in ('sources','calendar','actions','plans'))
    grouping=stats.groups(sources);diffs,summaries,scales=stats.compare(sources,cal);splits=stats.split_tests(sources,cal)
    decisions=source_decisions(sources,grouping,scales,splits);fieldqa,anomalies=field_flags(sources,grouping,decisions);chains,segments=routes(sources,cal,fieldqa);accounts=account_dependencies(plans,chains,actions)
    files={}
    for k,rs in sources.items():files['sources/'+k+'.oc.jsonl']=lines(rs)
    files.update({'scope.json':enc(data['scope']),'calendar.jsonl':lines(cal),'actions.jsonl':lines(actions),'source-groups.json':enc(grouping),'source-decisions.json':enc(decisions),'pairwise/differences.jsonl':lines(diffs),'pairwise/summary.json':enc(summaries),'pairwise/scale-tests.json':enc(scales),'split-tests.json':enc(splits),'event-windows.jsonl':lines(stats.event_windows(sources,cal,actions)),'field-quality.jsonl':lines(list(fieldqa.values())),'anomalies.jsonl':lines(anomalies),'R/segments.jsonl':lines(segments),'accounts/preflight.jsonl':lines(accounts)})
    for k,rs in chains.items():files['chains/'+k+'.jsonl']=lines(rs)
    counts={st:sum(r['state']==st for r in accounts) for st in ('CENSORED','BLOCKED','COMPLETE_DATA_DEPENDENCIES_ONLY')}
    denominators={}
    for a in accounts:
        k=a['chain']+'.'+a['config']+'.'+str(a['months']);v=denominators.setdefault(k,{'scheduled':0,'CENSORED':0,'BLOCKED':0,'COMPLETE_DATA_DEPENDENCIES_ONLY':0,'noTrade':'NOT_EVALUATED_DATA_ONLY'})
        v['scheduled']+=1;v[a['state']]+=1
    files['accounts/denominators.json']=enc(denominators)
    source_coverage={}
    for k,rs in sources.items():
        expected=[r['date'] for r in cal if k.startswith('SPY.') or r['date']>='1999-03-10'];present={r['date'] for r in rs}
        source_coverage[k]={'rows':len(rs),'first':rs[0]['date'] if rs else None,'last':rs[-1]['date'] if rs else None,'expectedSessions':len(expected),'missingSessions':sorted(set(expected)-present),'extraSessions':sorted(present-set(expected)),'invalidConsumedFields':[{ 'date':r['date'],'field':f,'value':r[f]} for r in rs for f in stats.FIELDS if positive(r[f]) is None],'unconsumedFlagRows':[{ 'date':r['date'],'flags':r['quality_flags'],'locator':r['locator']} for r in rs if r['quality_flags']]}
    files['source-coverage.json']=enc(source_coverage)
    actionqa=[]
    for a in actions:
        ar=a['source_record'];actionqa.append({'id':a['id'],'inputSHA256':a['input_sha256'],'jsonRowsIndex':a['json_rows_index'],'source_record':ar,'RFields':{'exDate':'VERIFIED_BY_CHECK' if ar.get('exDate') and ar['exDate'] in {r['date'] for r in cal} else 'BLOCKED','amount':'APPROVED_ASSUMPTION' if positive(ar.get('amount')) else 'BLOCKED','recordDate':'PRESENT_CANDIDATE' if ar.get('recordDate') else 'UNKNOWN','paymentDate':'PRESENT_CANDIDATE_NOT_ACTUAL_CLOCK_PROOF' if ar.get('paymentDate') else 'UNKNOWN_KEEP_UNAVAILABLE_RECEIVABLE'},'knownBlocks':a['known_input_blocks'],'eventCompletenessProven':False,'unlistedEffect':'UNQUANTIFIED','numericRevision':'NONE'})
    files['action-quality.jsonl']=lines(actionqa)
    chain_scope={k:{'sessions':len(rs),'usableSessions':sum(r['researchStatus']!='BLOCKED' for r in rs),'blockedSessions':sum(r['researchStatus']=='BLOCKED' for r in rs),'fullWindowReady':data['scope']['mode']=='full' and all(r['researchStatus']!='BLOCKED' for r in rs)} for k,rs in chains.items()}
    receipt={'stage':'QQQ-R-EMPIRICAL-QA','scope':data['scope'],'dataQualityTechnicalAcceptance':'CANDIDATE_REQUIRES_REVIEW','researchR':{'scopedInputAvailable':any(r['RStatus']!='BLOCKED' for r in segments),'fullOriginalDevelopmentReady':data['scope']['mode']=='full' and all(v['fullWindowReady'] for v in chain_scope.values()),'chainScopes':chain_scope,'decision':'APPROVED_ASSUMPTION_WITH_SCOPED_BLOCKS' if any(r['RStatus']!='BLOCKED' for r in segments) else 'BLOCKED_ALL_PRICE_SCOPES','assumptions':['USD_EXISTING_DECLARATIONS','DAILY_VENDOR_BAR_NOT_VERIFIED_RTH','LISTED_CATALOG_NOT_PROVEN_COMPLETE','UNKNOWN_PAY_UNAVAILABLE_RECEIVABLE','UPSTREAM_CORRELATION_UNKNOWN','NUMERIC_ERRORS_NOT_EXCLUDED_BY_AGREEMENT']},'formalF':{'accepted':False,'originalNineChecksLimitedPassed':2,'originalNineChecksNotPassed':7,'sourceReceipt':'434_G3_FINAL_R_F_DATA_INSUFFICIENCY_RECEIPT.json','gaps':['raw_full_OHLCV_causal_pipeline','independent_nominal_anchors','complete_actions_actual_payments','full_source_rights_lineage','venue_earlyclose_clock','separate_validation_prices_not_opened'],'originalReceiptsUnchanged':True},'QQQ1Accepted':False,'QQQ2Activated':False,'strategyResultsComputed':False,'engineActivation':'DORMANT','accountRows':len(accounts),'accountCounts':counts,'sourceRows':{k:len(v) for k,v in sources.items()},'knownActions':len(actions),'unknownPay':[a['id'] for a in actions if a['source_record']['paymentDate'] is None],'eventCompletenessProven':False,'unmodelledEventEffect':'UNQUANTIFIED','provenIndependentUpstreamGroups':0,'economicBudgetConsumed':0,'inputIdentities':{n:{'bytes':v['bytes'],'sha256':v['sha256']} for n,v in ledger['inputs'].items()},'contractSHA256':ledger['contract']['sha256']}
    files['R/receipt.json']=enc(receipt)
    files['report.md']=('# Empirical research input QA\n\n'+json.dumps({k:receipt[k] for k in ('scope','researchR','accountCounts','sourceRows','unknownPay')},ensure_ascii=False,indent=2,sort_keys=True)+'\n\nNo strategy returns computed. Price values unchanged; field-level masks and lineage retained. R is conditional/scoped; formal F and QQQ-1/2 are not accepted. Source independence and unlisted-event effects remain unproved.\n').encode()
    return files

import json
