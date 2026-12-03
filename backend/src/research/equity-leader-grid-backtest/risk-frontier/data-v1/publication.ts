/**
 * PHASE31-DATA-ADAPTER — the append-only publication and the read-only reading.
 *
 * The publication reuses the accepted ER0 primitives: the exclusive reservation, the
 * canonical payload tree hash, the canonical sums, the seal and the atomic same-device
 * rename. The shard stream itself is written by the streaming writer of this stage, because
 * the ER0 work-root builder materializes a whole file in memory and the JSONL shards must
 * never be loaded as one value.
 *
 * The reading is read only: it recomputes the digest of every published file, it compares
 * the payload file set with the frozen set and it never re-runs the producer.
 */

import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import {
  ElgEr0IdentityRow,
  identityRowOf,
  probeHardlinkSupport,
} from '../publication/fs-guard.js';
import {
  ELG_ER0_NON_PAYLOAD_FILE_NAMES,
  ElgEr0PayloadEntry,
  sha256SumsBytes,
  sortPayloadEntries,
} from '../publication/hash.js';
import {
  ElgEr0PublishResult,
  reserveAttempt,
} from '../publication/publish.js';
import {
  ElgEr0VerifyReport,
} from '../publication/verify.js';
import { phase31StreamPublishAttempt } from './streaming-publication.js';
import { phase31StreamVerifyPublishedAttempt } from './streaming-publication-verifier.js';
import { Phase31ContractError } from './contracts.js';
import { phase31PhysicalFileSha256 } from './io.js';

/** The refusal of a publication that is not trusted. */
export class Phase31PublicationError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`PUBLICATION_REJECTED ${rule}: ${detail}`);
    this.name = 'Phase31PublicationError';
  }
}

/** The outcome of one publication. */
export interface Phase31PublishOutcome {
  readonly status: 'PUBLISHED' | 'PARTIAL';
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly payloadFileCount: number;
  readonly hardlinkEnforced: boolean;
  readonly hardlinkLimitation: string;
  readonly detail: string;
}

/** A real filesystem durability block is an environment terminal, never implementation pass/fail. */
export function phase31PublicationExitCode(outcome: Pick<Phase31PublishOutcome, 'status'>): 0 | 2 {
  return outcome.status === 'PUBLISHED' ? 0 : 2;
}

/** The parameters of one publication. */
export interface Phase31PublishParameters {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly owner: string;
  /** the disposable work root that carries the payload files */
  readonly workRoot: string;
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  readonly reservedAt: string;
  readonly nonce: string;
}

/**
 * The physical digest of one file, read in blocks.
 *
 * The file is never materialized as one value: the digest of a JSONL shard of hundreds of
 * mebibytes is computed block by block.
 */
export function phase31FileDigestOf(path: string): string {
  return phase31PhysicalFileSha256(path);
}

/**
 * The payload entries of one work root.
 *
 * The entries are computed from the files that are actually on the disk, so the JSONL
 * shards are never materialized as a value. Every entry carries the PHYSICAL digest of its
 * file: the publication compares the digest of the copied file with it, so an entry
 * without a digest would make every publication fail.
 */
export function phase31PayloadEntries(workRoot: string): readonly ElgEr0PayloadEntry[] {
  const entries: ElgEr0PayloadEntry[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.isSymbolicLink()) throw new Phase31PublicationError('payload-symlink', absolute);
      if (stat.isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      if (!stat.isFile() || stat.nlink !== 1n) throw new Phase31PublicationError('payload-single-link', absolute);
      const row = identityRowOf(absolute, relativePath);
      entries.push({
        relativePath,
        byteLength: row.byteLength,
        fileSha256: phase31FileDigestOf(absolute),
      });
    }
  };
  walk(workRoot, '');
  return sortPayloadEntries(entries);
}

/**
 * Publish the candidate.
 *
 * The attempt is reserved exclusively and it is never reused. The publication never deletes
 * a partial artefact.
 */
export function phase31PublishCandidate(
  parameters: Phase31PublishParameters,
): Phase31PublishOutcome {
  const probe = probeHardlinkSupport(parameters.workRoot);
  const enforceSingleLink = probe.linkSupported && probe.linkCountReliable;
  reserveAttempt({
    runsRoot: parameters.runsRoot,
    stageId: parameters.stageId,
    attempt: parameters.attempt,
    implementationOwner: parameters.owner,
    reservedAt: parameters.reservedAt,
  });
  const entries = phase31PayloadEntries(parameters.workRoot);
  const identities: ElgEr0IdentityRow[] = [];
  for (const entry of entries) {
    identities.push(identityRowOf(resolve(parameters.workRoot, entry.relativePath), entry.relativePath));
  }
  const published: ElgEr0PublishResult = phase31StreamPublishAttempt({
    runsRoot: parameters.runsRoot,
    stageId: parameters.stageId,
    attempt: parameters.attempt,
    implementationOwner: parameters.owner,
    workRootBuild: {
      root: parameters.workRoot,
      entries,
      identities,
    },
    payloadFiles: [],
    boundInputHashes: parameters.boundInputHashes,
    packageBaselineSha256: parameters.packageBaselineSha256,
    nonce: parameters.nonce,
    reservedAt: parameters.reservedAt,
    hardlinkProbe: probe,
  });
  return {
    status: published.status,
    attemptRoot: published.attemptRoot,
    publishedPath: published.publishedPath,
    payloadTreeHash: published.payloadTreeHash,
    sha256SumsSha256: published.sha256SumsSha256,
    sealSha256: published.sealSha256,
    payloadFileCount: published.entries.length,
    hardlinkEnforced: enforceSingleLink,
    hardlinkLimitation: probe.detail,
    detail: published.detail,
  };
}

/** The outcome of the read-only reading. */
export interface Phase31ReadOutcome {
  readonly ok: boolean;
  readonly report: ElgEr0VerifyReport;
  readonly violations: readonly string[];
  readonly reportPath: string;
  readonly recomputedTreeHash: string;
}

/** The parameters of the read-only reading. */
export interface Phase31ReadParameters {
  readonly runsRoot: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly owner: string;
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly packageBaselineSha256: string;
  readonly hardlinkEnforced: boolean;
  readonly hardlinkLimitation: string;
  readonly expectedPayloadFiles: readonly string[];
  readonly reportPath: string;
}

/**
 * Read the published candidate, read only.
 *
 * The function recomputes the digest of every published file and it compares the payload
 * file set with the frozen set. It never deletes, never repairs and never re-runs the
 * producer.
 */
export function phase31VerifyPublishedCandidate(
  parameters: Phase31ReadParameters,
): Phase31ReadOutcome {
  const stageRoot = resolve(parameters.runsRoot, parameters.stageId);
  const report = phase31StreamVerifyPublishedAttempt({
    stageRoot,
    expectation: {
      stageId: parameters.stageId,
      attempt: parameters.attempt,
      implementationOwner: parameters.owner,
      boundInputHashes: parameters.boundInputHashes,
      packageBaselineSha256: parameters.packageBaselineSha256,
      enforceSingleLink: parameters.hardlinkEnforced,
      hardlinkLimitation: parameters.hardlinkLimitation,
    },
  });
  const violations: string[] = [];
  const publishedPath = report.publishedPath;
  if (report.ok && publishedPath !== null) {
    const observed: string[] = [];
    const walk = (directory: string, prefix: string): void => {
      for (const name of readdirSync(directory).sort()) {
        const absolute = resolve(directory, name);
        const relativePath = prefix === '' ? name : `${prefix}/${name}`;
        const stat = lstatSync(absolute, { bigint: true });
        if (stat.isSymbolicLink()) throw new Phase31PublicationError('payload-symlink', absolute);
        if (stat.isDirectory()) {
          walk(absolute, relativePath);
          continue;
        }
        if (relativePath === 'SHA256SUMS' || relativePath === 'candidate-seal.json') continue;
        observed.push(relativePath);
      }
    };
    walk(publishedPath, '');
    observed.sort();
    const expected = [...parameters.expectedPayloadFiles].sort();
    if (
      observed.length !== expected.length ||
      observed.some((name, index) => name !== expected[index])
    ) {
      violations.push(
        `the published payload carries [${observed.join(',')}] instead of the frozen file set`,
      );
    }
    // The sums of the publication cover the payload files only: the reservation, the sums
    // and the seal of the attempt are not payload files.
    const entries = phase31PayloadEntries(publishedPath).filter(
      (entry) =>
        !(ELG_ER0_NON_PAYLOAD_FILE_NAMES as readonly string[]).includes(entry.relativePath),
    );
    const sums = sha256SumsBytes(entries);
    const sumsPath = resolve(publishedPath, 'SHA256SUMS');
    let observedSums = '';
    try {
      observedSums = readFileSync(sumsPath, 'utf8');
    } catch {
      violations.push('the published payload carries no sums file');
    }
    if (observedSums !== '' && observedSums !== sums) {
      violations.push('the recomputed sums differ from the published sums');
    }
    for (const entry of entries) {
      // The digest of a published shard is computed in blocks: a file of 64 mebibytes is
      // never loaded as one value.
      const digest = phase31FileDigestOf(resolve(publishedPath, entry.relativePath));
      if (digest !== entry.fileSha256) {
        violations.push(`the published file ${entry.relativePath} drifted`);
      }
    }
  }
  const ok = report.ok && violations.length === 0;
  return {
    ok,
    report,
    violations,
    reportPath: parameters.reportPath,
    recomputedTreeHash: report.payloadTreeHash ?? '',
  };
}

/** The relative path of one file inside a root. */
export function phase31RelativePath(root: string, path: string): string {
  return relative(root, path).replace(/\\/gu, '/');
}

/** The refusal of a contract violation. */
export function phase31PublicationReject(rule: string, detail: string): never {
  throw new Phase31ContractError(rule, detail);
}
