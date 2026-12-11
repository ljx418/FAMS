/** Finite synthetic capacity catalog. Full manifests use the same actual adapter path. */
import { createHash } from 'node:crypto';
import { Phase41DatasetManifest } from './manifest.js';
import { admitPhase41StreamDataset, streamPhase41Dataset } from './streaming.js';
import { loadPhase41Authority } from './authority.js';
import { ELG_PHASE41_ATTEMPT, ELG_PHASE41_MODEL_ID, ELG_PHASE41_REQUIRED_AXES } from './constants.js';
import { buildPhase41FixtureRulesBytes, phase41FixtureRowCount } from './fixtures.js';
import { PHASE41_SESSION_AXES } from './shard-stream.js';

const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
export function phase41CapacitySessions(count: number): string[] {
  const result: string[] = [], cursor = new Date('2026-01-05T00:00:00Z');
  while (result.length < count) {
    if (cursor.getUTCDay() > 0 && cursor.getUTCDay() < 6) result.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}
export interface Phase41CapacityShards {
  readonly manifest: Phase41DatasetManifest;
  readonly shardLines: ReadonlyMap<string, () => Generator<string>>;
  readonly totalBytes: number;
  readonly totalRows: number;
}
export function generatePhase41CapacityShards(options: {
  readonly symbolCount: number; readonly sessionCount: number; readonly shardsPerAxis: number;
  readonly partition?: (axis: string, shardIndex: number) => readonly [number, number];
}): Phase41CapacityShards {
  if (![32, 50, 5000].includes(options.symbolCount) || !Number.isSafeInteger(options.sessionCount)
      || options.sessionCount < 2 || options.sessionCount > 161 || !Number.isSafeInteger(options.shardsPerAxis)
      || options.shardsPerAxis < 1 || options.shardsPerAxis > 16) throw new Error('PHASE41_CAPACITY_PROFILE_REFUSED');
  const authority = loadPhase41Authority();
  const sessions = phase41CapacitySessions(options.sessionCount), last = sessions.at(-1)!;
  const decision = sessions.at(-2)!;
  const universeRef = `synthetic|phase41-capacity|universe-${options.symbolCount}`;
  const metadata = new Map<string, { axis: string; bytes: Buffer }>();
  const add = (path: string, axis: string, value: unknown): void => { metadata.set(path, { axis, bytes: Buffer.from(JSON.stringify(value) + '\n') }); };
  add('capacity/parent-set.json', 'PIT_PARENT_SET', { schemaVersion: 'fams.elg.phase41.listing-registry.v1',
    episodes: Array.from({ length: options.symbolCount }, (_, index) => ({
      exchange: index % 3 === 0 ? 'SZSE' : 'SSE', code: `S${String(index).padStart(6, '0')}`,
      episodeId: 'E1', listingEffectiveDate: sessions[0], delistingEffectiveDate: null,
      delistingStatus: 'CONFIRMED_STILL_LISTED', evidenceRef: universeRef })) });
  add('capacity/calendar.json', 'CONFIRMED_CALENDAR', { schemaVersion: 'fams.elg.phase41.calendar.v1', sessions,
    decisionDate: decision, executionDate: last, sourceRef: 'synthetic|phase41-capacity|calendar',
    version: 'phase41-capacity-v1', retrievedAt: '2027-01-01T00:00:00Z' });
  metadata.set('capacity/date-rules.json', { axis: 'DATE_RULES', bytes: buildPhase41FixtureRulesBytes() });
  add('capacity/company-actions.json', 'CORPORATE_ACTIONS', { schemaVersion: 'fams.elg.phase41.company-actions.v1', actions: [] });
  for (const [axis, code, schema] of [['P0_SIGNAL', 'P0', 'p0-signal'], ['B0_COMPARISON', 'B0', 'b0-comparison'],
    ['B1_COMPARISON', 'B1', 'b1-comparison']] as const) {
    add(`capacity/${code}.json`, axis, { schemaVersion: `fams.elg.phase41.${schema}.v1`, rows: sessions.map((sessionDate, index) => ({
      sessionDate, close: 3000 + index, sourceRef: `synthetic|phase41-capacity|${code}`, version: 'phase41-capacity-v1',
      availableAt: `${sessionDate}T07:00:00Z`, retrievedAt: '2027-01-01T00:00:00Z', quality: 'A', unknownReason: null })) });
  }
  const shardLines = new Map<string, () => Generator<string>>();
  const shards: { path: string; axis: string; byteLength: number; sha256: string; rowCount: number }[] = [];
  for (const [path, entry] of metadata) {
    shards.push({ path, axis: entry.axis, byteLength: entry.bytes.length, sha256: sha(entry.bytes), rowCount: phase41FixtureRowCount(path, entry.bytes) });
    shardLines.set(path, function* () { yield entry.bytes.toString('utf8'); });
  }
  for (const axis of PHASE41_SESSION_AXES) {
    for (let part = 0; part < options.shardsPerAxis; part += 1) {
      const [from, to] = options.partition?.(axis, part) ?? [
        Math.floor(options.symbolCount * part / options.shardsPerAxis), Math.floor(options.symbolCount * (part + 1) / options.shardsPerAxis)];
      if (from < 0 || to > options.symbolCount || from > to) throw new Error('PHASE41_CAPACITY_PARTITION_REFUSED');
      const path = `capacity/${axis}/${String(part).padStart(3, '0')}.jsonl`;
      const factory = function* (): Generator<string> {
        for (let dateIndex = 0; dateIndex < sessions.length; dateIndex += 1) {
          for (let member = from; member < to; member += 1) {
            const sessionDate = sessions[dateIndex]!;
            const close = 2000 + dateIndex * 5 + member % 17;
            const previous = dateIndex === 0 ? close : close - 5;
            const envelope = { sessionDate, symbol: `S${String(member).padStart(6, '0')}`, exchange: member % 3 === 0 ? 'SZSE' : 'SSE',
              episodeId: 'E1', axis, sourceRef: `synthetic|phase41-capacity|${axis}`, version: 'phase41-capacity-v1',
              effectiveFrom: sessionDate, effectiveTo: null, availableAt: `${sessionDate}T07:00:00Z`,
              availableAtUncertainty: null, retrievedAt: '2027-01-01T00:00:00Z', quality: 'A', unknownReason: null };
            let payload: Record<string, unknown>;
            switch (axis) {
              case 'INDUSTRY_CLASSIFICATION': payload = { groupId: `G${String(member % 4 + 1).padStart(2, '0')}` }; break;
              case 'QFQ_CLOSE': payload = { openFen: previous, highFen: close + 5, lowFen: previous - 5, closeFen: close }; break;
              case 'RAW_CLOSE': payload = { openFen: previous, highFen: close + 5, lowFen: previous - 5, closeFen: close, volume: 1_000_000, volumeUnit: 'SHARE' }; break;
              case 'LISTING_STATUS': payload = { isListed: true, isDelisted: false, board: 'MAIN' }; break;
              case 'ST_FLAG': payload = { isSt: false }; break;
              case 'HALT_FLAG': payload = { isSuspended: false }; break;
              case 'PRICE_LIMIT': payload = { upperLimitFen: Math.round(previous * 1.1), lowerLimitFen: Math.round(previous * 0.9), hasPriceLimit: true }; break;
            }
            yield JSON.stringify({ ...envelope, ...payload }) + '\n';
          }
        }
      };
      shardLines.set(path, factory);
      const hash = createHash('sha256'); let bytes = 0, rows = 0;
      for (const line of factory()) { hash.update(line); bytes += Buffer.byteLength(line); rows += 1; }
      shards.push({ path, axis, byteLength: bytes, rowCount: rows, sha256: hash.digest('hex') });
    }
  }
  const registry = shards.find(row => row.axis === 'PIT_PARENT_SET')!;
  const ruleRef = 'synthetic|phase41-fixture|date-rules.v1';
  const manifest: Phase41DatasetManifest = {
    schemaVersion: 'fams.elg.phase41.dataset-manifest.v1', researchVersion: 'elg.formal-pit-sector13.v1', modelId: ELG_PHASE41_MODEL_ID,
    stageId: 'PHASE41-HISTORICAL-ADAPTER', attempt: ELG_PHASE41_ATTEMPT, exposureLevel: 'SYNTHETIC_ENGINEERING',
    authorityBinding: { activationSha256: authority.activationSha256, contractSha256: authority.contractSha256, inputManifestSha256: authority.inputManifestSha256 },
    calendar: { decisionDate: decision, executionDate: last, signalCutoff: `${decision}T09:00:00Z`, sessions,
      sessionsSha256: sha(sessions.join('\n') + '\n') }, axes: [...ELG_PHASE41_REQUIRED_AXES], financialConsumptionFields: [],
    parentSet: { listingEpisodeRegistryPath: registry.path, listingEpisodeRegistrySha256: registry.sha256,
      evidenceRefs: [{ kind: 'SYNTHETIC_LISTING_EVIDENCE', path: universeRef, sha256: sha(universeRef) }] },
    trustedRuleRefs: [{ kind: 'SYNTHETIC_DATE_RULES', path: ruleRef, sha256: sha(ruleRef) }],
    shards: shards.sort((a, b) => a.path.localeCompare(b.path)),
  };
  return { manifest, shardLines, totalBytes: shards.reduce((sum, row) => sum + row.byteLength, 0),
    totalRows: shards.reduce((sum, row) => sum + row.rowCount, 0) };
}
export interface Phase41CapacityResult {
  readonly identity: string; readonly admittedFactCount: number; readonly memberCount: number; readonly sessionCount: number;
  readonly residentRowWindow: number; readonly peakRawInputRows: number; readonly totalBytes: number; readonly totalRows: number;
  readonly economicDigest: string; readonly verifiedArmCount: number; readonly maxRssKiB: number;
}
export function runPhase41CapacityProof(options: { readonly symbolCount: number; readonly sessionCount: number; readonly shardsPerAxis: number }): {
  readonly primary: Phase41CapacityResult; readonly alternate: Phase41CapacityResult; readonly identityStable: boolean;
  readonly rowCountStable: boolean; readonly totalBytes: number;
} {
  const run = (parts: number): Phase41CapacityResult => {
    const source = generatePhase41CapacityShards({ ...options, shardsPerAxis: parts });
    const result = streamPhase41Dataset(source);
    return { ...result, identity: result.canonicalFactIdentity, totalBytes: source.totalBytes, totalRows: source.totalRows };
  };
  const primary = run(options.shardsPerAxis), alternate = run(Math.max(1, options.shardsPerAxis - 1));
  return { primary, alternate, identityStable: primary.identity === alternate.identity && primary.economicDigest === alternate.economicDigest,
    rowCountStable: primary.admittedFactCount === alternate.admittedFactCount,
    totalBytes: primary.totalBytes + alternate.totalBytes };
}
export function phase41CapacityDropControl(options: { readonly symbolCount: number; readonly sessionCount: number }): {
  readonly identityMoved: boolean; readonly droppedRowCount: number;
} {
  const source = generatePhase41CapacityShards({ ...options, shardsPerAxis: 1 });
  admitPhase41StreamDataset(source);
  const streams = new Map(source.shardLines);
  const path = source.manifest.shards.find(row => row.axis === 'QFQ_CLOSE')!.path;
  const factory = streams.get(path)!;
  streams.set(path, function* () { let first = true; for (const line of factory()) { if (first) { first = false; continue; } yield line; } });
  try { admitPhase41StreamDataset({ manifest: source.manifest, shardLines: streams }); }
  catch (error) { if (/axis_incomplete|bytes\/row count\/hash|signed/.test(String(error))) return { identityMoved: true, droppedRowCount: 1 }; throw error; }
  throw new Error('PHASE41_CAPACITY_DROP_NOT_REFUSED');
}
