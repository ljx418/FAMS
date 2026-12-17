export function steps(rows, from, to) {
  const NEXT = { N: 'C', C: 'R', R: 'C' };
  if (!Object.hasOwn(NEXT,from) || NEXT[from] !== to) throw new Error(`不支持的方向 ${from}→${to}`);
  const actions = [], retain = [];
  const isAsset = (p) => p.startsWith('frontend/dist/assets/');
  const isIndex = (p) => p === 'frontend/dist/index.html';
  const inScope = (p) => p === 'scripts/fams-task-recovery-lifecycle.mjs' || p.startsWith('backend/dist/') || p.startsWith('frontend/dist/');
  if (!rows.some(r=>isIndex(r.path) && r[from] && r[to])) throw Error('index pair required');
  for (const r of rows) {
    const path = r.path, before = r[from] ?? null, after = r[to] ?? null;
    if (!inScope(path)) throw Error('outside dist');
    if (!before && !after) continue;
    if (before && after && before.sha256 === after.sha256 && before.bytes === after.bytes) continue;
    if (isAsset(path)) {
      if (before && after) throw new Error(`拒绝同名不同内容的 assets: ${path}`);
      if (before) { retain.push(path); continue; }
    }
    if (isIndex(path) && !(before && after)) throw new Error(`index.html 仅允许双侧均存在时替换: ${path}`);
    actions.push({ path, before, after });
  }
  // 顺序可复现：普通动作按 path 升序，index.html 恒为最后一步替换。
  const rank = (a) => (isIndex(a.path) ? 1 : 0);
  actions.sort((a, b) => rank(a) - rank(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  retain.sort();
  // At execution, recheck any previously retained asset before reusing it.
  return { actions, retain };
}
