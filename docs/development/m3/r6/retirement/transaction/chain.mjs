import { createHash } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX = 16 * 1024;
const DIGEST = /^[0-9a-f]{64}$/;
const fail = (msg) => { throw new Error(`chain: ${msg}`); };
const digest = (buf) => createHash('sha256').update(buf).digest('hex');
const fileOf = (dir, round) => join(dir, `round-${round}.json`);
function check(dir, round) {
  if (!Number.isInteger(round) || round < 1 || round > 3) fail('round must be an integer 1-3');
  if (typeof dir !== 'string' || dir === '') fail('dir must be a non-empty path string');
}

export function save(dir, round, data) {
  check(dir, round);
  const body = Buffer.from(JSON.stringify({ round, data }));
  if (body.byteLength > MAX) fail('payload exceeds 16KiB');
  const fd = openSync(fileOf(dir, round), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    fchmodSync(fd, 0o600);
    writeFileSync(fd, body);
    fsyncSync(fd);
  } finally { closeSync(fd); }
  const parent=openSync(dir,constants.O_RDONLY | constants.O_DIRECTORY);
  try { fsyncSync(parent); } finally { closeSync(parent); }
  const sha=digest(body);
  load(dir,round,sha);
  return sha;
}

export function load(dir, round, sha) {
  check(dir, round);
  if (typeof sha !== 'string' || !DIGEST.test(sha)) fail('sha must be 64 lowercase hex chars');
  const p = fileOf(dir, round);
  const fd = openSync(p, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd,{bigint:true}), ls = lstatSync(p,{bigint:true});
    if (!st.isFile() || st.nlink !== 1n || st.size > MAX) fail('need a single-link regular file within 16KiB');
    if (ls.isSymbolicLink() || ls.dev !== st.dev || ls.ino !== st.ino) fail('path and descriptor identity differ');
    const buf = Buffer.alloc(Number(st.size));
    for (let got = 0; got < st.size; ) { const n = readSync(fd, buf, got, buf.length - got, got); if (n <= 0) fail('short read'); got += n; }
    if (digest(buf) !== sha) fail('digest mismatch');
    const obj = JSON.parse(buf.toString('utf8'));
    if (obj === null || typeof obj !== 'object' || obj.round !== round) fail('round field mismatch');
    return obj.data;
  } finally { closeSync(fd); }
}
