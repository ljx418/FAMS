"""Opaque relay plus isolated, hash-bound XLS reader; no host workbook parsing."""
import base64,datetime,hashlib,json,os,re,sys
from pathlib import Path

SRC=Path('/home/administrator/.local/share/fams-research/jobs/c1t-e08-sws-official-chain-20261122')
LIB=Path('/home/administrator/.local/lib/python3.12/site-packages/xlrd')
AUDIT=Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26')
WORK=Path('/work')
PINS={
    "__init__.py": "926b88133f1cbad6ad1a38d6dc499a0294c481c1e672c628d027161ffb61d8fd",
    "biffh.py": "1a3b41a08f4f34811d6d99864ef7c343c1ee85988b25dda87dda36aa6ba7ce60",
    "book.py": "d4b1f1c9631be74641230525642e14b4815e9b9cbca3c337cc00dc74f085ffce",
    "compdoc.py": "df191fb896cb44644c74f899541b160201a4b70ec99dafb0de9fe5713093e984",
    "formatting.py": "e8c87a18e33b1594e3d1c2781474a5d02568fbc227603bf6288653332704c3a4",
    "formula.py": "72011735609a6152b3219c1aec85b4b43702d485f352f86a25750e2fbe57a1ac",
    "info.py": "030b2f2f9ed9fa598a0c368205f515a24c0cc0fbc92e7f638c6b6a3fd81ebcec",
    "sheet.py": "9a1c04a84b5e508418f632b90b25fceecb6e9363265d444e35ff3a91940c858d",
    "timemachine.py": "ec2b54ec563a9905bb1d23f91633352bda487cd7b1542b7f3c95c6d8cdc51007",
    "xldate.py": "4beb9468b5fc91ab86cb64a45ff33e4be141aaa43a1fd11f4c0569bf914c5f42"
}
BOOKS={'history.body':'150ff89890808b9c9109536b0c0c7c54dc4c3ccda5b0cf1cb1a4c1a9971dd71d',
       'dictionary.body':'47815805688db780c650e903b5de34252aaad008aafd68261bfbb0c6dd30ba44'}
BOOK_LIMIT={'history.body':1167872,'dictionary.body':73728}
TARGET='166_C1T_2026_A2_INDUSTRY_METADATA_INVENTORY.json'
def require(ok,msg):
    if not ok: raise ValueError(msg)
def sha(raw): return hashlib.sha256(raw).hexdigest()
def read_exact(path,size,pin):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size<=size,'PATH_SIZE')
    raw=path.read_bytes()
    require(len(raw)<=size and sha(raw)==pin,'PIN')
    return raw
def relay():
    blobs={name:read_exact(SRC/name,BOOK_LIMIT[name],pin) for name,pin in BOOKS.items()}
    blobs.update({name:read_exact(LIB/name,512*1024,pin) for name,pin in PINS.items()})
    sys.stdout.buffer.write(json.dumps({k:base64.b64encode(v).decode() for k,v in blobs.items()}).encode())
def save(name,obj):
    with (WORK/name).open('xb') as f:
        f.write((json.dumps(obj,ensure_ascii=False,indent=2,sort_keys=True)+'\n').encode())
        f.flush();os.fsync(f.fileno())
def opened():
    require(not Path('/repo/backend/prisma').exists() and not Path('/repo/backend/data/gpt-audit').exists(),'ISOLATION')
    limit=4*1024*1024
    envelope=sys.stdin.buffer.read(limit+1)
    require(len(envelope)<=limit,'ENVELOPE')
    blobs=json.loads(envelope)
    require(set(blobs)==set(BOOKS)|set(PINS),'EXACT_BLOBS')
    blobs={k:base64.b64decode(v,validate=True) for k,v in blobs.items()}
    for name,pin in {**BOOKS,**PINS}.items(): require(sha(blobs[name])==pin,'PAYLOAD_PIN')
    (WORK/'xlrd').mkdir(mode=0o700)
    for name in PINS:
        with (WORK/'xlrd'/name).open('xb') as f: f.write(blobs[name])
    sys.path.insert(0,str(WORK))
    import xlrd
    require(xlrd.__version__=='2.0.2','XLRD_VERSION')
    raw_target=read_exact(AUDIT/TARGET,1024*1024,'cf41d113f7529aa205f4ba23354022e2cabf0f42f360858bbaa9d8ec0f207f38')
    targets=json.loads(raw_target)['symbols']
    require(len(targets)==len(set(targets))==28,'TARGETS')
    return xlrd,targets,{n:xlrd.open_workbook(file_contents=blobs[n],on_demand=True) for n in BOOKS}
def header_scan():
    _,_,books=opened()
    out={n:[{'name':s.name,'rows':s.nrows,'cols':s.ncols,
             'firstRow':[str(v) for v in s.row_values(0)] if s.nrows else []}
            for s in b.sheets()] for n,b in books.items()}
    save('headers.json',out)
    print(json.dumps(out,ensure_ascii=False))
DAY='2025-12-31'
def codes(txt):
    if isinstance(txt,float) and txt.is_integer(): txt=int(txt)
    return str(txt).strip()
def sec(txt):
    val=codes(txt)
    if val.isdigit() and len(val)<=6: return val.zfill(6)
    m=re.fullmatch(r'(\d{6})\.(?:SH|SZ|BJ)',val,re.I)
    return m[1] if m else None
def iso(xlrd,cell,datemode):
    if cell.ctype==xlrd.XL_CELL_DATE: return xlrd.xldate_as_datetime(cell.value,datemode).date().isoformat()
    v=codes(cell.value)
    if not v: return None
    for fmt in ('%Y-%m-%d','%Y%m%d','%Y/%m/%d'):
        try: return datetime.datetime.strptime(v,fmt).date().isoformat()
        except ValueError: pass
    return None
def choose(rows,dict_rows,level1):
    seen=len(rows)>0
    earlier=[r for r in rows if r['entry'] and r['entry']<=DAY]
    latest=max((r['entry'] for r in earlier),default=None)
    candidates=[r for r in earlier if r['entry']==latest]
    unknown_date=any(not x['entry'] for x in rows)
    exact={r['code'] for r in candidates}
    code=next(iter(exact)) if len(exact)==1 and not unknown_date else None
    labels=dict_rows.get(code,set())
    label=next(iter(labels)) if len(labels)==1 else None
    later=min((r['entry'] for r in rows if r['entry'] and r['entry']>DAY),default=None)
    return {'recordPresent':seen,'effectiveAccordingToDownloadedHistory':bool(code and label),
        'effectiveFrom':latest,'nextRecordedChangeExclusive':later,'sourceIndustryCode':code,
        'shenwanLevel1Name':label,'dictionaryLevel1Codes':sorted(level1.get(label,set())),
        'historyRowCount':len(rows),'effectiveCandidateRowNumbers':[r['row'] for r in candidates],
        'effectiveCandidateUpdateDates':sorted({r['update'] for r in candidates if r['update']}),
        'officialClassificationProof':'EXACT_SAME_BATCH_DICTIONARY' if label else 'NOT_ESTABLISHED',
        'unparsedEffectiveDate':unknown_date,'publicByDecisionCutoffProved':False,
        'pointInTimeStatus':'PUBLICATION_PROVENANCE_MISSING' if code and label else 'HISTORY_OR_MAPPING_UNRESOLVED'}
def projection():
    xlrd,targets,books=opened()
    hist,dictionary=(books[n] for n in BOOKS)
    require(hist.nsheets==dictionary.nsheets==1,'SHEET_COUNT')
    h,d=hist.sheet_by_index(0),dictionary.sheet_by_index(0)
    require(h.row_values(0)==['股票代码','计入日期','行业代码','更新日期'] and
            d.row_values(0)==['行业代码','一级行业名称','二级行业名称','三级行业名称'],'HEADER')
    by={symbol:[] for symbol in targets}
    for i in range(1,h.nrows):
        symbol=sec(h.cell_value(i,0))
        if symbol not in by: continue
        by[symbol].append({'entry':iso(xlrd,h.cell(i,1),hist.datemode),'code':codes(h.cell_value(i,2)),
                           'update':iso(xlrd,h.cell(i,3),hist.datemode),'row':i+1})
    used={r['code'] for rows in by.values() for r in rows}
    lookup,level1={},{}
    for i in range(1,d.nrows):
        code,first,second,third=map(codes,d.row_values(i))
        if code in used and first: lookup.setdefault(code,set()).add(first)
        if code and first and not second and not third: level1.setdefault(first,set()).add(code)
    out=[{'symbol':s,**choose(by[s],lookup,level1)} for s in sorted(targets)]
    result={'asOf':'2025-12-31T15:00:00+08:00','sourceSha256':BOOKS,'symbols':out,
        'recordPresent':sum(r['recordPresent'] for r in out),
        'effectiveAccordingToDownloadedHistory':sum(r['effectiveAccordingToDownloadedHistory'] for r in out),
        'publicByDecisionCutoffProved':sum(r['publicByDecisionCutoffProved'] for r in out),
        'publishedProvenance':'Current official workbook has entry/update dates, no verified historical release provenance. Neither update date nor observed 2026 HTTP headers certify historical availability.',
        'admittedForFrozenDecision':False}
    save('projection.json',result)
    print(json.dumps({k:v for k,v in result.items() if k!='symbols'},ensure_ascii=False))
def fixture():
    key={'entry':'2025-10-01','update':'2025-10-01','row':2,'code':'X'}
    good=choose([key],{'X':{'行业甲'}},{'行业甲':{'10'}})
    assert good['effectiveAccordingToDownloadedHistory'] and not good['publicByDecisionCutoffProved']
    assert choose([key,{**key,'entry':'2026-01-01','code':'Y'}],{'X':{'行业甲'}},{})['sourceIndustryCode']=='X'
    assert not choose([key,{**key,'code':'Y'}],{'X':{'行业甲'}},{})['effectiveAccordingToDownloadedHistory']
    assert not choose([key],{'X':{'甲','乙'}},{})['effectiveAccordingToDownloadedHistory']
    assert not choose([key,{**key,'entry':None}],{'X':{'行业甲'}},{})['effectiveAccordingToDownloadedHistory']
    assert not choose([],{}, {})['recordPresent']
    print('PASS: effective-date control, future change, conflicting row, ambiguous dictionary, missing date and missing target')
if __name__=='__main__':
    if sys.argv[1:]==['relay']: relay()
    elif sys.argv[1:]==['headers']: header_scan()
    elif sys.argv[1:]==['projection']: projection()
    elif sys.argv[1:]==['fixture']: fixture()
    else: sys.exit(2)
