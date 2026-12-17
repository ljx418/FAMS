#!/usr/bin/env node
// FAMS R6a PERF6(mode=installed) 门禁自检：stdin 读 JSON 数组，核对 N/C 记录、样本、p95 与 1.2 倍预算。
// 退出码 0=通过，1=未达标，2=证据不完整；任何缺项都算不通过，不做宽松放行。
import { readFileSync } from 'node:fs';

const NAMES = ['query.holdings', 'review.detail.alipay', 'review.detail.tonghuashun', 'query.taskStatus', 'history.list'];
const TREES = ['N', 'C'], HOT = 60, BUDGET = 1.2, EPS = 0.00011;
const num = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const key = (t, n) => `${t}/${n}`;
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.max(1, Math.ceil(0.95 * a.length - 1e-9)) - 1];

const bad = [], fail = [], paths = [];
let arr = null;
try { arr = JSON.parse(readFileSync(0, 'utf8')); } catch { bad.push('stdin 不是合法 JSON'); }
if (!Array.isArray(arr)) bad.push('输入不是 JSON 数组');
else {
  const rows = arr.filter((r) => r && typeof r === 'object' && r.mode === 'installed');
  const recs = rows.filter((r) => typeof r.tree === 'string' && typeof r.name === 'string');
  const cmps = rows.filter((r) => !('tree' in r) && typeof r.name === 'string' && typeof r.relativePass === 'boolean');
  const meta = rows.filter(r => !('name' in r));
  if (rows.length !== arr.length || meta.length !== 3 || rows.length !== recs.length + cmps.length + meta.length)
    bad.push('意外行或缺少元数据');
  const artifacts = meta.find(r => Array.isArray(r.artifacts))?.artifacts;
  for (const t of TREES) {
    const run = meta.find(r => r.tree === t);
    if (artifacts?.length !== 2 || !artifacts.some(a => a?.tree === t && /^[a-f0-9]{64}$/.test(a.entrySha256)) ||
        run?.main !== 'dist/index.js' || run.hotCount !== HOT || run.warmCount !== 10 || !num(run.readyMs))
      bad.push(t + ' 安装身份或采样参数不完整');
  }
  const map = new Map();
  for (const r of recs) {
    const k = key(r.tree, r.name);
    if (!TREES.includes(r.tree) || !NAMES.includes(r.name)) bad.push(`未知记录 ${k}`);
    if (map.has(k)) bad.push(`重复记录 ${k}`); else map.set(k, r);
  }
  for (const n of NAMES) for (const t of TREES) {
    const k = key(t, n), r = map.get(k);
    if (!r) { bad.push(`缺记录 ${k}`); continue; }
    if (!Number.isInteger(r.failures)) bad.push(`${k} failures 缺失`); else if (r.failures) fail.push(`${k} failures=${r.failures}`);
    if (!Array.isArray(r.failedSamples)) bad.push(`${k} failedSamples 缺失`); else if (r.failedSamples.length !== r.failures) bad.push(`${k} failedSamples 数量不符`);
    if (!num(r.coldMs)) bad.push(`${k} coldMs 非正有限数`);
    if (!Array.isArray(r.hotMs) || r.hotMs.length !== HOT || !r.hotMs.every(num)) bad.push(`${k} hotMs 非${HOT}个正有限数`);
    else if (!num(r.p95Ms) || r.p95Ms !== p95(r.hotMs)) bad.push(`${k} p95Ms 与最近秩不符`);
  }
  for (const c of cmps) if (!NAMES.includes(c.name)) bad.push(`未知比较行 ${c.name}`);
  for (const n of NAMES) {
    const list = cmps.filter((c) => c.name === n);
    if (list.length !== 1) { bad.push(`比较行 ${n} 数量=${list.length}`); continue; }
    const [c] = list;
    if (!num(c.nP95Ms) || !num(c.cP95Ms)) { bad.push(`比较行 ${n} 缺 nP95Ms/cP95Ms`); continue; }
    const N = map.get(key('N', n)), C = map.get(key('C', n));
    if (N && c.nP95Ms !== N.p95Ms) bad.push(`比较行 ${n} nP95Ms 与 N 记录不符`);
    if (C && c.cP95Ms !== C.p95Ms) bad.push(`比较行 ${n} cP95Ms 与 C 记录不符`);
    const ratio = c.cP95Ms / c.nP95Ms, near = Math.abs(ratio - BUDGET) <= EPS, expect = c.cP95Ms <= BUDGET * c.nP95Ms;
    if (!num(c.ratio) || Math.abs(c.ratio - ratio) > EPS || (!near && expect !== c.relativePass)) bad.push(`比较行 ${n} 原判与复算矛盾 ratio=${ratio}`);
    const judge = near ? c.relativePass : expect;
    if (!judge) fail.push(`${n} 超 ${BUDGET} 倍预算 ratio=${ratio}`);
    paths.push({ name: n, nP95Ms: c.nP95Ms, cP95Ms: c.cP95Ms, ratio, relativePass: c.relativePass, ok: judge });
  }
}
const code = bad.length ? 2 : fail.length ? 1 : 0;
console.log(JSON.stringify({ conclusion: ['pass', 'fail', 'incomplete'][code], exit: code, paths, evidence: bad, failed: fail }));
process.exitCode = code;
