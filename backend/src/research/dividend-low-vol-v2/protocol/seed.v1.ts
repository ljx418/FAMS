/**
 * seed.v1.json TS-side loader.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export interface SeedV1 {
  schemaVersion: string;
  frozenAt: string;
  frozenBy: string;
  rng: { algorithm: 'mulberry32'; seed: number; note: string };
  deterministicRunOrder: { caseId: string; windowOrder: string[]; parameterOrder: Array<Record<string, number>> };
  forbiddenFields: string[];
}

export function validateSeed(s: unknown): asserts s is SeedV1 {
  if (!s || typeof s !== 'object') throw new Error('seed not object');
  const ss = s as SeedV1;
  if (ss.schemaVersion !== 'dividend-low-vol-research-seed.v1') throw new Error(`schemaVersion mismatch: ${ss.schemaVersion}`);
  if (ss.rng.algorithm !== 'mulberry32') throw new Error('rng.algorithm must be mulberry32');
  if (typeof ss.rng.seed !== 'number' || ss.rng.seed < 0) throw new Error('rng.seed must be non-negative integer');
  if (typeof ss.deterministicRunOrder.caseId !== 'string') throw new Error('caseId missing');
  if (!Array.isArray(ss.deterministicRunOrder.windowOrder)) throw new Error('windowOrder must be array');
  if (!Array.isArray(ss.deterministicRunOrder.parameterOrder)) throw new Error('parameterOrder must be array');
  if (ss.deterministicRunOrder.parameterOrder.some((p) => !('coreRatio' in p))) throw new Error('each parameter row must have coreRatio');
}

let cached: SeedV1 | null = null;

export function loadSeedFromDisk(): SeedV1 {
  if (cached) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  const path = join(here, 'seed.v1.json');
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  validateSeed(raw);
  cached = raw;
  return cached;
}