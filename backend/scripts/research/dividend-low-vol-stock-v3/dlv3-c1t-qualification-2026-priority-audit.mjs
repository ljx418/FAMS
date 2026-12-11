// C1-T evidence-only extraction. Runs no selector, strategy adapter, database or network code.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants, createReadStream, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';

const base = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3';
const folder = base + '/productization-2026-10-26/';
const manifest = folder + '159_C1T_2026_PRIORITY_EVIDENCE_ADMISSION_DRAFT.json';
const receipt = folder + '160B_C1T_2026_PRIORITY_EVIDENCE_ACTIVATION.json';
const evidence = folder + '157_C1T_2026_FIRST_SLICE_BLOCKED_EVIDENCE.json';
const contract = folder + '135_C1T_2026_QUALIFICATION_CONTRACT_V1.md';
const checkpoint = base + '/CURRENT_STAGE_CHECKPOINT.md';
const script = 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-qualification-2026-priority-audit.mjs';
const sandbox = 'scripts/research-sandbox.sh';
const planSha = '1020b9d22940d49bb1b5afe6bedc3a7766856c12fb302fa743d1dbba450bde13';
const D = '2025-12-31';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const compact = (v) => JSON.stringify(v);
function requireThat(ok, code) { if (!ok) throw new Error(code); }
const h64 = /^[a-f0-9]{64}$/u;
const day = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(v);
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const digFile = (p) => sha(readFileSync(p));
const group = (xs) => {
  const m = new Map();
  for (const x of xs) { if (!m.has(x.symbol)) m.set(x.symbol, []); m.get(x.symbol).push(x); }
  return m;
};
const latest = (xs) => xs.slice().sort((a, b) => a.availableAt.localeCompare(b.availableAt)).at(-1);
const sign = (x) => x === 0 ? 'ZERO' : x < 0 ? 'NEGATIVE' : 'POSITIVE';

function controls(root, activation) {
  const rd = (p) => readFileSync(resolve(root, p));
  const r = rd(receipt);
  requireThat(sha(r) === activation && h64.test(activation), 'ACTIVATION_HASH');
  const a = JSON.parse(r);
  const mb = rd(manifest), eb = rd(evidence);
  requireThat(sha(mb) === planSha && a.manifestSha256 === planSha, 'MANIFEST_HASH');
  const m = JSON.parse(mb), e = JSON.parse(eb);
  requireThat(a.owner === 'Codex' && a.permissions === 'PRIORITY_EVIDENCE_ONLY' &&
    m.decisionAt === D && a.decisionAt === D && m.files.length === 28 &&
    sha(eb) === m.inputEvidence157Sha256 && sha(rd(contract)) === m.contract135Sha256 &&
    digFile(fileURLToPath(import.meta.url)) === a.scriptSha256 &&
    digFile(process.execPath) === a.nodeSha256 && sha(rd(sandbox)) === a.sandboxSha256, 'FROZEN_IDENTITY');
  const cp = rd(checkpoint).toString();
  for (const line of [
    '  priorityEvidenceActivationSha256: ' + activation,
    '  priorityEvidenceJobId: ' + a.jobId, '  priorityEvidenceState: A1_SCOPED_AUTHORIZED',
    '  firstDecisionRealValueOpenAllowed: false', '  firstOpeningRealValueOpenAllowed: false',
    '  actualValueOpenAllowed: false', '  executionEntryAllowed: false',
  ]) requireThat(cp.split(/\r?\n/u).filter(v => v === line).length === 1, 'CHECKPOINT_SCOPE');
  requireThat(e.issues.length === 411, 'DIAGNOSTIC_DENOMINATOR');
  const targets = e.issues.filter(x => x.reason === 'LEADER_PEER_SET_TOO_SMALL' || x.reason === 'NON_POSITIVE_NET_PROFIT');
  const targetKeys = targets.map(x => x.field + ':' + x.symbol).sort();
  const fileKeys = m.files.filter(x => x.purpose !== 'join').map(x => x.purpose + ':' + x.symbol).sort();
  requireThat(targetKeys.length === 22 && new Set(targetKeys).size === 22 &&
    compact(targetKeys) === compact(fileKeys) && targets.every(x => x.date === D) &&
    targets.filter(x => x.field === 'E08').length === 18 &&
    m.files.every(x => h64.test(x.sha256) && Number.isSafeInteger(x.bytes) && x.bytes > 0 &&
     /^[a-zA-Z0-9._/-]+\.json$/u.test(x.path) && !x.path.startsWith('/') &&
      !x.path.split('/').some(y => y === '..' || y === '.') &&
      (x.purpose === 'join' || x.path === 'authority/cninfo/' +
        (x.purpose === 'E08' ? 'industry-history/' : 'dividend-lineage/') + x.symbol + '/payload.json')) &&
    new Set(m.files.map(x => x.path)).size === m.files.length, 'TARGET_FILE_SET');
  return { a, m, targets };
}

function industryProfile(members, intervals) {
  const groups = group(intervals.filter(x => x.effectiveFrom <= D && x.availableAt <= D &&
    (x.effectiveTo === null || D < x.effectiveTo)));
  const confirmed = new Map(), projected = new Map();
  for (const s of members) {
    const rows = groups.get(s) ?? [];
    projected.set(s, [...new Set(rows.map(x => x.industryCode))]);
    // A same-day date is not by itself proof that release preceded the decision clock.
    if (rows.length === 1 && rows[0].availableAt < D && /^S\d{2}$/u.test(rows[0].industryCode)) {
      confirmed.set(s, rows[0].industryCode);
    }
  }
  return { confirmed, projected, unknown: members.length - confirmed.size };
}
function factMissing(p, bars, period) {
  const a = latest(p.filter(x => x.reportPeriod === period));
  const reasons = [];
  if (!a || !fin(a.operatingRevenueCny) || !fin(a.netProfit) || !fin(a.roeAvg)) reasons.push('SAME_PERIOD_ANNUAL_FIELDS');
  if (!p.some(x => fin(x.totalShare))) reasons.push('VISIBLE_SHARES');
  if (!bars?.decisionCloseAvailable) reasons.push('DECISION_CLOSE');
  if ((bars?.amountObservations ?? 0) < 60) reasons.push('60_AMOUNT_OBSERVATIONS');
  return reasons;
}
function e08(s, members, i, pBySymbol, bars, authority) {
  const code = i.confirmed.get(s) ?? null;
  const projectedCode = i.projected.get(s)?.length === 1 ? i.projected.get(s)[0] : null;
  const prior = pBySymbol.get(s) ?? [];
  const period = prior.filter(x => /Q4$/u.test(x.reportPeriod) &&
    (Date.parse(D) - Date.parse(x.availableAt)) / 86400000 <= 548)
    .map(x => x.reportPeriod).sort().at(-1) ?? null;
  const known = code === null ? [] : members.filter(x => i.confirmed.get(x) === code);
  const model = projectedCode === null ? [] : members.filter(x => i.projected.get(x)?.includes(projectedCode));
  const visible = (x) => (pBySymbol.get(x) ?? []).filter(v => v.availableAt < D);
  const periodDefects = {};
  const qualified = known.filter(x => {
    const miss = factMissing(visible(x), bars.get(x), period);
    for (const why of miss) periodDefects[why] = (periodDefects[why] ?? 0) + 1;
    return !miss.length && period !== null &&
      (pBySymbol.get(x) ?? []).every(v => v.availableAt < D ||
        (v.reportPeriod !== period && !fin(v.totalShare)));
  });
  const norm = model.filter(x => period !== null && !factMissing(pBySymbol.get(x) ?? [], bars.get(x), period).length);
  const rows = authority?.state === 'valid' && Array.isArray(authority.records) ? authority.records : [];
  const raw = rows.filter(x => day(x.changeDate) && x.changeDate < D &&
    /^申银万国行业分类标准/u.test(x.classificationStandard ?? '') && /^S\d{2}/u.test(x.industryCode ?? ''));
  const newest = raw.map(x => x.changeDate).sort().at(-1) ?? null;
  const rawCodes = [...new Set(raw.filter(x => x.changeDate === newest).map(x => x.industryCode.slice(0, 3)))].sort();
  return { symbol: s, industryCode: code, annualPeriod: period,
    knownPeers: known.length, unknownIndustryMembers: i.unknown,
    conservativeUpperBound: code === null ? members.length : known.length + i.unknown,
    qualifiedPeers: qualified.length, normalizedPeerPredicateCount: norm.length,
    componentExclusionsNotDisjoint: periodDefects,
    sameDayRevisionExcludedPeers: known.filter(x => (pBySymbol.get(x) ?? []).some(v =>
      v.availableAt === D && (v.reportPeriod === period || fin(v.totalShare)))).length,
    authorityCheck: { newestPreDecisionChangeDate: newest, uniqueLevel1MatchesNormalized:
      rawCodes.length === 1 && rawCodes[0] === code },
  };
}
const periodLabel = (label) => {
  const r = /^(\d{4})(年报|中报|半年报|一季报|三季报)$/u.exec(label ?? '');
  return r ? r[1] + 'Q' + ({ 年报: 4, 中报: 2, 半年报: 2, 一季报: 1, 三季报: 3 })[r[2]] : null;
};
const actionKey = (row) => compact([row.symbol, row.announceDate, row.recordDate, row.exDate, row.payDate,
  row.dividendPerShare, row.reportPeriod, row.reportPeriodAvailableAt]);
function e11(s, p, actions, lineageKeys, authority) {
  const usable = actions.filter(x => day(x.availableAt) && x.availableAt <= D &&
    day(x.reportPeriodAvailableAt) && x.reportPeriodAvailableAt <= D && /^\d{4}Q[1-4]$/u.test(x.reportPeriod));
  const period = usable.map(x => x.reportPeriod).sort().at(-1) ?? null;
  const samePeriod = usable.filter(x => x.reportPeriod === period);
  const candidates = p.filter(x => x.reportPeriod === period && fin(x.netProfit) && fin(x.totalShare) &&
    x.verifiedUnits?.includes('netProfit') && x.verifiedUnits?.includes('totalShare'));
  const profit = latest(candidates);
  const rows = authority?.state === 'valid' && Array.isArray(authority.records) ? authority.records : [];
  const refs = samePeriod.map(x => {
    const possible = rows.filter(r => periodLabel(r.reportLabel) && fin(r.cashPer10Shares) &&
      Math.abs(r.cashPer10Shares / 10 - x.dividendPerShare) <= 1e-8 &&
      ['recordDate', 'exDate', 'payDate'].some(k => day(r[k]) && r[k] === x[k]));
    const identities = new Set(possible.map(r => periodLabel(r.reportLabel) + '|' + r.implementationAnnouncementDate));
    return { announceDate: x.announceDate, reportPeriodAvailableAt: x.reportPeriodAvailableAt,
      normalizedLineageHits: lineageKeys.get(actionKey(x)) ?? 0,
      uniqueAuthorityMatch: identities.size === 1 && identities.has(period + '|' + x.reportPeriodAvailableAt),
      intradayTimeProven: x.availableAt < D && x.reportPeriodAvailableAt < D };
  });
  return { symbol: s, reportPeriod: period, actionEvidence: refs,
    selectedNormalizedRevision: profit ? {
      statDate: profit.statDate, pubDate: profit.pubDate, availableAt: profit.availableAt,
      priorComparableRevisionCount: candidates.filter(x => x.availableAt < profit.availableAt).length,
      sameAvailabilityVersionCount: candidates.filter(x => x.availableAt === profit.availableAt).length,
      strictlyPriorDate: profit.availableAt < D && profit.pubDate < D,
      policyUnits: { netProfit: 'CNY', totalShare: 'SHARES' },
      normalizedPresenceFlags: ['netProfit', 'totalShare'],
      netProfitSign: sign(profit.netProfit), issuerProfitOriginalVerified: false,
    } : null };
}

function verifyFrame(bytes, pin) {
  requireThat(bytes.length === pin.bytes && sha(bytes) === pin.sha256, 'SOURCE_HASH_MISMATCH');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function inside(activation) {
  requireThat(process.env.FAMS_RESEARCH_SANDBOX === 'offline-v1' &&
    process.cwd() === '/repo/backend' && !process.env.NODE_PATH &&
    process.env.DATABASE_URL === 'file:/work/research.db', 'ISOLATION');
  const { a, m, targets } = controls('/repo', activation);
  writeFileSync('/work/activation-consumed', activation + '\n', { flag: 'wx', mode: 0o600 });
  console.log('READY ' + activation);
  const docs = new Map(), authorities = new Map(), hashes = [];
  let index = 0, at = 0, buf = Buffer.alloc(m.files[0].bytes);
  for await (const input of process.stdin) {
    for (let pos = 0; pos < input.length;) {
      requireThat(index < m.files.length, 'TRAILING_BYTES');
      const n = Math.min(input.length - pos, buf.length - at);
      input.copy(buf, at, pos, pos + n); pos += n; at += n;
      if (at !== buf.length) continue;
      const f = m.files[index];
      const data = verifyFrame(buf, f);
      if (f.path === 'price-facts-l2.json') {
        const allowed = new Set(docs.get('members'));
        requireThat(allowed.size === 300 && Array.isArray(data), 'PRICE_DENOMINATOR');
        const bars = new Map();
        for (const x of data) if (allowed.has(x.symbol)) {
          requireThat(!bars.has(x.symbol) && Array.isArray(x.rows), 'PRICE_IDENTITY');
          const scope = x.rows.filter(row => row.date <= D);
          requireThat(new Set(scope.map(row => row.date)).size === scope.length, 'PRICE_DATE_DUPLICATE');
          bars.set(x.symbol, { decisionCloseAvailable: scope.some(row => row.date === D && fin(row.close)),
            amountObservations: Math.min(60, scope.filter(row => fin(row.amount)).length) });
        }
        docs.set('bars', bars);
      } else if (f.path === 'membership-intervals-l2.json') {
        const rs = data.intervals.filter(x => x.effectiveFrom <= D && (x.effectiveTo === null || D <= x.effectiveTo));
        requireThat(rs.length === 1 && rs[0].memberCount === 300, 'MEMBER_WINDOW');
        const ms = rs[0].members.slice().sort();
        requireThat(ms.length === 300 && new Set(ms).size === 300 && ms.every(x => /^\d{6}$/u.test(x)) &&
          sha(compact(ms)) === m.memberSetSha256, 'MEMBER_SHA');
        docs.set('members', ms);
      } else if (f.path === 'profit-fundamentals-l2.json') {
        const allowed = new Set(docs.get('members'));
        const selected = data.filter(x => allowed.has(x.symbol) && day(x.availableAt) && x.availableAt <= D);
        const ids = selected.map(x => [x.symbol, x.reportPeriod, x.availableAt].join('|'));
        requireThat(new Set(ids).size === ids.length &&
          selected.every(x => day(x.pubDate) && x.pubDate <= x.availableAt), 'PROFIT_REVISION_IDENTITY');
        docs.set('profit', group(selected));
      } else if (f.path === 'l2v2/corporate-actions-v2.json' || f.path === 'l2v2/e11-lineage.json') {
        const target = new Set(targets.filter(t => t.field === 'E11').map(t => t.symbol));
        const rows = data.actions ?? data.rows;
        requireThat(Array.isArray(rows) && data.runId === m.gate3Root.split('/').at(-1), 'ACTION_IDENTITY');
        docs.set(f.path, rows.filter(x => target.has(x.symbol) && x.announceDate <= D && x.availableAt <= D));
      } else if (f.purpose !== 'join') {
        authorities.set(f.symbol, { ...data, records: Array.isArray(data.records) ?
          data.records.filter(x => f.purpose === 'E08' ?
            day(x.changeDate) && x.changeDate <= D :
            day(x.implementationAnnouncementDate) && x.implementationAnnouncementDate <= D) : [] });
      } else {
        requireThat(f.path === 'l2v2/industry-intervals-v2.json' && Array.isArray(data.intervals),
          'INDUSTRY_SCHEMA');
        docs.set('industry', industryProfile(docs.get('members'), data.intervals));
      }
      hashes.push(f.sha256); ++index; at = 0;
      buf = Buffer.alloc(m.files[index]?.bytes ?? 0);
    }
  }
  requireThat(index === m.files.length && at === 0 && authorities.size === 22, 'INCOMPLETE_FRAMES');
  const acts = group(docs.get('l2v2/corporate-actions-v2.json'));
  const keys = new Map();
  for (const x of docs.get('l2v2/e11-lineage.json')) keys.set(actionKey(x), (keys.get(actionKey(x)) ?? 0) + 1);
  const I = docs.get('industry'), profit = docs.get('profit');
  const results = targets.map(t => t.field === 'E08' ?
    { field: t.field, ...e08(t.symbol, docs.get('members'), I, profit, docs.get('bars'), authorities.get(t.symbol)) } :
    { field: t.field, ...e11(t.symbol, profit.get(t.symbol) ?? [], acts.get(t.symbol) ?? [], keys, authorities.get(t.symbol)) });
  const out = { activationSha256: activation, jobId: a.jobId, decisionAt: D, memberCount: m.expectedMemberCount,
    memberSetSha256: m.memberSetSha256, manifestSha256: planSha, verifiedOriginalCount: index,
    orderedSourceHashesSha256: sha(compact(hashes)), knownIndustryMembers: I.confirmed.size,
    unprovenIndustryMembers: I.unknown, results,
    forbidden: { networkRequests: 0, decisionRuns: 0, openingRuns: 0, annualSlotsConsumed: 0, production: false },
  };
  writeFileSync('/work/priority-evidence.json', JSON.stringify(out, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('COMPLETE ' + index + ' ' + results.length);
}

async function host(activation) {
  const root = realpathSync('.');
  const { a, m } = controls(root, activation);
  const g = resolve(root, m.gate3Root);
  requireThat(realpathSync(g) === g && digFile(g + '/SHA256SUMS') === m.gate3IndexSha256, 'GATE3_INDEX');
  const lines = new Map(readFileSync(g + '/SHA256SUMS', 'utf8').trimEnd().split('\n')
    .map(l => [l.slice(66), l.slice(0, 64)]));
  const paths = m.files.map(f => {
    const p = resolve(g, f.path), meta = lstatSync(p);
    requireThat(p.startsWith(g + '/') && p === realpathSync(p) && meta.isFile() &&
      meta.size === f.bytes && lines.get(f.path) === f.sha256, 'ORIGINAL_PATH_PIN');
    return p;
  });
  const env = { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', HOME: process.env.HOME, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
    LANG: 'C.UTF-8', FAMS_RESEARCH_TIMEOUT_SECONDS: '180' };
  const child = spawn('/bin/bash', [resolve(root, sandbox), a.jobId, '--', '/usr/bin/node',
    '/repo/' + script, 'inside', activation], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  const exit = once(child, 'close');
  child.stdin.on('error', () => {});
  let stdout = '';
  const ready = new Promise((resolveReady, reject) => {
    child.stdout.setEncoding('utf8').on('data', chunk => {
      stdout += chunk;
      if (stdout.length > 1024 || (!('READY ' + activation + '\n').startsWith(stdout) &&
          !stdout.startsWith('READY ' + activation + '\n'))) reject(new Error('UNEXPECTED_HANDSHAKE'));
      if (stdout.startsWith('READY ' + activation + '\n')) resolveReady();
    });
    child.on('close', () => reject(new Error('SANDBOX_NOT_READY')));
    child.on('error', reject);
  });
  try {
    await ready;
    controls(root, activation);
    const consumed = env.HOME + '/.local/share/fams-research/jobs/' + a.jobId + '/activation-consumed';
    requireThat(lstatSync(consumed).isFile() && readFileSync(consumed, 'utf8') === activation + '\n', 'LEASE_UNCONSUMED');
    for (const path of paths) {
      for await (const chunk of createReadStream(path, { flags: constants.O_RDONLY | constants.O_NOFOLLOW })) {
        if (!child.stdin.write(chunk)) await Promise.race([
          once(child.stdin, 'drain'), exit.then(() => { throw new Error('READER_EXITED'); }),
        ]);
      }
    }
    child.stdin.end();
    const [rc] = await exit;
    requireThat(rc === 0 && stdout === 'READY ' + activation + '\nCOMPLETE 28 22\n', 'AUDIT_EXIT');
    process.stdout.write(stdout);
  } catch (e) { child.stdin.destroy(); await exit; throw e; }
}

function fixture() {
  const p = { reportPeriod: '2024Q4', statDate: '2024-12-31', pubDate: '2025-03-01',
    availableAt: '2025-03-01', netProfit: -1, operatingRevenueCny: 1, totalShare: 1, roeAvg: 1,
    verifiedUnits: ['netProfit', 'totalShare'] };
  const iv = (symbol, industryCode, availableAt = '2025-02-02') => ({ symbol, industryCode,
    effectiveFrom: '2025-01-01', effectiveTo: null, availableAt });
  const mem = ['one', 'two', 'three', 'four', 'five'];
  const bars = new Map(mem.map(s => [s, { amountObservations: 60, decisionCloseAvailable: true }]));
  const ps = new Map(mem.map(s => [s, [p]]));
  const i = industryProfile(mem, [iv('one', 'S01'), iv('two','S01'), iv('three','S02'),
    iv('four','S02', D), iv('five','S01','2026-01-01')]);
  const h = e08('one', mem, i, ps, bars, null);
  requireThat(h.knownPeers === 2 && h.conservativeUpperBound === 4 && h.qualifiedPeers === 2, 'E08_UPPER_FIXTURE');
  bars.set('two', { amountObservations: 59, decisionCloseAvailable: true });
  requireThat(e08('one', mem, i, ps, bars, null).qualifiedPeers === 1, 'E08_MISSING_FACT_FIXTURE');
  const action = { symbol: 'one', announceDate: '2025-06-10', availableAt: '2025-06-10',
    reportPeriod: '2024Q4', reportPeriodAvailableAt: '2025-06-12', exDate: '2025-07-01', dividendPerShare: 0.2 };
  const row = e11('one', [p], [action, { ...action, reportPeriodAvailableAt: '2026-01-01', reportPeriod: '2025Q4' }],
    new Map([[actionKey(action), 1]]), { state:'valid', records: [{ reportLabel:'2024年报',
      implementationAnnouncementDate:'2025-06-12', exDate:'2025-07-01', cashPer10Shares:2 }] });
  requireThat(row.reportPeriod === '2024Q4' && row.selectedNormalizedRevision.netProfitSign === 'NEGATIVE' &&
    !row.selectedNormalizedRevision.issuerProfitOriginalVerified && row.actionEvidence[0].uniqueAuthorityMatch,
  'E11_PIT_FIXTURE');
  let bad = false;
  try { verifyFrame(Buffer.from('2'), { bytes: 1, sha256: sha('1') }); }
  catch (e) { bad = e.message === 'SOURCE_HASH_MISMATCH'; }
  requireThat(bad && verifyFrame(Buffer.from('1'), { bytes: 1, sha256: sha('1') }) === 1, 'HASH_FIXTURE');
  console.log('PASS: peer bounds/completeness, PIT dividend/profit lineage/sign, tampered frame');
}

try {
  const [mode, activation] = process.argv.slice(2);
  if (mode === 'fixture') fixture();
  else if (mode === 'inside') await inside(activation);
  else if (mode === 'host') await host(activation);
  else throw new Error('MODE');
} catch (error) {
  // Do not print JSON parse messages or raw input.
  console.error('A1_FAILURE ' + (/^[A-Z_]+$/u.test(error?.message ?? '') ? error.message : 'BOUNDARY_OR_SCHEMA'));
  process.exitCode = 2;
}
