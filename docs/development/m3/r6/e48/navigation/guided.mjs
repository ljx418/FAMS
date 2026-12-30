// guided.mjs — FAMS M3 R6b · 242 真实页面人验导览与窄屏遮挡检查
// 只读、单操作、白名单点击。page 由现有隔离器注入（Playwright 兼容最小面）：
//   page.url() / page.evaluate(fn, arg) / page.setViewportSize({width,height})
//   page.locator(css) → .locator(css) → .filter({ hasText: RegExp }) → .click({ timeout })
// 约束：不导航、不重试、不写入、不调模型或 API；除 CLICK_WHITELIST 两处控件外不点击。
// 返回 { action, status, observations }；history 与 strategy 只回布尔与计数，不回正文、ID、网址。
// status: ok（证据齐且无异常）｜issue（实测到横溢或遮挡）｜unverified（缺证，不得当作通过）｜rejected（校验失败）

export const ROUTE_ORIGIN = 'http://localhost:3000';
export const ROUTE_PREFIX = ROUTE_ORIGIN + '/daily-reviews/';
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
export const ID_CHAR = /[A-Za-z0-9_.-]/;
export const RESERVED_IDS = Object.freeze(['latest', 'buy', 'vol']);
export const CHANNELS = Object.freeze(['alipay', 'tonghuashun']);
export const ACTIONS = Object.freeze(['summary', 'history', 'narrow', 'strategy']);
export const CLICK_WHITELIST = Object.freeze({ history: '历史复盘', strategy: '专业模式' });
export const NARROW_VIEWPORT = Object.freeze({ width: 390, height: 844 });
export const CLICK_TIMEOUT_MS = 3000;
export const WAIT_TIMEOUT_MS = 3000;
export const FREEZE_TEXT = '存档时新增风险仓位冻结，倍率 0';
export const MORE_PREFIX = '更多操作与录入：';

// 渠道绑定标记：支付宝核 alipay-transition-history，同花顺核 aria-label=复盘摘要。
// 支付宝标记同时接受 data-testid 与 id 两种写法，实际以真实页面为准（见交付说明未验点）。
export const CHANNEL_MARKERS = Object.freeze({
  alipay: '[data-testid="alipay-transition-history"], #alipay-transition-history',
  tonghuashun: '[aria-label="复盘摘要"]',
});

const SEL = Object.freeze({
  conflict: '[data-testid="review-channel-conflict"]',
  conclusion: '[data-testid="daily-review-conclusion"]',
  firstScreen: '[data-testid="daily-review-first-screen"]',
  drawer: '.ant-drawer',
  drawerCurrent: 'button[aria-current="true"]',
  strategy: '[data-testid="dag-node-strategy"]',
  segmented: '[aria-label="体验模式"]',
  more: 'details[data-testid="daily-review-secondary"] > summary',
});

export function parseRoute(url) {
  if (typeof url !== 'string' || url.indexOf(ROUTE_PREFIX) !== 0) return null;
  const id = url.slice(ROUTE_PREFIX.length);
  if (!ID_PATTERN.test(id)) return null;
  if (isReservedId(id)) return null;
  return id;
}

function isReservedId(id) {
  const lower = String(id).toLowerCase();
  for (let i = 0; i < RESERVED_IDS.length; i++) {
    if (RESERVED_IDS[i].toLowerCase() === lower) return true;
  }
  return false;
}

// ---------- 页内函数：必须自包含，只允许使用 document / window / Date 与入参 ----------

function pageGuard(spec) {
  const body = document.body;
  const raw = body ? (body.innerText !== undefined ? body.innerText : body.textContent) : '';
  const text = typeof raw === 'string' ? raw : '';
  const id = spec.id;
  let standalone = 0;
  if (typeof id === 'string' && id.length > 0) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(id, from);
      if (at === -1) break;
      const before = at === 0 ? '' : text.charAt(at - 1);
      const endAt = at + id.length;
      const after = endAt >= text.length ? '' : text.charAt(endAt);
      if (!/[A-Za-z0-9_.-]/.test(before) && !/[A-Za-z0-9_.-]/.test(after)) standalone += 1;
      from = at + 1;
    }
  }
  return {
    hasId: standalone > 0,
    conflict: !!document.querySelector('[data-testid="review-channel-conflict"]'),
    channelMarker: !!document.querySelector(spec.channelSelector),
  };
}

function pageReadText(selector) {
  const el = document.querySelector(selector);
  if (!el) return null;
  const t = el.innerText !== undefined ? el.innerText : el.textContent;
  return typeof t === 'string' ? t : null;
}

function pageCountByText(spec) {
  const root = spec.root ? document.querySelector(spec.root) : document.body;
  if (!root) return { rootFound: false, matched: 0, visible: 0 };
  const all = root.querySelectorAll('*');
  const hits = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (String(el.textContent || '').trim() !== spec.text) continue;
    const tag = String(el.tagName || '').toUpperCase();
    let ok = spec.tags.indexOf(tag) !== -1;
    if (!ok && spec.role && String(el.getAttribute('role') || '') === spec.role) ok = true;
    if (!ok) continue;
    hits.push(el);
  }
  const deep = [];
  for (let i = 0; i < hits.length; i++) {
    let inner = false;
    for (let j = 0; j < hits.length; j++) {
      if (i !== j && hits[i].contains(hits[j])) { inner = true; break; }
    }
    if (!inner) deep.push(hits[i]);
  }
  let visible = 0;
  for (let i = 0; i < deep.length; i++) {
    const el = deep[i];
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    if (el.hidden) continue;
    const st = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (st && (st.display === 'none' || st.visibility === 'hidden')) continue;
    visible += 1;
  }
  return { rootFound: true, matched: deep.length, visible: visible };
}

function pageDrawerCurrent(spec) {
  const drawers = document.querySelectorAll(spec.drawer);
  let drawerVisible = 0;
  let currentVisible = 0;
  for (let i = 0; i < drawers.length; i++) {
    const d = drawers[i];
    const r = d.getBoundingClientRect();
    const st = window.getComputedStyle ? window.getComputedStyle(d) : null;
    const vis = r.width > 0 && r.height > 0 && !d.hidden && !(st && (st.display === 'none' || st.visibility === 'hidden'));
    if (!vis) continue;
    drawerVisible += 1;
    const items = d.querySelectorAll(spec.current);
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      const ir = it.getBoundingClientRect();
      const ist = window.getComputedStyle ? window.getComputedStyle(it) : null;
      const ivis = ir.width > 0 && ir.height > 0 && !it.hidden && !(ist && (ist.display === 'none' || ist.visibility === 'hidden'));
      if (ivis) currentVisible += 1;
    }
  }
  return { drawerVisible: drawerVisible, currentVisible: currentVisible };
}

// 冻结提示：只在渠道标记容器内核对“可见的完整提示”，隐藏文字不计。
function pageFreezeCheck(spec) {
  const root = document.querySelector(spec.root);
  if (!root) return { rootFound: false, exact: false, matched: 0 };
  const list = [root];
  const all = root.querySelectorAll('*');
  for (let i = 0; i < all.length; i++) list.push(all[i]);
  let matched = 0;
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    if (el.hidden) continue;
    const st = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (st && (st.display === 'none' || st.visibility === 'hidden')) continue;
    const t = el.innerText !== undefined ? el.innerText : el.textContent;
    if (typeof t === 'string' && t.trim() === spec.text) matched += 1;
  }
  return { rootFound: true, exact: matched > 0, matched: matched };
}

async function pageWaitFor(spec) {
  const deadline = Date.now() + spec.timeoutMs;
  let steps = 0;
  const ready = () => {
    const el = document.querySelector(spec.selector);
    if (!el) return false;
    if (!spec.visible) return true;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    if (el.hidden) return false;
    const st = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (st && (st.display === 'none' || st.visibility === 'hidden')) return false;
    return true;
  };
  while (steps < 300) {
    if (ready()) return true;
    if (Date.now() >= deadline) return false;
    steps += 1;
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
  }
  return ready();
}

async function pageStabilize() {
  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch (e) { /* 字体就绪失败不阻断实测 */ }
  }
  await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
  return true;
}

function pageProbeNarrow(spec) {
  const doc = document.documentElement;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clientWidth = doc ? doc.clientWidth : vw;
  const scrollWidth = doc ? doc.scrollWidth : vw;
  const list = document.querySelectorAll(spec.selector);
  const out = {
    innerWidth: vw,
    innerHeight: vh,
    clientWidth: clientWidth,
    scrollWidth: scrollWidth,
    overflowX: scrollWidth > clientWidth,
    controlCount: list.length,
    controlFound: false,
    visible: false,
    inViewport: false,
    textPrefixOk: false,
    occluded: false,
    noHit: false,
    points: [],
  };
  if (list.length !== 1) return out;
  const el = list[0];
  const r = el.getBoundingClientRect();
  const st = window.getComputedStyle ? window.getComputedStyle(el) : null;
  const visible = r.width > 0 && r.height > 0 && !el.hidden && !(st && (st.display === 'none' || st.visibility === 'hidden'));
  out.visible = visible;
  out.textPrefixOk = String(el.textContent || '').trim().indexOf(spec.prefix) === 0;
  if (!visible) return out;
  out.controlFound = true;
  const rect = { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
  out.inViewport = rect.left >= 0 && rect.top >= 0 && rect.right <= vw && rect.bottom <= vh;
  const pts = [
    ['center', rect.left + rect.width / 2, rect.top + rect.height / 2],
    ['left', rect.left + 1, rect.top + rect.height / 2],
    ['right', rect.right - 1, rect.top + rect.height / 2],
    ['top', rect.left + rect.width / 2, rect.top + 1],
    ['bottom', rect.left + rect.width / 2, rect.bottom - 1],
  ];
  const points = [];
  let occ = false;
  let miss = false;
  for (let k = 0; k < pts.length; k++) {
    const x = pts[k][1];
    const y = pts[k][2];
    const inside = x >= 0 && y >= 0 && x <= vw && y <= vh;
    const hit = inside ? document.elementFromPoint(x, y) : null;
    let state = 'nohit';
    if (hit) state = (hit === el || el.contains(hit)) ? 'clear' : 'occluded';
    if (state === 'occluded') occ = true;
    if (state === 'nohit') miss = true;
    points.push({ name: pts[k][0], state: state });
  }
  out.points = points;
  out.occluded = occ;
  out.noHit = miss;
  return out;
}

// ---------- Node 侧 ----------

function scrub(text, id) {
  if (typeof text !== 'string') return null;
  let out = text;
  if (typeof id === 'string' && id.length > 0) out = out.split(id).join('[ID已略]');
  out = out.replace(/\b(?:https?:)?\/\/\S+/gi, '[链接已略]');
  out = out.replace(/\bwww\.\S+/gi, '[链接已略]');
  out = out.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[邮箱已略]');
  out = out.replace(/\d{8,}/g, '[数字已略]');
  out = out.replace(/[0-9a-f]{16,}/gi, '[摘要已略]');
  out = out.replace(/\s+/g, ' ').trim();
  if (out.length > 160) out = out.slice(0, 160) + '…';
  return out;
}

function pack(action, status, observations) {
  return { action: action, status: status, observations: observations };
}

function reject(action, reason, extra) {
  const obs = { humanReview: false, basis: 'guide', reason: reason };
  if (extra) for (const k of Object.keys(extra)) obs[k] = extra[k];
  return pack(action, 'rejected', obs);
}

function escapeRe(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 严格锚定的 hasText 正则：AntD Button 把文字放进 span、rc-segmented 把文字放进 label 下的 div，
// textIsEngine 只比较 immediate 文本，故不用 :text-is，改用限定首屏容器内的 hasText 正则 filter。
function anchoredText(text) {
  return new RegExp('^\\s*' + escapeRe(text) + '\\s*$');
}

function clickPlan(kind) {
  if (kind === 'history') {
    return {
      scope: SEL.firstScreen,
      inner: 'button, a, [role="button"]',
      text: CLICK_WHITELIST.history,
      count: { root: SEL.firstScreen, text: CLICK_WHITELIST.history, tags: ['BUTTON', 'A'], role: 'button' },
    };
  }
  if (kind === 'strategy') {
    return {
      scope: SEL.firstScreen,
      inner: SEL.segmented + ' label',
      text: CLICK_WHITELIST.strategy,
      count: { root: SEL.firstScreen + ' ' + SEL.segmented, text: CLICK_WHITELIST.strategy, tags: ['LABEL'], role: null },
    };
  }
  return null;
}

async function clickWhitelisted(page, kind) {
  const plan = clickPlan(kind);
  if (!plan) return { clicked: false, reason: 'E_WHITELIST' };
  let found;
  try {
    found = await page.evaluate(pageCountByText, plan.count);
  } catch (e) {
    return { clicked: false, reason: 'E_EVIDENCE' };
  }
  if (!found || !found.rootFound) return { clicked: false, reason: 'E_ROOT' };
  if (found.visible === 0) return { clicked: false, reason: 'E_CONTROL' };
  if (found.visible > 1) return { clicked: false, reason: 'E_AMBIGUOUS' };
  let target;
  try {
    const scope = page.locator(plan.scope);
    if (!scope || typeof scope.locator !== 'function') return { clicked: false, reason: 'E_LOCATOR' };
    const inner = scope.locator(plan.inner);
    if (!inner || typeof inner.filter !== 'function') return { clicked: false, reason: 'E_LOCATOR' };
    target = inner.filter({ hasText: anchoredText(plan.text) });
  } catch (e) {
    return { clicked: false, reason: 'E_LOCATOR' };
  }
  try {
    await target.click({ timeout: CLICK_TIMEOUT_MS });
  } catch (e) {
    return { clicked: false, reason: 'E_CLICK' };
  }
  return { clicked: true };
}

async function waitVisible(page, selector) {
  try {
    return await page.evaluate(pageWaitFor, { selector: selector, visible: true, timeoutMs: WAIT_TIMEOUT_MS });
  } catch (e) {
    return false;
  }
}

export async function guide(page, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const action = typeof opts.action === 'string' ? opts.action : 'unknown';

  if (!page || typeof page !== 'object' || typeof page.url !== 'function' ||
      typeof page.evaluate !== 'function' || typeof page.locator !== 'function') {
    return reject(action, 'E_PAGE');
  }
  const channel = opts.channel;
  const url = opts.url;
  const id = opts.id;
  if (typeof channel !== 'string' || typeof url !== 'string' || typeof id !== 'string' || id.length === 0) {
    return reject(action, 'E_ARGS');
  }
  if (ACTIONS.indexOf(action) === -1) return reject(action, 'E_ACTION');
  if (CHANNELS.indexOf(channel) === -1) return reject(action, 'E_CHANNEL');
  if (!ID_PATTERN.test(id)) return reject(action, 'E_ID');
  if (isReservedId(id)) return reject(action, 'E_ROUTE');
  const routeId = parseRoute(url);
  if (routeId === null) return reject(action, 'E_ROUTE');
  if (routeId !== id) return reject(action, 'E_ID');
  if (action === 'strategy' && channel !== 'alipay') return reject(action, 'E_CHANNEL');

  let current;
  try { current = page.url(); } catch (e) { return reject(action, 'E_URL'); }
  if (typeof current !== 'string' || current !== url) return reject(action, 'E_URL');

  const marker = CHANNEL_MARKERS[channel];
  const guardSpec = { id: id, channelSelector: marker };
  let before;
  try { before = await page.evaluate(pageGuard, guardSpec); } catch (e) { return reject(action, 'E_GUARD'); }
  if (!before || typeof before.hasId !== 'boolean' || typeof before.conflict !== 'boolean' ||
      typeof before.channelMarker !== 'boolean') {
    return reject(action, 'E_GUARD');
  }
  if (!before.hasId) return reject(action, 'E_ID');
  if (before.conflict) return reject(action, 'E_CONFLICT');
  if (!before.channelMarker) return reject(action, 'E_CHANNEL_MARK');

  const obs = {
    humanReview: false,
    basis: 'guide',
    idPresentBefore: true,
    conflictBefore: false,
    channelMarkerBefore: true,
  };
  let status = 'ok';
  let reason = null;

  if (action === 'summary') {
    let text = null;
    try { text = await page.evaluate(pageReadText, SEL.conclusion); } catch (e) { text = null; }
    obs.conclusionPresent = typeof text === 'string';
    obs.conclusion = scrub(text, id);
    if (!obs.conclusionPresent) { status = 'unverified'; reason = 'E_EVIDENCE'; }
  } else if (action === 'history') {
    const hit = await clickWhitelisted(page, 'history');
    obs.historyControlClicked = hit.clicked;
    if (!hit.clicked) {
      status = 'unverified';
      reason = hit.reason;
    } else {
      const shown = await waitVisible(page, SEL.drawer);
      let d = null;
      if (shown) {
        try { d = await page.evaluate(pageDrawerCurrent, { drawer: SEL.drawer, current: SEL.drawerCurrent }); }
        catch (e) { d = null; }
      }
      obs.drawerVisible = !!(d && d.drawerVisible > 0);
      obs.currentItemVisibleCount = d ? d.currentVisible : 0;
      obs.currentItemUnique = !!(d && d.currentVisible === 1);
      if (!shown || !obs.drawerVisible) { status = 'unverified'; reason = 'E_EVIDENCE'; }
      else if (!obs.currentItemUnique) { status = 'unverified'; reason = 'E_CURRENT_ITEM'; }
    }
  } else if (action === 'narrow') {
    if (typeof page.setViewportSize !== 'function') return reject(action, 'E_PAGE', obs);
    let sized = true;
    try {
      await page.setViewportSize({ width: NARROW_VIEWPORT.width, height: NARROW_VIEWPORT.height });
    } catch (e) {
      sized = false;
    }
    if (!sized) {
      status = 'unverified';
      reason = 'E_VIEWPORT';
    } else {
      try { await page.evaluate(pageStabilize); } catch (e) { /* 稳定等待失败不阻断实测 */ }
      let p = null;
      try { p = await page.evaluate(pageProbeNarrow, { selector: SEL.more, prefix: MORE_PREFIX }); }
      catch (e) { p = null; }
      obs.viewport = p ? { width: p.innerWidth, height: p.innerHeight } : null;
      obs.overflowX = !!(p && p.overflowX);
      obs.controlCount = p ? p.controlCount : 0;
      obs.controlFound = !!(p && p.controlFound && p.inViewport);
      obs.controlTextPrefixOk = !!(p && p.textPrefixOk);
      obs.occluded = !!(p && p.occluded);
      obs.occludedPoints = p && p.points ? p.points.filter((x) => x.state === 'occluded').map((x) => x.name) : [];
      obs.noHitPoints = p && p.points ? p.points.filter((x) => x.state === 'nohit').map((x) => x.name) : [];
      if (!p) { status = 'unverified'; reason = 'E_EVIDENCE'; }
      else if (p.innerWidth !== NARROW_VIEWPORT.width || p.innerHeight !== NARROW_VIEWPORT.height) {
        status = 'unverified';
        reason = 'E_VIEWPORT';
      } else if (p.controlCount === 0) { status = 'unverified'; reason = 'E_CONTROL'; }
      else if (p.controlCount > 1) { status = 'unverified'; reason = 'E_AMBIGUOUS'; }
      else if (!p.visible || !p.inViewport || !p.textPrefixOk) { status = 'unverified'; reason = 'E_CONTROL'; }
      else if (p.noHit) { status = 'unverified'; reason = 'E_OFFSCREEN'; }
      else if (p.occluded) { status = 'issue'; reason = 'E_OCCLUDED'; }
      else if (p.overflowX) { status = 'issue'; reason = 'E_OVERFLOW'; }
    }
  } else if (action === 'strategy') {
    let pre = null;
    try {
      pre = await page.evaluate(pageFreezeCheck, { root: CHANNEL_MARKERS.alipay, text: FREEZE_TEXT });
    } catch (e) { pre = null; }
    obs.freezeVisibleBefore = !!(pre && pre.exact);
    const hit = await clickWhitelisted(page, 'strategy');
    obs.modeControlClicked = hit.clicked;
    if (!hit.clicked) {
      status = 'unverified';
      reason = hit.reason;
    } else {
      const shown = await waitVisible(page, SEL.strategy);
      let risk = null;
      if (shown) {
        try {
          risk = await page.evaluate(pageFreezeCheck, { root: CHANNEL_MARKERS.alipay, text: FREEZE_TEXT });
        } catch (e) { risk = null; }
      }
      obs.strategyNodeVisible = shown;
      obs.freezeVisibleAfter = !!(risk && risk.exact);
      if (!shown) { status = 'unverified'; reason = 'E_EVIDENCE'; }
      else if (!obs.freezeVisibleAfter) { status = 'unverified'; reason = 'E_FREEZE'; }
    }
  }

  let after = null;
  try { after = await page.evaluate(pageGuard, guardSpec); } catch (e) { after = null; }
  const guardOk = !!(after && typeof after.hasId === 'boolean' && typeof after.conflict === 'boolean' &&
    typeof after.channelMarker === 'boolean');
  obs.idPresentAfter = guardOk ? after.hasId : false;
  obs.conflictAfter = guardOk ? after.conflict : false;
  obs.channelMarkerAfter = guardOk ? after.channelMarker : false;
  if (!guardOk) { status = 'rejected'; reason = 'E_GUARD_AFTER'; }
  else if (!after.hasId) { status = 'rejected'; reason = 'E_ID_AFTER'; }
  else if (after.conflict) { status = 'rejected'; reason = 'E_CONFLICT_AFTER'; }
  else if (!after.channelMarker) { status = 'rejected'; reason = 'E_CHANNEL_MARK_AFTER'; }

  // 末次 DOM 核对之后独立复核地址：跳转、异常或不可读一律拒绝，不等、不重试，且不带错页正文。
  let endUrl = null;
  let endReadable = true;
  try { endUrl = page.url(); } catch (e) { endReadable = false; }
  obs.urlStableAfter = endReadable && typeof endUrl === 'string' && endUrl === url;
  obs.sameItemVerified = status === 'ok' && obs.urlStableAfter && obs.idPresentBefore && obs.idPresentAfter &&
    obs.channelMarkerBefore && obs.channelMarkerAfter && !obs.conflictAfter;
  if (!obs.urlStableAfter) {
    delete obs.conclusion;
    status = 'rejected';
    reason = 'E_URL_AFTER';
  }

  if (reason !== null) obs.reason = reason;
  return pack(action, status, obs);
}
