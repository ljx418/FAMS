// R6a · 复盘列表与详情/工作流一致性校验
// api(path) 返回解包后的 JSON；断言消息只含位置与规则，不回显任何业务数据
import assert from 'node:assert/strict';

const LIST = '/api/v1/daily-reviews?userId=default&limit=50';
const SCHEMA = 'fams.daily-portfolio-review-list.v1';

// 用 assert.ok 包裹严格比较：失败时只输出规则说明，不打印实际值
const eq = (actual, expected, msg) => assert.ok(actual === expected, msg);

export async function verifyList(api, expectedIds) {
  const list = await api(LIST);

  eq(list?.schemaVersion, SCHEMA, '列表 schemaVersion 不符');
  eq(list?.hasMore, false, 'hasMore 必须为 false');
  eq(list?.nextCursor, null, 'nextCursor 必须为 null');

  const items = list?.items;
  assert.ok(Array.isArray(items), 'items 必须为数组');

  const ids = items.map((item) => item?.id);
  eq(new Set(ids).size, ids.length, 'items 存在重复 id（不重）');
  eq(ids.length, expectedIds.length, 'items 条数与预期不一致（不漏 / 无 foreign）');
  for (let i = 0; i < expectedIds.length; i++) {
    eq(ids[i], expectedIds[i], `第 ${i} 项 id 顺序或取值不符`);
  }

  assert.ok(!ids.includes('foreign') && ids.includes('buy') && ids.includes('vol'));
  for (const item of items.filter(x => x.id === 'buy' || x.id === 'vol')) {
    const id = item?.id;
    const base = `/api/v1/daily-reviews/${encodeURIComponent(id)}`;
    const detail = await api(`${base}?userId=default`);
    const workflow = await api(`${base}/workflow?userId=default`);

    eq(detail?.id, id, '详情 id 与列表项不一致');
    eq(detail?.operationId, item?.operationId, '详情 operationId 与列表项不一致');
    eq(detail?.operationId, `op-${id}`, 'operationId 必须为 op-{id}');

    const reportReviewId = detail?.report?.reviewId;
    eq(reportReviewId, id, 'report.reviewId 与 id 不一致');
    eq(workflow?.reviewId, reportReviewId, 'workflow.reviewId 与 report.reviewId 不一致');
  }

  return items.length;
}
