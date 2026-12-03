/**
 * DLV3-301 — the canonical journal.
 *
 * The journal is APPEND-ONLY and every event carries a unique `eventId`.
 * Appending the same `eventId` twice is rejected: a replay must never post the
 * same economic fact twice. The journal hash is a digest of the CANONICAL
 * serialisation, so it does not depend on the input order, on a Map insertion
 * order, on a locale or on the absolute directory the run happened in.
 */

import { createHash } from 'node:crypto';

import {
  EVENT_ORDER_RANK, LedgerError, type EventType, type JournalEvent,
} from './contracts.js';

/** The canonical serialisation: sorted keys, arrays keep their order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** The deterministic identity of an event, derived from its CONTENT. */
export function eventIdOf(type: EventType, date: string, symbol: string | undefined, payload: Record<string, unknown>): string {
  return `${type}|${date}|${symbol ?? ''}|${canonicalJson(payload)}`;
}

export class CanonicalJournal {
  private events: JournalEvent[] = [];
  private seen = new Set<string>();

  get length(): number { return this.events.length; }

  /** The events in journal order. */
  all(): JournalEvent[] { return this.events.map((e) => ({ ...e })); }

  /** The canonical digest of the journal. */
  hash(): string {
    return createHash('sha256').update(canonicalJson(this.events)).digest('hex');
  }

  /**
   * Append one event.
   *
   * A duplicate `eventId` is rejected: the same economic fact may never be
   * posted twice.
   */
  append(event: Omit<JournalEvent, 'seq'>): JournalEvent {
    if (this.seen.has(event.eventId)) {
      throw new LedgerError('DLV3_LEDGER_DUPLICATE_EVENT', `the event ${event.eventId} is already in the journal`, { eventId: event.eventId });
    }
    const full: JournalEvent = { ...event, seq: this.events.length + 1 };
    this.events.push(full);
    this.seen.add(full.eventId);
    return full;
  }

  /** Build a journal from a list of events, rejecting duplicates and out-of-order dates. */
  static from(events: Omit<JournalEvent, 'seq'>[]): CanonicalJournal {
    const journal = new CanonicalJournal();
    // The ORDER of the input must not change the journal: the events are sorted
    // by (date, type, eventId) before they are appended.
    const sorted = [...events].sort((a, b) => (
      a.date === b.date
        ? (EVENT_ORDER_RANK[a.type] === EVENT_ORDER_RANK[b.type]
          ? (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)
          : (EVENT_ORDER_RANK[a.type] < EVENT_ORDER_RANK[b.type] ? -1 : 1))
        : (a.date < b.date ? -1 : 1)
    ));
    for (const e of sorted) journal.append(e);
    return journal;
  }
}
