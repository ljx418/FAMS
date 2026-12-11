import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { canonicalJson, Stage7bError } from './contracts.js';

export interface ArtifactEntry { path: string; sha256: string; bytes: number }
export interface StudyArtifactManifest {
  schemaVersion: 'dlv3.stage7b-artifact-manifest.v1';
  studyId: string;
  generation: string;
  parentArtifactHash: string | null;
  entries: readonly ArtifactEntry[];
  artifactHash: string;
}

function sha(value: string | Buffer): string { return createHash('sha256').update(value).digest('hex'); }

export function buildArtifactManifest(input: {
  studyId: string;
  generation: string;
  parentArtifactHash: string | null;
  entries: readonly ArtifactEntry[];
}): StudyArtifactManifest {
  if (!/^generation-\d{4}$/u.test(input.generation)) throw new Stage7bError('STAGE7B_MANIFEST_MISMATCH', 'generation must be zero-padded');
  const sorted = [...input.entries].sort((a, b) => a.path.localeCompare(b.path));
  if (new Set(sorted.map((entry) => entry.path)).size !== sorted.length || sorted.some((entry) => entry.path.startsWith('/') || entry.path.split('/').includes('..'))) {
    throw new Stage7bError('STAGE7B_MANIFEST_MISMATCH', 'artifact paths must be a unique safe relative set');
  }
  const body = { schemaVersion: 'dlv3.stage7b-artifact-manifest.v1' as const, studyId: input.studyId, generation: input.generation, parentArtifactHash: input.parentArtifactHash, entries: sorted };
  return Object.freeze({ ...body, entries: Object.freeze(sorted), artifactHash: sha(canonicalJson(body)) });
}

export function resolveArtifactDownload(root: string, manifest: StudyArtifactManifest, requestedPath: string): string {
  if (!manifest.entries.some((entry) => entry.path === requestedPath)) throw new Stage7bError('STAGE7B_ARTIFACT_PATH_FORBIDDEN', 'the requested file is not sealed by the manifest');
  const realRoot = realpathSync(root);
  const target = resolve(realRoot, requestedPath);
  const rel = relative(realRoot, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || lstatSync(target).isSymbolicLink()) throw new Stage7bError('STAGE7B_ARTIFACT_PATH_FORBIDDEN', 'the requested artifact escapes the sealed root');
  return target;
}

