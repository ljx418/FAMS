// guided.test.mjs — 作者自测：全部使用极小无隐私假 DOM / 假 page，不启浏览器、不联网、不落盘。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  guide, ACTIONS, CHANNELS, CLICK_WHITELIST, NARROW_VIEWPORT, CLICK_TIMEOUT_MS,
  FREEZE_TEXT, MORE_PREFIX, ROUTE_PREFIX, RESERVED_IDS, parseRoute,
} from './guided.mjs';

const ID = 'INDEP-242-TEST-0001';
const URL_OK = ROUTE_PREFIX + ID;
const SECRET = '内部备注-不应外泄-7788';

// ---------- 极简选择器引擎：tag / [attr="v"] / .class / #id / :text-is / :visible / *，组合子 > 与后代 ----------
function parseCompound(str) {
  const c = { tag: null, attrs: [], classes: [], ids: [], textIs: [], visible: false };
  let rest = str.trim();
  const re = /^([a-zA-Z][\w-]*)|^\[([\w-]+)="([^"]*)"\]|^\.([\w-]+)|^#([\w-]+)|^:text-is\("([^"]*)"\)|^:visible/;
  while (rest.length > 0) {
    if (rest.charAt(0) === '*') { rest = rest.slice(1); continue; }
    const m = re.exec(rest);
    if (!m) return null;
    if (m[1]) c.tag = m[1].toUpperCase();
    else if (m[2] !== undefined) c.attrs.push([m[2], m[3]]);
    else if (m[4]) c.classes.push(m[4]);
    else if (m[5]) c.ids.push(m[5]);
    else if (m[6] !== undefined) c.textIs.push(m[6]);
    else c.visible = true;
    rest = rest.slice(m[0].length);
  }
  return c;
}

function fakeVisible(el) {
  const r = el.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return false;
  if (el.hidden) return false;
  if (el._display === 'none' || el._visibility === 'hidden') return false;
  return true;
}

function matchCompound(el, c) {
  if (!c) return false;
  if (c.tag && el.tagName !== c.tag) return false;
  for (const pair of c.attrs) if (el.getAttribute(pair[0]) !== pair[1]) return false;
  for (const cl of c.classes) if (String(el.getAttribute('class') || '').split(/\s+/).indexOf(cl) === -1) return false;
  for (const idv of c.ids) if (el.getAttribute('id') !== idv) return false;
  for (const t of c.textIs) if (String(el.textContent || '').trim() !== t) return false;
  if (c.visible && !fakeVisible(el)) return false;
  return true;
}

function parseSelector(sel) {
  return String(sel).split(',').map((alt) => {
    const s = alt.trim();
    const tokens = [];
    let cur = '';
    let pending = null;
    let i = 0;
    const push = () => {
      if (cur.trim()) { tokens.push({ c: parseCompound(cur.trim()), comb: pending }); pending = null; cur = ''; }
    };
    while (i < s.length) {
      const ch = s[i];
      if (ch === '"') { const j = s.indexOf('"', i + 1); cur += s.slice(i, j + 1); i = j + 1; continue; }
      if (ch === '>') { push(); pending = '>'; i += 1; continue; }
      if (/\s/.test(ch)) { push(); if (pending === null) pending = ' '; i += 1; continue; }
      cur += ch; i += 1;
    }
    push();
    return tokens.filter((t) => t.c);
  }).filter((chain) => chain.length > 0);
}

function matchChain(el, chain) {
  const last = chain.length - 1;
  if (!matchCompound(el, chain[last].c)) return false;
  let node = el;
  for (let k = last - 1; k >= 0; k--) {
    const comb = chain[k + 1].comb || ' ';
    if (comb === '>') {
      node = node.parentElement;
      if (!node || !matchCompound(node, chain[k].c)) return false;
    } else {
      let p = node.parentElement;
      let hit = null;
      while (p) { if (matchCompound(p, chain[k].c)) { hit = p; break; } p = p.parentElement; }
      if (!hit) return false;
      node = hit;
    }
  }
  return true;
}

function matches(el, sel) {
  const chains = parseSelector(sel);
  for (const chain of chains) if (matchChain(el, chain)) return true;
  return false;
}

function norm(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }

// ---------- 极简假 DOM：innerText 只含可见文本，textContent 含隐藏文本 ----------
class El {
  constructor(tag, attrs = {}, o = {}) {
    this.tagName = String(tag).toUpperCase();
    this._attrs = attrs;
    this._text = o.text || '';
    this._rect = o.rect || { left: 0, top: 0, width: 0, height: 0 };
    this._z = o.z || 0;
    this._display = o.display || 'block';
    this._visibility = o.visibility || 'visible';
    this.children = [];
    this.parentElement = null;
    for (const c of o.children || []) this.append(c);
  }
  append(c) { c.parentElement = this; this.children.push(c); return this; }
  getAttribute(n) { return Object.prototype.hasOwnProperty.call(this._attrs, n) ? this._attrs[n] : null; }
  get hidden() { return this.getAttribute('hidden') !== null; }
  get textContent() { let s = this._text; for (const c of this.children) s += c.textContent; return s; }
  get innerText() {
    if (this._display === 'none' || this._visibility === 'hidden' || this.hidden) return '';
    let s = this._text;
    for (const c of this.children) s += c.innerText;
    return s;
  }
  contains(o) { if (o === this) return true; for (const c of this.children) if (c.contains(o)) return true; return false; }
  getBoundingClientRect() {
    const r = this._rect;
    return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.left + r.width, bottom: r.top + r.height };
  }
  descendants() {
    const out = [];
    for (const c of this.children) { out.push(c); for (const d of c.descendants()) out.push(d); }
    return out;
  }
  querySelectorAll(sel) { return this.descendants().filter((e) => matches(e, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

function buildDom(o = {}) {
  const body = new El('body', {}, { rect: { left: 0, top: 0, width: 0, height: 0 } });
  if (o.id !== false) {
    body.append(new El('div', { 'data-testid': 'indep-id' }, {
      text: o.idText !== undefined ? o.idText : '独立标识 ' + ID,
      rect: { left: 0, top: 0, width: 200, height: 20 },
      display: o.idHidden ? 'none' : 'block',
    }));
  }
  if (o.conflict) {
    body.append(new El('div', { 'data-testid': 'review-channel-conflict' }, { text: '渠道冲突', rect: { left: 0, top: 20, width: 200, height: 20 } }));
  }
  body.append(new El('div', {}, { text: SECRET, rect: { left: 0, top: 30, width: 200, height: 20 } }));

  const channel = o.channel || 'alipay';
  const marker = channel === 'alipay'
    ? new El('div', { 'data-testid': 'alipay-transition-history' }, { text: '支付宝过渡历史', rect: { left: 0, top: 40, width: 360, height: 40 } })
    : new El('div', { 'aria-label': '复盘摘要' }, { text: '同花顺复盘摘要', rect: { left: 0, top: 40, width: 360, height: 40 } });
  const alert = new El('div', { class: 'ant-alert' }, {
    text: o.freezeText !== undefined ? o.freezeText : FREEZE_TEXT,
    rect: { left: 0, top: 800, width: 360, height: 40 },
    display: o.freezeHidden ? 'none' : 'block',
  });
  if (o.freeze !== false) {
    if (o.freezeOutside) body.append(alert);
    else marker.append(alert);
  }
  if (o.channelMarker !== false) body.append(marker);

  const first = new El('div', { 'data-testid': 'daily-review-first-screen' }, { rect: { left: 0, top: 60, width: 360, height: 600 } });
  if (o.conclusion !== null) {
    first.append(new El('div', { 'data-testid': 'daily-review-conclusion' }, {
      text: o.conclusion !== undefined ? o.conclusion : '结论：待人工复核 https://example.invalid/r/1' + (o.idOnlyMarker ? '' : ' ' + ID),
      rect: { left: 0, top: 80, width: 360, height: 40 },
    }));
  }
  if (o.historyButton !== false) {
    const n = o.historyButtons || 1;
    for (let i = 0; i < n; i++) {
      const rect = { left: 20 + i * 120, top: 300, width: 100, height: 32 };
      // AntD Button 把文字放进 span：按钮自身无直接文本。
      first.append(new El('button', {}, { rect: rect, children: [new El('span', {}, { text: '历史复盘', rect: rect })] }));
    }
  }
  if (o.segmented !== false) {
    const seg = new El('div', { 'aria-label': '体验模式' }, { rect: { left: 20, top: 360, width: 300, height: 40 } });
    if (o.modeLabel !== false) {
      const n = o.modeLabels || 1;
      for (let i = 0; i < n; i++) {
        const rect = { left: 20 + i * 120, top: 360, width: 100, height: 32 };
        // rc-segmented 把文字放进 label 下的 div，另有 radio input。
        seg.append(new El('label', {}, {
          rect: rect,
          children: [
            new El('input', { type: 'radio' }, { rect: { left: rect.left, top: rect.top, width: 0, height: 0 } }),
            new El('div', {}, { text: '专业模式', rect: rect }),
          ],
        }));
      }
    }
    seg.append(new El('label', {}, {
      rect: { left: 200, top: 360, width: 100, height: 32 },
      children: [new El('div', {}, { text: '标准模式', rect: { left: 200, top: 360, width: 100, height: 32 } })],
    }));
    first.append(seg);
  }
  body.append(first);

  if (o.drawer !== false) {
    const drawer = new El('div', { class: 'ant-drawer' }, {
      rect: { left: 0, top: 0, width: 360, height: 800 },
      display: o.drawerHidden ? 'none' : 'block',
    });
    drawer.append(new El('button', { 'aria-current': 'false' }, { text: '渠道标题 · 昨日', rect: { left: 0, top: 100, width: 300, height: 30 } }));
    const n = o.currentItems === undefined ? 1 : o.currentItems;
    for (let i = 0; i < n; i++) {
      drawer.append(new El('button', { 'aria-current': 'true' }, {
        text: '渠道标题 · 只读' + (o.idOnlyMarker ? '' : ' ' + ID),
        rect: { left: 0, top: 140 + i * 40, width: 300, height: 30 },
      }));
    }
    body.append(drawer);
  }

  if (o.strategyNode !== null) {
    body.append(new El('div', { 'data-testid': 'dag-node-strategy' }, {
      text: o.strategyNode !== undefined ? o.strategyNode : '策略节点：已展开',
      rect: { left: 0, top: 700, width: 360, height: 40 },
    }));
  }

  if (o.more !== false) {
    const count = o.moreCount || 1;
    for (let i = 0; i < count; i++) {
      const rect = o.moreRect || { left: 280, top: 40 + i * 60, width: 80, height: 32 };
      const det = new El('details', { 'data-testid': 'daily-review-secondary' }, { rect: rect });
      det.append(new El('summary', {}, {
        text: o.moreText !== undefined ? o.moreText : MORE_PREFIX + '批量录入',
        rect: rect,
        z: 1,
        display: o.moreHidden ? 'none' : 'block',
      }));
      body.append(det);
    }
  }
  if (o.overlay) {
    body.append(new El('div', { class: 'overlay' }, { rect: { left: 0, top: 0, width: 390, height: 80 }, z: 9 }));
  }
  if (o.wide) body.append(new El('div', {}, { rect: { left: 0, top: 1200, width: 620, height: 20 } }));
  return { body };
}

function makeLocator(state, doc, dom, sel, filters, o) {
  const resolve = () => {
    let list = doc.querySelectorAll(sel);
    for (const f of filters) list = list.filter(f);
    return list;
  };
  return {
    locator: (sub) => {
      const parts = String(sub).split(',').map((s) => s.trim()).filter(Boolean);
      return makeLocator(state, doc, dom, parts.map((p) => sel + ' ' + p).join(', '), filters, o);
    },
    filter: (f) => {
      const next = filters.slice();
      if (f && f.hasText instanceof RegExp) {
        const re = f.hasText;
        next.push((el) => re.test(norm(el.textContent)));
      } else if (f && typeof f.hasText === 'string') {
        const t = f.hasText;
        next.push((el) => norm(el.textContent).indexOf(t) !== -1);
      }
      return makeLocator(state, doc, dom, sel, next, o);
    },
    click: async (opt) => {
      const list = resolve();
      if (list.length !== 1) throw new Error('strict mode violation: ' + list.length);
      state.clickOptions.push(opt || null);
      state.clicks.push({
        selector: sel,
        text: norm(list[0].textContent),
        tag: list[0].tagName,
        ownText: list[0]._text,
        filters: filters.length,
      });
      if (o.onClick) o.onClick(list[0], dom);
    },
  };
}

function makePage(o = {}) {
  const dom = o.dom || buildDom(o);
  const state = {
    url: o.url !== undefined ? o.url : URL_OK,
    urlCalls: 0,
    viewport: { width: 1440, height: 900 },
    clicks: [],
    clickOptions: [],
    evaluates: 0,
    setViewport: [],
    violations: [],
  };
  const all = () => [dom.body, ...dom.body.descendants()];
  const doc = {
    body: dom.body,
    fonts: { ready: Promise.resolve() },
    get documentElement() {
      const maxRight = all().reduce((m, e) => Math.max(m, e.getBoundingClientRect().right), 0);
      return { clientWidth: state.viewport.width, scrollWidth: Math.max(state.viewport.width, maxRight) };
    },
    querySelector: (s) => all().find((e) => matches(e, s)) || null,
    querySelectorAll: (s) => all().filter((e) => matches(e, s)),
    elementFromPoint(x, y) {
      if (o.nullHit) return null;
      const list = all();
      const cands = list.filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      });
      cands.sort((a, b) => (b._z - a._z) || (list.indexOf(b) - list.indexOf(a)));
      return cands[0] || null;
    },
  };
  const win = {
    get innerWidth() { return state.viewport.width; },
    get innerHeight() { return state.viewport.height; },
    getComputedStyle: (el) => ({ display: el._display || 'block', visibility: el._visibility || 'visible' }),
    requestAnimationFrame: (cb) => { cb(0); return 1; },
  };
  const page = {
    url: () => {
      state.urlCalls += 1;
      if (state.urlCalls > 1 && o.urlAfterSet) {
        if (o.urlAfterThrows) throw new Error('page closed');
        return o.urlAfter;
      }
      return state.url;
    },
    setViewportSize: async (v) => { state.setViewport.push(v); state.viewport = { width: v.width, height: v.height }; },
    evaluate: async (fn, arg) => {
      state.evaluates += 1;
      const runner = new Function('document', 'window', 'return (' + fn.toString() + ')(arguments[2]);');
      return runner(doc, win, arg);
    },
    locator: (sel) => makeLocator(state, doc, dom, sel, [], o),
    goto: async () => { state.violations.push('goto'); },
    reload: async () => { state.violations.push('reload'); },
    request: async () => { state.violations.push('request'); },
    waitForTimeout: async () => { state.violations.push('wait'); },
  };
  return { page, state, dom };
}

function assertShape(res) {
  assert.deepEqual(Object.keys(res).sort(), ['action', 'observations', 'status']);
  const s = JSON.stringify(res);
  assert.ok(!s.includes(ID), '不应回传独立标识');
  assert.ok(!s.includes('http'), '不应回传网址');
  assert.ok(!s.includes(SECRET), '不应回传整页正文');
  assert.equal(res.observations.humanReview, false);
}

function assertNoText(res) {
  assert.ok(!/[\u4e00-\u9fa5]/.test(JSON.stringify(res.observations)), '该动作观察值不应含正文文本');
}

const base = (over = {}) => Object.assign({ channel: 'alipay', id: ID, url: URL_OK, action: 'summary' }, over);

// ---------- 正常路径 ----------
test('summary 正常：只读结论，零点击零视口变更', async () => {
  const { page, state } = makePage();
  const res = await guide(page, base({ action: 'summary' }));
  assert.equal(res.status, 'ok');
  assert.equal(res.observations.conclusionPresent, true);
  assert.equal(state.clicks.length, 0);
  assert.equal(state.setViewport.length, 0);
  assert.equal(state.violations.length, 0);
  assertShape(res);
});

test('history 正常：嵌套 span 仍命中按钮，抽屉 aria-current 唯一可见', async () => {
  const { page, state } = makePage();
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'ok');
  assert.equal(res.observations.historyControlClicked, true);
  assert.equal(res.observations.drawerVisible, true);
  assert.equal(res.observations.currentItemUnique, true);
  assert.equal(res.observations.sameItemVerified, true);
  assert.equal(state.clicks.length, 1);
  assert.equal(state.clicks[0].tag, 'BUTTON');
  assert.equal(state.clicks[0].ownText, '');
  assert.equal(state.clicks[0].text, CLICK_WHITELIST.history);
  assertShape(res);
  assertNoText(res);
});

test('narrow 正常：390×844 无横溢无遮挡，且不点击更多操作', async () => {
  const { page, state } = makePage();
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'ok');
  assert.deepEqual(state.setViewport, [{ width: NARROW_VIEWPORT.width, height: NARROW_VIEWPORT.height }]);
  assert.equal(res.observations.viewport.width, 390);
  assert.equal(res.observations.overflowX, false);
  assert.equal(res.observations.controlFound, true);
  assert.equal(res.observations.controlTextPrefixOk, true);
  assert.equal(res.observations.occluded, false);
  assert.deepEqual(res.observations.noHitPoints, []);
  assert.equal(state.clicks.length, 0);
  assertShape(res);
  assertNoText(res);
});

test('strategy 正常：嵌套 div 的 label 命中，冻结提示在渠道容器内可见', async () => {
  const { page, state } = makePage();
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'ok');
  assert.equal(res.observations.modeControlClicked, true);
  assert.equal(res.observations.strategyNodeVisible, true);
  assert.equal(res.observations.freezeVisibleBefore, true);
  assert.equal(res.observations.freezeVisibleAfter, true);
  assert.equal(state.clicks.length, 1);
  assert.equal(state.clicks[0].tag, 'LABEL');
  assert.equal(state.clicks[0].ownText, '');
  assert.equal(state.clicks[0].text, CLICK_WHITELIST.strategy);
  assertShape(res);
  assertNoText(res);
});

// ---------- 窄屏实测 ----------
test('narrow 遮挡：summary 中心被浮层覆盖 → issue 且不得报通过', async () => {
  const { page } = makePage({ overlay: true });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'issue');
  assert.equal(res.observations.reason, 'E_OCCLUDED');
  assert.ok(res.observations.occludedPoints.includes('center'));
});

test('narrow 横溢：文档宽于视口 → issue', async () => {
  const { page } = makePage({ wide: true });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'issue');
  assert.equal(res.observations.reason, 'E_OVERFLOW');
});

test('narrow 无命中不算遮挡 → unverified E_OFFSCREEN', async () => {
  const { page } = makePage({ nullHit: true });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_OFFSCREEN');
  assert.equal(res.observations.occluded, false);
  assert.equal(res.observations.occludedPoints.length, 0);
  assert.equal(res.observations.noHitPoints.length, 5);
});

test('narrow 缺控件：details 不存在不得报通过', async () => {
  const { page } = makePage({ more: false });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CONTROL');
  assert.equal(res.observations.controlCount, 0);
});

test('narrow 控件重复 → unverified E_AMBIGUOUS', async () => {
  const { page } = makePage({ moreCount: 2 });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_AMBIGUOUS');
});

test('narrow 控件在视口外保留未验', async () => {
  const { page } = makePage({ moreRect: { left: 500, top: 40, width: 80, height: 32 } });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CONTROL');
  assert.equal(res.observations.controlFound, false);
});

test('narrow 控件隐藏 → unverified', async () => {
  const { page } = makePage({ moreHidden: true });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CONTROL');
});

test('narrow 文本前缀不符 → unverified', async () => {
  const { page } = makePage({ moreText: '别的入口' });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CONTROL');
  assert.equal(res.observations.controlTextPrefixOk, false);
});

test('narrow 视口未真正切换 → unverified E_VIEWPORT', async () => {
  const { page } = makePage();
  page.setViewportSize = async () => {};
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_VIEWPORT');
});

test('narrow 视口切换抛错 → unverified E_VIEWPORT', async () => {
  const { page } = makePage();
  page.setViewportSize = async () => { throw new Error('nope'); };
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_VIEWPORT');
});

// ---------- URL 合同 ----------
test('parseRoute：只认 localhost + 合法 id', () => {
  assert.equal(parseRoute(URL_OK), ID);
  assert.equal(parseRoute('http://127.0.0.1:3000/daily-reviews/' + ID), null);
  assert.equal(parseRoute(ROUTE_PREFIX + 'buy'), null);
  assert.equal(parseRoute(ROUTE_PREFIX + 'vol'), null);
  assert.equal(parseRoute(ROUTE_PREFIX + 'latest'), null);
  assert.equal(parseRoute(ROUTE_PREFIX + 'a/b'), null);
  assert.equal(parseRoute(ROUTE_PREFIX + '-bad'), null);
  assert.equal(parseRoute(URL_OK + '?x=1'), null);
  assert.equal(parseRoute(URL_OK + '/'), null);
  assert.equal(parseRoute(ROUTE_PREFIX + 'a'.repeat(129)), null);
  assert.equal(parseRoute(ROUTE_PREFIX + 'a'.repeat(128)), 'a'.repeat(128));
});

test('127.0.0.1 传输层地址一律拒绝', async () => {
  const u = 'http://127.0.0.1:3000/daily-reviews/' + ID;
  const { page, state } = makePage({ url: u });
  const res = await guide(page, base({ url: u }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_ROUTE');
  assert.equal(state.clicks.length, 0);
  assert.equal(state.evaluates, 0);
});

test('buy / vol / latest 内部别名一律拒绝', async () => {
  for (const alias of RESERVED_IDS) {
    const { page, state } = makePage({ url: ROUTE_PREFIX + alias });
    const res = await guide(page, base({ id: alias, url: ROUTE_PREFIX + alias }));
    assert.equal(res.status, 'rejected', alias);
    assert.equal(res.observations.reason, 'E_ROUTE', alias);
    assert.equal(state.clicks.length, 0);
  }
});

test('id 入参与 URL 不一致 → rejected E_ID', async () => {
  const { page } = makePage();
  const res = await guide(page, base({ url: ROUTE_PREFIX + 'other-id' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_ID');
});

test('当前 URL 与可信入参不等 → rejected E_URL，零交互', async () => {
  const { page, state } = makePage({ url: URL_OK + '?x=1' });
  const res = await guide(page, base());
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_URL');
  assert.equal(state.clicks.length, 0);
  assert.equal(state.evaluates, 0);
  assert.equal(state.setViewport.length, 0);
});

// ---------- 正文独立 ID 边界 ----------
test('ID 边界：只出现更长编号 abc-long 时必须拒绝（不可只用 indexOf）', async () => {
  const { page, state } = makePage({ idOnlyMarker: true, idText: '独立标识 abc-long', url: ROUTE_PREFIX + 'abc' });
  const res = await guide(page, base({ id: 'abc', url: ROUTE_PREFIX + 'abc' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_ID');
  assert.equal(state.clicks.length, 0);
});

test('ID 边界：出现完整独立编号 abc 时通过', async () => {
  const { page } = makePage({ idOnlyMarker: true, idText: '独立标识 abc', url: ROUTE_PREFIX + 'abc' });
  const res = await guide(page, base({ id: 'abc', url: ROUTE_PREFIX + 'abc' }));
  assert.equal(res.status, 'ok');
});

test('ID 边界：abc 与 abc-long 并存时以独立出现为准', async () => {
  const { page } = makePage({ idOnlyMarker: true, idText: '独立标识 abc 与 abc-long', url: ROUTE_PREFIX + 'abc' });
  const res = await guide(page, base({ id: 'abc', url: ROUTE_PREFIX + 'abc' }));
  assert.equal(res.status, 'ok');
});

test('ID 边界：编号在路径或括号内仍算独立出现', async () => {
  const { page } = makePage({ idOnlyMarker: true, idText: '编号 /daily-reviews/abc （abc）', url: ROUTE_PREFIX + 'abc' });
  const res = await guide(page, base({ id: 'abc', url: ROUTE_PREFIX + 'abc' }));
  assert.equal(res.status, 'ok');
});

test('ID 边界：隐藏文字中的编号不计', async () => {
  const { page } = makePage({ idOnlyMarker: true, idHidden: true });
  const res = await guide(page, base());
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_ID');
});

// ---------- 渠道绑定 ----------
test('支付宝页缺 alipay-transition-history → rejected E_CHANNEL_MARK', async () => {
  const { page, state } = makePage({ channelMarker: false });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_CHANNEL_MARK');
  assert.equal(state.clicks.length, 0);
});

test('同花顺页缺 aria-label=复盘摘要 → rejected E_CHANNEL_MARK', async () => {
  const { page } = makePage({ channel: 'tonghuashun', channelMarker: false });
  const res = await guide(page, base({ channel: 'tonghuashun', action: 'summary' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_CHANNEL_MARK');
});

test('同花顺 summary 正常可跑', async () => {
  const { page } = makePage({ channel: 'tonghuashun' });
  const res = await guide(page, base({ channel: 'tonghuashun', action: 'summary' }));
  assert.equal(res.status, 'ok');
});

test('渠道错配：支付宝渠道进同花顺页 → rejected E_CHANNEL_MARK', async () => {
  const { page } = makePage({ channel: 'tonghuashun' });
  const res = await guide(page, base({ channel: 'alipay' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_CHANNEL_MARK');
});

test('未知渠道 → rejected E_CHANNEL', async () => {
  const { page } = makePage();
  const res = await guide(page, base({ channel: 'wechat' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_CHANNEL');
});

test('strategy 在同花顺 → rejected E_CHANNEL，零点击', async () => {
  const { page, state } = makePage({ channel: 'tonghuashun' });
  const res = await guide(page, base({ channel: 'tonghuashun', action: 'strategy' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_CHANNEL');
  assert.equal(state.clicks.length, 0);
});

// ---------- 前后守卫 ----------
test('存在 review-channel-conflict → rejected E_CONFLICT', async () => {
  const { page, state } = makePage({ conflict: true });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_CONFLICT');
  assert.equal(state.clicks.length, 0);
});

test('动作后丢 ID → rejected E_ID_AFTER', async () => {
  const { page } = makePage({ idOnlyMarker: true, onClick: (t, dom) => { dom.body.children.shift(); } });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_ID_AFTER');
  assert.equal(res.observations.idPresentAfter, false);
});

test('动作后出现冲突 → rejected E_CONFLICT_AFTER', async () => {
  const { page } = makePage({
    onClick: (t, dom) => {
      dom.body.append(new El('div', { 'data-testid': 'review-channel-conflict' }, { text: '渠道冲突', rect: { left: 0, top: 900, width: 200, height: 20 } }));
    },
  });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_CONFLICT_AFTER');
});

test('动作后渠道标记消失 → rejected E_CHANNEL_MARK_AFTER', async () => {
  const { page } = makePage({
    onClick: (t, dom) => {
      const idx = dom.body.children.findIndex((c) => c.getAttribute('data-testid') === 'alipay-transition-history');
      if (idx >= 0) dom.body.children.splice(idx, 1);
    },
  });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_CHANNEL_MARK_AFTER');
  assert.equal(res.observations.sameItemVerified, false);
});

// ---------- 入参与接口 ----------
test('未知 action → rejected E_ACTION', async () => {
  const { page, state } = makePage();
  const res = await guide(page, base({ action: 'delete' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_ACTION');
  assert.equal(state.clicks.length, 0);
});

test('入参缺失或类型错误 → rejected E_ARGS', async () => {
  const { page } = makePage();
  for (const bad of [{ action: 'summary' }, base({ id: '' }), base({ channel: 1 }), base({ url: null }), null]) {
    const res = await guide(page, bad);
    assert.equal(res.status, 'rejected');
    assert.equal(res.observations.reason, 'E_ARGS');
  }
});

test('page 接口缺失 → rejected E_PAGE', async () => {
  assert.equal((await guide({}, base())).observations.reason, 'E_PAGE');
  assert.equal((await guide(null, base())).observations.reason, 'E_PAGE');
});

test('导出面固定', () => {
  assert.equal(typeof guide, 'function');
  assert.deepEqual([...ACTIONS], ['summary', 'history', 'narrow', 'strategy']);
  assert.deepEqual([...CHANNELS], ['alipay', 'tonghuashun']);
  assert.deepEqual(Object.keys(CLICK_WHITELIST).sort(), ['history', 'strategy']);
  assert.ok(CLICK_TIMEOUT_MS <= 3000);
  assert.ok(FREEZE_TEXT.startsWith('存档时'));
});

// ---------- 缺证 ----------
test('summary 缺结论 → unverified', async () => {
  const { page } = makePage({ conclusion: null });
  const res = await guide(page, base({ action: 'summary' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.conclusionPresent, false);
});

test('history 抽屉未出现 → unverified，不重复点击', async () => {
  const { page, state } = makePage({ drawer: false });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_EVIDENCE');
  assert.equal(state.clicks.length, 1);
});

test('history 抽屉隐藏 → unverified', async () => {
  const { page } = makePage({ drawerHidden: true });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.drawerVisible, false);
});

test('history aria-current 不唯一 → unverified E_CURRENT_ITEM', async () => {
  const { page } = makePage({ currentItems: 2 });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CURRENT_ITEM');
  assert.equal(res.observations.currentItemVisibleCount, 2);
});

test('history 无 aria-current → unverified E_CURRENT_ITEM', async () => {
  const { page } = makePage({ currentItems: 0 });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CURRENT_ITEM');
});

test('history 抽屉项不含 ID 仍可 ok', async () => {
  const { page } = makePage({ idOnlyMarker: true });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'ok');
  assert.equal(res.observations.sameItemVerified, true);
});

test('history 控件缺失 → unverified E_CONTROL，零点击', async () => {
  const { page, state } = makePage({ historyButton: false });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CONTROL');
  assert.equal(state.clicks.length, 0);
});

test('history 控件重复 → unverified E_AMBIGUOUS，零点击', async () => {
  const { page, state } = makePage({ historyButtons: 2 });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_AMBIGUOUS');
  assert.equal(state.clicks.length, 0);
});

test('点击失败 → unverified E_CLICK，不重试', async () => {
  const { page, state } = makePage();
  page.locator = () => ({
    locator: () => ({ filter: () => ({ click: async () => { throw new Error('timeout'); } }) }),
  });
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CLICK');
  assert.equal(state.clicks.length, 0);
});

test('定位链不支持 → unverified E_LOCATOR，零点击', async () => {
  const { page } = makePage();
  page.locator = () => ({});
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_LOCATOR');
});

test('strategy 缺 Segmented → unverified E_ROOT', async () => {
  const { page, state } = makePage({ segmented: false });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_ROOT');
  assert.equal(state.clicks.length, 0);
});

test('strategy 缺专业模式 label → unverified E_CONTROL，零点击', async () => {
  const { page, state } = makePage({ modeLabel: false });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_CONTROL');
  assert.equal(state.clicks.length, 0);
});

test('strategy 专业模式重复 → unverified E_AMBIGUOUS，零点击', async () => {
  const { page, state } = makePage({ modeLabels: 2 });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_AMBIGUOUS');
  assert.equal(state.clicks.length, 0);
});

test('strategy 策略节点未出现 → unverified E_EVIDENCE', async () => {
  const { page } = makePage({ strategyNode: null });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_EVIDENCE');
  assert.equal(res.observations.strategyNodeVisible, false);
});

test('冻结文案缺“存档时”前缀 → unverified E_FREEZE', async () => {
  const { page } = makePage({ freezeText: '新增风险仓位冻结，倍率 0' });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_FREEZE');
  assert.equal(res.observations.freezeVisibleAfter, false);
});

test('冻结提示隐藏 → 不接受隐藏文字，unverified E_FREEZE', async () => {
  const { page } = makePage({ freezeHidden: true });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_FREEZE');
});

test('冻结提示不在 alipay-transition-history 下 → unverified E_FREEZE', async () => {
  const { page } = makePage({ freezeOutside: true });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_FREEZE');
});

test('冻结提示缺失 → unverified E_FREEZE', async () => {
  const { page } = makePage({ freeze: false });
  const res = await guide(page, base({ action: 'strategy' }));
  assert.equal(res.status, 'unverified');
  assert.equal(res.observations.reason, 'E_FREEZE');
});

// ---------- 卫生与边界 ----------
test('脱敏：链接、长数字、邮箱、标识一律擦除', async () => {
  const text = '结论 https://example.invalid/a 账号 6222021234567890123 邮箱 a.b@c.com ' + ID;
  const { page } = makePage({ conclusion: text });
  const res = await guide(page, base({ action: 'summary' }));
  const c = res.observations.conclusion;
  assert.ok(c.includes('[链接已略]'));
  assert.ok(c.includes('[数字已略]'));
  assert.ok(c.includes('[邮箱已略]'));
  assert.ok(c.includes('[ID已略]'));
  assert.ok(!c.includes('example.invalid'));
  assertShape(res);
});

test('超长文本截断到 160 字符', async () => {
  const { page } = makePage({ conclusion: '长'.repeat(400) });
  const res = await guide(page, base({ action: 'summary' }));
  assert.equal(res.observations.conclusion.length, 161);
});

test('每次调用至多一次点击，且只落在白名单文本上', async () => {
  for (const action of ACTIONS) {
    const { page, state } = makePage();
    await guide(page, base({ action }));
    assert.ok(state.clicks.length <= 1, action + ' 点击次数超限');
    for (const c of state.clicks) {
      assert.ok(Object.values(CLICK_WHITELIST).includes(c.text), '非白名单点击：' + c.text);
    }
  }
});

test('点击用首屏范围加锚定 hasText 正则，不用 :text-is 与 nth-of-type，超时 3 秒', async () => {
  const a = makePage();
  await guide(a.page, base({ action: 'history' }));
  const h = a.state.clicks[0];
  assert.equal(a.state.clicks.length, 1);
  assert.ok(h.selector.includes('[data-testid="daily-review-first-screen"] button'));
  assert.ok(!h.selector.includes(':text-is'));
  assert.ok(!h.selector.includes('nth-of-type'));
  assert.equal(h.filters, 1);
  assert.equal(a.state.clickOptions[0].timeout, CLICK_TIMEOUT_MS);
  assert.ok(a.state.clickOptions[0].timeout <= 3000);
  const b = makePage();
  await guide(b.page, base({ action: 'strategy' }));
  const s = b.state.clicks[0];
  assert.ok(s.selector.includes('[aria-label="体验模式"] label'));
  assert.ok(!s.selector.includes(':text-is'));
  assert.equal(s.filters, 1);
});

test('不导航、不重试、不等待外部：零违规调用且求值次数有上限', async () => {
  for (const action of ACTIONS) {
    const { page, state } = makePage();
    await guide(page, base({ action }));
    assert.equal(state.violations.length, 0, action + ' 出现违规调用');
    assert.ok(state.evaluates <= 8, action + ' 求值次数异常：' + state.evaluates);
  }
});

test('动作后地址跳转 → rejected E_URL_AFTER，且不带错页正文', async () => {
  const wrong = 'WRONG-PAGE-BODY-9911';
  const { page, state } = makePage({ urlAfterSet: true, urlAfter: URL_OK + '-different', conclusion: wrong });
  const res = await guide(page, base({ action: 'summary' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_URL_AFTER');
  assert.equal(res.observations.urlStableAfter, false);
  assert.equal(res.observations.sameItemVerified, false);
  assert.equal(res.observations.conclusion, undefined);
  assert.ok(!JSON.stringify(res).includes(wrong));
  assert.equal(state.urlCalls, 2);
  assertShape(res);
});

test('动作后页面关闭（url 抛错）→ rejected E_URL_AFTER', async () => {
  const { page, state } = makePage({ urlAfterSet: true, urlAfterThrows: true });
  const res = await guide(page, base({ action: 'summary' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_URL_AFTER');
  assert.equal(res.observations.sameItemVerified, false);
  assert.equal(state.urlCalls, 2);
});

test('动作后地址不可读（非字符串）→ rejected E_URL_AFTER', async () => {
  const { page } = makePage({ urlAfterSet: true, urlAfter: null });
  const res = await guide(page, base({ action: 'narrow' }));
  assert.equal(res.status, 'rejected');
  assert.equal(res.observations.reason, 'E_URL_AFTER');
  assert.equal(res.observations.sameItemVerified, false);
});

test('正常对照：动作前后地址一致 → ok 且 sameItemVerified 为真', async () => {
  const { page, state } = makePage();
  const res = await guide(page, base({ action: 'history' }));
  assert.equal(res.status, 'ok');
  assert.equal(res.observations.urlStableAfter, true);
  assert.equal(res.observations.sameItemVerified, true);
  assert.equal(state.urlCalls, 2);
});

test('summary / history / strategy 不改视口', async () => {
  for (const action of ['summary', 'history', 'strategy']) {
    const { page, state } = makePage();
    await guide(page, base({ action }));
    assert.equal(state.setViewport.length, 0, action + ' 不应改视口');
  }
});
