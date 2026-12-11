/**
 * DLV3-R6 — shared, side-effect-free release validators.
 *
 * These exist because the R5 artifact verifier enforced the contract
 * DIFFERENTLY in its happy path (`verifyTree`) and its negative path
 * (`collectProblems`): setting `artifactCount` to 999 printed PASS and exited
 * zero, because the only assertion was "no required artifact is missing".
 *
 * Every caller now runs the SAME validator. It is pure: it takes an already
 * loaded run record plus read-only accessors, and returns problems. It never
 * touches the filesystem itself, so a happy path and a negative path cannot
 * drift apart.
 */

/**
 * The exact artifact set a run-owned candidate must declare. Order is
 * canonical (sorted) so both sides of the equality are comparable.
 */
export const REQUIRED_ARTIFACTS: readonly string[] = Object.freeze([
  'coverage-L0.html',
  'coverage-L0.json',
  'evidence-alignment.json',
  'falsification-report.json',
  'field-unit-audit.json',
  'normalized-manifest.json',
  'pit-smoke.json',
  'sample-availability.json',
  'semantic-lock.json',
  'source-manifest.json',
  'unit-crosscheck.json',
].sort());

export interface ArtifactEntry {
  path: string;
  sha256: string;
  sizeBytes: number;
}

export interface RunArtifactRecord {
  artifactCount?: number;
  artifactPathBase?: string;
  artifactsMatchArtifactHashes?: boolean;
  artifacts: ArtifactEntry[];
  artifactHashes: ArtifactEntry[];
}

export interface ArtifactValidation {
  problems: string[];
  checks: Record<string, boolean>;
  declaredCount: number;
  requiredCount: number;
  observed: {
    artifactCount: number | undefined;
    artifactsLength: number;
    missing: string[];
    extra: string[];
    duplicate: string[];
  };
}

export interface ReadAccessors {
  exists: (absPath: string) => boolean;
  sha256: (absPath: string) => string | null;
  size: (absPath: string) => number | null;
  /** Resolve a run-relative path inside a run root, refusing escapes. */
  resolveIn: (runRoot: string, rel: string) => string | null;
  isAbsolutePath: (p: string) => boolean;
  containsDotDot: (p: string) => boolean;
}

/**
 * Validate the declared artifact set EXACTLY. This is the single contract
 * implementation; happy and negative paths must both call it.
 */
export function validateArtifactSet(
  run: RunArtifactRecord,
  runRoot: string,
  acc: ReadAccessors,
): ArtifactValidation {
  const problems: string[] = [];
  const declared = Array.isArray(run.artifacts) ? run.artifacts : [];
  const hashes = Array.isArray(run.artifactHashes) ? run.artifactHashes : [];
  const declaredPaths = declared.map((a) => a.path);
  const required = [...REQUIRED_ARTIFACTS].sort();

  const sameLists = JSON.stringify(declared) === JSON.stringify(hashes);
  const countFieldOk = run.artifactCount === declared.length;
  const lengthOk = declared.length === required.length;
  const unique = new Set(declaredPaths);
  const duplicates = declaredPaths.filter((p, i) => declaredPaths.indexOf(p) !== i);
  const uniqOk = unique.size === declaredPaths.length;
  const missing = required.filter((r) => !unique.has(r));
  const extra = [...unique].filter((p) => !required.includes(p));
  const setsEqual = missing.length === 0 && extra.length === 0 && declared.length === required.length;
  const baseOk = run.artifactPathBase === 'run-relative';

  let safe = true; let resolves = true; let matches = true; let stagingNamed = false;
  for (const a of declared) {
    if (acc.isAbsolutePath(a.path) || acc.containsDotDot(a.path)) { safe = false; continue; }
    if (a.path.includes('.staging-')) { stagingNamed = true; safe = false; continue; }
    const abs = acc.resolveIn(runRoot, a.path);
    if (abs === null) { safe = false; resolves = false; continue; }
    if (!acc.exists(abs)) { resolves = false; continue; }
    const h = acc.sha256(abs);
    const s = acc.size(abs);
    if (h !== a.sha256) matches = false;
    if (s !== a.sizeBytes) matches = false;
  }

  const flag = (ok: boolean, msg: string): void => { if (!ok) problems.push(msg); };
  flag(sameLists, 'artifacts and artifactHashes are not identical');
  flag(countFieldOk, `artifactCount (${String(run.artifactCount)}) !== artifacts.length (${declared.length})`);
  flag(lengthOk, `declared artifacts (${declared.length}) !== required artifacts (${required.length})`);
  flag(uniqOk, `duplicate artifact paths: ${[...new Set(duplicates)].join(', ')}`);
  flag(missing.length === 0, `required artifacts not declared: ${missing.join(', ')}`);
  flag(extra.length === 0, `undeclared extra artifacts present: ${extra.join(', ')}`);
  flag(setsEqual, 'declared artifact set is not exactly equal to the required set');
  flag(baseOk, `artifactPathBase must be run-relative (got ${String(run.artifactPathBase)})`);
  flag(safe, 'an artifact path is absolute, escapes the run root, or names a staging directory');
  flag(resolves, 'a declared artifact does not resolve inside the run');
  flag(matches, 'a declared artifact does not match its size/sha256');
  if (stagingNamed) problems.push('a declared artifact names a .staging- directory');

  return {
    problems,
    checks: {
      artifactsEqualArtifactHashes: sameLists,
      artifactCountEqualsLength: countFieldOk,
      declaredLengthEqualsRequiredLength: lengthOk,
      pathsUnique: uniqOk,
      noMissingRequired: missing.length === 0,
      noExtraDeclared: extra.length === 0,
      setsBidirectionallyEqual: setsEqual,
      pathBaseIsRunRelative: baseOk,
      pathsSafeAndResolvable: safe && resolves,
      sizeAndHashMatch: matches,
    },
    declaredCount: declared.length,
    requiredCount: required.length,
    observed: {
      artifactCount: run.artifactCount,
      artifactsLength: declared.length,
      missing,
      extra,
      duplicate: [...new Set(duplicates)],
    },
  };
}

// ---------------------------------------------------------------------------
// G1-R6-02 — canonical payload manifest / hash and its binding
// ---------------------------------------------------------------------------

export interface PayloadManifest {
  schemaVersion: 'dividend_low_vol_stock_v3.payload-manifest.v2';
  runId: string;
  role: string;
  payloadHash: string;
  payloadHashCovers: string;
  files: Array<{ path: string; sizeBytes: number; sha256: string }>;
  excludedFromPayload: string[];
}

const PAYLOAD_HASH_ALGORITHM =
  'sha256 over, for each payload file sorted by POSIX path: "<path>\\n<sha256>\\n<sizeBytes>\\n"';

/** Canonical, single implementation of the payload hash. */
export function computePayloadManifest(input: {
  runId: string;
  files: Array<{ path: string; sizeBytes: number; sha256: string }>;
  excluded: readonly string[];
  hash: (s: string) => string;
}): PayloadManifest {
  const files = [...input.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const body = files.map((f) => `${f.path}\n${f.sha256}\n${f.sizeBytes}\n`).join('');
  return {
    schemaVersion: 'dividend_low_vol_stock_v3.payload-manifest.v2',
    runId: input.runId,
    role: 'Layer A payload, fixed before any Layer-A artefact is ingested.',
    payloadHash: input.hash(body),
    payloadHashCovers: PAYLOAD_HASH_ALGORITHM,
    files,
    excludedFromPayload: [...input.excluded].sort(),
  };
}

export interface PayloadBindingInputs {
  runId: string;
  /** Recomputed from the staged bytes right now. */
  recomputed: PayloadManifest;
  manifest: PayloadManifest | null;
  /** payloadHash recorded by each downstream artefact (null when absent). */
  bindings: Record<string, string | null | undefined>;
}

/**
 * Prove the causal chain payload -> preflight -> readiness -> release.
 * Any drift, a missing entry or an undeclared extra payload file is a
 * problem; the caller exits non-zero.
 */
export function verifyPayloadBinding(i: PayloadBindingInputs): { problems: string[]; checks: Record<string, boolean> } {
  const problems: string[] = [];
  const flag = (ok: boolean, msg: string): void => { if (!ok) problems.push(msg); };
  const m = i.manifest;
  flag(m !== null, 'payload-manifest.json is missing');
  if (m === null) return { problems, checks: {} };
  flag(m.runId === i.runId, `payload manifest runId ${m.runId} != ${i.runId}`);
  flag(m.payloadHash === i.recomputed.payloadHash,
    `payloadHash drift: manifest=${m.payloadHash.slice(0, 16)} recomputed=${i.recomputed.payloadHash.slice(0, 16)}`);

  // The manifest must describe exactly the payload files present.
  const manifestPaths = m.files.map((f) => f.path);
  const recomputedPaths = i.recomputed.files.map((f) => f.path);
  const missingEntries = recomputedPaths.filter((p) => !manifestPaths.includes(p));
  const staleEntries = manifestPaths.filter((p) => !recomputedPaths.includes(p));
  flag(missingEntries.length === 0, `payload files present but absent from the manifest: ${missingEntries.join(', ')}`);
  flag(staleEntries.length === 0, `payload manifest lists files that are not payload: ${staleEntries.join(', ')}`);
  for (const f of i.recomputed.files) {
    const declared = m.files.find((x) => x.path === f.path);
    if (declared && (declared.sha256 !== f.sha256 || declared.sizeBytes !== f.sizeBytes)) {
      problems.push(`payload entry drifted: ${f.path} (manifest ${declared.sha256.slice(0, 12)} vs actual ${f.sha256.slice(0, 12)})`);
    }
  }

  for (const [name, value] of Object.entries(i.bindings)) {
    flag(value === i.recomputed.payloadHash,
      `${name} payloadHash is stale or absent: ${String(value).slice(0, 16)} vs ${i.recomputed.payloadHash.slice(0, 16)}`);
  }

  const checks = {
    manifestPresent: true,
    runIdMatches: m.runId === i.runId,
    payloadHashRecomputes: m.payloadHash === i.recomputed.payloadHash,
    manifestCoversExactlyThePayload: missingEntries.length === 0 && staleEntries.length === 0,
    allDownstreamBindingsMatch: Object.values(i.bindings).every((v) => v === i.recomputed.payloadHash),
  };
  return { problems, checks };
}

/**
 * Every artefact Layer B INGESTS into the staged tree, plus the run's own
 * non-payload metadata. These are produced AFTER the payload hash was fixed,
 * so they can never be payload.
 *
 * `stage-release.ts` ingests EXACTLY `LAYER_B_INGESTED` and the payload
 * exclusion is exactly this list, so the two cannot drift apart and silently
 * invalidate the seal.
 */
export const LAYER_B_INGESTED: readonly string[] = Object.freeze([
  'READINESS_REVIEW.md',
  'active-entrypoint-audit.json',
  'artifact-negative-tests.json',
  'artifact-path-proof.json',
  'candidate-packet.json',
  'checkpoint-proposal.md',
  'determinism-summary.json',
  'f25-contract-proof.json',
  'falsification-F01-F18.json',
  'falsification-F19-F26.json',
  'governance-negative-tests.json',
  'migration-summary.json',
  'old-candidate-immutability.json',
  'payload-binding-proof.json',
  'payload-manifest.json',
  'preflight-result.json',
  'raw-evidence-manifest.json',
  'release-metadata.json',
  'state-consistency-result.json',
  'workstream-proposal.json',
].sort());

/** Everything that is NOT payload. */
export const PAYLOAD_EXCLUDED: readonly string[] = Object.freeze([
  ...LAYER_B_INGESTED,
  'RUN-META.json',
  'SHA256SUMS',
  'SOURCES_SHA256SUMS',
  'coverage-RUN-META.json',
].sort());
