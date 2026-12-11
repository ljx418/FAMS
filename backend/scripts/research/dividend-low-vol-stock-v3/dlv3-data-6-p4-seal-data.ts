/** Seal the exact public-data partition used by the P4-RUN Codex fix. */
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(new URL(import.meta.url).pathname, '..', '..', '..', '..'));
const argv = process.argv.slice(2);
const index = argv.indexOf('--root');
if (index < 0 || !argv[index + 1]) throw new Error('missing --root');
const root = resolve(argv[index + 1]!);
const permitted = realpathSync(join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch'));
const parent = realpathSync(resolve(root, '..'));
if (parent !== permitted || !root.split(/[\\/]/).at(-1)?.startsWith('P4-RUN-CODEX-FIX-DATA-') || lstatSync(root).isSymbolicLink()) {
  throw new Error(`P4_DATA_SEAL_PATH_REFUSED: ${root}`);
}
const files = (function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name !== 'SHA256SUMS') out.push(relative(root, path).replace(/\\/g, '/'));
  }
  return out;
})(root).sort();
const sha256 = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
const lines = files.map((path) => `${sha256(join(root, path))}  ${path}`);
writeFileSync(join(root, 'SHA256SUMS'), `${lines.join('\n')}\n`, 'utf8');
process.stdout.write(`sealed ${files.length} P4 public-data files\n`);
