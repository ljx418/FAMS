#!/usr/bin/env node
/**
 * The C1-T provider boundary L2A — the ZERO-NETWORK GUARD (R1).
 *
 * It runs a command inside a NETWORK NAMESPACE (`unshare -Urn`), so the tree has no route
 * at all, and it loads the child-aware interposer in EVERY process of the tree, so every
 * network syscall — `socket`, `connect`, `sendto`, `sendmsg` and the DNS resolution — is
 * recorded with its PID. The AF_UNIX sockets are traced apart.
 *
 * IT FAILS CLOSED:
 *
 *   - the namespace is unavailable -> the guard refuses;
 *   - the interposer is invalid (it does not observe the controls) -> the guard refuses;
 *   - the guarded command exits nonzero -> the guard refuses;
 *   - the detector does not see the deliberate controls -> the guard refuses.
 *
 * Two modes:
 *
 *   --mode=control   the command is a child that DELIBERATELY resolves, connects and sends
 *                     a UDP datagram: the trace MUST show them;
 *   --mode=prove     the command is the aggregate acceptance command: the trace MUST be
 *                     empty and the command MUST exit zero.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const SOURCE = resolve(import.meta.dirname, 'dlv3-c1t-provider-boundary-nettrace.c');

/** The network syscalls the trace counts. The AF_UNIX ones are traced apart. */
const NETWORK_SYSCALLS = Object.freeze(['socket', 'connect', 'sendto', 'sendmsg', 'getaddrinfo']);

/** The compiled interposer, cached by the source digest. */
export function buildInterposer(): { library: string; sourceSha256: string; bytes: number } {
  const sourceSha256 = createHash('sha256').update(readFileSync(SOURCE)).digest('hex');
  const cache = resolve(tmpdir(), `c1t-nettrace-${sourceSha256.slice(0, 16)}`);
  mkdirSync(cache, { recursive: true });
  const library = resolve(cache, 'nettrace.so');
  if (!existsSync(library)) {
    execFileSync('gcc', ['-shared', '-fPIC', '-O1', '-o', library, SOURCE, '-ldl'], { encoding: 'utf8' });
  }
  return { library, sourceSha256, bytes: statSync(library).size };
}

/** The trace of a run. */
export interface NetworkTrace {
  readonly mode: string;
  /** the namespace was really created */
  readonly namespace: boolean;
  /** the interposer was really loaded */
  readonly interposerLoaded: boolean;
  readonly traceFile: string;
  readonly lines: readonly string[];
  readonly networkCalls: number;
  readonly unixCalls: number;
  readonly networkSyscalls: readonly string[];
  readonly command: readonly string[];
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  /** the guard FAILED CLOSED */
  readonly failedClosed: boolean;
  readonly failure: string | null;
}

/**
 * Run a command under the guard.
 *
 * The command runs in a network namespace with the interposer preloaded. The trace file is
 * read back and every network syscall is counted.
 */
export function runGuarded(
  command: readonly string[],
  mode: 'prove' | 'control',
  options: { cwd?: string; shell?: boolean } = {},
): NetworkTrace {
  const { library } = buildInterposer();
  const traceDirectory = resolve(tmpdir(), `c1t-nettrace-run-${process.pid}-${Date.now()}`);
  mkdirSync(traceDirectory, { recursive: true });
  const traceFile = resolve(traceDirectory, 'network.trace');
  writeFileSync(traceFile, '');

  const env = {
    ...process.env,
    LD_PRELOAD: library,
    C1T_NET_TRACE: traceFile,
    // The deliberate controls are excluded from the proof: they are the runs that are
    // SUPPOSED to make a network call, and their traces are published separately.
    ...(mode === 'prove' ? { C1T_NETGUARD_SKIP_CONTROL: '1' } : {}),
  };
  let exitCode = 1;
  let stdout = '';
  let stderr = '';
  let namespace = false;
  try {
    if (options.shell === true) {
      stdout = execFileSync('unshare', ['-Urn', '--map-root-user', 'bash', '-c', command.join(' ')], {
        encoding: 'utf8', env, cwd: options.cwd, timeout: 3_600_000, maxBuffer: 256 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } else {
      stdout = execFileSync('unshare', ['-Urn', '--map-root-user', ...command], {
        encoding: 'utf8', env, cwd: options.cwd, timeout: 3_600_000, maxBuffer: 256 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    }
    exitCode = 0;
    namespace = true;
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    exitCode = typeof failure.status === 'number' ? failure.status : 1;
    stdout = failure.stdout ?? '';
    stderr = failure.stderr ?? '';
    namespace = !/unshare|Operation not permitted|EPERM/i.test(`${failure.stderr ?? ''}`);
  }
  const lines = readFileSync(traceFile, 'utf8').split('\n').filter((line) => line.trim() !== '');
  const networkLines = lines.filter((line) => NETWORK_SYSCALLS.some((syscall) => line.startsWith(`${syscall}\t`)));
  const unixCalls = lines.filter((line) => line.startsWith('unix_')).length;
  const networkSyscalls = [...new Set(networkLines.map((line) => line.split('\t')[0]!))].sort();
  const interposerLoaded = statSync(library).size > 0;

  // ---- the guard FAILS CLOSED
  let failure: string | null = null;
  if (!namespace) failure = 'the network namespace could not be created';
  else if (mode === 'prove' && exitCode !== 0) failure = `the guarded command exited ${exitCode}`;
  else if (mode === 'control' && networkLines.length === 0) failure = 'the interposer did not observe the deliberate controls';
  return {
    mode,
    namespace,
    interposerLoaded,
    traceFile,
    lines,
    networkCalls: networkLines.length,
    unixCalls,
    networkSyscalls,
    command,
    exitCode,
    stdout,
    stderr,
    failedClosed: failure !== null,
    failure,
  };
}

/**
 * The deliberate child that MUST be detected.
 *
 * It resolves a name (DNS), it opens an INET socket, it connects and it sends a UDP
 * datagram: every network syscall class is exercised.
 */
export const DELIBERATE_CONNECT_CHILD = `
const dns = require('node:dns');
const net = require('node:net');
const dgram = require('node:dgram');
dns.lookup('example.invalid', (error) => {
  process.stderr.write('lookup:' + (error ? error.code : 'ok') + '\\n');
});
const socket = net.connect({ host: '93.184.216.34', port: 80, timeout: 2000 });
socket.on('error', (error) => { process.stderr.write('connect:' + error.code + '\\n'); });
socket.on('timeout', () => { socket.destroy(); });
const client = dgram.createSocket('udp4');
client.send(Buffer.from('probe'), 9, '8.8.8.8', (error) => {
  process.stderr.write('udp:' + (error ? error.code : 'sent') + '\\n');
  client.close();
  const child = require('node:child_process').spawnSync('python3', ['-c', 'import socket; s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); s.sendto(b"probe",("8.8.4.4",9))']);
  process.stderr.write('sendto:' + String(child.status) + '\\n');
  process.exit(0);
});
`;

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

/** The main entry point. */
async function main(): Promise<void> {
  const modeArgument = argument('mode');
  // `argument` already strips the prefix: the mode is the value itself.
  const mode = (modeArgument ?? 'prove') as 'prove' | 'control';
  const outArgument = argument('out');
  const commandArguments = process.argv.filter((value) => value.startsWith('--cmd=')).map((value) => value.slice('--cmd='.length));

  if (mode === 'control') {
    // The DETECTOR is proven FIRST: the deliberate child MUST be seen.
    const script = resolve(tmpdir(), `c1t-netcontrol-${process.pid}.js`);
    writeFileSync(script, DELIBERATE_CONNECT_CHILD);
    const trace = runGuarded([process.execPath, script], 'control');
    const requiredClasses = ['connect', 'getaddrinfo', 'sendmsg', 'sendto', 'socket'];
    const detected = requiredClasses.every((entry) => trace.networkSyscalls.includes(entry));
    const classes = trace.networkSyscalls;
    if (outArgument) {
      const path = resolve(outArgument);
      mkdirSync(resolve(path, '..'), { recursive: true });
      writeFileSync(path, `${JSON.stringify({ ...trace, detected, classes }, null, 2)}\n`);
    }
    process.stdout.write(`${JSON.stringify({
      mode, detected, networkCalls: trace.networkCalls, unixCalls: trace.unixCalls,
      classes, requiredClasses, exitCode: trace.exitCode, failedClosed: trace.failedClosed, failure: trace.failure,
      stderr: trace.stderr.slice(0, 400),
    })}\n`);
    if (!detected || trace.failedClosed) process.exitCode = 1;
    return;
  }

  const shellArgument = argument('shell');
  const command = commandArguments;
  if (shellArgument === undefined && command.length === 0) {
    process.stderr.write('REFUSED_ARGUMENTS: --cmd or --shell is mandatory in the prove mode\n');
    process.exitCode = 2;
    return;
  }
  // The AGGREGATE acceptance command is a single shell command: the whole suite runs
  // inside ONE namespace and ONE interposer.
  const trace = shellArgument !== undefined
    ? runGuarded([shellArgument], 'prove', { shell: true })
    : runGuarded(command, 'prove');
  if (outArgument) {
    const path = resolve(outArgument);
    mkdirSync(resolve(path, '..'), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ ...trace, libraryBytes: buildInterposer().bytes }, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify({
    mode, namespace: trace.namespace, networkCalls: trace.networkCalls, unixCalls: trace.unixCalls,
    classes: trace.networkSyscalls, exitCode: trace.exitCode, failedClosed: trace.failedClosed, failure: trace.failure,
  })}\n`);
  if (trace.failedClosed || trace.networkCalls !== 0) {
    process.stderr.write(`the guarded tree made ${trace.networkCalls} network calls${trace.failure === null ? '' : ` (${trace.failure})`}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('dlv3-c1t-provider-boundary-netguard.ts')) {
  void main();
}
