/**
 * ELG-ER0 — the duration semantics.
 *
 * The duration study counts CANONICAL TRADING SESSIONS only. A non-session never counts.
 * The counter excludes the peak session itself, is zero at a local peak and at a recovery
 * reset, and increments exactly once per canonical session whose prior-close NAV is below
 * the local policy peak.
 *
 * The reporting high-water mark and the active policy peak are TWO different peaks:
 *
 *   - `reportingPeak` is lifetime-within-cohort and NEVER resets. It is reporting-only with
 *     respect to the local policy peak, and it supplies the accepted global drawdown.
 *   - `localPolicyPeak` follows the accepted ARC-1 local peak. Outside a cooldown it is the
 *     running maximum of the prior-close NAV. For an accepted depth exit it resets on the
 *     first decision session after `cooldownUntilIndex`, which preserves BASE/OFF parity.
 *
 * ER0 freezes these rules. It does not count anything.
 */

import { canonicalDigest } from './canonical.js';

/** The two peaks of the campaign. */
export const ELG_ER0_PEAK_KINDS = Object.freeze(['reportingPeak', 'localPolicyPeak'] as const);

/** The peak kinds. */
export type ElgEr0PeakKind = (typeof ELG_ER0_PEAK_KINDS)[number];

/** The number of sessions of the accepted cooldown. */
export const ELG_ER0_COOLDOWN_SESSIONS = 20 as const;

/** The number of consecutive decision sessions of a confirmed recovery. */
export const ELG_ER0_CONFIRMED_RECOVERY_SESSIONS = 5 as const;

/** The breadth and regime conditions of a confirmed recovery. */
export const ELG_ER0_RECOVERY_CONDITION = Object.freeze({
  breadth60AtLeast: 0.6,
  regimeMustDifferFrom: 'riskOff',
  consecutiveDecisionSessions: ELG_ER0_CONFIRMED_RECOVERY_SESSIONS,
  source: 'accepted ARC-1 strategySemanticContract.riskStateFormula.recoveryConfirmation',
});

/** The duration semantics manifest. */
export interface ElgEr0DurationSemantics {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly peaks: readonly {
    readonly peakKind: string;
    readonly resets: boolean;
    readonly resetCondition: string;
    readonly role: string;
  }[];
  readonly counter: {
    readonly counterId: string;
    readonly unit: 'canonical_trading_session';
    readonly zeroAt: readonly string[];
    readonly excludesPeakSession: true;
    readonly incrementsWhen: string;
    readonly ignoresNonSessions: true;
    readonly monotonicWithinAnEpisode: true;
  };
  readonly trigger: {
    readonly offNeverTriggers: true;
    readonly nMinusOneDoesNotTrigger: true;
    readonly nTriggersWhen: string;
    readonly cooldownBlocksRetrigger: true;
    readonly equalityTriggers: true;
  };
  readonly cooldown: {
    readonly cooldownSessions: number;
    readonly cooldownUntilIndexRule: string;
    readonly beginsOnTrigger: true;
    readonly advancesDespiteBlockedLiquidation: true;
    readonly extendableByRepeatedTriggers: false;
    readonly reportingUnderwaterDurationContinues: true;
  };
  readonly recoveryHold: {
    readonly stateId: string;
    readonly appliesTo: 'duration_exit';
    readonly afterCooldownRemainZeroUntil: string;
    readonly onRelease: readonly string[];
    readonly depthExitRecovery: string;
  };
  readonly blockedLiquidation: {
    readonly stateId: string;
    readonly onSuspensionLimitDownOrTPlusOne: string;
    readonly retryWithoutBuys: true;
  };
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** Build the duration semantics manifest. */
export function buildDurationSemantics(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgEr0DurationSemantics {
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    stageId: input.stageId,
    attempt: input.attempt,
    peaks: [
      {
        peakKind: 'reportingPeak',
        resets: false,
        resetCondition: 'never: the reporting high-water mark is lifetime-within-cohort',
        role: 'reporting-only with respect to localPolicyPeak; it supplies the accepted global drawdown',
      },
      {
        peakKind: 'localPolicyPeak',
        resets: true,
        resetCondition:
          'outside a cooldown it is the running maximum of the prior-close NAV; for an accepted depth exit it resets on the first decision session after cooldownUntilIndex, which preserves BASE/OFF parity',
        role: 'the active policy peak: it supplies accountDrawdown and the duration counter',
      },
    ],
    counter: {
      counterId: 'durationCounter',
      unit: 'canonical_trading_session',
      zeroAt: ['local_peak', 'recovery_reset'],
      excludesPeakSession: true,
      incrementsWhen:
        'exactly once per canonical trading session whose prior-close NAV is strictly below the local policy peak',
      ignoresNonSessions: true,
      monotonicWithinAnEpisode: true,
    },
    trigger: {
      offNeverTriggers: true,
      nMinusOneDoesNotTrigger: true,
      nTriggersWhen:
        'the duration counter reaches the policy limit N and the policy is not already in cooldown',
      cooldownBlocksRetrigger: true,
      equalityTriggers: true,
    },
    cooldown: {
      cooldownSessions: ELG_ER0_COOLDOWN_SESSIONS,
      cooldownUntilIndexRule: 'cooldownUntilIndex = triggerDecisionIndex + 20',
      beginsOnTrigger: true,
      advancesDespiteBlockedLiquidation: true,
      extendableByRepeatedTriggers: false,
      reportingUnderwaterDurationContinues: true,
    },
    recoveryHold: {
      stateId: 'DURATION_RECOVERY_HOLD',
      appliesTo: 'duration_exit',
      afterCooldownRemainZeroUntil:
        'five consecutive decision sessions have breadth60 >= 0.60 and regime != riskOff',
      onRelease: [
        'reset the local policy peak to the prior-close NAV',
        'zero the policy duration counter',
        'resume the signed exposure logic',
      ],
      depthExitRecovery:
        'a depth exit follows the accepted post-cooldown behaviour: it does not enter DURATION_RECOVERY_HOLD',
    },
    blockedLiquidation: {
      stateId: 'EXIT_PENDING',
      onSuspensionLimitDownOrTPlusOne:
        'the liquidation intent stays EXIT_PENDING and the account retries without buys until the position is sold',
      retryWithoutBuys: true,
    },
    permissions: input.permissions,
    declaration:
      'ER0 freezes the duration semantics. It counts no session and produces no economic result.',
  };
}

/** The digest of the duration semantics manifest. */
export function durationSemanticsDigest(manifest: ElgEr0DurationSemantics): string {
  return canonicalDigest(manifest);
}
