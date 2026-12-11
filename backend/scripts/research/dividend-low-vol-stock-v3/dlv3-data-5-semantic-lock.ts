#!/usr/bin/env node
/**
 * DLV3-DATA-116 (layer 3) — run-owned semantic lock.
 *
 * THIRD and last node of the evidence DAG. It binds the two layers below it
 * into the registry and emits a lock in which NO evidence reference is
 * unpinned:
 *
 *   layer 1  raw-evidence-manifest.json   -> rawEvidenceManifestHash
 *   layer 2  <run>/unit-crosscheck.json   -> crosscheckSha256
 *   layer 3  <run>/semantic-lock.json     -> semanticLockHash  (this file)
 *
 * Rules enforced here, each because the previous round violated it:
 *   * an empty digest is IMPOSSIBLE: every DERIVED reference is resolved to a
 *     concrete sha256 or the builder fails;
 *   * the `runtime-hashed` exemption is gone;
 *   * the derived cross-check path is REWRITTEN to the run-owned path, so one
 *     run can never bind another run's evidence;
 *   * the registry content hash covers businessMeaning, every evidenceRef's
 *     id/kind/path/digest/locator/supports, evidenceBundleHash,
 *     availableAtRule, missingPolicy, transform+version, usable flags and
 *     unverifiedReason;
 *   * the lock also records the PRIMARY FILING evidence: every announcement
 *     PDF and every query-response sidecar that contributed, with digests.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const PRIMARY_DIR = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings');

const {
  FIELD_SEMANTICS_REGISTRY_VERSION,
  DERIVED_CROSSCHECK_PATH,
  resolveRegistry,
  semanticContentHash,
  verifyFieldEvidence,
  TRANSFORMS,
  GATE1_CORE_PIT_FIELDS,
} = await import('../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_OUT = arg('out-dir', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown'));
const RUN_DIR = RUN_OUT;
const CROSSCHECK_ABS = join(RUN_DIR, 'unit-crosscheck.json');
const LOCK_OUT = arg('out', join(RUN_OUT, 'semantic-lock.json'));

function sha256File(p: string): string {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function main(): number {
  const failures: string[] = [];
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  const rawManifestPath = join(PRIMARY_DIR, 'raw-evidence-manifest.json');
  if (!existsSync(rawManifestPath)) { process.stderr.write('raw-evidence-manifest.json missing\n'); return 2; }
  if (!existsSync(CROSSCHECK_ABS)) { process.stderr.write('run-owned unit-crosscheck.json missing; run dlv3-data-5-unit-crosscheck.ts first\n'); return 2; }

  const raw = JSON.parse(readFileSync(rawManifestPath, 'utf8')) as {
    contentHash: string; overall: string; entries: Array<{ path: string; sha256: string; kind: string }>;
  };
  if (raw.overall !== 'pass') failures.push(`raw evidence manifest overall=${raw.overall}`);

  const crosscheck = JSON.parse(readFileSync(CROSSCHECK_ABS, 'utf8')) as {
    runId: string; rawEvidenceManifestHash: string; overall: string; failures: string[];
    roeAvg: { pass: boolean }; npMargin: { pass: boolean };
    auditUniverse: { expectedCount: number; observedCount: number; missingCount: number; missingIdentities: string[]; complete: boolean };
  };
  // G1-R5-01: the lock may not bind a cross-check whose evidence universe is
  // incomplete, even if the surviving records happen to clear the thresholds.
  if (crosscheck.auditUniverse && !crosscheck.auditUniverse.complete) {
    failures.push(
      `audit universe incomplete: ${crosscheck.auditUniverse.missingCount} expected primary source(s) missing ` +
      `(${crosscheck.auditUniverse.missingIdentities.slice(0, 5).join(', ')}); a lock may not be bound`,
    );
  }
  for (const cf of crosscheck.failures ?? []) failures.push(`cross-check: ${cf}`);
  if (crosscheck.runId !== RUN_ID) failures.push(`cross-check runId ${crosscheck.runId} != ${RUN_ID}`);
  if (crosscheck.rawEvidenceManifestHash !== raw.contentHash) {
    failures.push('cross-check does not pin THIS run\'s raw evidence manifest hash');
  }
  // Record the CANONICAL FINAL path, never the physical one. A staged
  // release is assembled under `.staging-<runId>` and published by an atomic
  // rename, so a reference to the staging path would stop resolving the moment
  // the candidate is published — which would silently invalidate every pinned
  // reference in the published tree.
  const crosscheckRel = `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/${RUN_ID}/unit-crosscheck.json`;
  const crosscheckSha = sha256File(CROSSCHECK_ABS);

  // Bindings for DERIVED refs: the run-owned cross-check digest.
  const bindings: Record<string, string> = { [DERIVED_CROSSCHECK_PATH]: crosscheckSha };

  // Rewrite the placeholder path to the run-owned cross-check for EVERY
  // derived ref, so the lock names the artifact it actually hashed.
  let registry;
  try {
    registry = resolveRegistry(bindings);
  } catch (e) {
    failures.push((e as Error).message);
    process.stderr.write(`FAIL: ${failures.join('; ')}\n`);
    return 1;
  }
  for (const f of Object.values(registry)) {
    for (const ref of f.evidenceRefs) {
      if (ref.path === DERIVED_CROSSCHECK_PATH) ref.path = crosscheckRel;
    }
  }

  // Every pinned reference must resolve on disk AND hash to its digest.
  const verifyOut: Array<Record<string, unknown>> = [];
  /**
   * Resolve a recorded (canonical FINAL) path during a staged build: the file
   * currently lives under the staging directory and will only be at the final
   * path after the atomic rename. Verification therefore accepts either
   * location, while the RECORDED identity stays the canonical final path so
   * the published candidate verifies unchanged.
   */
  const stagedPrefix = relative(REPO_ROOT, RUN_OUT).split(/[\\/]/).join('/');
  const resolveRef = (rel: string): string => {
    const canonical = resolve(REPO_ROOT, rel);
    if (existsSync(canonical)) return canonical;
    if (stagedPrefix) {
      const rest = rel.replace(/^backend\/data\/gpt-audit\/dividend-low-vol-stock-v3\/runs\/[^/]+\//, '');
      const staged = resolve(RUN_OUT, rest);
      if (existsSync(staged)) return staged;
    }
    return canonical;
  };
  for (const [name, f] of Object.entries(registry)) {
    const results = verifyFieldEvidence(name, f, resolveRef, (abs) =>
      existsSync(abs) ? sha256File(abs) : null);
    for (const r of results) {
      verifyOut.push({ field: name, ...r });
      if (!r.ok) failures.push(`${name}/${r.evidenceId}: ${r.reason}`);
    }
  }
  // A cross-check report that did not prove a field may not back a verified
  // claim about it.
  for (const [name, f] of Object.entries(registry)) {
    if (!f.verified) continue;
    if ((name === 'roeAvg' || name === 'npMargin') && crosscheck[name]?.pass !== true) {
      failures.push(`${name} is verified but the run-owned cross-check did not prove it`);
    }
  }

  const semanticHash = semanticContentHash(registry);

  // Primary-filing evidence that actually contributed an admissible record.
  const crosscheckJson = JSON.parse(readFileSync(CROSSCHECK_ABS, 'utf8')) as {
    roeAvg: { rows: Array<{ admissible: boolean; primaryPdf: string; primaryPdfSha256: string; sourceUrl: string | null; announcementDate: string | null; acquisitionSidecar: string | null; acquisitionSidecarSha256: string | null }> };
    npMargin: { rows: Array<{ admissible: boolean; primaryPdf: string; primaryPdfSha256: string; sourceUrl: string | null; announcementDate: string | null; acquisitionSidecar: string | null; acquisitionSidecarSha256: string | null }> };
  };
  const usedPdfs = new Map<string, Record<string, unknown>>();
  for (const row of [...crosscheckJson.roeAvg.rows, ...crosscheckJson.npMargin.rows]) {
    if (row.admissible !== true) continue;
    if (!row.sourceUrl || !row.announcementDate || !row.acquisitionSidecarSha256) {
      failures.push(`admissible record ${row.primaryPdf} lacks sourceUrl/announcementDate/sidecar hash`);
      continue;
    }
    // probe_primary_filings.py records paths relative to the BACKEND root;
    // the DAG is repo-relative throughout. Normalise here, once.
    const repoRel = row.primaryPdf.startsWith('backend/')
      ? row.primaryPdf
      : `backend/${row.primaryPdf}`;
    if (!existsSync(resolve(REPO_ROOT, repoRel))) {
      failures.push(`admissible filing is not resolvable at repo-relative path ${repoRel}`);
      continue;
    }
    usedPdfs.set(repoRel, {
      path: repoRel, sha256: row.primaryPdfSha256, sourceUrl: row.sourceUrl,
      announcementDate: row.announcementDate,
      acquisitionSidecar: row.acquisitionSidecar && row.acquisitionSidecar.startsWith('backend/')
        ? row.acquisitionSidecar
        : row.acquisitionSidecar ? `backend/${row.acquisitionSidecar}` : null,
      acquisitionSidecarSha256: row.acquisitionSidecarSha256,
    });
  }

  const lock = {
    schemaVersion: 'dividend_low_vol_stock_v3.semantic-lock.v1',
    layer: 3,
    runId: RUN_ID,
    dag: {
      layer1RawEvidenceManifest: {
        path: relative(REPO_ROOT, rawManifestPath).split(/[\\/]/).join('/'),
        sha256: sha256File(rawManifestPath),
        contentHash: raw.contentHash,
        entryCount: raw.entries.length,
      },
      layer2RunOwnedCrossCheck: {
        path: crosscheckRel, sha256: crosscheckSha,
        overall: crosscheck.overall,
        roeAvgVerdict: crosscheck.roeAvg.pass ? 'ratio_fraction_CONFIRMED' : 'NOT_PROVEN',
        npMarginVerdict: crosscheck.npMargin.pass ? 'ratio_fraction_CONFIRMED' : 'NOT_PROVEN',
      },
    },
    registryVersion: FIELD_SEMANTICS_REGISTRY_VERSION,
    semanticContentHash: semanticHash,
    semanticContentHashCovers:
      'per field: providerColumn, businessMeaning, providerStorageUnit, canonicalUnit, transformId@Version, ' +
      'availableAtRule, missingPolicy, verified, evidenceGrade, evidenceBundleHash, usableForStrategyFilter, ' +
      'usableForCoverageNumerator, unverifiedReason, evidenceExample, and every evidenceRef ' +
      '(evidenceId, kind, path, sha256, locator, supports)',
    transforms: Object.fromEntries(
      Object.entries(TRANSFORMS).map(([k, v]) => [k, { transformId: v.transformId, transformVersion: v.transformVersion, description: v.description }]),
    ),
    transformApplicability: Object.fromEntries(
      Object.entries(registry).map(([k, f]) => [k, { transformId: f.transformId, transformVersion: f.transformVersion, appliesWhen: f.canonicalUnit !== 'unknown' && f.verified }]),
    ),
    gate1CorePITFields: GATE1_CORE_PIT_FIELDS,
    registry,
    crosscheckPathIsCanonicalFinalPath: true,
    auditUniverse: crosscheck.auditUniverse ?? null,
    primaryFilingEvidence: {
      admissibleRecords: usedPdfs.size,
      note: 'Only filings behind an ADMISSIBLE cross-check record are listed; every one carries its announcement URL, announcement date, PDF digest and query-response sidecar digest.',
      files: [...usedPdfs.values()].sort((a, b) => ((a.path as string) < (b.path as string) ? -1 : 1)),
    },
    evidenceVerification: verifyOut,
    unpinnedReferences: verifyOut.filter((v) => v.ok !== true).length,
    failures,
    overall: failures.length === 0 ? 'pass' : 'fail',
  };
  mkdirSync(dirname(LOCK_OUT), { recursive: true });
  writeFileSync(LOCK_OUT, `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
  const lockSha = sha256File(LOCK_OUT);

  process.stdout.write('DLV3-DATA-116 semantic lock (layer 3)\n');
  process.stdout.write('===========================================\n');
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write(`  layer1 contentHash=${raw.contentHash}\n`);
  process.stdout.write(`  layer2 sha256      =${crosscheckSha}\n`);
  process.stdout.write(`  registry          =${FIELD_SEMANTICS_REGISTRY_VERSION} semanticContentHash=${semanticHash}\n`);
  process.stdout.write(`  evidence refs     =${verifyOut.length} verified, ${lock.unpinnedReferences} unpinned\n`);
  process.stdout.write(`  primary filings   =${usedPdfs.size} admissible with full provenance\n`);
  process.stdout.write(`  wrote ${relative(BACKEND_ROOT, LOCK_OUT)}\n  semanticLockSha256=${lockSha}\n`);
  if (failures.length > 0) {
    for (const f of failures.slice(0, 20)) process.stderr.write(`  FAIL ${f}\n`);
    process.stdout.write(`FAIL: ${failures.length} semantic-lock problem(s)\n`);
    return 1;
  }
  process.stdout.write('PASS: every verified field is bound to concrete, on-disk, hash-matching evidence\n');
  return 0;
}

process.exit(main());
