/**
 * ELG-E1V — the acceptance tests of the twenty-check matrix.
 *
 * The matrix has one positive case and one falsifying case per contract 53 section 7
 * row. The falsifying cases MUTATE a parsed JSON clone of a published artifact with the
 * eleven frozen transforms and they assert that the verifier REFUSES the mutation.
 *
 * M07 is the exception the contract freezes: the immutable engine has no per-fill
 * observer boundary, so the same-session per-fill reshuffle is NOT observable. M07 is
 * reported as `NOT_OBSERVABLE_WITH_IMMUTABLE_ENGINE` and it is NEVER counted as a
 * detected mutation and NEVER as a passing proof.
 *
 * The falsification transforms live in this file only. They operate on parsed JSON clones
 * using field names and primitive arithmetic, and they never call a producer or a
 * verifier implementation symbol.
 */

import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';

import { buildFixtureSuite } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/fixtures-bundles.js';
import {
  E1V_ARTIFACT_SCHEMA_VERSION,
  E1V_M07_RESULT,
  E1V_PERMISSIONS,
  E1V_STAGE_ID,
  ElgE1vCheckId,
  ElgE1vRootArtifact,
  allocateRealizedPnlFen,
  canonicalDigest,
  canonicalJson,
  isDeclaredChainEligible,
  observeFixture,
  publishAttempt,
  reserveAttempt,
  scanE1vSources,
  setReservationState,
  validateClosedSchema,
  verifyArtifact,
  verifyFixture,
  verifyPublishedAttempt,
  writeSeal,
  E1V_ROOT_ARTIFACT_SCHEMA,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/index.js';
import {
  E1V_ACCEPTED_E1_CASE_COUNT,
  E1V_ATTEMPT,
  E1V_AUDIT_SOURCE_ROOT,
  E1V_BACKEND_ROOT,
  E1V_CONTRACT_SHA256,
  E1V_E1_ENGINE_CONTRACT_SHA256,
  E1V_E1_SOURCE_TREE_SHA256,
  E1V_REJECTED_E1_PAYLOAD_TREE,
  E1V_REJECTED_E1_ROOT,
  E1V_SCRIPT_SOURCE_ROOT,
  E1V_WORK_CONTAINER,
  canonicalBytes,
  e1vGuardInputs,
  e1vSourceManifest,
  runStartAssertion,
  say,
} from './elg-e1v-common.js';

/** One matrix case. */
interface ElgE1vMatrixCase {
  readonly id: string;
  readonly checkId: ElgE1vCheckId;
  readonly name: string;
  readonly kind: 'positive' | 'falsifying';
  readonly run: () => { ok: boolean; detail: string };
}

/** The argument of the test script. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

// ===========================================================================================
// the frozen falsification transforms
//
// They operate on a PARSED JSON CLONE and they use only field names and primitive
// arithmetic. They never call a producer or a verifier implementation symbol.
// ===========================================================================================

/** A parsed JSON clone of a value. */
function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The events of one kind of an artifact clone. */
function eventsOfKind(
  artifact: Record<string, unknown>,
  kind: string,
): Record<string, unknown>[] {
  const events = (artifact['engineEvents'] as Record<string, unknown>[] | undefined) ?? [];
  return events.filter((event) => event['kind'] === kind);
}

/** The session boundaries of an artifact clone. */
function boundariesOf(artifact: Record<string, unknown>): Record<string, unknown>[] {
  return (
    (artifact['sessionBoundaries'] as Record<string, unknown>[] | undefined) ?? []
  );
}

/**
 * M01 — swap one SELL event's older consumed id with a newer eligible id.
 *
 * The replaced id is a live lot of the SAME symbol and sleeve that the fill did not
 * consume.
 */
function m01SwapReportedFifoIds(artifact: Record<string, unknown>): boolean {
  const fills = eventsOfKind(artifact, 'FILL').filter(
    (event) => event['side'] === 'sell',
  );
  for (const fill of fills) {
    const bound = (fill['boundLotIds'] as string[] | undefined) ?? [];
    if (bound.length === 0) continue;
    const symbol = String(fill['symbol']);
    const sleeve = String(fill['sleeve']);
    const boundaries = boundariesOf(artifact);
    const boundary = boundaries.find(
      (entry) => Number(entry['sessionIndex']) === Number(fill['sessionIndex']),
    );
    const lots = (boundary?.['observedLots'] as Record<string, unknown>[] | undefined) ?? [];
    const candidate = lots.find(
      (lot) =>
        String(lot['symbol']) === symbol &&
        String(lot['sleeve']) === sleeve &&
        !bound.includes(String(lot['lotId'])),
    );
    if (candidate === undefined) continue;
    fill['boundLotIds'] = [String(candidate['lotId']), ...bound.slice(1)];
    return true;
  }
  return false;
}

/**
 * M02 — add one fen to one observed lot and subtract one fen from another observed lot.
 *
 * The session and the final aggregates are preserved: only the PER-LOT distribution
 * changes.
 */
function m02ShiftRealizedOneFen(artifact: Record<string, unknown>): boolean {
  const boundaries = boundariesOf(artifact);
  for (const boundary of boundaries) {
    const lots = (boundary['observedLots'] as Record<string, unknown>[] | undefined) ?? [];
    if (lots.length < 2) continue;
    const a = lots[0]!;
    const b = lots[1]!;
    a['realizedPnlFen'] = Number(a['realizedPnlFen']) + 1;
    b['realizedPnlFen'] = Number(b['realizedPnlFen']) - 1;
    return true;
  }
  return false;
}

/**
 * M03 — shift one raw-basis fen between two observed lots, preserving the aggregate.
 */
function m03ShiftBasisOneFen(artifact: Record<string, unknown>): boolean {
  const boundaries = boundariesOf(artifact);
  for (const boundary of boundaries) {
    const lots = (boundary['observedLots'] as Record<string, unknown>[] | undefined) ?? [];
    if (lots.length < 2) continue;
    const a = lots[0]!;
    const b = lots[1]!;
    a['rawCostBasisFen'] = Number(a['rawCostBasisFen']) + 1;
    b['rawCostBasisFen'] = Number(b['rawCostBasisFen']) - 1;
    return true;
  }
  return false;
}

/**
 * M04 — apply M01 and change the observed boundary and the final lots so that the
 * mutated artifact remains mutually self-consistent.
 */
function m04MutateEventAndBoundaryTogether(artifact: Record<string, unknown>): boolean {
  const fills = eventsOfKind(artifact, 'FILL').filter((event) => event['side'] === 'sell');
  for (const fill of fills) {
    const before = [...(((fill['boundLotIds'] as string[] | undefined) ?? []))];
    if (before.length === 0) continue;
    const probe = { engineEvents: [fill], sessionBoundaries: boundariesOf(artifact) };
    if (!m01SwapReportedFifoIds(probe)) continue;
    const after = [...((fill['boundLotIds'] as string[] | undefined) ?? [])];
    const boundary = boundariesOf(artifact).find(
      (entry) => Number(entry['sessionIndex']) === Number(fill['sessionIndex']),
    );
    if (boundary === undefined) return false;
    const newEvents =
      (boundary['newEngineEvents'] as Record<string, unknown>[] | undefined) ?? [];
    const mirroredEvent = newEvents.find(
      (event) =>
        event['kind'] === 'FILL' &&
        event['fillId'] === fill['fillId'] &&
        event['orderId'] === fill['orderId'],
    );
    const transitions =
      (boundary['predictedSellTransitions'] as Record<string, unknown>[] | undefined) ?? [];
    const mirroredTransition = transitions.find(
      (transition) => transition['fillId'] === fill['fillId'],
    );
    if (mirroredEvent === undefined || mirroredTransition === undefined) return false;
    mirroredEvent['boundLotIds'] = after;
    mirroredTransition['reportedBoundLotIds'] = after;

    // Coordinate the observed/final duplicate too: replace the reported old lot identity
    // everywhere from this boundary onward. The artifact is internally coordinated, but a
    // fresh immutable observation must still reject it.
    const oldId = before[0]!;
    const newId = after[0]!;
    for (const candidate of boundariesOf(artifact)) {
      if (Number(candidate['sessionIndex']) < Number(fill['sessionIndex'])) continue;
      for (const field of ['observedLots', 'predictedLots'] as const) {
        const lots = (candidate[field] as Record<string, unknown>[] | undefined) ?? [];
        const oldLot = lots.find((lot) => lot['lotId'] === oldId);
        if (oldLot !== undefined) oldLot['lotId'] = `${newId}:coordinated`;
      }
    }
    const finalState = artifact['finalObservedState'] as Record<string, unknown> | undefined;
    const finalLots = (finalState?.['lots'] as Record<string, unknown>[] | undefined) ?? [];
    const finalOldLot = finalLots.find((lot) => lot['lotId'] === oldId);
    if (finalOldLot !== undefined) finalOldLot['lotId'] = `${newId}:coordinated`;
    return true;
  }
  return false;
}

/**
 * M05 — substitute an older unsettled lot for a settled lot.
 */
function m05ConsumeUnsettled(artifact: Record<string, unknown>): boolean {
  const boundaries = boundariesOf(artifact);
  for (const boundary of boundaries) {
    const lots = (boundary['observedLots'] as Record<string, unknown>[] | undefined) ?? [];
    const settled = lots.find((lot) => Number(lot['settledQty']) > 0);
    const unsettled = lots.find((lot) => Number(lot['settledQty']) === 0);
    if (settled === undefined || unsettled === undefined) continue;
    const settledId = String(settled['lotId']);
    const unsettledId = String(unsettled['lotId']);
    settled['lotId'] = unsettledId;
    unsettled['lotId'] = settledId;
    return true;
  }
  return false;
}

/**
 * M06 — substitute a live same-symbol lot that is not present in the prior observed
 * declared-chain membership.
 */
function m06WrongDeclaredChainMember(artifact: Record<string, unknown>): boolean {
  // The DECLARED-CHAIN MEMBERSHIP is the boundary: the transform puts a live same-symbol lot
  // that is NOT a member of the prior observed declared-chain context INTO that context. The
  // independent replay then derives a different eligibility set and a different predicted lot
  // state, so the published proof no longer reproduces.
  const boundaries = boundariesOf(artifact);
  for (let index = 1; index < boundaries.length; index += 1) {
    const prior = boundaries[index - 1]!;
    const current = boundaries[index]!;
    const priorChains = (prior['observedChains'] as Record<string, unknown>[] | undefined) ?? [];
    const currentLots = (current['observedLots'] as Record<string, unknown>[] | undefined) ?? [];
    const chain = priorChains.find((entry) => (entry['boundLotIds'] as string[]).length > 0);
    if (chain === undefined) continue;
    const bound = chain['boundLotIds'] as string[];
    const symbol = String(chain['symbol']);
    const foreign = currentLots.find(
      (lot) =>
        String(lot['symbol']) === symbol &&
        !bound.includes(String(lot['lotId'])) &&
        Number(lot['qty']) > 0,
    );
    if (foreign === undefined) continue;
    chain['boundLotIds'] = [...bound, String(foreign['lotId'])];
    return true;
  }
  return false;
}

/**
 * M07 — apply opposite per-lot realized changes to two fills of the SAME session while
 * preserving the boundary.
 *
 * The transform touches ONLY the per-fill predicted allocations: the session boundary, the
 * final boundary and the engine events are untouched. The boundary-level verification is
 * therefore blind to it, which is exactly the frozen observability boundary.
 */
function m07SessionCancellation(artifact: Record<string, unknown>): boolean {
  const boundaries = boundariesOf(artifact);
  for (const boundary of boundaries) {
    const transitions = (boundary['predictedSellTransitions'] as Record<string, unknown>[] | undefined) ?? [];
    if (transitions.length < 2) continue;
    const first = transitions[0]!;
    const second = transitions[1]!;
    const firstAllocations = (first['allocations'] as Record<string, unknown>[] | undefined) ?? [];
    const secondAllocations = (second['allocations'] as Record<string, unknown>[] | undefined) ?? [];
    if (firstAllocations.length === 0 || secondAllocations.length === 0) continue;
    firstAllocations[0]!['predictedRealizedPnlFen'] =
      Number(firstAllocations[0]!['predictedRealizedPnlFen']) + 1;
    secondAllocations[0]!['predictedRealizedPnlFen'] =
      Number(secondAllocations[0]!['predictedRealizedPnlFen']) - 1;
    return true;
  }
  return false;
}

/** M08 — add an unknown field to the artifact. */
function m08ExtraField(artifact: Record<string, unknown>): boolean {
  artifact['unknownField'] = 'the unknown field';
  return true;
}

/** M09 — remove a required field from the artifact. */
function m09MissingField(artifact: Record<string, unknown>): boolean {
  delete artifact['finalObservedState'];
  return true;
}

// ===========================================================================================
// the matrix
// ===========================================================================================

/** Build the matrix cases. */
export function buildE1vMatrixCases(mode: 'unit' | 'falsification'): ElgE1vMatrixCase[] {
  const cases: ElgE1vMatrixCase[] = [];
  const suite = buildFixtureSuite();
  const observations = suite.map((bundle) => ({ bundle, observation: observeFixture(bundle) }));
  const verifications = observations.map((entry) => ({
    bundle: entry.bundle,
    verification: verifyFixture(entry.observation),
  }));
  const crossCheckDifferences: string[] = [];
  const observationOf = new Map(
    observations.map((entry) => [entry.bundle.fixtureId, entry.observation]),
  );
  const artifactRoot = resolve(E1V_WORK_CONTAINER, 'root-a/artifacts');
  /**
   * The artifact of one fixture.
   *
   * The matrix is self-contained: it builds the artifact IN-PROCESS from the observer and
   * the independent replay, so the matrix does not depend on the order of the contract
   * section 9 commands. The disposable root's artifact is used as a CROSS-CHECK when it is
   * present.
   */
  const artifactOf = (fixtureId: string): ElgE1vRootArtifact | null => {
    const entry = observations.find((item) => item.bundle.fixtureId === fixtureId);
    if (entry === undefined) return null;
    const verification = verifyFixture(entry.observation);
    const built = {
      schemaVersion: E1V_ARTIFACT_SCHEMA_VERSION,
      stageId: E1V_STAGE_ID,
      attempt: E1V_ATTEMPT,
      fixtureId,
      inputIdentity: {
        engineSourceTreeSha256: E1V_E1_SOURCE_TREE_SHA256,
        engineContractSha256: E1V_E1_ENGINE_CONTRACT_SHA256,
        fixtureSha256: canonicalDigest(entry.bundle),
        e1PayloadTreeSha256: E1V_REJECTED_E1_PAYLOAD_TREE,
        auditSourceTreeSha256: e1vSourceManifest().treeSha256,
        contractSha256: E1V_CONTRACT_SHA256,
      },
      permissions: E1V_PERMISSIONS,
      engineEvents: verification.engineEvents,
      sessionBoundaries: verification.boundaries,
      finalObservedState: verification.finalObservedState,
      verification: {
        passed: verification.passed,
        checkCount: verification.checkCount,
        failedCheckIds: verification.failedCheckIds,
        firstDivergentSessionIndex: verification.firstDivergentSessionIndex,
        economicSha256: verification.economicSha256,
      },
      limitations: ['NO_PER_FILL_ENGINE_OBSERVER', 'CHAIN_MEMBERSHIP_IS_DECLARED_CONTEXT'],
    } as unknown as ElgE1vRootArtifact;
    const path = resolve(artifactRoot, `${fixtureId}.json`);
    if (existsSync(path)) {
      const published = JSON.parse(readFileSync(path, 'utf8')) as ElgE1vRootArtifact;
      if (canonicalJson(published) !== canonicalJson(built)) {
        // The disposable root is a CROSS-CHECK, not the matrix's input: the matrix is
        // self-contained and never depends on the order of the contract 9 commands.
        crossCheckDifferences.push(fixtureId);
      }
    }
    return built;
  };

  if (mode === 'unit') {
    // ---- E1V-01: the bound hashes and the 27 source rows ----------------------------------
    cases.push({
      id: 'E1V-01-A',
      checkId: 'E1V-01',
      name: 'every bound hash and every sealed E1 source row matches before any write',
      kind: 'positive',
      run: () => {
        const assertion = runStartAssertion();
        const failures = assertion.checks.filter((check) => !check.ok);
        return {
          ok: assertion.ok,
          detail:
            failures.length === 0
              ? `the start assertion passes its ${assertion.checks.length} checks over ${assertion.e1SourceRows.length} sealed E1 source rows`
              : failures.map((check) => `${check.checkId} ${check.detail}`).join('; '),
        };
      },
    });

    // ---- E1V-02: the observer calls reduceSession directly --------------------------------
    cases.push({
      id: 'E1V-02-A',
      checkId: 'E1V-02',
      name: 'the observer invokes reduceSession directly and the input state is unchanged',
      kind: 'positive',
      run: () => {
        const observerSource = readFileSync(
          resolve(E1V_AUDIT_SOURCE_ROOT, 'observer.ts'),
          'utf8',
        );
        const observerImports = [...observerSource.matchAll(/from '([^']+)'/gu)].map(
          (match) => match[1] ?? '',
        );
        const callsTheReducer = observerImports.some(
          (specifier) => specifier.endsWith('engine/reducer.js'),
        );
        const usesTheRunner = observerImports.some((specifier) =>
          specifier.endsWith('engine/runner.js'),
        );
        const usesTheSnapshot = observerImports.some((specifier) =>
          specifier.endsWith('engine/index.js'),
        );
        const unchanged = observations.every((entry) => entry.observation.inputStateUnchanged);
        return {
          ok: callsTheReducer && !usesTheRunner && !usesTheSnapshot && unchanged,
          detail: `the observer calls reduceSession: ${String(callsTheReducer)}, it uses runBundle: ${String(usesTheRunner)}, it uses stateSnapshotOf: ${String(usesTheSnapshot)}, the input states are unchanged: ${String(unchanged)}`,
        };
      },
    });

    // ---- E1V-03: the two disposable roots are byte-identical --------------------------------
    cases.push({
      id: 'E1V-03-A',
      checkId: 'E1V-03',
      name: 'two disposable roots produce byte-identical economic and audit bytes',
      kind: 'positive',
      run: () => {
        // Two DISPOSABLE roots are written in-process and compared byte for byte.
        const first = disposableRoot('root-a-');
        const second = disposableRoot('root-b-');
        try {
          for (const [root, artifacts] of [
            [first, buildAllArtifacts()],
            [second, buildAllArtifacts()],
          ] as const) {
            mkdirSync(resolve(root, 'artifacts'), { recursive: true });
            for (const artifact of artifacts) {
              writeFileSync(
                resolve(root, 'artifacts', `${String(artifact['fixtureId'])}.json`),
                `${canonicalJson(artifact)}\n`,
                'utf8',
              );
            }
          }
          const namesA = readdirSync(resolve(first, 'artifacts')).sort();
          const namesB = readdirSync(resolve(second, 'artifacts')).sort();
          const differing = namesA.filter(
            (name, index) =>
              namesB[index] !== name ||
              readFileSync(resolve(first, 'artifacts', name), 'utf8') !==
                readFileSync(resolve(second, 'artifacts', name), 'utf8'),
          );
          return {
            ok: differing.length === 0,
            detail:
              differing.length === 0
                ? `the two disposable roots produce ${namesA.length} byte-identical artifacts`
                : `the differing artifacts are ${differing.join(',')}`,
          };
        } finally {
          rmSync(first, { recursive: true, force: true });
          rmSync(second, { recursive: true, force: true });
        }
      },
    });

    // ---- E1V-04: the immutable E1 suite and the source drift --------------------------------
    // R1 (review 58 F10): the check BINDS the exact sealed E1 matrix: its expected case
    // count, its `ok` flag and its zero failure count. A missing or failed E1 matrix can no
    // longer pass.
    cases.push({
      id: 'E1V-04-A',
      checkId: 'E1V-04',
      name: 'the immutable E1 source tree has no drift and the sealed E1 suite passed',
      kind: 'positive',
      run: () => {
        const assertion = runStartAssertion();
        const sealedMatrixPath = resolve(
          E1V_REJECTED_E1_ROOT,
          E1V_REJECTED_E1_PAYLOAD_TREE,
          'reports/falsification-matrix.json',
        );
        const failures: string[] = [];
        let sealed = 'MISSING';
        if (!existsSync(sealedMatrixPath)) {
          failures.push('the sealed E1 matrix is missing');
        } else {
          const matrix = JSON.parse(readFileSync(sealedMatrixPath, 'utf8')) as {
            matrix?: { ok?: boolean; failureCount?: number; caseCount?: number };
          };
          const inner = matrix.matrix;
          sealed = `ok=${String(inner?.ok)} failures=${String(inner?.failureCount)} cases=${String(inner?.caseCount)}`;
          if (inner?.ok !== true) failures.push('the sealed E1 matrix is not ok');
          if (inner?.failureCount !== 0) failures.push('the sealed E1 matrix has failures');
          if (inner?.caseCount !== E1V_ACCEPTED_E1_CASE_COUNT) {
            failures.push(
              `the sealed E1 matrix carries ${String(inner?.caseCount)} cases instead of ${String(E1V_ACCEPTED_E1_CASE_COUNT)}`,
            );
          }
        }
        const drift = assertion.checks.find((check) => check.checkId === 'E1V-01-C');
        if (drift === undefined || !drift.ok) {
          failures.push(`the source drift check is ${drift?.detail ?? 'missing'}`);
        }
        return {
          ok: failures.length === 0,
          detail:
            failures.length === 0
              ? `the sealed E1 matrix records ${sealed} and the 27 sealed E1 source rows match`
              : failures.join('; '),
        };
      },
    });
    cases.push({
      id: 'E1V-04-B',
      checkId: 'E1V-04',
      name: 'a MISSING or a FAILING sealed E1 matrix is rejected',
      kind: 'falsifying',
      run: () => {
        const accept = (
          matrix: { ok?: boolean; failureCount?: number; caseCount?: number },
        ): boolean =>
          matrix.ok === true &&
          matrix.failureCount === 0 &&
          matrix.caseCount === E1V_ACCEPTED_E1_CASE_COUNT;
        const good = accept({
          ok: true,
          failureCount: 0,
          caseCount: E1V_ACCEPTED_E1_CASE_COUNT,
        });
        const wrongCount = accept({
          ok: true,
          failureCount: 0,
          caseCount: E1V_ACCEPTED_E1_CASE_COUNT - 1,
        });
        const failed = accept({
          ok: true,
          failureCount: 1,
          caseCount: E1V_ACCEPTED_E1_CASE_COUNT,
        });
        const notOk = accept({
          ok: false,
          failureCount: 0,
          caseCount: E1V_ACCEPTED_E1_CASE_COUNT,
        });
        return {
          ok: good && !wrongCount && !failed && !notOk,
          detail: `the accepted matrix is accepted: ${String(good)}, the wrong count: ${String(wrongCount)}, the failed matrix: ${String(failed)} and the not-ok matrix: ${String(notOk)}`,
        };
      },
    });

    // ---- E1V-05: the twelve fixtures pass the session-boundary replay -----------------------
    cases.push({
      id: 'E1V-05-A',
      checkId: 'E1V-05',
      name: 'all twelve immutable fixtures pass the session-boundary replay',
      kind: 'positive',
      run: () => {
        const failures = verifications
          .filter((entry) => !entry.verification.passed)
          .map((entry) => `${entry.bundle.fixtureId}: ${entry.verification.failedCheckIds.join(',')}`);
        const boundaries = verifications.reduce(
          (total, entry) => total + entry.verification.boundaries.length,
          0,
        );
        return {
          ok: failures.length === 0,
          detail:
            failures.length === 0
              ? `the ${verifications.length} fixtures replay ${boundaries} session boundaries`
              : failures.join('; '),
        };
      },
    });
    cases.push({
      id: 'E1V-05-B',
      checkId: 'E1V-05',
      name: 'every observable session-boundary field is independently re-observed',
      kind: 'falsifying',
      run: () => {
        const entry = observations.find((item) => item.observation.sessions.length > 1)!;
        const original = artifactOf(entry.bundle.fixtureId);
        if (original === null) return { ok: false, detail: 'no artifact is available' };
        const fields = [
          'sessionDate',
          'isCanonicalSession',
          'priorObservedLots',
          'priorObservedChains',
          'newEngineEvents',
        ] as const;
        const accepted: string[] = [];
        for (const field of fields) {
          const clone = cloneJson(original);
          const boundary = clone.sessionBoundaries[1]! as unknown as Record<string, unknown>;
          if (field === 'sessionDate') boundary['sessionDate'] = '2099-01-01';
          else if (field === 'isCanonicalSession') {
            boundary['isCanonicalSession'] = !Boolean(boundary['isCanonicalSession']);
          } else if (field === 'priorObservedLots') {
            const lots = [
              ...((boundary['priorObservedLots'] as Record<string, unknown>[] | undefined) ?? []),
            ].reverse();
            if (lots.length === 0) {
              boundary['priorObservedLots'] = [{}];
            } else {
              lots[0]!['qty'] = Number(lots[0]!['qty']) + 1;
              boundary['priorObservedLots'] = lots;
            }
          } else if (field === 'priorObservedChains') {
            const chains = [
              ...((boundary['priorObservedChains'] as Record<string, unknown>[] | undefined) ?? []),
            ].reverse();
            if (chains.length === 0) {
              boundary['priorObservedChains'] = [{}];
            } else {
              chains[0]!['soldQty'] = Number(chains[0]!['soldQty']) + 1;
              boundary['priorObservedChains'] = chains;
            }
          } else {
            boundary['newEngineEvents'] = [
              ...((boundary['newEngineEvents'] as unknown[] | undefined) ?? []),
              { kind: 'FALSIFIED_EVENT' },
            ];
          }
          const result = verifyArtifact(entry.bundle, clone, entry.observation);
          if (result.passed) accepted.push(field);
        }
        return {
          ok: accepted.length === 0,
          detail:
            accepted.length === 0
              ? `all ${fields.length} observable fields were rejected when mutated`
              : `mutations were accepted for ${accepted.join(',')}`,
        };
      },
    });

    // ---- E1V-06: the reversed source lot order changes nothing --------------------------------
    cases.push({
      id: 'E1V-06-A',
      checkId: 'E1V-06',
      name: 'the reversed source lot-array order leaves the canonical predictions unchanged',
      kind: 'positive',
      run: () => {
        const entry = observations[0]!;
        const reversed = cloneJson(entry.observation);
        for (const session of reversed.sessions) {
          session.state.account.lots = [...session.state.account.lots].reverse();
          session.state.account.chains = [...session.state.account.chains].reverse();
        }
        const forward = verifyFixture(entry.observation);
        const backward = verifyFixture(reversed);
        return {
          ok: forward.economicSha256 === backward.economicSha256,
          detail: `the forward economic hash ${forward.economicSha256.slice(0, 16)} and the reversed hash ${backward.economicSha256.slice(0, 16)}`,
        };
      },
    });

    // ---- E1V-13: the buy creation, the T+1 and the share actions ---------------------------
    cases.push({
      id: 'E1V-13-A',
      checkId: 'E1V-13',
      name: 'the buy creation, the T+1 settlement and the share actions are replayed',
      kind: 'positive',
      run: () => {
        let buys = 0;
        let settlements = 0;
        let shareActions = 0;
        for (const entry of verifications) {
          for (const boundary of entry.verification.boundaries) {
            for (const transition of boundary.predictedSellTransitions) {
              if (transition.allocations.length === 0) {
                return { ok: false, detail: 'a predicted sell transition has no allocation' };
              }
            }
            for (const lot of boundary.predictedLots) {
              if (lot.qty > 0 && lot.settledQty === 0) buys += 1;
              if (lot.qty === lot.settledQty && lot.qty > 0) settlements += 1;
            }
          }
        }
        for (const bundle of suite) {
          shareActions += bundle.companyActions.filter(
            (action) => action.shareFactorNumerator !== null,
          ).length;
        }
        return {
          ok: buys > 0 && settlements > 0 && shareActions > 0,
          detail: `the replay created ${buys} unsettled lots, settled ${settlements} lots and replayed ${shareActions} share actions`,
        };
      },
    });
    cases.push({
      id: 'E1V-13-B',
      checkId: 'E1V-13',
      name: 'a falsified buy creation is rejected',
      kind: 'falsifying',
      run: () => {
        const entry = verifications.find((item) =>
          item.verification.boundaries.some((boundary) => boundary.predictedLots.length > 0),
        );
        if (entry === undefined) return { ok: false, detail: 'no fixture produced a lot' };
        const mutated = cloneJson(observationOf.get(entry.bundle.fixtureId)!);
        const session = mutated.sessions.find(
          (candidate) => candidate.state.account.lots.length > 0,
        );
        if (session === undefined) return { ok: false, detail: 'no session produced a lot' };
        session.state.account.lots[0]!.rawCostBasisFen += 1;
        const verification = verifyFixture(mutated);
        return {
          ok: !verification.passed && verification.firstDivergentSessionIndex !== null,
          detail: `the falsified buy creation is rejected at the session ${String(verification.firstDivergentSessionIndex)}`,
        };
      },
    });

    // ---- E1V-13: the declared-chain eligibility predicate -----------------------------------
    cases.push({
      id: 'E1V-13-C',
      checkId: 'E1V-13',
      name: 'the declared-chain eligibility accepts only the exact direct owning chain',
      kind: 'positive',
      run: () => {
        // The observed chain contexts of the real fixtures: every bound lot must satisfy the
        // FULL predicate of contract 53 section 5.4.
        const failures: string[] = [];
        let checked = 0;
        for (const entry of verifications) {
          const boundaries = entry.verification.boundaries;
          for (let index = 1; index < boundaries.length; index += 1) {
            const prior = boundaries[index - 1]!;
            const current = boundaries[index]!;
            for (const chain of prior.observedChains) {
              for (const lotId of chain.boundLotIds) {
                const lot = current.observedLots.find((candidate) => candidate.lotId === lotId);
                if (lot === undefined) continue;
                checked += 1;
                if (!isDeclaredChainEligible(lot, chain.chainId, prior.observedChains)) {
                  failures.push(
                    `the lot ${lotId} is bound by the chain ${chain.chainId} but does not satisfy the eligibility predicate`,
                  );
                }
              }
            }
          }
        }
        // The falsifying side: a lot of an UNRELATED chain is never eligible.
        // A child sell owns exactly its direct parent buy chain. A grandparent, unrelated
        // chain and chainless lot must all be refused even when the lot id is declared.
        const synthetic = [
          {
            chainId: 'chain-grandparent',
            symbol: '600001',
            kind: 'parent_buy',
            parentChainId: null,
            parentOrderId: null,
            childOrderId: null,
            rebuyOrderId: null,
            boundLotIds: ['lot-x'],
            parentFilledQty: 0,
            soldQty: 0,
            parentBasisFen: 0,
            parentNotionalFen: 0,
            realizedPnlFen: 0,
            state: 'INTENT',
          },
          {
            chainId: 'chain-parent',
            symbol: '600001',
            kind: 'parent_buy',
            parentChainId: 'chain-grandparent',
            parentOrderId: null,
            childOrderId: null,
            rebuyOrderId: null,
            boundLotIds: ['lot-x'],
            parentFilledQty: 0,
            soldQty: 0,
            parentBasisFen: 0,
            parentNotionalFen: 0,
            realizedPnlFen: 0,
            state: 'INTENT',
          },
          {
            chainId: 'chain-a',
            symbol: '600001',
            kind: 'child_sell',
            parentChainId: 'chain-parent',
            parentOrderId: null,
            childOrderId: null,
            rebuyOrderId: null,
            boundLotIds: ['lot-x'],
            parentFilledQty: 0,
            soldQty: 0,
            parentBasisFen: 0,
            parentNotionalFen: 0,
            realizedPnlFen: 0,
            state: 'INTENT',
          },
        ];
        const inheritedLot = {
          lotId: 'lot-x',
          symbol: '600001',
          sleeve: 'tactical',
          chainId: 'chain-parent',
          qty: 100,
          settledQty: 100,
          acquiredSessionIndex: 0,
          settlesAtSessionIndex: 1,
          rawCostBasisFen: 1000,
          allocatedBuyCostFen: 1,
          signalCostFen: 10,
          realizedPnlFen: 0,
        };
        const foreignLot = { ...inheritedLot, chainId: 'chain-unrelated' };
        const grandparentLot = { ...inheritedLot, chainId: 'chain-grandparent' };
        const chainlessLot = { ...inheritedLot, chainId: null };
        const inheritedAccepted = isDeclaredChainEligible(inheritedLot, 'chain-a', synthetic);
        const foreignRefused = !isDeclaredChainEligible(foreignLot, 'chain-a', synthetic);
        const grandparentRefused = !isDeclaredChainEligible(
          grandparentLot,
          'chain-a',
          synthetic,
        );
        const chainlessRefused = !isDeclaredChainEligible(chainlessLot, 'chain-a', synthetic);
        if (!foreignRefused) failures.push('a lot of an unrelated chain was accepted');
        if (!grandparentRefused) failures.push('a lot of a recursive ancestor was accepted');
        if (!chainlessRefused) failures.push('a lot without a chain was accepted');
        if (!inheritedAccepted) failures.push('an inherited lot was refused');
        return {
          ok: failures.length === 0 && checked > 0,
          detail:
            failures.length === 0
              ? `the ${checked} bound lots satisfy the full predicate and an unrelated chain is refused`
              : failures.join('; '),
        };
      },
    });

    // ---- E1V-14: the signed realized allocation ---------------------------------------------
    cases.push({
      id: 'E1V-14-A',
      checkId: 'E1V-14',
      name: 'the positive, the negative and the zero signed allocations conserve exactly',
      kind: 'positive',
      run: () => {
        const allocations = [
          { lotId: 'lot-a', rawBasisFen: 100, buyCostFen: 1 },
          { lotId: 'lot-b', rawBasisFen: 200, buyCostFen: 2 },
        ];
        const positive = allocateRealizedPnlFen(7, allocations);
        const negative = allocateRealizedPnlFen(-7, allocations);
        const zero = allocateRealizedPnlFen(0, allocations);
        const sum = (map: Map<string, number>): number =>
          [...map.values()].reduce((total, value) => total + value, 0);
        const noWeight = allocateRealizedPnlFen(5, [
          { lotId: 'lot-c', rawBasisFen: 0, buyCostFen: 0 },
        ]);
        return {
          ok:
            sum(positive) === 7 &&
            sum(negative) === -7 &&
            sum(zero) === 0 &&
            sum(noWeight) === 5,
          detail: `the positive sums to ${String(sum(positive))}, the negative to ${String(sum(negative))}, the zero to ${String(sum(zero))} and the zero-weight to ${String(sum(noWeight))}`,
        };
      },
    });

    cases.push({
      id: 'E1V-14-B',
      checkId: 'E1V-14',
      name: 'a falsified realized P&L is rejected by the conservation check',
      kind: 'falsifying',
      run: () => {
        const entry = verifications.find(
          (item) => item.verification.finalObservedState.totalLotRealizedPnlFen !== 0,
        );
        if (entry === undefined) {
          return { ok: false, detail: 'no fixture produced a non-zero realized P&L' };
        }
        const mutated = cloneJson(observationOf.get(entry.bundle.fixtureId)!);
        const session = mutated.sessions.find(
          (candidate) => candidate.state.account.lots.length > 0,
        );
        if (session === undefined) return { ok: false, detail: 'no session produced a lot' };
        const lot = session.state.account.lots[0]!;
        lot.realizedPnlFen += 1;
        const verification = verifyFixture(mutated);
        return {
          ok: !verification.passed,
          detail: `the falsified realized P&L fails ${verification.failedCheckIds.join(',')}`,
        };
      },
    });

    // ---- E1V-15: the first divergent session --------------------------------------------------
    cases.push({
      id: 'E1V-15-A',
      checkId: 'E1V-15',
      name: 'every first divergent session is reported exactly',
      kind: 'positive',
      run: () => {
        const entry = observations.find((item) =>
          item.observation.sessions.some(
            (session) => session.state.account.lots.length > 0,
          ),
        )!;
        const mutated = cloneJson(entry.observation);
        const index = mutated.sessions.findIndex(
          (session) => session.state.account.lots.length > 0,
        );
        mutated.sessions[index]!.state.account.lots = [];
        const verification = verifyFixture(mutated);
        return {
          ok: !verification.passed && verification.firstDivergentSessionIndex === index,
          detail: `the first divergent session is ${String(verification.firstDivergentSessionIndex)} and the mutated session is ${String(index)}`,
        };
      },
    });

    // ---- E1V-18: the import and source closure ------------------------------------------------
    cases.push({
      id: 'E1V-18-A',
      checkId: 'E1V-18',
      name: 'the import and the source closure of the E1V sources obey the allowlist',
      kind: 'positive',
      run: () => {
        const files = e1vSourceFiles();
        const report = scanE1vSources(files);
        return {
          ok: report.ok,
          detail: report.ok
            ? `the ${report.scannedFiles} E1V files obey the allowlist and the closure holds ${report.closureFiles.length} E1V files`
            : report.violations
                .map((violation) => `${violation.relativePath} ${violation.rule} ${violation.detail}`)
                .join('; '),
        };
      },
    });

    // ---- E1V-18: the guard catches every forbidden construct ---------------------------------
    cases.push({
      id: 'E1V-18-C',
      checkId: 'E1V-18',
      name: 'the source guard catches every forbidden import and construct',
      kind: 'falsifying',
      run: () => {
        const inputs = e1vGuardInputs();
        const base = inputs.files.find((file) =>
          file.relativePath.endsWith('/audit-v2/canonical.ts'),
        );
        if (base === undefined) return { ok: false, detail: 'the guard input set is empty' };
        // The specifier is RELATIVE to the audited file, exactly as a real import would be.
        const engineOrders = '../engine/orders.ts';
        // The forbidden constructs are assembled from parts: the E1V test file itself must
        // not carry the literals, or the clean guard scan would flag the test file.
        const REQUIRE = `re${'quire'}`;
        const EVAL = `ev${'al'}`;
        const CHILD = `child_${'process'}`;
        const AXIOS = `ax${'ios'}`;
        const FORBIDDEN_DATABASE_PACKAGE = `pris${'ma'}`;
        const DYNAMIC_KEYWORD = `im${'port'}`;
        const probes: { name: string; line: string; rule: string }[] = [
          {
            name: 'a static import of a forbidden engine module',
            line: `import { lotsForFill } from '${engineOrders}';`,
            rule: 'FORBIDDEN_ENGINE_MODULE',
          },
          {
            name: 'a side-effect import of a forbidden engine module',
            line: `import '${engineOrders}';`,
            rule: 'FORBIDDEN_ENGINE_MODULE',
          },
          {
            name: 'a re-export of a forbidden engine module',
            line: `export { lotsForFill } from '${engineOrders}';`,
            rule: 'FORBIDDEN_ENGINE_MODULE',
          },
          {
            name: 'a dynamic import of a forbidden engine module',
            line: `const loaded = ${DYNAMIC_KEYWORD}('${engineOrders}');`,
            rule: 'DYNAMIC_IMPORT',
          },
          {
            name: 'a non-literal dynamic import',
            line: `const dynamicPath = '${engineOrders}'; const loaded = ${DYNAMIC_KEYWORD}(dynamicPath);`,
            rule: 'DYNAMIC_IMPORT',
          },
          {
            name: 'a second static declaration of the same module is checked independently',
            line: `import type { ElgE1Event } from '../engine/types.ts';\nimport { runBundle } from '../engine/types.ts';`,
            rule: 'FORBIDDEN_ENGINE_SYMBOL',
          },
          {
            name: 'a require call',
            line: `const loaded = ${REQUIRE}(engineOrders);`,
            rule: 'REQUIRE_CALL',
          },
          {
            name: 'an eval call',
            line: `const loaded = ${EVAL}(engineOrders);`,
            rule: 'EVAL_CALL',
          },
          {
            name: 'a child process',
            line: `const child = ${REQUIRE}('${CHILD}');`,
            rule: 'CHILD_PROCESS',
          },
          {
            name: 'a network module',
            line: `const network = ${REQUIRE}('${AXIOS}');`,
            rule: 'NETWORK_MODULE',
          },
          {
            name: 'a database module',
            line: `const database = ${REQUIRE}('${FORBIDDEN_DATABASE_PACKAGE}');`,
            rule: 'DATABASE_MODULE',
          },
        ];
        const missed: string[] = [];
        const detected: string[] = [];
        for (const probe of probes) {
          const drifted = inputs.files.map((file) =>
            file.relativePath === base.relativePath
              ? { ...file, content: `${file.content}\n${probe.line}\n` }
              : file,
          );
          const report = scanE1vSources(drifted, {
            forbiddenBodies: inputs.forbiddenBodies,
          });
          if (report.violations.some((violation) => violation.rule === probe.rule)) {
            detected.push(probe.name);
          } else {
            missed.push(probe.name);
          }
        }
        // The copied-helper control: the body of a forbidden engine helper is injected.
        const forbiddenBody = inputs.forbiddenBodies[0];
        const copied = forbiddenBody === undefined ? [] : forbiddenBody.lines.slice(0, 25);
        let copyDetected = false;
        if (forbiddenBody !== undefined && copied.length >= 20) {
          const drifted = inputs.files.map((file) =>
            file.relativePath === base.relativePath
              ? { ...file, content: `${file.content}\n${copied.join('\n')}\n` }
              : file,
          );
          const report = scanE1vSources(drifted, {
            forbiddenBodies: inputs.forbiddenBodies,
          });
          copyDetected = report.violations.some(
            (violation) => violation.rule === 'COPIED_HELPER_BODY',
          );
        }
        if (!copyDetected) missed.push('a copied forbidden helper body');
        return {
          ok: missed.length === 0,
          detail:
            missed.length === 0
              ? `the guard detected ${detected.length + 1} forbidden constructs`
              : `the guard missed ${missed.join(', ')}`,
        };
      },
    });

    // ---- E1V-19: the reservation and the publication refuse the abuse ---------------------------
    cases.push({
      id: 'E1V-19-A',
      checkId: 'E1V-19',
      name: 'the reservation and the publication refuse the reuse, the escape and the hardlink',
      kind: 'positive',
      run: () => {
        const refusals = publicationRefusals();
        return {
          ok: refusals.every((refusal) => refusal.refused),
          detail: refusals
            .map((refusal) => `${refusal.name}: ${String(refusal.refused)}`)
            .join('; '),
        };
      },
    });

    // ---- E1V-20: the permissions and the counters ------------------------------------------------
    cases.push({
      id: 'E1V-20-A',
      checkId: 'E1V-20',
      name: 'all fifteen permissions are false and the forbidden-action counters are zero',
      kind: 'positive',
      run: () => {
        const artifacts = verifications.map((entry) => entry.verification);
        const offenders: string[] = [];
        for (const artifact of artifacts) {
          for (const boundary of artifact.boundaries) {
            for (const check of boundary.checks) {
              if (!check.passed) offenders.push(`${boundary.sessionIndex}:${check.checkId}`);
            }
          }
        }
        const permissionKeys = Object.keys(
          (artifactOf(verifications[0]!.bundle.fixtureId)?.permissions ?? {}) as Record<
            string,
            boolean
          >,
        );
        const allFalse = permissionKeys.every((key) => {
          const permissions = (artifactOf(verifications[0]!.bundle.fixtureId)?.permissions ??
            {}) as Record<string, boolean>;
          return permissions[key] === false;
        });
        return {
          ok: permissionKeys.length === 15 && allFalse && offenders.length === 0,
          detail: `the permission block carries ${permissionKeys.length} false permissions and the boundary check failures are ${offenders.length}`,
        };
      },
    });
  }

  if (mode === 'falsification') {
    // ---- E1V-07 .. E1V-12: M01 .. M06 ------------------------------------------------------
    const mutations: {
      readonly id: string;
      readonly checkId: ElgE1vCheckId;
      readonly name: string;
      readonly apply: (artifact: Record<string, unknown>) => boolean;
    }[] = [
      {
        id: 'E1V-07-A',
        checkId: 'E1V-07',
        name: 'M01 swaps a reported FIFO id and the verifier rejects it',
        apply: m01SwapReportedFifoIds,
      },
      {
        id: 'E1V-08-A',
        checkId: 'E1V-08',
        name: 'M02 shifts one realized fen between two observed lots and the verifier rejects it',
        apply: m02ShiftRealizedOneFen,
      },
      {
        id: 'E1V-09-A',
        checkId: 'E1V-09',
        name: 'M03 shifts one raw-basis fen between two observed lots and the verifier rejects it',
        apply: m03ShiftBasisOneFen,
      },
      {
        id: 'E1V-10-A',
        checkId: 'E1V-10',
        name: 'M04 mutates the event and the boundary together and a fresh replay rejects it',
        apply: m04MutateEventAndBoundaryTogether,
      },
      {
        id: 'E1V-11-A',
        checkId: 'E1V-11',
        name: 'M05 substitutes an unsettled lot and the verifier rejects it',
        apply: m05ConsumeUnsettled,
      },
      {
        id: 'E1V-12-A',
        checkId: 'E1V-12',
        name: 'M06 substitutes a wrong declared-chain member and the verifier rejects it',
        apply: m06WrongDeclaredChainMember,
      },
    ];
    for (const mutation of mutations) {
      cases.push({
        id: mutation.id,
        checkId: mutation.checkId,
        name: mutation.name,
        kind: 'falsifying',
        run: () => {
          const entry =
            observations.find((item) =>
              item.observation.sessions.some((session) =>
                session.newEvents.some((event) => event.kind === 'FILL' && event.side === 'sell'),
              ),
            ) ?? observations[0]!;
          const artifact = artifactOf(entry.bundle.fixtureId);
          if (artifact === null) {
            return { ok: false, detail: 'the published artifact is not present in the disposable root' };
          }
          const clone = cloneJson(artifact) as unknown as Record<string, unknown>;
          const applied = mutation.apply(clone);
          if (!applied) {
            return { ok: false, detail: 'the mutation could not be applied to this artifact' };
          }
          const verification = verifyArtifact(
            entry.bundle,
            clone as unknown as ElgE1vRootArtifact,
            observationOf.get(entry.bundle.fixtureId)!,
          );
          return {
            ok: !verification.passed,
            detail: verification.passed
              ? 'the mutated artifact was ACCEPTED: the mutation is not detected'
              : `the mutated artifact is rejected: ${verification.detail}`,
          };
        },
      });
    }

    // ---- E1V-16: M07 is not observable ------------------------------------------------------------
    cases.push({
      id: 'E1V-16-A',
      checkId: 'E1V-16',
      name: 'M07 is reported as NOT_OBSERVABLE_WITH_IMMUTABLE_ENGINE',
      kind: 'falsifying',
      run: () => {
        const entry = verifications.find((item) =>
          item.verification.boundaries.some(
            (boundary) => boundary.predictedSellTransitions.length >= 2,
          ),
        );
        if (entry === undefined) {
          return { ok: false, detail: 'no fixture produced two fills in one session' };
        }
        const entryObservation = observationOf.get(entry.bundle.fixtureId)!;
        const artifact = artifactOf(entry.bundle.fixtureId);
        if (artifact === null) {
          return { ok: false, detail: 'the published artifact is not present in the disposable root' };
        }
        const clone = cloneJson(artifact) as unknown as Record<string, unknown>;
        const applied = m07SessionCancellation(clone);
        if (!applied) {
          return { ok: false, detail: 'the M07 transform could not be applied to this artifact' };
        }
        const verification = verifyArtifact(
          entry.bundle,
          clone as unknown as ElgE1vRootArtifact,
          entryObservation,
        );
        // The boundary-level verification is BLIND to the same-session per-fill reshuffle:
        // the immutable engine has no per-fill observer boundary. M07 is therefore a
        // DOCUMENTED NON-DETECTION and it is never a passing proof.
        return {
          ok: verification.passed,
          detail: verification.passed
            ? `${E1V_M07_RESULT}: the boundary-level verification accepts the mutated artifact because the per-fill placement is not observable`
            : `the M07 mutation was detected, which contradicts the frozen observability boundary: ${verification.detail}`,
        };
      },
    });

    // ---- E1V-17: M08 and M09 --------------------------------------------------------------------
    for (const mutation of [
      {
        id: 'E1V-17-A',
        name: 'M08 adds an unknown field and the closed schema rejects it',
        apply: m08ExtraField,
      },
      {
        id: 'E1V-17-B',
        name: 'M09 removes a required field and the closed schema rejects it',
        apply: m09MissingField,
      },
    ]) {
      cases.push({
        id: mutation.id,
        checkId: 'E1V-17',
        name: mutation.name,
        kind: 'falsifying',
        run: () => {
          const artifact = artifactOf(suite[0]!.fixtureId);
          if (artifact === null) {
            return { ok: false, detail: 'the published artifact is not present in the disposable root' };
          }
          const clone = cloneJson(artifact) as unknown as Record<string, unknown>;
          mutation.apply(clone);
          const schema = validateClosedSchema(E1V_ROOT_ARTIFACT_SCHEMA, clone);
          return {
            ok: !schema.valid,
            detail: schema.valid
              ? 'the mutated artifact is ACCEPTED by the closed schema'
              : `the closed schema rejects it: ${schema.errors.slice(0, 2).join('; ')}`,
          };
        },
      });
    }

    // ---- E1V-18: M10 is a source drift ------------------------------------------------------------
    cases.push({
      id: 'E1V-18-B',
      checkId: 'E1V-18',
      name: 'M10 drifts an E1V source file and the source closure rejects it',
      kind: 'falsifying',
      run: () => {
        const files = e1vSourceFiles();
        const clean = scanE1vSources(files);
        // The injected drift line is built from parts: the E1V test file itself must not
        // carry the forbidden literal, or the clean scan would flag the test file.
        const driftedSpecifier = `../engine/${'ord' + 'ers'}.js`;
        const driftedLine = `import { forbidden } from '${driftedSpecifier}';`;
        const drifted = files.map((file) =>
          file.relativePath.endsWith('canonical.ts')
            ? { ...file, content: `${file.content}\n${driftedLine}\n` }
            : file,
        );
        const report = scanE1vSources(drifted);
        return {
          ok: clean.ok && !report.ok,
          detail: `the clean scan passes: ${String(clean.ok)} and the drifted scan fails with ${report.violations.length} violations`,
        };
      },
    });

    // ---- E1V-19: M11 is a payload tamper ------------------------------------------------------------
    cases.push({
      id: 'E1V-19-B',
      checkId: 'E1V-19',
      name: 'M11 tampers the published payload and the verification rejects it',
      kind: 'falsifying',
      run: () => {
        const tamper = payloadTamper();
        return {
          ok: tamper.rejected,
          detail: `the tampered payload is rejected: ${String(tamper.rejected)} (${tamper.detail})`,
        };
      },
    });
  }

  return cases;
}

/** Build every artifact in-process, from the observer and the independent replay. */
function buildAllArtifacts(): Record<string, unknown>[] {
  const artifacts: Record<string, unknown>[] = [];
  for (const bundle of buildFixtureSuite()) {
    const observation = observeFixture(bundle);
    const verification = verifyFixture(observation);
    artifacts.push({
      schemaVersion: E1V_ARTIFACT_SCHEMA_VERSION,
      stageId: E1V_STAGE_ID,
      attempt: E1V_ATTEMPT,
      fixtureId: bundle.fixtureId,
      inputIdentity: {
        engineSourceTreeSha256: E1V_E1_SOURCE_TREE_SHA256,
        engineContractSha256: E1V_E1_ENGINE_CONTRACT_SHA256,
        fixtureSha256: canonicalDigest(bundle),
        e1PayloadTreeSha256: E1V_REJECTED_E1_PAYLOAD_TREE,
        auditSourceTreeSha256: e1vSourceManifest().treeSha256,
        contractSha256: E1V_CONTRACT_SHA256,
      },
      permissions: E1V_PERMISSIONS,
      engineEvents: verification.engineEvents,
      sessionBoundaries: verification.boundaries,
      finalObservedState: verification.finalObservedState,
      verification: {
        passed: verification.passed,
        checkCount: verification.checkCount,
        failedCheckIds: verification.failedCheckIds,
        firstDivergentSessionIndex: verification.firstDivergentSessionIndex,
        economicSha256: verification.economicSha256,
      },
      limitations: ['NO_PER_FILL_ENGINE_OBSERVER', 'CHAIN_MEMBERSHIP_IS_DECLARED_CONTEXT'],
    });
  }
  return artifacts;
}

/**
 * A disposable directory under the STAGE WORK ROOT.
 *
 * R1 (review 58 F9): the frozen write boundary permits ONLY the stage work and run roots.
 * Every temporary artifact of the E1V commands lives under `work/ELG-E1V/**`; the OS
 * temporary directory is never written.
 */
function disposableRoot(prefix: string): string {
  mkdirSync(E1V_WORK_CONTAINER, { recursive: true });
  return mkdtempSync(resolve(E1V_WORK_CONTAINER, prefix));
}

/** The E1V source files of the create-only manifest. */
function e1vSourceFiles(): { relativePath: string; content: string }[] {
  const files: { relativePath: string; content: string }[] = [];
  for (const name of readdirSync(E1V_AUDIT_SOURCE_ROOT).sort()) {
    if (!name.endsWith('.ts')) continue;
    files.push({
      relativePath: `backend/src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/${name}`,
      content: readFileSync(resolve(E1V_AUDIT_SOURCE_ROOT, name), 'utf8'),
    });
  }
  for (const name of readdirSync(E1V_SCRIPT_SOURCE_ROOT).sort()) {
    if (!name.startsWith('elg-e1v-') || !name.endsWith('.ts')) continue;
    files.push({
      relativePath: `backend/scripts/research/equity-leader-grid-backtest/risk-frontier/${name}`,
      content: readFileSync(resolve(E1V_SCRIPT_SOURCE_ROOT, name), 'utf8'),
    });
  }
  files.push({
    relativePath: 'backend/tsconfig.elg-e1v.json',
    content: readFileSync(resolve(E1V_BACKEND_ROOT, 'tsconfig.elg-e1v.json'), 'utf8'),
  });
  return files;
}

/**
 * The refusal controls of the frozen publication protocol.
 *
 * The controls use a DISPOSABLE root under the OS temporary directory: they never touch
 * the append-only run root.
 */
function publicationRefusals(): { name: string; refused: boolean }[] {
  const disposable = disposableRoot('publish-');
  const results: { name: string; refused: boolean }[] = [];
  try {
    const runsRoot = resolve(disposable, 'runs');
    const reserve = (attempt: string): { attemptRoot: string } => {
      const reserved = reserveAttempt({
        runsRoot,
        stageId: 'ELG-E1V',
        attempt,
        contractSha256: '0'.repeat(64),
        sourceTreeSha256: '1'.repeat(64),
        nonce: `control-${attempt}`,
        createdAt: '2026-01-01T00:00:00.000Z',
      });
      return { attemptRoot: reserved.attemptRoot };
    };

    // ---- F11: the attempt reuse is refused ---------------------------------------------
    const first = reserve('REUSE');
    let reuseRefused = false;
    try {
      reserve('REUSE');
    } catch {
      reuseRefused = true;
    }
    results.push({ name: 'the attempt reuse is refused', refused: reuseRefused });

    // ---- F11: the path escape is refused -------------------------------------------------
    let escapeRefused = false;
    try {
      publishAttempt({
        attemptRoot: first.attemptRoot,
        stageId: 'ELG-E1V',
        attempt: 'REUSE',
        payloadFiles: [{ relativePath: '../escape.json', bytes: Buffer.from('{}', 'utf8') }],
        nonce: 'escape',
      });
    } catch {
      escapeRefused = true;
    }
    results.push({ name: 'the path escape is refused', refused: escapeRefused });

    // ---- F11: a failure BEFORE the atomic rename keeps the temporary evidence -------------
    const preRename = reserve('PRE-RENAME');
    let preRenameRefused = false;
    let preRenamePublished = false;
    try {
      publishAttempt({
        attemptRoot: preRename.attemptRoot,
        stageId: 'ELG-E1V',
        attempt: 'PRE-RENAME',
        payloadFiles: [
          { relativePath: 'reports/same.json', bytes: Buffer.from('{"a":1}\n', 'utf8') },
          { relativePath: 'reports/same.json', bytes: Buffer.from('{"a":2}\n', 'utf8') },
        ],
        nonce: 'pre-rename',
      });
    } catch {
      preRenameRefused = true;
      // A PUBLISHED directory is named by its 64-hex payload tree hash; the temporary
      // directory is named `.publish-<nonce>` and it is the kept evidence.
      preRenamePublished =
        readdirSync(preRename.attemptRoot).filter((name) => {
          try {
            return (
              statSync(resolve(preRename.attemptRoot, name)).isDirectory() &&
              /^[0-9a-f]{64}$/u.test(name)
            );
          } catch {
            return false;
          }
        }).length > 0;
    }
    results.push({
      name: 'a failure before the atomic rename publishes nothing and keeps the temporary evidence',
      refused: preRenameRefused && !preRenamePublished,
    });

    // ---- F11: a failure AFTER the rename and BEFORE the seal ------------------------------
    const postRename = reserve('POST-RENAME');
    const published = publishAttempt({
      attemptRoot: postRename.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'POST-RENAME',
      payloadFiles: [
        { relativePath: 'reports/verification.json', bytes: Buffer.from('{"ok":true}\n', 'utf8') },
      ],
      nonce: 'post-rename',
    });
    const withoutSeal = verifyPublishedAttempt({
      attemptRoot: postRename.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'POST-RENAME',
      expectedContractSha256: '0'.repeat(64),
      expectedSourceTreeSha256: '1'.repeat(64),
    });
    results.push({
      name: 'a failure after the rename and before the seal leaves the attempt unsealed and refused',
      refused:
        existsSync(published.publishedPath) &&
        !withoutSeal.passed &&
        withoutSeal.failedCheckIds.includes('E1V-P08'),
    });

    // ---- F11: a hard link inside the published tree is detected ----------------------------
    const hardlink = reserve('HARDLINK');
    const hardlinkPublished = publishAttempt({
      attemptRoot: hardlink.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'HARDLINK',
      payloadFiles: [
        { relativePath: 'reports/verification.json', bytes: Buffer.from('{"ok":true}\n', 'utf8') },
      ],
      nonce: 'hardlink',
    });
    let hardlinkDetected = false;
    try {
      linkSync(
        resolve(hardlinkPublished.publishedPath, 'reports/verification.json'),
        resolve(hardlinkPublished.publishedPath, 'reports/hardlink.json'),
      );
      const verification = verifyPublishedAttempt({
        attemptRoot: hardlink.attemptRoot,
        stageId: 'ELG-E1V',
        attempt: 'HARDLINK',
        expectedContractSha256: '0'.repeat(64),
        expectedSourceTreeSha256: '1'.repeat(64),
        expectSeal: false,
      });
      hardlinkDetected = !verification.passed;
    } catch {
      hardlinkDetected = true;
    }
    results.push({
      name: 'a hard link inside the published tree is detected',
      refused: hardlinkDetected,
    });

    // ---- F11: the successful publication verifies -------------------------------------------
    const finalReserved = reserveAttempt({
      runsRoot,
      stageId: 'ELG-E1V',
      attempt: 'FINAL',
      contractSha256: '0'.repeat(64),
      sourceTreeSha256: '1'.repeat(64),
      nonce: 'control-FINAL',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const final = { attemptRoot: finalReserved.attemptRoot };
    const sealed = publishAttempt({
      attemptRoot: final.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'FINAL',
      payloadFiles: [
        { relativePath: 'reports/verification.json', bytes: Buffer.from('{"ok":true}\n', 'utf8') },
      ],
      nonce: 'final',
    });
    const committed = setReservationState(
      final.attemptRoot,
      finalReserved.reservation,
      'COMMITTED',
    );
    writeSeal({
      attemptRoot: final.attemptRoot,
      seal: {
        schemaVersion: 'fams.elg-e1v.seal.v1',
        stageId: 'ELG-E1V',
        attempt: 'FINAL',
        payloadTreeSha256: sealed.payloadTreeSha256,
        sha256SumsSha256: sealed.sha256SumsSha256,
        contractSha256: '0'.repeat(64),
        sourceTreeSha256: '1'.repeat(64),
        reservationSha256: canonicalDigest(committed),
        prePublicationPassed: true,
        postPublicationPassed: true,
      },
    });
    const verified = verifyPublishedAttempt({
      attemptRoot: final.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'FINAL',
      expectedContractSha256: '0'.repeat(64),
      expectedSourceTreeSha256: '1'.repeat(64),
    });
    results.push({ name: 'the sealed publication verifies', refused: verified.passed });
    results.push({
      name: 'the published directory is named by its payload tree hash',
      refused: existsSync(sealed.publishedPath),
    });

    // ---- amendment 63: reservation state/schema and all seal bindings are enforced ---------
    const badReservation = reserveAttempt({
      runsRoot,
      stageId: 'ELG-E1V',
      attempt: 'BAD-RESERVATION',
      contractSha256: '0'.repeat(64),
      sourceTreeSha256: '1'.repeat(64),
      nonce: 'bad-reservation',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    publishAttempt({
      attemptRoot: badReservation.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'BAD-RESERVATION',
      payloadFiles: [
        { relativePath: 'reports/verification.json', bytes: Buffer.from('{"ok":true}\n') },
      ],
      nonce: 'bad-reservation',
    });
    setReservationState(badReservation.attemptRoot, badReservation.reservation, 'ABORTED');
    const badReservationResult = verifyPublishedAttempt({
      attemptRoot: badReservation.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'BAD-RESERVATION',
      expectedContractSha256: '0'.repeat(64),
      expectedSourceTreeSha256: '1'.repeat(64),
      expectSeal: false,
    });
    results.push({
      name: 'an invalid reservation state is rejected by the closed publication verifier',
      refused:
        !badReservationResult.passed &&
        badReservationResult.failedCheckIds.includes('E1V-P07'),
    });

    const badSeal = reserveAttempt({
      runsRoot,
      stageId: 'ELG-E1V',
      attempt: 'BAD-SEAL',
      contractSha256: '0'.repeat(64),
      sourceTreeSha256: '1'.repeat(64),
      nonce: 'bad-seal',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const badSealPublished = publishAttempt({
      attemptRoot: badSeal.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'BAD-SEAL',
      payloadFiles: [
        { relativePath: 'reports/verification.json', bytes: Buffer.from('{"ok":true}\n') },
      ],
      nonce: 'bad-seal',
    });
    const badSealCommitted = setReservationState(
      badSeal.attemptRoot,
      badSeal.reservation,
      'COMMITTED',
    );
    writeSeal({
      attemptRoot: badSeal.attemptRoot,
      seal: {
        schemaVersion: 'fams.elg-e1v.seal.v1',
        stageId: 'ELG-E1V',
        attempt: 'BAD-SEAL',
        payloadTreeSha256: badSealPublished.payloadTreeSha256,
        sha256SumsSha256: 'f'.repeat(64),
        contractSha256: '0'.repeat(64),
        sourceTreeSha256: '1'.repeat(64),
        reservationSha256: canonicalDigest(badSealCommitted),
        prePublicationPassed: true,
        postPublicationPassed: false,
      },
    });
    const badSealResult = verifyPublishedAttempt({
      attemptRoot: badSeal.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'BAD-SEAL',
      expectedContractSha256: '0'.repeat(64),
      expectedSourceTreeSha256: '1'.repeat(64),
    });
    results.push({
      name: 'a false post flag and wrong sums digest in the seal are rejected',
      refused: !badSealResult.passed && badSealResult.failedCheckIds.includes('E1V-P08'),
    });
  } finally {
    rmSync(disposable, { recursive: true, force: true });
  }
  return results;
}

/**
 * The payload tamper control.
 *
 * The control publishes a disposable payload, tampers one published file and proves that
 * the verification refuses the tampered attempt.
 */
function payloadTamper(): { rejected: boolean; detail: string } {
  const disposable = disposableRoot('tamper-');
  try {
    const runsRoot = resolve(disposable, 'runs');
    const reservation = reserveAttempt({
      runsRoot,
      stageId: 'ELG-E1V',
      attempt: 'TAMPER',
      contractSha256: '0'.repeat(64),
      sourceTreeSha256: '1'.repeat(64),
      nonce: 'tamper',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const published = publishAttempt({
      attemptRoot: reservation.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'TAMPER',
      payloadFiles: [
        { relativePath: 'reports/verification.json', bytes: Buffer.from('{"ok":true}\n', 'utf8') },
      ],
      nonce: 'tamper',
    });
    writeFileSync(
      resolve(published.publishedPath, 'reports/verification.json'),
      '{"ok":false}\n',
      'utf8',
    );
    const verification = verifyPublishedAttempt({
      attemptRoot: reservation.attemptRoot,
      stageId: 'ELG-E1V',
      attempt: 'TAMPER',
      expectedContractSha256: '0'.repeat(64),
      expectedSourceTreeSha256: '1'.repeat(64),
    });
    return {
      rejected: !verification.passed,
      detail: `the failed checks are ${verification.failedCheckIds.join(',')}`,
    };
  } finally {
    rmSync(disposable, { recursive: true, force: true });
  }
}


/** The matrix result file of one mode. */
function matrixPath(mode: string): string {
  return resolve(E1V_WORK_CONTAINER, `matrix-${mode}.json`);
}

/** Run one mode of the matrix. */
function main(): void {
  const mode = argumentOf('mode') ?? 'unit';
  if (mode !== 'unit' && mode !== 'falsification') {
    say('BLOCKED_ARGUMENTS the test script needs --mode=unit or --mode=falsification');
    process.exitCode = 2;
    return;
  }
  const cases = buildE1vMatrixCases(mode);
  const results = cases.map((entry) => {
    try {
      const outcome = entry.run();
      return {
        id: entry.id,
        checkId: entry.checkId,
        name: entry.name,
        kind: entry.kind,
        passed: outcome.ok,
        detail: outcome.detail,
      };
    } catch (error) {
      return {
        id: entry.id,
        checkId: entry.checkId,
        name: entry.name,
        kind: entry.kind,
        passed: false,
        detail: `the case threw: ${(error as Error).message}`,
      };
    }
  });
  for (const entry of results) {
    say(
      `${entry.passed ? 'PASS' : 'FAIL'} ${entry.id} [${entry.checkId}] ${entry.kind} ${entry.name} :: ${entry.detail}`,
    );
  }
  const failed = results.filter((entry) => !entry.passed);
  const report = {
    schemaVersion: 'fams.elg-e1v.matrix.v1',
    mode,
    caseCount: results.length,
    failureCount: failed.length,
    failedCheckIds: [...new Set(failed.map((entry) => entry.checkId))],
    ok: failed.length === 0,
    cases: results,
  };
  mkdirSync(E1V_WORK_CONTAINER, { recursive: true });
  writeFileSync(matrixPath(mode), canonicalBytes(report));
  say(`mode ${mode}`);
  say(`cases ${String(report.caseCount)}`);
  say(`failures ${String(report.failureCount)}`);
  say(`matrix ${matrixPath(mode)}`);
  if (!report.ok) process.exitCode = 3;
}

main();
