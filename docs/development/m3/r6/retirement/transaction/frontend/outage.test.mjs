import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyOutage } from './outage.mjs';

const INDEX = Buffer.from('<!doctype html><html><body>FAMS</body></html>');
const OTHER = Buffer.from('<!doctype html><html><body>stale</body></html>');
const ENTRY = 'http://127.0.0.1:3000/';
const API = 'http://127.0.0.1:3000/api/v1/daily-reviews/buy?userId=default';

const entry = (body = INDEX, status = 200, type = 'text/html; charset=utf-8') =>
  new Response(body, { status, headers: { 'content-type': type } });
const outage = (status = 502, headers = {}) =>
  new Response(null, { status, headers: { 'content-type': 'application/json', ...headers } });

// Answers queued responses strictly in order; a function entry may throw.
function stubFetch(t, queue) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), init });
    const next = queue[calls.length - 1];
    if (!next) throw new Error(`unexpected request ${url}`);
    return typeof next === 'function' ? next() : next;
  });
  return calls;
}

test('returns the outage status and requests entry, api, entry in order', async (t) => {
  const calls = stubFetch(t, [entry(), outage(503), entry()]);
  assert.equal(await verifyOutage(INDEX), 503);
  assert.deepEqual(calls.map((c) => c.url), [ENTRY, API, ENTRY]);
  for (const { init } of calls) {
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.headers.connection, 'close');
    assert.ok(init.signal instanceof AbortSignal);
  }
});

test('accepts every outage status', async (t) => {
  stubFetch(t, [500, 502, 503].flatMap((status) => [entry(), outage(status), entry()]));
  for (const status of [500, 502, 503]) {
    assert.equal(await verifyOutage(INDEX), status);
  }
});

const negatives = [
  ['entry not 200', [entry(INDEX, 302)], /entry first: expected status 200, got 302/],
  ['entry not html', [entry(INDEX, 200, 'application/json')], /entry first: expected text\/html/],
  ['entry bytes differ', [entry(OTHER)], /entry first: body differs from indexBytes/],
  ['api success', [entry(), new Response('{}', { status: 200 })], /api: expected status 500\/502\/503, got 200/],
  ['api wrong error status', [entry(), outage(404)], /api: expected status 500\/502\/503, got 404/],
  ['api html', [entry(), outage(502, { 'content-type': 'text/html' })], /api: unexpected HTML content-type/],
  ['api cached', [entry(), outage(502, { 'x-cache': 'HIT' })], /api: response looks cached/],
  ['api body not empty', [entry(), new Response('upstream down', { status: 503 })], /api: expected empty body, got 13 bytes/],
  ['network failure', [entry(), () => { throw new TypeError('fetch failed'); }], /network failure for/],
  ['second entry differs', [entry(), outage(500), entry(OTHER)], /entry second: body differs from indexBytes/],
];

for (const [name, queue, pattern] of negatives) {
  test(`rejects: ${name}`, async (t) => {
    const calls = stubFetch(t, queue);
    await assert.rejects(verifyOutage(INDEX), pattern);
    assert.ok(calls.length <= 3, 'stops at the first failing request');
  });
}

test('rejects a non-Buffer index', async () => {
  await assert.rejects(verifyOutage('<html></html>'), TypeError);
});
