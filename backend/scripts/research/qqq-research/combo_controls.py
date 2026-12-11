"""Pure fixed-receipt controls in the offline research sandbox."""
import copy
import json
from pathlib import Path
from combo_capture import check, fixed

def main():
    root=Path('/work/check');root.mkdir();st=root.stat()
    receipt=json.loads(Path('/work/input/receipt.json').read_text())
    receipt['nativeIdentity']={'device':st.st_dev,'inode':st.st_ino}
    def write(value):(root/'receipt.json').write_text(json.dumps(value))
    write(receipt);assert check('/repo',root,'S001')==receipt
    plans=fixed('/repo');assert len(plans)==5
    assert all(r['maxBodyBytes']==2097152 for k,r in plans.items() if k.startswith('M'))
    assert all(r['maxBodyBytes']==4194304 for k,r in plans.items() if k.startswith('S'))
    cases=[]
    for name,change in [('source_hash',lambda r:r['sources'].__setitem__('backend/scripts/research/qqq-research/combo_capture.py','0'*64)),
                        ('native_identity',lambda r:r['nativeIdentity'].__setitem__('inode',-1)),
                        ('unlisted_host',lambda r:r['request'].__setitem__('url','https://example.com')),
                        ('larger_body_limit',lambda r:r['request'].__setitem__('maxBodyBytes',8388608))]:
        value=copy.deepcopy(receipt);change(value);write(value)
        try:check('/repo',root,'S001')
        except ValueError:cases.append(name)
        else:raise AssertionError(name)
    Path('/work/controls.json').write_text(json.dumps({'status':'PASS','positive':1,'negative':cases},indent=2)+'\n')
    print('combo fixed plan/native/hash/host/body controls PASS')
if __name__=='__main__':main()
