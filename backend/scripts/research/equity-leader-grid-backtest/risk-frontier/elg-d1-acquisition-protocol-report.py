"""Offline protocol evidence only; bounded stdin, no sockets or durable output."""
import sys,json,base64,zlib,hashlib,re
payload=json.loads(sys.stdin.buffer.read(64*1024*1024+1));out=[]
for entry in payload['frames']:
    raw=base64.b64decode(entry['raw']);assert len(raw)<=8388608 and hashlib.sha256(raw).hexdigest()==entry['sha256']
    assert raw[-13:]==b'<![CDATA[]]>\n';head=raw[:21];h=head.decode('ascii').split('\x01');n=int(h[2]);data=raw[21:-13]
    if h[1]=='96':
        wire=data[:n];engine=zlib.decompressobj();body=engine.decompress(wire,16777217);assert engine.eof and not engine.unconsumed_tail and not engine.unused_data and len(body)<=16777216
    else:
        text=data.decode('utf-8');wire=text[:n].encode('utf-8');body=wire
    text=body.decode('utf-8');suffix=data[len(wire):];parts=text.split('\x01');m=re.fullmatch(rb'\x01(0|[1-9][0-9]{0,9})(\n)?',suffix)
    crc=int(m[1]) if m else None
    headers={'wire':head+wire,'decoded_same_header':head+body,'decoded_original_length':head[:11]+str(len(text)).zfill(10).encode()+body,'body_only':body}
    headers.update({'decoded_same_header_plus_LF':head+body+b'\n','decoded_length_plus_LF':head[:11]+str(len(text)+1).zfill(10).encode()+body+b'\n','decoded_length_with_LF_but_excluding_LF':head[:11]+str(len(text)+1).zfill(10).encode()+body,'decoded_original_length_plus_LF':head[:11]+str(len(text)).zfill(10).encode()+body+b'\n'})
    values={k:zlib.crc32(v)&0xffffffff for k,v in headers.items()}
    record=json.loads(parts[6]) if len(parts)>6 and parts[6].strip() else {'record':[]};rows=record.get('record',[])
    sdk=payload['sdk'].get(entry['id']);cells={type(c).__name__ for row in rows for c in row}
    out.append({'logicalId':entry['id'],'page':entry['page'],'outcome':entry['outcome'],'rawSha256':entry['sha256'],'bytes':len(raw),'responseType':h[1],'announcedLength':n,'wireBodyBytes':len(wire),'bodyBytes':len(body),'bodyCodepoints':len(text),'suffixHex':suffix.hex(),'suffixCrc':crc,'suffixLf':bool(m and m[2]),'crcModels':values,'matchingCrcModels':[k for k,v in values.items() if crc is not None and v==crc],'bodyTail':repr(body[-80:]),'serverStatus':parts[:3],'rows':len(rows),'cellTypes':sorted(cells),'sdk':sdk,'sdkRowsHashMatches':sdk is None or (len(rows)==sdk['rows'] and hashlib.sha256(b''.join((json.dumps(row,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n').encode() for row in rows)).hexdigest()==sdk['sdkRowSha256']),'columnSegments':[{'index':i,'value':v[:250]} for i,v in enumerate(parts) if i!=6 and i>=7 and v.strip()]})
print(json.dumps({'schemaVersion':'phase31c.actual-protocol-evidence.v1','frames':out,'frameCount':len(out),'fixedDataIds':payload['fixedDataIds'],'networkRequests':0,'economicCalculations':0,'sdkNativeSourceSha256':'248591168ad087fb9c91b64e8c909608082528ecbecf25541dcbce0fe9cfcd25','normalizationOrPromotion':False},sort_keys=True))
