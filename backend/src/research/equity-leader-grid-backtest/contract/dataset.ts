/**
 * ELG-BTUX-E0 — the accepted dataset reader.
 *
 * The reader is the ONLY path from the accepted ARC-1 bytes to an E0 manifest. It reads the
 * frozen evidence dataset, re-computes every identity and returns the facts.
 *
 * R1 (finding F1): the reader binds the WHOLE accepted dataset, not only the price series.
 *
 *   - the observed file set is compared with the accepted manifest EXACTLY: a missing, an
 *     extra, a duplicated or a non-regular file fails closed;
 *   - every one of the 208 members is hashed from the observed bytes and compared with TWO
 *     independent accepted sources (the evidence-dataset manifest and the accepted
 *     `SHA256SUMS`);
 *   - the aggregate `evidenceDatasetHash` is RE-COMPUTED from the observed bytes with the
 *     formula the accepted manifest states, and is bound to the accepted replay lock;
 *   - the acquisition ledger and every raw-response payload it names are hashed too.
 */

import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { canonicalDigest, fileDigest } from './canonical.js';
import { ARC1_ROOT, ELG_REPO_ROOT, ElgE0InputDrift } from './identity.js';

/** The dataset root, relative to the ARC-1 package root. */
export const ELG_DATASET_ROOT = 'data/evidence-dataset';

/** The accepted calendar. */
export interface ElgDatasetCalendar {
  readonly schemaVersion: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly sessionCount: number;
  readonly firstDate: string;
  readonly lastDate: string;
  readonly dates: readonly string[];
}

/** The accepted group membership. */
export interface ElgDatasetMembership {
  readonly schemaVersion: string;
  readonly sourceLockHash: string;
  readonly source: string;
  readonly groupCount: number;
  readonly symbolCount: number;
  readonly groupOf: Readonly<Record<string, string>>;
}

/** One series row as the accepted dataset stores it. */
export interface ElgDatasetSeriesRow {
  readonly date: string;
  readonly isObserved: boolean;
  readonly isTradable: boolean;
  readonly tradeabilityStatus: string;
  readonly allowedActions: readonly string[];
  readonly volume: number;
}

/** The accepted evidence-dataset manifest. */
export interface ElgDatasetManifest {
  readonly schemaVersion: string;
  readonly inventoryRoot: string;
  readonly hashFormula: string;
  readonly sourceLockHash: string;
  readonly factUnitIdSetSha256: string;
  readonly acquisitionVersion: string;
  readonly fileCount: number;
  readonly files: readonly { path: string; bytes: number; sha256: string }[];
  readonly evidenceDatasetHash: string;
  readonly gradeCounts: Readonly<Record<string, number>>;
  readonly perAxis: Readonly<Record<string, { numerator: number; denominator: number }>>;
  readonly companyActionIntervals: number;
  readonly companyActionQueryStatus: Readonly<Record<string, number>>;
  readonly listingMarketResolution: Readonly<Record<string, number | string>>;
}

/** One identity check of the accepted bytes. */
export interface ElgDatasetIdentityCheck {
  readonly path: string;
  readonly expectedSha256: string;
  readonly observedSha256: string;
  readonly ok: boolean;
  /** the accepted source the expected digest comes from */
  readonly source: 'dataset_manifest' | 'sha256sums' | 'pinned_input';
}

/** The observed-vs-accepted file set comparison. */
export interface ElgDatasetExactSet {
  readonly expectedCount: number;
  readonly observedCount: number;
  readonly missing: readonly string[];
  readonly extra: readonly string[];
  readonly duplicates: readonly string[];
  readonly nonRegular: readonly string[];
  readonly ok: boolean;
}

/**
 * The aggregate dataset identity, recomputed from the observed bytes.
 *
 * The binding to the accepted replay lock is made by the caller, which owns both sides.
 */
export interface ElgDatasetAggregate {
  readonly recomputedEvidenceDatasetHash: string;
  readonly declaredEvidenceDatasetHash: string;
  readonly ok: boolean;
}

/** One acquisition request of the accepted ledger. */
export interface ElgAcquisitionEntry {
  readonly requestId: string;
  readonly method: string;
  readonly host: string;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly rawEvidencePath: string;
  readonly rawEvidenceSha256: string;
  readonly status: number;
  readonly discovery: boolean;
}

/** The acquisition evidence. */
export interface ElgAcquisitionEvidence {
  readonly entryCount: number;
  readonly rawEvidenceFileCount: number;
  readonly rawEvidenceRecomputedCount: number;
  readonly rawEvidenceMissing: readonly string[];
  readonly hosts: Readonly<Record<string, number>>;
  readonly firstStartedAt: string;
  readonly lastCompletedAt: string;
  readonly ledgerSha256: string;
  readonly ok: boolean;
}

/** The facts of the accepted dataset. */
export interface ElgDatasetFacts {
  readonly datasetRoot: string;
  readonly calendar: ElgDatasetCalendar;
  readonly membership: ElgDatasetMembership;
  readonly manifest: ElgDatasetManifest;
  readonly series: readonly ElgDatasetSeriesIdentity[];
  readonly symbolDates: Readonly<Record<string, readonly string[]>>;
  readonly tradeStatusCounts: {
    readonly rowCount: number;
    readonly tradableTrueCount: number;
    readonly tradableFalseCount: number;
    readonly tradeabilityStatusCounts: Record<string, number>;
    readonly allowedActionsCounts: Record<string, number>;
    readonly unobservedRowCount: number;
    readonly zeroVolumeRowCount: number;
  };
  readonly companyActionCounts: {
    readonly intervalCount: number;
    readonly intervalSymbolCount: number;
    readonly queryStatusGradeCounts: Record<string, number>;
    readonly eventCount: number;
    readonly eventSymbolCount: number;
    readonly eventsWithCashDelta: number;
    readonly eventsWithQuantityDelta: number;
    readonly eventsWithReceivableDelta: number;
    readonly eventsWithLiabilityDelta: number;
    readonly firstEventDate: string;
    readonly lastEventDate: string;
    readonly eventSetSha256: string;
  };
  readonly feeVersions: { readonly versionCount: number; readonly uIntervals: readonly string[] };
  readonly ruleVersions: { readonly versionCount: number; readonly uIntervals: readonly string[] };
  readonly benchmarkP0: {
    readonly symbol: string;
    readonly provider: string;
    readonly adjustType: string;
    readonly rowCount: number;
    readonly firstDate: string;
    readonly lastDate: string;
    readonly relativePath: string;
    readonly sha256: string;
    readonly tradeabilityStatus: string;
    readonly allowedActions: readonly string[];
  };
  readonly identityChecks: readonly ElgDatasetIdentityCheck[];
  readonly exactSet: ElgDatasetExactSet;
  readonly aggregate: ElgDatasetAggregate;
  readonly acquisition: ElgAcquisitionEvidence;
  readonly acquisitionEntries: readonly ElgAcquisitionEntry[];
  /** the observed identity of every accepted dataset member, path to digest */
  readonly observedFileDigests: Readonly<Record<string, string>>;
  /** the observed byte size of every accepted dataset member */
  readonly observedFileBytes: Readonly<Record<string, number>>;
}

/** One series identity as the dataset index stores it. */
export interface ElgDatasetSeriesIdentity {
  readonly symbol: string;
  readonly adjustType: 'raw' | 'qfq';
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly rowCount: number;
  readonly firstObservedDate: string;
  readonly lastObservedDate: string;
  readonly strictlyIncreasingUniqueDates: boolean;
  readonly upstreamSourcePath: string;
  readonly upstreamSourceSha256: string;
  readonly transformId: string;
  readonly provider: string;
}

/** Read a JSON file of the accepted package. */
function readPackageJson<T>(arc1Root: string, relativePath: string): T {
  return JSON.parse(readFileSync(resolve(arc1Root, relativePath), 'utf8')) as T;
}

/** Parse the accepted `SHA256SUMS` file into a path to digest map. */
export function parseSha256Sums(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const separator = trimmed.indexOf('  ');
    if (separator < 0) continue;
    const digest = trimmed.slice(0, separator).trim();
    const path = trimmed.slice(separator + 2).trim().replace(/^\.\//u, '');
    map.set(path, digest);
  }
  return map;
}

/** List every regular file of a directory tree, relative to the package root. */
function listTree(root: string, directory: string, out: string[], nonRegular: string[]): void {
  for (const name of readdirSync(directory).sort()) {
    const absolute = join(directory, name);
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) {
      nonRegular.push(relative(root, absolute).replace(/\\/gu, '/'));
      continue;
    }
    if (stat.isDirectory()) {
      listTree(root, absolute, out, nonRegular);
      continue;
    }
    if (!stat.isFile()) {
      nonRegular.push(relative(root, absolute).replace(/\\/gu, '/'));
      continue;
    }
    out.push(relative(root, absolute).replace(/\\/gu, '/'));
  }
}

/**
 * Read every accepted fact and RE-COMPUTE every identity.
 *
 * The `identityChecks` array reports every accepted byte that was hashed: a mismatch is a
 * drift and the caller must stop.
 */
export function readAcceptedDataset(options: { repoRoot?: string } = {}): ElgDatasetFacts {
  const repoRoot = options.repoRoot ?? ELG_REPO_ROOT;
  const arc1Root = resolve(repoRoot, ARC1_ROOT);
  const datasetRoot = resolve(arc1Root, ELG_DATASET_ROOT);

  const calendar = readPackageJson<ElgDatasetCalendar>(arc1Root, `${ELG_DATASET_ROOT}/calendar.json`);
  const membership = readPackageJson<ElgDatasetMembership>(arc1Root, `${ELG_DATASET_ROOT}/group-membership.json`);
  const manifest = readPackageJson<ElgDatasetManifest>(arc1Root, 'data/evidence-dataset-manifest.json');
  const seriesIndex = readPackageJson<{
    transformId: string;
    expectedSeriesCount: number;
    series: (ElgDatasetSeriesIdentity & { provider?: string })[];
  }>(arc1Root, `${ELG_DATASET_ROOT}/series-index.json`);
  const sha256Sums = parseSha256Sums(readFileSync(resolve(arc1Root, 'SHA256SUMS'), 'utf8'));

  // ---- the observed file set versus the accepted manifest -------------------------
  const observedPaths: string[] = [];
  const nonRegular: string[] = [];
  listTree(arc1Root, datasetRoot, observedPaths, nonRegular);

  const manifestPaths = manifest.files.map((file) => file.path);
  const duplicatePaths = manifestPaths.filter((path, index) => manifestPaths.indexOf(path) !== index);
  const manifestPathSet = new Set(manifestPaths);
  const observedPathSet = new Set(observedPaths);
  const missing = manifestPaths.filter((path) => !observedPathSet.has(path));
  const extra = observedPaths.filter((path) => !manifestPathSet.has(path));
  const exactSet: ElgDatasetExactSet = {
    expectedCount: manifestPaths.length,
    observedCount: observedPaths.length,
    missing,
    extra,
    duplicates: [...new Set(duplicatePaths)],
    nonRegular,
    ok:
      missing.length === 0 &&
      extra.length === 0 &&
      duplicatePaths.length === 0 &&
      nonRegular.length === 0 &&
      manifestPaths.length === manifest.fileCount,
  };

  // ---- hash every member of the accepted set from the observed bytes --------------
  const identityChecks: ElgDatasetIdentityCheck[] = [];
  const observedFileDigests: Record<string, string> = {};
  const observedFileBytes: Record<string, number> = {};
  const observedEntries: { path: string; bytes: number; sha256: string }[] = [];
  for (const file of manifest.files) {
    const absolute = resolve(arc1Root, file.path);
    let observedSha256 = 'MISSING';
    let observedBytes = -1;
    try {
      observedSha256 = fileDigest(absolute);
      observedBytes = lstatSync(absolute).size;
    } catch {
      observedSha256 = 'MISSING';
    }
    observedFileDigests[file.path] = observedSha256;
    observedFileBytes[file.path] = observedBytes;
    observedEntries.push({ path: file.path, bytes: observedBytes, sha256: observedSha256 });
    identityChecks.push({
      path: file.path,
      expectedSha256: file.sha256,
      observedSha256,
      ok: observedSha256 === file.sha256,
      source: 'dataset_manifest',
    });
    const fromSums = sha256Sums.get(file.path);
    identityChecks.push({
      path: file.path,
      expectedSha256: fromSums ?? 'ABSENT',
      observedSha256,
      ok: fromSums !== undefined && fromSums === observedSha256,
      source: 'sha256sums',
    });
  }

  // ---- the aggregate dataset hash, recomputed from the observed bytes -------------
  const recomputedEvidenceDatasetHash = canonicalDigest(
    [...observedEntries].sort((left, right) => left.path.localeCompare(right.path)),
  );
  const aggregate: ElgDatasetAggregate = {
    recomputedEvidenceDatasetHash,
    declaredEvidenceDatasetHash: manifest.evidenceDatasetHash,
    ok: recomputedEvidenceDatasetHash === manifest.evidenceDatasetHash,
  };

  // ---- the series -----------------------------------------------------------------
  const tradeStatusCounts = {
    rowCount: 0,
    tradableTrueCount: 0,
    tradableFalseCount: 0,
    tradeabilityStatusCounts: {} as Record<string, number>,
    allowedActionsCounts: {} as Record<string, number>,
    unobservedRowCount: 0,
    zeroVolumeRowCount: 0,
  };
  const symbolDates: Record<string, readonly string[]> = {};
  const series: ElgDatasetSeriesIdentity[] = [];

  for (const entry of seriesIndex.series) {
    const absolute = resolve(arc1Root, entry.path);
    const parsed = JSON.parse(readFileSync(absolute, 'utf8')) as {
      rows: (ElgDatasetSeriesRow & { provider?: string })[];
    };
    const dates: string[] = [];
    let previous: string | null = null;
    let strictlyIncreasing = true;
    const providers = new Set<string>();
    for (const row of parsed.rows) {
      dates.push(row.date);
      if (previous !== null && row.date <= previous) strictlyIncreasing = false;
      previous = row.date;
      if (row.provider !== undefined) providers.add(row.provider);
      tradeStatusCounts.rowCount += 1;
      if (row.isTradable) tradeStatusCounts.tradableTrueCount += 1;
      else tradeStatusCounts.tradableFalseCount += 1;
      tradeStatusCounts.tradeabilityStatusCounts[row.tradeabilityStatus] =
        (tradeStatusCounts.tradeabilityStatusCounts[row.tradeabilityStatus] ?? 0) + 1;
      const actionKey = row.allowedActions.join('+');
      tradeStatusCounts.allowedActionsCounts[actionKey] = (tradeStatusCounts.allowedActionsCounts[actionKey] ?? 0) + 1;
      if (!row.isObserved) tradeStatusCounts.unobservedRowCount += 1;
      if (row.volume === 0) tradeStatusCounts.zeroVolumeRowCount += 1;
    }
    const known = symbolDates[entry.symbol];
    if (known === undefined) {
      symbolDates[entry.symbol] = dates;
    } else if (known.join('\n') !== dates.join('\n')) {
      throw new Error(`the raw and qfq series of ${entry.symbol} do not share the same observation dates`);
    }
    if (strictlyIncreasing !== entry.strictlyIncreasingUniqueDates) {
      throw new Error(`the series ${entry.path} does not match the date monotonicity the index claims`);
    }
    series.push({
      symbol: entry.symbol,
      adjustType: entry.adjustType,
      path: entry.path,
      sha256: entry.sha256,
      bytes: entry.bytes,
      rowCount: entry.rowCount,
      firstObservedDate: entry.firstObservedDate,
      lastObservedDate: entry.lastObservedDate,
      strictlyIncreasingUniqueDates: entry.strictlyIncreasingUniqueDates,
      upstreamSourcePath: entry.upstreamSourcePath,
      upstreamSourceSha256: entry.upstreamSourceSha256,
      transformId: entry.transformId,
      provider: providers.size === 1 ? [...providers][0]! : [...providers].sort().join('+'),
    });
  }

  // ---- the company actions --------------------------------------------------------
  const companyActions = readPackageJson<{
    intervalCount: number;
    intervals: readonly {
      symbol: string;
      queryStatus: string;
      grade: string;
      eventCount: number;
      eventSetSha256: string;
    }[];
    eventCount: number;
    events: readonly {
      symbol: string;
      eventDate: string;
      cashDeltaPerShare: number;
      quantityDeltaPerShare: number;
      receivableDeltaPerShare: number;
      liabilityDeltaPerShare: number;
    }[];
  }>(arc1Root, `${ELG_DATASET_ROOT}/company-actions.json`);

  const queryStatusGradeCounts: Record<string, number> = {};
  for (const interval of companyActions.intervals) {
    const key = `${interval.queryStatus}|${interval.grade}`;
    queryStatusGradeCounts[key] = (queryStatusGradeCounts[key] ?? 0) + 1;
  }
  const eventDates = companyActions.events.map((event) => event.eventDate).sort();

  const feeVersions = readPackageJson<{ feeVersions: readonly unknown[]; uIntervals: readonly string[] }>(
    arc1Root,
    `${ELG_DATASET_ROOT}/fee-versions.json`,
  );
  const ruleVersions = readPackageJson<{ ruleVersions: readonly unknown[]; uIntervals: readonly string[] }>(
    arc1Root,
    `${ELG_DATASET_ROOT}/rule-versions.json`,
  );

  // ---- the diagnostic benchmark ----------------------------------------------------
  const benchmark = readPackageJson<{
    symbol: string;
    adjustType: string;
    rows: readonly {
      date: string;
      provider: string;
      isTradable: boolean;
      tradeabilityStatus: string;
      allowedActions: readonly string[];
    }[];
  }>(arc1Root, `${ELG_DATASET_ROOT}/benchmark.json`);
  const benchmarkPath = `${ELG_DATASET_ROOT}/benchmark.json`;
  const benchmarkRows = benchmark.rows;
  const benchmarkProviders = [...new Set(benchmarkRows.map((row) => row.provider).filter((provider) => provider.length > 0))].sort();
  if (benchmarkProviders.length !== 1) {
    throw new ElgE0InputDrift(
      'ELG_E0_BENCHMARK_PROVIDER_AMBIGUOUS',
      `the accepted benchmark rows name ${benchmarkProviders.length} distinct non-empty providers`,
      { providers: benchmarkProviders },
    );
  }

  // ---- the acquisition evidence -----------------------------------------------------
  const ledgerText = readFileSync(resolve(arc1Root, 'evidence/acquisition-ledger.jsonl'), 'utf8');
  const ledgerEntries = ledgerText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const acquisitionEntries: ElgAcquisitionEntry[] = ledgerEntries.map((entry) => ({
    requestId: String(entry['requestId']),
    method: String(entry['method']),
    host: String(entry['host']),
    startedAt: String(entry['startedAt']),
    completedAt: String(entry['completedAt']),
    rawEvidencePath: String(entry['rawEvidencePath']),
    rawEvidenceSha256: String(entry['rawEvidenceSha256']),
    status: Number(entry['status']),
    discovery: entry['discovery'] === true,
  }));
  const hosts: Record<string, number> = {};
  for (const entry of acquisitionEntries) hosts[entry.host] = (hosts[entry.host] ?? 0) + 1;
  const rawEvidenceMissing: string[] = [];
  let rawEvidenceRecomputedCount = 0;
  for (const entry of acquisitionEntries) {
    const absolute = resolve(arc1Root, entry.rawEvidencePath);
    let observed = 'MISSING';
    try {
      observed = fileDigest(absolute);
    } catch {
      observed = 'MISSING';
    }
    identityChecks.push({
      path: entry.rawEvidencePath,
      expectedSha256: entry.rawEvidenceSha256,
      observedSha256: observed,
      ok: observed === entry.rawEvidenceSha256,
      source: 'pinned_input',
    });
    if (observed === entry.rawEvidenceSha256) rawEvidenceRecomputedCount += 1;
    else rawEvidenceMissing.push(entry.rawEvidencePath);
  }
  const startedAts = acquisitionEntries.map((entry) => entry.startedAt).sort();
  const completedAts = acquisitionEntries.map((entry) => entry.completedAt).sort();
  const acquisition: ElgAcquisitionEvidence = {
    entryCount: acquisitionEntries.length,
    rawEvidenceFileCount: acquisitionEntries.length,
    rawEvidenceRecomputedCount,
    rawEvidenceMissing,
    hosts,
    firstStartedAt: startedAts[0] ?? '',
    lastCompletedAt: completedAts[completedAts.length - 1] ?? '',
    ledgerSha256: fileDigest(resolve(arc1Root, 'evidence/acquisition-ledger.jsonl')),
    ok: rawEvidenceMissing.length === 0 && acquisitionEntries.length > 0,
  };

  return {
    datasetRoot: ELG_DATASET_ROOT,
    calendar,
    membership,
    manifest,
    series,
    symbolDates,
    tradeStatusCounts,
    companyActionCounts: {
      intervalCount: companyActions.intervalCount,
      intervalSymbolCount: new Set(companyActions.intervals.map((interval) => interval.symbol)).size,
      queryStatusGradeCounts,
      eventCount: companyActions.eventCount,
      eventSymbolCount: new Set(companyActions.events.map((event) => event.symbol)).size,
      eventsWithCashDelta: companyActions.events.filter((event) => event.cashDeltaPerShare !== 0).length,
      eventsWithQuantityDelta: companyActions.events.filter((event) => event.quantityDeltaPerShare !== 0).length,
      eventsWithReceivableDelta: companyActions.events.filter((event) => event.receivableDeltaPerShare !== 0).length,
      eventsWithLiabilityDelta: companyActions.events.filter((event) => event.liabilityDeltaPerShare !== 0).length,
      firstEventDate: eventDates[0] ?? '',
      lastEventDate: eventDates[eventDates.length - 1] ?? '',
      eventSetSha256: fileDigest(resolve(datasetRoot, 'company-actions.json')),
    },
    feeVersions: { versionCount: feeVersions.feeVersions.length, uIntervals: feeVersions.uIntervals },
    ruleVersions: { versionCount: ruleVersions.ruleVersions.length, uIntervals: ruleVersions.uIntervals },
    benchmarkP0: {
      symbol: benchmark.symbol,
      provider: benchmarkProviders[0]!,
      adjustType: benchmark.adjustType,
      rowCount: benchmarkRows.length,
      firstDate: benchmarkRows[0]?.date ?? '',
      lastDate: benchmarkRows[benchmarkRows.length - 1]?.date ?? '',
      relativePath: benchmarkPath,
      sha256: fileDigest(resolve(arc1Root, benchmarkPath)),
      tradeabilityStatus: benchmarkRows[0]?.tradeabilityStatus ?? 'unknown',
      allowedActions: benchmarkRows[0]?.allowedActions ?? [],
    },
    identityChecks,
    exactSet,
    aggregate,
    acquisition,
    acquisitionEntries,
    observedFileDigests,
    observedFileBytes,
  };
}
