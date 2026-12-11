/**
 * ELG-PHASE41 — the dataset admission of the new model.
 *
 * The dataset is the ONLY way facts enter the adapter, and the admission is STRICT:
 *
 *   1. the manifest is read with the strict reader (no duplicate key, no trailing content);
 *   2. the manifest must carry the TRUSTED authority binding of the current attempt;
 *   3. the exposure level must be the engineering level; a REAL_FORMAL package is refused
 *      BEFORE any fact is read, because this attempt has no formal run receipt;
 *   4. every physical shard is bound to the manifest by byte length, SHA-256, row count and
 *      axis, and every one of the fourteen required axes must be covered;
 *   5. every per-session axis must cover EXACTLY the parent set of that session, which is
 *      derived from the INDEPENDENT listing-episode registry — never from the bars;
 *   6. every fact must carry its source reference, its version, its applicable interval,
 *      its source-backed availability, its retrieval time and its quality; an unknown or a
 *      late fact blocks the boundary instead of being dropped.
 *
 * The CANONICAL FACT IDENTITY is computed from the canonical rows and not from the shard
 * digests, so two different shard layouts of the same facts carry the same identity.
 */

import { createHash } from 'node:crypto';
import { e3CanonicalDigest } from '../shared-v3/canonical.js';
import { loadPhase41Authority } from './authority.js';
import { phase41RealInputHashes } from './qualification.js';
import { PHASE41_FIXTURE_SYMBOLS, buildPhase41FixtureRules, buildPhase41FixtureActions } from './fixtures.js';
import { assertPhase41ShardSourceSet, createPhase41SessionReader, Phase41ShardLines, PHASE41_SESSION_AXES } from './shard-stream.js';

import {
  ELG_PHASE41_EXPOSURE_SYNTHETIC,
  ELG_PHASE41_REQUIRED_AXES,
} from './constants.js';
import {
  Phase41DatasetManifest,
  assertPhase41AuthorityBinding,
  parsePhase41DatasetManifest,
} from './manifest.js';
import {
  Phase41ComparisonRow,
  Phase41FactRow,
  parsePhase41ComparisonShard,
} from './axes.js';
import { readPhase41StrictJson } from './strict-json.js';
import { Phase41DateRule, parsePhase41DateRules } from './date-rules.js';
import {
  Phase41ListingEpisode,
  derivePhase41ParentSet,
  phase41EpisodeKey,
} from './parent-set.js';

/** The refusal of the dataset admission. */
export class Phase41DatasetError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_DATASET_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41DatasetError';
  }
}

// Admission is a capability, never a caller-supplied label or digest. The immutable
// view does not expose the backing Map, including through Map.prototype mutators.
const admittedDatasets = new WeakSet<object>();
function immutableView<T>(value: T): T {
  if (value !== null && typeof value === 'object' && Object.isFrozen(value)) return value;
  if (value instanceof Map) {
    const backing = new Map([...value].map(([key, item]) => [key, immutableView(item)]));
    const view: ReadonlyMap<unknown, unknown> = Object.freeze({
      get size() { return backing.size; },
      get: (key: unknown) => backing.get(key),
      has: (key: unknown) => backing.has(key),
      entries: () => backing.entries(),
      keys: () => backing.keys(),
      values: () => backing.values(),
      [Symbol.iterator]: () => backing[Symbol.iterator](),
      forEach: (callback: (item: unknown, key: unknown, map: ReadonlyMap<unknown, unknown>) => void, thisArg?: unknown) =>
        backing.forEach((item, key) => callback.call(thisArg, item, key, view)),
    });
    return view as T;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) value[index] = immutableView(value[index]);
    return Object.freeze(value) as T;
  }
  if (value !== null && typeof value === 'object') {
    const owned = value as Record<string, unknown>;
    for (const key of Object.keys(owned)) owned[key] = immutableView(owned[key]);
    return Object.freeze(value);
  }
  return value;
}

export function assertPhase41AdmittedDataset(dataset: Phase41Dataset): void {
  if (!admittedDatasets.has(dataset)) {
    throw new Phase41DatasetError('unadmitted_dataset', 'pipeline requires the actual immutable result of trusted admission');
  }
}

/** One admitted fact of one session and one security. */
export interface Phase41AdmittedFact {
  readonly sessionDate: string;
  /** the member key: the exchange, the code and the listing episode */
  readonly memberKey: string;
  readonly exchange: string;
  readonly board: string;
  readonly qfqOpenFen: number;
  readonly qfqHighFen: number;
  readonly qfqLowFen: number;
  readonly qfqCloseFen: number;
  readonly rawOpenFen: number;
  readonly rawHighFen: number;
  readonly rawLowFen: number;
  readonly rawCloseFen: number;
  readonly volume: number;
  readonly groupId: string | null;
  readonly isSt: boolean;
  readonly isSuspended: boolean;
  readonly upperLimitFen: number;
  readonly lowerLimitFen: number;
  readonly hasPriceLimit: boolean;
  /** the source references of every axis that carried this fact */
  readonly sourceRefs: readonly string[];
  /** the latest source-backed availability of the axes of this fact */
  readonly availableAt: string | null;
  readonly quality: string;
}

/** The complete dataset of the adapter. */
export interface Phase41Dataset {
  readonly manifest: Phase41DatasetManifest;
  readonly episodes: readonly Phase41ListingEpisode[];
  readonly factsBySession: ReadonlyMap<string, readonly Phase41AdmittedFact[]>;
  readonly p0Close: readonly (number | null)[];
  readonly b0Close: readonly (number | null)[];
  readonly b1Close: readonly (number | null)[];
  readonly rules: readonly Phase41DateRule[];
  readonly actions: readonly Phase41CompanyAction[];
  /** the layout independent identity of the canonical facts */
  readonly canonicalFactIdentity: string;
  /** the canonical row count of the admitted facts */
  readonly admittedFactCount: number;
  readonly inputStreamStatistics: { readonly verifiedStreamShards: number; readonly peakRawInputRows: number; readonly rawInputResidentSessions: number };
}

/** The axis of every shard path of the fixture layout. */
const AXIS_OF_SHARD: Readonly<Record<string, string>> = Object.freeze({
  'axis/parent-set.json': 'PIT_PARENT_SET',
  'axis/calendar.json': 'CONFIRMED_CALENDAR',
  'axis/industry.jsonl': 'INDUSTRY_CLASSIFICATION',
  'axis/qfq-close.jsonl': 'QFQ_CLOSE',
  'axis/raw-close.jsonl': 'RAW_CLOSE',
  'axis/listing-status.jsonl': 'LISTING_STATUS',
  'axis/st-flag.jsonl': 'ST_FLAG',
  'axis/halt-flag.jsonl': 'HALT_FLAG',
  'axis/price-limit.jsonl': 'PRICE_LIMIT',
  'axis/date-rules.json': 'DATE_RULES',
  'axis/company-actions.json': 'CORPORATE_ACTIONS',
  'axis/p0-signal.json': 'P0_SIGNAL',
  'axis/b0-comparison.json': 'B0_COMPARISON',
  'axis/b1-comparison.json': 'B1_COMPARISON',
});

function closedRecord(record: Record<string, unknown>, keys: readonly string[], at: string): void {
  if (Object.keys(record).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(record, key))) {
    throw new Phase41DatasetError('closed_shape', `${at} has missing/unknown fields`);
  }
}
function validDate(value: string, at: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`))
      || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new Phase41DatasetError('invalid_date', `${at}: ${value}`);
  }
  return value;
}

/** Parse the listing-episode registry. */
function parseRegistry(text: string): Phase41ListingEpisode[] {
  const parsed = readPhase41StrictJson(text).value;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Phase41DatasetError('registry_shape', 'the listing registry is not an object');
  }
  const record = parsed as Record<string, unknown>;
  closedRecord(record, ['schemaVersion', 'episodes'], 'registry');
  if (record.schemaVersion !== 'fams.elg.phase41.listing-registry.v1') {
    throw new Phase41DatasetError('registry_schema', String(record.schemaVersion));
  }
  const episodes = record.episodes;
  if (!Array.isArray(episodes)) {
    throw new Phase41DatasetError('registry_shape', 'the listing registry carries no episode list');
  }
  return episodes.map((entry, index) => {
    const at = `listing-registry.episodes[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Phase41DatasetError('registry_shape', `${at} is not an object`);
    }
    const row = entry as Record<string, unknown>;
    closedRecord(row, ['exchange', 'code', 'episodeId', 'listingEffectiveDate', 'delistingEffectiveDate',
      'delistingStatus', 'evidenceRef'], at);
    const textField = (key: string): string => {
      const value = row[key];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Phase41DatasetError('registry_shape', `${at}.${key} is not a non-empty text`);
      }
      return value;
    };
    const delistingEffectiveDate = row.delistingEffectiveDate;
    if (delistingEffectiveDate !== null && typeof delistingEffectiveDate !== 'string') {
      throw new Phase41DatasetError('registry_shape', `${at}.delistingEffectiveDate is neither null nor a text`);
    }
    const delistingStatus = textField('delistingStatus');
    if (
      delistingStatus !== 'CONFIRMED_DATE' &&
      delistingStatus !== 'CONFIRMED_STILL_LISTED' &&
      delistingStatus !== 'UNKNOWN'
    ) {
      throw new Phase41DatasetError('registry_shape', `${at}.delistingStatus is unknown`);
    }
    const exchange = textField('exchange');
    const listingDate = validDate(textField('listingEffectiveDate'), `${at}.listingEffectiveDate`);
    if (exchange !== 'SSE' && exchange !== 'SZSE') throw new Phase41DatasetError('registry_exchange', exchange);
    if (typeof delistingEffectiveDate === 'string') {
      validDate(delistingEffectiveDate, `${at}.delistingEffectiveDate`);
      if (delistingEffectiveDate <= listingDate) throw new Phase41DatasetError('registry_interval', at);
    }
    if ((delistingStatus === 'CONFIRMED_DATE' && delistingEffectiveDate === null)
        || (delistingStatus === 'CONFIRMED_STILL_LISTED' && delistingEffectiveDate !== null)) {
      throw new Phase41DatasetError('registry_end_status', at);
    }
    return {
      exchange,
      code: textField('code'),
      episodeId: textField('episodeId'),
      listingEffectiveDate: listingDate,
      delistingEffectiveDate: delistingEffectiveDate as string | null,
      delistingStatus,
      evidenceRef: textField('evidenceRef'),
    };
  });
}

/** Parse the calendar shard and cross-check it with the manifest. */
function parseCalendar(text: string, manifest: Phase41DatasetManifest): readonly string[] {
  const parsed = readPhase41StrictJson(text).value;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Phase41DatasetError('calendar_shape', 'the calendar shard is not an object');
  }
  const record = parsed as Record<string, unknown>;
  closedRecord(record, ['schemaVersion', 'sessions', 'decisionDate', 'executionDate', 'sourceRef', 'version', 'retrievedAt'], 'calendar');
  if (record.schemaVersion !== 'fams.elg.phase41.calendar.v1'
      || typeof record.sourceRef !== 'string' || record.sourceRef.length === 0
      || typeof record.version !== 'string' || record.version.length === 0
      || typeof record.retrievedAt !== 'string' || !Number.isFinite(Date.parse(record.retrievedAt))) {
    throw new Phase41DatasetError('calendar_evidence', 'calendar schema/evidence missing');
  }
  const sessions = record.sessions;
  if (!Array.isArray(sessions) || sessions.some((entry) => typeof entry !== 'string')) {
    throw new Phase41DatasetError('calendar_shape', 'the calendar shard carries no session list');
  }
  const list = sessions as string[];
  for (const date of list) validDate(date, 'calendar session');
  if (list.length !== manifest.calendar.sessions.length) {
    throw new Phase41DatasetError(
      'calendar_mismatch',
      `the calendar shard carries ${list.length} sessions instead of ${manifest.calendar.sessions.length}`,
    );
  }
  for (let index = 0; index < list.length; index += 1) {
    if (list[index] !== manifest.calendar.sessions[index]) {
      throw new Phase41DatasetError(
        'calendar_mismatch',
        `the calendar shard carries ${String(list[index])} at ${index} instead of ${String(manifest.calendar.sessions[index])}`,
      );
    }
  }
  if (record.decisionDate !== manifest.calendar.decisionDate) {
    throw new Phase41DatasetError('calendar_mismatch', 'the calendar shard carries another decision date');
  }
  if (record.executionDate !== manifest.calendar.executionDate) {
    throw new Phase41DatasetError('calendar_mismatch', 'the calendar shard carries another execution date');
  }
  return list;
}

/** The comparison series of one benchmark axis. */
function parseComparison(text: string, at: string): Phase41ComparisonRow[] {
  return parsePhase41ComparisonShard(text, at);
}

/** One admitted company action. */
export interface Phase41CompanyAction {
  readonly actionId: string;
  readonly factId: string;
  readonly factSha256: string;
  readonly symbol: string;
  readonly actionType: 'CASH_DIVIDEND' | 'STOCK_DIVIDEND' | 'SPLIT';
  readonly announcedAt: string;
  readonly recordDate: string | null;
  readonly exDate: string | null;
  readonly payDate: string | null;
  readonly dividendPerShareFen: number | null;
  readonly shareFactorNumerator: number | null;
  readonly shareFactorDenominator: number | null;
}

/** Parse the corporate action shard. */
function parseActions(text: string): Phase41CompanyAction[] {
  const parsed = readPhase41StrictJson(text).value;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Phase41DatasetError('action_shape', 'the corporate action shard is not an object');
  }
  const root = parsed as Record<string, unknown>;
  closedRecord(root, ['schemaVersion', 'actions'], 'company-actions');
  if (root.schemaVersion !== 'fams.elg.phase41.company-actions.v1') throw new Phase41DatasetError('action_schema', String(root.schemaVersion));
  const actions = root.actions;
  if (!Array.isArray(actions)) {
    throw new Phase41DatasetError('action_shape', 'the corporate action shard carries no action list');
  }
  return actions.map((entry, index) => {
    const at = `company-actions.actions[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Phase41DatasetError('action_shape', `${at} is not an object`);
    }
    const row = entry as Record<string, unknown>;
    closedRecord(row, ['actionId', 'factSha256', 'factId', 'symbol', 'actionType', 'announcedAt',
      'recordDate', 'exDate', 'payDate', 'dividendPerShareFen', 'shareFactorNumerator', 'shareFactorDenominator'], at);
    const textField = (key: string): string => {
      const value = row[key];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Phase41DatasetError('action_shape', `${at}.${key} is not a non-empty text`);
      }
      return value;
    };
    const optionalDate = (key: string): string | null => {
      const value = row[key];
      if (value === null) return null;
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
        throw new Phase41DatasetError('action_shape', `${at}.${key} is neither null nor an ISO date`);
      }
      return validDate(value, `${at}.${key}`);
    };
    const optionalInteger = (key: string): number | null => {
      const value = row[key];
      if (value === null) return null;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Phase41DatasetError('action_shape', `${at}.${key} is neither null nor an integer`);
      }
      return value;
    };
    const actionType = textField('actionType');
    if (actionType !== 'CASH_DIVIDEND' && actionType !== 'STOCK_DIVIDEND' && actionType !== 'SPLIT') {
      throw new Phase41DatasetError('action_shape', `${at}.actionType is unknown`);
    }
    const factSha256 = textField('factSha256');
    if (!/^[0-9a-f]{64}$/u.test(factSha256)) {
      throw new Phase41DatasetError('action_shape', `${at}.factSha256 is not a sha256 digest`);
    }
    if (!Number.isFinite(Date.parse(textField('announcedAt')))) throw new Phase41DatasetError('action_announcement', at);
    if (actionType === 'CASH_DIVIDEND') {
      if (optionalInteger('dividendPerShareFen') === null) throw new Phase41DatasetError('action_cash_unknown', at);
    } else if (!(Number(optionalInteger('shareFactorNumerator')) > 0 && Number(optionalInteger('shareFactorDenominator')) > 0)) {
      throw new Phase41DatasetError('action_share_factor_unknown', at);
    }
    return {
      actionId: textField('actionId'),
      factId: textField('factId'),
      factSha256,
      symbol: textField('symbol'),
      actionType,
      announcedAt: textField('announcedAt'),
      recordDate: optionalDate('recordDate'),
      exDate: optionalDate('exDate'),
      payDate: optionalDate('payDate'),
      dividendPerShareFen: optionalInteger('dividendPerShareFen'),
      shareFactorNumerator: optionalInteger('shareFactorNumerator'),
      shareFactorDenominator: optionalInteger('shareFactorDenominator'),
    };
  });
}

/** The canonical digest of one admitted fact row. */
function canonicalFactDigest(fact: Phase41AdmittedFact): string {
  return createHash('sha256')
    .update(
      [
        fact.sessionDate,
        fact.memberKey,
        fact.qfqOpenFen,
        fact.qfqHighFen,
        fact.qfqLowFen,
        fact.qfqCloseFen,
        fact.rawOpenFen,
        fact.rawHighFen,
        fact.rawLowFen,
        fact.rawCloseFen,
        fact.volume,
        fact.groupId ?? 'UNKNOWN',
        fact.isSt ? '1' : '0',
        fact.isSuspended ? '1' : '0',
        fact.upperLimitFen,
        fact.lowerLimitFen,
        fact.hasPriceLimit ? '1' : '0',
        fact.board,
        fact.availableAt,
        fact.quality,
        JSON.stringify(fact.sourceRefs),
      ].join('|'),
    )
    .digest('hex');
}

/**
 * Build the dataset of the adapter.
 *
 * The function takes the manifest bytes and the physical shard bytes. It never takes a
 * caller-supplied expected digest, a caller-supplied exposure level or a caller-supplied
 * parent set.
 */
export function buildPhase41Dataset(input: {
  readonly manifestBytes: Buffer;
  readonly shardBytes: ReadonlyMap<string, Buffer>;
  readonly shardLines?: Phase41ShardLines;
  readonly authority: {
    readonly activationSha256: string;
    readonly contractSha256: string;
    readonly inputManifestSha256: string;
  };
  readonly forbiddenRealHashes?: readonly string[];
}): Phase41Dataset {
  const manifest = parsePhase41DatasetManifest(input.manifestBytes);
  const trustedAuthority = loadPhase41Authority();

  // HA01: the trusted binding and the exposure level are enforced BEFORE any fact is read.
  assertPhase41AuthorityBinding(manifest, input.authority);
  assertPhase41AuthorityBinding(manifest, trustedAuthority);
  if (manifest.researchVersion !== 'elg.formal-pit-sector13.v1') {
    throw new Phase41DatasetError('research_version', manifest.researchVersion);
  }
  if (manifest.exposureLevel !== ELG_PHASE41_EXPOSURE_SYNTHETIC) {
    throw new Phase41DatasetError(
      'exposure_level',
      `the manifest declares the exposure level ${manifest.exposureLevel}; this attempt has no formal run receipt, so a real package is refused before the producer`,
    );
  }
  if (manifest.attempt !== trustedAuthority.attempt) {
    throw new Phase41DatasetError(
      'attempt',
      `the manifest declares the attempt ${manifest.attempt} instead of ${trustedAuthority.attempt}`,
    );
  }
  if (manifest.stageId !== 'PHASE41-HISTORICAL-ADAPTER') {
    throw new Phase41DatasetError('stage', `the manifest declares the stage ${manifest.stageId}`);
  }
  for (const hash of new Set([...phase41RealInputHashes(), ...(input.forbiddenRealHashes ?? [])])) {
    for (const shard of manifest.shards) {
      if (shard.sha256 === hash) {
        throw new Phase41DatasetError(
          'REAL_INPUT_REL_LABEL',
          `the shard ${shard.path} carries the physical bytes of a promoted real input`,
        );
      }
    }
  }

  // Metadata is checked immediately; every fact stream must validate its EOF
  // before this function can issue the admission capability.
  const streams = input.shardLines ?? new Map();
  assertPhase41ShardSourceSet(manifest, input.shardBytes, streams);
  for (const [path, bytes] of input.shardBytes) {
    const declaration = manifest.shards.find(shard => shard.path === path)!;
    if (bytes.length !== declaration.byteLength
        || createHash('sha256').update(bytes).digest('hex') !== declaration.sha256
        || countRows(path, bytes) !== declaration.rowCount) {
      throw new Phase41DatasetError('shard_admission', `physical bytes/hash/count differ: ${path}`);
    }
  }
  for (const shard of manifest.shards) {
    const expectedAxis = AXIS_OF_SHARD[shard.path];
    if (expectedAxis !== undefined && expectedAxis !== shard.axis) {
      throw new Phase41DatasetError(
        'shard_axis',
        `the shard ${shard.path} carries the axis ${shard.axis} instead of ${expectedAxis}`,
      );
    }
  }

  const bytesOf = (path: string): Buffer => {
    const bytes = input.shardBytes.get(path);
    if (bytes === undefined) {
      throw new Phase41DatasetError('shard_missing', `the shard ${path} was not read`);
    }
    return bytes;
  };
  const axisPaths = (axis: string): string[] => {
    const shards = manifest.shards.filter((candidate) => candidate.axis === axis);
    if (shards.length === 0) {
      throw new Phase41DatasetError('axis_missing', `no shard carries the axis ${axis}`);
    }
    return shards.map(shard => shard.path);
  };
  const axisPath = (axis: string): string => {
    const paths = axisPaths(axis);
    if (paths.length !== 1) throw new Phase41DatasetError('axis_singleton', `${axis} requires exactly one declaration`);
    return paths[0]!;
  };

  const sessions = manifest.calendar.sessions;
  const registryPath = axisPath('PIT_PARENT_SET');
  if (registryPath !== manifest.parentSet.listingEpisodeRegistryPath
      || createHash('sha256').update(bytesOf(registryPath)).digest('hex') !== manifest.parentSet.listingEpisodeRegistrySha256) {
    throw new Phase41DatasetError('registry_binding', 'parent evidence must describe the actual registry bytes');
  }
  const episodes = axisPaths('PIT_PARENT_SET').flatMap(path => parseRegistry(bytesOf(path).toString('utf8')));
  // The engineering universe is derived from the trusted fixture definition, not
  // from the caller's registry, count, digest or surviving bars. REAL remains closed.
  const witnessRef = manifest.parentSet.evidenceRefs;
  const fixtureRef = 'synthetic|phase41-fixture|listing-evidence';
  const ipoRef = 'synthetic|phase41-fixture|known-ipo-80';
  const stockRef = 'synthetic|phase41-fixture|stock-action';
  const witnessPath = witnessRef[0]?.path;
  const capacitySize = witnessPath?.startsWith('synthetic|phase41-capacity|universe-')
    ? Number(witnessPath.slice('synthetic|phase41-capacity|universe-'.length)) : null;
  if (witnessRef.length !== 1 || witnessRef[0]!.kind !== 'SYNTHETIC_LISTING_EVIDENCE'
      || (witnessPath !== fixtureRef && witnessPath !== ipoRef && witnessPath !== stockRef && ![32, 50, 5000].includes(capacitySize ?? -1))
      || witnessRef[0]!.sha256 !== createHash('sha256').update(witnessPath!).digest('hex')) {
    throw new Phase41DatasetError('untrusted_universe_witness', 'engineering profile is not in the trusted finite fixture catalog');
  }
  const capacityProfile = capacitySize !== null;
  const sourceNamespace = capacityProfile ? 'synthetic|phase41-capacity' : 'synthetic|phase41-fixture|axis';
  const sourceVersion = capacityProfile ? 'phase41-capacity-v1' : 'phase41-fixture-v1';
  const expectedEpisodes = capacityProfile
    ? Array.from({ length: capacitySize }, (_, index) => `${index % 3 === 0 ? 'SZSE' : 'SSE'}|S${String(index).padStart(6, '0')}|E1`).sort()
    : PHASE41_FIXTURE_SYMBOLS.map(row => `${row.exchange}|${row.symbol}|E1`).sort();
  const observedEpisodes = episodes.map(phase41EpisodeKey).sort();
  if (JSON.stringify(expectedEpisodes) !== JSON.stringify(observedEpisodes)) {
    throw new Phase41DatasetError('universe_witness_exact_set', 'registry differs from the independently defined engineering universe');
  }
  for (const episode of episodes) {
    const expectedStart = witnessPath === ipoRef && episode.code === '688004' ? sessions[80] : sessions[0];
    if (episode.listingEffectiveDate !== expectedStart || episode.delistingEffectiveDate !== null
        || episode.delistingStatus !== 'CONFIRMED_STILL_LISTED' || episode.evidenceRef !== witnessPath) {
      throw new Phase41DatasetError('universe_interval_witness', 'engineering evidence does not prove this episode interval/as-of window');
    }
  }
  parseCalendar(bytesOf(axisPath('CONFIRMED_CALENDAR')).toString('utf8'), manifest);
  const rules = axisPaths('DATE_RULES').flatMap(path => parsePhase41DateRules(
    (readPhase41StrictJson(bytesOf(path).toString('utf8')).value as { rules?: unknown }).rules, 'date-rules'));
  const canonicalRules = (rows: readonly Phase41DateRule[]) => JSON.stringify([...rows].sort((a, b) => a.ruleId.localeCompare(b.ruleId)));
  const trustedRules = buildPhase41FixtureRules();
  if (canonicalRules(rules) !== canonicalRules(trustedRules)) {
    throw new Phase41DatasetError('untrusted_rule_values', 'rule values differ from their independently trusted engineering source');
  }
  const source = trustedRules[0]!.sourceRef;
  if (manifest.trustedRuleRefs.length !== 1 || manifest.trustedRuleRefs[0]!.kind !== 'SYNTHETIC_DATE_RULES'
      || manifest.trustedRuleRefs[0]!.path !== source.path || manifest.trustedRuleRefs[0]!.sha256 !== source.sha256) {
    throw new Phase41DatasetError('untrusted_rule_reference', 'rule source differs from the trusted source catalog');
  }
  const actions = axisPaths('CORPORATE_ACTIONS').flatMap(path => parseActions(bytesOf(path).toString('utf8')));
  const comparison = (axis: string) => axisPaths(axis).flatMap(path => parseComparison(bytesOf(path).toString('utf8'), axis));
  const expectedActions = capacityProfile ? [] : parseActions(buildPhase41FixtureActions(sessions,
    witnessPath === stockRef ? 'STOCK_ACTION' : 'BASE').toString('utf8'));
  if (e3CanonicalDigest(actions) !== e3CanonicalDigest(expectedActions)) {
    throw new Phase41DatasetError('untrusted_action_source', 'action values/version/availability do not match trusted engineering evidence');
  }
  const p0Rows = comparison('P0_SIGNAL');
  const b0Rows = comparison('B0_COMPARISON');
  const b1Rows = comparison('B1_COMPARISON');

  for (const [code, rows] of [['P0', p0Rows], ['B0', b0Rows], ['B1', b1Rows]] as const) {
    if (rows.length !== sessions.length || new Set(rows.map(row => row.sessionDate)).size !== sessions.length
        || rows.some(row => !sessions.includes(row.sessionDate))) {
      throw new Phase41DatasetError('comparison_exact_set', `${code} must cover every confirmed session exactly once`);
    }
    for (const row of rows) {
      const expectedSource = capacityProfile ? `synthetic|phase41-capacity|${code}` : `synthetic|phase41-fixture|${code}`;
      const consumption = row.sessionDate <= manifest.calendar.decisionDate
        ? Math.min(Date.parse(manifest.calendar.signalCutoff), Date.parse(`${row.sessionDate}T09:00:00Z`))
        : Date.parse(`${row.sessionDate}T09:00:00Z`);
      if (row.quality === 'U' || row.unknownReason !== null || row.availableAt === null
          || Date.parse(row.availableAt) > consumption || row.version !== sourceVersion || row.sourceRef !== expectedSource) {
        throw new Phase41DatasetError('comparison_source_availability', `${code}/${row.sessionDate} is unknown, late or from an untrusted source/version`);
      }
    }
  }

  // ---- the parent set of every session, from the INDEPENDENT registry -------------------
  const parentSet = derivePhase41ParentSet(episodes, sessions);
  if (parentSet.undecidableEpisodes.length > 0) {
    throw new Phase41DatasetError(
      'parent_set_undecidable',
      `the episodes ${parentSet.undecidableEpisodes.slice(0, 8).join(',')} carry an unknown listing interval`,
    );
  }

  const axisNames = [...PHASE41_SESSION_AXES];
  const reader = createPhase41SessionReader(manifest, input.shardBytes, streams);
  // ---- the admission of every session and every member ------------------------------------
  const factsBySession = new Map<string, Phase41AdmittedFact[]>();
  const digestAccumulator = { count: 0, sum: 0n };
  const modulus = 1n << 256n;
  let admittedCount = 0;
  const sharedSourceRefs = Object.freeze(axisNames.map(axis => `${sourceNamespace}|${axis}`).sort());
  try {
  for (const session of sessions) {
    const bucket = reader.rowsForSession(session);
    for (const [axis, rows] of bucket) {
      for (const row of rows.values()) {
        if (row.envelope.version !== sourceVersion
            || row.envelope.sourceRef !== `${sourceNamespace}|${axis}`) {
          throw new Phase41DatasetError('untrusted_fact_source_version', `${axis} has no evidence in the current engineering source context`);
        }
      }
    }
    const members = parentSet.bySession.get(session) ?? [];
    const memberSet = new Set(members);
    const admitted: Phase41AdmittedFact[] = [];
    const observedSymbols = new Set<string>();
    for (const axis of axisNames) {
      for (const row of bucket.get(axis)?.values() ?? []) {
        const key = `${row.envelope.exchange}|${row.envelope.symbol}|${row.envelope.episodeId}`;
        observedSymbols.add(key);
        if (!memberSet.has(key)) {
          throw new Phase41DatasetError(
            'axis_membership',
            `the axis ${axis} carries ${key} at ${session}, which is not a member of the parent set`,
          );
        }
      }
    }
    for (const key of observedSymbols) {
      if (!memberSet.has(key)) {
        throw new Phase41DatasetError(
          'axis_membership',
          `the session ${session} carries ${key}, which is not a member of the parent set`,
        );
      }
    }
    for (const member of members) {
      const parts = member.split('|');
      const exchange = parts[0] as string;
      const rowsOf = (axis: string): Phase41FactRow | undefined => bucket.get(axis)?.get(member);
      const missing = axisNames.filter((axis) => rowsOf(axis) === undefined);
      if (missing.length > 0) {
        throw new Phase41DatasetError(
          'axis_incomplete',
          `the member ${member} has no ${missing.join(',')} fact at ${session}`,
        );
      }
      const qfq = rowsOf('QFQ_CLOSE') as Phase41FactRow;
      const raw = rowsOf('RAW_CLOSE') as Phase41FactRow;
      const industry = rowsOf('INDUSTRY_CLASSIFICATION') as Phase41FactRow;
      const listing = rowsOf('LISTING_STATUS') as Phase41FactRow;
      const st = rowsOf('ST_FLAG') as Phase41FactRow;
      const halt = rowsOf('HALT_FLAG') as Phase41FactRow;
      const limit = rowsOf('PRICE_LIMIT') as Phase41FactRow;
      const all = [qfq, raw, industry, listing, st, halt, limit];
      for (const row of all) {
        if (row.envelope.quality === 'U') {
          throw new Phase41DatasetError(
            'fact_unknown',
            `the axis ${row.envelope.axis} of ${member} at ${session} is unknown: ${String(row.envelope.unknownReason)}`,
          );
        }
        if (row.envelope.effectiveFrom > session) {
          throw new Phase41DatasetError(
            'fact_applicability',
            `the axis ${row.envelope.axis} of ${member} at ${session} is not yet effective`,
          );
        }
        if (
          row.envelope.effectiveTo !== null &&
          session >= row.envelope.effectiveTo
        ) {
          throw new Phase41DatasetError(
            'fact_applicability',
            `the axis ${row.envelope.axis} of ${member} at ${session} is no longer effective`,
          );
        }
        if (row.envelope.availableAt === null) {
          throw new Phase41DatasetError(
            'fact_availability',
            `the axis ${row.envelope.axis} of ${member} at ${session} has no source-backed availability`,
          );
        }
        const consumedAt = row.envelope.axis === 'RAW_CLOSE' || row.envelope.axis === 'QFQ_CLOSE'
          ? (session <= manifest.calendar.decisionDate ? manifest.calendar.signalCutoff : `${session}T09:00:00Z`)
          : `${session}T09:00:00Z`;
        if (Date.parse(row.envelope.availableAt) > Date.parse(consumedAt)) {
          throw new Phase41DatasetError('fact_late', `${member} ${row.envelope.axis} was not available by ${consumedAt}`);
        }
      }
      if (industry.payload.groupId === null) {
        throw new Phase41DatasetError(
          'classification_unknown',
          `the member ${member} has no classification at ${session}; the complete boundary is refused`,
        );
      }
      if (limit.payload.hasPriceLimit !== true) {
        throw new Phase41DatasetError('MODEL_INCOMPATIBLE', 'the inherited reservation model cannot execute a no-price-limit market session');
      }
      const sourceRefs = sharedSourceRefs;
      const availableAt = all
        .map((row) => row.envelope.availableAt as string)
        .sort()
        .pop() as string;
      const fact: Phase41AdmittedFact = {
        sessionDate: session,
        memberKey: member,
        exchange,
        board: listing.payload.board as string,
        qfqOpenFen: qfq.payload.qfqOpenFen as number,
        qfqHighFen: qfq.payload.qfqHighFen as number,
        qfqLowFen: qfq.payload.qfqLowFen as number,
        qfqCloseFen: qfq.payload.qfqCloseFen as number,
        rawOpenFen: raw.payload.rawOpenFen as number,
        rawHighFen: raw.payload.rawHighFen as number,
        rawLowFen: raw.payload.rawLowFen as number,
        rawCloseFen: raw.payload.rawCloseFen as number,
        volume: raw.payload.volume as number,
        groupId: industry.payload.groupId,
        isSt: st.payload.isSt === true,
        isSuspended: halt.payload.isSuspended === true,
        upperLimitFen: limit.payload.upperLimitFen as number,
        lowerLimitFen: limit.payload.lowerLimitFen as number,
        hasPriceLimit: limit.payload.hasPriceLimit === true,
        sourceRefs,
        availableAt,
        quality: all.some(row => row.envelope.quality === 'B') ? 'B' : 'A',
      };
      const digest = canonicalFactDigest(fact);
      digestAccumulator.count += 1;
      digestAccumulator.sum = (digestAccumulator.sum + BigInt(`0x${digest}`)) % modulus;
      admittedCount += 1;
      admitted.push(fact);
    }
    admitted.sort((left, right) => left.memberKey.localeCompare(right.memberKey));
    factsBySession.set(session, admitted);
  }
  reader.finish();
  } finally { reader.close(); }

  const p0Close = new Array<number | null>(sessions.length).fill(null);
  for (const row of p0Rows) {
    const index = sessions.indexOf(row.sessionDate);
    if (index < 0) {
      throw new Phase41DatasetError('comparison_session', `the P0 series carries the unknown session ${row.sessionDate}`);
    }
    if (p0Close[index] !== null) {
      throw new Phase41DatasetError(
        'comparison_duplicate',
        `the P0 series carries the session ${row.sessionDate} more than once`,
      );
    }
    p0Close[index] = row.close;
  }
  const b0Close = new Array<number | null>(sessions.length).fill(null);
  for (const row of b0Rows) {
    const index = sessions.indexOf(row.sessionDate);
    if (index < 0) {
      throw new Phase41DatasetError('comparison_session', `the B0 series carries the unknown session ${row.sessionDate}`);
    }
    if (b0Close[index] !== null) {
      throw new Phase41DatasetError(
        'comparison_duplicate',
        `the B0 series carries the session ${row.sessionDate} more than once`,
      );
    }
    b0Close[index] = row.close;
  }
  const b1Close = new Array<number | null>(sessions.length).fill(null);
  for (const row of b1Rows) {
    const index = sessions.indexOf(row.sessionDate);
    if (index < 0) {
      throw new Phase41DatasetError('comparison_session', `the B1 series carries the unknown session ${row.sessionDate}`);
    }
    if (b1Close[index] !== null) {
      throw new Phase41DatasetError(
        'comparison_duplicate',
        `the B1 series carries the session ${row.sessionDate} more than once`,
      );
    }
    b1Close[index] = row.close;
  }

  const canonicalFactIdentity = createHash('sha256')
    .update(`${digestAccumulator.count}:${digestAccumulator.sum.toString(16).padStart(64, '0')}\n`)
    .update(e3CanonicalDigest({ calendar: manifest.calendar, episodes, rules, actions, p0Rows, b0Rows, b1Rows }))
    .digest('hex');

  const dataset: Phase41Dataset = immutableView({
    manifest,
    episodes,
    factsBySession,
    p0Close,
    b0Close,
    b1Close,
    rules,
    actions,
    canonicalFactIdentity,
    admittedFactCount: admittedCount,
    inputStreamStatistics: reader.statistics(),
  });
  admittedDatasets.add(dataset);
  return dataset;
}

/** The row count of one shard. */
function countRows(path: string, bytes: Buffer): number {
  if (path.endsWith('.jsonl')) {
    return bytes.toString('utf8').split('\n').filter((line) => line.trim().length > 0).length;
  }
  const parsed = readPhase41StrictJson(bytes.toString('utf8')).value;
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    const rows = record.rows;
    if (Array.isArray(rows)) return rows.length;
    const episodes = record.episodes;
    if (Array.isArray(episodes)) return episodes.length;
    for (const key of ['rules', 'actions', 'sessions']) {
      if (Array.isArray(record[key])) return (record[key] as unknown[]).length;
    }
  }
  return 1;
}

/** The axis list of the adapter. */
export const PHASE41_ADMITTED_AXES = Object.freeze([
  ...ELG_PHASE41_REQUIRED_AXES,
] as readonly string[]);

/** The episode key of one member, re-exported for the adapter. */
export { phase41EpisodeKey };
