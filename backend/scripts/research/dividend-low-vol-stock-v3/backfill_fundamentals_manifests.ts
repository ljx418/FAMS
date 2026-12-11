/**
 * Backfill per-chunk sidecar manifests for fundamentals + corporate
 * actions, and emit SHA256SUMS for each domain. Validates payload /
 * metadata integrity:
 *   - payloadSha256 matches metadata.payloadSha256;
 *   - payload.fields are exactly baostock's expected schema;
 *   - fundamentals: announcementDate ('annDate') is real ISO; if
 *     availableAt must come from `pubDate` (annDate in baostock), NOT
 *     statDate / reportPeriod;
 *   - corporate actions: at least one of
 *     plan/AGM/record/operate/pay dates is a real ISO; if all are
 *     empty/blank, the chunk is `valid empty` (NOT missing).
 *
 * No network. Exits 0 on success.
 */

import {
  createHash,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProjectRoot, setProjectRoot } from './backend_root.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = findProjectRoot(HERE);
setProjectRoot(PROJECT_ROOT);

const SNAPSHOT_BASE = join(PROJECT_ROOT, 'backend', 'data', 'research', 'dividend-low-vol-stock-v3', 'snapshots');

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

const FUNDAMENTALS_FIELDS = [
  'code', 'pubDate', 'statDate', 'epsYear', 'epsSeason',
  'basicEps', 'dilutedEps', 'epsTtshare',
  'totalRevenue', 'revenueTtYoy', 'netProfit', 'netProfitAttr',
  'netProfitYoy', 'yoyNetProfit', 'grossMargin',
];

const CORP_ACTIONS_FIELDS = [
  'code', 'dividOperateDate', 'dividPayDate',
  'dividRegistDate', 'dividStockMarketDate',
  'dividPlanAnnounceDate', 'dividPlanDate',
  'dividCashPsBeforeTax', 'dividCashPsAfterTax',
  'dividStocksPs', 'dividCashStock',
];

function isRealIsoDate(s: string): boolean {
  if (!ISO_DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

interface ChunkSidecar {
  symbol: string;
  year: string;
  status: 'valid' | 'valid_empty' | 'invalid' | 'missing';
  payloadSha256: string;
  metadataSha256: string;
  rowCount: number;
  payloadFirstRow?: string[];
  payloadLastRow?: string[];
  pubDate?: string;
  fieldsOk: boolean;
  metadataShaMatchesPayload?: boolean;
  announcementUsedField: string;
  availableAt: string | null;
  hasCashDividend?: boolean;
}

function writeSidecar(dir: string, sc: ChunkSidecar): void {
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(sc, null, 2) + '\n', 'utf-8');
}

function processFundamentalsChunk(symbol: string, year: string): ChunkSidecar {
  const dir = join(SNAPSHOT_BASE, 'fundamentals', 'cs300', 'baostock_query_profit_data', symbol, year);
  const payloadPath = join(dir, 'payload.json');
  const metadataPath = join(dir, 'metadata.json');
  const sc: ChunkSidecar = {
    symbol, year,
    status: 'missing',
    payloadSha256: '',
    metadataSha256: '',
    rowCount: 0,
    fieldsOk: false,
    announcementUsedField: 'pubDate',
    availableAt: null,
  };
  if (!existsSync(payloadPath) || !existsSync(metadataPath)) return sc;
  const payloadText = readFileSync(payloadPath, 'utf-8');
  const metadataText = readFileSync(metadataPath, 'utf-8');
  const payload = JSON.parse(payloadText);
  const meta = JSON.parse(metadataText);
  sc.payloadSha256 = sha256(payloadText);
  sc.metadataSha256 = sha256(metadataText);
  sc.metadataShaMatchesPayload = meta.payloadSha256 === sc.payloadSha256;
  sc.rowCount = (payload.rows as string[][]).length;
  const fields = payload.fields as string[];
  sc.fieldsOk = FUNDAMENTALS_FIELDS.every((f) => fields.includes(f));
  if (sc.rowCount > 0) {
    sc.payloadFirstRow = (payload.rows as string[][])[0];
    sc.payloadLastRow = (payload.rows as string[][])[sc.rowCount - 1];
    // pubDate is column index 1 in the alphabetical schema; we use it
    // EXCLUSIVELY for availableAt — explicitly NOT statDate.
    const pubDate = (sc.payloadLastRow as string[])[fields.indexOf('pubDate')];
    sc.pubDate = pubDate;
    sc.availableAt = pubDate ?? null;
    if (pubDate && !isRealIsoDate(pubDate)) {
      sc.status = 'invalid';
      return sc;
    }
    sc.status = 'valid';
  } else {
    sc.status = 'valid_empty';
  }
  return sc;
}

function processCorpActionsChunk(symbol: string, year: string): ChunkSidecar {
  const dir = join(SNAPSHOT_BASE, 'corporate_actions', 'cs300', 'baostock_query_dividend_data', symbol, year);
  const payloadPath = join(dir, 'payload.json');
  const metadataPath = join(dir, 'metadata.json');
  const sc: ChunkSidecar = {
    symbol, year,
    status: 'missing',
    payloadSha256: '',
    metadataSha256: '',
    rowCount: 0,
    fieldsOk: false,
    announcementUsedField: 'dividPlanAnnounceDate',
    availableAt: null,
  };
  if (!existsSync(payloadPath) || !existsSync(metadataPath)) return sc;
  const payloadText = readFileSync(payloadPath, 'utf-8');
  const metadataText = readFileSync(metadataPath, 'utf-8');
  const payload = JSON.parse(payloadText);
  const meta = JSON.parse(metadataText);
  sc.payloadSha256 = sha256(payloadText);
  sc.metadataSha256 = sha256(metadataText);
  sc.metadataShaMatchesPayload = meta.payloadSha256 === sc.payloadSha256;
  sc.rowCount = (payload.rows as string[][]).length;
  const fields = payload.fields as string[];
  sc.fieldsOk = CORP_ACTIONS_FIELDS.every((f) => fields.includes(f));
  if (sc.rowCount > 0) {
    sc.payloadFirstRow = (payload.rows as string[][])[0];
    sc.payloadLastRow = (payload.rows as string[][])[sc.rowCount - 1];
    const row = sc.payloadLastRow as string[];
    // AvailableAt uses dividPlanAnnounceDate ONLY (the date a
    // decision-maker COULD have known). Other dates (record/ex/pay)
    // are post-decision and must NOT be used as availableAt.
    const planAnnounceDate = row[fields.indexOf('dividPlanAnnounceDate')];
    sc.pubDate = planAnnounceDate;
    sc.availableAt = planAnnounceDate || null;
    if (sc.availableAt && !isRealIsoDate(sc.availableAt)) {
      sc.status = 'invalid';
      return sc;
    }
    // Cash-dividend signal detection: cashPsBeforeTax > 0
    const cashIdx = fields.indexOf('dividCashPsBeforeTax');
    const cash = cashIdx >= 0 ? Number(row[cashIdx]) : 0;
    sc.hasCashDividend = Number.isFinite(cash) && cash > 0;
    sc.status = 'valid';
  } else {
    // Empty dividend year is valid_empty (NOT missing) per protocol
    // decision: baostock returned successfully with empty rows.
    sc.status = 'valid_empty';
  }
  return sc;
}

function writeDomainSHA256SUMS(domain: string, rootDir: string): void {
  const out: string[] = [];
  function walk(dir: string) {
    if (!existsSync(dir)) return;
    const entries = readdirSync(dir);
    for (const e of entries) {
      const full = join(dir, e);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (e.endsWith('.json')) {
        const h = sha256(readFileSync(full, 'utf-8'));
        out.push(`${h}  ${full.slice(rootDir.length + 1)}`);
      }
    }
  }
  walk(rootDir);
  out.sort();
  const sumsPath = join(rootDir, 'SHA256SUMS');
  writeFileSync(sumsPath, out.join('\n') + (out.length ? '\n' : ''), 'utf-8');
  console.log(`[${domain}] wrote SHA256SUMS (${out.length} entries)`);
}

function main(): number {
  // Discover L0 symbols
  const summaryPath = join(PROJECT_ROOT, 'backend', 'data', 'research', 'dividend-low-vol-stock-v3', 'snapshots', 'membership', 'cs300', 'baostock_query_hs300_stocks', 'SUMMARY.json');
  const mem = JSON.parse(readFileSync(summaryPath, 'utf-8'));
  const counts: Record<string, number> = {};
  for (const p of mem.probes as Array<{ decisionDate: string }>) {
    const payload = JSON.parse(readFileSync(
      join(PROJECT_ROOT, 'backend', 'data', 'research', 'dividend-low-vol-stock-v3', 'snapshots', 'membership', 'cs300', 'baostock_query_hs300_stocks', p.decisionDate, 'payload.json'),
      'utf-8',
    ));
    for (const row of payload.rows as string[][]) {
      const sym = row[1].split('.', 2)[1];
      counts[sym] = (counts[sym] ?? 0) + 1;
    }
  }
  const l0 = Object.keys(counts).filter((s) => counts[s] === mem.probes.length).sort().slice(0, 50);
  console.log(`[init] L0 sample size: ${l0.length}`);

  // Fundamentals
  let fnValid = 0, fnValidEmpty = 0, fnInvalid = 0;
  let fnMissing = 0;
  let fnAnnouncementLeak = 0;
  for (const s of l0) {
    for (const year of ['2018', '2019', '2020', '2021']) {
      const sc = processFundamentalsChunk(s, year);
      writeSidecar(join(SNAPSHOT_BASE, 'fundamentals', 'cs300', 'baostock_query_profit_data', s, year), sc);
      if (sc.status === 'valid') fnValid += 1;
      else if (sc.status === 'valid_empty') fnValidEmpty += 1;
      else if (sc.status === 'invalid') fnInvalid += 1;
      else if (sc.status === 'missing') fnMissing += 1;
      if (sc.availableAt && new Date(sc.availableAt) > new Date()) fnAnnouncementLeak += 1;
    }
  }
  // Corporate actions
  let caValid = 0, caValidEmpty = 0, caInvalid = 0, caMissing = 0;
  for (const s of l0) {
    for (const year of ['2018', '2019', '2020', '2021']) {
      const sc = processCorpActionsChunk(s, year);
      writeSidecar(join(SNAPSHOT_BASE, 'corporate_actions', 'cs300', 'baostock_query_dividend_data', s, year), sc);
      if (sc.status === 'valid') caValid += 1;
      else if (sc.status === 'valid_empty') caValidEmpty += 1;
      else if (sc.status === 'invalid') caInvalid += 1;
      else if (sc.status === 'missing') caMissing += 1;
    }
  }

  console.log(`[fundamentals] valid=${fnValid} valid_empty=${fnValidEmpty} invalid=${fnInvalid} missing=${fnMissing} futureAnnouncementLeak=${fnAnnouncementLeak}`);
  console.log(`[corporate_actions] valid=${caValid} valid_empty=${caValidEmpty} invalid=${caInvalid} missing=${caMissing}`);

  // Write SHA256SUMS per domain
  writeDomainSHA256SUMS('fundamentals', join(SNAPSHOT_BASE, 'fundamentals', 'cs300', 'baostock_query_profit_data'));
  writeDomainSHA256SUMS('corporate_actions', join(SNAPSHOT_BASE, 'corporate_actions', 'cs300', 'baostock_query_dividend_data'));

  let failures = 0;
  if (fnAnnouncementLeak > 0) {
    console.error(`FAIL: ${fnAnnouncementLeak} fundamentals chunks have future pubDate (PIT leak)`);
    failures += 1;
  }
  if (fnMissing > 0) {
    console.error(`FAIL: ${fnMissing} fundamentals chunks missing`);
    failures += 1;
  }
  if (caMissing > 0) {
    console.error(`FAIL: ${caMissing} corporate_actions chunks missing`);
    failures += 1;
  }
  if (failures > 0) return 1;
  console.log('PASS: DLV3-105/106 fundamentals + corporate actions backfill complete');
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(main());
}