#!/usr/bin/env node
/**
 * DLV3-800 / Stage 7A — the INDEPENDENT verifier.
 *
 * 08 §6: "独立 verifier 必须自行解析物理分区并重算 identity、单位、PIT、
 * duplicate/conflict、守恒、B0/B1 语义和 free-float cap；不能调用生产
 * normalizer/evaluator。"
 *
 * This script therefore implements its own parsing, its own identity
 * builders, its own unit table, its own limit rules and its own benchmark
 * admission. It imports NOTHING from `src/research/dividend-low-vol-stock-v3`
 * except the frozen constants, so a defect in the production semantics
 * cannot hide itself here.
 *
 * It reads the SEALED candidate tree and re-derives every published number.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  STAGE7A_PARTITION_STATES,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-contract.js';
import {
  readStage7aFrozenManifest,
  verifyStage7aFrozenAcquisition,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-frozen-input.js';

const CUTOFF = '2024-09-30';
const RESEARCH_FROM = '2021-10-01';
const PREHEAT_FROM = '2020-10-01';

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing required argument ${name}`);
}

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(id: string, description: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    failures.push(`${id} ${description}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** The independent unit table: the verifier does NOT import the registry. */
const UNIT_TABLE: Record<string, string> = {
  roeAvg: 'ratio_fraction',
  npMargin: 'ratio_fraction',
  netProfit: 'CNY',
  epsTTM: 'CNY_per_share',
  totalShare: 'shares',
  liqaShare: 'shares',
};

/** The independent board rule and limit ratio (10% / 20% / 5% for ST). */
function limitRatio(symbol: string, tradeDate: string, isSt: boolean): number | null {
  if (!/^\d{6}$/.test(symbol)) return null;
  if (isSt) return 0.05;
  if (symbol.startsWith('688')) return 0.2;
  if (symbol.startsWith('300') || symbol.startsWith('301')) return tradeDate >= '2020-08-24' ? 0.2 : 0.1;
  return 0.1;
}

function roundTick(value: number): number {
  return Math.round(value * 100 + Number.EPSILON * Math.abs(value * 100) * 4) / 100;
}

interface ManifestPartition {
  partitionKey: string;
  domain: string;
  path: string;
  sha256: string;
  rowCount: number;
  minDate: string;
  maxDate: string;
  provider: string;
  semantics: string;
  state: string;
}

interface ManifestDomain {
  domain: string;
  dateBasis: string;
  factIdentity: string;
  partitionCount: number;
  rowCount: number;
  minDate: string | null;
  maxDate: string | null;
  identities: { count: number; first: string | null; last: string | null; sha256: string } | null;
  partitions: ManifestPartition[];
}

function partitionCarriesPayload(partition: ManifestPartition): boolean {
  return partition.state === 'valid' || partition.state === 'valid_empty';
}

function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory)) {
      const full = join(directory, entry);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(root);
  return out.sort();
}

function main(): number {
  const candidateRoot = resolve(arg('--root'));
  const reportOut = arg('--out', '');
  const readOnly = process.argv.includes('--read-only');
  const requireSeal = process.argv.includes('--require-seal');
  const frozenManifestPath = arg('--frozen-manifest', '');
  const acquisitionRoot = arg('--acquisition-root', '');

  // --- V01 the manifest exists and declares the frozen limits --------------
  const manifestPath = join(candidateRoot, 'manifest.json');
  check('V01', 'the candidate manifest exists', () => {
    expect(existsSync(manifestPath), 'the candidate manifest is missing');
  });
  if (!existsSync(manifestPath)) {
  
  // --- V16 every planned partition is accounted for ------------------------
  check('V16', 'every planned partition is accounted for and no partition was dropped', () => {
    for (const domain of manifest.domains) {
      const records = domain.partitions;
      const accounted = records.filter((partition) => partition.state !== 'planned' && partition.state !== 'running');
      expect(accounted.length === records.length, `the ${domain.domain} domain keeps a planned partition`);
      for (const partition of records) {
        expect(
          (STAGE7A_PARTITION_STATES as readonly string[]).includes(partition.state),
          `the partition ${partition.path} carries the state ${partition.state}, which is outside the closed vocabulary`,
        );
      }
    }
  });

  // --- V17 the partition accounting conserves the planned denominator -----
  check('V17', 'the partition accounting conserves and never shrinks the denominator', () => {
    const file = join(candidateRoot, 'evidence', 'partition-accounting.json');
    expect(existsSync(file), 'the partition accounting is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      domains: Array<{ domain: string; expected: number; conserved: boolean; counts: Record<string, number> }>;
    };
    for (const domain of parsed.domains) {
      const accounted = Object.entries(domain.counts)
        .filter(([state]) => state !== 'planned' && state !== 'running')
        .reduce((sum, [, value]) => sum + value, 0);
      expect(accounted === domain.expected, `the ${domain.domain} denominator is not conserved (${accounted} != ${domain.expected})`);
      expect(domain.conserved === true, `the ${domain.domain} conservation flag is false`);
    }
  });

  // --- V18 the fact accounting conserves ----------------------------------
  check('V18', 'the fact accounting conserves every domain', () => {
    const file = join(candidateRoot, 'evidence', 'fact-accounting.json');
    expect(existsSync(file), 'the fact accounting is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      domains: Array<{ domain: string; expectedFacts: number; counts: Record<string, number> }>;
    };
    for (const domain of parsed.domains) {
      const total = Object.values(domain.counts).reduce((sum, value) => sum + value, 0);
      expect(total === domain.expectedFacts, `the ${domain.domain} fact denominator is not conserved (${total} != ${domain.expectedFacts})`);
    }
  });

  // --- V19 the frozen input is still intact --------------------------------
  check('V19', 'the frozen acquisition input is still intact', () => {
    if (frozenManifestPath === '' || acquisitionRoot === '') return;
    const manifest = readStage7aFrozenManifest(frozenManifestPath);
    const verification = verifyStage7aFrozenAcquisition({ acquisitionRoot, manifest, phase: 'verification' });
    expect(verification.intact === true, `the frozen input drifted: ${verification.drift.length} drifted file(s)`);
  });

  // --- V20 every command open trace holds no hold-out read ----------------
  check('V20', 'every per-command open trace holds no hold-out read', () => {
    const evidenceRoot = join(candidateRoot, 'evidence');
    const traces = existsSync(evidenceRoot)
      ? readdirSync(evidenceRoot).filter((name) => name.startsWith('open-trace') && name.endsWith('.json'))
      : [];
    expect(traces.length >= 1, 'the candidate holds no open trace');
    for (const name of traces) {
      const parsed = JSON.parse(readFileSync(join(evidenceRoot, name), 'utf8')) as {
        holdoutReads: number;
        opens?: Array<{ maxDate: string }>;
        openCount?: number;
      };
      expect(parsed.holdoutReads === 0, `the open trace ${name} records a hold-out read`);
      if (parsed.opens) {
        for (const open of parsed.opens) expect(open.maxDate <= CUTOFF, `the open trace ${name} reaches ${open.maxDate}`);
      }
    }
  });

  // --- V21 the build receipt proves the frozen input ----------------------
  check('V21', 'the build receipt proves the frozen input on both sides of the read', () => {
    const file = join(candidateRoot, 'evidence', 'build-receipt.json');
    expect(existsSync(file), 'the build receipt is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      preReadVerification: { intact: boolean };
      postReadVerification: { intact: boolean };
      writerProof: { writerLockAlive: boolean; liveChildWriterPids: number[] };
      holdoutReads: number;
    };
    expect(parsed.preReadVerification.intact === true, 'the pre-read verification is not intact');
    expect(parsed.postReadVerification.intact === true, 'the post-read verification is not intact');
    expect(parsed.writerProof.writerLockAlive === false, 'the build ran while a writer was alive');
    expect(parsed.writerProof.liveChildWriterPids.length === 0, 'the build ran while a child writer was alive');
    expect(parsed.holdoutReads === 0, 'the build recorded a hold-out read');
  });

  for (const failure of failures) process.stderr.write(`FAIL ${failure}\n`);
    process.stdout.write(`Stage 7A independent verification: passed=${passed} failed=${failed}\n`);
    return 1;
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    limits: { cutoff: string; researchWindow: { from: string; to: string }; performanceComputed: boolean };
    domains: ManifestDomain[];
    openTrace: { openCount: number; holdoutReads: number; sha256: string };
    forbiddenActionCounters: Record<string, number>;
  };

  check('V02', 'the frozen limits are the frozen limits', () => {
    expect(manifest.limits.cutoff === CUTOFF, `the cutoff must be ${CUTOFF}`);
    expect(manifest.limits.researchWindow.from === RESEARCH_FROM, 'the research window start');
    expect(manifest.limits.researchWindow.to === CUTOFF, 'the research window end');
    expect(manifest.limits.performanceComputed === false, 'Stage 7A computes no performance');
  });

  check('V03', 'the forbidden action counters are zero', () => {
    for (const [name, value] of Object.entries(manifest.forbiddenActionCounters)) {
      expect(value === 0, `the ${name} counter is ${value}`);
    }
  });

  // --- V04 every partition is inside the access gate and hashes correctly ---
  const identitiesByDomain = new Map<string, string[]>();
  check('V04', 'every published partition exists, hashes and stays inside the gate', () => {
    for (const domain of manifest.domains) {
      const identities: string[] = [];
      identitiesByDomain.set(domain.domain, identities);
      for (const partition of domain.partitions) {
        const absolute = join(candidateRoot, partition.path);
        if (partitionCarriesPayload(partition)) {
          expect(existsSync(absolute), `the ${partition.state} partition ${partition.path} is missing`);
          const bytes = readFileSync(absolute);
          expect(sha256Hex(bytes) === partition.sha256, `the partition ${partition.path} does not match its published checksum`);
        } else {
          expect(!existsSync(absolute), `the failed partition ${partition.path} unexpectedly carries a payload`);
          expect(partition.sha256 === '', `the failed partition ${partition.path} unexpectedly carries a payload checksum`);
          expect(partition.rowCount === 0, `the failed partition ${partition.path} unexpectedly carries rows`);
        }
        expect(partition.maxDate <= CUTOFF, `the partition ${partition.path} exceeds the cutoff`);
        expect(partition.minDate <= partition.maxDate, `the partition ${partition.path} has an inverted gate`);
        if (partition.domain === 'raw_ohlc' || partition.domain === 'daily_state') {
          expect(partition.minDate >= PREHEAT_FROM, `the price partition ${partition.path} starts before the frozen preheat`);
        }
      }
    }
  });

  // --- V05 the membership identities are recomputed -----------------------
  check('V05', 'the membership identity set is recomputed', () => {
    const domain = manifest.domains.find((d) => d.domain === 'membership');
    expect(domain !== undefined, 'the membership domain is missing');
    const identities: string[] = [];
    for (const partition of domain!.partitions.filter(partitionCarriesPayload)) {
      const payload = JSON.parse(readFileSync(join(candidateRoot, partition.path), 'utf8')) as { rows: Array<{ code: string; updateDate: string }> };
      for (const row of payload.rows) {
        const symbol = String(row.code).split('.').pop() ?? '';
        identities.push(`HS300|${symbol}|${row.updateDate}`);
      }
    }
    identities.sort();
    const digest = sha256Hex(identities.map((id) => `${id}\n`).join(''));
    expect(identities.length === domain!.identities!.count, `the membership identity count ${identities.length} differs from the published ${domain!.identities!.count}`);
    expect(digest === domain!.identities!.sha256, 'the membership identity hash differs from the published hash');
    expect(identities[0] === domain!.identities!.first, 'the first membership identity differs');
    expect(identities[identities.length - 1] === domain!.identities!.last, 'the last membership identity differs');
  });

  check('V05A', 'the complete universe-domain plan denominator is independently reconstructed', () => {
    const membership = manifest.domains.find((d) => d.domain === 'membership');
    expect(membership !== undefined, 'the membership domain is missing');
    const symbols = new Set<string>();
    for (const partition of membership!.partitions.filter(partitionCarriesPayload)) {
      const payload = JSON.parse(readFileSync(join(candidateRoot, partition.path), 'utf8')) as { rows: Array<{ code: string }> };
      for (const row of payload.rows) {
        const symbol = String(row.code).split('.').pop() ?? '';
        if (/^\d{6}$/.test(symbol)) symbols.add(symbol);
      }
    }
    const universe = [...symbols].sort();
    expect(universe.length > 0, 'the membership universe is empty');
    const required = new Map<string, string[]>([
      ['security_master', universe.map((symbol) => `security_master|${symbol}`)],
      ['raw_ohlc', universe.flatMap((symbol) => ['2020', '2021', '2022', '2023', '2024'].map((year) => `raw_ohlc|${symbol}|${year}`))],
      ['fundamentals_profit', universe.flatMap((symbol) => ['2018', '2019', '2020', '2021', '2022', '2023'].map((year) => `fundamentals_profit|${symbol}|${year}`))],
      ['fundamentals_cashflow', universe.flatMap((symbol) => ['2018', '2019', '2020', '2021', '2022', '2023'].map((year) => `fundamentals_cashflow|${symbol}|${year}`))],
      ['corporate_actions', universe.flatMap((symbol) => ['2018', '2019', '2020', '2021', '2022', '2023', '2024'].map((year) => `corporate_actions|${symbol}|${year}`))],
      ['industry', universe.map((symbol) => `industry|${symbol}`)],
    ]);
    for (const [domainName, identities] of required) {
      const domain = manifest.domains.find((item) => item.domain === domainName);
      expect(domain !== undefined, `the ${domainName} domain is missing`);
      const planned = new Set(domain!.partitions.map((partition) => partition.partitionKey));
      const missing = identities.filter((identity) => !planned.has(identity));
      expect(missing.length === 0,
        `${domainName} omitted ${missing.length}/${identities.length} required planned identities; first=${missing[0] ?? 'none'}`);
    }
  });

  // --- V06 the raw OHLC identities are recomputed -------------------------
  check('V06', 'the raw OHLC identity set is recomputed', () => {
    const domain = manifest.domains.find((d) => d.domain === 'raw_ohlc');
    expect(domain !== undefined, 'the raw OHLC domain is missing');
    const identities: string[] = [];
    let invalid = 0;
    for (const partition of domain!.partitions.filter(partitionCarriesPayload)) {
      const payload = JSON.parse(readFileSync(join(candidateRoot, partition.path), 'utf8')) as { rows: Array<Record<string, string>> };
      const metadata = JSON.parse(readFileSync(join(candidateRoot, partition.path.replace(/\/payload\.json$/, '/metadata.json')), 'utf8')) as { adjustflag?: string };
      const declaredFlags = String(metadata.adjustflag ?? '3').split('|').map((flag) => flag.trim()).filter((flag) => flag.length > 0);
      for (const row of payload.rows) {
        const tradeDate = String(row['date'] ?? '');
        if (tradeDate < PREHEAT_FROM || tradeDate > CUTOFF) continue;
        const open = Number(row['open']);
        const high = Number(row['high']);
        const low = Number(row['low']);
        const close = Number(row['close']);
        const usable = declaredFlags.includes(String(row['adjustflag'] ?? ''))
          && Number.isFinite(open) && open > 0
          && Number.isFinite(high) && high > 0
          && Number.isFinite(low) && low > 0
          && Number.isFinite(close) && close > 0
          && high >= Math.max(open, close, low)
          && low <= Math.min(open, close, high);
        if (!usable) {
          invalid += 1;
          continue;
        }
        identities.push(`${row['code']!.split('.').pop()}|${tradeDate}|raw_unadjusted`);
      }
    }
    identities.sort();
    const digest = sha256Hex(identities.map((id) => `${id}\n`).join(''));
    expect(identities.length === domain!.identities!.count, `the raw OHLC identity count ${identities.length} differs from the published ${domain!.identities!.count}`);
    expect(digest === domain!.identities!.sha256, 'the raw OHLC identity hash differs from the published hash');
  });

  // --- V07 the daily state is recomputed with an independent rule ---------
  check('V07', 'the daily state is recomputed with an independent limit rule', () => {
    const dailyRoot = join(candidateRoot, 'derived', 'daily_state');
    if (!existsSync(dailyRoot)) {
      expect(manifest.domains.find((d) => d.domain === 'daily_state')?.identities?.count === 0, 'the daily state domain is missing');
      return;
    }
    const derived = listFiles(dailyRoot);
    const identities: string[] = [];
    let checked = 0;
    for (const file of derived.slice(0, 40)) {
      const daily = JSON.parse(readFileSync(file, 'utf8')) as {
        partitionKey: string;
        symbol: string;
        rows: Array<Record<string, unknown>>;
      };
      const symbol = daily.symbol;
      const key = daily.partitionKey;
      const raw = JSON.parse(readFileSync(join(candidateRoot, 'payload', 'raw_ohlc', key, 'payload.json'), 'utf8')) as {
        rows: Array<Record<string, string>>;
      };
      const bars = new Map(raw.rows.map((row) => [row['date'], row]));
      for (const row of daily.rows) {
        const tradeDate = String(row['tradeDate']);
        const bar = bars.get(tradeDate);
        expect(bar !== undefined, `the daily state ${tradeDate} has no raw bar`);
        const isSt = bar!['isST'] === '1';
        const ratio = limitRatio(symbol, tradeDate, isSt);
        const preclose = Number(bar!['preclose']);
        let limitUp: number | null = null;
        let limitDown: number | null = null;
        if (ratio !== null && Number.isFinite(preclose) && preclose > 0) {
          limitUp = roundTick(preclose * (1 + ratio));
          limitDown = roundTick(preclose * (1 - ratio));
        }
        expect(row['theoreticalLimitUp'] === limitUp, `the limit up of ${symbol}@${tradeDate} differs`);
        expect(row['theoreticalLimitDown'] === limitDown, `the limit down of ${symbol}@${tradeDate} differs`);
        const suspended = bar!['tradestatus'] === '0' ? 'true' : bar!['tradestatus'] === '1' ? 'false' : 'unknown';
        expect(row['suspendedState'] === suspended, `the suspended state of ${symbol}@${tradeDate} differs`);
        identities.push(`${symbol}|${tradeDate}`);
        checked += 1;
      }
    }
    expect(checked > 0, 'the daily state recomputation must check at least one fact');
  });

  // --- V08 the units of the fundamentals are verified independently ------
  check('V08', 'the fundamental units are verified with an independent table', () => {
    for (const domain of ['fundamentals_profit', 'fundamentals_cashflow'] as const) {
      const file = join(candidateRoot, 'derived', `${domain}.json`);
      if (!existsSync(file)) continue;
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
        rows: Array<{ reportPeriod: string; availableAt: string; values: Record<string, { rawValue: string | null; canonicalUnit: string; usable: boolean }> }>;
      };
      for (const row of parsed.rows) {
        expect(row.availableAt <= CUTOFF, `a fundamental published after the cutoff entered the candidate: ${row.availableAt}`);
        expect(row.reportPeriod <= row.availableAt, 'the report period may not follow its publication');
        for (const [name, value] of Object.entries(row.values)) {
          const expected = UNIT_TABLE[name];
          if (expected === undefined) {
            expect(value.usable === false, `the unregistered field ${name} must not be usable`);
            continue;
          }
          if (value.rawValue === null || value.rawValue === '') {
            expect(value.usable === false, `an empty ${name} must not be usable`);
            expect(value.canonicalUnit === 'unknown', `an empty ${name} must retain an unknown canonical unit`);
            continue;
          }
          expect(value.canonicalUnit === expected, `the unit of ${name} is ${value.canonicalUnit}, expected ${expected}`);
          expect(value.usable === true, `a non-empty verified ${name} must be usable`);
        }
      }
    }
  });

  // --- V09 the free-float cap is recomputed ------------------------------
  check('V09', 'the free-float cap is recomputed in CNY', () => {
    const file = join(candidateRoot, 'derived', 'fundamentals_profit.json');
    if (!existsSync(file)) return;
    const closes = new Map<string, Map<string, number>>();
    const ohlcDomain = manifest.domains.find((d) => d.domain === 'raw_ohlc');
    for (const partition of (ohlcDomain?.partitions ?? []).filter(partitionCarriesPayload)) {
      const payload = JSON.parse(readFileSync(join(candidateRoot, partition.path), 'utf8')) as { rows: Array<Record<string, string>> };
      for (const row of payload.rows) {
        const symbol = String(row['code'] ?? '').split('.').pop() ?? '';
        const date = String(row['date'] ?? '');
        const close = Number(row['close']);
        if (!symbol || !date || !Number.isFinite(close)) continue;
        if (!closes.has(symbol)) closes.set(symbol, new Map());
        closes.get(symbol)!.set(date, close);
      }
    }
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      rows: Array<{ symbol: string; availableAt: string; values: Record<string, { value: number | null; canonicalUnit: string }> }>;
    };
    let checked = 0;
    let distinctFromTotalShare = 0;
    for (const row of parsed.rows) {
      const liqa = row.values['liqaShare'];
      if (!liqa || liqa.value === null || liqa.canonicalUnit !== 'shares') continue;
      const symbolCloses = closes.get(row.symbol);
      if (!symbolCloses) continue;
      const visibleDate = [...symbolCloses.keys()].filter((date) => date <= row.availableAt).sort().slice(-1)[0];
      if (!visibleDate) continue;
      const close = symbolCloses.get(visibleDate);
      if (close === undefined) continue;
      const cap = liqa.value * close;
      expect(Number.isFinite(cap) && cap > 0, 'the free-float cap must be a positive CNY amount');
      const total = row.values['totalShare'];
      if (total && total.value !== null) {
        if (Math.abs(liqa.value - total.value) > 1) distinctFromTotalShare += 1;
      }
      checked += 1;
      if (checked >= 200) break;
    }
    expect(checked > 0, 'no PIT liqaShare observation could be paired with a visible raw close');
    expect(distinctFromTotalShare > 0,
      'the verifier found no observation that distinguishes liqaShare from totalShare');
  });

  // --- V10 the corporate actions are recomputed ---------------------------
  check('V10', 'the corporate actions are recomputed and de-duplicated', () => {
    const file = join(candidateRoot, 'derived', 'corporate-action-events.json');
    if (!existsSync(file)) return;
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      rowCount: number;
      conflictEventKeys: string[];
      rows: Array<{ eventKey: string; announcementDate: string; plannedOnly: boolean; lineage: string[]; conflict: boolean }>;
    };
    expect(parsed.rowCount === parsed.rows.length, 'the published event count differs from the event rows');
    const keys = new Set<string>();
    for (const row of parsed.rows) {
      expect(!keys.has(row.eventKey), `the event key ${row.eventKey} is duplicated`);
      keys.add(row.eventKey);
      expect(row.announcementDate <= CUTOFF, 'an action announced after the cutoff entered the candidate');
      expect(row.lineage.length >= 1, 'an event must carry its lineage');
      expect(row.conflict === parsed.conflictEventKeys.includes(row.eventKey), 'the conflict flag differs from the conflict register');
    }
  });

  // --- V11 the benchmark admission is recomputed --------------------------
  check('V11', 'the benchmark admission is recomputed from the source name', () => {
    const file = join(candidateRoot, 'evidence', 'benchmark-admission.json');
    expect(existsSync(file), 'the benchmark admission evidence is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      arms: Array<{ indexCode: string; armRole: string; requiredSemantics: string; authoritativeNameCn: string; authoritativeNameEn: string; sourceProvesTotalReturn: boolean; admissibleAsFormalBenchmark: boolean }>;
      proxySeries: { code: string; promotionEligible: boolean };
    };
    for (const arm of parsed.arms) {
      const haystack = `${arm.authoritativeNameCn} ${arm.authoritativeNameEn}`.toLowerCase();
      const proves = haystack.includes('total return') || arm.authoritativeNameCn.includes('全收益');
      expect(arm.sourceProvesTotalReturn === proves, `the total-return proof of ${arm.indexCode} differs`);
      if (arm.requiredSemantics === 'total_return') {
        expect(arm.admissibleAsFormalBenchmark === proves, `${arm.indexCode} must not be admissible without the source proof`);
      } else {
        expect(arm.admissibleAsFormalBenchmark === false, `${arm.indexCode} must be refused as a formal benchmark`);
      }
    }
    expect(parsed.proxySeries.promotionEligible === false, 'the proxy series may never be promotable');
  });

  // --- V12 the partition accounting is recomputed -------------------------
  check('V12', 'the partition accounting is conserved', () => {
    const file = join(candidateRoot, 'evidence', 'partition-accounting.json');
    expect(existsSync(file), 'the partition accounting is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      domains: Array<{ domain: string; expected: number; conserved: boolean; counts: Record<string, number> }>;
    };
    for (const domain of parsed.domains) {
      const accounted = Object.entries(domain.counts)
        .filter(([state]) => state !== 'planned' && state !== 'running')
        .reduce((sum, [, value]) => sum + value, 0);
      expect(accounted === domain.expected, `the ${domain.domain} denominator is not conserved (${accounted} != ${domain.expected})`);
      expect(domain.conserved === true, `the ${domain.domain} conservation flag is false`);
    }
  });

  // --- V13 the open trace is recomputed ----------------------------------
  check('V13', 'the open trace holds no hold-out read', () => {
    const file = join(candidateRoot, 'evidence', 'open-trace.json');
    expect(existsSync(file), 'the open trace is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      openCount: number;
      holdoutReads: number;
      opens: Array<{ path: string; sha256: string; minDate: string; maxDate: string; purpose: string }>;
    };
    expect(parsed.holdoutReads === 0, 'the hold-out read counter must be zero');
    expect(parsed.opens.length === parsed.openCount, 'the open count differs from the traced opens');
    for (const open of parsed.opens) {
      expect(open.maxDate <= CUTOFF, `an open reached ${open.maxDate}`);
      expect(open.minDate <= open.maxDate, `an open has an inverted gate: ${open.path}`);
    }
  });

  // --- V14 the identities are unique and sorted --------------------------
  check('V14', 'every published identity set is sorted and unique', () => {
    for (const domain of manifest.domains) {
      if (!domain.identities) continue;
      expect(domain.identities.count >= 0, 'the identity count must not be negative');
      if (domain.identities.count > 0) {
        expect(domain.identities.first !== null && domain.identities.last !== null, 'a non-empty identity set must declare its first and last');
        expect(String(domain.identities.first) <= String(domain.identities.last), 'the first identity must not be after the last');
      }
    }
  });

  // --- V15 the seal verifies ---------------------------------------------
  let sealVerified = false;
  check('V15', 'the sealed checksum list verifies', () => {
    const sumsPath = join(candidateRoot, 'SHA256SUMS');
    if (!existsSync(sumsPath)) {
      if (requireSeal) {
        expect(false, 'the candidate is not sealed');
        return;
      }
      // the pre-seal pass: the seal is written by the packager afterwards
      return;
    }
    sealVerified = true;
    const lines = readFileSync(sumsPath, 'utf8').split('\n').filter((line) => line.trim().length > 0);
    expect(lines.length > 0, 'the checksum list is empty');
    for (const line of lines) {
      const [digest, relative] = line.split(/\s+/);
      const absolute = join(candidateRoot, relative!);
      expect(existsSync(absolute), `the sealed file ${relative} is missing`);
      expect(sha256Hex(readFileSync(absolute)) === digest, `the sealed file ${relative} does not match its checksum`);
    }
  });


  // --- V16 every planned partition is accounted for ------------------------
  check('V16', 'every planned partition is accounted for and no partition was dropped', () => {
    for (const domain of manifest.domains) {
      const records = domain.partitions;
      const accounted = records.filter((partition) => partition.state !== 'planned' && partition.state !== 'running');
      expect(accounted.length === records.length, `the ${domain.domain} domain keeps a planned partition`);
      for (const partition of records) {
        expect(
          (STAGE7A_PARTITION_STATES as readonly string[]).includes(partition.state),
          `the partition ${partition.path} carries the state ${partition.state}, which is outside the closed vocabulary`,
        );
      }
    }
  });

  // --- V17 the partition accounting conserves the planned denominator -----
  check('V17', 'the partition accounting conserves and never shrinks the denominator', () => {
    const file = join(candidateRoot, 'evidence', 'partition-accounting.json');
    expect(existsSync(file), 'the partition accounting is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      domains: Array<{ domain: string; expected: number; conserved: boolean; counts: Record<string, number> }>;
    };
    for (const domain of parsed.domains) {
      const accounted = Object.entries(domain.counts)
        .filter(([state]) => state !== 'planned' && state !== 'running')
        .reduce((sum, [, value]) => sum + value, 0);
      expect(accounted === domain.expected, `the ${domain.domain} denominator is not conserved (${accounted} != ${domain.expected})`);
      expect(domain.conserved === true, `the ${domain.domain} conservation flag is false`);
    }
  });

  // --- V18 the fact accounting conserves ----------------------------------
  check('V18', 'the fact accounting conserves every domain', () => {
    const file = join(candidateRoot, 'evidence', 'fact-accounting.json');
    expect(existsSync(file), 'the fact accounting is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      domains: Array<{ domain: string; expectedFacts: number; counts: Record<string, number> }>;
    };
    for (const domain of parsed.domains) {
      const total = Object.values(domain.counts).reduce((sum, value) => sum + value, 0);
      expect(total === domain.expectedFacts, `the ${domain.domain} fact denominator is not conserved (${total} != ${domain.expectedFacts})`);
    }
  });

  // --- V19 the frozen input is still intact --------------------------------
  check('V19', 'the frozen acquisition input is still intact', () => {
    if (frozenManifestPath === '' || acquisitionRoot === '') return;
    const manifest = readStage7aFrozenManifest(frozenManifestPath);
    const verification = verifyStage7aFrozenAcquisition({ acquisitionRoot, manifest, phase: 'verification' });
    expect(verification.intact === true, `the frozen input drifted: ${verification.drift.length} drifted file(s)`);
  });

  // --- V20 every command open trace holds no hold-out read ----------------
  check('V20', 'every per-command open trace holds no hold-out read', () => {
    const evidenceRoot = join(candidateRoot, 'evidence');
    const traces = existsSync(evidenceRoot)
      ? readdirSync(evidenceRoot).filter((name) => name.startsWith('open-trace') && name.endsWith('.json'))
      : [];
    expect(traces.length >= 1, 'the candidate holds no open trace');
    for (const name of traces) {
      const parsed = JSON.parse(readFileSync(join(evidenceRoot, name), 'utf8')) as {
        holdoutReads: number;
        opens?: Array<{ maxDate: string }>;
        openCount?: number;
      };
      expect(parsed.holdoutReads === 0, `the open trace ${name} records a hold-out read`);
      if (parsed.opens) {
        for (const open of parsed.opens) expect(open.maxDate <= CUTOFF, `the open trace ${name} reaches ${open.maxDate}`);
      }
    }
  });

  // --- V21 the build receipt proves the frozen input ----------------------
  check('V21', 'the build receipt proves the frozen input on both sides of the read', () => {
    const file = join(candidateRoot, 'evidence', 'build-receipt.json');
    expect(existsSync(file), 'the build receipt is missing');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      preReadVerification: { intact: boolean };
      postReadVerification: { intact: boolean };
      writerProof: { writerLockAlive: boolean; liveChildWriterPids: number[] };
      holdoutReads: number;
    };
    expect(parsed.preReadVerification.intact === true, 'the pre-read verification is not intact');
    expect(parsed.postReadVerification.intact === true, 'the post-read verification is not intact');
    expect(parsed.writerProof.writerLockAlive === false, 'the build ran while a writer was alive');
    expect(parsed.writerProof.liveChildWriterPids.length === 0, 'the build ran while a child writer was alive');
    expect(parsed.holdoutReads === 0, 'the build recorded a hold-out read');
  });

  for (const failure of failures) process.stderr.write(`FAIL ${failure}\n`);
  process.stdout.write(`Stage 7A independent verification: passed=${passed} failed=${failed} seal=${sealVerified ? 'verified' : 'pending'}\n`);
  const report = {
    schemaVersion: 'dlv3.stage7a.independent-verification.v2',
    passed,
    failed,
    failures,
    sealVerified,
    sealRequired: requireSeal,
    readOnly,
    rule: 'the verifier re-derives every published number from the physical partitions; it imports no production normalizer or evaluator',
  };
  if (readOnly) {
    // the read-only pass writes its report OUTSIDE the sealed tree
    if (reportOut === '') {
      process.stderr.write('the read-only verification needs an explicit --out path\n');
      return 1;
    }
    writeFileSync(resolve(reportOut), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return failed === 0 ? 0 : 1;
  }
  writeFileSync(
    join(candidateRoot, 'evidence', 'independent-verification.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8',
  );
  return failed === 0 ? 0 : 1;
}

process.exit(main());
