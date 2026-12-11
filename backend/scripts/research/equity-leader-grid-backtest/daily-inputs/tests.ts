/**
 * LEADER-DAILY-INPUTS-GOAL1-20261116 — the acceptance matrix of the daily input layer.
 *
 * The file builds a SYNTHETIC fixture, runs the real command line of the audit, of the
 * signal layer and of the verifier against it and checks the frozen matrix G1-01..G1-10
 * together with the nine defect groups of the consolidated review of 1135. Every
 * critical invariant has one positive and one falsifying control, and every control
 * runs on the real code path: a helper is never asserted in the place of the command.
 *
 * The fixture is explicitly synthetic. It never claims the pinned identity of 1128, it
 * never claims to be the real short segment and it never upgrades itself to a real
 * result: the pinned identity is refused in the pinned mode and the label of every
 * synthetic output says so.
 *
 * Nothing that already exists is ever removed: the matrix root and every fixture root
 * are claimed exclusively and a second run refuses instead of deleting the first one.
 *
 * Usage:
 *   node --experimental-transform-types scripts/research/equity-leader-grid-backtest/daily-inputs/tests.ts \
 *     --work /work --out /work/tests
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ATTEMPT,
  CONTRACT_VERSION,
  EXIT_FAIL,
  EXIT_OK,
  STAGE_ID,
  canonicalJson,
  createOutputRoot,
  fileDigest,
  readJsonFile,
  say,
  writeCanonicalJson,
  writeRunReceipt,
  writeTerminal,
} from './common.ts';

/** The backend root of the repository. */
const BACKEND_ROOT = resolve(import.meta.dirname, '../../../..');
/** The audit directory of the stage. */
const DOCS = resolve(BACKEND_ROOT, '..', 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux');
/** The accepted package of 913. */
const ACCEPTED = resolve(
  BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6',
);
/** The original engine of 1128. */
const ENGINE = resolve(BACKEND_ROOT, 'src/services/investment-workflow/arc1C4SignalEngine.ts');

/**
 * The runner of the three TypeScript commands.
 *
 * The offline sandbox of the repository cannot instantiate the WebAssembly build of
 * esbuild, so `tsx` fails there with an out of memory error before it reads a single
 * file. The native type transformation of Node runs the same sources without that
 * dependency, so the commands of this stage are run with it.
 */
const NODE_RUNNER = ['--experimental-transform-types', '--no-warnings'];

/** The pinned paths of 1128, in the order of the manifest. */
const PINNED_PATHS = [
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/895_REVISED_RESEARCH_AND_DELIVERY_MASTER_PLAN.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1124_FIVE_YEAR_DAILY_RESEARCH_PLAN.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1125_NEXT_GOAL_FIVE_YEAR_DAILY_INPUTS.md',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1108_LONG_HISTORY_DATA_AUDIT_INPUTS_AND_EVIDENCE.json',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/225_PHASE_3_1C_FULL_POOL_DIAGNOSTIC_ACCEPTANCE.json',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/913_SIGNAL_MINIMAL_FINAL_ACCEPTANCE_RECEIPT.json',
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/960_FACT_CLOSURE_FINAL_ACCEPTANCE_RECEIPT.json',
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/manifest.json',
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/canonical-signal-input.json',
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/canonical-listing-evidence.json',
  'backend/src/services/investment-workflow/arc1C4SignalEngine.ts',
];

/** The thirteen groups of the fixed mother set. */
const GROUP_NAMES = [
  'aerospace_equipment',
  'ai_value_chain',
  'chemical_agriculture',
  'communication_infrastructure',
  'embodied_automation',
  'financial_leaders',
  'healthcare',
  'infrastructure_transport',
  'logistics_platform',
  'mass_consumption',
  'materials_resources',
  'new_energy_vehicle',
  'power_grid_energy',
];

/** The synthetic calendar of the fixture. */
const CALENDAR: string[] = buildCalendar('2021-01-04', '2021-12-31');
/** The index of the first target session of the fixture. */
const TARGET_START_INDEX = 140;
/** The index of the last target session of the fixture. */
const TARGET_END_INDEX = 240;
/** The warmup of the fixture. */
const WARMUP = 120;
/** The index of the designed chain break. */
const CHAIN_BREAK_INDEX = 170;
/** The index of the designed volume gap. */
const VOLUME_GAP_INDEX = 165;
/** The index of the designed missing raw close. */
const RAW_GAP_INDEX = 150;
/** The index of the designed warmup gap. */
const WARMUP_GAP_INDEX = 100;
/** The token that keeps the fixtures of two runs apart. */
const RUN_TOKEN = `${process.pid}-${Date.now().toString(36)}`;

/** One row of the acceptance matrix. */
interface MatrixRow {
  readonly id: string;
  readonly invariant: string;
  readonly control: 'positive' | 'negative';
  readonly ok: boolean;
  readonly detail: string;
  readonly untested?: boolean;
}

/** The result of one command line call. */
interface CliResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The controls that were run, with their complete output. */
const controls: { name: string; command: string[]; code: number; stdout: string; stderr: string }[] = [];

/** Build a business day calendar. */
function buildCalendar(start: string, end: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (cursor.getTime() <= last.getTime()) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/** The synthetic symbols of the fixture. */
function buildSymbols(count: number): string[] {
  const symbols: string[] = [];
  for (let index = 0; index < count; index += 1) {
    symbols.push(String(600000 + index * 37).padStart(6, '0'));
  }
  return symbols;
}

/**
 * The deterministic price series of one symbol.
 *
 * The series has a small upward trend and a bounded wave, so the original rules of the
 * engine have real eligible stocks and real eligible groups on some days and a cash
 * decision on others. The series is a fixture: it is not a market observation.
 */
function priceSeries(symbol: string, sessionIndex: number): number {
  const seed = symbol.charCodeAt(symbol.length - 1) + symbol.charCodeAt(0);
  const wave = ((seed * 7 + sessionIndex * 13) % 97) / 97 - 0.5;
  const trend = 1 + 0.0012 * sessionIndex;
  return Math.round(10 * trend * (1 + 0.04 * wave) * 1000) / 1000;
}

/** The options of a fixture. */
interface FixtureOptions {
  readonly name: string;
  readonly root: string;
  readonly symbolCount?: number;
  readonly dropClose?: { readonly symbol: string; readonly index: number };
  readonly dropVolume?: { readonly symbol: string; readonly index: number };
  readonly dropRawClose?: { readonly symbol: string; readonly index: number };
  readonly dropBenchmarkClose?: number;
  readonly illegalOhlc?: { readonly symbol: string; readonly index: number };
  readonly adjustTypeMismatch?: { readonly symbol: string; readonly index: number };
  readonly overrideQfqClose?: { readonly symbol: string; readonly index: number; readonly value: number };
  readonly permuteInShards?: { readonly left: string; readonly right: string; readonly index: number };
  readonly warmupPriorSessions?: number;
  /** A gap that only touches the warmup of the window. */
  readonly warmupGap?: { readonly symbol: string; readonly index: number };
  /** A symbol whose volume is zero over the whole window. */
  readonly zeroVolumeSymbol?: string;
  /** A symbol whose volume is negative on one session. */
  readonly negativeVolumeSymbol?: string;
  /** A symbol whose listing fact is unknown. */
  readonly unknownListingSymbol?: string;
}

/** The built fixture. */
interface Fixture {
  readonly inputRoot: string;
  readonly manifestPath: string;
  readonly canonicalSignalInputPath: string;
  readonly calendar: string[];
  readonly symbols: string[];
  readonly groupOf: Record<string, string>;
  readonly listingDateOf: Record<string, string>;
  readonly qfqClose: Record<string, number[]>;
  readonly rawClose: Record<string, number[]>;
  readonly volume: Record<string, number[]>;
  readonly benchmark: number[];
  readonly groupSeries: Record<string, number[]>;
  readonly expectedAdmissibleDates: string[];
}

/** The listing dates of the fixture: three symbols are listed inside the window. */
function buildListingDates(symbols: string[]): Record<string, string> {
  const listing: Record<string, string> = {};
  for (let index = 0; index < symbols.length; index += 1) {
    if (index === 1) listing[symbols[index]!] = CALENDAR[100]!;
    else if (index === 2) listing[symbols[index]!] = CALENDAR[60]!;
    else if (index === 3) listing[symbols[index]!] = CALENDAR[230]!;
    else listing[symbols[index]!] = '2010-01-04';
  }
  return listing;
}

/**
 * The group series of the fixture, with the rule of the accepted audit of 913.
 *
 * The chain starts at 100 on the first session and it is never reset: a session whose
 * members are incomplete breaks the chain and the chain stays broken.
 */
function buildGroupSeries(
  symbols: string[],
  groupOf: Record<string, string>,
  qfqClose: Record<string, number[]>,
  listingDateOf: Record<string, string>,
): Record<string, number[]> {
  const series: Record<string, number[]> = {};
  const groupIds = [...new Set(Object.values(groupOf))].sort();
  for (const groupId of groupIds) {
    const members = symbols.filter((symbol) => groupOf[symbol] === groupId).sort();
    const values: (number | null)[] = new Array(CALENDAR.length).fill(null);
    values[0] = 100;
    for (let index = 1; index < CALENDAR.length; index += 1) {
      const previous = CALENDAR[index - 1]!;
      const membersOfGroup = members;
      const returns: number[] = [];
      let missing = false;
      for (const symbol of membersOfGroup) {
        const listingDate = listingDateOf[symbol]!;
        if (listingDate === undefined) continue;
        const end = null as string | null;
        if (previous < listingDate || (end !== null && previous > end)) continue;
        const before = qfqClose[symbol]![index - 1];
        const after = qfqClose[symbol]![index];
        if (before === undefined || after === undefined || !(before > 0) || !(after > 0)) {
          missing = true;
          break;
        }
        returns.push(after / before - 1);
      }
      const prior = values[index - 1];
      if (missing || returns.length === 0 || prior === null) {
        values[index] = null;
        continue;
      }
      values[index] = prior * (1 + returns.reduce((total, value) => total + value, 0) / returns.length);
    }
    series[groupId] = values as unknown as number[];
  }
  return series;
}

/** Build the synthetic fixture. The root is claimed exclusively and never removed. */
function buildFixture(options: FixtureOptions): Fixture {
  const symbolCount = options.symbolCount ?? 100;
  const symbols = buildSymbols(symbolCount);
  const groupOf: Record<string, string> = {};
  symbols.forEach((symbol, index) => {
    groupOf[symbol] = GROUP_NAMES[index % GROUP_NAMES.length]!;
  });
  const listingDateOf = buildListingDates(symbols);
  if (options.unknownListingSymbol !== undefined) delete listingDateOf[options.unknownListingSymbol];
  const qfqClose: Record<string, number[]> = {};
  const rawClose: Record<string, number[]> = {};
  const volume: Record<string, number[]> = {};
  for (const symbol of symbols) {
    const closes: number[] = [];
    const raws: number[] = [];
    const volumes: number[] = [];
    const listingIndex = listingDateOf[symbol] === undefined
      ? -1
      : CALENDAR.indexOf(listingDateOf[symbol]!);
    for (let index = 0; index < CALENDAR.length; index += 1) {
      if (listingIndex >= 0 && index < listingIndex) {
        closes.push(Number.NaN);
        raws.push(Number.NaN);
        volumes.push(Number.NaN);
        continue;
      }
      const close = priceSeries(symbol, index);
      closes.push(close);
      raws.push(Math.round(close * 1.37 * 1000) / 1000);
      if (options.zeroVolumeSymbol === symbol) volumes.push(0);
      else volumes.push(100000 + ((symbol.charCodeAt(4) * 31 + index * 17) % 90000));
    }
    qfqClose[symbol] = closes;
    rawClose[symbol] = raws;
    volume[symbol] = volumes;
  }
  const benchmark: number[] = CALENDAR.map((_, index) => 800 + index * 0.42 + ((index * 7) % 13) / 10);
  if (options.dropClose) {
    qfqClose[options.dropClose.symbol]![options.dropClose.index] = Number.NaN;
  }
  if (options.warmupGap) {
    // The gap sits before the target window: it only touches the necessary warmup.
    qfqClose[options.warmupGap.symbol]![options.warmupGap.index] = Number.NaN;
  }
  if (options.dropRawClose) {
    rawClose[options.dropRawClose.symbol]![options.dropRawClose.index] = Number.NaN;
  }
  if (options.dropVolume) {
    volume[options.dropVolume.symbol]![options.dropVolume.index] = Number.NaN;
  }
  if (options.negativeVolumeSymbol !== undefined) {
    volume[options.negativeVolumeSymbol]![TARGET_START_INDEX + 1] = -1;
  }
  if (options.dropBenchmarkClose !== undefined) {
    benchmark[options.dropBenchmarkClose] = Number.NaN;
  }
  if (options.overrideQfqClose) {
    // A value that is written after the decision date: it must not change the signal of
    // an earlier decision date.
    qfqClose[options.overrideQfqClose.symbol]![options.overrideQfqClose.index] = options.overrideQfqClose.value;
  }
  const groupSeries = buildGroupSeries(symbols, groupOf, qfqClose, listingDateOf);

  const inputRoot = resolve(options.root, 'input');
  const repoRoot = resolve(inputRoot, 'repo');
  const shardsRoot = resolve(inputRoot, 'shards');
  // The fixture root is claimed exclusively: an existing root is never removed.
  mkdirSync(options.root, { recursive: false });
  mkdirSync(repoRoot, { recursive: true });
  mkdirSync(shardsRoot, { recursive: true });

  // The rows of the synthetic shards, in the canonical form of the producer.
  const rows: Record<string, unknown>[] = [];
  for (const date of CALENDAR) {
    rows.push({
      axis: 'trading_calendar',
      effectiveTime: null,
      grade: 'C',
      observationTime: '2026-11-09T13:11:42.094Z',
      payload: {},
      sessionDate: date,
      sourcePath: '/work/phase31c/evidence/units/calendar.json',
      sourceSha256: '0'.repeat(64),
      symbol: null,
      valueKind: 'OBSERVED',
    });
    rows.push({
      axis: 'benchmark_p0_diagnostic',
      effectiveTime: null,
      grade: 'C',
      observationTime: '2026-11-09T13:11:42.094Z',
      payload: { close: benchmark[CALENDAR.indexOf(date)]! },
      sessionDate: date,
      sourcePath: '/work/phase31c/evidence/units/benchmark.json',
      sourceSha256: '1'.repeat(64),
      symbol: 'BENCHMARK_P0_PROXY',
      valueKind: 'OBSERVED',
    });
  }
  for (const symbol of symbols) {
    if (listingDateOf[symbol] === undefined) continue;
    const listingIndex = CALENDAR.indexOf(listingDateOf[symbol]!);
    rows.push({
      axis: 'listing_status',
      effectiveTime: null,
      grade: 'C',
      observationTime: '2026-11-09T13:11:42.094Z',
      payload: { delistingDate: null, listingDate: listingDateOf[symbol]! },
      sessionDate: CALENDAR[listingIndex] ?? CALENDAR[0]!,
      sourcePath: `/work/phase31c/evidence/units/basic-${symbol}.json`,
      sourceSha256: '2'.repeat(64),
      symbol,
      valueKind: 'DERIVED',
    });
  }
  for (const symbol of symbols) {
    const listingIndex = listingDateOf[symbol] === undefined
      ? -1
      : CALENDAR.indexOf(listingDateOf[symbol]!);
    for (let index = 0; index < CALENDAR.length; index += 1) {
      const date = CALENDAR[index]!;
      if (listingIndex >= 0 && index < listingIndex) continue;
      const close = qfqClose[symbol]![index]!;
      if (Number.isNaN(close)) {
        rows.push({
          adjustType: 'qfq',
          axis: 'qfq_daily_bars',
          effectiveTime: null,
          grade: 'C',
          observationTime: '2026-11-09T13:11:42.094Z',
          payload: null,
          sessionDate: date,
          sourcePath: `/work/phase31c/evidence/units/basic-${symbol}.json`,
          sourceSha256: '2'.repeat(64),
          symbol,
          unknownReason: 'bar_row_absent_for_session',
          valueKind: 'UNKNOWN',
        });
        continue;
      }
      const raw = rawClose[symbol]![index]!;
      const volumeValue = volume[symbol]![index]!;
      const mismatch = options.adjustTypeMismatch !== undefined
        && options.adjustTypeMismatch.symbol === symbol
        && options.adjustTypeMismatch.index === index;
      const illegal = options.illegalOhlc !== undefined
        && options.illegalOhlc.symbol === symbol
        && options.illegalOhlc.index === index;
      rows.push({
        adjustType: mismatch ? 'raw' : 'qfq',
        axis: 'qfq_daily_bars',
        effectiveTime: null,
        grade: 'C',
        observationTime: '2026-11-09T13:11:42.094Z',
        payload: {
          close: illegal ? Math.round(close * 1.5 * 1000) / 1000 : close,
          high: Math.round(close * 1.02 * 1000) / 1000,
          low: Math.round(close * 0.98 * 1000) / 1000,
          open: Math.round(close * 0.995 * 1000) / 1000,
          volume: Number.isNaN(volumeValue) ? null : volumeValue,
        },
        sessionDate: date,
        sourcePath: `/work/phase31c/evidence/units/basic-${symbol}.json`,
        sourceSha256: '2'.repeat(64),
        symbol,
        valueKind: 'OBSERVED',
      });
      if (!Number.isNaN(raw)) {
        rows.push({
          adjustType: 'raw',
          axis: 'raw_daily_bars',
          effectiveTime: null,
          grade: 'C',
          observationTime: '2026-11-09T13:11:42.094Z',
          payload: {
            close: raw,
            high: Math.round(raw * 1.02 * 1000) / 1000,
            low: Math.round(raw * 0.98 * 1000) / 1000,
            open: Math.round(raw * 0.995 * 1000) / 1000,
            volume: Number.isNaN(volumeValue) ? null : volumeValue,
          },
          sessionDate: date,
          sourcePath: `/work/phase31c/evidence/units/basic-${symbol}.json`,
          sourceSha256: '2'.repeat(64),
          symbol,
          valueKind: 'OBSERVED',
        });
      }
    }
  }
  const permutation = options.permuteInShards;
  if (permutation) {
    const date = CALENDAR[permutation.index]!;
    const left = rows.find((row) => row.axis === 'qfq_daily_bars'
      && row.sessionDate === date && row.symbol === permutation.left);
    const right = rows.find((row) => row.axis === 'qfq_daily_bars'
      && row.sessionDate === date && row.symbol === permutation.right);
    if (left !== undefined && right !== undefined) {
      const leftPayload = left.payload as Record<string, unknown>;
      const rightPayload = right.payload as Record<string, unknown>;
      for (const field of ['close', 'high', 'low', 'open']) {
        const value = leftPayload[field];
        leftPayload[field] = rightPayload[field];
        rightPayload[field] = value;
      }
    }
  }
  rows.push({
    axis: 'company_actions',
    effectiveTime: null,
    grade: 'C',
    observationTime: '2026-11-09T13:11:42.094Z',
    payload: null,
    sessionDate: CALENDAR[100]!,
    sourcePath: '/work/phase31c/evidence/units/actions.json',
    sourceSha256: '3'.repeat(64),
    symbol: symbols[0]!,
    unknownReason: 'company_action_verified_empty_or_unresolved',
    valueKind: 'UNKNOWN',
  });

  // The shards: two ordered parts of the same canonical stream.
  const half = Math.ceil(rows.length / 2);
  const shardNames = ['shard-00001.jsonl', 'shard-00002.jsonl'];
  const shardRows = [rows.slice(0, half), rows.slice(half)];
  const shardEntries: Record<string, unknown>[] = [];
  const ordered = createHash('sha256');
  shardRows.forEach((part, index) => {
    const text = part.map((row) => `${canonicalJson(row)}\n`).join('');
    writeFileSync(resolve(shardsRoot, shardNames[index]!), text, 'utf8');
    const digest = createHash('sha256').update(text, 'utf8').digest('hex');
    ordered.update(text, 'utf8');
    shardEntries.push({
      bytes: Buffer.byteLength(text, 'utf8'),
      name: shardNames[index]!,
      sha256: digest,
      sourcePath: `/work/phase31c/candidates/PHASE31C-DIAGNOSTIC-C0/payload/roots/producer/synthetic/${shardNames[index]!}`,
      verified: true,
      verifiedRows: part.length,
    });
  });

  // The staged snapshots of the pinned files.
  const files: Record<string, unknown>[] = [];
  for (const relative of PINNED_PATHS) {
    const target = resolve(repoRoot, relative);
    mkdirSync(resolve(target, '..'), { recursive: true });
    if (relative.endsWith('canonical-signal-input.json')) {
      const canonical = {
        profile: 'SYNTHETIC_FIXTURE_NOT_PINNED',
        calendar: CALENDAR,
        symbols,
        groupOf,
        groupSeries,
        qfqClose,
        volume,
        rawClose,
        benchmarkClose: benchmark,
        startIndex: TARGET_START_INDEX,
        endIndex: TARGET_START_INDEX + 19,
        observability: {},
        configs: buildFixtureConfigs(),
        economicReady: false,
        historicalPIT: false,
        heldSymbolsPolicy: 'EMPTY_STATELESS_NOT_PORTFOLIO',
        listingDerivedNotPIT: true,
      };
      writeFileSync(target, `${canonicalJson(canonical)}\n`, 'utf8');
    } else if (relative.endsWith('canonical-listing-evidence.json')) {
      const listing: Record<string, unknown> = {};
      for (const symbol of symbols) {
        if (listingDateOf[symbol] === undefined) continue;
        listing[symbol] = {
          delistingDate: null,
          grade: 'C',
          listingDate: listingDateOf[symbol]!,
          observationTime: '2026-11-09T13:11:42.094Z',
          sourcePath: `/work/phase31c/evidence/units/basic-${symbol}.json`,
          sourceSha256: '2'.repeat(64),
          valueKind: 'DERIVED',
        };
      }
      writeFileSync(target, `${canonicalJson(listing)}\n`, 'utf8');
    } else if (relative.endsWith('arc1C4SignalEngine.ts')) {
      writeFileSync(target, readFileSync(ENGINE, 'utf8'), 'utf8');
    } else if (relative.endsWith('LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/manifest.json')) {
      writeFileSync(target, readFileSync(resolve(ACCEPTED, 'manifest.json'), 'utf8'), 'utf8');
    } else {
      writeFileSync(target, readFileSync(resolve(BACKEND_ROOT, '..', relative), 'utf8'), 'utf8');
    }
    files.push({
      bytes: readFileSync(target).length,
      path: relative,
      sha256: fileDigest(target),
    });
  }

  const manifest = {
    schemaVersion: 'leader.daily-goal1.inputs.v1',
    stageId: STAGE_ID,
    files,
    canonicalShards: shardEntries,
    canonicalDigest: ordered.digest('hex'),
    sourceSeal: { path: '/work/phase31c/candidates/PHASE31C-DIAGNOSTIC-C0/candidate-seal.json', sha256: '4'.repeat(64) },
    fixedParentSource: PINNED_PATHS[8]!,
    listingSource: PINNED_PATHS[9]!,
    targetWindow: {
      start: CALENDAR[TARGET_START_INDEX]!,
      end: CALENDAR[TARGET_END_INDEX]!,
      warmupPriorSessions: options.warmupPriorSessions ?? WARMUP,
    },
    economics: { oldConsumed: 10, currentNew: 0, remaining: 0 },
    networkDataRequests: 0,
    productionAccess: false,
  };
  const manifestPath = resolve(inputRoot, 'manifest.json');
  writeFileSync(manifestPath, `${canonicalJson(manifest)}\n`, 'utf8');

  const expectedAdmissibleDates = computeExpectedAdmissibleDates(
    symbols,
    qfqClose,
    volume,
    listingDateOf,
    groupSeries,
    benchmark,
  );

  return {
    inputRoot,
    manifestPath,
    canonicalSignalInputPath: resolve(repoRoot, PINNED_PATHS[8]!),
    calendar: CALENDAR,
    symbols,
    groupOf,
    listingDateOf,
    qfqClose,
    rawClose,
    volume,
    benchmark,
    groupSeries,
    expectedAdmissibleDates,
  };
}

/**
 * The two original configurations of the fixture.
 *
 * They are the configurations of the accepted package of 913, byte for byte: a fixture
 * never invents a configuration and the original configuration is what the engine is
 * checked against.
 */
function buildFixtureConfigs(): Record<string, unknown>[] {
  const accepted = readJsonFile<any>(resolve(ACCEPTED, 'canonical-signal-input.json'));
  const original = (accepted.configs ?? []) as Record<string, unknown>[];
  if (original.length !== 2) {
    throw new Error('the accepted canonical data does not carry the two original configurations');
  }
  return original;
}

/**
 * The admissible days of the fixture, computed independently of the audit and of the
 * signal layer. It is the expectation of the matrix, not a second implementation of
 * the command.
 */
function computeExpectedAdmissibleDates(
  symbols: string[],
  qfqClose: Record<string, number[]>,
  volume: Record<string, number[]>,
  listingDateOf: Record<string, string>,
  groupSeries: Record<string, number[]>,
  benchmark: number[],
): string[] {
  const groupPrefixEnd = Object.values(groupSeries).map((series) => {
    const index = series.findIndex((value) => value === null || value === undefined);
    return index === -1 ? series.length : index;
  });
  const admissible: string[] = [];
  for (let index = TARGET_START_INDEX; index <= TARGET_END_INDEX; index += 1) {
    if (index + 1 >= CALENDAR.length) continue;
    if (groupPrefixEnd.some((end) => index >= end)) continue;
    let benchmarkOk = true;
    for (let position = index - WARMUP; position <= index; position += 1) {
      const close = benchmark[position];
      if (close === undefined || !Number.isFinite(close) || close <= 0) benchmarkOk = false;
    }
    if (!benchmarkOk) continue;
    let ok = true;
    let observable = 0;
    for (const symbol of symbols) {
      const listingDate = listingDateOf[symbol];
      if (listingDate === undefined) {
        ok = false;
        break;
      }
      const listingIndex = CALENDAR.indexOf(listingDate);
      if (listingIndex >= 0) {
        if (index < listingIndex) continue;
        if (index - WARMUP < listingIndex) continue;
      } else if (CALENDAR[index]! < listingDate) {
        continue;
      }
      let complete = true;
      for (let position = index - WARMUP; position <= index; position += 1) {
        const close = qfqClose[symbol]?.[position];
        if (close === undefined || !Number.isFinite(close) || close <= 0) complete = false;
      }
      if (complete) {
        // The volume keeps the original semantics: finite and not negative. An all zero
        // window is a legal window.
        for (let position = index - 59; position <= index; position += 1) {
          const value = volume[symbol]?.[position];
          if (value === undefined || !Number.isFinite(value) || value < 0) complete = false;
        }
      }
      if (!complete) {
        ok = false;
        break;
      }
      observable += 1;
    }
    if (!ok || observable === 0) continue;
    admissible.push(CALENDAR[index]!);
  }
  return admissible;
}

/** Run one of the three commands of the stage. */
function runCli(script: string, args: string[]): CliResult {
  const command = script.endsWith('.py')
    ? ['python3', '-I', resolve(DAILY, script), ...args]
    : [process.execPath, ...NODE_RUNNER, resolve(DAILY, script), ...args];
  const result = spawnSync(command[0]!, command.slice(1), {
    cwd: BACKEND_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    code: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** Run one of the three commands of the stage asynchronously. */
function runCliAsync(script: string, args: string[]): Promise<CliResult> {
  return new Promise((resolvePromise) => {
    const command = script.endsWith('.py')
      ? ['python3', '-I', resolve(DAILY, script), ...args]
      : [process.execPath, ...NODE_RUNNER, resolve(DAILY, script), ...args];
    const child = spawn(command[0]!, command.slice(1), {
      cwd: BACKEND_ROOT,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.on('close', (code) => {
      resolvePromise({ code: code ?? -1, stdout, stderr });
    });
  });
}

/** The directory of this stage. */
const DAILY = resolve(import.meta.dirname);

/** The matrix of the acceptance run. */
const rows: MatrixRow[] = [];

/** Record one row of the matrix. */
function record(
  id: string,
  invariant: string,
  control: 'positive' | 'negative',
  ok: boolean,
  detail: string,
): void {
  rows.push({ id, invariant, control, ok, detail });
}

/** Record a row that was not tested in this attempt. */
function recordUntested(id: string, invariant: string, detail: string): void {
  // An untested row is never a passed row: it is reported in its own layer.
  rows.push({ id, invariant, control: 'positive', ok: false, detail, untested: true });
}

/** Copy one directory tree. */
function copyTree(source: string, target: string): string {
  mkdirSync(resolve(target, ".."), { recursive: true });
  mkdirSync(target, { recursive: false });
  for (const name of readdirSync(source)) {
    const from = resolve(source, name);
    const to = resolve(target, name);
    if (statSync(from).isDirectory()) copyTree(from, to);
    else writeFileSync(to, readFileSync(from));
  }
  return target;
}

/** Re-sign the derived manifest of an audit output after a rewrite. */
function resignAudit(root: string): void {
  const manifest = readJsonFile<any>(resolve(root, 'audit-manifest.json'));
  for (const name of Object.keys(manifest.outputs ?? {})) {
    manifest.outputs[name] = fileDigest(resolve(root, name));
  }
  writeFileSync(resolve(root, 'audit-manifest.json'), `${canonicalJson(manifest)}\n`, 'utf8');
}

/** Re-sign the derived manifest of a signal output after a rewrite. */
function resignSignal(root: string): void {
  const manifest = readJsonFile<any>(resolve(root, 'signal-manifest.json'));
  manifest.outputs = { 'signal.json': fileDigest(resolve(root, 'signal.json')) };
  writeFileSync(resolve(root, 'signal-manifest.json'), `${canonicalJson(manifest)}\n`, 'utf8');
}

/** Rewrite the bars of an audit output. */
function rewriteBars(root: string, rewrite: (bar: Record<string, any>) => void): void {
  const path = resolve(root, 'daily-bars.jsonl');
  const bars = readFileSync(path, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, any>);
  for (const bar of bars) rewrite(bar);
  writeFileSync(path, bars.map((bar) => `${canonicalJson(bar)}\n`).join(''), 'utf8');
}

/** Run the acceptance matrix. */
async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const parsed = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;
    if (!token.startsWith('--')) continue;
    const next = args[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      parsed.set(token.slice(2), next);
      index += 1;
    } else {
      flags.add(token.slice(2));
    }
  }
  const work = resolve(parsed.get('work') ?? '/work');
  const outRoot = resolve(parsed.get('out') ?? resolve(work, 'tests'));
  mkdirSync(work, { recursive: true });
  // The matrix root is claimed before anything is created: a second run on the same
  // root refuses and never removes the first one.
  createOutputRoot(
    outRoot,
    { mode: 'SYNTHETIC', manifestSha256: '', label: 'G1_MATRIX', pinnedIdentity: false },
    'tests',
  );
  if (flags.has('claim-only')) {
    writeTerminal(outRoot, {
      status: 'ROOT_CLAIMED',
      exitCode: EXIT_OK,
      mode: 'SYNTHETIC',
      label: 'G1_MATRIX',
      reason: 'the root was claimed exclusively',
    });
    return EXIT_OK;
  }
  const controlDir = resolve(outRoot, 'controls');
  mkdirSync(controlDir, { recursive: true });
  const fixtureRoot = resolve(work, 'fixtures', RUN_TOKEN);
  mkdirSync(resolve(work, 'fixtures'), { recursive: true });
  mkdirSync(fixtureRoot, { recursive: false });
  // Every run root of this invocation lives under its own token: a second invocation
  // never meets the output of the first one and never has to remove anything.
  const runs = resolve(work, 'runs', RUN_TOKEN);
  mkdirSync(runs, { recursive: true });

  /** Run a control and persist its complete output. */
  const control = (name: string, script: string, argv: string[]): CliResult => {
    const result = runCli(script, argv);
    const command = script.endsWith('.py')
      ? ['python3', '-I', resolve(DAILY, script), ...argv]
      : [process.execPath, ...NODE_RUNNER, resolve(DAILY, script), ...argv];
    controls.push({ name, command, code: result.code, stdout: result.stdout, stderr: result.stderr });
    writeFileSync(resolve(controlDir, `${name}.stdout`), result.stdout, 'utf8');
    writeFileSync(resolve(controlDir, `${name}.stderr`), result.stderr, 'utf8');
    writeFileSync(
      resolve(controlDir, `${name}.command.json`),
      `${canonicalJson({ name, command, exit: result.code })}\n`,
      'utf8',
    );
    return result;
  };

  const base = buildFixture({
    name: 'base',
    root: resolve(fixtureRoot, 'base'),
    dropClose: { symbol: buildSymbols(100)[0]!, index: CHAIN_BREAK_INDEX },
    dropVolume: { symbol: buildSymbols(100)[5]!, index: VOLUME_GAP_INDEX },
    dropRawClose: { symbol: buildSymbols(100)[7]!, index: RAW_GAP_INDEX },
  });
  const baseAuditRoot = resolve(runs, 'base/audit');
  const baseSignalRoot = resolve(runs, 'base/signal');
  const baseVerifyRoot = resolve(runs, 'base/verify');

  const audit = control('base-audit', 'audit.py', [
    '--input', base.inputRoot,
    '--out', baseAuditRoot,
    '--mode', 'synthetic',
    '--label', 'G1_MATRIX_BASE',
  ]);
  record('G1-01', 'the audit verifies the identity of every input it reads', 'positive',
    audit.code === 0,
    `the synthetic audit exited ${audit.code}: ${audit.stdout.trim().slice(0, 200)}`);

  if (audit.code !== 0) {
    say(`the base audit failed, the matrix cannot continue:\n${audit.stderr}`);
    writeMatrix(outRoot);
    return EXIT_FAIL;
  }

  const signal = control('base-signal', 'signal.ts', [
    '--audit', baseAuditRoot,
    '--input', base.inputRoot,
    '--out', baseSignalRoot,
    '--mode', 'synthetic',
    '--days', '20',
  ]);
  record('G1-09', 'the signal layer produces a signal, a target and a sealed manifest', 'positive',
    signal.code === 0,
    `the signal exited ${signal.code}: ${signal.stdout.trim().slice(0, 200)}`);

  const verify = control('base-verify', 'verify.ts', [
    '--audit', baseAuditRoot,
    '--signal', baseSignalRoot,
    '--input', base.inputRoot,
    '--out', baseVerifyRoot,
    '--mode', 'synthetic',
  ]);
  record('G1-05', 'the verifier reproduces every persisted signal and target', 'positive',
    verify.code === 0,
    `the verifier exited ${verify.code}: ${verify.stdout.trim().slice(0, 200)}`);

  if (signal.code !== 0) {
    say(`the base signal failed, the matrix cannot continue:\n${signal.stderr}`);
    writeMatrix(outRoot);
    return EXIT_FAIL;
  }
  const signalDocument = readJsonFile<any>(resolve(baseSignalRoot, 'signal.json'));
  const coverage = readJsonFile<any>(resolve(baseAuditRoot, 'coverage.json'));
  const missingKeys = readFileSync(resolve(baseAuditRoot, 'missing-keys.jsonl'), 'utf8')
    .split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>);

  // -- G1-01: the pinned identity and the refusal of a re-signed manifest -----
  const pinnedManifestPath = resolve(DOCS, '1128_DAILY_GOAL1_PINNED_INPUTS.json');
  const pinnedDigest = fileDigest(pinnedManifestPath);
  record('G1-01', 'the pinned manifest of 1128 is identified by its physical bytes', 'positive',
    pinnedDigest === 'c59e0104bfb34a4856718ac645fb9e3739c9129ff9c292e7a8ef279d217a656a',
    `the pinned manifest of 1128 has sha256 ${pinnedDigest}`);
  const pinnedMode = control('g1-01-pinned-mode-refusal', 'audit.py', [
    '--input', base.inputRoot,
    '--out', resolve(runs, 'pinned-refusal/audit'),
    '--mode', 'pinned',
  ]);
  record('G1-01', 'a manifest that is not the pinned 1128 manifest is refused', 'negative',
    pinnedMode.code === 1 && pinnedMode.stderr.includes('manifest_identity_refused'),
    `the pinned mode refused the synthetic manifest with exit ${pinnedMode.code}: ${pinnedMode.stderr.trim().slice(0, 160)}`);
  record('G1-01', 'a synthetic run never claims the pinned identity', 'positive',
    coverage.identity?.pinnedIdentity === false && coverage.identity?.mode === 'SYNTHETIC',
    `the coverage records ${canonicalJson(coverage.identity)}`);

  const tamperedInput = buildFixture({
    name: 'tampered-file',
    root: resolve(fixtureRoot, 'tampered-file'),
    symbolCount: 100,
  });
  const tamperedCanonical = resolve(tamperedInput.inputRoot, 'repo', PINNED_PATHS[8]!);
  const canonicalBytes = readFileSync(tamperedCanonical, 'utf8');
  writeFileSync(tamperedCanonical, canonicalBytes.replace('NOT_PINNED', 'TAMPERED_X'), 'utf8');
  const tamperedFileRun = control('g1-01-tampered-file', 'audit.py', [
    '--input', tamperedInput.inputRoot,
    '--out', resolve(runs, 'tampered-file/audit'),
    '--mode', 'synthetic',
  ]);
  record('G1-01', 'a changed staged file is refused against its pinned digest', 'negative',
    tamperedFileRun.code === 1 && tamperedFileRun.stderr.includes('staged_file_hash_refused'),
    `the tampered snapshot was refused with exit ${tamperedFileRun.code}: ${tamperedFileRun.stderr.trim().slice(0, 160)}`);

  const tamperedShard = buildFixture({
    name: 'tampered-shard',
    root: resolve(fixtureRoot, 'tamputed-shard'),
    symbolCount: 100,
  });
  const shardPath = resolve(tamperedShard.inputRoot, 'shards/shard-00001.jsonl');
  const shardBytes = readFileSync(shardPath, 'utf8');
  writeFileSync(shardPath, shardBytes.replace('"benchmark_p0_diagnostic"', '"benchmark_p0_diagnosti"'), 'utf8');
  const tamperedShardRun = control('g1-01-tampered-shard', 'audit.py', [
    '--input', tamperedShard.inputRoot,
    '--out', resolve(runs, 'tampered-shard/audit'),
    '--mode', 'synthetic',
  ]);
  record('G1-01', 'a changed shard is refused against its pinned digest', 'negative',
    tamperedShardRun.code === 1 && (tamperedShardRun.stderr.includes('shard_hash_refused') || tamperedShardRun.stderr.includes('shard_bytes_refused')),
    `the tampered shard was refused with exit ${tamperedShardRun.code}: ${tamperedShardRun.stderr.trim().slice(0, 160)}`);

  // -- G1-02: the target, the warmup, the IPO exemption and the located gap --
  const scopes = new Set(missingKeys.map((entry) => entry.scope));
  const kinds = new Set(missingKeys.map((entry) => entry.kind));
  record('G1-02', 'the target and the warmup are separated in the missing keys', 'positive',
    scopes.has('target') && scopes.has('warmup'),
    `the scopes of the missing keys are ${[...scopes].join(', ')}`);
  record('G1-02', 'the IPO exemption and the post IPO gap are separated', 'positive',
    kinds.has('EXEMPT') && kinds.has('GAP')
    && missingKeys.some((entry) => entry.reason === 'PRE_IPO_EXEMPT')
    && missingKeys.some((entry) => entry.reason === 'BAR_ABSENT' && entry.kind === 'GAP'),
    `the kinds of the missing keys are ${[...kinds].join(', ')}`);
  const located = missingKeys.find((entry) => entry.reason === 'BAR_ABSENT' && entry.kind === 'GAP');
  record('G1-02', 'a missing key is located exactly', 'positive',
    located !== undefined && typeof located.symbol === 'string' && typeof located.date === 'string'
    && typeof located.basis === 'string' && typeof located.field === 'string',
    `a located gap is ${canonicalJson(located)}`);

  // -- IR06: the warmup gaps count for the five year readiness ----------------
  const warmupFixture = buildFixture({
    name: 'warmup-gap',
    root: resolve(fixtureRoot, 'warmup-gap'),
    symbolCount: 100,
    warmupGap: { symbol: buildSymbols(100)[20]!, index: WARMUP_GAP_INDEX },
  });
  const warmupAudit = control('ir06-warmup-gap-audit', 'audit.py', [
    '--input', warmupFixture.inputRoot,
    '--out', resolve(runs, 'warmup-gap/audit'),
    '--mode', 'synthetic',
  ]);
  const warmupCoverage = warmupAudit.code === 0
    ? readJsonFile<any>(resolve(runs, 'warmup-gap/audit/coverage.json'))
    : {};
  const warmupGapLines = warmupCoverage.gapCounts?.warmupGaps ?? 0;
  record('IR06', 'a gap in the necessary warmup keeps the five year readiness false', 'positive',
    warmupAudit.code === 0 && warmupGapLines > 0
    && warmupCoverage.coverageStatus?.fullFiveYearReady?.value === false
    && warmupCoverage.coverageStatus?.fullFiveYearReady?.scope?.includes('WARMUP') === true,
    `the warmup carries ${warmupGapLines} gaps and fullFiveYearReady is `
    + `${String(warmupCoverage.coverageStatus?.fullFiveYearReady?.value)} with the scope `
    + `${String(warmupCoverage.coverageStatus?.fullFiveYearReady?.scope)}`);

  // -- IR07: the denominators stay exhaustive on a blocked day ----------------
  const blockedFixture = buildFixture({
    name: 'blocked-days',
    root: resolve(fixtureRoot, 'blocked-days'),
    symbolCount: 100,
    dropBenchmarkClose: TARGET_START_INDEX + 2,
  });
  const blockedAudit = control('ir07-blocked-days-audit', 'audit.py', [
    '--input', blockedFixture.inputRoot,
    '--out', resolve(runs, 'blocked-days/audit'),
    '--mode', 'synthetic',
  ]);
  const blockedCoverage = blockedAudit.code === 0
    ? readJsonFile<any>(resolve(runs, 'blocked-days/audit/coverage.json'))
    : {};
  const blockedDays = (blockedCoverage.admissibility?.days ?? []) as Record<string, any>[];
  const exhausted = blockedDays.length > 0 && blockedDays.every((day) => {
    const denominator = day.denominator ?? {};
    return denominator.observable + denominator.excludedPreIpo + denominator.excludedIpoWarmup + denominator.missing === denominator.parent
      && denominator.parent === 100;
  });
  record('IR07', 'a day that the benchmark blocks still partitions the hundred mother symbols', 'positive',
    exhausted,
    `${blockedDays.length} days carry an exhaustive partition of the 100 mother symbols`);

  const unknownListingFixture = buildFixture({
    name: 'unknown-listing',
    root: resolve(fixtureRoot, 'unknown-listing'),
    symbolCount: 100,
    unknownListingSymbol: buildSymbols(100)[30]!,
  });
  const unknownListingAudit = control('ir07-unknown-listing-audit', 'audit.py', [
    '--input', unknownListingFixture.inputRoot,
    '--out', resolve(runs, 'unknown-listing/audit'),
    '--mode', 'synthetic',
  ]);
  const unknownListingCoverage = unknownListingAudit.code === 0
    ? readJsonFile<any>(resolve(runs, 'unknown-listing/audit/coverage.json'))
    : {};
  const unknownListingDays = (unknownListingCoverage.admissibility?.days ?? []) as Record<string, any>[];
  const unknownListingBlocked = unknownListingDays.length > 0 && unknownListingDays.every((day) => {
    const denominator = day.denominator ?? {};
    return denominator.listingUnknown === 1
      && denominator.observable + denominator.excludedPreIpo + denominator.excludedIpoWarmup + denominator.missing === denominator.parent;
  });
  record('IR07', 'an unknown listing fact is a factual block and never an IPO exemption', 'positive',
    unknownListingBlocked,
    `every day counts one member with an unknown listing fact and keeps the partition of the mother set`);

  // -- IR09: the volume keeps the original semantics --------------------------
  const zeroVolumeFixture = buildFixture({
    name: 'zero-volume',
    root: resolve(fixtureRoot, 'zero-volume'),
    symbolCount: 100,
    zeroVolumeSymbol: buildSymbols(100)[40]!,
  });
  const zeroVolumeAudit = control('ir09-zero-volume-audit', 'audit.py', [
    '--input', zeroVolumeFixture.inputRoot,
    '--out', resolve(runs, 'zero-volume/audit'),
    '--mode', 'synthetic',
  ]);
  const zeroVolumeCoverage = zeroVolumeAudit.code === 0
    ? readJsonFile<any>(resolve(runs, 'zero-volume/audit/coverage.json'))
    : {};
  const zeroVolumeSignal = zeroVolumeAudit.code === 0
    ? control('ir09-zero-volume-signal', 'signal.ts', [
      '--audit', resolve(runs, 'zero-volume/audit'),
      '--input', zeroVolumeFixture.inputRoot,
      '--out', resolve(runs, 'zero-volume/signal'),
      '--mode', 'synthetic',
      '--days', '20',
    ])
    : { code: -1, stdout: '', stderr: '' };
  record('IR09', 'a volume window of zeros is a legal window', 'positive',
    zeroVolumeAudit.code === 0 && zeroVolumeSignal.code === 0
    && (zeroVolumeCoverage.admissibility?.admissibleCount ?? 0) > 0,
    `the audit admits ${String(zeroVolumeCoverage.admissibility?.admissibleCount)} days and the signal exited `
    + `${zeroVolumeSignal.code}`);

  const negativeVolumeFixture = buildFixture({
    name: 'negative-volume',
    root: resolve(fixtureRoot, 'negative-volume'),
    symbolCount: 100,
    negativeVolumeSymbol: buildSymbols(100)[41]!,
  });
  const negativeVolumeAudit = control('ir09-negative-volume-audit', 'audit.py', [
    '--input', negativeVolumeFixture.inputRoot,
    '--out', resolve(runs, 'negative-volume/audit'),
    '--mode', 'synthetic',
  ]);
  const negativeVolumeCoverage = negativeVolumeAudit.code === 0
    ? readJsonFile<any>(resolve(runs, 'negative-volume/audit/coverage.json'))
    : {};
  const negativeVolumeReasons = (negativeVolumeCoverage.admissibility?.reasonCounts ?? {}) as Record<string, number>;
  record('IR09', 'a negative volume still refuses the whole day', 'negative',
    negativeVolumeAudit.code === 0
    && (negativeVolumeReasons.POST_IPO_REQUIRED_FACT_MISSING ?? 0) > 0,
    `the rejected days are ${canonicalJson(negativeVolumeReasons)}`);

  // -- IR08: the failure paths keep a terminal and the progress is bounded -----
  const truncatedWarmup = buildFixture({
    name: 'short-warmup',
    root: resolve(fixtureRoot, 'short-warmup'),
    symbolCount: 100,
    warmupPriorSessions: 400,
  });
  const truncatedRoot = resolve(runs, 'short-warmup/audit');
  const truncatedRun = control('ir08-short-warmup-audit', 'audit.py', [
    '--input', truncatedWarmup.inputRoot,
    '--out', truncatedRoot,
    '--mode', 'synthetic',
  ]);
  const truncatedTerminal = existsSync(resolve(truncatedRoot, 'terminal.json'))
    ? readJsonFile<any>(resolve(truncatedRoot, 'terminal.json'))
    : null;
  record('IR08', 'a failure before the first bar still leaves a terminal state', 'positive',
    truncatedRun.code === 2 && truncatedTerminal !== null && truncatedTerminal.status === 'BLOCKED_EXTERNAL'
    && truncatedTerminal.reason === 'warmup_absent',
    `the short warmup exited ${truncatedRun.code} and the terminal carries `
    + `${truncatedTerminal === null ? 'nothing' : `${truncatedTerminal.status}/${truncatedTerminal.reason}`}`);
  const progressLines = audit.stdout.split('\n').filter((line) => line.includes('"progress":"verified_canonical_shard"'));
  record('IR08', 'the progress of the audit is bounded by the number of shards', 'positive',
    progressLines.length === 2,
    `the audit printed ${progressLines.length} progress lines for 2 shards`);

  // -- IR04: the output root stays inside the work directory ------------------
  const tmpOutput = control('ir04-tmp-output', 'verify.ts', [
    '--audit', baseAuditRoot,
    '--signal', baseSignalRoot,
    '--input', base.inputRoot,
    '--out', '/tmp/outside-work',
    '--mode', 'synthetic',
  ]);
  record('IR04', 'an output root outside the work directory is refused', 'negative',
    tmpOutput.code === 1 && tmpOutput.stderr.includes('output_root_outside_work'),
    `the output outside the work directory was refused with exit ${tmpOutput.code}: ${tmpOutput.stderr.trim().slice(0, 160)}`);
  const aliasRoot = resolve(runs, 'alias');
  mkdirSync(resolve(runs, 'actual-alias'), { recursive: false });
  symlinkSync(resolve(runs, 'actual-alias'), aliasRoot);
  const symlinkOutput = control('ir04-symlink-output', 'verify.ts', [
    '--audit', baseAuditRoot,
    '--signal', baseSignalRoot,
    '--input', base.inputRoot,
    '--out', resolve(aliasRoot, 'result'),
    '--mode', 'synthetic',
  ]);
  record('IR04', 'an output root behind a symbolic link is refused', 'negative',
    symlinkOutput.code === 1
    && (symlinkOutput.stderr.includes('output_root_symlink_ancestor')
      || symlinkOutput.stderr.includes('output_root_escapes_work')),
    `the output behind a symbolic link was refused with exit ${symlinkOutput.code}: ${symlinkOutput.stderr.trim().slice(0, 160)}`);

  // -- IR05: the matrix never removes what already exists ---------------------
  const existingRoot = resolve(runs, 'existing-root');
  mkdirSync(existingRoot, { recursive: true });
  writeFileSync(resolve(existingRoot, 'sentinel.txt'), 'the evidence of the first run\n', 'utf8');
  const existingRun = control('ir05-existing-root', 'tests.ts', [
    '--work', work,
    '--out', existingRoot,
  ]);
  record('IR05', 'a repeated run on an existing root refuses and removes nothing', 'negative',
    existingRun.code === 1 && existsSync(resolve(existingRoot, 'sentinel.txt')),
    `the repeated run exited ${existingRun.code} and the sentinel of the first run still exists`);
  const concurrentRoot = resolve(runs, 'concurrent-tests');
  mkdirSync(resolve(work, 'runs'), { recursive: true });
  const concurrentTests = await Promise.all([
    runCliAsync('tests.ts', ['--work', work, '--out', concurrentRoot, '--claim-only']),
    runCliAsync('tests.ts', ['--work', work, '--out', concurrentRoot, '--claim-only']),
  ]);
  for (const [index, result] of concurrentTests.entries()) {
    controls.push({
      name: `ir05-concurrent-tests-${index}`,
      command: ['node', ...NODE_RUNNER, resolve(DAILY, 'tests.ts'), '--work', work, '--out', concurrentRoot, '--claim-only'],
      code: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
    });
  }
  const testWinners = concurrentTests.filter((entry) => entry.code === 0);
  const testLosers = concurrentTests.filter((entry) => entry.code !== 0);
  record('IR05', 'two concurrent matrix runs on the same root leave exactly one owner', 'positive',
    testWinners.length === 1 && testLosers.length === 1 && existsSync(resolve(concurrentRoot, 'owner.json')),
    `the concurrent runs exited ${concurrentTests.map((entry) => entry.code).join(', ')} and the owner file exists`);

  // -- IR01: the derived numbers are bound back to the pinned shards -----------
  const mutations: { name: string; rewrite: (bar: Record<string, any>) => void }[] = [
    { name: 'volume-rewrite', rewrite: (bar) => { if (bar.basis === 'qfq') bar.volume = bar.volume * 2; } },
    { name: 'one-close', rewrite: (bar) => { if (bar.basis === 'qfq') bar.close = bar.close * 1.00001; } },
    {
      name: 'source-unit-lie',
      rewrite: (bar) => {
        bar.sourcePath = 'forged';
        bar.sourceSha256 = '0'.repeat(64);
        bar.canonicalLine = 999999;
        bar.volumeUnit = 'SHARES_CONFIRMED';
        bar.priceUnit = 'USD_PER_SHARE';
      },
    },
  ];
  for (const mutation of mutations) {
    const mutatedRoot = resolve(runs, `ir01-${mutation.name}/audit`);
    copyTree(baseAuditRoot, mutatedRoot);
    rewriteBars(mutatedRoot, mutation.rewrite);
    resignAudit(mutatedRoot);
    const mutatedSignal = control(`ir01-${mutation.name}-signal`, 'signal.ts', [
      '--audit', mutatedRoot,
      '--input', base.inputRoot,
      '--out', resolve(runs, `ir01-${mutation.name}/signal`),
      '--mode', 'synthetic',
      '--days', '20',
    ]);
    record('IR01', `the signal refuses an audit output whose ${mutation.name} was rewritten`, 'negative',
      mutatedSignal.code === 1,
      `the rewritten audit was refused with exit ${mutatedSignal.code}: ${mutatedSignal.stderr.trim().slice(0, 200)}`);
    const mutatedVerify = control(`ir01-${mutation.name}-verify`, 'verify.ts', [
      '--audit', mutatedRoot,
      '--signal', baseSignalRoot,
      '--input', base.inputRoot,
      '--out', resolve(runs, `ir01-${mutation.name}/verify`),
      '--mode', 'synthetic',
    ]);
    record('IR01', `the verifier refuses an audit output whose ${mutation.name} was rewritten`, 'negative',
      mutatedVerify.code === 1,
      `the rewritten audit was refused with exit ${mutatedVerify.code}: ${mutatedVerify.stderr.trim().slice(0, 200)}`);
  }

  // -- IR02: the complete and unique decision date x configuration matrix -----
  const signalMutations: { name: string; mutate: (document: Record<string, any>) => void }[] = [
    { name: 'delete-row', mutate: (document) => { document.days = document.days.slice(0, -1); } },
    { name: 'duplicate-row', mutate: (document) => { document.days[document.days.length - 1] = document.days[0]; } },
    {
      name: 'only-first-config',
      mutate: (document) => { document.days = document.days.filter((day: any) => day.configId === 'r15-band6'); },
    },
    {
      name: 'extra-date',
      mutate: (document) => {
        const copy = document.days[0];
        copy.decisionDate = '2030-01-02';
        document.days.push(copy);
      },
    },
    {
      name: 'unknown-config',
      mutate: (document) => {
        const copy = document.days[0];
        copy.configId = 'invented-arm';
        document.days.push(copy);
      },
    },
  ];
  for (const mutation of signalMutations) {
    const mutatedRoot = resolve(runs, `ir02-${mutation.name}/signal`);
    copyTree(baseSignalRoot, mutatedRoot);
    const document = readJsonFile<any>(resolve(mutatedRoot, 'signal.json'));
    mutation.mutate(document);
    writeFileSync(resolve(mutatedRoot, 'signal.json'), `${canonicalJson(document)}\n`, 'utf8');
    resignSignal(mutatedRoot);
    const mutatedVerify = control(`ir02-${mutation.name}-verify`, 'verify.ts', [
      '--audit', baseAuditRoot,
      '--signal', mutatedRoot,
      '--input', base.inputRoot,
      '--out', resolve(runs, `ir02-${mutation.name}/verify`),
      '--mode', 'synthetic',
    ]);
    record('IR02', `the verifier refuses a signal output with ${mutation.name}`, 'negative',
      mutatedVerify.code === 1,
      `the mutated signal was refused with exit ${mutatedVerify.code}: ${mutatedVerify.stderr.trim().slice(0, 200)}`);
  }
  const daysBypass = control('ir02-days-bypass-signal', 'signal.ts', [
    '--audit', baseAuditRoot,
    '--input', base.inputRoot,
    '--out', resolve(runs, 'ir02-days-bypass/signal'),
    '--mode', 'synthetic',
    '--days', '5',
  ]);
  record('IR02', 'a segment of another length than the contract is refused', 'negative',
    daysBypass.code === 1 && daysBypass.stderr.includes('decision_days_refused'),
    `the segment of five days was refused with exit ${daysBypass.code}: ${daysBypass.stderr.trim().slice(0, 200)}`);

  // -- IR03: the manifest, the metadata and the sealed root -------------------
  const manifestLie = resolve(runs, 'ir03-manifest-lie/signal');
  copyTree(baseSignalRoot, manifestLie);
  writeFileSync(
    resolve(manifestLie, 'signal-manifest.json'),
    `${canonicalJson({ outputs: { 'signal.json': '0'.repeat(64) }, identity: { mode: 'PINNED' } })}\n`,
    'utf8',
  );
  const manifestLieVerify = control('ir03-manifest-lie-verify', 'verify.ts', [
    '--audit', baseAuditRoot,
    '--signal', manifestLie,
    '--input', base.inputRoot,
    '--out', resolve(runs, 'ir03-manifest-lie/verify'),
    '--mode', 'synthetic',
  ]);
  record('IR03', 'the verifier refuses a sealed manifest that does not describe the signal', 'negative',
    manifestLieVerify.code === 1,
    `the false manifest was refused with exit ${manifestLieVerify.code}`);

  const metadataMutations: { name: string; mutate: (document: Record<string, any>) => void }[] = [
    {
      name: 'initial-state-lie',
      mutate: (document) => { document.statements.initialState.equity = 1; },
    },
    {
      name: 'flags-lie',
      mutate: (document) => {
        document.admissibility.days[0].observableCount = 1;
        document.selection.runLength = 99999;
      },
    },
    {
      name: 'input-hash-lie',
      mutate: (document) => { document.inputs.dailyBarsSha256 = '0'.repeat(64); },
    },
    {
      name: 'config-lie',
      mutate: (document) => { document.configs[0].sha256 = '0'.repeat(64); },
    },
  ];
  for (const mutation of metadataMutations) {
    const mutatedRoot = resolve(runs, `ir03-${mutation.name}/signal`);
    copyTree(baseSignalRoot, mutatedRoot);
    const document = readJsonFile<any>(resolve(mutatedRoot, 'signal.json'));
    mutation.mutate(document);
    writeFileSync(resolve(mutatedRoot, 'signal.json'), `${canonicalJson(document)}\n`, 'utf8');
    resignSignal(mutatedRoot);
    const mutatedVerify = control(`ir03-${mutation.name}-verify`, 'verify.ts', [
      '--audit', baseAuditRoot,
      '--signal', mutatedRoot,
      '--input', base.inputRoot,
      '--out', resolve(runs, `ir03-${mutation.name}/verify`),
      '--mode', 'synthetic',
    ]);
    record('IR03', `the verifier refuses a signal output with ${mutation.name}`, 'negative',
      mutatedVerify.code === 1,
      `the mutated metadata was refused with exit ${mutatedVerify.code}: ${mutatedVerify.stderr.trim().slice(0, 200)}`);
  }
  const extraFileRoot = resolve(runs, 'ir03-extra-file/signal');
  copyTree(baseSignalRoot, extraFileRoot);
  writeFileSync(resolve(extraFileRoot, 'undeclared.json'), '{}\n', 'utf8');
  const extraFileVerify = control('ir03-extra-file-verify', 'verify.ts', [
    '--audit', baseAuditRoot,
    '--signal', extraFileRoot,
    '--input', base.inputRoot,
    '--out', resolve(runs, 'ir03-extra-file/verify'),
    '--mode', 'synthetic',
  ]);
  record('IR03', 'the verifier refuses a signal root that carries an undeclared file', 'negative',
    extraFileVerify.code === 1,
    `the undeclared file was refused with exit ${extraFileVerify.code}`);

  // -- G1-04: the 121 close window and the causal truncation ------------------
  const selected = (signalDocument.selection?.decisionDates ?? []) as string[];
  const expectedDays = base.expectedAdmissibleDates.slice(0, 20);
  record('G1-04', 'the decision days carry a complete 121 close window', 'positive',
    selected.length === 20 && canonicalJson(selected) === canonicalJson(expectedDays),
    `the selected days are ${canonicalJson(selected)} and the expected days are ${canonicalJson(expectedDays)}`);
  const future = buildFixture({
    name: 'future-change',
    root: resolve(fixtureRoot, 'future-change'),
    symbolCount: 100,
    overrideQfqClose: { symbol: buildSymbols(100)[0]!, index: TARGET_START_INDEX + 1, value: 999.5 },
  });
  const futureAudit = control('g1-04-future-audit', 'audit.py', [
    '--input', future.inputRoot,
    '--out', resolve(runs, 'future-change/audit'),
    '--mode', 'synthetic',
  ]);
  const futureSignal = futureAudit.code === 0
    ? control('g1-04-future-signal', 'signal.ts', [
      '--audit', resolve(runs, 'future-change/audit'),
      '--input', future.inputRoot,
      '--out', resolve(runs, 'future-change/signal'),
      '--mode', 'synthetic',
      '--days', '20',
    ])
    : { code: -1, stdout: '', stderr: '' };
  let futureSame = false;
  let futureDetail = 'the future run did not complete';
  if (futureSignal.code === 0) {
    const futureDocument = readJsonFile<any>(resolve(runs, 'future-change/signal/signal.json'));
    const originalFirst = (signalDocument.days ?? []).filter((day: any) => day.decisionDate === selected[0]);
    const futureFirst = (futureDocument.days ?? []).filter((day: any) => day.decisionDate === selected[0]);
    futureSame = canonicalJson(originalFirst) === canonicalJson(futureFirst);
    futureDetail = `the decision day ${selected[0]} is unchanged: ${futureSame}`;
  }
  record('G1-04', 'a value that is written after the decision date cannot change the signal of the decision date', 'negative',
    futureSame,
    futureDetail);

  // -- G1-05: the tampered rank, the tampered weight and the tampered config ---
  const tamperedSignalRoot = resolve(runs, 'tampered-signal/signal');
  copyTree(baseSignalRoot, tamperedSignalRoot);
  const tamperedSignalDocument = readJsonFile<any>(resolve(tamperedSignalRoot, 'signal.json'));
  tamperedSignalDocument.days[0].stockRanks[0].score = tamperedSignalDocument.days[0].stockRanks[0].score + 0.5;
  writeFileSync(resolve(tamperedSignalRoot, 'signal.json'), `${canonicalJson(tamperedSignalDocument)}\n`, 'utf8');
  resignSignal(tamperedSignalRoot);
  const tamperedRank = control('g1-05-tampered-rank-verify', 'verify.ts', [
    '--audit', baseAuditRoot,
    '--signal', tamperedSignalRoot,
    '--input', base.inputRoot,
    '--out', resolve(runs, 'tampered-signal/verify'),
    '--mode', 'synthetic',
  ]);
  record('G1-05', 'a tampered rank is refused by the verifier', 'negative',
    tamperedRank.code === 1,
    `the tampered rank was refused with exit ${tamperedRank.code}`);

  // -- G1-06: the denominators ----------------------------------------------
  const firstDay = (signalDocument.days ?? [])[0];
  record('G1-06', 'the observable, the excluded and the blocked denominators close the mother set', 'positive',
    firstDay !== undefined
    && firstDay.observedUniverseCount + firstDay.unavailableSymbolCount === 100,
    `the first day observes ${String(firstDay?.observedUniverseCount)} of 100 and reports ${String(firstDay?.unavailableSymbolCount)} unavailable`);
  const reduced = buildFixture({
    name: 'reduced-parent',
    root: resolve(fixtureRoot, 'reduced-parent'),
    symbolCount: 99,
  });
  const reducedAudit = control('g1-06-reduced-parent-audit', 'audit.py', [
    '--input', reduced.inputRoot,
    '--out', resolve(runs, 'reduced-parent/audit'),
    '--mode', 'synthetic',
  ]);
  const reducedCoverage = reducedAudit.code === 0
    ? readJsonFile<any>(resolve(runs, 'reduced-parent/audit/coverage.json'))
    : {};
  record('G1-06', 'a mother set of 99 is never inflated to 100', 'negative',
    reducedAudit.code === 0 && reducedCoverage.motherSet?.count === 99,
    `the audit reports the mother set of ${String(reducedCoverage.motherSet?.count)} it really covered`);
  const permuted = buildFixture({
    name: 'permuted-parent',
    root: resolve(fixtureRoot, 'permuted-parent'),
    symbolCount: 100,
    permuteInShards: { left: buildSymbols(100)[11]!, right: buildSymbols(100)[12]!, index: TARGET_START_INDEX + 1 },
  });
  const permutedAudit = control('g1-06-permuted-parent-audit', 'audit.py', [
    '--input', permuted.inputRoot,
    '--out', resolve(runs, 'permuted-parent/audit'),
    '--mode', 'synthetic',
  ]);
  record('G1-06', 'a member permutation is refused against the pinned canonical data', 'negative',
    permutedAudit.code === 1 && permutedAudit.stderr.includes('canonical_divergence'),
    `the permuted mother set was refused with exit ${permutedAudit.code}: ${permutedAudit.stderr.trim().slice(0, 160)}`);

  // -- G1-07: the axis, the unit and the illegal bar --------------------------
  record('G1-07', 'the volume unit is reported as unknown and never guessed', 'positive',
    coverage.bars?.volumeUnit === 'UNKNOWN' && typeof coverage.bars?.volumeUnitReason === 'string',
    `the volume unit is ${String(coverage.bars?.volumeUnit)}`);
  const illegal = buildFixture({
    name: 'illegal-ohlc',
    root: resolve(fixtureRoot, 'illegal-ohlc'),
    symbolCount: 100,
    illegalOhlc: { symbol: buildSymbols(100)[9]!, index: TARGET_START_INDEX + 1 },
  });
  const illegalAudit = control('g1-07-illegal-ohlc-audit', 'audit.py', [
    '--input', illegal.inputRoot,
    '--out', resolve(runs, 'illegal-ohlc/audit'),
    '--mode', 'synthetic',
  ]);
  const illegalBars = illegalAudit.code === 0
    ? readFileSync(resolve(runs, 'illegal-ohlc/audit/daily-bars.jsonl'), 'utf8')
      .split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>)
    : [];
  const illegalMissing = illegalAudit.code === 0
    ? readFileSync(resolve(runs, 'illegal-ohlc/audit/missing-keys.jsonl'), 'utf8')
      .split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>)
    : [];
  const illegalBar = illegalBars.find((bar) => bar.symbol === buildSymbols(100)[9]
    && bar.date === CALENDAR[TARGET_START_INDEX + 1] && bar.basis === 'qfq');
  record('G1-07', 'an illegal OHLC order is not counted as a valid bar', 'positive',
    illegalAudit.code === 0 && illegalBar === undefined
    && illegalMissing.some((entry) => entry.reason === 'INVALID_OHLC_OR_PRICE'),
    `the illegal bar is absent from the bars and recorded as ${illegalMissing.filter((entry) => entry.reason === 'INVALID_OHLC_OR_PRICE').length} invalid rows`);
  const mismatch = buildFixture({
    name: 'basis-mismatch',
    root: resolve(fixtureRoot, 'basis-mismatch'),
    symbolCount: 100,
    adjustTypeMismatch: { symbol: buildSymbols(100)[10]!, index: TARGET_START_INDEX + 1 },
  });
  const mismatchAudit = control('g1-07-basis-mismatch-audit', 'audit.py', [
    '--input', mismatch.inputRoot,
    '--out', resolve(runs, 'basis-mismatch/audit'),
    '--mode', 'synthetic',
  ]);
  const mismatchCoverage = mismatchAudit.code === 0
    ? readJsonFile<any>(resolve(runs, 'basis-mismatch/audit/coverage.json'))
    : {};
  record('G1-07', 'a row whose declared basis contradicts its axis is refused', 'negative',
    mismatchAudit.code === 0 && (mismatchCoverage.counts?.basisMismatchCount ?? 0) > 0,
    `the audit recorded ${String(mismatchCoverage.counts?.basisMismatchCount)} basis mismatches`);

  // -- G1-08: the reproducibility, the concurrency and the refusal -----------
  const secondVerify = control('g1-08-second-verify', 'verify.ts', [
    '--audit', baseAuditRoot,
    '--signal', baseSignalRoot,
    '--input', base.inputRoot,
    '--out', resolve(runs, 'base/verify-2'),
    '--mode', 'synthetic',
  ]);
  const firstReport = readFileSync(resolve(baseVerifyRoot, 'verify-report.json'), 'utf8');
  const secondReport = secondVerify.code === 0
    ? readFileSync(resolve(runs, 'base/verify-2/verify-report.json'), 'utf8')
    : '';
  record('G1-08', 'the verifier is repeatable over the same inputs', 'positive',
    secondVerify.code === 0 && firstReport === secondReport,
    `the two verifier reports are byte identical: ${firstReport === secondReport}`);
  const rerun = control('g1-08-rerun-signal', 'signal.ts', [
    '--audit', baseAuditRoot,
    '--input', base.inputRoot,
    '--out', baseSignalRoot,
    '--mode', 'synthetic',
    '--days', '20',
  ]);
  const signalAfterRerun = fileDigest(resolve(baseSignalRoot, 'signal.json'));
  const signalBeforeRerun = (readJsonFile<any>(resolve(baseSignalRoot, 'signal-manifest.json')).outputs as Record<string, string>)['signal.json'];
  record('G1-08', 'a repeated run on the same output root is refused and overwrites nothing', 'negative',
    rerun.code === 1 && signalAfterRerun === signalBeforeRerun,
    `the repeated run exited ${rerun.code} and the signal bytes are unchanged: ${signalAfterRerun === signalBeforeRerun}`);
  const concurrentRootSignal = resolve(runs, 'concurrent/signal');
  mkdirSync(resolve(concurrentRootSignal, '..'), { recursive: true });
  const concurrent = await Promise.all([
    runCliAsync('signal.ts', [
      '--audit', baseAuditRoot, '--input', base.inputRoot, '--out', concurrentRootSignal, '--mode', 'synthetic', '--days', '20',
    ]),
    runCliAsync('signal.ts', [
      '--audit', baseAuditRoot, '--input', base.inputRoot, '--out', concurrentRootSignal, '--mode', 'synthetic', '--days', '20',
    ]),
  ]);
  for (const [index, result] of concurrent.entries()) {
    controls.push({
      name: `g1-08-concurrent-signal-${index}`,
      command: ['node', ...NODE_RUNNER, resolve(DAILY, 'signal.ts'), '--audit', baseAuditRoot, '--input', base.inputRoot, '--out', concurrentRootSignal, '--mode', 'synthetic', '--days', '20'],
      code: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
    });
  }
  const winners = concurrent.filter((entry) => entry.code === 0);
  const losers = concurrent.filter((entry) => entry.code !== 0);
  record('G1-08', 'two concurrent processes on the same output root leave exactly one owner', 'positive',
    winners.length === 1 && losers.length === 1 && existsSync(resolve(concurrentRootSignal, 'owner.json')),
    `the concurrent runs exited ${concurrent.map((entry) => entry.code).join(', ')} and the owner file exists`);
  record('G1-08', 'the process that lost the race writes nothing into the output root of the winner', 'negative',
    losers.length === 1 && (losers[0]!.stderr.includes('output_root_exists')),
    `the loser reported ${losers[0]?.stderr.trim().slice(0, 120) ?? 'nothing'}`);

  // -- G1-10: the economic zero --------------------------------------------
  const tamperedEconomicRoot = resolve(runs, 'tampered-economic/signal');
  copyTree(baseSignalRoot, tamperedEconomicRoot);
  const tamperedEconomicDocument = readJsonFile<any>(resolve(tamperedEconomicRoot, 'signal.json'));
  tamperedEconomicDocument.days[0].filledQuantity = 100;
  writeFileSync(resolve(tamperedEconomicRoot, 'signal.json'), `${canonicalJson(tamperedEconomicDocument)}\n`, 'utf8');
  resignSignal(tamperedEconomicRoot);
  const tamperedEconomic = control('g1-10-tampered-economic-verify', 'verify.ts', [
    '--audit', baseAuditRoot,
    '--signal', tamperedEconomicRoot,
    '--input', base.inputRoot,
    '--out', resolve(runs, 'tampered-economic/verify'),
    '--mode', 'synthetic',
  ]);
  record('G1-10', 'a signal output that carries an execution record is refused', 'negative',
    tamperedEconomic.code === 1,
    `the execution record was refused with exit ${tamperedEconomic.code}`);
  record('G1-10', 'the run declares zero economic producer, orders, funds and NAV writes', 'positive',
    (signalDocument.economic?.producerInvocations ?? -1) === 0
    && (signalDocument.economic?.orders ?? -1) === 0
    && (signalDocument.economic?.fundsMoved ?? -1) === 0
    && (signalDocument.economic?.navWrites ?? -1) === 0
    && signalDocument.economic?.productionAccess === false,
    `the economic block is ${canonicalJson(signalDocument.economic)}`);
  record('G1-10', 'the coverage status is honest about the economic and the full market readiness', 'positive',
    coverage.coverageStatus?.economicReady?.value === false
    && coverage.coverageStatus?.fullMarketReady?.value === false
    && typeof coverage.coverageStatus?.economicReady?.reason === 'string',
    `the coverage status is ${canonicalJson(coverage.coverageStatus?.economicReady)}`);
  record('G1-10', 'the run receipt and the terminal state of the run are retained', 'positive',
    existsSync(resolve(baseAuditRoot, 'terminal.json'))
    && existsSync(resolve(baseAuditRoot, 'run-receipt.json'))
    && existsSync(resolve(baseSignalRoot, 'run-receipt.json'))
    && existsSync(resolve(baseSignalRoot, 'terminal.json'))
    && existsSync(resolve(baseVerifyRoot, 'terminal.json')),
    'the audit, the signal and the verifier keep their receipt and their terminal state');

  // -- the parts that this attempt cannot test ------------------------------
  recordUntested('G1-09', 'the real short segment of the 58 canonical shards',
    'NOT TESTED IN R1: the complete 58 shard audit and the real short segment belong to the final '
    + 'review of the root on the final bytes of this candidate; the synthetic fixture is never reported '
    + 'as the real segment');
  recordUntested('G1-07', 'the real 58 shard ordered line digest',
    'NOT TESTED IN R1: the digest of the 58 ordered shards is verified by the root run against the '
    + 'declared canonical digest of 1128');

  writeMatrix(outRoot);
  const failed = rows.filter((row) => !row.ok && row.untested !== true);
  const untested = rows.filter((row) => row.untested === true);
  say(`the matrix has ${rows.length} rows, ${failed.length} failed and ${untested.length} are untested`);
  return failed.length === 0 ? EXIT_OK : EXIT_FAIL;
}

/** Write the matrix of the acceptance run. */
function writeMatrix(outRoot: string): void {
  const untested = rows.filter((row) => row.untested === true);
  const failed = rows.filter((row) => !row.ok && row.untested !== true);
  const passed = rows.filter((row) => row.ok && row.untested !== true);
  const report = {
    schemaVersion: 'leader.daily-goal1.acceptance-matrix.v1',
    stageId: STAGE_ID,
    attempt: ATTEMPT,
    contractVersion: CONTRACT_VERSION,
    rows,
    summary: {
      total: rows.length,
      passed: passed.length,
      failed: failed.length,
      untested: untested.length,
      positive: rows.filter((row) => row.control === 'positive' && row.untested !== true).length,
      negative: rows.filter((row) => row.control === 'negative').length,
      verdict: failed.length > 0
        ? 'FAILED'
        : untested.length > 0
          ? 'PASSED_WITH_UNTESTED'
          : 'PASSED',
    },
    untested: untested.map((row) => ({ id: row.id, invariant: row.invariant, detail: row.detail })),
    controls: controls.map((control) => ({
      name: control.name,
      command: control.command,
      exit: control.code,
      stdoutBytes: control.stdout.length,
      stderrBytes: control.stderr.length,
    })),
    synthetic: {
      isRealRun: false,
      note: 'every row of this matrix ran on a synthetic fixture; a synthetic fixture is never a real '
        + 'short segment and never the pinned identity of 1128',
    },
    economic: {
      producerInvocations: 0,
      orders: 0,
      fundsMoved: 0,
      navWrites: 0,
      simulatedFills: 0,
      networkRequests: 0,
      productionAccess: false,
    },
  };
  writeCanonicalJson(resolve(outRoot, 'acceptance-matrix.json'), report);
  writeRunReceipt(outRoot, { command: 'tests' });
  writeTerminal(outRoot, {
    status: report.summary.verdict,
    exitCode: failed.length === 0 ? EXIT_OK : EXIT_FAIL,
    mode: 'SYNTHETIC',
    label: 'G1_MATRIX',
    reason: `${failed.length} of ${report.summary.total} rows failed and ${untested.length} are untested`,
  });
  for (const row of rows) {
    say(`${row.untested === true ? 'UNTESTED' : row.ok ? 'PASS' : 'FAIL'} ${row.id} ${row.control} ${row.invariant} :: ${row.detail}`);
  }
}

const invokedDirectly = process.argv[1] !== undefined && process.argv[1].includes('daily-inputs/tests.ts');

if (invokedDirectly) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(`unexpected_error: ${String(error)}\n`);
      process.exitCode = EXIT_FAIL;
    });
}
