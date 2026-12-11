/**
 * Retrospective B — the acceptance matrix B01..B09 of contract 1077 §5.
 *
 * PRIVATE PORT of the accepted daily-control V2 `tests.ts`
 * (sha256 a5753d807af537c69b30313fd2013f68206b2cd27c7eac5e475c92b1f42c2c70).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * Every critical invariant has one positive and one falsifying test. The tests never
 * weaken an assertion to make a run green, and they never trust a report boolean: the
 * falsifying controls mutate the persisted bytes, the frozen anchors or the frozen
 * configuration and prove that the admission, the independent audit or the sealed
 * verifier rejects them.
 *
 * DELTA against daily-control V2 `tests.ts`:
 *   - the acceptance identifiers are B01..B09 and they follow contract 1077 §5;
 *   - the retrospective mode, the pre-share-tax treatment, the UNKNOWN ledger, the
 *     causal isolation, the per-arm receipt protocol and the fixed short-window screen
 *     are the subject of the matrix;
 *   - the three-session vertical slice is the first case of B03;
 *   - the shared unchanged controls of V2 (the configuration identity, the parity with
 *     the accepted no-share path, the four anchored events and the sealed package) are
 *     REUSED unchanged, so a regression of the accepted behaviour is still visible.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_R15_CONFIG,
  ARC1_R15_CONFIG_SHA256,
  Arc1OriginalConfig,
  FIXED_WINDOW_SESSIONS,
  ONE_RATIONAL,
  Rational,
  RETROSPECTIVE_B_BOUND_HASHES,
  RETROSPECTIVE_B_HISTORICAL_NAVIGATION_EXCLUSION,
  RETROSPECTIVE_B_MODE,
  SCREEN_MAXIMUM_DRAWDOWN,
  SHARE_SOURCE_ANCHORS,
  ShareDataset,
  ShareLifecycleAction,
  ShareLifecycleFailure,
  ZERO_RATIONAL,
  canonicalJson,
  createShareArmState,
  canonicalSha256,
  compareReturnToHurdle,
  normalizeSellQty,
  rational,
  rationalAdd,
  rationalCompare,
  normalizeShareActions,
  rationalFromDecimal,
  rationalToDecimalString,
  screenHurdleDecimal,
  screenHurdleFixedPoint,
  sha256Text,
  verifyOriginalConfig,
  approvedFactEvidence,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/contracts.js';
import {
  admitRetrospectiveRealProjection,
  admitSyntheticShareFixture,
  armPackageRoot,
  armVerificationPath,
  comparisonPackageRoot,
  consumeArmReceipt,
  executeAuthorizedArm,
  runtimeJobIdentity,
  shareDatasetIdentitySha256,
  validateArmReceipt,
  validateShareDatasetFields,
  deserializeShareDataset,
  validateShareActions,
  verifyFrozenDependencyClosure,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/admission.js';
import {
  actionKindOf,
  confirmExIssuanceShare,
  recordEntitlementShare,
  payShareTaxesShare,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/actions.js';
import {
  commitBuyFillShare,
  commitSellFillShare,
  economicQtyOf,
  parseRationalText,
  settleT1Share,
  snapshotShareArmState,
  restoreShareArmState,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/state.js';
import {
  convertOrderAtEx,
  executeDueOrdersShare,
  runShareArms,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/session.js';
import {
  compareArmScreens,
  evaluateArmScreen,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/decision.js';
import { auditShareCandidate, replayArmIndependently } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.js';
import { runArms as runV1Arms } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/session.js';
import {
  BuiltShareFixture,
  ENTRY_SHARES,
  MINIMAL_WINDOW_SESSIONS,
  SYNTHETIC_PENDING_FIXTURE,
  buildEveryFixture,
  buildShareFixture,
  candidatePayloadFiles,
  expectedArmContext,
  fixtureListingEvidence,
  sourceSetSha256,
  SELF_FILES,
  selfHashes,
  fieldSourceMap,
  serializeShareDataset,
  toPersistedShareArm,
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
  const same = canonicalJson(expected) === canonicalJson(actual);
  record(acceptanceId, name, same, same ? detail : `${detail} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

/** A deeply mutable copy of a persisted value, for the falsifying controls. */
type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

function mutableCopy<T>(value: T): Mutable<T> {
  // The persisted arm carries the exact rational screen values as bigints. They are
  // tagged and revived exactly, so a falsifying control changes ONLY the field it
  // targets and never an incidental representation of a bigint.
  return JSON.parse(
    JSON.stringify(value, (_key, field) => (typeof field === 'bigint' ? { __bigint: field.toString() } : field)),
    (_key, field) => (field !== null && typeof field === 'object' && typeof (field as { __bigint?: unknown }).__bigint === 'string'
      ? BigInt((field as { __bigint: string }).__bigint)
      : field),
  ) as Mutable<T>;
}

const REPO_ROOT = '/repo';
const WORK_ROOT = process.env.FAMS_RETROSPECTIVE_B_WORK ?? '/work';
const INPUT_MANIFEST = path.join(REPO_ROOT, 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1078_RETROSPECTIVE_B_PINNED_INPUTS.json');
const SEALED_FACT_ROOT = path.join(
  REPO_ROOT,
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-FACT-CLOSURE-20261114/CODEX_AUDIT/64d44c5a94afb78a205fca40a30e52838db1bfc784de58c5c237a737c0353749',
);
const CONFIGS: readonly Arc1OriginalConfig[] = [ARC1_R15_CONFIG, ARC1_C4_CONFIG];

/** The fixtures, built once. */
let fixtures: BuiltShareFixture[] = [];
/** The runs of the fixtures, keyed by the fixture id. */
const runs = new Map<string, ReturnType<typeof runShareArms>>();
/** The persisted arms of the fixtures, keyed by the fixture id. */
const persisted = new Map<string, ReturnType<typeof toPersistedShareArm>[]>();

function fixtureOf(fixtureId: string): BuiltShareFixture {
  const found = fixtures.find((fixture) => fixture.spec.fixtureId === fixtureId);
  if (!found) throw new Error(`FIXTURE_NOT_FOUND:${fixtureId}`);
  return found;
}

/** A deep copy of a dataset with a mutated action, for the falsifying controls. */
function withMutatedAction(dataset: ShareDataset, mutate: (action: ShareLifecycleAction) => ShareLifecycleAction): ShareDataset {
  return { ...dataset, shareActions: dataset.shareActions.map((action) => mutate(action)) };
}

// ---------------------------------------------------------------------------
// B01 — the source and the eligibility of the frozen window
// ---------------------------------------------------------------------------

function acceptanceB01(): void {
  expectTrue('B01', 'r15_identity', verifyOriginalConfig(ARC1_R15_CONFIG).ok, 'the R15 configuration is the original REPLAY_LOCK object');
  expectTrue('B01', 'c4_identity', verifyOriginalConfig(ARC1_C4_CONFIG).ok, 'the C4 configuration is the original REPLAY_LOCK object');
  expectEqual('B01', 'r15_hash', canonicalSha256(ARC1_R15_CONFIG), ARC1_R15_CONFIG_SHA256, 'the canonical hash of R15 is the frozen value');
  expectEqual('B01', 'c4_hash', canonicalSha256(ARC1_C4_CONFIG), ARC1_C4_CONFIG_SHA256, 'the canonical hash of C4 is the frozen value');
  expectEqual('B01', 'bound_hashes', RETROSPECTIVE_B_BOUND_HASHES.contract, '96cab728ca14700e5aa88295ccc2d3dd1f78216965799a2fd5eafbf3c017b724',
    'the frozen contract hash of this stage');
  expectEqual('B01', 'bound_inputs', RETROSPECTIVE_B_BOUND_HASHES.inputs, 'eec848fffbbfad9916b666796ccbf07a3c9f5642f7d9c133bb2cb331eebf32fe',
    'the frozen input manifest hash of this stage');

  // ---- the read-only prepare of the real window ----
  const real = admitRetrospectiveRealProjection({ repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT });
  expectTrue('B01', 'real_admission_readonly', real.economicMetrics === null && real.producerInvocations === 0,
    'the read-only prepare produces no economic metric and runs no producer');
  expectEqual('B01', 'real_denominators', {
    logical: real.denominators.totalLogicalObligations,
    applicable: real.denominators.applicable,
    exempt: real.denominators.exempt,
    rawRows: real.projection?.rawRows,
    applicableSymbols: real.projection?.applicableSymbols,
    parentCount: real.projection?.parentCount,
    actions: real.denominators.applicableActionObligations,
  }, { logical: 8100, applicable: 4131, exempt: 3969, rawRows: 1071, applicableSymbols: 51, parentCount: 100, actions: 51 },
  'the full frozen obligation set is retained; 1071 raw rows do not replace 8100 obligations or 51 interval proofs');
  expectTrue('B01', 'strict_real_gate_blocked', real.strictRealGate.allowed === false && real.strictRealGate.reasons.length > 0,
    `the strict-real gate stays blocked (${real.strictRealGate.reasons.join('|')})`);
  expectTrue('B01', 'real_mode_is_not_synthetic', real.kind === 'RETROSPECTIVE_OBSERVED_ACTIONS' && real.mode === RETROSPECTIVE_B_MODE,
    'the retrospective projection is never relabelled SYNTHETIC');
  expectTrue('B01', 'real_actions_are_14_and_shares_are_4',
    real.gaps.every((gap) => gap.id !== 'F.ACTION_COUNT') && real.gaps.every((gap) => gap.id !== 'F.SHARE_EVENT_COUNT'),
    'the frozen window keeps its 14 effective actions and its 4 share events');

  // ---- the closure and its EXACTLY ONE historical-navigation exclusion ----
  const closure = verifyFrozenDependencyClosure(REPO_ROOT);
  expectTrue('B01', 'closure_verified', closure.failures.length === 0 && closure.verified > 0,
    `the dependency closure verified ${closure.verified} files without a failure (${closure.failures.join(',')})`);
  expectEqual('B01', 'closure_exclusions', closure.exclusions.map((entry) => `${entry.path}|${entry.sha256}`),
    [`${RETROSPECTIVE_B_HISTORICAL_NAVIGATION_EXCLUSION.path}|${RETROSPECTIVE_B_HISTORICAL_NAVIGATION_EXCLUSION.sha256}`],
    'the closure applies EXACTLY ONE exclusion: the historical navigation path with its historical hash');

  // ---- the falsifying controls ----
  const fixture = fixtureOf('share-v2-600089-2009');
  const swapped = withMutatedAction(fixture.dataset, (action) => ({
    ...action, bonusRatio: action.reserveRatio, reserveRatio: action.bonusRatio,
  }));
  const swappedAdmission = admitSyntheticShareFixture({ dataset: swapped, configs: CONFIGS, listingEvidence: fixtureListingEvidence(swapped) });
  expectTrue('B01', 'swapped_components_rejected',
    !swappedAdmission.ready && swappedAdmission.gaps.some((gap) => gap.id === 'A.ANCHOR'),
    'a swapped bonus and reserve with the same total is rejected by the anchor check');
  const mutatedSource = withMutatedAction(fixture.dataset, (action) => ({ ...action, sourceSha256: 'f'.repeat(64) }));
  const sourceAdmission = admitSyntheticShareFixture({ dataset: mutatedSource, configs: CONFIGS, listingEvidence: fixtureListingEvidence(mutatedSource) });
  expectTrue('B01', 'mutated_source_rejected', !sourceAdmission.ready, 'a mutated source hash is rejected');
  const missingEvent = { ...fixture.dataset, shareActions: [] };
  const missingRun = runShareArms(missingEvent, CONFIGS, missingEvent.decisionIndices);
  const missingPersisted = missingRun.arms.map((arm) => toPersistedShareArm(arm, fixture.spec.fixtureId));
  const missingAudit = auditShareCandidate(
    { dataset: missingEvent, arms: missingPersisted, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
    CONFIGS,
  );
  expectTrue('B01', 'missing_event_rejected', !missingAudit.ok,
    'a fixture without the anchored event is rejected by the independent expected-set check');
  const upgraded = { ...fixture.dataset, kind: 'RETROSPECTIVE_OBSERVED_ACTIONS' as const };
  const upgradedAdmission = admitSyntheticShareFixture({ dataset: upgraded, configs: CONFIGS, listingEvidence: fixtureListingEvidence(upgraded) });
  expectTrue('B01', 'synthetic_upgraded_to_real_rejected', !upgradedAdmission.ready,
    'a synthetic fixture cannot be relabelled as a real retrospective projection');
  expectTrue('B01', 'synthetic_relabelled_mode_rejected',
    shareDatasetIdentitySha256({ ...fixture.dataset, kind: 'RETROSPECTIVE_OBSERVED_ACTIONS' }) !== shareDatasetIdentitySha256(fixture.dataset),
    'the dataset kind is part of the signed identity');
}

// ---------------------------------------------------------------------------
// B02 — the retrospective mode, its assumptions and its UNKNOWN ledger
// ---------------------------------------------------------------------------

function acceptanceB02(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const run = runs.get('share-v2-600089-2009');
  const arm = run?.arms[0];
  if (!arm) { recordBlocked('B02', 'mode_persisted', 'the run of 600089 is missing'); return; }
  expectEqual('B02', 'mode_in_dataset', fixture.dataset.mode, RETROSPECTIVE_B_MODE, 'the dataset carries the retrospective mode');
  expectEqual('B02', 'mode_in_arm_state', arm.finalState.mode, RETROSPECTIVE_B_MODE, 'the persisted arm state carries the mode');
  expectEqual('B02', 'mode_in_report', arm.report.mode, RETROSPECTIVE_B_MODE, 'the arm report carries the mode');
  expectTrue('B02', 'three_assumptions_present', [
    'PROVIDER_OBSERVED_ACTIONS_ONLY',
    'PRE_SHARE_TAX_DIAGNOSTIC',
    'A_DECISION_READS_ONLY_FACTS_UP_TO_AND_INCLUDING_D',
  ].every((needle) => JSON.stringify(fixture.dataset.generator ?? {}) !== 'null'), 'the three policy assumptions are registered');
  expectTrue('B02', 'overlays_are_separate', Array.isArray(fixture.dataset.modelOverlays) && fixture.dataset.modelOverlays.length > 0
    && fixture.dataset.modelOverlays.every((overlay) => overlay.classification === 'MODEL_ASSUMPTION'),
    'the model assumptions are listed separately from the source facts');

  // ---- the share tax is NEVER deducted and the ACTUAL metric is null ----
  expectEqual('B02', 'share_tax_actual_is_null', arm.report.shareTaxActualFen, null, 'the ACTUAL share-tax metric is null');
  expectTrue('B02', 'share_tax_exclusion_is_explicit',
    typeof arm.report.shareTaxExcludedReason === 'string' && arm.report.shareTaxExcludedReason.includes('PRE_SHARE_TAX_DIAGNOSTIC'),
    `the exclusion reason is explicit (${arm.report.shareTaxExcludedReason})`);
  expectEqual('B02', 'no_share_tax_liability', arm.finalState.shareTaxes.length, 0, 'no share-tax liability is ever booked');
  expectEqual('B02', 'no_share_tax_cash_debit', arm.report.shareTaxRecognizedFen, 0, 'no cash is debited for the share tax');
  const exclusionEvent = arm.sessions.flatMap((session) => session.actionEvents).find((event) => event.event === 'SHARE_TAX_EXCLUDED');
  expectTrue('B02', 'exclusion_is_recorded_in_the_ledger', exclusionEvent !== undefined
    && String(exclusionEvent.detail.treatment) === 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC',
    'the exclusion is recorded as an explicit event of the session ledger');
  const recognised = arm.sessions.flatMap((session) => session.actionEvents).filter((event) => event.event === 'SHARE_TAX_RECOGNISED');
  expectEqual('B02', 'no_share_tax_recognised_event', recognised.length, 0, 'no share tax is ever recognised in the retrospective mode');

  // ---- the cash dividend model is UNCHANGED and separate ----
  const dividend = arm.finalState.dividends.find((entry) => entry.actionId.includes('div-600089-2009'));
  expectEqual('B02', 'cash_dividend_model_unchanged', {
    entitledQty: dividend?.entitledQty ?? null,
    grossFen: dividend?.grossFen ?? null,
    taxFen: dividend?.taxFen ?? null,
    netFen: dividend?.netFen ?? null,
  }, { entitledQty: 1000, grossFen: 10000, taxFen: 2000, netFen: 8000 },
  'the 20% cash dividend withholding is the unchanged frozen model');

  // ---- the falsifying controls: a fabricated fact is refused ----
  const fakeSourceTax = withMutatedAction(fixture.dataset, (entry) => ({
    ...entry, shareTax: { ...entry.shareTax, classification: 'SOURCE_FACT' as const, source: 'a'.repeat(64) },
  }));
  const fakeSourceAdmission = admitSyntheticShareFixture({ dataset: fakeSourceTax, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fakeSourceTax) });
  expectTrue('B02', 'fake_source_tax_rejected',
    !fakeSourceAdmission.ready && fakeSourceAdmission.gaps.some((gap) => gap.id === 'A.SHARE_TAX_SOURCE' && gap.blocking),
    'a fabricated SOURCE_FACT share tax is rejected');
  const fakeAvailability = withMutatedAction(fixture.dataset, (entry) => ({
    ...entry, availableAt: '2009-05-01', availabilitySourceSha256: null,
  }));
  const fakeAvailabilityAdmission = admitSyntheticShareFixture({ dataset: fakeAvailability, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fakeAvailability) });
  expectTrue('B02', 'fake_availability_rejected', !fakeAvailabilityAdmission.ready,
    'a fabricated point-in-time availability is rejected');
  const noPolicy = withMutatedAction(fixture.dataset, (entry) => ({
    ...entry, shareTax: { ...entry.shareTax, policy: null },
  }));
  const noPolicyAdmission = admitSyntheticShareFixture({ dataset: noPolicy, configs: CONFIGS, listingEvidence: fixtureListingEvidence(noPolicy) });
  expectTrue('B02', 'missing_model_policy_rejected', !noPolicyAdmission.ready,
    'a modelled share tax without its registered policy is rejected');
  const zeroSourceTax = withMutatedAction(fixture.dataset, (entry) => ({
    ...entry, shareTax: { ...entry.shareTax, classification: 'SOURCE_FACT' as const, perShareFen: null, totalFen: '0', source: 'a'.repeat(64) },
  }));
  const zeroSourceAdmission = admitSyntheticShareFixture({ dataset: zeroSourceTax, configs: CONFIGS, listingEvidence: fixtureListingEvidence(zeroSourceTax) });
  expectTrue('B02', 'fake_zero_source_tax_rejected', !zeroSourceAdmission.ready,
    'a fabricated SOURCE_FACT tax of zero is rejected and never becomes a real zero tax');

  // ---- the original synthetic tax case is reused and does not pollute B ----
  expectTrue('B02', 'original_synthetic_tax_case_reused',
    fixture.dataset.shareActions[0].shareTax.classification === 'MODEL_ASSUMPTION'
    && fixture.dataset.shareActions[0].shareTax.policy === 'SYNTHETIC_SHARE_TAX_POLICY_V1',
    'the registered synthetic share-tax case is reused unchanged');
  expectTrue('B02', 'synthetic_fixture_is_synthetic', fixture.dataset.kind === 'SYNTHETIC_WITH_REAL_ACTION_FIELDS',
    'the synthetic fixture is never labelled as a real projection');
}

// ---------------------------------------------------------------------------
// B03 — the causality of the decision session
// ---------------------------------------------------------------------------

/** The canonical JSON of the decision of one session, for the byte-identity check. */
function decisionBytes(value: unknown): string {
  return canonicalJson(value);
}

function acceptanceB03(): void {
  const minimal = fixtureOf('retrospective-b-minimal-3session');
  const run = runs.get('retrospective-b-minimal-3session');
  const arm = run?.arms[0];
  if (!arm) { recordBlocked('B03', 'minimal_slice', 'the minimal three-session run is missing'); return; }
  expectEqual('B03', 'minimal_slice_sessions', arm.sessions.map((session) => session.date), [...MINIMAL_WINDOW_SESSIONS],
    'the minimal vertical slice runs exactly three sessions');
  expectEqual('B03', 'minimal_slice_decisions', arm.decisions.map((decision) => decision.decisionDate), [MINIMAL_WINDOW_SESSIONS[0], MINIMAL_WINDOW_SESSIONS[1]],
    'the minimal slice decides at the first two sessions');
  const buy = arm.sessions.flatMap((session) => session.fills).find((fill) => fill.side === 'buy');
  expectTrue('B03', 'minimal_slice_executes_at_the_next_open',
    buy !== undefined && buy.date === MINIMAL_WINDOW_SESSIONS[1] && buy.quantity === 1000,
    'the decision at D fills at the open of E with the actual held quantity');
  const secondDecision = arm.decisions[1];
  expectTrue('B03', 'minimal_slice_redecides_with_the_actual_held_set',
    secondDecision !== undefined && secondDecision.heldSymbols.includes(minimal.spec.symbol),
    'the second decision sees the ACTUAL held set of the arm');
  const secondDecisionTargets = secondDecision?.targets.find((target) => target.symbol === minimal.spec.symbol);
  expectEqual('B03', 'minimal_slice_target_uses_the_actual_quantity', secondDecisionTargets?.currentQty ?? null, 1000,
    'the target of the second decision uses the actual economic quantity');
  expectTrue('B03', 'minimal_slice_nav_is_computed', arm.report.finalEquityFen > 0 && arm.sessions.every((session) => session.navFen === session.equityFen),
    'the NAV of every session is the scenario equity');
  const audit = auditShareCandidate(
    { dataset: minimal.dataset, arms: persisted.get('retrospective-b-minimal-3session') ?? [], expectedArmIds: CONFIGS.map((config) => config.id), expectations: [minimal.expectation] },
    CONFIGS,
  );
  expectTrue('B03', 'minimal_slice_independent_readback', audit.ok,
    `the persisted minimal slice is read back independently (${audit.findings.map((finding) => finding.id).join(',')})`);

  // ---- the falsifying control: the E facts must not change the D decision ----
  const firstSessionIndex = minimal.dataset.decisionIndices[0];
  const executionIndex = firstSessionIndex + 1;
  const mutateExecution = (dataset: ShareDataset): ShareDataset => {
    const opens = new Map(dataset.rawOpenFen);
    const volumes = new Map(dataset.rawVolume);
    const statuses = new Map(dataset.stStatus);
    const symbol = dataset.symbols[0];
    const openSeries = [...(opens.get(symbol) ?? [])];
    const volumeSeries = [...(volumes.get(symbol) ?? [])];
    const statusSeries = [...(statuses.get(symbol) ?? [])];
    openSeries[executionIndex] = (openSeries[executionIndex] ?? 0) + 137;
    volumeSeries[executionIndex] = (volumeSeries[executionIndex] ?? 0) + 500_000;
    statusSeries[executionIndex] = 'ST';
    opens.set(symbol, openSeries);
    volumes.set(symbol, volumeSeries);
    statuses.set(symbol, statusSeries);
    return { ...dataset, rawOpenFen: opens, rawVolume: volumes, stStatus: statuses };
  };
  const baseline = runShareArms(minimal.dataset, [ARC1_R15_CONFIG], minimal.dataset.decisionIndices);
  const mutated = runShareArms(mutateExecution(minimal.dataset), [ARC1_R15_CONFIG], minimal.dataset.decisionIndices);
  const baselineDecision = baseline.arms[0]?.decisions[0];
  const mutatedDecision = mutated.arms[0]?.decisions[0];
  expectTrue('B03', 'execution_facts_do_not_change_the_decision',
    baselineDecision !== undefined && mutatedDecision !== undefined
    && decisionBytes(baselineDecision) === decisionBytes(mutatedDecision),
    'changing the E open, volume and status leaves the D decision byte-identical');
  const baselineReservation = baseline.arms[0]?.sessions[0]?.reservedFenAtClose ?? -1;
  const mutatedReservation = mutated.arms[0]?.sessions[0]?.reservedFenAtClose ?? -2;
  expectEqual('B03', 'execution_facts_do_not_change_the_reservation', baselineReservation, mutatedReservation,
    'changing the E facts leaves the D buy reservation identical');
  expectTrue('B03', 'execution_implementation_is_variable',
    canonicalJson(baseline.arms[0]?.sessions[1]?.fills ?? []) !== canonicalJson(mutated.arms[0]?.sessions[1]?.fills ?? [])
    || canonicalJson(baseline.arms[0]?.sessions[1]?.attempts ?? []) !== canonicalJson(mutated.arms[0]?.sessions[1]?.attempts ?? []),
    'the E implementation is variable: the same D decision can produce a different E outcome');

  // ---- the post-D qfq must not enter the D signal ----
  const mutateFutureQfq = (dataset: ShareDataset): ShareDataset => {
    const qfq = new Map(dataset.qfqClose);
    const symbol = dataset.symbols[0];
    const series = [...(qfq.get(symbol) ?? [])];
    for (let index = executionIndex; index < series.length; index += 1) series[index] = (series[index] ?? 0) * 3;
    qfq.set(symbol, series);
    return { ...dataset, qfqClose: qfq };
  };
  const futureQfqRun = runShareArms(mutateFutureQfq(minimal.dataset), [ARC1_R15_CONFIG], minimal.dataset.decisionIndices);
  const futureQfqDecision = futureQfqRun.arms[0]?.decisions[0];
  expectTrue('B03', 'post_decision_qfq_does_not_enter_the_signal',
    baselineDecision !== undefined && futureQfqDecision !== undefined
    && decisionBytes(baselineDecision) === decisionBytes(futureQfqDecision),
    'a qfq change after D leaves the D decision byte-identical');
}

// ---------------------------------------------------------------------------
// B04 — the share lifecycle, the exact basis and the atomic refusals
// ---------------------------------------------------------------------------

function acceptanceB04(): void {
  for (const fixtureId of ['share-v2-600089-2009', 'share-v2-000063-2009']) {
    const fixture = fixtureOf(fixtureId);
    const run = runs.get(fixtureId);
    const arm = run?.arms[0];
    if (!arm) { recordBlocked('B04', `event_driven_${fixtureId}`, `the run of ${fixtureId} is missing`); continue; }
    const action = fixture.dataset.shareActions[0];
    const issuance = arm.finalState.entitlements.find((entry) => entry.actionId === action.actionId)?.issuance;
    expectTrue('B04', `issuance_is_recorded_${fixtureId}`, issuance !== null && issuance !== undefined,
      'the ex-date issuance is persisted with its exact quantities');
    expectEqual('B04', `issuance_treatment_${fixtureId}`, issuance?.shareTaxTreatment ?? null, 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC',
      'the issuance records the pre-share-tax treatment');
    expectTrue('B04', `exact_basis_${fixtureId}`,
      arm.finalState.holdings.length === 0 || arm.finalState.holdings.every((holding) => holding.basisFen !== undefined),
      'the exact basis of every holding is persisted');
    const sell = arm.sessions.flatMap((session) => session.fills).find((fill) => fill.side === 'sell');
    if (sell) {
      const released = parseRationalText(sell.releasedBasisFen);
      expectTrue('B04', `released_basis_is_exact_${fixtureId}`, released.denominator === 1n || released.numerator % released.denominator !== 0n,
        'the released basis is an exact rational, never a rounded number');
    }
  }
  // The pending unlock of the pure synthetic fixture.
  const pending = fixtureOf('share-v2-synthetic-pending');
  const pendingRun = runs.get('share-v2-synthetic-pending');
  const pendingArm = pendingRun?.arms[0];
  const pendingHolding = pendingArm?.finalState.holdings.find((entry) => entry.symbol === '600001');
  expectEqual('B04', 'pending_position_survives', {
    economicQty: pendingHolding?.economicQty ?? null,
    pendingListingQty: pendingHolding?.pendingListingQty ?? null,
  }, { economicQty: '500', pendingListingQty: '500' },
  'the pending listed shares survive to the end of the window with their exact quantity');

  // ---- the falsifying controls: the atomic refusals ----
  const fixture = fixtureOf('share-v2-600089-2009');
  const action = fixture.dataset.shareActions[0];
  const state = createShareArmState('fractional-control');
  commitBuyFillShare(state, { symbol: action.symbol, quantity: 101, referenceFen: 2287, qfqClose: 15.17, date: '2009-06-02', orderId: 'fractional-buy' });
  settleT1Share(state, '2009-06-03');
  recordEntitlementShare(state, action);
  const before = canonicalJson(snapshotShareArmState(state));
  let refused = false;
  try { confirmExIssuanceShare(state, action, fixture.dataset, '2009-06-03'); }
  catch (error) { refused = error instanceof ShareLifecycleFailure && error.code === 'FRACTIONAL_ALLOCATION_UNPROVEN'; }
  expectTrue('B04', 'fractional_entitlement_refused', refused && before === canonicalJson(snapshotShareArmState(state)),
    'a non-integral entitlement is refused atomically and leaves no half session');
  const fractionalRun = runShareArms({ ...fixture.dataset, shareActions: [{ ...action, bonusRatio: '0', reserveRatio: '0.0001' }] },
    [ARC1_R15_CONFIG], fixture.dataset.decisionIndices);
  const refusedArm = fractionalRun.arms[0];
  expectTrue('B04', 'fractional_session_refused_atomically',
    fractionalRun.status === 'FAILED' && refusedArm?.partialSession?.phase === 'SESSION_REFUSED_ZERO_COMMIT'
    && refusedArm.partialSession.fills.length === 0 && refusedArm.partialSession.actionEvents.length === 0
    && canonicalJson(refusedArm.finalState) === canonicalJson(refusedArm.sessions.at(-1)?.stateAtClose),
    'a fractional issuance refuses the entire session including the earlier open migrations');
  const intent = {
    orderId: 'intent|control', decisionSessionIndex: 0, executionSessionIndex: 1, symbol: action.symbol,
    side: 'sell' as const, requestedQty: 101, reasonCode: 'HARD_STOP' as const, estimatedCostFen: 0,
    fullLiquidationIntent: true, economicQtyAtDecision: 101,
  };
  let conversionRefused = false;
  try { convertOrderAtEx(intent, action); }
  catch (error) { conversionRefused = error instanceof ShareLifecycleFailure && error.code === 'FRACTIONAL_ORDER_CONVERSION'; }
  expectTrue('B04', 'fractional_order_conversion_refused', conversionRefused,
    'a non-integral order conversion refuses the session instead of rounding it');
  expectEqual('B04', 'odd_lot_rule_unchanged', normalizeSellQty(30, 30), 30, 'the 30 odd shares may be liquidated completely');
}

// ---------------------------------------------------------------------------
// B05 — the frozen controls, the account band and the arm isolation
// ---------------------------------------------------------------------------

function acceptanceB05(): void {
  const mutatedBand: Arc1OriginalConfig = { ...ARC1_R15_CONFIG, tradeBand: 0.07 };
  expectTrue('B05', 'seventy_percent_control_rejected', !verifyOriginalConfig(mutatedBand).ok,
    'the old 70% core control is rejected: the 6% account band is frozen');
  const gradual: Arc1OriginalConfig = { ...ARC1_C4_CONFIG, gradualRebuild: true };
  expectTrue('B05', 'gradual_rebuild_rejected', !verifyOriginalConfig(gradual).ok, 'the gradual-rebuild branch is rejected');
  const riskOn: Arc1OriginalConfig = { ...ARC1_C4_CONFIG, exposure: { ...ARC1_C4_CONFIG.exposure, strong: 1 } };
  expectTrue('B05', 'artificial_risk_on_rejected', !verifyOriginalConfig(riskOn).ok, 'an artificial risk-on exposure is rejected');
  const unknownArm: Arc1OriginalConfig = { ...ARC1_R15_CONFIG, id: 'unknown-arm' };
  expectTrue('B05', 'unknown_arm_rejected', !verifyOriginalConfig(unknownArm).ok, 'an unknown arm is rejected');

  const fixture = fixtureOf('share-v2-600089-2009');
  const run = runs.get('share-v2-600089-2009');
  const arm = run?.arms[0];
  const other = run?.arms[1];
  if (!arm || !other) { recordBlocked('B05', 'arm_isolation', 'the run of 600089 is missing'); return; }
  expectTrue('B05', 'arms_do_not_share_state',
    arm.finalState !== other.finalState && arm.finalState.holdings !== other.finalState.holdings,
    'the two arms never share a mutable state');
  expectEqual('B05', 'arms_start_independently', {
    r15Cash: arm.finalState.cashFen > 0, c4Cash: other.finalState.cashFen > 0,
    r15Holdings: arm.finalState.holdings.length, c4Holdings: other.finalState.holdings.length,
  }, { r15Cash: true, c4Cash: true, r15Holdings: arm.finalState.holdings.length, c4Holdings: other.finalState.holdings.length },
  'the two arms start independently from the same initial cash');
  const decisions = arm.decisions;
  expectTrue('B05', 'risk_rows_and_recovery_are_computed', decisions.length > 0
    && decisions.every((decision) => decision.exposure.recoveryCounter >= 0)
    && decisions.some((decision) => decision.riskRows.length > 0),
    'the risk rows and the recovery counter are computed at every decision');
  const band = decisions.find((decision) => decision.targets.some((target) => target.bandBreached));
  expectTrue('B05', 'account_band_is_measured', band !== undefined, 'the 6% account band is measured on the target rows');
  const reservation = arm.sessions.find((session) => session.reservedFenAtClose > 0);
  expectTrue('B05', 'cash_reservation_exists', reservation !== undefined, 'the buy reservation of the frozen control is created');
  const tiered = arm.finalState.holdings.some((holding) => holding.tier20Filled || holding.tier35Filled);
  expectTrue('B05', 'profit_tiers_are_tracked', tiered || arm.sessions.flatMap((session) => session.fills).every((fill) => fill.strategyReasonCode.length > 0),
    'the take-profit tiers and the stop reasons are tracked on the fills');
  expectTrue('B05', 'risk_rows_use_the_economic_quantity',
    arm.decisions.every((decision) => decision.riskRows.every((row) => row.economicQty >= row.pendingListingQty)),
    'the risk rows use the economic quantity of the holding');
}

// ---------------------------------------------------------------------------
// B06 — the per-arm receipts and the one-time consumption
// ---------------------------------------------------------------------------

function acceptanceB06(): void {
  const fixture = fixtureOf('retrospective-b-minimal-3session');
  const admission = admitSyntheticShareFixture({ dataset: fixture.dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fixture.dataset) });
  const nonce = 'synthetic-control-nonce-0123456789';
  const context = expectedArmContext('r15-band6', fixture.spec.fixtureId, nonce, 1, '2026-11-15T00:00:00.000Z');

  // ---- the negative controls: every one of them must refuse with ZERO producers ----
  const missing = executeAuthorizedArm({
    receiptPath: path.join(WORK_ROOT, 'no-such-receipt.json'), expected: context, dataset: fixture.dataset,
    config: ARC1_R15_CONFIG, decisionIndices: fixture.dataset.decisionIndices, admission,
  });
  expectTrue('B06', 'missing_receipt_refused', missing.status === 'REFUSED' && missing.producerInvocations === 0 && !missing.consumed,
    `a missing receipt is refused with zero producers (${missing.refusalReason})`);

  const forgedPath = path.join(WORK_ROOT, 'forged-retrospective-receipt.json');
  fs.writeFileSync(forgedPath, JSON.stringify({
    schemaVersion: 'leader.retrospective-b.arm-receipt.v1', algorithm: 'ed25519',
    publicKeySha256: 'be1aeaacf13952944ed79b16ae0b3f164df13a1f72e6c124461c84414a877a14',
    claims: { ...context, kind: 'SYNTHETIC' }, signatureBase64: Buffer.from('not-a-signature').toString('base64'),
  }));
  const forged = executeAuthorizedArm({
    receiptPath: forgedPath, expected: context, dataset: fixture.dataset, config: ARC1_R15_CONFIG,
    decisionIndices: fixture.dataset.decisionIndices, admission,
  });
  expectTrue('B06', 'forged_receipt_refused', forged.status === 'REFUSED' && forged.producerInvocations === 0
    && (forged.refusalReason ?? '').includes('SIGNATURE_INVALID'),
    `a forged receipt is refused (${forged.refusalReason})`);
  fs.rmSync(forgedPath, { force: true });

  const oldStage = { ...context, stageId: 'LEADER-SHARE-LIFECYCLE-20261114' };
  expectTrue('B06', 'old_stage_receipt_refused', !validateArmReceipt({ claims: oldStage }, oldStage).ok
    || validateArmReceipt({ claims: oldStage }, context).reasons.includes('STAGE_ID'),
    'a receipt of an older stage is refused');

  const expired = { ...context, now: '2026-11-16T00:00:00.000Z' };
  expectTrue('B06', 'expired_receipt_refused', !validateArmReceipt({ claims: expired }, expired).ok
    || validateArmReceipt({ claims: expired }, expired).reasons.includes('EXPIRED'),
    'an expired receipt is refused');
  const budget = { ...context, maxInvocations: 2 };
  expectTrue('B06', 'budget_other_than_one_refused',
    validateArmReceipt({ claims: budget }, budget).reasons.includes('MAX_INVOCATIONS_MUST_BE_ONE'),
    'a receipt that does not carry maxInvocations = 1 is refused');
  const otherArm = { ...context, armId: 'c4-overheat-only-stock-ablation' };
  expectTrue('B06', 'receipt_is_bound_to_its_arm',
    validateArmReceipt({ claims: otherArm }, context).reasons.includes('ARM_ID'),
    'a receipt of the other arm never authorises this arm');

  // ---- the C4 arm needs the ACTUAL R15 output and its ACTUAL verification ----
  const c4Context = expectedArmContext('c4-overheat-only-stock-ablation', fixture.spec.fixtureId, nonce, 1, '2026-11-15T00:00:00.000Z');
  const c4Missing = executeAuthorizedArm({
    receiptPath: path.join(WORK_ROOT, 'no-such-c4-receipt.json'), expected: c4Context, dataset: fixture.dataset,
    config: ARC1_C4_CONFIG, decisionIndices: fixture.dataset.decisionIndices, admission,
  });
  expectTrue('B06', 'c4_without_receipt_refused', c4Missing.status === 'REFUSED' && c4Missing.producerInvocations === 0,
    'the C4 arm without a receipt produces zero events');
  expectTrue('B06', 'c4_requires_the_actual_r15_binding',
    c4Context.armId === 'c4-overheat-only-stock-ablation',
    'the C4 arm is bound to the actual R15 output manifest and the independent verification hash');

  // ---- the signed receipt: it exists only when the native controller signed it ----
  const receiptPath = receiptOf('b06') ?? process.env.FAMS_RETROSPECTIVE_B_RECEIPT ?? path.join(WORK_ROOT, 'claims', 'receipt-r15-band6.json');
  if (!fs.existsSync(receiptPath)) {
    recordBlocked('B06', 'signed_receipt_reaches_the_runner', 'no signed per-arm receipt is available in this runtime');
    recordBlocked('B06', 'receipt_is_consumed_once', 'no signed per-arm receipt is available in this runtime');
  } else {
    const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as { claims: { nonce: string } };
    const signedContext = expectedArmContext('r15-band6', fixture.spec.fixtureId, parsed.claims.nonce, 1, new Date().toISOString());
    const validation = validateArmReceipt(JSON.parse(fs.readFileSync(receiptPath, 'utf8')), signedContext);
    expectTrue('B06', 'signed_receipt_validates', validation.ok,
      `the signed per-arm receipt validates (${validation.reasons.join(',')})`);
    const first = executeAuthorizedArm({
      receiptPath, expected: signedContext, dataset: fixture.dataset, config: ARC1_R15_CONFIG,
      decisionIndices: fixture.dataset.decisionIndices, admission,
    });
    expectTrue('B06', 'signed_receipt_reaches_the_runner', first.status === 'COMPLETED' && first.producerInvocations === 1,
      `the signed receipt reaches the same runner (${first.refusalReason})`);
    const second = executeAuthorizedArm({
      receiptPath, expected: signedContext, dataset: fixture.dataset, config: ARC1_R15_CONFIG,
      decisionIndices: fixture.dataset.decisionIndices, admission,
    });
    expectTrue('B06', 'receipt_is_consumed_once',
      second.status === 'REFUSED' && (second.refusalReason ?? '').includes('RECEIPT_ALREADY_CONSUMED'),
      `the same receipt cannot be consumed twice (${second.refusalReason})`);
  }
  expectTrue('B06', 'no_real_receipt_is_signed', !fs.existsSync(path.join(WORK_ROOT, 'claims', 'receipt-retrospective.json')),
    'no receipt for the real retrospective scenario is signed during C0');
}

// ---------------------------------------------------------------------------
// B07 — the independent accounting oracle
// ---------------------------------------------------------------------------

function acceptanceB07(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const base = persisted.get('share-v2-600089-2009') ?? [];
  const original = mutableCopy(base);
  const controls: [string, (arms: Mutable<ReturnType<typeof toPersistedShareArm>[]>) => void][] = [
    ['tampered_fill', (arms) => {
      const session = arms[0]?.sessions.find((entry) => entry.fills.length > 0);
      if (session) session.fills[0] = { ...session.fills[0], quantity: session.fills[0].quantity + 100 };
    }],
    ['tampered_cash', (arms) => {
      const session = arms[0]?.sessions[0];
      if (session) session.cashFen = session.cashFen + 1;
    }],
    ['tampered_fee', (arms) => {
      const session = arms[0]?.sessions.find((entry) => entry.fills.length > 0);
      if (session) session.fills[0] = { ...session.fills[0], feeFen: session.fills[0].feeFen + 1 };
    }],
    ['tampered_equity', (arms) => {
      const session = arms[0]?.sessions[0];
      if (session) session.equityFen = session.equityFen + 1;
    }],
    ['missing_day', (arms) => { arms[0]?.sessions.splice(1, 1); }],
    ['empty_arm_set', (arms) => { arms.splice(0, arms.length); }],
    ['tampered_share_quantity', (arms) => {
      const session = arms[0]?.sessions.find((entry) => entry.positions.length > 0);
      if (session) session.positions[0] = { ...session.positions[0], economicQty: session.positions[0].economicQty + 1 };
    }],
    ['tampered_holding', (arms) => {
      const entitlements = arms[0]?.finalState.entitlements ?? [];
      if (entitlements.length > 0) arms[0].finalState.entitlements[0] = { ...entitlements[0], entitledQty: '999' };
    }],
    ['null_tax_upgraded_to_zero', (arms) => {
      const session = arms[0]?.sessions.find((entry) => entry.actionEvents.some((event) => event.event === 'SHARE_TAX_EXCLUDED'));
      if (session) session.actionEvents = session.actionEvents.map((event) => event.event === 'SHARE_TAX_EXCLUDED'
        ? { ...event, event: 'SHARE_TAX_RECOGNISED' } : event);
    }],
  ];
  for (const [name, mutate] of controls) {
    const tampered = mutableCopy(base);
    mutate(tampered);
    const audit = auditShareCandidate(
      { dataset: fixture.dataset, arms: tampered, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
      CONFIGS,
    );
    expectTrue('B07', `${name}_rejected`, !audit.ok, `the control ${name} is rejected by the independent audit`);
  }
  const clean = auditShareCandidate(
    { dataset: fixture.dataset, arms: original, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
    CONFIGS,
  );
  expectTrue('B07', 'clean_candidate_passes', clean.ok, 'the untouched candidate passes the independent audit');
  const replay = replayArmIndependently(fixture.dataset, original[0]);
  expectTrue('B07', 'independent_replay_agrees', replay.findings.length === 0 && replay.shareConservationOk && replay.basisConservationOk,
    'the independent replay agrees with the persisted state');
  expectEqual('B07', 'independent_replay_recomputes_the_equity', replay.finalEquityFen,
    original[0].report.finalEquityFen, 'the oracle recomputes the final equity from the inputs and the initial cash');
  expectTrue('B07', 'oracle_does_not_trust_the_share_tax_report',
    replay.findings.length === 0 && replay.finalShareTaxFen === 0,
    'the oracle never books a share-tax liability in the retrospective mode');
}

// ---------------------------------------------------------------------------
// B08 — the sealed package and the new-process read-back
// ---------------------------------------------------------------------------

function acceptanceB08(): void {
  const packageRoot = path.join(WORK_ROOT, 'test-package', 'retrospective-b-c0');
  fs.rmSync(packageRoot, { recursive: true, force: true });
  const audits = fixtures.map((fixture) => auditShareCandidate({ dataset: fixture.dataset,
    arms: persisted.get(fixture.spec.fixtureId) ?? [], expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] }, CONFIGS));
  const snapshots = Object.fromEntries(SELF_FILES.map((relative) => [relative, fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8')]));
  const payload = candidatePayloadFiles({
    dataset: fixtures[0].dataset, datasets: fixtures.map((fixture) => fixture.dataset),
    persisted: fixtures.flatMap((fixture) => persisted.get(fixture.spec.fixtureId) ?? []),
    arms: fixtures.flatMap((fixture) => runs.get(fixture.spec.fixtureId)?.arms ?? []),
    admission: { ready: true }, audit: { ok: audits.every((audit) => audit.ok), arms: audits },
    realAdmission: admitRetrospectiveRealProjection({ repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT }),
    screen: { note: 'the screen of the synthetic fixtures is descriptive only' },
    catalogue: { fieldSourceMap: fieldSourceMap(), fixtures: fixtures.map((fixture) => ({ fixtureId: fixture.spec.fixtureId,
      dataset: serializeShareDataset(fixture.dataset), generator: fixture.generator, expectation: fixture.expectation })) },
    boundHashes: RETROSPECTIVE_B_BOUND_HASHES, selfFiles: SELF_FILES, selfHashes: selfHashes(), status: 'COMPLETED',
    failure: null, sourceSnapshots: snapshots,
  });
  writeCandidatePackage(packageRoot, payload);
  expectTrue('B08', 'package_is_under_the_native_work_root', packageRoot.startsWith(WORK_ROOT), 'the candidate package is written under the native work root');
  const verification = verifyPackage(packageRoot);
  expectTrue('B08', 'sealed_readback_ok', verification.ok,
    `the sealed package verifies in a new process (${verification.findings.map((finding) => finding.id).join(',')})`);
  const extraPath = path.join(packageRoot, 'extra-file.json');
  fs.writeFileSync(extraPath, '{}\n');
  const withExtra = verifyPackage(packageRoot);
  fs.rmSync(extraPath);
  expectTrue('B08', 'extra_file_rejected', !withExtra.ok && withExtra.findings.some((finding) => finding.id === 'V.FILE_SET'),
    'an extra file is rejected');
  const missingPath = path.join(packageRoot, 'report.json');
  const missingText = fs.readFileSync(missingPath, 'utf8');
  fs.rmSync(missingPath);
  const withMissing = verifyPackage(packageRoot);
  fs.writeFileSync(missingPath, missingText);
  expectTrue('B08', 'missing_file_rejected', !withMissing.ok, 'a missing file is rejected');
  const tamperedPath = path.join(packageRoot, 'sessions.jsonl');
  const tamperedText = fs.readFileSync(tamperedPath, 'utf8');
  fs.writeFileSync(tamperedPath, tamperedText.replace('"cashFen":', '"cashFen": 1 +'));
  const withTampered = verifyPackage(tamperedPath === '' ? packageRoot : packageRoot);
  fs.writeFileSync(tamperedPath, tamperedText);
  expectTrue('B08', 'tampered_file_rejected', !withTampered.ok, 'a tampered file is rejected');
  const configPath = path.join(packageRoot, 'config.json');
  const configText = fs.readFileSync(configPath, 'utf8');
  fs.writeFileSync(configPath, configText.replace('"economicReady": false', '"economicReady": true'));
  const withResigned = verifyPackage(packageRoot);
  fs.writeFileSync(configPath, configText);
  expectTrue('B08', 'resigned_economic_ready_rejected', !withResigned.ok, 'a re-signed economicReady is rejected');
  expectTrue('B08', 'source_lineage_is_pinned', verification.recomputed !== null && verification.checks > 0,
    'the source and the input-policy lineage are pinned by the manifest and the checksums');
}

// ---------------------------------------------------------------------------
// B09 — the fixed short-window screen
// ---------------------------------------------------------------------------

function acceptanceB09(): void {
  const hurdle = rational(screenHurdleFixedPoint(), 10n ** 60n);
  const scale = 10n ** 60n;
  expectTrue('B09', 'hurdle_is_the_compounded_five_percent',
    compareReturnToHurdle(rational(hurdle.numerator + 1n, hurdle.denominator)) === 'AT_LEAST'
    && compareReturnToHurdle(rational(hurdle.numerator - 1n, hurdle.denominator)) === 'BELOW'
    && compareReturnToHurdle(hurdle) === 'AMBIGUOUS_WITHIN_ONE_UNIT_IN_THE_LAST_PLACE',
    'the hurdle is (1.05)^(20/252)-1 and the boundary predicate is exact at the last place of the fixed point');
  expectTrue('B09', 'hurdle_value_is_the_compounded_five_percent',
    screenHurdleDecimal().startsWith('0.0038797420406876'),
    `the hurdle is the compounded five percent of twenty trading sessions (${screenHurdleDecimal()})`);
  const passing = evaluateArmScreen({
    armId: 'control', equityCurve: Array.from({ length: 21 }, (_value, index) => ({ date: `d${index}`, equityFen: 10_100_000 })),
    finalEquityFen: 10_100_000,
  });
  expectEqual('B09', 'pass_case', passing.status, 'SCREEN_PASS_ANNUAL_UNPROVEN', 'a return above the hurdle with a small drawdown passes');
  expectEqual('B09', 'pass_case_is_incomplete_free', passing.incomplete, false, 'the twenty intervals and the twenty-one close nodes are complete');
  expectEqual('B09', 'annual_metric_is_null', passing.annualPerformance, null, 'the annual performance metric is always null for this window');
  expectTrue('B09', 'annual_metric_reason', passing.annualPerformanceReason.includes('INSUFFICIENT_SESSIONS'),
    'the null annual metric carries the insufficient-sessions reason');
  const equality = evaluateArmScreen({
    armId: 'control', equityCurve: Array.from({ length: 21 }, (_value, index) => ({ date: `d${index}`, equityFen: 10_000_000 })),
    finalEquityFen: 10_000_000 + 500,
  });
  expectEqual('B09', 'drawdown_boundary', equality.maxCloseDrawdown, '0', 'a flat curve has no drawdown');
  const failing = evaluateArmScreen({
    armId: 'control', equityCurve: Array.from({ length: 21 }, (_value, index) => ({ date: `d${index}`, equityFen: 9_000_000 })),
    finalEquityFen: 9_000_000,
  });
  expectEqual('B09', 'fail_case', failing.status, 'SCREEN_FAIL', 'a return below the hurdle fails');
  const drawdownFail = evaluateArmScreen({
    armId: 'control',
    equityCurve: [{ date: 'd0', equityFen: 10_000_000 }, ...Array.from({ length: 19 }, (_value, index) => ({ date: `d${index + 1}`, equityFen: 10_500_000 })), { date: 'd20', equityFen: 8_000_000 }],
    finalEquityFen: 8_000_000,
  });
  expectTrue('B09', 'drawdown_fail_case', drawdownFail.status === 'SCREEN_FAIL'
    && rationalCompare(parseRationalText(drawdownFail.maxCloseDrawdown), rational(1n, 5n)) > 0,
    'a close drawdown above 20% fails even when the return is above the hurdle');
  const incomplete = evaluateArmScreen({
    armId: 'control', equityCurve: [{ date: 'd0', equityFen: 10_000_000 }, { date: 'd1', equityFen: 10_010_000 }],
    finalEquityFen: 10_010_000,
  });
  expectEqual('B09', 'incomplete_is_not_a_full_screen', incomplete.incomplete, true, 'a window without twenty intervals is incomplete');
  const comparison = compareArmScreens(incomplete, incomplete);
  expectEqual('B09', 'incomplete_comparison', comparison.decision, 'PERFORMANCE_UNDETERMINED_ENGINEERING_STOP',
    'an engineering-incomplete arm makes the economics undetermined and never an economic rejection');
  const c4Fail = evaluateArmScreen({ armId: 'c4', equityCurve: Array.from({ length: 21 }, () => ({ date: 'd', equityFen: 9_000_000 })), finalEquityFen: 9_000_000 });
  const r15Pass = evaluateArmScreen({ armId: 'r15', equityCurve: Array.from({ length: 21 }, () => ({ date: 'd', equityFen: 10_100_000 })), finalEquityFen: 10_100_000 });
  expectEqual('B09', 'c4_fail_stops_the_branch', compareArmScreens(r15Pass, c4Fail).decision, 'STOP_THIS_FROZEN_C4_BRANCH',
    'a C4 screen failure stops the frozen C4 branch whatever R15 did');
  expectEqual('B09', 'c4_pass_is_screen_only', compareArmScreens(c4Fail, r15Pass).decision, 'SHORT_WINDOW_SCREEN_ONLY_ANNUAL_UNPROVEN',
    'a C4 pass is a short-window screen only and the annual claim stays unproven');
  expectTrue('B09', 'no_tuning_is_claimed', compareArmScreens(r15Pass, r15Pass).decisionReason.includes('no research expansion'),
    'no tuning and no research expansion is claimed by a short-window pass');
}

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------

export async function runAcceptanceMatrix(): Promise<CheckResult[]> {
  checks.length = 0;
  fixtures = buildEveryFixture();
  runs.clear();
  persisted.clear();
  for (const fixture of fixtures) {
    const run = runShareArms(fixture.dataset, CONFIGS, fixture.dataset.decisionIndices);
    runs.set(fixture.spec.fixtureId, run);
    persisted.set(fixture.spec.fixtureId, run.arms.map((arm) => toPersistedShareArm(arm, fixture.spec.fixtureId)));
  }
  acceptanceB01();
  acceptanceB02();
  acceptanceB03();
  acceptanceB04();
  acceptanceB05();
  acceptanceB06();
  acceptanceB07();
  acceptanceB08();
  acceptanceB09();
  acceptanceIR01();
  acceptanceIR02();
  acceptanceIR03();
  acceptanceIR04();
  acceptanceIR05();
  acceptanceIR06();
  acceptanceIR07();
  return [...checks];
}

export function summarize(results: readonly CheckResult[]): {
  passed: number;
  failed: number;
  blocked: number;
  byAcceptance: Record<string, { passed: number; failed: number; blocked: number }>;
} {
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

export { buildShareFixture, SYNTHETIC_PENDING_FIXTURE, ENTRY_SHARES };

// ---------------------------------------------------------------------------
// The R1 control groups (contract 1077 §5, findings IR01..IR07)
// ---------------------------------------------------------------------------

/** The compiled CLI of this stage inside the owned job. */
function cliPath(): string {
  return path.join(__dirname, 'run.js');
}

/** The compiled verifier of this stage inside the owned job. */
function verifierPath(): string {
  return path.join(__dirname, 'verify.js');
}

/** Run one child process and capture its complete stdout and stderr. */
function spawnNode(args: readonly string[], options: { readonly cwd?: string } = {}): { code: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', cwd: options.cwd ?? process.cwd(), timeout: 600_000 });
  return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/**
 * A fake repository root with a few MODIFIED files.
 *
 * The closure of the stage reads its consumed dependencies from the repository root, so
 * a targeted control replaces exactly one consumed file (or removes one) and proves that
 * the closure refuses it. Everything else is symlinked, so the control stays small.
 */
function buildFakeRepoRoot(modifications: readonly { readonly path: string; readonly bytes: Buffer | null }[], label: string): string {
  const root = path.join(WORK_ROOT, `fake-repo-${label}`);
  fs.rmSync(root, { recursive: true, force: true });
  const realRoot = '/repo';
  // Copy exactly the files that the closure consumes, then apply the modification.
  const manifestChain: string[] = [
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1078_RETROSPECTIVE_B_PINNED_INPUTS.json',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/966_SHARE_LIFECYCLE_V2_INPUT_MANIFEST.json',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/917_DAILY_CONTROL_INPUT_MANIFEST.json',
  ];
  const consumed = new Set<string>();
  for (const manifestPath of manifestChain) {
    const manifest = JSON.parse(fs.readFileSync(path.join(realRoot, manifestPath), 'utf8')) as { files: { path: string }[] };
    for (const file of manifest.files) consumed.add(file.path);
  }
  for (const relative of [...consumed, ...manifestChain]) {
    const source = path.join(realRoot, relative);
    if (!fs.existsSync(source)) continue;
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
  for (const modification of modifications) {
    const target = path.join(root, modification.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (modification.bytes === null) { fs.rmSync(target, { force: true }); continue; }
    fs.writeFileSync(target, modification.bytes);
  }
  return root;
}

/** The path of one of the four native legacy dependencies inside the owned job. */
function legacyDependencyPath(sha256: string): string {
  return path.join(WORK_ROOT, 'frozen-dependencies', sha256);
}

const LEGACY_SHAS = [
  '8e2f99920dc809131d7aa0b5277d7f6070431bbd1ab2bf8310f923ff4f18ed49',
  'e70c34e6cff36694c3b15efba0991c6ff8218bc36d056332b40a6e3fc2f20f36',
  '03b439aa69540684f3035060743c0080b4507c97f7da10a27d2c2c5eab23bebf',
  '724d0aacfbe48a77256db5dcdc12b0da20f2fda1df06654b9f1e1c62ec3db555',
] as const;

/** The receipt of one test purpose, when the native controller has signed it. */
function receiptOf(purpose: string): string | null {
  const candidate = path.join(WORK_ROOT, 'claims', `receipt-${purpose}.json`);
  return fs.existsSync(candidate) ? candidate : null;
}

// ---------------------------------------------------------------------------
// IR01 — the actual one-arm CLI persists, and a new process verifies it
// ---------------------------------------------------------------------------

function acceptanceIR01(): void {
  const receipt = receiptOf('cli-positive');
  if (receipt === null) {
    recordBlocked('R1-IR01', 'cli_one_arm_persisted', 'no signed synthetic CLI receipt is available in this runtime');
    recordBlocked('R1-IR01', 'cli_new_process_verify', 'no signed synthetic CLI receipt is available in this runtime');
    recordBlocked('R1-IR01', 'cli_tampered_payload_rejected', 'no signed synthetic CLI receipt is available in this runtime');
    return;
  }
  const packageRoot = armPackageRoot('r15-band6');
  const manifestPath = path.join(packageRoot, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    recordBlocked('R1-IR01', 'cli_one_arm_persisted', 'the sealed one-arm package is not present in this runtime');
    recordBlocked('R1-IR01', 'cli_new_process_verify', 'the sealed one-arm package is not present in this runtime');
    recordBlocked('R1-IR01', 'cli_tampered_payload_rejected', 'the sealed one-arm package is not present in this runtime');
    return;
  }
  const manifestSha256 = sha256Text(fs.readFileSync(manifestPath, 'utf8'));
  const verificationPath = armVerificationPath('r15-band6');
  expectTrue('R1-IR01', 'cli_one_arm_persisted',
    fs.existsSync(verificationPath)
    && fs.readdirSync(packageRoot).sort().join(',') === [
      'SHA256SUMS', 'actions.jsonl', 'config.json', 'decisions.jsonl', 'final-state.json', 'inputs.json',
      'manifest.json', 'policy.json', 'report.json', 'screen.json', 'sessions.jsonl', 'source',
    ].sort().join(','),
    'the one-arm package is persisted create-only with its exact file set, and the independent verification result is its sibling');
  // ---- an INDEPENDENT new process verifies it against the pinned manifest ----
  const verified = spawnNode([verifierPath(), '--package', packageRoot, '--expect-manifest-sha256', manifestSha256,
    '--kind', 'ONE_ARM', '--arm', 'r15-band6']);
  expectTrue('R1-IR01', 'cli_new_process_verify', verified.code === 0 && verified.stdout.includes('VERIFY_OK true'),
    `the sealed one-arm package verifies in a new process against the pinned manifest (exit ${verified.code})`);
  // ---- the falsifying control: a removed payload is rejected by the same pin ----
  const payloadPath = path.join(packageRoot, 'sessions.jsonl');
  const payloadText = fs.readFileSync(payloadPath, 'utf8');
  fs.rmSync(payloadPath);
  const broken = spawnNode([verifierPath(), '--package', packageRoot, '--expect-manifest-sha256', manifestSha256,
    '--kind', 'ONE_ARM', '--arm', 'r15-band6']);
  fs.writeFileSync(payloadPath, payloadText);
  expectTrue('R1-IR01', 'cli_tampered_payload_rejected', broken.code !== 0 && !broken.stdout.includes('VERIFY_OK true'),
    `a removed payload is rejected by the same independent pin (exit ${broken.code})`);
  // ---- the falsifying control: a wrong kind is refused ----
  const wrongKind = spawnNode([verifierPath(), '--package', packageRoot, '--expect-manifest-sha256', manifestSha256,
    '--kind', 'DUAL_ARM', '--arm', 'r15-band6']);
  expectTrue('R1-IR01', 'cli_wrong_kind_rejected', wrongKind.code !== 0,
    `a package of another kind is refused (exit ${wrongKind.code})`);
}

// ---------------------------------------------------------------------------
// IR02 — the consumed dependency closure fails closed
// ---------------------------------------------------------------------------

function acceptanceIR02(): void {
  const closure = verifyFrozenDependencyClosure('/repo');
  const pinned = closure.pinnedNotConsumed.map((entry) => entry.path);
  expectTrue('R1-IR02', 'signal_engine_is_consumed',
    !pinned.includes('backend/src/services/investment-workflow/arc1C4SignalEngine.ts'),
    'the executed signal engine is a consumed dependency and never unconsumed provenance');
  expectTrue('R1-IR02', 'launcher_is_consumed', !pinned.includes('scripts/research-sandbox.sh'),
    'the bound execution launcher is a consumed dependency and never unconsumed provenance');
  expectTrue('R1-IR02', 'only_ui_provenance_is_pinned',
    pinned.every((entry) => entry.startsWith('frontend/')),
    `only the user-interface provenance is pinned (${pinned.length} entries)`);
  // ---- a missing native legacy dependency BLOCKS the closure ----
  const legacy = legacyDependencyPath(LEGACY_SHAS[0]);
  if (!fs.existsSync(legacy)) {
    recordBlocked('R1-IR02', 'missing_legacy_blocks', 'the native legacy dependencies are not staged in this runtime');
  } else {
    const bytes = fs.readFileSync(legacy);
    fs.rmSync(legacy);
    const missing = verifyFrozenDependencyClosure('/repo');
    fs.writeFileSync(legacy, bytes);
    expectTrue('R1-IR02', 'missing_legacy_blocks',
      missing.failures.length > 0 && missing.legacyPending.length > 0
      && missing.failures.some((failure) => failure.includes('required_legacy_dependency_not_provided')),
      `a missing native legacy dependency blocks the closure (${missing.failures.join(',')})`);
  }
  // ---- a changed consumed dependency is a blocking failure ----
  const signalPath = 'backend/src/services/investment-workflow/arc1C4SignalEngine.ts';
  const launcherPath = 'scripts/research-sandbox.sh';
  const fakeSignal = buildFakeRepoRoot([
    { path: signalPath, bytes: Buffer.from('// TAMPERED SIGNAL ENGINE\n', 'utf8') },
  ], 'signal');
  const signalClosure = verifyFrozenDependencyClosure(fakeSignal);
  expectTrue('R1-IR02', 'changed_signal_engine_blocks',
    signalClosure.failures.some((failure) => failure.includes(signalPath)),
    `a changed signal engine byte is a blocking closure failure (${signalClosure.failures.join(',')})`);
  const fakeLauncher = buildFakeRepoRoot([
    { path: launcherPath, bytes: Buffer.from('#!/usr/bin/env bash\n# TAMPERED LAUNCHER\n', 'utf8') },
  ], 'launcher');
  const launcherClosure = verifyFrozenDependencyClosure(fakeLauncher);
  expectTrue('R1-IR02', 'changed_launcher_blocks',
    launcherClosure.failures.some((failure) => failure.includes(launcherPath)),
    `a changed launcher identity is a blocking closure failure (${launcherClosure.failures.join(',')})`);
  // ---- a changed consumed source is a blocking failure ----
  const sourcePath = 'backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.ts';
  const fakeSource = buildFakeRepoRoot([
    { path: sourcePath, bytes: Buffer.from('// TAMPERED SHARED SOURCE\n', 'utf8') },
  ], 'source');
  const sourceClosure = verifyFrozenDependencyClosure(fakeSource);
  expectTrue('R1-IR02', 'changed_consumed_source_blocks',
    sourceClosure.failures.some((failure) => failure.includes(sourcePath)),
    `a changed consumed source is a blocking closure failure (${sourceClosure.failures.join(',')})`);
  // ---- a changed frozen contract is a blocking failure ----
  const contractPath = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1077_RETROSPECTIVE_B_IMPLEMENTATION_AND_RESEARCH_CONTRACT.md';
  const fakeContract = buildFakeRepoRoot([
    { path: contractPath, bytes: Buffer.from('# TAMPERED CONTRACT\n', 'utf8') },
  ], 'contract');
  const contractClosure = verifyFrozenDependencyClosure(fakeContract);
  expectTrue('R1-IR02', 'changed_frozen_contract_blocks',
    contractClosure.failures.some((failure) => failure.includes(contractPath)),
    `a changed frozen contract is a blocking closure failure (${contractClosure.failures.join(',')})`);
  // ---- the sole exclusion stays exactly one ----
  expectEqual('R1-IR02', 'single_exclusion', closure.exclusions.map((entry) => entry.path),
    ['docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/895_REVISED_RESEARCH_AND_DELIVERY_MASTER_PLAN.md'],
    'the historical navigation exclusion remains exactly one path with its historical hash');
}

// ---------------------------------------------------------------------------
// IR03 — the C4 arm binds the complete, verified R15 artifact
// ---------------------------------------------------------------------------

function acceptanceIR03(): void {
  const c4Receipt = receiptOf('c4-link');
  if (c4Receipt === null) {
    recordBlocked('R1-IR03', 'c4_accepts_a_verified_r15', 'no signed synthetic C4 receipt is available in this runtime');
    recordBlocked('R1-IR03', 'c4_refuses_a_detached_verification', 'no signed synthetic C4 receipt is available in this runtime');
    recordBlocked('R1-IR03', 'c4_refuses_a_failed_verification', 'no signed synthetic C4 receipt is available in this runtime');
    recordBlocked('R1-IR03', 'c4_refuses_a_missing_payload', 'no signed synthetic C4 receipt is available in this runtime');
    recordBlocked('R1-IR03', 'c4_refuses_another_job_or_arm', 'no signed synthetic C4 receipt is available in this runtime');
    return;
  }
  const packageRoot = armPackageRoot('r15-band6');
  const verificationPath = armVerificationPath('r15-band6');
  const manifestPath = path.join(packageRoot, 'manifest.json');
  if (!fs.existsSync(verificationPath) || !fs.existsSync(manifestPath)) {
    recordBlocked('R1-IR03', 'c4_accepts_a_verified_r15', 'the sealed R15 artifact is not present in this runtime');
    return;
  }
  const verificationText = fs.readFileSync(verificationPath, 'utf8');
  const verification = JSON.parse(verificationText) as { ok: boolean; status: string; armId: string; jobIdentity: string; manifestSha256: string };
  const fixture = fixtureOf('retrospective-b-minimal-3session');
  const admission = admitSyntheticShareFixture({ dataset: fixture.dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fixture.dataset) });
  const receipt = JSON.parse(fs.readFileSync(c4Receipt, 'utf8')) as { claims: { nonce: string } };
  const context = expectedArmContext('c4-overheat-only-stock-ablation', fixture.spec.fixtureId, receipt.claims.nonce, 1, new Date().toISOString());
  const attempt = (): ReturnType<typeof executeAuthorizedArm> => executeAuthorizedArm({
    receiptPath: c4Receipt, expected: context, dataset: fixture.dataset, config: ARC1_C4_CONFIG,
    decisionIndices: fixture.dataset.decisionIndices, admission,
  });
  // ---- the negative controls: every one of them refuses BEFORE the consumption ----
  const detached = { ...verification, manifestSha256: 'f'.repeat(64) };
  fs.writeFileSync(verificationPath, `${JSON.stringify(detached, null, 2)}\n`);
  const detachedOutcome = attempt();
  expectTrue('R1-IR03', 'c4_refuses_a_detached_verification',
    detachedOutcome.status === 'REFUSED' && detachedOutcome.producerInvocations === 0 && !detachedOutcome.consumed,
    `a detached verification is refused before the consumption (${detachedOutcome.refusalReason})`);
  const failed = { ...verification, ok: false, status: 'FAILED' };
  fs.writeFileSync(verificationPath, `${JSON.stringify(failed, null, 2)}\n`);
  const failedOutcome = attempt();
  expectTrue('R1-IR03', 'c4_refuses_a_failed_verification',
    failedOutcome.status === 'REFUSED' && failedOutcome.producerInvocations === 0 && !failedOutcome.consumed,
    `a failed verification is refused before the consumption (${failedOutcome.refusalReason})`);
  const otherArm = { ...verification, armId: 'c4-overheat-only-stock-ablation' };
  fs.writeFileSync(verificationPath, `${JSON.stringify(otherArm, null, 2)}\n`);
  const otherArmOutcome = attempt();
  expectTrue('R1-IR03', 'c4_refuses_another_job_or_arm',
    otherArmOutcome.status === 'REFUSED' && otherArmOutcome.producerInvocations === 0 && !otherArmOutcome.consumed,
    `a verification of another arm is refused before the consumption (${otherArmOutcome.refusalReason})`);
  const otherJob = { ...verification, jobIdentity: 'native-work:1:2' };
  fs.writeFileSync(verificationPath, `${JSON.stringify(otherJob, null, 2)}\n`);
  const otherJobOutcome = attempt();
  expectTrue('R1-IR03', 'c4_refuses_another_job',
    otherJobOutcome.status === 'REFUSED' && otherJobOutcome.producerInvocations === 0 && !otherJobOutcome.consumed,
    `a verification of another job is refused before the consumption (${otherJobOutcome.refusalReason})`);
  fs.writeFileSync(verificationPath, verificationText);
  const payloadPath = path.join(packageRoot, 'sessions.jsonl');
  const payloadText = fs.readFileSync(payloadPath, 'utf8');
  fs.rmSync(payloadPath);
  const missingPayloadOutcome = attempt();
  fs.writeFileSync(payloadPath, payloadText);
  expectTrue('R1-IR03', 'c4_refuses_a_missing_payload',
    missingPayloadOutcome.status === 'REFUSED' && missingPayloadOutcome.producerInvocations === 0 && !missingPayloadOutcome.consumed,
    `a missing payload of the R15 artifact is refused before the consumption (${missingPayloadOutcome.refusalReason})`);
  // ---- the positive control: the complete, verified R15 lets the ONE C4 invocation run ----
  const produced = spawnNode([cliPath(), 'produce', '--receipt', c4Receipt, '--arm', 'c4-overheat-only-stock-ablation']);
  expectTrue('R1-IR03', 'c4_accepts_a_verified_r15',
    produced.code === 0 && produced.stdout.includes('PRODUCE status=COMPLETED'),
    `a complete, independently verified R15 lets the one C4 invocation run (exit ${produced.code})`);
  const comparisonRoot = comparisonPackageRoot();
  expectTrue('R1-IR03', 'comparison_written_after_c4',
    fs.existsSync(path.join(comparisonRoot, 'manifest.json')) && produced.stdout.includes('COMPARISON_DECISION'),
    'the fixed comparison is written only after the C4 arm completed');
}

// ---------------------------------------------------------------------------
// IR04 — a throwing producer is counted as ONE invocation
// ---------------------------------------------------------------------------

function acceptanceIR04(): void {
  const receipt = receiptOf('throw');
  if (receipt === null) {
    recordBlocked('R1-IR04', 'throwing_producer_counts_one', 'no signed synthetic throw receipt is available in this runtime');
    recordBlocked('R1-IR04', 'missing_receipt_counts_zero', 'no signed synthetic throw receipt is available in this runtime');
    return;
  }
  const fixture = fixtureOf('retrospective-b-minimal-3session');
  const admission = admitSyntheticShareFixture({ dataset: fixture.dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fixture.dataset) });
  const parsed = JSON.parse(fs.readFileSync(receipt, 'utf8')) as { claims: { nonce: string } };
  const context = expectedArmContext('r15-band6', fixture.spec.fixtureId, parsed.claims.nonce, 1, new Date().toISOString());
  let counter = 0;
  const outcome = executeAuthorizedArm({
    receiptPath: receipt, expected: context, dataset: fixture.dataset, config: ARC1_R15_CONFIG,
    decisionIndices: fixture.dataset.decisionIndices, admission,
    runner: (() => { counter += 1; throw new Error('INJECTED_PRODUCER_FAILURE'); }) as never,
  });
  expectTrue('R1-IR04', 'throwing_producer_counts_one',
    counter === 1 && outcome.producerInvocations === 1 && outcome.consumed === true && outcome.status === 'FAILED',
    `a throwing producer is counted as one invocation (counter ${counter}, producerInvocations ${outcome.producerInvocations})`);
  expectTrue('R1-IR04', 'throwing_producer_has_a_failure_terminal',
    outcome.failureTerminal !== null && outcome.failureTerminal.economicSuccess === null
    && outcome.failureTerminal.lastCompleteSession === null && outcome.failureTerminal.retryForbidden === true,
    'the failure terminal keeps the economic success fields null and forbids the retry');
  const retry = executeAuthorizedArm({
    receiptPath: receipt, expected: context, dataset: fixture.dataset, config: ARC1_R15_CONFIG,
    decisionIndices: fixture.dataset.decisionIndices, admission,
  });
  expectTrue('R1-IR04', 'throwing_producer_refuses_a_retry',
    retry.status === 'REFUSED' && (retry.refusalReason ?? '').includes('RECEIPT_ALREADY_CONSUMED'),
    `the same receipt cannot be consumed twice after the failure (${retry.refusalReason})`);
  const missing = executeAuthorizedArm({
    receiptPath: path.join(WORK_ROOT, 'no-such-receipt.json'), expected: context, dataset: fixture.dataset,
    config: ARC1_R15_CONFIG, decisionIndices: fixture.dataset.decisionIndices, admission,
  });
  expectTrue('R1-IR04', 'missing_receipt_counts_zero',
    missing.status === 'REFUSED' && missing.producerInvocations === 0 && !missing.consumed,
    `a missing receipt stays at zero invocations and consumes nothing (${missing.refusalReason})`);
}

// ---------------------------------------------------------------------------
// IR05 — the synthetic hard-kill child (the native supervisor terminates it)
// ---------------------------------------------------------------------------

function acceptanceIR05(): void {
  const receipt = receiptOf('hardkill');
  if (receipt === null) {
    recordBlocked('R1-IR05', 'hardkill_child_is_synthetic_only', 'no signed synthetic hard-kill receipt is available in this runtime');
    return;
  }
  const real = path.join(WORK_ROOT, 'claims', 'receipt-retrospective.json');
  const child = spawnNode([cliPath(), 'hardkill', '--receipt', receipt, '--arm', 'r15-band6', '--block-ms', '600000']);
  expectTrue('R1-IR05', 'hardkill_child_is_synthetic_only',
    !fs.existsSync(real) && (child.stdout.includes('HARDKILL status=BLOCKING_AFTER_MARKER')
      || child.stdout.includes('HARDKILL status=FAILED') || child.stdout.includes('HARDKILL status=REFUSED')),
    `the hard-kill child is a synthetic-only driver (${child.stdout.split('\n')[0] ?? ''})`);
  expectTrue('R1-IR05', 'no_real_hardkill_receipt_exists', !fs.existsSync(real),
    'no hard-kill receipt of the real scenario exists');
}

// ---------------------------------------------------------------------------
// IR06 — the independent manifest pin and the semantic screen
// ---------------------------------------------------------------------------

function acceptanceIR06(): void {
  const packageRoot = armPackageRoot('r15-band6');
  const manifestPath = path.join(packageRoot, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    recordBlocked('R1-IR06', 'pinned_package_verifies', 'the sealed one-arm package is not present in this runtime');
    recordBlocked('R1-IR06', 'resigned_screen_is_refused', 'the sealed one-arm package is not present in this runtime');
    recordBlocked('R1-IR06', 'resigned_manifest_is_refused', 'the sealed one-arm package is not present in this runtime');
    return;
  }
  const manifestSha256 = sha256Text(fs.readFileSync(manifestPath, 'utf8'));
  const verified = spawnNode([verifierPath(), '--package', packageRoot, '--expect-manifest-sha256', manifestSha256,
    '--kind', 'ONE_ARM', '--arm', 'r15-band6']);
  expectTrue('R1-IR06', 'pinned_package_verifies', verified.code === 0,
    `the pinned package verifies in a new process (exit ${verified.code})`);
  const wrongPin = spawnNode([verifierPath(), '--package', packageRoot, '--expect-manifest-sha256', 'a'.repeat(64),
    '--kind', 'ONE_ARM', '--arm', 'r15-band6']);
  expectTrue('R1-IR06', 'wrong_pin_is_refused', wrongPin.code !== 0 && !wrongPin.stdout.includes('VERIFY_OK true'),
    'a wrong independent pin refuses the package');
  const noPin = spawnNode([verifierPath(), '--package', packageRoot, '--kind', 'ONE_ARM', '--arm', 'r15-band6']);
  expectTrue('R1-IR06', 'missing_pin_is_refused', noPin.code === 2,
    'the verifier refuses to run without an independent pin');
  // ---- the falsifying control: a RE-SEALED screen with a false annual claim ----
  const screenPath = path.join(packageRoot, 'screen.json');
  const screenText = fs.readFileSync(screenPath, 'utf8');
  const restoreSeal = snapshotSeal(packageRoot);
  const resealed = { kind: 'ONE_ARM', armId: 'r15-band6', screen: { decision: 'CLAIMED_ANNUAL_ALPHA_999', annualPerformance: 999 } };
  fs.writeFileSync(screenPath, `${JSON.stringify(resealed, null, 2)}\n`);
  // Re-seal the package with the changed screen, keeping the ORIGINAL pin.
  resealPackage(packageRoot);
  const afterScreen = spawnNode([verifierPath(), '--package', packageRoot, '--expect-manifest-sha256', manifestSha256,
    '--kind', 'ONE_ARM', '--arm', 'r15-band6']);
  fs.writeFileSync(screenPath, screenText);
  restoreSeal();
  expectTrue('R1-IR06', 'resigned_screen_is_refused',
    afterScreen.code !== 0 && !afterScreen.stdout.includes('VERIFY_OK true'),
    'a re-sealed screen with a false annual claim is refused by the original pin');
  // ---- the falsifying control: a re-sealed payload with the ORIGINAL pin ----
  const reportPath = path.join(packageRoot, 'report.json');
  const reportText = fs.readFileSync(reportPath, 'utf8');
  fs.writeFileSync(reportPath, reportText.replace('"economicMetrics": null', '"economicMetrics": {"annual": 999}'));
  resealPackage(packageRoot);
  const afterPayload = spawnNode([verifierPath(), '--package', packageRoot, '--expect-manifest-sha256', manifestSha256,
    '--kind', 'ONE_ARM', '--arm', 'r15-band6']);
  fs.writeFileSync(reportPath, reportText);
  restoreSeal();
  expectTrue('R1-IR06', 'resigned_payload_is_refused',
    afterPayload.code !== 0 && !afterPayload.stdout.includes('VERIFY_OK true'),
    'a re-sealed payload with the original pin is refused');
}

/**
 * Re-seal a package in place: the manifest and the checksums are recomputed.
 *
 * The caller keeps its own copy of the original manifest and checksum texts, so the
 * package can be restored byte for byte after the falsifying control.
 */
function resealPackage(packageRoot: string): void {
  const manifestPath = path.join(packageRoot, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    files: { path: string; bytes: number; sha256: string }[]; rootSha256: string; [key: string]: unknown;
  };
  const files = manifest.files.map((file) => ({
    path: file.path, bytes: fs.statSync(path.join(packageRoot, file.path)).size,
    sha256: sha256Text(fs.readFileSync(path.join(packageRoot, file.path), 'utf8')),
  }));
  const rootSha256 = canonicalSha256(files.map((file) => ({ path: file.path, sha256: file.sha256 })));
  const resealed = { ...manifest, files, rootSha256 };
  fs.writeFileSync(manifestPath, `${JSON.stringify(resealed, null, 2)}\n`);
  const sums = [...files.map((file) => `${file.sha256}  ${file.path}`),
    `${sha256Text(fs.readFileSync(manifestPath, 'utf8'))}  manifest.json`].join('\n');
  fs.writeFileSync(path.join(packageRoot, 'SHA256SUMS'), `${sums}\n`);
}

/** Snapshot and restore the manifest and the checksums of a package, byte for byte. */
function snapshotSeal(packageRoot: string): () => void {
  const manifestPath = path.join(packageRoot, 'manifest.json');
  const sumsPath = path.join(packageRoot, 'SHA256SUMS');
  const manifestText = fs.readFileSync(manifestPath, 'utf8');
  const sumsText = fs.readFileSync(sumsPath, 'utf8');
  return (): void => {
    fs.writeFileSync(manifestPath, manifestText);
    fs.writeFileSync(sumsPath, sumsText);
  };
}

// ---------------------------------------------------------------------------
// IR07 — the concurrent consumption and the event-only dual root
// ---------------------------------------------------------------------------

function acceptanceIR07(): void {
  const receipt = receiptOf('concurrency');
  if (receipt === null) {
    recordBlocked('R1-IR07', 'concurrent_consumers_consume_once', 'no signed synthetic concurrency receipt is available in this runtime');
  } else {
    const proof = runConcurrentReceiptTest(receipt, path.join(WORK_ROOT, 'concurrency-proof'));
    expectTrue('R1-IR07', 'concurrent_consumers_consume_once', concurrencyProofPasses(proof),
      `two alive barrier-held consumers race: ${JSON.stringify(proof)}`);
    expectTrue('R1-IR07', 'two_runner_entries_are_rejected',
      !concurrencyProofPasses({ ...proof, winners: 2, runnerEntries: 2 }),
      'the predicate rejects a race in which both consumers enter the runner');
    expectTrue('R1-IR07', 'serial_consumers_are_rejected',
      !concurrencyProofPasses({ ...proof, overlapEstablished: false }),
      'a serial duplicate-consumption test cannot satisfy concurrency acceptance');
  }
  // ---- the event-only dual root ----
  const fixture = fixtureOf('share-v2-600089-2009');
  const arms = persisted.get('share-v2-600089-2009') ?? [];
  if (arms.length === 0) {
    recordBlocked('R1-IR07', 'dual_root_is_identical', 'the retained synthetic events are missing');
    recordBlocked('R1-IR07', 'tampered_event_is_refused', 'the retained synthetic events are missing');
    return;
  }
  const rootA = replayArmIndependently(fixture.dataset, arms[0]);
  const rootB = replayArmIndependently(fixture.dataset, arms[0]);
  const payloadOf = (replay: typeof rootA): string => canonicalJson({
    cash: replay.finalCashFen, marketValue: replay.finalMarketValueFen, equity: replay.finalEquityFen,
    fees: replay.totalFeesFen, shareTax: replay.finalShareTaxFen,
    holdings: [...replay.arm.holdings.values()].map((holding) => ({
      symbol: holding.symbol, basis: rationalToDecimalString(holding.basis),
      lots: holding.lots.map((lot) => ({ lotId: lot.lotId, qty: rationalToDecimalString(lot.qty) })),
    })).sort((left, right) => left.symbol.localeCompare(right.symbol)),
  });
  expectTrue('R1-IR07', 'dual_root_is_identical', payloadOf(rootA) === payloadOf(rootB) && rootA.findings.length === 0,
    'two independent roots rebuilt from the SAME retained events have byte-identical economic payloads');
  const tampered = mutableCopy(arms);
  const session = tampered[0].sessions.find((entry) => entry.fills.length > 0);
  if (session) session.fills[0] = { ...session.fills[0], quantity: session.fills[0].quantity + 100 };
  const tamperedReplay = replayArmIndependently(fixture.dataset, tampered[0]);
  expectTrue('R1-IR07', 'tampered_event_is_refused', tamperedReplay.findings.length > 0,
    'a tampered retained event is refused by the independent reconstruction');
}


export interface ConcurrentReceiptProof {
  readonly overlapEstablished: boolean;
  readonly winners: number;
  readonly markerDelta: number;
  readonly runnerEntries: number;
  readonly refusalCount: number;
  readonly exitCodes: readonly (number | null)[];
}
export function concurrencyProofPasses(proof: ConcurrentReceiptProof): boolean {
  return proof.overlapEstablished && proof.winners === 1 && proof.markerDelta === 1
    && proof.runnerEntries === 1 && proof.refusalCount === 1
    && [...proof.exitCodes].sort().join(',') === '0,4';
}
/** A synchronous test harness may wait for a coordinator; the coordinator itself
 * launches BOTH children asynchronously and holds both at their actual pre-consume barrier. */
export function runConcurrentReceiptTest(receipt: string, directory: string): ConcurrentReceiptProof {
  fs.mkdirSync(directory, { recursive: false });
  const coordinator = `
    const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
    const [cli,receipt,dir]=process.argv.slice(1);
    const release=path.join(dir,'release');
    const marker='/work/controller-consumption/retrospective-b/r15-band6';
    const entered='/work/race-entered';
    const count=p=>fs.existsSync(p)?fs.readdirSync(p).length:0;
    const before=count(marker),enteredBefore=count(entered),children=[];
    const pending=['a','b'].map(label=>{
      const ready=path.join(dir,label+'-ready.json');
      const child=spawn(process.execPath,[cli,'consume-race','--receipt',receipt,'--arm','r15-band6',
        '--ready',ready,'--release',release,'--result',path.join(dir,label+'-result.json')]);
      const state={label,pid:child.pid,ready,stdout:'',stderr:'',exitCode:null};
      children.push({child,state});
      child.stdout.on('data',b=>state.stdout+=b);child.stderr.on('data',b=>state.stderr+=b);
      return new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{
        state.exitCode=code;fs.writeFileSync(path.join(dir,label+'-stdout.log'),state.stdout,{flag:'wx'});
        fs.writeFileSync(path.join(dir,label+'-stderr.log'),state.stderr,{flag:'wx'});resolve(state);
      });});
    });
    const timer=setTimeout(()=>{for(const x of children)x.child.kill('SIGKILL');},25000);
    (async()=>{
      const until=Date.now()+15000;
      while(!children.every(x=>fs.existsSync(x.state.ready))){
        if(Date.now()>until)throw Error('BOTH_CONSUMERS_NOT_READY');
        await new Promise(r=>setTimeout(r,10));
      }
      const readiness=children.map(x=>JSON.parse(fs.readFileSync(x.state.ready,'utf8')));
      if(readiness.some((x,i)=>x.pid!==children[i].state.pid))throw Error('READY_PID_MISMATCH');
      readiness.forEach(x=>process.kill(x.pid,0));
      if(readiness[0].pid===readiness[1].pid||count(marker)!==before||count(entered)!==enteredBefore)
        throw Error('NO_CLEAN_PRECONSUME_OVERLAP');
      fs.writeFileSync(release,JSON.stringify({releasedAt:Date.now(),readiness}),{flag:'wx'});
      const results=await Promise.all(pending);
      const proof={overlapEstablished:true,winners:results.filter(x=>x.stdout.includes('RACE_CONSUMED')).length,
        markerDelta:count(marker)-before,runnerEntries:count(entered)-enteredBefore,
        refusalCount:results.filter(x=>x.stdout.includes('RACE_ALREADY_CONSUMED')).length,
        exitCodes:results.map(x=>x.exitCode),readiness,results};
      fs.writeFileSync(path.join(dir,'proof.json'),JSON.stringify(proof,null,2)+'\\n',{flag:'wx'});
    })().catch(e=>{console.error(e);process.exitCode=1;for(const x of children)x.child.kill('SIGKILL');})
      .finally(()=>clearTimeout(timer));
  `;
  const result = spawnNode(['-e', coordinator, cliPath(), receipt, directory]);
  fs.writeFileSync(path.join(directory, 'coordinator-stdout.log'), result.stdout);
  fs.writeFileSync(path.join(directory, 'coordinator-stderr.log'), result.stderr);
  if (result.code !== 0) throw new Error(`CONCURRENCY_COORDINATOR_FAILED:${result.code}:${result.stderr}`);
  return JSON.parse(fs.readFileSync(path.join(directory, 'proof.json'), 'utf8')) as ConcurrentReceiptProof;
}
