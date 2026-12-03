/**
 * PHASE31-DATA-ADAPTER — the deterministic shard writer.
 *
 * The writer is generic: it takes the rows in the order that the caller produced them and it
 * splits them into shards. It owns NO data semantics: the order, the key and the content of a
 * row belong to the caller, so the producer and the independent verifier may share this
 * writer without sharing an implementation.
 *
 * The writer streams. It never materializes the complete row set, it never writes a row that
 * exceeds the row limit and it never writes a shard that exceeds the shard limit. Every file
 * is created exclusively, through a no-follow descriptor, and it is fsynced.
 */

import { createHash, Hash } from 'node:crypto';
import { closeSync, mkdirSync, statSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { Phase31IoError, phase31BoundedLines, phase31PhysicalFileSha256 } from './io.js';

import {
  createDirectoriesChecked,
  fsyncDirectory,
  fsyncFd,
  openCreateExclusiveNoFollow,
} from '../publication/fs-guard.js';
import {
  PHASE31_MAX_ROW_BYTES,
  PHASE31_MAX_SHARD_BYTES,
  Phase31ContractError,
  phase31CanonicalBytes,
  phase31CanonicalDigest,
} from './contracts.js';
import { Phase31DiskBudget } from './budget.js';

/** One shard of the stream. */
export interface Phase31ShardSummary {
  readonly relativePath: string;
  readonly bytes: number;
  readonly rows: number;
  readonly sha256: string;
  readonly firstKey: string;
  readonly lastKey: string;
}

/** The index of one sharded stream. */
export interface Phase31ShardIndex {
  readonly schemaVersion: 'phase31.shard-index.v1';
  readonly directory: string;
  readonly shardCount: number;
  readonly totalRows: number;
  readonly totalBytes: number;
  readonly shards: readonly Phase31ShardSummary[];
  readonly indexSha256: string;
}

/** The refusal of a resource that is exhausted. */
export class Phase31ResourceError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`BLOCKED_RESOURCE ${rule}: ${detail}`);
    this.name = 'Phase31ResourceError';
  }
}

/** The writer of one sharded stream. */
export interface Phase31ShardWriter {
  /** write one row with its ordering key */
  readonly write: (key: string, value: unknown) => void;
  /** close the stream and return its index */
  readonly finish: () => Phase31ShardIndex;
  /** the rows and the bytes that were written so far */
  readonly state: () => { readonly rows: number; readonly bytes: number };
}

/** The parameters of one shard writer. */
export interface Phase31ShardWriterOptions {
  /** the output root */
  readonly root: string;
  /** the directory of the shards, relative to the root */
  readonly directory: string;
  /** the maximum byte length of one shard */
  readonly maxShardBytes?: number;
  /** the maximum byte length of one row */
  readonly maxRowBytes?: number;
  /** the maximum byte length of the complete stream */
  readonly maxTotalBytes?: number;
  /** the job wide disk accountant; every row is charged against it before it is written */
  readonly budget?: Phase31DiskBudget;
}

/**
 * Create the writer of one sharded stream.
 *
 * The shard names start at `000000` and every shard is non-empty.
 */
export function phase31CreateShardWriter(
  options: Phase31ShardWriterOptions,
): Phase31ShardWriter {
  const maxShardBytes = options.maxShardBytes ?? PHASE31_MAX_SHARD_BYTES;
  const maxRowBytes = options.maxRowBytes ?? PHASE31_MAX_ROW_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? Number.MAX_SAFE_INTEGER;
  const directory = resolve(options.root, options.directory);
  createDirectoriesChecked(options.root, options.directory);
  const shards: Phase31ShardSummary[] = [];
  let totalRows = 0;
  let totalBytes = 0;
  let currentFd: number | null = null;
  let currentHash: Hash | null = null;
  let currentBytes = 0;
  let currentRows = 0;
  let currentFirstKey = '';
  let currentLastKey = '';
  let currentRelativePath = '';

  const closeCurrent = (): void => {
    if (currentFd === null) return;
    fsyncFd(currentFd, resolve(directory, currentRelativePath));
    closeSync(currentFd);
    currentFd = null;
    currentHash = null;
  };

  const openNext = (): void => {
    closeCurrent();
    currentRelativePath = `part-${String(shards.length).padStart(6, '0')}.jsonl`;
    currentFd = openCreateExclusiveNoFollow(resolve(directory, currentRelativePath));
    currentHash = createHash('sha256');
    currentBytes = 0;
    currentRows = 0;
    currentFirstKey = '';
    currentLastKey = '';
  };

  const write = (key: string, value: unknown): void => {
    const bytes = phase31CanonicalBytes(value);
    if (bytes.byteLength > maxRowBytes) {
      throw new Phase31ResourceError(
        'row-limit',
        `the row of the key ${key} carries ${bytes.byteLength} bytes instead of ${maxRowBytes}`,
      );
    }
    if (totalBytes + bytes.byteLength > maxTotalBytes) {
      throw new Phase31ResourceError(
        'disk-budget',
        `the stream would carry ${totalBytes + bytes.byteLength} bytes instead of ${maxTotalBytes}`,
      );
    }
    // The job wide accountant is charged BEFORE the row is written, so an exhausted budget
    // never leaves a half written shard behind.
    options.budget?.reserve(bytes.byteLength, `the row of the key ${key}`);
    if (currentFd === null) {
      openNext();
    }
    if (currentBytes > 0 && currentBytes + bytes.byteLength > maxShardBytes) {
      shards.push({
        relativePath: currentRelativePath,
        bytes: currentBytes,
        rows: currentRows,
        sha256: (currentHash as Hash).digest('hex'),
        firstKey: currentFirstKey,
        lastKey: currentLastKey,
      });
      openNext();
    }
    if (currentBytes === 0 && bytes.byteLength > maxShardBytes) {
      throw new Phase31ResourceError(
        'shard-limit',
        `the row of the key ${key} does not fit into an empty shard`,
      );
    }
    if (currentFd === null || currentHash === null) {
      throw new Phase31ContractError('shard', 'the shard writer is not open');
    }
    writeSync(currentFd, bytes, 0, bytes.byteLength, null);
    (currentHash as Hash).update(bytes);
    currentBytes += bytes.byteLength;
    currentRows += 1;
    totalRows += 1;
    totalBytes += bytes.byteLength;
    if (currentFirstKey === '') currentFirstKey = key;
    currentLastKey = key;
  };

  const finish = (): Phase31ShardIndex => {
    if (currentFd !== null) {
      shards.push({
        relativePath: currentRelativePath,
        bytes: currentBytes,
        rows: currentRows,
        sha256: (currentHash as Hash).digest('hex'),
        firstKey: currentFirstKey,
        lastKey: currentLastKey,
      });
      closeCurrent();
    }
    fsyncDirectory(directory);
    const index = {
      schemaVersion: 'phase31.shard-index.v1' as const,
      directory: options.directory,
      shardCount: shards.length,
      totalRows,
      totalBytes,
      shards,
    };
    return Object.freeze({ ...index, indexSha256: phase31CanonicalDigest(index) });
  };

  return Object.freeze({
    write,
    finish,
    state: () => ({ rows: totalRows, bytes: totalBytes }),
  });
}

/**
 * Read the index of one sharded stream back from the disk.
 *
 * The function recomputes the digest of every shard and it compares it with the index, so a
 * tampered shard is refused.
 */
export function phase31VerifyShardIndex(
  root: string,
  index: Phase31ShardIndex,
): readonly string[] {
  const failures: string[] = [];
  if (!/^[a-z][a-z0-9-]*$/u.test(index.directory)) {
    return ['the shard directory escapes its root'];
  }
  for (const [position, shard] of index.shards.entries()) {
    if (shard.relativePath !== `part-${String(position).padStart(6, '0')}.jsonl`) {
      failures.push('the shard path is not the canonical relative filename');
      continue;
    }
    const path = resolve(root, index.directory, shard.relativePath);
    try {
      const digest = phase31PhysicalFileSha256(path, PHASE31_MAX_SHARD_BYTES);
      if (digest !== shard.sha256) failures.push(`the shard ${shard.relativePath} carries another digest`);
      if (statSync(path).size !== shard.bytes) failures.push(`the shard ${shard.relativePath} carries another byte count`);
      let rows = 0;
      for (const _line of phase31BoundedLines(path, PHASE31_MAX_ROW_BYTES, PHASE31_MAX_SHARD_BYTES)) rows += 1;
      if (rows !== shard.rows) failures.push(`the shard ${shard.relativePath} carries another row count`);
    } catch (error) {
      if (error instanceof Phase31IoError) throw error;
      failures.push(`the shard ${shard.relativePath} is missing or unreadable`);
    }
  }
  return failures;
}

/** The relative path of the index of one sharded stream. */
export const PHASE31_SHARD_INDEX_NAME = 'shard-index.json';

/**
 * Write the index of one sharded stream next to its shards.
 */
export function phase31WriteShardIndex(
  root: string,
  directory: string,
  index: Phase31ShardIndex,
  budget?: Phase31DiskBudget,
): string {
  const path = resolve(root, directory, PHASE31_SHARD_INDEX_NAME);
  mkdirSync(resolve(path, '..'), { recursive: true });
  const fd = openCreateExclusiveNoFollow(path);
  try {
    const bytes = phase31CanonicalBytes(index);
    budget?.reserve(bytes.byteLength, `the shard index of ${directory}`);
    writeSync(fd, bytes, 0, bytes.byteLength, 0);
    fsyncFd(fd, path);
  } finally {
    closeSync(fd);
  }
  return path;
}
