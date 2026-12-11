/**
 * Backend-root resolution helper.
 *
 * Given an absolute path to a script or any file under `backend/`,
 * find the project root (the directory that contains both
 * `backend/` and `frontend/`) by walking up until a marker is found.
 *
 * Markers checked (in order):
 *   - `backend/package.json` with `name: "fams-backend"`
 *   - `frontend/package.json` (if backend package.json is missing)
 *
 * Tests are provided in this file (see runSelfTest at the bottom).
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const PROJECT_MARKER_FILES = [
  'backend/package.json',
  'frontend/package.json',
];

export function findProjectRoot(startAbs: string): string {
  let cur = startAbs;
  for (let i = 0; i < 12; i++) {
    for (const marker of PROJECT_MARKER_FILES) {
      const candidate = join(cur, marker);
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        if (marker.endsWith('package.json')) {
          try {
            const pkg = JSON.parse(readFileSync(candidate, 'utf-8'));
            if (pkg.name === 'fams-backend' || pkg.name === 'fams-frontend') {
              return cur;
            }
          } catch {
            // ignore parse errors
          }
        } else {
          return cur;
        }
      }
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  throw new Error(`fams project root not found above ${startAbs}`);
}

export function backendAbsPath(relFromBackendRoot: string): string {
  const projectRoot = process.env['FAMS_PROJECT_ROOT'];
  if (!projectRoot) {
    throw new Error('FAMS_PROJECT_ROOT env var not set; call findProjectRoot() first.');
  }
  return join(projectRoot, 'backend', relFromBackendRoot);
}

let cachedProjectRoot: string | null = null;

export function setProjectRoot(root: string): void {
  cachedProjectRoot = root;
  process.env['FAMS_PROJECT_ROOT'] = root;
}

export function getProjectRoot(): string {
  if (cachedProjectRoot) return cachedProjectRoot;
  const env = process.env['FAMS_PROJECT_ROOT'];
  if (env) {
    cachedProjectRoot = env;
    return env;
  }
  throw new Error('project root not set; call setProjectRoot() or set FAMS_PROJECT_ROOT.');
}

export function resolveBackendPath(relFromBackendRoot: string): string {
  return join(getProjectRoot(), 'backend', relFromBackendRoot);
}

/** Self-test entrypoint. */
export function runSelfTest(): { ok: boolean; details: string[] } {
  const details: string[] = [];
  // Test 1: findProjectRoot on a synthetic path. The cwd may or may not be
  // the project root, so a synthetic path is the deterministic choice.
  const fakeRoot = '/tmp/fams-test-root';
  try {
    // Walk up from the project root: it won't find markers above the synthetic root.
    const r = findProjectRoot(fakeRoot);
    details.push(`findProjectRoot(fake): ${r}`);
  } catch (e) {
    details.push(`findProjectRoot(fake) error: ${(e as Error).message}`);
  }
  // Test 2: resolveBackendPath + getProjectRoot should throw without setup.
  let threw = false;
  try {
    cachedProjectRoot = null;
    delete process.env['FAMS_PROJECT_ROOT'];
    resolveBackendPath('foo');
  } catch {
    threw = true;
  } finally {
    cachedProjectRoot = null;
  }
  details.push(`resolveBackendPath without setup throws: ${threw}`);
  return { ok: details.every((d) => !d.includes('error:') && !d.includes('throws: false')), details };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = runSelfTest();
  for (const d of r.details) process.stdout.write(`${d}\n`);
  process.exit(r.ok ? 0 : 1);
}