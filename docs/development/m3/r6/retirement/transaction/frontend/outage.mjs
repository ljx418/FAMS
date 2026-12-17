// FAMS R6a — outage probe.
// While the backend is stopped, the proxy must still serve the static entry
// byte-identically and answer the API with 500/502/503 and an empty body.
// verifyOutage() returns the observed outage status, or throws on any deviation.

const ORIGIN = 'http://127.0.0.1:3000';
const ENTRY_URL = `${ORIGIN}/`;
const API_URL = `${ORIGIN}/api/v1/daily-reviews/buy?userId=default`;
const TIMEOUT_MS = 3000;
const OUTAGE_STATUSES = new Set([500, 502, 503]);
const CACHE_HEADERS = ['x-cache', 'x-cache-status', 'x-proxy-cache', 'cf-cache-status'];

async function get(url) {
  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      headers: { connection: 'close' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(`network failure for ${url}: ${err?.message ?? err}`);
  }
  return res;
}

function contentType(res) {
  return res.headers.get('content-type') ?? '';
}

function isCached(res) {
  if (CACHE_HEADERS.some((name) => /hit|cached/i.test(res.headers.get(name) ?? ''))) return true;
  const age = Number(res.headers.get('age'));
  return Number.isFinite(age) && age > 0;
}

async function assertEntry(url, indexBytes, pass) {
  const res = await get(url);
  if (res.status !== 200) {
    throw new Error(`entry ${pass}: expected status 200, got ${res.status}`);
  }
  if (isCached(res)) throw new Error(`entry ${pass}: response looks cached`);
  const type = contentType(res);
  if (!/^\s*text\/html(?:\s*;|$)/i.test(type)) {
    throw new Error(`entry ${pass}: expected text/html, got "${type}"`);
  }
  const body = Buffer.from(await res.arrayBuffer());
  if (Buffer.compare(body, indexBytes) !== 0) {
    throw new Error(
      `entry ${pass}: body differs from indexBytes (${body.length} vs ${indexBytes.length} bytes)`,
    );
  }
}

async function assertOutage(url) {
  const res = await get(url);
  const status = res.status;
  if (!OUTAGE_STATUSES.has(status)) {
    throw new Error(`api: expected status 500/502/503, got ${status}`);
  }
  const type = contentType(res);
  if (/html/i.test(type)) {
    throw new Error(`api: unexpected HTML content-type "${type}"`);
  }
  if (isCached(res)) {
    throw new Error('api: response looks cached');
  }
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length !== 0) {
    throw new Error(`api: expected empty body, got ${body.length} bytes`);
  }
  return status;
}

export async function verifyOutage(indexBytes) {
  if (!Buffer.isBuffer(indexBytes)) {
    throw new TypeError('indexBytes must be a Buffer');
  }
  await assertEntry(ENTRY_URL, indexBytes, 'first');
  const status = await assertOutage(API_URL);
  await assertEntry(ENTRY_URL, indexBytes, 'second');
  return status;
}
