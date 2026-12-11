/** Offline Sina provider adapter. Never evaluates the captured remote wrapper. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const DECODER_SHA256 = '630755807b094844d9e91d64ce8863271deaa663b96c70edd99cd007f8e51c2f';
export const sha = b => createHash('sha256').update(b).digest('hex');
export const canonical = x => JSON.stringify(x) + '\n';
const here = path.dirname(fileURLToPath(import.meta.url));
export function decode(raw, expectedHash, timeout = 3000) {
  if (raw.length > 4 * 1024 * 1024 || sha(raw) !== expectedHash) throw Error('RAW_IDENTITY');
  if (raw.some(b => b > 127)) throw Error('ENCODED_ASCII');
  const match = /^\s*var\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=\s*"([A-Za-z0-9+/]+={0,2})"\s*;?\s*(?:\/\*(?:(?!\*\/)[\s\S])*\*\/)?\s*$/.exec(raw.toString('ascii'));
  if (!match) throw Error('ENCODED_WRAPPER');
  const source = readFileSync(path.join(here, 'sina_decoder.vendor.js'));
  if (sha(source) !== DECODER_SHA256) throw Error('DECODER_IDENTITY');
  const context = vm.createContext(Object.assign(Object.create(null), { encoded: match[1] }), {
    codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate',
  });
  const serialized = new vm.Script(source.toString('utf8') + '\nJSON.stringify(d(encoded))', { filename: 'pinned-akshare-decoder.js' })
    .runInContext(context, { timeout });
  if (typeof serialized !== 'string' || serialized.length > 8 * 1024 * 1024) throw Error('DECODE_OUTPUT_LIMIT');
  return validate(JSON.parse(serialized));
}
export function validate(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 20000) throw Error('BAR_COUNT');
  let previous = '';
  return rows.map(row => {
    const allowed = ['date', 'open', 'high', 'low', 'close', 'volume', 'amount', 'prevclose'];
    if (!row || typeof row !== 'object' || Object.keys(row).some(k => !allowed.includes(k))) throw Error('BAR_SCHEMA');
    const iso = row.date;
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(iso) ||
        !Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString() !== iso) throw Error('BAR_DATE');
    const date = iso.slice(0, 10);
    if (date <= previous) throw Error('BAR_ORDER');
    previous = date;
    const out = { date };
    for (const key of ['open', 'high', 'low', 'close', 'volume']) {
      const n = row[key];
      if (typeof n !== 'number' || !Number.isFinite(n) || (key === 'volume' ? n < 0 : n <= 0)) throw Error('BAR_NUMBER');
      out[key] = n;
    }
    if (!(out.low <= Math.min(out.open, out.close) && Math.max(out.open, out.close) <= out.high)) throw Error('BAR_ENVELOPE');
    for (const key of ['amount', 'prevclose']) {
      if (key in row && (typeof row[key] !== 'number' || !Number.isFinite(row[key]) || row[key] < 0)) throw Error('BAR_EXTRA_NUMBER');
    }
    return out;
  });
}
export function publish(inputDir, outputDir, mode = 'legacy') {
  if (!['legacy', 'static-diagnostic'].includes(mode)) throw Error('ONLY_AUDITED_INPUT_VARIANTS');
  const inputs = mode === 'legacy' ? [
    ['QQQ', '0.raw', '5b493ac2af6d5656fbc2e02f752ed0e6368914510d77e34fba3605bd495f92b7', 'H001'],
    ['SPY', '1.raw', 'd6e39fb3ae00f5ed651e36bc3d5de0c77eb188d957634d2233aebf6ea44a33a5', 'H002'],
  ] : [
    ['QQQ', '0.raw', 'bad0e87255a4088c0bfb20b6687d096081853280f0711edbf562ada07ea794f5', 'P002'],
    ['SPY', '1.raw', 'd6cf9700d92e783212a900749aaddeb8214dc3ca4d6b7a0467713a60d5c1e529', 'P002'],
  ];
  mkdirSync(outputDir, { recursive: false });
  mkdirSync(path.join(outputDir, 'sealed'), { recursive: false });
  mkdirSync(path.join(outputDir, 'development'), { recursive: false });
  const manifest = { schemaVersion: 'fams.sina-us.daily.v1', provider: 'SINA_US_AKSHARE',
    adjustment: 'UNKNOWN_PROVIDER_NATIVE', qualification: 'CANDIDATE_PROVIDER_NATIVE', nominalExecutionQualified: false,
    researchWindow: { start: '1999-01-01', end: '2015-12-31' }, symbols: {} };
  const diagnostics = {};
  for (const [symbol, filename, rawSHA256, batch] of inputs) {
    const provenance = { rawSHA256, decoderSHA256: DECODER_SHA256,
      sourceURL: mode === 'legacy' ? 'https://finance.sina.com.cn/us_stock/company/hisdata/klc_kl_' + symbol + '.js' : 'https://finance.sina.com.cn/staticdata/us/' + symbol,
      capturedJobId: mode === 'legacy' ? 'qqq-sina-live-c0-' + batch + '-20261113a' : 'qqq-public-probe-c0-P002-20261113a', adapter: 'sina_normalize.v1' };
    let rows;
    try { rows = decode(readFileSync(path.join(inputDir, filename)), rawSHA256); }
    catch (error) {
      // Input/decoder identity violations abort publication. Bad provider bars are quarantined per symbol.
      if (!/^BAR_/.test(error.message)) throw error;
      manifest.symbols[symbol] = { state: 'QUARANTINED', reason: error.message, provenance };
      diagnostics[symbol] = { state: 'QUARANTINED', reason: error.message, nominalExecutionQualified: false };
      continue;
    }
    const development = rows.filter(r => r.date >= '1999-01-01' && r.date <= '2015-12-31');
    const partitions = {
      validation: rows.filter(r => r.date >= '2016-01-01' && r.date <= '2025-12-31'),
      recent: rows.filter(r => r.date >= '2026-01-01' && r.date <= '2026-11-11'),
      outside: rows.filter(r => r.date < '1999-01-01' || r.date > '2026-11-11'),
    };
    for (const [name, part] of Object.entries(partitions)) writeFileSync(path.join(outputDir, 'sealed', symbol + '.' + name + '.json'), canonical(part), { flag: 'wx' });
    const content = canonical(development), file = symbol + '.daily.json';
    writeFileSync(path.join(outputDir, 'development', file), content, { flag: 'wx' });
    const longGaps = [];
    for (let i = 1; i < development.length; i++) {
      const days = (Date.parse(development[i].date) - Date.parse(development[i-1].date)) / 86400000;
      if (days > 7) longGaps.push({ from: development[i-1].date, to: development[i].date, calendarDays: days });
    }
    const quality = { warnings: ['HISTORY_STARTS_AFTER_REQUIRED_1999', 'NOMINAL_PRICE_NOT_INDEPENDENTLY_VERIFIED', 'INDEPENDENT_CALENDAR_NOT_VERIFIED', ...(longGaps.length ? ['PROVIDER_HISTORY_HAS_LONG_GAPS'] : [])], longGaps };
    manifest.symbols[symbol] = { state: 'AVAILABLE_CANDIDATE', file, sha256: sha(content), bytes: Buffer.byteLength(content), rowCount: development.length, quality,
      coverage: { start: development[0]?.date, end: development.at(-1)?.date }, provenance };
    const weekendDates = development.filter(r => [0, 6].includes(new Date(r.date + 'T00:00:00Z').getUTCDay())).map(r => r.date);
    diagnostics[symbol] = { decodedCount: rows.length, providerCoverage: { start: rows[0].date, end: rows.at(-1).date },
      developmentCount: development.length, sealedCounts: Object.fromEntries(Object.entries(partitions).map(([k, v]) => [k, v.length])),
      weekendDates, longGaps, independentCalendarQualified: false, nominalExecutionQualified: false,
      splitWindow: symbol === 'QQQ' ? development.filter(r => r.date >= '2000-03-16' && r.date <= '2000-03-21') : [],
      interpretation: 'SPLIT_WINDOW_DIAGNOSTIC_ONLY_NO_INDEPENDENT_PRICE_ANCHOR' };
  }
  const content = canonical(manifest);
  writeFileSync(path.join(outputDir, 'development', 'manifest.json'), content, { flag: 'wx' });
  writeFileSync(path.join(outputDir, 'qualification.json'), canonical({ manifestSHA256: sha(content), diagnostics, QQQ1Accepted: false }), { flag: 'wx' });
  return { manifestSHA256: sha(content), diagnostics, QQQ1Accepted: false };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.FAMS_RESEARCH_SANDBOX !== 'offline-v1') throw Error('OFFLINE_SANDBOX_REQUIRED');
  const result = publish(process.argv[2], process.argv[3]);
  console.log(JSON.stringify(result));
}
