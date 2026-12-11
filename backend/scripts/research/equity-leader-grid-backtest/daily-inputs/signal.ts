/**
 * LEADER-DAILY-INPUTS-GOAL1-20261116 — the daily signal layer.
 *
 * The command takes the output of the audit, rebuilds the market snapshot of 913 from it
 * and runs the ORIGINAL pure engine of 1128 on the selected decision days. It never
 * invents a strategy, never changes a formula, never reuses the neutral or the E3 risk
 * wrapper of the historical adapter and never carries a position: every day is stateless
 * and the holdings are empty.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs \
 *     scripts/research/equity-leader-grid-backtest/daily-inputs/signal.ts \
 *     --audit /work/audit --input /work/input --out /work/signal --mode pinned --days 20
 */

import { resolve } from 'node:path';

import {
  Arc1SignalUnavailable,
  computeArc1Signal,
  computeArc1TargetPlan,
} from '../../../../src/services/investment-workflow/arc1C4SignalEngine.ts';
import type {
  Arc1CandidateConfig,
  Arc1MarketSnapshot,
} from '../../../../src/services/investment-workflow/arc1C4SignalEngine.ts';

import {
  ATTEMPT,
  CONTRACT_VERSION,
  DailyInputsError,
  ENGINE_SOURCE_PATH_ABSOLUTE,
  EXIT_BLOCKED,
  EXIT_FAIL,
  EXIT_OK,
  STAGE_ID,
  TARGET_WINDOW,
  buildDecisionSnapshot,
  buildSnapshotArrays,
  canonicalDigest,
  computeAdmissibility,
  createOutputRoot,
  emptyStatelessState,
  fileDigest,
  loadAuditBenchmarkRows,
  loadAuditOutput,
  loadCanonicalFacts,
  optionalInt,
  parseArgs,
  readManifest,
  resolveEngineConfigs,
  say,
  selectDecisionDays,
  stagedInput,
  verifyAuditOutputAgainstPinnedShards,
  verifyCoverageClaims,
  verifyManifestIdentity,
  verifyStagedFile,
  writeCanonicalJson,
  writeRunReceipt,
  writeTerminal,
} from './common.ts';
import type { RunIdentity } from './common.ts';

/** The schema of the signal output. */
const SIGNAL_SCHEMA = 'leader.daily-goal1.signal.v1';

/** The number of decision days that 1127 section 4 fixes. */
export const CONTRACT_DECISION_DAYS = 20;

/** One decision day of one configuration. */
interface DayResult {
  readonly decisionDate: string;
  readonly executionDate: string | null;
  readonly configId: string;
  readonly status: string;
  readonly reason: string | null;
  readonly regime: string | null;
  readonly breadth20: number | null;
  readonly breadth60: number | null;
  readonly observedUniverseCount: number | null;
  readonly unavailableSymbolCount: number | null;
  readonly expectedObservableCount: number;
  readonly expectedExcludedCount: number;
  readonly benchmark: Record<string, number> | null;
  readonly groupRanks: Record<string, unknown>[] | null;
  readonly stockRanks: Record<string, unknown>[] | null;
  readonly selectedGroupIds: string[] | null;
  readonly selectedSymbols: string[] | null;
  readonly target: Record<string, unknown> | null;
}

/** Run the signal layer. */
export async function runSignal(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const mode = args.values.get('mode');
  if (mode !== 'pinned' && mode !== 'synthetic') {
    throw new DailyInputsError('bad_arguments', '--mode must be pinned or synthetic');
  }
  const auditRoot = resolve(requiredOption(args, 'audit'));
  const inputRoot = resolve(requiredOption(args, 'input'));
  const outRoot = resolve(requiredOption(args, 'out'));
  const requestedDays = optionalInt(args, 'days', 20);
  if (requestedDays <= 0) throw new DailyInputsError('bad_arguments', '--days must be positive');
  // 1127 section 4 fixes the segment: the earliest twenty decision days of the longest
  // admissible run. A different number is a different contract and is refused here and
  // by the verifier.
  if (requestedDays !== CONTRACT_DECISION_DAYS) {
    throw new DailyInputsError(
      'decision_days_refused',
      `the contract of 1127 fixes the segment at ${CONTRACT_DECISION_DAYS} decision days, not ${requestedDays}`,
    );
  }

  const input = stagedInput(inputRoot);
  const identity: RunIdentity = verifyManifestIdentity(input, mode);
  const manifest = readManifest(input);
  for (const file of manifest.files) {
    verifyStagedFile(input, file);
  }
  const engineEntry = manifest.files.find(
    (file) => file.path === 'backend/src/services/investment-workflow/arc1C4SignalEngine.ts',
  );
  if (engineEntry === undefined) {
    throw new DailyInputsError('engine_not_pinned', '1128 does not pin the original engine source');
  }
  const engineDigest = fileDigest(ENGINE_SOURCE_PATH_ABSOLUTE);
  if (engineDigest !== engineEntry.sha256) {
    throw new DailyInputsError(
      'engine_drift',
      `the engine source has sha256 ${engineDigest}, expected ${engineEntry.sha256}`,
    );
  }

  createOutputRoot(outRoot, identity, 'signal');
  try {
    const audit = await loadAuditOutput(auditRoot);
    const auditIdentity = audit.manifest.identity as { mode?: string } | undefined;
    if (auditIdentity?.mode !== identity.mode) {
      throw new DailyInputsError(
        'mode_mismatch',
        `the audit output is ${auditIdentity?.mode} and the run is ${identity.mode}`,
      );
    }

    const facts = loadCanonicalFacts(input, manifest);
    const configs = resolveEngineConfigs(facts.configs);
    const benchmarkRows = await loadAuditBenchmarkRows(auditRoot);
    const benchmarkCloses = new Map<string, number>();
    for (const row of benchmarkRows) benchmarkCloses.set(row.date, row.close);
    const arrays = buildSnapshotArrays(audit, facts, facts.calendar.length, benchmarkCloses);

    // The audit output is derived data: it can be rewritten and re-signed by anyone.
    // Every number and every field of its origin is bound back to the pinned shards
    // before a single signal is computed.
    const witness = verifyAuditOutputAgainstPinnedShards(input, manifest, audit.bars, benchmarkRows);

    crossCheckAuditAgainstCanonical(audit, facts, arrays, benchmarkCloses);

    const targetWindow = (manifest.targetWindow ?? TARGET_WINDOW) as {
      start: string;
      end: string;
      warmupPriorSessions: number;
    };
    const admissibility = computeAdmissibility({
      facts,
      arrays,
      targetStart: targetWindow.start,
      targetEnd: targetWindow.end,
      warmupPriorSessions: targetWindow.warmupPriorSessions,
    });
    const auditAdmissible = ((audit.coverage.admissibility as Record<string, unknown>)
      ?.admissibleDecisionDates ?? []) as string[];
    if (canonicalDigest(admissibility.admissibleDates) !== canonicalDigest(auditAdmissible)) {
      throw new DailyInputsError(
        'admissibility_divergence',
        `the signal layer admits ${admissibility.admissibleDates.length} days and the audit admits ${auditAdmissible.length}`,
      );
    }

    verifyCoverageClaims(audit, facts, manifest, benchmarkRows, admissibility);

    const selection = selectDecisionDays(admissibility, requestedDays);
    const days: DayResult[] = [];
    for (const date of selection.decisionDates) {
      const index = facts.calendarIndex.get(date)!;
      const day = admissibility.days.find((entry) => entry.date === date)!;
      const snapshot = buildDecisionSnapshot(facts, arrays, index);
      for (const config of configs) {
        days.push(
          computeDay(
            snapshot,
            index,
            config,
            day.observable.length,
            day.excludedPreIpo.length + day.excludedIpoWarmup.length,
          ),
        );
      }
    }
    const engineRefusals = days.filter((day) => day.status !== 'OK').length;

    const signal = {
      schemaVersion: SIGNAL_SCHEMA,
      stageId: STAGE_ID,
      attempt: ATTEMPT,
      contractVersion: CONTRACT_VERSION,
      identity,
      inputs: {
        auditManifestSha256: fileDigest(resolve(auditRoot, 'audit-manifest.json')),
        dailyBarsSha256: audit.digests['daily-bars.jsonl'],
        missingKeysSha256: audit.digests['missing-keys.jsonl'],
        benchmarkSha256: audit.digests['benchmark.jsonl'],
        coverageSha256: audit.digests['coverage.json'],
        canonicalDigests: facts.digests,
        engineSha256: engineDigest,
        manifestSha256: identity.manifestSha256,
      },
      configs: configs.map((config) => ({ id: config.id, sha256: canonicalDigest(config) })),
      witness: {
        shards: witness.shards,
        barsChecked: witness.barsChecked,
        benchmarkRowsChecked: witness.benchmarkRowsChecked,
        rowsScanned: witness.rowsScanned,
        note: 'every number of the audit output was compared with the pinned shard row it '
          + 'claims to come from; the pinned shard digests are the root of that identity',
      },
      targetWindow,
      admissibility: {
        admissibleDates: admissibility.admissibleDates,
        reasonCounts: admissibility.reasonCounts,
        days: admissibility.days.map((day) => ({
          date: day.date,
          admissible: day.admissible,
          reason: day.reason,
          reasons: day.reasons,
          observableCount: day.observable.length,
          excludedPreIpoCount: day.excludedPreIpo.length,
          excludedIpoWarmupCount: day.excludedIpoWarmup.length,
          listingUnknownCount: day.listingUnknown.length,
          missingMemberCount: day.missingMembers.length,
          denominator: day.denominator,
        })),
      },
      selection: {
        algorithm: 'the longest continuous admissible run of the target window wins, the earliest run '
          + 'wins a tie and the earliest days of that run are the decision days; the selection never '
          + 'reads a return',
        runStart: selection.runStart,
        runEnd: selection.runEnd,
        runLength: selection.runLength,
        requestedDays: selection.requestedDays,
        decisionDates: selection.decisionDates,
        decisionDayCount: selection.decisionDates.length,
        complete: selection.complete,
        note: selection.complete
          ? 'the selected run carries the requested number of decision days'
          : `the selected run carries only ${selection.decisionDates.length} decision days; it is not `
            + 'reported as a complete segment',
        runs: selection.runs,
      },
      days,
      economic: {
        producerInvocations: 0,
        orders: 0,
        fundsMoved: 0,
        navWrites: 0,
        simulatedFills: 0,
        networkRequests: 0,
        productionAccess: false,
      },
      statements: {
        statelessEmptyHoldings: true,
        heldSymbols: [],
        initialState: emptyStatelessState(),
        notAPortfolioReplay: 'every decision day is computed with an empty hypothetical state; there is '
          + 'no position path, no cost basis and no realised trade in this stage',
        noStrategyChange: 'the engine of 1128 is used as it is; no formula, threshold or configuration '
          + 'was modified',
        economicNotReady: true,
      },
      engineRefusals,
    };

    const signalSha = writeCanonicalJson(resolve(outRoot, 'signal.json'), signal);
    const manifestSha = writeCanonicalJson(resolve(outRoot, 'signal-manifest.json'), {
      schemaVersion: 'leader.daily-goal1.signal-manifest.v1',
      stageId: STAGE_ID,
      attempt: ATTEMPT,
      contractVersion: CONTRACT_VERSION,
      identity,
      outputs: { 'signal.json': signalSha },
      counts: {
        decisionDays: selection.decisionDates.length,
        rows: days.length,
        admissibleDays: admissibility.admissibleDates.length,
      },
      economic: signal.economic,
    });
    writeRunReceipt(outRoot, {
      mode: identity.mode,
      command: 'signal',
      auditManifestSha256: signal.inputs.auditManifestSha256,
      requestedDays,
    });
    const status = engineRefusals === 0 && selection.decisionDates.length > 0
      ? 'SIGNAL_COMPLETE'
      : 'BLOCKED_EXTERNAL';
    writeTerminal(outRoot, {
      status,
      exitCode: EXIT_OK,
      mode: identity.mode,
      label: identity.label,
      reason: engineRefusals === 0
        ? 'the selected decision days were computed with the original engine'
        : `${engineRefusals} rows were refused by the engine; the day is reported, never shrunk`,
    });
    say(
      canonicalDigest({
        status,
        decisionDays: selection.decisionDates.length,
        rows: days.length,
        signalSha256: signalSha,
        manifestSha256: manifestSha,
      }),
    );
    return EXIT_OK;
  } catch (error) {
    const failure = error instanceof DailyInputsError
      ? error
      : new DailyInputsError('unexpected_error', String(error));
    writeTerminal(outRoot, {
      status: 'FAILED',
      exitCode: failure.exitCode,
      mode: identity.mode,
      label: identity.label,
      reason: failure.reason,
      detail: failure.message,
    });
    throw failure;
  }
}

/** Compute one decision day with one configuration. */
function computeDay(
  snapshot: Arc1MarketSnapshot,
  index: number,
  config: Arc1CandidateConfig,
  expectedObservableCount: number,
  expectedExcludedCount: number,
): DayResult {
  const empty = emptyStatelessState();
  try {
    const signal = computeArc1Signal(snapshot, index, config, new Set<string>());
    const target = computeArc1TargetPlan(signal, config, empty as never, snapshot, index);
    return {
      decisionDate: signal.decisionDate,
      executionDate: signal.executionDate,
      configId: config.id,
      status: 'OK',
      reason: null,
      regime: signal.regime,
      breadth20: signal.breadth20,
      breadth60: signal.breadth60,
      observedUniverseCount: signal.observedUniverseCount,
      unavailableSymbolCount: signal.unavailableSymbolCount,
      expectedObservableCount,
      expectedExcludedCount,
      benchmark: signal.benchmark as unknown as Record<string, number>,
      groupRanks: signal.groupRanks as unknown as Record<string, unknown>[],
      stockRanks: signal.stockRanks as unknown as Record<string, unknown>[],
      selectedGroupIds: signal.selectedGroupIds,
      selectedSymbols: signal.selectedSymbols,
      target: target as unknown as Record<string, unknown>,
    };
  } catch (error) {
    if (error instanceof Arc1SignalUnavailable) {
      return {
        decisionDate: snapshot.calendar[index]!,
        executionDate: snapshot.calendar[index + 1] ?? null,
        configId: config.id,
        status: 'ENGINE_REFUSED',
        reason: error.reason,
        regime: null,
        breadth20: null,
        breadth60: null,
        observedUniverseCount: null,
        unavailableSymbolCount: null,
        expectedObservableCount,
        expectedExcludedCount,
        benchmark: null,
        groupRanks: null,
        stockRanks: null,
        selectedGroupIds: null,
        selectedSymbols: null,
        target: null,
      };
    }
    throw error;
  }
}

/** Cross check the audit output against the pinned canonical data of 913. */
function crossCheckAuditAgainstCanonical(
  audit: Awaited<ReturnType<typeof loadAuditOutput>>,
  facts: ReturnType<typeof loadCanonicalFacts>,
  arrays: ReturnType<typeof buildSnapshotArrays>,
  benchmarkCloses: ReadonlyMap<string, number>,
): void {
  const coverage = audit.coverage as Record<string, any>;
  const mother = coverage.motherSet ?? {};
  if (mother.count !== facts.symbols.length) {
    throw new DailyInputsError(
      'mother_set_divergence',
      `the audit covered ${mother.count} mother symbols and the pinned canonical data has ${facts.symbols.length}`,
    );
  }
  const calendar = coverage.calendar ?? {};
  if (
    calendar.count !== facts.calendar.length
    || calendar.first !== facts.calendar[0]
    || calendar.last !== facts.calendar[facts.calendar.length - 1]
  ) {
    throw new DailyInputsError(
      'calendar_divergence',
      'the audit calendar differs from the pinned canonical calendar',
    );
  }
  const divergences: string[] = [];
  let refusedByAudit = 0;
  const refuse = (detail: string): never => {
    throw new DailyInputsError(
      'canonical_divergence',
      `the audit output differs from the pinned canonical data: ${detail}`,
    );
  };
  for (const symbol of facts.symbols) {
    for (const [basis, canonicalSeries, derivedSeries] of [
      ['qfq', facts.qfqClose.get(symbol) ?? [], arrays.qfqClose.get(symbol) ?? []],
      ['raw', facts.rawClose.get(symbol) ?? [], arrays.rawClose.get(symbol) ?? []],
    ] as [string, number[], number[]][]) {
      for (let index = 0; index < canonicalSeries.length; index += 1) {
        const expected = canonicalSeries[index];
        const actual = derivedSeries[index];
        const expectedMissing = expected === null || expected === undefined || !Number.isFinite(expected);
        const actualMissing = actual === undefined || !Number.isFinite(actual);
        if (actualMissing && !expectedMissing) {
          // The audit refused the bar: the canonical value is not used.
          refusedByAudit += 1;
          continue;
        }
        // The first deviation is a refusal: a tolerance would let a rewritten number
        // through as long as fewer than ten rows differ.
        if (expectedMissing !== actualMissing) {
          refuse(`${symbol}@${facts.calendar[index]} ${basis} presence`);
        }
        if (!expectedMissing && expected !== actual) {
          refuse(`${symbol}@${facts.calendar[index]} ${basis} close ${String(actual)} != ${String(expected)}`);
        }
      }
    }
    const canonicalVolumes = facts.volume.get(symbol) ?? [];
    const derivedVolumes = arrays.volume.get(symbol) ?? [];
    for (let index = 0; index < canonicalVolumes.length; index += 1) {
      const expected = canonicalVolumes[index];
      const actual = derivedVolumes[index];
      const expectedMissing = expected === null || expected === undefined || !Number.isFinite(expected);
      const actualMissing = actual === undefined || !Number.isFinite(actual);
      if (actualMissing && !expectedMissing) {
        // The independent complete-source witness has already proved that the bar
        // was invalid, rather than deleted. Never substitute the canonical number.
        refusedByAudit += 1;
        continue;
      }
      if (expectedMissing && actualMissing) continue;
      if (expectedMissing !== actualMissing) {
        refuse(`${symbol}@${facts.calendar[index]} qfq volume presence`);
      }
      if (!expectedMissing && expected !== actual) {
        refuse(`${symbol}@${facts.calendar[index]} qfq volume ${String(actual)} != ${String(expected)}`);
      }
    }
  }
  for (const [date, index] of facts.calendarIndex) {
    const canonicalClose = facts.benchmarkClose[index];
    const derivedClose = arrays.benchmarkClose[index];
    const canonicalMissing = canonicalClose === null || canonicalClose === undefined || !Number.isFinite(canonicalClose);
    const derivedMissing = !Number.isFinite(derivedClose);
    if (derivedMissing && !canonicalMissing) {
      refusedByAudit += 1;
      continue;
    }
    if (canonicalMissing !== derivedMissing) {
      refuse(`${date} benchmark presence`);
    }
    if (!canonicalMissing && canonicalClose !== derivedClose) {
      refuse(`${date} benchmark close ${String(derivedClose)} != ${String(canonicalClose)}`);
    }
  }
  void benchmarkCloses;
  void divergences;
}

/** One required option. */
function requiredOption(args: { values: ReadonlyMap<string, string> }, name: string): string {
  const value = args.values.get(name);
  if (value === undefined || value === '') {
    throw new DailyInputsError('bad_arguments', `missing required option --${name}`);
  }
  return value;
}

const invokedDirectly = process.argv[1] !== undefined && process.argv[1].includes('daily-inputs/signal.ts');

if (invokedDirectly) {
  runSignal(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      const failure = error instanceof DailyInputsError
        ? error
        : new DailyInputsError('unexpected_error', String(error));
      process.stderr.write(`${failure.reason}: ${failure.message}\n`);
      process.exitCode = failure.exitCode === EXIT_BLOCKED ? EXIT_BLOCKED : EXIT_FAIL;
    });
}
