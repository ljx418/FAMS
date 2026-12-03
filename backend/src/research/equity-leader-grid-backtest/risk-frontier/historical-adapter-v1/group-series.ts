/**
 * ELG-PHASE41 — the dynamic industry chain of the new model.
 *
 * The group series of the new model is DYNAMIC. It is not the static group map of the
 * accepted research engine: a current classification may never be back-filled into a past
 * session.
 *
 * The contribution of a group at the session T is the arithmetic mean of the returns of the
 * contributors at T. A contributor is a member of the parent set at T-1 that carries a
 * PUBLISHED group assignment at T-1 and an observed same-basis close at T-1 and at T.
 * The series starts at 100 at the fixed warm-up first session and is chained forward by
 * the mean return.
 *
 * The four outcomes are kept apart:
 *
 *   - `OBSERVED`: the group has at least one contributor and a computable mean return;
 *   - `NO_PARTICIPANTS`: the group has no contributor at T; the series has no value;
 *   - `BLOCKED_MISSING_FACT`: a parent member at T-1 with a published assignment has no
 *     observed close; the boundary is refused, the member is never silently dropped;
 *   - `IPO_INSUFFICIENT`: the member is not yet listed at T-1; it stays in the parent
 *     denominator and contributes no return.
 */

/** The status of one group at one session. */
export type Phase41GroupSessionStatus =
  | 'OBSERVED'
  | 'NO_PARTICIPANTS'
  | 'BLOCKED_MISSING_FACT'
  | 'IPO_INSUFFICIENT';

/** The participants of one group at one session. */
export interface Phase41GroupSession {
  readonly groupId: string;
  readonly sessionDate: string;
  readonly sessionIndex: number;
  readonly participants: readonly string[];
  /** the members that are known but may not contribute */
  readonly ipoInsufficient: readonly string[];
  /** the members whose required close is missing */
  readonly missingFact: readonly string[];
  readonly status: Phase41GroupSessionStatus;
  /** the arithmetic mean return of the participants, or null when there is none */
  readonly meanReturn: number | null;
  /** the series value at the session, or null when the group is blocked */
  readonly value: number | null;
}

/** The series of one group over the whole calendar. */
export interface Phase41GroupSeries {
  readonly groupId: string;
  readonly values: readonly (number | null)[];
  readonly sessions: readonly Phase41GroupSession[];
}

/** The result of the whole chain. */
export interface Phase41GroupChainResult {
  readonly seriesByGroup: ReadonlyMap<string, Phase41GroupSeries>;
  readonly groupIds: readonly string[];
  /** the groups and the sessions that block the complete boundary */
  readonly blocked: readonly { readonly groupId: string; readonly sessionDate: string; readonly detail: string }[];
  /** the parent member count of every session */
  readonly parentDenominatorBySession: ReadonlyMap<string, number>;
}

/**
 * Build the dynamic industry chain.
 *
 * The inputs are the DERIVED parent set, the PUBLISHED classification of every session and
 * the OBSERVED same-basis closes of every session.
 */
export function buildPhase41GroupChain(input: {
  readonly sessions: readonly string[];
  readonly parentMembersBySession: ReadonlyMap<string, readonly string[]>;
  readonly groupIdBySession: ReadonlyMap<string, ReadonlyMap<string, string | null>>;
  readonly closeBySession: ReadonlyMap<string, ReadonlyMap<string, number | null>>;
  readonly listingEffectiveBySymbol: ReadonlyMap<string, string>;
}): Phase41GroupChainResult {
  const { sessions } = input;
  const seriesByGroup = new Map<string, Phase41GroupSeries>();
  const blocked: { groupId: string; sessionDate: string; detail: string }[] = [];
  const parentDenominatorBySession = new Map<string, number>();

  // The group universe is the set of the PUBLISHED assignments over the whole calendar.
  const groupIds = new Set<string>();
  for (const assignments of input.groupIdBySession.values()) {
    for (const groupId of assignments.values()) {
      if (groupId !== null) groupIds.add(groupId);
    }
  }
  const orderedGroupIds = [...groupIds].sort();

  for (const groupId of orderedGroupIds) {
    const values: (number | null)[] = new Array(sessions.length).fill(null);
    const groupSessions: Phase41GroupSession[] = [];
    for (let index = 0; index < sessions.length; index += 1) {
      const sessionDate = sessions[index]!;
      const memberDate = index === 0 ? sessionDate : sessions[index - 1]!;
      const members = input.parentMembersBySession.get(memberDate) ?? [];
      parentDenominatorBySession.set(sessionDate, (input.parentMembersBySession.get(sessionDate) ?? []).length);
      if (index === 0) {
        values[0] = 100;
        groupSessions.push({
          groupId,
          sessionDate,
          sessionIndex: 0,
          participants: [],
          ipoInsufficient: [],
          missingFact: [],
          status: 'OBSERVED',
          meanReturn: null,
          value: 100,
        });
        continue;
      }
      const previousDate = sessions[index - 1]!;
      const previousAssignments = input.groupIdBySession.get(previousDate) ?? new Map<string, string | null>();
      const previousCloses = input.closeBySession.get(previousDate) ?? new Map<string, number | null>();
      const currentCloses = input.closeBySession.get(sessionDate) ?? new Map<string, number | null>();
      const participants: string[] = [];
      const ipoInsufficient: string[] = [];
      const missingFact: string[] = [];
      const returns: number[] = [];
      for (const member of members) {
        const assignment = previousAssignments.get(member) ?? null;
        if (assignment !== groupId) continue;
        const listedFrom = input.listingEffectiveBySymbol.get(member);
        if (listedFrom !== undefined && sessionDate < listedFrom) {
          ipoInsufficient.push(member);
          continue;
        }
        const previousClose = previousCloses.get(member) ?? null;
        const currentClose = currentCloses.get(member) ?? null;
        if (
          previousClose === null ||
          currentClose === null ||
          !Number.isFinite(previousClose) ||
          !Number.isFinite(currentClose) ||
          previousClose === 0
        ) {
          missingFact.push(member);
          continue;
        }
        participants.push(member);
        returns.push(currentClose / previousClose - 1);
      }
      if (missingFact.length > 0) {
        blocked.push({
          groupId,
          sessionDate,
          detail: `the members ${missingFact.join(',')} have no observed same-basis close`,
        });
        values[index] = null;
        groupSessions.push({
          groupId,
          sessionDate,
          sessionIndex: index,
          participants,
          ipoInsufficient,
          missingFact,
          status: 'BLOCKED_MISSING_FACT',
          meanReturn: null,
          value: null,
        });
        continue;
      }
      if (participants.length === 0) {
        values[index] = null;
        groupSessions.push({
          groupId,
          sessionDate,
          sessionIndex: index,
          participants,
          ipoInsufficient,
          missingFact,
          status: 'NO_PARTICIPANTS',
          meanReturn: null,
          value: null,
        });
        continue;
      }
      const meanReturn = returns.reduce((total, value) => total + value, 0) / returns.length;
      const previousValue = values[index - 1] ?? null;
      const value = previousValue === null ? null : previousValue * (1 + meanReturn);
      values[index] = value;
      groupSessions.push({
        groupId,
        sessionDate,
        sessionIndex: index,
        participants: [...participants].sort(),
        ipoInsufficient: [...ipoInsufficient].sort(),
        missingFact: [],
        status: 'OBSERVED',
        meanReturn,
        value,
      });
    }
    seriesByGroup.set(groupId, { groupId, values, sessions: groupSessions });
  }

  // The parent denominator of a session without a group assignment is still the parent set.
  for (const session of sessions) {
    if (!parentDenominatorBySession.has(session)) {
      parentDenominatorBySession.set(
        session,
        (input.parentMembersBySession.get(session) ?? []).length,
      );
    }
  }

  return {
    seriesByGroup,
    groupIds: orderedGroupIds,
    blocked,
    parentDenominatorBySession,
  };
}

/**
 * The group members that are effective at the decision date.
 *
 * The last ranking uses the group of the decision date, never the group of the last
 * available observation.
 */
export function phase41EffectiveGroupOf(
  groupIdBySession: ReadonlyMap<string, ReadonlyMap<string, string | null>>,
  sessionDate: string,
): ReadonlyMap<string, string> {
  const assignments = groupIdBySession.get(sessionDate) ?? new Map<string, string | null>();
  const effective = new Map<string, string>();
  for (const [symbol, groupId] of assignments) {
    if (groupId !== null) effective.set(symbol, groupId);
  }
  return effective;
}
