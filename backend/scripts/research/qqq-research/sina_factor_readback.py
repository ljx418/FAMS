"""Offline factor schema evidence. Never applies factors or accepts nominal prices."""
import ast
import hashlib
import json
import re
from datetime import date
from pathlib import Path

EXPECTED={'QQQ':'6d0e80da5ff040f7aa6d9ecbbaded969df70cc61d3cbb67580a849fef67d34fb',
          'SPY':'65bf74a44abd2538cdb5858c95abcfba32ce1cabb549bdd847573e82ae46d61d'}
def main():
    result={}
    for symbol,h in EXPECTED.items():
        raw=Path('/work/input/'+symbol+'.factor.raw').read_bytes()
        if hashlib.sha256(raw).hexdigest()!=h:raise ValueError('factor raw hash')
        text=raw.decode('ascii');first=text.splitlines()[0]
        m=re.fullmatch(r'\s*var\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=\s*(\{.*\})\s*;?\s*',first)
        if not m:
            result[symbol]={'state':'UNSUPPORTED_FACTOR_WRAPPER','sha256':h,'bytes':len(raw),'nominalExecutionQualified':False};continue
        obj=ast.literal_eval(m[1])
        rows=obj.get('data') if isinstance(obj,dict) else None
        if not isinstance(rows,list):raise ValueError('factor rows')
        dates=[]
        for row in rows:
            if not isinstance(row,dict) or not isinstance(row.get('d'),str):raise ValueError('factor schema')
            d=row['d']
            if date.fromisoformat(d).isoformat()!=d:raise ValueError('factor date')
            if '1999-01-01'<=d<='2015-12-31':dates.append(d)
        result[symbol]={'state':'FACTOR_SCHEMA_ONLY','sha256':h,'bytes':len(raw),'rowCount':len(rows),
            'developmentFactorDateRange':{'start':min(dates) if dates else None,'end':max(dates) if dates else None},
            'sourceFields':sorted(set(k for row in rows for k in row)),'factorsApplied':False,
            'independentNominalAnchor':False,'nominalExecutionQualified':False}
    Path('/work/factor-readback.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
if __name__=='__main__':main()
