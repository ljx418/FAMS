const ILLEGAL = /[\x00-\x1F\x7F<>:"|?*]/;
const DEVICE = /^(CON|PRN|AUX|NUL|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const VERS = ['N', 'C', 'R'];

function pathProblem(p) {
  if (typeof p !== 'string' || p === '') return 'empty path';
  if (p === 'scripts/fams-task-recovery-lifecycle.mjs') return null;
  if (!/^(backend|frontend)\/dist\/.+/.test(p)) return 'outside dist';
  if (p.includes('\\')) return 'backslash';
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return 'absolute path';
  for (const s of p.split('/')) {
    if (s === '') return 'empty segment';
    if (s === '.' || s === '..') return 'dot segment';
    if (ILLEGAL.test(s)) return 'control or illegal char';
    if (DEVICE.test(s.split('.')[0].trimEnd())) return 'device name';
    if (/[. ]$/.test(s)) return 'trailing dot or space';
  }
  return null;
}

function entryProblem(e) {
  if (!e || typeof e !== 'object') return 'entry is not an object';
  if (typeof e.sha256 !== 'string' || !SHA256.test(e.sha256)) return 'bad sha256';
  if (!Number.isSafeInteger(e.bytes) || e.bytes < 0) return 'bad bytes';
  return null;
}

function classify(a, b) {
  if (!a && !b) return 'equal';
  if (!a) return 'create';
  if (!b) return 'remove';
  return a.sha256 === b.sha256 && a.bytes === b.bytes ? 'equal' : 'replace';
}

export function compare(trees) {
  const errs = [];
  const lower = new Map();
  const files = new Set();
  for (const v of VERS) {
    const m = trees?.[v];
    if (!(m instanceof Map)) throw new TypeError(`trees.${v} must be a Map`);
    for (const [p, e] of m) {
      const why = pathProblem(p) ?? entryProblem(e);
      if (why) errs.push(`${v} ${JSON.stringify(p)}: ${why}`);
      if (typeof p !== 'string') continue;
      const k = p.normalize('NFC').toUpperCase();
      const parts = p.split('/');
      for (let i=1; i<parts.length; i++) {
        const part = parts.slice(0,i).join('/');
        const folded = part.normalize('NFC').toUpperCase();
        if (lower.has(folded) && lower.get(folded) !== part) errs.push('directory case collision: '+part);
        else lower.set(folded,part);
      }
      if (lower.has(k) && lower.get(k) !== p) errs.push(`case collision: ${JSON.stringify(lower.get(k))} vs ${JSON.stringify(p)}`);
      else lower.set(k, p);
      files.add(k);
    }
  }
  for (const k of files) {
    const segs = k.split('/');
    for (let i = 1; i < segs.length; i++) {
      const anc = segs.slice(0, i).join('/');
      if (files.has(anc)) errs.push(`dir/file conflict: ${JSON.stringify(lower.get(anc))} vs ${JSON.stringify(lower.get(k))}`);
    }
  }
  if (errs.length) throw new Error('R6 manifest check failed:\n' + errs.sort().join('\n'));

  const pick = (v, p) => {
    const e = trees[v].get(p);
    return e ? { sha256: e.sha256, bytes: e.bytes } : null;
  };
  const paths = new Set();
  for (const v of VERS) for (const p of trees[v].keys()) paths.add(p);
  const rows = [...paths].map((p) => {
    const N = pick('N', p), C = pick('C', p), R = pick('R', p);
    return { path: p, N, C, R, forward: classify(N, C), rollback: classify(C, R) };
  });
  const key = (p) => Buffer.from(p, 'utf8');
  rows.sort((a, b) => key(a.path).compare(key(b.path)));
  return rows;
}
