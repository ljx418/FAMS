/**
 * PHASE31B-PROVIDER-BOUNDARY — the canonical stream on top of the accountant.
 *
 * A role never opens a persistent artifact. The canonical rows of a root are therefore
 * written through the accountant, in chunks of at most 64 KiB, and the shards are rotated
 * at 64 mebibytes. The index of the stream carries the same shape as the accepted index of
 * the predecessor, so the physical verifier of the predecessor can read it back.
 */

import { createHash, Hash } from 'node:crypto';

import {
  PHASE31B_MAX_CHUNK_BYTES,
  PHASE31B_MAX_ROW_BYTES,
  PHASE31B_MAX_SHARD_BYTES,
  Phase31BError,
  phase31bCanonicalBytes,
} from './contracts.js';
import type { Phase31BWriterSurface } from './writer-client.js';

/** One shard of the stream. */
export interface Phase31BShardSummary {
  readonly relativePath: string;
  readonly bytes: number;
  readonly rows: number;
  readonly sha256: string;
  readonly firstKey: string;
  readonly lastKey: string;
}

/** The index of one sharded stream. */
export interface Phase31BShardIndex {
  readonly schemaVersion: 'phase31.shard-index.v1';
  readonly directory: string;
  readonly shardCount: number;
  readonly totalRows: number;
  readonly totalBytes: number;
  readonly shards: readonly Phase31BShardSummary[];
  readonly indexSha256: string;
}

/** The digest of the index, in the canonical form of the predecessor. */
export function phase31bShardIndexDigest(index: Omit<Phase31BShardIndex, 'indexSha256'>): string {
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(',')}]`;
    if (value !== null && typeof value === 'object') {
      const source = value as Record<string, unknown>;
      const keys = Object.keys(source).filter((key) => source[key] !== undefined).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(source[key])}`).join(',')}}`;
    }
    return JSON.stringify(value === undefined ? null : value);
  };
  return createHash('sha256').update(canonical(index), 'utf8').digest('hex');
}

/**
 * The writer of one canonical stream.
 *
 * The writer owns the shard policy, the row order and the chunking. It never opens a
 * file: every byte reaches the disk through the accountant.
 */
export class Phase31BShardStream {
  private readonly shards: Phase31BShardSummary[] = [];
  private hash: Hash = createHash('sha256');
  private pending: Buffer = Buffer.alloc(0);
  private shardBytes = 0;
  private shardRows = 0;
  private shardFirstKey = '';
  private shardLastKey = '';
  private shardRelativePath = '';
  private shardIndex = 0;
  private totalRows = 0;
  private totalBytes = 0;
  private offset = 0;
  private finished = false;

  constructor(
    private readonly client: Phase31BWriterSurface,
    readonly directory: string,
    private readonly maxShardBytes: number = PHASE31B_MAX_SHARD_BYTES,
  ) {}

  private get currentPath(): string {
    return `${this.directory}/part-${String(this.shardIndex).padStart(6, '0')}.jsonl`;
  }

  private flush(): void {
    if (this.pending.length === 0) return;
    this.client.write(this.currentPath, this.offset, this.pending);
    this.offset += this.pending.length;
    this.pending = Buffer.alloc(0);
  }

  /**
   * Write one row.
   *
   * The row is written as its canonical bytes and a final line feed. A row that exceeds
   * the row bound is a refusal and a row that does not fit into an empty shard is a
   * refusal.
   */
  write(key: string, value: unknown): void {
    if (this.finished) throw new Phase31BError('stream', 'the canonical stream is closed');
    const bytes = phase31bCanonicalBytes(value);
    if (bytes.length > PHASE31B_MAX_ROW_BYTES) {
      throw new Phase31BError('stream', `the row of the key ${key} carries ${bytes.length} bytes`);
    }
    if (this.shardBytes === 0 && bytes.length > this.maxShardBytes) {
      throw new Phase31BError('stream', `the row of the key ${key} does not fit into an empty shard`);
    }
    if (this.shardBytes > 0 && this.shardBytes + bytes.length > this.maxShardBytes) {
      this.closeShard();
    }
    if (this.shardBytes === 0) {
      this.shardRelativePath = `part-${String(this.shardIndex).padStart(6, '0')}.jsonl`;
      this.client.open(`${this.directory}/${this.shardRelativePath}`);
      this.offset = 0;
      this.hash = createHash('sha256');
    }
    this.hash.update(bytes);
    this.shardBytes += bytes.length;
    this.shardRows += 1;
    this.totalRows += 1;
    this.totalBytes += bytes.length;
    if (this.shardFirstKey === '') this.shardFirstKey = key;
    this.shardLastKey = key;
    // The chunk never exceeds the bound, even when a single row is larger than it.
    let offset = 0;
    while (offset < bytes.length) {
      const space = PHASE31B_MAX_CHUNK_BYTES - this.pending.length;
      const take = Math.min(space, bytes.length - offset);
      this.pending = Buffer.concat([this.pending, bytes.subarray(offset, offset + take)]);
      offset += take;
      if (this.pending.length === PHASE31B_MAX_CHUNK_BYTES) this.flush();
    }
  }

  private closeShard(): void {
    if (this.shardRows === 0) return;
    this.flush();
    const answer = this.client.close(`${this.directory}/${this.shardRelativePath}`);
    this.shards.push({
      relativePath: this.shardRelativePath,
      bytes: this.shardBytes,
      rows: this.shardRows,
      sha256: answer.fileSha256 ?? this.hash.digest('hex'),
      firstKey: this.shardFirstKey,
      lastKey: this.shardLastKey,
    });
    this.shardIndex += 1;
    this.shardBytes = 0;
    this.shardRows = 0;
    this.shardFirstKey = '';
    this.shardLastKey = '';
  }

  /** Close the stream and write its index through the accountant. */
  finish(): Phase31BShardIndex {
    if (this.finished) throw new Phase31BError('stream', 'the canonical stream is closed');
    this.closeShard();
    this.finished = true;
    const body = {
      schemaVersion: 'phase31.shard-index.v1' as const,
      directory: this.directory,
      shardCount: this.shards.length,
      totalRows: this.totalRows,
      totalBytes: this.totalBytes,
      shards: this.shards,
    };
    const index: Phase31BShardIndex = { ...body, indexSha256: phase31bShardIndexDigest(body) };
    const bytes = phase31bCanonicalBytes(index);
    const path = `${this.directory}/shard-index.json`;
    this.client.open(path);
    this.client.write(path, 0, bytes);
    this.client.close(path);
    return index;
  }
}
