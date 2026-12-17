// served.mjs — 逐个串行核对 http://127.0.0.1:3000 已提供的文件与磁盘字节一致（不启动服务）。
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';

const ORIGIN = 'http://127.0.0.1:3000';
const PATH_RE = /^(?:index\.html|daily-portfolio-review-human-checklist\.html|diagrams\/fams-investment-workflow\.html|fams-user-guide\.html|formal-release-human-checklist\.html|assets\/[A-Za-z0-9._-]+\.(?:js|css))$/;
const MIME = { html: ['text/html'], js: ['text/javascript', 'application/javascript'], css: ['text/css'] };

export async function verifyServed(dist, paths) {
  if (typeof dist !== 'string' || !isAbsolute(dist)) throw new Error('dist must be an absolute directory');
  if (!Array.isArray(paths) || paths.length === 0) throw new Error('paths must be a non-empty array');
  if (new Set(paths).size !== paths.length) throw new Error('paths must not contain duplicates');
  const kinds = new Set();
  for (const p of paths) {
    if (typeof p !== 'string' || !PATH_RE.test(p)) throw new Error(`path not allowed: ${String(p)}`);
    kinds.add(p.endsWith('.html') ? 'html' : p.split('.').at(-1));
  }
  for (const k of Object.keys(MIME)) if (!kinds.has(k)) throw new Error(`paths must include a ${k} file`);
  if ((await lstat(dist)).isSymbolicLink()) throw new Error(`symlink not allowed: ${dist}`);
  const root = await realpath(dist);
  let files = 0, bytes = 0;
  for (const p of paths) {
    let cur = dist, st;
    for (const seg of p.split('/')) {
      st = await lstat(cur = join(cur, seg));
      if (st.isSymbolicLink()) throw new Error(`symlink not allowed: ${cur}`);
    }
    const rel = relative(root, await realpath(cur));
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`path escapes dist: ${p}`);
    if (!st.isFile() || st.size === 0) throw new Error(`not a non-empty regular file: ${p}`);
    const disk = await readFile(cur);
    const res = await fetch(p === 'index.html' ? `${ORIGIN}/` : `${ORIGIN}/${p}`, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (res.status !== 200) throw new Error(`${p}: expected HTTP 200, got ${res.status}`);
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!MIME[p.endsWith('.html') ? 'html' : p.split('.').at(-1)].includes(type)) throw new Error(`${p}: unexpected MIME ${type || '(none)'}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length === 0 || !body.equals(disk)) throw new Error(`${p}: served bytes differ from disk`);
    files += 1;
    bytes += body.length;
  }
  return { files, bytes };
}
