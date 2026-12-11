#!/usr/bin/env node
/**
 * DLV3-DATA-103 — Normalize EVERY corporate-action row, preserve
 * valid_empty, reject duplicate identities.
 *
 * Contract (P1_REWORK_EXECUTION_CONTRACT §4):
 *   - All rows in a multi-row payload are normalized. First/last-row
 *     shortcuts are prohibited.
 *   - The normalized event count equals the total payload row count.
 *   - Signal visibility uses the announcement date only.
 *   - Record / ex / pay dates are stored separately; the cash ledger
 *     posts only on payoutDate for a position entitled on recordDate.
 *   - Missing record/ex/pay dates that matter for accounting set
 *     verificationStatus='fail_closed'.
 *   - A successful zero-row response is valid_empty; an absent payload
 *     is missing. The coverage denominator keeps all 200 chunks.
 *   - Duplicate action identity within one chunk is rejected, not merged.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PARTITION_STATES,
  corporateActionIdentity,
  optionalDate,
  optionalNumber,
  sha256,
  canonicalJson,
  CORP_ACTION_ANNOUNCEMENT_FIELD,
  CORP_ACTION_RECORD_FIELD,
  CORP_ACTION_EX_FIELD,
  CORP_ACTION_PAY_FIELD,
  CORP_ACTION_AGM_FIELD,
  CORP_ACTION_CASH_BEFORE_TAX_FIELD,
  CORP_ACTION_CASH_AFTER_TAX_FIELD,
  CORP_ACTION_STOCK_FIELD,
  CORP_ACTION_REQUIRED_FIELDS,
  PROTOCOL_HASH,
  type PartitionState,
} from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const SRC_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots/corporate_actions/cs300/baostock_query_dividend_data',
);
const OUT_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/normalized/corporate_actions',
);

interface CorporateActionFact {
  id: string;
  symbol: string;
  actionIdentity: string;
  announcementDate: string | null;
  recordDate: string | null;
  exDate: string | null;
  payoutDate: string | null;
  agmDate: string | null;
  actionType: string;
  grossCashPerShare: number | null;
  netCashPerShare: number | null;
  bonusSharesPerShare: number | null;
  currency: string;
  visibleForSignal: boolean;   // announcementDate is known
  payableInLedger: boolean;    // record+ex+payout all known
  verificationStatus: 'verified' | 'fail_closed';
  failClosedReason: string | null;
  observedAt: string;
  provider: string;
  sourceRefs: string[];
  payloadHash: string;
  chunkKey: string;
  rowIndexInChunk: number;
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
  console.log('DLV3-DATA-103 corporate action normalization (all rows)');
  console.log(`  source=${relative(REPO_ROOT, SRC_ROOT)}`);
  console.log(`  output=${relative(REPO_ROOT, OUT_ROOT)}`);
  console.log(`  signal visibility field=${CORP_ACTION_ANNOUNCEMENT_FIELD}`);
  console.log(`  ledger dates: record=${CORP_ACTION_RECORD_FIELD} ex=${CORP_ACTION_EX_FIELD} payout=${CORP_ACTION_PAY_FIELD}`);

  mkdirSync(OUT_ROOT, { recursive: true });

  const byState: Record<string, number> = {};
  for (const s of PARTITION_STATES) byState[s] = 0;
  const chunkSummaries: unknown[] = [];
  const allFacts: CorporateActionFact[] = [];
  const writtenManifestFiles: string[] = [];
  let totalSourceRows = 0;
  let totalFacts = 0;
  let multiRowChunks = 0;
  let duplicateIdentityRejections = 0;
  let failClosedFacts = 0;
  let payableFacts = 0;

  const sampleSymbols = loadSampleSymbols();
  if (sampleSymbols) console.log(`  scoped to L0 sample symbols=${sampleSymbols.size}`);
  for (const symbolDir of listDirs(SRC_ROOT).filter((d) => {
    const sym = baseName(d);
    return sampleSymbols === null || sampleSymbols.has(sym);
  })) {
    const symbol = baseName(symbolDir);
    for (const yearDir of listDirs(symbolDir)) {
      const year = baseName(yearDir);
      const chunkKey = `corporate_actions/${symbol}/${year}`;
      const payloadPath = join(yearDir, 'payload.json');
      const metadataPath = join(yearDir, 'metadata.json');

      if (!existsSync(payloadPath)) {
        byState['missing'] = (byState['missing'] ?? 0) + 1;
        chunkSummaries.push({ chunkKey, symbol, year, state: 'missing', detail: 'payload.json absent', sourceRows: 0, normalizedFacts: 0 });
        continue;
      }

      const payloadText = readFileSync(payloadPath, 'utf8');
      const payloadSha = sha256(payloadText);
      let observedAt = new Date().toISOString();
      if (existsSync(metadataPath)) {
        try {
          const meta = JSON.parse(readFileSync(metadataPath, 'utf8')) as { fetchedAt?: string };
          if (typeof meta.fetchedAt === 'string') observedAt = meta.fetchedAt;
        } catch { /* keep default */ }
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(payloadText) as Record<string, unknown>;
      } catch (e) {
        byState['invalid_content'] = (byState['invalid_content'] ?? 0) + 1;
        chunkSummaries.push({ chunkKey, symbol, year, state: 'invalid_content', detail: `payload not valid JSON: ${(e as Error).message}`, sourceRows: 0, normalizedFacts: 0 });
        continue;
      }

      const declaredFields = Array.isArray(payload['fields']) ? (payload['fields'] as string[]) : [];
      const rows = Array.isArray(payload['rows']) ? (payload['rows'] as string[][]) : [];
      const present = new Set(declaredFields);
      const missingRequired = CORP_ACTION_REQUIRED_FIELDS.filter((f) => !present.has(f));

      if (declaredFields.length === 0 || missingRequired.length > 0) {
        byState['invalid_schema'] = (byState['invalid_schema'] ?? 0) + 1;
        chunkSummaries.push({
          chunkKey, symbol, year, state: 'invalid_schema',
          detail: `missing required fields: ${missingRequired.join(',') || '<none declared>'}`,
          declaredFields, sourceRows: rows.length, normalizedFacts: 0,
        });
        continue;
      }

      totalSourceRows += rows.length;
      if (rows.length === 0) {
        byState['valid_empty'] = (byState['valid_empty'] ?? 0) + 1;
        const outDir = join(OUT_ROOT, symbol, year);
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, 'facts.json'), `${canonicalJson([])}\n`, 'utf8');
        chunkSummaries.push({
          chunkKey, symbol, year, state: 'valid_empty',
          detail: 'provider returned success with zero rows; no zero-dividend fact is invented',
          declaredFields, sourceRows: 0, normalizedFacts: 0, payloadSha256: payloadSha,
        });
        // valid_empty is a first-class partition state and MUST have a
        // manifest, otherwise coverage would silently lose it.
        {
          const em = {
            schemaVersion: 'dividend-low-vol-stock-v3.corporate-actions.manifest.v2',
            chunkKey, symbol, year,
            status: 'valid_empty',
            detail: 'provider returned success with zero rows; no zero-dividend fact is invented',
            declaredFields,
            sourceRows: 0,
            normalizedFacts: 0,
            everyRowNormalized: true,
            duplicateIdentityRejections: 0,
            failClosedFacts: 0,
            verifiedFacts: 0,
            payableFacts: 0,
            announcementDateField: CORP_ACTION_ANNOUNCEMENT_FIELD,
            recordDateField: CORP_ACTION_RECORD_FIELD,
            exDateField: CORP_ACTION_EX_FIELD,
            payoutDateField: CORP_ACTION_PAY_FIELD,
            payloadSha256: payloadSha,
            protocolHash: PROTOCOL_HASH,
          };
          const manifestDir = join(OUT_ROOT, 'manifests');
          mkdirSync(manifestDir, { recursive: true });
          const fname = `${symbol}-${year}.json`;
          writeFileSync(join(manifestDir, fname), `${JSON.stringify(em, null, 2)}\n`, 'utf8');
          writtenManifestFiles.push(fname);
        }
        continue;
      }
      if (rows.length > 1) multiRowChunks += 1;

      const idxOf = (name: string): number => declaredFields.indexOf(name);
      const codeIdx = idxOf('code');
      const annIdx = idxOf(CORP_ACTION_ANNOUNCEMENT_FIELD);
      const recIdx = idxOf(CORP_ACTION_RECORD_FIELD);
      const exIdx = idxOf(CORP_ACTION_EX_FIELD);
      const payIdx = idxOf(CORP_ACTION_PAY_FIELD);
      const agmIdx = idxOf(CORP_ACTION_AGM_FIELD);
      const cashBeforeIdx = idxOf(CORP_ACTION_CASH_BEFORE_TAX_FIELD);
      const cashAfterIdx = idxOf(CORP_ACTION_CASH_AFTER_TAX_FIELD);
      const stockIdx = idxOf(CORP_ACTION_STOCK_FIELD);

      const facts: CorporateActionFact[] = [];
      const seenIdentities = new Set<string>();
      let chunkDuplicates = 0;

      // ---- EVERY row is processed ----
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r]!;
        const rawSymbol = codeIdx >= 0 ? (row[codeIdx] ?? '') : '';
        const bare = rawSymbol.includes('.') ? rawSymbol.split('.')[1]! : rawSymbol;

        const announcementDate = optionalDate(row[annIdx]);
        const recordDate = optionalDate(row[recIdx]);
        const exDate = optionalDate(row[exIdx]);
        const payoutDate = optionalDate(row[payIdx]);
        const agmDate = optionalDate(row[agmIdx]);
        const grossCashPerShare = optionalNumber(row[cashBeforeIdx]);
        const netCashPerShare = optionalNumber(row[cashAfterIdx]);
        const bonusSharesPerShare = optionalNumber(row[stockIdx]);

        const actionIdentity = corporateActionIdentity({
          symbol: bare,
          announcementDate,
          recordDate,
          exDate,
          payoutDate,
          grossCashPerShare,
          bonusSharesPerShare,
        });

        // Duplicate identity inside one chunk is a real defect: reject it
        // rather than silently merging two events into one.
        if (seenIdentities.has(actionIdentity)) {
          chunkDuplicates += 1;
          duplicateIdentityRejections += 1;
          continue;
        }
        seenIdentities.add(actionIdentity);

        const visibleForSignal = announcementDate !== null;
        const payableInLedger = recordDate !== null && exDate !== null && payoutDate !== null;
        const missingLedgerDates: string[] = [];
        if (recordDate === null) missingLedgerDates.push(CORP_ACTION_RECORD_FIELD);
        if (exDate === null) missingLedgerDates.push(CORP_ACTION_EX_FIELD);
        if (payoutDate === null) missingLedgerDates.push(CORP_ACTION_PAY_FIELD);
        const verificationStatus: 'verified' | 'fail_closed' = payableInLedger ? 'verified' : 'fail_closed';
        if (!payableInLedger) failClosedFacts += 1;
        else payableFacts += 1;

        facts.push({
          id: sha256(`${chunkKey}|${bare}|${actionIdentity}|${payloadSha}|${r}`),
          symbol: bare,
          actionIdentity,
          announcementDate,
          recordDate,
          exDate,
          payoutDate,
          agmDate,
          actionType: grossCashPerShare !== null && grossCashPerShare > 0
            ? 'cash_dividend'
            : bonusSharesPerShare !== null && bonusSharesPerShare > 0
              ? 'stock_dividend'
              : 'other_distribution',
          grossCashPerShare,
          netCashPerShare,
          bonusSharesPerShare,
          currency: 'CNY',
          visibleForSignal,
          payableInLedger,
          verificationStatus,
          failClosedReason: missingLedgerDates.length > 0
            ? `missing ledger date(s): ${missingLedgerDates.join(',')}`
            : null,
          observedAt,
          provider: typeof payload['provider'] === 'string' ? payload['provider'] : 'baostock',
          sourceRefs: [relative(REPO_ROOT, payloadPath)],
          payloadHash: payloadSha,
          chunkKey,
          rowIndexInChunk: r,
        });
      }

      const outDir = join(OUT_ROOT, symbol, year);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'facts.json'), `${canonicalJson(facts)}\n`, 'utf8');
      allFacts.push(...facts);
      totalFacts += facts.length;

      const state: PartitionState = chunkDuplicates > 0 ? 'invalid_content' : 'valid';
      byState[state] = (byState[state] ?? 0) + 1;

      const m = {
        schemaVersion: 'dividend-low-vol-stock-v3.corporate-actions.manifest.v2',
        chunkKey, symbol, year,
        status: state,
        detail: chunkDuplicates > 0 ? `${chunkDuplicates} duplicate action identity/identities rejected` : null,
        declaredFields,
        sourceRows: rows.length,
        normalizedFacts: facts.length,
        everyRowNormalized: facts.length + chunkDuplicates === rows.length,
        duplicateIdentityRejections: chunkDuplicates,
        failClosedFacts: facts.filter((f) => f.verificationStatus === 'fail_closed').length,
        verifiedFacts: facts.filter((f) => f.verificationStatus === 'verified').length,
        payableFacts: facts.filter((f) => f.payableInLedger).length,
        announcementDateField: CORP_ACTION_ANNOUNCEMENT_FIELD,
        recordDateField: CORP_ACTION_RECORD_FIELD,
        exDateField: CORP_ACTION_EX_FIELD,
        payoutDateField: CORP_ACTION_PAY_FIELD,
        payloadSha256: payloadSha,
        protocolHash: PROTOCOL_HASH,
      };
      const manifestDir = join(OUT_ROOT, 'manifests');
      mkdirSync(manifestDir, { recursive: true });
      writeFileSync(join(manifestDir, `${symbol}-${year}.json`), `${JSON.stringify(m, null, 2)}\n`, 'utf8');
      chunkSummaries.push(m);
      writtenManifestFiles.push(`${symbol}-${year}.json`);
    }
  }

  // Prune stale manifests left by an earlier unscoped run. They are MOVED
  // to a superseded directory, never deleted, so audit history survives.
  const manifestDir = join(OUT_ROOT, 'manifests');
  const supersededDir = join(OUT_ROOT, 'manifests-superseded');
  let prunedManifests = 0;
  if (existsSync(manifestDir)) {
    for (const f of readdirSync(manifestDir).sort()) {
      if (!f.endsWith('.json') || writtenManifestFiles.includes(f)) continue;
      mkdirSync(supersededDir, { recursive: true });
      renameSync(join(manifestDir, f), join(supersededDir, f));
      prunedManifests += 1;
    }
  }

  const stats = {
    schemaVersion: 'dividend-low-vol-stock-v3.corporate-actions.stats.v1',
    staleManifestsSuperseded: prunedManifests,
    protocolHash: PROTOCOL_HASH,
    generatedAt: new Date().toISOString(),
    partitionStateVocabulary: PARTITION_STATES,
    chunkCount: chunkSummaries.length,
    denominatorIncludesAllChunks: true,
    byState,
    totalSourceRows,
    totalNormalizedFacts: totalFacts,
    multiRowChunks,
    duplicateIdentityRejections,
    failClosedFacts,
    verifiedFacts: payableFacts,
    rowAccountingHolds: totalFacts + duplicateIdentityRejections === totalSourceRows,
  };
  writeFileSync(join(OUT_ROOT, 'normalization-stats.json'), `${JSON.stringify(stats, null, 2)}\n`, 'utf8');

  const factsHash = sha256(
    canonicalJson(
      allFacts
        .map((f) => [f.chunkKey, f.rowIndexInChunk, f.symbol, f.actionIdentity, f.announcementDate, f.recordDate, f.exDate, f.payoutDate, f.grossCashPerShare, f.verificationStatus])
        .sort(),
    ),
  );
  writeFileSync(join(OUT_ROOT, 'facts-dataset.sha256'), `${factsHash}\n`, 'utf8');

  console.log('');
  console.log(`  chunks=${chunkSummaries.length} byState=${JSON.stringify(byState)}`);
  console.log(`  sourceRows=${totalSourceRows} normalizedFacts=${totalFacts} multiRowChunks=${multiRowChunks}`);
  console.log(`  duplicateIdentityRejections=${duplicateIdentityRejections}`);
  console.log(`  failClosedFacts=${failClosedFacts} verifiedFacts=${payableFacts}`);
  console.log(`  rowAccountingHolds=${stats.rowAccountingHolds} (facts + rejected duplicates === source rows)`);
  console.log(`  factsDatasetSha256=${factsHash}`);

  const ok = totalFacts > 0 && stats.rowAccountingHolds;
  console.log(ok ? 'PASS: DLV3-DATA-103 corporate actions normalized' : 'FAIL: row accounting broken or no facts');
  return ok ? 0 : 1;
}

process.exit(main());
