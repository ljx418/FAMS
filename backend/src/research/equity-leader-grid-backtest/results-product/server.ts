/** Sealed read-only API and immutable built assets, inside one owned namespace Unix socket. */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { assertAbsoluteAncestors } from './source-reader.js';
import { registerResultsApi, RESULTS_API_PREFIX } from './api.js';
import { RESULTS_PRODUCT_SCHEMA_VERSION } from './contracts.js';
import { assertNoSymlinkAncestors } from '../risk-frontier/publication/fs-guard.js';
import { isSafeRelativePath } from '../risk-frontier/publication/hash.js';
import { readPacket, readPacketFile, type PacketSnapshot, type PacketTrustContext } from './packet.js';
import { readSelectionDiagnostic, registerSelectionDiagnostic, SELECTION_PATH, SELECTION_SCHEMA } from './selection-diagnostic.js';

export class ResultsServerError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'ResultsServerError'; }
}
export interface BuildFile { path: string; bytes: number; sha256: string }
export interface BuildManifest { schemaVersion: string; entry: string; files: BuildFile[] }
export interface ResultsServerOptions {
  packetRoot: string; expectedManifestSha256: string; socketPath: string; trust: PacketTrustContext;
  buildRoot?: string; expectedBuildManifestSha256?: string;
  selectionDiagnosticRoot?: string;
}
export interface ResultsServer {
  socketPath: string; snapshot: PacketSnapshot; buildSha256: string | null; close: () => Promise<void>;
}
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json; charset=utf-8',
};
export const RESULTS_CONTENT_SECURITY_POLICY = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'"].join('; ');
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const ownKeys = (v: Record<string, unknown>, keys: string[]): boolean => Object.keys(v).sort().join('\n') === [...keys].sort().join('\n');

/** Metadata-only walk, refusing symlink directories as well as files. */
function buildPaths(root: string): string[] {
  const files: string[] = [];
  const visit = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isSymbolicLink()) throw new ResultsServerError('BUILD_PATH_UNSAFE', 'a build path is a symbolic link');
      if (e.isDirectory()) visit(p);
      else if (e.isFile()) files.push(relative(root, p));
      else throw new ResultsServerError('BUILD_PATH_UNSAFE', 'a build path is not a regular file');
    }
  };
  assertAbsoluteAncestors(root); visit(root); return files.sort();
}

/** Read each asset once through a guarded descriptor. Requests serve these exact bytes. */
export function verifyBuild(buildRoot: string, expectedBuildManifestSha256: string): {
  manifest: BuildManifest; buildSha256: string; assets: ReadonlyMap<string, Buffer>;
} {
  if (!/^[a-f0-9]{64}$/.test(expectedBuildManifestSha256)) throw new ResultsServerError('BUILD_PIN_INVALID', 'the independent build pin is invalid');
  const root = resolve(buildRoot);
  assertAbsoluteAncestors(root);
  const before = buildPaths(root);
  const read = readPacketFile(root, 'build-manifest.json');
  if (read.sha256 !== expectedBuildManifestSha256) throw new ResultsServerError('BUILD_MANIFEST_IDENTITY_MISMATCH', 'the build manifest differs from the independent pin');
  const raw: unknown = JSON.parse(read.bytes.toString('utf8'));
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ResultsServerError('BUILD_MANIFEST_INVALID', 'the build manifest is not an object');
  const m = raw as Record<string, unknown>;
  if (!ownKeys(m, ['schemaVersion', 'entry', 'files']) || m.schemaVersion !== 'leader.results-product.build.v1' || typeof m.entry !== 'string' || !Array.isArray(m.files) || m.files.length === 0 || m.files.length > 256) throw new ResultsServerError('BUILD_MANIFEST_INVALID', 'the build manifest has invalid fields');
  const manifest = raw as BuildManifest;
  if (!isSafeRelativePath(manifest.entry) || extname(manifest.entry) !== '.html') throw new ResultsServerError('BUILD_ENTRY_INVALID', 'the entry must be a declared relative HTML file');
  const assets = new Map<string, Buffer>(); let total = 0;
  for (const value of m.files) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ResultsServerError('BUILD_FILE_INVALID', 'a build file entry is invalid');
    const file = value as BuildFile;
    if (!ownKeys(value as Record<string, unknown>, ['path', 'bytes', 'sha256']) || typeof file.path !== 'string' || !isSafeRelativePath(file.path) || file.path === 'build-manifest.json' || !CONTENT_TYPES[extname(file.path)] || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > 8 * 1024 * 1024 || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256) || assets.has(file.path)) throw new ResultsServerError('BUILD_FILE_INVALID', 'a build file has unsafe, duplicate or invalid metadata');
    total += file.bytes;
    if (total > 256 * 1024 * 1024) throw new ResultsServerError('BUILD_TOO_LARGE', 'the build exceeds the delivery budget');
    const loaded = readPacketFile(root, file.path);
    if (loaded.bytes.length !== file.bytes || loaded.sha256 !== file.sha256) throw new ResultsServerError('BUILD_FILE_DIGEST_MISMATCH', 'an asset differs from its declared bytes');
    assets.set(file.path, loaded.bytes);
  }
  if (!assets.has(manifest.entry)) throw new ResultsServerError('BUILD_ENTRY_MISSING', 'the entry is not declared');
  const expected = [...assets.keys(), 'build-manifest.json'].sort().join('\n');
  if (before.join('\n') !== expected || buildPaths(root).join('\n') !== expected) throw new ResultsServerError('BUILD_FILE_SET_MISMATCH', 'the build file set differs from its manifest');
  return { manifest, buildSha256: sha256(read.bytes), assets };
}

export async function startResultsServer(options: ResultsServerOptions): Promise<ResultsServer> {
  if ((options.buildRoot === undefined) !== (options.expectedBuildManifestSha256 === undefined)) throw new ResultsServerError('BUILD_OPTIONS_INCOMPLETE', 'both build options are required together');
  const socketPath = resolve(options.socketPath);
  if (!socketPath.startsWith('/work/') || existsSync(socketPath)) throw new ResultsServerError('SOCKET_PATH_INVALID', 'the socket must be new and owned under /work');
  assertNoSymlinkAncestors('/work', dirname(socketPath));
  if (!lstatSync(dirname(socketPath)).isDirectory()) throw new ResultsServerError('SOCKET_PATH_INVALID', 'the socket parent is not a directory');
  // Validate options before opening either packet or build.
  const build = options.buildRoot === undefined ? null : verifyBuild(options.buildRoot, options.expectedBuildManifestSha256!);
  const snapshot = readPacket({ packetRoot: options.packetRoot, expectedManifestSha256: options.expectedManifestSha256, trust: options.trust });
  const selection = options.selectionDiagnosticRoot === undefined ? null : readSelectionDiagnostic(options.selectionDiagnosticRoot);
  const app = Fastify({ logger: false });
  // Isolate legacy schema/hooks from the new evidence type; preserve GET-only refusals.
  app.addHook('onRequest', async (request, reply) => {
    const path = request.raw.url?.split('?')[0] ?? '';
    const isApi = path === RESULTS_API_PREFIX || path.startsWith(RESULTS_API_PREFIX+'/');
    if (request.method !== 'GET' && (isApi || request.method !== 'HEAD')) {
      reply.code(405).header('content-type','application/json; charset=utf-8').send({
        schemaVersion:path===SELECTION_PATH?SELECTION_SCHEMA:RESULTS_PRODUCT_SCHEMA_VERSION,
        kind:'error',...(path===SELECTION_PATH?{}:{identity:snapshot.identity}),
        error:{code:'METHOD_NOT_ALLOWED',message:'this API is read only and accepts GET only'},
      });
    }
  });
  await app.register(async legacy => registerResultsApi(legacy, { snapshot, buildSha256: build?.buildSha256 ?? null }));
  await app.register(async diagnostic => registerSelectionDiagnostic(diagnostic,selection));
  if (build !== null) {
    const entries = new Set(['/', '/index.html', '/results', '/results/', '/research-results.html', '/strategy-research/equity-grid']);
    app.get('/*', async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const path = request.raw.url?.split('?')[0] ?? '';
      if (path === RESULTS_API_PREFIX || path.startsWith(RESULTS_API_PREFIX + '/')) {
        const error = { schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION, kind: 'error', identity: snapshot.identity, error: { code: 'NOT_FOUND', message: 'the requested route is not part of the read-only API' } };
        snapshot.frozenSchema.validate('ErrorResponse', error, 'unknown API route');
        reply.code(404).header('content-type', 'application/json; charset=utf-8').send(JSON.stringify(error)); return;
      }
      const key = entries.has(path) ? build.manifest.entry : path.slice(1);
      const bytes = build.assets.get(key);
      if (bytes === undefined) {
        reply.code(404).header('content-type', 'application/json; charset=utf-8').send(JSON.stringify({ schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION, kind: 'error', identity: snapshot.identity, error: { code: 'NOT_FOUND', message: 'the requested asset is not declared' } })); return;
      }
      reply.code(200).header('content-type', CONTENT_TYPES[extname(key)]!).header('content-security-policy', RESULTS_CONTENT_SECURITY_POLICY).header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer').header('cache-control', 'no-store').send(bytes);
    });
  }
  try {
    await app.ready();
    await new Promise<void>((done, reject) => { app.server.once('error', reject); app.server.listen(socketPath, () => { app.server.removeListener('error', reject); done(); }); });
    chmodSync(socketPath, 0o600);
  } catch (error) { await app.close(); throw error; }
  return { socketPath, snapshot, buildSha256: build?.buildSha256 ?? null, close: () => app.close() };
}
