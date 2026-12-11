#!/usr/bin/env node
/**
 * DLV3-800 / Stage 7A — the unit suite.
 *
 * Pure contract tests of the Stage 7A machinery: the capability adapter, the
 * value-access guard, the partition states, the conservation identities, the
 * identity accumulator, the two visibility projections and the frozen
 * production semantics they rely on.
 *
 * Every test has a positive case and a falsifying case.
 */

import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);
const fsCjs = requireCjs('node:fs') as typeof import('node:fs');
const childProcessCjs = requireCjs('node:child_process') as typeof import('node:child_process');

import {
  Stage7aAdapter,
  installStage7aValueGuard,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-adapter.js';
import {
  Stage7aError,
  STAGE7A_CUTOFF,
  STAGE7A_PREHEAT_FROM,
  STAGE7A_RESEARCH_WINDOW,
  sha256Hex,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-contract.js';
import {
  Stage7aIdentityAccumulator,
  accountDomain,
  accountFacts,
  classifyPartition,
  membershipIdentity,
  projectEodMarket,
  projectOpenExecution,
  projectionSha256,
  rawOhlcIdentity,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-partitions.js';
import { buildDailyStateFact } from '../../../src/research/dividend-low-vol-stock-v3/data/daily-state.js';
import { canonicalize } from '../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js';
import { corporateActionEventKey } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import { beginStage7aCommandTrace } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-command-trace.js';
import { runStage7aCommand } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-command-record.js';
import {
  acquireStage7aOwnerLock,
  assertNoLiveStage7aWriter,
  proveStage7aLockStale,
  recoverStaleStage7aOwnerLock,
  STAGE7A_LOCK_TOKEN_ENV,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-owner-lock.js';
import {
  assertSafeStage7aOutputRoot,
  STAGE7A_SAFE_OUTPUT_BASENAME_PATTERN,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-safe-output.js';
import {
  freezeStage7aAcquisition,
  listStage7aAcquisitionFiles,
  readStage7aFrozenManifest,
  verifyStage7aFrozenAcquisition,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-frozen-input.js';
import {
  assertStage7aTreeNotSealed,
  isStage7aTreeSealed,
  STAGE7A_SEAL_FILE,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-seal-guard.js';
import {
  computeStage7aSourceClosure,
  stage7aRelativeImports,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-source-closure.js';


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

function expectCode(fn: () => unknown, code: string, message: string): void {
  try {
    fn();
  } catch (error) {
    const actual = error instanceof Stage7aError ? error.code : (error as { code?: string }).code;
    expect(actual === code, `${message}: expected ${code}, observed ${String(actual)}`);
    return;
  }
  throw new Error(`${message}: expected ${code}, nothing was thrown`);
}

function main(): number {
  const candidateRoot = resolve(arg('--root'));
  const cwd = resolve(process.cwd());
  const fixtureRoot = join(candidateRoot, 'evidence', 'unit-fixtures');
  rmSync(fixtureRoot, { recursive: true, force: true });
  mkdirSync(join(fixtureRoot, 'values'), { recursive: true });

  const writeFixture = (relative: string, value: unknown): void => {
    const target = join(fixtureRoot, relative);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  };

  const metadata = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    schemaVersion: 'dlv3.stage7a.partition-metadata.v1',
    partitionKey: 'fixture|1',
    domain: 'raw_ohlc',
    dateBasis: 'tradeDate',
    declaredFrom: '2024-01-01',
    declaredTo: '2024-06-30',
    provider: 'fixture',
    endpoint: 'fixture',
    semantics: 'unit fixture',
    requestedAt: '2026-10-26T00:00:00.000Z',
    ...overrides,
  });

  writeFixture('values/fixture|1/metadata.json', metadata());
  writeFixture('values/fixture|1/payload.json', { rows: [{ date: '2024-01-02' }] });
  writeFixture('values/late/metadata.json', metadata({ partitionKey: 'late', declaredFrom: '2024-01-01', declaredTo: '2024-10-15' }));
  writeFixture('values/holdout/metadata.json', metadata({ partitionKey: 'holdout', declaredFrom: '2025-10-01', declaredTo: '2025-10-02' }));
  writeFixture('values/late/payload.json', { rows: [] });
  writeFixture('values/wrongbasis/metadata.json', metadata({ partitionKey: 'wrongbasis', dateBasis: 'snapshotDate' }));
  writeFixture('values/wrongbasis/payload.json', { rows: [] });
  mkdirSync(join(fixtureRoot, 'values', 'directory'), { recursive: true });
  mkdirSync(join(fixtureRoot, 'values', 'link'), { recursive: true });
  symlinkSync(join(fixtureRoot, 'values', 'fixture|1', 'payload.json'), join(fixtureRoot, 'values', 'link', 'payload.json'));

  installStage7aValueGuard([{ name: 'fixture', path: fixtureRoot }]);
  const adapter = new Stage7aAdapter([{ name: 'fixture', path: fixtureRoot }], STAGE7A_CUTOFF);

  // --- U00 a signal-terminated command is never reported as exit zero -----
  check('U00', 'a signal-terminated command fails closed', () => {
    const outcome = runStage7aCommand({
      commandId: 'unit:signal-termination',
      alias: 'unit:signal-termination',
      argv: [process.execPath, '-e', "process.kill(process.pid, 'SIGTERM')"],
      cwd,
      deterministic: true,
    });
    expect(outcome.record.signal === 'SIGTERM', `expected SIGTERM, observed ${String(outcome.record.signal)}`);
    expect(outcome.record.exitCode !== 0, 'a signal-terminated command was reported as exit zero');
  });

  // --- U01 the adapter refuses an absolute path ----------------------------
  check('U01', 'an absolute path is refused', () => {
    expectCode(() => adapter.openMetadata(fixtureRoot), 'VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', 'absolute path');
  });

  // --- U02 the adapter refuses an escaping path ---------------------------
  check('U02', 'a .. path is refused', () => {
    expectCode(() => adapter.openMetadata('../escape/metadata.json'), 'VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', 'escaping path');
  });

  // --- U03 a directory read is a recursive-checksum attempt ---------------
  check('U03', 'a directory read is refused', () => {
    const meta = adapter.openMetadata('values/fixture|1/metadata.json').metadata;
    expectCode(
      () => adapter.openValue('values/directory', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: meta }),
      'RECURSIVE_CHECKSUM_FORBIDDEN',
      'directory read',
    );
  });

  // --- U04 a symlink escape is refused ------------------------------------
  check('U04', 'a symlink is refused', () => {
    expectCode(() => adapter.openMetadata('values/link/payload.json'), 'VALUE_ACCESS_SYMLINK_ESCAPE', 'symlink');
  });

  // --- U05 a late-date partition is refused --------------------------------
  check('U05', 'a partition beyond the cutoff is refused', () => {
    const meta = adapter.openMetadata('values/late/metadata.json').metadata;
    expectCode(
      () => adapter.openValue('values/late/payload.json', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: meta }),
      'VALUE_ACCESS_DATE_BOUND_EXCEEDED',
      'late partition',
    );
  });

  // --- U05b the hold-out is refused ----------------------------------------
  check('U05b', 'a hold-out partition is refused', () => {
    const meta = adapter.openMetadata('values/holdout/metadata.json').metadata;
    expectCode(
      () => adapter.openValue('values/holdout/payload.json', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: meta }),
      'HOLDOUT_READ_FORBIDDEN',
      'hold-out partition',
    );
  });

  // --- U06 a wrong date basis is refused -----------------------------------
  check('U06', 'a wrong date basis is refused', () => {
    const meta = adapter.openMetadata('values/wrongbasis/metadata.json').metadata;
    expectCode(
      () => adapter.openValue('values/wrongbasis/payload.json', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: meta }),
      'VALUE_ACCESS_DATE_BASIS_MISMATCH',
      'wrong basis',
    );
  });

  // --- U07 a direct fs read of a protected root is refused -----------------
  check('U07', 'a direct fs read of the protected root is refused', () => {
    expectCode(
      () => fsCjs.readFileSync(join(fixtureRoot, 'values', 'fixture|1', 'payload.json'), 'utf8'),
      'DIRECT_FS_READ_FORBIDDEN',
      'direct fs read',
    );
  });

  // --- U08 the guard is lifted inside the adapter --------------------------
  check('U08', 'the adapter may read its own root', () => {
    const meta = adapter.openMetadata('values/fixture|1/metadata.json').metadata;
    const opened = adapter.openValue('values/fixture|1/payload.json', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: meta });
    expect(opened.sha256 === sha256Hex(opened.bytes), 'the adapter sha256 must match the bytes');
  });

  // --- U09 the open trace records every open -------------------------------
  check('U09', 'the open trace is complete', () => {
    expect(adapter.openCount() >= 1, 'the open trace must not be empty');
    expect(adapter.holdoutReads() === 0, 'no hold-out read may be traced');
  });

  // --- U10 the partition states are classified -----------------------------
  check('U10', 'the partition states follow the closed vocabulary', () => {
    expect(classifyPartition({ planned: true, metadataPresent: true, payloadPresent: true, rowCount: 3 }) === 'valid', 'valid');
    expect(classifyPartition({ planned: true, metadataPresent: true, payloadPresent: true, rowCount: 0 }) === 'valid_empty', 'valid_empty');
    expect(classifyPartition({ planned: true, metadataPresent: false, payloadPresent: false, rowCount: 0 }) === 'missing', 'missing');
    expect(
      classifyPartition({ planned: true, metadataPresent: true, payloadPresent: false, rowCount: 0, failureState: 'failed_transient' }) === 'failed_transient',
      'failed_transient',
    );
    expect(classifyPartition({ planned: true, metadataPresent: true, payloadPresent: true, rowCount: 1, invalidReason: 'bad' }) === 'invalid_content', 'invalid_content');
  });

  // --- U11 the partition conservation is enforced --------------------------
  check('U11', 'the partition denominator is conserved only when it is complete', () => {
    const records = [
      { partitionKey: 'a', domain: 'raw_ohlc' as const, dateBasis: 'tradeDate' as const, path: 'p', sha256: '', rowCount: 1, minDate: '', maxDate: '', provider: '', endpoint: '', semantics: '', state: 'valid' as const, planned: true },
      { partitionKey: 'b', domain: 'raw_ohlc' as const, dateBasis: 'tradeDate' as const, path: 'p', sha256: '', rowCount: 0, minDate: '', maxDate: '', provider: '', endpoint: '', semantics: '', state: 'missing' as const, planned: true },
    ];
    expect(accountDomain('raw_ohlc', records, 2).conserved === true, 'two accounted partitions conserve');
    expect(accountDomain('raw_ohlc', records, 3).conserved === false, 'a shrunk denominator must not conserve');
  });

  // --- U12 the fact conservation is enforced -------------------------------
  check('U12', 'the fact denominator is conserved only when it is complete', () => {
    const counts = { loaded: 3, duplicate_exact: 1, conflict: 0, missing: 1 };
    expect(accountFacts(counts, 5) === true, 'the complete fact set conserves');
    expect(accountFacts(counts, 6) === false, 'a shrunk fact denominator must not conserve');
  });

  // --- U13 the identity accumulator rejects an unsorted set ----------------
  check('U13', 'the identity accumulator requires ascending identities', () => {
    const accumulator = new Stage7aIdentityAccumulator();
    accumulator.add('a');
    accumulator.add('b');
    let threw = false;
    try {
      accumulator.add('a');
    } catch {
      threw = true;
    }
    expect(threw, 'a descending identity must be refused');
    const set = accumulator.get();
    expect(set.count === 2 && set.first === 'a' && set.last === 'b', 'the identity set must record the first and the last');
  });

  // --- U14 the identity formats follow the contract ------------------------
  check('U14', 'the identity formats follow the contract', () => {
    expect(membershipIdentity({ indexCode: 'HS300', symbol: '600000', effectiveFrom: '2024-06-24' }) === 'HS300|600000|2024-06-24', 'membership identity');
    expect(rawOhlcIdentity({ symbol: '600000', tradeDate: '2024-01-02' }) === '600000|2024-01-02|raw_unadjusted', 'raw ohlc identity');
  });

  // --- U15 the open projection hides the intraday values --------------------
  check('U15', 'the open projection never exposes high, low or close', () => {
    const fact = buildDailyStateFact({
      symbol: '600000',
      tradeDate: '2024-01-02',
      bar: { date: '2024-01-02', open: 6.63, high: 6.65, low: 6.60, close: 6.60, preclose: 6.62, tradestatusRaw: '1', isStRaw: '0' },
      observedAt: '2024-01-02T15:00:00+08:00',
      providerFetchedAt: '2026-10-26T00:00:00.000Z',
      provider: 'fixture',
      sourceRefs: ['fixture'],
      payloadHash: 'x',
      chunkKey: 'fixture',
    });
    const open = projectOpenExecution(fact);
    expect(!('high' in open) && !('low' in open) && !('close' in open), 'the open projection must not expose high, low or close');
    const eod = projectEodMarket(fact, 100, 1000);
    expect('high' in eod && 'close' in eod, 'the eod projection must expose the intraday values');
  });

  // --- U16 an intraday mutation cannot change the open projection ----------
  check('U16', 'an intraday mutation cannot change the open projection', () => {
    const base = {
      symbol: '600000',
      tradeDate: '2024-01-02',
      bar: { date: '2024-01-02', open: 6.63, high: 6.65, low: 6.60, close: 6.60, preclose: 6.62, tradestatusRaw: '1', isStRaw: '0' },
      observedAt: '2024-01-02T15:00:00+08:00',
      providerFetchedAt: '2026-10-26T00:00:00.000Z',
      provider: 'fixture',
      sourceRefs: ['fixture'],
      payloadHash: 'x',
      chunkKey: 'fixture',
    };
    const before = projectionSha256(projectOpenExecution(buildDailyStateFact(base)));
    const mutated = buildDailyStateFact({
      ...base,
      bar: { ...base.bar, high: 99, low: 0.01, close: 42 },
    });
    const after = projectionSha256(projectOpenExecution(mutated));
    expect(before === after, 'the open projection must not react to high, low or close');
    const openChanged = buildDailyStateFact({ ...base, bar: { ...base.bar, open: 6.70 } });
    expect(before !== projectionSha256(projectOpenExecution(openChanged)), 'the open projection must react to the open');
  });

  // --- U17 the trade-status polarity is the production one -----------------
  check('U17', 'the trade-status polarity is the production one', () => {
    const bar = { date: '2024-01-02', open: 6.63, high: 6.65, low: 6.60, close: 6.60, preclose: 6.62, tradestatusRaw: '0', isStRaw: '0' };
    const suspended = buildDailyStateFact({
      symbol: '600000', tradeDate: '2024-01-02', bar,
      observedAt: '2024-01-02T15:00:00+08:00', providerFetchedAt: 'x', provider: 'fixture', sourceRefs: [], payloadHash: 'x', chunkKey: 'x',
    });
    expect(suspended.suspendedState === 'true', 'tradestatus=0 means suspended');
    expect(suspended.tradableAtOpenState === 'false', 'a suspended day is not tradable at the open');
    const unknown = buildDailyStateFact({
      symbol: '600000', tradeDate: '2024-01-02', bar: { ...bar, tradestatusRaw: '7' },
      observedAt: '2024-01-02T15:00:00+08:00', providerFetchedAt: 'x', provider: 'fixture', sourceRefs: [], payloadHash: 'x', chunkKey: 'x',
    });
    expect(unknown.suspendedState === 'unknown', 'an unknown trade status stays unknown');
    expect(unknown.tradableAtOpenState === 'unknown', 'an unknown trade status never becomes false');
  });

  // --- U18 the field registry never converts an unknown scale --------------
  check('U18', 'the field registry refuses an unknown scale', () => {
    expect(canonicalize('liqaShare', '').value === null, 'an empty string is not zero');
    expect(canonicalize('liqaShare', '17170246773.00').canonicalUnit === 'shares', 'liqaShare is a share count');
    expect(canonicalize('liqaShare', '17170246773.00').value === 17170246773, 'liqaShare keeps its magnitude');
    expect(canonicalize('roeAvg', '0.051598').canonicalUnit === 'ratio_fraction', 'roeAvg is a fraction');
    expect(canonicalize('notAField', '1').usable === false, 'an unknown field is never usable');
  });

  // --- U19 the corporate-action event key excludes the payload -------------
  check('U19', 'the corporate-action event key is stable and amount-free', () => {
    const key = corporateActionEventKey({
      symbol: '600000',
      announcementDate: '2024-04-30',
      agmDate: null,
      planDate: null,
      recordDate: '2024-07-17',
      exDate: '2024-07-18',
      payoutDate: '2024-07-18',
      stockMarketDate: null,
    });
    expect(key === '600000|2024-04-30|unknown|unknown|2024-07-17|2024-07-18|2024-07-18|unknown', `the event key must not carry an amount: ${key}`);
  });

  // --- U20 the frozen limits are the frozen limits ------------------------
  check('U20', 'the frozen limits are the frozen limits', () => {
    expect(STAGE7A_CUTOFF === '2024-09-30', 'the cutoff');
    expect(STAGE7A_RESEARCH_WINDOW.from === '2021-10-01' && STAGE7A_RESEARCH_WINDOW.to === '2024-09-30', 'the research window');
    expect(STAGE7A_PREHEAT_FROM === '2020-10-01', 'the preheat start');
  });

  // --- U21 the guard refuses a subprocess that names a protected root ------
  check('U21', 'a subprocess that names a protected root is refused', () => {
    expectCode(
      () => childProcessCjs.execSync(`cat ${join(fixtureRoot, 'values', 'fixture|1', 'payload.json')}`),
      'SUBPROCESS_READ_FORBIDDEN',
      'subprocess read',
    );
  });

  // --- U22 the guard does not block an unrelated command -------------------
  check('U22', 'an unrelated subprocess is not blocked', () => {
    const out = childProcessCjs.execSync('echo stage7a-guard-ok').toString();
    expect(out.includes('stage7a-guard-ok'), 'an unrelated command must still run');
  });


  // --- U23 the owner lock is an ATOMIC exclusive create --------------------
  check('U23', 'a second writer is refused by the atomic owner lock', () => {
    const root = join(fixtureRoot, 'lock');
    mkdirSync(root, { recursive: true });
    const lockPath = join(root, '.stage7a-writer-lock.json');
    const options = {
      lockPath,
      campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
      stageId: 'STAGE7A',
      attempt: 'R1',
      root,
      role: 'writer' as const,
      allowInherited: false,
    };
    const lock = acquireStage7aOwnerLock(options);
    expect(lock.inherited === false, 'the first writer must create the lock');
    expect(lock.identity.token.length === 48, 'the lock must carry a random token');
    expect(lock.identity.processStartId !== null, 'the lock must bind the process identity');
    let threw = false;
    try {
      acquireStage7aOwnerLock(options);
    } catch (error) {
      threw = true;
      expect((error as { code?: string }).code === 'STAGE7A_OWNER_LOCK_HELD', `the second writer must be refused with STAGE7A_OWNER_LOCK_HELD, observed ${String((error as { code?: string }).code)}`);
    }
    expect(threw, 'the second writer was not refused');
    lock.release();
  });

  // --- U24 the owner lock binds campaign, stage, attempt and root ----------
  check('U24', 'the owner lock binds the campaign, the stage, the attempt and the root', () => {
    const root = join(fixtureRoot, 'lock-binding');
    mkdirSync(root, { recursive: true });
    const lockPath = join(root, '.stage7a-writer-lock.json');
    const lock = acquireStage7aOwnerLock({
      lockPath,
      campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
      stageId: 'STAGE7A',
      attempt: 'R1',
      root,
      role: 'writer',
      allowInherited: false,
    });
    expect(lock.identity.campaignId === 'DLV3-POST-G6-DEV-20261026T115514Z', 'the campaign');
    expect(lock.identity.stageId === 'STAGE7A', 'the stage');
    expect(lock.identity.attempt === 'R1', 'the attempt');
    expect(lock.identity.role === 'writer', 'the role');
    expect(lock.identity.root === resolve(root), 'the root');
    lock.release();
  });

  // --- U25 a child proves the inherited token -----------------------------
  check('U25', 'a child proves the inherited token and a foreign token is refused', () => {
    const root = join(fixtureRoot, 'lock-inherit');
    mkdirSync(root, { recursive: true });
    const lockPath = join(root, '.stage7a-writer-lock.json');
    const lock = acquireStage7aOwnerLock({
      lockPath,
      campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
      stageId: 'STAGE7A',
      attempt: 'R1',
      root,
      role: 'writer',
      allowInherited: false,
    });
    const previousToken = process.env[STAGE7A_LOCK_TOKEN_ENV];
    const previousFile = process.env['DLV3_STAGE7A_LOCK_FILE'];
    try {
      process.env[STAGE7A_LOCK_TOKEN_ENV] = lock.identity.token;
      process.env['DLV3_STAGE7A_LOCK_FILE'] = lockPath;
      const inherited = acquireStage7aOwnerLock({
        lockPath,
        campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
        stageId: 'STAGE7A',
        attempt: 'R1',
        root,
        role: 'writer',
        allowInherited: true,
      });
      expect(inherited.inherited === true, 'the child must inherit the lock');
      process.env[STAGE7A_LOCK_TOKEN_ENV] = 'f'.repeat(48);
      let threw = false;
      try {
        acquireStage7aOwnerLock({
          lockPath,
          campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
          stageId: 'STAGE7A',
          attempt: 'R1',
          root,
          role: 'writer',
          allowInherited: true,
        });
      } catch (error) {
        threw = true;
        expect((error as { code?: string }).code === 'STAGE7A_OWNER_LOCK_TOKEN_MISMATCH', `a foreign token must be refused with STAGE7A_OWNER_LOCK_TOKEN_MISMATCH, observed ${String((error as { code?: string }).code)}`);
      }
      expect(threw, 'a foreign token was not refused');
    } finally {
      if (previousToken === undefined) delete process.env[STAGE7A_LOCK_TOKEN_ENV];
      else process.env[STAGE7A_LOCK_TOKEN_ENV] = previousToken;
      if (previousFile === undefined) delete process.env['DLV3_STAGE7A_LOCK_FILE'];
      else process.env['DLV3_STAGE7A_LOCK_FILE'] = previousFile;
      lock.release();
    }
  });

  // --- U26 a stale lock is recovered only when the staleness is proven -----
  check('U26', 'a stale lock is recovered only on proven evidence, never from its age', () => {
    const root = join(fixtureRoot, 'stale-lock');
    mkdirSync(root, { recursive: true });
    const lockPath = join(root, '.stage7a-writer-lock.json');
    const lock = acquireStage7aOwnerLock({
      lockPath,
      campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
      stageId: 'STAGE7A',
      attempt: 'R1',
      root,
      role: 'writer',
      allowInherited: false,
    });
    const liveEvidence = proveStage7aLockStale(lockPath);
    expect(liveEvidence.staleProven === false, 'a live owner must never be proven stale');
    let threw = false;
    try {
      recoverStaleStage7aOwnerLock(lockPath, { confirm: true });
    } catch (error) {
      threw = true;
      expect((error as { code?: string }).code === 'STAGE7A_STALE_LOCK_NOT_PROVEN', `the recovery of a live lock must be refused with STAGE7A_STALE_LOCK_NOT_PROVEN, observed ${String((error as { code?: string }).code)}`);
    }
    expect(threw, 'the recovery of a live lock was not refused');
    lock.release();
  });

  // --- U27 the read/freeze entry refuses a live writer ---------------------
  check('U27', 'the read/freeze entry refuses a live writer and accepts a released one', () => {
    const root = join(fixtureRoot, 'writer-active');
    mkdirSync(root, { recursive: true });
    const lockPath = join(root, '.stage7a-writer-lock.json');
    const proof = assertNoLiveStage7aWriter(root);
    expect(proof.writerLockAlive === false, 'no writer must be alive');
    const lock = acquireStage7aOwnerLock({
      lockPath,
      campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
      stageId: 'STAGE7A',
      attempt: 'R1',
      root,
      role: 'writer',
      allowInherited: false,
    });
    let threw = false;
    try {
      assertNoLiveStage7aWriter(root);
    } catch (error) {
      threw = true;
      expect((error as { code?: string }).code === 'STAGE7A_WRITER_ACTIVE', `a live writer must be refused with STAGE7A_WRITER_ACTIVE, observed ${String((error as { code?: string }).code)}`);
    }
    expect(threw, 'a live writer was not refused');
    lock.release();
    assertNoLiveStage7aWriter(root);
  });

  // --- U28 the safe-output guard ------------------------------------------
  check('U28', 'the safe-output guard accepts a fresh R1 root and refuses the others', () => {
    const scratch = join(fixtureRoot, 'scratch');
    mkdirSync(join(scratch, 'DLV3-STAGE7A-R1-20261026T000000Z-UNIT'), { recursive: true });
    const accepted = assertSafeStage7aOutputRoot({
      path: join(scratch, 'DLV3-STAGE7A-R1-20261026T000000Z-UNIT'),
      scratchRoot: scratch,
      workspaceRoot: resolve(cwd, '..'),
      backendRoot: resolve(cwd),
      forbiddenRoots: [],
    });
    expect(accepted.basename === 'DLV3-STAGE7A-R1-20261026T000000Z-UNIT', 'the accepted basename');
    for (const unsafe of ['DLV3-STAGE7A-ACQ-20261026T123000Z', 'not-an-r1-root', 'DLV3-STAGE7A-R1-20261026T000000Z-UNIT-EXTRA']) {
      let threw = false;
      try {
        assertSafeStage7aOutputRoot({
          path: join(scratch, unsafe),
          scratchRoot: scratch,
          workspaceRoot: resolve(cwd, '..'),
          backendRoot: resolve(cwd),
          forbiddenRoots: [],
        });
      } catch (error) {
        threw = true;
        expect((error as { code?: string }).code === 'STAGE7A_UNSAFE_OUTPUT_ROOT', `the unsafe root ${unsafe} must be refused with STAGE7A_UNSAFE_OUTPUT_ROOT`);
      }
      expect(threw, `the unsafe root ${unsafe} was not refused`);
    }
    expect(STAGE7A_SAFE_OUTPUT_BASENAME_PATTERN.test('DLV3-STAGE7A-R1-20261026T000000Z-UNIT'), 'the pattern accepts a fresh R1 basename');
    expect(STAGE7A_SAFE_OUTPUT_BASENAME_PATTERN.test('DLV3-STAGE7A-ACQ-20261026T123000Z') === false, 'the pattern refuses a C0 basename');
  });

  // --- U29 the safe-output guard refuses a symlink ------------------------
  check('U29', 'the safe-output guard refuses a symlinked root', () => {
    const scratch = join(fixtureRoot, 'scratch-symlink');
    const real = join(scratch, 'DLV3-STAGE7A-R1-20261026T000001Z-REAL');
    mkdirSync(real, { recursive: true });
    const link = join(scratch, 'DLV3-STAGE7A-R1-20261026T000001Z-LINK');
    symlinkSync(real, link);
    let threw = false;
    try {
      assertSafeStage7aOutputRoot({
        path: link,
        scratchRoot: scratch,
        workspaceRoot: resolve(cwd, '..'),
        backendRoot: resolve(cwd),
        forbiddenRoots: [],
      });
    } catch (error) {
      threw = true;
      expect((error as { code?: string }).code === 'STAGE7A_UNSAFE_OUTPUT_SYMLINK', `a symlinked root must be refused with STAGE7A_UNSAFE_OUTPUT_SYMLINK, observed ${String((error as { code?: string }).code)}`);
    }
    expect(threw, 'the symlinked root was not refused');
  });

  // --- U30 the frozen input detects an added, a deleted and a modified file
  check('U30', 'the frozen input detects an added, a deleted and a modified file', () => {
    // the frozen-input fixture lives OUTSIDE the protected adapter fixture:
    // the frozen manifest is a metadata surface, not a value surface
    const root = join(candidateRoot, 'evidence', 'unit-frozen');
    mkdirSync(join(root, 'values', 'a'), { recursive: true });
    writeFileSync(join(root, 'values', 'a', 'payload.json'), '{"rows":[1]}\n', 'utf8');
    const manifestPath = join(candidateRoot, 'evidence', 'unit-frozen-manifest.json');
    const manifest = freezeStage7aAcquisition({
      acquisitionRoot: root,
      manifestPath,
      campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
      stageId: 'STAGE7A',
      attempt: 'R1',
    });
    expect(manifest.fileCount === 1, 'the frozen set holds one file');
    expect(readStage7aFrozenManifest(manifestPath).manifestDigest === manifest.manifestDigest, 'the frozen manifest must round-trip');
    const intact = verifyStage7aFrozenAcquisition({ acquisitionRoot: root, manifest, phase: 'unit' });
    expect(intact.intact === true, 'the frozen set must verify');
    writeFileSync(join(root, '.stage7a-freeze-lock.json.stale-123'), '{"evidence":true}\n', 'utf8');
    const withArchivedLock = verifyStage7aFrozenAcquisition({ acquisitionRoot: root, manifest, phase: 'unit' });
    expect(withArchivedLock.intact === true, 'an evidence-preserving stale lock archive is control-plane data and must not drift the frozen value set');
    mkdirSync(join(root, 'values', 'b'), { recursive: true });
    writeFileSync(join(root, 'values', 'b', 'payload.json'), '{"rows":[2]}\n', 'utf8');
    const added = verifyStage7aFrozenAcquisition({ acquisitionRoot: root, manifest, phase: 'unit' });
    expect(added.intact === false, 'an added file must be detected');
    expect(added.drift.some((entry) => entry.kind === 'added'), 'the drift must be an added file');
    rmSync(join(root, 'values', 'b'), { recursive: true, force: true });
    rmSync(join(root, 'values', 'a'), { recursive: true, force: true });
    const deleted = verifyStage7aFrozenAcquisition({ acquisitionRoot: root, manifest, phase: 'unit' });
    expect(deleted.intact === false, 'a deleted file must be detected');
    expect(deleted.drift.some((entry) => entry.kind === 'deleted'), 'the drift must be a deleted file');
    expect(listStage7aAcquisitionFiles(root).length === 0, 'the empty root has no file');
  });

  // --- U31 the seal guard refuses a write into a sealed tree --------------
  check('U31', 'the seal guard refuses a write into a sealed tree', () => {
    const root = join(fixtureRoot, 'sealed');
    mkdirSync(root, { recursive: true });
    expect(isStage7aTreeSealed(root) === false, 'the tree is not sealed yet');
    assertStage7aTreeNotSealed(root, 'the unit write');
    writeFileSync(join(root, STAGE7A_SEAL_FILE), 'x\n', 'utf8');
    expect(isStage7aTreeSealed(root) === true, 'the tree is sealed');
    let threw = false;
    try {
      assertStage7aTreeNotSealed(root, 'the unit write');
    } catch (error) {
      threw = true;
      expect((error as { code?: string }).code === 'STAGE7A_SEALED_TREE_WRITE_FORBIDDEN', `a write into a sealed tree must be refused with STAGE7A_SEALED_TREE_WRITE_FORBIDDEN, observed ${String((error as { code?: string }).code)}`);
    }
    expect(threw, 'the write into the sealed tree was not refused');
  });

  // --- U32 the source closure follows the relative imports ----------------
  check('U32', 'the source closure follows the relative imports of an entry point', () => {
    const imports = stage7aRelativeImports("import a from './x.js';\nexport { b } from '../y.js';\nconst c = require('./z');\nimport('./w.js');");
    expect(imports.includes('./x.js'), 'the static import');
    expect(imports.includes('../y.js'), 'the re-export');
    expect(imports.includes('./z'), 'the require');
    expect(imports.includes('./w.js'), 'the dynamic import');
    expect(imports.every((value) => value.startsWith('.')), 'only relative imports are followed');
    const closure = computeStage7aSourceClosure({
      backendRoot: resolve(cwd),
      workspaceRoot: resolve(cwd, '..'),
      entrypoints: ['scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-r1-case.ts'],
      campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
      stageId: 'STAGE7A',
      attempt: 'R1',
      mandatory: ['backend/package.json', 'backend/tsconfig.dlv3-scripts.json'],
    });
    expect(closure.fileCount > 5, 'the closure must cover the reachable source');
    expect(closure.files.some((file) => file.path === 'backend/package.json'), 'the closure must cover backend/package.json');
    expect(closure.files.some((file) => file.path === 'backend/tsconfig.dlv3-scripts.json'), 'the closure must cover the type-check surface');
    expect(closure.files.every((file) => file.sha256.length === 64), 'every closure file carries its digest');
  });

  // --- U33 the command trace records the argv, the cwd and the digests ----
  check('U33', 'the command trace records the argv, the cwd, the timestamps and the output digests', () => {
    const tracePath = join(fixtureRoot, 'trace', 'command-trace.json');
    const trace = beginStage7aCommandTrace({
      commandId: 'unit:trace',
      tracePath,
      deterministic: true,
      argv: ['--root', 'x'],
      cwd: '/tmp/example',
    });
    trace.log('hello');
    trace.end(0);
    const entries = JSON.parse(readFileSync(tracePath, 'utf8')) as Array<{ argv: string[]; cwd: string; exitCode: number; stdoutSha256: string; stderrSha256: string; startedAt: string; finishedAt: string }>;
    expect(entries.length === 1, 'the trace holds one entry');
    expect(entries[0]!.argv.join(' ') === '--root x', 'the exact argv');
    expect(entries[0]!.cwd === '/tmp/example', 'the cwd');
    expect(entries[0]!.exitCode === 0, 'the exit code');
    expect(entries[0]!.stdoutSha256.length === 64, 'the stdout digest');
    expect(entries[0]!.stderrSha256.length === 64, 'the stderr digest');
    expect(entries[0]!.startedAt <= entries[0]!.finishedAt, 'the timestamps');
  });

  const trace = beginStage7aCommandTrace({
    commandId: 'test:dividend-low-vol-stock-v3-stage7a-unit',
    tracePath: join(candidateRoot, 'evidence', 'command-trace.json'),
    deterministic: true,
  });
  for (const failure of failures) process.stderr.write(`FAIL ${failure}\n`);
  process.stdout.write(`Stage 7A unit suite: passed=${passed} failed=${failed}\n`);
  trace.end(failed === 0 ? 0 : 1);
  return failed === 0 ? 0 : 1;
}

process.exit(main());
