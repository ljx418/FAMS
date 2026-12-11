"""Four user-selected Sina completion URLs, isolated one-shot raw capture only."""
import hashlib
import json
import os
import sys
from pathlib import Path
from supplement_doc_capture import DocumentTLS

CONTRACT='docs/audits/qqq-research/125_SINA_SOURCE_COMPLETION_DELTA.md'
CONTRACT_SHA='b1e7dcfe44018aa780aab5a8d0f32c0fcac7663d2f3fc82e8890d02e212ebf8a'
URLS={
 'H001':'https://finance.sina.com.cn/us_stock/company/hisdata/klc_kl_QQQ.js',
 'H002':'https://finance.sina.com.cn/us_stock/company/hisdata/klc_kl_SPY.js',
 'F001':'https://finance.sina.com.cn/us_stock/company/reinstatement/QQQ_qfq.js',
 'F002':'https://finance.sina.com.cn/us_stock/company/reinstatement/SPY_qfq.js',
}
LIMIT=4*1024*1024
def sha(raw):return hashlib.sha256(raw).hexdigest()
def check(repo,work,batch):
    root=Path(work);receipt=json.loads((root/'receipt.json').read_text())
    if batch not in URLS or receipt['request']!={'id':batch,'url':URLS[batch]}:raise ValueError('fixed request')
    if sha((Path(repo)/CONTRACT).read_bytes())!=CONTRACT_SHA:raise ValueError('frozen contract')
    st=root.stat()
    if root.is_symlink() or receipt['nativeIdentity']!={'device':st.st_dev,'inode':st.st_ino}:raise ValueError('native identity')
    for rel,h in receipt['sources'].items():
        p=Path(repo)/rel
        if p.is_symlink() or sha(p.read_bytes())!=h:raise ValueError('snapshot identity')
    return receipt
def run(batch,fixture=False):
    root=Path('/work');receipt=check('/repo',root,batch)
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!=('qqq-sina-fixture-v1' if fixture else 'qqq-sina-relay-v1'):raise ValueError('isolated relay required')
    with (root/'.egress-consumed').open('x') as f:f.write(batch)
    request=receipt['request'];(root/'attempt.json').write_text(json.dumps(request))
    item={**request,'bytes':0,'sha256':sha(b''),'state':'consumed'};transport=None;chunks=None
    try:
        if fixture:status,headers,chunks=200,{'content-length':'2'},iter([b'[]'])
        else:
            transport=DocumentTLS([request]);status,headers,chunks=transport(request)
        item.update(httpStatus=status,headers={k:v for k,v in headers.items() if k in ('content-length','content-type','content-encoding','location')})
        h=hashlib.sha256()
        with (root/'response.raw').open('xb') as out:
            for chunk in chunks:
                part=chunk[:max(0,LIMIT-item['bytes'])];out.write(part);out.flush();os.fsync(out.fileno());h.update(part);item['bytes']+=len(part);item['sha256']=h.hexdigest()
                if len(chunk)>len(part):raise ValueError('body limit')
        if status!=200:raise ValueError('HTTP_'+str(status))
        if headers.get('content-encoding','identity').lower() not in ('identity',''):raise ValueError('compressed body')
        if 'content-length' in headers and (not headers['content-length'].isascii() or not headers['content-length'].isdecimal() or int(headers['content-length'])!=item['bytes']):raise ValueError('content length')
        item['state']='raw_bytes_captured_unqualified'
    except Exception as e:item.update(state='failed',error=type(e).__name__+': '+str(e))
    finally:
        if chunks is not None and hasattr(chunks,'close'):chunks.close()
        (root/'capture.json').write_text(json.dumps(item,indent=2)+'\n')
        (root/'transport-audit.json').write_text(json.dumps(transport.audit if transport else [],indent=2)+'\n')
    print(json.dumps(item));return 0 if item['state']=='raw_bytes_captured_unqualified' else 1
if __name__=='__main__':
    if len(sys.argv)!=3 or sys.argv[1]!='--batch':raise ValueError('fixed CLI')
    sys.exit(run(sys.argv[2],os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-sina-fixture-v1'))
