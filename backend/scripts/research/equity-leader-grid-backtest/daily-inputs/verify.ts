/**
 * LEADER-DAILY-INPUTS-GOAL1-20261116 — the independent verifier of the daily signal layer.
 *
 * The verifier rebuilds the snapshot from the fixed sources and from the derived audit
 * output, recomputes every signal and every target with the original engine and compares
 * the result with the persisted signal output row by row. It never trusts a readiness
 * that the signal layer reported about itself, it never trusts a derived number that it
 * did not bind back to the pinned shards, and it recomputes the ranking formulas with
 * its own code instead of with the helpers of the engine.
 *
 * The verifier is read only over its inputs and it is repeatable: the same inputs
 * produce the same report bytes.
 *
 * Usage:
 *   node --experimental-transform-types scripts/research/equity-leader-grid-backtest/daily-inputs/verify.ts \
 *     --audit /work/audit --signal /work/signal --input /work/input --out /work/verify --mode pinned
 */

import { readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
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
  EXIT_BLOCKED,
  EXIT_FAIL,
  EXIT_OK,
  STAGE_ID,
  TARGET_WINDOW,
  buildDecisionSnapshot,
  buildSnapshotArrays,
  canonicalDigest,
  canonicalJson,
  computeAdmissibility,
  createOutputRoot,
  emptyStatelessState,
  fileDigest,
  loadAuditBenchmarkRows,
  loadAuditOutput,
  loadCanonicalFacts,
  parseArgs,
  readJsonFile,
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

/** The number of decision days that 1127 section 4 fixes. */
const CONTRACT_DECISION_DAYS = 20;

/** The files that the signal root has to carry and nothing else. */
const SEALED_SIGNAL_FILES = ['owner.json', 'run-receipt.json', 'signal-manifest.json', 'signal.json', 'terminal.json'];

/** One check of the verification. */
interface Check {
  readonly id: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** Run the verifier. */
export async function runVerify(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const mode = args.values.get('mode');
  if (mode !== 'pinned' && mode !== 'synthetic') {
    throw new DailyInputsError('bad_arguments', '--mode must be pinned or synthetic');
  }
  const auditRoot = resolve(requiredOption(args, 'audit'));
  const signalRoot = resolve(requiredOption(args, 'signal'));
  const inputRoot = resolve(requiredOption(args, 'input'));
  const outRoot = resolve(requiredOption(args, 'out'));

  const input = stagedInput(inputRoot);
  const identity: RunIdentity = verifyManifestIdentity(input, mode);
  const manifest = readManifest(input);
  for (const file of manifest.files) {
    verifyStagedFile(input, file);
  }

  createOutputRoot(outRoot, identity, 'verify');
  const checks: Check[] = [];
  try {
    const audit = await loadAuditOutput(auditRoot);
    const signal = readJsonFile<any>(resolve(signalRoot, 'signal.json'));
    const signalManifest = readJsonFile<any>(resolve(signalRoot, 'signal-manifest.json'));

    // -- IR01: the derived numbers are bound back to the pinned shards ---------
    const benchmarkRows = await loadAuditBenchmarkRows(auditRoot);
    const witness = verifyAuditOutputAgainstPinnedShards(input, manifest, audit.bars, benchmarkRows);
    check(checks, 'G1-01c', 'every derived number is bound to the pinned shard row it claims to come from',
      witness.barsChecked === audit.bars.length,
      `${witness.barsChecked} bars and ${witness.benchmarkRowsChecked} benchmark rows were compared with `
      + `${witness.shards.length} pinned shards (${witness.rowsScanned} rows read)`);

    // -- the facts of the run --------------------------------------------------
    const facts = loadCanonicalFacts(input, manifest);
    const configs = resolveEngineConfigs(facts.configs);
    const benchmarkCloses = new Map<string, number>();
    for (const row of benchmarkRows) benchmarkCloses.set(row.date, row.close);
    const arrays = buildSnapshotArrays(audit, facts, facts.calendar.length, benchmarkCloses);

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
    verifyCoverageClaims(audit, facts, manifest, benchmarkRows, admissibility);

    const selection = selectDecisionDays(admissibility, CONTRACT_DECISION_DAYS);

    // -- IR03: the identity, the manifest and the persisted metadata -----------
    check(checks, 'G1-01a', 'the signal identity is the identity of the run',
      signal.identity?.mode === identity.mode
      && signal.identity?.manifestSha256 === identity.manifestSha256
      && signalManifest.identity?.mode === identity.mode
      && signalManifest.identity?.manifestSha256 === identity.manifestSha256,
    `signal ${String(signal.identity?.mode)}/${String(signal.identity?.manifestSha256)} run `
    + `${identity.mode}/${identity.manifestSha256}`);

    check(checks, 'G1-01b', 'the sealed manifest carries the schema, the stage, the attempt and the contract',
      signalManifest.schemaVersion === 'leader.daily-goal1.signal-manifest.v1'
      && signalManifest.stageId === STAGE_ID
      && signalManifest.attempt === ATTEMPT
      && signalManifest.contractVersion === CONTRACT_VERSION
      && signal.schemaVersion === 'leader.daily-goal1.signal.v1'
      && signal.stageId === STAGE_ID
      && signal.attempt === ATTEMPT
      && signal.contractVersion === CONTRACT_VERSION,
    `the manifest declares ${String(signalManifest.schemaVersion)}/${String(signalManifest.stageId)}`
    + `/${String(signalManifest.attempt)} and the signal declares ${String(signal.schemaVersion)}`);

    const signalDigest = fileDigest(resolve(signalRoot, 'signal.json'));
    check(checks, 'G1-01d', 'the sealed manifest carries the digest of the signal it sealed',
      signalManifest.outputs?.['signal.json'] === signalDigest,
    `the manifest carries ${String(signalManifest.outputs?.['signal.json'])} and the file has ${signalDigest}`);

    const auditDigests = {
      dailyBarsSha256: audit.digests['daily-bars.jsonl'],
      missingKeysSha256: audit.digests['missing-keys.jsonl'],
      benchmarkSha256: audit.digests['benchmark.jsonl'],
      coverageSha256: audit.digests['coverage.json'],
      auditManifestSha256: fileDigest(resolve(auditRoot, 'audit-manifest.json')),
    };
    const boundInputs = signal.inputs ?? {};
    const boundInputProblems: string[] = [];
    for (const [name, expected] of Object.entries(auditDigests)) {
      const actual = boundInputs[name];
      if (actual !== expected) boundInputProblems.push(`${name} ${String(actual)} != ${expected}`);
    }
    if (boundInputs.manifestSha256 !== identity.manifestSha256) {
      boundInputProblems.push(`manifestSha256 ${String(boundInputs.manifestSha256)}`);
    }
    const canonicalDigests = boundInputs.canonicalDigests ?? {};
    for (const [name, expected] of Object.entries(facts.digests)) {
      if (canonicalDigests[name] !== expected) boundInputProblems.push(`canonical ${name}`);
    }
    check(checks, 'G1-01e', 'every bound input of the signal is the input that is on disk',
      boundInputProblems.length === 0,
      boundInputProblems.length === 0
        ? 'the daily bars, the missing keys, the benchmark, the coverage, the audit manifest, the input '
          + 'manifest and the canonical sources are bound by their digests'
        : boundInputProblems.join(', '));

    const sealedFiles = readdirSync(signalRoot).sort();
    const unexpectedFiles = sealedFiles.filter((name) => !SEALED_SIGNAL_FILES.includes(name));
    const missingFiles = SEALED_SIGNAL_FILES.filter((name) => !sealedFiles.includes(name));
    check(checks, 'G1-01f', 'the sealed signal root carries exactly the sealed files',
      unexpectedFiles.length === 0 && missingFiles.length === 0,
      unexpectedFiles.length === 0 && missingFiles.length === 0
        ? `the root carries ${sealedFiles.join(', ')}`
        : `unexpected ${unexpectedFiles.join(', ')} and missing ${missingFiles.join(', ')}`);

    const receipt = existsJson(resolve(signalRoot, 'run-receipt.json'))
      ? readJsonFile<any>(resolve(signalRoot, 'run-receipt.json'))
      : null;
    const owner = existsJson(resolve(signalRoot, 'owner.json'))
      ? readJsonFile<any>(resolve(signalRoot, 'owner.json'))
      : null;
    const terminal = existsJson(resolve(signalRoot, 'terminal.json'))
      ? readJsonFile<any>(resolve(signalRoot, 'terminal.json'))
      : null;
    const receiptProblems: string[] = [];
    if (receipt === null) receiptProblems.push('the run receipt is missing');
    else {
      if (receipt.schemaVersion !== 'leader.daily-goal1.run-receipt.v1') receiptProblems.push('the run receipt schema');
      if (receipt.stageId !== STAGE_ID) receiptProblems.push('the run receipt stage');
      if (!Number.isInteger(receipt.pid) || (receipt.pid as number) <= 0) receiptProblems.push('the run receipt pid');
      if (receipt.mode !== identity.mode) receiptProblems.push('the run receipt mode');
    }
    if (owner === null) receiptProblems.push('the owner record is missing');
    else {
      if (owner.stageId !== STAGE_ID) receiptProblems.push('the owner stage');
      if (!Number.isInteger(owner.pid) || (owner.pid as number) <= 0) receiptProblems.push('the owner pid');
      if (owner.mode !== identity.mode) receiptProblems.push('the owner mode');
    }
    if (terminal === null) receiptProblems.push('the terminal record is missing');
    else {
      if (terminal.schemaVersion !== 'leader.daily-goal1.terminal.v1') receiptProblems.push('the terminal schema');
      if (terminal.stageId !== STAGE_ID) receiptProblems.push('the terminal stage');
      if (terminal.mode !== identity.mode) receiptProblems.push('the terminal mode');
      if (terminal.exitCode !== EXIT_OK) receiptProblems.push('the terminal exit code');
    }
    check(checks, 'G1-01g', 'the run receipt, the owner record and the terminal state are the ones of this run',
      receiptProblems.length === 0,
      receiptProblems.length === 0
        ? 'the receipt, the owner record and the terminal state carry the stage, the mode and a real process id'
        : receiptProblems.join(', '));

    // -- IR02: the complete and unique decision date x configuration matrix -----
    const expectedConfigIds = configs.map((config) => config.id).sort();
    const expectedDates = selection.decisionDates;
    const expectedKeys: string[] = [];
    for (const date of expectedDates) {
      for (const configId of expectedConfigIds) expectedKeys.push(`${date}|${configId}`);
    }
    const persistedDays = (signal.days ?? []) as Record<string, any>[];
    const persistedKeys = persistedDays.map((day) => `${String(day.decisionDate)}|${String(day.configId)}`);
    const keyProblems: string[] = [];
    if (expectedKeys.length === 0) keyProblems.push('the recomputed selection carries no decision day');
    if (persistedKeys.length !== expectedKeys.length) {
      keyProblems.push(`the signal carries ${persistedKeys.length} rows and the contract needs ${expectedKeys.length}`);
    }
    const sortedPersisted = [...persistedKeys].sort();
    const sortedExpected = [...expectedKeys].sort();
    if (canonicalJson(sortedPersisted) !== canonicalJson(sortedExpected)) {
      const missing = sortedExpected.filter((key) => !sortedPersisted.includes(key));
      const extra = sortedPersisted.filter((key) => !sortedExpected.includes(key));
      keyProblems.push(`missing ${missing.slice(0, 4).join(',')} and extra ${extra.slice(0, 4).join(',')}`);
    }
    if (new Set(persistedKeys).size !== persistedKeys.length) {
      keyProblems.push('the signal carries a duplicated key');
    }
    const unknownConfigs = persistedDays
      .map((day) => String(day.configId))
      .filter((configId) => !expectedConfigIds.includes(configId));
    if (unknownConfigs.length > 0) keyProblems.push(`the signal carries an unknown configuration ${unknownConfigs[0]}`);
    const outOfRange = persistedDays
      .map((day) => String(day.decisionDate))
      .filter((date) => !expectedDates.includes(date));
    if (outOfRange.length > 0) keyProblems.push(`the signal carries a date outside the selection ${outOfRange[0]}`);
    check(checks, 'G1-02a', 'the signal carries exactly the decision dates of the selection and the two original arms',
      keyProblems.length === 0,
      keyProblems.length === 0
        ? `${expectedKeys.length} keys: ${expectedDates.length} decision dates x ${expectedConfigIds.length} arms`
        : keyProblems.join(', '));

    // -- IR03: the persisted metadata is the recomputed metadata ---------------
    const selectionProblems: string[] = [];
    const persistedSelection = signal.selection ?? {};
    const expectedSelection = { ...selection, decisionDayCount: selection.decisionDates.length };
    for (const field of ['runStart', 'runEnd', 'runLength', 'requestedDays', 'decisionDayCount', 'complete']) {
      if (canonicalJson(persistedSelection[field] ?? null) !== canonicalJson((expectedSelection as any)[field] ?? null)) {
        selectionProblems.push(`${field} ${canonicalJson(persistedSelection[field] ?? null)}`);
      }
    }
    if (canonicalJson(persistedSelection.decisionDates ?? []) !== canonicalJson(expectedDates)) {
      selectionProblems.push('the decision dates of the selection');
    }
    if (persistedSelection.requestedDays !== CONTRACT_DECISION_DAYS) {
      selectionProblems.push(`the segment carries ${String(persistedSelection.requestedDays)} decision days`);
    }
    check(checks, 'G1-03a', 'the persisted selection is the selection of the recomputed coverage',
      selectionProblems.length === 0,
      selectionProblems.length === 0
        ? `the run starts at ${selection.runStart}, carries ${selection.runLength} admissible days and the `
          + `selection takes the earliest ${expectedDates.length}`
        : selectionProblems.join(', '));

    const denominatorProblems: string[] = [];
    const persistedDaysByDate = new Map<string, Record<string, any>>();
    for (const day of (signal.admissibility?.days ?? []) as Record<string, any>[]) {
      persistedDaysByDate.set(String(day.date), day);
    }
    for (const day of admissibility.days) {
      const persisted = persistedDaysByDate.get(day.date);
      if (persisted === undefined) {
        denominatorProblems.push(`the day ${day.date} is missing`);
        continue;
      }
      if (persisted.observableCount !== day.observable.length) {
        denominatorProblems.push(`${day.date} observable ${String(persisted.observableCount)}`);
      }
      if (persisted.excludedPreIpoCount !== day.excludedPreIpo.length) {
        denominatorProblems.push(`${day.date} pre IPO ${String(persisted.excludedPreIpoCount)}`);
      }
      if (persisted.excludedIpoWarmupCount !== day.excludedIpoWarmup.length) {
        denominatorProblems.push(`${day.date} IPO warmup ${String(persisted.excludedIpoWarmupCount)}`);
      }
      if ((persisted.listingUnknownCount ?? 0) !== day.listingUnknown.length) {
        denominatorProblems.push(`${day.date} listing unknown ${String(persisted.listingUnknownCount)}`);
      }
      if (persisted.missingMemberCount !== day.missingMembers.length) {
        denominatorProblems.push(`${day.date} missing ${String(persisted.missingMemberCount)}`);
      }
      if (persisted.admissible !== day.admissible) {
        denominatorProblems.push(`${day.date} admissibility`);
      }
      const partition = day.observable.length + day.excludedPreIpo.length + day.excludedIpoWarmup.length
        + day.missingMembers.length;
      if (partition !== facts.symbols.length) {
        denominatorProblems.push(`${day.date} partition ${partition} of ${facts.symbols.length}`);
      }
      if (denominatorProblems.length >= 10) break;
    }
    check(checks, 'G1-03b', 'every day keeps the exhaustive denominators of the mother set',
      denominatorProblems.length === 0,
      denominatorProblems.length === 0
        ? `${admissibility.days.length} days partition the ${facts.symbols.length} mother symbols into observable, `
          + 'excluded and blocked members'
        : denominatorProblems.slice(0, 4).join(', '));

    const statements = signal.statements ?? {};
    const expectedState = emptyStatelessState();
    const stateProblems: string[] = [];
    if (canonicalJson(statements.initialState ?? null) !== canonicalJson(expectedState)) {
      stateProblems.push('the initial state is not the stateless empty state');
    }
    if (!Array.isArray(statements.heldSymbols) || statements.heldSymbols.length !== 0) {
      stateProblems.push('the run carries holdings');
    }
    if (statements.statelessEmptyHoldings !== true) stateProblems.push('the run is not stateless');
    check(checks, 'G1-03c', 'the run is the stateless empty state of 1127',
      stateProblems.length === 0,
      stateProblems.length === 0
        ? 'the initial state is the empty state of 100000 CNY with no holdings'
        : stateProblems.join(', '));

    const configProblems: string[] = [];
    const declaredConfigs = (signal.configs ?? []) as { id: string; sha256: string }[];
    if (declaredConfigs.length !== configs.length) {
      configProblems.push(`the signal carries ${declaredConfigs.length} configurations and 1128 binds ${configs.length}`);
    }
    for (const config of configs) {
      const found = declaredConfigs.find((entry) => entry.id === config.id);
      if (found === undefined) {
        configProblems.push(`the configuration ${config.id} is missing`);
        continue;
      }
      if (found.sha256 !== canonicalDigest(config)) {
        configProblems.push(`the configuration ${config.id} has hash ${found.sha256}`);
      }
    }
    check(checks, 'G1-05c', 'the two original configurations are the ones of 1128',
      configProblems.length === 0,
      configProblems.length === 0 ? 'the configuration hashes match the engine constants' : configProblems.join(', '));

    const economic = checkEconomic(signal);
    check(checks, 'G1-10a', 'no economic producer, order, fill, fund or NAV write is present',
      economic.length === 0,
      economic.length === 0 ? 'the economic counters are zero and no execution record exists' : economic.join(' | '));

    // -- G1-05a and G1-05b: the recomputation of every key --------------------
    const engineConfigById = new Map<string, Arc1CandidateConfig>(configs.map((config) => [config.id, config]));
    let comparedRows = 0;
    let comparedStocks = 0;
    let maxFormulaDeviation = 0;
    const mismatches: string[] = [];
    const persistedByKey = new Map<string, Record<string, any>>();
    for (const day of persistedDays) {
      persistedByKey.set(`${String(day.decisionDate)}|${String(day.configId)}`, day);
    }
    for (const key of expectedKeys) {
      const [date, configId] = key.split('|') as [string, string];
      const config = engineConfigById.get(configId);
      const persisted = persistedByKey.get(key);
      if (config === undefined || persisted === undefined) {
        mismatches.push(`the key ${key} was not computed`);
        continue;
      }
      const index = facts.calendarIndex.get(date);
      if (index === undefined) {
        mismatches.push(`the decision date ${date} is not a session`);
        continue;
      }
      const snapshot = buildDecisionSnapshot(facts, arrays, index);
      let recomputed: Record<string, unknown> | null = null;
      let recomputedTarget: Record<string, unknown> | null = null;
      let refusal: string | null = null;
      try {
        const signalRow = computeArc1Signal(snapshot, index, config, new Set<string>());
        recomputed = signalRow as unknown as Record<string, unknown>;
        recomputedTarget = computeArc1TargetPlan(
          signalRow,
          config,
          emptyStatelessState() as never,
          snapshot,
          index,
        ) as unknown as Record<string, unknown>;
      } catch (error) {
        refusal = (error as { reason?: string }).reason ?? 'unexpected_error';
      }
      comparedRows += 1;
      if (refusal !== null) {
        if (persisted.status !== 'ENGINE_REFUSED' || persisted.reason !== refusal) {
          mismatches.push(`${key} the engine refused with ${refusal} and the signal carries ${String(persisted.status)}`);
        }
        continue;
      }
      if (persisted.status !== 'OK') {
        mismatches.push(`${key} the engine computed the day and the signal carries ${String(persisted.status)}`);
        continue;
      }
      const differences = compareDays(persisted, recomputed!, recomputedTarget!);
      if (differences.length > 0) {
        mismatches.push(`${key}: ${differences.join(', ')}`);
      }
      const deviation = compareFormulas(snapshot, index, config, (recomputed!['stockRanks'] ?? []) as Record<string, unknown>[]);
      comparedStocks += deviation.count;
      maxFormulaDeviation = Math.max(maxFormulaDeviation, deviation.maxDeviation);
      if (deviation.mismatch !== null) {
        mismatches.push(`${key}: ${deviation.mismatch}`);
      }
    }
    check(checks, 'G1-05a', 'every persisted signal and target is reproduced by the original engine',
      mismatches.length === 0,
      mismatches.length === 0 ? `${comparedRows} keys recomputed` : mismatches.slice(0, 4).join(' | '));

    check(checks, 'G1-05b', 'the ranking formulas are recomputed with an independent implementation',
      maxFormulaDeviation <= 1e-9 && comparedStocks > 0,
      `${comparedStocks} stock rows recomputed, maximum deviation ${maxFormulaDeviation}`);

    const parentCheck = checkParentSet(signal, facts);
    check(checks, 'G1-06b', 'the whole mother set of 100 is covered',
      parentCheck.length === 0,
      parentCheck.length === 0 ? 'the persisted ranks cover the observable mother set' : parentCheck.join(' | '));

    const manifestCounts = signalManifest.counts ?? {};
    const countProblems: string[] = [];
    if (manifestCounts.decisionDays !== expectedDates.length) {
      countProblems.push(`the manifest counts ${String(manifestCounts.decisionDays)} decision days`);
    }
    if (manifestCounts.rows !== expectedKeys.length) {
      countProblems.push(`the manifest counts ${String(manifestCounts.rows)} rows`);
    }
    if (manifestCounts.admissibleDays !== admissibility.admissibleDates.length) {
      countProblems.push(`the manifest counts ${String(manifestCounts.admissibleDays)} admissible days`);
    }
    check(checks, 'G1-03d', 'the sealed manifest counts the days and the rows of the recomputed run',
      countProblems.length === 0,
      countProblems.length === 0
        ? `the manifest counts ${expectedDates.length} decision days and ${expectedKeys.length} rows`
        : countProblems.join(', '));

    const failed = checks.filter((entry) => !entry.ok);
    const report = {
      schemaVersion: 'leader.daily-goal1.verify-report.v1',
      stageId: STAGE_ID,
      attempt: ATTEMPT,
      contractVersion: CONTRACT_VERSION,
      identity,
      inputs: {
        auditManifestSha256: auditDigests.auditManifestSha256,
        dailyBarsSha256: auditDigests.dailyBarsSha256,
        signalSha256: signalDigest,
        signalManifestSha256: fileDigest(resolve(signalRoot, 'signal-manifest.json')),
        manifestSha256: identity.manifestSha256,
        canonicalDigests: facts.digests,
      },
      witness: {
        shards: witness.shards,
        barsChecked: witness.barsChecked,
        benchmarkRowsChecked: witness.benchmarkRowsChecked,
        rowsScanned: witness.rowsScanned,
      },
      checks,
      summary: {
        total: checks.length,
        passed: checks.length - failed.length,
        failed: failed.length,
        verdict: failed.length === 0 ? 'ACCEPTED' : 'FAILED',
      },
      recomputed: {
        decisionDays: expectedDates.length,
        keys: expectedKeys.length,
        rows: comparedRows,
        stockRows: comparedStocks,
        maxFormulaDeviation,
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
    const reportSha = writeCanonicalJson(resolve(outRoot, 'verify-report.json'), report);
    writeRunReceipt(outRoot, { command: 'verify', auditManifestSha256: auditDigests.auditManifestSha256 });
    const exitCode = failed.length === 0 ? EXIT_OK : EXIT_FAIL;
    writeTerminal(outRoot, {
      status: failed.length === 0 ? 'VERIFIED' : 'FAILED',
      exitCode,
      mode: identity.mode,
      label: identity.label,
      reason: failed.length === 0
        ? 'every persisted signal and target was reproduced from the fixed sources'
        : `${failed.length} checks failed`,
    });
    say(canonicalDigest({ verdict: report.summary.verdict, reportSha256: reportSha, checks: checks.length }));
    return exitCode;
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

/** Record one check. */
function check(checks: Check[], id: string, name: string, ok: boolean, detail: string): void {
  checks.push({ id, name, ok, detail });
}

/** Does a JSON file exist? */
function existsJson(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Compare one persisted day with the recomputed day. */
function compareDays(
  persisted: Record<string, unknown>,
  recomputedSignal: Record<string, unknown>,
  recomputedTarget: Record<string, unknown>,
): string[] {
  const differences: string[] = [];
  for (const field of ['decisionDate', 'executionDate', 'regime', 'breadth20', 'breadth60', 'observedUniverseCount', 'unavailableSymbolCount']) {
    if (canonicalJson(persisted[field] ?? null) !== canonicalJson(recomputedSignal[field] ?? null)) {
      differences.push(`${field} ${canonicalJson(persisted[field] ?? null)} != ${canonicalJson(recomputedSignal[field] ?? null)}`);
    }
  }
  for (const field of ['benchmark', 'groupRanks', 'stockRanks', 'selectedGroupIds', 'selectedSymbols']) {
    if (canonicalJson(persisted[field] ?? null) !== canonicalJson(recomputedSignal[field] ?? null)) {
      differences.push(`${field} differs`);
    }
  }
  if (canonicalJson(persisted.target ?? null) !== canonicalJson(recomputedTarget)) {
    differences.push('target differs');
  }
  return differences;
}

/**
 * Recompute the ranking formulas with an independent implementation.
 *
 * The base score, the overheat penalty and the volume ratio are computed here from the
 * raw series, without the helpers of the engine, and compared with the persisted rows.
 */
function compareFormulas(
  snapshot: Arc1MarketSnapshot,
  index: number,
  config: Arc1CandidateConfig,
  stockRanks: Record<string, unknown>[],
): { count: number; maxDeviation: number; mismatch: string | null } {
  let count = 0;
  let maxDeviation = 0;
  let mismatch: string | null = null;
  const benchmark = snapshot.benchmarkClose;
  const benchmarkR20 = benchmark[index]! / benchmark[index - 20]! - 1;
  const benchmarkR60 = benchmark[index]! / benchmark[index - 60]! - 1;
  const benchmarkR120 = benchmark[index]! / benchmark[index - 120]! - 1;
  for (const row of stockRanks) {
    const symbol = String(row.symbol);
    const closes = snapshot.qfqClose.get(symbol)!;
    const volumes = snapshot.volume.get(symbol)!;
    const r20 = closes[index]! / closes[index - 20]! - 1;
    const r60 = closes[index]! / closes[index - 60]! - 1;
    const r120 = closes[index]! / closes[index - 120]! - 1;
    const ma20Window = closes.slice(index - 19, index + 1);
    const ma20 = ma20Window.reduce((total, value) => total + value, 0) / ma20Window.length;
    const vol20Window = volumes.slice(index - 19, index + 1);
    const vol60Window = volumes.slice(index - 59, index + 1);
    const vol20 = vol20Window.reduce((total, value) => total + value, 0) / vol20Window.length;
    const vol60 = vol60Window.reduce((total, value) => total + value, 0) / vol60Window.length;
    const volumeRatio = vol60 === 0 ? 1 : vol20 / vol60;
    const close40 = closes.slice(index - 39, index + 1);
    const returns: number[] = [];
    for (let position = 1; position < close40.length; position += 1) {
      returns.push(close40[position]! / close40[position - 1]! - 1);
    }
    const mean = returns.reduce((total, value) => total + value, 0) / returns.length;
    const variance = returns.reduce((total, value) => total + (value - mean) ** 2, 0) / (returns.length - 1);
    const volatility = Math.sqrt(variance);
    const volumeAdjustment = Math.min(0.01, Math.max(-0.006, (volumeRatio - 1) * 0.006));
    const baseScore = (r20 - benchmarkR20) * 0.20 + (r60 - benchmarkR60) * 0.50 + (r120 - benchmarkR120) * 0.30
      + volumeAdjustment - volatility * 0.10;
    const penalty = config.stockOverheatPenalty ?? 0;
    const overheatAdjustment = -penalty * Math.max(0, closes[index]! / ma20 - 1);
    const score = baseScore + overheatAdjustment;
    count += 1;
    const deviation = Math.max(
      Math.abs(baseScore - Number(row.baseScore)),
      Math.abs(overheatAdjustment - Number(row.overheatAdjustment)),
      Math.abs(score - Number(row.score)),
    );
    if (deviation > maxDeviation) maxDeviation = deviation;
    if (deviation > 1e-9 && mismatch === null) {
      mismatch = `${symbol} baseScore ${String(row.baseScore)} != ${baseScore}`;
    }
  }
  return { count, maxDeviation, mismatch };
}

/** No economic producer, order, fill, fund or NAV write may be present. */
function checkEconomic(signal: Record<string, any>): string[] {
  const problems: string[] = [];
  const economic = signal.economic ?? {};
  for (const field of ['producerInvocations', 'orders', 'fundsMoved', 'navWrites', 'simulatedFills', 'networkRequests']) {
    if (economic[field] !== 0) problems.push(`${field} is ${String(economic[field])}`);
  }
  if (economic.productionAccess !== false) problems.push('productionAccess is not false');
  const statements = signal.statements ?? {};
  if (statements.statelessEmptyHoldings !== true) problems.push('the run is not stateless');
  if (!Array.isArray(statements.heldSymbols) || statements.heldSymbols.length !== 0) {
    problems.push('the run carries holdings');
  }
  const text = canonicalJson(signal);
  for (const forbidden of ['orderId', 'filledQuantity', 'navWrite', 'brokerOrder', 'settlement']) {
    if (text.includes(`"${forbidden}"`)) problems.push(`the signal output carries a ${forbidden}`);
  }
  return problems;
}

/** The persisted ranks must cover the observable mother set. */
function checkParentSet(signal: Record<string, any>, facts: ReturnType<typeof loadCanonicalFacts>): string[] {
  const problems: string[] = [];
  for (const row of (signal.days ?? []) as Record<string, any>[]) {
    if (row.status !== 'OK') continue;
    const ranks = (row.stockRanks ?? []) as Record<string, unknown>[];
    const symbols = new Set(ranks.map((entry) => String(entry.symbol)));
    if (symbols.size !== ranks.length) problems.push(`${row.decisionDate} has a duplicated rank row`);
    for (const symbol of symbols) {
      if (!facts.symbols.includes(symbol)) {
        problems.push(`${row.decisionDate} ranks a symbol outside the mother set: ${symbol}`);
      }
    }
    if (symbols.size !== row.observedUniverseCount) {
      problems.push(`${row.decisionDate} has ${symbols.size} ranked rows for ${String(row.observedUniverseCount)} observed symbols`);
    }
  }
  return problems;
}

/** One required option. */
function requiredOption(args: { values: ReadonlyMap<string, string> }, name: string): string {
  const value = args.values.get(name);
  if (value === undefined || value === '') {
    throw new DailyInputsError('bad_arguments', `missing required option --${name}`);
  }
  return value;
}

const invokedDirectly = process.argv[1] !== undefined && process.argv[1].includes('daily-inputs/verify.ts');

if (invokedDirectly) {
  runVerify(process.argv.slice(2))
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
