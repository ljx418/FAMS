"""Offline verification of the exact source/build and cumulative live capability."""
from __future__ import annotations
import hashlib,json,os,re,stat
PUBLIC_HOST='public-api.baostock.com'
PUBLIC_PORT=10030
BINDING_FIELDS=('sourceSha256','buildSha256','planSha256','softwareManifestSha256','jobId','host','port','ledgerHead','cumulativeWire','cumulativeDns','nativeDevice','nativeInode')
RECEIPT_FIELDS=('schemaVersion','stageId','attempt','authorised','issuedAt','issuedBy','binding','predecessorReceiptSha256')
class ReceiptRefusal(Exception):pass

def canonical(x):return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':'))
def regular(path):
    st=os.lstat(path)
    if not stat.S_ISREG(st.st_mode) or st.st_nlink!=1:raise ReceiptRefusal('closure_file_alias:'+path)
    return st

def digest_of_file(path):
    regular(path);digest=hashlib.sha256()
    with open(path,'rb') as handle:
        while block:=handle.read(65536):digest.update(block)
    return digest.hexdigest()
def require_digest(path,expected,what):
    if not re.fullmatch('[a-f0-9]{64}',str(expected)):raise ReceiptRefusal('missing_digest:'+what)
    try:actual=digest_of_file(path)
    except OSError as error:raise ReceiptRefusal('missing_'+what) from error
    if actual!=expected:raise ReceiptRefusal('digest_mismatch:'+what)
def safe(base,relative):
    if not isinstance(relative,str) or relative.startswith('/') or any(x in ('','.','..') for x in relative.split('/')):raise ReceiptRefusal('unsafe_closure_path')
    at=base
    for part in relative.split('/'):
        at=os.path.join(at,part)
        if os.path.islink(at):raise ReceiptRefusal('closure_symlink')
    return at

def verify_source_closure(freeze_path,repo='/repo',job_root='/work/phase31c'):
    freeze=json.load(open(freeze_path,encoding='utf-8'))
    if freeze.get('stageId')!='PHASE31C-DIAGNOSTIC-ACQUISITION' or freeze.get('owner')!='Codex' or freeze.get('attempt')!='CODEX_FIX':raise ReceiptRefusal('source_authority')
    total=0
    for name,prefix in [('sources',repo+'/backend'),('rootFiles',repo),('buildInputs',repo+'/backend'),('buildOutputs',job_root),('supportInputs',repo)]:
        entries=freeze.get(name)
        if not isinstance(entries,list) or not entries:raise ReceiptRefusal('incomplete_closure:'+name)
        seen=set()
        for entry in entries:
            if set(entry)!=set(('path','bytes','sha256')) or entry['path'] in seen:raise ReceiptRefusal('closure_entry_shape')
            seen.add(entry['path']);path=safe(prefix,entry['path'])
            require_digest(path,entry['sha256'],name+':'+entry['path'])
            if regular(path).st_size!=entry['bytes']:raise ReceiptRefusal('closure_size')
            total+=1
    return total

def ledger_state(path):
    head='0'*64;seq=0;wire=0;dns=0;history={head:(0,0)}
    if not os.path.exists(path):return head,wire,dns,history
    with open(path,encoding='utf-8') as handle:
        for line in handle:
            if len(line.encode())>1048576 or not line.endswith('\n'):raise ReceiptRefusal('ledger_truncated_or_oversize')
            row=json.loads(line);seq+=1
            body={k:row[k] for k in ('payload','prevHash','seq','type')}
            if row['seq']!=seq or row['prevHash']!=head or hashlib.sha256(canonical(body).encode()).hexdigest()!=row['recordHash']:raise ReceiptRefusal('ledger_chain')
            if row['type']=='WIRE_RESERVATION' and row['payload']['namespace']=='public':wire+=1
            if row['type']=='DNS_RESERVATION' and row['payload']['namespace']=='public':dns+=1
            head=row['recordHash'];history[head]=(wire,dns)
    return head,wire,dns,history

def verify_receipt(receipt_path,*,plan_path,source_freeze_path,build_manifest_path,software_manifest_path,job_id,host=PUBLIC_HOST,port=PUBLIC_PORT,repo='/repo',job_root='/work/phase31c'):
    if not receipt_path or not os.path.exists(receipt_path):raise ReceiptRefusal('LIVE_ACTIVATION_REQUIRED')
    regular(receipt_path);r=json.load(open(receipt_path,encoding='utf-8'))
    if set(r)!=set(RECEIPT_FIELDS) or r.get('schemaVersion')!='phase31c.live-receipt.v2' or r.get('stageId')!='PHASE31C-DIAGNOSTIC-ACQUISITION' or r.get('attempt')!='CODEX_FIX' or r.get('issuedBy')!='Codex' or r.get('authorised') is not True:raise ReceiptRefusal('receipt_authority_or_schema')
    b=r.get('binding')
    if not isinstance(b,dict) or set(b)!=set(BINDING_FIELDS):raise ReceiptRefusal('receipt_binding_schema')
    if b['host']!=host or b['port']!=port or b['jobId']!=job_id:raise ReceiptRefusal('receipt_destination_or_job')
    for key in ('nativeDevice','nativeInode'):
        actual=os.environ.get('PHASE31C_NATIVE_'+('DEVICE' if key=='nativeDevice' else 'INODE'),'')
        if not re.fullmatch(r'(0|[1-9][0-9]*)',str(b[key])) or b[key]!=actual:raise ReceiptRefusal('receipt_native_identity:'+key)
    for path,key in [(plan_path,'planSha256'),(build_manifest_path,'buildSha256'),(software_manifest_path,'softwareManifestSha256'),(source_freeze_path,'sourceSha256')]:require_digest(path,b[key],key)
    previous=r['predecessorReceiptSha256']
    if previous is not None:
        if not re.fullmatch('[a-f0-9]{64}',str(previous)):raise ReceiptRefusal('predecessor_digest')
        old_path=os.path.join(job_root,'runtime/capabilities',previous+'.json');require_digest(old_path,previous,'predecessor_receipt')
        old=json.load(open(old_path,encoding='utf-8'));old_binding=old['binding']
        if old.get('issuedBy')!='Codex' or old.get('authorised') is not True:raise ReceiptRefusal('predecessor_authority')
        for key in ['jobId','host','port','nativeDevice','nativeInode','planSha256','softwareManifestSha256']:
            if old_binding[key]!=b[key]:raise ReceiptRefusal('successor_invariant_drift:'+key)
        if b['cumulativeWire']<old_binding['cumulativeWire'] or b['cumulativeDns']<old_binding['cumulativeDns']:raise ReceiptRefusal('successor_refund')
    count=verify_source_closure(source_freeze_path,repo,job_root)
    freeze=json.load(open(source_freeze_path,encoding='utf-8'));build=json.load(open(build_manifest_path,encoding='utf-8'))
    if freeze['buildInputs']!=build['inputs'] or freeze['buildOutputs']!=build['outputs'] or freeze['planSha256']!=b['planSha256'] or freeze['softwareManifestSha256']!=b['softwareManifestSha256']:raise ReceiptRefusal('closure_manifest_disagreement')
    _,wire,dns,history=ledger_state(os.path.join(job_root,'evidence/capture-ledger.jsonl'))
    if b['ledgerHead'] not in history or history[b['ledgerHead']]!=(b['cumulativeWire'],b['cumulativeDns']) or wire>10000 or dns>32:raise ReceiptRefusal('receipt_cumulative_ledger_binding')
    if previous is not None and old_binding['ledgerHead'] not in history:raise ReceiptRefusal('predecessor_ledger_not_preserved')
    return {'ok':True,'sourceCount':count,**b,'currentWire':wire,'currentDns':dns}

def verify_successor_receipt(receipt_path,*,previous_job_id,previous_ledger_head,previous_cumulative_wire,previous_cumulative_dns,previous_inode,source_freeze_path,build_manifest_path,plan_path,software_manifest_path):
    result=verify_receipt(receipt_path,plan_path=plan_path,source_freeze_path=source_freeze_path,build_manifest_path=build_manifest_path,software_manifest_path=software_manifest_path,job_id=previous_job_id)
    r=json.load(open(receipt_path,encoding='utf-8'))
    if r['predecessorReceiptSha256'] is None or result['ledgerHead']!=previous_ledger_head or result['cumulativeWire']!=previous_cumulative_wire or result['cumulativeDns']!=previous_cumulative_dns or result['nativeInode']!=previous_inode:raise ReceiptRefusal('successor_does_not_bind_exact_previous_state')
    return result


def forensic_plan():
    path='/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/199_PHASE_3_1C_EVIDENCE_FIRST_CAPTURE_PLAN.json'
    require_digest(path,'2843c065421b8b6cd97fcc117621c12d2648ebb308a4d61b964968c37eee14be','forensic_plan')
    return json.load(open(path,encoding='utf-8'))

def verify_forensic_capability(receipt_path,job_root='/work/phase31c'):
    plan=forensic_plan();gate=json.load(open(job_root+'/runtime/source-gate.json',encoding='utf-8'))
    if gate.get('purpose')!='RAW_QUARANTINED_ONLY' or gate.get('allowedPhase')!='forensics' or gate.get('forensicPlanSha256')!='2843c065421b8b6cd97fcc117621c12d2648ebb308a4d61b964968c37eee14be' or gate.get('allowedLogicalIds')!=plan['freshDataLogicalIds']+plan['freshSessionControls'] or gate.get('stopAtWire')!=37 or gate.get('stopAtDns')!=6 or gate.get('liveReceiptSha256')!=digest_of_file(receipt_path):raise ReceiptRefusal('forensic_capability_scope')
    return plan


def quarantine_pages(root,allowed,namespace):
    evidence=os.path.join(root,'evidence');ledger=os.path.join(evidence,'capture-ledger.jsonl')
    ledger_state(ledger);frames={}
    if not os.path.isfile(ledger):return frames
    for line in open(ledger,encoding='utf-8'):
        row=json.loads(line);v=row['payload']
        if row['type']!='RAW_CAPTURED' or v.get('namespace')!=namespace or v.get('outcome')!='QUARANTINED' or v['logicalId'] not in allowed:continue
        report=v['relayReport']
        if not isinstance(v['page'],int) or not 1<=v['page']<=2:raise ReceiptRefusal('quarantine_page_boundary')
        for kind in ['request','response']:
            rel=report['responsePath'].replace('--response.bin','--request.bin') if kind=='request' else report['responsePath']
            path=safe(evidence,rel);require_digest(path,v[kind+'Sha256'],'quarantine_'+kind)
            if regular(path).st_size!=v[kind+'Bytes']:raise ReceiptRefusal('quarantine_size_mismatch')
        transport=safe(evidence,report['transportPath']);regular(transport)
        if open(transport,encoding='utf-8').read().strip()!=canonical(v):raise ReceiptRefusal('quarantine_transport_mismatch')
        prior=frames.setdefault(v['logicalId'],{}).get(v['page'])
        if prior and prior['responseSha256']!=v['responseSha256']:raise ReceiptRefusal('quarantine_conflicting_page')
        frames[v['logicalId']][v['page']]=v
    return frames


def verify_full_diagnostic_capability(receipt_path,job_root='/work/phase31c'):
    gate=json.load(open(job_root+'/runtime/source-gate.json',encoding='utf-8'))
    if gate.get('owner')!='Codex' or gate.get('verdict')!='PRIVATE_SOURCE_GATE_ACCEPTED' or gate.get('purpose')!='FULL_POOL_DIAGNOSTIC_V1_4' or gate.get('contractSha256')!='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c' or gate.get('stopAtWire')!=10000 or gate.get('stopAtDns')!=32 or gate.get('liveReceiptSha256')!=digest_of_file(receipt_path):raise ReceiptRefusal('full_diagnostic_capability_scope')
    return gate
