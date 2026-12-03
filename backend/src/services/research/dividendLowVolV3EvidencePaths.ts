import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import { Stage7bError } from '../../research/dividend-low-vol-stock-v3/studies/contracts.js';

export const ACCEPTED_STAGE7B_ARTIFACT_HASH = 'c7d043ee9a9a95f82b8a04922e426479d4e1d18d6bd2e453bdf21e812c0790ec';
export const ACCEPTED_STAGE7B_RELATIVE_ROOT = 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7B-C0-20261027T160000Z-CODEX';
export const ACCEPTED_P4_DATA_RELATIVE_ROOT = 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-CODEX-FIX-DATA-20261026T080000Z';

export const workspaceRoot = (): string => basename(process.cwd()) === 'backend'
  ? resolve(process.cwd(), '..')
  : resolve(process.cwd());

export const sha256File = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Resolve by location, then bind to the immutable accepted Stage 7B artifact identity. */
export function acceptedStage7bRoot(configured = process.env['DLV3_STAGE7B_ARTIFACT_ROOT']): string {
  const root = configured ? resolve(configured) : resolve(workspaceRoot(), ACCEPTED_STAGE7B_RELATIVE_ROOT);
  let candidate: { artifactHash?: string };
  try {
    candidate = JSON.parse(readFileSync(resolve(root, 'CANDIDATE.json'), 'utf8')) as { artifactHash?: string };
  } catch {
    throw new Stage7bError('STAGE7B_BLOCKED_CONTRACT', 'the pinned accepted Stage 7B candidate is unavailable');
  }
  if (candidate.artifactHash !== ACCEPTED_STAGE7B_ARTIFACT_HASH) {
    throw new Stage7bError('STAGE7B_INPUT_IDENTITY_MISMATCH', 'the configured Stage 7B candidate does not match the accepted artifact hash');
  }
  return root;
}

export const acceptedP4DataRoot = (): string => resolve(workspaceRoot(), ACCEPTED_P4_DATA_RELATIVE_ROOT);
