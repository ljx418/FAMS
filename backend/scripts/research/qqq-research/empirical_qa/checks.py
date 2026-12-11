"""Decision-level falsifiers and immutable-package attacks; no economic profiles."""
import copy,json
from decimal import Decimal as D
import intake,stats,build,verify
from intake import enc,lines,sha,need,readlines

def signed(files):
    out=dict(files);out.pop('manifest.json',None)
    out['manifest.json']=enc({'schema':'qqq.empirical.qa.v1','files':{n:{'bytes':len(b),'sha256':sha(b)} for n,b in sorted(out.items())}})
    return out

def fixture(real,ledger):
    calendar=real['calendar'][:40];need(len(calendar)>=40,'FIXTURE_REQUIRES_40_D0')
    sources={}
    for symbol in ('QQQ','SPY'):
        for pno,provider in enumerate(('LEAN','SINA','MARILUX')):
            k=symbol+'.'+provider;rs=[]
            for i,day in enumerate(calendar):
                r={'symbol':symbol,'provider':provider,'date':day['date'],'open':str(D(100+i)+D(pno)/1000),'close':str(D(101+i)+D(pno)/1000),'oc_status':'FINITE_POSITIVE_OC_ONLY','quality_flags':[],'input':k,'input_sha256':sha(k.encode()),'locator':{'fixtureRow':i},'upstream_parent':{'fixture':True},'transform':'COUNTERCONTROL_SYNTHETIC_ONLY'};rs.append(r)
            sources[k]=rs
    toy={'sources':sources,'calendar':calendar,'actions':[],'plans':[],'scope':real['scope']};controls=[]
    base=build.assemble(toy,ledger);bd=json.loads(base['source-decisions.json']);need(bd['QQQ.MARILUX']['technicalBasisSupported'],'POSITIVE_BASIS');need(json.loads(base['R/receipt.json'])['researchR']['scopedInputAvailable'],'POSITIVE_R');controls.append('VALID_PRICE_LEVEL_REACHES_SCOPED_R')
    doubled=copy.deepcopy(toy)
    for r in doubled['sources']['QQQ.MARILUX']:
        for f in ('open','close'):r[f]=str(D(r[f])*2)
    doubledfiles=build.assemble(doubled,ledger);dd=json.loads(doubledfiles['source-decisions.json']);dq=readlines(doubledfiles['field-quality.jsonl']);need(dd['QQQ.MARILUX']['scaleConflict'] and not dd['QQQ.MARILUX']['technicalBasisSupported'] and all(not r['researchEligible'] for r in dq if r['source']=='QQQ.MARILUX'),'DOUBLE_MUST_BLOCK_FINAL_PRICE_BASIS_AND_MASK')
    corr=stats.corr([D(r['close']) for r in sources['QQQ.MARILUX']],[D(r['close']) for r in doubled['sources']['QQQ.MARILUX']]);need(abs(corr['value']-1)<1e-12,'DOUBLE_CORRELATION_CONTROL');need(all(r['RStatus']=='BLOCKED' for r in readlines(doubledfiles['R/segments.jsonl']) if r['symbol']=='QQQ'),'DOUBLE_MUST_BLOCK_QQQ_R');controls.append('PRICE_TIMES_TWO_CORRELATION_ONE_BUT_FINAL_QQQ_R_BLOCKED')
    base_returns=[D(b['close'])/D(a['close'])-1 for a,b in zip(sources['QQQ.MARILUX'],sources['QQQ.MARILUX'][1:])];double_returns=[D(b['close'])/D(a['close'])-1 for a,b in zip(doubled['sources']['QQQ.MARILUX'],doubled['sources']['QQQ.MARILUX'][1:])];need(base_returns==double_returns and abs(stats.corr(base_returns,double_returns)['value']-1)<1e-12,'DOUBLE_RETURN_CORRELATION_ONE')
    clone=copy.deepcopy(toy)
    for k in ('QQQ.LEAN','QQQ.SINA'):
        for i,r in enumerate(clone['sources'][k]):
            for f in ('open','close'):r[f]=sources['QQQ.LEAN'][i][f]
    cf=build.assemble(clone,ledger);cg=json.loads(cf['source-groups.json']);need(cg['groupBySource']['QQQ.LEAN']==cg['groupBySource']['QQQ.SINA'] and cg['acquisitionGroupCountByAsset']['QQQ']==2 and cg['provenIndependentUpstreamGroups']==0,'CLONE_COUNT');controls.append('CONTENT_CLONE_MERGED_NO_NEW_INDEPENDENT_EVIDENCE')
    for r in clone['sources']['QQQ.MARILUX']:
        for f in ('open','close'):r[f]=str(D(r[f])*2)
    cf=build.assemble(clone,ledger);q=readlines(cf['field-quality.jsonl']);need(all(not r['corroborators'] and 'CORROBORATED_GROSS_OUTLIER' not in r['technicalReasons'] and not r['researchEligible'] for r in q if r['source']=='QQQ.MARILUX'),'CLONE_VOTES_CANNOT_ISOLATE_TARGET');controls.append('CLONED_TWO_CHANNELS_NOT_TWO_CORROBORATORS_FINAL_MASK_BLOCKED_BY_SCALE')
    allclone=copy.deepcopy(toy)
    for s in ('QQQ','SPY'):
        for p in ('SINA','MARILUX'):
            for i,r in enumerate(allclone['sources'][s+'.'+p]):
                for f in ('open','close'):r[f]=sources[s+'.LEAN'][i][f]
    af=build.assemble(allclone,ledger);need(all(r['reference'] is None and not r['technicalBasisSupported'] for r in json.loads(af['source-decisions.json']).values()) and not json.loads(af['R/receipt.json'])['researchR']['scopedInputAvailable'],'NO_SELF_CLONE_REFERENCE');controls.append('ALL_CLONES_NO_REFERENCE_NO_PRICE_R')
    sameparent=copy.deepcopy(toy)
    for key in ('QQQ.LEAN','QQQ.SINA'):
        for row in sameparent['sources'][key]:row['upstream_parent']={'sha256':sha(b'SHARED_UPSTREAM_DIFFERENT_CHILDREN')}
    pf=build.assemble(sameparent,ledger);pg=json.loads(pf['source-groups.json']);need(pg['groupBySource']['QQQ.LEAN']==pg['groupBySource']['QQQ.SINA'] and pg['acquisitionGroupCountByAsset']['QQQ']==2 and pg['contentFingerprints']['QQQ.LEAN']!=pg['contentFingerprints']['QQQ.SINA'],'UPSTREAM_PARENT_CLONE_GROUP')
    need(json.loads(pf['R/receipt.json'])['researchR']['scopedInputAvailable'] and pg['provenIndependentUpstreamGroups']==0,'PARENT_GROUP_FINAL_R_NOT_INDEPENDENCE')
    for f in ('open','close'):sameparent['sources']['QQQ.MARILUX'][0][f]=str(D(sameparent['sources']['QQQ.MARILUX'][0][f])*D('1.5'))
    pf=build.assemble(sameparent,ledger);need(all(not r['corroborators'] and 'CORROBORATED_GROSS_OUTLIER' not in r['technicalReasons'] for r in readlines(pf['field-quality.jsonl']) if r['source']=='QQQ.MARILUX'),'SAME_PARENT_NOT_TWO_CORROBORATORS')
    controls.append('SAME_UPSTREAM_DIFFERENT_CHILD_AND_CONTENT_MERGED_FINAL_MASK_NO_FALSE_DOUBLE_VOTE')
    invalid=copy.deepcopy(toy);invalid['sources']['QQQ.MARILUX'][0]['open']='0';iv=build.assemble(invalid,ledger);need(any(r['source']=='QQQ.MARILUX' and r['date']==calendar[0]['date'] and r['field']=='open' and not r['researchEligible'] and 'INVALID_OPEN' in r['technicalReasons'] for r in readlines(iv['field-quality.jsonl'])),'INVALID_OC');controls.append('INVALID_CONSUMED_OPEN_ISOLATED')
    b=stats.describe([D(5),D(25),D(100),D(2000)]);need(b['aboveBps']=={'5':3,'25':2,'100':1,'2000':0},'THRESHOLD_STRICT_BOUNDARY');need(stats.quant([D(1),D(2),D(3),D(4)],.5)=='2','NEAREST_RANK');controls.append('FROZEN_THRESHOLDS_AND_NEAREST_RANK_BOUNDARIES')
    gap=copy.deepcopy(toy);del gap['sources']['QQQ.SINA'][1];_,sm,_=stats.compare(gap['sources'],calendar);need(sm['QQQ.LEAN|QQQ.SINA']['fields']['open']['dailyChangeDifferenceBps']['n']==37,'GAP_NOT_ONE_DAY');controls.append('GAP_NOT_MISLABELLED_DAILY')
    return {'controls':controls,'state':'PASSED','economicProfiles':0}

def input_negatives(raws,ledger,mode):
    controls=[]
    def reject(label,rr,ll,reason):
        try:intake.load(rr,ll,mode)
        except (ValueError,KeyError) as e:
            need(reason in str(e),'WRONG_REJECTION:'+label+':'+str(e));controls.append({'control':label,'rejection':str(e)})
        else:raise ValueError('ACCEPTED_BAD_INPUT:'+label)
    rr=dict(raws);rr['raw/QQQ.LEAN.development.json']+=b' ';reject('BYTE_HASH_DRIFT',rr,ledger,'INPUT_HASH')
    rr=dict(raws);ll=copy.deepcopy(ledger);name='raw/QQQ.LEAN.development.json';v=json.loads(rr[name]);v['rows'][0]['date']='2016-01-04';rr[name]=enc(v)
    parent=json.loads(rr['raw/legacy-manifest.json']);parent['files'][name[4:]]={'bytes':len(rr[name]),'sha256':sha(rr[name])};rr['raw/legacy-manifest.json']=enc(parent)
    for n in (name,'raw/legacy-manifest.json'):ll['inputs'][n].update(bytes=len(rr[n]),sha256=sha(rr[n]))
    reject('RESIGNED_VALIDATION_PRICE_DATE',rr,ll,'SOURCE_OUTSIDE_DEVELOPMENT')
    rr=dict(raws);ll=copy.deepcopy(ledger);n='accepted/actions/catalog.jsonl';rows=readlines(rr[n]);rows.append(rows[0]);rr[n]=lines(rows);ll['inputs'][n].update(bytes=len(rr[n]),sha256=sha(rr[n]));reject('RESIGNED_DUPLICATE_EVENT',rr,ll,'DUPLICATE_ACTION')
    return {'state':'PASSED','controls':controls}

def package_negatives(raws,ledger,files,mode):
    controls=[]
    def reject(label,ff):
        try:verify.verify(raws,ledger,ff,mode)
        except (ValueError,KeyError) as e:controls.append({'control':label,'rejection':str(e)})
        else:raise ValueError('ACCEPTED_BAD_PACKAGE:'+label)
    ff=dict(files);ff.pop('source-decisions.json');reject('REQUIRED_ARTIFACT_REMOVED',ff)
    ff=dict(files);v=json.loads(ff['R/receipt.json']);v['formalF']['accepted']=True;ff['R/receipt.json']=enc(v);reject('RESIGNED_FALSE_FORMAL_PASS',signed(ff))
    ff=dict(files);v=readlines(ff['sources/QQQ.MARILUX.oc.jsonl']);v[0]['open']=str(D(v[0]['open'])*2);ff['sources/QQQ.MARILUX.oc.jsonl']=lines(v);reject('RESIGNED_CHANGED_ORIGINAL_PRICE',signed(ff))
    ff=dict(files);v=json.loads(ff['source-groups.json']);v['provenIndependentUpstreamGroups']=3;ff['source-groups.json']=enc(v);reject('RESIGNED_FAKE_INDEPENDENT_GROUPS',signed(ff))
    ff=dict(files);v=readlines(ff['field-quality.jsonl']);v[0]['researchEligible']=not v[0]['researchEligible'];ff['field-quality.jsonl']=lines(v);reject('RESIGNED_FORGED_FIELD_MASK',signed(ff))
    ff=dict(files);v=json.loads(ff['R/receipt.json']);v['researchR']['fullOriginalDevelopmentReady']=True;ff['R/receipt.json']=enc(v);reject('RESIGNED_FALSE_FULL_R',signed(ff))
    ff=dict(files);ff.pop('report.md');reject('RESIGNED_REQUIRED_REPORT_REMOVED',signed(ff))
    ff=dict(files);v=json.loads(ff['R/receipt.json']);v['researchR']['assumptions']=[];ff['R/receipt.json']=enc(v);reject('RESIGNED_APPROVED_R_ASSUMPTIONS_ERASED',signed(ff))
    ff=dict(files);v=json.loads(ff['R/receipt.json']);v['eventCompletenessProven']=True;ff['R/receipt.json']=enc(v);reject('RESIGNED_UNPROVEN_EVENT_COMPLETENESS_PROMOTED',signed(ff))
    ff=dict(files);v=json.loads(ff['R/receipt.json']);v['formalF']['gaps']=[];ff['R/receipt.json']=enc(v);reject('RESIGNED_ORIGINAL_FORMAL_GAPS_ERASED',signed(ff))
    ff=dict(files);v=json.loads(ff['source-decisions.json']);v['QQQ.MARILUX']['currency']='EUR_VERIFIED';v['QQQ.MARILUX']['vendorSession']='RTH_VERIFIED';ff['source-decisions.json']=enc(v);reject('RESIGNED_CURRENCY_AND_SESSION_PROMOTED',signed(ff))
    ff=dict(files);v=json.loads(ff['split-tests.json']);v[-1]=copy.deepcopy(v[0]);ff['split-tests.json']=enc(v);reject('RESIGNED_MISSING_SPLIT_CASE_REPLACED_BY_DUPLICATE',signed(ff))
    ff=dict(files);ff['report.md']=b'All data and formal gates accepted.\n';reject('RESIGNED_REPORT_SEMANTICS_CHANGED',signed(ff))
    return {'state':'PASSED','controls':controls}
