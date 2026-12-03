/**
 * ELG-ER0 — the active risk state machine.
 *
 * This module is the COMPLETE, FROZEN specification of the active risk frontier of the
 * campaign. It encodes the local brake scale, the depth and duration exits, the cooldown,
 * the recovery hold, the preserved global defensive and rebuild scale, the hard and
 * trailing stops, the tactical 20%/35% profit tiers and the grid-order precedence.
 *
 * Every value below comes from the frozen contract §8.3 or from the ACCEPTED ARC-1
 * research specification. Nothing is invented here: where the contract does not name a
 * value, the entry says so explicitly instead of guessing.
 *
 * The state machine is a DECLARATION. ER0 does not run it, does not evaluate a decision
 * and does not produce an economic result.
 */

import { canonicalDigest } from './canonical.js';

/** The global risk states of the accepted ARC-1 transition table. */
export const ELG_ER0_GLOBAL_STATES = Object.freeze(['NORMAL', 'DEFENSIVE', 'REBUILD'] as const);

/** The local policy states of the campaign. */
export const ELG_ER0_LOCAL_STATES = Object.freeze([
  'LOCAL_NORMAL',
  'LOCAL_BRAKE_SCALED',
  'EXIT_PENDING',
  'DURATION_RECOVERY_HOLD',
] as const);

/** The trigger kinds of the risk state machine. */
export const ELG_ER0_TRIGGER_KINDS = Object.freeze([
  'PORTFOLIO_DEPTH_EXIT',
  'PORTFOLIO_DURATION_EXIT',
  'SYMBOL_HARD_STOP',
  'SYMBOL_TRAILING_STOP',
  'SYMBOL_INVALIDATION',
  'RISK_OFF',
  'ZERO_BUDGET',
  'TACTICAL_PROFIT_TIER',
  'GRID_CHILD_SELL_DUE',
  'ORDINARY_REBALANCE',
  'NEW_GRID_ORDER',
] as const);

/**
 * The decision precedence of the risk state machine.
 *
 * The order is frozen by contract §8.3. A LOWER priority can never reverse a zero target.
 */
export const ELG_ER0_DECISION_PRECEDENCE = Object.freeze([
  'PORTFOLIO_DEPTH_EXIT',
  'PORTFOLIO_DURATION_EXIT',
  'SYMBOL_HARD_STOP',
  'SYMBOL_TRAILING_STOP',
  'SYMBOL_INVALIDATION',
  'RISK_OFF',
  'ZERO_BUDGET',
  'TACTICAL_PROFIT_TIER',
  'GRID_CHILD_SELL_DUE',
  'ORDINARY_REBALANCE',
  'NEW_GRID_ORDER',
]);

/** The local brake scale of the campaign. */
export const ELG_ER0_LOCAL_SCALE = Object.freeze({
  belowBrake: 1,
  atOrAboveBrakeAndRecovering: 0.8,
  atOrAboveBrakeAndNotRecovering: 0.5,
  equalityTriggers: true,
  depthProfileSensitivity:
    'MODERATE and RELAXED change ONLY the brake and exit thresholds; they do not change these scale values and do not change the recovery test',
  source: 'contract §8.3',
});

/** The preserved global defensive scale of the campaign. */
export const ELG_ER0_GLOBAL_SCALE = Object.freeze({
  drawdownThreshold: 0.12,
  belowThreshold: 1,
  atOrAboveThresholdAndRecovering: 0.6,
  atOrAboveThresholdAndNotRecovering: 0.35,
  appliesToEveryArm: true,
  scaleCombinationRule: 'the global scale and the local scale MULTIPLY the signed regime budget',
  source: 'contract §8.3 and the accepted ARC-1 baselineGlobalScale',
});

/** The gradual rebuild step that the accepted ARC-1 transition table carries. */
export const ELG_ER0_GRADUAL_REBUILD = Object.freeze({
  rebuildStep: 0.1,
  rebuildStepDays: 5,
  rebuildScaleFormula: 'min(1, 0.60 + rebuildStep * floor(counter / rebuildStepDays))',
  transitionRule:
    'NORMAL -> DEFENSIVE when globalDrawdown >= 0.12; DEFENSIVE resets the counter while the drawdown is >= 0.12 and enters REBUILD with counter = 1 when recovering after the drawdown falls below 0.12; REBUILD -> DEFENSIVE when the drawdown is >= 0.12, otherwise the counter increments; reaching 1 returns NORMAL',
  preservedArmIds: ['ELG-R15-CONTROL'],
  notSpecifiedArmIds: ['ELG-C4-CONTROL', 'ELG-C4-D3-ATR15', 'ELG-C4-D4-ATR20'],
  scopeNote:
    'contract §8.3 names the gradual rebuild step for ELG-R15-CONTROL only; the applicability of the rebuild step to the C4-derived arms is NOT specified by the frozen contract and is recorded as NOT_SPECIFIED rather than decided here',
  source: 'accepted ARC-1 strategySemanticContract.riskStateFormula.b1Transitions',
});

/**
 * The exit paths of the local policy states.
 *
 * The R1 amendment §4 closes the C0 gap: the depth exit and the duration exit are valid
 * from BOTH `LOCAL_NORMAL` and `LOCAL_BRAKE_SCALED`, and the depth exit wins when both
 * trigger together.
 */
export const ELG_ER0_EXIT_PATH_RULES = Object.freeze({
  depthExitSources: ['LOCAL_NORMAL', 'LOCAL_BRAKE_SCALED'],
  durationExitSources: ['LOCAL_NORMAL', 'LOCAL_BRAKE_SCALED'],
  depthBeforeDuration: true,
  simultaneousTriggerRule:
    'when the depth exit and the duration exit trigger at the same decision index the depth exit wins',
  sharedEffects: [
    'the target exposure becomes zero',
    'every unfilled parent, child and rebuy order is cancelled',
    'every buy reservation is released',
    'a next-eligible-raw-open liquidation intent is created',
    'cooldownUntilIndex = i + 20',
  ],
  cooldownIsNotExtendable: true,
  source: 'contract §8.3 and R1 amendment §4',
});

/**
 * The closed global risk scale sequence.
 *
 * The accepted R15 gradual rebuild formula `min(1, .60 + .10 * floor(counter / 5))` emits
 * `.60`, `.70`, `.80`, `.90` and `1.00`; the accepted defensive scale adds `.35`. The
 * closed set is therefore exactly these six values.
 */
export const ELG_ER0_GLOBAL_SCALE_VALUES = Object.freeze([0.35, 0.6, 0.7, 0.8, 0.9, 1] as const);

/** The closed local risk scale sequence. */
export const ELG_ER0_LOCAL_SCALE_VALUES = Object.freeze([0.5, 0.8, 1] as const);

/** The hard stop, the trailing stop and the profit tiers of the accepted controls. */
export const ELG_ER0_SYMBOL_RISK = Object.freeze({
  hardStop: {
    lossThreshold: 0.09,
    formula: 'priorQfqClose / signalCost - 1 <= -hardStopLoss',
    targetQuantity: 0,
  },
  trailingStop: {
    activationThreshold: 0.18,
    trailingThreshold: 0.12,
    formula:
      'signalPeak / signalCost - 1 >= trailingActivation AND priorQfqClose / signalPeak - 1 <= -trailingDrawdown',
    targetQuantity: 0,
  },
  profitTiers: {
    tier1Gain: 0.2,
    tier2Gain: 0.35,
    scaleSequence: [1, 0.75, 0.5625],
    triggerRule:
      'a tier triggers only when it was not previously filled and the gain reaches the tier threshold',
    applicationRule:
      'a newly triggered tier is applied to the same decision target and the target quantity is capped at the current quantity, so a profit-taking decision can never create a buy',
    hardAndTrailingStopForceZero: true,
  },
});

/** The sleeve-specific profit-tier treatment. */
export const ELG_ER0_SLEEVE_PROFIT_TIERS = Object.freeze({
  controlArms: {
    armIds: ['ELG-R15-CONTROL', 'ELG-C4-CONTROL'],
    rule: 'the control arms retain the accepted single-position 20% and 35% profit-tier reductions exactly',
  },
  gridArms: {
    armIds: ['ELG-C4-D3-ATR15', 'ELG-C4-D4-ATR20'],
    core:
      'the core sleeve has no fixed 20%/35% sale but retains the portfolio protection, the invalidation, the 9% hard stop and the 18%/12% trailing protection',
    tactical:
      'the tactical sleeve applies the accepted 20% then 35% tier scales (1 -> 0.75 -> 0.5625) to the tactical target',
  },
});

/** The tactical profit-tier preemption rules. */
export const ELG_ER0_TACTICAL_PREEMPTION = Object.freeze({
  preemptsSameSessionChildAndRebuyIntents: true,
  steps: [
    'cancel the affected unfilled tactical orders',
    'release their reservations',
    'emit ONE risk-reduction sell toward the scaled tactical target',
    'consume the tactical lots FIFO on fill',
    'close or cancel the associated chains',
    'never create a conditional rebuy from that risk sale',
  ],
  cannotSellTheSameSharesTwice: true,
  riskSaleIsNotAGridFill: true,
  riskSaleDoesNotMoveTheGridAnchor: true,
  survivingOccupancyRule: 'the surviving occupancy is rebuilt from the filled tactical lots only',
});

/** The portfolio trigger effects. */
export const ELG_ER0_PORTFOLIO_TRIGGER_EFFECTS = Object.freeze({
  onTriggerAtDecisionIndexI: [
    'set the target exposure to zero',
    'cancel every unfilled parent, child and rebuy order',
    'release every buy reservation',
    'create the next-eligible-raw-open liquidation intents',
  ],
  cooldownUntilIndexRule: 'cooldownUntilIndex = i + 20',
  cooldownBeginsOnTrigger: true,
  cooldownAdvancesDespiteBlockedLiquidation: true,
  cooldownIsNotExtendableByRepeatedTriggers: true,
  reportingUnderwaterDurationContinues: true,
});

/** One declared transition of the state machine. */
export interface ElgEr0Transition {
  readonly transitionId: string;
  readonly from: string;
  readonly to: string;
  readonly guard: string;
  readonly effects: readonly string[];
  readonly source: string;
}

/** The declared transitions of the global risk scale. */
export const ELG_ER0_GLOBAL_TRANSITIONS: readonly ElgEr0Transition[] = Object.freeze([
  {
    transitionId: 'GLOBAL-NORMAL-TO-DEFENSIVE',
    from: 'NORMAL',
    to: 'DEFENSIVE',
    guard: 'globalDrawdown >= 0.12',
    effects: ['the global risk scale becomes 0.35 or 0.60 according to the confirmed recovery'],
    source: 'accepted ARC-1 b1Transitions',
  },
  {
    transitionId: 'GLOBAL-DEFENSIVE-TO-REBUILD',
    from: 'DEFENSIVE',
    to: 'REBUILD',
    guard: 'the drawdown is below 0.12 and the confirmed recovery holds',
    effects: ['the rebuild counter is set to 1'],
    source: 'accepted ARC-1 b1Transitions',
  },
  {
    transitionId: 'GLOBAL-DEFENSIVE-STAYS',
    from: 'DEFENSIVE',
    to: 'DEFENSIVE',
    guard: 'the drawdown is still >= 0.12',
    effects: ['the rebuild counter is reset'],
    source: 'accepted ARC-1 b1Transitions',
  },
  {
    transitionId: 'GLOBAL-REBUILD-TO-DEFENSIVE',
    from: 'REBUILD',
    to: 'DEFENSIVE',
    guard: 'globalDrawdown >= 0.12',
    effects: ['the rebuild counter is reset'],
    source: 'accepted ARC-1 b1Transitions',
  },
  {
    transitionId: 'GLOBAL-REBUILD-INCREMENT',
    from: 'REBUILD',
    to: 'REBUILD',
    guard: 'globalDrawdown < 0.12 and the scale is below 1',
    effects: ['the rebuild counter increments'],
    source: 'accepted ARC-1 b1Transitions',
  },
  {
    transitionId: 'GLOBAL-REBUILD-TO-NORMAL',
    from: 'REBUILD',
    to: 'NORMAL',
    guard: 'the rebuild scale reaches 1',
    effects: ['the global risk scale returns to the normal budget'],
    source: 'accepted ARC-1 b1Transitions',
  },
]);

/** The declared transitions of the local policy states. */
export const ELG_ER0_LOCAL_TRANSITIONS: readonly ElgEr0Transition[] = Object.freeze([
  {
    transitionId: 'LOCAL-NORMAL-TO-BRAKE',
    from: 'LOCAL_NORMAL',
    to: 'LOCAL_BRAKE_SCALED',
    guard: 'accountDrawdown >= brake',
    effects: ['the local risk scale becomes 0.8 or 0.50 according to the confirmed recovery'],
    source: 'contract §8.3',
  },
  {
    transitionId: 'LOCAL-BRAKE-TO-NORMAL',
    from: 'LOCAL_BRAKE_SCALED',
    to: 'LOCAL_NORMAL',
    guard: 'accountDrawdown < brake',
    effects: ['the local risk scale returns to 1'],
    source: 'contract §8.3',
  },
  {
    transitionId: 'LOCAL-NORMAL-TO-EXIT-PENDING',
    from: 'LOCAL_NORMAL',
    to: 'EXIT_PENDING',
    guard: 'accountDrawdown >= exit',
    effects: [
      'the target exposure becomes zero',
      'every unfilled order is cancelled',
      'every buy reservation is released',
      'a next-eligible-raw-open liquidation intent is created',
      'cooldownUntilIndex = i + 20',
    ],
    source: 'contract §8.3 and R1 amendment §4',
  },
  {
    transitionId: 'LOCAL-BRAKE-TO-EXIT-PENDING',
    from: 'LOCAL_BRAKE_SCALED',
    to: 'EXIT_PENDING',
    guard: 'accountDrawdown >= exit',
    effects: [
      'the target exposure becomes zero',
      'every unfilled order is cancelled',
      'every buy reservation is released',
      'a next-eligible-raw-open liquidation intent is created',
      'cooldownUntilIndex = i + 20',
    ],
    source: 'R1 amendment §4: the depth exit is valid from LOCAL_BRAKE_SCALED as well',
  },
  {
    transitionId: 'LOCAL-EXIT-PENDING-TO-LOCAL-NORMAL',
    from: 'EXIT_PENDING',
    to: 'LOCAL_NORMAL',
    guard: 'the liquidation completed and the cooldown elapsed',
    effects: ['the local policy peak resets on the first decision session after cooldownUntilIndex'],
    source: 'contract §8.3',
  },
  {
    transitionId: 'LOCAL-NORMAL-TO-DURATION-HOLD',
    from: 'LOCAL_NORMAL',
    to: 'DURATION_RECOVERY_HOLD',
    guard: 'the duration counter reached the policy limit N outside a cooldown',
    effects: [
      'the target exposure becomes zero',
      'cooldownUntilIndex = i + 20',
      'the account stays at zero exposure after the cooldown until the confirmed recovery holds',
    ],
    source: 'contract §8.3 and R1 amendment §4',
  },
  {
    transitionId: 'LOCAL-BRAKE-TO-DURATION-HOLD',
    from: 'LOCAL_BRAKE_SCALED',
    to: 'DURATION_RECOVERY_HOLD',
    guard: 'the duration counter reached the policy limit N outside a cooldown',
    effects: [
      'the target exposure becomes zero',
      'cooldownUntilIndex = i + 20',
      'the account stays at zero exposure after the cooldown until the confirmed recovery holds',
    ],
    source: 'R1 amendment §4: the duration exit is valid from LOCAL_BRAKE_SCALED as well',
  },
  {
    transitionId: 'LOCAL-HOLD-TO-LOCAL-NORMAL',
    from: 'DURATION_RECOVERY_HOLD',
    to: 'LOCAL_NORMAL',
    guard:
      'five consecutive decision sessions have breadth60 >= 0.60 and regime != riskOff',
    effects: [
      'the local policy peak resets to the prior-close NAV',
      'the policy duration counter is zeroed',
      'the signed exposure logic resumes',
    ],
    source: 'contract §8.3',
  },
]);

/** The risk state machine manifest. */
export interface ElgEr0RiskStateMachine {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly peaks: {
    readonly reportingPeak: { readonly resets: false; readonly role: string };
    readonly localPolicyPeak: { readonly resets: true; readonly resetRule: string };
  };
  readonly drawdowns: {
    readonly accountDrawdown: string;
    readonly globalDrawdown: string;
    readonly equalityTriggers: true;
  };
  readonly localScale: Readonly<Record<string, unknown>>;
  readonly globalScale: Readonly<Record<string, unknown>>;
  readonly exitPaths: Readonly<Record<string, unknown>>;
  readonly globalScaleValues: readonly number[];
  readonly localScaleValues: readonly number[];
  readonly gradualRebuild: Readonly<Record<string, unknown>>;
  readonly symbolRisk: Readonly<Record<string, unknown>>;
  readonly sleeveProfitTiers: Readonly<Record<string, unknown>>;
  readonly tacticalPreemption: Readonly<Record<string, unknown>>;
  readonly portfolioTriggerEffects: Readonly<Record<string, unknown>>;
  readonly globalStates: readonly string[];
  readonly localStates: readonly string[];
  readonly triggerKinds: readonly string[];
  readonly decisionPrecedence: readonly string[];
  readonly globalTransitions: readonly ElgEr0Transition[];
  readonly localTransitions: readonly ElgEr0Transition[];
  readonly invariants: readonly string[];
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** The invariants of the risk state machine. */
export const ELG_ER0_RISK_INVARIANTS = Object.freeze([
  'the reporting peak never resets',
  'the local policy peak resets only at the signed post-cooldown boundary',
  'equality triggers the brake, the exit and the duration limit',
  'a lower decision priority can never reverse a zero target',
  'a riskOff regime always keeps the target zero',
  'a new duration cycle starts only after the prior recovery hold ends',
  'the global scale and the local scale multiply the signed regime budget',
  'an unknown fact fails closed and stays in the denominator',
  'no order, no cash movement and no economic result is produced by this Stage',
]);

/** Build the risk state machine manifest. */
export function buildRiskStateMachine(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgEr0RiskStateMachine {
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    stageId: input.stageId,
    attempt: input.attempt,
    peaks: {
      reportingPeak: {
        resets: false,
        role: 'the lifetime-within-cohort high-water mark; it is reporting-only with respect to the local policy peak and it supplies the accepted global drawdown',
      },
      localPolicyPeak: {
        resets: true,
        resetRule:
          'outside a cooldown it is the running maximum of the prior-close NAV; for an accepted depth exit it resets on the first decision session after cooldownUntilIndex, which preserves BASE/OFF parity',
      },
    },
    drawdowns: {
      accountDrawdown: '(localPolicyPeak - priorCloseNav) / localPolicyPeak',
      globalDrawdown: '(reportingPeak - priorCloseNav) / reportingPeak',
      equalityTriggers: true,
    },
    localScale: ELG_ER0_LOCAL_SCALE,
    globalScale: ELG_ER0_GLOBAL_SCALE,
    exitPaths: ELG_ER0_EXIT_PATH_RULES,
    globalScaleValues: ELG_ER0_GLOBAL_SCALE_VALUES,
    localScaleValues: ELG_ER0_LOCAL_SCALE_VALUES,
    gradualRebuild: ELG_ER0_GRADUAL_REBUILD,
    symbolRisk: ELG_ER0_SYMBOL_RISK,
    sleeveProfitTiers: ELG_ER0_SLEEVE_PROFIT_TIERS,
    tacticalPreemption: ELG_ER0_TACTICAL_PREEMPTION,
    portfolioTriggerEffects: ELG_ER0_PORTFOLIO_TRIGGER_EFFECTS,
    globalStates: ELG_ER0_GLOBAL_STATES,
    localStates: ELG_ER0_LOCAL_STATES,
    triggerKinds: ELG_ER0_TRIGGER_KINDS,
    decisionPrecedence: ELG_ER0_DECISION_PRECEDENCE,
    globalTransitions: ELG_ER0_GLOBAL_TRANSITIONS,
    localTransitions: ELG_ER0_LOCAL_TRANSITIONS,
    invariants: ELG_ER0_RISK_INVARIANTS,
    permissions: input.permissions,
    declaration:
      'ER0 freezes the active risk state machine. It runs no decision and produces no economic result.',
  };
}

/** The digest of the risk state machine manifest. */
export function riskStateMachineDigest(manifest: ElgEr0RiskStateMachine): string {
  return canonicalDigest(manifest);
}
