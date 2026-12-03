/**
 * ELG-PHASE41 — the parent set of the new model.
 *
 * The parent set of a session is DERIVED from the independent listing-episode registry:
 * a member of the session S is an episode whose listing effective date is at most S and
 * whose delisting effective date is after S. The bars NEVER generate the parent set: a
 * symbol that has no bar is still a member, and a symbol that has a bar is not a member
 * unless its episode says so.
 *
 * The identity of a member is the exchange, the security code and the listing episode. A
 * reused code is never merged.
 *
 * An episode whose delisting date is unknown blocks the boundary: a null delisting end is
 * only legal when the source EXPLICITLY identifies the security as still listed as of the
 * session.
 */

import { createHash } from 'node:crypto';

/** The status of the delisting end of one episode. */
export type Phase41DelistingStatus = 'CONFIRMED_DATE' | 'CONFIRMED_STILL_LISTED' | 'UNKNOWN';

/** One listing episode of the independent registry. */
export interface Phase41ListingEpisode {
  readonly exchange: string;
  readonly code: string;
  readonly episodeId: string;
  readonly listingEffectiveDate: string;
  readonly delistingEffectiveDate: string | null;
  readonly delistingStatus: Phase41DelistingStatus;
  /** the evidence that carries the interval */
  readonly evidenceRef: string;
}

/** The parent set of every session. */
export interface Phase41ParentSet {
  readonly bySession: ReadonlyMap<string, readonly string[]>;
  readonly episodeCount: number;
  readonly memberCountBySession: ReadonlyMap<string, number>;
  /** the episodes whose interval is not decidable */
  readonly undecidableEpisodes: readonly string[];
}

/** The identity key of one episode. */
export function phase41EpisodeKey(episode: Phase41ListingEpisode): string {
  return `${episode.exchange}|${episode.code}|${episode.episodeId}`;
}

/**
 * Derive the parent set of every session from the independent registry.
 *
 * The function returns the undecidable episodes instead of guessing them. The caller
 * refuses the complete boundary when the list is not empty.
 */
export function derivePhase41ParentSet(
  episodes: readonly Phase41ListingEpisode[],
  sessions: readonly string[],
): Phase41ParentSet {
  const isoDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
    && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  if (new Set(sessions).size !== sessions.length || sessions.some(date => !isoDate(date))) {
    throw new Error('PHASE41_PARENT_REFUSED invalid/duplicate session');
  }
  const intervals = new Map<string, Phase41ListingEpisode[]>();
  for (const episode of episodes) {
    if (!['SSE', 'SZSE'].includes(episode.exchange) || !episode.code || !episode.episodeId || !episode.evidenceRef
        || !isoDate(episode.listingEffectiveDate)
        || (episode.delistingEffectiveDate !== null && (!isoDate(episode.delistingEffectiveDate)
          || episode.delistingEffectiveDate <= episode.listingEffectiveDate))
        || !['CONFIRMED_DATE', 'CONFIRMED_STILL_LISTED', 'UNKNOWN'].includes(episode.delistingStatus)
        || (episode.delistingStatus === 'CONFIRMED_STILL_LISTED' && episode.delistingEffectiveDate !== null)) {
      throw new Error('PHASE41_PARENT_REFUSED invalid episode interval/identity');
    }
    const key = `${episode.exchange}|${episode.code}`;
    const previous = intervals.get(key) ?? [];
    if (previous.some(row => row.listingEffectiveDate < (episode.delistingEffectiveDate ?? '9999-12-31')
        && episode.listingEffectiveDate < (row.delistingEffectiveDate ?? '9999-12-31'))) {
      throw new Error('PHASE41_PARENT_REFUSED overlapping listing episodes');
    }
    previous.push(episode); intervals.set(key, previous);
  }
  const bySession = new Map<string, string[]>();
  const memberCountBySession = new Map<string, number>();
  const undecidable: string[] = [];
  const episodeKeys = new Set<string>();
  for (const session of sessions) bySession.set(session, []);
  for (const episode of episodes) {
    const key = phase41EpisodeKey(episode);
    if (episodeKeys.has(key)) throw new Error(`PHASE41_PARENT_REFUSED duplicate episode ${key}`);
    episodeKeys.add(key);
    if (episode.delistingStatus === 'CONFIRMED_DATE' && episode.delistingEffectiveDate === null) {
      throw new Error(`PHASE41_PARENT_REFUSED missing confirmed delisting date ${key}`);
    }
    if (episode.delistingStatus === 'UNKNOWN') {
      undecidable.push(key);
      continue;
    }
    for (const session of sessions) {
      if (session < episode.listingEffectiveDate) continue;
      if (
        episode.delistingEffectiveDate !== null &&
        session >= episode.delistingEffectiveDate
      ) {
        continue;
      }
      bySession.get(session)!.push(key);
    }
  }
  for (const [session, members] of bySession) {
    const sorted = [...new Set(members)].sort();
    bySession.set(session, sorted);
    memberCountBySession.set(session, sorted.length);
  }
  return {
    bySession,
    episodeCount: episodes.length,
    memberCountBySession,
    undecidableEpisodes: undecidable.sort(),
  };
}

/**
 * The digest of the parent set.
 *
 * The digest covers every session and its exact member set. Two different session orders
 * of the same facts produce the same digest.
 */
export function phase41ParentSetDigest(parentSet: Phase41ParentSet): string {
  const lines: string[] = [];
  for (const [session, members] of [...parentSet.bySession.entries()].sort((left, right) =>
    left[0].localeCompare(right[0]),
  )) {
    lines.push(`${session}:${members.join(',')}`);
  }
  return createHash('sha256').update(`${lines.join('\n')}\n`).digest('hex');
}
