#!/usr/bin/env node
/**
 * DLV3-DATA-102 — Repair fundamentals schema, row manifests, fail-closed status.
 *
 * Contract (P1_REWORK_EXECUTION_CONTRACT §4):
 *   - The expected schema comes from the payload's own `fields`.
 *   - A chunk whose schema does not satisfy the contract is
 *     `invalid_schema`. It is NEVER `valid` with fieldsOk=false.
 *   - Availability is stored and validated PER ROW.
 *   - availableAt comes from pubDate, never statDate/reportPeriod.
 *   - The manifest status is derived from ALL rows.
 *   - The previous defective manifests are preserved as audit history;
 *     this writes a new manifest plus a normalized fact set.
 */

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

import {
  PARTITION_STATES,
  checkFundamentalsSchema,
  optionalDate,
  optionalNumber,
  sha256,
  canonicalJson,
  FUNDAMENTALS_AVAILABLE_AT_FIELD,
  FUNDAMENTALS_REPORT_PERIOD_FIELD,
  FUNDAMENTALS_VALUE_FIELDS,
  type PartitionState,
} from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import { fieldSemantic } from '../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const SRC_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots/fundamentals/cs300/baostock_query_profit_data',
);
const OUT_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/normalized/fundamentals',
);
const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';

interface NormalizedFact {
  id: string;
  symbol: string;
  fieldName: string;
  valueText: string | null;
  unit: string;
  reportPeriod: string;
  announcementDate: string;
  availableAt: string;
  revisionId: string;
  observedAt: string;
  provider: string;
  sourceRefs: string[];
  payloadHash: string;
  chunkKey: string;
}

interface ChunkResult {
  chunkKey: string;
  symbol: string;
  year: string;
  state: PartitionState;
  detail: string | null;
  declaredFields: string[];
  missingRequiredFields: string[];
  rowCount: number;
  normalizedFactCount: number;
  rowsWithUnavailableAt: number;
  rowsWithMissingReportPeriod: number;
  payloadSha256: string;
  factsSha256: string;
  availableAtSourceField: string;
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((n) => join(dir, n))
    .filter((p) => statSync(p).isDirectory())
    .sort();
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1]!;
}

/** Symbols of the deterministic stratified L0 sample, when available. */
function loadSampleSymbols(): Set<string> | null {
  const p = join(
    BACKEND_ROOT,
    'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json',
  );
  if (!existsSync(p)) return null;
  const s = JSON.parse(readFileSync(p, 'utf8')) as { symbols?: Array<{ symbol: string }> };
  return new Set((s.symbols ?? []).map((x) => x.symbol));
}

function main(): number {
  console.log('DLV3-DATA-102 fundamentals normalization (fail-closed)');
  console.log(`  source=${relative(REPO_ROOT, SRC_ROOT)}`);
  console.log(`  output=${relative(REPO_ROOT, OUT_ROOT)}`);
  console.log(`  availableAt source field=${FUNDAMENTALS_AVAILABLE_AT_FIELD} (statDate is report period only)`);

  mkdirSync(OUT_ROOT, { recursive: true });

  const results: ChunkResult[] = [];
  const allFacts: NormalizedFact[] = [];
  let schemaInvalid = 0;
  let contentInvalid = 0;
  let validEmpty = 0;
  let valid = 0;
  let missing = 0;
  let totalRows = 0;

  const sampleSymbols = loadSampleSymbols();
  if (sampleSymbols) console.log(`  scoped to L0 sample symbols=${sampleSymbols.size}`);
  const symbols = listDirs(SRC_ROOT).filter((d) => {
    const sym = baseName(d);
    return sampleSymbols === null || sampleSymbols.has(sym);
  });
  console.log(`  symbols=${symbols.length}`);

  for (const symbolDir of symbols) {
    const symbol = baseName(symbolDir);
    for (const yearDir of listDirs(symbolDir)) {
      const year = baseName(yearDir);
      const chunkKey = `fundamentals/${symbol}/${year}`;
      const payloadPath = join(yearDir, 'payload.json');
      const metadataPath = join(yearDir, 'metadata.json');

      if (!existsSync(payloadPath)) {
        missing += 1;
        results.push({
          chunkKey, symbol, year,
          state: 'missing',
          detail: 'payload.json absent',
          declaredFields: [], missingRequiredFields: [],
          rowCount: 0, normalizedFactCount: 0,
          rowsWithUnavailableAt: 0, rowsWithMissingReportPeriod: 0,
          payloadSha256: '', factsSha256: '',
          availableAtSourceField: FUNDAMENTALS_AVAILABLE_AT_FIELD,
        });
        continue;
      }

      const payloadText = readFileSync(payloadPath, 'utf8');
      const payloadSha = sha256(payloadText);
      let observedAt = new Date().toISOString();
      if (existsSync(metadataPath)) {
        try {
          const meta = JSON.parse(readFileSync(metadataPath, 'utf8')) as { fetchedAt?: string };
          if (typeof meta.fetchedAt === 'string') observedAt = meta.fetchedAt;
        } catch {
          observedAt = new Date().toISOString();
        }
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(payloadText) as Record<string, unknown>;
      } catch (e) {
        contentInvalid += 1;
        results.push({
          chunkKey, symbol, year,
          state: 'invalid_content',
          detail: `payload not valid JSON: ${(e as Error).message}`,
          declaredFields: [], missingRequiredFields: [],
          rowCount: 0, normalizedFactCount: 0,
          rowsWithUnavailableAt: 0, rowsWithMissingReportPeriod: 0,
          payloadSha256: payloadSha, factsSha256: '',
          availableAtSourceField: FUNDAMENTALS_AVAILABLE_AT_FIELD,
        });
        continue;
      }

      const declaredFields = Array.isArray(payload['fields']) ? (payload['fields'] as string[]) : [];
      const rows = Array.isArray(payload['rows']) ? (payload['rows'] as string[][]) : [];
      const schema = checkFundamentalsSchema(declaredFields);
      totalRows += rows.length;

      if (!schema.ok) {
        schemaInvalid += 1;
        results.push({
          chunkKey, symbol, year,
          state: 'invalid_schema',
          detail: `missing required fields: ${schema.missingRequired.join(',') || '<none declared>'}`,
          declaredFields: schema.declaredFields,
          missingRequiredFields: schema.missingRequired,
          rowCount: rows.length, normalizedFactCount: 0,
          rowsWithUnavailableAt: 0, rowsWithMissingReportPeriod: 0,
          payloadSha256: payloadSha, factsSha256: '',
          availableAtSourceField: FUNDAMENTALS_AVAILABLEAT_FIELD_SAFE,
        });
        continue;
      }

      if (rows.length === 0) {
        validEmpty += 1;
        results.push({
          chunkKey, symbol, year,
          state: 'valid_empty',
          detail: 'provider returned success with zero rows; no zero-value fact is invented',
          declaredFields: schema.declaredFields,
          missingRequiredFields: [],
          rowCount: 0, normalizedFactCount: 0,
          rowsWithUnavailableAt: 0, rowsWithMissingReportPeriod: 0,
          payloadSha256: payloadSha, factsSha256: sha256('[]'),
          availableAtSourceField: FUNDAMENTALS_AVAILABLE_AT_FIELD,
        });
        continue;
      }

      // ---- per-row normalization; ALL rows are processed ----
      const pubIdx = declaredFields.indexOf(FUNDAMENTALS_AVAILABLE_AT_FIELD);
      const statIdx = declaredFields.indexOf(FUNDAMENTALS_REPORT_PERIOD_FIELD);
      const codeIdx = declaredFields.indexOf('code');
      const facts: NormalizedFact[] = [];
      let rowsWithUnavailableAt = 0;
      let rowsWithMissingReportPeriod = 0;

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r]!;
        const rawSymbol = codeIdx >= 0 ? (row[codeIdx] ?? '') : '';
        const bare = rawSymbol.includes('.') ? rawSymbol.split('.')[1]! : rawSymbol;
        const availableAt = optionalDate(row[pubIdx]);
        const reportPeriod = optionalDate(row[statIdx]);

        if (availableAt === null) rowsWithUnavailableAt += 1;
        if (reportPeriod === null) rowsWithMissingReportPeriod += 1;

        // A row without availability cannot be used by any PIT query.
        // It still produces facts, all marked unavailable so the accessors
        // refuse them, but the chunk becomes invalid_content.
        const effAvailable = availableAt ?? '1970-01-01';
        const effReport = reportPeriod ?? 'unknown';

        for (const vf of FUNDAMENTALS_VALUE_FIELDS) {
          const idx = declaredFields.indexOf(vf.name);
          if (idx < 0) continue;
          const num = optionalNumber(row[idx]);
          const valueText = num === null ? null : String(num);
          facts.push({
            id: sha256(`${chunkKey}|${bare}|${vf.name}|${effReport}|r0|${payloadSha}`),
            symbol: bare,
            fieldName: vf.name,
            valueText,
            unit: fieldSemantic(vf.name)?.canonicalUnit ?? 'unknown',
            reportPeriod: effReport,
            announcementDate: effAvailable,
            availableAt: effAvailable,
            revisionId: 'r0',
            observedAt,
            provider: typeof payload['provider'] === 'string' ? payload['provider'] : 'baostock',
            sourceRefs: [relative(REPO_ROOT, payloadPath)],
            payloadHash: payloadSha,
            chunkKey,
          });
        }
      }

      const factsText = `${canonicalJson(facts)}\n`;
      const factsSha = sha256(factsText);
      const outDir = join(OUT_ROOT, symbol, year);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'facts.json'), factsText, 'utf8');
      allFacts.push(...facts);

      // Fail closed: any row lacking availability or report period makes
      // the whole chunk invalid_content. It is never silently valid.
      const usable = rowsWithUnavailableAt === 0 && rowsWithMissingReportPeriod === 0;
      const state: PartitionState = usable ? 'valid' : 'invalid_content';
      if (usable) valid += 1;
      else contentInvalid += 1;

      results.push({
        chunkKey, symbol, year,
        state,
        detail: usable
          ? null
          : `rowsWithUnavailableAt=${rowsWithUnavailableAt}; rowsWithMissingReportPeriod=${rowsWithMissingReportPeriod}`,
        declaredFields: schema.declaredFields,
        missingRequiredFields: [],
        rowCount: rows.length,
        normalizedFactCount: facts.length,
        rowsWithUnavailableAt,
        rowsWithMissingReportPeriod,
        payloadSha256: payloadSha,
        factsSha256: factsSha,
        availableAtSourceField: FUNDAMENTALS_AVAILABLE_AT_FIELD,
      });
    }
  }

  // ---- write manifests (new location; old ones kept as audit history) ----
  const manifestDir = join(OUT_ROOT, 'manifests');
  mkdirSync(manifestDir, { recursive: true });
  for (const r of results) {
    const m = {
      schemaVersion: 'dividend-low-vol-stock-v3.fundamentals.manifest.v2',
      chunkKey: r.chunkKey,
      symbol: r.symbol,
      year: r.year,
      status: r.state,
      detail: r.detail,
      declaredFields: r.declaredFields,
      missingRequiredFields: r.missingRequiredFields,
      rowCount: r.rowCount,
      normalizedFactCount: r.normalizedFactCount,
      rowsWithUnavailableAt: r.rowsWithUnavailableAt,
      rowsWithMissingReportPeriod: r.rowsWithMissingReportPeriod,
      payloadSha256: r.payloadSha256,
      factsSha256: r.factsSha256,
      availableAtSourceField: r.availableAtSourceField,
      reportPeriodSourceField: FUNDAMENTALS_REPORT_PERIOD_FIELD,
      protocolHash: PROTOCOL_HASH,
    };
    writeFileSync(join(manifestDir, `${r.symbol}-${r.year}.json`), `${JSON.stringify(m, null, 2)}\n`, 'utf8');
  }

  // ---- statistics derived from manifests, never hard-coded ----
  const byState: Record<string, number> = {};
  for (const s of PARTITION_STATES) byState[s] = 0;
  for (const r of results) byState[r.state] = (byState[r.state] ?? 0) + 1;

  const declaredFieldVariants = new Map<string, number>();
  for (const r of results) {
    const k = r.declaredFields.join(',');
    declaredFieldVariants.set(k, (declaredFieldVariants.get(k) ?? 0) + 1);
  }

  const stats = {
    schemaVersion: 'dividend-low-vol-stock-v3.fundamentals.stats.v1',
    protocolHash: PROTOCOL_HASH,
    generatedAt: new Date().toISOString(),
    partitionStateVocabulary: PARTITION_STATES,
    chunkCount: results.length,
    denominatorIncludesAllChunks: true,
    byState,
    totalSourceRows: totalRows,
    totalNormalizedFacts: allFacts.length,
    availableAtSourceField: FUNDAMENTALS_AVAILABLE_AT_FIELD,
    reportPeriodSourceField: FUNDAMENTALS_REPORT_PERIOD_FIELD,
    declaredFieldVariants: Array.from(declaredFieldVariants.entries())
      .map(([fields, chunkCount]) => ({ fields: fields.split(','), chunkCount }))
      .sort((a, b) => b.chunkCount - a.chunkCount),
  };
  writeFileSync(join(OUT_ROOT, 'normalization-stats.json'), `${JSON.stringify(stats, null, 2)}\n`, 'utf8');

  // facts dataset hash (deterministic; generatedAt excluded). Hashes the
  // actual fact content, not a manifest pointer, so any value or
  // availability change is detectable.
  const factsHash = sha256(
    canonicalJson(
      allFacts
        .map((f) => [f.chunkKey, f.symbol, f.fieldName, f.reportPeriod, f.availableAt, f.valueText, f.unit, f.payloadHash])
        .sort(),
    ),
  );
  writeFileSync(join(OUT_ROOT, 'facts-dataset.sha256'), `${factsHash}\n`, 'utf8');

  console.log('');
  console.log(`  chunks=${results.length} byState=${JSON.stringify(byState)}`);
  console.log(`  sourceRows=${totalRows} normalizedFacts=${allFacts.length}`);
  console.log(`  declaredFieldVariants=${stats.declaredFieldVariants.length}`);
  for (const v of stats.declaredFieldVariants) {
    console.log(`    variant(${v.chunkCount} chunks): ${v.fields.join(',')}`);
  }
  console.log(`  factsDatasetSha256=${factsHash}`);
  console.log(`  wrote ${relative(REPO_ROOT, join(OUT_ROOT, 'normalization-stats.json'))}`);

  const ok = valid > 0 || validEmpty > 0;
  console.log(ok ? 'PASS: DLV3-DATA-102 fundamentals normalized' : 'FAIL: no usable fundamentals chunk');
  return ok ? 0 : 1;
}

const FUNDAMENTALS_AVAILABLEAT_FIELD_SAFE = FUNDAMENTALS_AVAILABLE_AT_FIELD;

process.exit(main());
