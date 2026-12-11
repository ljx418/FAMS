"""Trusted fixed topology bootstrap. No SDK, business modules or provider sockets.

The controller is born in a different PID/mount/network namespace. This supervisor
can only start the fixed relay and (offline mode only) the private protocol fixture.
It accepts descriptors, never executable names, shell text, hosts or file paths.
"""
from __future__ import annotations
import array
import json
import os
import select
import socket
import subprocess
import sys

HERE=os.path.dirname(os.path.abspath(__file__))
SUPERVISOR='/repo/scripts/research-acquisition-supervisor.py'

def stop(process):
    if process.poll() is None:
        process.terminate()
        try: process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            process.kill();process.wait(timeout=2)

def inside(fd,arguments):
    subprocess.run(['mount','--make-rprivate','/'],check=True)
    subprocess.run(['mount','-t','proc','-o','nosuid,nodev,noexec','proc','/proc'],check=True)
    subprocess.run(['/usr/sbin/ip','link','set','lo','up'],check=True)
    os.set_inheritable(fd,True)
    os.environ['PHASE31C_EGRESS_FD']=str(fd)
    os.execv(sys.executable,[sys.executable,'-I','-S','-B',HERE+'/elg-d1-acquisition-pipeline.py',*arguments])

def kernel_probes():
    # Only an offline fixture topology can exercise relaxed egress.
    if os.environ['PHASE31C_MODE']!='fixture':raise RuntimeError('public_kernel_probe_forbidden')
    sentinel=socket.socket();sentinel.bind(('127.0.0.1',0));sentinel.listen(16);port=sentinel.getsockname()[1]
    with open('/tmp/egress-private-sentinel','x') as f:f.write('must not be visible in child mounts')
    results={}
    try:
        for name,kind,expected,sdk in [('sdk','broker','no',True),('normalizer','producer','no',False),('relay','relay','yes',False),('relaxed','relay','no',False)]:
            command=[sys.executable,SUPERVISOR,'--role','probe-'+name,'--kind',kind,'--job','/work','--repo','/repo','--accepted','/accepted-a','--',sys.executable,'-I','-S','-B',HERE+'/elg-d1-acquisition-probe.py','--port',str(port),'--expect-reachable',expected]
            if sdk:command+=['--sdk']
            env={**os.environ,'PHASE31C_ROLE_REPO':json.dumps(['backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-probe.py']),'PHASE31C_ROLE_VIEWS':'[]','PHASE31C_ROLE_ENV':'{}'}
            done=subprocess.run(command,env=env,capture_output=True,timeout=20)
            results[name]={'exitCode':done.returncode,'report':json.loads(done.stdout.splitlines()[-1]) if done.stdout else {},'stderr':done.stderr.decode()[-1000:]}
        return {'ok':all(results[n]['exitCode']==0 for n in ['sdk','normalizer','relay']) and results['relaxed']['exitCode']==1,'results':results}
    finally:sentinel.close();os.unlink('/tmp/egress-private-sentinel')

def public_relay_views():
    # Exact read-only capability chain required by the shared receipt verifier.
    views=[{'path':p,'mode':'ro'} for p in ['seals/source-freeze.json','reports/build-manifest.json','runtime/live-receipt.json','runtime/capabilities','build','evidence']]
    if os.path.isfile('/work/phase31c/runtime/source-gate.json'):views.append({'path':'runtime/source-gate.json','mode':'ro'})
    freeze=json.load(open('/work/phase31c/seals/source-freeze.json'))
    views.append({'path':'/repo','source':'/work/phase31c/'+freeze['snapshotPrefix'],'mode':'ro'})
    return views

def main():
    if sys.argv[1:2]==['--controller']:
        inside(int(sys.argv[2]),sys.argv[3:]);return 1
    mode=os.environ['PHASE31C_MODE']
    forensics='--phase' in sys.argv and sys.argv[sys.argv.index('--phase')+1]=='forensics'
    if mode not in ('fixture','public-provider'):raise RuntimeError('egress_mode')
    parent,child=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
    command=['unshare','--mount','--net','--pid','--fork','--kill-child=KILL',sys.executable,'-I','-S','-B',__file__,'--controller',str(child.fileno()),*sys.argv[1:]]
    controller=subprocess.Popen(command,pass_fds=(child.fileno(),))
    child.close();roles={}
    try:
        while controller.poll() is None:
            if not select.select([parent],[],[],0.2)[0]:continue
            data,ancillary,flags,_=parent.recvmsg(4096,socket.CMSG_SPACE(4*8))
            if not data:break
            descriptors=[]
            for level,kind,payload in ancillary:
                if level==socket.SOL_SOCKET and kind==socket.SCM_RIGHTS:
                    values=array.array('i');values.frombytes(payload[:len(payload)-len(payload)%values.itemsize]);descriptors.extend(values)
            try:
                request=json.loads(data)
                if flags or set(request)-{'op','role','fixturePort'}:raise RuntimeError('egress_closed_schema')
                role=request['role'];operation=request['op']
                if role not in ('provider','relay'):raise RuntimeError('egress_role')
                if operation=='kernel-probes':
                    if descriptors or role!='relay':raise RuntimeError('probe_request_shape')
                    answer={'ok':True,'probe':kernel_probes()}
                elif operation=='status':
                    if descriptors:raise RuntimeError('egress_unexpected_fd')
                    answer={'ok':True,'status':roles[role].poll() if role in roles else -1}
                elif operation=='stop':
                    if descriptors:raise RuntimeError('egress_unexpected_fd')
                    if role in roles:stop(roles[role])
                    answer={'ok':True}
                elif operation=='start':
                    if role in roles:raise RuntimeError('egress_one_start_per_role')
                    if role=='provider' and mode!='fixture':raise RuntimeError('public_fixture_provider_forbidden')
                    if len(descriptors)!=(1 if role=='provider' else 3):raise RuntimeError('egress_fd_count')
                    logfd=descriptors[-1]
                    cmd=[sys.executable,SUPERVISOR,'--role',role,'--kind',role,'--job','/work','--repo','/repo','--accepted','/accepted-a']
                    for fd in descriptors[:-1]:cmd+=['--fd',str(fd)]
                    cmd+=['--',sys.executable,'-I','-S','-B',HERE+'/elg-d1-acquisition-'+role+'.py']
                    sources=[ 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-'+name+'.py' for name in (['provider','wire'] if role=='provider' else ['relay','wire','receipt','ipc'])]
                    views=[]
                    if role=='relay' and forensics:cmd+=['--forensics']
                    elif role=='relay' and mode=='public-provider':cmd+=['--full-diagnostic']
                    if role=='provider':cmd+=['--port','0']
                    else:
                        port=request.get('fixturePort',0)
                        if not isinstance(port,int) or not 0<=port<=65535 or (mode=='public-provider' and port!=0):raise RuntimeError('egress_fixture_port')
                        cmd+=['--mode',mode,'--plan','/work/phase31c/plan.json','--ledger-fd',str(descriptors[0]),'--client-fd',str(descriptors[1]),'--fixture-host','127.0.0.1','--fixture-port',str(port),
                              '--source-freeze','/work/phase31c/seals/source-freeze.json','--build-manifest','/work/phase31c/reports/build-manifest.json','--software-manifest','/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31b-inputs/software-manifest.json']
                        views=[{'path':'plan.json','mode':'ro'}]
                        if forensics:sources += ['docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/199_PHASE_3_1C_EVIDENCE_FIRST_CAPTURE_PLAN.json']
                        if mode=='public-provider':
                            cmd+=['--live-receipt','/work/phase31c/runtime/live-receipt.json']
                            views += public_relay_views()

                    environment={**os.environ,'PHASE31C_ROLE_REPO':json.dumps(sources),'PHASE31C_ROLE_VIEWS':json.dumps(views),'PHASE31C_ROLE_ENV':json.dumps({k:os.environ[k] for k in ['PHASE31C_JOB_ID','PHASE31C_NATIVE_DEVICE','PHASE31C_NATIVE_INODE']})}
                    process=subprocess.Popen(cmd,env=environment,pass_fds=tuple(descriptors[:-1]),stdout=subprocess.PIPE if role=='provider' else logfd,stderr=logfd)
                    roles[role]=process
                    if role=='provider':
                        if not select.select([process.stdout],[],[],10)[0]:raise RuntimeError('fixture_start_timeout')
                        line=process.stdout.readline(4096)
                        answer={'ok':True,'port':json.loads(line)['port']}
                    else:answer={'ok':True}
                else:raise RuntimeError('egress_unknown_operation')
            except Exception as exc:
                answer={'ok':False,'error':str(exc)}
            finally:
                for fd in descriptors:os.close(fd)
            parent.send(json.dumps(answer,separators=(',',':')).encode())
        return controller.wait(timeout=3)
    finally:
        parent.close()
        for process in roles.values():stop(process)
        stop(controller)

if __name__=='__main__':
    sys.exit(main())
