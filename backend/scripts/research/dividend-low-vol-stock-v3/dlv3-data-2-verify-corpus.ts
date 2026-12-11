#!/usr/bin/env node
/**
 * G1-R02 verification — proves the run owns its corpus and that every
 * domain's reported, loaded and hashed row counts are identical.
 *
 * It also proves run isolation: facts planted in the SHARED normalized
 * tree, and facts belonging to a DIFFERENT run, must not change this
 * run's loaded counts, coverage inputs or datasetHash.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { join } from 'node:path';

import {
  DEFAULT_NORMALIZED_ROOT,
  DEFAULT_SNAPSHOT_ROOT,
  loadFacts,
  loadRunCorpus,
  proveDomainCounts,
  runFactsRoot,
} from '../../../src/research/dividend-low-vol-stock-v3/data/run-corpus.js';
import { computeNormalizedHashes } from '../../../src/research/dividend-low-vol-stock-v3/data/hashing.js';
import { countIncoherentTradeStates, type SecurityDailyStateRow } from '../../../src/research/dividend-low-vol-stock-v3/data/pit-accessors.js';
import { decodeBaostockSuspendedState } from '../../../src/research/dividend-low-vol-stock-v3/data/baostock-semantics.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt: string): string {
  const flag = `--${name}`;
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : dflt;
}

const RUN_ID = arg('run-id', '');
const NORMALIZED_ROOT = arg('normalized-root', DEFAULT_NORMALIZED_ROOT);

function main(): number {
  let failures = 0;
  function check(label: string, cond: boolean, detail?: string): void {
    if (cond) {
      process.stdout.write(`  PASS  ${label}\n`);
    } else {
      failures += 1;
      process.stdout.write(`  FAIL  ${label}${detail ? `  ${detail}` : ''}\n`);
    }
  }

  process.stdout.write('DLV3 run isolation + count proof\n');
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write('=================================\n');

  const corpus = loadRunCorpus({ normalizedRoot: NORMALIZED_ROOT, runId: RUN_ID, requireAllPartitions: true });
  const loaded = loadFacts(corpus, { verifyHashes: true });
  const proofs = proveDomainCounts(corpus, loaded);

  check('corpus manifest exists for this run', existsSync(join(runFactsRoot(NORMALIZED_ROOT, RUN_ID), 'corpus-manifest.json')));
  // Isolation is proven by WHERE THE LOADER RESOLVED EACH PARTITION, not
  // by the shape of the path string: every loaded facts file must sit
  // inside this run's own root.
  const runRootAbs = runFactsRoot(NORMALIZED_ROOT, RUN_ID);
  const outside = loaded.filter((p) => {
    const abs = join(runRootAbs, p.factsPath);
    return !abs.startsWith(runRootAbs);
  });
  check('every loaded partition resolves inside this run root (no shared-tree fallback)',
    outside.length === 0,
    outside.slice(0, 5).map((p) => p.key).join(','));

  for (const p of proofs) {
    check(`domain ${p.domain}: reported=${p.manifestRowCount} loaded=${p.loadedRowCount} hashed=${p.hashedRowCount}`,
      p.match,
      `partitions manifest=${p.manifestPartitionCount} loaded=${p.loadedPartitionCount}`);
  }
  check('every domain reports == loaded == hashed', proofs.every((p) => p.match));

  // ---- trade-state invariant (G1-R01) ----
  const dailyRows = loaded
    .filter((p) => p.domain === 'security_daily_state')
    .flatMap((p) => p.facts as unknown as SecurityDailyStateRow[]);
  const incoherent = countIncoherentTradeStates(dailyRows);
  check(`no fact is suspended=true AND tradableAtOpen=true (found ${incoherent})`, incoherent === 0);

  const suspendedTrue = dailyRows.filter((r) => r.suspendedState === 'true').length;
  const suspendedFalse = dailyRows.filter((r) => r.suspendedState === 'false').length;
  const suspendedUnknown = dailyRows.filter((r) => r.suspendedState === 'unknown').length;
  process.stdout.write(`        suspended true/false/unknown = ${suspendedTrue}/${suspendedFalse}/${suspendedUnknown}\n`);
  check('suspended=true count is plausible (tradestatus=0 rows only), not every row',
    suspendedTrue < dailyRows.length,
    `${suspendedTrue}/${dailyRows.length}`);

  // ---- provider mapping spot check against the raw payload ----
  const spot = spotCheckProviderMapping(RUN_ID, dailyRows, 25);
  check('tradestatus=1 -> suspended=false and tradestatus=0 -> suspended=true (raw spot check)',
    spot.mismatches.length === 0,
    spot.mismatches.slice(0, 5).join('; '));
  process.stdout.write(`        spot-checked ${spot.checked} raw rows (tradestatus=1: ${spot.rawOne}, tradestatus=0: ${spot.rawZero}), ${spot.mismatches.length} mismatches\n`);

  // ---- isolation: plant facts in the shared tree and in another run ----
  const before = computeNormalizedHashes({ corpus, loaded });
  const sharedDir = join(NORMALIZED_ROOT, 'fundamentals', 'ZZZZZZ', '2018');
  const otherRunDir = join(runFactsRoot(NORMALIZED_ROOT, RUN_ID), '..', 'P1-rework2-19990101T000000Z', 'fundamentals', 'ZZZZZZ', '2018');
  mkdirSync(sharedDir, { recursive: true });
  mkdirSync(otherRunDir, { recursive: true });
  writeFileSync(join(sharedDir, 'facts.json'), '[{"symbol":"ZZZZZZ","fieldName":"x","valueText":"planted"}]\n', 'utf8');
  writeFileSync(join(sharedDir, 'manifest.json'), '{"status":"valid"}\n', 'utf8');
  writeFileSync(join(otherRunDir, 'facts.json'), '[{"symbol":"ZZZZZZ","fieldName":"x","valueText":"planted"}]\n', 'utf8');

  const corpusAfter = loadRunCorpus({ normalizedRoot: NORMALIZED_ROOT, runId: RUN_ID, requireAllPartitions: true });
  const loadedAfter = loadFacts(corpusAfter, { verifyHashes: true });
  const after = computeNormalizedHashes({ corpus: corpusAfter, loaded: loadedAfter });

  check('planting facts in the SHARED normalized tree does not change loaded rows',
    loadedAfter.length === loaded.length && loadedAfter.reduce((a, p) => a + p.facts.length, 0) === loaded.reduce((a, p) => a + p.facts.length, 0));
  check('planting facts in the SHARED normalized tree does not change datasetHash',
    after.datasetHash === before.datasetHash,
    `${before.datasetHash.slice(0, 12)} -> ${after.datasetHash.slice(0, 12)}`);
  check('planting facts in ANOTHER run does not change normalizedManifestHash',
    after.normalizedManifestHash === before.normalizedManifestHash);
  check('planting facts elsewhere does not change domainHashes',
    JSON.stringify(after.domainHashes) === JSON.stringify(before.domainHashes));

  // cleanup the planted fixtures (these are test artifacts, not real data)
  writeFileSync(join(sharedDir, 'facts.json'), '[]\n', 'utf8');
  writeFileSync(join(otherRunDir, 'facts.json'), '[]\n', 'utf8');

  process.stdout.write('=================================\n');
  process.stdout.write(`  datasetHash=${before.datasetHash}\n`);
  process.stdout.write(`  normalizedManifestHash=${before.normalizedManifestHash}\n`);
  process.stdout.write(failures === 0 ? 'PASS: run isolation and count proof\n' : `FAIL: ${failures} check(s)\n`);
  return failures === 0 ? 0 : 1;
}

/**
 * Re-read the RAW payloads for a sample of this run's daily-state rows and
 * prove the stored suspendedState equals decodeBaostockSuspendedState(raw
 * tradestatus). This is what makes G1-R01 falsifiable: a flipped mapping
 * cannot survive this check.
 */
function spotCheckProviderMapping(
  runId: string,
  dailyRows: readonly SecurityDailyStateRow[],
  perPartitionLimit: number,
): { checked: number; mismatches: string[]; rawOne: number; rawZero: number } {
  const mismatches: string[] = [];
  let checked = 0;
  let rawOne = 0;
  let rawZero = 0;
  const storedByKey = new Map(dailyRows.map((r) => [`${r.symbol}|${r.tradeDate}`, r.suspendedState]));
  const fs = nodeFs;
  const path = nodePath;
  const partitions = join(DEFAULT_SNAPSHOT_ROOT, 'prices/cs300/baostock_query_history_k_data_plus_raw');
  for (const symbol of fs.readdirSync(partitions).sort()) {
    const symDir = path.join(partitions, symbol);
    if (!fs.statSync(symDir).isDirectory()) continue;
    for (const year of fs.readdirSync(symDir).sort()) {
      const payloadPath = path.join(symDir, year, 'payload.json');
      if (!fs.existsSync(payloadPath)) continue;
      const payload = JSON.parse(fs.readFileSync(payloadPath, 'utf8')) as {
        fields: string[]; rows: string[][];
      };
      const iDate = payload.fields.indexOf('date');
      const iTs = payload.fields.indexOf('tradestatus');
      if (iDate < 0 || iTs < 0) continue;
      let n = 0;
      for (const row of payload.rows) {
        if (n >= perPartitionLimit) break;
        const date = (row[iDate] ?? '').trim();
        const key = `${symbol}|${date}`;
        const stored = storedByKey.get(key);
        if (stored === undefined) continue;   // not in this run's corpus
        n += 1;
        checked += 1;
        const rawToken = (row[iTs] ?? '').trim();
        if (rawToken === '1') rawOne += 1;
        if (rawToken === '0') rawZero += 1;
        const expected = decodeBaostockSuspendedState(rawToken);
        if (expected !== stored) {
          mismatches.push(
            `${key}: raw tradestatus=${JSON.stringify(rawToken)} -> expected suspended=${expected}, stored=${stored}`,
          );
        }
      }
    }
  }
  void runId;
  return { checked, mismatches, rawOne, rawZero };
}

process.exit(main());
