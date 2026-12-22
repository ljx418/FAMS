// expired-session.mjs
// C84 原标签过期窗口守卫：只覆盖从点击刷新到私有区清空这一段。
// 无外部依赖；只读转发来的请求与事件，不代理、不 fulfill、不改包；监听器只记错不抛。

const BASE = 'http://localhost:3000';
const PAGE_URL = BASE + '/positions';
const API = BASE + '/api/v1/platform-workflow/v2/';
const ACCOUNTS = ['alipay', 'tonghuashun'];
const KEYS = ['context', 'observations'];
const BANNED = ['forwarded', 'authorization', 'proxy-authorization', 'x-user-id', 'x-account-id', 'x-http-method-override'];
const SEL_WS = 'section[data-testid="sb-account-workspace"]';
const SEL_LOGIN = 'section[data-testid="sb-session-login"] button';
const LOGIN_TEXT = /^连接本机已授权账户$/;

function coded(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

function staleCookie(header) {
  const match = /^fams_fixture=([^;\s]+)$/.exec(String(header));
  return match ? match[1] : null;
}

export function createExpiry(page, accountId, oldCookie) {
  if (ACCOUNTS.indexOf(accountId) === -1) throw coded('WIRE_EXPIRED_ACCOUNT');
  if (typeof oldCookie !== 'string' || oldCookie === '') throw coded('WIRE_EXPIRED_COOKIE_ARG');
  const urls = {
    context: API + 'context?accountId=' + accountId,
    observations: API + 'observations?accountId=' + accountId
  };
  const slots = { context: null, observations: null };
  let first = null;

  function lock(code) {
    if (first === null) first = code;
  }

  function reject(code) {
    lock(code);
    throw coded(first);
  }

  function slotOf(req) {
    for (const k of KEYS) {
      if (slots[k] !== null && slots[k].req === req) return slots[k];
    }
    return null;
  }

  async function deny(r, code) {
    lock(code);
    try {
      await r.abort();
    } catch (e) {
      // 首错已锁。
    }
  }

  async function route(r) {
    try {
      const req = r.request();
      const frame = req.frame();
      const main = page.mainFrame();
      if (!frame || frame !== main || frame.url() !== PAGE_URL) return deny(r, 'WIRE_EXPIRED_ROUTE_FRAME');
      if (req.method() !== 'GET' || req.postData() !== null || req.redirectedFrom() !== null || req.resourceType() !== 'fetch') return deny(r, 'WIRE_EXPIRED_ROUTE_SHAPE');
      const url = req.url();
      const key = url === urls.context ? 'context' : (url === urls.observations ? 'observations' : null);
      if (key === null || slots[key] !== null) return deny(r, 'WIRE_EXPIRED_ROUTE_URL');
      const head = await req.allHeaders();
      for (const name of Object.keys(head)) {
        const k = name.toLowerCase();
        if (BANNED.indexOf(k) !== -1 || k.indexOf('x-forwarded-') === 0 || k.indexOf('x-fams-') === 0) return deny(r, 'WIRE_EXPIRED_ROUTE_HEADER');
      }
      if (Object.prototype.hasOwnProperty.call(head, 'origin') && head.origin !== BASE) return deny(r, 'WIRE_EXPIRED_ROUTE_ORIGIN');
      if (staleCookie(head.cookie) !== oldCookie) return deny(r, 'WIRE_EXPIRED_ROUTE_COOKIE');
      slots[key] = { req: req, url: url, status: null, aborted: false };
      await r.continue();
    } catch (e) {
      return deny(r, 'WIRE_EXPIRED_ROUTE_HANDLER');
    }
  }

  function response(res) {
    try {
      const slot = slotOf(typeof res.request === 'function' ? res.request() : null);
      if (slot === null) return lock('WIRE_EXPIRED_RESPONSE_UNTRACKED');
      if (res.url() !== slot.url) return lock('WIRE_EXPIRED_RESPONSE_URL');
      if (slot.aborted) return lock('WIRE_EXPIRED_RESPONSE_AFTER_ABORT');
      if (slot.status !== null) return lock('WIRE_EXPIRED_RESPONSE_REPEAT');
      if (res.status() !== 401) return lock('WIRE_EXPIRED_RESPONSE_STATUS');
      slot.status = 401;
    } catch (e) {
      lock('WIRE_EXPIRED_RESPONSE_HANDLER');
    }
  }

  function failed(req) {
    try {
      const slot = slotOf(req);
      if (slot === null) return lock('WIRE_EXPIRED_FAILED_UNTRACKED');
      const f = typeof req.failure === 'function' ? req.failure() : null;
      if (f === null || f.errorText !== 'net::ERR_ABORTED') return lock('WIRE_EXPIRED_FAILED_ERROR');
      if (slot.aborted) return lock('WIRE_EXPIRED_FAILED_REPEAT');
      slot.aborted = true;
    } catch (e) {
      lock('WIRE_EXPIRED_FAILED_HANDLER');
    }
  }

  async function finish() {
    if (first !== null) throw coded(first);
    try {
      let denied = 0;
      let cancelled = 0;
      for (const k of KEYS) {
        const s = slots[k];
        if (s === null) reject('WIRE_EXPIRED_PATH_MISSING');
        if (s.status === 401) denied += 1;
        else if (!s.aborted) reject('WIRE_EXPIRED_PATH_PENDING');
        if (s.aborted) cancelled += 1;
      }
      if (denied < 1) reject('WIRE_EXPIRED_NO_401');
      if (page.url() !== PAGE_URL) reject('WIRE_EXPIRED_URL_MOVED');
      if (await page.locator(SEL_WS).count() !== 0) reject('WIRE_EXPIRED_WORKSPACE_REMAINS');
      if (await page.locator(SEL_LOGIN).filter({ hasText: LOGIN_TEXT }).isVisible() !== true) reject('WIRE_EXPIRED_LOGIN_HIDDEN');
      if (first !== null) throw coded(first);
      return { denied: denied, cancelled: cancelled, cleared: true };
    } catch (e) {
      if (e && typeof e.code === 'string' && e.code.indexOf('WIRE_EXPIRED_') === 0) throw e;
      reject('WIRE_EXPIRED_FINISH_HANDLER');
    }
  }

  return {
    route: route,
    response: response,
    failed: failed,
    finish: finish,
    failure: function () {
      return first;
    }
  };
}
