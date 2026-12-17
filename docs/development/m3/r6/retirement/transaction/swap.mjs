// swap.mjs — FAMS R6a：固定三路径 target→undo、stage→target 换装助手（Node ESM，仅 node:fs / node:path）
// The durable fixture keeps empty undo directories for repeat recovery.
import assert from 'node:assert/strict';
import { saveIntent, loadIntent } from './intent.mjs';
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
  return bind(plan,dev,made,parents,false);
}

const roots = [T,S,U];
const dirs = roots.flatMap(root=>[root,...ITEMS.map(([rel])=>dirname(join(root,rel)))]);
function pin(p,kind){
  const s=stat(p);
  if(!s)return null;
  assert.equal(kindOf(s),kind);
  if(kind==='file')assert.equal(s.nlink,1n);
  return [String(s.dev),String(s.ino)];
}

export function sealSwap(scope){
  prepareSwap();
  for(const d of dirs.slice(-4))mkdirSync(d);
  for(const d of [...dirs].reverse())syncDir(d);
  const parents=dirs.map(d=>pin(d,'dir'));
  const pairs=ITEMS.map(([rel,kind])=>[pin(join(T,rel),kind),pin(join(S,rel),kind)]);
  const ids=[...parents,...pairs.flat()];
  assert(ids.every(x=>x&&x[0]===parents[0][0]));
  assert.equal(new Set(ids.map(x=>x[1])).size,ids.length);
  return saveIntent({scope,root:pin('/tmp','dir'),parents,pairs});
}

// A forward move or its inverse always leaves exactly one prefix of the six
// moves present. Reject any other layout before touching even the first path.
export function reopenSwap(hash,scope){
  const saved=loadIntent(hash);
  assert.equal(saved.scope,scope);
  assert.deepEqual(saved.root,pin('/tmp','dir'));
  assert.deepEqual(saved.parents,dirs.map(d=>pin(d,'dir')));
  const parents=new Map(dirs.map(p=>[p,snap(stat(p))]));
  const bits=[];
  const plan=ITEMS.map(([rel,kind],i)=>{
    const [old,neu]=saved.pairs[i];
    const [a,b,c]=roots.map(r=>pin(join(r,rel),kind));
    const out=c!==null,inside=b===null;
    assert.deepEqual([a,b,c],inside?[neu,null,old]:out?[null,neu,old]:[old,neu,null],'layout drift');
    bits.push(+out,+inside);
    const item=(root,[dev,ino])=>({p:join(root,rel),id:{dev:BigInt(dev),ino:BigInt(ino),kind}});
    return {rel,old:item(T,old),neu:item(S,neu),out,in:inside};
  });
  assert.match(bits.join(''),/^1*0*$/);
  return {depth:bits.filter(Boolean).length,...bind(plan,BigInt(saved.root[0]),new Map(),parents,true)};
}

function bind(plan,dev,made,parents,sealed){
  const guard = () => {
    for (const [p,id] of [...parents,...made]) if (!same(p,id)) fail('directory drift: '+p);
  };
  const mk = d => {
    guard();
    if (sealed) { assert(parents.has(d)); return; }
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
