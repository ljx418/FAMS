import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, save } from './chain.mjs';

const withDir = (t) => { const d = mkdtempSync(join(tmpdir(), 'chain-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

test('save/load 往返：摘要为小写 hex，文件 0600', (t) => {
  const dir = withDir(t);
  for (const round of [1, 2, 3]) {
    const data = { round, note: 'ok' }, hex = save(dir, round, data);
    assert.match(hex, /^[0-9a-f]{64}$/);
    assert.deepEqual(load(dir, round, hex), data);
    assert.equal(statSync(join(dir, `round-${round}.json`)).mode & 0o777, 0o600);
  }
});

test('拒绝重复写与非法 round', (t) => {
  const dir = withDir(t), hex = save(dir, 1, 'a');
  assert.throws(() => save(dir, 1, 'b'), /EEXIST/);
  assert.equal(load(dir, 1, hex), 'a');
  for (const bad of [0, 4, 1.5, '1', null, undefined, NaN]) {
    assert.throws(() => save(dir, bad, 'x'), /round/); assert.throws(() => load(dir, bad, hex), /round/);
  }
});

test('拒绝畸形摘要、错误摘要、缺失文件与 round 字段不符', (t) => {
  const dir = withDir(t), hex = save(dir, 2, { v: 1 });
  assert.throws(() => load(dir, 2, hex.toUpperCase()), /sha/); assert.throws(() => load(dir, 2, 'abc'), /sha/);
  assert.throws(() => load(dir, 2, sha(Buffer.from('other'))), /digest/);
  assert.throws(() => load(dir, 1, hex), /ENOENT/);
  const tampered = Buffer.from(JSON.stringify({ round: 3, data: { v: 1 } })); writeFileSync(join(dir, 'round-2.json'), tampered);
  assert.throws(() => load(dir, 2, sha(tampered)), /round/);
});

test('拒绝符号链接、目录与多链接文件', (t) => {
  const dir = withDir(t), hex = save(dir, 1, 'x'), real = join(dir, 'round-1.json');
  symlinkSync(real, join(dir, 'round-2.json'));
  assert.throws(() => load(dir, 2, hex), /ELOOP|chain/);
  mkdirSync(join(dir, 'round-3.json'));
  assert.throws(() => load(dir, 3, hex), /chain/);
  linkSync(real, join(dir, 'hard'));
  assert.throws(() => load(dir, 1, hex), /chain/);
});

test('拒绝超过 16KiB 的写入与读取', (t) => {
  const dir = withDir(t), big = Buffer.alloc(16 * 1024 + 1, 0x61);
  assert.throws(() => save(dir, 1, big.toString()), /chain/);
  writeFileSync(join(dir, 'round-1.json'), big);
  assert.throws(() => load(dir, 1, sha(big)), /chain/);
});
