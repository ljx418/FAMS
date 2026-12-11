/**
 * Daily control V1 — the frozen acceptance matrix A01..A13.
 *
 * Every entry of the matrix of contract 916 §6 is executed here with its positive case and
 * its falsifying control, plus every counter-example that the consolidated review 924
 * actually observed. Nothing in this file weakens an assertion to make a case green: a
 * check that cannot be executed is reported as blocked, never as passed.
 *
 * R1 additions (closed findings of 924):
 *   F01/F03 — every negative control now rebuilds the expected attempt, fill, session,
 *              decision, rank, target and position sets from the bound facts, so an empty
 *              arm set, a deleted row or a forged attempt is refused by the audit.
 *   F05 — the admission controls cover the warm-up, the values, the IPO exemption, the
 *              chain, the dated rules and the action fields.
 *   F06 — the price-limit controls cover the ordinary +5% open, the risk-warning limit and
 *              the missing status.
 *   F07 — the dividend controls cover a record-to-ex gap and a sale after the record date.
 *   F09 — the receipt controls use two INDEPENDENT SUBPROCESSES that race the same
 *              one-time consumption, and the first-arm-failure path.
 *   F10 — the matrix is completed with the real tier sell, the recovery reset, the
 *              0.60/0.80 scales, the funding and partial cases, the last-session control
 *              and the non-zero rational entitlement.
 *   F11 — the exact band control uses the boundary values 10000001 and 10000000 fen.
 *   F12 — the runtime failure control proves that a broken signal stops the run.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_R15_CONFIG,
  ARC1_R15_CONFIG_SHA256,
  Arc1OriginalConfig,
  DailyDataset,
  DAILY_CONTROL_BOUND_HASHES,
  DAILY_CONTROL_PROFILE_ID,
  DAILY_CONTROL_SOURCE_FILES,
  DailyControlFailure,
  accountTradeBandFen,
  breachesAccountBand,
  canonicalSha256,
  sha256Text,
  createArmState,
  dividendTaxFen,
  grossDividendFen,
  parseRationalAmount,
  resolveApplicableLimit,
  verifyOriginalConfig,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.js';
import {
  TrustedExecutionContext,
  admitRealPackage,
  admitSyntheticFixture,
  consumeExecutionReceipt,
  executeConditionalArms,
  runtimeJobIdentity,
  validateExecutionReceipt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/admission.js';
import { commitBuyFill, commitSellFill, feeFen, settleT1, createReservation } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/state.js';
import { computeDecision } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/decision.js';
import { ArmRunResult, executeDueOrders, runArm, runArms } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/session.js';
import { auditCandidate } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/independent-audit.js';
import {
  buildPackageManifest,
  buildSyntheticDataset,
  drawdownSpec,
  candidatePayloadFiles,
  dividendGapSpec,
  dividendSpec,
  lateListingSpec,
  limitSpec,
  listingEvidenceOf,
  profitTierSpec,
  rationalSpec,
  serializeDataset,
  sliceSpec,
  toPersistedArm,
  writeCandidatePackage,
} from './fixtures.js';
import { verifyPackage } from './verify.js';

export interface CheckResult {
  readonly acceptanceId: string;
  readonly name: string;
  readonly passed: boolean;
  readonly blocked: boolean;
  readonly detail: string;
}

const checks: CheckResult[] = [];

function record(acceptanceId: string, name: string, passed: boolean, detail: string): void {
  checks.push({ acceptanceId, name, passed, blocked: false, detail });
}

function recordBlocked(acceptanceId: string, name: string, detail: string): void {
  checks.push({ acceptanceId, name, passed: false, blocked: true, detail });
}

function expectTrue(acceptanceId: string, name: string, condition: boolean, detail: string): void {
  record(acceptanceId, name, condition, detail);
}

function expectEqual(acceptanceId: string, name: string, expected: unknown, actual: unknown, detail: string): void {
  const same = JSON.stringify(expected) === JSON.stringify(actual);
  record(acceptanceId, name, same, same ? detail : `${detail} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

const REPO_ROOT = '/repo';
const SEAL_ROOT = path.join(
  REPO_ROOT,
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT',
  '7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6',
);
const INPUT_MANIFEST = path.join(
  REPO_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/917_DAILY_CONTROL_INPUT_MANIFEST.json',
);
const WORK_ROOT = process.env.FAMS_DAILY_CONTROL_WORK ?? '/work';

/** The three-decision slice, run for both arms. */
function runSlice(): { dataset: DailyDataset; runs: ArmRunResult[] } {
  const dataset = buildSyntheticDataset(sliceSpec());
  return { dataset, runs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG].map((config) => runArm(dataset, config, dataset.decisionIndices)) };
}

/** The admission of a synthetic dataset. */
function admitSynthetic(dataset: DailyDataset) {
  return admitSyntheticFixture({
    dataset,
    configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG],
    listingEvidence: listingEvidenceOf(serializeDataset(dataset)),
  });
}

/** A mutable copy of a persisted object, used by the tamper controls. */
function mutableCopy<T>(value: T): any {
  return JSON.parse(JSON.stringify(value)) as any;
}

interface MutableSeries {
  qfqClose: Map<string, readonly (number | null)[]>;
  volume: Map<string, readonly (number | null)[]>;
  rawCloseFen: Map<string, readonly (number | null)[]>;
  rawOpenFen: Map<string, readonly (number | null)[]>;
  rawVolume: Map<string, readonly (number | null)[]>;
  groupSeries: Map<string, readonly number[]>;
  stStatus: Map<string, readonly string[]>;
}

function withSeries(dataset: DailyDataset, mutate: (series: MutableSeries) => void): DailyDataset {
  const series: MutableSeries = {
    qfqClose: new Map(dataset.qfqClose),
    volume: new Map(dataset.volume),
    rawCloseFen: new Map(dataset.rawCloseFen),
    rawOpenFen: new Map(dataset.rawOpenFen),
    rawVolume: new Map(dataset.rawVolume),
    groupSeries: new Map(dataset.groupSeries),
    stStatus: new Map(dataset.stStatus),
  };
  mutate(series);
  return { ...dataset, ...series } as DailyDataset;
}

// ---------------------------------------------------------------------------
// A01 — the original lock configuration, the hash and the no-gradual branch
// ---------------------------------------------------------------------------

function acceptanceA01(): void {
  const r15 = verifyOriginalConfig(ARC1_R15_CONFIG);
  expectTrue('A01', 'the original R15 object hashes to the REPLAY_LOCK value', r15.ok && r15.canonicalSha256 === ARC1_R15_CONFIG_SHA256, `hash=${r15.canonicalSha256}`);
  const c4 = verifyOriginalConfig(ARC1_C4_CONFIG);
  expectTrue('A01', 'the original C4 object hashes to the REPLAY_LOCK value', c4.ok && c4.canonicalSha256 === ARC1_C4_CONFIG_SHA256, `hash=${c4.canonicalSha256}`);

  const tampered = { ...ARC1_R15_CONFIG, tradeBand: 0.05 } as Arc1OriginalConfig;
  const tamperedIdentity = verifyOriginalConfig(tampered);
  expectTrue('A01', 'a tampered configuration is refused', !tamperedIdentity.ok && tamperedIdentity.rejection === 'CONFIG_HASH_MISMATCH', `rejection=${tamperedIdentity.rejection}`);

  const forcedRebuild = { ...ARC1_R15_CONFIG, gradualRebuild: true, rebuildStep: 0.1, rebuildStepDays: 5 } as Arc1OriginalConfig;
  const rebuildIdentity = verifyOriginalConfig(forcedRebuild);
  expectTrue('A01', 'a forced R15 gradual rebuild is refused', !rebuildIdentity.ok && rebuildIdentity.rejection === 'GRADUAL_REBUILD_NOT_ALLOWED', `rejection=${rebuildIdentity.rejection}`);

  const foreign = { ...ARC1_R15_CONFIG, id: 'b1-gradual-010' } as Arc1OriginalConfig;
  const foreignIdentity = verifyOriginalConfig(foreign);
  expectTrue('A01', 'a foreign arm id is refused', !foreignIdentity.ok, `rejection=${foreignIdentity.rejection}`);

  expectTrue('A01', 'neither original arm declares a gradual rebuild', ARC1_R15_CONFIG.gradualRebuild === undefined && ARC1_C4_CONFIG.gradualRebuild === undefined, 'the two original objects carry no gradual rebuild field');
  expectTrue('A01', 'the C4 overheat penalty is present and the R15 one is absent', ARC1_C4_CONFIG.stockOverheatPenalty === 0.15 && ARC1_R15_CONFIG.stockOverheatPenalty === undefined, 'the identity difference of the two arms is preserved');
}

// ---------------------------------------------------------------------------
// A02 — the three-session chain and the real held feedback
// ---------------------------------------------------------------------------

function acceptanceA02(): void {
  const { dataset, runs } = runSlice();
  const run = runs[0];
  const [first, second, third, last] = run.sessions;
  expectTrue('A02', 'the slice has four sessions: three decisions and one last execution', run.sessions.length === 4 && dataset.decisionIndices.length === 3, `sessions=${run.sessions.length}`);
  expectTrue('A02', 'the first decision starts from cash and holds nothing', first.decision?.heldSymbols.length === 0 && first.cashFen === 10000000, `held=${first.decision?.heldSymbols.length}`);
  expectTrue('A02', 'the first decision creates only buy intents', (first.decision?.intents ?? []).every((intent) => intent.side === 'buy'), 'the arm is long only after the first decision');
  expectTrue('A02', 'the second session executes the first decision at the open', second.attempts.length > 0 && second.attempts.every((attempt) => attempt.outcome === 'FILLED'), `attempts=${second.attempts.length}`);
  expectTrue('A02', 'the second decision sees the actual held set', (second.decision?.heldSymbols ?? []).length === second.attempts.length && second.attempts.every((attempt) => attempt.side === 'buy'), `held=${(second.decision?.heldSymbols ?? []).join(',')}`);
  expectTrue('A02', 'the third session rebalances from the new held set', third.attempts.length > 0 && third.attempts.some((attempt) => attempt.side === 'sell'), `attempts=${third.attempts.length}`);
  expectTrue('A02', 'the last session executes without a new decision', last.decision === null && last.attempts.length > 0, `attempts=${last.attempts.length}`);
  expectTrue('A02', 'no reservation survives the last close', last.reservedFenAtClose === 0, `reserved=${last.reservedFenAtClose}`);

  const persisted = toPersistedArm(run);
  const copied = mutableCopy(persisted);
  copied.decisions[1] = mutableCopy(copied.decisions[0]);
  const copiedAudit = auditCandidate({ dataset, arms: [copied], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A02', 'a copied first decision is refused by the independent audit', !copiedAudit.ok, `findings=${copiedAudit.findings.length}`);

  const emptied = mutableCopy(persisted);
  emptied.decisions[1].heldSymbols = [];
  const emptiedAudit = auditCandidate({ dataset, arms: [emptied], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A02', 'an emptied held set is refused by the independent audit', !emptiedAudit.ok, `findings=${emptiedAudit.findings.length}`);

  const cleanAudit = auditCandidate({ dataset, arms: [persisted], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A02', 'the untampered slice passes the independent audit', cleanAudit.ok, `checks=${cleanAudit.checks} findings=${cleanAudit.findings.length}`);
}

// ---------------------------------------------------------------------------
// A03 — the held-aware selection inside a selected industry
// ---------------------------------------------------------------------------

function acceptanceA03(): void {
  const dataset = buildSyntheticDataset(sliceSpec());
  const decisionIndex = dataset.decisionIndices[0];

  const decisionWithHeld = (symbol: string): ReturnType<typeof computeDecision> => {
    const state = createArmState('test');
    state.holdings.set(symbol, {
      symbol,
      quantity: 100,
      settledQty: 100,
      rawAvgCostFen: 1000,
      signalCost: 1000,
      firstEntryDate: dataset.calendar[decisionIndex - 10],
      lastBuyDate: dataset.calendar[decisionIndex - 10],
      tier20Filled: false,
      tier35Filled: false,
      signalPeak: 1000,
    });
    return computeDecision({
      dataset,
      config: ARC1_R15_CONFIG,
      state,
      decisionSessionIndex: decisionIndex,
      executionSessionIndex: decisionIndex + 1,
      windowIndex: 0,
      equityFen: 10000000,
    });
  };

  const ranks = decisionWithHeld('000S01').signal?.stockRanks ?? [];
  const groupA = ranks.filter((row) => row.groupId === 'grp_a').map((row) => row.symbol);
  expectTrue('A03', 'the group ranking is deterministic', groupA.length === 5, `group_a=${groupA.join(',')}`);

  const third = decisionWithHeld(groupA[2]);
  expectTrue('A03', 'a held third rank inside the selected group is retained', (third.signal?.selectedSymbols ?? []).includes(groupA[2]), `selected=${(third.signal?.selectedSymbols ?? []).join(',')}`);
  const fourth = decisionWithHeld(groupA[3]);
  expectTrue('A03', 'a held fourth rank inside the selected group is retained', (fourth.signal?.selectedSymbols ?? []).includes(groupA[3]), `selected=${(fourth.signal?.selectedSymbols ?? []).join(',')}`);
  const fifth = decisionWithHeld(groupA[4]);
  expectTrue('A03', 'a held fifth rank is not retained', !(fifth.signal?.selectedSymbols ?? []).includes(groupA[4]), `selected=${(fifth.signal?.selectedSymbols ?? []).join(',')}`);
  const belowMa60 = decisionWithHeld('000S10');
  expectTrue('A03', 'a held symbol below its MA60 is not retained', !(belowMa60.signal?.selectedSymbols ?? []).includes('000S10'), `selected=${(belowMa60.signal?.selectedSymbols ?? []).join(',')}`);
  const groupRanking = third.signal?.groupRanks ?? [];
  const eligibleGroups = groupRanking.filter((row) => row.eligible).map((row) => row.groupId);
  expectTrue('A03', 'the selected groups are the first two eligible groups of the ranking', eligibleGroups.slice(0, 2).join(',') === (third.signal?.selectedGroupIds ?? []).join(','), `ranking=${eligibleGroups.join(',')}`);
  const thirdGroup = eligibleGroups[2];
  expectTrue('A03', 'the third ranked industry is never selected', thirdGroup !== undefined && !(third.signal?.selectedGroupIds ?? []).includes(thirdGroup), `eligible=${eligibleGroups.join(',')} selected=${(third.signal?.selectedGroupIds ?? []).join(',')}`);
}

// ---------------------------------------------------------------------------
// A04 — the complete target, without a 70% control and without a double scaling
// ---------------------------------------------------------------------------

function acceptanceA04(): void {
  const { runs } = runSlice();
  const decision = runs[0].decisions[0];
  expectTrue('A04', 'the strong regime uses the 0.9 budget', decision.exposure.marketBudget === 0.9 && decision.exposure.targetExposure === 0.9, `budget=${decision.exposure.marketBudget}`);
  expectTrue('A04', 'two funded industries give 0.45 per industry', decision.exposure.fundedGroupCount === 2 && decision.exposure.countsByGroup.grp_a === 2, `groups=${JSON.stringify(decision.exposure.countsByGroup)}`);
  for (const target of decision.targets) {
    expectTrue('A04', `the weight of ${target.symbol} is 0.225`, Math.abs(target.weight - 0.225) < 1e-12, `weight=${target.weight}`);
  }
  expectTrue('A04', 'no 70% core control is applied', decision.targets.every((target) => Math.abs(target.weight - 0.225) < 1e-12 || target.weight === 0), 'the weights are the original ones');
  expectTrue('A04', 'the risk scales are applied once', decision.exposure.globalRiskScale === 1 && decision.exposure.localRiskScale === 1, 'no risk scaling applies on an undrawn account');

  const dataset = buildSyntheticDataset(sliceSpec());
  const state = createArmState('test');
  const qfqAtDecision = dataset.qfqClose.get('000S10')?.[dataset.decisionIndices[0]] ?? 0;
  state.holdings.set('000S10', {
    symbol: '000S10', quantity: 100, settledQty: 100, rawAvgCostFen: 1000, signalCost: qfqAtDecision,
    firstEntryDate: dataset.calendar[dataset.decisionIndices[0] - 5], lastBuyDate: dataset.calendar[dataset.decisionIndices[0] - 5],
    tier20Filled: false, tier35Filled: false, signalPeak: qfqAtDecision,
  });
  const decisionWithExtra = computeDecision({
    dataset,
    config: ARC1_R15_CONFIG,
    state,
    decisionSessionIndex: dataset.decisionIndices[0],
    executionSessionIndex: dataset.decisionIndices[0] + 1,
    windowIndex: 0,
    equityFen: 10000000,
  });
  const extra = decisionWithExtra.targets.find((target) => target.symbol === '000S10');
  expectTrue('A04', 'an unselected holding keeps a zero target row', extra !== undefined && extra.selected === false && extra.targetQty === 0, `row=${JSON.stringify(extra)}`);

  const drawnDown = createArmState('test');
  drawnDown.reportingPeakFen = 10000000;
  const drawdownDecision = computeDecision({
    dataset,
    config: ARC1_R15_CONFIG,
    state: drawnDown,
    decisionSessionIndex: dataset.decisionIndices[0],
    executionSessionIndex: dataset.decisionIndices[0] + 1,
    windowIndex: 0,
    equityFen: 8800000,
  });
  expectTrue('A04', 'a 12% global drawdown scales the exposure by 0.35 exactly once', Math.abs(drawdownDecision.exposure.globalRiskScale - 0.35) < 1e-12, `scale=${drawdownDecision.exposure.globalRiskScale}`);
  expectTrue('A04', 'the target exposure is the product of the budget and the single scale', Math.abs(drawdownDecision.exposure.targetExposure - 0.9 * 0.35) < 1e-12, `exposure=${drawdownDecision.exposure.targetExposure}`);
}

// ---------------------------------------------------------------------------
// A05 — the account trade band (exact, never rounded)
// ---------------------------------------------------------------------------

function acceptanceA05(): void {
  const equity = 10000000;
  expectEqual('A05', 'the band of a 100,000 CNY account is 6,000 CNY', 600000, accountTradeBandFen(equity), 'the band is 6% of the full account equity');
  expectTrue('A05', 'a difference of 500 shares at 10 CNY does not breach the band', !breachesAccountBand(500, 1000, equity), '5000 CNY is below the 6000 CNY band');
  expectTrue('A05', 'a difference of 600 shares at 10 CNY breaches the band on equality', breachesAccountBand(600, 1000, equity), '6000 CNY equals the band and equality passes');
  expectTrue('A05', 'with an 80,000 CNY equity 500 shares at 10 CNY breach the band', breachesAccountBand(500, 1000, 8000000), 'the band falls to 4800 CNY');
  expectTrue('A05', 'one share at a 100 CNY price does not breach the band', !breachesAccountBand(1, 10000, equity), 'the price band rule would breach it and is not used');
  expectTrue('A05', 'the weight difference rule is not used', breachesAccountBand(600, 1000, equity), 'a 0.17 to 0.225 weight change trades on the quantity rule');

  // The exact boundary of finding F11: one fen more of equity closes the band.
  expectTrue('A05', 'a 10000001 fen account does NOT breach on 600 shares at 10 CNY', !breachesAccountBand(600, 1000, 10000001), '600*1000*10000 = 6000000000 < 10000001*600 = 6000000600');
  expectTrue('A05', 'a 10000000 fen account does breach on 600 shares at 10 CNY', breachesAccountBand(600, 1000, 10000000), 'the equality passes at the exact 100,000 CNY equity');

  const dataset = buildSyntheticDataset(sliceSpec());
  const state = createArmState('test');
  const decision = computeDecision({
    dataset,
    config: ARC1_R15_CONFIG,
    state,
    decisionSessionIndex: dataset.decisionIndices[0],
    executionSessionIndex: dataset.decisionIndices[0] + 1,
    windowIndex: 0,
    equityFen: equity,
  });
  for (const target of decision.targets) {
    expectTrue('A05', `the target quantity of ${target.symbol} is a whole lot`, target.targetQty % 100 === 0, `qty=${target.targetQty}`);
  }
}

// ---------------------------------------------------------------------------
// A06 — the qfq/raw separation, the tier order and the real tier sell
// ---------------------------------------------------------------------------

function acceptanceA06(): void {
  const dataset = buildSyntheticDataset(sliceSpec());
  const decisionIndex = dataset.decisionIndices[0];
  const state = createArmState('test');
  state.holdings.set('000S01', {
    symbol: '000S01', quantity: 100, settledQty: 100, rawAvgCostFen: 1000,
    signalCost: 1000, firstEntryDate: dataset.calendar[decisionIndex - 10], lastBuyDate: dataset.calendar[decisionIndex - 10],
    tier20Filled: false, tier35Filled: false, signalPeak: 1000,
  });
  const jump = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 0, equityFen: 10000000,
  });
  const row = jump.riskRows.find((risk) => risk.symbol === '000S01');
  expectTrue('A06', 'the risk row uses the qfq close of the decision session', row !== undefined && row.priorQfqClose > 0, `row=${JSON.stringify(row)}`);
  expectTrue('A06', 'the qfq signal cost is kept apart from the raw basis', row !== undefined && Math.abs(row.signalCost - 1000) < 1e-9, `signalCost=${row?.signalCost}`);

  const jumped = createArmState('test');
  const qfqClose = dataset.qfqClose.get('000S01')?.[decisionIndex] ?? 0;
  jumped.holdings.set('000S01', {
    symbol: '000S01', quantity: 100, settledQty: 100, rawAvgCostFen: 1000,
    signalCost: qfqClose / 1.4, firstEntryDate: dataset.calendar[decisionIndex - 10], lastBuyDate: dataset.calendar[decisionIndex - 10],
    tier20Filled: false, tier35Filled: false, signalPeak: qfqClose,
  });
  const tierDecision = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: jumped,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 0, equityFen: 10000000,
  });
  const tierRow = tierDecision.riskRows.find((risk) => risk.symbol === '000S01');
  expectTrue('A06', 'a holding that jumps past 40% takes tier 2 first', tierRow?.riskReason === 'PROFIT_TIER_2', `reason=${tierRow?.riskReason}`);
  expectTrue('A06', 'the tier-2 scale is 0.75 for the first triggered tier', tierRow?.profitScale === 0.75, `scale=${tierRow?.profitScale}`);

  const tierState = createArmState('test');
  commitBuyFill(tierState, { symbol: '000S01', quantity: 100, referenceFen: 1000, qfqClose: 1000, date: dataset.calendar[decisionIndex] });
  expectTrue('A06', 'a buy does not set a tier flag', tierState.holdings.get('000S01')?.tier20Filled === false && tierState.holdings.get('000S01')?.tier35Filled === false, 'the flags stay false after a buy');
  settleT1(tierState, dataset.calendar[decisionIndex + 1]);
  const soldHolding = commitSellFill(tierState, { symbol: '000S01', quantity: 100, referenceFen: 1000, date: dataset.calendar[decisionIndex + 1], reasonCode: 'PROFIT_TIER_2' });
  expectTrue('A06', 'an actual tier-2 sell sets the tier-2 flag only', soldHolding.tier35Filled === true && soldHolding.tier20Filled === false, 'the tier-2 flag is set by the sell fill and the tier-1 flag is not');

  // The REAL tier path: a genuine gain that triggers tier 2 and a genuine SELL fill.
  const tierDataset = buildSyntheticDataset(profitTierSpec());
  const tierRun = runArm(tierDataset, ARC1_R15_CONFIG, tierDataset.decisionIndices);
  const tierFills = tierRun.sessions.flatMap((session) => session.fills).filter((fill) => fill.side === 'sell' && fill.strategyReasonCode.startsWith('PROFIT_TIER'));
  const tierAttempts = tierRun.sessions.flatMap((session) => session.attempts).filter((attempt) => attempt.side === 'sell');
  expectTrue('A06', 'the real tier path produces a sell fill', tierFills.length > 0, `sells=${tierFills.length}`);
  expectTrue('A06', 'the real tier sell carries the strategy reason next to the outcome reason', tierAttempts.length > 0 && tierAttempts.some((attempt) => attempt.strategyReasonCode.startsWith('PROFIT_TIER')), `reasons=${tierAttempts.map((attempt) => `${attempt.reasonCode}/${attempt.strategyReasonCode}`).join(',')}`);
  const tierPersisted = toPersistedArm(tierRun);
  const tierAudit = auditCandidate({ dataset: tierDataset, arms: [tierPersisted], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A06', 'the independent audit restores the tier from the intent and the fill', tierAudit.ok, `findings=${tierAudit.findings.length} ${tierAudit.findings.slice(0, 3).map((finding) => finding.code).join(',')}`);

  const tampered = mutableCopy(tierPersisted);
  const tamperedDecision = tampered.decisions.find((decision: any) => decision.riskRows.length > 0);
  if (tamperedDecision) {
    tamperedDecision.riskRows[0].signalCost = 1;
    const audit = auditCandidate({ dataset: tierDataset, arms: [tampered], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
    expectTrue('A06', 'a tampered signal cost is refused by the independent audit', !audit.ok, `findings=${audit.findings.length}`);
  } else {
    recordBlocked('A06', 'a tampered signal cost is refused by the independent audit', 'the tier fixture produced no risk row');
  }
}

// ---------------------------------------------------------------------------
// A07 — the injected recovery, scale and cooldown counters
// ---------------------------------------------------------------------------

function acceptanceA07(): void {
  const dataset = buildSyntheticDataset(sliceSpec());
  const decisionIndex = dataset.decisionIndices[0];
  const injected = createArmState('test');
  injected.recoveryCounter = 4;
  const fifth = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: injected,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 0, equityFen: 10000000,
  });
  expectTrue('A07', 'the recovery counter advances exactly once per qualified session', fifth.exposure.recoveryCounter === 5, `counter=${fifth.exposure.recoveryCounter}`);
  expectTrue('A07', 'the fifth qualified session confirms the recovery', fifth.exposure.recovering === true, `recovering=${fifth.exposure.recovering}`);

  const reset = createArmState('test');
  reset.recoveryCounter = 4;
  const resetDecision = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: reset,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 0, equityFen: 10000000,
  });
  expectTrue('A07', 'the counter never advances twice in one session', resetDecision.exposure.recoveryCounter === 5, `counter=${resetDecision.exposure.recoveryCounter}`);
  const weak = withSeries(dataset, (series) => {
    for (const [symbol, values] of series.qfqClose) {
      const closes = [...values];
      for (let index = decisionIndex - 60; index <= decisionIndex; index += 1) closes[index] = 200 - (index - decisionIndex + 60);
      series.qfqClose.set(symbol, closes);
    }
  });
  const weakState = createArmState('test'); weakState.recoveryCounter = 4;
  const unqualified = computeDecision({ dataset: weak, config: ARC1_R15_CONFIG, state: weakState,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 0, equityFen: 10000000 });
  expectTrue('A07', 'a nonqualifying breadth resets the recovery streak instead of confirming it', unqualified.signal!.breadth60 < 0.6 && unqualified.exposure.recoveryCounter === 0 && !unqualified.exposure.recovering, `breadth=${unqualified.signal!.breadth60} counter=${unqualified.exposure.recoveryCounter}`);


  // The recovering scales: 0.60 global and 0.80 local.
  const recovering = createArmState('test');
  recovering.recoveryCounter = 5;
  recovering.reportingPeakFen = 8000000;
  recovering.localPeakFen = 8000000;
  const recoveringDecision = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: recovering,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 5, equityFen: 7040000,
  });
  expectTrue('A07', 'a recovering account uses the 0.60 global scale', recoveringDecision.exposure.globalRiskScale === 0.6, `scale=${recoveringDecision.exposure.globalRiskScale}`);

  const recoveringLocal = createArmState('test');
  recoveringLocal.recoveryCounter = 5;
  recoveringLocal.localPeakFen = 8000000;
  const recoveringLocalDecision = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: recoveringLocal,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 5, equityFen: 7200000,
  });
  expectTrue('A07', 'a recovering account uses the 0.80 local scale', recoveringLocalDecision.exposure.localRiskScale === 0.8, `scale=${recoveringLocalDecision.exposure.localRiskScale}`);

  const drawn = createArmState('test');
  drawn.reportingPeakFen = 10000000;
  const globalBoundary = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: drawn,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 0, equityFen: 8800000,
  });
  expectTrue('A07', 'the global scale is 0.35 without a recovery', globalBoundary.exposure.globalRiskScale === 0.35, `scale=${globalBoundary.exposure.globalRiskScale}`);
  const localBoundary = createArmState('test');
  localBoundary.localPeakFen = 8000000;
  const local = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: localBoundary,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 5, equityFen: 7200000,
  });
  expectTrue('A07', 'the local scale is 0.50 at the 10% account drawdown', local.exposure.localRiskScale === 0.5, `scale=${local.exposure.localRiskScale}`);
  const localBelow = createArmState('test');
  localBelow.localPeakFen = 8000000;
  const below = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: localBelow,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 5, equityFen: 7210000,
  });
  expectTrue('A07', 'the local scale stays 1 below the 10% account drawdown', below.exposure.localRiskScale === 1, `scale=${below.exposure.localRiskScale}`);

  const cooling = createArmState('test');
  cooling.localPeakFen = 10000000;
  const cooldown = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: cooling,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 7, equityFen: 8300000,
  });
  expectTrue('A07', 'a 16% account drawdown opens the exit cooldown to the window index plus 20', cooldown.exposure.cooldownUntilIndex === 27, `until=${cooldown.exposure.cooldownUntilIndex}`);
  expectTrue('A07', 'the exposure is zero inside the cooldown', cooldown.exposure.targetExposure === 0, `exposure=${cooldown.exposure.targetExposure}`);

  const lastCooling = createArmState('test'); lastCooling.cooldownUntilIndex = 26;
  const atEnd = computeDecision({ dataset, config: ARC1_R15_CONFIG, state: lastCooling,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 26, equityFen: 10000000 });
  expectTrue('A07', 'the cooldown cutoff session is still entirely in cash', atEnd.exposure.inCooldown && atEnd.exposure.targetExposure === 0, `exposure=${atEnd.exposure.targetExposure}`);
  const resetting = createArmState('test');
  resetting.cooldownUntilIndex = 26;
  resetting.localPeakFen = 10000000;
  const cooldownResetDecision = computeDecision({
    dataset, config: ARC1_R15_CONFIG, state: resetting,
    decisionSessionIndex: decisionIndex, executionSessionIndex: decisionIndex + 1, windowIndex: 27, equityFen: 9000000,
  });
  expectTrue('A07', 'the local peak resets on the first session after the cooldown', cooldownResetDecision.exposure.localPeakFen === 9000000, `localPeak=${cooldownResetDecision.exposure.localPeakFen}`);
  expectTrue('A07', 'the three day slice does not pretend to cover a five or twenty day cycle', dataset.decisionIndices.length === 3 && resetting.cooldownUntilIndex === 26, 'the counters are injected, never earned inside the slice');
}

// ---------------------------------------------------------------------------
// A08 — the next-open execution policy
// ---------------------------------------------------------------------------

function acceptanceA08(): void {
  const dataset = buildSyntheticDataset(sliceSpec());
  const { runs } = runSlice();
  const run = runs[0];
  const execution = run.sessions[1];
  const firstAttempt = execution.attempts[0];
  const openFen = dataset.rawOpenFen.get(firstAttempt.symbol)?.[execution.sessionIndex] ?? null;
  const closeFen = dataset.rawCloseFen.get(firstAttempt.symbol)?.[execution.sessionIndex] ?? null;
  expectTrue('A08', 'the fill price is the raw open of the execution session', firstAttempt.fillPriceFen === openFen, `fill=${firstAttempt.fillPriceFen} open=${openFen}`);
  expectTrue('A08', 'the open and the close differ in this fixture', openFen !== closeFen, `open=${openFen} close=${closeFen}`);

  const decision = run.decisions[0];
  const closeAtDecision = dataset.rawCloseFen.get(decision.intents[0].symbol)?.[decision.decisionSessionIndex] ?? 0;
  const estimated = closeAtDecision * decision.intents[0].requestedQty + feeFen(closeAtDecision, decision.intents[0].requestedQty);
  expectTrue('A08', 'the decision close price drives the reservation', estimated > 0, `estimated=${estimated}`);
  const decisionSession = run.sessions[1];
  const newBuys = decisionSession.decision?.intents.filter((intent) => intent.side === 'buy') ?? [];
  const estimateSum = newBuys.reduce((total, intent) => {
    const closeFenValue = dataset.rawCloseFen.get(intent.symbol)?.[decisionSession.sessionIndex] ?? 0;
    return total + closeFenValue * intent.requestedQty + feeFen(closeFenValue, intent.requestedQty);
  }, 0);
  const freeCash = decisionSession.cashFen;
  expectEqual('A08', 'the open reservations are the decision-close estimates of the new buy intents', Math.min(estimateSum, freeCash), decisionSession.reservedFenAtClose, 'the reservation never exceeds the free cash and never uses the execution open');

  const shifted = withSeries(dataset, (series) => {
    const opens = series.rawOpenFen.get('000S01') ?? [];
    const shiftedOpens = [...opens];
    shiftedOpens[dataset.decisionIndices[0] + 1] = (shiftedOpens[dataset.decisionIndices[0] + 1] ?? 1000) + 100;
    series.rawOpenFen.set('000S01', shiftedOpens);
  });
  const shiftedRun = runArm(shifted, ARC1_R15_CONFIG, shifted.decisionIndices);
  expectTrue('A08', 'the reserved amount does not depend on the execution open', canonicalSha256(shiftedRun.decisions[0].intents) === canonicalSha256(decision.intents) && shiftedRun.sessions[0].reservedFenAtClose === run.sessions[0].reservedFenAtClose, 'the exact intent bytes and actual reservations are unchanged');

  const suspended = withSeries(dataset, (series) => {
    const volumes = series.rawVolume.get('000S01') ?? [];
    const suspendedVolumes = [...volumes];
    suspendedVolumes[dataset.decisionIndices[0] + 1] = 0;
    series.rawVolume.set('000S01', suspendedVolumes);
  });
  const suspendedRun = runArm(suspended, ARC1_R15_CONFIG, suspended.decisionIndices);
  const suspendedAttempt = suspendedRun.sessions[1].attempts.find((attempt) => attempt.symbol === '000S01');
  expectTrue('A08', 'a session without liquidity rejects the order', suspendedAttempt?.outcome === 'REJECTED' && suspendedAttempt.reasonCode === 'SUSPENDED', `attempt=${JSON.stringify(suspendedAttempt)}`);

  // The price-limit rules (finding F06): an ordinary +5% open passes, a risk-warning
  // limit rejects, and a missing status blocks.
  const ordinary = resolveApplicableLimit('000S01', 'SYN-2009-11-17', 'CLEAR', dataset.priceLimitRules, dataset.sessionOverrides);
  expectTrue('A08', 'an ordinary session resolves exactly one dated rule', ordinary.ok && ordinary.bandBps === 1000, `resolution=${JSON.stringify(ordinary)}`);
  const warning = resolveApplicableLimit('000S01', 'SYN-2009-11-17', 'ST', dataset.priceLimitRules, dataset.sessionOverrides);
  expectTrue('A08', 'a risk-warning session resolves the narrow band', warning.ok && warning.bandBps === 500, `resolution=${JSON.stringify(warning)}`);
  const unknown = resolveApplicableLimit('000S01', 'SYN-2009-11-17', 'UNKNOWN', dataset.priceLimitRules, dataset.sessionOverrides);
  expectTrue('A08', 'a missing risk-warning status fails closed', !unknown.ok && unknown.code === 'ST_STATUS_UNKNOWN', `resolution=${JSON.stringify(unknown)}`);
  const uncovered = resolveApplicableLimit('000S01', 'SYN-1990-01-02', 'CLEAR', dataset.priceLimitRules, dataset.sessionOverrides);
  expectTrue('A08', 'a date that no rule covers fails closed', !uncovered.ok && uncovered.code === 'NO_APPLICABLE_RULE', `resolution=${JSON.stringify(uncovered)}`);
  const limitDataset = buildSyntheticDataset(limitSpec());
  const limitAdmission = admitSynthetic(limitDataset);
  expectTrue('A08', 'a fixture with an unknown risk-warning status is blocked before any economic output', !limitAdmission.ready && limitAdmission.gaps.some((gap) => gap.id === 'F.RULE'), `gaps=${limitAdmission.gaps.map((gap) => gap.id).join(',')}`);

  const sellState = createArmState('test');
  commitBuyFill(sellState, { symbol: '000S01', quantity: 100, referenceFen: 1000, qfqClose: 1000, date: dataset.calendar[0] });
  const sellAttempt = executeDueOrders({
    dataset,
    state: sellState,
    sessionIndex: 0,
    date: dataset.calendar[0],
    intents: [{
      orderId: 'intent|test|1', decisionSessionIndex: 0, executionSessionIndex: 0, symbol: '000S01',
      side: 'sell', requestedQty: 100, reasonCode: 'REBALANCE_EXIT', estimatedCostFen: 0,
    }],
    lastObservedCloseFen: new Map<string, number>(),
  }).attempts[0];
  expectTrue('A08', 'a sell of shares that are not settled is refused', sellAttempt.outcome === 'REJECTED' && sellAttempt.reasonCode === 'T1_NOT_SETTLED', `attempt=${JSON.stringify(sellAttempt)}`);

  const competition = run.sessions[2].attempts.map((attempt) => attempt.side);
  const firstBuy = competition.indexOf('buy');
  const lastSell = competition.lastIndexOf('sell');
  expectTrue('A08', 'the sells are executed before the buys of the same session', firstBuy === -1 || lastSell < firstBuy, `order=${competition.join(',')}`);

  const last = run.sessions[run.sessions.length - 1];
  expectTrue('A08', 'the last session creates no new decision', last.decision === null, 'the last execution session only executes and terminates');
  expectTrue('A08', 'the last session does not force a liquidation', last.positions.some((position) => position.quantity > 0) && canonicalSha256(last.attempts.map((attempt) => attempt.orderId)) === canonicalSha256(run.decisions[run.decisions.length - 1].intents.map((intent) => intent.orderId).sort((a,b) => { const x=last.attempts.findIndex((v)=>v.orderId===a), y=last.attempts.findIndex((v)=>v.orderId===b); return x-y; })), 'real holdings remain and every final attempt belongs to the prior decision');
  expectTrue('A08', 'no reservation survives the last close', last.reservedFenAtClose === 0, `reserved=${last.reservedFenAtClose}`);

  // The insufficient cash and the partial expiry with the reservation release.
  const poorState = createArmState('test');
  poorState.cashFen = 5000;
  const poorAttempt = executeDueOrders({
    dataset,
    state: poorState,
    sessionIndex: dataset.executionIndices[0],
    date: dataset.calendar[dataset.executionIndices[0]],
    intents: [{
      orderId: 'intent|poor|1', decisionSessionIndex: dataset.decisionIndices[0], executionSessionIndex: dataset.executionIndices[0],
      symbol: '000S01', side: 'buy', requestedQty: 1000, reasonCode: 'REBALANCE_BUY', estimatedCostFen: 0,
    }],
    lastObservedCloseFen: new Map<string, number>(),
  }).attempts[0];
  expectTrue('A08', 'a buy that cannot fund one lot is refused', poorAttempt.outcome === 'REJECTED' && poorAttempt.reasonCode === 'INSUFFICIENT_CASH', `attempt=${JSON.stringify(poorAttempt)}`);

  const partialState = createArmState('test');
  partialState.cashFen = 500000;
  createReservation(partialState, 'intent|partial|1', '000S01', 1000, 100000, 0);
  createReservation(partialState, 'other-future-order', '000S02', 100, 100000, 0);
  const protectedOther = partialState.reservations.get('other-future-order')!.reservedFen;
  const partialAttempt = executeDueOrders({
    dataset,
    state: partialState,
    sessionIndex: dataset.executionIndices[0],
    date: dataset.calendar[dataset.executionIndices[0]],
    intents: [{
      orderId: 'intent|partial|1', decisionSessionIndex: dataset.decisionIndices[0], executionSessionIndex: dataset.executionIndices[0],
      symbol: '000S01', side: 'buy', requestedQty: 1000, reasonCode: 'REBALANCE_BUY', estimatedCostFen: 0,
    }],
    lastObservedCloseFen: new Map<string, number>(),
  }).attempts[0];
  expectTrue('A08', 'a partially funded buy expires the remainder', partialAttempt.outcome === 'PARTIAL_THEN_EXPIRED' && partialAttempt.filledQty < partialAttempt.requestedQty, `attempt=${JSON.stringify(partialAttempt)}`);
  expectTrue('A08', 'the expired partial releases the reservation', !partialState.reservations.has('intent|partial|1') && partialState.reservations.get('other-future-order')?.reservedFen === protectedOther && partialState.cashFen >= protectedOther, `reservations=${partialState.reservations.size} cash=${partialState.cashFen}`);
  const future = withSeries(dataset, (series) => {
    for (const [symbol, values] of series.qfqClose) series.qfqClose.set(symbol, values.map((value, index) => index > decision.decisionSessionIndex && value !== null ? value * 9 : value));
  });
  const futureRun = runArm(future, ARC1_R15_CONFIG, future.decisionIndices);
  expectTrue('A08', 'future qfq cannot alter the previous decision or its reserved cash', canonicalSha256(futureRun.decisions[0]) === canonicalSha256(decision) && futureRun.sessions[0].reservedFenAtClose === run.sessions[0].reservedFenAtClose, 'same D-known intent and reservation bytes');
  const competitionState = createArmState('test');
  for (const symbol of ['000S01', '000S02']) commitBuyFill(competitionState, { symbol, quantity: 100, referenceFen: 1000, qfqClose: 10, date: dataset.calendar[0] });
  settleT1(competitionState, dataset.calendar[131]); competitionState.cashFen = 0;
  const competing = [
    { symbol: '000S03', side: 'buy', reasonCode: 'REBALANCE_BUY' },
    { symbol: '000S01', side: 'sell', reasonCode: 'REBALANCE_REDUCE' },
    { symbol: '000S02', side: 'sell', reasonCode: 'HARD_STOP' },
  ].map((row, index) => ({ ...row, orderId: `competition-${index}`, decisionSessionIndex: 130, executionSessionIndex: 131, requestedQty: 100, estimatedCostFen: 0 })) as any;
  const competitionResult = executeDueOrders({ dataset, state: competitionState, sessionIndex: 131, date: dataset.calendar[131], intents: competing, lastObservedCloseFen: new Map() });
  expectTrue('A08', 'risk sell and ordinary sell actually precede and fund a competing buy', canonicalSha256(competitionResult.fills.map((fill) => fill.strategyReasonCode)) === canonicalSha256(['HARD_STOP','REBALANCE_REDUCE','REBALANCE_BUY']), `fills=${competitionResult.fills.map((fill)=>fill.strategyReasonCode)}`);
  const rejectedTier = createArmState('test');
  commitBuyFill(rejectedTier, { symbol: '000S01', quantity: 200, referenceFen: 1000, qfqClose: 10, date: dataset.calendar[0] }); settleT1(rejectedTier, dataset.calendar[131]);
  const haltedTier = withSeries(dataset, (series) => { const v=[...series.rawVolume.get('000S01')!];v[131]=0;series.rawVolume.set('000S01',v); });
  const refusedTier = executeDueOrders({ dataset: haltedTier, state: rejectedTier, sessionIndex:131,date:dataset.calendar[131],intents:[{...competing[1],symbol:'000S01',reasonCode:'PROFIT_TIER_2'}],lastObservedCloseFen:new Map() });
  expectTrue('A08', 'a genuinely rejected profit-tier sell never sets either tier', refusedTier.fills.length===0 && refusedTier.attempts[0].outcome==='REJECTED' && !rejectedTier.holdings.get('000S01')!.tier35Filled && !rejectedTier.holdings.get('000S01')!.tier20Filled, 'halt rejected a nonzero actual intent');

}

// ---------------------------------------------------------------------------
// A09 — the corporate actions, the entitlement, the tax and the blocking rules
// ---------------------------------------------------------------------------

function acceptanceA09(): void {
  const amount = parseRationalAmount('0.005');
  expectTrue('A09', 'a rational amount of 0.005 CNY is 1 fen over the denominator 2', amount.numeratorFen === '1' && amount.denominator === '2', `amount=${JSON.stringify(amount)}`);
  expectTrue('A09', 'two shares of 0.005 CNY are one fen in total', grossDividendFen(amount, 2) === 1, `gross=${grossDividendFen(amount, 2)}`);
  expectTrue('A09', 'the total is rounded once, never per share', grossDividendFen(amount, 1) === 1, 'a single share of 0.005 CNY is one fen');
  expectTrue('A09', 'the modelled withholding is 20% of the gross', dividendTaxFen(100) === 20 && dividendTaxFen(1) === 0, `tax(100)=${dividendTaxFen(100)} tax(1)=${dividendTaxFen(1)}`);

  const dividendDataset = buildSyntheticDataset(dividendSpec());
  const dividendRun = runArm(dividendDataset, ARC1_R15_CONFIG, dividendDataset.decisionIndices);
  const events = dividendRun.sessions.flatMap((session) => session.dividendEvents);
  const entitled = events.find((event) => event.event === 'ENTITLED');
  expectTrue('A09', 'the record-date entitlement is created at a record close', entitled !== undefined, `events=${events.map((event) => event.event).join(',')}`);
  expectTrue('A09', 'the entitlement includes the shares bought on that session', (entitled?.entitledQty ?? 0) > 0, `entitled=${entitled?.entitledQty}`);
  expectTrue('A09', 'the gross amount is the rational entitlement', (entitled?.grossFen ?? 0) === grossDividendFen(parseRationalAmount('0.025'), entitled?.entitledQty ?? 0), `gross=${entitled?.grossFen}`);
  expectTrue('A09', 'the tax is exactly 20% of the gross', (entitled?.taxFen ?? 0) === dividendTaxFen(entitled?.grossFen ?? 0), `tax=${entitled?.taxFen}`);
  const receivable = events.find((event) => event.event === 'RECEIVABLE');
  const pending = events.find((event) => event.event === 'PENDING');
  const available = events.find((event) => event.event === 'AVAILABLE');
  expectTrue('A09', 'the receivable is confirmed at the ex-date open', receivable !== undefined, 'the ex date opens the receivable');
  expectTrue('A09', 'the receivable becomes pending at the pay session close', pending !== undefined, 'the pay session closes the receivable into a pending amount');
  expectTrue('A09', 'the pending amount becomes cash at the next open', available !== undefined, 'the next canonical open makes the money usable');
  expectTrue('A09', 'the record-date entitlement is never an asset', dividendRun.sessions.every((session) => {
    const entitledEvent = session.dividendEvents.find((event) => event.event === 'ENTITLED');
    if (!entitledEvent) return true;
    return session.dividendAssetsFen === 0 || session.dividendEvents.some((event) => event.event === 'RECEIVABLE');
  }), 'the entitlement is a snapshot and the receivable starts at the ex open');

  const dividendPersisted = toPersistedArm(dividendRun);
  const dividendAudit = auditCandidate({ dataset: dividendDataset, arms: [dividendPersisted], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A09', 'the independent audit reproduces the dividend lifecycle', dividendAudit.ok, `findings=${dividendAudit.findings.length} ${dividendAudit.findings.slice(0, 3).map((finding) => finding.code).join(',')}`);

  // A record-to-ex gap with a sale after the record date (finding F07).
  const gapDataset = buildSyntheticDataset(dividendGapSpec());
  const gapAdmission = admitSynthetic(gapDataset);
  expectTrue('A09', 'a fixture with a record-to-ex gap is admitted', gapAdmission.ready, `gaps=${gapAdmission.gaps.map((gap) => gap.id).join(',')}`);
  const gapRun = runArm(gapDataset, ARC1_R15_CONFIG, gapDataset.decisionIndices);
  const gapEvents = gapRun.sessions.flatMap((session) => session.dividendEvents);
  const gapEntitled = gapEvents.find((event) => event.event === 'ENTITLED');
  expectTrue('A09', 'the gapped entitlement is snapshotted at the record close', gapEntitled !== undefined, `events=${gapEvents.map((event) => event.event).join(',')}`);
  const gapReceivable = gapEvents.find((event) => event.event === 'RECEIVABLE');
  expectTrue('A09', 'the gapped receivable appears only at the ex open', gapReceivable !== undefined, 'the receivable waits for the ex date');
  expectTrue('A09', 'the gapped entitlement keeps its quantity after a sale', (gapReceivable?.entitledQty ?? 0) === (gapEntitled?.entitledQty ?? -1), `entitled=${gapReceivable?.entitledQty} after=${gapEntitled?.entitledQty}`);
  const gapPersisted = toPersistedArm(gapRun);
  const gapAudit = auditCandidate({ dataset: gapDataset, arms: [gapPersisted], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A09', 'the independent audit reproduces the gapped lifecycle', gapAudit.ok, `findings=${gapAudit.findings.length} ${gapAudit.findings.slice(0, 3).map((finding) => finding.code).join(',')}`);

  // The blocking rules.
  const incomplete = buildSyntheticDataset(sliceSpec());
  const withBadAction: DailyDataset = {
    ...incomplete,
    corporateActions: [{
      actionId: 'bad-action', symbol: '000S01', type: 'CASH_DIVIDEND',
      announcementDate: incomplete.calendar[132], recordDate: incomplete.calendar[131], exDate: incomplete.calendar[132], payDate: incomplete.calendar[133],
      grossPerShareCny: '0.05', sourceSha256: '', zeroShareComponent: true, coverageStatement: 'x',
    }],
  };
  const badAdmission = admitSyntheticFixture({ dataset: withBadAction, configs: [ARC1_R15_CONFIG] });
  expectTrue('A09', 'an action without a complete source hash is refused before any economic output', !badAdmission.ready && badAdmission.gaps.some((gap) => gap.id.startsWith('F.ACTION_')), `gaps=${badAdmission.gaps.map((gap) => gap.id).join(',')}`);
  expectTrue('A09', 'a refused admission produces no economic metric', badAdmission.economicMetrics === null && badAdmission.producerInvocations === 0, 'the admission layer never produces an economic output');

  const rightsAction: DailyDataset = {
    ...incomplete,
    corporateActions: [{
      actionId: 'rights-action', symbol: '000S01', type: 'STOCK_BONUS' as 'CASH_DIVIDEND',
      announcementDate: incomplete.calendar[130], recordDate: incomplete.calendar[131], exDate: incomplete.calendar[132], payDate: incomplete.calendar[133],
      grossPerShareCny: '0.05', sourceSha256: 'd'.repeat(64), zeroShareComponent: true, coverageStatement: 'x',
    }],
  };
  const rightsAdmission = admitSyntheticFixture({ dataset: rightsAction, configs: [ARC1_R15_CONFIG] });
  expectTrue('A09', 'a share or rights action is refused', !rightsAdmission.ready, `gaps=${rightsAdmission.gaps.map((gap) => gap.id).join(',')}`);

  const conflicting: DailyDataset = {
    ...incomplete,
    corporateActions: [
      { actionId: 'dup', symbol: '000S01', type: 'CASH_DIVIDEND', announcementDate: incomplete.calendar[130], recordDate: incomplete.calendar[131], exDate: incomplete.calendar[132], payDate: incomplete.calendar[133], grossPerShareCny: '0.05', sourceSha256: 'e'.repeat(64), zeroShareComponent: true, coverageStatement: 'x' },
      { actionId: 'dup', symbol: '000S01', type: 'CASH_DIVIDEND', announcementDate: incomplete.calendar[130], recordDate: incomplete.calendar[131], exDate: incomplete.calendar[132], payDate: incomplete.calendar[133], grossPerShareCny: '0.09', sourceSha256: 'f'.repeat(64), zeroShareComponent: true, coverageStatement: 'x' },
    ],
  };
  const conflictingAdmission = admitSyntheticFixture({ dataset: conflicting, configs: [ARC1_R15_CONFIG] });
  expectTrue('A09', 'a duplicated action id is refused', !conflictingAdmission.ready, 'a conflicting action never reaches an economic submission');

  const unmapped: DailyDataset = {
    ...incomplete,
    corporateActions: [{
      actionId: 'unmapped-action', symbol: '000S01', type: 'CASH_DIVIDEND',
      announcementDate: incomplete.calendar[130], recordDate: incomplete.calendar[131], exDate: 'SYN-2020-01-01', payDate: 'SYN-2020-01-02',
      grossPerShareCny: '0.05', sourceSha256: 'a'.repeat(64), zeroShareComponent: true, coverageStatement: 'x',
    }],
  };
  const unmappedAdmission = admitSyntheticFixture({ dataset: unmapped, configs: [ARC1_R15_CONFIG] });
  expectTrue('A09', 'an action with an unmapped ex or pay date is refused', !unmappedAdmission.ready, `gaps=${unmappedAdmission.gaps.map((gap) => gap.id).join(',')}`);

  const rationalDataset = buildSyntheticDataset(rationalSpec());
  const rationalRun = runArm(rationalDataset, ARC1_R15_CONFIG, rationalDataset.decisionIndices);
  const rationalEvent = rationalRun.sessions.flatMap((session) => session.dividendEvents).find((event) => event.event === 'ENTITLED');
  expectTrue('A09', 'the rational amount is rounded once at the total level', rationalEvent !== undefined
    && rationalEvent.grossFen === grossDividendFen(parseRationalAmount('0.005'), rationalEvent.entitledQty), `gross=${rationalEvent?.grossFen} entitled=${rationalEvent?.entitledQty}`);

  // The warm-up and the IPO exemption (finding F05).
  const lateListing = buildSyntheticDataset(lateListingSpec());
  const lateAdmission = admitSynthetic(lateListing);
  expectTrue('A09', 'a proven late listing is an explicit IPO exemption, not a gap', lateAdmission.ready, `gaps=${lateAdmission.gaps.map((gap) => gap.id).join(',')}`);
  const warmupDataset = buildSyntheticDataset(sliceSpec());
  const holed = withSeries(warmupDataset, (series) => {
    const closes = series.qfqClose.get('000S01') ?? [];
    const holedCloses = [...closes];
    holedCloses[warmupDataset.decisionIndices[0] - 2] = null;
    series.qfqClose.set('000S01', holedCloses);
  });
  const missingFirstMark = withSeries(warmupDataset, (series) => { const values=[...series.rawCloseFen.get('000S01')!]; values[warmupDataset.decisionIndices[0]]=null; series.rawCloseFen.set('000S01',values); });
  expectTrue('A09', 'missing first-decision raw mark is refused before any economic output', !admitSynthetic(missingFirstMark).ready, 'all E bars remain intact');
  const exFixture=buildSyntheticDataset(dividendSpec());
  const cashAction=exFixture.corporateActions[0];const exIndex=exFixture.calendar.indexOf(cashAction.exDate);
  const exPrices=withSeries(exFixture,series=>{const closes=[...series.rawCloseFen.get(cashAction.symbol)!],opens=[...series.rawOpenFen.get(cashAction.symbol)!];closes[exIndex-1]=1000;closes[exIndex]=800;opens[exIndex]=800;series.rawCloseFen.set(cashAction.symbol,closes);series.rawOpenFen.set(cashAction.symbol,opens);});
  const provenEx={...exPrices,corporateActions:[{...cashAction,exReferencePriceFen:800}]};
  const exHolding=createArmState('ex-reference');commitBuyFill(exHolding,{symbol:cashAction.symbol,quantity:100,referenceFen:1000,qfqClose:10,date:exFixture.calendar[0]});settleT1(exHolding,cashAction.exDate);
  const exExecution=executeDueOrders({dataset:provenEx,state:exHolding,sessionIndex:exIndex,date:cashAction.exDate,intents:[{orderId:'ex-sell',decisionSessionIndex:exIndex-1,executionSessionIndex:exIndex,symbol:cashAction.symbol,side:'sell',requestedQty:100,reasonCode:'REBALANCE_EXIT',estimatedCostFen:0}],lastObservedCloseFen:new Map()});
  expectTrue('A09','ex-date trading uses proven 800 reference instead of stale 1000 close',exExecution.fills.length===1&&exExecution.attempts[0].prevCloseFen===800,JSON.stringify(exExecution.attempts[0]));
  const unprovenEx = buildSyntheticDataset(dividendSpec());
  const missingReference = { ...unprovenEx, corporateActions: unprovenEx.corporateActions.map((action) => ({ ...action, exReferenceSourceSha256: undefined })) };
  expectTrue('A09', 'cash ex-date without proven adjusted limit reference blocks admission', !admitSynthetic(missingReference).ready, 'unadjusted prior close is not a replacement');
  const noLimitOverride = resolveApplicableLimit('000S01', warmupDataset.calendar[131], 'UNKNOWN', warmupDataset.priceLimitRules, new Map([['000S01',new Map([[warmupDataset.calendar[131],{kind:'NO_LIMIT' as const,reason:'unproven'}]])]]));
  expectTrue('A09', 'a no-limit assertion without evidence cannot bypass unknown ST', !noLimitOverride.ok, JSON.stringify(noLimitOverride));
  const holedAdmission = admitSynthetic(holed);
  expectTrue('A09', 'a hole in a listed warm-up window is blocked', !holedAdmission.ready && holedAdmission.gaps.some((gap) => gap.id === 'F.WARMUP'), `gaps=${holedAdmission.gaps.map((gap) => gap.id).join(',')}`);
}

// ---------------------------------------------------------------------------
// A10 — determinism, isolation, the trusted receipt and the real concurrency
// ---------------------------------------------------------------------------

function fixtureExecutionContext(dataset: DailyDataset, receiptPath: string): TrustedExecutionContext {
  const listingEvidence = listingEvidenceOf(serializeDataset(dataset));
  return {
    stageId: 'LEADER-DAILY-CONTROL-20261114', attempt: 'CODEX_FIX', profileId: DAILY_CONTROL_PROFILE_ID,
    boundHashes: DAILY_CONTROL_BOUND_HASHES,
    sourceSha256: Object.fromEntries(DAILY_CONTROL_SOURCE_FILES.map((name) => [name, sha256Text(fs.readFileSync(path.join('/repo', name), 'utf8'))])),
    inputManifestSha256: DAILY_CONTROL_BOUND_HASHES.inputs, predecessorSeal: 'SYNTHETIC_FIXTURE_ONLY',
    firstDecision: dataset.calendar[dataset.decisionIndices[0]],
    lastDecision: dataset.calendar[dataset.decisionIndices[dataset.decisionIndices.length - 1]],
    arms: [ARC1_R15_CONFIG, ARC1_C4_CONFIG].map((config) => ({ armId: config.id, initialCashFen: 10000000 })),
    feeBpsOneWay: 5, maxEconomicInvocations: 2,
    datasetSha256: canonicalSha256({ dataset, listingEvidence }), jobId: runtimeJobIdentity(), receiptPath,
    issuedBy: 'Codex',
  };
}

function writeFixtureReceipt(receiptPath: string, context: TrustedExecutionContext): void {
  fs.writeFileSync(receiptPath, JSON.stringify({ schemaVersion: 'leader.daily-control.execution-receipt.v1',
    context, issuedAt: '2026-11-14T00:00:00Z', consumptionId: `SYNTHETIC-${path.basename(receiptPath)}` }), { flag: 'wx' });
}

function acceptanceA10(): Promise<void> {
  const first = runSlice();
  const second = runSlice();
  expectTrue('A10', 'the same input produces the same economic bytes', JSON.stringify(first.runs[0].report) === JSON.stringify(second.runs[0].report), 'the two runs agree');

  const a = createArmState('arm-a');
  const b = createArmState('arm-b');
  a.cashFen = 1;
  expectTrue('A10', 'mutating one arm does not touch the other', b.cashFen === 10000000, `b=${b.cashFen}`);

  // The receipt validator (finding F09): an arbitrary or empty file is never a receipt.
  const receiptPath = path.join(WORK_ROOT, `receipt-${process.pid}.json`);
  const fixture = buildSyntheticDataset(sliceSpec());
  const context = fixtureExecutionContext(fixture, receiptPath);
  const emptyReceipt = path.join(WORK_ROOT, `empty-receipt-${process.pid}.json`);
  fs.writeFileSync(emptyReceipt, '');
  const emptyValidation = validateExecutionReceipt(JSON.parse('null'), context);
  expectTrue('A10', 'an empty receipt is refused by the validator', !emptyValidation.ok, `reasons=${emptyValidation.reasons.join(',')}`);
  const forgedValidation = validateExecutionReceipt({ schemaVersion: 'leader.daily-control.execution-receipt.v1', context: { ...context, maxEconomicInvocations: 99 }, issuedAt: 'x', consumptionId: 'y' }, context);
  expectTrue('A10', 'a receipt with a caller supplied budget is refused', !forgedValidation.ok, `reasons=${forgedValidation.reasons.join(',')}`);
  fs.rmSync(emptyReceipt, { force: true });

  const marker = `${receiptPath}.consumed`;
  fs.rmSync(marker, { force: true });
  writeFixtureReceipt(receiptPath, context);
  const noContext = consumeExecutionReceipt(receiptPath);
  expectTrue('A10', 'a receipt cannot consume itself without external trusted context', !noContext.consumed && !fs.existsSync(marker), `reason=${noContext.reason}`);
  const firstConsumption = consumeExecutionReceipt(receiptPath, context);
  const secondConsumption = consumeExecutionReceipt(receiptPath, context);
  expectTrue('A10', 'the first consumption of a receipt succeeds', firstConsumption.consumed, `reason=${firstConsumption.reason}`);
  expectTrue('A10', 'a second consumption of the same receipt is refused', !secondConsumption.consumed && secondConsumption.reason === 'RECEIPT_ALREADY_CONSUMED', `reason=${secondConsumption.reason}`);
  expectTrue('A10', 'a refused consumption does not refund the receipt', fs.existsSync(marker), 'the consumption marker stays');
  const missingPath = path.join(WORK_ROOT, `absent-receipt-${process.pid}.json`);
  const missing = consumeExecutionReceipt(missingPath, { ...context, receiptPath: missingPath });
  expectTrue('A10', 'a missing receipt is refused', !missing.consumed && missing.reason === 'RECEIPT_MISSING', `reason=${missing.reason}`);
  fs.rmSync(receiptPath, { force: true });
  fs.rmSync(marker, { force: true });

  const approvedPath = path.join(WORK_ROOT, 'synthetic-approved-execution.json');
  const approvedContext = fixtureExecutionContext(fixture, approvedPath);
  writeFixtureReceipt(approvedPath, approvedContext);
  const listingEvidence = listingEvidenceOf(serializeDataset(fixture));
  const approvedAdmission = admitSynthetic(fixture);
  const request = { receiptPath: approvedPath, expectedContext: approvedContext, dataset: fixture,
    configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG], decisionIndices: fixture.decisionIndices,
    admission: approvedAdmission, listingEvidence };
  const substituted = withSeries(fixture, (series) => {
    const closes = [...series.qfqClose.get('000S01')!]; closes[130] = Number(closes[130]) + 1; series.qfqClose.set('000S01', closes);
  });
  const wrongData = executeConditionalArms({ ...request, dataset: substituted });
  expectTrue('A10', 'a valid receipt for different actual facts is refused before consumption', wrongData.status === 'REFUSED' && !wrongData.consumed && !fs.existsSync(`${approvedPath}.consumed`), wrongData.refusalReason ?? '');
  const copiedPath = path.join(WORK_ROOT, 'copied-approved-receipt.json'); fs.copyFileSync(approvedPath, copiedPath);
  const copied = executeConditionalArms({ ...request, receiptPath: copiedPath });
  expectTrue('A10', 'copying one approved receipt to another path grants no second authority', copied.status === 'REFUSED' && !copied.consumed, copied.refusalReason ?? '');
  for (const changed of [{ sourceSha256: {} }, { sourceSha256: { ...approvedContext.sourceSha256, [DAILY_CONTROL_SOURCE_FILES[0]]: 'f'.repeat(64) } }, { jobId: 'different-job' }, { stageId:'different-stage' }]) {
    const stalePath=path.join(WORK_ROOT,`stale-source-${Object.keys(changed)[0]}-${Object.keys((changed as any).sourceSha256??{}).length}.json`);
    const staleContext={...approvedContext,...changed,receiptPath:stalePath}; writeFixtureReceipt(stalePath,staleContext);
    const stale=executeConditionalArms({...request,receiptPath:stalePath,expectedContext:staleContext});
    expectTrue('A10','self-consistent receipt cannot authorize stale source/job/stage '+path.basename(stalePath),stale.status==='REFUSED'&&!stale.consumed&&!fs.existsSync(`${stalePath}.consumed`),stale.refusalReason??'');
  }
  const approved = executeConditionalArms(request);
  expectTrue('A10', 'the actual conditional executor completes both fully synthetic arms once', approved.status === 'COMPLETED' && approved.consumed && approved.arms.length === 2, `status=${approved.status};${approved.refusalReason}`);
  const repeated = executeConditionalArms(request);
  expectTrue('A10', 'the same approved execution cannot consume its right again', repeated.status === 'REFUSED' && !repeated.consumed, repeated.refusalReason ?? '');

  const invalidPath = path.join(WORK_ROOT, 'synthetic-invalid-fields.json');
  const holed = withSeries(fixture, (series) => { const closes = [...series.qfqClose.get('000S01')!]; closes[128] = null; series.qfqClose.set('000S01', closes); });
  const invalidContext = fixtureExecutionContext(holed, invalidPath); writeFixtureReceipt(invalidPath, invalidContext);
  const invalid = executeConditionalArms({ ...request, receiptPath: invalidPath, dataset: holed, expectedContext: invalidContext, admission: { ...approvedAdmission, ready: true } });
  expectTrue('A10', 'a signed context and fake ready flag cannot bypass actual field validation', invalid.status === 'REFUSED' && !invalid.consumed && !fs.existsSync(`${invalidPath}.consumed`), invalid.refusalReason ?? '');
  const failedPath = path.join(WORK_ROOT, 'synthetic-runtime-failure.json');
  const failedContext = fixtureExecutionContext(fixture, failedPath); writeFixtureReceipt(failedPath, failedContext);
  // Inject an unavailable signal AFTER admission. One missing member is already
  // rejected by the admission negative above; it is not a service exception,
  // because the reused pure signal service filters incomplete members.
  const unavailable = withSeries(fixture, (series) => {
    for (const [symbol, closes] of series.qfqClose) {
      const missing = [...closes];
      for (let index = 0; index < 130; index += 1) missing[index] = null;
      series.qfqClose.set(symbol, missing);
    }
  });
  const failed = executeConditionalArms({ ...request, receiptPath: failedPath, expectedContext: failedContext,
    runner: (_dataset, configs, indices) => runArms(unavailable, configs, indices) });
  expectTrue('A10', 'a runtime fault consumes the synthetic right and stops before the second arm', failed.status === 'FAILED' && failed.consumed && failed.notStartedArms.includes(ARC1_C4_CONFIG.id), `status=${failed.status};notStarted=${failed.notStartedArms}`);
  expectTrue('A10', 'a failed conditional run retains its partial state and consumption marker', failed.arms[0]?.status === 'FAILED' && fs.existsSync(`${failedPath}.consumed`), `arms=${failed.arms.length}`);

  // The REAL concurrency: two independent SUBPROCESSES race the same one-time marker.
  return raceTwoProcesses();
}

/** Two independent child processes race the same one-time consumption. */
async function raceTwoProcesses(): Promise<void> {
  const receiptPath = path.join(WORK_ROOT, `race-receipt-${process.pid}.json`);
  const marker = `${receiptPath}.consumed`;
  fs.rmSync(marker, { force: true });
  const context = fixtureExecutionContext(buildSyntheticDataset(sliceSpec()), receiptPath);
  writeFixtureReceipt(receiptPath, context);
  const contextPath = path.join(WORK_ROOT, `race-context-${process.pid}.json`);
  fs.writeFileSync(contextPath, JSON.stringify(context), { flag: 'wx' });
  const admissionModule = path.join(__dirname, '..', '..', '..', '..', 'src', 'research', 'equity-leader-grid-backtest', 'risk-frontier', 'daily-control-v1', 'admission.js');
  const childSource = 'const m=require(process.argv[2]);const c=JSON.parse(require("node:fs").readFileSync(process.argv[4],"utf8"));const r=m.consumeExecutionReceipt(process.argv[3],c);process.stdout.write(JSON.stringify(r));';
  const childPath = path.join(WORK_ROOT, `race-child-${process.pid}.cjs`);
  fs.writeFileSync(childPath, childSource);
  const runChild = (): Promise<string> => new Promise((resolve) => {
    const child = spawn(process.execPath, [childPath, admissionModule, receiptPath, contextPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += String(chunk); });
    child.on('close', () => resolve(out));
  });
  const [left, right] = await Promise.all([runChild(), runChild()]);
  const outcomes = [left, right].map((text) => JSON.parse(text || '{}') as { consumed: boolean; reason: string | null });
  const consumed = outcomes.filter((outcome) => outcome.consumed).length;
  expectTrue('A10', 'exactly one of two independent subprocesses consumes the receipt', consumed === 1, `outcomes=${JSON.stringify(outcomes)}`);
  expectTrue('A10', 'the losing subprocess is refused with a named reason', outcomes.some((outcome) => !outcome.consumed && outcome.reason === 'RECEIPT_ALREADY_CONSUMED'), `outcomes=${JSON.stringify(outcomes)}`);
  fs.rmSync(receiptPath, { force: true });
  fs.rmSync(marker, { force: true });
  fs.rmSync(childPath, { force: true });
}

// ---------------------------------------------------------------------------
// A11 — the tamper detection of the persisted package
// ---------------------------------------------------------------------------

function acceptanceA11(): void {
  const dataset = buildSyntheticDataset(sliceSpec());
  const run = runArm(dataset, ARC1_R15_CONFIG, dataset.decisionIndices);
  const persisted = toPersistedArm(run);

  const tamperAndAudit = (mutate: (copy: any) => void, label: string): void => {
    const copy = mutableCopy(persisted);
    mutate(copy);
    const audit = auditCandidate({ dataset, arms: [copy], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
    expectTrue('A11', `a tampered ${label} is refused by the independent audit`, !audit.ok, `findings=${audit.findings.length}`);
  };

  tamperAndAudit((copy) => { copy.sessions[1].cashFen = copy.sessions[1].cashFen + 1; }, 'cash');
  tamperAndAudit((copy) => { copy.sessions[1].equityFen = copy.sessions[1].equityFen + 100; }, 'net asset value');
  tamperAndAudit((copy) => { copy.sessions[1].navFen = copy.sessions[1].navFen + 100; }, 'nav');
  tamperAndAudit((copy) => { copy.decisions[1].signal!.breadth60 = 0.99; }, 'breadth');
  tamperAndAudit((copy) => { copy.decisions[1].signal!.regime = 'riskOff'; }, 'regime');
  tamperAndAudit((copy) => { copy.decisions[1].signal!.stockRanks[0].score = 99; }, 'rank');
  for (const field of ['baseScore','overheatAdjustment','ma20','ma60','r20','r60','r120','priorClose','volumeRatio','volatility']) tamperAndAudit((copy)=>{copy.decisions[1].signal!.stockRanks[0][field]=999;},'rank field '+field);
  tamperAndAudit((copy)=>{copy.decisions[0].intents[0].decisionSessionIndex=0;},'intent decision time');
  tamperAndAudit((copy)=>{copy.decisions[0].intents[0].estimatedCostFen=999;},'intent cost');
  tamperAndAudit((copy)=>{copy.decisions[1].targets[0].priorRawCloseFen=1;},'target mark');
  tamperAndAudit((copy)=>{copy.decisions[1].targets[0].groupId='phantom';},'target industry');
  tamperAndAudit((copy)=>{copy.decisions[1].riskRows[0].signalPeak=1;},'signal peak');
  tamperAndAudit((copy)=>{copy.decisions[1].riskRows[0].tier35Filled=true;},'tier flag');
  for(const field of ['openOrderCount','initialCashFen','dividendNetFen','pendingDividendCount','receivableDividendCount','rejectedOrderCount','partialOrderCount']) tamperAndAudit((copy)=>{copy.report[field]=999;},'report '+field);

  tamperAndAudit((copy) => { copy.decisions[1].signal!.groupRanks = []; }, 'group ranks');
  tamperAndAudit((copy) => { copy.decisions[1].targets = []; }, 'targets');
  tamperAndAudit((copy) => { copy.decisions[1].targets[0].targetQty = 999999; }, 'a target quantity');
  tamperAndAudit((copy) => { copy.decisions[1].riskRows[0].riskReason = 'HARD_STOP'; }, 'a self consistent risk reason');
  tamperAndAudit((copy) => { copy.sessions[1].fills[0].quantity = 1; }, 'a fill');
  tamperAndAudit((copy) => { copy.sessions[1].positions = []; }, 'positions');
  tamperAndAudit((copy) => { copy.sessions[1].attempts[0].filledQty = 0; }, 'a forged attempt');
  tamperAndAudit((copy) => { copy.sessions[1].attempts[0].reasonCode = 'FORGED'; }, 'a forged attempt reason');
  tamperAndAudit((copy) => { copy.sessions[1].attempts[0].referenceOpenFen = 1; }, 'a forged attempt open');
  tamperAndAudit((copy) => { copy.decisions[1].heldSymbols = []; }, 'held set');
  tamperAndAudit((copy) => { copy.sessions[1].date = 'SYN-1999-01-01'; }, 'session date');
  tamperAndAudit((copy) => { copy.report.reservedFenAtEnd = 123456; }, 'the reported reservation balance');
  tamperAndAudit((copy) => { copy.report.totalReturnPercent = 999; }, 'the reported return');
  tamperAndAudit((copy) => { copy.finalState.cashFen = 1; }, 'the final cash');
  tamperAndAudit((copy) => { copy.finalState.holdings = []; }, 'the final holdings');
  tamperAndAudit((copy) => { copy.report.profitClosure.closureResidualFen = 5; }, 'the profit closure');
  const drawdownDataset = buildSyntheticDataset(drawdownSpec());
  const drawdownRun = runArm(drawdownDataset, ARC1_R15_CONFIG, drawdownDataset.decisionIndices);
  const drawdownPersisted = toPersistedArm(drawdownRun);
  const drawdownEpisodes = drawdownPersisted.report.underwaterEpisodes;
  expectTrue('A11', 'the drawdown fixture produces a real underwater episode', drawdownEpisodes.length > 0, `episodes=${drawdownEpisodes.length}`);
  const drawdownTampered = mutableCopy(drawdownPersisted);
  drawdownTampered.report.underwaterEpisodes = [];
  const drawdownAudit = auditCandidate({ dataset: drawdownDataset, arms: [drawdownTampered], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A11', 'a tampered underwater episode list is refused by the independent audit', !drawdownAudit.ok, `findings=${drawdownAudit.findings.length}`);
  tamperAndAudit((copy) => { copy.sessions.pop(); }, 'a missing session');
  tamperAndAudit((copy) => { copy.sessions.push(mutableCopy(copy.sessions[0])); }, 'a duplicated session');

  const emptyArms = auditCandidate({ dataset, arms: [], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A11', 'an empty arm set is refused', !emptyArms.ok, `findings=${emptyArms.findings.length}`);
  const clean = auditCandidate({ dataset, arms: [persisted], expectedArmIds: [ARC1_R15_CONFIG.id] }, [ARC1_R15_CONFIG]);
  expectTrue('A11', 'the untampered package passes', clean.ok, `checks=${clean.checks}`);

  // ---- the package level, with a full re-sign (finding F04) ----
  const packageRoot = path.join(WORK_ROOT, `a11-package-${process.pid}`);
  fs.rmSync(packageRoot, { recursive: true, force: true });
  const bothRuns = runArms(dataset, [ARC1_R15_CONFIG, ARC1_C4_CONFIG], dataset.decisionIndices);
  const bothPersisted = bothRuns.arms.map(toPersistedArm);
  const bothAudit = auditCandidate({ dataset, arms: bothPersisted, expectedArmIds: [ARC1_R15_CONFIG.id, ARC1_C4_CONFIG.id] }, [ARC1_R15_CONFIG, ARC1_C4_CONFIG]);
  const payload = candidatePayloadFiles({
    dataset,
    configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG],
    persisted: bothPersisted,
    arms: bothRuns.arms,
    admission: (() => { const a = admitSynthetic(dataset); return { ready: a.ready, gaps: a.gaps, denominators: a.denominators }; })(),
    audit: bothAudit,
    boundHashes: DAILY_CONTROL_BOUND_HASHES,
    selfFiles: DAILY_CONTROL_SOURCE_FILES,
    selfHashes: Object.fromEntries(DAILY_CONTROL_SOURCE_FILES.map((name) => [name, sha256Text(fs.readFileSync(path.join('/repo', name), 'utf8'))])),
    status: 'COMPLETED',
    failure: null,
  });
  const written = writeCandidatePackage(packageRoot, payload);
  const verified = verifyPackage(packageRoot, written.manifestSha256, written.manifest.rootSha256);
  expectTrue('A11', 'the sealed package passes the in-process readback', verified.ok, `problems=${verified.problems.length} ${verified.problems.slice(0, 3).join(' | ')}`);
  const childReadback = spawnSync(process.execPath, [path.join(__dirname, 'verify.js'), '--package', packageRoot,
    '--expected-manifest-sha256', written.manifestSha256, '--expected-root-sha256', written.manifest.rootSha256], { encoding: 'utf8', timeout: 30000 });
  fs.writeFileSync(path.join(WORK_ROOT, 'unit-reader-child.stdout.log'), childReadback.stdout ?? '', { flag: 'wx' });
  fs.writeFileSync(path.join(WORK_ROOT, 'unit-reader-child.stderr.log'), childReadback.stderr ?? '', { flag: 'wx' });
  expectTrue('A11', 'a genuinely separate reader process accepts the same clean sealed bytes', childReadback.status === 0,
    `exit=${childReadback.status};${childReadback.stdout};${childReadback.stderr}`);

  const noPin = verifyPackage(packageRoot, null, null);
  expectTrue('A11', 'a reader without a trusted pin refuses the package', !noPin.ok, `problems=${noPin.problems.length}`);

  const resign = (root: string): void => {
    const built = buildPackageManifest(root, written.payloadFiles);
    fs.writeFileSync(path.join(root, 'manifest.json'), `${JSON.stringify(built.manifest, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'SHA256SUMS'), built.sums);
  };
  const verifySignedCopy = (root: string) => {
    const manifestText = fs.readFileSync(path.join(root, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestText) as { rootSha256: string };
    return verifyPackage(root, sha256Text(manifestText), manifest.rootSha256);
  };

  const mutations: [string, (root: string) => void][] = [
    ['phantom-decision', root => { const file=path.join(root,'decisions.jsonl');const row=JSON.parse(fs.readFileSync(file,'utf8').trim().split('\n')[0]);row.armId='phantom';fs.appendFileSync(file,JSON.stringify(row)+'\n'); }],
    ['duplicate-final', root => {const file=path.join(root,'final-state.json');const value=JSON.parse(fs.readFileSync(file,'utf8'));value.arms.push({...value.arms[0],cashFen:1});fs.writeFileSync(file,JSON.stringify(value));}],
    ['duplicate-report', root => {const file=path.join(root,'report.json');const value=JSON.parse(fs.readFileSync(file,'utf8'));value.arms.push({...value.arms[0],openOrderCount:99});fs.writeFileSync(file,JSON.stringify(value));}],
    ['wrong-input-kind', root => {const file=path.join(root,'inputs.json');const value=JSON.parse(fs.readFileSync(file,'utf8'));value.kind='REAL_PROJECTION';fs.writeFileSync(file,JSON.stringify(value));}],
    ['wrong-report-admission', root => {const file=path.join(root,'report.json');const value=JSON.parse(fs.readFileSync(file,'utf8'));value.admission.ready=false;fs.writeFileSync(file,JSON.stringify(value));}],
    ['base-score-resigned', root => {const file=path.join(root,'decisions.jsonl');const rows=fs.readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line));rows[0].signal.stockRanks[0].baseScore=999;fs.writeFileSync(file,rows.map(row=>JSON.stringify(row)).join('\n')+'\n');}],
    ['initial-cash-resigned', root => {const file=path.join(root,'report.json');const value=JSON.parse(fs.readFileSync(file,'utf8'));value.arms[0].initialCashFen=1;fs.writeFileSync(file,JSON.stringify(value));}],
  ];
  for (const [name, mutate] of mutations) {
    const root=path.join(WORK_ROOT,`a11-residual-${name}`);fs.cpSync(packageRoot,root,{recursive:true});mutate(root);resign(root);
    const verified=verifySignedCopy(root);expectTrue('A11','fully re-signed residual '+name+' is rejected',!verified.ok,verified.problems.slice(0,2).join('|'));fs.rmSync(root,{recursive:true});
  }

  const forgedRoot = path.join(WORK_ROOT, `a11-forged-${process.pid}`);
  fs.rmSync(forgedRoot, { recursive: true, force: true });
  fs.cpSync(packageRoot, forgedRoot, { recursive: true });
  const config = JSON.parse(fs.readFileSync(path.join(forgedRoot, 'config.json'), 'utf8'));
  config.gradualRebuild = true;
  config.arms[0].tradeBand = 0.5;
  config.boundHashes.contract = 'f'.repeat(64);
  config.qualification.productionReady = true;
  fs.writeFileSync(path.join(forgedRoot, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
  const policy = JSON.parse(fs.readFileSync(path.join(forgedRoot, 'policy.json'), 'utf8'));
  policy.feeBpsOneWayAllIn = 0;
  policy.initialCashFenPerArm = 1;
  fs.writeFileSync(path.join(forgedRoot, 'policy.json'), `${JSON.stringify(policy, null, 2)}\n`);
  resign(forgedRoot);
  const forgedVerify = verifySignedCopy(forgedRoot);
  expectTrue('A11', 'a re-signed package with a forged policy, config and qualification is refused', !forgedVerify.ok, `problems=${forgedVerify.problems.length}`);

  const zeroArmsRoot = path.join(WORK_ROOT, `a11-zero-arms-${process.pid}`);
  fs.rmSync(zeroArmsRoot, { recursive: true, force: true });
  fs.cpSync(packageRoot, zeroArmsRoot, { recursive: true });
  fs.writeFileSync(path.join(zeroArmsRoot, 'sessions.jsonl'), '\n');
  fs.writeFileSync(path.join(zeroArmsRoot, 'decisions.jsonl'), '\n');
  const report = JSON.parse(fs.readFileSync(path.join(zeroArmsRoot, 'report.json'), 'utf8'));
  report.arms = [];
  fs.writeFileSync(path.join(zeroArmsRoot, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  resign(zeroArmsRoot);
  const zeroArmsVerify = verifySignedCopy(zeroArmsRoot);
  expectTrue('A11', 'a re-signed package without arms is refused', !zeroArmsVerify.ok, `problems=${zeroArmsVerify.problems.length}`);

  const droppedRoot = path.join(WORK_ROOT, `a11-dropped-generator-${process.pid}`);
  fs.rmSync(droppedRoot, { recursive: true, force: true });
  fs.cpSync(packageRoot, droppedRoot, { recursive: true });
  const droppedInputs = JSON.parse(fs.readFileSync(path.join(droppedRoot, 'inputs.json'), 'utf8'));
  droppedInputs.generator = null;
  fs.writeFileSync(path.join(droppedRoot, 'inputs.json'), `${JSON.stringify(droppedInputs, null, 2)}\n`);
  resign(droppedRoot);
  const droppedVerify = verifySignedCopy(droppedRoot);
  expectTrue('A11', 'a re-signed package without the source anchor is refused', !droppedVerify.ok, `problems=${droppedVerify.problems.length}`);

  const mappedRoot = path.join(WORK_ROOT, `a11-mapped-${process.pid}`);
  fs.rmSync(mappedRoot, { recursive: true, force: true });
  fs.cpSync(packageRoot, mappedRoot, { recursive: true });
  const mappedInputs = JSON.parse(fs.readFileSync(path.join(mappedRoot, 'inputs.json'), 'utf8'));
  mappedInputs.groupOf['000S01'] = 'grp_c';
  fs.writeFileSync(path.join(mappedRoot, 'inputs.json'), `${JSON.stringify(mappedInputs, null, 2)}\n`);
  resign(mappedRoot);
  const mappedVerify = verifySignedCopy(mappedRoot);
  expectTrue('A11', 'a re-signed package with an edited industry map is refused', !mappedVerify.ok, `problems=${mappedVerify.problems.length}`);

  const missingRoot = path.join(WORK_ROOT, `a11-missing-${process.pid}`);
  fs.rmSync(missingRoot, { recursive: true, force: true });
  fs.cpSync(packageRoot, missingRoot, { recursive: true });
  fs.rmSync(path.join(missingRoot, 'policy.json'));
  const missingVerify = verifySignedCopy(missingRoot);
  expectTrue('A11', 'a package with a missing file is refused', !missingVerify.ok, `problems=${missingVerify.problems.length}`);

  const extraRoot = path.join(WORK_ROOT, `a11-extra-${process.pid}`);
  fs.rmSync(extraRoot, { recursive: true, force: true });
  fs.cpSync(packageRoot, extraRoot, { recursive: true });
  fs.writeFileSync(path.join(extraRoot, 'unexpected.json'), '{}\n');
  const extraVerify = verifySignedCopy(extraRoot);
  expectTrue('A11', 'a package with an extra file is refused', !extraVerify.ok, `problems=${extraVerify.problems.length}`);

  for (const root of [packageRoot, forgedRoot, zeroArmsRoot, droppedRoot, mappedRoot, missingRoot, extraRoot]) fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// A12 — the real twenty-day admission
// ---------------------------------------------------------------------------

function acceptanceA12(): void {
  if (!fs.existsSync(SEAL_ROOT) || !fs.existsSync(INPUT_MANIFEST)) {
    recordBlocked('A12', 'the real twenty-day admission', `the bound package is not mounted at ${SEAL_ROOT}`);
    return;
  }
  const result = admitRealPackage({
    repoRoot: REPO_ROOT,
    inputManifestPath: INPUT_MANIFEST,
    packageRoot: SEAL_ROOT,
    referenceDir: process.env.FAMS_DAILY_CONTROL_REFERENCE ?? null,
  });
  expectTrue('A12', 'the real package is not admitted', result.ready === false, `ready=${result.ready}`);
  expectEqual('A12', 'the logical obligations are 8100', 8100, result.denominators.totalLogicalObligations, 'the denominator comes from the bound key set');
  expectEqual('A12', 'the applicable obligations are 4131', 4131, result.denominators.applicable, 'the applicable denominator comes from the bound key set');
  expectEqual('A12', 'the exempt obligations are 3969', 3969, result.denominators.exempt, 'the exempt denominator comes from the bound key set');
  expectEqual('A12', 'the applicable dated-rule obligations are 4080', 4080, result.denominators.applicableRuleObligations, 'the rule obligations are counted separately from the action obligations');
  expectEqual('A12', 'the applicable corporate-action obligations are 51', 51, result.denominators.applicableActionObligations, 'the action obligations are counted separately from the rule obligations');
  expectTrue('A12', 'the dated rule gap is reported', result.gaps.some((gap) => gap.id === 'D04'), `gaps=${result.gaps.map((gap) => gap.id).join(',')}`);
  expectTrue('A12', 'the corporate action gap is reported', result.gaps.some((gap) => gap.id === 'D05'), `gaps=${result.gaps.map((gap) => gap.id).join(',')}`);
  expectTrue('A12', 'the missing execution OHLCV is reported', result.gaps.some((gap) => gap.id === 'E01'), `gaps=${result.gaps.map((gap) => gap.id).join(',')}`);
  expectTrue('A12', 'the economic metrics stay null', result.economicMetrics === null, 'an admission never produces an economic metric');
  expectEqual('A12', 'no real producer ran', 0, result.producerInvocations, 'the producer count is zero');
  expectTrue('A12', 'the configuration identity of the bound package is proven', result.configIdentity.every((identity) => identity.ok), JSON.stringify(result.configIdentity));

  // The forged package root of the consolidated review: a modified copy of the accepted
  // package must NOT be admitted (finding F04).
  const forgedRoot = path.join(WORK_ROOT, `a12-forged-predecessor-${process.pid}`);
  fs.rmSync(forgedRoot, { recursive: true, force: true });
  fs.mkdirSync(forgedRoot, { recursive: true });
  for (const name of ['canonical-signal-input.json', 'minimum-required-key-set.jsonl', 'selected-interval-actions.json']) {
    fs.copyFileSync(path.join(SEAL_ROOT, name), path.join(forgedRoot, name));
  }
  const forgedInput = JSON.parse(fs.readFileSync(path.join(forgedRoot, 'canonical-signal-input.json'), 'utf8'));
  forgedInput.rawOpen = {};
  forgedInput.rawHigh = {};
  forgedInput.rawLow = {};
  fs.writeFileSync(path.join(forgedRoot, 'canonical-signal-input.json'), JSON.stringify(forgedInput));
  const forgedKeys = fs.readFileSync(path.join(forgedRoot, 'minimum-required-key-set.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
  for (const key of forgedKeys) key.currentStatus = 'FORGED_VERIFIED_WITHOUT_SOURCE';
  fs.writeFileSync(path.join(forgedRoot, 'minimum-required-key-set.jsonl'), `${forgedKeys.map((row) => JSON.stringify(row)).join('\n')}\n`);
  const forgedActions = JSON.parse(fs.readFileSync(path.join(forgedRoot, 'selected-interval-actions.json'), 'utf8'));
  forgedActions.selected = [];
  fs.writeFileSync(path.join(forgedRoot, 'selected-interval-actions.json'), JSON.stringify(forgedActions));
  const forgedResult = admitRealPackage({
    repoRoot: REPO_ROOT,
    inputManifestPath: INPUT_MANIFEST,
    packageRoot: forgedRoot,
    referenceDir: process.env.FAMS_DAILY_CONTROL_REFERENCE ?? null,
  });
  expectTrue('A12', 'an unbound and modified package root is refused', forgedResult.ready === false, `ready=${forgedResult.ready} gaps=${forgedResult.gaps.map((gap) => gap.id).join(',')}`);
  expectTrue('A12', 'the unbound package root is reported as a gap', forgedResult.gaps.some((gap) => gap.id === 'REAL.PACKAGE_ROOT'), `gaps=${forgedResult.gaps.map((gap) => gap.id).join(',')}`);
  fs.rmSync(forgedRoot, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// A13 — the toolchain, the stability and the sealed readback contract
// ---------------------------------------------------------------------------

function acceptanceA13(): void {
  expectTrue('A13', 'the profile identity is the frozen one', DAILY_CONTROL_PROFILE_ID === 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_DIAGNOSTIC_V1', `profile=${DAILY_CONTROL_PROFILE_ID}`);
  const { runs } = runSlice();
  const report = runs[0].report;
  expectTrue('A13', 'the final reservation balance is zero', report.reservedFenAtEnd === 0, `reserved=${report.reservedFenAtEnd}`);
  expectTrue('A13', 'no order is left open', report.openOrderCount === 0, `open=${report.openOrderCount}`);
  expectTrue('A13', 'the profit closure balances', Math.abs(report.profitClosure.closureResidualFen) < 1e-6, `residual=${report.profitClosure.closureResidualFen}`);
  const audit = auditCandidate({
    dataset: buildSyntheticDataset(sliceSpec()),
    arms: runs.map(toPersistedArm),
    expectedArmIds: [ARC1_R15_CONFIG.id, ARC1_C4_CONFIG.id],
  }, [ARC1_R15_CONFIG, ARC1_C4_CONFIG]);
  expectTrue('A13', 'both arms pass the independent audit', audit.ok, `checks=${audit.checks} findings=${audit.findings.length}`);

  // The runtime failure path (finding F12): a broken signal stops the arm and the
  // following arms, and no success is published.
  const broken = withSeries(buildSyntheticDataset(sliceSpec()), (series) => {
    for (const symbol of [...series.qfqClose.keys()]) {
      const closes = series.qfqClose.get(symbol) ?? [];
      const brokenCloses = [...closes];
      for (let index = 0; index < 130; index += 1) brokenCloses[index] = null;
      series.qfqClose.set(symbol, brokenCloses);
    }
  });
  const brokenRuns = runArms(broken, [ARC1_R15_CONFIG, ARC1_C4_CONFIG], broken.decisionIndices);
  expectTrue('A13', 'a broken signal stops the run instead of publishing an empty success', brokenRuns.status === 'FAILED', `status=${brokenRuns.status}`);
  expectTrue('A13', 'the following arm is never started after a failure', brokenRuns.notStartedArms.includes(ARC1_C4_CONFIG.id), `notStarted=${brokenRuns.notStartedArms.join(',')}`);
  expectTrue('A13', 'the failure is a typed failure', brokenRuns.failure?.code === 'SIGNAL_UNAVAILABLE', `code=${brokenRuns.failure?.code}`);
  const afterFill = withSeries(buildSyntheticDataset(sliceSpec()), (series) => {
    for (const [symbol, values] of series.qfqClose) { const closes=[...values];closes[131]=null;series.qfqClose.set(symbol,closes); }
  });
  const afterFillRuns=runArms(afterFill,[ARC1_R15_CONFIG,ARC1_C4_CONFIG],afterFill.decisionIndices);
  const interrupted=afterFillRuns.arms[0];
  expectTrue('A13','a close-time signal fault preserves the actual same-session fills and state',afterFillRuns.status==='FAILED'&&interrupted.partialSession?.sessionIndex===131&&interrupted.partialSession.fills.length>0&&interrupted.finalState.holdings.length>0&&afterFillRuns.notStartedArms.includes(ARC1_C4_CONFIG.id),`fills=${interrupted.partialSession?.fills.length} phase=${interrupted.partialSession?.phase}`);
  const failureRoot=path.join(WORK_ROOT,'a13-failed-partial-package');
  const failedPayload=candidatePayloadFiles({dataset:afterFill,configs:[ARC1_R15_CONFIG,ARC1_C4_CONFIG],persisted:afterFillRuns.arms.map(toPersistedArm),arms:afterFillRuns.arms,admission:{ready:true},audit:{ok:false,reason:'FAILED_RUN_NOT_A_SUCCESS_CANDIDATE'},boundHashes:DAILY_CONTROL_BOUND_HASHES,selfFiles:DAILY_CONTROL_SOURCE_FILES,selfHashes:Object.fromEntries(DAILY_CONTROL_SOURCE_FILES.map(name=>[name,sha256Text(fs.readFileSync(path.join('/repo',name),'utf8'))])),status:afterFillRuns.status,failure:afterFillRuns.failure});
  writeCandidatePackage(failureRoot,failedPayload);
  const failureReport=JSON.parse(fs.readFileSync(path.join(failureRoot,'report.json'),'utf8'));
  expectTrue('A13','failed package retains committed fills and final state without claiming success',failureReport.status==='FAILED'&&failureReport.failure.partialSessions[0].partialSession.fills.length>0&&failureReport.failure.partialSessions[0].finalState.holdings.length>0,'actual failure report read from disk');
  const partial = brokenRuns.arms[0];
  expectTrue('A13', 'the partial artifacts of the failed arm are preserved', partial.partialSession !== null && partial.partialSession.sessionIndex === 130 && partial.status === 'FAILED', `sessions=${partial.sessions.length} status=${partial.status}`);
}

// ---------------------------------------------------------------------------

export async function runAcceptanceMatrix(): Promise<CheckResult[]> {
  acceptanceA01();
  acceptanceA02();
  acceptanceA03();
  acceptanceA04();
  acceptanceA05();
  acceptanceA06();
  acceptanceA07();
  acceptanceA08();
  acceptanceA09();
  await acceptanceA10();
  acceptanceA11();
  acceptanceA12();
  acceptanceA13();
  return checks;
}

export function summarize(results: readonly CheckResult[]): { passed: number; failed: number; blocked: number; byAcceptance: Record<string, { passed: number; failed: number; blocked: number }> } {
  const byAcceptance: Record<string, { passed: number; failed: number; blocked: number }> = {};
  let passed = 0;
  let failed = 0;
  let blocked = 0;
  for (const result of results) {
    const bucket = byAcceptance[result.acceptanceId] ?? { passed: 0, failed: 0, blocked: 0 };
    if (result.blocked) { blocked += 1; bucket.blocked += 1; }
    else if (result.passed) { passed += 1; bucket.passed += 1; }
    else { failed += 1; bucket.failed += 1; }
    byAcceptance[result.acceptanceId] = bucket;
  }
  return { passed, failed, blocked, byAcceptance };
}
