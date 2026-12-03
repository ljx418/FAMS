import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const stubs = ['backend/node_modules', 'frontend/node_modules', 'dependencies/browser', 'dependencies/playwright-core'];
export function snapshotDirectories(rows) {
  const directories = new Set(stubs);
  for (const relative of [...stubs, ...rows.map(row => row.path)]) {
    for (let dir = path.posix.dirname(relative); dir !== '.'; dir = path.posix.dirname(dir)) directories.add(dir);
  }
  return directories;
}

export function validateSourceSnapshot(root, rows) {
  const reject = () => { throw Error('SOURCE_SNAPSHOT_REJECTED'); };
  try {
    if (!Array.isArray(rows) || !rows.length || fs.realpathSync(root) !== root) reject();
    const top = fs.lstatSync(root);
    if (!top.isDirectory() || (top.mode & 0o777) !== 0o700) reject();
    const files = new Map();
    for (const row of rows) {
      if (typeof row.path !== 'string' || path.posix.isAbsolute(row.path) || row.path.includes('\\')
        || row.path.split('/').some(part => !part || part === '.' || part === '..') || row.path === 'SHA256SUMS'
        || !/^[a-f0-9]{64}$/.test(row.sha256) || !Number.isSafeInteger(row.bytes) || row.bytes < 0 || files.has(row.path)) reject();
      files.set(row.path, row);
    }
    const sums = Buffer.from(rows.map(row => `${row.sha256}  ${row.path}\n`).join(''));
    files.set('SHA256SUMS', { bytes: sums.length, sha256: sha(sums) });
    const directories = snapshotDirectories(rows), seen = new Set();
    const walk = relative => {
      const absolute = path.join(root, relative), stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink() || fs.realpathSync(absolute) !== absolute) reject();
      if (stat.isDirectory()) {
        if (relative && !directories.has(relative)) reject();
        for (const name of fs.readdirSync(absolute)) walk(relative ? `${relative}/${name}` : name);
      } else {
        const expected = files.get(relative);
        if (!stat.isFile() || !expected || stat.nlink !== 1 || (stat.mode & 0o222) !== 0 || stat.size !== expected.bytes) reject();
        if (sha(fs.readFileSync(absolute)) !== expected.sha256) reject();
        seen.add(relative);
      }
    };
    walk('');
    if (seen.size !== files.size || [...directories].some(dir => !fs.existsSync(path.join(root, dir)))) reject();
    return { files: seen.size, ordinaryReadonlyFiles: true, exactFileSet: true, linksRejected: true };
  } catch { reject(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [root, identityPath] = process.argv.slice(2), identity = JSON.parse(fs.readFileSync(identityPath, 'utf8'));
    if (identity.runtimeScripts?.['validate-sb-source-snapshot.mjs'] !== sha(fs.readFileSync(fileURLToPath(import.meta.url)))) throw Error('SOURCE_SNAPSHOT_REJECTED');
    if (identity.source !== root) throw Error('SOURCE_SNAPSHOT_REJECTED');
    validateSourceSnapshot(root, identity.sourceFiles);
  } catch { process.stderr.write('SOURCE_SNAPSHOT_REJECTED\n'); process.exitCode = 1; }
}
