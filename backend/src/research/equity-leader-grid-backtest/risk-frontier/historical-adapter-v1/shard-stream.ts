/** Byte-bound, session-ordered multi-shard input used by BOTH bounded and capacity admission.
 * Each shard has its own cursor. Symbol partitions are merged by session, never concatenated. */
import { createHash } from 'node:crypto';
import { parsePhase41FactRow, Phase41FactRow } from './axes.js';
import { Phase41DatasetManifest } from './manifest.js';
import { readPhase41StrictJson } from './strict-json.js';

export const PHASE41_SESSION_AXES = ['INDUSTRY_CLASSIFICATION', 'QFQ_CLOSE', 'RAW_CLOSE',
  'LISTING_STATUS', 'ST_FLAG', 'HALT_FLAG', 'PRICE_LIMIT'] as const;
export type Phase41ShardLines = ReadonlyMap<string, () => Generator<string>>;

export function* phase41PhysicalLines(bytes: Buffer): Generator<string> {
  for (let start = 0; start < bytes.length;) {
    const newline = bytes.indexOf(10, start);
    const end = newline < 0 ? bytes.length : newline + 1;
    yield bytes.subarray(start, end).toString('utf8');
    start = end;
  }
}

function refuse(detail: string): never { throw new Error(`PHASE41_SHARD_STREAM_REFUSED ${detail}`); }

export function assertPhase41ShardSourceSet(manifest: Phase41DatasetManifest,
  buffers: ReadonlyMap<string, Buffer>, streams: Phase41ShardLines): void {
  const expected = new Set(manifest.shards.map(row => row.path));
  const supplied = [...buffers.keys(), ...streams.keys()];
  if (new Set(supplied).size !== supplied.length || expected.size !== supplied.length
      || supplied.some(path => !expected.has(path))) refuse('missing, duplicate or undeclared shard source');
  for (const path of streams.keys()) {
    const axis = manifest.shards.find(row => row.path === path)!.axis;
    if (!(PHASE41_SESSION_AXES as readonly string[]).includes(axis)) refuse(`metadata must be a bounded physical buffer: ${path}`);
  }
}

export function createPhase41SessionReader(manifest: Phase41DatasetManifest,
  buffers: ReadonlyMap<string, Buffer>, streams: Phase41ShardLines) {
  const dates = new Set(manifest.calendar.sessions);
  let verified = 0;
  let peakRows = 0;
  let peakSessions = 0;
  const cursors = manifest.shards.filter(shard =>
    (PHASE41_SESSION_AXES as readonly string[]).includes(shard.axis)).map(shard => {
    const factory = streams.get(shard.path);
    const source = factory ? factory() : phase41PhysicalLines(buffers.get(shard.path)!);
    const hash = createHash('sha256');
    let bytes = 0, rows = 0, lastDate = '', ended = false;
    let pending: Phase41FactRow | null = null;
    return {
      axis: shard.axis,
      peek(): Phase41FactRow | null {
        if (pending || ended) return pending;
        for (;;) {
          const next = source.next();
          if (next.done) {
            ended = true;
            if (bytes !== shard.byteLength || rows !== shard.rowCount || hash.digest('hex') !== shard.sha256) {
              refuse(`physical bytes/row count/hash differ for ${shard.path}`);
            }
            verified += 1;
            return null;
          }
          const line = next.value;
          if (typeof line !== 'string') refuse(`non-text stream chunk ${shard.path}`);
          hash.update(line);
          bytes += Buffer.byteLength(line);
          if (bytes > shard.byteLength) refuse(`stream exceeds signed byte bound ${shard.path}`);
          if (!line.trim()) continue;
          rows += 1;
          if (rows > shard.rowCount) refuse(`stream exceeds signed row count ${shard.path}`);
          pending = parsePhase41FactRow(readPhase41StrictJson(line).value, shard.axis, `${shard.path}:${rows}`);
          const date = pending.envelope.sessionDate;
          if (!dates.has(date) || date < lastDate) refuse(`unknown or backward session in ${shard.path}`);
          lastDate = date;
          return pending;
        }
      },
      take(): void { pending = null; },
      pendingDate(): string | null { return pending?.envelope.sessionDate ?? null; },
      close(): void { source.return?.(undefined); },
    };
  });
  return {
    rowsForSession(date: string): Map<string, Map<string, Phase41FactRow>> {
      const result = new Map<string, Map<string, Phase41FactRow>>();
      let residentRows = 0;
      for (const cursor of cursors) {
        const bucket = result.get(cursor.axis) ?? new Map<string, Phase41FactRow>();
        for (;;) {
          const row = cursor.peek();
          if (!row || row.envelope.sessionDate > date) break;
          if (row.envelope.sessionDate < date) refuse(`unconsumed row before ${date}`);
          const key = `${row.envelope.exchange}|${row.envelope.symbol}|${row.envelope.episodeId}`;
          if (bucket.has(key)) refuse(`duplicate ${cursor.axis}/${date}/${key}`);
          bucket.set(key, row);
          residentRows += 1;
          cursor.take();
        }
        result.set(cursor.axis, bucket);
      }
      const heads = cursors.map(cursor => cursor.pendingDate()).filter((value): value is string => value !== null);
      peakRows = Math.max(peakRows, residentRows + heads.length);
      peakSessions = Math.max(peakSessions, new Set([...(residentRows ? [date] : []), ...heads]).size);
      return result;
    },
    finish(): void {
      try {
        for (const cursor of cursors) if (cursor.peek() !== null) refuse('unconsumed stream tail');
        if (verified !== cursors.length) refuse('stream was not fully physically verified');
      } finally { for (const cursor of cursors) cursor.close(); }
    },
    close(): void { for (const cursor of cursors) cursor.close(); },
    statistics(): { verifiedStreamShards: number; peakRawInputRows: number; rawInputResidentSessions: number } {
      return { verifiedStreamShards: verified, peakRawInputRows: peakRows, rawInputResidentSessions: peakSessions };
    },
  };
}
