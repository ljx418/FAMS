/**
 * Injectable read-only repository for the G1 research workspace.
 *
 * Only Node standard APIs (fs / crypto / path) are used: the workspace must load inside an
 * isolated process without a database, without the main application service and without a
 * research engine. Prisma is deliberately not imported anywhere in this module.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';

import {
  RESEARCH_HISTORY_INPUT_ALLOWLIST,
  RESEARCH_HISTORY_MAX_INPUT_BYTES,
  crossCheckInputManifest,
  resolveRepositoryRoot,
  type ResearchHistoryInputManifestCrossCheck,
  type ResearchHistoryInputRow,
} from './inputs.js';
import { ResearchHistoryError } from './contracts.js';

export type ResearchHistoryVerifiedFile = {
  name: string;
  bytes: Buffer;
  byteLength: number;
  sha256: string;
};

export interface ResearchHistoryRepository {
  /** Human readable root label; never an absolute filesystem path in API responses. */
  readonly rootLabel: string;
  list(): readonly ResearchHistoryInputRow[];
  crossCheck(): ResearchHistoryInputManifestCrossCheck;
  /** Reads and integrity-verifies one admitted input. Throws ResearchHistoryError on any violation. */
  readVerified(name: string): Promise<ResearchHistoryVerifiedFile>;
}

export type FileResearchHistoryRepositoryOptions = {
  /** Directory that holds the admitted display inputs (the `docs/g1-input` folder). */
  inputRoot: string;
  /** Repository root used for the accepted-manifest cross-check. */
  repositoryRoot?: string;
  /** Overrides the fixed allowlist; only used by tests that stage a deliberately damaged input. */
  allowlist?: readonly ResearchHistoryInputRow[];
};

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * File backed repository. Every read re-verifies byte length and sha256 against the fixed
 * allowlist, rejects symlinks and rejects any name that is not an exact allowlist entry.
 */
export class FileResearchHistoryRepository implements ResearchHistoryRepository {
  readonly rootLabel: string;
  private readonly inputRoot: string;
  private readonly repositoryRoot: string | null;
  private readonly allowlist: readonly ResearchHistoryInputRow[];
  private readonly verified = new Map<string, ResearchHistoryVerifiedFile>();

  constructor(options: FileResearchHistoryRepositoryOptions) {
    this.inputRoot = path.resolve(options.inputRoot);
    this.repositoryRoot = options.repositoryRoot ?? resolveRepositoryRoot(this.inputRoot) ?? null;
    this.allowlist = options.allowlist ?? RESEARCH_HISTORY_INPUT_ALLOWLIST;
    this.rootLabel = 'docs/g1-input';
    // The admitted input root itself must be a real directory, not a symbolic link: a link
    // could point the workspace at a different tree than the one the manifest describes.
    let rootStats;
    try {
      rootStats = fs.lstatSync(this.inputRoot);
    } catch {
      throw new ResearchHistoryError('INPUT_NOT_AVAILABLE', 404, `the admitted input root ${this.inputRoot} does not exist`);
    }
    if (rootStats.isSymbolicLink()) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `the admitted input root ${this.inputRoot} is a symbolic link and is refused`);
    }
    if (!rootStats.isDirectory()) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `the admitted input root ${this.inputRoot} is not a directory`);
    }
  }

  list(): readonly ResearchHistoryInputRow[] {
    return this.allowlist;
  }

  crossCheck(): ResearchHistoryInputManifestCrossCheck {
    if (!this.repositoryRoot) {
      return {
        status: 'unavailable',
        note: 'repository root could not be located; the embedded fixed allowlist still enforces byte length and sha256 for every admitted file',
        manifestPath: 'docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json',
      };
    }
    return crossCheckInputManifest(this.repositoryRoot);
  }

  async readVerified(name: string): Promise<ResearchHistoryVerifiedFile> {
    const row = this.allowlist.find((item) => item.name === name);
    if (!row) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `input ${String(name)} is not in the admitted display input allowlist`);
    }
    if (name !== path.basename(name) || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `input ${String(name)} is not a plain admitted file name`);
    }
    const cached = this.verified.get(name);
    if (cached) return cached;

    const absolute = path.join(this.inputRoot, name);
    if (path.dirname(path.resolve(absolute)) !== this.inputRoot) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `input ${name} escapes the admitted input root`);
    }
    let stats;
    try {
      stats = await fsPromises.lstat(absolute);
    } catch {
      throw new ResearchHistoryError('INPUT_NOT_AVAILABLE', 404, `admitted input ${name} is not available`);
    }
    if (stats.isSymbolicLink()) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `admitted input ${name} is a symbolic link`);
    }
    if (!stats.isFile()) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `admitted input ${name} is not a regular file`);
    }
    if (stats.size > RESEARCH_HISTORY_MAX_INPUT_BYTES) {
      throw new ResearchHistoryError('INPUT_TOO_LARGE', 413, `admitted input ${name} exceeds the admitted size ceiling`);
    }
    if (stats.size !== row.bytes) {
      throw new ResearchHistoryError('INPUT_INTEGRITY_INVALID', 409, `admitted input ${name} has ${stats.size} bytes, the accepted manifest records ${row.bytes}`);
    }
    const bytes = await fsPromises.readFile(absolute);
    if (bytes.byteLength !== row.bytes) {
      throw new ResearchHistoryError('INPUT_INTEGRITY_INVALID', 409, `admitted input ${name} changed size while reading`);
    }
    const digest = sha256(bytes);
    if (digest !== row.sha256) {
      throw new ResearchHistoryError('INPUT_INTEGRITY_INVALID', 409, `admitted input ${name} failed its sha256 check`);
    }
    const verified: ResearchHistoryVerifiedFile = { name, bytes, byteLength: bytes.byteLength, sha256: digest };
    this.verified.set(name, verified);
    return verified;
  }
}

/** In-memory repository used by deterministic tests that do not need the filesystem. */
export class MemoryResearchHistoryRepository implements ResearchHistoryRepository {
  readonly rootLabel = 'memory://g1-input';
  private readonly files = new Map<string, Buffer>();
  private readonly allowlist: readonly ResearchHistoryInputRow[];
  private readonly crossCheckStatus: ResearchHistoryInputManifestCrossCheck;

  constructor(files: Record<string, string | Buffer>, options?: {
    allowlist?: readonly ResearchHistoryInputRow[];
    crossCheck?: ResearchHistoryInputManifestCrossCheck;
  }) {
    this.allowlist = options?.allowlist ?? RESEARCH_HISTORY_INPUT_ALLOWLIST;
    this.crossCheckStatus = options?.crossCheck ?? { status: 'unavailable', note: 'in-memory repository', manifestPath: '' };
    for (const [name, value] of Object.entries(files)) {
      this.files.set(name, typeof value === 'string' ? Buffer.from(value, 'utf8') : value);
    }
  }

  list(): readonly ResearchHistoryInputRow[] {
    return this.allowlist;
  }

  crossCheck(): ResearchHistoryInputManifestCrossCheck {
    return this.crossCheckStatus;
  }

  async readVerified(name: string): Promise<ResearchHistoryVerifiedFile> {
    const row = this.allowlist.find((item) => item.name === name);
    if (!row) {
      throw new ResearchHistoryError('PATH_REJECTED', 404, `input ${String(name)} is not in the admitted display input allowlist`);
    }
    const bytes = this.files.get(name);
    if (!bytes) {
      throw new ResearchHistoryError('INPUT_NOT_AVAILABLE', 404, `admitted input ${name} is not available`);
    }
    if (bytes.byteLength !== row.bytes) {
      throw new ResearchHistoryError('INPUT_INTEGRITY_INVALID', 409, `admitted input ${name} has ${bytes.byteLength} bytes, the accepted manifest records ${row.bytes}`);
    }
    const digest = sha256(bytes);
    if (digest !== row.sha256) {
      throw new ResearchHistoryError('INPUT_INTEGRITY_INVALID', 409, `admitted input ${name} failed its sha256 check`);
    }
    return { name, bytes, byteLength: bytes.byteLength, sha256: digest };
  }
}
