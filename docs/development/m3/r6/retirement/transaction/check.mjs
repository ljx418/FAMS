import { readdirSync, lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const ROOTS = ['backend', 'frontend', 'scripts'], ASSET = 'frontend/dist/assets/', VERS = ['N', 'C', 'R'], SHA = /^[0-9a-f]{64}$/;
const okEntry = (e) => !!e && SHA.test(e.sha256) && Number.isSafeInteger(e.bytes) && e.bytes >= 0;
const okPath = (p) => typeof p === 'string' && p !== '' && !p.includes('\\') && !p.startsWith('/') && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

export function check(target, rows, version, extra = []) {
  if (typeof target !== 'string' || !target.startsWith('/')) throw new Error('target must be an absolute path');
  if (!VERS.includes(version) || !Array.isArray(rows) || !Array.isArray(extra)) throw new Error('bad version, rows or extra');
  const paths = new Set(), base = target, want = new Map(), seen = new Set(), errs = [];
  const bs = lstatSync(base); if (bs.isSymbolicLink() || !bs.isDirectory()) throw new Error('target must be a real directory');
  for (const r of rows) {
    if (!r || !okPath(r.path)) throw new Error(`bad row path: ${JSON.stringify(r?.path)}`);
    if (paths.has(r.path)) throw new Error(`duplicate row path: ${r.path}`);
    paths.add(r.path);
    if (r[version]) { if (!okEntry(r[version])) throw new Error(`bad entry: ${r.path}`); want.set(r.path, r[version]); }
  }
  const pins = new Set();
  for (const p of extra) {
    if (!okPath(p) || !p.startsWith(ASSET) || pins.has(p) || want.has(p)) throw new Error(`extra rejected: ${p}`);
    pins.add(p);
    const match = rows.filter((r) => r.path === p);
    const hit = match.flatMap((r) => VERS.map((v) => r[v]).filter(Boolean));
    const uniq = new Set(hit.map((e) => `${e.sha256}:${e.bytes}`));
    if (match.length !== 1 || uniq.size !== 1 || !okEntry(hit[0])) throw new Error(`extra pin not unique: ${p}`);
    const [sha256, bytes] = [...uniq][0].split(':');
    want.set(p, { sha256, bytes: Number(bytes) });
  }
  let count = 0;
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir).sort()) {
      const abs = `${dir}/${name}`, p = rel ? `${rel}/${name}` : name, st = lstatSync(abs);
      if (rel === '' && !ROOTS.includes(name)) { errs.push(`${p}: unexpected root entry`); continue; }
      if (st.isSymbolicLink()) errs.push(`${p}: symlink`);
      else if (st.isDirectory()) {
        if (want.has(p)) errs.push(`${p}: expected file, found directory`);
        else walk(abs, p);
      } else if (!st.isFile()) errs.push(`${p}: not a regular file`);
      else if (st.nlink !== 1) errs.push(`${p}: extra hard link`);
      else {
        const e = want.get(p), buf = readFileSync(abs);
        if (!e || rel === '') errs.push(`${p}: unexpected file`);
        else if (createHash('sha256').update(buf).digest('hex') !== e.sha256 || buf.length !== e.bytes) errs.push(`${p}: content mismatch`);
        else count++;
        seen.add(p);
      }
    }
  };
  walk(base, '');
  for (const p of want.keys()) if (!seen.has(p)) errs.push(`${p}: missing`);
  if (errs.length) throw new Error('R6a check failed:\n' + errs.sort().join('\n'));
  return count;
}
