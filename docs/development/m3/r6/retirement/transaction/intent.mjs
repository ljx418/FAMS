// FAMS R6a intent store: fixed path, exclusive create, fd/path identity-verified reads.
import { createHash, timingSafeEqual } from 'node:crypto';
import { constants as C, closeSync, fstatSync, fsyncSync, lstatSync, openSync, readSync, writeSync } from 'node:fs';

const PATH = '/tmp/swap-intent.json', DIR = '/tmp', CAP = 65536;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const same = (s, p) => s.dev === p.dev && s.ino === p.ino && s.size === p.size && s.nlink === 1n && s.isFile();

export function saveIntent(data) {
  const buf = Buffer.from(JSON.stringify(data), 'utf8');
  if (buf.length > CAP) throw new Error(`intent exceeds 64 KiB: ${buf.length} bytes`);
  const fd = openSync(PATH, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
  try {
    for (let n = 0; n < buf.length; ) {
      const written = writeSync(fd, buf, n, buf.length - n);
      if (!written) throw new Error('intent write stalled');
      n += written;
    }
    fsyncSync(fd);
  } finally { closeSync(fd); }
  const dir = openSync(DIR, C.O_RDONLY | C.O_DIRECTORY);
  try { fsyncSync(dir); } finally { closeSync(dir); }
  return sha(buf);
}

export function loadIntent(expected) {
  if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected)) throw new Error('expected: lowercase sha256 hex required');
  const p = lstatSync(PATH, { bigint: true });
  if (!same(p, p) || p.size > BigInt(CAP)) throw new Error('intent path rejected');
  const fd = openSync(PATH, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK);
  try {
    const a = fstatSync(fd, { bigint: true });
    if (!same(a, p)) throw new Error('path/fd identity mismatch');
    const buf = Buffer.alloc(Number(a.size));
    let n = 0;
    while (n < buf.length) { const r = readSync(fd, buf, n, buf.length - n, n); if (!r) break; n += r; }
    if (n !== buf.length || !same(fstatSync(fd, { bigint: true }), p) || !same(lstatSync(PATH, { bigint: true }), p)) throw new Error('intent changed during read');
    if (!timingSafeEqual(Buffer.from(sha(buf), 'hex'), Buffer.from(expected, 'hex'))) throw new Error('digest mismatch');
    return JSON.parse(buf.toString('utf8'));
  } finally { closeSync(fd); }
}
