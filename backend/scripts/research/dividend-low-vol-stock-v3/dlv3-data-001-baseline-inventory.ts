#!/usr/bin/env node
/**
 * DLV3-DATA-001 — Freeze baseline inventory and hashes.
 *
 * READ-ONLY over Bronze payloads. Produces:
 *   <runDir>/baseline-inventory.json   machine readable
 *   <runDir>/baseline-inventory.md     human readable
 *
 * Contract requirements (P1_REWORK_EXECUTION_CONTRACT §4/§6 and
 * data-recovery-handoff/02 §5 G0):
 *   - Freeze current files, counts, dates, fields, hashes and gaps.
 *   - Never modify an original payload.
 *   - Counts must be recomputable.
 *   - datasetHash must be deterministic (generatedAt is NOT part of it).
 *
 * Exit code 0 = baseline frozen. Non-zero = inventory failed.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const SNAPSHOT_BASE = join(BACKEND_ROOT, 'data', 'research', 'dividend-low-vol-stock-v3', 'snapshots');
const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';

const args = process.argv.slice(2);
function argValue(name: string, fallback: string): string {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1]! : fallback;
}

const RUN_ID = argValue('--run-id', `P1-rework-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}Z`);
const RUN_DIR = resolve(BACKEND_ROOT, 'data', 'gpt-audit', 'dividend-low-vol-stock-v3', 'runs', RUN_ID);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function sha256(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** Deterministic canonical JSON: object keys sorted recursively, arrays order-preserving. */
function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`non-finite number in canonical JSON: ${value}`);
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new Error(`unsupported canonical JSON value: ${typeof value}`);
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((n) => join(dir, n))
    .filter((p) => statSync(p).isDirectory())
    .sort();
}

interface ChunkRecord {
  domain: string;
  symbol: string | null;
  year: string | null;
  partitionKey: string;
  payloadPath: string;
  payloadSha256: string;
  payloadSizeBytes: number;
  metadataPath: string | null;
  metadataSha256: string | null;
  manifestPath: string | null;
  manifestSha256: string | null;
  rowCount: number;
  fields: string[];
  firstDate: string | null;
  lastDate: string | null;
  extra: Record<string, unknown>;
}

interface DomainSummary {
  domain: string;
  rootPath: string;
  rootExists: boolean;
  chunkCount: number;
  symbolCount: number;
  yearSet: string[];
  rowCountTotal: number;
  rowCountDistribution: Record<string, number>;
  multiRowChunks: number;
  fieldUnion: string[];
  fieldVariants: Array<{ fields: string[]; chunkCount: number }>;
  minDate: string | null;
  maxDate: string | null;
  invalidDateChunks: number;
  missingMetadataChunks: number;
  payloadSha256SetSha256: string;
}

function scanSymbolYearTree(
  domain: string,
  root: string,
  dateFieldByPayload: (payload: Record<string, unknown>, fields: string[]) => { first: string | null; last: string | null },
): { chunks: ChunkRecord[]; summary: DomainSummary } {
  const chunks: ChunkRecord[] = [];
  const fieldVariantsMap = new Map<string, { fields: string[]; chunkCount: number }>();
  const rowDist: Record<string, number> = {};
  const yearSet = new Set<string>();
  const symbols = new Set<string>();
  const fieldUnion = new Set<string>();
  let rowCountTotal = 0;
  let multiRowChunks = 0;
  let invalidDateChunks = 0;
  let missingMetadata = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;
  const payloadHashList: string[] = [];

  if (!existsSync(root)) {
    return {
      chunks,
      summary: {
        domain,
        rootPath: relative(REPO_ROOT, root),
        rootExists: false,
        chunkCount: 0,
        symbolCount: 0,
        yearSet: [],
        rowCountTotal: 0,
        rowCountDistribution: {},
        multiRowChunks: 0,
        fieldUnion: [],
        fieldVariants: [],
        minDate: null,
        maxDate: null,
        invalidDateChunks: 0,
        missingMetadataChunks: 0,
        payloadSha256SetSha256: sha256(''),
      },
    };
  }

  for (const symbolDir of listDirs(root)) {
    const symbol = basename_(symbolDir);
    symbols.add(symbol);
    for (const yearDir of listDirs(symbolDir)) {
      const year = basename_(yearDir);
      yearSet.add(year);
      const payloadPath = join(yearDir, 'payload.json');
      const metadataPath = join(yearDir, 'metadata.json');
      const manifestPath = join(yearDir, 'manifest.json');
      if (!existsSync(payloadPath)) {
        chunks.push({
          domain,
          symbol,
          year,
          partitionKey: `${domain}/${symbol}/${year}`,
          payloadPath: relative(REPO_ROOT, payloadPath),
          payloadSha256: '',
          payloadSizeBytes: 0,
          metadataPath: existsSync(metadataPath) ? relative(REPO_ROOT, metadataPath) : null,
          metadataSha256: existsSync(metadataPath) ? sha256(readFileSync(metadataPath)) : null,
          manifestPath: existsSync(manifestPath) ? relative(REPO_ROOT, manifestPath) : null,
          manifestSha256: existsSync(manifestPath) ? sha256(readFileSync(manifestPath)) : null,
          rowCount: 0,
          fields: [],
          firstDate: null,
          lastDate: null,
          extra: { payloadAbsent: true },
        });
        missingMetadata += 1;
        continue;
      }
      const payloadBuf = readFileSync(payloadPath);
      const payloadSha = sha256(payloadBuf);
      payloadHashList.push(`${payloadSha}  ${domain}/${symbol}/${year}`);
      const payload = JSON.parse(payloadBuf.toString('utf8')) as Record<string, unknown>;
      const rows = Array.isArray(payload['rows']) ? (payload['rows'] as unknown[][]) : [];
      const fields = Array.isArray(payload['fields']) ? (payload['fields'] as string[]) : [];
      const { first, last } = dateFieldByPayload(payload, fields);
      const rowCount = rows.length;
      rowCountTotal += rowCount;
      if (rowCount > 1) multiRowChunks += 1;
      const distKey = String(rowCount);
      rowDist[distKey] = (rowDist[distKey] ?? 0) + 1;
      for (const f of fields) fieldUnion.add(f);
      const variantKey = fields.join(',');
      const existingVariant = fieldVariantsMap.get(variantKey);
      if (existingVariant) existingVariant.chunkCount += 1;
      else fieldVariantsMap.set(variantKey, { fields, chunkCount: 1 });
      if (first && ISO_DATE_RE.test(first)) {
        if (minDate === null || first < minDate) minDate = first;
        if (maxDate === null || last! > maxDate) maxDate = last!;
      } else {
        invalidDateChunks += 1;
      }
      if (!existsSync(metadataPath)) missingMetadata += 1;
      chunks.push({
        domain,
        symbol,
        year,
        partitionKey: `${domain}/${symbol}/${year}`,
        payloadPath: relative(REPO_ROOT, payloadPath),
        payloadSha256: payloadSha,
        payloadSizeBytes: statSync(payloadPath).size,
        metadataPath: existsSync(metadataPath) ? relative(REPO_ROOT, metadataPath) : null,
        metadataSha256: existsSync(metadataPath) ? sha256(readFileSync(metadataPath)) : null,
        manifestPath: existsSync(manifestPath) ? relative(REPO_ROOT, manifestPath) : null,
        manifestSha256: existsSync(manifestPath) ? sha256(readFileSync(manifestPath)) : null,
        rowCount,
        fields,
        firstDate: first,
        lastDate: last,
        extra: {
          adjustflag: typeof payload['adjustflag'] === 'string' ? payload['adjustflag'] : null,
          provider: typeof payload['provider'] === 'string' ? payload['provider'] : null,
          endpoint: typeof payload['endpoint'] === 'string' ? payload['endpoint'] : null,
        },
      });
    }
  }

  payloadHashList.sort();
  const summary: DomainSummary = {
    domain,
    rootPath: relative(REPO_ROOT, root),
    rootExists: true,
    chunkCount: chunks.length,
    symbolCount: symbols.size,
    yearSet: Array.from(yearSet).sort(),
    rowCountTotal,
    rowCountDistribution: Object.fromEntries(Object.entries(rowDist).sort((a, b) => Number(a[0]) - Number(b[0]))),
    multiRowChunks,
    fieldUnion: Array.from(fieldUnion).sort(),
    fieldVariants: Array.from(fieldVariantsMap.values()).sort((a, b) => b.chunkCount - a.chunkCount),
    minDate,
    maxDate,
    invalidDateChunks,
    missingMetadataChunks: missingMetadata,
    payloadSha256SetSha256: sha256(payloadHashList.join('\n')),
  };
  return { chunks, summary };
}

function basename_(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1]!;
}

function scanMembership(): { chunks: ChunkRecord[]; summary: DomainSummary } {
  const root = join(SNAPSHOT_BASE, 'membership', 'cs300', 'baostock_query_hs300_stocks');
  const chunks: ChunkRecord[] = [];
  const rowDist: Record<string, number> = {};
  const payloadHashList: string[] = [];
  const dates: string[] = [];
  let minDate: string | null = null;
  let maxDate: string | null = null;
  let rowCountTotal = 0;
  const effectiveDates = new Set<string>();
  const fieldUnion = new Set<string>();

  if (existsSync(root)) {
    for (const entry of readdirSync(root).sort()) {
      const full = join(root, entry);
      if (!statSync(full).isDirectory()) continue;
      const decisionDate = entry;
      const payloadPath = join(full, 'payload.json');
      const metadataPath = join(full, 'metadata.json');
      if (!existsSync(payloadPath)) continue;
      const payloadBuf = readFileSync(payloadPath);
      const payloadSha = sha256(payloadBuf);
      payloadHashList.push(`${payloadSha}  membership/${decisionDate}`);
      const payload = JSON.parse(payloadBuf.toString('utf8')) as Record<string, unknown>;
      const rows = Array.isArray(payload['rows']) ? (payload['rows'] as string[][]) : [];
      const fields = Array.isArray(payload['fields']) ? (payload['fields'] as string[]) : [];
      for (const f of fields) fieldUnion.add(f);
      for (const r of rows) if (r[0]) effectiveDates.add(r[0]);
      const rowCount = rows.length;
      rowCountTotal += rowCount;
      rowDist[String(rowCount)] = (rowDist[String(rowCount)] ?? 0) + 1;
      dates.push(decisionDate);
      if (minDate === null || decisionDate < minDate) minDate = decisionDate;
      if (maxDate === null || decisionDate > maxDate) maxDate = decisionDate;
      chunks.push({
        domain: 'membership',
        symbol: null,
        year: null,
        partitionKey: `membership/${decisionDate}`,
        payloadPath: relative(REPO_ROOT, payloadPath),
        payloadSha256: payloadSha,
        payloadSizeBytes: statSync(payloadPath).size,
        metadataPath: existsSync(metadataPath) ? relative(REPO_ROOT, metadataPath) : null,
        metadataSha256: existsSync(metadataPath) ? sha256(readFileSync(metadataPath)) : null,
        manifestPath: null,
        manifestSha256: null,
        rowCount,
        fields,
        firstDate: decisionDate,
        lastDate: decisionDate,
        extra: {
          effectiveUpdateDate: typeof payload['effectiveUpdateDate'] === 'string'
            ? payload['effectiveUpdateDate']
            : Array.isArray(payload['effectiveUpdateDate'])
              ? (payload['effectiveUpdateDate'] as string[]).join(',')
              : null,
          provider: typeof payload['provider'] === 'string' ? payload['provider'] : null,
          endpoint: typeof payload['endpoint'] === 'string' ? payload['endpoint'] : null,
        },
      });
    }
  }
  payloadHashList.sort();
  const summary: DomainSummary = {
    domain: 'membership',
    rootPath: relative(REPO_ROOT, root),
    rootExists: existsSync(root),
    chunkCount: chunks.length,
    symbolCount: new Set<number>().size === 0 ? countDistinctSymbols(chunks) : 0,
    yearSet: [],
    rowCountTotal,
    rowCountDistribution: Object.fromEntries(Object.entries(rowDist).sort((a, b) => Number(a[0]) - Number(b[0]))),
    multiRowChunks: 0,
    fieldUnion: Array.from(fieldUnion).sort(),
    fieldVariants: [],
    minDate,
    maxDate,
    invalidDateChunks: 0,
    missingMetadataChunks: 0,
    payloadSha256SetSha256: sha256(payloadHashList.join('\n')),
  };
  return { chunks, summary };
}

function countDistinctSymbols(chunks: ChunkRecord[]): number {
  const s = new Set<string>();
  for (const c of chunks) if (c.symbol) s.add(c.symbol);
  return s.size;
}

function main(): number {
  console.log(`DLV3-DATA-001 baseline inventory`);
  console.log(`  runId=${RUN_ID}`);
  console.log(`  protocolHash=${PROTOCOL_HASH}`);
  console.log(`  snapshotBase=${relative(REPO_ROOT, SNAPSHOT_BASE)}`);
  console.log(`  READ-ONLY scan (no payload is modified)`);

  const domains: DomainSummary[] = [];
  const allChunks: ChunkRecord[] = [];

  const membership = scanMembership();
  domains.push(membership.summary);
  allChunks.push(...membership.chunks);
  console.log(`  membership: ${membership.summary.chunkCount} chunks, rows=${membership.summary.rowCountTotal}`);

  const priceRoot = join(SNAPSHOT_BASE, 'prices', 'cs300');
  const rawScan = scanSymbolYearTree(
    'prices_raw',
    join(priceRoot, 'baostock_query_history_k_data_plus_raw'),
    (payload, fields) => {
      const rows = (payload['rows'] as string[][]) ?? [];
      const first = rows[0]?.[0] ?? null;
      const last = rows[rows.length - 1]?.[0] ?? null;
      void fields;
      return { first, last };
    },
  );
  domains.push(rawScan.summary);
  allChunks.push(...rawScan.chunks);
  console.log(`  prices_raw: ${rawScan.summary.chunkCount} chunks, rows=${rawScan.summary.rowCountTotal}, ${rawScan.summary.minDate}..${rawScan.summary.maxDate}`);

  const qfqScan = scanSymbolYearTree(
    'prices_qfq',
    join(priceRoot, 'baostock_query_history_k_data_plus_qfq'),
    (payload, fields) => {
      const rows = (payload['rows'] as string[][]) ?? [];
      const first = rows[0]?.[0] ?? null;
      const last = rows[rows.length - 1]?.[0] ?? null;
      void fields;
      return { first, last };
    },
  );
  domains.push(qfqScan.summary);
  allChunks.push(...qfqScan.chunks);
  console.log(`  prices_qfq: ${qfqScan.summary.chunkCount} chunks, rows=${qfqScan.summary.rowCountTotal}, ${qfqScan.summary.minDate}..${qfqScan.summary.maxDate}`);

  const fundScan = scanSymbolYearTree(
    'fundamentals',
    join(SNAPSHOT_BASE, 'fundamentals', 'cs300', 'baostock_query_profit_data'),
    (payload, fields) => {
      const rows = (payload['rows'] as string[][]) ?? [];
      const pubIdx = fields.indexOf('pubDate');
      const statIdx = fields.indexOf('statDate');
      const first = pubIdx >= 0 ? (rows[0]?.[pubIdx] ?? null) : null;
      const last = pubIdx >= 0 ? (rows[rows.length - 1]?.[pubIdx] ?? null) : null;
      void statIdx;
      return { first, last };
    },
  );
  domains.push(fundScan.summary);
  allChunks.push(...fundScan.chunks);
  console.log(`  fundamentals: ${fundScan.summary.chunkCount} chunks, rows=${fundScan.summary.rowCountTotal}`);

  const corpScan = scanSymbolYearTree(
    'corporate_actions',
    join(SNAPSHOT_BASE, 'corporate_actions', 'cs300', 'baostock_query_dividend_data'),
    (payload, fields) => {
      const rows = (payload['rows'] as string[][]) ?? [];
      const planIdx = fields.indexOf('dividPlanAnnounceDate');
      const first = planIdx >= 0 ? (rows[0]?.[planIdx] || null) : null;
      const last = planIdx >= 0 ? (rows[rows.length - 1]?.[planIdx] || null) : null;
      return { first, last };
    },
  );
  domains.push(corpScan.summary);
  allChunks.push(...corpScan.chunks);
  console.log(`  corporate_actions: ${corpScan.summary.chunkCount} chunks, rows=${corpScan.summary.rowCountTotal}, distribution=${JSON.stringify(corpScan.summary.rowCountDistribution)}`);

  // ---- gap analysis computed from the inventory, not hard-coded ----
  const formalWindowFrom = '2021-10-01';
  const formalWindowTo = '2026-09-30';
  const priceDomains = domains.filter((d) => d.domain === 'prices_raw' || d.domain === 'prices_qfq');
  const formalCoverage = priceDomains.map((d) => ({
    domain: d.domain,
    minDate: d.minDate,
    maxDate: d.maxDate,
    coversFormalWindowStart: d.minDate !== null && d.minDate <= formalWindowFrom,
    coversFormalWindowEnd: d.maxDate !== null && d.maxDate >= formalWindowTo,
  }));

  const quarantineDirs = existsSync(join(priceRoot, 'quarantine'))
    ? readdirSync(join(priceRoot, 'quarantine')).sort()
    : [];

  const gaps: Array<{ id: string; domain: string; severity: 'blocking'; reason: string; evidence: string }> = [];

  for (const fc of formalCoverage) {
    if (!fc.coversFormalWindowStart || !fc.coversFormalWindowEnd) {
      gaps.push({
        id: 'GAP-FORMAL-WINDOW',
        domain: fc.domain,
        severity: 'blocking',
        reason: `captured prices cover ${fc.minDate}..${fc.maxDate}; the frozen formal backtest window is ${formalWindowFrom}..${formalWindowTo}`,
        evidence: 'baseline-inventory.json:domains[].minDate/maxDate',
      });
      break;
    }
  }

  if (quarantineDirs.length > 0) {
    gaps.push({
      id: 'GAP-QUARANTINE-TREES',
      domain: 'prices_qfq',
      severity: 'blocking',
      reason: `non-idempotent quarantine trees exist and must be frozen before any coverage claim: ${quarantineDirs.join(', ')}`,
      evidence: 'baseline-inventory.json:quarantineDirectories',
    });
  }

  const fieldVariants = fundScan.summary.fieldVariants;
  if (fieldVariants.length > 1) {
    gaps.push({
      id: 'GAP-FUNDAMENTAL-SCHEMA-DRIFT',
      domain: 'fundamentals',
      severity: 'blocking',
      reason: `${fieldVariants.length} distinct fundamentals field layouts observed; manifests must derive schema status from the payload itself`,
      evidence: 'baseline-inventory.json:domains[fundamentals].fieldVariants',
    });
  }

  // ---- deterministic datasetHash (no generatedAt) ----
  const hashable = {
    protocolHash: PROTOCOL_HASH,
    domains: domains.map((d) => ({
      domain: d.domain,
      rootPath: d.rootPath,
      chunkCount: d.chunkCount,
      symbolCount: d.symbolCount,
      yearSet: d.yearSet,
      rowCountTotal: d.rowCountTotal,
      rowCountDistribution: d.rowCountDistribution,
      multiRowChunks: d.multiRowChunks,
      fieldUnion: d.fieldUnion,
      minDate: d.minDate,
      maxDate: d.maxDate,
      payloadSha256SetSha256: d.payloadSha256SetSha256,
    })),
    chunkPayloadHashes: allChunks
      .map((c) => `${c.partitionKey} ${c.payloadSha256}`)
      .sort(),
  };
  const datasetHash = sha256(canonicalJson(hashable));

  // ---- prior ledger state (measured, not copied) ----
  const ledgerPath = join(BACKEND_ROOT, 'data', 'gpt-audit', 'dividend-low-vol-stock-v3', 'attempts.jsonl');
  const ledgerExists = existsSync(ledgerPath);
  const ledgerRaw = ledgerExists ? readFileSync(ledgerPath) : Buffer.alloc(0);
  const ledgerState = {
    path: relative(REPO_ROOT, ledgerPath),
    exists: ledgerExists,
    lineCount: ledgerRaw.toString('utf8').split('\n').filter((l) => l.trim().length > 0).length,
    sizeBytes: ledgerRaw.length,
    sha256: sha256(ledgerRaw),
  };

  const inventory = {
    schemaVersion: 'dividend-low-vol-stock-v3.baseline-inventory.v1',
    taskId: 'DLV3-DATA-001',
    runId: RUN_ID,
    protocolHash: PROTOCOL_HASH,
    generatedAt: new Date().toISOString(),
    readOnly: true,
    snapshotBase: relative(REPO_ROOT, SNAPSHOT_BASE),
    totals: {
      domains: domains.length,
      chunks: allChunks.length,
      rows: domains.reduce((a, d) => a + d.rowCountTotal, 0),
      payloadBytes: allChunks.reduce((a, c) => a + c.payloadSizeBytes, 0),
    },
    datasetHash,
    datasetHashInputs: 'canonical JSON of {protocolHash, domains[] summaries, chunk payload hashes}; generatedAt excluded',
    formalBacktestWindow: { from: formalWindowFrom, to: formalWindowTo },
    formalWindowCoverage: formalCoverage,
    domains,
    quarantineDirectories: quarantineDirs,
    gaps,
    attemptLedger: ledgerState,
    chunks: allChunks.map((c) => ({
      partitionKey: c.partitionKey,
      domain: c.domain,
      symbol: c.symbol,
      year: c.year,
      payloadPath: c.payloadPath,
      payloadSha256: c.payloadSha256,
      payloadSizeBytes: c.payloadSizeBytes,
      metadataSha256: c.metadataSha256,
      manifestSha256: c.manifestSha256,
      rowCount: c.rowCount,
      firstDate: c.firstDate,
      lastDate: c.lastDate,
      adjustflag: c.extra['adjustflag'] ?? null,
      payloadAbsent: c.extra['payloadAbsent'] === true,
    })),
  };

  mkdirSync(RUN_DIR, { recursive: true });
  const jsonPath = join(RUN_DIR, 'baseline-inventory.json');
  writeFileSync(jsonPath, `${JSON.stringify(inventory, null, 2)}\n`, 'utf8');

  // ---- human readable ----
  const md: string[] = [];
  md.push('# DLV3-DATA-001 baseline inventory');
  md.push('');
  md.push(`- Task: DLV3-DATA-001 (freeze baseline inventory and hashes)`);
  md.push(`- Run: \`${RUN_ID}\``);
  md.push(`- Protocol hash: \`${PROTOCOL_HASH}\``);
  md.push(`- Generated at: ${inventory.generatedAt}`);
  md.push(`- Dataset hash: \`${datasetHash}\``);
  md.push(`- Read-only: payloads were not modified.`);
  md.push('');
  md.push('## Domain summary');
  md.push('');
  md.push('| domain | chunks | symbols | rows | multi-row chunks | date range | payload-set sha256 |');
  md.push('|---|---:|---:|---:|---:|---|---|');
  for (const d of domains) {
    md.push(
      `| ${d.domain} | ${d.chunkCount} | ${d.symbolCount} | ${d.rowCountTotal} | ${d.multiRowChunks} | ${d.minDate ?? '-'}..${d.maxDate ?? '-'} | \`${d.payloadSha256SetSha256}\` |`,
    );
  }
  md.push('');
  md.push('## Row-count distributions');
  md.push('');
  for (const d of domains) {
    md.push(`- **${d.domain}**: ${JSON.stringify(d.rowCountDistribution)}`);
  }
  md.push('');
  md.push('## Actual payload fields (evidence, not memory)');
  md.push('');
  for (const d of domains) {
    if (d.fieldUnion.length === 0) continue;
    md.push(`- **${d.domain}**: \`${d.fieldUnion.join(',')}\``);
  }
  md.push('');
  md.push('## Formal backtest window coverage');
  md.push('');
  md.push(`Frozen formal window: ${formalWindowFrom} .. ${formalWindowTo}`);
  md.push('');
  for (const fc of formalCoverage) {
    md.push(
      `- ${fc.domain}: captured ${fc.minDate}..${fc.maxDate}; coversStart=${fc.coversFormalWindowStart}; coversEnd=${fc.coversFormalWindowEnd}`,
    );
  }
  md.push('');
  md.push('## Quarantine directories (audit-preserved, not counted)');
  md.push('');
  if (quarantineDirs.length === 0) md.push('- none');
  else for (const q of quarantineDirs) md.push(`- \`${q}\``);
  md.push('');
  md.push('## Gaps (computed, blocking)');
  md.push('');
  if (gaps.length === 0) md.push('- none detected by this inventory');
  else {
    for (const g of gaps) {
      md.push(`- **${g.id}** (${g.severity}, ${g.domain}): ${g.reason}`);
      md.push(`  - evidence: ${g.evidence}`);
    }
  }
  md.push('');
  md.push('## Attempt ledger at baseline time');
  md.push('');
  md.push(`- path: \`${ledgerState.path}\``);
  md.push(`- lines: ${ledgerState.lineCount}`);
  md.push(`- bytes: ${ledgerState.sizeBytes}`);
  md.push(`- sha256: \`${ledgerState.sha256}\``);
  md.push('');
  md.push('## Reproduction');
  md.push('');
  md.push('```bash');
  md.push('cd backend');
  md.push(`node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-stock-v3/dlv3-data-001-baseline-inventory.ts --run-id ${RUN_ID}`);
  md.push('```');
  md.push('');
  const mdPath = join(RUN_DIR, 'baseline-inventory.md');
  writeFileSync(mdPath, `${md.join('\n')}\n`, 'utf8');

  console.log('');
  console.log(`  datasetHash=${datasetHash}`);
  console.log(`  gaps=${gaps.length} (${gaps.map((g) => g.id).join(', ') || 'none'})`);
  console.log(`  attemptLedger lines=${ledgerState.lineCount} bytes=${ledgerState.sizeBytes} sha256=${ledgerState.sha256}`);
  console.log(`  wrote ${relative(REPO_ROOT, jsonPath)}`);
  console.log(`  wrote ${relative(REPO_ROOT, mdPath)}`);
  console.log('');
  console.log(`PASS: DLV3-DATA-001 baseline frozen`);
  return 0;
}

process.exit(main());
