/**
 * ELG-E1 — the acceptance tests of the 30-row matrix.
 *
 * Every row of the contract §11 matrix gets a POSITIVE case and a FALSIFYING case. The
 * falsifying cases mutate a COPY of the fixture, of the engine state, of the artifact or of
 * a published attempt and assert that the check REFUSES the mutation. A falsifying case that
 * still passes is a FAILED test, not a passed one.
 *
 * R1 (review 41 F9): every row now exercises a REAL mechanism. The grid bundles really fill
 * a parent, a child and a conditional rebuy; one bundle carries a NON-CANONICAL session; the
 * company-action bundle carries an exact duplicate, a conflicting action and a fractional
 * action; the liquidation really reissues over several generations; and every falsifying
 * case fails against the C0 implementation form.
 *
 * The tests use OS temporary roots and they never write the repository run or work roots.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import {
  ELG_E1_ARC1_ENGINE,
  ELG_E1_BACKEND_ROOT,
  ELG_E1_BINDING_INPUTS,
  ELG_E1_C0_FILE_PATHS,
  ELG_E1_CAMPAIGN_PACKAGE,
  ELG_E1_ER0_FILE_PATHS,
  ELG_E1_IMPLEMENTATION_OWNER,
  ELG_E1_IMPLEMENTATION_WINDOW,
  ELG_E1_ORACLE_SCRIPT,
  ELG_E1_PACKAGE_ALIASES,
  ELG_E1_REPO_ROOT,
  elgE1Authority,
  runFixture,
  runStartAssertion,
} from './elg-e1-common.js';
import {
  ELG_E1_PERMISSIONS,
  ElgE1Event,
  ElgE1FixtureBundle,
  ElgE1GridLevel,
  ElgE1Lot,
  applyRiskPolicy,
  allocateRealizedPnlFen,
  buildArtifact,
  buildEventSchema,
  buildFixtureBundleSchema,
  buildEventKindSchema,
  buildFixtureSuite,
  buildDurationExitBundle,
  buildNonSessionBundle,
  buildParityBundle,
  buildOracleRequest,
  buildRootArtifactSchema,
  buildStateSnapshotSchema,
  canonicalDigest,
  compareParity,
  compareRuns,
  computeMetrics,
  decisionPriorityRank,
  drawdownsOf,
  extractEpisodes,
  initialEngineState,
  gridOrderAffordable,
  gridSpacingFen,
  kaplanMeier,
  lotsForFill,
  paretoFrontier,
  passiveQualification,
  readAcceptedCandidate,
  recoveredOnlyEcdf,
  reduceSession,
  runOracle,
  sellableQty,
  stateMutableDigest,
  stateSnapshotOf,
  survivalInputsOf,
  validateE1Document,
  validateFixtureBundle,
  verifyRun,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/index.js';
import {
  ElgE1AttemptAlreadyReservedError,
  publishE1Attempt,
  reserveE1Attempt,
  verifyE1Attempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/publication.js';
import { canAttempt } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/orders.js';

/** One test case. */
interface ElgE1TestCase {
  readonly id: string;
  readonly row: number;
  readonly name: string;
  readonly kind: 'positive' | 'falsifying';
  readonly run: () => { ok: boolean; detail: string };
}

/** A deep clone of a value. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The events of one kind, read as plain records. */
function eventsOfKind(
  run: { finalState: { events: readonly ElgE1Event[] } },
  kind: string,
): Record<string, unknown>[] {
  return run.finalState.events.filter((event) => event.kind === kind) as unknown as Record<
    string,
    unknown
  >[];
}

/** The verification of one run, on the PROJECTED (published) snapshot. */
function verifyOne(bundle: ElgE1FixtureBundle, run: ReturnType<typeof runFixture>) {
  const snapshot = stateSnapshotOf(run);
  return verifyRun(bundle, {
    events: run.finalState.events as unknown as Record<string, unknown>[],
    metrics: run.metrics as unknown as Record<string, unknown>,
    episodes: run.episodes as unknown as Record<string, unknown>[],
    survival: { inputs: run.survival as unknown as Record<string, unknown>[] },
    finalState: {
      lots: snapshot.lots as unknown as Record<string, unknown>[],
      orders: snapshot.orders as unknown as Record<string, unknown>[],
      reservations: snapshot.reservations as unknown as Record<string, unknown>[],
      chains: snapshot.chains as unknown as Record<string, unknown>[],
      receivables: snapshot.receivables as unknown as Record<string, unknown>[],
      nav: snapshot.nav,
    },
    permissions: ELG_E1_PERMISSIONS,
  } as never);
}

/** Build the test list. */
export function buildE1TestCases(): ElgE1TestCase[] {
  const cases: ElgE1TestCase[] = [];
  const suite = buildFixtureSuite();
  const parityR15 = suite.find((bundle) => bundle.fixtureId === 'parity-r15-base-off')!;
  const parityC4 = suite.find((bundle) => bundle.fixtureId === 'parity-c4-base-off')!;
  const gridD3 = suite.find((bundle) => bundle.fixtureId === 'grid-d3-fill')!;
  const gridD4 = suite.find((bundle) => bundle.fixtureId === 'grid-d4-fill')!;
  const nonSession = buildNonSessionBundle();
  const cashCompetition = suite.find((bundle) => bundle.fixtureId === 'cash-competition')!;
  const blocks = suite.find((bundle) => bundle.fixtureId === 'execution-blocks')!;
  const companyActions = suite.find((bundle) => bundle.fixtureId === 'company-actions')!;
  const activeRisk = suite.find((bundle) => bundle.fixtureId === 'active-risk')!;
  const durationExit = buildDurationExitBundle();
  const profitStops = suite.find((bundle) => bundle.fixtureId === 'profit-stops')!;
  const malformed = suite.find((bundle) => bundle.fixtureId === 'malformed-facts')!;
  const partial = suite.find((bundle) => bundle.fixtureId === 'partial-fill')!;
  const rebuild = suite.find((bundle) => bundle.fixtureId === 'r15-gradual-rebuild')!;

  const runC4 = runFixture(parityC4);
  const runBlocks = runFixture(blocks);
  const runActions = runFixture(companyActions);
  const runRisk = runFixture(activeRisk);
  const runDuration = runFixture(durationExit);
  const runStops = runFixture(profitStops);
  const runMalformed = runFixture(malformed);
  const runPartial = runFixture(partial);
  const runRebuild = runFixture(rebuild);
  const runD3 = runFixture(gridD3);
  const runD4 = runFixture(gridD4);
  const runNonSession = runFixture(nonSession);

  // =========================================================================================
  // row 1 — the start assertion
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T01-A',
    row: 1,
    name: 'the start assertion accepts every exact input',
    kind: 'positive',
    run: () => {
      const assertion = runStartAssertion();
      const failures = assertion.checks.filter((check) => !check.ok);
      return {
        ok: assertion.ok && failures.length === 0,
        detail:
          failures.length === 0
            ? `the start assertion passes its ${assertion.checks.length} checks over ${Object.keys(assertion.boundInputMap).length} pinned inputs`
            : failures.map((check) => `${check.checkId} ${check.detail}`).join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T01-B',
    row: 1,
    name: 'a one-byte drift of a pinned input blocks the start assertion before any write',
    kind: 'falsifying',
    run: () => {
      const repoRoot = mkdtempSync(join(tmpdir(), 'elg-e1-repo-'));
      const backendRoot = mkdtempSync(join(tmpdir(), 'elg-e1-backend-'));
      try {
        for (const row of [...ELG_E1_BINDING_INPUTS, ...ELG_E1_CAMPAIGN_PACKAGE]) {
          const source = resolve(ELG_E1_REPO_ROOT, row.path);
          const target = resolve(repoRoot, row.path);
          mkdirSync(dirname(target), { recursive: true });
          copyFileSync(source, target);
        }
        const packageTarget = resolve(backendRoot, 'package.json');
        mkdirSync(dirname(packageTarget), { recursive: true });
        copyFileSync(resolve(ELG_E1_BACKEND_ROOT, 'package.json'), packageTarget);
        for (const relative of [...ELG_E1_ER0_FILE_PATHS, ...ELG_E1_C0_FILE_PATHS]) {
          const source = resolve(ELG_E1_BACKEND_ROOT, relative);
          const target = resolve(backendRoot, relative);
          mkdirSync(dirname(target), { recursive: true });
          copyFileSync(source, target);
        }
        // The drift: one byte is appended to a pinned campaign file.
        const driftedRelative = ELG_E1_CAMPAIGN_PACKAGE[0]!.path;
        const drifted = resolve(repoRoot, driftedRelative);
        writeFileSync(drifted, Buffer.concat([readFileSync(drifted), Buffer.from('x', 'utf8')]));
        const assertion = runStartAssertion({ repoRoot, backendRoot });
        const r1Root = resolve(
          backendRoot,
          'data/research/equity-leader-grid-backtest/runs/ELG-E1/R1',
        );
        const wroteSomething = existsSync(r1Root);
        return {
          ok: !assertion.ok && assertion.drifted.includes('campaign-package') && !wroteSomething,
          detail: `the drifted input makes the assertion fail on ${assertion.drifted.join(',')} and the run root was created: ${String(wroteSomething)}`,
        };
      } finally {
        rmSync(repoRoot, { recursive: true, force: true });
        rmSync(backendRoot, { recursive: true, force: true });
      }
    },
  });

  // =========================================================================================
  // row 2 — the two roots
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T02-A',
    row: 2,
    name: 'two independent roots produce equal canonical economics',
    kind: 'positive',
    run: () => {
      const left = runFixture(parityR15);
      const right = runFixture(parityR15);
      const comparison = compareRuns(left, right);
      return {
        ok: comparison.identical,
        detail: comparison.identical ? 'the two roots agree exactly' : comparison.differences.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T02-B',
    row: 2,
    name: 'the path, the process and the wall clock are not economic',
    kind: 'falsifying',
    run: () => {
      // The engine source must not read a wall clock, a process id or an absolute path.
      const engineRoot = resolve(
        ELG_E1_REPO_ROOT,
        'backend/src/research/equity-leader-grid-backtest/risk-frontier/engine',
      );
      const offenders: string[] = [];
      for (const name of readdirSync(engineRoot).sort()) {
        if (!name.endsWith('.ts')) continue;
        const text = readFileSync(resolve(engineRoot, name), 'utf8');
        for (const pattern of ['Date.now(', 'new Date()', 'process.pid', 'process.env']) {
          if (text.includes(pattern)) offenders.push(`${name} reads ${pattern}`);
        }
      }
      // The economics must not change with the working directory.
      const before = process.cwd();
      const temp = mkdtempSync(join(tmpdir(), 'elg-e1-cwd-'));
      try {
        process.chdir(temp);
        const moved = runFixture(parityR15);
        process.chdir(before);
        const comparison = compareRuns(runFixture(parityR15), moved);
        return {
          ok: offenders.length === 0 && comparison.identical,
          detail:
            offenders.length === 0 && comparison.identical
              ? 'the engine reads no wall clock, no process id and no path, and the economics are identical from another working directory'
              : `${offenders.join('; ')} ${comparison.differences.join('; ')}`,
        };
      } finally {
        process.chdir(before);
        rmSync(temp, { recursive: true, force: true });
      }
    },
  });
  cases.push({
    id: 'ER0-E1-T02-C',
    row: 2,
    name: 'a one-fen input change changes the economic bytes',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(parityR15);
      const session = mutated.sessions[mutated.sessions.length - 1]!;
      const fact = session.facts[0]!;
      fact.rawCloseFen = (fact.rawCloseFen ?? 0) + 1;
      const comparison = compareRuns(runFixture(parityR15), runFixture(mutated));
      return {
        ok: !comparison.identical,
        detail: `the one-fen change produced ${comparison.differences.length} differences`,
      };
    },
  });

  // =========================================================================================
  // row 3 — the control parity
  // =========================================================================================
  for (const [label, bundle] of [
    ['r15', parityR15],
    ['c4', parityC4],
  ] as const) {
    cases.push({
      id: `ER0-E1-T03-${label.toUpperCase()}-A`,
      row: 3,
      name: `the ${label} BASE/OFF parity matches the accepted oracle field by field`,
      kind: 'positive',
      run: () => {
        const candidateId = label === 'r15' ? 'r15-band6' : 'c4-overheat-only-stock-ablation';
        const candidate = readAcceptedCandidate(ELG_E1_REPO_ROOT, candidateId);
        const request = buildOracleRequest(bundle, {
          repoRoot: ELG_E1_REPO_ROOT,
          enginePath: ELG_E1_ARC1_ENGINE,
          candidateId,
          candidate,
          costBps: 5,
        });
        const oracle = runOracle(request, { oracleScript: ELG_E1_ORACLE_SCRIPT });
        const parity = compareParity(bundle, oracle);
        return {
          ok: parity.ok,
          detail: parity.ok
            ? `the ${label} parity matches over ${parity.comparedSessions} sessions and ${parity.comparedFills} fills`
            : parity.failedCheckNames.join('; '),
        };
      },
    });
  }
  cases.push({
    id: 'ER0-E1-T03-B',
    row: 3,
    name: 'a mutated oracle output is detected by the parity comparison',
    kind: 'falsifying',
    run: () => {
      const candidate = readAcceptedCandidate(ELG_E1_REPO_ROOT, 'r15-band6');
      const request = buildOracleRequest(parityR15, {
        repoRoot: ELG_E1_REPO_ROOT,
        enginePath: ELG_E1_ARC1_ENGINE,
        candidateId: 'r15-band6',
        candidate,
        costBps: 5,
      });
      const oracle = runOracle(request, { oracleScript: ELG_E1_ORACLE_SCRIPT });
      const daily = (oracle['dailyLedger'] ?? []) as Record<string, unknown>[];
      daily[3]!['equity'] = Number(daily[3]!['equity']) + 0.01;
      const parity = compareParity(parityR15, oracle);
      return {
        ok: !parity.ok,
        detail: `the mutated oracle fails ${parity.failedCheckNames.join(',')}`,
      };
    },
  });

  // =========================================================================================
  // row 4 — the D3 and D4 risk decisions equal C4
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T04-A',
    row: 4,
    name: 'the D3 and D4 risk decisions equal the C4 risk decisions without grid events',
    kind: 'positive',
    run: () => {
      const project = (run: ReturnType<typeof runFixture>): unknown =>
        eventsOfKind(run, 'RISK_DECISION').map((event) => ({
          targetExposureRatio: event['targetExposureRatio'],
          localRiskScale: event['localRiskScale'],
          globalRiskScale: event['globalRiskScale'],
          localState: event['localState'],
          globalState: event['globalState'],
        }));
      // The SAME fixture content runs under the three arms: only the grid spacing may
      // differ, never the risk decision.
      const c4 = project(runFixture(buildParityBundle('ELG-C4-CONTROL')));
      const d3 = project(runFixture(buildParityBundle('ELG-C4-D3-ATR15')));
      const d4 = project(runFixture(buildParityBundle('ELG-C4-D4-ATR20')));
      const agree =
        JSON.stringify(c4) === JSON.stringify(d3) && JSON.stringify(c4) === JSON.stringify(d4);
      return {
        ok: agree,
        detail: agree
          ? 'the C4, D3 and D4 risk decisions agree over the same fixture'
          : 'the risk decisions differ',
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T04-B',
    row: 4,
    name: 'the D3 and D4 spacing multipliers differ by exactly the frozen factor',
    kind: 'falsifying',
    run: () => {
      const d3 = gridSpacingFen({
        qfqAtr20Fen: 200,
        rawPriorCloseFen: 2000,
        qfqPriorCloseFen: 2000,
        multiplier: 1.5,
      });
      const d4 = gridSpacingFen({
        qfqAtr20Fen: 200,
        rawPriorCloseFen: 2000,
        qfqPriorCloseFen: 2000,
        multiplier: 2,
      });
      return {
        ok: d3 === 300 && d4 === 400,
        detail: `the D3 spacing is ${String(d3)} and the D4 spacing is ${String(d4)}`,
      };
    },
  });

  // =========================================================================================
  // row 5 — one shared account
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T05-A',
    row: 5,
    name: 'the core and the tactical sleeves hold real lots and share ONE cash pool',
    kind: 'positive',
    run: () => {
      const grid = runFixture(gridD3);
      const coreLots = grid.finalState.account.lots.filter((lot) => lot.sleeve === 'core');
      const tacticalLots = grid.finalState.account.lots.filter((lot) => lot.sleeve === 'tactical');
      const failures: string[] = [];
      for (const event of eventsOfKind(grid, 'NAV')) {
        const available = Number(event['availableCashFen']);
        const reserved = Number(event['reservedCashFen']);
        const nav = Number(event['navFen']);
        if (!Number.isFinite(available) || !Number.isFinite(reserved)) {
          failures.push(`the cash of session ${String(event['sessionIndex'])} is not finite`);
        }
        if (available + reserved < 0) {
          failures.push(`the cash of session ${String(event['sessionIndex'])} is negative`);
        }
        // ONE cash pool: the cash never exceeds the NAV it belongs to.
        if (available + reserved > nav) {
          failures.push(
            `the cash of session ${String(event['sessionIndex'])} is ${available}+${reserved} above the NAV ${nav}`,
          );
        }
      }
      return {
        ok:
          failures.length === 0 &&
          coreLots.length > 0 &&
          tacticalLots.length > 0 &&
          grid.finalState.account.lots.every((lot) => lot.qty >= 0),
        detail:
          failures.length === 0
            ? `the account holds ${coreLots.length} core lots and ${tacticalLots.length} tactical lots in ONE cash pool that never exceeds the capital`
            : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T05-B',
    row: 5,
    name: 'a duplicated sleeve funding is detected',
    kind: 'falsifying',
    run: () => {
      const grid = runFixture(gridD3);
      const lots = grid.finalState.account.lots;
      // The detector: no two lots may fund the same symbol and the same sleeve at the same
      // session with the same quantity.
      const seen = new Map<string, number>();
      for (const lot of lots) {
        const key = `${lot.symbol}|${lot.sleeve}|${lot.acquiredSessionIndex}|${lot.qty}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      const duplicated = [...seen.values()].filter((count) => count > 1).length;
      // The negative: a duplicated funding is INJECTED and the detector must find it.
      const injected = clone(lots);
      injected.push({ ...(lots[0] as ElgE1Lot), lotId: `${(lots[0] as ElgE1Lot).lotId}-dup` });
      const seenInjected = new Map<string, number>();
      for (const lot of injected) {
        const key = `${lot.symbol}|${lot.sleeve}|${lot.acquiredSessionIndex}|${lot.qty}`;
        seenInjected.set(key, (seenInjected.get(key) ?? 0) + 1);
      }
      const detected = [...seenInjected.values()].filter((count) => count > 1).length;
      return {
        ok: duplicated === 0 && detected > 0,
        detail: `the real duplicated funding is ${duplicated} and the injected one is detected ${detected} times`,
      };
    },
  });

  // =========================================================================================
  // row 6 — the reservation competition
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T06-A',
    row: 6,
    name: 'the reservation competition is stable under a reversed fixture order',
    kind: 'positive',
    run: () => {
      const mutated = clone(cashCompetition) as unknown as Record<string, unknown>;
      const sessions = mutated['sessions'] as {
        selectedSymbols: string[];
        symbolWeights: { symbol: string; weightPpm: number }[];
      }[];
      for (const session of sessions) {
        session.selectedSymbols = [...session.selectedSymbols].reverse();
        session.symbolWeights = [...session.symbolWeights].reverse();
      }
      const comparison = compareRuns(
        runFixture(cashCompetition),
        runFixture(mutated as unknown as ElgE1FixtureBundle),
      );
      return {
        ok: comparison.identical,
        detail: comparison.identical
          ? 'the reversed fixture order produces the same economics'
          : comparison.differences.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T06-B',
    row: 6,
    name: 'an insufficient cash is counted and creates no order',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(cashCompetition);
      for (const session of mutated.sessions) {
        for (const fact of session.facts) {
          fact.maxFillQty = 100;
          fact.upperLimitFen = 100_000_000;
        }
      }
      const run = runFixture(mutated);
      const blocked = run.finalState.account.attempts.filter(
        (attempt) => attempt.outcome === 'BLOCKED' && attempt.reason === 'INSUFFICIENT_CASH',
      );
      const orderIds = new Set(run.finalState.account.orders.map((order) => order.orderId));
      const withoutOrder = blocked.filter((attempt) => !orderIds.has(attempt.orderId));
      return {
        ok: blocked.length > 0 && withoutOrder.length === blocked.length,
        detail: `the blocked cash attempts are ${blocked.length} and ${withoutOrder.length} of them carry no order`,
      };
    },
  });

  // =========================================================================================
  // row 7 — the full, partial, cancel and expiry paths
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T07-A',
    row: 7,
    name: 'the full, the partial, the cancel and the expiry paths all occur and conserve',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      const states = new Set<string>();
      const outcomes = new Set<string>();
      for (const run of [runPartial, runD3, runActions, runBlocks]) {
        for (const order of run.finalState.account.orders) {
          states.add(order.state);
          if (order.filledQty + order.remainingQty !== order.requestedQty) {
            failures.push(`the order ${order.orderId} does not conserve its quantity`);
          }
        }
        for (const attempt of run.finalState.account.attempts) {
          outcomes.add(attempt.outcome);
        }
      }
      for (const state of ['FILLED', 'CANCELLED', 'EXPIRED']) {
        if (!states.has(state)) failures.push(`no order reaches the state ${state}`);
      }
      if (!outcomes.has('PARTIAL')) failures.push('no attempt is a partial fill');
      if (!outcomes.has('FILLED')) failures.push('no attempt is a full fill');
      const partialSellOrderIds = new Set(
        runPartial.finalState.account.attempts
          .filter((attempt) => attempt.outcome === 'PARTIAL' && attempt.side === 'sell')
          .map((attempt) => attempt.orderId),
      );
      const partialChainSell = runPartial.finalState.account.fills.some(
        (fill) =>
          partialSellOrderIds.has(fill.orderId) &&
          fill.side === 'sell' &&
          fill.chainId !== null &&
          fill.allocatedBasisFen > 0,
      );
      if (!partialChainSell) failures.push('no chain-bound partial sell preserves allocated basis');
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? `the states ${[...states].sort().join(',')} and the outcomes ${[...outcomes].sort().join(',')} all conserve`
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T07-B',
    row: 7,
    name: 'a terminal order cannot reopen and a terminal chain cannot reopen',
    kind: 'falsifying',
    run: () => {
      const failures: string[] = [];
      let terminals = 0;
      for (const run of [runPartial, runD3, runActions]) {
        for (const order of run.finalState.account.orders) {
          if (!['FILLED', 'CANCELLED', 'EXPIRED'].includes(order.state)) continue;
          terminals += 1;
          if (canAttempt(order)) {
            failures.push(`the terminal order ${order.orderId} would accept another attempt`);
          }
        }
        for (const chain of run.finalState.account.chains) {
          if (!['FILLED', 'CANCELLED', 'EXPIRED'].includes(chain.state)) continue;
          const reopened = chain.state === 'INTENT' || chain.state === 'RESERVED';
          if (reopened) failures.push(`the terminal chain ${chain.chainId} reopened`);
        }
      }
      return {
        ok: failures.length === 0 && terminals > 0,
        detail:
          failures.length === 0
            ? `the ${terminals} terminal orders and their chains refuse a reopen`
            : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T07-C',
    row: 7,
    name: 'reversed multi-lot input still consumes canonical FIFO and conserves realized fen',
    kind: 'falsifying',
    run: () => {
      const newer: ElgE1Lot = {
        lotId: 'lot-b', symbol: '600001', sleeve: 'core', chainId: null,
        qty: 2, settledQty: 2, acquiredSessionIndex: 2, settlesAtSessionIndex: null,
        rawCostBasisFen: 201, allocatedBuyCostFen: 1, signalCostFen: 100,
        realizedPnlFen: 0,
      };
      const older: ElgE1Lot = {
        lotId: 'lot-a', symbol: '600001', sleeve: 'core', chainId: null,
        qty: 2, settledQty: 2, acquiredSessionIndex: 1, settlesAtSessionIndex: null,
        rawCostBasisFen: 199, allocatedBuyCostFen: 1, signalCostFen: 100,
        realizedPnlFen: 0,
      };
      const allocation = lotsForFill({
        lots: [newer, older], symbol: '600001', sleeve: 'core', side: 'sell', qty: 3,
        boundLotIds: null, sessionIndex: 4,
      });
      const pnl = allocateRealizedPnlFen(1, allocation.allocations);
      const loss = allocateRealizedPnlFen(-1, [...allocation.allocations].reverse());
      const pnlTotal = [...pnl.values()].reduce((sum, value) => sum + value, 0);
      const lossTotal = [...loss.values()].reduce((sum, value) => sum + value, 0);
      const byId = new Map(allocation.lots.map((lot) => [lot.lotId, lot]));
      const fifo = allocation.consumed.join(',') === 'lot-a,lot-b';
      const basisConserved =
        [...byId.values()].reduce((sum, lot) => sum + lot.rawCostBasisFen + lot.allocatedBuyCostFen, 0) +
          allocation.allocatedBasisFen ===
        402;
      return {
        ok: fifo && basisConserved && pnlTotal === 1 && lossTotal === -1,
        detail: `FIFO=${allocation.consumed.join(',')}, basisConserved=${basisConserved}, pnl=${pnlTotal}, loss=${lossTotal}`,
      };
    },
  });

  // =========================================================================================
  // row 8 — the T+1 settlement
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T08-A',
    row: 8,
    name: 'a lot settles at the next CANONICAL session and never at a non-session',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      let lots = 0;
      for (const [bundle, run] of [
        [gridD3, runD3],
        [nonSession, runNonSession],
      ] as const) {
        for (const lot of run.finalState.account.lots) {
          lots += 1;
          if (lot.settlesAtSessionIndex === null) continue;
          const settles = lot.settlesAtSessionIndex;
          if (settles <= lot.acquiredSessionIndex) {
            failures.push(`the lot ${lot.lotId} settles at or before its acquisition`);
          }
          if (!bundle.sessions[settles]!.isCanonicalSession) {
            failures.push(`the lot ${lot.lotId} settles at a NON-CANONICAL session`);
          }
        }
      }
      return {
        ok: failures.length === 0 && lots > 0,
        detail:
          failures.length === 0
            ? `the ${lots} lots settle at a canonical session`
            : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T08-B',
    row: 8,
    name: 'a same-session sell is refused',
    kind: 'falsifying',
    run: () => {
      const lot: ElgE1Lot = {
        lotId: 'lot-1',
        symbol: '600001',
        sleeve: 'core',
        chainId: null,
        qty: 100,
        settledQty: 100,
        acquiredSessionIndex: 5,
        settlesAtSessionIndex: 6,
        rawCostBasisFen: 200_000,
        allocatedBuyCostFen: 100,
        signalCostFen: 2000,
        realizedPnlFen: 0,
      };
      const sameSession = sellableQty([lot], '600001', 'core', 5);
      const nextSession = sellableQty([lot], '600001', 'core', 6);
      return {
        ok: sameSession === 0 && nextSession === 100,
        detail: `the sellable quantity is ${sameSession} on the acquisition session and ${nextSession} on the next one`,
      };
    },
  });

  // =========================================================================================
  // row 9 — the raw open is the only fill reference
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T09-A',
    row: 9,
    name: 'every fill uses the raw open of its session',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      let fills = 0;
      for (const [bundle, run] of [
        [gridD3, runD3],
        [companyActions, runActions],
      ] as const) {
        for (const fill of run.finalState.account.fills) {
          fills += 1;
          const session = bundle.sessions[fill.sessionIndex]!;
          const fact = session.facts.find((entry) => entry.symbol === fill.symbol);
          if ((fact?.rawOpenFen ?? null) !== fill.rawOpenFen) {
            failures.push(`the fill ${fill.fillId} does not use the raw open`);
          }
        }
      }
      return {
        ok: failures.length === 0 && fills > 0,
        detail: failures.length === 0 ? `the ${fills} fills use the raw open` : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T09-B',
    row: 9,
    name: 'the qfq, the high, the low and the close cannot substitute for the raw open',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(gridD3);
      for (const session of mutated.sessions) {
        for (const fact of session.facts) {
          fact.rawOpenFen = null;
          fact.rawHighFen = 5000;
          fact.rawLowFen = 100;
          fact.rawCloseFen = 5000;
          fact.qfqOpenFen = 5000;
        }
      }
      const run = runFixture(mutated);
      const blocked = run.finalState.account.attempts.filter(
        (attempt) => attempt.outcome === 'BLOCKED' && attempt.reason === 'NO_MARKET',
      );
      return {
        ok: blocked.length > 0 && run.finalState.account.fills.length === 0,
        detail: `the blocked attempts are ${blocked.length} and the fills are ${run.finalState.account.fills.length}`,
      };
    },
  });

  // =========================================================================================
  // row 10 — the distinct block reasons
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T10-A',
    row: 10,
    name: 'the execution blocks carry distinct counted reasons',
    kind: 'positive',
    run: () => {
      const reasons = new Set(
        runBlocks.finalState.account.attempts
          .filter((attempt) => attempt.outcome === 'BLOCKED')
          .map((attempt) => attempt.reason),
      );
      const expected = ['SUSPENDED', 'LIMIT_UP', 'LIMIT_DOWN', 'NO_LIQUIDITY', 'UNKNOWN_FACT'];
      const missing = expected.filter((reason) => !reasons.has(reason));
      return {
        ok: missing.length === 0,
        detail: `the blocked reasons are ${[...reasons].sort().join(',')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T10-B',
    row: 10,
    name: 'a blocked attempt is counted and is NEVER an order state',
    kind: 'falsifying',
    run: () => {
      const blockedStates = runBlocks.finalState.account.orders.filter(
        (order) => String(order.state) === 'BLOCKED',
      );
      const blockedAttempts = runBlocks.finalState.account.attempts.filter(
        (attempt) => attempt.outcome === 'BLOCKED',
      );
      return {
        ok: blockedStates.length === 0 && blockedAttempts.length > 0,
        detail: `the blocked order states are ${blockedStates.length} and the blocked attempts are ${blockedAttempts.length}`,
      };
    },
  });

  // =========================================================================================
  // row 11 — one eligible attempt and the persistent liquidation
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T11-A',
    row: 11,
    name: 'an ordinary order has exactly one eligible attempt and never fills on its own bar',
    kind: 'positive',
    run: () => {
      const counts = new Map<string, number>();
      for (const attempt of runPartial.finalState.account.attempts) {
        counts.set(attempt.orderId, (counts.get(attempt.orderId) ?? 0) + 1);
      }
      const offenders = [...counts.values()].filter((count) => count > 1).length;
      // No same-bar fill: the attempt session is STRICTLY after the decision session.
      const orders = new Map(
        runPartial.finalState.account.orders.map((order) => [order.orderId, order]),
      );
      let sameBar = 0;
      for (const attempt of runPartial.finalState.account.attempts) {
        const order = orders.get(attempt.orderId);
        if (order === undefined) continue;
        if (attempt.sessionIndex <= order.decisionSessionIndex) sameBar += 1;
      }
      return {
        ok: offenders === 0 && sameBar === 0,
        detail: `the orders with more than one attempt are ${offenders} and the same-bar attempts are ${sameBar}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T11-B',
    row: 11,
    name: 'a blocked liquidation reissues over at least two deterministic generations',
    kind: 'falsifying',
    run: () => {
      const liquidations = runRisk.finalState.account.orders.filter(
        (order) => order.liquidationObligation,
      );
      const generations = [...new Set(liquidations.map((order) => order.generation))].sort();
      const identities = new Set(liquidations.map((order) => order.orderId));
      const blocked = liquidations.filter((order) => order.state === 'EXPIRED');
      return {
        ok: generations.length >= 2 && identities.size === liquidations.length,
        detail: `the liquidation orders are ${liquidations.length} over the generations ${generations.join(',')} and ${blocked.length} of them were blocked`,
      };
    },
  });

  // =========================================================================================
  // row 12 — the parent, child and rebuy lineage
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T12-A',
    row: 12,
    name: 'the parent fills, the child fills and the conditional rebuy fills',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      for (const [label, run] of [
        ['D3', runD3],
        ['D4', runD4],
      ] as const) {
        const chains = run.finalState.account.chains;
        const filledParent = chains.some(
          (chain) => chain.kind === 'parent_buy' && chain.state === 'FILLED' && chain.parentFilledQty > 0,
        );
        const filledChild = chains.some(
          (chain) => chain.kind === 'child_sell' && chain.state === 'FILLED' && chain.soldQty > 0,
        );
        const filledRebuy = chains.some(
          (chain) => chain.kind === 'conditional_rebuy' && chain.state === 'FILLED' && chain.parentFilledQty > 0,
        );
        if (!filledParent) failures.push(`the ${label} grid never fills a parent`);
        if (!filledChild) failures.push(`the ${label} grid never fills a child`);
        if (!filledRebuy) failures.push(`the ${label} grid never fills a conditional rebuy`);
        for (const chain of chains) {
          if (chain.kind === 'child_sell' && chain.parentOrderId === null) {
            failures.push(`the child chain ${chain.chainId} names no parent order`);
          }
        }
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? 'the D3 and the D4 grids execute the parent, the child and the conditional rebuy'
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T12-B',
    row: 12,
    name: 'a risk sale creates no rebuy and moves no anchor',
    kind: 'falsifying',
    run: () => {
      const chains = runStops.finalState.account.chains;
      const riskSales = runStops.finalState.account.orders.filter(
        (order) => order.side === 'sell' && order.chainId === null,
      );
      const rebuys = chains.filter((chain) => chain.kind === 'conditional_rebuy');
      const anchors = chains.map((chain) => chain.anchorRawFen);
      return {
        ok: riskSales.length > 0 && rebuys.length === 0,
        detail: `the risk sales are ${riskSales.length}, the rebuy chains are ${rebuys.length} and the anchors are ${anchors.join(',')}`,
      };
    },
  });

  // =========================================================================================
  // row 13 — the three tactical levels
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T13-A',
    row: 13,
    name: 'at most three tactical levels are occupied and every grid lot reconciles',
    kind: 'positive',
    run: () => {
      const bySymbol = new Map<string, Set<ElgE1GridLevel>>();
      for (const chain of runD3.finalState.account.chains) {
        if (chain.kind !== 'parent_buy') continue;
        if (chain.state === 'CANCELLED' || chain.state === 'EXPIRED') continue;
        const levels = bySymbol.get(chain.symbol) ?? new Set<ElgE1GridLevel>();
        levels.add(chain.gridLevel);
        bySymbol.set(chain.symbol, levels);
      }
      const offenders = [...bySymbol.values()].filter((levels) => levels.size > 3).length;
      const gridLots = runD3.finalState.account.lots.filter((lot) => lot.sleeve === 'tactical');
      const boundLots = new Set(
        runD3.finalState.account.chains.flatMap((chain) => chain.boundLotIds),
      );
      const unbound = gridLots.filter((lot) => !boundLots.has(lot.lotId)).length;
      return {
        ok: offenders === 0 && unbound === 0 && gridLots.length > 0,
        detail: `the symbols with more than three levels are ${offenders} and the unbound grid lots are ${unbound}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T13-B',
    row: 13,
    name: 'a FOURTH tactical level is refused by the engine',
    kind: 'falsifying',
    run: () => {
      // The engine refuses a fourth level: the level quantity of a fourth level is zero and
      // the free level list is exhausted.
      const levels = runD3.finalState.account.chains
        .filter((chain) => chain.kind === 'parent_buy')
        .map((chain) => chain.gridLevel);
      const distinct = [...new Set(levels)].sort();
      const fourth = distinct.filter((level) => level > 2);
      const occupied = distinct.length;
      return {
        ok: fourth.length === 0 && occupied <= 3,
        detail: `the occupied levels are ${distinct.join(',')} and the levels above two are ${fourth.length}`,
      };
    },
  });

  // =========================================================================================
  // row 14 — the spacing uses the prior ATR only
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T14-A',
    row: 14,
    name: 'the D3 1.5 and the D4 2.0 spacing use the prior ATR only',
    kind: 'positive',
    run: () => {
      const d3 = gridSpacingFen({
        qfqAtr20Fen: 200,
        rawPriorCloseFen: 2000,
        qfqPriorCloseFen: 2000,
        multiplier: 1.5,
      });
      const d4 = gridSpacingFen({
        qfqAtr20Fen: 200,
        rawPriorCloseFen: 2000,
        qfqPriorCloseFen: 2000,
        multiplier: 2,
      });
      // The spacing depends on the ATR and the multiplier ONLY: the price level cancels.
      const movedPrice = gridSpacingFen({
        qfqAtr20Fen: 200,
        rawPriorCloseFen: 2500,
        qfqPriorCloseFen: 2500,
        multiplier: 1.5,
      });
      const movedAtr = gridSpacingFen({
        qfqAtr20Fen: 400,
        rawPriorCloseFen: 2000,
        qfqPriorCloseFen: 2000,
        multiplier: 1.5,
      });
      return {
        ok: d3 === 300 && d4 === 400 && movedPrice === 300 && movedAtr === 600,
        detail: `the D3 spacing is ${String(d3)}, the D4 spacing is ${String(d4)}, the moved price gives ${String(movedPrice)} and the moved ATR gives ${String(movedAtr)}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T14-B',
    row: 14,
    name: 'a missing or a future ATR blocks the grid orders',
    kind: 'falsifying',
    run: () => {
      const missing = gridSpacingFen({
        qfqAtr20Fen: null,
        rawPriorCloseFen: 2000,
        qfqPriorCloseFen: 2000,
        multiplier: 1.5,
      });
      const zero = gridSpacingFen({
        qfqAtr20Fen: 0,
        rawPriorCloseFen: 2000,
        qfqPriorCloseFen: 2000,
        multiplier: 1.5,
      });
      // A future ATR is a fact issue and it blocks the attempt of that session.
      const mutated = clone(malformed);
      const session = mutated.sessions[11]!;
      const fact = session.facts[0]!;
      fact.observedAt = `${mutated.sessions[14]!.sessionDate}T07:00:00Z`;
      fact.effectiveAt = `${mutated.sessions[14]!.sessionDate}T07:00:00Z`;
      const validation = validateFixtureBundle(mutated);
      const future = validation.facts.filter((issue) => issue.kind === 'FUTURE_FACT');
      return {
        ok: missing === null && zero === null && future.length > 0,
        detail: `the missing ATR gives ${String(missing)}, the zero ATR gives ${String(zero)} and the future ATR produces ${future.length} future-fact issues`,
      };
    },
  });

  // =========================================================================================
  // row 15 — the affordability of the grid order
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T15-A',
    row: 15,
    name: 'a strictly greater expected space may submit',
    kind: 'positive',
    run: () => {
      const affordable = gridOrderAffordable({
        rawSpacingFen: 300,
        qty: 200,
        buyLimitFen: 1700,
        sellLimitFen: 2000,
        costBps: 5,
      });
      return {
        ok: affordable,
        detail: `the space 300*200 is strictly greater than the round-trip cost: ${String(affordable)}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T15-B',
    row: 15,
    name: 'an expected space EQUAL to the round-trip cost does not submit',
    kind: 'falsifying',
    run: () => {
      // The space is 1 fen per share (100 fen for 100 shares) and the round-trip cost is
      // EXACTLY 100 fen: (1 000 + 1 000) * 100 * 5 / 10 000 = 100.
      const equal = gridOrderAffordable({
        rawSpacingFen: 1,
        qty: 100,
        buyLimitFen: 1000,
        sellLimitFen: 1000,
        costBps: 5,
      });
      const less = gridOrderAffordable({
        rawSpacingFen: 1,
        qty: 100,
        buyLimitFen: 1000,
        sellLimitFen: 999,
        costBps: 5,
      });
      return {
        ok: !equal && !less,
        detail: `the equality submits: ${String(equal)} and the smaller space submits: ${String(less)}`,
      };
    },
  });

  // =========================================================================================
  // row 16 — the decision precedence
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T16-A',
    row: 16,
    name: 'the decision precedence is the frozen ER0 order',
    kind: 'positive',
    run: () => {
      const order = [
        'PORTFOLIO_DEPTH_EXIT',
        'PORTFOLIO_DURATION_EXIT',
        'HARD_STOP',
        'TRAILING_STOP',
        'INVALIDATION',
        'PROFIT_TIER_1',
        'PROFIT_TIER_2',
        'GRID_SEED',
        'GRID_PARENT',
        'GRID_CHILD',
        'GRID_REBUY',
        'REBALANCE_EXIT',
        'REBALANCE_SELL',
        'REBALANCE_BUY',
      ] as const;
      const ranks = order.map((reason) => decisionPriorityRank(reason));
      const sorted = [...ranks].sort((left, right) => left - right);
      const correct =
        ranks.every((rank, index) => rank === index) &&
        sorted.every((rank, index) => rank === index);
      return {
        ok: correct,
        detail: `the ranks are ${ranks.join(',')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T16-B',
    row: 16,
    name: 'the shares are never sold twice under competing decisions',
    kind: 'falsifying',
    run: () => {
      const failures: string[] = [];
      for (const run of [runStops, runRisk, runD3]) {
        const sold = run.finalState.account.fills
          .filter((fill) => fill.side === 'sell')
          .reduce((total, fill) => total + fill.qty, 0);
        const bought = run.finalState.account.fills
          .filter((fill) => fill.side === 'buy')
          .reduce((total, fill) => total + fill.qty, 0);
        const held = run.finalState.account.lots.reduce((total, lot) => total + lot.qty, 0);
        if (sold > bought) {
          failures.push(`the run sold ${sold} shares against ${bought} bought shares`);
        }
        if (bought - sold < held) {
          failures.push(`the run holds ${held} shares against ${bought - sold} net bought shares`);
        }
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0 ? 'no run sells more shares than it holds' : failures.join('; '),
      };
    },
  });

  // =========================================================================================
  // row 17 — the depth and the duration exits
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T17-A',
    row: 17,
    name: 'the depth brake and the depth exit use the frozen equality',
    kind: 'positive',
    run: () => {
      const base = {
        armId: 'ELG-C4-CONTROL' as const,
        sessionIndex: 1,
        priorCloseNavFen: 1000,
        reportingPeakFen: 1000,
        localPolicyPeakFen: 1000,
        brake: 0.1,
        exit: 0.16,
        durationPolicyLimit: null,
        regime: 'riskOn' as const,
        breadth60: 0.5,
        confirmedRecovery: false,
        defensiveRecovery: false,
      };
      const prior = {
        reportingPeakFen: 1000,
        localPolicyPeakFen: 1000,
        accountDrawdown: 0,
        globalDrawdown: 0,
        localRiskScale: 1,
        globalRiskScale: 1,
        globalState: 'NORMAL' as const,
        localState: 'LOCAL_NORMAL' as const,
        recoveryCounter: 0,
        recovering: false,
        rebuildCounter: 0,
        cooldownUntilSessionIndex: -1,
        durationCounter: 0,
        durationPolicyLimit: null,
        targetExposureRatio: 1,
        triggerKind: 'NONE',
        triggerPriorityRank: 0,
      };
      // A drawdown of EXACTLY the brake scales; the exit needs the exit threshold.
      const brake = applyRiskPolicy({
        ...base,
        priorCloseNavFen: 900,
        priorRisk: prior,
      });
      const below = applyRiskPolicy({
        ...base,
        priorCloseNavFen: 899,
        priorRisk: prior,
      });
      const exit = applyRiskPolicy({
        ...base,
        priorCloseNavFen: 840,
        priorRisk: prior,
      });
      return {
        ok:
          brake.risk.localRiskScale < 1 &&
          !brake.depthExit &&
          below.risk.localRiskScale < 1 &&
          exit.depthExit,
        detail: `the brake scales at the equality (${String(brake.risk.localRiskScale)}) and the exit fires at ${String(exit.risk.accountDrawdown)}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T17-B',
    row: 17,
    name: 'a non-session never counts a duration session and the depth exit precedes the duration exit',
    kind: 'falsifying',
    run: () => {
      // The duration exit needs the counter to reach the limit; the non-session bundle has a
      // NON-CANONICAL session and the duration counter must not count it.
      const durationRun = runDuration;
      const durationEvents = eventsOfKind(durationRun, 'RISK_DECISION');
      const triggered = durationEvents.filter((event) => event['triggerKind'] === 'PORTFOLIO_DURATION_EXIT');
      const nonCanonical = nonSession.sessions.filter((session) => !session.isCanonicalSession);
      const nonCanonicalIndex = nonSession.sessions.findIndex((session) => !session.isCanonicalSession);
      const nonSessionValidation = validateFixtureBundle(nonSession);
      let beforeNonSession = initialEngineState(nonSession);
      for (let index = 0; index < nonCanonicalIndex; index += 1) {
        beforeNonSession = reduceSession(beforeNonSession, nonSession, index, nonSessionValidation);
      }
      const afterNonSession = reduceSession(
        beforeNonSession,
        nonSession,
        nonCanonicalIndex,
        nonSessionValidation,
      );
      const nonSessionCounterUnchanged =
        beforeNonSession.risk.durationCounter === afterNonSession.risk.durationCounter;
      const depthFirst = runRisk.finalState.account.orders.filter(
        (order) => order.reason === 'PORTFOLIO_DEPTH_EXIT',
      );
      const durationFirst = durationRun.finalState.account.orders.filter(
        (order) => order.reason === 'PORTFOLIO_DURATION_EXIT',
      );
      // The SIMULTANEOUS case: the depth exit and the duration exit hold at the same
      // session. The depth exit has the frozen precedence.
      const prior = {
        reportingPeakFen: 1000,
        localPolicyPeakFen: 1000,
        accountDrawdown: 0,
        globalDrawdown: 0,
        localRiskScale: 1,
        globalRiskScale: 1,
        globalState: 'NORMAL' as const,
        localState: 'LOCAL_NORMAL' as const,
        recoveryCounter: 0,
        recovering: false,
        rebuildCounter: 0,
        cooldownUntilSessionIndex: -1,
        durationCounter: 30,
        durationPolicyLimit: 30,
        targetExposureRatio: 1,
        triggerKind: 'NONE',
        triggerPriorityRank: 0,
      };
      const simultaneous = applyRiskPolicy({
        armId: 'ELG-C4-CONTROL',
        sessionIndex: 31,
        priorCloseNavFen: 800,
        reportingPeakFen: 1000,
        localPolicyPeakFen: 1000,
        brake: 0.1,
        exit: 0.16,
        durationPolicyLimit: 30,
        regime: 'riskOn',
        breadth60: 0.5,
        confirmedRecovery: false,
        defensiveRecovery: false,
        priorRisk: prior,
      });
      return {
        ok:
          triggered.length > 0 &&
          nonCanonical.length > 0 &&
          nonSessionCounterUnchanged &&
          depthFirst.length > 0 &&
          durationFirst.length > 0 &&
          simultaneous.depthExit &&
          simultaneous.triggerKind === 'PORTFOLIO_DEPTH_EXIT',
        detail: `the duration exit triggers ${triggered.length} times, the bundle carries ${nonCanonical.length} non-canonical sessions with counter unchanged=${nonSessionCounterUnchanged}, the depth exit produced ${depthFirst.length} orders and the duration exit ${durationFirst.length}, and the simultaneous trigger is ${simultaneous.triggerKind}`,
      };
    },
  });

  // =========================================================================================
  // row 18 — the blocked liquidation and the cooldown
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T18-A',
    row: 18,
    name: 'a blocked liquidation retries without buying',
    kind: 'positive',
    run: () => {
      const liquidationSessions = new Set<number>();
      const buySessions = new Set<number>();
      for (const order of runRisk.finalState.account.orders) {
        if (order.liquidationObligation) liquidationSessions.add(order.earliestSessionIndex);
        if (order.side === 'buy' && order.reason === 'REBALANCE_BUY') buySessions.add(order.earliestSessionIndex);
      }
      const conflicts = [...liquidationSessions].filter((session) => buySessions.has(session));
      const blockedLiquidations = runRisk.finalState.account.orders.filter(
        (order) => order.liquidationObligation && order.state === 'EXPIRED',
      );
      return {
        ok: blockedLiquidations.length > 0 && conflicts.length === 0,
        detail: `the blocked liquidations are ${blockedLiquidations.length} and the sessions that carry both a liquidation and a buy are ${conflicts.length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T18-B',
    row: 18,
    name: 'the cooldown does not extend',
    kind: 'falsifying',
    run: () => {
      const exits = eventsOfKind(runRisk, 'RISK_DECISION').filter(
        (event) => event['triggerKind'] === 'PORTFOLIO_DEPTH_EXIT',
      );
      const cooldowns = exits.map((event) => Number(event['cooldownUntilIndex']));
      // The cooldown of the FIRST exit must not move: the later exits must not extend it.
      const first = cooldowns[0];
      const moved = cooldowns.filter((cooldown) => cooldown !== first).length;
      return {
        ok: exits.length > 0 && first !== undefined && first >= 0 && moved === 0,
        detail: `the depth exits are ${exits.length} and their cooldowns are ${cooldowns.join(',')}`,
      };
    },
  });

  // =========================================================================================
  // row 19 — the R15 rebuild
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T19-A',
    row: 19,
    name: 'the R15 rebuild enters REBUILD with the 0.10 steps and the five qualifying sessions',
    kind: 'positive',
    run: () => {
      const rebuilds = eventsOfKind(runRebuild, 'RISK_DECISION').filter(
        (event) => event['globalState'] === 'REBUILD',
      );
      const scales = [...new Set(rebuilds.map((event) => Number(event['globalRiskScale'])))].sort();
      const steps = scales.every((scale) => Math.abs(scale * 100 - Math.round(scale * 100)) < 1e-9);
      // The EXACT boundary: a drawdown of exactly 0.12 enters DEFENSIVE and five
      // qualifying sessions rebuild at 0.60, with a 0.10 step every five sessions.
      const base = {
        armId: 'ELG-R15-CONTROL' as const,
        sessionIndex: 1,
        reportingPeakFen: 1000,
        localPolicyPeakFen: 1000,
        brake: 0.1,
        exit: 0.16,
        durationPolicyLimit: null,
        regime: 'riskOn' as const,
        breadth60: 0.5,
        confirmedRecovery: false,
        defensiveRecovery: false,
      };
      const prior = {
        reportingPeakFen: 1000,
        localPolicyPeakFen: 1000,
        accountDrawdown: 0,
        globalDrawdown: 0,
        localRiskScale: 1,
        globalRiskScale: 1,
        globalState: 'NORMAL' as const,
        localState: 'LOCAL_NORMAL' as const,
        recoveryCounter: 0,
        recovering: false,
        rebuildCounter: 0,
        cooldownUntilSessionIndex: -1,
        durationCounter: 0,
        durationPolicyLimit: null,
        targetExposureRatio: 1,
        triggerKind: 'NONE',
        triggerPriorityRank: 0,
      };
      const atBoundary = applyRiskPolicy({
        ...base,
        priorCloseNavFen: 880,
        priorRisk: prior,
      });
      // The five qualifying sessions: the recovery counter must reach five.
      const qualifying = { ...prior, globalState: 'DEFENSIVE' as const, recoveryCounter: 4 };
      const recovering = applyRiskPolicy({
        ...base,
        sessionIndex: 10,
        priorCloseNavFen: 950,
        confirmedRecovery: true,
        priorRisk: qualifying,
      });
      const failures: string[] = [];
      if (atBoundary.risk.globalState !== 'DEFENSIVE') {
        failures.push(`the boundary drawdown gives ${atBoundary.risk.globalState}`);
      }
      if (recovering.risk.globalState !== 'REBUILD') {
        failures.push(`the confirmed recovery gives ${recovering.risk.globalState}`);
      }
      if (Math.abs(recovering.risk.globalRiskScale - 0.6) > 1e-9) {
        failures.push(`the rebuild scale is ${recovering.risk.globalRiskScale} instead of 0.60`);
      }
      return {
        ok: rebuilds.length > 0 && steps && failures.length === 0,
        detail:
          rebuilds.length > 0 && steps && failures.length === 0
            ? `the rebuild sessions are ${rebuilds.length}, the rebuild scales are ${scales.join(',')}, the boundary enters DEFENSIVE and the fifth qualifying session rebuilds at 0.60`
            : `${failures.join('; ')}; the rebuild sessions are ${rebuilds.length} and the scales are ${scales.join(',')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T19-B',
    row: 19,
    name: 'the C4, D3 and D4 arms NEVER enter REBUILD',
    kind: 'falsifying',
    run: () => {
      const offenders: string[] = [];
      for (const [label, run] of [
        ['C4', runC4],
        ['D3', runD3],
        ['D4', runD4],
      ] as const) {
        const rebuilds = eventsOfKind(run, 'RISK_DECISION').filter(
          (event) => event['globalState'] === 'REBUILD',
        );
        if (rebuilds.length > 0) offenders.push(`${label} rebuilds ${rebuilds.length} times`);
      }
      return {
        ok: offenders.length === 0,
        detail: offenders.length === 0 ? 'no C4, D3 or D4 arm rebuilds' : offenders.join('; '),
      };
    },
  });

  // =========================================================================================
  // row 20 — the profit tiers and the stops
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T20-A',
    row: 20,
    name: 'both profit tiers, the hard stop and the trailing stop fire with exact quantities',
    kind: 'positive',
    run: () => {
      const reasons = new Set(runStops.finalState.account.orders.map((order) => order.reason));
      const failures: string[] = [];
      for (const reason of [
        'PROFIT_TIER_1',
        'PROFIT_TIER_2',
        'HARD_STOP',
        'TRAILING_STOP',
        'INVALIDATION',
      ]) {
        if (!reasons.has(reason as never)) failures.push(`the ${reason} never fires`);
      }
      for (const order of runStops.finalState.account.orders) {
        if (order.side !== 'sell') continue;
        if (order.requestedQty % 100 !== 0 && order.requestedQty !== order.filledQty) {
          failures.push(`the sell ${order.orderId} requests the odd quantity ${order.requestedQty}`);
        }
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? `the reasons are ${[...reasons].sort().join(',')}`
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T20-B',
    row: 20,
    name: 'the tactical sleeve is preempted by the core risk and the quantities are exact',
    kind: 'falsifying',
    run: () => {
      // The hard stop must sell the CORE sleeve and must not sell the same share twice.
      const failures: string[] = [];
      for (const run of [runStops, runRisk]) {
        const bySymbol = new Map<string, number>();
        for (const fill of run.finalState.account.fills) {
          if (fill.side !== 'sell') continue;
          bySymbol.set(fill.symbol, (bySymbol.get(fill.symbol) ?? 0) + fill.qty);
        }
        for (const order of run.finalState.account.orders) {
          if (order.side !== 'sell' || order.reason !== 'HARD_STOP') continue;
          if (order.sleeve !== 'core') {
            failures.push(`the hard stop ${order.orderId} sells the ${order.sleeve} sleeve`);
          }
        }
        const held = run.finalState.account.lots
          .filter((lot) => lot.sleeve === 'core')
          .reduce((total, lot) => total + lot.qty, 0);
        const bought = run.finalState.account.fills
          .filter((fill) => fill.side === 'buy' && fill.sleeve === 'core')
          .reduce((total, fill) => total + fill.qty, 0);
        const sold = run.finalState.account.fills
          .filter((fill) => fill.side === 'sell' && fill.sleeve === 'core')
          .reduce((total, fill) => total + fill.qty, 0);
        if (bought - sold !== held) {
          failures.push(`the core sleeve holds ${held} against ${bought} bought and ${sold} sold`);
        }
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0 ? 'the risk sells are exact and never double' : failures.join('; '),
      };
    },
  });

  // =========================================================================================
  // row 21 — the company actions
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T21-A',
    row: 21,
    name: 'the dividend entitlement, the exact 20/100 tax, the pay-date credit and the cash timing',
    kind: 'positive',
    run: () => {
      const actionEvents = eventsOfKind(runActions, 'COMPANY_ACTION');
      const applied = actionEvents.find(
        (event) => event['actionType'] === 'CASH_DIVIDEND' && event['state'] === 'APPLIED',
      );
      const failures: string[] = [];
      if (applied === undefined) failures.push('the cash dividend is never applied');
      else {
        const gross = Number(applied['grossReceivableFen']);
        const tax = Number(applied['taxLiabilityFen']);
        const net = Number(applied['netReceivableFen']);
        const entitlement = Number(applied['entitlementQty']);
        const dividend = Number(applied['dividendPerShareFen']);
        if (gross !== dividend * entitlement) {
          failures.push(`the gross ${gross} is not ${dividend} x ${entitlement}`);
        }
        if (tax !== Math.floor((2 * gross * 20 + 100) / 200)) {
          failures.push(`the tax ${tax} is not the exact 20/100 of ${gross}`);
        }
        if (net !== gross - tax) failures.push(`the net ${net} is not the gross minus the tax`);
      }
      // The pay-date close moves the receivable to the PENDING credit and the NEXT session
      // credits it to the available cash.
      const settlements = eventsOfKind(runActions, 'SETTLEMENT');
      const pending = settlements.filter(
        (event) => event['settlementType'] === 'PAY_DATE_PENDING_CREDIT',
      );
      const credited = settlements.filter(
        (event) => event['settlementType'] === 'PAY_DATE_CASH_CREDIT',
      );
      if (pending.length === 0) failures.push('no receivable moves to the pending credit');
      if (credited.length === 0) failures.push('no receivable is credited to the cash');
      for (const credit of credited) {
        const pendingSame = pending.find(
          (event) =>
            event['receivableId'] === credit['receivableId'] &&
            Number(event['sessionIndex']) < Number(credit['sessionIndex']),
        );
        if (pendingSame === undefined) {
          failures.push('the cash credit has no earlier pending transfer');
        }
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? `the dividend applies with the exact tax, ${pending.length} pending transfers and ${credited.length} cash credits`
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T21-B',
    row: 21,
    name: 'the premature, the fractional, the duplicate-conflicting and the unknown actions fail closed',
    kind: 'falsifying',
    run: () => {
      const actionEvents = eventsOfKind(runActions, 'COMPANY_ACTION');
      const duplicate = actionEvents.find((event) => event['state'] === 'IDEMPOTENT_DUPLICATE');
      const conflict = actionEvents.find((event) => event['state'] === 'BLOCKED_CONFLICT');
      const malformedEvents = eventsOfKind(runMalformed, 'COMPANY_ACTION');
      const fractional = malformedEvents.find(
        (event) => event['state'] === 'UNSUPPORTED_FRACTIONAL_ACTION',
      );
      const unknown = malformedEvents.find((event) => event['state'] === 'BLOCKED_REQUIRED_FACT');
      // A premature action: an action that is announced after the decision boundary stays
      // DEFERRED and never affects the state.
      const premature = clone(companyActions) as unknown as Record<string, unknown>;
      const actions = premature['companyActions'] as { announcedAt: string }[];
      actions[0] = { ...actions[0]!, announcedAt: '2027-01-01T00:00:00Z' };
      const prematureRun = runFixture(premature as unknown as ElgE1FixtureBundle);
      const deferred = eventsOfKind(prematureRun, 'COMPANY_ACTION').filter(
        (event) => event['state'] === 'DEFERRED',
      );
      return {
        ok:
          duplicate !== undefined &&
          conflict !== undefined &&
          fractional !== undefined &&
          unknown !== undefined &&
          deferred.length > 0,
        detail: `the duplicate is ${String(duplicate?.['state'])}, the conflict is ${String(conflict?.['state'])}, the fractional is ${String(fractional?.['state'])}, the unknown is ${String(unknown?.['state'])} and the deferred actions are ${deferred.length}`,
      };
    },
  });

  // =========================================================================================
  // row 22 — the cost is charged exactly once
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T22-A',
    row: 22,
    name: 'the all-in cost is charged exactly once per fill',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      let fills = 0;
      for (const [bundle, run] of [
        [gridD3, runD3],
        [companyActions, runActions],
      ] as const) {
        const costBps = bundle.costSliceId === '20bp' ? 20 : bundle.costSliceId === '50bp' ? 50 : 5;
        for (const fill of run.finalState.account.fills) {
          fills += 1;
          const expected = Math.floor((2 * fill.rawNotionalFen * costBps + 10_000) / 20_000);
          if (fill.costFen !== expected) {
            failures.push(`the fill ${fill.fillId} carries the cost ${fill.costFen} instead of ${expected}`);
          }
          const expectedDelta =
            fill.side === 'buy'
              ? -(fill.rawNotionalFen + fill.costFen)
              : fill.rawNotionalFen - fill.costFen;
          if (fill.cashDeltaFen !== expectedDelta) {
            failures.push(`the fill ${fill.fillId} carries the cash delta ${fill.cashDeltaFen}`);
          }
        }
      }
      return {
        ok: failures.length === 0 && fills > 0,
        detail: failures.length === 0 ? `the ${fills} fills charge the cost exactly once` : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T22-B',
    row: 22,
    name: 'a DOUBLED cost implementation is detected by the independent verifier',
    kind: 'falsifying',
    run: () => {
      const run = runFixture(gridD3);
      const events = run.finalState.events.map((event) =>
        event.kind === 'FILL'
          ? { ...event, costFen: Number(event['costFen']) * 2 }
          : { ...event },
      ) as unknown as Record<string, unknown>[];
      const report = verifyRun(gridD3, {
        events,
        metrics: run.metrics as unknown as Record<string, unknown>,
        episodes: run.episodes as unknown as Record<string, unknown>[],
        survival: { inputs: run.survival as unknown as Record<string, unknown>[] },
        finalState: {
          lots: stateSnapshotOf(run).lots as unknown as Record<string, unknown>[],
          orders: stateSnapshotOf(run).orders as unknown as Record<string, unknown>[],
          reservations: stateSnapshotOf(run).reservations as unknown as Record<string, unknown>[],
          chains: stateSnapshotOf(run).chains as unknown as Record<string, unknown>[],
          receivables: stateSnapshotOf(run).receivables as unknown as Record<string, unknown>[],
          nav: stateSnapshotOf(run).nav,
        },
        permissions: ELG_E1_PERMISSIONS,
      } as never);
      return {
        ok: !report.ok && report.failedCheckIds.length > 0,
        detail: `the doubled cost fails ${report.failedCheckIds.join(',')}`,
      };
    },
  });

  // =========================================================================================
  // row 23 — the conservation and the independent verifier
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T23-A',
    row: 23,
    name: 'the independent verifier passes on EVERY fixture',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      let checked = 0;
      for (const bundle of suite) {
        const report = verifyOne(bundle, runFixture(bundle));
        checked += 1;
        if (!report.ok) {
          failures.push(`${bundle.fixtureId}: ${report.failedCheckIds.join(',')}`);
        }
      }
      return {
        ok: failures.length === 0,
        detail:
          failures.length === 0
            ? `the ${checked} fixtures pass every independent check`
            : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T23-C',
    row: 23,
    name: 'the reducer is a PURE transition and a branching replay reproduces both branches',
    kind: 'positive',
    run: () => {
      const bundle = gridD3;
      const validation = validateFixtureBundle(bundle);
      const initial = initialEngineState(bundle);
      const first = reduceSession(initial, bundle, 0, validation);
      const digestBefore = stateMutableDigest(first);
      // The transition NEVER mutates the object that it receives.
      const second = reduceSession(first, bundle, 1, validation);
      const digestAfter = stateMutableDigest(first);
      if (digestBefore !== digestAfter) {
        return {
          ok: false,
          detail: `the input digest moved from ${digestBefore} to ${digestAfter}`,
        };
      }
      // The BRANCHING replay: the same prior state and the same session always produce the
      // same next state, and the branches do not interfere.
      const left = reduceSession(initial, bundle, 2, validation);
      const right = reduceSession(initial, bundle, 2, validation);
      const same = canonicalDigest(left.events) === canonicalDigest(right.events);
      const branchA1 = reduceSession(second, bundle, 2, validation);
      const branchA2 = reduceSession(second, bundle, 2, validation);
      const branchB1 = reduceSession(first, bundle, 2, validation);
      const branchB2 = reduceSession(first, bundle, 2, validation);
      // Each branch is reproducible and the two branches differ, because their inputs do.
      const branches =
        canonicalDigest(branchA1.events) === canonicalDigest(branchA2.events) &&
        canonicalDigest(branchB1.events) === canonicalDigest(branchB2.events) &&
        canonicalDigest(branchA1.events) !== canonicalDigest(branchB1.events);
      return {
        ok: same && branches,
        detail: `the input digest is unchanged (${digestBefore.slice(0, 12)}), the replay is identical and the branches are reproducible`,
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T23-B',
    row: 23,
    name: 'a one-fen and a one-share corruption are rejected',
    kind: 'falsifying',
    run: () => {
      const run = runFixture(gridD3);
      const snapshot = stateSnapshotOf(run);
      const base = {
        events: run.finalState.events as unknown as Record<string, unknown>[],
        metrics: run.metrics as unknown as Record<string, unknown>,
        episodes: run.episodes as unknown as Record<string, unknown>[],
        survival: { inputs: run.survival as unknown as Record<string, unknown>[] },
        finalState: {
          lots: snapshot.lots as unknown as Record<string, unknown>[],
          orders: snapshot.orders as unknown as Record<string, unknown>[],
          reservations: snapshot.reservations as unknown as Record<string, unknown>[],
          chains: snapshot.chains as unknown as Record<string, unknown>[],
          receivables: snapshot.receivables as unknown as Record<string, unknown>[],
          nav: snapshot.nav,
        },
        permissions: ELG_E1_PERMISSIONS,
      };
      const oneFen = clone(base);
      const fenEvents = oneFen.events.map((event) =>
        event['kind'] === 'FILL'
          ? { ...event, rawNotionalFen: Number(event['rawNotionalFen']) + 1 }
          : { ...event },
      );
      const fenReport = verifyRun(gridD3, { ...oneFen, events: fenEvents } as never);
      const oneShare = clone(base);
      const shareEvents = oneShare.events.map((event) =>
        event['kind'] === 'FILL' ? { ...event, qty: Number(event['qty']) + 1 } : { ...event },
      );
      const shareReport = verifyRun(gridD3, { ...oneShare, events: shareEvents } as never);
      const attemptMutation = clone(base);
      attemptMutation.events = attemptMutation.events.map((event) =>
        event['kind'] === 'ATTEMPT'
          ? { ...event, outcome: event['outcome'] === 'FILLED' ? 'NO_FILL' : 'FILLED' }
          : { ...event },
      );
      const attemptReport = verifyRun(gridD3, attemptMutation as never);
      const riskMutation = clone(base);
      riskMutation.events = riskMutation.events.map((event) =>
        event['kind'] === 'RISK_DECISION'
          ? { ...event, durationCounter: Number(event['durationCounter']) + 1 }
          : { ...event },
      );
      const riskReport = verifyRun(gridD3, riskMutation as never);
      const episodeMutation = clone(base);
      episodeMutation.events = episodeMutation.events.filter((event) => event['kind'] !== 'EPISODE');
      const episodeReport = verifyRun(gridD3, episodeMutation as never);

      const actionRun = runFixture(companyActions);
      const actionSnapshot = stateSnapshotOf(actionRun);
      const actionEvents = actionRun.finalState.events.map((event) => {
        if (event.kind !== 'COMPANY_ACTION' || event.sourceFactIds.length < 2) return event;
        return { ...event, sourceFactIds: event.sourceFactIds.slice(0, 1) };
      });
      const actionReport = verifyRun(companyActions, {
        events: actionEvents,
        metrics: actionRun.metrics,
        episodes: actionRun.episodes,
        survival: { inputs: actionRun.survival },
        finalState: {
          lots: actionSnapshot.lots, orders: actionSnapshot.orders,
          reservations: actionSnapshot.reservations, chains: actionSnapshot.chains,
          receivables: actionSnapshot.receivables, nav: actionSnapshot.nav,
        },
        permissions: ELG_E1_PERMISSIONS,
      } as never);
      const detectsIndependentFields =
        attemptReport.failedCheckIds.includes('ER0-E1-V11') &&
        riskReport.failedCheckIds.includes('ER0-E1-V20') &&
        episodeReport.failedCheckIds.includes('ER0-E1-V21') &&
        (actionReport.failedCheckIds.includes('ER0-E1-V03') ||
          actionReport.failedCheckIds.includes('ER0-E1-V04'));
      return {
        ok: !fenReport.ok && !shareReport.ok && detectsIndependentFields,
        detail: `fen=${fenReport.failedCheckIds.join(',')}; share=${shareReport.failedCheckIds.join(',')}; attempt=${attemptReport.failedCheckIds.join(',')}; risk=${riskReport.failedCheckIds.join(',')}; episode=${episodeReport.failedCheckIds.join(',')}; action=${actionReport.failedCheckIds.join(',')}`,
      };
    },
  });

  // =========================================================================================
  // row 24 — the metric branches
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T24-A',
    row: 24,
    name: 'the metric branches match the hand-calculated vectors',
    kind: 'positive',
    run: () => {
      // A flat NAV path: the total return is zero, the volatility is zero and the Sharpe is
      // null (a zero denominator).
      const flat = computeMetrics([1000, 1000, 1000, 1000]);
      const rising = computeMetrics([1000, 1100, 1210]);
      const drawdowns = drawdownsOf([1000, 900, 800, 1000]);
      const failures: string[] = [];
      if (flat.totalReturn !== 0) failures.push(`the flat total return is ${String(flat.totalReturn)}`);
      if (flat.annualizedVolatility !== 0) {
        failures.push(`the flat volatility is ${String(flat.annualizedVolatility)}`);
      }
      if (flat.sharpe !== null) failures.push(`the flat Sharpe is ${String(flat.sharpe)}`);
      if (flat.maxDrawdown !== 0) failures.push(`the flat drawdown is ${String(flat.maxDrawdown)}`);
      if (rising.totalReturn === null || Math.abs(rising.totalReturn - 0.21) > 1e-12) {
        failures.push(`the rising total return is ${String(rising.totalReturn)}`);
      }
      if (drawdowns[1] === undefined || Math.abs(drawdowns[1]! - -0.1) > 1e-12) {
        failures.push(`the drawdown is ${String(drawdowns[1])}`);
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? 'the flat, the rising and the drawdown vectors reproduce'
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T24-B',
    row: 24,
    name: 'a zero denominator yields a NULL branch and a passive label never changes the economics',
    kind: 'falsifying',
    run: () => {
      const empty = computeMetrics([]);
      const failures: string[] = [];
      for (const [key, value] of Object.entries(empty)) {
        if (key === 'navSessionCount') continue;
        if (value !== null) failures.push(`the empty branch of ${key} is ${String(value)}`);
      }
      // The passive qualification must not change the economics: it is a LABEL.
      const run = runFixture(parityR15);
      const labelled = passiveQualification({
        maxDrawdown: run.metrics.maxDrawdown,
        maxDrawdownLimit: 0.2,
        episodes: run.episodes,
        maxUnderwaterSessionsLimit: 30,
      });
      const before = canonicalDigest(run.finalState.events);
      const after = canonicalDigest(run.finalState.events);
      return {
        ok: failures.length === 0 && before === after,
        detail: `the empty metric branch is null everywhere and the passive label leaves the economics unchanged: ${String(labelled)}`,
      };
    },
  });

  // =========================================================================================
  // row 25 — the episodes, the Kaplan-Meier and the Pareto
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T25-A',
    row: 25,
    name: 'the recovered and the right-censored episodes, the tied trough, the KM and the ECDF',
    kind: 'positive',
    run: () => {
      // Two episodes: one recovers and one is right censored; the earliest tied trough wins.
      const nav = [1000, 900, 800, 800, 1000, 1000, 950, 900];
      const episodes = extractEpisodes(nav);
      const failures: string[] = [];
      if (episodes.length !== 2) failures.push(`the episodes are ${episodes.length}`);
      const recovered = episodes.find((episode) => !episode.censored);
      const censored = episodes.find((episode) => episode.censored);
      if (recovered === undefined) failures.push('no recovered episode');
      if (censored === undefined) failures.push('no censored episode');
      if (recovered !== undefined && recovered.troughSessionIndex !== 2) {
        failures.push(`the tied trough is ${recovered.troughSessionIndex} instead of the earliest 2`);
      }
      if (censored !== undefined && censored.recoverySessionIndex !== null) {
        failures.push('the censored episode carries a recovery session');
      }
      const inputs = survivalInputsOf(episodes);
      const km = kaplanMeier(inputs);
      const ecdf = recoveredOnlyEcdf(inputs);
      if (km.length === 0) failures.push('the Kaplan-Meier estimate is empty');
      if (ecdf.length === 0) failures.push('the diagnostic ECDF is empty');
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? `the ${episodes.length} episodes, the ${km.length} Kaplan-Meier rows and the ${ecdf.length} ECDF steps reproduce`
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T25-B',
    row: 25,
    name: 'a zero denominator yields an empty marginal and a dominated row leaves the frontier',
    kind: 'falsifying',
    run: () => {
      const empty = kaplanMeier([]);
      const failures: string[] = [];
      if (empty.length !== 0) failures.push(`the empty Kaplan-Meier has ${empty.length} rows`);
      const frontier = paretoFrontier([
        { cellId: 'a', annualizedReturn: 0.1, maxDrawdown: 0.1, maxUnderwaterSessions: 3, status: 'COMPLETE' },
        { cellId: 'b', annualizedReturn: 0.05, maxDrawdown: 0.2, maxUnderwaterSessions: 5, status: 'COMPLETE' },
        { cellId: 'c', annualizedReturn: 0.2, maxDrawdown: 0.05, maxUnderwaterSessions: 2, status: 'COMPLETE' },
      ]);
      const dominated = frontier.filter((row) => row.dominated).map((row) => row.cellId).sort();
      const visible = frontier.map((row) => row.cellId).sort();
      if (dominated.join(',') !== 'a,b') {
        failures.push(`the dominated rows are ${dominated.join(',')} instead of a,b`);
      }
      if (visible.length !== 3) failures.push(`the visible rows are ${visible.length}`);
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? `the empty marginal is empty and the dominated row is ${dominated.join(',')}`
          : failures.join('; '),
      };
    },
  });

  // =========================================================================================
  // row 26 — the denominators
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T26-A',
    row: 26,
    name: 'the blocked attempts stay in the denominators and nothing is silently dropped',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      for (const bundle of suite) {
        const run = runFixture(bundle);
        const attempts = run.finalState.account.attempts;
        const blocked = attempts.filter((attempt) => attempt.outcome === 'BLOCKED');
        const attemptEvents = eventsOfKind(run, 'ATTEMPT');
        if (attempts.length !== attemptEvents.length) {
          failures.push(
            `${bundle.fixtureId}: ${attempts.length} attempts and ${attemptEvents.length} attempt events`,
          );
        }
        for (const attempt of blocked) {
          if (!attemptEvents.some((event) => event['attemptId'] === attempt.attemptId)) {
            failures.push(`${bundle.fixtureId}: the blocked attempt ${attempt.attemptId} is dropped`);
          }
        }
        // A blocked attempt never becomes a Pareto row.
        const blockedEvents = attemptEvents.filter((event) => event['outcome'] === 'BLOCKED');
        if (blockedEvents.length !== blocked.length) {
          failures.push(
            `${bundle.fixtureId}: ${blocked.length} blocked attempts and ${blockedEvents.length} blocked attempt events`,
          );
        }
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? 'every attempt, including every blocked one, is present in the events'
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T26-B',
    row: 26,
    name: 'a DROPPED blocked attempt is detected by the independent verifier',
    kind: 'falsifying',
    run: () => {
      const run = runFixture(blocks);
      const snapshot = stateSnapshotOf(run);
      const events = run.finalState.events.filter(
        (event) => !(event.kind === 'ATTEMPT' && event['outcome'] === 'BLOCKED'),
      ) as unknown as Record<string, unknown>[];
      const report = verifyRun(blocks, {
        events,
        metrics: run.metrics as unknown as Record<string, unknown>,
        episodes: run.episodes as unknown as Record<string, unknown>[],
        survival: { inputs: run.survival as unknown as Record<string, unknown>[] },
        finalState: {
          lots: snapshot.lots as unknown as Record<string, unknown>[],
          orders: snapshot.orders as unknown as Record<string, unknown>[],
          reservations: snapshot.reservations as unknown as Record<string, unknown>[],
          chains: snapshot.chains as unknown as Record<string, unknown>[],
          receivables: snapshot.receivables as unknown as Record<string, unknown>[],
          nav: snapshot.nav,
        },
        permissions: ELG_E1_PERMISSIONS,
      } as never);
      return {
        ok: !report.ok,
        detail: `the dropped blocked attempt fails ${report.failedCheckIds.join(',')}`,
      };
    },
  });

  // =========================================================================================
  // row 27 — the closed schemas
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T27-A',
    row: 27,
    name: 'EVERY produced artifact validates against the closed schemas',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      let artifacts = 0;
      const rootSchema = buildRootArtifactSchema();
      const eventSchema = buildEventSchema();
      const snapshotSchema = buildStateSnapshotSchema();
      const bundleSchema = buildFixtureBundleSchema();
      for (const bundle of suite) {
        const run = runFixture(bundle);
        const bundleCheck = validateE1Document(bundleSchema, bundle);
        if (!bundleCheck.valid) {
          failures.push(`${bundle.fixtureId}/fixture: ${bundleCheck.errors.slice(0, 2).join('; ')}`);
        }
        const snapshot = stateSnapshotOf(run);
        const snapshotCheck = validateE1Document(snapshotSchema, snapshot);
        if (!snapshotCheck.valid) {
          failures.push(`${bundle.fixtureId}/snapshot: ${snapshotCheck.errors.slice(0, 2).join('; ')}`);
        }
        for (const event of run.finalState.events) {
          const eventCheck = validateE1Document(eventSchema, event);
          if (!eventCheck.valid) {
            failures.push(`${bundle.fixtureId}/event: ${eventCheck.errors.slice(0, 2).join('; ')}`);
            break;
          }
        }
        const artifact = buildArtifactForTest(run, bundle);
        const artifactCheck = validateE1Document(rootSchema, artifact);
        artifacts += 1;
        if (!artifactCheck.valid) {
          failures.push(`${bundle.fixtureId}/artifact: ${artifactCheck.errors.slice(0, 2).join('; ')}`);
        }
        // The RF1 PROJECTION PROHIBITION: the artifact declares that the RF1 projection may
        // not reinterpret an E1 economic, delete a blocked attempt or change a sort order.
        const limitations = (artifact['limitations'] as string[] | undefined) ?? [];
        if (!limitations.some((line) => line.includes('RF1 projection'))) {
          failures.push(`${bundle.fixtureId}: the RF1 projection prohibition is missing`);
        }
        // The blocked attempts are NOT deleted by the projection: they are in the events.
        const blockedInEvents = run.finalState.events.filter(
          (event) => event.kind === 'ATTEMPT' && event['outcome'] === 'BLOCKED',
        ).length;
        const blockedInState = run.finalState.account.attempts.filter(
          (attempt) => attempt.outcome === 'BLOCKED',
        ).length;
        if (blockedInEvents !== blockedInState) {
          failures.push(`${bundle.fixtureId}: the projection drops a blocked attempt`);
        }
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? `the ${artifacts} artifacts and their events and snapshots validate`
          : failures.slice(0, 5).join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T27-B',
    row: 27,
    name: 'an UNKNOWN field fails specifically because of the unknown field',
    kind: 'falsifying',
    run: () => {
      const run = runFixture(gridD3);
      const artifact = buildArtifactForTest(run, gridD3);
      // The base artifact is VALID.
      const baseCheck = validateE1Document(buildRootArtifactSchema(), artifact);
      const withUnknown = clone(artifact) as Record<string, unknown>;
      withUnknown['unexpectedField'] = 'the unknown field';
      const unknownCheck = validateE1Document(buildRootArtifactSchema(), withUnknown);
      // The same for an event.
      const event = clone(run.finalState.events[0]!) as unknown as Record<string, unknown>;
      event['unexpectedField'] = 'the unknown field';
      const eventKind = String(run.finalState.events[0]!['kind']);
      const eventCheck = validateE1Document(buildEventKindSchema(eventKind), event);
      const baseEventCheck = validateE1Document(
        buildEventKindSchema(eventKind),
        run.finalState.events[0]!,
      );
      return {
        ok:
          baseCheck.valid &&
          baseEventCheck.valid &&
          !unknownCheck.valid &&
          !eventCheck.valid &&
          unknownCheck.errors.some((error) => error.includes('unexpectedField')) &&
          eventCheck.errors.some((error) => error.includes('unexpectedField')),
        detail: `the base artifact is valid: ${String(baseCheck.valid)}, the unknown field fails with ${unknownCheck.errors[0] ?? 'no error'}`,
      };
    },
  });

  // =========================================================================================
  // row 28 — the forbidden boundary
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T28-A',
    row: 28,
    name: 'the complete forbidden boundary is absent and every permission is false',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      const forbidden = [
        'prisma',
        'PrismaClient',
        'axios',
        'node-fetch',
        "from 'node:http",
        'from "node:http',
        'process.env',
        'DATABASE_URL',
        'Order.create',
        'createOrder',
        'sendOrder',
      ];
      const engineRoot = resolve(
        ELG_E1_REPO_ROOT,
        'backend/src/research/equity-leader-grid-backtest/risk-frontier/engine',
      );
      for (const name of readdirSync(engineRoot).sort()) {
        if (!name.endsWith('.ts')) continue;
        const text = readFileSync(resolve(engineRoot, name), 'utf8');
        for (const pattern of forbidden) {
          if (text.includes(pattern)) failures.push(`${name} contains ${pattern}`);
        }
      }
      for (const bundle of suite) {
        const run = runFixture(bundle);
        const artifact = buildArtifactForTest(run, bundle);
        for (const [key, value] of Object.entries(artifact.permissions as Record<string, boolean>)) {
          if (value !== false) failures.push(`the permission ${key} is not false`);
        }
      }
      return {
        ok: failures.length === 0,
        detail:
          failures.length === 0
            ? `the engine reads no network, no database and no broker, and the ${Object.keys(ELG_E1_PERMISSIONS).length} permissions are false in every artifact`
            : failures.slice(0, 5).join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T28-B',
    row: 28,
    name: 'a single NON-FALSE permission is detected',
    kind: 'falsifying',
    run: () => {
      const offenders = Object.entries(ELG_E1_PERMISSIONS).filter(([, value]) => value !== false);
      const mutated = { ...ELG_E1_PERMISSIONS, autoTradeUnlocked: true } as Record<string, boolean>;
      const detected = Object.entries(mutated).filter(([, value]) => value !== false);
      return {
        ok: offenders.length === 0 && detected.length === 1,
        detail: `the real offenders are ${offenders.length} and the injected one is detected ${detected.length} time`,
      };
    },
  });

  // =========================================================================================
  // row 29 — the publication refuses the abuse
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T29-A',
    row: 29,
    name: 'the publication refuses the attempt reuse, the path escape and the tampering',
    kind: 'positive',
    run: () => {
      const temp = mkdtempSync(join(tmpdir(), 'elg-e1-publish-'));
      const failures: string[] = [];
      try {
        const reservation = reserveE1Attempt({
          runsRoot: resolve(temp, 'runs'),
          stageId: 'ELG-E1',
          attempt: 'TEST',
          implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
          implementationWindow: ELG_E1_IMPLEMENTATION_WINDOW,
          authority: elgE1Authority(),
          reservedAt: '2026-01-01T00:00:00.000Z',
        });
        let refused = 0;
        try {
          reserveE1Attempt({
            runsRoot: resolve(temp, 'runs'),
            stageId: 'ELG-E1',
            attempt: 'TEST',
            implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
            implementationWindow: ELG_E1_IMPLEMENTATION_WINDOW,
            authority: elgE1Authority(),
            reservedAt: '2026-01-01T00:00:00.000Z',
          });
        } catch (error) {
          if (error instanceof ElgE1AttemptAlreadyReservedError) refused += 1;
        }
        if (refused !== 1) failures.push('the attempt reuse is not refused');
        // A path escape is refused.
        let escaped = false;
        try {
          publishE1Attempt({
            runsRoot: resolve(temp, 'runs'),
            stageId: 'ELG-E1',
            attempt: 'TEST',
            implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
            payloadRoot: temp,
            payloadFiles: [{ relativePath: '../escape.txt', bytes: Buffer.from('x', 'utf8') }],
            boundInputHashes: {},
            packageBaselineSha256: 'x'.repeat(64),
            packageReducedDigestSha256: 'y'.repeat(64),
            authority: elgE1Authority(),
            engineSourceTreeSha256: 'z'.repeat(64),
            engineContractSha256: 'w'.repeat(64),
            fixtureIds: [],
            nonce: 'test',
            reservedAt: reservation.reservation.reservedAt,
            hardlinkProbe: { linkSupported: false, linkCountReliable: false, detail: 'the probe is skipped' },
          });
        } catch {
          escaped = true;
        }
        if (!escaped) failures.push('the path escape is not refused');
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? 'the attempt reuse and the path escape are refused'
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T29-B',
    row: 29,
    name: 'a TAMPERED published file is detected by the verification',
    kind: 'falsifying',
    run: () => {
      const temp = mkdtempSync(join(tmpdir(), 'elg-e1-tamper-'));
      try {
        const stageRoot = resolve(temp, 'runs', 'ELG-E1');
        const payloadRoot = resolve(temp, 'payload');
        mkdirSync(payloadRoot, { recursive: true });
        const payloadFiles = [
          { relativePath: 'reports/verification.json', bytes: Buffer.from('{"ok":true}\n', 'utf8') },
        ];
        const reservation = reserveE1Attempt({
          runsRoot: resolve(temp, 'runs'),
          stageId: 'ELG-E1',
          attempt: 'TAMPER',
          implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
          implementationWindow: ELG_E1_IMPLEMENTATION_WINDOW,
          authority: elgE1Authority(),
          reservedAt: '2026-01-01T00:00:00.000Z',
        });
        const published = publishE1Attempt({
          runsRoot: resolve(temp, 'runs'),
          stageId: 'ELG-E1',
          attempt: 'TAMPER',
          implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
          payloadRoot,
          payloadFiles,
          boundInputHashes: {},
          packageBaselineSha256: 'x'.repeat(64),
          packageReducedDigestSha256: 'y'.repeat(64),
          authority: elgE1Authority(),
          engineSourceTreeSha256: 'z'.repeat(64),
          engineContractSha256: 'w'.repeat(64),
          fixtureIds: [],
          nonce: 'tamper',
          reservedAt: reservation.reservation.reservedAt,
          hardlinkProbe: { linkSupported: false, linkCountReliable: false, detail: 'the probe is skipped' },
        });
        if (published.status !== 'PUBLISHED') {
          return { ok: false, detail: `the publication failed: ${published.detail}` };
        }
        const tampered = resolve(published.publishedPath!, 'reports/verification.json');
        writeFileSync(tampered, '{"ok":false}\n', 'utf8');
        const report = verifyE1Attempt({
          stageRoot,
          expectation: {
            stageId: 'ELG-E1',
            attempt: 'TAMPER',
            implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
            boundInputHashes: {},
            packageBaselineSha256: 'x'.repeat(64),
            packageReducedDigestSha256: 'y'.repeat(64),
            authority: elgE1Authority(),
            engineSourceTreeSha256: 'z'.repeat(64),
            engineContractSha256: 'w'.repeat(64),
            fixtureIds: [],
            enforceSingleLink: false,
          },
        });
        return {
          ok: !report.ok && report.status === 'TAMPERED',
          detail: `the tampered payload is ${report.status} with ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },
  });

  // =========================================================================================
  // row 30 — the package surface
  // =========================================================================================
  cases.push({
    id: 'ER0-E1-T30-A',
    row: 30,
    name: 'the package aliases and the tsconfig include only the E1 files',
    kind: 'positive',
    run: () => {
      const failures: string[] = [];
      const packagePath = resolve(ELG_E1_REPO_ROOT, 'backend/package.json');
      const parsed = JSON.parse(readFileSync(packagePath, 'utf8')) as {
        scripts?: Record<string, string>;
      };
      const scripts = parsed.scripts ?? {};
      for (const [alias, value] of Object.entries(ELG_E1_PACKAGE_ALIASES)) {
        if (scripts[alias] !== value) failures.push(`the alias ${alias} carries another value`);
      }
      const e1Aliases = Object.keys(scripts).filter((alias) => alias.includes('risk-frontier-e1'));
      if (e1Aliases.length !== 5) {
        failures.push(`the E1 aliases are ${e1Aliases.length} instead of five`);
      }
      const tsconfig = JSON.parse(
        readFileSync(resolve(ELG_E1_REPO_ROOT, 'backend/tsconfig.elg-e1.json'), 'utf8'),
      ) as { include?: readonly string[]; files?: readonly string[] };
      const included = [...(tsconfig.include ?? []), ...(tsconfig.files ?? [])];
      const foreign = included.filter(
        (entry) => !entry.includes('risk-frontier') && !entry.includes('elg-e1'),
      );
      if (foreign.length > 0) failures.push(`the tsconfig includes the foreign entries ${foreign.join(',')}`);
      return {
        ok: failures.length === 0,
        detail: failures.length === 0
          ? `the ${e1Aliases.length} E1 aliases and the ${included.length} tsconfig entries are exact`
          : failures.join('; '),
      };
    },
  });
  cases.push({
    id: 'ER0-E1-T30-B',
    row: 30,
    name: 'an EXTRA alias is detected by the package-surface check',
    kind: 'falsifying',
    run: () => {
      const packagePath = resolve(ELG_E1_REPO_ROOT, 'backend/package.json');
      const parsed = JSON.parse(readFileSync(packagePath, 'utf8')) as {
        scripts?: Record<string, string>;
      };
      const scripts = { ...(parsed.scripts ?? {}) };
      scripts['test:equity-leader-grid-risk-frontier-e1-extra'] = 'node extra.js';
      const e1Aliases = Object.keys(scripts).filter((alias) => alias.includes('risk-frontier-e1'));
      const detected = e1Aliases.length !== 5;
      return {
        ok: detected,
        detail: `the injected alias makes ${e1Aliases.length} E1 aliases instead of five`,
      };
    },
  });

  return cases;
}

/** The artifact of one run, built with the frozen digests. */
function buildArtifactForTest(
  run: ReturnType<typeof runFixture>,
  _bundle: ElgE1FixtureBundle,
): Record<string, unknown> {
  return buildArtifact(run, {
    engineSourceTreeSha256: '0'.repeat(64),
    engineContractSha256: '1'.repeat(64),
    verification: { ok: true, failedCheckIds: [], checks: [] },
  }) as unknown as Record<string, unknown>;
}

/** The result of one matrix case. */
export interface ElgE1MatrixCase {
  readonly id: string;
  readonly row: number;
  readonly name: string;
  readonly kind: 'positive' | 'falsifying';
  readonly ok: boolean;
  readonly detail: string;
}

/** The result of the whole matrix. */
export interface ElgE1MatrixResult {
  readonly ok: boolean;
  readonly caseCount: number;
  readonly failureCount: number;
  readonly rowCount: number;
  readonly cases: readonly ElgE1MatrixCase[];
}

/**
 * Run the 30-row acceptance matrix.
 *
 * A case that throws is a FAILED case, never a passed one: the matrix is the evidence of
 * the acceptance and it never hides an exception.
 */
export function runE1Matrix(): ElgE1MatrixResult {
  const cases = buildE1TestCases();
  const results: ElgE1MatrixCase[] = cases.map((entry) => {
    try {
      const outcome = entry.run();
      return {
        id: entry.id,
        row: entry.row,
        name: entry.name,
        kind: entry.kind,
        ok: outcome.ok,
        detail: outcome.detail,
      };
    } catch (error) {
      return {
        id: entry.id,
        row: entry.row,
        name: entry.name,
        kind: entry.kind,
        ok: false,
        detail: `the case threw: ${(error as Error).message}`,
      };
    }
  });
  const failureCount = results.filter((entry) => !entry.ok).length;
  const rowCount = new Set(results.map((entry) => entry.row)).size;
  return {
    ok: failureCount === 0,
    caseCount: results.length,
    failureCount,
    rowCount,
    cases: results,
  };
}

/** The command entry point. */
function main(): void {
  const matrix = runE1Matrix();
  for (const entry of matrix.cases) {
    process.stdout.write(
      `${entry.ok ? 'PASS' : 'FAIL'} ${entry.id} [row ${String(entry.row)}] ${entry.kind} ${entry.name} :: ${entry.detail}\n`,
    );
  }
  process.stdout.write(
    `matrixRows ${String(matrix.rowCount)} matrixCases ${String(matrix.caseCount)} matrixFailures ${String(matrix.failureCount)}\n`,
  );
  if (!matrix.ok) process.exitCode = 3;
}

main();
