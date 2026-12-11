#!/usr/bin/env node
/**
 * DLV3-800 / Stage 7A — the candidate builder (R1).
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §4 and §5:
 *
 *   "Before build, close every acquisition child, release the writer phase,
 *    create an exact sorted acquisition-file manifest with SHA-256/bytes, and
 *    atomically freeze it. The builder must acquire a read/freeze lock, prove
 *    zero writers, verify the exact set and digest before the first value read
 *    and again after the last read. Any drift must fail nonzero."
 *
 *   "A complete terminal requires every frozen denominator to conserve.
 *    Missing/invalid/conflict/permission/provider failures remain explicit and
 *    cannot shrink a denominator."
 *
 * The builder therefore:
 *
 *   1. acquires an ATOMIC read/freeze lock on the acquisition root and proves
 *      that ZERO writers are active;
 *   2. verifies the FROZEN input manifest BEFORE the first value read and
 *      AGAIN after the last value read; any drift fails nonzero;
 *   3. accounts EVERY PLANNED partition in the closed state vocabulary: a
 *      failure never shrinks the denominator;
 *   4. reuses the frozen production semantics and never re-implements a field
 *      mapping;
 *   5. publishes the manifest, the identity sets, the partition and fact
 *      accounting, the blocker register and the benchmark admission.
 *
 * It never computes a strategy performance number.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  Stage7aAdapter,
  installStage7aValueGuard,
  openTraceSha256,
  withStage7aAdapterToken,
  type Stage7aPartitionMetadata,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-adapter.js';
import {
  Stage7aError,
  STAGE7A_CUTOFF,
  STAGE7A_DOMAINS,
  STAGE7A_PREHEAT_FROM,
  STAGE7A_RESEARCH_WINDOW,
  STAGE7A_SEMANTICS_SOURCE_HASHES,
  sha256Hex,
  stage7aDomain,
  type Stage7aDomain as Domain,
  type Stage7aFactState,
  type Stage7aPartitionState,
  type Stage7aPurpose,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-contract.js';
import {
  accountDomain,
  benchmarkIdentity,
  dailyStateIdentity,
  fundamentalIdentity,
  identitySetFrom,
  industryIdentity,
  membershipIdentity,
  projectEodMarket,
  projectOpenExecution,
  projectionSha256,
  rawOhlcIdentity,
  type Stage7aIdentitySet,
  type Stage7aPartitionRecord,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-partitions.js';
import { buildDailyStateFact } from '../../../src/research/dividend-low-vol-stock-v3/data/daily-state.js';
import { parseDistributionAction } from '../../../src/research/dividend-low-vol-stock-v3/data/corporate-action-semantics.js';
import { corporateActionEventKey } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import { canonicalize, fieldSemantic } from '../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js';
import { beginStage7aCommandTrace } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-command-trace.js';
import {
  acquireStage7aOwnerLock,
  inspectStage7aWriterLock,
  recoverStaleStage7aOwnerLock,
  type Stage7aOwnerLock,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-owner-lock.js';
import {
  assertStage7aFrozenAcquisition,
  readStage7aFrozenManifest,
  type Stage7aFrozenManifest,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-frozen-input.js';
import { assertStage7aTreeNotSealed } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-seal-guard.js';

const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'src', 'research', 'dividend-low-vol-stock-v3', 'data');

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing required argument ${name}`);
}

function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function writeJson(path: string, value: unknown): void {
  if (sealRoot) assertStage7aTreeNotSealed(sealRoot, `the write of ${path}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** the root that carries the seal; every write into it is guarded */
let sealRoot: string | null = null;

interface Blocker {
  id: string;
  domain: Domain | 'cross_domain';
  severity: 'blocking' | 'warning';
  reason: string;
  detail: string;
  resumeCondition: string | null;
}

const blockers: Blocker[] = [];

function addBlocker(blocker: Blocker): void {
  blockers.push(blocker);
}

/** The outcome of one planned partition. */
type PartitionOutcome =
  | {
      readonly kind: 'ok';
      readonly metadata: Stage7aPartitionMetadata;
      readonly rows: Array<Record<string, unknown>>;
      readonly sha256: string;
      readonly rowCount: number;
    }
  | {
      readonly kind: 'state';
      readonly state: Stage7aPartitionState;
      readonly reason: string;
      readonly metadata: Stage7aPartitionMetadata | null;
      readonly sha256: string;
      readonly rowCount: number;
    };

async function main(): Promise<number> {
  const acquisitionRoot = resolve(arg('--acquisition-root'));
  const candidateRoot = resolve(arg('--root'));
  const runId = arg('--run-id');
  const attempt = arg('--attempt', 'R1');
  const frozenManifestPath = resolve(arg('--frozen-manifest'));
  const campaignId = arg('--campaign-id', 'DLV3-POST-G6-DEV-20261026T115514Z');
  sealRoot = candidateRoot;

  const trace = beginStage7aCommandTrace({
    commandId: 'run:dividend-low-vol-stock-v3-stage7a-data',
    tracePath: join(candidateRoot, 'evidence', 'command-trace.json'),
    deterministic: true,
  });

  // --- 1. the frozen production semantics must not have drifted -----------
  const semanticsIdentity: Array<{ file: string; expected: string; observed: string; ok: boolean }> = [];
  for (const [file, expected] of Object.entries(STAGE7A_SEMANTICS_SOURCE_HASHES)) {
    const observed = sha256File(join(DATA_DIR, file.replace(/^data\//, '')));
    semanticsIdentity.push({ file, expected, observed, ok: observed === expected });
  }
  const drifted = semanticsIdentity.filter((s) => !s.ok);
  if (drifted.length > 0) {
    throw new Stage7aError('DATA_SEMANTICS_SOURCE_DRIFT', `the frozen production semantics drifted: ${drifted.map((d) => d.file).join(', ')}`, {
      drifted,
    });
  }

  // --- 2. the read/freeze lock and the proof of zero writers ---------------
  const freezeLockPath = join(acquisitionRoot, '.stage7a-freeze-lock.json');
  const writerLockPath = join(acquisitionRoot, '.stage7a-writer-lock.json');
  let freezeLock: Stage7aOwnerLock | null = null;
  let writerProof: ReturnType<typeof inspectStage7aWriterLock>;
  if (existsSync(freezeLockPath) && process.argv.includes('--recover-stale-lock')) {
    const staleEvidence = recoverStaleStage7aOwnerLock(freezeLockPath, { confirm: true });
    writeJson(join(candidateRoot, 'evidence', 'stale-freeze-lock-recovery.json'), {
      schemaVersion: 'dlv3.stage7a.stale-freeze-lock-recovery.v1',
      recoveredAt: new Date().toISOString(),
      archivedLockPath: staleEvidence.lockPath,
      evidence: staleEvidence,
      rule: 'recovery is explicit and requires a provably dead/recycled owner plus zero live registered children; lock age alone is never sufficient',
    });
  }
  try {
    freezeLock = acquireStage7aOwnerLock({
      lockPath: freezeLockPath,
      campaignId,
      stageId: 'STAGE7A',
      attempt,
      root: acquisitionRoot,
      role: 'reader',
      allowInherited: false,
    });
  } catch (error) {
    throw new Stage7aError(
      'STAGE7A_OWNER_LOCK_HELD',
      `the read/freeze lock of ${acquisitionRoot} could not be acquired: ${error instanceof Error ? error.message : String(error)}`,
      { acquisitionRoot, freezeLockPath },
    );
  }
  try {
    writerProof = inspectStage7aWriterLock(writerLockPath);
    if (writerProof.alive || writerProof.liveChildPids.length > 0) {
      throw new Stage7aError(
        'STAGE7A_WRITER_ACTIVE',
        `the acquisition root ${acquisitionRoot} still has a live writer (pid ${writerProof.identity?.pid ?? 'unknown'})`,
        { acquisitionRoot, writerProof },
      );
    }

    // --- 3. the frozen input, verified BEFORE the first value read --------
    const frozen: Stage7aFrozenManifest = readStage7aFrozenManifest(frozenManifestPath);
    const preRead = assertStage7aFrozenAcquisition({ acquisitionRoot, manifest: frozen, phase: 'pre-read' });
    trace.log(`Stage 7A frozen input verified before the first value read: files=${preRead.fileCount} digest=${preRead.manifestDigest}`);

    // --- 4. the capability adapter ---------------------------------------
    installStage7aValueGuard([{ name: 'acquisition', path: acquisitionRoot }]);
    const adapter = new Stage7aAdapter([{ name: 'acquisition', path: acquisitionRoot }], STAGE7A_CUTOFF);

    const domains: Domain[] = STAGE7A_DOMAINS.map((d) => d.domain);
    const plans = new Map<Domain, string[]>();
    const inFrozenPlanScope = (domain: Domain, key: string): boolean => {
      const parts = key.split('|');
      const year = parts[2] ?? '';
      if (domain === 'raw_ohlc') return ['2020', '2021', '2022', '2023', '2024'].includes(year);
      if (domain === 'fundamentals_profit' || domain === 'fundamentals_cashflow') {
        return ['2018', '2019', '2020', '2021', '2022', '2023'].includes(year);
      }
      if (domain === 'corporate_actions') {
        return ['2018', '2019', '2020', '2021', '2022', '2023', '2024'].includes(year);
      }
      return true;
    };
    for (const domain of domains) {
      plans.set(domain, adapter.listPlan(domain).filter((key) => inFrozenPlanScope(domain, key)));
    }

    const partitionRecords: Stage7aPartitionRecord[] = [];
    const identitySets = new Map<Domain, Stage7aIdentitySet>();
    const factCounts = new Map<Domain, Record<Stage7aFactState, number>>();
    const factExpected = new Map<Domain, number>();

    const emptyFacts = (): Record<Stage7aFactState, number> => ({ loaded: 0, duplicate_exact: 0, conflict: 0, missing: 0 });

    /**
     * Read one planned partition.
     *
     * Every planned partition produces exactly ONE outcome: either a value or
     * an explicit state. A failure NEVER removes a partition from the
     * denominator.
     */
    const readPartition = (domain: Domain, key: string, purpose: Stage7aPurpose): PartitionOutcome => {
      const spec = stage7aDomain(domain);
      const metaRelative = `${domain}/${key}/metadata.json`;
      let metadata: Stage7aPartitionMetadata;
      try {
        metadata = adapter.openMetadata(metaRelative).metadata;
      } catch (error) {
        return {
          kind: 'state',
          state: existsSync(join(acquisitionRoot, domain, key, 'metadata.json')) ? 'invalid_schema' : 'missing',
          reason: `the partition metadata could not be read: ${(error as Error).message}`,
          metadata: null,
          sha256: '',
          rowCount: 0,
        };
      }
      const declaredFailure = metadata.failureState as Stage7aPartitionState | undefined;
      if (metadata.dateBasis !== spec.dateBasis) {
        return {
          kind: 'state',
          state: 'invalid_schema',
          reason: `the declared date basis ${metadata.dateBasis} is not ${spec.dateBasis}`,
          metadata,
          sha256: '',
          rowCount: 0,
        };
      }
      if (metadata.declaredFrom > metadata.declaredTo) {
        return {
          kind: 'state',
          state: 'invalid_content',
          reason: `the declared access gate ${metadata.declaredFrom}..${metadata.declaredTo} is inverted`,
          metadata,
          sha256: '',
          rowCount: 0,
        };
      }
      if (metadata.declaredTo > STAGE7A_CUTOFF) {
        return {
          kind: 'state',
          state: 'invalid_content',
          reason: `the declared access gate ${metadata.declaredFrom}..${metadata.declaredTo} exceeds ${STAGE7A_CUTOFF}`,
          metadata,
          sha256: '',
          rowCount: 0,
        };
      }
      if (declaredFailure !== undefined) {
        // the provider failure is EXPLICIT: it is a state of the partition, it
        // is never a successful empty partition
        return {
          kind: 'state',
          state: declaredFailure,
          reason: `the provider recorded the partition state ${declaredFailure}`,
          metadata,
          sha256: '',
          rowCount: 0,
        };
      }
      if (!existsSync(join(acquisitionRoot, domain, key, 'payload.json'))) {
        return {
          kind: 'state',
          state: 'missing',
          reason: 'the partition has no payload',
          metadata,
          sha256: '',
          rowCount: 0,
        };
      }
      let opened;
      try {
        opened = adapter.openValue(`${domain}/${key}/payload.json`, {
          purpose,
          dateBasis: spec.dateBasis,
          metadata,
        });
      } catch (error) {
        return {
          kind: 'state',
          state: 'invalid_content',
          reason: `the value was refused: ${(error as Error).message}`,
          metadata,
          sha256: '',
          rowCount: 0,
        };
      }
      const parsed = JSON.parse(opened.bytes.toString('utf8')) as { rows: Array<Record<string, unknown>>; rowCount: number };
      return { kind: 'ok', metadata, rows: parsed.rows, sha256: opened.sha256, rowCount: parsed.rows.length };
    };

    const record = (
      domain: Domain,
      key: string,
      metadata: Stage7aPartitionMetadata | null,
      path: string,
      rowCount: number,
      state: Stage7aPartitionState,
      sha256: string,
    ): void => {
      partitionRecords.push({
        partitionKey: key,
        domain,
        dateBasis: metadata?.dateBasis ?? stage7aDomain(domain).dateBasis,
        path,
        sha256,
        rowCount,
        minDate: metadata?.declaredFrom ?? '',
        maxDate: metadata?.declaredTo ?? '',
        provider: metadata?.provider ?? 'unknown',
        endpoint: metadata?.endpoint ?? 'unknown',
        semantics: metadata?.semantics ?? 'unknown',
        state,
        planned: true,
      });
    };

    // --- 5. membership ------------------------------------------------------
    const membershipRows = new Map<string, Array<{ symbol: string; effectiveFrom: string }>>();
    const membershipIdentities: string[] = [];
    const membershipFacts = emptyFacts();
    for (const key of plans.get('membership') ?? []) {
      const outcome = readPartition('membership', key, 'membership_interval');
      if (outcome.kind !== 'ok') {
        record('membership', key, outcome.metadata, `payload/membership/${key}/payload.json`, 0, outcome.state, '');
        membershipFacts.missing += 1;
        continue;
      }
      const rows = outcome.rows;
      const snapshotDate = outcome.metadata.declaredFrom;
      const members: Array<{ symbol: string; effectiveFrom: string }> = [];
      for (const row of rows) {
        const code = String(row['code'] ?? '');
        const updateDate = String(row['updateDate'] ?? '');
        const symbol = code.split('.').pop() ?? code;
        if (!symbol || !/^\d{6}$/.test(symbol)) {
          addBlocker({
            id: 'BLK-STAGE7A-MEMBERSHIP-IDENTITY',
            domain: 'membership',
            severity: 'warning',
            reason: 'a membership row carries no 6-digit symbol',
            detail: `${key}: ${JSON.stringify(row)}`,
            resumeCondition: null,
          });
          continue;
        }
        members.push({ symbol, effectiveFrom: updateDate });
        membershipIdentities.push(membershipIdentity({ indexCode: 'HS300', symbol, effectiveFrom: updateDate }));
      }
      membershipRows.set(snapshotDate, members);
      record('membership', key, outcome.metadata, `payload/membership/${key}/payload.json`, rows.length, rows.length > 0 ? 'valid' : 'valid_empty', outcome.sha256);
      if (rows.length > 0) membershipFacts.loaded += 1;
      else membershipFacts.missing += 1;
    }
    identitySets.set('membership', identitySetFrom(membershipIdentities));
    factCounts.set('membership', membershipFacts);
    factExpected.set('membership', (plans.get('membership') ?? []).length);

    // the membership interval table: the effectiveTo of a symbol is the
    // effectiveFrom of its next snapshot; the last segment stays open-ended.
    const snapshotDates = [...membershipRows.keys()].sort();
    const membershipTable: Array<Record<string, unknown>> = [];
    for (const snapshotDate of snapshotDates) {
      for (const member of membershipRows.get(snapshotDate) ?? []) {
        let effectiveTo: string | null = null;
        for (const later of snapshotDates) {
          if (later <= snapshotDate) continue;
          const found = (membershipRows.get(later) ?? []).some((m) => m.symbol === member.symbol);
          if (found) {
            const next = (membershipRows.get(later) ?? []).find((m) => m.symbol === member.symbol)!;
            effectiveTo = next.effectiveFrom;
            break;
          }
        }
        membershipTable.push({
          indexCode: 'HS300',
          symbol: member.symbol,
          effectiveFrom: member.effectiveFrom,
          effectiveTo,
          openEnded: effectiveTo === null,
          observedAt: `${snapshotDate}T23:59:59Z`,
          provider: 'baostock',
          sourceRef: 'query_hs300_stocks',
        });
      }
    }

    // --- 6. security master -------------------------------------------------
    const ipoDateBySymbol = new Map<string, string>();
    const masterIdentities: string[] = [];
    const masterFacts = emptyFacts();
    const securityMasterRows: Array<Record<string, unknown>> = [];
    for (const key of plans.get('security_master') ?? []) {
      const outcome = readPartition('security_master', key, 'security_master');
      if (outcome.kind !== 'ok') {
        record('security_master', key, outcome.metadata, `payload/security_master/${key}/payload.json`, 0, outcome.state, '');
        masterFacts.missing += 1;
        continue;
      }
      const symbol = outcome.metadata.symbol ?? key.split('|')[1] ?? '';
      const row = outcome.rows[0];
      const ipoDate = String(row?.['ipoDate'] ?? '');
      const outDate = String(row?.['outDate'] ?? '');
      if (ipoDate) ipoDateBySymbol.set(symbol, ipoDate);
      securityMasterRows.push({
        symbol,
        ipoDate,
        outDate: outDate || null,
        type: String(row?.['type'] ?? ''),
        status: String(row?.['status'] ?? ''),
        codeName: String(row?.['code_name'] ?? ''),
      });
      masterIdentities.push(symbol);
      record('security_master', key, outcome.metadata, `payload/security_master/${key}/payload.json`, outcome.rows.length, outcome.rows.length > 0 ? 'valid' : 'valid_empty', outcome.sha256);
      if (outcome.rows.length > 0) masterFacts.loaded += 1;
      else masterFacts.missing += 1;
    }
    identitySets.set('security_master', identitySetFrom(masterIdentities));
    factCounts.set('security_master', masterFacts);
    factExpected.set('security_master', (plans.get('security_master') ?? []).length);
    writeJson(join(candidateRoot, 'derived', 'security-master.json'), {
      schemaVersion: 'dlv3.stage7a.security-master.v1',
      rowCount: securityMasterRows.length,
      rows: securityMasterRows.sort((a, b) => String(a['symbol']).localeCompare(String(b['symbol']))),
    });

    // --- 7. the benchmarks and the trading calendar -------------------------
    const benchmarkRows = new Map<string, Array<Record<string, unknown>>>();
    const benchmarkAdmission: Array<Record<string, unknown>> = [];
    const calendarDates = new Set<string>();
    const benchmarkFacts = emptyFacts();
    for (const key of plans.get('benchmark') ?? []) {
      const outcome = readPartition('benchmark', key, 'benchmark_total_return');
      if (outcome.kind !== 'ok') {
        record('benchmark', key, outcome.metadata, `payload/benchmark/${key}/payload.json`, 0, outcome.state, '');
        benchmarkFacts.missing += 1;
        continue;
      }
      const code = outcome.metadata.indexCode ?? key.split('|')[1] ?? '';
      benchmarkRows.set(code, outcome.rows);
      const first = outcome.rows[0];
      const nameCn = String(first?.['authoritativeNameCn'] ?? '');
      const nameEn = String(first?.['authoritativeNameEn'] ?? '');
      const haystack = `${nameCn} ${nameEn}`.toLowerCase();
      const provesTotalReturn = haystack.includes('total return') || nameCn.includes('全收益');
      const required = String(outcome.metadata.requiredSemantics ?? '');
      const role = String(outcome.metadata.armRole ?? '');
      benchmarkAdmission.push({
        indexCode: code,
        armRole: role,
        requiredSemantics: required,
        authoritativeNameCn: nameCn,
        authoritativeNameEn: nameEn,
        sourceProvesTotalReturn: provesTotalReturn,
        // Only the frozen B0/B1 total-return arms can enter the formal
        // benchmark gate. H30269 is retained as a price-index negative
        // control, but must never be described as formally admissible.
        admissibleAsFormalBenchmark: required === 'total_return' && provesTotalReturn,
        promotionEligible: false,
        observationCount: outcome.rows.length,
        firstDate: outcome.rows[0]?.['tradeDate'] ?? null,
        lastDate: outcome.rows[outcome.rows.length - 1]?.['tradeDate'] ?? null,
      });
      if (role === 'B0' || role === 'B1') {
        for (const row of outcome.rows) {
          const date = String(row['tradeDate'] ?? '');
          if (date) calendarDates.add(date);
        }
      }
      record('benchmark', key, outcome.metadata, `payload/benchmark/${key}/payload.json`, outcome.rows.length, outcome.rows.length > 0 ? 'valid' : 'valid_empty', outcome.sha256);
      if (outcome.rows.length > 0) benchmarkFacts.loaded += 1;
      else benchmarkFacts.missing += 1;
    }

    // --- 8. the expected OHLC identities (BEFORE the value is read) ---------
    const calendar = [...calendarDates].sort();
    const universeSymbols = [...new Set([...membershipRows.values()].flat().map((m) => m.symbol))].sort();
    const expectedOhlcFacts = universeSymbols.length * calendar.length;
    const requiredPlanKeys = new Map<Domain, string[]>([
      ['security_master', universeSymbols.map((symbol) => `security_master|${symbol}`)],
      ['raw_ohlc', universeSymbols.flatMap((symbol) => ['2020', '2021', '2022', '2023', '2024'].map((year) => `raw_ohlc|${symbol}|${year}`))],
      ['fundamentals_profit', universeSymbols.flatMap((symbol) => ['2018', '2019', '2020', '2021', '2022', '2023'].map((year) => `fundamentals_profit|${symbol}|${year}`))],
      ['fundamentals_cashflow', universeSymbols.flatMap((symbol) => ['2018', '2019', '2020', '2021', '2022', '2023'].map((year) => `fundamentals_cashflow|${symbol}|${year}`))],
      ['corporate_actions', universeSymbols.flatMap((symbol) => ['2018', '2019', '2020', '2021', '2022', '2023', '2024'].map((year) => `corporate_actions|${symbol}|${year}`))],
      ['industry', universeSymbols.map((symbol) => `industry|${symbol}`)],
    ]);
    const planDenominators: Array<Record<string, unknown>> = [];
    for (const [domain, required] of requiredPlanKeys) {
      const planned = new Set(plans.get(domain) ?? []);
      const missingRequired = required.filter((key) => !planned.has(key));
      const requiredSet = new Set(required);
      const extra = [...planned].filter((key) => !requiredSet.has(key)).sort();
      planDenominators.push({
        domain,
        universeCount: universeSymbols.length,
        requiredCount: required.length,
        plannedCount: planned.size,
        missingRequiredCount: missingRequired.length,
        missingRequired,
        extraCount: extra.length,
        extra,
      });
      if (missingRequired.length > 0) {
        addBlocker({
          id: `BLK-STAGE7A-PLAN-DENOMINATOR-${domain}`,
          domain,
          severity: 'blocking',
          reason: 'the acquisition plan omitted required identities derived before value access',
          detail: `required=${required.length} planned=${planned.size} missing=${missingRequired.length}`,
          resumeCondition: 'preplan the complete universe-domain identity set before any per-symbol provider request',
        });
      }
    }
    writeJson(join(candidateRoot, 'evidence', 'plan-denominators.json'), {
      schemaVersion: 'dlv3.stage7a.plan-denominators.v1',
      rule: 'the required identity set is derived from the full membership universe before provider value availability; extra historical partitions are reported but never substitute for a required identity',
      universeCount: universeSymbols.length,
      domains: planDenominators,
    });
    const ohlcIdentities: string[] = [];
    const dailyIdentities: string[] = [];
    const ohlcFacts = emptyFacts();
    const dailyFacts = emptyFacts();
    let invalidOhlcRows = 0;

    for (const key of plans.get('raw_ohlc') ?? []) {
      const outcome = readPartition('raw_ohlc', key, 'ohlc_eod_market');
      if (outcome.kind !== 'ok') {
        record('raw_ohlc', key, outcome.metadata, `payload/raw_ohlc/${key}/payload.json`, 0, outcome.state, '');
        record('daily_state', key, outcome.metadata, `derived/daily_state/${key}.json`, 0, outcome.state, '');
        ohlcFacts.missing += 1;
        dailyFacts.missing += 1;
        continue;
      }
      const symbol = outcome.metadata.symbol ?? key.split('|')[1] ?? '';
      const rows = outcome.rows;
      const declaredAdjustflags = String(outcome.metadata.adjustflag ?? '3')
        .split('|')
        .map((flag) => flag.trim())
        .filter((flag) => flag.length > 0);
      const dailyRows: Array<Record<string, unknown>> = [];
      for (const row of rows) {
        const tradeDate = String(row['date'] ?? '');
        // A year-partition may carry additional earlier provider history.
        // Stage 7A publishes facts only on the frozen preheat/calendar
        // denominator; earlier bytes remain lineage and never inflate a gate.
        if (tradeDate < STAGE7A_PREHEAT_FROM || tradeDate > STAGE7A_CUTOFF) continue;
        const adjustflag = String(row['adjustflag'] ?? '');
        const open = Number(row['open']);
        const high = Number(row['high']);
        const low = Number(row['low']);
        const close = Number(row['close']);
        const preclose = Number(row['preclose']);
        const usable =
          declaredAdjustflags.includes(adjustflag) &&
          Number.isFinite(open) && open > 0 &&
          Number.isFinite(high) && high > 0 &&
          Number.isFinite(low) && low > 0 &&
          Number.isFinite(close) && close > 0 &&
          high >= Math.max(open, close, low) &&
          low <= Math.min(open, close, high);
        if (!usable) {
          invalidOhlcRows += 1;
          continue;
        }
        ohlcFacts.loaded += 1;
        ohlcIdentities.push(rawOhlcIdentity({ symbol, tradeDate }));
        const fact = buildDailyStateFact({
          symbol,
          tradeDate,
          bar: {
            date: tradeDate,
            open,
            high,
            low,
            close,
            preclose: Number.isFinite(preclose) ? preclose : null,
            tradestatusRaw: row['tradestatus'] === undefined || row['tradestatus'] === null ? null : String(row['tradestatus']),
            isStRaw: row['isST'] === undefined || row['isST'] === null ? null : String(row['isST']),
          },
          observedAt: `${tradeDate}T15:00:00+08:00`,
          providerFetchedAt: outcome.metadata.requestedAt,
          provider: outcome.metadata.provider,
          sourceRefs: [outcome.metadata.endpoint],
          payloadHash: sha256Hex(JSON.stringify(row)),
          chunkKey: key,
        });
        const openView = projectOpenExecution(fact);
        const eodView = projectEodMarket(fact, Number(row['volume']) || null, Number(row['amount']) || null);
        dailyFacts.loaded += 1;
        dailyIdentities.push(dailyStateIdentity({ symbol, tradeDate }));
        dailyRows.push({
          tradeDate,
          suspendedState: fact.suspendedState,
          isStState: fact.isStState,
          boardRule: fact.boardRule,
          theoreticalLimitUp: fact.theoreticalLimitUp,
          theoreticalLimitDown: fact.theoreticalLimitDown,
          atOpenLimitUpState: fact.atOpenLimitUpState,
          atOpenLimitDownState: fact.atOpenLimitDownState,
          touchedLimitUpState: fact.touchedLimitUpState,
          touchedLimitDownState: fact.touchedLimitDownState,
          closedLimitUpState: fact.closedLimitUpState,
          closedLimitDownState: fact.closedLimitDownState,
          tradableAtOpenState: fact.tradableAtOpenState,
          openProjectionSha256: projectionSha256(openView),
          eodProjectionSha256: projectionSha256(eodView),
        });
      }
      record('raw_ohlc', key, outcome.metadata, `payload/raw_ohlc/${key}/payload.json`, rows.length, rows.length > 0 ? 'valid' : 'valid_empty', outcome.sha256);
      const dailyPath = join(candidateRoot, 'derived', 'daily_state', `${key}.json`);
      writeJson(dailyPath, {
        schemaVersion: 'dlv3.stage7a.daily-state.v1',
        partitionKey: key,
        symbol,
        rowCount: dailyRows.length,
        rows: dailyRows,
      });
      const dailySha = sha256Hex(readFileSync(dailyPath));
      record('daily_state', key, outcome.metadata, `derived/daily_state/${key}.json`, dailyRows.length, dailyRows.length > 0 ? 'valid' : 'valid_empty', dailySha);
    }
    identitySets.set('raw_ohlc', identitySetFrom(ohlcIdentities));
    identitySets.set('daily_state', identitySetFrom(dailyIdentities));
    ohlcFacts.missing = Math.max(0, expectedOhlcFacts - ohlcFacts.loaded);
    dailyFacts.missing = Math.max(0, expectedOhlcFacts - dailyFacts.loaded);
    factCounts.set('raw_ohlc', ohlcFacts);
    factCounts.set('daily_state', dailyFacts);
    factExpected.set('raw_ohlc', expectedOhlcFacts);
    factExpected.set('daily_state', expectedOhlcFacts);

    // --- 9. the PIT fundamentals -------------------------------------------
    for (const domain of ['fundamentals_profit', 'fundamentals_cashflow'] as const) {
      const identities: string[] = [];
      const facts = emptyFacts();
      const derived: Array<Record<string, unknown>> = [];
      for (const key of plans.get(domain) ?? []) {
        const outcome = readPartition(domain, key, 'fundamentals_pit');
        if (outcome.kind !== 'ok') {
          record(domain, key, outcome.metadata, `payload/${domain}/${key}/payload.json`, 0, outcome.state, '');
          facts.missing += 1;
          continue;
        }
        const symbol = outcome.metadata.symbol ?? key.split('|')[1] ?? '';
        let produced = 0;
        for (const row of outcome.rows) {
          const availableAt = String(row['pubDate'] ?? '');
          const reportPeriod = String(row['statDate'] ?? '');
          if (!availableAt || !reportPeriod) continue;
          if (availableAt > STAGE7A_CUTOFF) continue;
          const values: Record<string, unknown> = {};
          for (const [name, raw] of Object.entries(row)) {
            if (['code', 'pubDate', 'statDate'].includes(name)) continue;
            const canonical = canonicalize(name, raw === null || raw === undefined ? null : String(raw));
            values[name] = {
              rawValue: raw === null || raw === undefined ? null : String(raw),
              value: canonical.value,
              canonicalUnit: canonical.canonicalUnit,
              transformId: canonical.transformId,
              usable: canonical.usable,
            };
          }
          produced += 1;
          identities.push(fundamentalIdentity({ symbol, reportPeriod, availableAt }));
          derived.push({ symbol, reportPeriod, availableAt, values });
        }
        if (produced > 0) facts.loaded += 1;
        else facts.missing += 1;
        record(domain, key, outcome.metadata, `payload/${domain}/${key}/payload.json`, outcome.rows.length, outcome.rows.length > 0 ? 'valid' : 'valid_empty', outcome.sha256);
      }
      identitySets.set(domain, identitySetFrom(identities));
      factCounts.set(domain, facts);
      factExpected.set(domain, (plans.get(domain) ?? []).length);
      writeJson(join(candidateRoot, 'derived', `${domain}.json`), {
        schemaVersion: 'dlv3.stage7a.fundamental-facts.v1',
        domain,
        rowCount: derived.length,
        rows: derived,
      });
    }

    // --- 10. the PIT industry intervals --------------------------------------
    {
      const identities: string[] = [];
      const facts = emptyFacts();
      const intervals: Array<Record<string, unknown>> = [];
      for (const key of plans.get('industry') ?? []) {
        const outcome = readPartition('industry', key, 'industry_interval');
        if (outcome.kind !== 'ok') {
          record('industry', key, outcome.metadata, `payload/industry/${key}/payload.json`, 0, outcome.state, '');
          facts.missing += 1;
          continue;
        }
        let produced = 0;
        const symbol = outcome.metadata.symbol ?? key.split('|')[1] ?? '';
        const shenwan = outcome.rows
          .filter((row) => String(row['classificationStandardCode'] ?? '') === '008003')
          .sort((a, b) => String(a['changeDate']).localeCompare(String(b['changeDate'])));
        for (let index = 0; index < shenwan.length; index += 1) {
          const row = shenwan[index]!;
          const effectiveFrom = String(row['changeDate'] ?? '');
          const next = shenwan[index + 1];
          const effectiveTo = next ? String(next['changeDate'] ?? '') : null;
          if (!effectiveFrom) {
            continue;
          }
          if (effectiveFrom > STAGE7A_CUTOFF) {
            continue;
          }
          produced += 1;
          identities.push(industryIdentity({ symbol, industryCode: String(row['industryCode'] ?? ''), effectiveFrom }));
          intervals.push({
            symbol,
            industryCode: String(row['industryCode'] ?? ''),
            industryName: String(row['level3Name'] ?? ''),
            classificationStandard: String(row['classificationStandard'] ?? ''),
            effectiveFrom,
            effectiveTo,
            publishedAt: effectiveFrom,
            publishedAtBasis: 'cninfo_change_date',
            sourceHash: sha256Hex(JSON.stringify(row)),
          });
        }
        if (produced > 0) facts.loaded += 1;
        else facts.missing += 1;
        record('industry', key, outcome.metadata, `payload/industry/${key}/payload.json`, outcome.rows.length, outcome.rows.length > 0 ? 'valid' : 'valid_empty', outcome.sha256);
      }
      identitySets.set('industry', identitySetFrom(identities));
      factCounts.set('industry', facts);
      factExpected.set('industry', (plans.get('industry') ?? []).length);
      writeJson(join(candidateRoot, 'derived', 'industry-intervals.json'), {
        schemaVersion: 'dlv3.stage7a.industry-intervals.v1',
        rowCount: intervals.length,
        rows: intervals,
      });
    }

    // --- 11. the corporate actions -------------------------------------------
    {
      const identities: string[] = [];
      const facts = emptyFacts();
      interface EventEntry {
        canonical: string;
        lineage: string[];
        event: Record<string, unknown>;
        partitionKey: string;
      }
      const events = new Map<string, EventEntry>();
      const conflicts = new Set<string>();
      const partitionEvents = new Map<string, { produced: number; duplicates: number; conflict: boolean }>();
      let plannedOnly = 0;
      for (const key of plans.get('corporate_actions') ?? []) {
        const outcome = readPartition('corporate_actions', key, 'corporate_action_planned');
        if (outcome.kind !== 'ok') {
          record('corporate_actions', key, outcome.metadata, `payload/corporate_actions/${key}/payload.json`, 0, outcome.state, '');
          facts.missing += 1;
          continue;
        }
        const symbol = outcome.metadata.symbol ?? key.split('|')[1] ?? '';
        const perPartition = { produced: 0, duplicates: 0, conflict: false };
        for (const row of outcome.rows) {
          const parsed = parseDistributionAction(row);
          if (!parsed.ok || !parsed.action) continue;
          const action = parsed.action;
          if (action.announceDate < '2018-01-01' || action.announceDate > STAGE7A_CUTOFF) continue;
          const eventKey = corporateActionEventKey({
            symbol,
            announcementDate: action.announceDate,
            agmDate: null,
            planDate: null,
            recordDate: action.recordDate,
            exDate: action.exDate,
            payoutDate: action.payDate,
            stockMarketDate: action.stockMarketDate,
          });
          const event = {
            symbol,
            announcementDate: action.announceDate,
            recordDate: action.recordDate,
            exDate: action.exDate,
            payDate: action.payDate,
            stockMarketDate: action.stockMarketDate,
            cashDividendPerShare: action.cashDividendPerShare,
            stockDividendPerShare: action.stockDividendPerShare,
            reserveToStockPerShare: action.reserveToStockPerShare,
            shareIncreasePerShare: action.shareIncreasePerShare,
            plannedOnly: action.payDate > STAGE7A_CUTOFF || action.exDate > STAGE7A_CUTOFF,
            eventKey,
          };
          if (event.plannedOnly) plannedOnly += 1;
          const canonical = sha256Hex(JSON.stringify({
            symbol: event.symbol,
            cashDividendPerShare: event.cashDividendPerShare,
            stockDividendPerShare: event.stockDividendPerShare,
            reserveToStockPerShare: event.reserveToStockPerShare,
          }));
          const existing = events.get(eventKey);
          if (!existing) {
            events.set(eventKey, { canonical, lineage: [key], event, partitionKey: key });
            perPartition.produced += 1;
          } else if (existing.canonical === canonical) {
            existing.lineage.push(key);
            perPartition.duplicates += 1;
          } else {
            conflicts.add(eventKey);
            existing.lineage.push(key);
            perPartition.conflict = true;
          }
        }
        partitionEvents.set(key, perPartition);
        record('corporate_actions', key, outcome.metadata, `payload/corporate_actions/${key}/payload.json`, outcome.rows.length, outcome.rows.length > 0 ? 'valid' : 'valid_empty', outcome.sha256);
      }

      const isolated = new Set<string>(conflicts);
      for (const eventKey of isolated) {
        const entry = events.get(eventKey);
        if (!entry) continue;
        const perPartition = partitionEvents.get(entry.partitionKey);
        if (perPartition) perPartition.produced = Math.max(0, perPartition.produced - 1);
      }
      for (const eventKey of isolated) events.delete(eventKey);

      for (const perPartition of partitionEvents.values()) {
        if (perPartition.conflict) facts.conflict += 1;
        else if (perPartition.produced > 0) facts.loaded += 1;
        else if (perPartition.duplicates > 0) facts.duplicate_exact += 1;
        else facts.missing += 1;
      }

      identities.push(...events.keys());
      identitySets.set('corporate_actions', identitySetFrom(identities));
      factCounts.set('corporate_actions', facts);
      factExpected.set('corporate_actions', (plans.get('corporate_actions') ?? []).length);
      writeJson(join(candidateRoot, 'derived', 'corporate-action-events.json'), {
        schemaVersion: 'dlv3.stage7a.corporate-action-events.v1',
        rowCount: events.size,
        plannedOnlyCount: plannedOnly,
        conflictEventKeys: [...isolated].sort(),
        isolatedEventCount: isolated.size,
        rows: [...events.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([eventKey, value]) => ({
          eventKey,
          ...value.event,
          lineage: value.lineage.sort(),
          conflict: isolated.has(eventKey),
        })),
      });
      if (isolated.size > 0) {
        addBlocker({
          id: 'BLK-STAGE7A-ACTION-CONFLICT',
          domain: 'corporate_actions',
          severity: 'warning',
          reason: 'conflicting corporate actions share one economic identity',
          detail: `${isolated.size} conflicting event keys are isolated as a whole and are never resolved`,
          resumeCondition: 'downstream selection/holding stays fail-closed for the isolated identities until a provider reconciliation resolves the rows',
        });
      }
    }

    // --- 12. the proxy series ------------------------------------------------
    {
      const identities: string[] = [];
      const facts = emptyFacts();
      for (const key of plans.get('proxy_series') ?? []) {
        const outcome = readPartition('proxy_series', key, 'proxy_price_series');
        if (outcome.kind !== 'ok') {
          record('proxy_series', key, outcome.metadata, `payload/proxy_series/${key}/payload.json`, 0, outcome.state, '');
          facts.missing += 1;
          continue;
        }
        let produced = 0;
        const code = outcome.metadata.symbol ?? '512890';
        for (const row of outcome.rows) {
          const tradeDate = String(row['date'] ?? '');
          if (!tradeDate) continue;
          if (tradeDate > STAGE7A_CUTOFF) continue;
          produced += 1;
          identities.push(benchmarkIdentity({ code, tradeDate }));
        }
        if (produced > 0) facts.loaded += 1;
        else facts.missing += 1;
        record('proxy_series', key, outcome.metadata, `payload/proxy_series/${key}/payload.json`, outcome.rows.length, outcome.rows.length > 0 ? 'valid' : 'valid_empty', outcome.sha256);
      }
      identitySets.set('proxy_series', identitySetFrom(identities));
      factCounts.set('proxy_series', facts);
      factExpected.set('proxy_series', (plans.get('proxy_series') ?? []).length);
    }

    // --- 13. the benchmark identity sets -------------------------------------
    {
      const identities: string[] = [];
      for (const code of [...benchmarkRows.keys()].sort()) {
        const role = benchmarkAdmission.find((b) => b['indexCode'] === code)?.['armRole'];
        if (role !== 'B0' && role !== 'B1') continue;
        for (const row of benchmarkRows.get(code) ?? []) {
          const tradeDate = String(row['tradeDate'] ?? '');
          if (!tradeDate || tradeDate > STAGE7A_CUTOFF) continue;
          identities.push(benchmarkIdentity({ code, tradeDate }));
        }
      }
      identitySets.set('benchmark', identitySetFrom(identities));
      factCounts.set('benchmark', benchmarkFacts);
      factExpected.set('benchmark', (plans.get('benchmark') ?? []).length);
    }

    // --- 14. copy the physical partitions into the candidate ------------------
    const payloadRoot = join(candidateRoot, 'payload');
    for (const recordItem of partitionRecords) {
      if (recordItem.state !== 'valid' && recordItem.state !== 'valid_empty') continue;
      const source = join(acquisitionRoot, recordItem.domain, recordItem.partitionKey);
      const target = join(payloadRoot, recordItem.domain, recordItem.partitionKey);
      mkdirSync(target, { recursive: true });
      for (const file of ['metadata.json', 'payload.json']) {
        const from = join(source, file);
        if (!withStage7aAdapterToken(() => existsSync(from))) continue;
        withStage7aAdapterToken(() => {
          assertStage7aTreeNotSealed(candidateRoot, `the copy of ${from}`);
          const bytes = readFileSync(from);
          writeFileSync(join(target, file), bytes);
        });
      }
    }

    // --- 15. the accounting, the blocker register and the manifest -----------
    const accounting = domains.map((domain) => {
      const planned = (plans.get(domain) ?? []).length;
      const records = partitionRecords.filter((r) => r.domain === domain);
      // the daily state is DERIVED from the raw bar: its denominator is the
      // planned raw-bar partition set, never a smaller number
      const expected = domain === 'daily_state'
        ? (plans.get('raw_ohlc') ?? []).length
        : planned;
      return accountDomain(domain, records, expected);
    });
    const openTrace = adapter.trace();
    const traceSha = openTraceSha256(openTrace);

    for (const domain of domains) {
      const expected = factExpected.get(domain);
      const counts = factCounts.get(domain);
      if (expected !== undefined && counts) {
        const total = counts.loaded + counts.duplicate_exact + counts.conflict + counts.missing;
        if (total !== expected) {
          addBlocker({
            id: `BLK-STAGE7A-FACT-CONSERVATION-${domain}`,
            domain,
            severity: 'blocking',
            reason: 'the fact denominator is not conserved',
            detail: `expected=${expected} loaded=${counts.loaded} duplicate_exact=${counts.duplicate_exact} conflict=${counts.conflict} missing=${counts.missing}`,
            resumeCondition: null,
          });
        }
      }
    }
    for (const item of accounting) {
      if (!item.conserved) {
        addBlocker({
          id: `BLK-STAGE7A-PARTITION-CONSERVATION-${item.domain}`,
          domain: item.domain,
          severity: 'blocking',
          reason: 'the partition denominator is not conserved',
          detail: JSON.stringify(item),
          resumeCondition: null,
        });
      }
    }
    if (invalidOhlcRows > 0) {
      addBlocker({
        id: 'BLK-STAGE7A-OHLC-INVALID-ROWS',
        domain: 'raw_ohlc',
        severity: 'warning',
        reason: 'raw OHLC rows were rejected by the production row contract',
        detail: `${invalidOhlcRows} rows were not a usable raw unadjusted bar`,
        resumeCondition: null,
      });
    }
    const unknownRegistryFields = new Set<string>();
    for (const domain of ['fundamentals_profit', 'fundamentals_cashflow'] as const) {
      const file = join(candidateRoot, 'derived', `${domain}.json`);
      if (!existsSync(file)) continue;
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { rows: Array<{ values: Record<string, { usable: boolean }> }> };
      for (const row of parsed.rows) {
        for (const name of Object.keys(row.values)) {
          if (!fieldSemantic(name)) unknownRegistryFields.add(`${domain}:${name}`);
        }
      }
    }
    if (unknownRegistryFields.size > 0) {
      addBlocker({
        id: 'BLK-STAGE7A-FIELD-REGISTRY-GAP',
        domain: 'fundamentals_cashflow',
        severity: 'warning',
        reason: 'a provider column has no entry in the frozen field-semantics registry; it is retained as raw/unknown and excluded from strategy and coverage use',
        detail: [...unknownRegistryFields].sort().join(', '),
        resumeCondition: 'a later contract version may add hash-pinned unit evidence; Stage 7A does not infer or use the field',
      });
    }
    const blockingBlockers = blockers.filter((b) => b.severity === 'blocking');

    writeJson(join(candidateRoot, 'derived', 'membership-table.json'), {
      schemaVersion: 'dlv3.stage7a.membership-table.v1',
      rowCount: membershipTable.length,
      rows: membershipTable,
    });

    writeJson(join(candidateRoot, 'evidence', 'open-trace.json'), {
      schemaVersion: 'dlv3.stage7a.open-trace.v1',
      commandId: 'run:dividend-low-vol-stock-v3-stage7a-data',
      openCount: openTrace.length,
      holdoutReads: adapter.holdoutReads(),
      sha256: traceSha,
      opens: openTrace,
    });

    writeJson(join(candidateRoot, 'evidence', 'partition-accounting.json'), {
      schemaVersion: 'dlv3.stage7a.partition-accounting.v1',
      rule: 'expected = valid + valid_empty + invalid_schema + invalid_content + missing + rate_limited + permission_blocked + failed_transient + failed_terminal',
      note: 'a planned partition is never removed from its denominator',
      domains: accounting,
    });

    writeJson(join(candidateRoot, 'evidence', 'fact-accounting.json'), {
      schemaVersion: 'dlv3.stage7a.fact-accounting.v1',
      domains: domains.map((domain) => ({
        domain,
        expectedFacts: factExpected.get(domain) ?? 0,
        counts: factCounts.get(domain) ?? { loaded: 0, duplicate_exact: 0, conflict: 0, missing: 0 },
      })),
    });

    writeJson(join(candidateRoot, 'evidence', 'benchmark-admission.json'), {
      schemaVersion: 'dlv3.stage7a.benchmark-admission.v1',
      arms: benchmarkAdmission,
      rule: 'an arm is admissible only when the SOURCE authoritative name proves the required semantics',
      proxySeries: { code: '512890', kind: 'price_proxy', promotionEligible: false },
    });

    writeJson(join(candidateRoot, 'evidence', 'blocker-register.json'), {
      schemaVersion: 'dlv3.stage7a.blocker-register.v1',
      blockerCount: blockers.length,
      blockingCount: blockingBlockers.length,
      blockers,
    });

    writeJson(join(candidateRoot, 'evidence', 'source-identity.json'), {
      schemaVersion: 'dlv3.stage7a.source-identity.v1',
      semantics: semanticsIdentity,
      acquisitionRoot: 'the frozen acquisition root (its absolute path and the frozen manifest digest are recorded in the build receipt)',
      acquisitionRunId: runId,
      frozenInput: {
        manifestPath: frozenManifestPath,
        manifestDigest: frozen.manifestDigest,
        fileCount: frozen.fileCount,
        totalBytes: frozen.totalBytes,
        preReadVerification: preRead,
      },
    });

    for (const [domain, set] of identitySets) {
      writeJson(join(candidateRoot, 'identities', `${domain}.json`), {
        schemaVersion: 'dlv3.stage7a.identity-set.v1',
        domain,
        count: set.count,
        first: set.first,
        last: set.last,
        sha256: set.sha256,
        identityFormat: stage7aDomain(domain).factIdentity,
      });
    }

    // --- 16. the frozen input, verified AGAIN after the last value read -----
    // The frozen-input verifier is part of the trusted Stage 7A access
    // boundary.  After the global direct-fs guard is installed it must use the
    // same internal capability token as other adapter-owned reads; otherwise
    // the guard correctly rejects our own post-read integrity scan.
    const postRead = withStage7aAdapterToken(() => assertStage7aFrozenAcquisition({
      acquisitionRoot,
      manifest: frozen,
      phase: 'post-read',
    }));
    trace.log(`Stage 7A frozen input verified after the last value read: files=${postRead.fileCount} digest=${postRead.observedDigest}`);

    writeJson(join(candidateRoot, 'evidence', 'build-receipt.json'), {
      schemaVersion: 'dlv3.stage7a.build-receipt.v1',
      runId,
      attempt,
      acquisitionRoot,
      frozenManifestPath,
      frozenManifestDigest: frozen.manifestDigest,
      freezeLock: {
        lockPath: freezeLockPath,
        token: freezeLock.identity.token,
        pid: freezeLock.identity.pid,
        processStartId: freezeLock.identity.processStartId,
        acquiredAt: freezeLock.identity.acquiredAt,
        role: freezeLock.identity.role,
      },
      writerProof: {
        writerLockPresent: writerProof.present,
        writerLockAlive: writerProof.alive,
        liveChildWriterPids: writerProof.liveChildPids,
        rule: 'the build refuses to read while a writer is alive',
      },
      preReadVerification: preRead,
      postReadVerification: postRead,
      openCount: openTrace.length,
      holdoutReads: adapter.holdoutReads(),
    });

    const status = blockingBlockers.length > 0
      ? 'DLV3_STAGE7A_PARTIAL_CANDIDATE_AWAITING_CODEX'
      : 'DLV3_STAGE7A_DATA_CANDIDATE_AWAITING_CODEX';

    const manifest = {
      schemaVersion: 'dlv3.stage7a.candidate-manifest.v1',
      runId,
      stageId: 'STAGE7A',
      attempt,
      status,
      limits: {
        cutoff: STAGE7A_CUTOFF,
        researchWindow: STAGE7A_RESEARCH_WINDOW,
        preheatFrom: STAGE7A_PREHEAT_FROM,
        holdoutFrom: '2025-10-01',
        performanceComputed: false,
      },
      acquisition: {
        runId,
        frozenManifestDigest: frozen.manifestDigest,
        partitionCounts: Object.fromEntries(domains.map((d) => [d, (plans.get(d) ?? []).length])),
      },
      domains: domains.map((domain) => {
        const spec = stage7aDomain(domain);
        const records = partitionRecords.filter((r) => r.domain === domain);
        return {
          domain,
          dateBasis: spec.dateBasis,
          factIdentity: spec.factIdentity,
          authority: spec.authority,
          semantics: spec.semantics,
          units: spec.units,
          partitionCount: records.length,
          rowCount: records.reduce((sum, r) => sum + r.rowCount, 0),
          minDate: records.length ? records.map((r) => r.minDate).filter((d) => d.length > 0).sort()[0] ?? null : null,
          maxDate: records.length ? records.map((r) => r.maxDate).filter((d) => d.length > 0).sort().slice(-1)[0] ?? null : null,
          identities: identitySets.get(domain) ?? null,
          partitions: records,
        };
      }),
      openTrace: { openCount: openTrace.length, holdoutReads: adapter.holdoutReads(), sha256: traceSha },
      forbiddenActionCounters: {
        holdoutReads: adapter.holdoutReads(),
        productionWrites: 0,
        brokerWrites: 0,
        orderWrites: 0,
        frontendWrites: 0,
        mcpWrites: 0,
        schemaMigrations: 0,
        performanceRuns: 0,
      },
      blockerCount: blockers.length,
      blockingBlockerCount: blockingBlockers.length,
      blockers,
    };
    writeJson(join(candidateRoot, 'manifest.json'), manifest);

    trace.log(`Stage 7A candidate built: partitions=${partitionRecords.length} opens=${openTrace.length} blockers=${blockers.length} status=${status}`);
    trace.end(0);
    return 0;
  } finally {
    if (freezeLock && !freezeLock.inherited) {
      try {
        freezeLock.release();
      } catch {
        /* the lock is released on a best-effort basis; the receipt records it */
      }
    }
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exit(1);
  },
);
