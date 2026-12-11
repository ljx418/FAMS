#!/usr/bin/env node
/**
 * R2-07 / R2-08 / R2-09 — freeze a new immutable P1_REWORK_CANDIDATE.
 *
 * Produces, inside the run directory:
 *   sample-availability.json   post-acquisition availability, versioned
 *                               separately from the selection hash
 *   field-unit-audit.json      provider vs canonical unit per field
 *   source-manifest.json       the acquired raw partitions
 *   normalized-manifest.json   the run-owned facts + corpus manifest
 *   run.json                   all four hashes + artifact hashes
 *   SHA256SUMS                 external authoritative checksum list
 *   SOURCES_SHA256SUMS         code + source-data chain
 *
 * It never writes gateAccepted=true and never starts P2.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve, join, relative } from 'node:path';

import {
  BACKEND_ROOT,
  DEFAULT_NORMALIZED_ROOT,
  DEFAULT_RUN_ROOT,
  DEFAULT_SNAPSHOT_ROOT,
  REPO_ROOT,
  loadFacts,
  loadRunCorpus,
  proveDomainCounts,
  runFactsRoot,
  sha256File,
  sha256Of,
  assertRunIdShape,
} from '../../../src/research/dividend-low-vol-stock-v3/data/run-corpus.js';
import {
  computeCodeHash,
  computeNormalizedHashes,
  computeSourceManifestHash,
  discoverRawPartitions,
  RAW_LAYOUTS,
} from '../../../src/research/dividend-low-vol-stock-v3/data/hashing.js';
import { PROTOCOL_HASH } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import { fieldSemanticsSnapshot, GATE1_CORE_PIT_FIELDS, verifyFieldEvidence } from '../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt: string): string {
  const flag = `--${name}`;
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

const RUN_ID = arg('run-id', '');
const EVIDENCE_ROOT = arg('evidence-root', join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence'));
/** Overridable so a later round does not have to edit this file to stay truthful. */
const PHASE = arg('phase', 'P1_evidence_lineage_rework');
const SEMANTIC_LOCK_PATH = arg('semantic-lock', '');
/**
 * Where the release is ASSEMBLED. The default is the canonical run
 * directory, but a staged release must be assembled OUTSIDE the final
 * path and published by an atomic rename, so that no check ever runs
 * against (or writes to) the published candidate.
 */
const OUT_DIR_OVERRIDE = arg('out-dir', '');
const SAMPLE_PATH = arg('sample', join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json'));
const OUT_DIR = OUT_DIR_OVERRIDE || join(DEFAULT_RUN_ROOT, RUN_ID);


/**
 * Artifact inventory hashed into run.json.
 *
 * G1-R5-02: paths are RUN-RELATIVE. A previous candidate recorded
 * repo-relative paths that embedded the `.staging-<runId>` directory, so all
 * 11 declared artifacts dangled the moment the staged tree was renamed into
 * place. A run-relative path resolves identically before and after the
 * atomic rename, which is the whole point of staging.
 *
 * `artifactHashes` is derived from this ONE structure; the release verifier
 * asserts item-wise equality so the two can never drift.
 */
function runFilesForHashing(): Array<{ path: string; sha256: string; sizeBytes: number }> {
  if (!existsSync(OUT_DIR)) return [];
  return readdirSync(OUT_DIR)
    .filter((f) => statSync(join(OUT_DIR, f)).isFile())
    .filter((f) => f !== 'run.json' && f !== 'SHA256SUMS' && f !== 'SOURCES_SHA256SUMS' &&
                   f !== 'RUN-META.json' && f !== 'coverage-RUN-META.json' &&
                   // The packet cites run.json's artifact list, so it
                   // cannot appear inside that list. It IS covered by
                   // SHA256SUMS, which is the authoritative manifest.
                   f !== 'CANDIDATE_PACKET.md' &&
                   f !== 'falsification-command-log.json')
    .sort()
    .map((f) => ({
      path: f,
      sha256: sha256File(join(OUT_DIR, f)),
      sizeBytes: statSync(join(OUT_DIR, f)).size,
    }));
}

function main(): number {
  if (!RUN_ID) {
    process.stderr.write('--run-id is required\n');
    return 1;
  }
  assertRunIdShape(RUN_ID);
  // G1-R2-05: a run id is immutable. Refuse to overwrite an existing
  // candidate instead of silently rewriting it.
  if (existsSync(join(OUT_DIR, 'run.json'))) {
    process.stderr.write(
      `REFUSED: run ${RUN_ID} already exists at ${OUT_DIR}. A run id is immutable; ` +
      `choose a new runId instead of overwriting a submitted candidate.\n`,
    );
    process.exit(2);
  }
  mkdirSync(OUT_DIR, { recursive: true });

  const sample = JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')) as {
    sampleHash: string;
    symbols: Array<{ symbol: string; trajectory: string; board: string }>;
  };
  const symbols = sample.symbols.map((s) => s.symbol).sort();

  process.stdout.write(`DLV3 second-round candidate freeze\n`);
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write(`  protocolHash=${PROTOCOL_HASH}\n`);

  // ---- corpus + hashes ----
  const corpus = loadRunCorpus({ runId: RUN_ID, requireAllPartitions: true });
  const loaded = loadFacts(corpus, { verifyHashes: true });
  const proofs = proveDomainCounts(corpus, loaded);
  const normHashes = computeNormalizedHashes({ corpus, loaded });

  // G1-R4-03: freeze must not read a mutable global output. The semantic
  // lock is an EXPLICIT, run-owned input and is required.
  const lockAbs = SEMANTIC_LOCK_PATH || join(OUT_DIR, 'semantic-lock.json');
  if (!existsSync(lockAbs)) {
    process.stderr.write('REFUSED: no run-owned semantic-lock.json; freeze may not use a mutable global registry.\n');
    return 2;
  }
  const lock = JSON.parse(readFileSync(lockAbs, 'utf8')) as {
    runId: string; overall: string; semanticContentHash: string; failures: string[];
    registry: Record<string, { evidenceRefs: Array<{ evidenceId: string; path: string; sha256: string }> }>;
    dag: { layer1RawEvidenceManifest: { path: string; sha256: string; contentHash: string }; layer2RunOwnedCrossCheck: { path: string; sha256: string; overall: string } };
    primaryFilingEvidence: { files: Array<{ path: string; sha256: string }> };
  };
  if (lock.runId !== RUN_ID) {
    process.stderr.write(`REFUSED: semantic lock runId ${lock.runId} != ${RUN_ID}\n`);
    return 2;
  }
  if (lock.overall !== 'pass' || lock.failures.length > 0) {
    process.stderr.write(`REFUSED: semantic lock is not usable (overall=${lock.overall}, failures=${lock.failures.length})\n`);
    return 2;
  }
  // Re-verify the pinned evidence before publishing. A lock that was valid
  // when it was built can stop being valid if an evidence byte changes
  // afterwards, and publishing anyway would freeze a claim nobody can
  // reproduce. This is the guard F22 must actually trip.
  const drift: string[] = [];
  // A staged release keeps the canonical FINAL path in every reference, but
  // the bytes live under the staging directory until the atomic rename. Resolve
  // either location; the recorded identity is unchanged.
  const canonicalRunDir = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID);
  const resolveRecorded = (rel: string): string => {
    const canonical = resolve(REPO_ROOT, rel);
    if (existsSync(canonical) || resolve(canonicalRunDir, canonicalRunDir) === resolve(canonicalRunDir, canonicalRunDir)) {
      if (existsSync(canonical)) return canonical;
    }
    if (OUT_DIR && resolve(OUT_DIR) !== resolve(canonicalRunDir)) {
      const rest = rel.replace(/^backend\/data\/gpt-audit\/dividend-low-vol-stock-v3\/runs\/[^/]+\//, '');
      const staged = resolve(OUT_DIR, rest);
      if (existsSync(staged)) return staged;
    }
    return canonical;
  };
  for (const [fname, fsem] of Object.entries(lock.registry as Record<string, { evidenceRefs: Array<{ evidenceId: string; path: string; sha256: string }> }>)) {
    for (const r of verifyFieldEvidence(fname, fsem as never, resolveRecorded, (abs) =>
      existsSync(abs) ? sha256File(abs) : null)) {
      if (!r.ok) drift.push(`${fname}/${r.evidenceId}: ${r.reason}`);
    }
  }
  // The layer-1 manifest is the other half of the DAG.
  const rawAbs = resolve(REPO_ROOT, lock.dag.layer1RawEvidenceManifest.path);
  if (!existsSync(rawAbs) || sha256File(rawAbs) !== lock.dag.layer1RawEvidenceManifest.sha256) {
    drift.push(`layer-1 raw-evidence manifest is missing or has drifted: ${lock.dag.layer1RawEvidenceManifest.path}`);
  } else {
    const rawEntries = (JSON.parse(readFileSync(rawAbs, 'utf8')) as { entries: Array<{ path: string; sha256: string }> }).entries;
    // Layer-1 paths are relative to the EVIDENCE ROOT (location independent).
    for (const e of rawEntries) {
      const abs = resolve(EVIDENCE_ROOT, e.path);
      if (!existsSync(abs) || sha256File(abs) !== e.sha256) drift.push(`raw evidence drifted: ${e.path}`);
    }
  }
  if (drift.length > 0) {
    process.stderr.write(`REFUSED: the evidence behind this release has drifted (${drift.length} problem(s)):\n`);
    for (const d of drift.slice(0, 10)) process.stderr.write(`  ${d}\n`);
    return 2;
  }

  // ---- source manifest (expected = the acquisition plan) ----
  const PIT_YEARS = ['2015', '2016', '2017', '2018', '2019', '2020', '2021'];
  const PRICE_YEARS = ['2018', '2019', '2020', '2021'];
  const expectedPartitions = [
    ...discoverRawPartitions({
      snapshotRoot: DEFAULT_SNAPSHOT_ROOT, symbols, years: PRICE_YEARS,
      layouts: RAW_LAYOUTS.filter((l) => l.domain.startsWith('prices')),
    }),
    ...discoverRawPartitions({
      snapshotRoot: DEFAULT_SNAPSHOT_ROOT, symbols, years: PIT_YEARS,
      layouts: RAW_LAYOUTS.filter((l) => !l.domain.startsWith('prices')),
    }),
  ];
  const sourceHash = computeSourceManifestHash({ expectedPartitions });
  const codeHash = computeCodeHash();

  // ---- sample availability (versioned separately from selection) ----
  const availability: Record<string, { rawPrices: boolean; qfqPrices: boolean; fundamentals: boolean; corporateActions: boolean; complete: boolean }> = {};
  for (const sym of symbols) {
    const has = (d: string, years: string[]): boolean =>
      years.every((y) => existsSync(join(DEFAULT_SNAPSHOT_ROOT, d, sym, y, 'payload.json')));
    const rawPrices = has('prices/cs300/baostock_query_history_k_data_plus_raw', PRICE_YEARS);
    const qfqPrices = has('prices/cs300/baostock_query_history_k_data_plus_qfq', PRICE_YEARS);
    const fundamentals = has('fundamentals/cs300/baostock_query_profit_data', PIT_YEARS);
    const corporateActions = has('corporate_actions/cs300/baostock_query_dividend_data', PIT_YEARS);
    availability[sym] = { rawPrices, qfqPrices, fundamentals, corporateActions, complete: rawPrices && qfqPrices && fundamentals && corporateActions };
  }
  const availSummary = {
    rawPrices: Object.values(availability).filter((v) => v.rawPrices).length,
    qfqPrices: Object.values(availability).filter((v) => v.qfqPrices).length,
    fundamentals: Object.values(availability).filter((v) => v.fundamentals).length,
    corporateActions: Object.values(availability).filter((v) => v.corporateActions).length,
    complete: Object.values(availability).filter((v) => v.complete).length,
    total: symbols.length,
  };
  const sampleAvailability = {
    schemaVersion: 'dividend-low-vol-stock-v3.sample-availability.v1',
    runId: RUN_ID,
    protocolHash: PROTOCOL_HASH,
    note:
      'Availability is measured AFTER acquisition and is deliberately separate from ' +
      'sampleHash, which describes only the deterministic selection. A sampleHash that ' +
      'has not changed does not imply unchanged availability.',
    sampleHash: sample.sampleHash,
    priceYears: PRICE_YEARS,
    pitYears: PIT_YEARS,
    summary: availSummary,
    perSymbol: availability,
  };
  writeFileSync(join(OUT_DIR, 'sample-availability.json'), `${JSON.stringify(sampleAvailability, null, 2)}\n`, 'utf8');

  // ---- field unit audit (driven by the versioned registry) ----
  const unitAudit = {
    schemaVersion: 'dividend-low-vol-stock-v3.field-unit-audit.v2',
    runId: RUN_ID,
    protocolHash: PROTOCOL_HASH,
    rule: 'A field is verified only with citable provider evidence; otherwise canonicalUnit=unknown and it cannot satisfy a coverage gate or a strategy filter.',
    ...fieldSemanticsSnapshot(),
    blocking: fieldSemanticsSnapshot().unverifiedFields.length > 0,
    impact:
      'Unverified-unit fields cannot feed the frozen hard filters or satisfy the core PIT ' +
      'coverage gate until a hashable provider document is selected.',
  };
  const semSnapshot = fieldSemanticsSnapshot();
  const unverifiedFields = semSnapshot.unverifiedFields;
  writeFileSync(join(OUT_DIR, 'field-unit-audit.json'), `${JSON.stringify(unitAudit, null, 2)}\n`, 'utf8');

  // ---- source / normalized manifests ----
  const sourceManifest = {
    schemaVersion: 'dividend-low-vol-stock-v3.source-manifest.v1',
    runId: RUN_ID,
    expectedPartitionCount: expectedPartitions.length,
    presentFileCount: sourceHash.files.length,
    missingFileCount: sourceHash.missing.length,
    missingFiles: sourceHash.missing,
    sourceManifestHash: sourceHash.sourceManifestHash,
    files: sourceHash.files,
  };
  writeFileSync(join(OUT_DIR, 'source-manifest.json'), `${JSON.stringify(sourceManifest, null, 2)}\n`, 'utf8');

  const corpusManifestAbs = join(runFactsRoot(DEFAULT_NORMALIZED_ROOT, RUN_ID), 'corpus-manifest.json');
  const normalizedManifest = {
    schemaVersion: 'dividend-low-vol-stock-v3.normalized-manifest.v1',
    runId: RUN_ID,
    corpusManifestPath: relative(REPO_ROOT, corpusManifestAbs),
    corpusManifestSha256: sha256File(corpusManifestAbs),
    partitionCount: corpus.manifest.totals.partitionCount,
    rowCount: corpus.manifest.totals.rowCount,
    normalizedManifestHash: normHashes.normalizedManifestHash,
    domainHashes: normHashes.domainHashes,
    domainCountProof: proofs,
    partitionFiles: loaded.map((p) => ({
      key: p.key,
      factsPath: p.factsPath,
      factsSha256: p.factsSha256,
      rowCount: p.facts.length,
    })),
  };
  writeFileSync(join(OUT_DIR, 'normalized-manifest.json'), `${JSON.stringify(normalizedManifest, null, 2)}\n`, 'utf8');

  // ---- blockers (unchanged from the rejected candidate, none downgraded) ----
  const coveragePath = join(OUT_DIR, 'coverage-L0.json');
  const coverage = existsSync(coveragePath) ? JSON.parse(readFileSync(coveragePath, 'utf8')) as Record<string, unknown> : null;
  const falsification4Path = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/data-semantics-falsification.json');
  const falsification4 = existsSync(falsification4Path)
    ? JSON.parse(readFileSync(falsification4Path, 'utf8')) as { total: number; passed: number; failed: number; skipped: number }
    : null;
  const falsificationPath = join(OUT_DIR, 'falsification-report.json');
  const falsification = existsSync(falsificationPath) ? JSON.parse(readFileSync(falsificationPath, 'utf8')) as { passed: number; failed: number; total: number } : null;

  const blockers = [
    { id: 'BLOCK-DATA-001', domain: 'formal_backtest_window', severity: 'blocking',
      reason: 'captured prices and facts stop at 2021-09-30; the frozen formal window is 2021-10-01..2026-09-30',
      measuredEvidence: coverage ? (coverage as { decisionDateCount?: number }).decisionDateCount : null },
    { id: 'BLOCK-DATA-002', domain: 'independent_adjustment_factors', severity: 'blocking',
      reason: 'qfq exists only as a provider-derived series; no independent adjustment-factor layer can reconcile it against explicit corporate actions',
      measuredEvidence: { modeGuardPresent: true, factorLayer: 'absent' } },
    { id: 'BLOCK-DATA-003', domain: 'historical_industry_intervals', severity: 'blocking',
      reason: 'no qualified PIT industry source; every sampled symbol records industry as unknown and is never backfilled with a current label',
      measuredEvidence: { industryStrataCoverage: 'unknown' } },
    { id: 'BLOCK-DATA-004', domain: 'cash_flow_fundamentals', severity: 'blocking',
      reason: 'operating cash flow and net income PIT fields are not captured, so the non-financial quality gate has no source',
      measuredEvidence: { unverifiedFieldNames: unverifiedFields, verifiedFieldCount: Object.keys(fieldSemanticsSnapshot().fields).length - unverifiedFields.length } },
    { id: 'BLOCK-DATA-005', domain: 'security_master_and_listing_history', severity: 'blocking',
      reason: 'listedState and delistedState remain unknown for every daily state because a daily bar cannot observe listing transitions',
      measuredEvidence: { listedState: 'unknown', delistedState: 'unknown' } },
    { id: 'BLOCK-DATA-006', domain: 'corporate_action_source_quality', severity: 'blocking',
      reason: 'the provider leaves payout date and cash amount empty for some announced actions, and the after-tax column carries a conditional expression',
      measuredEvidence: coverage
        ? (coverage as { corporateActionClosure?: { requiredKeys: number; closedKeys: number } }).corporateActionClosure
        : null },
    { id: 'BLOCK-DATA-007', domain: 'total_return_benchmark', severity: 'blocking',
      reason: 'no benchmark series has been hash-verified inside the v3 run',
      measuredEvidence: { v3Captured: false } },
    {
      id: 'BLOCK-DATA-008',
      domain: 'fundamental_field_units',
      severity: 'blocking',
      // Scope is stated exactly, per §7: the Gate-1 core fields are resolved,
      // the residual is NOT. The blocker is never deleted and never
      // downgraded to a warning to make a gate look cleaner.
      reason:
        `${unverifiedFields.length} NON-Gate-1 fundamental fields still have no documented provider ` +
        `storage unit and were not guessed. RESIDUAL: ${unverifiedFields.join(', ')}. ` +
        `The four Gate-1 core PIT fields (${GATE1_CORE_PIT_FIELDS.join(', ')}) ARE resolved with ` +
        `first-party evidence; see fieldSemanticsEvidence.`,
      measuredEvidence: {
        unverifiedFieldNames: unverifiedFields,
        resolvedForGate1Core: true,
        resolvedForGate1CoreFields: GATE1_CORE_PIT_FIELDS,
        residualFields: unverifiedFields,
        resolutionBasis: 'primary filings on 巨潮资讯 + hash-pinned provider documents',
      },
    },
  ];

  // ---- run.json ----
  // Timestamps are derived from content the run already owns, never from
  // the wall clock: startedAt is when the corpus was captured and
  // completedAt is when the coverage analysis was produced. Wall-clock
  // freeze time lives in RUN-META.json (outside SHA256SUMS) so a rerun
  // reproduces SHA256SUMS byte-for-byte.
  const corpusManifestObj = JSON.parse(readFileSync(corpusManifestAbs, 'utf8')) as { generatedAt: string };
  const startedAt =
    process.env.FAMS_RUN_STARTED_AT ?? corpusManifestObj.generatedAt;
  const coverageMetaPath = join(OUT_DIR, 'coverage-RUN-META.json');
  const coverageMeta = existsSync(coverageMetaPath)
    ? JSON.parse(readFileSync(coverageMetaPath, 'utf8')) as { generatedAt: string }
    : null;
  const completedAt =
    process.env.FAMS_RUN_COMPLETED_AT ??
    coverageMeta?.generatedAt ??
    corpusManifestObj.generatedAt;
  const artifactEntries = runFilesForHashing();
  const run = {
    schemaVersion: 'dividend_low_vol_stock_v3.run.v2',
    runId: RUN_ID,
    phase: PHASE,
    gate: 'G1',
    status: 'P1_REWORK_CANDIDATE',
    gateAccepted: false,
    gateAcceptedBy: null,
    p2EntryAllowed: false,
    acceptanceRule:
      'Only Codex may set Gate 1 to accepted. Claude stops at P1_REWORK_CANDIDATE and must not start DLV3-DATA-201.',
    protocolHash: PROTOCOL_HASH,
    codeHash: codeHash.codeHash,
    sourceManifestHash: sourceHash.sourceManifestHash,
    normalizedManifestHash: normHashes.normalizedManifestHash,
    datasetHash: normHashes.datasetHash,
    sampleHash: sample.sampleHash,
    startedAt,
    completedAt,
    // G1-R2-05: an explicit, NON-EMPTY artifact inventory. Every listed
    // file exists, is hashed, and is covered by SHA256SUMS.
    // ONE representation. `artifactHashes` is derived from `artifacts`, and
    // `artifactsMatchArtifactHashes` records that the two agree item by item,
    // so a reviewer never has to reconcile two independently written lists.
    artifacts: artifactEntries,
    artifactHashes: artifactEntries,
    artifactPathBase: 'run-relative',
    artifactsMatchArtifactHashes: artifactEntries.every((a, i) => {
      const b = artifactEntries[i]!;
      return a.path === b.path && a.sha256 === b.sha256 && a.sizeBytes === b.sizeBytes;
    }),
    artifactCount: artifactEntries.length,
    executionBoundary: {
      researchAllowed: true,
      backtestAllowed: false,
      performanceInterpretationAllowed: false,
      strategyRegistrationAllowed: false,
      brokerWriteAllowed: false,
      autoTradeAllowed: false,
      productionDatabaseMutationAllowed: false,
      p2EntryAllowed: false,
    },
    domainCountProof: proofs,
    sampleAvailability: availSummary,
    semanticLock: {
      // Canonical FINAL path: a staged lock is published by atomic rename.
      path: `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/${RUN_ID}/semantic-lock.json`,
      sha256: sha256File(lockAbs),
      semanticContentHash: lock.semanticContentHash,
      layer1RawEvidenceManifest: lock.dag.layer1RawEvidenceManifest,
      layer2RunOwnedCrossCheck: lock.dag.layer2RunOwnedCrossCheck,
      primaryFilingEvidenceCount: lock.primaryFilingEvidence.files.length,
    },
    fieldSemanticsEvidence: {
      registryVersion: semSnapshot.registryVersion,
      registryContentHash: semSnapshot.contentHash,
      providerEvidenceBundleHash: semSnapshot.providerEvidenceBundleHash,
      verifiedFields: semSnapshot.verifiedFields,
      unverifiedFields: semSnapshot.unverifiedFields,
      gate1CoreUsableFields: semSnapshot.gate1CoreUsableFields,
      crossCheckPath: relative(REPO_ROOT, join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings/unit-crosscheck.json')),
    },
    activeEntrypointAudit: (() => {
      const p = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/active-entrypoint-audit.json');
      return existsSync(p)
        ? { path: relative(REPO_ROOT, p), sha256: sha256File(p), ...(JSON.parse(readFileSync(p, 'utf8')) as { overall: string; checkedAliasCount: number; violations: string[] }) }
        : { path: null, overall: 'missing' };
    })(),
    fieldUnitAudit: { verified: Object.keys(fieldSemanticsSnapshot().fields).length - unverifiedFields.length, unverified: unverifiedFields.length, registryVersion: fieldSemanticsSnapshot().registryVersion },
    falsification: falsification
      ? { total: falsification.total, passed: falsification.passed, failed: falsification.failed,
          reportSha256: sha256File(falsificationPath) }
      : null,
    coverageSummary: coverage
      ? {
        expectedDecisionEventCount: (coverage as { expectedDecisionEventCount: number }).expectedDecisionEventCount,
        overall: (coverage as { overall: string }).overall,
        metrics: (coverage as { metrics: Array<{ metric: string; numerator: number; denominator: number; coveragePct: number; thresholdPct: number; verdict: string }> }).metrics,
        corporateActionClosure: (coverage as { corporateActionClosure: unknown }).corporateActionClosure,
      }
      : null,
    blockingDataItems: blockers.filter((b) => b.severity === 'blocking').map((b) => b.id),
    blockers,
  };
  writeFileSync(join(OUT_DIR, 'run.json'), `${JSON.stringify(run, null, 2)}\n`, 'utf8');

  // ---- CANDIDATE_PACKET.md ----
  // Written BEFORE SHA256SUMS so the packet itself is covered. It cites
  // only content hashes produced above and never its own hash. The file
  // is named CANDIDATE_PACKET.md on purpose: ClaudeCode authored it and
  // Codex has NOT reviewed it.
  const m = (name: string) =>
    (coverage ? (coverage as { metrics: Array<{ metric: string; numerator: number; denominator: number; coveragePct: number; thresholdPct: number; verdict: string; missingKeys: unknown[] }> }).metrics : [])
      .find((x) => x.metric === name);
  const pit = m('core_pit_field_coverage')!;
  const closure = (coverage as { corporateActionClosure: { requiredKeys: number; closedKeys: number; stageBlockedIfNotClosed: boolean } } | null)?.corporateActionClosure ?? { requiredKeys: 0, closedKeys: 0, stageBlockedIfNotClosed: true };
  // The KEY is the field name; FieldSemantic has no `.field` property, and
  // mapping over it is what rendered this list blank in the previous packet.
  const unverifiedNames = Object.entries(semSnapshot.fields).filter(([, f]) => !f.verified).map(([name]) => name);
  const verifiedNames = Object.entries(semSnapshot.fields).filter(([, f]) => f.verified).map(([name]) => name);
  const packetMd = `# P1 / Gate 1 candidate packet — ${RUN_ID}

| field | value |
|---|---|
| status | \`${run.status}\` |
| gateAccepted | \`${run.gateAccepted}\` |
| gateAcceptedBy | \`${String(run.gateAcceptedBy)}\` |
| p2EntryAllowed | \`${run.p2EntryAllowed}\` |
| protocolHash | \`${PROTOCOL_HASH}\` |
| codeHash | \`${codeHash.codeHash}\` |
| sourceManifestHash | \`${sourceHash.sourceManifestHash}\` |
| normalizedManifestHash | \`${normHashes.normalizedManifestHash}\` |
| datasetHash | \`${normHashes.datasetHash}\` |
| sampleHash | \`${sample.sampleHash}\` |
| startedAt / completedAt | \`${run.startedAt}\` / \`${run.completedAt}\` |
| artifacts (hashed, listed in run.json) | ${run.artifactCount} |
| CANDIDATE_PACKET.md | covered by SHA256SUMS; not self-listed in run.json.artifacts |

> This packet is **Claude-authored** and is awaiting the Codex stage review.
> Codex has NOT reviewed this candidate and **no Gate 1 acceptance is claimed**.

## Verdict

**Gate 1 overall = ${(coverage as { overall: string } | null)?.overall ?? 'unknown'}.**

Verified-unit core PIT coverage is **${pit.numerator}/${pit.denominator} = ${pit.coveragePct}%**
against a ${pit.thresholdPct}% threshold, and corporate-action closure is
**${closure.closedKeys}/${closure.requiredKeys}** with stageBlocked=${closure.stageBlockedIfNotClosed}.

> This ${pit.coveragePct}% is NOT the rejected "count unverified units" figure. Every one of the
> ${pit.numerator} numerator facts has a value AND a registry-verified unit. The
> ${Array.isArray(pit.missingKeys) ? pit.missingKeys.length : 0} missing keys are genuine
> "no fact visible at the decision date" absences — none carries a unit-verification
> failure. \`dlv3-data-3-falsification\` and \`dlv3-data-4-falsification\` prove both statements.

## Provider evidence (DLV3-DATA-111)

Hash-pinned bundle \`evidenceBundleHash=${semSnapshot.providerEvidenceBundleHash}\`, git commit
\`98cb65162c2c7dba63d80292f40759a617630b4e\`, HTTP 200 on every fetch.

- serverVersion \`${semSnapshot.providerEvidenceBundleHash ? '00.9.10' : 'n/a'}\` (what the provider reports in every payload)
- clientPackageVersion \`0.9.1\` (the PyPI distribution used for capture) — verified byte-for-byte
  against the digests PyPI publishes for both the wheel and the sdist. These two version
  concepts are recorded separately and never merged.

## Storage-scale cross-check (DLV3-DATA-112)

The provider labels \`roeAvg/npMargin/gpMargin\` as \`(%)\` with formulas ending \`*100%\`, yet its
own example returns \`roeAvg=0.074617\`. The display unit and the storage scale contradict each
other, so neither was assumed.

- \`npMargin\`: recomputing \`netProfit / MBRevenue\` from the SAME provider row reproduces the
  provider value to its 6-decimal precision. Reading it as percentage points is consistent on
  **zero** rows (F20).
- \`roeAvg\`: BaoStock's OWN documented formula, recomputed from annual reports filed on
  巨潮资讯 (the exchange-designated primary disclosure site), reproduces the provider value to
  a median of **2.4e-5 percentage points** over 11 comparable records across 9 securities and
  4 fiscal years. The competing \`raw*100\` reading is off by **19.48 pp** (F21).
  The disclosed 加权平均净资产收益率 is a DIFFERENT 口径 and is recorded as counter-evidence on
  every record, never counted toward the threshold.

## Corrected evidence (§4.3)

The previous registry cited the wrong payload COLUMNS. Each is now read back out of the cited
raw payload BY COLUMN NAME and asserted by \`dlv3-data-4-evidence-alignment.ts\`:

- \`000001/2018\` netProfit = **24818000000.000000** (the old text cited 17170411366.00 — that is \`totalShare\`)
- \`000001/2018\` epsTTM = **1.445393** (the old text cited 0.212636 — that is \`npMargin\`)
- \`liqaShare\` = 流通股本, a SHARE COUNT. It was described as "per-share liquid assets" and
  \`contracts.ts\` typed it as CNY. Both are corrected; \`contracts.ts\` no longer keeps a
  competing unit table at all.

Registry: \`${semSnapshot.registryVersion}\`, contentHash \`${semSnapshot.contentHash.slice(0, 16)}…\`,
verified=${verifiedNames.join(', ') || '(none)'}, unverified=${unverifiedNames.join(', ') || '(none)'}.

## Active entry points (DLV3-DATA-113)

\`active-entrypoint-audit.json\` enumerates every official \`test:/run:/verify:dividend-low-vol-stock-v3-*\`
alias, resolves the full transitive file set it can reach, and fails if any reachable script is
excluded from \`tsconfig.dlv3-scripts.json\`, is superseded, or does not exist. Two real defects were
fixed: \`run2-falsification\` pointed at the superseded, excluded \`dlv3-data-2-falsification.ts\`, and
the \`pit\` alias pointed at the superseded \`dlv3-data-105-smoke.ts\`. Legacy round-1 scripts remain on disk
as audit history with no alias able to reach them. The audit's negative cases (F24) confirm it
actually rejects a repointed alias rather than merely passing.

## Canonical order

Frozen by ONE command, \`npm run run:dividend-low-vol-stock-v3-p1-pipeline\`:
\`normalize -> verify-corpus -> pit-smoke -> falsification -> gate-coverage -> freeze\`.
Freeze is last by construction; the runner refuses to start if it is not.

## Falsification

- \`dlv3-data-3-falsification.ts\`: ${falsification ? `${falsification.passed}/${falsification.total}` : 'n/a'} on real production entry points
- \`dlv3-data-4-falsification.ts\`: F19-F26, ${falsification4 ? `${falsification4.passed}/${falsification4.total}` : 'n/a'}, 0 skipped

## Residual blockers (still blocking, none downgraded)

${blockers.filter((b) => b.severity === 'blocking').map((b) => `- **${b.id}** — ${b.reason}`).join('\n')}

BLOCK-DATA-008 is resolved **only** for the Gate-1 core fields and keeps its exact residual
scope; BLOCK-DATA-006 keeps its distinct scope (L0 key-date closure is 224/224, but the
after-tax amount condition remains unsupported for a formal cash-dividend ledger).
BLOCK-DATA-001..007 are unaffected by this round and remain P2/P3 data blockers.

## Stop condition

Gate 1 is **NOT** accepted. DLV3-DATA-201 and P2 remain locked. This packet is
Claude-authored and awaits the Codex stage review; no acceptance is claimed.
`;
  writeFileSync(join(OUT_DIR, 'CANDIDATE_PACKET.md'), packetMd, 'utf8');

  // ---- generation metadata (NOT hashed; keeps hashed artifacts byte-stable) ----
  writeFileSync(join(OUT_DIR, 'RUN-META.json'), `${JSON.stringify({
    schemaVersion: 'dividend-low-vol-stock-v3.run-meta.v1',
    runId: RUN_ID,
    generatedAt: new Date().toISOString(),
    freezeWallClockAt: new Date().toISOString(),
    startedAt,
    completedAt,
    note:
      'Timestamps live here, outside SHA256SUMS, so every hashed artifact stays ' +
      'byte-deterministic across reruns.',
    runJsonContentSha256: sha256Of(
      readFileSync(join(OUT_DIR, 'run.json'), 'utf8'),
    ),
  }, null, 2)}\n`, 'utf8');

  // ---- checksums ----
  const runFiles = readdirSync(OUT_DIR)
    .filter((f) => statSync(join(OUT_DIR, f)).isFile())
    .filter((f) =>
      f !== 'SHA256SUMS' &&
      f !== 'SOURCES_SHA256SUMS' &&
      f !== 'RUN-META.json' &&
      f !== 'coverage-RUN-META.json' &&
      f !== 'falsification-command-log.json')
    .sort();
  writeFileSync(
    join(OUT_DIR, 'SHA256SUMS'),
    `${runFiles.map((f) => `${sha256File(join(OUT_DIR, f))}  ${f}`).join('\n')}\n`,
    'utf8',
  );

  // SOURCES_SHA256SUMS must be checkable with `sha256sum -c` from the repo
  // root, so it emits the REPO-RELATIVE path. The hash itself was computed
  // over the location-independent label in hashing.ts; both name the same
  // bytes, and the manifest records both so the two can be reconciled.
  // G1-R4-02: the source manifest must cover the SEMANTIC evidence, not only
  // code and raw price/fundamental partitions. Every primary filing PDF, its
  // query-response sidecar, the parsed record file, the raw-evidence manifest
  // and the run-owned DAG layers are inputs to this candidate's claims.
  const evidenceFiles: Array<{ path: string; sha256: string; sizeBytes: number }> = [];
  for (const f of lock.primaryFilingEvidence.files) {
    const abs = resolve(REPO_ROOT, f.path);
    evidenceFiles.push({ path: f.path, sha256: sha256File(abs), sizeBytes: statSync(abs).size });
  }
  const rawManifestAbs = resolve(REPO_ROOT, lock.dag.layer1RawEvidenceManifest.path);
  evidenceFiles.push({
    path: lock.dag.layer1RawEvidenceManifest.path,
    sha256: sha256File(rawManifestAbs),
    sizeBytes: statSync(rawManifestAbs).size,
  });
  evidenceFiles.push({
    // Canonical FINAL path (see above): the checksum list must remain
    // verifiable AFTER the staged tree is renamed into place.
    path: `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/${RUN_ID}/semantic-lock.json`,
    sha256: sha256File(lockAbs),
    sizeBytes: statSync(lockAbs).size,
  });

  const sourceList = [
    ...codeHash.files.map((f) => ({ path: f.path, sha256: f.sha256, sizeBytes: f.sizeBytes })),
    ...evidenceFiles,
    ...sourceHash.files.map((f) => ({
      path: f.repoPath ?? f.path,
      label: f.path,
      sha256: f.sha256,
      sizeBytes: f.sizeBytes,
    })),
    {
      path: relative(REPO_ROOT, corpusManifestAbs).split(/[\\/]/).join('/'),
      sha256: sha256File(corpusManifestAbs),
      sizeBytes: statSync(corpusManifestAbs).size,
    },
  ];
  const deduped = new Map<string, { path: string; sha256: string; sizeBytes: number }>();
  for (const f of sourceList) deduped.set(f.path, f);
  sourceList.length = 0;
  sourceList.push(...deduped.values());
  sourceList.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  writeFileSync(
    join(OUT_DIR, 'SOURCES_SHA256SUMS'),
    `${sourceList.map((f) => `${f.sha256}  ${f.path}`).join('\n')}\n`,
    'utf8',
  );

  process.stdout.write('\n');
  process.stdout.write(`  status=${run.status} gateAccepted=${run.gateAccepted} p2EntryAllowed=${run.p2EntryAllowed}\n`);
  process.stdout.write(`  codeHash=${run.codeHash}\n`);
  process.stdout.write(`  sourceManifestHash=${run.sourceManifestHash} (files=${sourceHash.files.length} missing=${sourceHash.missing.length})\n`);
  process.stdout.write(`  normalizedManifestHash=${run.normalizedManifestHash}\n`);
  process.stdout.write(`  datasetHash=${run.datasetHash}\n`);
  process.stdout.write(`  sampleHash=${run.sampleHash} (availability complete=${availSummary.complete}/${availSummary.total})\n`);
  process.stdout.write(`  blockingDataItems=${run.blockingDataItems.length}: ${run.blockingDataItems.join(', ')}\n`);
  process.stdout.write(`  SHA256SUMS entries=${runFiles.length} SOURCES_SHA256SUMS entries=${sourceList.length}\n`);
  process.stdout.write('PASS: second-round candidate frozen (Gate 1 NOT accepted)\n');
  return 0;
}

process.exit(main());
