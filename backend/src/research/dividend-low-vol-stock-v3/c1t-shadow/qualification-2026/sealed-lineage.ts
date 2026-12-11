import { createHash } from 'node:crypto';

const SHA256 = /^[a-f0-9]{64}$/u;
const digest = (input: Uint8Array | string) => createHash('sha256').update(input).digest('hex');

/** Offline projection over an already authorized sealed parent, never an I/O entry point.
 * Callers must separately authorize opening the parent: it contains mixed result values.
 */
export function projectLong25SourcePins(bytes: Uint8Array, pin: {
  parentSha256: string;
  parentBytes: number;
  sourcePaths: readonly string[];
}) {
  if (!SHA256.test(pin.parentSha256) || !Number.isSafeInteger(pin.parentBytes) || pin.parentBytes <= 0 ||
      bytes.byteLength !== pin.parentBytes || digest(bytes) !== pin.parentSha256) {
    throw new Error('C1T_LINEAGE_PARENT_IDENTITY');
  }
  const safe = (path: string) => /^[a-z0-9._/|-]+$/iu.test(path) &&
    !path.split('/').some(segment => !segment || segment === '.' || segment === '..');
  const expected = new Set(pin.sourcePaths);
  if (!expected.size || expected.size !== pin.sourcePaths.length || pin.sourcePaths.some(p => !safe(p))) {
    throw new Error('C1T_LINEAGE_PATH_SET');
  }
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const surface = body?.sourceSurface;
  if (body?.schemaVersion !== 'dlv3.u2-long25-continuation.v2' ||
      !Array.isArray(surface?.entries) || !SHA256.test(surface.exactSetSha256 ?? '') ||
      digest(JSON.stringify(surface.entries)) !== surface.exactSetSha256) {
    throw new Error('C1T_LINEAGE_SURFACE_IDENTITY');
  }
  const seen = new Set<string>();
  const selected = new Map<string, string>();
  for (const entry of surface.entries) {
    if (typeof entry?.path !== 'string' || !safe(entry.path) || typeof entry.sourceSha256 !== 'string' ||
        !SHA256.test(entry.sourceSha256) || seen.has(entry.path)) throw new Error('C1T_LINEAGE_ENTRY_IDENTITY');
    seen.add(entry.path);
    if (expected.has(entry.path)) selected.set(entry.path, entry.sourceSha256);
  }
  if (selected.size !== expected.size) throw new Error('C1T_LINEAGE_SOURCE_MISSING');
  return pin.sourcePaths.map(path => ({ path, sourceSha256: selected.get(path)! }));
}
