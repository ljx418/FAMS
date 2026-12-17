import test from 'node:test';
import assert from 'node:assert/strict';
import { allowed } from './guard.mjs';

const O = 'http://127.0.0.1:3000';
const APIS = ['/api/v1/daily-reviews', '/api/v1/daily-reviews/buy', '/api/v1/daily-reviews/vol'];

const allow = (m, u) => assert.equal(allowed(m, u), true, `应允许 ${m} ${u}`);
const deny = (m, u) => assert.equal(allowed(m, u), false, `应拒绝 ${String(m)} ${String(u)}`);
const get = (p) => deny('GET', O + p);

test('正式启动主机仅替换页面来源，不允许第二个来源或额外请求', () => {
  const origin = 'http://localhost:3000';
  const api = 'http://localhost:4000/api/v1/daily-reviews?userId=default&limit=50';
  for (const url of [origin+'/user-guide', origin+'/assets/chunk.js', api]) {
    assert.equal(allowed('GET', url, origin), true);
    assert.equal(allowed('POST', url, origin), false);
  }
  for (const url of [O+'/user-guide', origin+'.evil/user-guide', origin+'/admin', api+'&limit=1']) {
    assert.equal(allowed('GET', url, origin), false);
  }
  assert.equal(allowed('GET', 'https://evil.com/user-guide', 'https://evil.com'), false);
});

test('静态白名单路径（无查询参数）', () => {
  for (const p of ['/', '/user-guide', '/daily-reviews/buy', '/daily-reviews/vol', '/favicon.ico', '/health']) {
    allow('GET', O + p);
  }
});

test('assets：单层安全 js/css', () => {
  for (const p of ['/assets/app.js', '/assets/main.min.js', '/assets/a-b_c.css', '/assets/1.js']) {
    allow('GET', O + p);
  }
});

test('assets：非单层、非 js/css、不安全文件名', () => {
  for (const p of [
    '/assets/', '/assets/.js', '/assets/..js', '/assets/a..b.js', '/assets/sub/app.js',
    '/assets/app.js/', '/assets/app.jsx', '/assets/app.js.map', '/assets/app.JS', '/assets/app.css?v=1',
  ]) get(p);
});

test('复盘 API：无参数', () => {
  for (const p of APIS) allow('GET', O + p);
});

test('复盘 API：可选 userId=default 与 limit=1..100', () => {
  const queries = [
    '?userId=default', '?limit=1', '?limit=30', '?limit=100',
    '?userId=default&limit=30', '?limit=30&userId=default', '?limit=99&userId=default',
  ];
  for (const p of APIS) for (const q of queries) allow('GET', O + p + q);
});

test('复盘 API：拒绝带 id 的路径与非白名单路径', () => {
  for (const p of [
    '/api/v1/alerts/unread/1', '/api/v1/daily-reviews/buy/123', '/api/v1/daily-reviews/vol/abc',
    '/api/v1/daily-reviews/buy/', '/api/v1/daily-reviews/other', '/api/v1/alerts', '/api/v1/alerts/unread/1?limit=30',
  ]) get(p);
});

test('查询参数：重复、非白名单、越界、编码', () => {
  for (const p of APIS) {
    for (const q of [
      '?', '?limit', '?limit=', '?limit=0', '?limit=101', '?limit=-1', '?limit=01', '?limit=30.0',
      '?limit=abc', '?limit= 30', '?limit=+30', '?limit=%33%30', '?userId=', '?userId=other',
      '?userId=DEFAULT', '?userId=def%61ult', '?userId=default&userId=default', '?limit=30&limit=30',
      '?userId=default&limit=30&limit=30', '?foo=bar', '?limit=30&foo=1', '?userId=default&&limit=30',
      '?limit=30&', '?=default', '?USERID=default', '?limit=30?limit=30',
    ]) get(p + q);
  }
});

test('非复盘 API 禁止任何查询参数', () => {
  for (const p of ['/?userId=default', '/health?limit=30', '/user-guide?', '/favicon.ico?x=1', '/assets/app.js?limit=1']) {
    get(p);
  }
});

test('仅允许 GET', () => {
  for (const m of ['POST', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'get', 'Get', ' GET', '']) {
    deny(m, O + '/health');
    deny(m, O + '/api/v1/alerts/unread?userId=default&limit=30');
  }
});

test('来源固定：协议、主机、端口', () => {
  for (const u of [
    'https://127.0.0.1:3000/health', 'http://127.0.0.1:3001/health', 'http://127.0.0.1/health',
    'http://localhost:3000/health', 'http://[::1]:3000/health', 'http://2130706433:3000/health',
    'http://127.0.0.1.:3000/health', 'http://127.0.0.1:3000', 'http://127.0.0.1:3000//health',
    'http://evil.com/health', 'http://127.0.0.1:3000@evil.com/health', '//127.0.0.1:3000/health',
    '/health', 'health', 'HTTP://127.0.0.1:3000/health', '',
  ]) deny('GET', u);
});

test('凭据、片段、路径穿越与归一化改写', () => {
  for (const u of [
    'http://u:p@127.0.0.1:3000/health', 'http://user@127.0.0.1:3000/health',
    O + '/health#x', O + '/health#', O + '/api/v1/alerts/unread?limit=30#f',
    O + '/assets/../health', O + '/assets/..%2fx.js', O + '/assets/%2e%2e/secret.js',
    O + '/assets/%2e%2e%2fsecret.js', O + '/./health', O + '/health/.', O + '/health/..',
    O + '/health/', O + '/%68ealth', O + '/assets%2fapp.js', O + '/assets\\app.js',
    O + '/api/v1/daily-reviews/buy%2F1', O + '/HEALTH',
  ]) deny('GET', u);
});

test('异常输入与纯函数性', () => {
  for (const u of [null, undefined, 123, {}, [], true, Symbol.iterator]) deny('GET', u);
  for (const m of [null, undefined, 123, {}, ['GET']]) deny(m, O + '/health');
  const a = allowed('GET', O + '/api/v1/alerts/unread?userId=default&limit=30');
  const b = allowed('GET', O + '/api/v1/alerts/unread?userId=default&limit=30');
  assert.equal(a, true);
  assert.equal(a, b);
});
test('direct API port is read-only and never serves assets',()=>{
  const host='http://localhost:4000'
  assert.equal(allowed('GET',host+'/health'),true)
  assert.equal(allowed('GET',host+'/api/v1/daily-reviews/buy?userId=default'),true)
  deny('GET',host+'/assets/app.js')
  deny('POST',host+'/api/v1/daily-reviews/buy')
  deny('GET',host+'/api/v1/admin')
})

test('exact workflow and alert queries',()=>{
  for(const path of ['/api/v1/daily-reviews/buy/workflow','/api/v1/daily-reviews/vol/workflow']){
    assert.equal(allowed('GET',O+path+'?userId=default'),true)
    assert.equal(allowed('GET',O+path+'?userId=foreign'),false)
  }
  assert.equal(allowed('GET',O+'/api/v1/alerts/unread?limit=30'),false)
})
