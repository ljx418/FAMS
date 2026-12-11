/**
 * DLV3-R7-03 (auxiliary) — strict checkpoint parser and three-pointer
 * publication transaction owner.
 *
 * Two defects motivated this module, both observed on the published
 * `P1-completion-20261018T023946Z`:
 *
 *   * the checkpoint pointer update inserted a proposal INSIDE an existing
 *     YAML fence, producing nested markers; the old parser skipped the inner
 *     marker and still reported one block, so the damage was invisible;
 *   * the three live pointers (checkpoint, workstream manifest, handoff
 *     `PACKAGE_SHA256SUMS`) were written sequentially with no rollback, so a
 *     failure mid-sequence left the repository half-updated.
 *
 * Both are fixed here, ONCE, and this module is side-effect free apart from
 * the explicit transaction call. The parser never substitutes `includes()`
 * or "take the first fence" for structural validation, and it returns
 * locatable error codes so the state verifier and the transaction owner
 * report the SAME reason.
 */

import { createHash } from 'node:crypto';
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { load as loadYaml } from 'js-yaml';

export const BEGIN_MARKER = '<!-- CURRENT_STATE:BEGIN -->';
export const END_MARKER = '<!-- CURRENT_STATE:END -->';
export const FENCE = '```';

export type ParseErrorCode =
  | 'BEGIN_MARKER_COUNT'
  | 'END_MARKER_COUNT'
  | 'MARKER_ORDER'
  | 'NESTED_MARKER'
  | 'MISSING_OPENING_FENCE'
  | 'MISSING_CLOSING_FENCE'
  | 'EXTRA_FENCE_IN_BLOCK'
  | 'YAML_PARSE_FAILED'
  | 'YAML_NOT_MAPPING'
  | 'YAML_EMPTY';

export interface LocatedProblem {
  code: ParseErrorCode | string;
  message: string;
  /** Character offset in the source text, when the defect is locatable. */
  index?: number;
}

export interface CheckpointParseResult {
  ok: boolean;
  value: Record<string, unknown> | null;
  problems: LocatedProblem[];
}

/**
 * Parse the checkpoint's current-state block with STRUCTURAL validation
 * before any YAML is touched.
 *
 * The contract is deliberately exhaustive: exactly one BEGIN, exactly one
 * END, BEGIN -> one opening fence -> one closing fence -> END, no nested
 * markers and no second fence group inside the block, and a single YAML
 * mapping out.
 */
export function parseCheckpointState(text: string): CheckpointParseResult {
  const problems: LocatedProblem[] = [];

  const countOccurrences = (needle: string): number => {
    let n = 0;
    let i = text.indexOf(needle);
    while (i >= 0) {
      n += 1;
      i = text.indexOf(needle, i + needle.length);
    }
    return n;
  };

  const beginCount = countOccurrences(BEGIN_MARKER);
  const endCount = countOccurrences(END_MARKER);
  if (beginCount !== 1) {
    problems.push({ code: 'BEGIN_MARKER_COUNT', message: `expected exactly 1 ${BEGIN_MARKER}, found ${beginCount}` });
  }
  if (endCount !== 1) {
    problems.push({ code: 'END_MARKER_COUNT', message: `expected exactly 1 ${END_MARKER}, found ${endCount}` });
  }
  if (problems.length > 0) return { ok: false, value: null, problems };

  const beginIdx = text.indexOf(BEGIN_MARKER);
  const endIdx = text.indexOf(END_MARKER);
  if (beginIdx >= endIdx) {
    problems.push({ code: 'MARKER_ORDER', message: 'BEGIN marker must precede END marker', index: beginIdx });
    return { ok: false, value: null, problems };
  }
  const block = text.slice(beginIdx + BEGIN_MARKER.length, endIdx);

  if (block.includes(BEGIN_MARKER) || block.includes(END_MARKER)) {
    const at = block.search(/<!-- CURRENT_STATE:(BEGIN|END) -->/);
    problems.push({ code: 'NESTED_MARKER', message: 'a BEGIN/END marker is nested inside the current-state block', index: beginIdx + BEGIN_MARKER.length + at });
    return { ok: false, value: null, problems };
  }

  const fenceIdxs: number[] = [];
  let i = block.indexOf(FENCE);
  while (i >= 0) {
    fenceIdxs.push(i);
    i = block.indexOf(FENCE, i + FENCE.length);
  }
  if (fenceIdxs.length === 0) {
    problems.push({ code: 'MISSING_OPENING_FENCE', message: 'no YAML fence inside the current-state block', index: beginIdx });
    return { ok: false, value: null, problems };
  }
  if (fenceIdxs.length === 1) {
    problems.push({ code: 'MISSING_CLOSING_FENCE', message: 'the YAML fence inside the current-state block is not closed', index: beginIdx + fenceIdxs[0]! });
    return { ok: false, value: null, problems };
  }
  if (fenceIdxs.length > 2) {
    problems.push({
      code: 'EXTRA_FENCE_IN_BLOCK',
      message: `expected exactly one fenced YAML document inside the block, found ${fenceIdxs.length / 2} fence groups`,
      index: beginIdx + fenceIdxs[2]!,
    });
    return { ok: false, value: null, problems };
  }

  const open = fenceIdxs[0]!;
  const close = fenceIdxs[1]!;
  if (close <= open) {
    problems.push({ code: 'MARKER_ORDER', message: 'closing fence precedes opening fence', index: beginIdx + open });
    return { ok: false, value: null, problems };
  }
  let yamlText = block.slice(open + FENCE.length, close);
  yamlText = yamlText.replace(/^\s*yaml\s*\r?\n/, '');
  if (yamlText.trim() === '') {
    problems.push({ code: 'YAML_EMPTY', message: 'the current-state YAML document is empty', index: beginIdx + open });
    return { ok: false, value: null, problems };
  }
  let value: unknown;
  try {
    value = loadYaml(yamlText);
  } catch (e) {
    problems.push({
      code: 'YAML_PARSE_FAILED',
      message: `js-yaml rejected the current-state document (duplicate key, bad indentation or malformed YAML): ${(e as Error).message}`,
      index: beginIdx + open,
    });
    return { ok: false, value: null, problems };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    problems.push({
      code: 'YAML_NOT_MAPPING',
      message: `the current-state document must be a single YAML mapping, got ${Array.isArray(value) ? 'an array' : typeof value}`,
      index: beginIdx + open,
    });
    return { ok: false, value: null, problems };
  }
  return { ok: true, value: value as Record<string, unknown>, problems };
}

// ---------------------------------------------------------------------------
// Three-pointer transaction
// ---------------------------------------------------------------------------

export interface PointerPaths {
  checkpoint: string;
  workstream: string;
  packageSums: string;
  journal: string;
  /** Directory the proposed files are staged in for pre-validation. */
  scratch: string;
}

export interface PointerTransactionInput {
  paths: PointerPaths;
  proposed: { checkpoint: string; workstream: string; packageSums: string };
  /**
   * Runs strict state consistency, checksums and the package validator against
   * the PROPOSED fixture, before anything touches a live file. Returning a
   * rejection aborts the transaction with the caller's guard recorded.
   */
  validateProposed: (scratchDir: string) => { ok: boolean; problems: string[] };
  /** Optional seam for fault injection; production leaves it undefined. */
  faultAfter?: 'checkpoint' | 'workstream' | 'checksum' | 'verification' | 'none';
  faultOnRollback?: boolean;
}

export interface PointerFileState {
  /** Basename only: journals are portable evidence and never disclose a private absolute path. */
  path: string;
  sha256: string;
  sizeBytes: number;
  existed: boolean;
}

export interface PointerTransactionResult {
  outcome: 'committed' | 'rolled_back' | 'rollback_failed';
  journalState: 'committed' | 'rolled_back' | 'rollback_failed' | 'open';
  guard: string | null;
  problems: string[];
  before: Record<string, PointerFileState>;
  after: Record<string, PointerFileState>;
  /** Byte-for-byte equality of the three files against `before`. */
  restoredExactly: boolean;
  /** Byte-for-byte equality of the three files against `proposed`. */
  matchesProposed: boolean;
}

export function sha256Of(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex');
}

function readState(path: string): PointerFileState {
  const publicPath = basename(path);
  if (!existsSync(path)) return { path: publicPath, sha256: '', sizeBytes: 0, existed: false };
  const b = readFileSync(path);
  return { path: publicPath, sha256: sha256Of(b), sizeBytes: b.length, existed: true };
}

/** Write to a same-directory temp file, fsync, then atomically rename. */
function atomicWrite(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.txn-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  let fd: number | null = null;
  try {
    fd = openSync(tmp, 'wx');
    writeSync(fd, typeof content === 'string' ? Buffer.from(content, 'utf8') : content);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tmp, path);
    const dirFd = openSync(dirname(path), 'r');
    try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
  } finally {
    if (fd !== null) closeSync(fd);
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

export function applyPointerTransaction(input: PointerTransactionInput): PointerTransactionResult {
  const { paths, proposed } = input;
  const keys = ['checkpoint', 'workstream', 'packageSums'] as const;

  // 1. Capture and hash the exact BEFORE bytes. Rollback restores these, never
  //    a re-read of the live file, so a partially-written file cannot be
  //    mistaken for the original.
  const beforeBytes = new Map<string, Buffer>();
  const before = {} as Record<string, PointerFileState>;
  for (const k of keys) {
    const p = paths[k];
    if (!existsSync(p)) {
      before[k] = { path: basename(p), sha256: '', sizeBytes: 0, existed: false };
      continue;
    }
    const b = readFileSync(p);
    beforeBytes.set(p, b);
    before[k] = { path: basename(p), sha256: sha256Of(b), sizeBytes: b.length, existed: true };
  }

  const problems: string[] = [];
  let guard: string | null = null;
  const applied: string[] = [];

  const snapshotAfter = (): Record<string, PointerFileState> =>
    Object.fromEntries(keys.map((k) => [k, readState(paths[k])])) as Record<string, PointerFileState>;

  const writeJournal = (state: string, extra: Record<string, unknown>): string | null => {
    try {
      atomicWrite(paths.journal, `${JSON.stringify({
        schemaVersion: 'dividend_low_vol_stock_v3.publication-transaction-journal.v1',
        state, guard, applied, problems, before, ...extra,
      }, null, 2)}\n`);
      return null;
    } catch (e) {
      return `journal write failed in state ${state}: ${(e as Error).message}`;
    }
  };

  const restore = (): string[] => {
    const errs: string[] = [];
    for (const k of keys) {
      try {
        const p = paths[k];
        const b = beforeBytes.get(p);
        if (b === undefined) rmSync(p, { force: true });
        else atomicWrite(p, b);
      } catch (e) {
        errs.push(`restore of ${k} failed: ${(e as Error).message}`);
      }
    }
    return errs;
  };

  const failClosed = (g: string, msgs: string[]): PointerTransactionResult => {
    guard = g;
    problems.push(...msgs);
    // A proposal rejected before the first pointer write does not need a
    // rollback. Rewriting equal bytes would still mutate file metadata and
    // would make the claim "rejected before any live write" false.
    const errs = applied.length === 0
      ? []
      : input.faultOnRollback === true ? ['injected rollback fault'] : restore();
    const after = snapshotAfter();
    const exact = keys.every((k) => after[k]!.sha256 === before[k]!.sha256 && after[k]!.sizeBytes === before[k]!.sizeBytes);
    if (errs.length > 0 || !exact) {
      const journalError = writeJournal('rollback_failed', { rollbackProblems: errs });
      if (journalError) problems.push(journalError);
      return {
        outcome: 'rollback_failed', journalState: 'rollback_failed', guard, problems,
        before, after, restoredExactly: false, matchesProposed: false,
      };
    }
    const journalError = writeJournal('rolled_back', {});
    if (journalError) {
      problems.push(journalError);
      return { outcome: 'rollback_failed', journalState: 'rollback_failed', guard: 'journal_write_failed', problems, before, after, restoredExactly: true, matchesProposed: false };
    }
    return { outcome: 'rolled_back', journalState: 'rolled_back', guard, problems, before, after, restoredExactly: true, matchesProposed: false };
  };

  // ---- pre-validate the PROPOSED bytes on a scratch fixture, before any
  //      live file is touched ----
  mkdirSync(paths.scratch, { recursive: true });
  for (const k of keys) writeFileSync(join(paths.scratch, basename(paths[k])), proposed[k], 'utf8');

  const cpParse = parseCheckpointState(proposed.checkpoint);
  if (!cpParse.ok) {
    return failClosed('proposed_checkpoint_strict_parse', cpParse.problems.map((p) => `${p.code}: ${p.message}`));
  }
  let proposedWs: Record<string, unknown>;
  try {
    proposedWs = JSON.parse(proposed.workstream) as Record<string, unknown>;
  } catch (e) {
    return failClosed('proposed_workstream_not_json', [`proposed workstream is not valid JSON: ${(e as Error).message}`]);
  }
  const requiredWsKeys = ['g1', 'candidate', 'coverage', 'counts', 'attemptLedger', 'nextTask', 'phaseBoundary', 'tasks', 'gates', 'authority'];
  const missingWs = requiredWsKeys.filter((k) => !(k in proposedWs));
  if (missingWs.length > 0) {
    return failClosed('proposed_workstream_incomplete', [`proposed workstream is missing required key(s): ${missingWs.join(', ')}`]);
  }
  const g1 = proposedWs.g1 as Record<string, unknown>;
  if (g1 === null || typeof g1 !== 'object' || Array.isArray(g1)) {
    return failClosed('proposed_workstream_g1_missing', ['proposed workstream g1 must be an object']);
  }
  const g1Flags: Array<[string, unknown, unknown]> = [
    ['gateAccepted', g1.gateAccepted, false],
    ['gateAcceptedBy', g1.gateAcceptedBy, null],
    ['p2EntryAllowed', g1.p2EntryAllowed, false],
  ];
  const badFlags = g1Flags.filter(([, v, want]) => v !== want).map(([k, v]) => `${k}=${String(v)} (must be false/null/false)`);
  if (badFlags.length > 0) return failClosed('proposed_gate_flags', [`proposed gate flags are wrong: ${badFlags.join('; ')}`]);

  let proposalValidation: { ok: boolean; problems: string[] };
  try {
    proposalValidation = input.validateProposed(paths.scratch);
  } catch (e) {
    return failClosed('proposed_validator_threw', [`proposal validator threw: ${(e as Error).message}`]);
  }
  if (!proposalValidation.ok) {
    return failClosed('proposed_state_consistency_or_validator', proposalValidation.problems);
  }

  // ---- apply, with rollback on any failure ----
  try {
    atomicWrite(paths.checkpoint, proposed.checkpoint);
    applied.push('checkpoint');
    if (input.faultAfter === 'checkpoint') { guard = 'fault_after_checkpoint'; throw new Error('injected fault after checkpoint write'); }

    atomicWrite(paths.workstream, proposed.workstream);
    applied.push('workstream');
    if (input.faultAfter === 'workstream') { guard = 'fault_after_workstream'; throw new Error('injected fault after workstream write'); }

    atomicWrite(paths.packageSums, proposed.packageSums);
    applied.push('packageSums');
    if (input.faultAfter === 'checksum') { guard = 'fault_after_checksum'; throw new Error('injected fault after checksum write'); }

    // Test-only seam for the exact historical false green: bytes drift after
    // the writes but before verification. Production never supplies it.
    if (input.faultAfter === 'verification') atomicWrite(paths.workstream, `${proposed.workstream} `);

    const after = snapshotAfter();
    const exact = keys.every((k) => after[k]!.sha256 === sha256Of(proposed[k]));
    if (!exact) {
      problems.push('post-commit verification: a written file does not equal its proposed bytes');
      guard = 'post_commit_mismatch';
      const errs = restore();
      const restored = snapshotAfter();
      const restoredExactly = keys.every((k) => restored[k]!.sha256 === before[k]!.sha256 && restored[k]!.sizeBytes === before[k]!.sizeBytes);
      if (errs.length > 0 || !restoredExactly) {
        problems.push(...errs);
        const journalError = writeJournal('rollback_failed', { rollbackProblems: errs });
        if (journalError) problems.push(journalError);
        return { outcome: 'rollback_failed', journalState: 'rollback_failed', guard, problems, before, after: restored, restoredExactly: false, matchesProposed: false };
      }
      const journalError = writeJournal('rolled_back', {});
      if (journalError) {
        problems.push(journalError);
        return { outcome: 'rollback_failed', journalState: 'rollback_failed', guard: 'journal_write_failed', problems, before, after: restored, restoredExactly: true, matchesProposed: false };
      }
      return { outcome: 'rolled_back', journalState: 'rolled_back', guard, problems, before, after: restored, restoredExactly: true, matchesProposed: false };
    }
    const journalError = writeJournal('committed', {});
    if (journalError) {
      guard = 'journal_write_failed';
      problems.push(journalError);
      const errs = restore();
      const restored = snapshotAfter();
      const restoredExactly = keys.every((k) => restored[k]!.sha256 === before[k]!.sha256 && restored[k]!.sizeBytes === before[k]!.sizeBytes);
      if (errs.length > 0 || !restoredExactly) problems.push(...errs);
      return {
        outcome: errs.length === 0 && restoredExactly ? 'rolled_back' : 'rollback_failed',
        journalState: errs.length === 0 && restoredExactly ? 'rolled_back' : 'rollback_failed',
        guard, problems, before, after: restored, restoredExactly, matchesProposed: false,
      };
    }
    return { outcome: 'committed', journalState: 'committed', guard: null, problems: [], before, after, restoredExactly: false, matchesProposed: true };
  } catch (e) {
    if (guard === null) guard = 'apply_failed';
    problems.push((e as Error).message);
    const errs = input.faultOnRollback === true ? ['injected rollback fault'] : restore();
    const after = snapshotAfter();
    const exact = keys.every((k) => after[k]!.sha256 === before[k]!.sha256 && after[k]!.sizeBytes === before[k]!.sizeBytes);
    if (errs.length > 0 || !exact) {
      // A failed rollback is its OWN terminal failure. It must never be
      // reported as "the original error was safely closed".
      const journalError = writeJournal('rollback_failed', { rollbackProblems: errs });
      if (journalError) problems.push(journalError);
      return {
        outcome: 'rollback_failed', journalState: 'rollback_failed', guard,
        problems: [...problems, ...errs, 'ROLLBACK FAILED: the three pointers are NOT guaranteed to be at their before-bytes'],
        before, after, restoredExactly: false, matchesProposed: false,
      };
    }
    const journalError = writeJournal('rolled_back', {});
    if (journalError) {
      problems.push(journalError);
      return { outcome: 'rollback_failed', journalState: 'rollback_failed', guard: 'journal_write_failed', problems, before, after, restoredExactly: exact, matchesProposed: false };
    }
    return { outcome: 'rolled_back', journalState: 'rolled_back', guard, problems, before, after, restoredExactly: exact, matchesProposed: false };
  }
}
