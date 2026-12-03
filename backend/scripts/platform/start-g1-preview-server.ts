/**
 * Isolated preview server for the G1 read-only research workspace.
 *
 * It mounts ONLY the research-history router and the static preview bundle. It never imports
 * the main application entry, Prisma, the account services, the research engine or any
 * business workload, and it never proxies to a normal FAMS service.
 *
 * The caller identity is a fixed G1 reviewer. It is not derived from a header, a cookie or a
 * query parameter, so an unauthenticated caller cannot grant itself a different identity.
 */

import Fastify, { type FastifyReply } from 'fastify';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RESEARCH_HISTORY_READ_SCOPE,
  type ResearchHistoryContext,
  type ResearchHistoryPrincipal,
} from '../../src/platform/research-history/contracts.js';
import { resolveRepositoryRoot } from '../../src/platform/research-history/inputs.js';
import { FileResearchHistoryRepository } from '../../src/platform/research-history/repository.js';
import {
  RESEARCH_HISTORY_ROUTE_PREFIX,
  registerResearchHistoryRoutes,
  researchHistoryRouteKind,
} from '../../src/platform/research-history/router.js';
import { ResearchHistoryService } from '../../src/platform/research-history/service.js';

const G1_REVIEWER: ResearchHistoryPrincipal = Object.freeze({
  principalId: 'g1-candidate-reviewer',
  subjectKey: 'fams-g1-readonly-candidate',
  scopes: Object.freeze([RESEARCH_HISTORY_READ_SCOPE]),
});

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

function argumentValue(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  const envName = `FAMS_G1_${name.toUpperCase().replace(/-/g, '_')}`;
  const envValue = process.env[envName];
  return envValue && envValue.length > 0 ? envValue : fallback;
}

/**
 * The candidate static root is pinned. It never falls back to the main application bundle:
 * serving `frontend/dist` here would silently turn the isolated candidate into the normal
 * application shell, which the contract forbids.
 */
const STATIC_ROOT_FALLBACK = '/work/candidate';

function resolveStaticRoot(): string {
  const configured = argumentValue('static-root', '');
  const resolved = path.resolve(configured || STATIC_ROOT_FALLBACK);
  if (!fs.existsSync(resolved)) {
    throw new Error(`the candidate static root ${resolved} does not exist; the isolated preview must not fall back to the main application bundle`);
  }
  if (fs.lstatSync(resolved).isSymbolicLink()) {
    throw new Error(`the candidate static root ${resolved} is a symbolic link and is refused`);
  }
  return resolved;
}

/**
 * The client routes this candidate owns. The shell serves any client route (the old
 * workloads are answered by the shell's explicit "not mounted" notice), while an asset
 * path that does not exist is a 404. This list is the candidate's own entry points and is
 * reported at startup.
 */
const KNOWN_SPA_ROUTES = new Set(['/', '/strategy-research/history', '/backtest', '/not-mounted']);

/**
 * True when the path addresses a file (a built asset, a source map or a data file) rather
 * than a client route. Those paths must answer 404 when the file is missing.
 */
function isAssetLikePath(pathname: string): boolean {
  if (pathname.startsWith('/assets/')) return true;
  return /\.[A-Za-z0-9]{1,8}$/.test(pathname);
}

function resolveInputRoot(): { inputRoot: string; repositoryRoot: string | null } {
  const configured = argumentValue('input-root', '');
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  if (configured) {
    const inputRoot = path.resolve(configured);
    return { inputRoot, repositoryRoot: resolveRepositoryRoot(inputRoot) };
  }
  const repositoryRoot = resolveRepositoryRoot(moduleDirectory);
  if (!repositoryRoot) {
    throw new Error('FAMS_G1_INPUT_ROOT could not be resolved; pass --input-root explicitly');
  }
  return { inputRoot: path.join(repositoryRoot, 'docs', 'g1-input'), repositoryRoot };
}

async function serveStatic(staticRoot: string, pathname: string, reply: FastifyReply): Promise<unknown> {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = path.resolve(staticRoot, relative);
  if (!candidate.startsWith(`${path.resolve(staticRoot)}${path.sep}`) && candidate !== path.resolve(staticRoot, 'index.html')) {
    return reply.code(403).header('Content-Type', 'text/plain; charset=utf-8').send('PATH_REJECTED');
  }
  try {
    const stats = await fsp.stat(candidate);
    if (stats.isFile()) {
      const bytes = await fsp.readFile(candidate);
      const type = MIME_TYPES[path.extname(candidate).toLowerCase()] ?? 'application/octet-stream';
      return reply.code(200).header('Content-Type', type).header('X-Content-Type-Options', 'nosniff').send(bytes);
    }
  } catch {
    // fall through to the single page application entry
  }
  // A missing asset is a 404, so a broken build cannot be mistaken for a working page.
  // Client routes are served by the single page entry; the shell itself decides which of
  // them are mounted in this isolated candidate.
  if (isAssetLikePath(pathname)) {
    return reply.code(404).header('Content-Type', 'text/plain; charset=utf-8').send('ASSET_NOT_FOUND');
  }
  const spaCandidates = [
    path.join(path.resolve(staticRoot), 'g1-preview.html'),
    path.join(path.resolve(staticRoot), 'index.html'),
  ];
  for (const indexPath of spaCandidates) {
    try {
      const bytes = await fsp.readFile(indexPath);
      return reply.code(200).header('Content-Type', 'text/html; charset=utf-8').header('X-Content-Type-Options', 'nosniff').send(bytes);
    } catch {
      // try the next candidate
    }
  }
  return reply.code(404).header('Content-Type', 'text/plain; charset=utf-8').send('PREVIEW_BUNDLE_NOT_FOUND');
}

async function main(): Promise<void> {
  const staticRoot = resolveStaticRoot();
  const { inputRoot, repositoryRoot } = resolveInputRoot();
  if (fs.lstatSync(inputRoot).isSymbolicLink()) {
    throw new Error(`the admitted input root ${inputRoot} is a symbolic link and is refused`);
  }
  const port = Number(argumentValue('port', '4173'));
  const host = '127.0.0.1';

  const repository = new FileResearchHistoryRepository({ inputRoot, repositoryRoot: repositoryRoot ?? undefined });
  const service = new ResearchHistoryService({ repository });

  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, _body, done) => {
    done(new Error('WRITE_NOT_SUPPORTED'), undefined);
  });

  await registerResearchHistoryRoutes(app, {
    service,
    // The fixed reviewer is injected by the preview host. No request header, cookie or query
    // value can change the caller identity here.
    resolveContext: (_request): ResearchHistoryContext => ({ principal: G1_REVIEWER }),
  });

  app.setNotFoundHandler(async (request, reply) => {
    const pathname = request.url.split('?')[0];
    if (pathname.startsWith('/api/')) {
      if (researchHistoryRouteKind(pathname) && request.method !== 'GET') {
        return reply.code(405).header('Cache-Control', 'no-store').send({ code: 'METHOD_NOT_ALLOWED', message: 'the research history workspace is read only', retryable: false });
      }
      return reply.code(404).header('Cache-Control', 'no-store').send({ code: 'NOT_FOUND', message: 'unknown API route', retryable: false });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return reply.code(405).send({ code: 'METHOD_NOT_ALLOWED', message: 'the preview server only serves GET', retryable: false });
    }
    return serveStatic(staticRoot, pathname, reply);
  });

  await app.listen({ port, host });
  process.stdout.write(`${JSON.stringify({
    status: 'listening',
    url: `http://${host}:${port}`,
    staticRoot,
    inputRoot,
    principal: G1_REVIEWER.principalId,
    scopes: G1_REVIEWER.scopes,
    routes: [
      `GET ${RESEARCH_HISTORY_ROUTE_PREFIX}`,
      `GET ${RESEARCH_HISTORY_ROUTE_PREFIX}/:strategyKey`,
      `GET ${RESEARCH_HISTORY_ROUTE_PREFIX}/:strategyKey/evidence/:evidenceId`,
    ],
    clientRoutes: [...KNOWN_SPA_ROUTES],
  })}\n`);

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => { void shutdown(); });
  process.on('SIGINT', () => { void shutdown(); });
}

main().catch((error) => {
  process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
  process.exitCode = 1;
});
