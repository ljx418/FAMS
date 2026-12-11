"""Immutable development-only inputs; reuse the accepted G2 projector."""
import json, hashlib, importlib.util
from pathlib import Path
from datetime import date
from decimal import Decimal, InvalidOperation

def need(ok, why):
    if not ok: raise ValueError(why)
def sha(b): return hashlib.sha256(b).hexdigest()
def enc(v): return (json.dumps(v,sort_keys=True,ensure_ascii=False,allow_nan=False,indent=2)+'\n').encode()
def lines(rows): return b''.join((json.dumps(r,sort_keys=True,ensure_ascii=False,allow_nan=False)+'\n').encode() for r in rows)
def readlines(b): return [json.loads(x) for x in b.splitlines() if x]
def positive(v):
    try:
        d=Decimal(str(v)); return d if d.is_finite() and d>0 else None
    except (InvalidOperation,ValueError): return None

def load(raws, ledger, mode):
    need(set(raws)==set(ledger['inputs']), 'INPUT_SET')
    for n,b in raws.items():
        v=ledger['inputs'][n]; need(len(b)==v['bytes'] and sha(b)==v['sha256'],'INPUT_HASH:'+n)
    spec=importlib.util.spec_from_file_location('accepted_g2_projector', '/repo/'+ledger['acceptedG2Projector']['path'].split('/financial-asset-manager/')[1])
    need(sha(Path(spec.origin).read_bytes())==ledger['acceptedG2Projector']['sha256'],'PROJECTOR_HASH')
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    parent={n[4:]:b for n,b in raws.items() if n.startswith('raw/')}
    ids={n[4:]:v for n,v in ledger['inputs'].items() if n.startswith('raw/')}
    sources=mod.project_sources(parent,ids)
    for k,rs in sources.items():
        need(rs==readlines(raws['accepted/sources/'+k+'.oc.jsonl']),'G2_EXACT_SET:'+k)
        for r in rs:
            d=r['date'];need(date.fromisoformat(d).isoformat()==d and ('1999-03-10' if r['symbol']=='QQQ' else '1999-01-01')<=d<='2015-12-31','DEVELOPMENT_DATE')
    cal=readlines(raws['accepted/calendar/development.jsonl']); dates=[r['date'] for r in cal]
    need(dates==sorted(set(dates)) and all('1999-01-01'<=d<='2015-12-31' for d in dates),'CALENDAR')
    actions=readlines(raws['accepted/actions/catalog.jsonl']);seen=set()
    for a in actions:
        need(a['id'] not in seen,'DUPLICATE_ACTION');seen.add(a['id'])
        sr=a['source_record'];need(sr==json.loads(raws['raw/actions.json'])['rows'][a['json_rows_index']],'ACTION_EXACT')
    plans=readlines(raws['accepted/accounts/preflight.jsonl'])
    if mode=='minimal':
        lo,hi='2014-01-02','2014-02-28'
        sources={k:[r for r in rs if lo<=r['date']<=hi] for k,rs in sources.items()}
        cal=[r for r in cal if lo<=r['date']<=hi]
        actions=[a for a in actions if isinstance(a['source_record'].get('exDate'),str) and lo<=a['source_record']['exDate']<=hi]
        plans=[]
    else: lo,hi='1999-01-01','2015-12-31'
    return {'sources':sources,'calendar':cal,'actions':actions,'plans':plans,'scope':{'mode':mode,'first':lo,'last':hi,'originalFullWindowEvaluated':mode=='full'}}
