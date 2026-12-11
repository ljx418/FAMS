"""Single offline open per pinned BaoStock payload. No strategy dependencies."""
import hashlib,json,os,re,sys
from decimal import Decimal
from datetime import date
from pathlib import Path
B=Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
D=B/'productization-2026-10-26'
W=Path('/work')
I=Path('/inputs')
SCOPE='204_C1T_E11_VERSION_RECONCILIATION_SCOPE.json'
ACT='206_C1T_E11_EXACT_PROVIDER_ACTIVATION.json'
PIN='7a0cc04a1d6540191a91f9fced1856ba484c99a157d0e28d0f77771722054aeb'
JOB='c1t-e11-exact-provider-originals-20261122'
SYMS=('000100','002460','600460','601238')
DAY='2025-12-31'
STAT='2024-12-31'
def need(x,c):
    if not x:raise ValueError(c)
def sha(b):return hashlib.sha256(b).hexdigest()
def read(p,h,size=None):
    with p.open('rb') as f: b=f.read() if size is None else f.read(size+1)
    need((size is None or len(b)==size) and sha(b)==h,'BYTE_PIN')
    return b
def parse(b):
    def unique(pairs):
        out={}
        for k,v in pairs:
            need(k not in out,'DUPLICATE_JSON_KEY')
            out[k]=v
        return out
    return json.loads(b,parse_float=str,parse_int=str,object_pairs_hook=unique)
def save(n,b):
    with (W/n).open('xb') as f:f.write(b);f.flush();os.fsync(f.fileno())
def savej(n,v):save(n,(json.dumps(v,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode())
def num(x):
    need(isinstance(x,str) and len(x)<=60 and re.fullmatch(r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]{1,2})?',x),'DECIMAL_TOKEN')
    return Decimal(x)
def day(x):
    return isinstance(x,str) and date.fromisoformat(x).isoformat()==x
def trace(b,r,a):
    s=r['symbol'];p=r['providerOriginal'];key=('sh.' if s.startswith('6') else 'sz.')+s
    x=parse(b)
    need(isinstance(x['rows'],list) and isinstance(x['fields'],list) and len(set(x['fields']))==len(x['fields']) and
        set(p['requestedFields'])<=set(x['fields']),'SCHEMA')
    rows=x['rows']
    need(all(y['code']==key and day(y['statDate']) and day(y['pubDate']) for y in rows),'ROW_IDENTITY')
    q=[y for y in rows if y['statDate']==STAT and y['pubDate']<=DAY]
    need(len(q)==1 and q[0]['pubDate']==p['expectedPubDate'] and q[0]['pubDate']<DAY,'PIT_OR_AMBIGUOUS_ROW')
    row=q[0]; profit=num(row['netProfit']);share=num(row['totalShare'])
    need(share>0 and share==share.to_integral_value(),'NONINTEGER_SHARES')
    group=num(a['groupNetProfitCny']);parent=num(a['attributableNetProfitCny']);annual_share=num(a['shareCount'])
    need(annual_share>0 and annual_share==annual_share.to_integral_value(),'ISSUER_SHARE_COUNT')
    return {'symbol':s,'statDate':STAT,'providerPubDate':row['pubDate'],'providerNetProfitToken':row['netProfit'],
        'providerShareToken':row['totalShare'],'providerPayloadSha256':p['sha256'],
        'issuerPdfSha256':a['issuerPdfSha256'],'issuerGroupProfitCny':str(group),'issuerAttributableProfitCny':str(parent),
        'issuerAnnualShares':str(annual_share),'exactGroupProfitMatch':profit==group,'exactAttributableProfitMatch':profit==parent,
        'exactYearEndShareMatch':share==annual_share,'providerMinusGroupCny':str(profit-group),'providerMinusAttributableCny':str(profit-parent),
        'providerMinusYearEndShares':str(share-annual_share),'applicableCorrectionsThroughCutoff':'UNDETERMINED',
        'priorDividendPeriodReceipt':r['dividend']['existingReceipt161'],'dividendCompletenessNewlyVerified':False,'decisionAdmitted':False}
def main(pin):
    need(os.getenv('FAMS_C1T_E11')=='live' and not Path('/repo/backend/data').exists() and not Path('/repo/backend/prisma').exists(),'ISOLATION')
    a=json.loads(read(D/ACT,pin)); scope=json.loads(read(D/SCOPE,PIN))
    need(a['scopeSha256']==PIN and a['job']==JOB and a['owner']=='Codex','AUTHORITY')
    for path,k in [(Path(__file__),'sourceSha256'),(Path('/repo/scripts/research-c1t-e11-originals-sandbox.sh'),'launcherSha256'),(Path(sys.executable),'pythonSha256')]:
        read(path,a[k])
    cp=(B/'CURRENT_STAGE_CHECKPOINT.md').read_text().split('\nc1tQualification2026:\n')
    need(len(cp)==2,'CP_SECTION')
    lines=re.split(r'\n(?=\S)',cp[1],maxsplit=1)[0].splitlines()
    for v in ('e11DisclosureVersionReconciliationAuthorized: true','e11ExactProviderActivationSha256: '+pin,
      'e11ExactProviderJob: '+JOB,'actualValueOpenAllowed: false','realNetworkAllowed: false','executionEntryAllowed: false',
      'firstDecisionRealValueOpenAllowed: false','firstOpeningRealValueOpenAllowed: false','formalAttemptsConsumed: 0','productionAndTradingAllowed: false'):
        need(lines.count('  '+v)==1,'CP_SCOPE')
    rows=scope['rows'];need(tuple(r['symbol'] for r in rows)==SYMS and sum(r['providerOriginal']['bytes'] for r in rows)==2336,'EXACT_SCOPE')
    issuers=parse(read(I/'issuer-reconciliation.json',a['issuerDerivedReceiptSha256']))
    need(tuple(r['symbol'] for r in issuers['reports'])==SYMS and not issuers['versionClosureProved'],'ISSUER_SCOPE')
    save('authority-consumed',(pin+'\n').encode())
    out=[];attempts=[]
    for r,j in zip(rows,issuers['reports'],strict=True):
        s=r['symbol'];p=r['providerOriginal']
        need(r['issuerOriginal']['sha256']==j['issuerPdfSha256'] and j['statDate']==STAT and not j['admittedToDecision'],'ISSUER_IDENTITY')
        attempts.append(s)
        try:out.append(trace(read(I/(s+'.json'),p['sha256'],p['bytes']),r,j))
        except (ValueError,OSError,KeyError,TypeError,ArithmeticError) as e:
            out.append({'symbol':s,'error':str(e) if isinstance(e,ValueError) and re.fullmatch('[A-Z_]+',str(e)) else type(e).__name__})
    ok=sum('error' not in r for r in out)
    savej('comparison.json',{'activationSha256':pin,'scopeSha256':PIN,'job':JOB,'sourceOpenAttempts':attempts,
        'success':ok,'comparisons':out,'otherOriginalOpens':0,'annualSlotsConsumed':0,'decisionRuns':0,'network':False})
    save('SHA256SUMS',''.join(sha(p.read_bytes())+'  '+p.name+'\n' for p in sorted(W.iterdir()) if p.is_file()).encode())
    print('COMPLETE '+str(ok),flush=True)
    return 0 if ok==4 else 2
def fixture():
    r={'symbol':'000100','providerOriginal':{'requestedFields':['code','netProfit'],'expectedPubDate':'2025-04-29','sha256':'test'},'dividend':{'existingReceipt161':{}}}
    j={'groupNetProfitCny':'-3.00','attributableNetProfitCny':'1.00','shareCount':'9','issuerPdfSha256':'test'}
    row={'code':'sz.000100','statDate':STAT,'pubDate':'2025-04-29','netProfit':'-3.0000','totalShare':'9.0'}
    b=lambda rs:json.dumps({'fields':list(row),'rows':rs}).encode()
    out=trace(b([row]),r,j);assert out['exactGroupProfitMatch'] and out['exactYearEndShareMatch'] and not out['exactAttributableProfitMatch']
    for rs in ([row,row],[{**row,'pubDate':'2025-12-31'}],[{**row,'totalShare':'9.5'}],[{**row,'code':'sh.000100'}]):
        try:trace(b(rs),r,j)
        except ValueError:pass
        else:raise AssertionError('FALSE_ACCEPT')
    print('PASS exact Decimal, period, cutoff, identity and integer-share controls')
if __name__=='__main__':
    if sys.argv[1:]==['fixture']:fixture()
    elif len(sys.argv)==3 and sys.argv[1]=='live' and re.fullmatch('[a-f0-9]{64}',sys.argv[2]):sys.exit(main(sys.argv[2]))
    else:sys.exit(2)
