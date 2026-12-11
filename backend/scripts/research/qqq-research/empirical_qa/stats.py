"""Frozen price quality statistics, never strategy performance."""
from decimal import Decimal, getcontext
from itertools import combinations
import math
from intake import positive,lines,sha
getcontext().prec=40
D=Decimal
FACTORS=[D('0.0001'),D('.1'),D('.2'),D('.25'),D('.5'),D(1),D(2),D(4),D(5),D(10),D(10000)]
FIELDS=('open','close')

def quant(v,p):
    return None if not v else str(sorted(v)[max(0,math.ceil(len(v)*p)-1)])
def corr(xs,ys):
    if len(xs)<2:return {'value':None,'reason':'INSUFFICIENT_PAIRS'}
    x=[float(v) for v in xs];y=[float(v) for v in ys];mx=sum(x)/len(x);my=sum(y)/len(y)
    xx=sum((v-mx)**2 for v in x);yy=sum((v-my)**2 for v in y)
    return {'value':sum((a-mx)*(b-my) for a,b in zip(x,y))/math.sqrt(xx*yy) if xx and yy else None,'reason':None if xx and yy else 'ZERO_VARIANCE'}
def describe(vals):
    return {'n':len(vals),'signedMean':str(sum(vals,D(0))/len(vals)) if vals else None,'absoluteQuantiles':{str(p):quant([abs(v) for v in vals],p) for p in (.5,.9,.95,.99,1)},'aboveBps':{str(t):sum(abs(v)>t for v in vals) for t in (5,25,100,2000)},'emptyReason':None if vals else 'NO_VALID_OVERLAP'}
def groups(sources):
    """Merge parent/content clones per asset; upstream independence stays unproved."""
    fingerprints={k:sha(lines([{'symbol':r['symbol'],'date':r['date'],'open':str(D(r['open']).normalize()) if positive(r['open']) else r['open'],'close':str(D(r['close']).normalize()) if positive(r['close']) else r['close']} for r in rs])) for k,rs in sources.items()}
    parents={k:sorted({h for r in rs for h in (r['input_sha256'],r.get('upstream_parent',{}).get('sha256')) if isinstance(h,str) and len(h)==64}) for k,rs in sources.items()}
    result={};members={}
    for symbol in ('QQQ','SPY'):
        keys=sorted(k for k in sources if k.startswith(symbol+'.'));leader={k:k for k in keys}
        def find(k):
            while leader[k]!=k:k=leader[k]
            return k
        for a,b in combinations(keys,2):
            if sources[a] and sources[b] and (fingerprints[a]==fingerprints[b] or set(parents[a])&set(parents[b])): leader[find(b)]=find(a)
        for k in keys:result[k]=find(k)
        members[symbol]=len(set(result[k] for k in keys if sources[k]))
    return {'groupBySource':result,'contentFingerprints':fingerprints,'parentHashes':parents,'acquisitionGroupCountByAsset':members,'provenIndependentUpstreamGroups':0,'ultimateLineage':'UNKNOWN_OR_CORRELATED'}
def compare(sources,calendar):
    ix={k:{r['date']:r for r in rs} for k,rs in sources.items()};ds=[r['date'] for r in calendar];prev={d:ds[i-1] if i else None for i,d in enumerate(ds)}
    diffs=[];summaries={};scales={}
    for symbol in ('QQQ','SPY'):
        keys=sorted(k for k in sources if k.startswith(symbol+'.'))
        for a,b in combinations(keys,2):
            ka=a+'|'+b;ia,ib=ix[a],ix[b];shared=sorted(ia.keys()&ib.keys()); ratios={f:[] for f in FIELDS};fieldstats={}
            for f in FIELDS:
                rb=[];lb=[];ad=[];dr=[];xa=[];xb=[];levels_a=[];levels_b=[]
                for d in shared:
                    x,y=positive(ia[d][f]),positive(ib[d][f])
                    row={'symbol':symbol,'sourceA':a,'sourceB':b,'date':d,'field':f,'valueA':ia[d][f],'valueB':ib[d][f],'relativeBps':None,'logBps':None,'absoluteDifference':None,'dailyChangeDifferenceBps':None}
                    if x is not None and y is not None:
                        ratio=x/y;v=10000*(ratio-1);log=10000*ratio.ln();rb.append(v);lb.append(log);ad.append(abs(x-y));ratios[f].append(ratio);levels_a.append(x);levels_b.append(y)
                        row.update(relativeBps=str(v),logBps=str(log),absoluteDifference=str(abs(x-y)))
                        pd=prev[d]
                        if pd in ia and pd in ib:
                            px,py=positive(ia[pd][f]),positive(ib[pd][f])
                            if px and py:
                                ra=x/px-1;rr=y/py-1;dv=10000*(ra-rr);dr.append(dv);xa.append(ra);xb.append(rr);row['dailyChangeDifferenceBps']=str(dv)
                    diffs.append(row)
                fieldstats[f]={'relativeBps':describe(rb),'logBps':describe(lb),'absoluteDifferenceQuantiles':{str(p):quant(ad,p) for p in (.5,.9,.95,.99,1)},'dailyChangeDifferenceBps':describe(dr),'dailyChangeCorrelation':corr(xa,xb),'levelCorrelation':corr(levels_a,levels_b),'medianRatio':quant(ratios[f],.5),'within20Percent':sum(D('.8')<=v<=D('1.2') for v in ratios[f])}
            fs=[]
            for factor in FACTORS:
                counts={f:sum(abs(v/factor-1)*10000<=25 for v in ratios[f]) for f in FIELDS}
                fs.append({'factor':str(factor),'counts':counts,'support':{f:str(D(counts[f])/len(ratios[f])) if ratios[f] else None for f in FIELDS}})
            winners=[r for r in fs if D(r['factor'])!=1 and all(len(ratios[f])>=40 and D(r['support'][f])>=D('.95') and abs(D(quant(ratios[f],.5))-1)>D('.2') for f in FIELDS)]
            scales[ka]={'factors':fs,'status':'SCALE_CONFLICT' if len(winners)==1 else 'NO_UNIQUE_NONUNIT_SCALE','winner':winners[0]['factor'] if len(winners)==1 else None}
            summaries[ka]={'sharedSessions':len(shared),'onlyA':sorted(ia.keys()-ib.keys()),'onlyB':sorted(ib.keys()-ia.keys()),'fields':fieldstats}
    return diffs,summaries,scales

def split_tests(sources,calendar):
    ds=[r['date'] for r in calendar];prev={d:ds[i-1] if i else None for i,d in enumerate(ds)};out=[]
    for k,rs in sources.items():
        if not k.startswith('QQQ.'):continue
        ix={r['date']:r for r in rs}
        for d in ('2000-03-20','2000-03-17'):
            pd=prev.get(d);r=ix.get(d);pr=ix.get(pd);v=positive(r['close']) if r else None;p=positive(pr['close']) if pr else None
            raw=adj=None;status='NOT_OBSERVED'
            if v and p:
                raw=abs((2*v/p).ln());adj=abs((v/p).ln());status='RAW_SPLIT_PATTERN' if raw<=D('.25') and adj-raw>=D('.25') else ('ALREADY_ADJUSTED_PATTERN' if adj<=D('.25') and raw-adj>=D('.25') else 'UNRESOLVED')
            out.append({'source':k,'date':d,'previousSession':pd,'officialDate':d=='2000-03-20','status':status,'rawError':str(raw) if raw is not None else None,'adjustedError':str(adj) if adj is not None else None})
    return out

def event_windows(sources,calendar,actions):
    ds=[r['date'] for r in calendar];ix={k:{r['date']:r for r in rs} for k,rs in sources.items()};out=[]
    for a in actions:
        ar=a['source_record'];d=ar['exDate'];symbol=ar['symbol']
        if d not in ds:continue
        i=ds.index(d);p=ds[i-1] if i else None;window=ds[max(0,i-1):i+2];rows={k:[v[t] for t in window if t in v] for k,v in ix.items() if k.startswith(symbol+'.')};pairs=[]
        for ka,kb in combinations(sorted(rows),2):
            for f in FIELDS:
                vals=[positive(ix[k].get(t,{}).get(f)) for k,t in ((ka,d),(ka,p),(kb,d),(kb,p))]
                if not all(vals):continue
                x,px,y,py=vals;jump=10000*((x/y)/(px/py)-1);amount=positive(ar.get('amount'));dy=10000*amount/px if amount else None
                consistent=dy is not None and abs(jump)>2 and min(abs(jump-dy),abs(jump+dy))<=max(D(1),D('.25')*abs(dy))
                pairs.append({'sourceA':ka,'sourceB':kb,'field':f,'ratioJumpBps':str(jump),'listedYieldBpsA':str(dy) if dy else None,'changeBpsA':str(10000*(x/px-1)),'changeBpsB':str(10000*(y/py-1)),'status':'CONSISTENT_WITH_LISTED_DIVIDEND_BASIS_DIFFERENCE' if consistent else 'NO_LISTED_DIVIDEND_BASIS_EXPLANATION_ESTABLISHED'})
        out.append({'id':a['id'],'exDate':d,'source_record':ar,'windowDates':window,'sourceRows':rows,'pairChecks':pairs,'eventCompletenessProven':False})
    return out
