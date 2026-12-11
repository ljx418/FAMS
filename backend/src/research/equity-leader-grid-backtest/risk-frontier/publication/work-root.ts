/**
 * ELG-ER0 — the disposable work roots.
 *
 * The work root is DISPOSABLE and SEPARATE from the published runs. It is built under an
 * absolute `work/ELG-ER0/<nonce>/` directory and never under `runs/`.
 *
 * The candidate is built TWICE, in two independent absolute roots, and the two roots must
 * produce BYTE-IDENTICAL payload files. Paths, timestamps, process ids, inodes and the
 * nonce are seal metadata and are excluded from the payload equality.
 *
 * Every payload file is written through ONE exclusive no-follow descriptor: the bytes are
 * written, fsynced and read back for the hash through that same descriptor. The identity
 * row is taken from `fstat` on that descriptor, so the row and the bytes cannot disagree.
 */

import { closeSync, fstatSync, lstatSync, mkdirSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { relative, resolve } from 'node:path';

import { canonicalFileDigest, canonicalJson } from '../contract/canonical.js';
import { ElgEr0PayloadFile } from '../contract/payload.js';
import {
  ElgEr0IdentityRow,
  canonicalDecimal,
  createDirectoriesChecked,
  fsyncFd,
  openCreateExclusiveNoFollow,
  readAllFromFd,
} from './fs-guard.js';
import { ElgEr0PayloadEntry, payloadTreeHash, sortPayloadEntries } from './hash.js';

/** The result of building one work root. */
export interface ElgEr0WorkRootBuild {
  readonly root: string;
  readonly entries: readonly ElgEr0PayloadEntry[];
  readonly identities: readonly ElgEr0IdentityRow[];
}

/** The comparison of the two independent work roots. */
export interface ElgEr0DualRootComparison {
  readonly rootA: string;
  readonly rootB: string;
  readonly fileCount: number;
  readonly identical: boolean;
  readonly differingFiles: readonly string[];
  readonly onlyInRootA: readonly string[];
  readonly onlyInRootB: readonly string[];
  readonly payloadTreeHash: string;
}

/**
 * Write one payload file exclusively and return its identity row.
 *
 * The row is taken from the descriptor that wrote the bytes, and the hash is read back
 * through that same descriptor.
 */
function writePayloadFileExclusive(
  root: string,
  relativePath: string,
  value: unknown,
): ElgEr0IdentityRow {
  const absolute = resolve(root, relativePath);
  const parentRelative = relative(root, resolve(absolute, '..')).replace(/\\/gu, '/');
  createDirectoriesChecked(root, parentRelative === '' ? '.' : parentRelative);
  const bytes = Buffer.from(`${canonicalJson(value)}\n`, 'utf8');
  const fd = openCreateExclusiveNoFollow(absolute);
  try {
    writeSync(fd, bytes, 0, bytes.length, 0);
    fsyncFd(fd, absolute);
    const stat = fstatSync(fd, { bigint: true });
    const readBack = readAllFromFd(fd, Number(stat.size));
    if (readBack.length !== bytes.length) {
      throw new Error(`the read-back of ${relativePath} carries ${readBack.length} bytes instead of ${bytes.length}`);
    }
    const fileSha256 = createHash('sha256').update(readBack).digest('hex');
    const expected = canonicalFileDigest(value);
    if (fileSha256 !== expected) {
      throw new Error(`the read-back digest of ${relativePath} is ${fileSha256} instead of ${expected}`);
    }
    return {
      relativePath,
      device: canonicalDecimal(stat.dev),
      inode: canonicalDecimal(stat.ino),
      byteLength: Number(stat.size),
      nlink: Number(stat.nlink),
      fileSha256,
    };
  } finally {
    closeSync(fd);
  }
}

/**
 * The payload entries of a payload file list, computed IN MEMORY.
 *
 * The byte length and the digest of a canonical payload file are known before it is
 * written, so the payload tree hash can be computed before any byte reaches the disk.
 */
export function payloadEntriesOf(payloadFiles: readonly ElgEr0PayloadFile[]): ElgEr0PayloadEntry[] {
  return sortPayloadEntries(
    payloadFiles.map((file) => {
      const bytes = `${canonicalJson(file.value)}\n`;
      return {
        relativePath: file.relativePath,
        byteLength: Buffer.byteLength(bytes, 'utf8'),
        fileSha256: canonicalFileDigest(file.value),
      };
    }),
  );
}

/** Build one work root from the payload files and return its entries and identity rows. */
export function buildWorkRoot(
  root: string,
  payloadFiles: readonly ElgEr0PayloadFile[],
  options: { enforceSingleLink: boolean },
): ElgEr0WorkRootBuild {
  mkdirSync(root, { recursive: true });
  const entries: ElgEr0PayloadEntry[] = [];
  const identities: ElgEr0IdentityRow[] = [];
  for (const file of payloadFiles) {
    const row = writePayloadFileExclusive(root, file.relativePath, file.value);
    if (options.enforceSingleLink && row.nlink !== 1) {
      throw new Error(`the payload file ${file.relativePath} carries ${row.nlink} links`);
    }
    identities.push(row);
    entries.push({
      relativePath: row.relativePath,
      byteLength: row.byteLength,
      fileSha256: row.fileSha256,
    });
  }
  return { root, entries: sortPayloadEntries(entries), identities };
}

/** Compare the two independent work roots. */
export function compareWorkRoots(
  rootA: ElgEr0WorkRootBuild,
  rootB: ElgEr0WorkRootBuild,
): ElgEr0DualRootComparison {
  const mapA = new Map(rootA.entries.map((entry) => [entry.relativePath, entry.fileSha256]));
  const mapB = new Map(rootB.entries.map((entry) => [entry.relativePath, entry.fileSha256]));
  const pathsA = [...mapA.keys()].sort();
  const pathsB = [...mapB.keys()].sort();
  const differingFiles = pathsA.filter((path) => mapB.has(path) && mapB.get(path) !== mapA.get(path));
  const onlyInRootA = pathsA.filter((path) => !mapB.has(path));
  const onlyInRootB = pathsB.filter((path) => !mapA.has(path));
  const identical = differingFiles.length === 0 && onlyInRootA.length === 0 && onlyInRootB.length === 0;
  return {
    rootA: rootA.root,
    rootB: rootB.root,
    fileCount: pathsA.length,
    identical,
    differingFiles,
    onlyInRootA,
    onlyInRootB,
    payloadTreeHash: payloadTreeHash(rootA.entries),
  };
}

/** The identity row of a path, read with `lstat` in the BigInt domain. */
export function identityRowOfPath(path: string, relativePath: string): ElgEr0IdentityRow {
  const stat = lstatSync(path, { bigint: true });
  return {
    relativePath,
    device: canonicalDecimal(stat.dev),
    inode: canonicalDecimal(stat.ino),
    byteLength: Number(stat.size),
    nlink: Number(stat.nlink),
    fileSha256: '',
  };
}
