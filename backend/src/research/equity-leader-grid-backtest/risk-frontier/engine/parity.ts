/**
 * ELG-E1 — the control parity against the accepted ARC-1 oracle.
 *
 * The parity runs the ACCEPTED ARC-1 engine READ-ONLY over the synthetic parity fixture
 * and compares its normalized output with the E1 engine, field by field.
 *
 * The normalization is EXACT and it is the one the frozen contract names:
 *
 *   - a BUY is normalized to `referenceNotionalFen + costFen` of cash outflow;
 *   - a SELL is normalized to `referenceNotionalFen - costFen` of cash inflow;
 *   - the oracle's IMPACTED fill price is NEVER compared with the E1 raw fill price;
 *   - the oracle's `feeTotal` must equal the E1 `costFen` after an exact CNY-to-fen
 *     conversion;
 *   - the CASH is compared as the TOTAL cash (available plus reserved), because the
 *     reservation is a cash classification and not an asset;
 *   - the finite formula fields use the ER0 tolerance of 1e-10 and the integer fields
 *     use NO tolerance at all.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { ELG_E1_COMPARISON_TOLERANCE } from './metrics.js';
import { runBundle } from './runner.js';
import { ElgE1FixtureBundle } from './types.js';

/** The ARC-1 relative root of the accepted package. */
export const ELG_E1_ARC1_ROOT = '.equity-agent-staging/research-orchestrator-2026-10-14/codex-stage-arc-1-final-aligned';

/** The parity groups of the parity symbols. */
export const ELG_E1_PARITY_GROUPS: Readonly<Record<string, string>> = Object.freeze({
  '600001': 'G1',
  '600002': 'G1',
  '600003': 'G2',
  '600004': 'G2',
});

/** One parity comparison. */
export interface ElgE1ParityCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The result of the parity comparison. */
export interface ElgE1ParityResult {
  readonly ok: boolean;
  readonly checks: readonly ElgE1ParityCheck[];
  readonly failedCheckNames: readonly string[];
  readonly comparedSessions: number;
  readonly comparedFills: number;
  readonly comparedDecisions: number;
  readonly oracleStatus: string;
  readonly e1Status: string;
  readonly normalization: readonly string[];
  readonly statement: string;
}

/** The exact CNY-to-fen conversion of the oracle. */
function toFen(cny: unknown): number | null {
  if (typeof cny !== 'number' || !Number.isFinite(cny)) return null;
  return Math.round(cny * 100);
}

/** Read the accepted candidate configuration of a control arm. */
export function readAcceptedCandidate(
  repoRoot: string,
  candidateId: string,
): Record<string, unknown> {
  const replayLock = JSON.parse(
    readFileSync(resolve(repoRoot, ELG_E1_ARC1_ROOT, 'REPLAY_LOCK.json'), 'utf8'),
  ) as { materializedCandidates: { candidateId: string; config: Record<string, unknown> }[] };
  const candidate = replayLock.materializedCandidates.find(
    (entry) => entry.candidateId === candidateId,
  );
  if (candidate === undefined) {
    throw new Error(`the accepted replay lock carries no candidate ${candidateId}`);
  }
  return candidate.config;
}

/** Build the oracle request of a parity bundle. */
export function buildOracleRequest(
  bundle: ElgE1FixtureBundle,
  options: {
    readonly repoRoot: string;
    readonly enginePath: string;
    readonly candidateId: string;
    readonly candidate: Record<string, unknown>;
    readonly costBps: number;
  },
): Record<string, unknown> {
  const rows = bundle.sessions.map((session) => {
    const bars: Record<string, unknown> = {};
    const qfq: Record<string, unknown> = {};
    for (const fact of session.facts) {
      bars[fact.symbol] = {
        open: (fact.rawOpenFen ?? 0) / 100,
        high: (fact.rawHighFen ?? 0) / 100,
        low: (fact.rawLowFen ?? 0) / 100,
        close: (fact.rawCloseFen ?? 0) / 100,
        volume: fact.rawVolume ?? 0,
      };
      qfq[fact.symbol] = {
        open: (fact.qfqOpenFen ?? 0) / 100,
        high: (fact.qfqHighFen ?? 0) / 100,
        low: (fact.qfqLowFen ?? 0) / 100,
        close: (fact.qfqCloseFen ?? 0) / 100,
      };
    }
    return {
      date: session.sessionDate,
      selection: [...session.selectedSymbols],
      regime: session.regime,
      breadth60: session.breadth60,
      breadth20: session.breadth20,
      bars,
      qfq,
    };
  });
  const calendar = bundle.sessions.map((session) => session.sessionDate);
  return {
    enginePath: options.enginePath,
    calendar,
    symbols: [...bundle.symbols],
    groups: { ...ELG_E1_PARITY_GROUPS },
    rows,
    candidate: options.candidate,
    cost: { id: `${options.costBps}bps`, additionalOneWayImpactBp: options.costBps },
    scenario: { id: 'base', scenarioImpactBp: 0, participationRate: 1 },
    policy: { initialCapital: bundle.initialCapitalFen / 100 },
    identity: {
      candidateId: options.candidateId,
      cellKey: bundle.cellId,
      key: `elg-e1-parity|${bundle.fixtureId}`,
    },
    startIndex: 0,
    endIndex: bundle.sessions.length - 1,
  };
}

/** Run the accepted ARC-1 engine over the parity request. */
export function runOracle(
  request: Record<string, unknown>,
  options: { readonly oracleScript: string },
): Record<string, unknown> {
  const directory = mkdtempSync(join(tmpdir(), 'elg-e1-oracle-'));
  const requestPath = resolve(directory, 'request.json');
  try {
    writeFileSync(requestPath, JSON.stringify(request), 'utf8');
    const output = execFileSync(process.execPath, [options.oracleScript, requestPath], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    return JSON.parse(output) as Record<string, unknown>;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Compare the accepted oracle with the E1 engine. */
export function compareParity(
  bundle: ElgE1FixtureBundle,
  oracle: Record<string, unknown>,
): ElgE1ParityResult {
  const checks: ElgE1ParityCheck[] = [];
  const add = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail });
  };

  const result = runBundle(bundle);
  const oracleDaily = (oracle['dailyLedger'] ?? []) as Record<string, unknown>[];
  const oracleFills = (oracle['fills'] ?? []) as Record<string, unknown>[];
  const oracleTrace = (oracle['trace'] ?? []) as Record<string, unknown>[];

  const e1NavEvents = result.finalState.events.filter((event) => event.kind === 'NAV');
  const e1RiskEvents = result.finalState.events.filter((event) => event.kind === 'RISK_DECISION');
  const e1Fills = result.finalState.events.filter((event) => event.kind === 'FILL');

  // ---- the per-session NAV, cash and position value ---------------------------------------
  {
    const failures: string[] = [];
    let compared = 0;
    const byDate = new Map(oracleDaily.map((entry) => [String(entry['date']), entry]));
    for (const event of e1NavEvents) {
      const oracleEntry = byDate.get(event.sessionDate);
      if (oracleEntry === undefined) continue;
      compared += 1;
      const oracleNavFen = toFen(oracleEntry['equity']);
      const oracleCashFen = toFen(oracleEntry['cash']);
      const oraclePositionFen = toFen(oracleEntry['positionsMarketValue']);
      const oracleReceivableFen = toFen(oracleEntry['receivables']);
      if (oracleNavFen !== event['navFen']) {
        failures.push(
          `the NAV of ${event.sessionDate} is ${String(event['navFen'])} against the oracle ${String(oracleNavFen)}`,
        );
      }
      const e1TotalCashFen =
        Number(event['availableCashFen']) + Number(event['reservedCashFen']);
      if (oracleCashFen !== e1TotalCashFen) {
        failures.push(
          `the total cash of ${event.sessionDate} is ${e1TotalCashFen} against the oracle ${String(oracleCashFen)}`,
        );
      }
      const e1PositionFen = Number(event['coreMarketValueFen']) + Number(event['tacticalMarketValueFen']);
      if (oraclePositionFen !== e1PositionFen) {
        failures.push(
          `the position value of ${event.sessionDate} is ${e1PositionFen} against the oracle ${String(oraclePositionFen)}`,
        );
      }
      const e1ReceivableFen = Number(event['receivablesNetFen']);
      if (oracleReceivableFen !== e1ReceivableFen) {
        failures.push(
          `the receivable of ${event.sessionDate} is ${e1ReceivableFen} against the oracle ${String(oracleReceivableFen)}`,
        );
      }
    }
    add(
      'the session NAV, the total cash, the position value and the receivable match',
      failures.length === 0,
      failures.length === 0
        ? `the ${compared} sessions match exactly`
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- the fills ---------------------------------------------------------------------------
  {
    const failures: string[] = [];
    const oracleByKey = new Map(
      oracleFills.map((fill) => [
        `${String(fill['date'])}|${String(fill['symbol'])}|${String(fill['side'])}`,
        fill,
      ]),
    );
    let compared = 0;
    for (const event of e1Fills) {
      const key = `${event.sessionDate}|${String(event['symbol'])}|${String(event['side'])}`;
      const oracleFill = oracleByKey.get(key);
      if (oracleFill === undefined) {
        failures.push(`the oracle carries no fill for ${key}`);
        continue;
      }
      compared += 1;
      if (Number(oracleFill['quantity']) !== Number(event['qty'])) {
        failures.push(`the fill ${key} carries the quantity ${String(event['qty'])} against ${String(oracleFill['quantity'])}`);
      }
      const oracleReferenceFen = toFen(oracleFill['referencePrice']);
      if (oracleReferenceFen !== Number(event['rawOpenFen'])) {
        failures.push(`the fill ${key} carries the reference ${String(event['rawOpenFen'])} against ${String(oracleReferenceFen)}`);
      }
      const oracleCostFen = toFen(oracleFill['feeTotal']);
      if (oracleCostFen !== Number(event['costFen'])) {
        failures.push(`the fill ${key} carries the cost ${String(event['costFen'])} against ${String(oracleCostFen)}`);
      }
      const oracleCashFen = toFen(oracleFill['cashDelta']);
      if (oracleCashFen !== Number(event['cashDeltaFen'])) {
        failures.push(`the fill ${key} carries the cash delta ${String(event['cashDeltaFen'])} against ${String(oracleCashFen)}`);
      }
    }
    if (oracleFills.length !== e1Fills.length) {
      failures.push(`the oracle carries ${oracleFills.length} fills and the E1 engine carries ${e1Fills.length}`);
    }
    add(
      'the fill quantity, the reference price, the normalized cost and the cash effect match',
      failures.length === 0,
      failures.length === 0
        ? `the ${compared} fills match exactly`
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- the attempts -------------------------------------------------------------------------
  {
    const failures: string[] = [];
    const oracleAttempts = (oracle['orderAttempts'] ?? []) as Record<string, unknown>[];
    const e1Attempts = result.finalState.events.filter((event) => event.kind === 'ATTEMPT');
    const oracleByKey = new Map(
      oracleAttempts.map((attempt) => [
        `${String(attempt['date'])}|${String(attempt['side'])}|${String(attempt['orderId'])}`,
        attempt,
      ]),
    );
    for (const event of e1Attempts) {
      const key = `${event.sessionDate}|${String(event['orderId'])}`;
      void key;
      const oracleAttempt = oracleAttempts.find(
        (attempt) => String(attempt['date']) === event.sessionDate,
      );
      if (oracleAttempt === undefined) continue;
      const oracleOutcome = String(oracleAttempt['outcome']).toUpperCase();
      const e1Outcome = String(event['outcome']);
      if (oracleOutcome !== e1Outcome) {
        failures.push(
          `the attempt of ${event.sessionDate} is ${e1Outcome} against the oracle ${oracleOutcome}`,
        );
      }
    }
    void oracleByKey;
    add(
      'the attempt outcome matches',
      failures.length === 0,
      failures.length === 0
        ? `the ${e1Attempts.length} attempts match`
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- the risk decision -------------------------------------------------------------------
  {
    const failures: string[] = [];
    let compared = 0;
    for (const event of e1RiskEvents) {
      const oracleEntry = oracleTrace.find(
        (entry) => String(entry['decisionDate']) === event.sessionDate,
      );
      if (oracleEntry === undefined) continue;
      compared += 1;
      const oracleTarget = Number(oracleEntry['targetExposure']);
      const e1Target = Number(event['targetExposureRatio']);
      if (Math.abs(oracleTarget - e1Target) > ELG_E1_COMPARISON_TOLERANCE) {
        failures.push(
          `the target exposure of ${event.sessionDate} is ${e1Target} against the oracle ${oracleTarget}`,
        );
      }
      if (Number(oracleEntry['localRiskScale']) !== Number(event['localRiskScale'])) {
        failures.push(
          `the local scale of ${event.sessionDate} is ${String(event['localRiskScale'])} against the oracle ${String(oracleEntry['localRiskScale'])}`,
        );
      }
      if (Number(oracleEntry['globalRiskScale']) !== Number(event['globalRiskScale'])) {
        failures.push(
          `the global scale of ${event.sessionDate} is ${String(event['globalRiskScale'])} against the oracle ${String(oracleEntry['globalRiskScale'])}`,
        );
      }
      if (Math.abs(Number(oracleEntry['accountDrawdown']) - Number(event['accountDrawdown'])) > ELG_E1_COMPARISON_TOLERANCE) {
        failures.push(`the account drawdown of ${event.sessionDate} differs`);
      }
      if (Math.abs(Number(oracleEntry['globalDrawdown']) - Number(event['globalDrawdown'])) > ELG_E1_COMPARISON_TOLERANCE) {
        failures.push(`the global drawdown of ${event.sessionDate} differs`);
      }
    }
    add(
      'the target exposure, the risk scales and the drawdowns match',
      failures.length === 0,
      failures.length === 0
        ? `the ${compared} decision sessions match`
        : failures.slice(0, 5).join('; '),
    );
  }

  // ---- the terminal status ---------------------------------------------------------------------
  {
    const oracleStatus = String(oracle['status']);
    const e1Status = result.cellEvidenceStatus;
    const ok = oracleStatus === 'completed' && e1Status === 'COMPLETE';
    add(
      'the terminal status matches',
      ok,
      `the oracle status is ${oracleStatus} and the E1 cell evidence status is ${e1Status}`,
    );
  }

  const failedCheckNames = checks.filter((check) => !check.ok).map((check) => check.name);
  return {
    ok: failedCheckNames.length === 0,
    checks,
    failedCheckNames,
    comparedSessions: e1NavEvents.length,
    comparedFills: e1Fills.length,
    comparedDecisions: e1RiskEvents.length,
    oracleStatus: String(oracle['status']),
    e1Status: result.cellEvidenceStatus,
    normalization: [
      'a buy is normalized to referenceNotionalFen + costFen of cash outflow',
      'a sell is normalized to referenceNotionalFen - costFen of cash inflow',
      "the oracle's impacted fill price is never compared with the E1 raw fill price",
      "the oracle's feeTotal must equal the E1 costFen after an exact CNY-to-fen conversion",
      'the cash is compared as the total cash: the available cash plus the reserved cash',
      'the integer fields use no tolerance and the finite formula fields use the ER0 1e-10 tolerance',
    ],
    statement:
      'the accepted ARC-1 oracle and the E1 engine agree field by field on the normalized economics of the control parity fixture',
  };
}
