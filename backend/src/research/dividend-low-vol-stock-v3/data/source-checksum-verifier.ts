/**
 * Verify a release's SOURCES_SHA256SUMS without requiring a not-yet-published
 * candidate to exist at its future canonical path.
 *
 * The manifest deliberately uses stable repo-relative paths. Candidate-owned
 * entries therefore name `runs/<runId>/...` even while the tree is still in
 * `.staging-<runId>`. Callers provide the candidate root for the lifecycle
 * phase they are checking; all other entries resolve from the repository root.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

export interface SourceChecksumVerification {
  pass: boolean;
  entries: number;
  candidateEntries: number;
  repositoryEntries: number;
  missing: string[];
  mismatched: string[];
  problems: string[];
}

interface ParsedEntry {
  sha256: string;
  path: string;
}

const shaFile = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

export function canonicalCandidatePrefix(runId: string): string {
  return `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/${runId}/`;
}

function inside(path: string, root: string): boolean {
  const p = resolve(path);
  const r = resolve(root);
  return p === r || p.startsWith(`${r}/`);
}

function parseManifest(text: string): { entries: ParsedEntry[]; problems: string[] } {
  const entries: ParsedEntry[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [index, line] of text.split('\n').entries()) {
    if (line === '') continue;
    const match = /^([0-9a-f]{64})  ([^\r\n]+)$/.exec(line);
    if (!match) {
      problems.push(`invalid checksum line ${index + 1}`);
      continue;
    }
    const path = match[2]!;
    if (seen.has(path)) problems.push(`duplicate checksum path: ${path}`);
    seen.add(path);
    entries.push({ sha256: match[1]!, path });
  }
  return { entries, problems };
}

export function resolveSourceChecksumEntry(options: {
  path: string;
  runId: string;
  repoRoot: string;
  candidateRoot: string;
}): { absolutePath: string | null; role: 'candidate' | 'repository'; problem: string | null } {
  const { path, runId, repoRoot, candidateRoot } = options;
  if (isAbsolute(path) || path.includes('\\') || path.split('/').includes('..')) {
    return { absolutePath: null, role: 'repository', problem: `unsafe checksum path: ${path}` };
  }
  const prefix = canonicalCandidatePrefix(runId);
  if (path.startsWith(prefix)) {
    const suffix = path.slice(prefix.length);
    const absolutePath = resolve(candidateRoot, suffix);
    if (suffix === '' || !inside(absolutePath, candidateRoot)) {
      return { absolutePath: null, role: 'candidate', problem: `candidate checksum path escapes candidate root: ${path}` };
    }
    return { absolutePath, role: 'candidate', problem: null };
  }
  const absolutePath = resolve(repoRoot, path);
  if (!inside(absolutePath, repoRoot)) {
    return { absolutePath: null, role: 'repository', problem: `repository checksum path escapes repo root: ${path}` };
  }
  return { absolutePath, role: 'repository', problem: null };
}

export function verifySourceChecksums(options: {
  manifestPath: string;
  runId: string;
  repoRoot: string;
  candidateRoot: string;
}): SourceChecksumVerification {
  const problems: string[] = [];
  if (!existsSync(options.manifestPath)) {
    return {
      pass: false, entries: 0, candidateEntries: 0, repositoryEntries: 0,
      missing: [], mismatched: [], problems: ['source checksum manifest is missing'],
    };
  }
  const parsed = parseManifest(readFileSync(options.manifestPath, 'utf8'));
  problems.push(...parsed.problems);
  const missing: string[] = [];
  const mismatched: string[] = [];
  let candidateEntries = 0;
  let repositoryEntries = 0;
  for (const entry of parsed.entries) {
    const resolved = resolveSourceChecksumEntry({
      path: entry.path,
      runId: options.runId,
      repoRoot: options.repoRoot,
      candidateRoot: options.candidateRoot,
    });
    if (resolved.role === 'candidate') candidateEntries += 1;
    else repositoryEntries += 1;
    if (resolved.problem !== null || resolved.absolutePath === null) {
      problems.push(resolved.problem ?? `could not resolve checksum path: ${entry.path}`);
      continue;
    }
    if (!existsSync(resolved.absolutePath)) {
      missing.push(entry.path);
      continue;
    }
    if (shaFile(resolved.absolutePath) !== entry.sha256) mismatched.push(entry.path);
  }
  if (parsed.entries.length === 0) problems.push('source checksum manifest has no entries');
  return {
    pass: problems.length === 0 && missing.length === 0 && mismatched.length === 0,
    entries: parsed.entries.length,
    candidateEntries,
    repositoryEntries,
    missing,
    mismatched,
    problems,
  };
}
