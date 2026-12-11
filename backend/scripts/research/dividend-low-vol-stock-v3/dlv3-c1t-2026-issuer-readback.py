"""Byte relay for four sealed PDFs; open and extract only in the offline research sandbox."""
import base64,hashlib,io,json,os,re,sys
from pathlib import Path
CAPTURE=Path('/home/administrator/.local/share/fams-research/jobs/c1t-first-slice-issuer-originals-20261122')
PYPDF=Path('/home/administrator/.local/lib/python3.12/site-packages/pypdf')
WORK=Path('/work')
PINS={
'000100': (2135610,'d80434c26681f345dc4952c3f555d7825fe9bce7ac7bbdae9febee65e4a95621'),
'002460': (7226804,'74db32844c877e0d88828612f3060108efc504d5a6f2169da3b38198847ae5c9'),
'600460': (1554343,'35f431c60d89604f381c470b1e1aa392b4533af12b08c8e14aba1a651ec8285f'),
'601238': (15597995,'18ac53b1b5f430bfba34249bf26cfc5ed8025e84150c318447c8e03fa9be0c1f')}
LIB_HASH='2a0832cd96b1563b126260cf6b6de0cf25612ae0eb1990c47f73b81d34d46e52'
LIB_COUNT=55
def sha(b):return hashlib.sha256(b).hexdigest()
def require(b,m):
    if not b:raise ValueError(m)
def lib_digest(data):
    require(len(data)==LIB_COUNT,'LIB_FILE_COUNT')
    for path in data:
        require(re.fullmatch(r'(?:[a-zA-Z0-9_]+/)*[a-zA-Z0-9_]+\.py',path),'LIB_PATH')
    return sha(''.join(p+'\t'+sha(data[p])+'\n' for p in sorted(data)).encode())
def put(name,value):
    with (WORK/name).open('xb') as f:
        b=(json.dumps(value,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
        f.write(b);f.flush();os.fsync(f.fileno())
def relay(focus=False):
    files={p.relative_to(PYPDF).as_posix():p.read_bytes() for p in PYPDF.rglob('*.py') if p.is_file() and not p.is_symlink()}
    require(lib_digest(files)==LIB_HASH,'LIB_HASH')
    print(json.dumps({p:base64.b64encode(b).decode() for p,b in files.items()}),flush=True)
    for s,(n,h) in PINS.items():
        if focus and s!='000100':continue
        p=CAPTURE/(s+'.body')
        require(not p.is_symlink() and p.stat().st_size==n,'PDF_SIZE')
        raw=p.read_bytes();require(len(raw)==n and sha(raw)==h,'PDF_HASH')
        print(json.dumps([s,base64.b64encode(raw).decode()]),flush=True)
def read_line(limit):
    b=sys.stdin.buffer.readline(limit+1)
    require(len(b)<=limit and b.endswith(b'\n'),'FRAME_LIMIT')
    return json.loads(b)
def artifact(snippet):
    return re.sub(r'[\u0000-\u001f]+',' ',snippet).strip()
def inspect(focus=False):
    require(not Path('/repo/backend/prisma').exists() and not Path('/repo/backend/data/gpt-audit').exists(),'ISOLATION')
    pkg={p:base64.b64decode(b,validate=True) for p,b in read_line(3*1024*1024).items()}
    require(lib_digest(pkg)==LIB_HASH,'LIB_PIN')
    for p,b in pkg.items():
        target=WORK/'pypdf'/p
        target.parent.mkdir(parents=True,exist_ok=True)
        with target.open('xb') as f:f.write(b)
    sys.path.insert(0,str(WORK))
    from pypdf import PdfReader, __version__
    require(__version__=='6.14.2','LIB_VERSION')
    out={}
    for expected,(n,h) in PINS.items():
        if focus and expected!='000100':continue
        s,encoded=read_line((n+2)//3*4+128)
        require(s==expected,'PDF_ORDER')
        b=base64.b64decode(encoded,validate=True)
        require(len(b)==n and sha(b)==h,'PDF_PIN')
        reader=PdfReader(io.BytesIO(b),strict=False)
        require(not reader.is_encrypted and 100<=len(reader.pages)<=600,'PDF_CONTAINER')
        selected=[]
        for ix,page in enumerate(reader.pages):
            if focus and ix+1!=99:continue
            raw=page.extract_text(extraction_mode='layout') or ''
            ls=[artifact(x) for x in raw.splitlines() if artifact(x)]
            relevant=[]
            for k,l in enumerate(ls):
                compact=re.sub(r'\s+','',l)
                keys=('归属于上市公司股东的净利润','归属于母公司股东的净利润','归属于母公司所有者的净利润',
                      '合并利润表','股本总数','总股本','股份总数','净利润（净亏损','净利润(净亏损')
                if (focus and ('净利润' in compact or '净亏损' in compact)) or any(x in compact for x in keys) or (len(compact)<110 and
                    any(x in compact for x in ('主要会计数据','分季度主要财务指标','报告期内股份总数',
                    '净利润（亏损','净利润(亏损','实收资本（或股本）','股份变动情况表','普通股股份总数'))):
                    relevant.append({'line':k+1,'context':ls[max(0,k-1):k+3]})
            if ix<2 or relevant:
                selected.append({'pdfPage':ix+1,'coverSnippet':ls[:13] if ix<2 else [],'evidenceLines':relevant})
        out[s]={'sha256':h,'pageCount':len(reader.pages),'selectedPages':len(selected),'pages':selected}
        print(s,len(reader.pages),len(selected),flush=True)
    require(not sys.stdin.buffer.read(1),'EXTRA_INPUT')
    put('issuer-document-evidence.json',out)
    put('readback-summary.json',{s:{k:v for k,v in d.items() if k!='pages'} for s,d in out.items()})
    print('PASS pinned original(s) parsed; no source re-dispatch',flush=True)
if __name__=='__main__':
    if sys.argv[1:]==['relay']:relay()
    elif sys.argv[1:]==['inspect']:inspect()
    elif sys.argv[1:]==['relay-tcl-page99']:relay(focus=True)
    elif sys.argv[1:]==['inspect-tcl-page99']:inspect(focus=True)
    else:sys.exit(2)
