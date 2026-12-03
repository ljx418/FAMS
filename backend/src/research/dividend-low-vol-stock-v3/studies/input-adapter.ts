import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { Stage7bError, type StudyOpenTraceEntry } from './contracts.js';

export interface AuthorizedStudyFile {
  relativePath: string;
  sha256: string;
  minDate: string;
  maxDate: string;
  /** Exact when the accepted manifest publishes it; sealed supplemental partitions may omit it. */
  rowCount?: number;
  purpose: string;
  rowArrayField?: string;
}

export interface StudyInputGrant {
  root: string;
  rootTreeDigest: string;
  latestAllowedDate: '2024-09-30';
  files: readonly AuthorizedStudyFile[];
}

export interface Stage7bInputAdapter {
  readJson<T>(relativePath: string, purpose: string): T;
  trace(): readonly StudyOpenTraceEntry[];
  counters(): { opens: number; holdoutReads: number };
}

function sha256(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }

function safePath(root: string, relativePath: string): string {
  if (relativePath.startsWith('/') || relativePath.split(/[\\/]/u).includes('..')) {
    throw new Stage7bError('STAGE7B_VALUE_OPEN_FORBIDDEN', 'absolute and traversing paths are refused', { relativePath });
  }
  const realRoot = realpathSync(root);
  const target = resolve(realRoot, relativePath);
  const rel = relative(realRoot, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || lstatSync(target).isSymbolicLink()) {
    throw new Stage7bError('STAGE7B_VALUE_OPEN_FORBIDDEN', 'the requested value file escapes the accepted root', { relativePath });
  }
  return target;
}

export function createStage7bInputAdapter(grant: StudyInputGrant): Stage7bInputAdapter {
  const allow = new Map(grant.files.map((file) => [file.relativePath, file]));
  const entries: StudyOpenTraceEntry[] = [];
  let holdoutReads = 0;
  return {
    readJson<T>(relativePath: string, purpose: string): T {
      const authorized = allow.get(relativePath);
      if (!authorized || authorized.purpose !== purpose) {
        throw new Stage7bError('STAGE7B_VALUE_OPEN_FORBIDDEN', 'the value file or purpose is outside the frozen allowlist', { relativePath, purpose });
      }
      if (authorized.maxDate > grant.latestAllowedDate || authorized.minDate >= '2025-10-01') {
        holdoutReads += 1;
        throw new Stage7bError('STAGE7B_HOLDOUT_READ_FORBIDDEN', 'the file cannot be proven to end before the hold-out', { relativePath, authorized });
      }
      const target = safePath(grant.root, relativePath);
      const bytes = readFileSync(target);
      const observed = sha256(bytes);
      if (observed !== authorized.sha256) {
        throw new Stage7bError('STAGE7B_INPUT_IDENTITY_MISMATCH', 'the authorized value file drifted', { relativePath, expected: authorized.sha256, observed });
      }
      const parsed = JSON.parse(bytes.toString('utf8')) as T;
      const record = parsed as Record<string, unknown>;
      const rowField = authorized.rowArrayField ?? 'rows';
      const rows = Array.isArray(record[rowField]) ? record[rowField] as unknown[] : null;
      if (rows === null || (authorized.rowCount !== undefined && rows.length !== authorized.rowCount)) {
        throw new Stage7bError('STAGE7B_INPUT_IDENTITY_MISMATCH', 'the authorized row count is not reproduced', {
          relativePath, rowField, expected: authorized.rowCount, observed: rows?.length ?? null,
        });
      }
      entries.push({ path: relativePath, sha256: observed, minDate: authorized.minDate, maxDate: authorized.maxDate, purpose });
      return parsed;
    },
    trace: () => Object.freeze(entries.map((entry) => Object.freeze({ ...entry }))),
    counters: () => ({ opens: entries.length, holdoutReads }),
  };
}

