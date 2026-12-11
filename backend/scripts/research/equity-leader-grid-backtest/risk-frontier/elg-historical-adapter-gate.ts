/**
 * ELG-PHASE41 — the command line gate of the date-rule historical adapter.
 *
 * MODES
 *
 *   --mode digest  run the engineering pipeline, PERSIST the economic bytes into the
 *                  output root and print the full 64 hex digest and the physical root
 *                  identity. Two REAL INDEPENDENT CHILD PROCESSES with two different
 *                  physical roots must produce the same digest.
 *   --mode final   reserve the attempt EXCLUSIVELY, run the whole candidate (the trusted
 *                  root, the shared dispatcher route compatibility, the real-input
 *                  qualification, the synthetic dataset, the four arms at 5/20/50 bp, the
 *                  independent verification of every arm and the acceptance matrix of a
 *                  child process) and publish the unique candidate ONLY when every
 *                  required item succeeded.
 *   --mode verify  read a published candidate back in a NEW PROCESS, sealed only, against
 *                  the TRUSTED expectations of the owner, the stage, the fixed payload
 *                  exact-set and the bound input digests. The mode loads the authority
 *                  FIRST and never repairs anything.
 *
 * The gate writes only inside the job work root. It never writes into the repository and it
 * never touches a business path.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { lstatSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { canonicalDigest } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/contract/canonical.js';
import {
  ELG_PHASE41_DEPTH_PROFILE_ID,
  ELG_PHASE41_DURATION_POLICY_ID,
  ELG_PHASE41_IMPLEMENTATION_OWNER,
  ELG_PHASE41_MODEL_ID,
  ELG_PHASE41_STAGE_ID,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/constants.js';
import { loadPhase41Authority } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/authority.js';
import {
  checkPhase41LauncherCompatibility,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/launcher-compatibility.js';
import {
  phase41RealInputHashes,
  qualifyPhase41RealInputs,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/qualification.js';
import {
  buildPhase41Dataset,
  Phase41Dataset,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dataset.js';
import {
  runPhase41Pipeline,
  Phase41PipelineOutcome,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/adapter.js';
import {
  buildPhase41FixtureShards,
  Phase41FixtureShards,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/fixtures.js';
import {
  phase41PublishReservedAttempt,
  phase41ReadBackCandidate,
  phase41ReserveAttempt,
  Phase41PayloadFile,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/publication.js';
import {
  PHASE41_FORMULA_DAG,
  phase41EarliestRequiredInput,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dag.js';
import {
  derivePhase41ParentSet,
  phase41ParentSetDigest,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/parent-set.js';

import { phase41SourceClosure, assertPhase41VerifierIndependence } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/source-closure.js';
import { verifyPhase41SealedSemantics } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/sealed-verifier.js';
import { parsePhase41DatasetManifest, assertPhase41RegularFile } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/manifest.js';
import { assertNoSymlinkAncestors } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/fs-guard.js';

/** The attempt of the candidate. */
const ATTEMPT = 'CODEX_FIX';

/** The arms and the cost slices of the candidate: the 5bp main line and the 20/50bp stress. */
const ARMS: readonly { readonly armId: string; readonly costSliceId: string }[] = [
  { armId: 'ELG-R15-CONTROL', costSliceId: '5bp' },
  { armId: 'ELG-C4-CONTROL', costSliceId: '5bp' },
  { armId: 'ELG-C4-D3-ATR15', costSliceId: '5bp' },
  { armId: 'ELG-C4-D4-ATR20', costSliceId: '5bp' },
  { armId: 'ELG-R15-CONTROL', costSliceId: '20bp' },
  { armId: 'ELG-C4-CONTROL', costSliceId: '20bp' },
    { armId: 'ELG-C4-D3-ATR15', costSliceId: '20bp' },
    { armId: 'ELG-C4-D4-ATR20', costSliceId: '20bp' },
  { armId: 'ELG-R15-CONTROL', costSliceId: '50bp' },
  { armId: 'ELG-C4-CONTROL', costSliceId: '50bp' },
    { armId: 'ELG-C4-D3-ATR15', costSliceId: '50bp' },
    { armId: 'ELG-C4-D4-ATR20', costSliceId: '50bp' },
];

/** Parse the command line. */
function parseArgs(argv: readonly string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] as string;
    if (!['--mode', '--output'].includes(token) || Object.hasOwn(args, token.slice(2))) throw new Error('PHASE41_CLI_ARGUMENT_REFUSED');
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error('PHASE41_CLI_VALUE_REQUIRED');
    }
    args[token.slice(2)] = value;
    index += 1;
  }
  return args;
}

/** The authority binding of the fixture. */
function authorityBindingOf(): {
  readonly activationSha256: string;
  readonly contractSha256: string;
  readonly inputManifestSha256: string;
} {
  const authority = loadPhase41Authority();
  return {
    activationSha256: authority.activationSha256,
    contractSha256: authority.contractSha256,
    inputManifestSha256: authority.inputManifestSha256,
  };
}

/** Write the synthetic shards into the job work root. The manifest goes elsewhere. */
function writeShards(shards: Phase41FixtureShards, directory: string): void {
  mkdirSync(resolve(directory, 'axis'), { recursive: true });
  for (const [path, bytes] of shards.shardBytes) {
    writeFileSync(resolve(directory, path), bytes);
  }
  mkdirSync(resolve(directory, 'manifest'), { recursive: true });
  writeFileSync(resolve(directory, 'manifest', 'dataset-manifest.json'), shards.manifestBytes);
}

/** Build the dataset from the shards on disk. */
function datasetFromDisk(directory: string, shards: Phase41FixtureShards): Phase41Dataset {
  const read = (path: string): Buffer => readFileSync(assertPhase41RegularFile(directory, path));
  const shardBytes = new Map<string, Buffer>();
  for (const path of shards.shardBytes.keys()) {
    shardBytes.set(path, read(path));
  }
  return buildPhase41Dataset({
    manifestBytes: read('manifest/dataset-manifest.json'),
    shardBytes,
    authority: authorityBindingOf(),
    forbiddenRealHashes: phase41RealInputHashes(),
  });
}

/** The economic bytes of the pipeline. */
function economicBytes(outcome: Phase41PipelineOutcome): Buffer {
  return Buffer.from(
    `${canonicalJsonValue(outcome.arms.map((arm) => ({
      armId: arm.armId,
      cellId: arm.cellId,
      costSliceId: arm.costSliceId,
      selectedSymbols: arm.published.selectedSymbols,
      symbolWeights: arm.published.symbolWeights,
      regime: arm.published.regime,
      eventCount: arm.run.journal.eventCount,
      verificationOk: arm.verification.ok,
      independentEconomicDigest: arm.verification.independentEconomicDigest,
      finalStateSha256: canonicalDigest(arm.run.finalState),
    })))}\n`,
    'utf8',
  );
}

/** The canonical JSON of a value. */
function canonicalJsonValue(value: unknown): string {
  return JSON.stringify(value);
}

/** The physical identity of a directory. */
function physicalRootIdentity(directory: string): {
  readonly device: string;
  readonly inode: string;
} {
  const stat = lstatSync(directory, { bigint: true });
  return { device: stat.dev.toString(), inode: stat.ino.toString() };
}

/** Run the acceptance matrix in a REAL CHILD PROCESS. */
function runAcceptanceMatrixChild(): { readonly ok: boolean; readonly report: unknown } {
  const here = dirname(fileURLToPath(import.meta.url));
  const tsx = resolve(here, '../../../../node_modules/tsx/dist/loader.mjs');
  const script = resolve(here, 'elg-historical-adapter-tests.ts');
  const child = spawnSync(process.execPath, ['--import', tsx, script, '--json'], {
    encoding: 'utf8',
    cwd: resolve(here, '../../../../'),
    env: { ...process.env, GOMAXPROCS: '2', UV_THREADPOOL_SIZE: '2' },
    timeout: 6600000, maxBuffer: 16 * 1024 * 1024,
  });
  mkdirSync('/work/phase41-history/logs', { recursive: true });
  writeFileSync('/work/phase41-history/logs/final-matrix-child-exit.json', JSON.stringify({
    pid: child.pid, status: child.status, signal: child.signal,
    error: child.error ? { name: child.error.name, message: child.error.message,
      code: (child.error as NodeJS.ErrnoException).code } : null,
    stdoutBytes: Buffer.byteLength(child.stdout ?? ''), stderrBytes: Buffer.byteLength(child.stderr ?? ''),
  }), { flag: 'wx' });
  writeFileSync('/work/phase41-history/logs/final-matrix-child-stdout.log', child.stdout ?? '', { flag: 'wx' });
  writeFileSync('/work/phase41-history/logs/final-matrix-child-stderr.log', child.stderr ?? '', { flag: 'wx' });
  const stdout = child.stdout ?? '';
  const start = stdout.lastIndexOf('{"phase41AcceptanceMatrix"');
  if (start < 0) {
    return {
      ok: false,
      report: { error: 'the acceptance matrix child produced no report', childExitCode: child.status, childSignal: child.signal, childPid: child.pid, childError: child.error?.message ?? null, stderr: child.stderr ?? '' },
    };
  }
  const end = stdout.lastIndexOf('}');
  const parsed = JSON.parse(stdout.slice(start, end + 1)) as {
    phase41AcceptanceMatrix: { ok: boolean; results: unknown[] };
  };
  return { ok: child.status === 0 && parsed.phase41AcceptanceMatrix.ok, report: { ...parsed, childExitCode: child.status, childSignal: child.signal } };
}

/** The main entry. */
function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const mode = args.mode ?? 'final';
  const output = resolve(args.output ?? '/work/phase41-history');
  if (output !== '/work/phase41-history' && !output.startsWith('/work/phase41-history/')) throw new Error('PHASE41_OUTPUT_ROOT_REFUSED');
  assertNoSymlinkAncestors('/work', output);

  if (mode === 'digest') {
    const shards = buildPhase41FixtureShards(authorityBindingOf());
    const dataset = buildPhase41Dataset({
      manifestBytes: shards.manifestBytes,
      shardBytes: shards.shardBytes,
      authority: authorityBindingOf(),
      forbiddenRealHashes: phase41RealInputHashes(),
    });
    const outcome = runPhase41Pipeline(dataset, ARMS);
    const bytes = economicBytes(outcome);
    mkdirSync(output, { recursive: true });
    const economicPath = resolve(output, 'economic-bytes.json');
    writeFileSync(economicPath, bytes, { flag: 'wx' });
    const digest = createHash('sha256').update(bytes).digest('hex');
    const identity = physicalRootIdentity(output);
    process.stdout.write(
      `${JSON.stringify({
        phase41InputIdentity: dataset.canonicalFactIdentity,
        phase41SourceClosureSha256: phase41SourceClosure().sha256,
        phase41ProcessPid: process.pid,
        phase41EconomicDigest: digest,
        phase41EconomicBytes: bytes.length,
        phase41EconomicPath: economicPath,
        phase41RootDevice: identity.device,
        phase41RootInode: identity.inode,
        phase41RootPath: output,
        armCount: outcome.arms.length,
        realEngineInvocationCount: outcome.realEngineInvocationCount,
        realEconomicRows: outcome.realEconomicRows,
      })}\n`,
    );
    return;
  }

  if (mode === 'verify') {
    // HA11: the authority is loaded FIRST.
    const authority = loadPhase41Authority();
    const expectedSource = phase41SourceClosure();
    assertPhase41VerifierIndependence(expectedSource);
    const expectedManifest = parsePhase41DatasetManifest(buildPhase41FixtureShards(authorityBindingOf()).manifestBytes);
    const readBack = phase41ReadBackCandidate({
      runsRoot: resolve(output, 'runs'),
      stageId: ELG_PHASE41_STAGE_ID,
      attempt: ATTEMPT,
      expectations: {
        stageId: ELG_PHASE41_STAGE_ID,
        attempt: ATTEMPT,
        implementationOwner: ELG_PHASE41_IMPLEMENTATION_OWNER,
        payloadPaths: expectedPayloadPaths(),
        boundInputHashes: {
          activation: authority.activationSha256,
          contract: authority.contractSha256,
          inputManifest: authority.inputManifestSha256,
          prompt: authority.promptSha256,
          compatibilityPolicy: authority.compatibilityPolicySha256,
          amendment: authority.amendmentSha256,
          amendmentActivation: authority.amendmentActivationSha256,
          sourceClosure: expectedSource.sha256,
          syntheticManifest: canonicalDigest(expectedManifest),
        },
      },
    });
    const semantic = readBack.ok && readBack.publishedPath
      ? verifyPhase41SealedSemantics(readBack.publishedPath, ARMS) : { ok: false, failures: ['physical readback failed'], verifiedArmCount: 0 };
    process.stdout.write(`${JSON.stringify({ phase41ReadBack: readBack, phase41SealedSemanticVerification: semantic })}\n`);
    if (!readBack.ok || !semantic.ok) process.exit(1);
    return;
  }

  if (mode !== 'final') {
    process.stderr.write(`the unknown mode ${mode}\n`);
    process.exit(2);
  }

  // ---- the trusted root -------------------------------------------------------------------
  const authority = loadPhase41Authority();
  if (!readFileSync('/proc/self/cgroup', 'utf8').includes(`fams-research-${authority.finalJobId}.scope`)) {
    throw new Error('PHASE41_FINAL_JOB_IDENTITY_REFUSED');
  }
  const launcher = checkPhase41LauncherCompatibility();
  const sourceClosure = phase41SourceClosure();
  assertPhase41VerifierIndependence(sourceClosure);
  const qualification = qualifyPhase41RealInputs();

  // ---- the EXCLUSIVE reservation, BEFORE the run -------------------------------------------
  const reservation = phase41ReserveAttempt({
    runsRoot: resolve(output, 'runs'),
    stageId: ELG_PHASE41_STAGE_ID,
    attempt: ATTEMPT,
    implementationOwner: ELG_PHASE41_IMPLEMENTATION_OWNER,
    reservedAt: '1970-01-01T00:00:00.000Z',
  });

  // ---- the synthetic dataset --------------------------------------------------------------
  const shardDirectory = resolve(output, 'shards');
  const shards = buildPhase41FixtureShards(authorityBindingOf());
  writeShards(shards, shardDirectory);
  const dataset = datasetFromDisk(shardDirectory, shards);
  const outcome = runPhase41Pipeline(dataset, ARMS);

  // ---- the acceptance matrix of the child process -------------------------------------------
  const matrix = runAcceptanceMatrixChild();

  // ---- the payload --------------------------------------------------------------------------
  const parentSet = derivePhase41ParentSet(dataset.episodes, dataset.manifest.calendar.sessions);
  const endpoints = phase41EarliestRequiredInput(
    dataset.manifest.calendar.sessions,
    outcome.decisionIndex,
  );
  const payloadFiles: Phase41PayloadFile[] = [
    { relativePath: 'contract/source-closure.json', value: sourceClosure },
    {
      relativePath: 'contract/authority.json',
      value: {
        stageId: authority.stageId,
        attempt: authority.attempt,
        implementationOwner: authority.implementationOwner,
        reviewOwner: authority.reviewOwner,
        activationSha256: authority.activationSha256,
        contractSha256: authority.contractSha256,
        inputManifestSha256: authority.inputManifestSha256,
        promptSha256: authority.promptSha256,
        compatibilityPolicySha256: authority.compatibilityPolicySha256,
        amendmentSha256: authority.amendmentSha256,
        amendmentActivationSha256: authority.amendmentActivationSha256,
        allowedModes: authority.allowedModes,
        mode: authority.mode,
        realEconomicRunAuthorized: authority.realEconomicRunAuthorized,
        networkAuthorized: authority.networkAuthorized,
        productionAuthorized: authority.productionAuthorized,
      },
    },
    {
      relativePath: 'contract/launcher-compatibility.json',
      value: {
        path: launcher.path,
        actualPhysicalSha256: launcher.actualPhysicalSha256,
        actualBytes: launcher.actualBytes,
        frozenPhysicalSha256: launcher.frozenPhysicalSha256,
        physicalIdenticalToFrozenBinding: launcher.physicalIdenticalToFrozenBinding,
        observedNormalRouteBodySha256: launcher.observedNormalRouteBodySha256,
        observedNormalRouteBodyBytes: launcher.observedNormalRouteBodyBytes,
        routeProjectionSha256: launcher.routeProjectionSha256,
        routeProjectionMatches: launcher.routeProjectionMatches,
        observedBranchCount: launcher.observedBranchCount,
        observedPrefixBytes: launcher.observedPrefixBytes,
        branchIds: launcher.branchIds,
        physicalDeltaExplained: launcher.physicalDeltaExplained,
        physicalDeltaRemovedBranchIds: launcher.physicalDeltaRemovedBranchIds,
        policySha256: launcher.policySha256,
        compatibilitySha256: launcher.compatibilitySha256,
        statement:
          'the physical bytes of the shared dispatcher DIFFER from the 667 binding; the route projection, the fixed header and the 3937 byte normal-route body are byte-identical; the physical identity of the launcher is NOT claimed',
      },
    },
    {
      relativePath: 'contract/real-qualification.json',
      value: qualification,
    },
    {
      relativePath: 'contract/dataset-manifest.json',
      value: dataset.manifest,
    },
    {
      relativePath: 'contract/canonical-fact-identity.json',
      value: {
        canonicalFactIdentity: outcome.canonicalFactIdentity,
        admittedFactCount: outcome.admittedFactCount,
        layoutIndependent: true,
      },
    },
    {
      relativePath: 'contract/formula-dag.json',
      value: {
        nodes: PHASE41_FORMULA_DAG,
        decisionIndex: outcome.decisionIndex,
        earliestRequiredInputSession: endpoints.ok ? endpoints.earliestSession : null,
        resolutions: endpoints.resolutions,
      },
    },
    {
      relativePath: 'contract/parent-set.json',
      value: {
        episodeCount: parentSet.episodeCount,
        digest: phase41ParentSetDigest(parentSet),
        memberCountBySession: Object.fromEntries(
          [...parentSet.memberCountBySession.entries()].sort((left, right) =>
            left[0].localeCompare(right[0]),
          ),
        ),
        undecidableEpisodes: parentSet.undecidableEpisodes,
      },
    },
    {
      relativePath: 'contract/date-rules.json',
      value: { rules: dataset.rules },
    },
    {
      relativePath: 'matrix/acceptance-matrix.json',
      value: matrix.report,
    },
  ];
  for (const [path, bytes] of shards.shardBytes) {
    payloadFiles.push({ relativePath: `inputs/${path}.json`, value: { schemaVersion: 'elg.phase41.input-envelope.v1',
      path, byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), base64: bytes.toString('base64') } });
  }
  for (const arm of outcome.arms) {
    payloadFiles.push({
      relativePath: `arms/${arm.armId}|${arm.costSliceId}.json`,
      value: {
        armId: arm.armId,
        cellId: arm.cellId,
        costSliceId: arm.costSliceId,
        published: arm.published,
        eventCount: arm.run.journal.eventCount,
        journalEventKinds: arm.run.journal.events.map((event) => event.kind),
        fixture: arm.fixture,
        journal: arm.run.journal,
        finalState: arm.run.finalState,
        finalStateSha256: canonicalDigest(arm.run.finalState),
        sessionCloses: arm.run.sessionCloses,
      },
    });
    payloadFiles.push({
      relativePath: `verification/${arm.armId}|${arm.costSliceId}.json`,
      value: {
        armId: arm.armId,
        cellId: arm.cellId,
        costSliceId: arm.costSliceId,
        ok: arm.verification.ok,
        failures: arm.verification.failures,
        checkedCount: arm.verification.checkedCount,
        independentEconomicDigest: arm.verification.independentEconomicDigest,
      },
    });
  }
  payloadFiles.sort((left, right) => left.relativePath.localeCompare(right.relativePath));

  // ---- the publication, ONLY when every required item succeeded --------------------------
  const boundInputHashes: Record<string, string> = {
    activation: authority.activationSha256,
    contract: authority.contractSha256,
    inputManifest: authority.inputManifestSha256,
    prompt: authority.promptSha256,
    compatibilityPolicy: authority.compatibilityPolicySha256,
    amendment: authority.amendmentSha256,
    amendmentActivation: authority.amendmentActivationSha256,
    sourceClosure: sourceClosure.sha256,
    syntheticManifest: canonicalDigest(dataset.manifest),
  };
  const allVerificationsPassed = outcome.arms.every((arm) => arm.verification.ok);
  const summary: { phase41CandidateSummary: Record<string, unknown> } = {
    phase41CandidateSummary: {
      modelId: ELG_PHASE41_MODEL_ID,
      stageId: ELG_PHASE41_STAGE_ID,
      attempt: ATTEMPT,
      depthProfileId: ELG_PHASE41_DEPTH_PROFILE_ID,
      durationPolicyId: ELG_PHASE41_DURATION_POLICY_ID,
      sessionCount: outcome.sessionCount,
      decisionIndex: outcome.decisionIndex,
      earliestRequiredInputSession: outcome.earliestRequiredInputSession,
      canonicalFactIdentity: outcome.canonicalFactIdentity,
      admittedFactCount: outcome.admittedFactCount,
      realEngineInvocationCount: outcome.realEngineInvocationCount,
      realEconomicRows: outcome.realEconomicRows,
      realQualificationStatus: qualification.status,
      launcherPhysicalIdenticalToFrozenBinding: launcher.physicalIdenticalToFrozenBinding,
      launcherRouteProjectionMatches: launcher.routeProjectionMatches,
      launcherActualPhysicalSha256: launcher.actualPhysicalSha256,
      launcherRouteProjectionSha256: launcher.routeProjectionSha256,
      acceptanceMatrixOk: matrix.ok,
      economicDigest: createHash('sha256').update(economicBytes(outcome)).digest('hex'),
      arms: outcome.arms.map((arm) => ({
        armId: arm.armId,
        costSliceId: arm.costSliceId,
        verificationOk: arm.verification.ok,
        verificationFailures: arm.verification.failures,
        checkedCount: arm.verification.checkedCount,
        selectedSymbols: arm.published.selectedSymbols,
        eventCount: arm.run.journal.eventCount,
      })),
    },
  };

  if (!matrix.ok || !allVerificationsPassed) {
    mkdirSync(output, { recursive: true });
    writeFileSync(resolve(output, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    process.stderr.write(
      'the candidate was NOT published: the acceptance matrix or an independent verification failed; the reservation is retained\n',
    );
    process.exit(1);
  }

  const published = phase41PublishReservedAttempt({
    runsRoot: resolve(output, 'runs'),
    stageId: ELG_PHASE41_STAGE_ID,
    attempt: ATTEMPT,
    implementationOwner: ELG_PHASE41_IMPLEMENTATION_OWNER,
    workRootBase: resolve(output, 'work-roots'),
    payloadFiles,
    boundInputHashes,
    packageBaselineSha256: canonicalDigest(payloadFiles.map((file) => file.relativePath)),
    nonce: 'phase41-codex-fix',
    reservedAt: '1970-01-01T00:00:00.000Z',
    reservation,
  });

  summary.phase41CandidateSummary.publication = {
    status: published.status,
    payloadTreeHash: published.payloadTreeHash,
    sha256SumsSha256: published.sha256SumsSha256,
    sealSha256: published.sealSha256,
    dualRootIdentical: published.dualRootIdentical,
    payloadFileCount: published.payloadFileCount,
    publishedPath: published.publishedPath,
  };
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

/** The FIXED payload exact-set of the candidate. */
function expectedPayloadPaths(): readonly string[] {
  const paths: string[] = [
    'contract/source-closure.json',
    'contract/authority.json',
    'contract/launcher-compatibility.json',
    'contract/real-qualification.json',
    'contract/dataset-manifest.json',
    'contract/canonical-fact-identity.json',
    'contract/formula-dag.json',
    'contract/parent-set.json',
    'contract/date-rules.json',
    'matrix/acceptance-matrix.json',
  ];
  for (const path of buildPhase41FixtureShards(authorityBindingOf()).shardBytes.keys()) paths.push(`inputs/${path}.json`);
  for (const arm of ARMS) {
    paths.push(`arms/${arm.armId}|${arm.costSliceId}.json`);
    paths.push(`verification/${arm.armId}|${arm.costSliceId}.json`);
  }
  return paths.sort();
}

main();
