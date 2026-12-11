#!/usr/bin/env node
/** Offline preparation/verification and owned Unix preview. No implicit business target. */
import { existsSync, lstatSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { RESULTS_PRODUCT_API_PREFIX } from '../../../../src/research/equity-leader-grid-backtest/results-product/contracts.js';
import { prepareReadModel } from '../../../../src/research/equity-leader-grid-backtest/results-product/prepare.js';
import { readPacket, writePacket, type PacketTrustContext } from '../../../../src/research/equity-leader-grid-backtest/results-product/packet.js';
import { readFileBytes, readPinnedInputManifest, sha256OfBytes, verifyPinnedSource, type VerifiedSource } from '../../../../src/research/equity-leader-grid-backtest/results-product/source-reader.js';
import { startResultsServer } from '../../../../src/research/equity-leader-grid-backtest/results-product/server.js';
import { runMinimalSlice } from './tests.js';
const TRUST_KEYS = ['input-manifest', 'expected-input-manifest-sha256', 'contract-sha256', 'schema-sha256'];
const USAGE = 'modes: test-minimal [--work /work/parent]; prepare --input-manifest FILE --expected-input-manifest-sha256 SHA --contract-sha256 SHA --schema-sha256 SHA --schema-snapshot FILE --repo-root /repo --output /work/NEW [--prepared-at ISO]; verify|serve --packet-root DIR --expected-manifest-sha256 SHA plus the four controller trust flags; serve also --socket /work/NEW [--build-root DIR --expected-build-manifest-sha256 SHA]';
class CliError extends Error { constructor(message: string) { super(message); this.name = 'CliError'; } }
function args(argv: string[], allowed: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) { const name = argv[i]?.slice(2); const value = argv[i + 1]; if (!argv[i]?.startsWith('--') || name === undefined || !allowed.includes(name) || out.has(name) || value === undefined || value.length === 0 || value.startsWith('--')) throw new CliError('invalid, duplicate, unknown or missing argument'); out.set(name, value); }
  return out;
}
function required(a: Map<string, string>, key: string): string { const v = a.get(key); if (v === undefined) throw new CliError('--' + key + ' is required'); return v; }
function digest(a: Map<string, string>, key: string): string { const v = required(a, key); if (!/^[a-f0-9]{64}$/.test(v)) throw new CliError('--' + key + ' must be a SHA256'); return v; }
/** Lexical and metadata validation only; performed before source or packet reads. */
function owned(path: string, fresh = false): string {
  const p = resolve(path); if (!p.startsWith('/work/')) throw new CliError('output/socket must be an owned child of /work');
  for (let part = p; part !== '/'; part = dirname(part)) { if (existsSync(part)) { const s = lstatSync(part); if (s.isSymbolicLink()) throw new CliError('owned path has a symbolic link'); } }
  if (fresh && existsSync(p)) throw new CliError('create-only output already exists'); return p;
}
function trustArguments(a: Map<string, string>): { path: string; identity: Omit<PacketTrustContext, 'sources'> } {
  return { path: resolve(required(a, 'input-manifest')), identity: { contractSha256: digest(a, 'contract-sha256'), schemaSha256: digest(a, 'schema-sha256'), inputManifestSha256: digest(a, 'expected-input-manifest-sha256') } };
}
const print = (v: unknown): void => { process.stdout.write(JSON.stringify(v) + '\n'); };
export async function main(argv = process.argv.slice(2)): Promise<number> {
  const mode = argv[0];
  if (mode === 'test-minimal') {
    const a = args(argv.slice(1), ['work']); const parent = a.get('work') === undefined ? '/work' : resolve(a.get('work')!);
    if (parent !== '/work') owned(parent); const result = await runMinimalSlice(parent); print(result); return result.passed ? 0 : 1;
  }
  if (mode === 'prepare') {
    const a = args(argv.slice(1), [...TRUST_KEYS, 'schema-snapshot', 'repo-root', 'output', 'prepared-at']);
    const t = trustArguments(a); const schemaPath = resolve(required(a, 'schema-snapshot')); const repoRoot = resolve(required(a, 'repo-root')); const output = owned(required(a, 'output'), true);
    if (repoRoot !== '/repo') throw new CliError('the offline repository root must be /repo');
    const preparedAt = a.get('prepared-at') ?? new Date().toISOString();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(preparedAt) || !Number.isFinite(Date.parse(preparedAt))) throw new CliError('prepared-at must be a UTC ISO instant');
    const schema = readFileBytes(schemaPath); if (sha256OfBytes(schema) !== t.identity.schemaSha256) throw new Error('SCHEMA_SNAPSHOT_IDENTITY_MISMATCH');
    const manifest = readPinnedInputManifest(t.path, t.identity.inputManifestSha256); const sources = new Map<string, VerifiedSource>();
    for (const source of manifest.sources) { if (sources.has(source.sourceId)) throw new Error('SOURCE_ID_DUPLICATE'); sources.set(source.sourceId, verifyPinnedSource(source, repoRoot)); }
    const prepared = prepareReadModel({ identity: { ...t.identity, preparedAt }, sources });
    const written = writePacket({ packetRoot: output, catalog: prepared.catalog, cases: prepared.cases, schemaSnapshot: schema, identity: t.identity });
    const snapshot = readPacket({ packetRoot: output, expectedManifestSha256: written.manifestSha256, trust: { ...t.identity, sources: manifest.sources } });
    writeFileSync(output + '.source-proof.json', JSON.stringify(prepared.sourceProof, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    print({ mode, sourceProof: prepared.sourceProof, status: 'prepared_and_verified', packetRoot: written.packetRoot, manifestSha256: written.manifestSha256, payloadCount: written.payloadCount, payloadBytes: written.payloadBytes, profiles: snapshot.catalog.profiles.length, cases: prepared.cases.length }); return 0;
  }
  if (mode === 'verify' || mode === 'serve') {
    const a = args(argv.slice(1), [...TRUST_KEYS, 'packet-root', 'expected-manifest-sha256', ...(mode === 'serve' ? ['socket', 'build-root', 'expected-build-manifest-sha256'] : [])]);
    const t = trustArguments(a); const packetRoot = resolve(required(a, 'packet-root')); const expectedManifestSha256 = digest(a, 'expected-manifest-sha256');
    const socketPath = mode === 'serve' ? owned(required(a, 'socket'), true) : undefined;
    const buildRoot = a.get('build-root'); const buildPin = a.get('expected-build-manifest-sha256');
    if ((buildRoot === undefined) !== (buildPin === undefined)) throw new CliError('both build options must be supplied together');
    if (buildPin !== undefined) digest(a, 'expected-build-manifest-sha256');
    const manifest = readPinnedInputManifest(t.path, t.identity.inputManifestSha256); const trust: PacketTrustContext = { ...t.identity, sources: manifest.sources };
    if (mode === 'verify') { const snapshot = readPacket({ packetRoot, expectedManifestSha256, trust }); print({ mode, status: 'verified', manifestSha256: snapshot.manifestSha256, payloadCount: snapshot.manifest.payloadCount, payloadBytes: snapshot.manifest.payloadBytes, profiles: snapshot.catalog.profiles.length, cases: [...snapshot.cases.values()].reduce((n, cs) => n + cs.size, 0) }); return 0; }
    const server = await startResultsServer({ packetRoot, expectedManifestSha256, trust, socketPath: socketPath!, buildRoot: buildRoot === undefined ? undefined : resolve(buildRoot), expectedBuildManifestSha256: buildPin });
    print({ mode, status: 'listening', socketPath: server.socketPath, apiPrefix: RESULTS_PRODUCT_API_PREFIX, buildSha256: server.buildSha256, manifestSha256: server.snapshot.manifestSha256, pid: process.pid });
    await new Promise<void>((done) => { let closing = false; const close = (): void => { if (closing) return; closing = true; void server.close().then(done, done); }; process.once('SIGTERM', close); process.once('SIGINT', close); }); return 0;
  }
  throw new CliError(USAGE);
}
void main().then(code => { process.exitCode = code; }, (error: unknown) => { const usage = error instanceof CliError; process.stderr.write(JSON.stringify({ status: 'failed', code: usage ? 'INVALID_ARGUMENT' : 'COMMAND_FAILED', error: usage ? (error as Error).message : 'the offline command failed; see its owned evidence', detail: error instanceof Error ? error.message : String(error) }) + '\n'); process.exitCode = usage ? 2 : 1; });
