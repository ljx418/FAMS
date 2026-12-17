// R6a · 直连守卫测试（来源 http://localhost:4000 的复盘 workflow）
import test from 'node:test';
import assert from 'node:assert/strict';
import { allowed } from './guard.mjs';

const D = 'http://localhost:4000';
const KINDS = ['buy', 'vol'];
const wf = (kind, q = '?userId=default') => `${D}/api/v1/daily-reviews/${kind}/workflow${q}`;

const allow = (m, u) => assert.equal(allowed(m, u), true, `应允许 ${m} ${u}`);
const deny = (m, u) => assert.equal(allowed(m, u), false, `应拒绝 ${m} ${u}`);

test('直连 workflow：GET 允许', () => {
  for (const kind of KINDS) allow('GET', wf(kind));
});

test('直连 workflow：拒绝非 GET', () => {
  for (const kind of KINDS) {
    for (const m of ['POST', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'get', '']) deny(m, wf(kind));
  }
});

test('拒绝重复参数', () => {
  for (const kind of KINDS) {
    deny('GET', wf(kind, '?userId=default&userId=default'));
    deny('GET', wf(kind, '?userId=default&userId=default&userId=default'));
  }
});

test('拒绝外用户', () => {
  for (const kind of KINDS) {
    for (const q of ['?userId=other', '?userId=admin', '?userId=', '?userId=DEFAULT', '?userId=def%61ult']) {
      deny('GET', wf(kind, q));
    }
  }
});

test('拒绝错端口与异源', () => {
  for (const kind of KINDS) {
    const tail = `/api/v1/daily-reviews/${kind}/workflow?userId=default`;
    allow('GET', 'http://127.0.0.1:3000' + tail);
    for (const base of [
      'http://localhost:4001', 'http://localhost:3000', 'http://localhost', 'https://localhost:4000',
      'http://127.0.0.1:4000', 'http://evil.com:4000',
    ]) deny('GET', base + tail);
  }
});

test('拒绝 URL 凭据', () => {
  for (const kind of KINDS) {
    const tail = `/api/v1/daily-reviews/${kind}/workflow?userId=default`;
    deny('GET', 'http://u:p@localhost:4000' + tail);
    deny('GET', 'http://user@localhost:4000' + tail);
  }
});

test('拒绝路径穿越与编码改写', () => {
  for (const kind of KINDS) {
    deny('GET', `${D}/api/v1/daily-reviews/${kind}/../../../health`);
    deny('GET', `${D}/api/v1/daily-reviews/${kind}/%2e%2e/${kind}/workflow?userId=default`);
    deny('GET', `${D}/api/v1/daily-reviews/${kind}/workflow/..`);
    deny('GET', `${D}/api/v1/daily-reviews/${kind}/workflow/../workflow?userId=default`);
    deny('GET', `${D}/api/v1/daily-reviews/%${kind === 'buy' ? '62uy' : '76ol'}/workflow?userId=default`);
  }
});

test('拒绝直连静态资源', () => {
  for (const p of ['/', '/favicon.ico', '/user-guide', '/daily-reviews/buy', '/daily-reviews/vol', '/assets/app.js']) {
    deny('GET', D + p);
    deny('GET', D + p + '?userId=default');
  }
});
