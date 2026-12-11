/**
 * ELG-E1V — the verification command.
 *
 * The verification re-runs the deterministic audit and verifies the PUBLISHED attempt (or a
 * disposable root) against the immutable engine.
 *
 * The pre-publication and the post-publication phases have DISTINCT truthful command
 * records: the pre-publication phase verifies a disposable root and the post-publication
 * phase verifies the append-only published attempt.
 *
 * R1 (review 58 F4): the post-publication phase locates the SINGLE hash-named payload
 * directory under the attempt root, requires EXACTLY the twelve immutable fixture artifacts,
 * schema-checks every one of them and semantically verifies every one of them. It never
 * reports a pass for an empty artifact set.
 *
 * Usage:
 *   `elg-e1v-verify.ts --root=<dir> --phase=pre-publication`
 *   `elg-e1v-verify.ts --root=<dir> --phase=post-publication`
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildFixtureSuite } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/fixtures-bundles.js';
import {
  E1V_STAGE_ID,
  ElgE1vRootArtifact,
  observeFixture,
  scanE1vSources,
  validateClosedSchema,
  verifyArtifact,
  verifyPublishedAttempt,
  E1V_ROOT_ARTIFACT_SCHEMA,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/index.js';
import {
  E1V_ATTEMPT,
  E1V_CONTRACT_SHA256,
  e1vGuardInputs,
  e1vSourceManifest,
  runStartAssertion,
  say,
} from './elg-e1v-common.js';

/** The argument of the verification command. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** The single hash-named payload directory under an attempt root, or null. */
export function hashNamedPayload(root: string): string | null {
  if (!existsSync(root)) return null;
  const directories = readdirSync(root)
    .filter((name) => {
      try {
        return statSync(resolve(root, name)).isDirectory();
      } catch {
        return false;
      }
    })
    .sort();
  return directories.length === 1 ? resolve(root, directories[0]!) : null;
}

/** Verify the E1V candidate. */
function main(): void {
  const rootArgument = argumentOf('root');
  const phase = argumentOf('phase') ?? 'pre-publication';
  if (rootArgument === null) {
    say('BLOCKED_ARGUMENTS the verification needs --root=<root>');
    process.exitCode = 2;
    return;
  }
  if (phase !== 'pre-publication' && phase !== 'post-publication') {
    say('BLOCKED_ARGUMENTS the verification needs --phase=pre-publication or --phase=post-publication');
    process.exitCode = 2;
    return;
  }
  const root = resolve(rootArgument);
  const postPublication = phase === 'post-publication';

  const assertion = runStartAssertion({
    phase: postPublication ? 'POST_PUBLICATION' : 'PRE_PUBLICATION',
  });
  for (const check of assertion.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }

  const failures: string[] = [];

  // ---- the static source closure -----------------------------------------------------------------
  const source = e1vSourceManifest();
  const guardInputs = e1vGuardInputs();
  const guard = scanE1vSources(guardInputs.files, {
    forbiddenBodies: guardInputs.forbiddenBodies,
  });
  say(
    `${guard.ok ? 'PASS' : 'FAIL'} ER0-E1V-V-01 the static import and source closure :: the ${guard.scannedFiles} E1V files`,
  );
  if (!guard.ok) {
    for (const violation of guard.violations) {
      failures.push(`${violation.relativePath} ${violation.rule} ${violation.detail}`);
    }
  }

  // ---- the artifact location ------------------------------------------------------------------------
  const payloadRoot = postPublication ? hashNamedPayload(root) : root;
  if (payloadRoot === null) {
    failures.push('the root carries no single hash-named payload directory');
    say('FAIL ER0-E1V-V-02 the payload location :: the root carries no single hash-named payload directory');
    say(`phase ${phase}`);
    say(`root ${root}`);
    say(`failures ${failures.length}`);
    process.exitCode = 3;
    return;
  }
  const artifactsRoot = resolve(payloadRoot, 'artifacts');
  const bundles = buildFixtureSuite();
  const artifactNames = existsSync(artifactsRoot)
    ? readdirSync(artifactsRoot)
        .filter((name) => name.endsWith('.json'))
        .sort()
    : [];
  if (artifactNames.length !== bundles.length) {
    failures.push(
      `the payload carries ${artifactNames.length} artifacts instead of the ${bundles.length} immutable fixtures`,
    );
  }

  // ---- the semantic verification of every artifact ---------------------------------------------------
  let verified = 0;
  for (const bundle of bundles) {
    const name = `${bundle.fixtureId}.json`;
    const path = resolve(artifactsRoot, name);
    if (!existsSync(path)) {
      failures.push(`${name}: the artifact is missing`);
      continue;
    }
    const artifact = JSON.parse(readFileSync(path, 'utf8')) as ElgE1vRootArtifact;
    const schema = validateClosedSchema(E1V_ROOT_ARTIFACT_SCHEMA, artifact);
    if (!schema.valid) {
      failures.push(`${name}: ${schema.errors.slice(0, 3).join('; ')}`);
      continue;
    }
    const observation = observeFixture(bundle);
    const verification = verifyArtifact(bundle, artifact, observation);
    if (!verification.passed) {
      failures.push(`${name}: ${verification.detail}`);
      continue;
    }
    verified += 1;
  }
  say(
    `${failures.length === 0 ? 'PASS' : 'FAIL'} ER0-E1V-V-02 the session-boundary verification of every artifact :: ${verified} of ${artifactNames.length} artifacts`,
  );

  // ---- the published attempt ------------------------------------------------------------------------------
  if (postPublication) {
    const publication = verifyPublishedAttempt({
      attemptRoot: root,
      stageId: E1V_STAGE_ID,
      attempt: E1V_ATTEMPT,
      expectedContractSha256: E1V_CONTRACT_SHA256,
      expectedSourceTreeSha256: source.treeSha256,
    });
    for (const check of publication.checks) {
      say(`${check.passed ? 'PASS' : 'FAIL'} ${check.checkId} ${check.detail}`);
    }
    if (!publication.passed) {
      failures.push(`the published attempt fails ${publication.failedCheckIds.join(',')}`);
    }
    say(`publishedStatus ${publication.status}`);
    say(`publishedPayloadTreeSha256 ${publication.payloadTreeSha256 ?? 'none'}`);
    say(`publishedSealSha256 ${publication.sealSha256 ?? 'none'}`);
    say(`publishedSha256SumsSha256 ${publication.sha256SumsSha256 ?? 'none'}`);
  }

  say(`phase ${phase}`);
  say(`root ${root}`);
  say(`payloadRoot ${payloadRoot}`);
  say(`auditSourceTreeSha256 ${source.treeSha256}`);
  say(`artifacts ${verified} of ${artifactNames.length}`);
  say(`failures ${failures.length}`);
  for (const failure of failures) say(`FAILURE ${failure}`);
  if (failures.length > 0) process.exitCode = 3;
}

main();
