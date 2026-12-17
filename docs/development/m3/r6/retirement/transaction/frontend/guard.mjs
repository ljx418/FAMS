// FAMS R6a · 请求守卫：纯函数，只允许前端 3000 和直连 API 4000 的指定 GET 请求
const ORIGIN = 'http://127.0.0.1:3000';

const STATIC_PATHS = new Set([
  '/',
  '/user-guide',
  '/daily-reviews/buy',
  '/daily-reviews/vol',
  '/favicon.ico',
  '/health',
]);

// 三个复盘 API：路径必须完全等于下列之一（不含 id 的列表）
const REVIEW_APIS = new Set([
  '/api/v1/daily-reviews',
  '/api/v1/daily-reviews/buy',
  '/api/v1/daily-reviews/vol',
]);

// /assets/ 下单层安全文件名：首字符字母数字，不含 ".."、斜杠、百分号、反斜杠
const ASSET = /^\/assets\/[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.(?:js|css)$/;

// limit 取值 1..100：无前导零、无符号、无小数、无空白
const LIMIT = /^(?:[1-9][0-9]?|100)$/;

// 原始查询串逐对校验：仅 userId=default 与 limit=1..100，键不重复
function queryOk(query) {
  if (query === '') return true;
  const seen = new Set();
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=');
    if (eq < 1) return false;
    const key = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    if (seen.has(key)) return false;
    seen.add(key);
    if (key === 'userId') {
      if (value !== 'default') return false;
    } else if (key === 'limit') {
      if (!LIMIT.test(value)) return false;
    } else {
      return false;
    }
  }
  return true;
}

export function allowed(method, url, origin = ORIGIN) {
  if (origin !== ORIGIN && origin !== 'http://localhost:3000') return false;
  if (method !== 'GET' || typeof url !== 'string') return false;
  const direct = 'http://localhost:4000';
  if (url.startsWith(direct+'/')) {
    const path = url.slice(direct.length);
    return (path === '/health' || path.startsWith('/api/v1/')) && allowed(method, ORIGIN+path);
  }
  if (!url.startsWith(origin)) return false;

  const rest = url.slice(origin.length);
  if (!rest.startsWith('/') || rest.includes('#')) return false;  // 必须带路径；禁止片段

  const mark = rest.indexOf('?');
  const path = mark === -1 ? rest : rest.slice(0, mark);
  const query = mark === -1 ? '' : rest.slice(mark + 1);
  if (mark !== -1 && query === '') return false;       // 拒绝空 "?"

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // 原始路径必须与规范化路径一致：拒绝点段穿越、百分号编码、反斜杠等归一化改写
  if (parsed.pathname !== path) return false;

  if (path === '/api/v1/alerts/unread') return query === 'userId=default&limit=30';
  if (/^\/api\/v1\/daily-reviews\/(buy|vol)\/workflow$/.test(path)) return query === 'userId=default';
  if (REVIEW_APIS.has(path)) return queryOk(query);
  if (query !== '') return false;                      // 非复盘 API 一律不带查询参数
  return STATIC_PATHS.has(path) || ASSET.test(path);
}
