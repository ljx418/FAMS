import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, cpSync, symlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import http from 'node:http';
import { SinaUsMarketDataService, SinaDataError } from '../../../src/services/market-data/sinaUsMarketDataService.js';
import { sinaUsMarketDataRoutes } from '../../../src/routes/sinaUsMarketData.js';

const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const directory = '/work/input/development';
const pin = sha(readFileSync(directory + '/manifest.json'));
const service = new SinaUsMarketDataService(directory, pin);
const app = Fastify();
await app.register(sinaUsMarketDataRoutes, { prefix: '/api/v1/market-data/sina-us', service });
await app.ready();
const root = '/api/v1/market-data/sina-us';
const checks: string[] = [];
const check = (name: string, fn: () => void): void => { fn(); checks.push(name); };
check('real_manifest_and_partition', () => {
  const m = service.status() as any;
  assert.equal(m.manifestSHA256, pin); assert.equal(m.servingPartition, 'DEVELOPMENT_ONLY');
  assert.equal(m.nominalExecutionQualified, false); assert.equal(m.QQQ1Accepted, false);
  assert.equal(m.symbols.QQQ.rowCount, 2180); assert.equal(m.symbols.SPY.rowCount, 3772);
  assert.equal(m.symbols.QQQ.quality.longGaps[0].calendarDays, 2307);
});
for (const symbol of ['QQQ','SPY']) {
  const response = await app.inject({ url: root + '/daily/' + symbol + '?limit=2&offset=1' });
  check(symbol + '_http_actual_artifact', () => {
    assert.equal(response.statusCode, 200); const b = response.json();
    assert.equal(b.bars.length, 2); assert.equal(b.nextOffset, 3);
    assert.equal(b.qualification, 'CANDIDATE_PROVIDER_NATIVE'); assert.equal(b.adjustment, 'UNKNOWN_PROVIDER_NATIVE');
    assert.ok(b.bars.every((r: any) => r.date >= '1999-01-01' && r.date <= '2015-12-31'));
  });
}
for (const [suffix, code] of [
  ['/daily/AAPL',404], ['/daily/qqq',404], ['/daily/QQQ?start=2016-01-01',400],
  ['/daily/QQQ?end=2026-11-11',400], ['/daily/QQQ?start=2015-02-30',400],
  ['/daily/QQQ?start=2015-12-31&end=2001-01-02',400], ['/daily/QQQ?limit=2001',400],
  ['/daily/QQQ?limit=0',400], ['/daily/QQQ?offset=-1',400], ['/daily/QQQ?offset=20001',400],
  ['/daily/QQQ?limit=1&limit=2',400], ['/daily/QQQ?file=../sealed/QQQ.validation.json',400],
] as const) {
  const r = await app.inject({ url: root + suffix });
  check('reject_' + suffix, () => assert.equal(r.statusCode, code));
}
const tail = (service.daily('SPY', { offset: '3771', limit: '2' }) as any);
const quarantinedDir = '/work/quarantine-publication/development';
const quarantinedPin = sha(readFileSync(quarantinedDir + '/manifest.json'));
const quarantinedService = new SinaUsMarketDataService(quarantinedDir, quarantinedPin);
const quarantinedApp = Fastify(); await quarantinedApp.register(sinaUsMarketDataRoutes, { service: quarantinedService });
const quarantineStatus = await quarantinedApp.inject({ url: '/status' });
const goodQQQ = await quarantinedApp.inject({ url: '/daily/QQQ?limit=1' });
const badSPY = await quarantinedApp.inject({ url: '/daily/SPY' });
check('symbol_quarantine_status_and_http_isolation', () => {
  assert.equal(quarantineStatus.statusCode, 200); assert.equal(quarantineStatus.json().symbols.SPY.state, 'QUARANTINED');
  assert.equal(goodQQQ.statusCode, 200); assert.equal(badSPY.statusCode, 503);
  assert.equal(badSPY.json().error, 'SINA_SYMBOL_QUARANTINED');
});
await quarantinedApp.close();
check('pagination_last_and_empty', () => {
  assert.equal(tail.bars.length, 1); assert.equal(tail.nextOffset, null);
  const empty = service.daily('QQQ', { start: '2005-01-01', end: '2005-12-31' }) as any;
  assert.equal(empty.matched, 0); assert.deepEqual(empty.bars, []); assert.equal(empty.total, 2180);
});
function fails(name: string, fn: () => unknown, code: string): void {
  check(name, () => assert.throws(fn, e => e instanceof SinaDataError && e.code === code));
}
fails('unconfigured', () => new SinaUsMarketDataService().status(), 'SINA_NOT_CONFIGURED');
fails('wrong_manifest_hash', () => new SinaUsMarketDataService(directory, '0'.repeat(64)).status(), 'SINA_MANIFEST_HASH');
mkdirSync('/work/bad'); cpSync(directory, '/work/bad/artifact', { recursive: true });
writeFileSync('/work/bad/artifact/QQQ.daily.json', '[]\n');
fails('tampered_data', () => new SinaUsMarketDataService('/work/bad/artifact', pin).status(), 'SINA_DATA_HASH');
symlinkSync(directory, '/work/link');
fails('symlink_directory', () => new SinaUsMarketDataService('/work/link', pin).status(), 'SINA_ARTIFACT_SYMLINK');
cpSync(directory, '/work/invalid', { recursive: true });
const m = JSON.parse(readFileSync('/work/invalid/manifest.json', 'utf8'));
const rows = JSON.parse(readFileSync('/work/invalid/QQQ.daily.json', 'utf8')); rows[0].open = rows[0].high + 1;
const content = JSON.stringify(rows) + '\n';writeFileSync('/work/invalid/QQQ.daily.json', content);
m.symbols.QQQ.sha256 = sha(content);m.symbols.QQQ.bytes = Buffer.byteLength(content);
const manifest = JSON.stringify(m) + '\n';writeFileSync('/work/invalid/manifest.json', manifest);
fails('repinned_invalid_economics', () => new SinaUsMarketDataService('/work/invalid', sha(manifest)).status(), 'SINA_BAR_DOMAIN');
const unset = Fastify(); await unset.register(sinaUsMarketDataRoutes);
check('http_unconfigured_503', () => { delete process.env.FAMS_SINA_US_ARTIFACT_DIR; delete process.env.FAMS_SINA_US_MANIFEST_SHA256; });
const unavailable = await unset.inject({ url: '/status' });
check('http_503', () => assert.equal(unavailable.statusCode, 503));
await unset.close();
await app.listen({ path: '/work/sina-us.sock' });
const actual = await new Promise<{ status?: number; body: any }>((resolve, reject) => {
  const req = http.get({ socketPath: '/work/sina-us.sock', path: root + '/daily/QQQ?limit=1', timeout: 3000 }, response => {
    let text = ''; response.on('data', b => { text += b; });
    response.on('end', () => { try { resolve({ status: response.statusCode, body: JSON.parse(text) }); } catch (e) { reject(e); } });
  });
  req.on('error', reject);req.on('timeout', () => req.destroy(new Error('HTTP_TIMEOUT')));
});
check('actual_served_http_unix_socket', () => { assert.equal(actual.status, 200); assert.equal(actual.body.bars.length, 1); });
await app.close();
writeFileSync('/work/service-acceptance.json', JSON.stringify({ status: 'PASS', checks, manifestSHA256: pin,
  realArtifactRead: true, httpBoundary: 'FASTIFY_INJECT_AND_REAL_UNIX_SOCKET_HTTP', productionServiceStarted: false, QQQ1Accepted: false }, null, 2) + '\n');
console.log(JSON.stringify({ status: 'PASS', checks: checks.length, manifestSHA256: pin }));
