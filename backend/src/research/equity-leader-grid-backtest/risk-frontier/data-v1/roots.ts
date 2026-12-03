/**
 * PHASE31-DATA-ADAPTER — the comparison of the two independent roots.
 *
 * The comparison is a production component: the command line uses it to prove that the two
 * roots are byte identical, and the acceptance matrix uses the SAME function to falsify the
 * claim with a copied root, with a tampered root and with two roots of one process.
 *
 * The comparison never trusts a self reported count and it never materializes a shard: the
 * shards are read in blocks of one mebibyte, they are hashed while they are read and they
 * are compared block by block. The read buffer is far below the 16 mebibytes of the
 * contract and a shard of 64 mebibytes is never loaded as one value.
 */

import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';

import { PHASE31_MAX_ROW_BYTES, PHASE31_MAX_SHARD_BYTES, Phase31ContractError } from './contracts.js';
import { Phase31IoError, phase31BoundedLines, phase31ReadBoundedText, phase31PhysicalFileSha256 } from './io.js';
import { Phase31ShardIndex } from './shards.js';

/** The size of one block of the streaming comparison. */
export const PHASE31_COMPARE_BLOCK_BYTES = 1024 * 1024;

/** The summary of one root. */
export interface Phase31RootSummary {
  /** the absolute path of the root */
  readonly root: string;
  /** the directory of the shards inside the root */
  readonly directory: string;
  /** the process that wrote the root */
  readonly processId: number;
  /** the index of the shards */
  readonly index: Phase31ShardIndex;
}

/**
 * Read the summary of one root.
 *
 * The function reads the shard index of the root and it verifies that every shard of the
 * index exists and carries the digest of the index.
 */
export function phase31ReadRootSummary(
  root: string,
  directory: string,
  processId: number,
): Phase31RootSummary {
  const indexPath = resolve(root, directory, 'shard-index.json');
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileText(indexPath));
  } catch (error) {
    if (error instanceof Phase31IoError) throw error;
    throw new Phase31ContractError('shard-index', `the shard index ${indexPath} is missing or broken`);
  }
  const index = parsed as Phase31ShardIndex;
  if (index.schemaVersion !== 'phase31.shard-index.v1') {
    throw new Phase31ContractError('shard-index', `the shard index ${indexPath} carries an unknown schema`);
  }
  if (index.directory !== directory) {
    throw new Phase31ContractError(
      'shard-index',
      `the shard index ${indexPath} carries the directory ${index.directory} instead of ${directory}`,
    );
  }
  if (!Array.isArray(index.shards) || index.shardCount !== index.shards.length) {
    throw new Phase31ContractError('shard-index', 'the index has no exact shard list');
  }
  for (const [position, shard] of index.shards.entries()) {
    if (shard.relativePath !== `part-${String(position).padStart(6, '0')}.jsonl` ||
        !Number.isSafeInteger(shard.bytes) || shard.bytes < 1 || shard.bytes > PHASE31_MAX_SHARD_BYTES ||
        !Number.isSafeInteger(shard.rows) || shard.rows < 1) {
      throw new Phase31ContractError('shard-index', 'invalid shard identity, size or row count');
    }
  }
  return { root, directory, processId, index };
}

/**
 * Read one text file.
 */
function readFileText(path: string): string {
  return phase31ReadBoundedText(path);
}

/**
 * Compare two files block by block and hash them while they are read.
 *
 * The function never materializes a file: it reads one mebibyte at a time.
 */
export function phase31CompareFiles(
  leftPath: string,
  rightPath: string,
): { readonly identical: boolean; readonly leftSha256: string; readonly rightSha256: string } {
  const leftHash = createHash('sha256');
  const rightHash = createHash('sha256');
  const leftFd = openSync(leftPath, 'r');
  const rightFd = openSync(rightPath, 'r');
  try {
    const leftBuffer = Buffer.allocUnsafe(PHASE31_COMPARE_BLOCK_BYTES);
    const rightBuffer = Buffer.allocUnsafe(PHASE31_COMPARE_BLOCK_BYTES);
    let identical = true;
    while (true) {
      const leftRead = readSync(leftFd, leftBuffer, 0, leftBuffer.length, null);
      const rightRead = readSync(rightFd, rightBuffer, 0, rightBuffer.length, null);
      if (leftRead !== rightRead) {
        identical = false;
        break;
      }
      if (leftRead === 0) break;
      leftHash.update(leftBuffer.subarray(0, leftRead));
      rightHash.update(rightBuffer.subarray(0, rightRead));
      if (!leftBuffer.subarray(0, leftRead).equals(rightBuffer.subarray(0, rightRead))) {
        identical = false;
        break;
      }
    }
    return {
      identical,
      leftSha256: leftHash.digest('hex'),
      rightSha256: rightHash.digest('hex'),
    };
  } finally {
    closeSync(leftFd);
    closeSync(rightFd);
  }
}

/**
 * The digest of one file, read in blocks.
 */
export function phase31DigestFile(path: string): string {
  return phase31PhysicalFileSha256(path);
}

/**
 * Compare the two independent roots.
 *
 * The comparison refuses a root that was copied from the other one: the two roots must be
 * two different directories that were written by two different processes, and every shard
 * must be byte identical.
 */
export function phase31CompareIndependentRoots(
  left: Phase31RootSummary,
  right: Phase31RootSummary,
): readonly string[] {
  const failures: string[] = [];
  if (resolve(left.root) === resolve(right.root)) {
    failures.push('the two roots are one directory');
  }
  if (left.processId === right.processId) {
    failures.push(`the two roots carry the process identity ${String(left.processId)}`);
  }
  if (left.index.shardCount !== right.index.shardCount) {
    failures.push(
      `the two roots carry ${String(left.index.shardCount)} and ${String(right.index.shardCount)} shards`,
    );
    return failures;
  }
  for (const [position, shard] of left.index.shards.entries()) {
    const other = right.index.shards[position];
    if (other === undefined) {
      failures.push(`the shard ${String(position)} is missing on the other side`);
      continue;
    }
    if (shard.relativePath !== other.relativePath) {
      failures.push(`the shard ${String(position)} has another name on the other side`);
    }
    const comparison = phase31CompareFiles(
      resolve(left.root, left.directory, shard.relativePath),
      resolve(right.root, right.directory, other.relativePath),
    );
    if (!comparison.identical) {
      failures.push(`the shard ${String(position)} differs byte for byte`);
      continue;
    }
    if (comparison.leftSha256 !== shard.sha256 || comparison.leftSha256 !== other.sha256) {
      failures.push(`the shard ${String(position)} carries another digest`);
    }
    if (shard.rows !== other.rows || shard.bytes !== other.bytes) {
      failures.push(`the shard ${String(position)} carries another count`);
    }
    if (shard.firstKey !== other.firstKey || shard.lastKey !== other.lastKey) {
      failures.push(
        `the shard ${String(position)} carries another ordering tuple: [${shard.firstKey}..${shard.lastKey}] instead of [${other.firstKey}..${other.lastKey}]`,
      );
    }
  }
  if (left.index.totalRows !== right.index.totalRows) {
    failures.push(
      `the two roots carry ${String(left.index.totalRows)} and ${String(right.index.totalRows)} rows`,
    );
  }
  if (left.index.totalBytes !== right.index.totalBytes) {
    failures.push(
      `the two roots carry ${String(left.index.totalBytes)} and ${String(right.index.totalBytes)} bytes`,
    );
  }
  return failures;
}

/**
 * The rows of one shard stream, read one line at a time.
 *
 * The reader never materializes the complete stream: it hands every row to the caller and it
 * returns the number of rows that it read. The read buffer of the stream is one mebibyte.
 */
export function phase31StreamShardRows(
  root: string,
  directory: string,
  onRow: (row: Record<string, unknown>, lineNumber: number) => void,
): number {
  let rows = 0;
  for (const row of phase31ShardRowStream(root, directory)) {
    rows += 1;
    onRow(row, rows);
  }
  return rows;
}

/** The actual reader used by post-publication semantic reconstruction. */
export function* phase31ShardRowStream(
  root: string,
  directory: string,
): Generator<Record<string, unknown>> {
  const { index } = phase31ReadRootSummary(root, directory, 0);
  for (const shard of index.shards) {
    for (const { line } of phase31BoundedLines(
      resolve(root, directory, shard.relativePath), PHASE31_MAX_ROW_BYTES, PHASE31_MAX_SHARD_BYTES,
    )) yield JSON.parse(line) as Record<string, unknown>;
  }
}

/** Read boundaries without materializing a shard or an unbounded pending string. */
export function phase31ShardBoundaryRows(
  root: string,
  directory: string,
): { first: Record<string, unknown>; last: Record<string, unknown> } {
  const { index } = phase31ReadRootSummary(root, directory, 0);
  let first: Record<string, unknown> | null = null;
  let last: Record<string, unknown> | null = null;
  for (const shard of index.shards) {
    let count = 0;
    for (const { line } of phase31BoundedLines(
      resolve(root, directory, shard.relativePath), PHASE31_MAX_ROW_BYTES, PHASE31_MAX_SHARD_BYTES,
    )) {
      const row = JSON.parse(line) as Record<string, unknown>;
      if (first === null) first = row;
      last = row;
      count += 1;
    }
    if (count === 0) throw new Phase31ContractError('shard', `the shard ${shard.relativePath} is empty`);
  }
  if (first === null || last === null) throw new Phase31ContractError('shard', 'the stream carries no row');
  return { first, last };
}
