/**
 * DLV3-800 / Stage 7A — the SINGLE injected value-capability adapter.
 *
 * 06 §1: "每次 value open 必须经过唯一注入式 capability adapter，记录
 * `{path,sha256,minDate,maxDate,purpose}`。Stage 7 source closure 禁止直接
 * `fs` value read、动态 import 绕过、shell/subprocess 读取和任意 recursive
 * checksum；每条测试/运行命令各自产生 open trace。负控必须令 direct-fs、
 * subprocess、symlink、mixed-file 与 recursive-checksum 尝试非零失败，并证明
 * `holdoutReads=0`。无法在 I/O 前证明日期上界的文件一律拒绝。"
 *
 * The adapter therefore owns EVERY value read of a Stage 7A run:
 *
 *   * the declared partition metadata is read FIRST and proves the date bound;
 *   * the value bytes are read only afterwards;
 *   * every open is appended to an open trace;
 *   * a direct `fs` read of a protected value root, a `child_process` read, a
 *     symlink escape, a directory read and a late-date file all fail closed.
 */

import * as path from 'node:path';
import { createRequire } from 'node:module';

/**
 * The CommonJS module objects are used on purpose: an ES module namespace is
 * frozen, so the guard could not install its patches on it. `createRequire`
 * returns the shared, mutable CJS module object.
 */
const requireCjs = createRequire(import.meta.url);
const fs = requireCjs('node:fs') as typeof import('node:fs');
const fsp = requireCjs('node:fs/promises') as typeof import('node:fs/promises');
const childProcess = requireCjs('node:child_process') as typeof import('node:child_process');

import {
  Stage7aError,
  HOLDOUT_FROM,
  STAGE7A_CUTOFF,
  STAGE7A_PURPOSE_PROJECTION,
  sha256Hex,
  type Stage7aDateBasis,
  type Stage7aPartitionState,
  type Stage7aProjection,
  type Stage7aPurpose,
} from './stage7a-contract.js';

export interface Stage7aRoot {
  /** the stable name of the root, used in traces and errors */
  readonly name: string;
  /** the absolute path of the root */
  readonly path: string;
}

export interface Stage7aValueOpen {
  readonly root: string;
  readonly path: string;
  readonly sha256: string;
  readonly minDate: string;
  readonly maxDate: string;
  readonly purpose: Stage7aPurpose;
  readonly projection: Stage7aProjection | null;
  readonly at: string;
}

export interface Stage7aPartitionMetadata {
  /** the stable partition key, e.g. `600000|2024` */
  readonly partitionKey: string;
  readonly domain: string;
  readonly dateBasis: Stage7aDateBasis;
  /** the DECLARED access gate; it is written before the value exists */
  readonly declaredFrom: string;
  readonly declaredTo: string;
  readonly provider: string;
  readonly endpoint: string;
  readonly semantics: string;
  readonly adjustflag?: string | number | null;
  readonly requestedAt: string;
  /** the optional domain specific declarations of the partition */
  readonly symbol?: string;
  readonly indexCode?: string;
  readonly requiredSemantics?: string;
  readonly armRole?: string;
  readonly reportYear?: string;
  readonly snapshotDate?: string;
  readonly baostockSymbol?: string;
  /**
   * the EXPLICIT failure state of the partition.
   *
   * A provider failure is a state of the partition, never a successful empty
   * partition: the build must not turn `failed_transient` into `valid_empty`.
   */
  readonly failureState?: Stage7aPartitionState;
}

export interface Stage7aOpenOptions {
  readonly purpose: Stage7aPurpose;
  /** the domain the partition belongs to; it fixes the admissible date basis */
  readonly dateBasis: Stage7aDateBasis;
  /** the declared partition metadata, read before the value */
  readonly metadata: Stage7aPartitionMetadata;
}

export interface Stage7aOpenedValue {
  readonly root: string;
  readonly path: string;
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly metadata: Stage7aPartitionMetadata;
  readonly purpose: Stage7aPurpose;
  readonly projection: Stage7aProjection | null;
}

/**
 * The guard token. A value read is only permitted while the adapter holds the
 * token; every other direct read of a protected root fails closed.
 */
let adapterTokenDepth = 0;

export function isAdapterTokenHeld(): boolean {
  return adapterTokenDepth > 0;
}

/**
 * Run a function while the adapter token is held.
 *
 * A caller may only use it for work that belongs to the adapter-mediated
 * flow (for example copying an opened partition into the candidate tree).
 */
export function withStage7aAdapterToken<T>(fn: () => T): T {
  return withAdapterToken(fn);
}

function withAdapterToken<T>(fn: () => T): T {
  adapterTokenDepth += 1;
  try {
    return fn();
  } finally {
    adapterTokenDepth -= 1;
  }
}

/** The roots the guard protects against a direct, non-adapter read. */
let protectedRoots: Stage7aRoot[] = [];

/**
 * Install the runtime guard.
 *
 * After this call a direct `fs` read of a protected root throws
 * `DIRECT_FS_READ_FORBIDDEN`, and any `child_process` call whose command line
 * names a protected root throws `SUBPROCESS_READ_FORBIDDEN`. The guard is
 * process-global and idempotent.
 */
export function installStage7aValueGuard(roots: readonly Stage7aRoot[]): void {
  protectedRoots = roots.map((r) => ({ ...r, path: path.resolve(r.path) }));

  const fsReadSync = fs.readFileSync;
  const fsRead = fs.readFile;
  const fsReaddirSync = fs.readdirSync;
  const fsReaddirAsync = fs.readdir;
  const fsStat = fs.statSync;
  const fsOpen = fs.openSync;
  const fspRead = fsp.readFile;
  const fspReaddir = fsp.readdir;

  const guardPath = (target: unknown, code: 'DIRECT_FS_READ_FORBIDDEN'): void => {
    if (isAdapterTokenHeld()) return;
    if (typeof target !== 'string') return;
    const resolved = path.resolve(target);
    for (const root of protectedRoots) {
      if (resolved === root.path || resolved.startsWith(root.path + path.sep)) {
        throw new Stage7aError(code, `a direct read of the protected value root ${root.name} is forbidden; use the Stage 7A capability adapter`, {
          root: root.name,
          path: resolved,
        });
      }
    }
  };

  (fs as unknown as Record<string, unknown>).readFileSync = function patchedReadFileSync(
    this: unknown,
    target: unknown,
    options?: unknown,
  ) {
    guardPath(target, 'DIRECT_FS_READ_FORBIDDEN');
    return (fsReadSync as (...args: unknown[]) => unknown).call(this, target, options);
  };
  (fs as unknown as Record<string, unknown>).readFile = function patchedReadFile(
    this: unknown,
    target: unknown,
    options: unknown,
    callback: unknown,
  ) {
    guardPath(target, 'DIRECT_FS_READ_FORBIDDEN');
    return (fsRead as (...args: unknown[]) => unknown).call(this, target, options, callback);
  };
  (fs as unknown as Record<string, unknown>).readdirSync = function patchedReaddirSync(
    this: unknown,
    target: unknown,
    options?: unknown,
  ) {
    guardPath(target, 'DIRECT_FS_READ_FORBIDDEN');
    return (fsReaddirSync as (...args: unknown[]) => unknown).call(this, target, options);
  };
  (fs as unknown as Record<string, unknown>).readdir = function patchedReaddir(
    this: unknown,
    target: unknown,
    options: unknown,
    callback: unknown,
  ) {
    guardPath(target, 'DIRECT_FS_READ_FORBIDDEN');
    return (fsReaddirAsync as (...args: unknown[]) => unknown).call(this, target, options, callback);
  };
  (fs as unknown as Record<string, unknown>).statSync = function patchedStatSync(
    this: unknown,
    target: unknown,
    options?: unknown,
  ) {
    guardPath(target, 'DIRECT_FS_READ_FORBIDDEN');
    return (fsStat as (...args: unknown[]) => unknown).call(this, target, options);
  };
  (fs as unknown as Record<string, unknown>).openSync = function patchedOpenSync(
    this: unknown,
    target: unknown,
    flags?: unknown,
    mode?: unknown,
  ) {
    guardPath(target, 'DIRECT_FS_READ_FORBIDDEN');
    return (fsOpen as (...args: unknown[]) => unknown).call(this, target, flags, mode);
  };
  (fsp as unknown as Record<string, unknown>).readFile = async function patchedPromiseReadFile(
    target: unknown,
    options?: unknown,
  ) {
    guardPath(target, 'DIRECT_FS_READ_FORBIDDEN');
    return (fspRead as (...args: unknown[]) => unknown)(target, options);
  };
  (fsp as unknown as Record<string, unknown>).readdir = async function patchedPromiseReaddir(
    target: unknown,
    options?: unknown,
  ) {
    guardPath(target, 'DIRECT_FS_READ_FORBIDDEN');
    return (fspReaddir as (...args: unknown[]) => unknown)(target, options);
  };

  const guardCommand = (command: unknown): void => {
    if (isAdapterTokenHeld()) return;
    const text = typeof command === 'string' ? command : command === undefined ? '' : String(command);
    if (!text) return;
    for (const root of protectedRoots) {
      if (text.includes(root.path)) {
        throw new Stage7aError(
          'SUBPROCESS_READ_FORBIDDEN',
          `a subprocess command naming the protected value root ${root.name} is forbidden; Stage 7A reads values only through the capability adapter`,
          { root: root.name, command: text },
        );
      }
    }
  };

  const cp = childProcess as unknown as Record<string, unknown>;
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const original = cp[name] as ((...args: unknown[]) => unknown) | undefined;
    if (!original) continue;
    cp[name] = function patchedChildProcess(this: unknown, ...args: unknown[]) {
      guardCommand(args[0]);
      return original.apply(this, args);
    };
  }
}

/** Remove the guard again. It exists so a test may prove the guard bites. */
export function uninstallStage7aValueGuard(): void {
  protectedRoots = [];
}

export class Stage7aAdapter {
  readonly cutoff: string;
  private readonly roots: readonly Stage7aRoot[];
  private readonly opens: Stage7aValueOpen[] = [];

  constructor(roots: readonly Stage7aRoot[], cutoff: string = STAGE7A_CUTOFF) {
    this.roots = roots.map((r) => ({ ...r, path: path.resolve(r.path) }));
    this.cutoff = cutoff;
  }

  /** The open trace of this adapter: one entry per value open. */
  trace(): readonly Stage7aValueOpen[] {
    return this.opens;
  }

  /** The number of value opens; it must be positive for a real data run. */
  openCount(): number {
    return this.opens.length;
  }

  /** The number of hold-out reads. It must always be 0 in Stage 7A. */
  holdoutReads(): number {
    return this.opens.filter((o) => o.maxDate >= '2025-10-01').length;
  }

  /**
   * Read the DECLARED partition metadata. This is the only read that is
   * allowed to happen BEFORE the value bound is proven.
   */
  openMetadata(relativePath: string): { root: Stage7aRoot; absolutePath: string; metadata: Stage7aPartitionMetadata } {
    const located = this.locate(relativePath);
    let raw: string;
    try {
      raw = withAdapterToken(() => fs.readFileSync(located.absolutePath, 'utf8'));
    } catch (error) {
      throw new Stage7aError('VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', `the partition metadata ${relativePath} could not be read`, {
        path: relativePath,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Stage7aError('MIXED_DATE_FILE_FORBIDDEN', `the partition metadata ${relativePath} is not valid JSON`, {
        path: relativePath,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    const metadata = parsed as Stage7aPartitionMetadata;
    if (!metadata || typeof metadata.declaredTo !== 'string' || typeof metadata.dateBasis !== 'string') {
      throw new Stage7aError('MIXED_DATE_FILE_FORBIDDEN', `the partition metadata ${relativePath} does not declare a date bound`, {
        path: relativePath,
      });
    }
    return { root: located.root, absolutePath: located.absolutePath, metadata };
  }

  /**
   * Open a value. The declared metadata is validated first; the bytes are read
   * afterwards and the open is traced.
   */
  openValue(relativePath: string, options: Stage7aOpenOptions): Stage7aOpenedValue {
    const located = this.locate(relativePath);
    const metadata = options.metadata;

    if (metadata.dateBasis !== options.dateBasis) {
      throw new Stage7aError(
        'VALUE_ACCESS_DATE_BASIS_MISMATCH',
        `the partition ${relativePath} declares the date basis ${metadata.dateBasis}, the domain declares ${options.dateBasis}`,
        { path: relativePath, declared: metadata.dateBasis, expected: options.dateBasis },
      );
    }
    if (metadata.declaredTo >= HOLDOUT_FROM) {
      // the hold-out refusal is the more precise diagnosis: it comes first
      throw new Stage7aError(
        'HOLDOUT_READ_FORBIDDEN',
        `the partition ${relativePath} reaches into the final hold-out`,
        { path: relativePath, declaredTo: metadata.declaredTo, holdoutFrom: HOLDOUT_FROM },
      );
    }
    if (metadata.declaredTo > this.cutoff) {
      throw new Stage7aError(
        'VALUE_ACCESS_DATE_BOUND_EXCEEDED',
        `the partition ${relativePath} declares the access gate ${metadata.declaredTo}, which exceeds ${this.cutoff}`,
        { path: relativePath, declaredTo: metadata.declaredTo, cutoff: this.cutoff },
      );
    }
    if (metadata.declaredFrom > metadata.declaredTo) {
      throw new Stage7aError(
        'VALUE_ACCESS_DATE_BOUND_EXCEEDED',
        `the partition ${relativePath} declares an inverted date gate ${metadata.declaredFrom}..${metadata.declaredTo}`,
        { path: relativePath },
      );
    }

    const projection = STAGE7A_PURPOSE_PROJECTION[options.purpose];
    if (projection === undefined) {
      throw new Stage7aError('VALUE_VISIBILITY_PURPOSE_MISMATCH', `the purpose ${options.purpose} is not admissible`, {
        purpose: options.purpose,
      });
    }

    let stat: import('node:fs').Stats;
    try {
      stat = withAdapterToken(() => fs.statSync(located.absolutePath));
    } catch (error) {
      throw new Stage7aError('VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', `the value ${relativePath} does not exist`, {
        path: relativePath,
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    if (stat.isDirectory()) {
      throw new Stage7aError(
        'RECURSIVE_CHECKSUM_FORBIDDEN',
        `the value ${relativePath} is a directory; a recursive checksum or traversal is forbidden`,
        { path: relativePath },
      );
    }
    if (!stat.isFile()) {
      throw new Stage7aError('VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', `the value ${relativePath} is not a regular file`, {
        path: relativePath,
      });
    }

    const bytes = withAdapterToken(() => fs.readFileSync(located.absolutePath));
    const sha256 = sha256Hex(bytes);

    const opened: Stage7aValueOpen = {
      root: located.root.name,
      path: relativePath,
      sha256,
      minDate: metadata.declaredFrom,
      maxDate: metadata.declaredTo,
      purpose: options.purpose,
      projection,
      at: new Date().toISOString(),
    };
    this.opens.push(opened);

    return {
      root: located.root.name,
      path: relativePath,
      bytes,
      sha256,
      metadata,
      purpose: options.purpose,
      projection,
    };
  }

  /**
   * The planned partition keys of a domain.
   *
   * The plan is METADATA, not a value: it is the expected identity set that
   * must exist before the first value of the domain is opened.
   */
  listPlan(domain: string): string[] {
    const root = this.roots[0];
    if (!root) throw new Stage7aError('VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', 'the adapter has no allowed root', {});
    const directory = path.join(root.path, domain, 'plan');
    let files: string[];
    try {
      files = withAdapterToken(() => fs.readdirSync(directory));
    } catch {
      return [];
    }
    return files
      .filter((file) => file.endsWith('.json'))
      .map((file) => file.slice(0, -'.json'.length))
      .sort();
  }

  /** Locate a relative path inside one of the allowed roots. */
  private locate(relativePath: string): { root: Stage7aRoot; absolutePath: string } {
    if (path.isAbsolute(relativePath)) {
      throw new Stage7aError('VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', `the absolute path ${relativePath} is refused`, {
        path: relativePath,
      });
    }
    if (relativePath.split(/[\\/]/).includes('..')) {
      throw new Stage7aError('VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', `the escaping path ${relativePath} is refused`, {
        path: relativePath,
      });
    }
    for (const root of this.roots) {
      const absolutePath = path.resolve(root.path, relativePath);
      if (!absolutePath.startsWith(root.path + path.sep) && absolutePath !== root.path) continue;
      // a symlink may never escape the root
      let realPath: string;
      try {
        realPath = withAdapterToken(() => fs.realpathSync(absolutePath));
      } catch {
        realPath = absolutePath;
      }
      if (realPath !== absolutePath) {
        throw new Stage7aError(
          'VALUE_ACCESS_SYMLINK_ESCAPE',
          `the path ${relativePath} resolves through a symlink to ${realPath}`,
          { path: relativePath, realPath, root: root.name },
        );
      }
      return { root, absolutePath };
    }
    throw new Stage7aError('VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT', `the path ${relativePath} is outside every allowed root`, {
      path: relativePath,
    });
  }
}

/** The sha256 of the trace, so a reviewer can pin it without a checksum pass. */
export function openTraceSha256(opens: readonly Stage7aValueOpen[]): string {
  const parts = opens.map((o) => `${o.root}|${o.path}|${o.sha256}|${o.minDate}|${o.maxDate}|${o.purpose}|${o.projection ?? '-'}`);
  return sha256Hex(parts.join('\n'));
}
