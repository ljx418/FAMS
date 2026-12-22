// expired-session.test.mjs
// 最小替身单测，覆盖正例与各类拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createExpiry } from './expired-session.mjs';

const OLD = 'stale-fixture';
const PAGE = 'http://localhost:3000/positions';
const api = (acct, name) => 'http://localhost:3000/api/v1/platform-workflow/v2/' + name + '?accountId=' + acct;

function setup(over) {
  const o = over || {};
  const acct = o.accountId || 'alipay';
  const frame = { url: () => (o.frameUrl === undefined ? PAGE : o.frameUrl) };
  const log = { continued: 0, aborted: 0 };
  const page = {
    url: () => (o.pageUrl === undefined ? PAGE : o.pageUrl),
    mainFrame: () => frame,
    locator: (sel) => (sel.indexOf('workspace') !== -1
      ? { count: async () => (o.workspace === undefined ? 0 : o.workspace) }
      : { filter: () => ({ isVisible: async () => (o.login === undefined ? true : o.login) }) })
  };
  const ex = createExpiry(page, acct, o.cookie === undefined ? OLD : o.cookie);
  const req = (url, q) => {
    const r = q || {};
    return {
      url: () => url,
      method: () => r.method || 'GET',
      postData: () => r.postData || null,
      redirectedFrom: () => r.redirectedFrom || null,
      resourceType: () => r.resourceType || 'fetch',
      frame: () => (r.sub ? { url: () => PAGE + '/child' } : frame),
      allHeaders: async () => Object.assign({ cookie: 'fams_fixture=' + (r.cookie === undefined ? OLD : r.cookie) }, r.headers),
      failure: () => r.failure || null
    };
  };
  const route = (request) => ({
    request: () => request,
    continue: async () => { log.continued += 1; },
    abort: async () => { log.aborted += 1; }
  });
  const res = (request, status, url) => ({
    request: () => request,
    url: () => (url === undefined ? request.url() : url),
    status: () => status
  });
  return { ex: ex, log: log, req: req, route: route, res: res, CTX: api(acct, 'context'), OBS: api(acct, 'observations') };
}

const ABORT = { errorText: 'net::ERR_ABORTED' };
const ab = (h, url) => h.req(url, { failure: ABORT });
const routed = async (h, q) => { const r = h.req(h.CTX, q); await h.ex.route(h.route(r)); return r; };
const rej = (p, code) => assert.rejects(p, (e) => e.code === code);

// 两条都放行；ctxStatus 为 null 不发响应，obsMode 取 abort 或 ok。
async function drive(h, ctxStatus, obsMode) {
  const c = h.req(h.CTX);
  const b = ab(h, h.OBS);
  await h.ex.route(h.route(c));
  await h.ex.route(h.route(b));
  if (ctxStatus !== null) h.ex.response(h.res(c, ctxStatus));
  if (obsMode === 'abort') h.ex.failed(b);
  if (obsMode === 'ok') h.ex.response(h.res(b, 401));
  return { c: c, b: b };
}

async function denied(h, request, code) {
  await h.ex.route(h.route(request));
  assert.equal(h.ex.failure(), code);
  assert.deepEqual(h.log, { continued: 0, aborted: 1 });
}

test('正例：被拒且清空', async () => {
  const h = setup({ accountId: 'tonghuashun' });
  await drive(h, 401, 'abort');
  assert.deepEqual(await h.ex.finish(), { denied: 1, cancelled: 1, cleared: true });
  assert.equal(h.ex.failure(), null);
  assert.deepEqual(h.log, { continued: 2, aborted: 0 });
});

test('两条 401 不记中止', async () => {
  const h = setup();
  await drive(h, 401, 'ok');
  assert.deepEqual(await h.ex.finish(), { denied: 2, cancelled: 0, cleared: true });
});

test('401 后中止保留状态', async () => {
  const h = setup();
  const s = await drive(h, 401, 'ok');
  h.ex.failed(s.b);
  assert.deepEqual(await h.ex.finish(), { denied: 2, cancelled: 1, cleared: true });
});

test('越权头与 origin 拒绝', async () => {
  const names = ['authorization', 'forwarded', 'x-forwarded-for', 'x-fams-credential', 'x-user-id', 'x-account-id', 'x-http-method-override', 'proxy-authorization'];
  for (const name of names) {
    const h = setup();
    const head = {};
    head[name] = 'x';
    await denied(h, h.req(h.CTX, { headers: head }), 'WIRE_EXPIRED_ROUTE_HEADER');
  }
  const o = setup();
  await denied(o, o.req(o.CTX, { headers: { origin: 'http://evil.test' } }), 'WIRE_EXPIRED_ROUTE_ORIGIN');
  const ok = setup();
  await ok.ex.route(ok.route(ok.req(ok.CTX, { headers: { origin: 'http://localhost:3000' } })));
  assert.equal(ok.ex.failure(), null);
  assert.equal(ok.log.continued, 1);
});

test('旧凭据不符拒绝', async () => {
  const cookies = ['fams_fixture=' + OLD + '; extra=x', 'fams_fixture=other', 'fams_fixture=', 'fams_fixture=' + OLD + '; fams_fixture=' + OLD, 'other=1', ''];
  for (const cookie of cookies) {
    const h = setup();
    await denied(h, h.req(h.CTX, { headers: { cookie: cookie } }), 'WIRE_EXPIRED_ROUTE_COOKIE');
  }
});

test('形状与子框拒绝', async () => {
  const cases = [{ method: 'POST' }, { postData: '{}' }, { redirectedFrom: {} }, { resourceType: 'xhr' }, { sub: true }];
  for (const q of cases) {
    const h = setup();
    await denied(h, h.req(h.CTX, q), q.sub ? 'WIRE_EXPIRED_ROUTE_FRAME' : 'WIRE_EXPIRED_ROUTE_SHAPE');
  }
  const f = setup({ frameUrl: 'http://localhost:3000/other' });
  await denied(f, f.req(f.CTX), 'WIRE_EXPIRED_ROUTE_FRAME');
});

test('越权路径与重复拒绝', async () => {
  const a = setup();
  await denied(a, a.req('http://localhost:3000/api/v1/platform-workflow/v2/context'), 'WIRE_EXPIRED_ROUTE_URL');
  const b = setup();
  await routed(b);
  await b.ex.route(b.route(b.req(b.CTX)));
  assert.equal(b.ex.failure(), 'WIRE_EXPIRED_ROUTE_URL');
  assert.deepEqual(b.log, { continued: 1, aborted: 1 });
});

test('响应侧各项拒绝', async () => {
  const a = setup();
  a.ex.response(a.res(await routed(a), 200));
  assert.equal(a.ex.failure(), 'WIRE_EXPIRED_RESPONSE_STATUS');
  const b = setup();
  b.ex.response(b.res(b.req(b.CTX), 401));
  assert.equal(b.ex.failure(), 'WIRE_EXPIRED_RESPONSE_UNTRACKED');
  const d = setup();
  d.ex.response(d.res(await routed(d), 401, d.OBS));
  assert.equal(d.ex.failure(), 'WIRE_EXPIRED_RESPONSE_URL');
  const e = setup();
  const r = await routed(e);
  e.ex.response(e.res(r, 401));
  e.ex.response(e.res(r, 401));
  assert.equal(e.ex.failure(), 'WIRE_EXPIRED_RESPONSE_REPEAT');
  const f = setup();
  const r2 = await routed(f, { failure: ABORT });
  f.ex.failed(r2);
  f.ex.response(f.res(r2, 401));
  assert.equal(f.ex.failure(), 'WIRE_EXPIRED_RESPONSE_AFTER_ABORT');
});

test('失败侧只认 ERR_ABORTED', async () => {
  const a = setup();
  a.ex.failed(await routed(a, { failure: { errorText: 'net::ERR_CONNECTION_REFUSED' } }));
  assert.equal(a.ex.failure(), 'WIRE_EXPIRED_FAILED_ERROR');
  const b = setup();
  b.ex.failed(ab(b, b.CTX));
  assert.equal(b.ex.failure(), 'WIRE_EXPIRED_FAILED_UNTRACKED');
  const d = setup();
  const c = await routed(d, { failure: ABORT });
  d.ex.failed(c);
  d.ex.failed(c);
  assert.equal(d.ex.failure(), 'WIRE_EXPIRED_FAILED_REPEAT');
});

test('假缺件与未完成拒绝', async () => {
  const a = setup();
  a.ex.response(a.res(await routed(a), 401));
  await rej(a.ex.finish(), 'WIRE_EXPIRED_PATH_MISSING');
  const b = setup();
  await drive(b, null, null);
  await rej(b.ex.finish(), 'WIRE_EXPIRED_PATH_PENDING');
  const d = setup();
  const c = await routed(d, { failure: ABORT });
  const b2 = ab(d, d.OBS);
  await d.ex.route(d.route(b2));
  d.ex.failed(c);
  d.ex.failed(b2);
  await rej(d.ex.finish(), 'WIRE_EXPIRED_NO_401');
});

test('页面残留拒绝', async () => {
  const cases = [[{ workspace: 1 }, 'WIRE_EXPIRED_WORKSPACE_REMAINS'], [{ pageUrl: 'http://localhost:3000/login' }, 'WIRE_EXPIRED_URL_MOVED'], [{ login: false }, 'WIRE_EXPIRED_LOGIN_HIDDEN']];
  for (const item of cases) {
    const h = setup(item[0]);
    await drive(h, 401, 'ok');
    await rej(h.ex.finish(), item[1]);
    assert.equal(h.ex.failure(), item[1]);
  }
});

test('事件首错不被 finish 覆盖', async () => {
  const h = setup();
  h.ex.response(h.res(await routed(h), 200));
  await rej(h.ex.finish(), 'WIRE_EXPIRED_RESPONSE_STATUS');
  assert.equal(h.ex.failure(), 'WIRE_EXPIRED_RESPONSE_STATUS');
});

test('监听器只记错不抛', async () => {
  const h = setup();
  const boom = () => { throw new Error('boom-secret'); };
  h.ex.response({ request: boom });
  h.ex.failed({ failure: boom });
  await h.ex.route({ request: boom });
  assert.equal(h.ex.failure(), 'WIRE_EXPIRED_RESPONSE_HANDLER');
  assert.equal(String(h.ex.failure()).indexOf('boom'), -1);
  assert.equal(h.log.aborted, 0);
});

test('账户与旧凭据入参受检', () => {
  assert.throws(() => createExpiry({}, 'wechat', OLD), (e) => e.code === 'WIRE_EXPIRED_ACCOUNT');
  assert.throws(() => createExpiry({}, 'alipay', ''), (e) => e.code === 'WIRE_EXPIRED_COOKIE_ARG');
});
