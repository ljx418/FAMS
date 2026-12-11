/**
 * ELG-BTUX-E0 — the R1 acceptance tests.
 *
 * Every invariant of the campaign contract and every finding F1–F7 of the C0 Codex review
 * gets a POSITIVE case and a FALSIFYING case. The falsifying cases mutate a COPY of the
 * built package or a COPY of the accepted facts and assert that the verifier refuses it.
 * A falsifying case that still passes is a failed test, not a passed one.
 *
 * The tests are in-memory. They write nothing and they never touch an accepted input.
 */

import { resolve } from 'node:path';

import {
  ELG_E0_PERMISSION_KEYS,
  ElgE0BuiltPackage,
  ElgE0VerificationReport,
  buildElgE0Package,
  canonicalFileDigest,
  isExcludedSource,
  orderChainTransitionAllowed,
  validateOrderChain,
  validateAgainstSchema,
  validateResponseEnvelope,
  verifyElgE0Package,
} from '../../../src/research/equity-leader-grid-backtest/contract/index.js';
import {
  ELG_ATTEMPT,
  buildPackage,
  digestMap,
  readPackage,
  resolveRunId,
  say,
  scratchRoot,
} from './elg-e0-common.js';

/** A deeply mutable view of a value: the falsifying cases mutate a copy. */
type Mutable<T> = {
  -readonly [K in keyof T]: T[K] extends readonly (infer U)[]
    ? Mutable<U>[]
    : T[K] extends object
      ? Mutable<T[K]>
      : T[K];
};

/** One test case. */
interface ElgTestCase {
  readonly id: string;
  readonly name: string;
  readonly finding: string;
  readonly kind: 'positive' | 'falsifying';
  readonly run: () => { ok: boolean; detail: string };
}

/** The non-series dataset classes, each with its own identity check. */
const NON_SERIES_CLASSES = [
  'data/evidence-dataset/calendar.json',
  'data/evidence-dataset/group-membership.json',
  'data/evidence-dataset/company-actions.json',
  'data/evidence-dataset/fact-units.json',
  'data/evidence-dataset/fee-versions.json',
  'data/evidence-dataset/rule-versions.json',
  'data/evidence-dataset/benchmark.json',
  'data/evidence-dataset/series-index.json',
] as const;

/** A fixed foreign-byte fixture. Tests must not read another programme's source tree. */
const FOREIGN_BYTE_FIXTURE = Object.freeze({
  digest: '0b35d83f00000000000000000000000000000000000000000000000000000000',
  path: 'foreign-byte-fixture.bin',
});

/** Build the test list. */
function buildCases(input: {
  pkg: ReturnType<typeof readPackage>;
  built: ElgE0BuiltPackage;
  facts: ReturnType<typeof buildPackage>['facts'];
  digestsB: Record<string, string>;
}): ElgTestCase[] {
  const cases: ElgTestCase[] = [];
  const verify = (
    candidate: typeof input.pkg,
    datasetOverride?: typeof input.facts.dataset,
  ): ElgE0VerificationReport => {
    const dataset = datasetOverride ?? input.facts.dataset;
    const expected = buildElgE0Package({
      attempt: input.facts.attempt,
      dataset,
      arc1: input.facts.arc1,
      acceptedInputDigests: input.facts.acceptedInputDigests,
    });
    return verifyElgE0Package(candidate, {
      dataset,
      acceptedInputChecks: input.facts.acceptedInputChecks,
      expected,
      acceptedReplayIdentities: {
        sourceLockHash: input.facts.arc1.sourceLockHash,
        factUnitIdSetSha256: input.facts.arc1.factUnitIdSetSha256,
        evidenceDatasetHash: input.facts.arc1.evidenceDatasetHash,
        replayLockHash: input.facts.arc1.replayLockHash,
      },
      campaignId: expected.packageManifest.campaignId,
      secondRootDigests: input.digestsB,
    });
  };
  const check = (report: ElgE0VerificationReport, checkId: string): { ok: boolean; detail: string } => {
    const found = report.checks.find((entry) => entry.checkId === checkId);
    return { ok: found?.ok === true, detail: found?.detail ?? `the check ${checkId} is missing` };
  };
  const clone = <T>(value: T): Mutable<T> => JSON.parse(JSON.stringify(value)) as Mutable<T>;

  // ---- F1: the accepted dataset identity -------------------------------------------------------
  cases.push({
    id: 'R1-F1-01',
    name: 'the accepted dataset set is bound exactly and hashed from the observed bytes',
    finding: 'F1',
    kind: 'positive',
    run: () => {
      const report = verify(input.pkg);
      const result = check(report, 'E0-R1-02');
      return { ok: result.ok && result.detail.includes('208'), detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F1-02',
    name: 'a missing dataset member is detected',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const dataset = clone(input.facts.dataset);
      dataset.exactSet.missing = ['data/evidence-dataset/calendar.json'];
      dataset.exactSet.ok = false;
      const result = check(verify(input.pkg, dataset), 'E0-R1-03');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F1-03',
    name: 'an extra dataset member is detected',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const dataset = clone(input.facts.dataset);
      dataset.exactSet.extra = ['data/evidence-dataset/extra.json'];
      dataset.exactSet.ok = false;
      const result = check(verify(input.pkg, dataset), 'E0-R1-03');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F1-04',
    name: 'a duplicated dataset path is detected',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const dataset = clone(input.facts.dataset);
      dataset.exactSet.duplicates = ['data/evidence-dataset/calendar.json'];
      dataset.exactSet.ok = false;
      const result = check(verify(input.pkg, dataset), 'E0-R1-03');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F1-05',
    name: 'a non-regular dataset member is detected',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const dataset = clone(input.facts.dataset);
      dataset.exactSet.nonRegular = ['data/evidence-dataset/calendar.json'];
      dataset.exactSet.ok = false;
      const result = check(verify(input.pkg, dataset), 'E0-R1-03');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  for (const [index, classPath] of NON_SERIES_CLASSES.entries()) {
    cases.push({
      id: `R1-F1-1${index}`,
      name: `a drifted ${classPath.split('/').pop()} is detected`,
      finding: 'F1',
      kind: 'falsifying',
      run: () => {
        const dataset = clone(input.facts.dataset);
        const target = dataset.identityChecks.find((entry) => entry.path === classPath && entry.source === 'dataset_manifest');
        if (target === undefined) return { ok: false, detail: `the class ${classPath} has no identity check` };
        target.ok = false;
        target.observedSha256 = 'f'.repeat(64);
        const result = check(verify(input.pkg, dataset), 'E0-R1-02');
        return { ok: !result.ok, detail: result.detail };
      },
    });
  }
  cases.push({
    id: 'R1-F1-20',
    name: 'a recomputed aggregate that does not match the declared hash is detected',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const dataset = clone(input.facts.dataset);
      dataset.aggregate.recomputedEvidenceDatasetHash = '0'.repeat(64);
      dataset.aggregate.ok = false;
      const result = check(verify(input.pkg, dataset), 'E0-R1-04');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F1-21',
    name: 'a dataset manifest that is not bound to the accepted replay identities is detected',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const dataset = clone(input.facts.dataset);
      dataset.manifest.sourceLockHash = '1'.repeat(64);
      const result = check(verify(input.pkg, dataset), 'E0-R1-05');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F1-22',
    name: 'a drifted acquisition raw-response payload is detected',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const dataset = clone(input.facts.dataset);
      const target = dataset.identityChecks.find((entry) => entry.source === 'pinned_input');
      if (target === undefined) return { ok: false, detail: 'the acquisition payload has no identity check' };
      target.ok = false;
      dataset.acquisition.rawEvidenceMissing = [target.path];
      dataset.acquisition.ok = false;
      const result = check(verify(input.pkg, dataset), 'E0-R1-06');
      return { ok: !result.ok, detail: result.detail };
    },
  });

  // ---- F2: the rebuild and the package binding -----------------------------------------------------
  cases.push({
    id: 'R1-F2-01',
    name: 'every emitted manifest equals the canonical rebuild from the accepted bytes',
    finding: 'F2',
    kind: 'positive',
    run: () => {
      const result = check(verify(input.pkg), 'E0-R1-07');
      return { ok: result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F2-02',
    name: 'the same change in BOTH roots still fails the rebuild',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.execution.costs.brokerCommissionRate = 0.99;
      // the same change is written to BOTH roots: the roots agree, the rebuild does not
      const mutatedDigest = canonicalFileDigest(mutated.execution);
      mutated.fileDigests['execution-contract.json'] = mutatedDigest;
      const secondRoot = { ...input.digestsB, 'execution-contract.json': mutatedDigest };
      const dataset = input.facts.dataset;
      const expected = buildElgE0Package({
        attempt: input.facts.attempt,
        dataset,
        arc1: input.facts.arc1,
        acceptedInputDigests: input.facts.acceptedInputDigests,
      });
      const report = verifyElgE0Package(mutated, {
        dataset,
        acceptedInputChecks: input.facts.acceptedInputChecks,
        expected,
        acceptedReplayIdentities: {
          sourceLockHash: input.facts.arc1.sourceLockHash,
          factUnitIdSetSha256: input.facts.arc1.factUnitIdSetSha256,
          evidenceDatasetHash: input.facts.arc1.evidenceDatasetHash,
          replayLockHash: input.facts.arc1.replayLockHash,
        },
        campaignId: expected.packageManifest.campaignId,
        secondRootDigests: secondRoot,
      });
      const rebuild = check(report, 'E0-R1-07');
      const dual = check(report, 'E0-R1-34');
      return {
        ok: !rebuild.ok && dual.ok,
        detail: `rebuild=${rebuild.detail} dualRoot=${dual.detail}`,
      };
    },
  });
  cases.push({
    id: 'R1-F2-03',
    name: 'a mutated raw-series identity is detected',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.coverage.raw.series[0]!.sha256 = '2'.repeat(64);
      const result = check(verify(mutated), 'E0-R1-07');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F2-04',
    name: 'a mutated execution cost is detected',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.execution.costs.minimumCommissionCny = 999;
      const result = check(verify(mutated), 'E0-R1-07');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F2-05',
    name: 'a mutated schema semantics is detected',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      const cohort = mutated.schemas.find((schema) => schema.schemaName === 'cohort');
      const properties = (cohort?.schema as { properties?: Record<string, { type?: unknown }> }).properties ?? {};
      properties['horizonSessions'] = { type: 'string' };
      const result = check(verify(mutated), 'E0-R1-07');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F2-06',
    name: 'a mutated package manifest is detected',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.packageManifest.packageDigest = '3'.repeat(64);
      const result = check(verify(mutated), 'E0-R1-09');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F2-07',
    name: 'an omitted package file is detected',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      delete mutated.fileDigests['provenance.json'];
      const result = check(verify(mutated), 'E0-R1-08');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F2-08',
    name: 'an undeclared extra package file is detected',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.fileDigests['undeclared-extra.json'] = '9'.repeat(64);
      const result = check(verify(mutated), 'E0-R1-08');
      return { ok: !result.ok, detail: result.detail };
    },
  });

  // ---- F3: the closed sets and the provenance ---------------------------------------------------------
  cases.push({
    id: 'R1-F3-01',
    name: 'the exact sorted session set is emitted',
    finding: 'F3',
    kind: 'positive',
    run: () => {
      const result = check(verify(input.pkg), 'E0-R1-12');
      return { ok: result.ok && input.pkg.denominators.calendar.dates.length > 0, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-02',
    name: 'one omitted session is detected',
    finding: 'F3',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.denominators.calendar.dates = mutated.denominators.calendar.dates.slice(0, -1);
      const result = check(verify(mutated), 'E0-R1-12');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-03',
    name: 'the fact-unit set is referenced immutably',
    finding: 'F3',
    kind: 'positive',
    run: () => {
      const result = check(verify(input.pkg), 'E0-R1-14');
      return { ok: result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-04',
    name: 'a mutated fact-unit reference is detected',
    finding: 'F3',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.denominators.factUnits.factUnitSet.sha256 = '4'.repeat(64);
      const result = check(verify(mutated), 'E0-R1-14');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-05',
    name: 'every monthly decision date carries its PIT membership status',
    finding: 'F3',
    kind: 'positive',
    run: () => {
      const result = check(verify(input.pkg), 'E0-R1-16');
      return { ok: result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-06',
    name: 'an omitted monthly decision date is detected',
    finding: 'F3',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.denominators.decisionDateDenominator.monthlyDecisionDates =
        mutated.denominators.decisionDateDenominator.monthlyDecisionDates.slice(0, -1);
      const result = check(verify(mutated), 'E0-R1-16');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-07',
    name: 'a claimed PIT membership status is detected',
    finding: 'F3',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.denominators.decisionDateDenominator.monthlyDecisionDates[0]!.pitMembershipStatus = 'RESOLVED' as never;
      const result = check(verify(mutated), 'E0-R1-16');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-08',
    name: 'every provenance dimension is resolved or explicitly blocked',
    finding: 'F3',
    kind: 'positive',
    run: () => {
      const result = check(verify(input.pkg), 'E0-R1-31');
      return { ok: result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-09',
    name: 'an invented provenance value is detected',
    finding: 'F3',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      const row = mutated.provenance.rows.find((entry) => entry.status === 'BLOCKED_EXTERNAL');
      if (row === undefined) return { ok: false, detail: 'the provenance manifest has no blocked row' };
      row.value = '2026-10-17T00:00:00.000Z';
      const result = check(verify(mutated), 'E0-R1-31');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F3-10',
    name: 'an undefined-like resolved provenance value is detected',
    finding: 'F3',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      const row = mutated.provenance.rows.find((entry) => entry.status === 'RESOLVED');
      if (row === undefined) return { ok: false, detail: 'the provenance manifest has no resolved row' };
      row.value = 'undefined 000300.SH';
      const result = check(verify(mutated), 'E0-R1-31');
      return { ok: !result.ok, detail: result.detail };
    },
  });

  // ---- F4: the order-chain graph ---------------------------------------------------------------------------
  cases.push({
    id: 'R1-F4-01',
    name: 'the order-chain schema carries the parent/child/rebuy graph',
    finding: 'F4',
    kind: 'positive',
    run: () => {
      const result = check(verify(input.pkg), 'E0-R1-22');
      return { ok: result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F4-02',
    name: 'a schema without the graph fields is detected',
    finding: 'F4',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      const schema = mutated.schemas.find((entry) => entry.schemaName === 'order-chain');
      const required = (schema?.schema as { required?: string[] }).required ?? [];
      const index = required.indexOf('parentChainId');
      if (index >= 0) required.splice(index, 1);
      const result = check(verify(mutated), 'E0-R1-22');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F4-03',
    name: 'a grid level outside 0..2 is detected in the schema',
    finding: 'F4',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      const schema = mutated.schemas.find((entry) => entry.schemaName === 'order-chain');
      const properties = (schema?.schema as { properties?: Record<string, { enum?: unknown[] }> }).properties ?? {};
      properties['gridLevel'] = { enum: [0, 1, 2, 3] };
      const result = check(verify(mutated), 'E0-R1-22');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F4-04',
    name: 'a valid parent-buy chain is accepted',
    finding: 'F4',
    kind: 'positive',
    run: () => {
      const validation = validateOrderChain({
        chainId: 'chain-parent-1',
        armId: 'ELG-C4-D3-ATR15',
        symbol: '000002',
        sleeve: 'tactical',
        kind: 'parent_buy',
        gridLevel: 0,
        state: 'submitted',
        parentChainId: null,
        parentOrderId: null,
        childOrderId: 'order-1',
        orders: [
          {
            orderId: 'order-1',
            chainId: 'chain-parent-1',
            side: 'buy',
            requestedQuantity: 100,
            gridLevel: 0,
            sessionDate: '2026-01-05',
            state: 'submitted',
            parentOrderId: null,
          },
        ],
        attempts: [
          {
            attemptId: 'attempt-1',
            sessionDate: '2026-01-05',
            side: 'buy',
            requestedQuantity: 100,
            referencePriceRaw: 12.5,
            effectivePriceRaw: 12.5,
            state: 'submitted',
            reason: null,
          },
        ],
        reservation: {
          reservationId: 'reservation-1',
          reservedAmountCny: 1250,
          createdAtSessionDate: '2026-01-05',
          releasedAtSessionDate: null,
          releaseReason: null,
        },
        fills: [],
        blockers: [],
      });
      return { ok: validation.ok, detail: validation.failures.join('; ') };
    },
  });
  cases.push({
    id: 'R1-F4-05',
    name: 'a child sell without a parent chain is refused',
    finding: 'F4',
    kind: 'falsifying',
    run: () => {
      const validation = validateOrderChain({
        chainId: 'chain-child-1',
        armId: 'ELG-C4-D3-ATR15',
        symbol: '000002',
        sleeve: 'tactical',
        kind: 'child_sell',
        gridLevel: 1,
        state: 'intent',
        parentChainId: null,
        parentOrderId: null,
        childOrderId: null,
        orders: [],
        attempts: [],
        reservation: null,
        fills: [],
        blockers: [],
      });
      return { ok: !validation.ok, detail: validation.failures.join('; ') };
    },
  });
  cases.push({
    id: 'R1-F4-05A',
    name: 'a valid child sell may reference an order in its parent chain',
    finding: 'F4',
    kind: 'positive',
    run: () => {
      const validation = validateOrderChain({
        chainId: 'chain-child-valid',
        armId: 'ELG-C4-D3-ATR15',
        symbol: '000002',
        sleeve: 'tactical',
        kind: 'child_sell',
        gridLevel: 1,
        state: 'submitted',
        parentChainId: 'chain-parent-valid',
        parentOrderId: 'order-parent-valid',
        childOrderId: 'order-child-valid',
        orders: [{
          orderId: 'order-child-valid',
          chainId: 'chain-child-valid',
          side: 'sell',
          requestedQuantity: 100,
          gridLevel: 1,
          sessionDate: '2026-01-06',
          state: 'submitted',
          parentOrderId: 'order-parent-valid',
        }],
        attempts: [],
        reservation: null,
        fills: [],
        blockers: [],
      });
      return { ok: validation.ok, detail: validation.failures.join('; ') };
    },
  });
  cases.push({
    id: 'R1-F4-05B',
    name: 'a child order with a mismatched parent order is refused',
    finding: 'F4',
    kind: 'falsifying',
    run: () => {
      const validation = validateOrderChain({
        chainId: 'chain-child-mismatch',
        armId: 'ELG-C4-D3-ATR15',
        symbol: '000002',
        sleeve: 'tactical',
        kind: 'child_sell',
        gridLevel: 1,
        state: 'submitted',
        parentChainId: 'chain-parent-valid',
        parentOrderId: 'order-parent-valid',
        childOrderId: 'order-child-mismatch',
        orders: [{
          orderId: 'order-child-mismatch',
          chainId: 'chain-child-mismatch',
          side: 'sell',
          requestedQuantity: 100,
          gridLevel: 1,
          sessionDate: '2026-01-06',
          state: 'submitted',
          parentOrderId: 'different-parent-order',
        }],
        attempts: [],
        reservation: null,
        fills: [],
        blockers: [],
      });
      return { ok: !validation.ok, detail: validation.failures.join('; ') };
    },
  });
  cases.push({
    id: 'R1-F4-06',
    name: 'a grid level of 3 is refused by the runtime validation',
    finding: 'F4',
    kind: 'falsifying',
    run: () => {
      const validation = validateOrderChain({
        chainId: 'chain-level-3',
        armId: 'ELG-C4-D3-ATR15',
        symbol: '000002',
        sleeve: 'tactical',
        kind: 'parent_buy',
        gridLevel: 3,
        state: 'intent',
        parentChainId: null,
        parentOrderId: null,
        childOrderId: null,
        orders: [],
        attempts: [],
        reservation: null,
        fills: [],
        blockers: [],
      });
      return { ok: !validation.ok, detail: validation.failures.join('; ') };
    },
  });
  cases.push({
    id: 'R1-F4-07',
    name: 'a valid order-chain response validates against the frozen schema',
    finding: 'F4',
    kind: 'positive',
    run: () => {
      const schema = input.pkg.schemas.find((entry) => entry.schemaName === 'order-chain');
      const instance = buildOrderChainInstance();
      const result = validateAgainstSchema(schema?.schema, instance);
      return { ok: result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });
  cases.push({
    id: 'R1-F4-08',
    name: 'an order-chain response with a grid level of 3 is refused by the frozen schema',
    finding: 'F4',
    kind: 'falsifying',
    run: () => {
      const schema = input.pkg.schemas.find((entry) => entry.schemaName === 'order-chain');
      const instance = buildOrderChainInstance();
      (instance as { gridLevel: number }).gridLevel = 3;
      const result = validateAgainstSchema(schema?.schema, instance);
      return { ok: !result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });

  // ---- F5: the strict envelope ------------------------------------------------------------------------------
  const compliant = {
    schemaVersion: 'fams.elg-btux.e0.v1',
    strategyId: 'equity_leader_grid_backtest_v1',
    artifactSha256: 'a'.repeat(64),
    sourceIdentity: {
      datasetHash: 'b'.repeat(64),
      replayLockHash: 'c'.repeat(64),
      executionPolicyHash: 'd'.repeat(64),
      sourceLockHash: 'e'.repeat(64),
      universeVersion: 'universe-version',
    },
    generatedAt: '2026-11-01T00:00:00.000Z',
    limitations: ['the accepted target facts'],
    permissions: Object.fromEntries(ELG_E0_PERMISSION_KEYS.map((key) => [key, false])),
  };
  cases.push({
    id: 'R1-F5-01',
    name: 'a compliant envelope is accepted',
    finding: 'F5',
    kind: 'positive',
    run: () => {
      const result = validateResponseEnvelope(compliant);
      return { ok: result.ok, detail: result.failures.join('; ') };
    },
  });
  const envelopeNegatives: { id: string; name: string; instance: unknown }[] = [
    { id: 'R1-F5-02', name: 'a wrong schema version', instance: { ...compliant, schemaVersion: 'fams.elg-btux.e0.v0' } },
    { id: 'R1-F5-03', name: 'a wrong strategy id', instance: { ...compliant, strategyId: 'dividend_low_vol_v3' } },
    { id: 'R1-F5-04', name: 'an empty source identity', instance: { ...compliant, sourceIdentity: {} } },
    {
      id: 'R1-F5-05',
      name: 'an incomplete source identity',
      instance: { ...compliant, sourceIdentity: { datasetHash: 'b'.repeat(64) } },
    },
    { id: 'R1-F5-06', name: 'an invalid generated at', instance: { ...compliant, generatedAt: 'not-a-date' } },
    { id: 'R1-F5-06A', name: 'an impossible calendar date', instance: { ...compliant, generatedAt: '2026-02-30T00:00:00Z' } },
    { id: 'R1-F5-07', name: 'a numeric limitation', instance: { ...compliant, limitations: [42] } },
    { id: 'R1-F5-08', name: 'an empty limitation list', instance: { ...compliant, limitations: [] } },
    { id: 'R1-F5-09', name: 'an invalid artifact digest', instance: { ...compliant, artifactSha256: 'zz' } },
    {
      id: 'R1-F5-10',
      name: 'a live permission',
      instance: { ...compliant, permissions: { ...compliant.permissions, canCreateOrder: true } },
    },
    {
      id: 'R1-F5-11',
      name: 'an unknown permission',
      instance: { ...compliant, permissions: { ...compliant.permissions, extraPermission: false } },
    },
  ];
  for (const negative of envelopeNegatives) {
    cases.push({
      id: negative.id,
      name: `${negative.name} is refused`,
      finding: 'F5',
      kind: 'falsifying',
      run: () => {
        const result = validateResponseEnvelope(negative.instance);
        return { ok: !result.ok, detail: result.failures.join('; ') };
      },
    });
  }
  cases.push({
    id: 'R1-F5-06B',
    name: 'the JSON Schema evaluator refuses an impossible calendar date',
    finding: 'F5',
    kind: 'falsifying',
    run: () => {
      const result = validateAgainstSchema({ type: 'string', format: 'date-time' }, '2026-02-30T00:00:00Z');
      return { ok: !result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });

  // ---- F6: the four-arm closure ------------------------------------------------------------------------------
  const dashboardSchema = input.pkg.schemas.find((entry) => entry.schemaName === 'dashboard');
  const armInstances = buildArmInstances(input.pkg);
  cases.push({
    id: 'R1-F6-01',
    name: 'the dashboard carries the four frozen arms exactly once',
    finding: 'F6',
    kind: 'positive',
    run: () => {
      const result = validateAgainstSchema(dashboardSchema?.schema, armInstances.compliant);
      return { ok: result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });
  cases.push({
    id: 'R1-F6-02',
    name: 'a duplicated arm is refused',
    finding: 'F6',
    kind: 'falsifying',
    run: () => {
      const result = validateAgainstSchema(dashboardSchema?.schema, armInstances.duplicate);
      return { ok: !result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });
  cases.push({
    id: 'R1-F6-03',
    name: 'a missing arm is refused',
    finding: 'F6',
    kind: 'falsifying',
    run: () => {
      const result = validateAgainstSchema(dashboardSchema?.schema, armInstances.missing);
      return { ok: !result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });
  cases.push({
    id: 'R1-F6-04',
    name: 'a fifth arm is refused',
    finding: 'F6',
    kind: 'falsifying',
    run: () => {
      const result = validateAgainstSchema(dashboardSchema?.schema, armInstances.fifth);
      return { ok: !result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });
  cases.push({
    id: 'R1-F6-05',
    name: 'an invalid inherited-candidate combination is refused',
    finding: 'F6',
    kind: 'falsifying',
    run: () => {
      const result = validateAgainstSchema(dashboardSchema?.schema, armInstances.invalidCombination);
      return { ok: !result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });
  cases.push({
    id: 'R1-F6-06',
    name: 'a cohort response with a fifth arm id is refused',
    finding: 'F6',
    kind: 'falsifying',
    run: () => {
      const schema = input.pkg.schemas.find((entry) => entry.schemaName === 'cohort');
      const instance = buildCohortInstance();
      (instance as { armId: string }).armId = 'ELG-C4-D5-ATR30';
      const result = validateAgainstSchema(schema?.schema, instance);
      return { ok: !result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });
  cases.push({
    id: 'R1-F6-07',
    name: 'a cohort response with a frozen arm id is accepted',
    finding: 'F6',
    kind: 'positive',
    run: () => {
      const schema = input.pkg.schemas.find((entry) => entry.schemaName === 'cohort');
      const result = validateAgainstSchema(schema?.schema, buildCohortInstance());
      return { ok: result.valid, detail: result.errors.map((error) => `${error.path}:${error.keyword}`).join(',') };
    },
  });

  // ---- F7: the excluded-program boundary -----------------------------------------------------------------------
  cases.push({
    id: 'R1-F7-01',
    name: 'no byte outside the accepted allowlist enters a manifest',
    finding: 'F7',
    kind: 'positive',
    run: () => {
      const result = check(verify(input.pkg), 'E0-R1-18');
      return { ok: result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-F7-02',
    name: 'a RENAMED excluded-program byte is refused',
    finding: 'F7',
    kind: 'falsifying',
    run: () => {
      const excluded = FOREIGN_BYTE_FIXTURE;
      const mutated = clone(input.pkg);
      (mutated.coverage as unknown as Record<string, unknown>)['injectedRenamedByte'] = {
        path: 'data/evidence-dataset/renamed-series.json',
        sha256: excluded.digest,
      };
      const result = check(verify(mutated), 'E0-R1-18');
      return { ok: !result.ok, detail: `${result.detail} (the injected digest is ${excluded.digest.slice(0, 16)} of ${excluded.path})` };
    },
  });
  cases.push({
    id: 'R1-F7-03',
    name: 'an excluded program path is refused',
    finding: 'F7',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      (mutated.coverage as unknown as Record<string, unknown>)['injectedPath'] =
        'backend/data/research/dividend-low-vol-stock-v3/replay.json';
      const direct = isExcludedSource('backend/data/research/dividend-low-vol-stock-v3/replay.json');
      const result = check(verify(mutated), 'E0-R1-18');
      return { ok: direct.excluded && !result.ok, detail: `${direct.reason ?? ''} ${result.detail}` };
    },
  });

  // ---- the retained invariants -------------------------------------------------------------------------------
  cases.push({
    id: 'R1-RET-01',
    name: 'the current-list universe is never projected backwards',
    finding: 'retained',
    kind: 'positive',
    run: () => {
      const result = check(verify(input.pkg), 'E0-R1-17');
      return { ok: result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-RET-02',
    name: 'a projected membership is refused',
    finding: 'retained',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.denominators.symbols.membershipBasis = {
        ...mutated.denominators.symbols.membershipBasis,
        pitCoveredDecisionDates: 726,
        historicalProjectionAllowed: true,
      };
      const result = check(verify(mutated), 'E0-R1-17');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-RET-03',
    name: 'a promoted diagnostic benchmark is refused',
    finding: 'retained',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      mutated.coverage.benchmark.b0.identity = { symbol: '000300.SH' } as never;
      mutated.coverage.benchmark.b0.status = 'RESOLVED' as never;
      const result = check(verify(mutated), 'E0-R1-19');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-RET-04',
    name: 'an injected economic metric is refused',
    finding: 'retained',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      (mutated.coverage as unknown as Record<string, unknown>)['totalReturn'] = 12.5;
      const result = check(verify(mutated), 'E0-R1-20');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-RET-05',
    name: 'a live permission is refused',
    finding: 'retained',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(input.pkg);
      const permissions = mutated.coverage.permissions as unknown as Record<string, boolean>;
      permissions['canCreateOrder'] = true;
      const result = check(verify(mutated), 'E0-R1-20');
      return { ok: !result.ok, detail: result.detail };
    },
  });
  cases.push({
    id: 'R1-RET-06',
    name: 'an illegal order-chain transition is refused',
    finding: 'retained',
    kind: 'falsifying',
    run: () => {
      const legal = orderChainTransitionAllowed('submitted', 'filled');
      const illegal = orderChainTransitionAllowed('filled', 'submitted');
      return { ok: legal.accepted && !illegal.accepted, detail: `submitted->filled=${legal.accepted} filled->submitted=${illegal.accepted}` };
    },
  });

  return cases;
}

/** The dashboard instances that the arm-closure tests use. */
function buildArmInstances(pkg: ReturnType<typeof readPackage>): {
  compliant: unknown;
  duplicate: unknown;
  missing: unknown;
  fifth: unknown;
  invalidCombination: unknown;
} {
  const permissions = Object.fromEntries(ELG_E0_PERMISSION_KEYS.map((key) => [key, false]));
  const base = {
    schemaVersion: 'fams.elg-btux.e0.v1',
    strategyId: 'equity_leader_grid_backtest_v1',
    artifactSha256: 'a'.repeat(64),
    sourceIdentity: {
      datasetHash: 'b'.repeat(64),
      replayLockHash: 'c'.repeat(64),
      executionPolicyHash: 'd'.repeat(64),
      sourceLockHash: 'e'.repeat(64),
      universeVersion: 'universe-version',
    },
    generatedAt: '2026-11-01T00:00:00.000Z',
    limitations: ['the accepted target facts'],
    permissions,
    coverage: {
      calendarSessionCount: 1261,
      symbolCount: 100,
      factUnitCount: 378806,
      unknownFactUnitCount: 378708,
      benchmarkStatus: 'BLOCKED_EXTERNAL',
    },
    aggregateMetrics: {},
    cohortMatrices: [],
    artifactRefs: [],
  };
  const arms = pkg.arms.arms.map((arm) => ({
    armId: arm.armId,
    inheritedCandidateId: arm.inheritedCandidateId,
    gridOverlayId: arm.gridOverlay === null ? null : arm.gridOverlay.overlayId,
    initialCapitalCny: arm.initialCapitalCny,
  }));
  return {
    compliant: { ...base, arms },
    duplicate: { ...base, arms: [arms[0], arms[0], arms[2], arms[3]] },
    missing: { ...base, arms: arms.slice(0, 3) },
    fifth: {
      ...base,
      arms: [
        ...arms.slice(0, 3),
        { armId: 'ELG-C4-D5-ATR30', inheritedCandidateId: arms[2]!.inheritedCandidateId, gridOverlayId: 'D5', initialCapitalCny: 100000 },
      ],
    },
    invalidCombination: {
      ...base,
      arms: [{ ...arms[0]!, inheritedCandidateId: arms[1]!.inheritedCandidateId }, arms[1], arms[2], arms[3]],
    },
  };
}

/** A valid cohort response instance. */
function buildCohortInstance(): Record<string, unknown> {
  const permissions = Object.fromEntries(ELG_E0_PERMISSION_KEYS.map((key) => [key, false]));
  return {
    schemaVersion: 'fams.elg-btux.e0.v1',
    strategyId: 'equity_leader_grid_backtest_v1',
    artifactSha256: 'a'.repeat(64),
    sourceIdentity: {
      datasetHash: 'b'.repeat(64),
      replayLockHash: 'c'.repeat(64),
      executionPolicyHash: 'd'.repeat(64),
      sourceLockHash: 'e'.repeat(64),
      universeVersion: 'universe-version',
    },
    generatedAt: '2026-11-01T00:00:00.000Z',
    limitations: ['the accepted target facts'],
    permissions,
    cohortId: 'cohort-1',
    armId: 'ELG-C4-D3-ATR15',
    entryDate: '2024-01-02',
    horizonSessions: 126,
    navCashExposure: { netValueCny: 100000, cashCny: 50000, exposureRatio: 0.5 },
    holdings: [],
    gridLevels: [],
    attribution: {
      realizedGridPnlCny: 0,
      unrealizedInventoryPnlCny: 0,
      costsCny: 0,
      dividendsCny: 0,
      cashDragCny: 0,
    },
    blockers: [],
  };
}

/** A valid order-chain response instance. */
function buildOrderChainInstance(): Record<string, unknown> {
  const permissions = Object.fromEntries(ELG_E0_PERMISSION_KEYS.map((key) => [key, false]));
  return {
    schemaVersion: 'fams.elg-btux.e0.v1',
    strategyId: 'equity_leader_grid_backtest_v1',
    artifactSha256: 'a'.repeat(64),
    sourceIdentity: {
      datasetHash: 'b'.repeat(64),
      replayLockHash: 'c'.repeat(64),
      executionPolicyHash: 'd'.repeat(64),
      sourceLockHash: 'e'.repeat(64),
      universeVersion: 'universe-version',
    },
    generatedAt: '2026-11-01T00:00:00.000Z',
    limitations: ['the accepted target facts'],
    permissions,
    chainId: 'chain-1',
    armId: 'ELG-C4-D3-ATR15',
    symbol: '000002',
    sleeve: 'tactical',
    kind: 'parent_buy',
    gridLevel: 0,
    state: 'intent',
    parentChainId: null,
    parentOrderId: null,
    childOrderId: null,
    orders: [],
    attempts: [],
    reservations: [],
    fills: [],
    cancels: [],
    expiries: [],
    blockers: [],
  };
}

/** Run the acceptance tests. */
function main(): void {
  const runId = resolveRunId(process.argv[2]);
  if (runId === null) {
    say('usage: elg-e0-tests <runId>');
    process.exitCode = 64;
    return;
  }
  const runRoot = scratchRoot(runId);
  const rootA = resolve(runRoot, 'root-a');
  const rootB = resolve(runRoot, 'root-b');
  const pkg = readPackage(rootA);
  const { built, facts } = buildPackage();
  const digestsB = digestMap(rootB, ['verification.json']);

  const cases = buildCases({ pkg, built, facts, digestsB });
  let failures = 0;
  for (const testCase of cases) {
    const result = testCase.run();
    if (!result.ok) failures += 1;
    say(`${result.ok ? 'PASS' : 'FAIL'} ${testCase.id} [${testCase.kind}] (${testCase.finding}) ${testCase.name} :: ${result.detail}`);
  }
  say(`attempt ${ELG_ATTEMPT}`);
  say(`cases ${cases.length}`);
  say(`failures ${failures}`);
  if (failures > 0) process.exitCode = 3;
}

main();
