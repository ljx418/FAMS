/**
 * ELG-RESEARCH-RUNNER — the public surface of the runner.
 *
 * The runner offers four operations and one preparation step:
 *
 *   prepare            the snapshot, the two manifests, the draft authority receipt and the
 *                      context; it reserves and publishes nothing;
 *   run                the thirteen sealed fixtures from the verified snapshot;
 *   verify             the independent verification of the artifacts of the same facts;
 *   publish            the ER0 publication of the verified candidate;
 *   verifyPublication  the read-only reading of a published candidate.
 *
 * The barrel exports the surface. It never re-exports an economic function: the economics
 * belong to the frozen producer and to the frozen independent verifier.
 */

export {
  RUNNER_ACTIVATION_SCHEMA_VERSION,
  RUNNER_AUTHORITY_SCHEMA_VERSION,
  RUNNER_CONTEXT_SCHEMA_VERSION,
  RunnerAuthorityError,
  assertUnderRoot,
  buildRunnerContext,
  isCanonicalAbsolutePath,
  parseRunnerActivationReceipt,
  parseRunnerAuthorityReceipt,
  pathsOverlap,
  resolveModeRoot,
  runnerContextBytes,
  runnerContextHash,
  runnerSha256,
  validateRunnerContext,
} from './authority.js';
export type {
  RunnerActivationReceipt,
  RunnerAuthorityReceipt,
  RunnerBudgets,
  RunnerCapabilities,
  RunnerContext,
  RunnerMode,
} from './authority.js';

export {
  RUNNER_ATTEMPT,
  RUNNER_BASELINE_RELATIVE,
  RUNNER_BASELINE_SHA256,
  RUNNER_CONTRACT_ARTIFACT_RELATIVES,
  RUNNER_DYNAMIC_SOURCES,
  RUNNER_FIXTURE_STEMS,
  RUNNER_INPUT_PACKAGE_RELATIVE,
  RUNNER_INPUT_SEAL_SHA256,
  RUNNER_INPUT_SUMS_SHA256,
  RUNNER_INPUT_TREE_HASH,
  RUNNER_OWN_SOURCES,
  RUNNER_PROHIBITED_CLOSURE_FILES,
  RUNNER_STAGE_ID,
  RunnerSnapshotError,
  runnerAssertRegularSingleLink,
  runnerAssertUnder,
  runnerBuildInputManifest,
  runnerBuildSourceManifest,
  runnerEnumerateClosure,
  runnerEnvironmentEvidence,
  runnerFileDigest,
  runnerLoadBaseline,
  runnerLoadSnapshot,
  runnerMaterializeSnapshot,
  runnerReverifySnapshot,
  runnerResolveRoots,
  runnerScanFileImports,
  runnerVerifyClosureIdentity,
  runnerVerifyInputPackage,
  runnerVerifySnapshotTree,
  runnerWriteCanonical,
  runnerWriteSnapshotManifests,
} from './snapshot.js';
export type {
  RunnerBaseline,
  RunnerClosure,
  RunnerSnapshotTree,
  RunnerEnvironmentEvidence,
  RunnerImportScan,
  RunnerInputFile,
  RunnerInputManifest,
  RunnerInputPackage,
  RunnerManifestRow,
  RunnerRoots,
  RunnerSnapshot,
  RunnerSourceManifest,
} from './snapshot.js';

export {
  RunnerExecutionError,
  runnerLoadSnapshotModules,
  runnerRunCohort,
} from './runner.js';
export type {
  RunnerCanonicalModule,
  RunnerCohortResult,
  RunnerEngineModule,
  RunnerJournalEntry,
  RunnerMatrixRow,
  RunnerReplayResult,
  RunnerResolutionModule,
  RunnerSchemaModule,
  RunnerSnapshotModules,
  RunnerVerifierModule,
} from './runner.js';

export {
  RUNNER_CHECK_CATALOGUE,
  RUNNER_INHERITANCE_MAPPING,
  runnerInputManifestRows,
  runnerObservedResolutions,
  runnerVerifyCohort,
  runnerVerifyConservation,
  runnerVerifyDecisiveCase,
  runnerVerifyResolutionMatrix,
} from './verification.js';
export type {
  RunnerCoverage,
  RunnerInheritanceRow,
  RunnerMatrixOutcome,
  RunnerVerificationCheck,
  RunnerVerificationReport,
} from './verification.js';

export {
  RUNNER_PAYLOAD_FILES,
  RunnerPublicationError,
  runnerBuildPayloadFiles,
  runnerPublicationExpectation,
  runnerPublishCandidate,
  runnerProbeHardlinkSupport,
  runnerReadSeal,
  runnerRunsRootOf,
  runnerVerifyPublishedCandidate,
} from './publication.js';
export type {
  RunnerPublicationInput,
  RunnerPublicationOutcome,
} from './publication.js';
