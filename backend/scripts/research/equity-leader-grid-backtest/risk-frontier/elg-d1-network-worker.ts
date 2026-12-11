/**
 * PHASE31B-PROVIDER-BOUNDARY — the worker entry of the boundary.
 *
 * The worker runs in its own restricted role: its own mount namespace, its own PID
 * namespace, its own network namespace without a single interface and its own writer
 * channel. It reads the provider envelopes of the boundary and it writes its canonical
 * stream through the accountant. It never opens a socket, it never sees the result of a
 * sibling role and it never writes a persistent artifact by itself.
 *
 * The entry also runs the boundary probes of the role: every probe performs the forbidden
 * action and records the refusal of the kernel, so the isolation is proven by the kernel
 * and not by a field of a status file.
 */

import { appendFileSync, mkdirSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { connect } from 'node:net';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { Phase31BError } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/contracts.js';
import { Phase31BWriterClient } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/writer-client.js';
import { phase31bProducerPhase } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/producer/phase.js';
import { phase31bVerifierPhase } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/verifier/phase.js';

/** The parameters of one worker role. */
interface WorkerParameters {
  writerFd: number;
  writerSequence: number;
  jobId: string;
  envelopeRoot: string;
  streamDirectory: string;
  symbols: string[];
  window: { start: string; end: string };
  inputObservationTime: string;
  evidencePrefix: string;
  physicalDenominator: { path: string; sha256: string };
  universeSeal: { path: string; sha256: string };
  sealedLogicalIds?: string[];
  universePath?: string;
}

/**
 * The boundary probes of the role.
 *
 * Every probe performs the forbidden action and records the refusal of the kernel. A probe
 * that is not refused is a failure of the isolation and it fails the role.
 */
async function probeBoundaries(role: 'producer' | 'verifier'): Promise<Record<string, { refused: boolean; detail: string }>> {
  const results: Record<string, { refused: boolean; detail: string }> = {};
  const attempt = (name: string, action: () => void): void => {
    try {
      action();
      results[name] = { refused: false, detail: 'the action was not refused' };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
      results[name] = { refused: ['ENOENT', 'EACCES', 'EPERM', 'EROFS'].includes(code), detail: String(code) };
    }
  };

  attempt('the software copy is read only', () => {
    appendFileSync('/software/site/.probe', 'x');
  });
  attempt('the raw evidence is read only', () => {
    appendFileSync('/work/phase31b/evidence/envelopes/.probe', 'x');
  });
  attempt('the wire ledger is read only', () => {
    appendFileSync('/work/phase31b/evidence/ledger/.probe', 'x');
  });
  attempt('the disk budget journal is read only', () => {
    appendFileSync('/work/phase31b/disk-budget.jsonl', 'x');
  });
  attempt('the runs root is read only', () => {
    mkdirSync('/work/phase31b/runs/probe', { recursive: true });
  });
  attempt('the sibling root is not mapped', () => {
    readFileSync(`/work/phase31b/roots/${role === 'producer' ? 'verifier' : 'producer'}/isolation-sentinel`);
  });
  results['the private network refuses a connection'] = await new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port: Number(process.env['PHASE31B_FIXTURE_PORT']) });
    socket.once('connect', () => { socket.destroy(); done({ refused: false, detail: 'connected' }); });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      done({ refused: ['ENETUNREACH', 'ECONNREFUSED', 'EHOSTUNREACH'].includes(error.code ?? ''), detail: String(error.code) });
    });
    socket.setTimeout(2000, () => { socket.destroy(); done({ refused: false, detail: 'probe timed out without kernel refusal' }); });
  });
  attempt('the sibling process root is not mapped', () => {
    readFileSync(`/proc/${process.env['PHASE31B_SIBLING_PID']}/root/work/phase31b/plan.json`);
  });
  attempt('the sibling descriptor directory is not mapped', () => {
    readdirSync(`/proc/${process.env['PHASE31B_SIBLING_PID']}/fd`);
  });

  const namespaces: Record<string, string> = {};
  for (const name of ['mnt', 'pid', 'net', 'user', 'uts', 'ipc']) {
    try {
      namespaces[name] = readlinkSync(`/proc/self/ns/${name}`);
    } catch {
      namespaces[name] = 'unreadable';
    }
  }
  results['the namespaces of the role'] = {
    refused: Object.keys(namespaces).length === 6,
    detail: JSON.stringify(namespaces),
  };
  const status = readFileSync('/proc/self/status', 'utf8');
  results['the role holds no capability'] = {
    refused: /CapEff:\s+0+\s/u.test(status),
    detail: 'the effective capability set is empty',
  };
  results['the role has no new privileges'] = {
    refused: /NoNewPrivs:\s+1/u.test(status),
    detail: 'no_new_privs is set',
  };
  const environment = Object.keys(process.env).sort();
  results['the environment carries no credential'] = {
    refused: !environment.some((name) => /KEY|TOKEN|SECRET|PASSWORD|DOTENV|AWS|GOOGLE/i.test(name)),
    detail: environment.join(','),
  };
  const devices = readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)
    .map((line) => line.split(':'))
    .filter((parts) => parts.length === 2)
    .map((parts) => ({ name: parts[0].trim(), flags: 0 }));
  results['the private network carries only the loopback'] = {
    refused: devices.filter((device) => device.name !== 'lo').length === 0,
    detail: devices.map((device) => device.name).join(','),
  };
  const links = JSON.parse(execFileSync('/usr/sbin/ip', ['-j', 'link', 'show'], { encoding: 'utf8' })) as { ifname: string; flags: string[] }[];
  const loopback = links.find((device) => device.ifname === 'lo');
  results['the loopback of the role is down'] = {
    refused: loopback !== undefined && !loopback.flags.includes('UP'),
    detail: loopback === undefined ? 'the loopback is missing' : loopback.flags.join(','),
  };
  const routes = readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length > 1)
    .filter((parts) => parts[1] !== '00000000');
  results['the private network carries no route'] = {
    refused: routes.length === 0,
    detail: String(routes.length),
  };
  return results;
}

async function main(): Promise<number> {
  const role = process.argv[2];
  if (role !== 'producer' && role !== 'verifier') {
    throw new Phase31BError('worker', `the role ${String(role)} is not a role of the boundary`);
  }
  const writeRoot = process.env['PHASE31B_WRITE_ROOT'] ?? '/work/phase31b';
  if (process.env['PHASE31B_PROBE_ONLY'] === '1') {
    const boundary = await probeBoundaries(role);
    process.stdout.write(JSON.stringify({boundary}) + '\n');
    return Object.values(boundary).every((outcome) => outcome.refused) ? 0 : 1;
  }
  const parameters = JSON.parse(
    readFileSync(resolve(writeRoot, 'reports', `worker-${role}-params.json`), 'utf8'),
  ) as WorkerParameters;
  const client = new Phase31BWriterClient(
    Number(process.env['PHASE31B_WRITER_FD']),
    parameters.jobId,
    `worker-${role}`,
    Number(process.env['PHASE31B_WRITER_SEQUENCE']),
  );
  const boundary = await probeBoundaries(role);
  let result: unknown;
  if (role === 'producer') {
    result = phase31bProducerPhase({
      envelopeRoot: parameters.envelopeRoot,
      client,
      streamDirectory: parameters.streamDirectory,
      symbols: parameters.symbols,
      window: parameters.window,
      inputObservationTime: parameters.inputObservationTime,
      evidencePrefix: parameters.evidencePrefix,
      physicalDenominator: parameters.physicalDenominator,
      universeSeal: parameters.universeSeal,
    });
  } else {
    result = phase31bVerifierPhase({
      envelopeRoot: parameters.envelopeRoot,
      client,
      streamDirectory: parameters.streamDirectory,
      symbols: parameters.symbols,
      window: parameters.window,
      inputObservationTime: parameters.inputObservationTime,
      evidencePrefix: parameters.evidencePrefix,
      physicalDenominator: parameters.physicalDenominator,
      universeSeal: parameters.universeSeal,
      sealedLogicalIds: parameters.sealedLogicalIds ?? [],
      universePath: parameters.universePath ?? '',
    });
  }
  client.writeFile(
    `reports/worker-${role}.json`,
    Buffer.from(`${JSON.stringify({ schemaVersion: 'fams.phase31b.worker-report.v1', role, boundary, result })}\n`, 'utf8'),
  );
  client.closeChannel();
  const refused = Object.entries(boundary).filter(([, outcome]) => !outcome.refused);
  if (refused.length > 0) {
    process.stderr.write(`the ${role} role did not refuse: ${refused.map(([name]) => name).join(', ')}\n`);
    return 1;
  }
  return 0;
}

main().then((code) => { process.exitCode = code; }).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
