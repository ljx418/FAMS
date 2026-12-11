"""Sealed provider frame decode.

Verbatim copy of the pure decode functions of
``backend/scripts/research/policy-cycle-leader/feasibility/baostock_sample.py``
(pinned by input manifest 1366, file sha256
9888aab92d1bda834563f4e2e07ff74e72b751411571bc4bdd83e89cc56b43f5).

The copied regions below are byte identical to the original file.  The header
format, the CRC check and the request echo validation are unchanged.  Only the
strictly pure helpers that ``decode`` needs were copied; nothing of the
original module's main flow, network path or settlement logic was copied and
the original module is never imported at run time.

See PROVENANCE.json next to this file for the byte level record.
"""
import hashlib
import json
import re
import zlib

SEP = '\x01'
TERM = b'<![CDATA[]]>\n'


def need(ok, reason):
    if not ok: raise ValueError(reason)


def sha(raw): return hashlib.sha256(raw).hexdigest()



def pairs(items):
    out = {}
    for k,v in items:
        need(k not in out, 'duplicate_json_key'); out[k] = v
    return out


def parse(raw): return json.loads(raw, object_pairs_hook=pairs,
    parse_constant=lambda x: (_ for _ in ()).throw(ValueError('nonfinite_json')))



def decode(raw,f):
    need(len(raw)<=2097152 and raw.endswith(TERM),'response_bound_terminator')
    head=raw[:21];need(head.isascii(),'header_ascii');parts=head.decode().split(SEP)
    need(len(parts)==3 and parts[0]=='00.9.10' and re.fullmatch('[0-9]{10}',parts[2]),'header_version_length')
    need(parts[1] in (f['responseType'],'04'),'response_type')
    text=raw[21:-len(TERM)].decode('utf8');n=int(parts[2]);need(len(text)>=n,'body_length')
    body=text[:n];suffix=text[n:]
    if suffix:
        need(re.fullmatch('\x01(0|[1-9][0-9]{0,9})',suffix) is not None,'crc_suffix_or_second_frame')
        crc=int(suffix[1:]);need(crc<=0xffffffff and crc==(zlib.crc32(head+body.encode())&0xffffffff),'crc_mismatch')
    a=body.split(SEP);need(len(a)>=2,'error_fields')
    if a[0]!='0': return {'errorCode':a[0],'errorMessage':a[1],'fields':[],'rows':[]}
    need(parts[1]==f['responseType'] and len(a)>=4 and a[2:4]==[f['method'],'anonymous'],'method_user_echo')
    if f['method'] in ('login','logout'):
        return {'errorCode':'0','fields':[],'rows':[],'extraSessionSegments':a[4:]}
    fi=f['fieldIndex'];need(len(a)==fi+1 and a[4]=='1','response_dimensions_page')
    need(re.fullmatch('[1-9][0-9]{0,4}',a[5]) is not None and int(a[5])<=10000,'per_page_echo')
    need(a[7:fi]==f['arguments'],'argument_echo')
    raw_fields=a[fi].split(',') if a[fi] else []
    fields=[x.strip() for x in raw_fields]
    need(fields and all(x and x.strip()==x for x in fields) and len(set(fields))==len(fields),'unique_field_set')
    record=parse(a[6]);need(isinstance(record,dict) and set(record)=={'record'} and isinstance(record['record'],list),'record_schema')
    rows=record['record'];need(len(rows)<=int(a[5]),'row_count_page')
    need(all(isinstance(r,list) and len(r)==len(fields) and all(type(v) in (str,int,float,type(None)) for v in r) for r in rows),'row_dimension')
    return {'errorCode':'0','fields':fields,'rows':rows,'observedPerPage':a[5],'rawFields':raw_fields}


