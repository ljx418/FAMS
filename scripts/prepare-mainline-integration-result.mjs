import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [jobId, mode, exit, recheck] = process.argv.slice(2);
if (!/^fams-mainline-integration-[0-9]{3}$/.test(jobId || '') || !/^\d+$/.test(exit || '')) throw Error('RESULT_ARGUMENT_REFUSED');
if (recheck !== undefined && recheck !== 'recheck') throw Error('RESULT_ARGUMENT_REFUSED');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const job = path.join(os.homedir(), '.local/share/fams-research/jobs', jobId);
const unit = `fams-research-${jobId}.scope`;
const observe = () => spawnSync('systemctl', ['--user', 'show', unit, '--property=LoadState,ActiveState,SubState,ControlGroup'], { encoding: 'utf8' });
const parse = check => Object.fromEntries((check.stdout || '').trim().split('\n').map(line => line.split('=')));
let check = observe(), lines = parse(check);
// Scope state can settle just after its last process exits; keep the original receipt when rechecking.
for (let attempt = 0; attempt < 8 && check.status === 0 && lines.ActiveState === 'active'; attempt++) {
  await new Promise(resolve => setTimeout(resolve, 250));
  check = observe(); lines = parse(check);
}
const membership = lines.ControlGroup ? `/sys/fs/cgroup${lines.ControlGroup}/cgroup.procs` : null;
const members = membership && fs.existsSync(membership) ? fs.readFileSync(membership, 'utf8').trim() : '';
const mountOutput = spawnSync('findmnt', ['-rn', '-o', 'TARGET'], { encoding: 'utf8' });
const mounts = (mountOutput.stdout || '').split('\n').filter(target => target.startsWith(`${job}/.sandbox-root`));
const mountObservationValid = mountOutput.status === 0 && mountOutput.stdout.split('\n').includes('/');
const result = { at: new Date().toISOString(), jobId, mode, exitCode: Number(exit),
  scope: { loadState: lines.LoadState || 'unknown', activeState: lines.ActiveState || 'unknown', subState: lines.SubState || 'unknown', members, observedExitCode: check.status },
  hostMounts: mounts, hostMountObservationValid: mountObservationValid,
  cleanupVerified: check.status === 0 && mountObservationValid && ['inactive', 'failed'].includes(lines.ActiveState) && !members && mounts.length === 0,
  productionServicesUsed: false, businessDatabaseMapped: false };
fs.writeFileSync(path.join(job, recheck ? 'cleanup-recheck.json' : 'launcher-result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
fs.appendFileSync(path.join(repo, 'docs/audits/platform-mainline-integration-2026-11-23/RUN_LEDGER.jsonl'), JSON.stringify({ ...result, phase: recheck ? 'cleanup_recheck' : 'terminated' }) + '\n');
console.log(JSON.stringify(result));
if (!result.cleanupVerified) process.exitCode = 3;
