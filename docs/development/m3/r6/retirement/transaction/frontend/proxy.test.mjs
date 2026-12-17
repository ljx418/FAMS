import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyApi } from './proxy.mjs';

const BASE = 'http://127.0.0.1:3000';
const res = (body, status = 200, type = 'application/json; charset=utf-8') =>
  new Response(body, { status, headers: { 'content-type': type } });
const mockFetch = (t, impl) => t.mock.method(globalThis, 'fetch', impl);

test('200: fixed origin, GET, redirect:error, parsed JSON', async (t) => {
  const f = mockFetch(t, async () => res('{"ok":true,"n":1}'));
  assert.deepEqual(await proxyApi('/api/v1/users'), { ok: true, n: 1 });
  const [req, init = {}] = f.mock.calls[0].arguments;
  const u = new URL(req?.url ?? req);
  assert.equal(u.origin, BASE);
  assert.ok(u.pathname.startsWith('/api/v1/'));
  assert.equal(init.method ?? req.method, 'GET');
  assert.equal(init.redirect ?? req.redirect, 'error');
});

test('expected 403 passes, default 200 rejects', async (t) => {
  mockFetch(t, async () => res('{"error":"forbidden"}', 403));
  assert.deepEqual(await proxyApi('/api/v1/admin', 403), { error: 'forbidden' });
  await assert.rejects(() => proxyApi('/api/v1/admin'));
});

test('unexpected status code rejects', async (t) => {
  mockFetch(t, async () => res('{"error":"boom"}', 500));
  await assert.rejects(() => proxyApi('/api/v1/users'));
});

test('redirect option must be error; 302 rejects', async (t) => {
  mockFetch(t, async (url, init) => {
    if (init?.redirect !== 'error') return res('{}');
    return new Response(null, { status: 302, headers: { location: `${BASE}/login` } });
  });
  await assert.rejects(() => proxyApi('/api/v1/me'));
});

test('html fallback and malformed JSON reject', async (t) => {
  const bodies = [res('{}', 200, 'text/html; charset=utf-8'), res('{"ok":')];
  mockFetch(t, async () => bodies.shift());
  await assert.rejects(() => proxyApi('/api/v1/users'));
  await assert.rejects(() => proxyApi('/api/v1/users'));
});

test('absolute URL, traversal and non-prefix path never request', async (t) => {
  const f = mockFetch(t, async () => res('{}'));
  for (const p of ['http://evil.example/api/v1/x', '//evil.example/api/v1/x', '/api/v1/../admin', '/api/v1/%2e%2e/admin', '/admin'])
    await assert.rejects(() => proxyApi(p));
  assert.equal(f.mock.calls.length, 0);
});
