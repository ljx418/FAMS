// R6a · 切换清单增量校验：checkDelta(original, updated)
// 两数组已按 path 排序，每项 {path, N, C, R, forward, rollback}，N/C/R 为 null 或 {sha256, bytes}
// 只做范围与不变性校验，不校验 forward/rollback 分类字段与哈希格式
import assert from 'node:assert/strict';

const BASES = [
  'backend/dist/normalServer',
  'backend/dist/services/review/alipayResearchWorkflowScheduler',
  'backend/dist/services/review/alipayResearchWorkflowService',
];
const EXTS = ['.js', '.js.map', '.d.ts', '.d.ts.map'];

const C_ALLOWED = new Set(BASES.flatMap((base) => EXTS.map((ext) => base + ext)));
const R_ALLOWED = new Set(BASES.map((base) => base + '.js'));
const REQUIRED = BASES.map((base) => base + '.js');

// null / undefined 严格区分；对象按 sha256 + bytes 比较
const same = (a, b) => {
  if (a == null || b == null) return a === b;
  return a.sha256 === b.sha256 && a.bytes === b.bytes;
};

const uniquePaths = (list) => {
  const set = new Set(list.map((item) => item.path));
  assert.equal(set.size, list.length, 'path 不得重复');
};

export function checkDelta(original, updated) {
  assert.ok(Array.isArray(original) && Array.isArray(updated), 'original / updated 必须为数组');
  assert.equal(updated.length, original.length, '条目数量必须相同（不能增删）');
  uniquePaths(original);
  uniquePaths(updated);

  const changedC = [];
  const changedR = [];

  for (let i = 0; i < original.length; i++) {
    const before = original[i];
    const after = updated[i];
    assert.equal(after.path, before.path, `第 ${i} 项 path 不一致`);

    assert.ok(same(before.N, after.N), `N 必须保持不变：${before.path}`);

    for (const side of ['C','R']) {
      assert.equal(Boolean(before[side]), Boolean(after[side]), before.path);
    }
    if (!same(before.C, after.C)) {
      assert.ok(C_ALLOWED.has(before.path), `C 变化不在允许范围：${before.path}`);
      changedC.push(before.path);
    }
    if (!same(before.R, after.R)) {
      assert.ok(R_ALLOWED.has(before.path), `R 变化不在允许范围：${before.path}`);
      changedR.push(before.path);
    }
  }

  for (const required of REQUIRED) {
    assert.ok(changedC.includes(required), `三个 .js 的 C 必须变化：${required}`);
    assert.ok(changedR.includes(required), `三个 .js 的 R 必须变化：${required}`);
  }

  return { C: changedC, R: changedR };
}
