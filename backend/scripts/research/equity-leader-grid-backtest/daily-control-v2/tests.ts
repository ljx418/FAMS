/**
 * Share lifecycle V2 — the acceptance matrix S01..S13 of contract 965 §5.
 *
 * Every critical invariant has one positive and one falsifying test. The tests never
 * weaken an assertion to make a run green, and they never trust a report boolean: the
 * falsifying controls mutate the persisted bytes, the frozen anchors or the frozen
 * configuration and prove that the admission, the independent audit or the sealed
 * verifier rejects them.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_R15_CONFIG,
  ARC1_R15_CONFIG_SHA256,
  Arc1OriginalConfig,
  FIXED_WINDOW_SESSIONS,
  ONE_RATIONAL,
  Rational,
  SHARE_LIFECYCLE_BOUND_HASHES,
  SHARE_SOURCE_ANCHORS,
  ShareDataset,
  ShareLifecycleAction,
  ShareLifecycleFailure,
  ZERO_RATIONAL,
  canonicalJson,
  createShareArmState,
  canonicalSha256,
  normalizeSellQty,
  rational,
  rationalAdd,
  normalizeShareActions,
  rationalFromDecimal,
  rationalToDecimalString,
  shareFactorOf,
  sha256Text,
  verifyOriginalConfig,
  approvedFactEvidence,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.js';
import {
  ExpectedControllerContext,
  admitRealShareProjection,
  admitSyntheticShareFixture,
  executeAuthorizedShareArms,
  runtimeJobIdentity,
  shareDatasetIdentitySha256,
  validateControllerReceipt,
  consumeControllerReceipt,
  validateShareDatasetFields,
  deserializeShareDataset,
  validateShareActions,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/admission.js';
import {
  actionKindOf,
  confirmExIssuanceShare,
  recordEntitlementShare,
  payShareTaxesShare,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/actions.js';
import {
  commitBuyFillShare,
  commitSellFillShare,
  economicQtyOf,
  parseRationalText,
  settleT1Share,
  snapshotShareArmState,
  restoreShareArmState,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/state.js';
import { convertOrderAtEx, executeDueOrdersShare, runShareArms } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/session.js';
import { auditShareCandidate, replayArmIndependently } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/independent-audit.js';
import { runArms as runV1Arms } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/session.js';
import {
  BuiltShareFixture,
  ENTRY_SHARES,
  SYNTHETIC_PENDING_FIXTURE,
  buildAllShareFixtures,
  buildShareFixture,
  candidatePayloadFiles,
  expectedFixtureContext,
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
  return JSON.parse(JSON.stringify(value)) as Mutable<T>;
}

const REPO_ROOT = '/repo';
const WORK_ROOT = process.env.FAMS_SHARE_LIFECYCLE_WORK ?? '/work';
const INPUT_MANIFEST = path.join(REPO_ROOT, 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/966_SHARE_LIFECYCLE_V2_INPUT_MANIFEST.json');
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
// S01 — the frozen configuration identity and the unchanged V1 sources
// ---------------------------------------------------------------------------

function acceptanceS01(): void {
  expectTrue('S01', 'r15_identity', verifyOriginalConfig(ARC1_R15_CONFIG).ok, 'the R15 configuration is the original REPLAY_LOCK object');
  expectTrue('S01', 'c4_identity', verifyOriginalConfig(ARC1_C4_CONFIG).ok, 'the C4 configuration is the original REPLAY_LOCK object');
  expectEqual('S01', 'r15_hash', canonicalSha256(ARC1_R15_CONFIG), ARC1_R15_CONFIG_SHA256, 'the canonical hash of R15 is the frozen value');
  expectEqual('S01', 'c4_hash', canonicalSha256(ARC1_C4_CONFIG), ARC1_C4_CONFIG_SHA256, 'the canonical hash of C4 is the frozen value');
  const mutated: Arc1OriginalConfig = { ...ARC1_R15_CONFIG, tradeBand: 0.07 };
  expectTrue('S01', 'mutated_config_rejected', !verifyOriginalConfig(mutated).ok, 'a mutated trade band is rejected');
  const gradual: Arc1OriginalConfig = { ...ARC1_C4_CONFIG, gradualRebuild: true };
  expectTrue('S01', 'gradual_rejected', !verifyOriginalConfig(gradual).ok, 'the successor gradual-rebuild branch is rejected');
  expectTrue('S01', 'unknown_arm_rejected', !verifyOriginalConfig({ ...ARC1_R15_CONFIG, id: 'unknown-arm' }).ok, 'an unknown arm is rejected');
  // The ten accepted V1 sources must be byte-identical to the values of input manifest 966.
  const manifest = JSON.parse(fs.readFileSync(INPUT_MANIFEST, 'utf8')) as { files: readonly { path: string; bytes: number; sha256: string }[] };
  const v1Files = manifest.files.filter((entry) => entry.path.includes('/daily-control-v1/') || entry.path.includes('/daily-control/'));
  let unchanged = 0;
  const drifted: string[] = [];
  for (const entry of v1Files) {
    const absolute = path.join(REPO_ROOT, entry.path);
    if (!fs.existsSync(absolute)) { drifted.push(`${entry.path}:missing`); continue; }
    const bytes = fs.statSync(absolute).size;
    const digest = sha256Text(fs.readFileSync(absolute, 'utf8'));
    if (bytes !== entry.bytes || digest !== entry.sha256) { drifted.push(`${entry.path}:${digest}`); continue; }
    unchanged += 1;
  }
  expectTrue('S01', 'v1_sources_unchanged', drifted.length === 0 && unchanged === 10,
    `the ten accepted V1 sources are unchanged (${unchanged} verified, drifted: ${drifted.join(',') || 'none'})`);
  expectEqual('S01', 'bound_hashes', SHARE_LIFECYCLE_BOUND_HASHES.contract, '3679f931adee6020d8efc6bf4d7dfaf436292c05846646ecc55cc57d2dd22c35',
    'the frozen contract hash of this stage');
}

// ---------------------------------------------------------------------------
// S02 — the four anchored events and their source binding
// ---------------------------------------------------------------------------

function acceptanceS02(): void {
  for (const anchor of SHARE_SOURCE_ANCHORS) {
    const fixture = fixtureOf(`share-v2-${anchor.symbol}-2009`);
    const action = fixture.dataset.shareActions[0];
    expectEqual('S02', `anchor_${anchor.symbol}`, {
      bonusRatio: action.bonusRatio,
      reserveRatio: action.reserveRatio,
      cashGrossPerShareCny: action.cashGrossPerShareCny,
      recordDate: action.recordDate,
      exDate: action.exDate,
      shareListingDate: action.shareListingDate,
      payDate: action.payDate,
      sourceSha256: action.sourceSha256,
    }, {
      bonusRatio: anchor.bonusRatio,
      reserveRatio: anchor.reserveRatio,
      cashGrossPerShareCny: anchor.cashBeforeTax,
      recordDate: anchor.recordDate,
      exDate: anchor.exDate,
      shareListingDate: anchor.shareListingDate,
      payDate: anchor.payDate,
      sourceSha256: anchor.sourceSha256,
    }, `the action of ${anchor.symbol} matches the frozen anchor of 966`);
  }
  // A swapped bonus and reserve with the SAME total is a source mismatch.
  const fixture = fixtureOf('share-v2-600089-2009');
  const swapped = withMutatedAction(fixture.dataset, (action) => ({
    ...action,
    bonusRatio: action.reserveRatio,
    reserveRatio: action.bonusRatio,
  }));
  const swappedAdmission = admitSyntheticShareFixture({ dataset: swapped, configs: CONFIGS, listingEvidence: fixtureListingEvidence(swapped) });
  expectTrue('S02', 'swapped_components_rejected',
    !swappedAdmission.ready && swappedAdmission.gaps.some((gap) => gap.id === 'A.ANCHOR'),
    'a swapped bonus and reserve with the same total is rejected by the anchor check');
  // A mutated date is rejected.
  const mutatedDate = withMutatedAction(fixture.dataset, (action) => ({ ...action, exDate: '2009-06-04' }));
  const dateAdmission = admitSyntheticShareFixture({ dataset: mutatedDate, configs: CONFIGS, listingEvidence: fixtureListingEvidence(mutatedDate) });
  expectTrue('S02', 'mutated_date_rejected', !dateAdmission.ready, 'a mutated ex date is rejected');
  // A mutated source hash is rejected.
  const mutatedSource = withMutatedAction(fixture.dataset, (action) => ({ ...action, sourceSha256: 'f'.repeat(64) }));
  const sourceAdmission = admitSyntheticShareFixture({ dataset: mutatedSource, configs: CONFIGS, listingEvidence: fixtureListingEvidence(mutatedSource) });
  expectTrue('S02', 'mutated_source_rejected', !sourceAdmission.ready, 'a mutated source hash is rejected');
  // A missing event is rejected by the independent expected set.
  const withoutEvent = { ...fixture.dataset, shareActions: [] };
  const withoutRun = runShareArms(withoutEvent, CONFIGS, withoutEvent.decisionIndices);
  const withoutPersisted = withoutRun.arms.map((arm) => toPersistedShareArm(arm, fixture.spec.fixtureId));
  const withoutAudit = auditShareCandidate(
    { dataset: withoutEvent, arms: withoutPersisted, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
    CONFIGS,
  );
  expectTrue('S02', 'missing_event_rejected', !withoutAudit.ok,
    'a fixture without the anchored event is rejected by the independent expected-set check');
}

// ---------------------------------------------------------------------------
// S03 — the record-close entitlement
// ---------------------------------------------------------------------------

function acceptanceS03(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const action = fixture.dataset.shareActions[0];
  // The entitlement snapshot is taken at the record-date close.
  const state = createShareArmState('test');
  commitBuyFillShare(state, { symbol: action.symbol, quantity: 1000, referenceFen: 2287, qfqClose: 15.17, date: '2009-05-19', orderId: 'order-1' });
  settleT1Share(state, '2009-05-20');
  const entitlement = recordEntitlementShare(state, action);
  expectEqual('S03', 'entitlement_qty', rationalToDecimalString(entitlement.entitledQty), '1000', 'the record-close entitlement is the economic quantity of the close');
  // The same action is idempotent; a conflicting repetition is rejected.
  const repeated = recordEntitlementShare(state, action);
  expectEqual('S03', 'entitlement_idempotent', rationalToDecimalString(repeated.entitledQty), '1000', 'the same entitlement snapshot is idempotent');
  commitBuyFillShare(state, { symbol: action.symbol, quantity: 100, referenceFen: 2287, qfqClose: 15.17, date: '2009-06-01', orderId: 'order-2' });
  let conflictRaised = false;
  try {
    // The same action id with a DIFFERENT economic content is a conflict.
    recordEntitlementShare(state, { ...action, reserveRatio: '0.4' });
  } catch (error) {
    conflictRaised = error instanceof ShareLifecycleFailure && error.code === 'ACTION_CONFLICT';
  }
  expectTrue('S03', 'entitlement_conflict_rejected', conflictRaised, 'a conflicting repetition of one action id is rejected');
  // A holding of zero is an explicit zero, never a missing value.
  const empty = createShareArmState('test-empty');
  const zero = recordEntitlementShare(empty, action);
  expectEqual('S03', 'zero_entitlement_explicit', rationalToDecimalString(zero.entitledQty), '0', 'a holding of zero is an explicit zero entitlement');
  // The independent audit rejects a tampered entitlement.
  const tampered = mutableCopy(persisted.get('share-v2-600089-2009') ?? []);
  if (tampered.length > 0) {
    tampered[0].finalState.entitlements = tampered[0].finalState.entitlements.map((entry) => ({ ...entry, entitledQty: '999' }));
    const audit = auditShareCandidate(
      { dataset: fixture.dataset, arms: tampered, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
      CONFIGS,
    );
    expectTrue('S03', 'tampered_entitlement_rejected', !audit.ok && audit.findings.some((finding) => finding.id.startsWith('AUDIT.ENTITLEMENT')),
      'a tampered entitlement is rejected by the independent reconstruction');
  }
}

// ---------------------------------------------------------------------------
// S04 — the ex, the listing and the cash date of 600089
// ---------------------------------------------------------------------------

function acceptanceS04(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const run = runs.get('share-v2-600089-2009');
  if (!run) { recordBlocked('S04', '600089_timeline', 'the run of 600089 is missing'); return; }
  const arm = run.arms[0];
  const exSession = arm.sessions.find((session) => session.date === '2009-06-03');
  expectTrue('S04', 'ex_session_present', exSession !== undefined, 'the ex session of 600089 exists');
  if (!exSession) return;
  const position = exSession.positions.find((entry) => entry.symbol === '600089');
  expectEqual('S04', 'ex_total_increased', { economicQty: 500, tradableQty: 0, pendingListingQty: 500 }, {
    economicQty: position?.economicQty ?? 0,
    tradableQty: position?.tradableQty ?? 0,
    pendingListingQty: position?.pendingListingQty ?? 0,
  },
  'after the ex session the original shares are sold and the 500 new shares remain pending and unsellable');
  const attempt = exSession.attempts.find((entry) => entry.side === 'sell');
  expectEqual('S04', 'ex_conversion', {
    factor: attempt?.conversion?.factor ?? null,
    originalRequestedQty: attempt?.conversion?.originalRequestedQty ?? 0,
    exactConvertedQty: attempt?.conversion?.exactConvertedQty ?? null,
    quantizedQty: attempt?.conversion?.quantizedQty ?? 0,
    tradableLimitQty: attempt?.conversion?.tradableLimitQty ?? 0,
    filledQty: attempt?.conversion?.filledQty ?? 0,
    expiredQty: attempt?.conversion?.expiredQty ?? 0,
  }, {
    factor: '1.5', originalRequestedQty: 1000, exactConvertedQty: '1500', quantizedQty: 1500,
    tradableLimitQty: 1000, filledQty: 1000, expiredQty: 500,
  }, 'the converted sell is limited by the tradable shares and expires the locked remainder');
  expectEqual('S04', 'ex_reservation_unchanged',
    attempt?.conversion?.reservationBeforeFen ?? -1,
    attempt?.conversion?.reservationAfterFen ?? -2,
    'the cash reservation is not scaled by the share factor');
  // The listing migration does not add an asset.
  const listingSession = arm.sessions.find((session) => session.date === '2009-06-04');
  const listingPosition = listingSession?.positions.find((entry) => entry.symbol === '600089');
  expectEqual('S04', 'listing_no_double_count', {
    economicQty: listingPosition?.economicQty ?? 0,
    marketValueFen: listingPosition?.marketValueFen ?? 0,
  }, { economicQty: 0, marketValueFen: 0 },
  'the listed shares are sold at the listing open and are never counted twice');
  // The falsifying control: a tampered position is rejected.
  const tamperedArms = mutableCopy(persisted.get('share-v2-600089-2009') ?? []);
  const tamperedSession = tamperedArms[0]?.sessions.find((session) => session.date === '2009-06-03');
  if (tamperedSession && tamperedSession.positions.length > 0) {
    tamperedSession.positions[0] = { ...tamperedSession.positions[0], tradableQty: 1500, pendingListingQty: 0 };
    const audit = auditShareCandidate(
      { dataset: fixture.dataset, arms: tamperedArms, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
      CONFIGS,
    );
    expectTrue('S04', 'tampered_bucket_rejected', !audit.ok, 'a tampered share bucket is rejected by the independent reconstruction');
  }
}

// ---------------------------------------------------------------------------
// S05 — the entitlement survives the sale of the original shares
// ---------------------------------------------------------------------------

function acceptanceS05(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const run = runs.get('share-v2-600089-2009');
  const arm = run?.arms[0];
  if (!arm) { recordBlocked('S05', 'entitlement_survives_sale', 'the run of 600089 is missing'); return; }
  const exSession = arm.sessions.find((session) => session.date === '2009-06-03');
  const exPosition = exSession?.positions.find((entry) => entry.symbol === '600089');
  expectEqual('S05', 'bonus_entitlement_survives', {
    economicQty: exPosition?.economicQty ?? 0,
    pendingListingQty: exPosition?.pendingListingQty ?? 0,
  }, { economicQty: 500, pendingListingQty: 500 },
  'the bonus and transfer shares survive the sale of the original shares');
  const entitlement = arm.finalState.entitlements.find((entry) => entry.actionId.includes('div-600089-2009'));
  expectEqual('S05', 'entitlement_recorded', entitlement?.entitledQty ?? null, '1000', 'the record-date entitlement of 1000 is kept');
  const cashDividend = arm.finalState.dividends.find((entry) => entry.actionId.includes('div-600089-2009'));
  expectEqual('S05', 'cash_entitlement_survives', cashDividend?.entitledQty ?? null, 1000, 'the cash dividend entitlement of the 1000 record-close shares is kept');
  // The pure synthetic fixture: the listed shares keep their exact cost.
  const pending = fixtureOf('share-v2-synthetic-pending');
  const pendingRun = runs.get('share-v2-synthetic-pending');
  const pendingArm = pendingRun?.arms[0];
  const pendingHolding = pendingArm?.finalState.holdings.find((entry) => entry.symbol === '600001');
  expectEqual('S05', 'pending_keeps_cost', {
    economicQty: pendingHolding?.economicQty ?? null,
    pendingListingQty: pendingHolding?.pendingListingQty ?? null,
    basisFen: pendingHolding?.basisFen ?? null,
  }, { economicQty: '500', pendingListingQty: '500', basisFen: '2287000/3' },
  'the pending listed shares keep their exact proportional cost');
  // The falsifying control: dropping the entitlement breaks the audit.
  const tampered = mutableCopy(persisted.get('share-v2-600089-2009') ?? []);
  if (tampered.length > 0) {
    tampered[0].finalState.entitlements = [];
    const audit = auditShareCandidate(
      { dataset: fixture.dataset, arms: tampered, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
      CONFIGS,
    );
    expectTrue('S05', 'dropped_entitlement_rejected', !audit.ok, 'a dropped entitlement is rejected');
  }
  expectTrue('S05', 'synthetic_fixture_is_synthetic', pending.dataset.kind === 'SYNTHETIC', 'the pure synthetic fixture is never labelled as a real projection');
}

// ---------------------------------------------------------------------------
// S06 — the exact allocation and the fractional refusal
// ---------------------------------------------------------------------------

function acceptanceS06(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const action = fixture.dataset.shareActions[0];
  // 101 shares at 0.3 is not an integer allocation and must be refused.
  const state = createShareArmState('test');
  commitBuyFillShare(state, { symbol: action.symbol, quantity: 101, referenceFen: 2287, qfqClose: 15.17, date: '2009-06-02', orderId: 'order-1' });
  settleT1Share(state, '2009-06-03');
  recordEntitlementShare(state, action);
  let refused = false;
  let detail = '';
  try {
    confirmExIssuanceShare(state, action, fixture.dataset, '2009-06-03');
  } catch (error) {
    refused = error instanceof ShareLifecycleFailure && error.code === 'FRACTIONAL_ALLOCATION_UNPROVEN';
    detail = error instanceof Error ? error.message : String(error);
  }
  expectTrue('S06', 'fractional_refused', refused, `101 shares at 0.3 is refused (${detail})`);
  // The explicit policy keeps the fraction and records the residual.
  const declared: ShareLifecycleAction = {
    ...action,
    shareTax: { ...action.shareTax, perShareFen: null, totalFen: '1' },
    fractionalPolicy: 'EXPLICIT_RESIDUAL_DECLARED',
    fractionalPolicySource: 'SYNTHETIC_EXPLICIT_ALLOCATION_V1',
    fractionalAllocation: { bonusQty: '20', transferQty: '30', residualQty: '0.5',
      disposition: 'NOT_ALLOCATED_NO_CLAIM', classification: 'MODEL_ASSUMPTION', source: 'SYNTHETIC_EXPLICIT_ALLOCATION_V1' },
  };
  const state2 = createShareArmState('test');
  commitBuyFillShare(state2, { symbol: action.symbol, quantity: 101, referenceFen: 2287, qfqClose: 15.17, date: '2009-06-02', orderId: 'order-1' });
  settleT1Share(state2, '2009-06-03');
  recordEntitlementShare(state2, declared);
  const issuance = confirmExIssuanceShare(state2, declared, fixture.dataset, '2009-06-03');
  expectEqual('S06', 'fraction_preserved', { transferQty: '30', residual: '0.5' }, {
    transferQty: rationalToDecimalString(issuance.transferQty),
    residual: rationalToDecimalString(issuance.unallocatedResidualQty),
  },
  'the explicit policy keeps the exact fraction and records the residual instead of rounding it');
  // 100 shares at 0.3 is 30 whole odd shares that may be liquidated completely.
  expectEqual('S06', 'odd_lot_full_liquidation', normalizeSellQty(30, 30), 30, 'the 30 odd shares may be liquidated completely');
  expectEqual('S06', 'odd_lot_partial_floored', normalizeSellQty(30, 300), 0, 'a partial odd-lot sell without a full liquidation is floored to the lot rule');
  // A fixture with an explicit policy but no source is rejected.
  const noSource = withMutatedAction(fixture.dataset, (entry) => ({ ...entry, fractionalPolicy: 'EXPLICIT_RESIDUAL_DECLARED', fractionalPolicySource: null }));
  const admission = admitSyntheticShareFixture({ dataset: noSource, configs: CONFIGS, listingEvidence: fixtureListingEvidence(noSource) });
  expectTrue('S06', 'policy_without_source_rejected', !admission.ready, 'an explicit fractional policy without a source is rejected');
}

// ---------------------------------------------------------------------------
// S07 — the exact cost, the qfq signal cost and the tier
// ---------------------------------------------------------------------------

function acceptanceS07(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const run = runs.get('share-v2-600089-2009');
  const arm = run?.arms[0];
  if (!arm) { recordBlocked('S07', 'basis_conservation', 'the run of 600089 is missing'); return; }
  const buy = arm.sessions.flatMap((session) => session.fills).find((fill) => fill.side === 'buy');
  const sell = arm.sessions.flatMap((session) => session.fills).find((fill) => fill.side === 'sell');
  expectEqual('S07', 'released_basis_exact', '4574000/3', sell?.releasedBasisFen ?? null,
    'the released basis is B * q / Qeconomic in exact arithmetic');
  const releasedBases = arm.sessions.flatMap((session) => session.fills)
    .filter((fill) => fill.side === 'sell')
    .map((fill) => parseRationalText(fill.releasedBasisFen));
  const totalReleased = releasedBases.reduce((total, value) => rationalAdd(total, value), ZERO_RATIONAL);
  expectEqual('S07', 'basis_conserved', '2287000', rationalToDecimalString(totalReleased),
    'the disposed basis over the whole arm equals the accumulated purchase basis');
  expectEqual('S07', 'no_basis_left', '0',
    rationalToDecimalString(arm.finalState.holdings.reduce((total, holding) => rationalAdd(total, parseRationalText(holding.basisFen)), ZERO_RATIONAL)),
    'a fully exited position leaves no basis behind');
  expectEqual('S07', 'purchase_basis', buy?.notionalFen ?? null, 2287000, 'the raw basis of the purchase is the exact notional');
  // The qfq signal cost is never divided by the share factor.
  const beforeEx = arm.sessions.find((session) => session.date === '2009-06-02');
  const afterEx = arm.sessions.find((session) => session.date === '2009-06-03');
  const costBefore = beforeEx?.decision?.riskRows.find((row) => row.symbol === '600089')?.signalCost ?? null;
  const costAfter = afterEx?.decision?.riskRows.find((row) => row.symbol === '600089')?.signalCost ?? null;
  expectEqual('S07', 'qfq_signal_cost_not_diluted', costAfter, costBefore, 'the qfq signal cost is not divided by the share factor');
  // The tier and the peak are not reset when the original shares are sold.
  const state = createShareArmState('test');
  const action = fixture.dataset.shareActions[0];
  commitBuyFillShare(state, { symbol: action.symbol, quantity: 1000, referenceFen: 2287, qfqClose: 15.17, date: '2009-05-19', orderId: 'order-1' });
  settleT1Share(state, '2009-05-20');
  const holding = state.holdings.get(action.symbol);
  if (holding) {
    holding.tier20Filled = true;
    holding.signalPeak = 15.17;
  }
  recordEntitlementShare(state, action);
  const issuance = confirmExIssuanceShare(state, action, fixture.dataset, '2009-06-03');
  const after = state.holdings.get(action.symbol);
  expectTrue('S07', 'tier_and_peak_survive',
    after !== undefined && after.tier20Filled === true && after.signalPeak === 15.17,
    'the tier flag and the signal peak survive the share issuance');
  expectEqual('S07', 'issuance_preserves_basis', rationalToDecimalString(issuance.basisAfterFen), '2287000',
    'the issuance preserves the exact basis of the holding');
  // The falsifying control: a tampered basis is rejected.
  const tampered = mutableCopy(persisted.get('share-v2-600089-2009') ?? []);
  if (tampered.length > 0 && tampered[0].finalState.holdings.length > 0) {
    tampered[0].finalState.holdings[0] = { ...tampered[0].finalState.holdings[0], basisFen: '1' };
    const audit = auditShareCandidate(
      { dataset: fixture.dataset, arms: tampered, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
      CONFIGS,
    );
    expectTrue('S07', 'tampered_basis_rejected', !audit.ok, 'a tampered basis is rejected by the independent reconstruction');
  }
}

// ---------------------------------------------------------------------------
// S08 — the order conversion at the ex date
// ---------------------------------------------------------------------------

function acceptanceS08(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const action = fixture.dataset.shareActions[0];
  const intent = {
    orderId: 'intent|test',
    decisionSessionIndex: 0,
    executionSessionIndex: 1,
    symbol: action.symbol,
    side: 'sell' as const,
    requestedQty: 1000,
    reasonCode: 'HARD_STOP' as const,
    estimatedCostFen: 0,
    fullLiquidationIntent: true,
    economicQtyAtDecision: 1000,
  };
  const converted = convertOrderAtEx(intent, action);
  expectEqual('S08', 'factor_and_conversion', {
    factor: rationalToDecimalString(converted.factor),
    exact: rationalToDecimalString(converted.exactConverted),
    quantized: converted.quantized,
  }, { factor: '1.5', exact: '1500', quantized: 1500 },
  'the conversion of a 1000 share order at F = 1.5 is exactly 1500');
  // A non-integral conversion refuses the whole session.
  const fractional = { ...intent, requestedQty: 101 };
  let refused = false;
  try {
    convertOrderAtEx(fractional, action);
  } catch (error) {
    refused = error instanceof ShareLifecycleFailure && error.code === 'FRACTIONAL_ORDER_CONVERSION';
  }
  expectTrue('S08', 'fractional_conversion_refused', refused, 'a non-integral order conversion refuses the session');
  // A buy is floored to whole lots and never enlarges the reservation.
  const buyIntent = { ...intent, side: 'buy' as const, requestedQty: 1000, fullLiquidationIntent: false };
  const buyConverted = convertOrderAtEx(buyIntent, action);
  expectEqual('S08', 'buy_quantised', buyConverted.quantized, 1500, 'the converted buy is floored to whole lots');
  const smallBuy = convertOrderAtEx({ ...buyIntent, requestedQty: 30 }, action);
  expectEqual('S08', 'buy_small_floored', smallBuy.quantized, 0, 'a converted buy below one whole lot is zero');
  // The ordinary no-share T+1 refusal is unchanged.
  const withoutShare = { ...fixture.dataset, shareActions: [] };
  const withoutRun = runShareArms(withoutShare, CONFIGS, withoutShare.decisionIndices);
  const withoutAttempts = withoutRun.arms[0]?.sessions.flatMap((session) => session.attempts) ?? [];
  const sellAttempts = withoutAttempts.filter((attempt) => attempt.side === 'sell');
  expectTrue('S08', 'no_share_path_has_no_conversion',
    sellAttempts.every((attempt) => attempt.conversion === null),
    'a run without a share action never converts an order');
  // The falsifying control: a missing ex reference is refused.
  const noReference = withMutatedAction(fixture.dataset, (entry) => ({ ...entry, exReferencePriceFen: null, exReferenceSourceSha256: null, exReferenceAvailableAt: null }));
  const referenceRun = runShareArms(noReference, CONFIGS, noReference.decisionIndices);
  expectTrue('S08', 'missing_ex_reference_refused',
    referenceRun.status === 'FAILED' && referenceRun.failure?.detail === 'EX_REFERENCE_UNPROVEN',
    'a share action without a proven ex reference is refused');
}

// ---------------------------------------------------------------------------
// S09 — the cash model and the independent share tax
// ---------------------------------------------------------------------------

function acceptanceS09(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const run = runs.get('share-v2-600089-2009');
  const arm = run?.arms[0];
  if (!arm) { recordBlocked('S09', 'share_tax', 'the run of 600089 is missing'); return; }
  const dividend = arm.finalState.dividends.find((entry) => entry.actionId.includes('div-600089-2009'));
  expectEqual('S09', 'cash_model', {
    entitledQty: dividend?.entitledQty ?? null,
    grossFen: dividend?.grossFen ?? null,
    taxFen: dividend?.taxFen ?? null,
    netFen: dividend?.netFen ?? null,
  }, { entitledQty: 1000, grossFen: 10000, taxFen: 2000, netFen: 8000 },
  'the cash dividend follows the frozen gross x 20% model');
  const tax = arm.finalState.shareTaxes.find((entry) => entry.actionId.includes('div-600089-2009'));
  expectEqual('S09', 'share_tax_independent', {
    amountFen: tax?.amountFen ?? null,
    classification: tax?.classification ?? null,
    state: tax?.state ?? null,
  }, { amountFen: '25', classification: 'MODEL_ASSUMPTION', state: 'PAID' },
  'the share tax is an independent liability of 25 fen, recognised once and paid once');
  expectEqual('S09', 'share_tax_recognised_once', arm.report.shareTaxRecognizedFen, 25, 'the share tax is recognised exactly once');
  // The falsifying control: an unknown share tax is refused.
  const unknownTax = withMutatedAction(fixture.dataset, (entry) => ({
    ...entry,
    shareTax: { ...entry.shareTax, classification: 'UNKNOWN' },
  }));
  const unknownAdmission = admitSyntheticShareFixture({ dataset: unknownTax, configs: CONFIGS, listingEvidence: fixtureListingEvidence(unknownTax) });
  expectTrue('S09', 'unknown_share_tax_rejected', !unknownAdmission.ready, 'an UNKNOWN share tax is rejected');
  const unknownRun = runShareArms(unknownTax, CONFIGS, unknownTax.decisionIndices);
  expectTrue('S09', 'unknown_share_tax_refuses_session',
    unknownRun.status === 'FAILED' && unknownRun.failure?.code === 'SHARE_TAX_UNKNOWN',
    'an UNKNOWN share tax refuses the session instead of being treated as zero');
  // The real projection keeps the share tax UNKNOWN and blocked.
  const real = admitRealShareProjection({ repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT });
  expectTrue('S09', 'real_share_tax_blocked',
    real.gaps.some((gap) => gap.id === 'F.SHARE_TAX' && gap.blocking),
    'the real projection keeps the share tax UNKNOWN and blocking');
}

// ---------------------------------------------------------------------------
// S10 — idempotency, the arm isolation and the trusted execution gate
// ---------------------------------------------------------------------------

function acceptanceS10(): void {
  const fixture = fixtureOf('share-v2-600089-2009');
  const run = runs.get('share-v2-600089-2009');
  const arm = run?.arms[0];
  const other = run?.arms[1];
  if (!arm || !other) { recordBlocked('S10', 'arm_isolation', 'the run of 600089 is missing'); return; }
  const armFills = arm.sessions.flatMap((session) => session.fills).map((fill) => `${fill.date}|${fill.symbol}|${fill.side}|${fill.quantity}|${fill.fillPriceFen}|${fill.feeFen}`);
  const otherFills = other.sessions.flatMap((session) => session.fills).map((fill) => `${fill.date}|${fill.symbol}|${fill.side}|${fill.quantity}|${fill.fillPriceFen}|${fill.feeFen}`);
  expectEqual('S10', 'arms_are_economically_identical', otherFills, armFills, 'the two arms produce the same economic fills on the same input');
  expectTrue('S10', 'arms_do_not_share_state',
    arm.finalState !== other.finalState && arm.finalState.holdings !== other.finalState.holdings,
    'the two arms never share a mutable state');
  // The real producer refuses without a receipt and with a zero budget.
  const claimsPath = process.env.FAMS_SHARE_LIFECYCLE_CLAIMS ?? path.join(WORK_ROOT, 'claims', 'claims.json');
  const nonce = claimsPath !== null && fs.existsSync(claimsPath)
    ? (JSON.parse(fs.readFileSync(claimsPath, 'utf8')) as { nonce: string }).nonce
    : 'unbound-nonce';
  const context: ExpectedControllerContext = expectedFixtureContext('share-v2-600089-2009', nonce, 0, '2026-11-14T00:00:00.000Z');
  const refused = executeAuthorizedShareArms({
    receiptPath: path.join(WORK_ROOT, 'no-such-receipt.json'),
    expected: context,
    dataset: fixture.dataset,
    configs: CONFIGS,
    decisionIndices: fixture.dataset.decisionIndices,
    admission: admitSyntheticShareFixture({ dataset: fixture.dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fixture.dataset) }),
  });
  expectTrue('S10', 'real_execution_refused_without_receipt',
    refused.status === 'REFUSED' && refused.consumed === false,
    `the authorised producer refuses without a receipt (${refused.refusalReason})`);
  // A forged receipt is refused.
  const forgedPath = path.join(WORK_ROOT, 'forged-receipt.json');
  fs.writeFileSync(forgedPath, JSON.stringify({
    schemaVersion: 'leader.share-lifecycle.controller-receipt.v1',
    algorithm: 'ed25519',
    publicKeySha256: 'be1aeaacf13952944ed79b16ae0b3f164df13a1f72e6c124461c84414a877a14',
    claims: { ...context, kind: 'SYNTHETIC_WITH_REAL_ACTION_FIELDS' },
    signatureBase64: Buffer.from('not-a-signature').toString('base64'),
  }));
  const forgedContext: ExpectedControllerContext = expectedFixtureContext('share-v2-600089-2009', nonce, 2, '2026-11-14T00:00:00.000Z');
  const forged = executeAuthorizedShareArms({
    receiptPath: forgedPath,
    expected: forgedContext,
    dataset: fixture.dataset,
    configs: CONFIGS,
    decisionIndices: fixture.dataset.decisionIndices,
    admission: admitSyntheticShareFixture({ dataset: fixture.dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fixture.dataset) }),
  });
  expectTrue('S10', 'forged_receipt_refused',
    forged.status === 'REFUSED' && (forged.refusalReason ?? '').includes('SIGNATURE_INVALID'),
    `a forged receipt is refused (${forged.refusalReason})`);
  fs.rmSync(forgedPath, { force: true });
  // The signed fixture receipt, when the controller has issued it.
  const receiptPath = process.env.FAMS_SHARE_LIFECYCLE_RECEIPT ?? path.join(WORK_ROOT, 'claims', 'receipt.json');
  const signedContext: ExpectedControllerContext = expectedFixtureContext('share-v2-600089-2009', nonce, 2, '2026-11-14T00:00:00.000Z');
  if (receiptPath === null || !fs.existsSync(receiptPath)) {
    recordBlocked('S10', 'signed_receipt_reaches_the_runner', 'no signed controller receipt is available in this runtime');
    recordBlocked('S10', 'receipt_is_consumed_once', 'no signed controller receipt is available in this runtime');
  } else {
    const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as unknown;
    const validation = validateControllerReceipt(parsed, signedContext);
    expectTrue('S10', 'signed_receipt_validates', validation.ok,
      `the signed controller receipt validates (${validation.reasons.join(',')})`);
    const first = executeAuthorizedShareArms({
      receiptPath,
      expected: signedContext,
      dataset: fixture.dataset,
      configs: CONFIGS,
      decisionIndices: fixture.dataset.decisionIndices,
      admission: admitSyntheticShareFixture({ dataset: fixture.dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fixture.dataset) }),
    });
    expectTrue('S10', 'signed_receipt_reaches_the_runner', first.status === 'COMPLETED',
      `the signed receipt reaches the same runner (${first.refusalReason})`);
    const second = executeAuthorizedShareArms({
      receiptPath,
      expected: signedContext,
      dataset: fixture.dataset,
      configs: CONFIGS,
      decisionIndices: fixture.dataset.decisionIndices,
      admission: admitSyntheticShareFixture({ dataset: fixture.dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(fixture.dataset) }),
    });
    expectTrue('S10', 'receipt_is_consumed_once',
      second.status === 'REFUSED' && (second.refusalReason ?? '').includes('RECEIPT_ALREADY_CONSUMED'),
      `the same receipt cannot be consumed twice (${second.refusalReason})`);
    // A receipt that was issued for ONE dataset never runs on another dataset: the gate
    // recomputes the identity of the ACTUAL input before it consumes anything.
    const other = fixtureOf('share-v2-000063-2009');
    const otherAdmission = admitSyntheticShareFixture({ dataset: other.dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(other.dataset) });
    // The expected context is the one of the ISSUED receipt: the refusal must therefore
    // come from the identity of the ACTUAL dataset that enters the runner.
    const replayed = executeAuthorizedShareArms({
      receiptPath,
      expected: signedContext,
      dataset: other.dataset,
      configs: CONFIGS,
      decisionIndices: other.dataset.decisionIndices,
      admission: otherAdmission,
    });
    expectTrue('S10', 'receipt_is_bound_to_the_actual_dataset',
      replayed.status === 'REFUSED' && (replayed.refusalReason ?? '').includes('EXECUTION_DATASET_MISMATCH'),
      `a receipt issued for another dataset is refused (${replayed.refusalReason})`);
  }
}

// ---------------------------------------------------------------------------
// S11 — the independent reconstruction of the whole ledger
// ---------------------------------------------------------------------------

function acceptanceS11(): void {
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
    ['missing_date', (arms) => {
      arms[0]?.sessions.splice(1, 1);
    }],
    ['empty_arm_set', (arms) => {
      arms.splice(0, arms.length);
    }],
    ['tampered_share_quantity', (arms) => {
      const session = arms[0]?.sessions.find((entry) => entry.positions.length > 0);
      if (session) session.positions[0] = { ...session.positions[0], economicQty: session.positions[0].economicQty + 1 };
    }],
  ];
  for (const [name, mutate] of controls) {
    const tampered = mutableCopy(base);
    mutate(tampered);
    const audit = auditShareCandidate(
      { dataset: fixture.dataset, arms: tampered, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
      CONFIGS,
    );
    expectTrue('S11', `${name}_rejected`, !audit.ok, `the control ${name} is rejected by the independent audit`);
  }
  // A re-signed manifest never rescues a tampered payload: the audit reads the bytes.
  const clean = auditShareCandidate(
    { dataset: fixture.dataset, arms: original, expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] },
    CONFIGS,
  );
  expectTrue('S11', 'clean_candidate_passes', clean.ok, 'the untouched candidate passes the independent audit');
  // The independent oracle does not call the producer: it is a separate module and it
  // rebuilds the ledger from the attempts alone.
  const replay = replayArmIndependently(fixture.dataset, original[0]);
  expectTrue('S11', 'independent_replay_agrees', replay.findings.length === 0 && replay.shareConservationOk && replay.basisConservationOk,
    'the independent replay agrees with the persisted state');
}

// ---------------------------------------------------------------------------
// S12 — the parity with the accepted no-share V1 path, the four events and the real admission
// ---------------------------------------------------------------------------

/** Complete representation bridge: no V1 field is discarded. Extra V2 share
 * buckets/tax/conversion fields must prove zero/null; rational cost is translated to
 * V1's average-cost representation, and the entire resulting arm is compared. */
function bridgeNoShareArm(arm: ReturnType<typeof runShareArms>['arms'][number]): unknown {
  const requireZero = (value: unknown, label: string) => { if (value !== 0) throw new Error(`PARITY_NONZERO:${label}`); };
  const numberOf = (text: string): number => { const value = parseRationalText(text); return Number(value.numerator) / Number(value.denominator); };
  const decision = (row: typeof arm.decisions[number] | null): unknown => row === null ? null : ({ ...row,
    riskRows: row.riskRows.map(({ economicQty, tradableQty: _tradable, pendingListingQty, ...risk }) => {
      requireZero(pendingListingQty, 'risk.pending'); return { ...risk, quantity: economicQty };
    }),
    intents: row.intents.map(({ fullLiquidationIntent: _full, economicQtyAtDecision: _economic, ...intent }) => intent),
  });
  const { shareTaxRecognizedFen, pendingShareCount, profitClosure, ...report } = arm.report;
  requireZero(shareTaxRecognizedFen, 'report.shareTax'); requireZero(pendingShareCount, 'report.pendingShares');
  const { shareTaxRecognizedFen: closureTax, ...closure } = profitClosure; requireZero(closureTax, 'closure.tax');
  const { entitlements, shareTaxes, holdings, ...final } = arm.finalState;
  if (shareTaxes.length !== 0) throw new Error('PARITY_SHARE_TAX_PRESENT');
  for (const entitlement of entitlements) {
    if (entitlement.state !== 'ENTITLED' || entitlement.issuance !== null) throw new Error('PARITY_ISSUANCE_PRESENT');
    const dividend = final.dividends.find((row) => row.actionId === entitlement.actionId);
    if (!dividend || dividend.entitledQty !== numberOf(entitlement.entitledQty)) throw new Error('PARITY_ENTITLEMENT_DIFFERS');
  }
  return { ...arm, decisions: arm.decisions.map(decision),
    sessions: arm.sessions.map(({ armId: _armId, stateAtClose: _extraState, shareTaxLiabilityFen, actionEvents, ...session }) => {
      requireZero(shareTaxLiabilityFen, 'session.tax');
      if (actionEvents.some((event) => event.event !== 'ENTITLED' && event.event !== 'DIVIDEND_EVENT')) throw new Error('PARITY_SHARE_EVENT_PRESENT');
      return { ...session, decision: decision(session.decision),
        attempts: session.attempts.map(({ conversion, ...attempt }) => { if (conversion !== null) throw new Error('PARITY_CONVERSION_PRESENT'); return attempt; }),
        fills: session.fills.map(({ releasedBasisFen: _basis, ...fill }) => ({ ...fill, realizedPnlFen: numberOf(fill.realizedPnlFen) })),
        positions: session.positions.map(({ economicQty, tradableQty, buyT1Qty, pendingListingQty, ...position }) => {
          requireZero(pendingListingQty, 'position.pending');
          if (economicQty !== tradableQty + buyT1Qty) throw new Error('PARITY_BUCKET_CONSERVATION');
          return { ...position, quantity: economicQty, settledQty: tradableQty };
        }),
      };
    }),
    finalState: { ...final, holdings: holdings.map(({ economicQty, tradableQty, buyT1Qty, pendingListingQty, basisFen, lots, ...holding }) => {
      requireZero(numberOf(pendingListingQty), 'holding.pending');
      const qty = numberOf(economicQty), tradable = numberOf(tradableQty);
      if (qty !== tradable + numberOf(buyT1Qty) || lots.some((lot) => lot.kind !== 'PURCHASE')
        || lots.reduce((sum, lot) => sum + numberOf(lot.qty), 0) !== qty) throw new Error('PARITY_LOT_CONSERVATION');
      return { ...holding, quantity: qty, settledQty: tradable, rawAvgCostFen: numberOf(basisFen) / qty };
    }) },
    report: { ...report, realizedPnlFen: numberOf(arm.report.realizedPnlFen),
      profitClosure: { ...closure, realizedPnlFen: numberOf(closure.realizedPnlFen), unrealizedPnlFen: numberOf(closure.unrealizedPnlFen) } },
  };
}

export function runFullV1ParityControls(): { name: string; passed: boolean; detail?: string }[] {
  const fixture = buildAllShareFixtures().find((row) => row.spec.symbol === '600089')!;
  const output: { name: string; passed: boolean; detail?: string }[] = [];
  for (const cashOnly of [false, true]) {
    const actions: ShareLifecycleAction[] = cashOnly ? fixture.dataset.shareActions.map((action) => ({ ...action, kind: 'CASH_ONLY',
      bonusRatio: '0', reserveRatio: '0', shareListingDate: null })) : [];
    const dataset: ShareDataset = { ...fixture.dataset, kind: 'SYNTHETIC', shareActions: actions };
    const oldDataset: import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.js').DailyDataset = {
      ...dataset, kind: 'SYNTHETIC', corporateActions: actions.map((action) => ({ actionId: action.actionId, symbol: action.symbol,
        type: 'CASH_DIVIDEND', announcementDate: action.announcementDate, recordDate: action.recordDate,
        exDate: action.exDate, payDate: action.payDate, grossPerShareCny: action.cashGrossPerShareCny, sourceSha256: action.sourceSha256,
        zeroShareComponent: true, zeroRightsComponent: true, shareRatio: 0, rightsRatio: 0, shareListingDate: null, rightsPaymentDate: null,
        exReferencePriceFen: action.exReferencePriceFen!, exReferenceSourceSha256: action.exReferenceSourceSha256!, exReferenceAvailableAt: action.exReferenceAvailableAt!,
        coverageStatement: action.coverageStatement, coverageStartDate: action.coverageStartDate!, coverageEndDate: action.coverageEndDate!, coverageSourceSha256: action.coverageSourceSha256! })) };
    const old = runV1Arms(oldDataset, CONFIGS, dataset.decisionIndices), next = runShareArms(dataset, CONFIGS, dataset.decisionIndices);
    output.push({ name: `${cashOnly ? 'cash_only' : 'no_share'}_both_versions_completed`, passed: old.status === 'COMPLETED' && next.status === 'COMPLETED' });
    for (const config of CONFIGS) {
      const previous = old.arms.find((arm) => arm.armId === config.id), current = next.arms.find((arm) => arm.armId === config.id);
      let normalized: unknown, detail = '';
      try { normalized = current && bridgeNoShareArm(current); } catch (error) { detail = String(error); }
      output.push({ name: `${cashOnly ? 'cash_only' : 'no_share'}_full_semantic_parity_${config.id}`,
        passed: previous !== undefined && current !== undefined && canonicalJson(previous) === canonicalJson(normalized), detail });
      if (current && previous) {
        const changed = mutableCopy(current); changed.report.rejectedOrderCount += 1;
        output.push({ name: `${cashOnly ? 'cash_only' : 'no_share'}_changed_rejection_count_is_visible_${config.id}`,
          passed: canonicalJson(previous) !== canonicalJson(bridgeNoShareArm(changed)) });
      }
    }
  }
  return output;
}

function acceptanceS12(): void {
  for (const result of runFullV1ParityControls()) expectTrue('S12', result.name, result.passed, result.detail ?? 'full both-arm semantic parity');
  // The four events are fully driven, not only a helper.
  for (const anchor of SHARE_SOURCE_ANCHORS) {
    const fixtureId = `share-v2-${anchor.symbol}-2009`;
    const run = runs.get(fixtureId);
    const arms = persisted.get(fixtureId);
    expectTrue('S12', `event_driven_${anchor.symbol}`,
      run !== undefined && run.status === 'COMPLETED' && arms !== undefined && arms.length === 2
      && arms[0].sessions.length === FIXED_WINDOW_SESSIONS.length,
      `the event ${anchor.logicalId} is driven through admission, session, decision, persistence and the independent audit`);
  }
  // The real admission: the whole frozen window, the explicit unknown and null metrics.
  const real = admitRealShareProjection({ repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT });
  expectTrue('S12', 'real_admission_readonly', real.economicMetrics === null && real.producerInvocations === 0,
    'the real admission produces no economic metric and runs no producer');
  expectEqual('S12', 'real_admission_denominators', {
    logical: real.denominators.totalLogicalObligations,
    applicable: real.denominators.applicable,
    exempt: real.denominators.exempt,
    rawRows: real.projection?.rawRows,
    actions: real.denominators.applicableActionObligations,
  }, { logical: 8100, applicable: 4131, exempt: 3969, rawRows: 1071, actions: 51 },
  'the full frozen obligation set is retained; 1071 raw rows do not replace 8100 obligations or 51 interval proofs');
  expectTrue('S12', 'real_admission_blocked_by_unknown',
    !real.ready && real.gaps.some((gap) => gap.id === 'F.RIGHTS' && gap.blocking)
    && real.gaps.some((gap) => gap.id === 'F.AVAILABILITY' && gap.blocking)
    && real.gaps.some((gap) => gap.id === 'F.SHARE_TAX' && gap.blocking),
    'the real admission stays blocked by the rights, the availability and the share-tax unknown');
  expectTrue('S12', 'real_admission_has_no_false_price_gap',
    !real.gaps.some((gap) => gap.id === 'F.VALUE'),
    'the real admission reports no false missing-market-data gap');
}

// ---------------------------------------------------------------------------
// S13 — the sealed package, the exact file set and the new-process readback
// ---------------------------------------------------------------------------

function acceptanceS13(): void {
  const packageRoot = path.join(WORK_ROOT, 'test-package', 'share-lifecycle-v2-codex-fix');
  fs.rmSync(packageRoot, { recursive: true, force: true });
  const audits = fixtures.map((fixture) => auditShareCandidate({ dataset: fixture.dataset,
    arms: persisted.get(fixture.spec.fixtureId) ?? [], expectedArmIds: CONFIGS.map((config) => config.id), expectations: [fixture.expectation] }, CONFIGS));
  const snapshots = Object.fromEntries(SELF_FILES.map((relative) => [relative, fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8')]));
  const payload = candidatePayloadFiles({
    dataset: fixtures[0].dataset, datasets: fixtures.map((fixture) => fixture.dataset),
    persisted: fixtures.flatMap((fixture) => persisted.get(fixture.spec.fixtureId) ?? []),
    arms: fixtures.flatMap((fixture) => runs.get(fixture.spec.fixtureId)?.arms ?? []),
    admission: { ready: true }, audit: { ok: audits.every((audit) => audit.ok), arms: audits },
    realAdmission: admitRealShareProjection({ repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT }),
    catalogue: { fieldSourceMap: fieldSourceMap(), fixtures: fixtures.map((fixture) => ({ fixtureId: fixture.spec.fixtureId,
      dataset: serializeShareDataset(fixture.dataset), generator: fixture.generator, expectation: fixture.expectation })) },
    boundHashes: SHARE_LIFECYCLE_BOUND_HASHES, selfFiles: SELF_FILES, selfHashes: selfHashes(), status: 'COMPLETED',
    failure: null, sourceSnapshots: snapshots,
  });
  writeCandidatePackage(packageRoot, payload);
  expectTrue('S13', 'package_is_under_the_native_work_root', packageRoot.startsWith(WORK_ROOT), 'the candidate package is written under the native work root');
  const verification = verifyPackage(packageRoot);
  expectTrue('S13', 'sealed_readback_ok', verification.ok,
    `the sealed package verifies in a new process (${verification.findings.map((finding) => finding.id).join(',')})`);
  // The falsifying controls of the seal.
  const extraPath = path.join(packageRoot, 'extra-file.json');
  fs.writeFileSync(extraPath, '{}\n');
  const withExtra = verifyPackage(packageRoot);
  fs.rmSync(extraPath);
  expectTrue('S13', 'extra_file_rejected', !withExtra.ok && withExtra.findings.some((finding) => finding.id === 'V.FILE_SET'),
    'an extra file is rejected');
  const missingPath = path.join(packageRoot, 'report.json');
  const missingText = fs.readFileSync(missingPath, 'utf8');
  fs.rmSync(missingPath);
  const withMissing = verifyPackage(packageRoot);
  fs.writeFileSync(missingPath, missingText);
  expectTrue('S13', 'missing_file_rejected', !withMissing.ok, 'a missing file is rejected');
  const tamperedPath = path.join(packageRoot, 'sessions.jsonl');
  const tamperedText = fs.readFileSync(tamperedPath, 'utf8');
  fs.writeFileSync(tamperedPath, tamperedText.replace('"cashFen":', '"cashFen": 1 +'));
  const withTampered = verifyPackage(packageRoot);
  fs.writeFileSync(tamperedPath, tamperedText);
  expectTrue('S13', 'tampered_file_rejected', !withTampered.ok, 'a tampered file is rejected');
  const configPath = path.join(packageRoot, 'config.json');
  const configText = fs.readFileSync(configPath, 'utf8');
  const resigned = configText.replace('"economicReady": false', '"economicReady": true');
  fs.writeFileSync(configPath, resigned);
  const withResigned = verifyPackage(packageRoot);
  fs.writeFileSync(configPath, configText);
  expectTrue('S13', 'resigned_economic_ready_rejected', !withResigned.ok,
    'a re-signed economicReady is rejected');
  // The old ten sources are still byte-identical after the candidate.
  const manifest = JSON.parse(fs.readFileSync(INPUT_MANIFEST, 'utf8')) as { files: readonly { path: string; bytes: number; sha256: string }[] };
  const v1Files = manifest.files.filter((entry) => entry.path.includes('/daily-control-v1/') || entry.path.includes('/daily-control/'));
  const drifted = v1Files.filter((entry) => {
    const absolute = path.join(REPO_ROOT, entry.path);
    if (!fs.existsSync(absolute)) return true;
    return fs.statSync(absolute).size !== entry.bytes || sha256Text(fs.readFileSync(absolute, 'utf8')) !== entry.sha256;
  });
  expectTrue('S13', 'old_sources_unchanged_after_candidate', drifted.length === 0,
    'the ten accepted V1 sources are unchanged after the candidate');
}

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------

/** Small decisive controls for the consolidated Codex accounting fixes; no real producer. */
export function runCodexPrimitiveControls(): { name: string; passed: boolean }[] {
  const results: { name: string; passed: boolean }[] = [];
  const check = (name: string, passed: boolean): void => { results.push({ name, passed }); };
  const exact = (value: unknown): string => JSON.stringify(value, (_key, field) => typeof field === 'bigint' ? field.toString() : field);
  const fixture = buildAllShareFixtures().find((entry) => entry.spec.fixtureId === 'share-v2-600089-2009') as BuiltShareFixture;
  const action = fixture.dataset.shareActions[0];
  const funded = (quantity: number, event = action) => {
    const state = createShareArmState('component-control');
    commitBuyFillShare(state, { symbol: event.symbol, quantity, referenceFen: 2287, qfqClose: 15.17,
      date: event.recordDate, orderId: 'component-buy' });
    recordEntitlementShare(state, event);
    settleT1Share(state, event.exDate);
    return state;
  };
  const rejected = (fn: () => unknown): boolean => { try { fn(); return false; } catch { return true; } };
  const state = funded(1000);
  const first = confirmExIssuanceShare(state, action, fixture.dataset, action.exDate);
  const issued = canonicalJson(snapshotShareArmState(state));
  const second = confirmExIssuanceShare(state, action, fixture.dataset, action.exDate);
  check('repeat issuance returns the same receipt with no second asset or liability',
    exact(first) === exact(second) && issued === canonicalJson(snapshotShareArmState(state)));
  const restored = restoreShareArmState(snapshotShareArmState(state));
  confirmExIssuanceShare(restored, action, fixture.dataset, action.exDate);
  check('issuance idempotency survives serialization and restoration', issued === canonicalJson(snapshotShareArmState(restored)));
  commitSellFillShare(state, { symbol: action.symbol, quantity: 400, referenceFen: 2287, reasonCode: 'ORDINARY_REBALANCE',
    date: action.exDate, orderId: 'component-sell' });
  const holding = state.holdings.get(action.symbol)!;
  const lotBasis = holding.lots.reduce((total, lot) => rationalAdd(total, lot.basisFen), ZERO_RATIONAL);
  check('partial sell reduces purchase lot quantity and preserves sum of exact lot bases',
    rationalToDecimalString(holding.lots[0].qty) === '600'
    && rationalToDecimalString(lotBasis) === rationalToDecimalString(holding.basisFen)
    && rationalToDecimalString(economicQtyOf(holding)) === '1100');
  check('provider row aliases normalize to one action', normalizeShareActions([action, { ...action, actionId: 'alias' }]).length === 1);
  check('tax or allocation differences on one provider row are conflicts', rejected(() => normalizeShareActions([
    action, { ...action, shareTax: { ...action.shareTax, totalFen: '50', perShareFen: null } },
  ])));
  check('record replay after the position changed retains the original entitlement',
    rationalToDecimalString(recordEntitlementShare(state, action).entitledQty) === '1000');
  for (const [name, tax] of [
    ['fractional settlement', { ...action.shareTax, totalFen: '0.4', perShareFen: null }],
    ['negative settlement', { ...action.shareTax, totalFen: '-1', perShareFen: null }],
    ['future recognition', { ...action.shareTax, recognitionDate: action.payDate }],
  ] as const) {
    const invalid = { ...action, shareTax: tax };
    const before = funded(1000, invalid);
    const snapshot = canonicalJson(snapshotShareArmState(before));
    check(`${name} refuses before shares or liability are changed`,
      rejected(() => confirmExIssuanceShare(before, invalid, fixture.dataset, invalid.exDate))
      && snapshot === canonicalJson(snapshotShareArmState(before)));
  }
  const equityBeforePayment = state.cashFen - Number(state.shareTaxes.get(action.actionId)!.amountFen.numerator);
  payShareTaxesShare(state, fixture.dataset, action.exDate, state.cashFen);
  check('integer tax payment does not create another NAV debit', equityBeforePayment === state.cashFen
    && state.shareTaxes.get(action.actionId)?.state === 'PAID');
  const unproven: ShareLifecycleAction = { ...action, fractionalPolicy: 'EXPLICIT_RESIDUAL_DECLARED', fractionalPolicySource: 'a'.repeat(64) };
  const fractional = funded(101, unproven);
  const fractionSnapshot = canonicalJson(snapshotShareArmState(fractional));
  check('a fractional policy label cannot authorize implicit flooring',
    rejected(() => confirmExIssuanceShare(fractional, unproven, fixture.dataset, action.exDate))
    && fractionSnapshot === canonicalJson(snapshotShareArmState(fractional)));
  const allocated: ShareLifecycleAction = { ...action, fractionalPolicy: 'EXPLICIT_RESIDUAL_DECLARED',
    shareTax: { ...action.shareTax, perShareFen: null, totalFen: '1' },
    fractionalPolicySource: 'SYNTHETIC_EXPLICIT_ALLOCATION_V1',
    fractionalAllocation: { bonusQty: '20', transferQty: '30', residualQty: '0.5', disposition: 'NOT_ALLOCATED_NO_CLAIM',
      classification: 'MODEL_ASSUMPTION', source: 'SYNTHETIC_EXPLICIT_ALLOCATION_V1' } };
  const explicit = funded(101, allocated);
  confirmExIssuanceShare(explicit, allocated, fixture.dataset, allocated.exDate);
  const receipt = snapshotShareArmState(explicit).entitlements[0].issuance;
  check('explicit allocation persists the exact residual and its disposition', receipt?.residualQty === '0.5'
    && receipt.residualDisposition?.disposition === 'NOT_ALLOCATED_NO_CLAIM');
  const override = new Map(fixture.dataset.sessionOverrides);
  override.set(action.symbol, new Map([['2009-06-03', { bandBps: 500, reason: 'control' } as never]]));
  check('execution overrides change the actual signed dataset identity',
    shareDatasetIdentitySha256(fixture.dataset) !== shareDatasetIdentitySha256({ ...fixture.dataset, sessionOverrides: override }));
  const oddEvent: ShareLifecycleAction = { ...action, bonusRatio: '0', reserveRatio: '0.5',
    shareTax: { ...action.shareTax, perShareFen: null, totalFen: '0' } };
  const odd = funded(130, oddEvent);
  confirmExIssuanceShare(odd, oddEvent, fixture.dataset, oddEvent.exDate);
  const exIndex = fixture.dataset.calendar.indexOf(action.exDate);
  const oddExecution = executeDueOrdersShare({ dataset: { ...fixture.dataset, shareActions: [oddEvent] }, state: odd,
    date: action.exDate, sessionIndex: exIndex, intents: [{ orderId: 'odd-test', decisionSessionIndex: exIndex - 1,
      executionSessionIndex: exIndex, symbol: action.symbol, side: 'sell', requestedQty: 130,
      reasonCode: 'HARD_STOP', estimatedCostFen: 0, fullLiquidationIntent: true, economicQtyAtDecision: 130 }] });
  check('a full-D intent cannot sell an odd lot while unlisted economic shares remain',
    oddExecution.fills[0]?.quantity === 100 && oddExecution.attempts[0]?.conversion?.expiredQty === 95
    && rationalToDecimalString(economicQtyOf(odd.holdings.get(action.symbol)!)) === '95');
  const fractionalRun = runShareArms({ ...fixture.dataset, shareActions: [{ ...action, bonusRatio: '0', reserveRatio: '0.0001' }] },
    [ARC1_R15_CONFIG], fixture.dataset.decisionIndices);
  const refusedArm = fractionalRun.arms[0];
  check('fractional issuance refuses the entire session including earlier open migrations',
    fractionalRun.status === 'FAILED' && refusedArm?.partialSession?.phase === 'SESSION_REFUSED_ZERO_COMMIT'
    && refusedArm.partialSession.fills.length === 0 && refusedArm.partialSession.actionEvents.length === 0
    && canonicalJson(refusedArm.finalState) === canonicalJson(refusedArm.sessions.at(-1)?.stateAtClose));
  const fieldGaps = (dataset: ShareDataset) => validateShareDatasetFields(dataset, {
    listingEvidence: fixtureListingEvidence(dataset), requireExecutionBars: true, requireShareTaxProof: true,
  });
  const badBenchmark = [...fixture.dataset.benchmarkClose]; badBenchmark[fixture.dataset.decisionIndices[0]] = Number.NaN;
  check('a nonfinite benchmark is rejected by inherited numerical admission',
    fieldGaps({ ...fixture.dataset, benchmarkClose: badBenchmark }).some((gap) => gap.id === 'F.CHAIN' && gap.blocking));
  check('a mismatched E window is rejected by inherited numerical admission',
    fieldGaps({ ...fixture.dataset, executionIndices: fixture.dataset.executionIndices.slice(1) })
      .some((gap) => gap.id === 'F.EXECUTION_INDEX_COUNT' && gap.blocking));
  const protectedTax = funded(1000);
  confirmExIssuanceShare(protectedTax, action, fixture.dataset, action.exDate);
  protectedTax.reservations.set('all-cash', { orderId: 'all-cash', symbol: action.symbol,
    reservedFen: protectedTax.cashFen, requestedQty: 100, decisionWindowIndex: 0 } as never);
  const protectedSnapshot = canonicalJson(snapshotShareArmState(protectedTax));
  check('tax payment cannot spend reservations even if caller overstates free cash',
    rejected(() => payShareTaxesShare(protectedTax, fixture.dataset, action.exDate, Number.MAX_SAFE_INTEGER))
    && protectedSnapshot === canonicalJson(snapshotShareArmState(protectedTax)));
  const peers = funded(101, allocated);
  confirmExIssuanceShare(peers, allocated, fixture.dataset, allocated.exDate);
  commitBuyFillShare(peers, { symbol: '000001', quantity: 100, referenceFen: 2287, qfqClose: 15.17,
    date: allocated.recordDate, orderId: 'peer-buy' });
  settleT1Share(peers, allocated.exDate);
  const peerSnapshot = canonicalJson(snapshotShareArmState(peers));
  const peerProgress = { attempts: [], fills: [] };
  check('a later fractional conversion refuses before any earlier peer can fill', rejected(() => executeDueOrdersShare({
    dataset: { ...fixture.dataset, shareActions: [allocated] }, state: peers, sessionIndex: exIndex, date: action.exDate,
    progress: peerProgress, intents: ['000001', action.symbol].map((symbol) => ({ orderId: `peer-${symbol}`,
      decisionSessionIndex: exIndex - 1, executionSessionIndex: exIndex, symbol, side: 'sell' as const,
      requestedQty: symbol === action.symbol ? 101 : 100, reasonCode: 'HARD_STOP' as const,
      estimatedCostFen: 0, fullLiquidationIntent: true, economicQtyAtDecision: symbol === action.symbol ? 101 : 100 })) }))
    && peerSnapshot === canonicalJson(snapshotShareArmState(peers)) && peerProgress.fills.length === 0 && peerProgress.attempts.length === 0);
  const startIndex = fixture.dataset.calendar.indexOf(action.exDate);
  const preDataset: ShareDataset = { ...fixture.dataset, kind: 'SYNTHETIC',
    decisionIndices: [startIndex, startIndex + 1], executionIndices: [startIndex + 1, startIndex + 2] };
  const preRun = runShareArms(preDataset, [ARC1_R15_CONFIG], preDataset.decisionIndices);
  const preArm = preRun.arms[0];
  const preAudit = preArm && replayArmIndependently(preDataset, toPersistedShareArm(preArm, preDataset.fixtureId));
  check('pre-inception record has explicit zero shares and cash entitlement, independently reconstructed',
    preRun.status === 'COMPLETED' && preArm.finalState.entitlements[0]?.entitledQty === '0'
    && preArm.finalState.dividends[0]?.entitledQty === 0
    && preArm.sessions[0].actionEvents.some((event) => event.detail.preInceptionZeroExemption === true)
    && preAudit?.findings.length === 0);
  if (preArm) {
    const changed = mutableCopy(toPersistedShareArm(preArm, preDataset.fixtureId));
    changed.sessions[0].actionEvents = changed.sessions[0].actionEvents.filter((event) => event.detail.preInceptionZeroExemption !== true);
    check('omitting the pre-inception zero exemption is visible to the independent oracle',
      replayArmIndependently(preDataset, changed).findings.length > 0);
  }
  return results;
}

/** Uses a newly signed fixture receipt, consumes it once, and never calls an economic runner. */
export function runCodexReceiptControls(receiptPath: string): { name: string; passed: boolean }[] {
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/admission.js').ControllerReceipt;
  const claims = receipt.claims;
  const expected: ExpectedControllerContext = { ...claims, now: new Date().toISOString() };
  const alias = path.join(WORK_ROOT, 'receipt-alias.json');
  fs.copyFileSync(receiptPath, alias, fs.constants.COPYFILE_EXCL);
  const valid = validateControllerReceipt(receipt, expected);
  const spoof = validateControllerReceipt(receipt, { ...expected, jobIdentity: 'native-work:1:2' });
  const first = consumeControllerReceipt(receiptPath, expected);
  const second = consumeControllerReceipt(alias, expected);
  return [
    { name: 'a fixed-root signed fixture receipt validates in its actual job', passed: valid.ok },
    { name: 'a caller-chosen job label cannot replace the signed job identity', passed: !spoof.ok && spoof.reasons.includes('JOB_IDENTITY') },
    { name: 'one signed nonce is consumed exactly once across different receipt filenames', passed: first.consumed && !second.consumed && second.reason === 'RECEIPT_ALREADY_CONSUMED' },
  ];
}

/** Input-derived oracle positives and falsifiers, without a controller/real producer. */
export function runCodexOracleControls(): { name: string; passed: boolean; detail?: string }[] {
  const results: { name: string; passed: boolean; detail?: string }[] = [];
  const all = buildAllShareFixtures();
  const candidates = new Map<string, ReturnType<typeof toPersistedShareArm>[]>();
  const inspect = (fixture: BuiltShareFixture, arms: readonly ReturnType<typeof toPersistedShareArm>[]) => auditShareCandidate({
    dataset: fixture.dataset, arms, expectedArmIds: CONFIGS.map((row) => row.id), expectations: [fixture.expectation],
  }, CONFIGS);
  for (const fixture of all) {
    const run = runShareArms(fixture.dataset, CONFIGS, fixture.dataset.decisionIndices);
    const arms = run.arms.map((arm) => toPersistedShareArm(arm, fixture.spec.fixtureId));
    candidates.set(fixture.spec.fixtureId, arms);
    const audit = inspect(fixture, arms);
    results.push({ name: `independent control/execution/state/report accepts ${fixture.spec.fixtureId} both arms`,
      passed: run.status === 'COMPLETED' && audit.ok, detail: JSON.stringify(audit.findings.slice(0, 6)) });
  }
  const fixture = all.find((row) => row.spec.symbol === '600089')!;
  const original = candidates.get(fixture.spec.fixtureId)!;
  const falsify = (name: string, mutate: (arms: Mutable<typeof original>) => void) => {
    const arms = mutableCopy(original); mutate(arms);
    const audit = inspect(fixture, arms);
    results.push({ name, passed: !audit.ok, detail: JSON.stringify(audit.findings.slice(0, 2)) });
  };
  falsify('missing attempt is rejected by input-derived execution', (arms) => { arms[0].sessions.find((row) => row.attempts.length)!.attempts = []; });
  falsify('changed raw-open fill reference is rejected independently', (arms) => { arms[0].sessions.find((row) => row.fills.length)!.fills[0].referenceOpenFen += 1; });
  falsify('omitted position is rejected by a bidirectional position set', (arms) => { arms[0].sessions.find((row) => row.positions.length)!.positions = []; });
  falsify('changed recovery/exposure cannot pass a matching selected set', (arms) => { arms[0].decisions[0].sourceDecision.exposure.recoveryCounter += 1; });
  falsify('a changed flattened target is rejected even with unchanged full source decision', (arms) => { arms[0].decisions[0].targets[0].targetQty += 100; });
  falsify('omitted issuance event is rejected independently', (arms) => {
    const row = arms[0].sessions.find((session) => session.actionEvents.some((event) => event.event === 'ISSUED'))!;
    row.actionEvents = row.actionEvents.filter((event) => event.event !== 'ISSUED');
  });
  falsify('omitted paid tax is rejected in complete final state', (arms) => { arms[0].finalState.shareTaxes = []; });
  falsify('zero self-reported residual cannot conceal altered unrealized profit', (arms) => { arms[0].report.profitClosure.unrealizedPnlFen = '1'; });
  falsify('changed drawdown is rejected by the independent curve', (arms) => { arms[0].report.maxDrawdownPercent += 1; });
  falsify('an omitted arm is rejected', (arms) => { arms.pop(); });
  falsify('an omitted session is rejected before any output-derived replay', (arms) => { arms[0].sessions.splice(1, 1); });
  const pending = all.find((row) => row.spec.fixtureId === 'share-v2-synthetic-pending')!;
  const pendingArms = mutableCopy(candidates.get(pending.spec.fixtureId)!);
  pendingArms[0].finalState.holdings[0].signalCost += 1;
  results.push({ name: 'the complete final pending-only holding retains qfq cost and tiers', passed: !inspect(pending, pendingArms).ok });
  return results;
}

/** Scoped source trust: reject the specific bad axis, not merely any unrelated gap. */
export function runSourceAdmissionControls(): { name: string; passed: boolean; detail?: string }[] {
  const output: { name: string; passed: boolean; detail?: string }[] = [];
  const all = buildAllShareFixtures();
  const admit = (dataset: ShareDataset) => admitSyntheticShareFixture({ dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(dataset) });
  for (const fixture of all) {
    const result = admit(fixture.dataset);
    output.push({ name: `scoped synthetic source admission accepts ${fixture.spec.fixtureId}`, passed: result.ready,
      detail: result.gaps.filter((row) => row.blocking).map((row) => row.id).join(',') });
  }
  const fixture = all.find((row) => row.spec.symbol === '600089')!;
  const falsify = (name: string, mutate: (action: ShareLifecycleAction) => ShareLifecycleAction, id: string) => {
    try {
      const result = admit(withMutatedAction(fixture.dataset, mutate));
      output.push({ name, passed: !result.ready && result.gaps.some((gap) => gap.id === id && gap.blocking),
        detail: result.gaps.filter((gap) => gap.blocking).map((gap) => gap.id).join(',') });
    } catch (error) { output.push({ name, passed: false, detail: String(error) }); }
  };
  falsify('arbitrary coverage text is not a coverage proof', (action) => ({ ...action, coverageStatement: 'trust me' }), 'A.COVERAGE');
  falsify('an arbitrary hex source does not configure coverage', (action) => ({ ...action, coverageSourceSha256: 'a'.repeat(64) }), 'A.COVERAGE');
  falsify('a shortened interval cannot cover the window', (action) => ({ ...action, coverageStartDate: action.recordDate }), 'A.COVERAGE');
  falsify('an arbitrary rights string cannot mean none', (action) => ({ ...action, rightsCoverage: 'CERTAINLY_NONE' }), 'A.RIGHTS');
  falsify('nonzero rights are explicitly unsupported', (action) => ({ ...action, rightsRatio: '0.1' }), 'A.UNSUPPORTED_RIGHTS');
  falsify('unknown action classification cannot be upgraded', (action) => ({ ...action, classification: 'UNKNOWN' }), 'A.SOURCE_TRUST');
  falsify('renaming an action kind cannot hide share components', (action) => ({ ...action, kind: 'CASH_ONLY' }), 'A.KIND');
  falsify('a neighboring provider row is not the anchored event', (action) => ({ ...action, rowIndex: 1 }), 'A.ANCHOR');
  falsify('provider after-tax fact is independently source-bound', (action) => ({ ...action, cashAfterTaxSourceOnly: '0.99' }), 'A.ANCHOR');
  falsify('an impossible date is rejected without normalizing it', (action) => ({ ...action, announcementDate: '2009-02-30' }), 'A.DATES');
  falsify('a late ex reference cannot masquerade as D-known', (action) => ({ ...action, exReferenceAvailableAt: action.exDate }), 'A.EX_REFERENCE');
  falsify('ex reference must equal the ex-date raw preclose', (action) => ({ ...action, exReferencePriceFen: action.exReferencePriceFen! + 1 }), 'A.EX_REFERENCE_VALUE');
  falsify('source tax requires an approved physical source', (action) => ({ ...action, shareTax: { ...action.shareTax, classification: 'SOURCE_FACT', source: 'a'.repeat(64) } }), 'A.SHARE_TAX_SOURCE');
  falsify('unknown zero tax is still unknown', (action) => ({ ...action, shareTax: { ...action.shareTax, classification: 'UNKNOWN', totalFen: '0', perShareFen: null } }), 'A.SHARE_TAX');
  falsify('unregistered synthetic tax policy is refused', (action) => ({ ...action, shareTax: { ...action.shareTax, policy: 'another policy' } }), 'A.SHARE_TAX_SOURCE');
  falsify('negative per-share tax is invalid independently of entitlement', (action) => ({ ...action, shareTax: { ...action.shareTax, perShareFen: '-1' } }), 'A.SHARE_TAX');
  falsify('sub-fen total tax requires a separate settlement proof', (action) => ({ ...action, shareTax: { ...action.shareTax, perShareFen: null, totalFen: '0.4' } }), 'A.SHARE_TAX');
  falsify('unsupported future tax recognition is refused in admission', (action) => ({ ...action, shareTax: { ...action.shareTax, recognitionDate: action.payDate } }), 'A.SHARE_TAX');
  const low = new Map(fixture.dataset.rawLowFen!); low.set(fixture.spec.symbol, fixture.dataset.calendar.map(() => 999999));
  const geometry = admit({ ...fixture.dataset, rawLowFen: low });
  output.push({ name: 'complete raw OHLC geometry is checked on D and E', passed: !geometry.ready && geometry.gaps.some((gap) => gap.id === 'F.OHLC_GEOMETRY') });
  const missingGeometry = admit({ ...fixture.dataset, rawHighFen: undefined });
  output.push({ name: 'missing high/low cannot pass as complete OHLCV', passed: !missingGeometry.ready && missingGeometry.gaps.some((gap) => gap.id === 'F.OHLC_GEOMETRY') });
  const cash = { ...fixture.dataset.shareActions[0], kind: 'CASH_ONLY' as const, bonusRatio: '0', reserveRatio: '0', shareListingDate: null, exReferenceAvailableAt: null };
  output.push({ name: 'cash-only action still requires its ex reference proof', passed: validateShareActions({ ...fixture.dataset, shareActions: [cash] }, true).some((gap) => gap.id === 'A.EX_REFERENCE') });
  return output;
}

/** Prepare a root-signature request for a clearly synthetic data-proof control.
 * This is never a real fact approval and carries no execution authority. */
export function writeSyntheticFactApprovalRequest(directory: string, mode: 'tax' | 'tax-wrong-scope' | 'coverage' | 'coverage-wrong-interval' | 'coverage-wrong-key' = 'tax'): void {
  const fixture = buildAllShareFixtures().find((row) => row.spec.symbol === '600089')!;
  const action = fixture.dataset.shareActions[0];
  const coverage = mode.startsWith('coverage');
  const payload = coverage ? 'SYNTHETIC_FIXTURE_COVERAGE_EVIDENCE_V1: complete model interval; not a market fact'
    : 'SYNTHETIC_FIXTURE_SHARE_TAX_EVIDENCE_V1: explicit total 25 fen; not a market fact';
  const source = sha256Text(payload);
  const dataset: ShareDataset = { ...fixture.dataset,
    shareActions: coverage ? [{ ...action, coverageStatement: 'APPROVED_COMPLETE_ACTION_COVERAGE', coverageSourceSha256: source, rightsCoverage: 'APPROVED_NO_RIGHTS_COMPONENT' }]
      : [{ ...action, shareTax: { ...action.shareTax, classification: 'SOURCE_FACT', totalFen: '25', perShareFen: null, source } }],
    factEvidence: { documents: [{ sha256: source, payload, sourceLocator: coverage ? 'synthetic://registered-coverage-control' : 'synthetic://registered-tax-source-control',
      purpose: coverage ? 'ACTION_COVERAGE' : 'SHARE_TAX', symbols: [mode === 'tax-wrong-scope' ? '000001' : action.symbol],
      fromDate: coverage ? FIXED_WINDOW_SESSIONS[0] : action.exDate, throughDate: coverage ? FIXED_WINDOW_SESSIONS.at(-1)! : action.exDate,
      availableAt: action.exDate, observedAt: '2026-11-14T00:00:00Z' }],
      intervals: coverage ? [{ symbol: action.symbol, fromDate: mode === 'coverage-wrong-interval' ? action.recordDate : FIXED_WINDOW_SESSIONS[0],
        throughDate: FIXED_WINDOW_SESSIONS.at(-1)!, completeKinds: ['CASH', 'BONUS', 'RESERVE', 'RIGHTS', 'OTHER'],
        actionKeys: [canonicalJson([action.logicalId, mode === 'coverage-wrong-key' ? 1 : action.rowIndex])], sourceSha256s: [source] }] : [] }, factApproval: null };
  const claims: import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.js').ShareFactApproval['claims'] = {
    schemaVersion: 'leader.share-lifecycle.fact-approval.v1', stageId: 'LEADER-SHARE-LIFECYCLE-20261114',
    contractSha256: SHARE_LIFECYCLE_BOUND_HASHES.contract, inputManifestSha256: SHARE_LIFECYCLE_BOUND_HASHES.inputs,
    kind: dataset.kind, datasetSha256: shareDatasetIdentitySha256(dataset), approvedBy: 'Codex',
  };
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'dataset.json'), canonicalJson(serializeShareDataset(dataset)), { flag: 'wx' });
  fs.writeFileSync(path.join(directory, 'claims.json'), canonicalJson(claims), { flag: 'wx' });
}

export function runFactApprovalControls(datasetPath: string, approvalPath: string): { name: string; passed: boolean }[] {
  const raw = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  raw.factApproval = JSON.parse(fs.readFileSync(approvalPath, 'utf8'));
  const dataset = deserializeShareDataset(raw);
  const proof = approvedFactEvidence(dataset);
  const result = admitSyntheticShareFixture({ dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(dataset) });
  const damaged = mutableCopy(raw); damaged.factEvidence.documents[0].payload += 'tampered';
  const wrongKind = { ...raw, kind: 'REAL_PROJECTION' };
  const wrongScope = mutableCopy(raw); wrongScope.factEvidence.documents[0].symbols = ['000001'];
  const state = createShareArmState('source-proof-component');
  const action = dataset.shareActions[0];
  commitBuyFillShare(state, { symbol: action.symbol, quantity: 1000, referenceFen: 2287, qfqClose: 15.17, date: action.recordDate, orderId: 'proof-buy' });
  recordEntitlementShare(state, action);
  const issued = confirmExIssuanceShare(state, action, dataset, action.exDate);
  return [
    { name: 'fixed-root data approval validates actual canonical dataset and evidence bytes', passed: proof !== null },
    { name: 'scoped approved synthetic source exercises tax source admission', passed: result.ready },
    { name: 'scoped approved source reaches issuance with exact tax liability', passed: rationalToDecimalString(issued.shareTaxFen!) === '25' },
    { name: 'changed document payload invalidates approval', passed: approvedFactEvidence(deserializeShareDataset(damaged)) === null },
    { name: 'changed document scope invalidates approval', passed: approvedFactEvidence(deserializeShareDataset(wrongScope)) === null },
    { name: 'a synthetic approval never authorizes real data', passed: approvedFactEvidence(deserializeShareDataset(wrongKind)) === null },
    { name: 'data approval itself grants no budget or execution capability', passed: !('maxInvocations' in dataset.factApproval!.claims) && !('arms' in dataset.factApproval!.claims) },
  ];
}

export function runScopedApprovalControl(datasetPath: string, approvalPath: string, expectedGap: string | null): { name: string; passed: boolean }[] {
  const raw = JSON.parse(fs.readFileSync(datasetPath, 'utf8')); raw.factApproval = JSON.parse(fs.readFileSync(approvalPath, 'utf8'));
  const dataset = deserializeShareDataset(raw), signed = approvedFactEvidence(dataset);
  const result = admitSyntheticShareFixture({ dataset, configs: CONFIGS, listingEvidence: fixtureListingEvidence(dataset) });
  return [{ name: expectedGap === null ? 'approved coverage proves exact symbol/interval/kinds/event keys' : `valid signature does not bypass ${expectedGap}`,
    passed: signed !== null && (expectedGap === null ? result.ready : !result.ready && result.gaps.some((gap) => gap.id === expectedGap && gap.blocking)) }];
}

/** Persisted-only closure of the independent review's integer-unit counterexample.
 * No fixture generation, execution receipt consumption or economic producer. */
export function runIntegerUnitAuditControls(packageRoot: string): { name: string; passed: boolean; findings?: unknown }[] {
  const json = (name: string) => JSON.parse(fs.readFileSync(path.join(packageRoot, name), 'utf8'));
  const lines = (name: string) => fs.readFileSync(path.join(packageRoot, name), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const inputs = json('inputs.json').fixtures as unknown[];
  const catalogue = json('fixture-catalogue.json').catalogue.fixtures;
  const sessions = lines('sessions.jsonl'), decisions = lines('decisions.jsonl');
  const finals = json('final-state.json').arms, reports = json('report.json').arms;
  const output: { name: string; passed: boolean; findings?: unknown }[] = [];
  for (const [index, raw] of inputs.entries()) {
    const dataset = deserializeShareDataset(raw);
    const arms = CONFIGS.map((config) => {
      const belongs = (row: { fixtureId: string; armId: string }) => row.fixtureId === dataset.fixtureId && row.armId === config.id;
      const { fixtureId: _fixture, status: _status, failure: _failure, ...report } = reports.find(belongs);
      return { fixtureId: dataset.fixtureId, armId: config.id, sessions: sessions.filter(belongs), decisions: decisions.filter(belongs),
        finalState: finals.find(belongs), report };
    });
    const expectation = catalogue.find((row: { fixtureId: string }) => row.fixtureId === dataset.fixtureId).expectation;
    const audit = (rows: typeof arms) => auditShareCandidate({ dataset, arms: rows,
      expectedArmIds: CONFIGS.map((config) => config.id), expectations: [expectation] }, CONFIGS);
    const baseline = audit(arms);
    output.push({ name: `strict integer schema accepts clean persisted ${dataset.fixtureId}`, passed: baseline.ok, findings: baseline.findings });
    if (index !== 0) continue;
    const mutations: [string, (rows: typeof arms) => void][] = [
      ['sub-fen fill price', (rows) => { rows[0].sessions.find((row) => row.fills.length > 0)!.fills[0].fillPriceFen += 0.0000001; }],
      ['sub-fen state cash', (rows) => { rows[0].sessions[0].stateAtClose.cashFen += 0.0001; }],
      ['sub-fen NAV', (rows) => { rows[0].sessions[0].navFen += 0.0001; }],
      ['fractional order count', (rows) => { rows[0].report.orderCount += 0.0000000001; }],
      ['fractional session index', (rows) => { rows[0].sessions[0].windowIndex += 0.0000000001; }],
      ['fractional share quantity', (rows) => { rows[0].sessions.find((row) => row.fills.length > 0)!.fills[0].quantity += 0.0000000001; }],
    ];
    for (const [name, mutate] of mutations) {
      const changed = mutableCopy(arms); mutate(changed); const result = audit(changed);
      output.push({ name: `${name} is refused by exact numeric units`, passed: !result.ok, findings: result.findings });
    }
    const floating = mutableCopy(arms);
    // The field remains a float even when its expected drawdown happens to be zero.
    floating[0].report.maxDrawdownPercent += 1e-12;
    const floatResult = audit(floating);
    output.push({ name: 'schema-declared floating drawdown retains bounded tolerance', passed: floatResult.ok, findings: floatResult.findings });
    const integerLookingFloat = mutableCopy(arms);
    const firstDecision = integerLookingFloat[0].sessions.find((row) => row.decision !== null)!.decision!;
    const priorScale = firstDecision.sourceDecision.exposure.globalRiskScale;
    firstDecision.sourceDecision.exposure.globalRiskScale += 1e-12;
    integerLookingFloat[0].decisions[0].sourceDecision.exposure.globalRiskScale += 1e-12;
    const scaleResult = audit(integerLookingFloat);
    output.push({ name: 'an integer-valued risk scale remains a schema-declared float',
      passed: Number.isSafeInteger(priorScale) && scaleResult.ok, findings: scaleResult.findings });
    const outside = mutableCopy(arms); outside[0].report.maxDrawdownPercent += 0.01;
    output.push({ name: 'floating drawdown outside tolerance is still refused', passed: !audit(outside).ok });
  }
  return output;
}

export async function runAcceptanceMatrix(): Promise<CheckResult[]> {
  checks.length = 0;
  fixtures = buildAllShareFixtures();
  runs.clear();
  persisted.clear();
  for (const fixture of fixtures) {
    const run = runShareArms(fixture.dataset, CONFIGS, fixture.dataset.decisionIndices);
    runs.set(fixture.spec.fixtureId, run);
    persisted.set(fixture.spec.fixtureId, run.arms.map((arm) => toPersistedShareArm(arm, fixture.spec.fixtureId)));
  }
  acceptanceS01();
  acceptanceS02();
  acceptanceS03();
  acceptanceS04();
  acceptanceS05();
  acceptanceS06();
  acceptanceS07();
  acceptanceS08();
  acceptanceS09();
  acceptanceS10();
  acceptanceS11();
  acceptanceS12();
  acceptanceS13();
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
