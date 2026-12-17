// swap.mjs — FAMS R6a：固定三路径 target→undo、stage→target 换装助手（Node ESM，仅 node:fs / node:path）
// 前提：/tmp/target、/tmp/stage 为已备好的独立树，/tmp/undo 初始不存在。状态只在内存，无持久日志。
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, renameSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const T = '/tmp/target', S = '/tmp/stage', U = '/tmp/undo';
const ITEMS = [['backend/dist', 'dir'], ['scripts/fams-task-recovery-lifecycle.mjs', 'file'], ['frontend/dist', 'dir']];

const fail = (m) => { throw new Error(`swap: ${m}`); };
const stat = (p) => { try { return lstatSync(p, { bigint: true }); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const kindOf = (s) => (!s ? null : s.isDirectory() ? 'dir' : s.isFile() ? 'file' : null); // 符号链接等一律 null
const snap = (s) => (s ? { dev: s.dev, ino: s.ino, kind: kindOf(s) } : null); // bigint dev/ino + 类型
const same = (p, want) => { const a = snap(stat(p)); return !!a && !!want && a.dev === want.dev && a.ino === want.ino && a.kind === want.kind; };
const realDir = (p, dev) => { const s = stat(p); if (kindOf(s) !== 'dir' || s.dev !== dev) fail(`${p} 不是同卷真目录`); };
const plain = (p, kind) => { // 准备期：类型、硬链接数、同卷真父目录
  const s = stat(p);
  if (kindOf(s) !== kind) fail(`${p} 不是 ${kind}（链接被拒）`);
  if (kind === 'file' && s.nlink !== 1n) fail(`${p} 有额外硬链接`);
  realDir(dirname(p), s.dev);
  return { p, id: snap(s), dev: s.dev };
};
const syncDir = (p) => { const fd = openSync(p, 'r'); try { fsyncSync(fd); } finally { closeSync(fd); } };
const move = (from, to, id, fence, tag, mark) => {
  fence(tag, from, to);
  const s = stat(from);
  if (!s || !same(from, id) || (s.isFile() && s.nlink !== 1n)) fail(`${from} 源身份不符`);
  if (stat(to)) fail(`${to} 已存在，拒绝覆盖`);
  renameSync(from, to);
  mark(); // fsync failure must not hide the completed rename.
  syncDir(dirname(from)); syncDir(dirname(to));
  if (stat(from) || !same(to, id)) fail(`${to} 落点核验失败`);
};

export function prepareSwap(...args) { // 不接受外部路径；纯只读校验，不改盘
  if (args.length) fail('不接受外部路径');
  const plan = ITEMS.map(([rel, kind]) => ({ rel, old: plain(join(T, rel), kind), neu: plain(join(S, rel), kind), out: false, in: false }));
  const dev = plan[0].old.dev;
  if (plan.some((i) => i.old.dev !== dev || i.neu.dev !== dev)) fail('target 与 stage 不在同一卷');
  for (const r of [T, S, '/tmp']) realDir(r, dev);
  if (stat(U)) fail(`${U} 已存在`);
  const made = new Map();
  const parents = new Map([T,S,...plan.flatMap(i=>[dirname(i.old.p),dirname(i.neu.p)])].map(p=>[p,snap(stat(p))]));
  const guard = () => {
    for (const [p,id] of [...parents,...made]) if (!same(p,id)) fail('directory drift: '+p);
  };
  const mk = d => {
    guard();
    if (!made.has(d)) {
      mkdirSync(d);
      realDir(d,dev);
      made.set(d,snap(stat(d)));
    }
  };
  const checked = fn => (...args) => { fn(...args); guard(); };
  const need = (f, n) => { if (typeof f !== 'function') fail(`${n} 需要 fence 回调`); };
  const install = (fence) => {
    need(fence, 'install');
    mk(U);
    for (const it of plan) {
      if (!it.out) { mk(join(U, it.rel.split('/')[0])); move(it.old.p, join(U, it.rel), it.old.id, checked(fence), 'out', () => { it.out = true; }); }
      if (!it.in) { move(it.neu.p, it.old.p, it.neu.id, checked(fence), 'in', () => { it.in = true; }); }
    }
  };
  const rollback = (fence) => { // 逆序：先退 stage 新件，再退 undo 原件；可重复调用
    need(fence, 'rollback');
    for (const it of [...plan].reverse()) {
      const dirty = it.in || it.out;
      if (it.in) { move(it.old.p, it.neu.p, it.neu.id, checked(fence), 'in-back', () => { it.in = false; }); }
      if (it.out) { move(join(U, it.rel), it.old.p, it.old.id, checked(fence), 'out-back', () => { it.out = false; }); }
      if (!dirty && (!same(it.old.p, it.old.id) || !same(it.neu.p, it.neu.id))) fail(`${it.rel} 身份未知，拒绝回滚`);
    }
    for (const d of [...made.keys()].reverse()) {
      guard();
      rmdirSync(d);
      made.delete(d);
    }
  };
  return { install, rollback };
}
