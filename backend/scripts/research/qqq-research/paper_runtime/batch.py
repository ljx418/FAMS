"""720 raw captures -> exact replayable input batch, no network or credentials."""
import json,hashlib,base64
from core import canonical,need,strict_json
def assemble(plan,captures,synthetic=False):
 need(plan['requests'] and set(captures)=={r['id'] for r in plan['requests']},'CAPTURE_SET')
 synthetic=synthetic or any(c['result'].get('syntheticOnly',False) for c in captures.values())
 batch={'schema':'QQQ-PAPER-RUNTIME-BATCH-v1','parentDataVersion':plan['parentDataVersion'],'requests':plan['requests'],'responses':{},'syntheticOnly':synthetic,'halted429':False}
 for req in plan['requests']:
  c=captures[req['id']];result=c['result'];raw=base64.b64decode(c['rawBodyBase64'],validate=True)
  if result.get('halted429') or result.get('httpStatus')==429:raise RuntimeError('HALTED429_WAITING_HUMAN')
  need(result['request']==req and result['state']=='RAW_CAPTURED_UNQUALIFIED' and result['httpStatus']==200,'CAPTURE_REQUEST_IDENTITY')
  need(result['receivedBytes']==len(raw)<=req['maxBytes'] and hashlib.sha256(raw).hexdigest()==result['rawSHA256'],'CAPTURE_BODY_HASH')
  body=strict_json(raw);batch['responses'][req['id']]={'request':req,'httpStatus':200,'body':body,'canonicalBodySHA256':hashlib.sha256(canonical(body)).hexdigest(),'rawBodyBase64':c['rawBodyBase64'],'wireBodySHA256':result['rawSHA256'],'captureResultSHA256':hashlib.sha256(canonical(result)).hexdigest(),'sourceSyntheticOnly':c['result'].get('syntheticOnly',False)}
 return batch
