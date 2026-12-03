/**
 * ELG-ER0 — the four frozen research arms.
 *
 * The arms are DEFINITIONS, not results. ER0 freezes them so that E1 and RF1 replay exactly
 * these four and no fifth economic arm appears in this campaign.
 *
 *   1. `ELG-R15-CONTROL`     the accepted `r15-band6`, no grid overlay;
 *   2. `ELG-C4-CONTROL`      the accepted `c4-overheat-only-stock-ablation`, no grid overlay;
 *   3. `ELG-C4-D3-ATR15`     the C4 signal and selection plus the preregistered D3 grid;
 *   4. `ELG-C4-D4-ATR20`     the C4 signal and selection plus the preregistered D4 spacing.
 *
 * The inherited configuration of a control arm is FROZEN: it carries the accepted
 * configuration digest. The grid overlay lives in its own object, so a D3 or D4 mutation
 * can only ever change the grid fields of that arm and never the inherited configuration.
 */

import { canonicalDigest } from './canonical.js';

/** The accepted candidate ids of the two controls. */
export const ELG_ER0_CONTROL_CANDIDATE_IDS = Object.freeze({
  r15: 'r15-band6',
  c4: 'c4-overheat-only-stock-ablation',
} as const);

/** The accepted configuration digests of the two controls, from the accepted replay lock. */
export const ELG_ER0_CONTROL_CONFIG_SHA256 = Object.freeze({
  r15: 'b7f65844fdbeb586cdeb6a423fe6db86efa800da1de01590ddec68b9bcec7c89',
  c4: '2afdb715d90620ff9a1e66fdc9b21c3d0776114d279956b8652dfa88b2af50eb',
} as const);

/** The four frozen arms, in their canonical order. */
export const ELG_ER0_ARM_IDS = Object.freeze([
  'ELG-R15-CONTROL',
  'ELG-C4-CONTROL',
  'ELG-C4-D3-ATR15',
  'ELG-C4-D4-ATR20',
] as const);

/** The two CONTROL arms. A control arm never carries a grid overlay. */
export const ELG_ER0_CONTROL_ARM_IDS = Object.freeze(['ELG-R15-CONTROL', 'ELG-C4-CONTROL'] as const);

/** The two GRID arms. */
export const ELG_ER0_GRID_ARM_IDS = Object.freeze(['ELG-C4-D3-ATR15', 'ELG-C4-D4-ATR20'] as const);

/** The initial capital of every cohort. */
export const ELG_ER0_INITIAL_CAPITAL_CNY = 100000 as const;

/** The frozen grid fields. They are the ONLY fields a grid mutation may touch. */
export interface ElgEr0GridOverlay {
  readonly overlayId: 'D3' | 'D4';
  readonly atrPeriod: 20;
  /** the ATR multiple of the grid spacing */
  readonly atrMultiplier: number;
  /** the ATR of the PREVIOUS session is used: the signal never reads its own session */
  readonly atrSource: 'previous_session_close';
  /** at most three occupied levels */
  readonly maxOccupiedLevels: 3;
  /** each level targets one third of the tactical quantity */
  readonly levelTargetFraction: number;
  /** the core/tactical split of the symbol target */
  readonly coreWeight: number;
  readonly tacticalWeight: number;
  /** the anchor moves only after a REAL fill */
  readonly anchorUpdateRule: 'only_after_a_real_fill';
  /** the spacing is measured from the last filled anchor */
  readonly spacingRule: 'previous_session_atr_times_multiplier';
  /** the signal uses the facts available by t-1 and the attempt is at the next eligible open */
  readonly signalRule: 'facts_available_by_t_minus_1';
  readonly executionRule: 'next_eligible_raw_open';
  /** the next order is submitted only when the expected round-trip space pays the round trip */
  readonly budgetGate: 'expected_round_trip_space_exceeds_round_trip_fees_and_slippage';
  /** the portfolio risk exit, the hard stop and the invalidation come first */
  readonly riskPriority: 'portfolio_risk_exit_hard_stop_invalidation_before_grid_buys';
  /** no unlimited averaging down: a falling or invalid trend pauses the tactical rebuy */
  readonly averagingDownRule: 'falling_or_invalid_trend_pauses_tactical_rebuy';
  /** the same K line may not buy and sell */
  readonly sameBarRule: 'no_same_bar_fiction';
  /** the whole lot, the T+1 sellability and the cash availability are hard constraints */
  readonly hardConstraints: readonly string[];
}

/** The hard constraints every grid arm inherits from the frozen contract. */
export const ELG_ER0_GRID_HARD_CONSTRAINTS = Object.freeze([
  'whole_lot',
  't_plus_1_sellability',
  'raw_execution_price_and_qfq_signal_price_never_mixed',
  'cash_availability',
  'signed_arc_1_execution_policy',
  'unknown_suspension_price_limit_or_execution_facts_fail_closed',
]);

/** The D3 grid: the preregistered ATR20 x 1.5 spacing. */
export const ELG_ER0_D3_GRID: ElgEr0GridOverlay = Object.freeze({
  overlayId: 'D3',
  atrPeriod: 20,
  atrMultiplier: 1.5,
  atrSource: 'previous_session_close',
  maxOccupiedLevels: 3,
  levelTargetFraction: 1 / 3,
  coreWeight: 0.7,
  tacticalWeight: 0.3,
  anchorUpdateRule: 'only_after_a_real_fill',
  spacingRule: 'previous_session_atr_times_multiplier',
  signalRule: 'facts_available_by_t_minus_1',
  executionRule: 'next_eligible_raw_open',
  budgetGate: 'expected_round_trip_space_exceeds_round_trip_fees_and_slippage',
  riskPriority: 'portfolio_risk_exit_hard_stop_invalidation_before_grid_buys',
  averagingDownRule: 'falling_or_invalid_trend_pauses_tactical_rebuy',
  sameBarRule: 'no_same_bar_fiction',
  hardConstraints: ELG_ER0_GRID_HARD_CONSTRAINTS,
});

/** The D4 grid: the same mechanism with the ATR20 x 2.0 spacing. */
export const ELG_ER0_D4_GRID: ElgEr0GridOverlay = Object.freeze({
  ...ELG_ER0_D3_GRID,
  overlayId: 'D4',
  atrMultiplier: 2,
});

/** One frozen arm. */
export interface ElgEr0ArmDefinition {
  readonly armId: string;
  /** the accepted candidate the arm inherits: the signal, the selection and the config */
  readonly inheritedCandidateId: string;
  /** the digest of the INHERITED configuration; a grid mutation never changes it */
  readonly inheritedConfigSha256: string;
  /** the grid overlay, or null for a control */
  readonly gridOverlay: ElgEr0GridOverlay | null;
  /** the account the arm starts from */
  readonly initialCapitalCny: number;
  /** the arm produces no economic result in ER0 */
  readonly producesEconomicResultInEr0: false;
  /** the accepted configuration values the risk state machine inherits */
  readonly inheritedRiskParameters: ElgEr0InheritedRiskParameters;
}

/**
 * The accepted risk parameters of a control arm.
 *
 * Every value below is read from the ACCEPTED ARC-1 materialized configuration and the
 * ACCEPTED C4 research binding. Nothing here is a new parameter choice.
 */
export interface ElgEr0InheritedRiskParameters {
  readonly exposureStrong: number;
  readonly exposureRiskOn: number;
  readonly exposureRecovery: number;
  readonly exposureRiskOff: number;
  /** the accepted 9% hard stop */
  readonly hardStopLoss: number;
  /** the accepted 18% trailing activation */
  readonly trailingActivation: number;
  /** the accepted 12% trailing stop */
  readonly trailingDrawdown: number;
  /** the accepted BASE depth profile of the inherited configuration */
  readonly inheritedPortfolioBrake: number;
  readonly inheritedPortfolioExit: number;
  readonly defensiveRecovery: true;
  readonly confirmedRecovery: true;
}

/** The accepted risk parameters of the two controls. */
export const ELG_ER0_ACCEPTED_RISK_PARAMETERS: ElgEr0InheritedRiskParameters = Object.freeze({
  exposureStrong: 0.9,
  exposureRiskOn: 0.85,
  exposureRecovery: 0,
  exposureRiskOff: 0,
  hardStopLoss: 0.09,
  trailingActivation: 0.18,
  trailingDrawdown: 0.12,
  inheritedPortfolioBrake: 0.1,
  inheritedPortfolioExit: 0.16,
  defensiveRecovery: true,
  confirmedRecovery: true,
});

/** Build the four arms from the ACCEPTED candidate configurations. */
export function buildArmDefinitions(): ElgEr0ArmDefinition[] {
  return [
    {
      armId: 'ELG-R15-CONTROL',
      inheritedCandidateId: ELG_ER0_CONTROL_CANDIDATE_IDS.r15,
      inheritedConfigSha256: ELG_ER0_CONTROL_CONFIG_SHA256.r15,
      gridOverlay: null,
      initialCapitalCny: ELG_ER0_INITIAL_CAPITAL_CNY,
      producesEconomicResultInEr0: false,
      inheritedRiskParameters: ELG_ER0_ACCEPTED_RISK_PARAMETERS,
    },
    {
      armId: 'ELG-C4-CONTROL',
      inheritedCandidateId: ELG_ER0_CONTROL_CANDIDATE_IDS.c4,
      inheritedConfigSha256: ELG_ER0_CONTROL_CONFIG_SHA256.c4,
      gridOverlay: null,
      initialCapitalCny: ELG_ER0_INITIAL_CAPITAL_CNY,
      producesEconomicResultInEr0: false,
      inheritedRiskParameters: ELG_ER0_ACCEPTED_RISK_PARAMETERS,
    },
    {
      armId: 'ELG-C4-D3-ATR15',
      inheritedCandidateId: ELG_ER0_CONTROL_CANDIDATE_IDS.c4,
      inheritedConfigSha256: ELG_ER0_CONTROL_CONFIG_SHA256.c4,
      gridOverlay: ELG_ER0_D3_GRID,
      initialCapitalCny: ELG_ER0_INITIAL_CAPITAL_CNY,
      producesEconomicResultInEr0: false,
      inheritedRiskParameters: ELG_ER0_ACCEPTED_RISK_PARAMETERS,
    },
    {
      armId: 'ELG-C4-D4-ATR20',
      inheritedCandidateId: ELG_ER0_CONTROL_CANDIDATE_IDS.c4,
      inheritedConfigSha256: ELG_ER0_CONTROL_CONFIG_SHA256.c4,
      gridOverlay: ELG_ER0_D4_GRID,
      initialCapitalCny: ELG_ER0_INITIAL_CAPITAL_CNY,
      producesEconomicResultInEr0: false,
      inheritedRiskParameters: ELG_ER0_ACCEPTED_RISK_PARAMETERS,
    },
  ];
}

/** The canonical arm manifest. */
export interface ElgEr0ArmManifest {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly arms: readonly ElgEr0ArmDefinition[];
  readonly armCount: number;
  readonly gridOverlayIds: readonly string[];
  readonly inheritedCandidateIds: readonly string[];
  readonly initialCapitalCny: number;
  readonly accountRules: {
    readonly startingCashCny: number;
    readonly startingPositions: readonly string[];
    readonly depositsAllowed: false;
    readonly withdrawalsAllowed: false;
    readonly leverageAllowed: false;
    readonly navScalingAllowed: false;
    readonly sleeveModel: 'core_and_tactical_share_one_cash_account_and_one_symbol_position';
  };
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** Build the canonical arm manifest. */
export function buildArmManifest(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgEr0ArmManifest {
  const arms = buildArmDefinitions();
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    stageId: input.stageId,
    attempt: input.attempt,
    arms,
    armCount: arms.length,
    gridOverlayIds: arms
      .filter((arm) => arm.gridOverlay !== null)
      .map((arm) => arm.gridOverlay!.overlayId),
    inheritedCandidateIds: [...new Set(arms.map((arm) => arm.inheritedCandidateId))].sort(),
    initialCapitalCny: ELG_ER0_INITIAL_CAPITAL_CNY,
    accountRules: {
      startingCashCny: ELG_ER0_INITIAL_CAPITAL_CNY,
      startingPositions: [],
      depositsAllowed: false,
      withdrawalsAllowed: false,
      leverageAllowed: false,
      navScalingAllowed: false,
      sleeveModel: 'core_and_tactical_share_one_cash_account_and_one_symbol_position',
    },
    permissions: input.permissions,
    declaration:
      'ER0 freezes the arm definitions only. No arm produces an economic result in this Stage.',
  };
}

/** The digest of the arm manifest. */
export function armManifestDigest(manifest: ElgEr0ArmManifest): string {
  return canonicalDigest(manifest);
}

/**
 * Does a mutation touch ONLY the grid fields?
 *
 * The inherited configuration digest of every arm must be unchanged by a grid mutation, the
 * arm set and its order must be unchanged, and a CONTROL arm must never carry a grid
 * overlay. The grid arms may carry the frozen overlay.
 */
export function gridMutationIsIsolated(
  before: readonly ElgEr0ArmDefinition[],
  after: readonly ElgEr0ArmDefinition[],
): { isolated: boolean; reason: string | null } {
  if (before.length !== after.length) {
    return { isolated: false, reason: 'the arm count changed' };
  }
  for (let index = 0; index < before.length; index += 1) {
    const left = before[index]!;
    const right = after[index]!;
    if (left.armId !== right.armId) return { isolated: false, reason: 'the arm order changed' };
    if (left.inheritedCandidateId !== right.inheritedCandidateId) {
      return { isolated: false, reason: `the inherited candidate of ${left.armId} changed` };
    }
    if (left.inheritedConfigSha256 !== right.inheritedConfigSha256) {
      return { isolated: false, reason: `the inherited configuration of ${left.armId} changed` };
    }
    if (left.initialCapitalCny !== right.initialCapitalCny) {
      return { isolated: false, reason: `the initial capital of ${left.armId} changed` };
    }
    const isControl = (ELG_ER0_CONTROL_ARM_IDS as readonly string[]).includes(left.armId);
    if (isControl && (left.gridOverlay !== null || right.gridOverlay !== null)) {
      return { isolated: false, reason: `a control arm ${left.armId} carries a grid overlay` };
    }
  }
  return { isolated: true, reason: null };
}
