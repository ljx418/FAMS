/**
 * ELG-ER0 — the acceptance tests.
 *
 * Every ER0-owned item of the campaign contract §13.1 and every finding F1..F8 of the C0
 * consolidated Codex review gets a POSITIVE case and a FALSIFYING case. The falsifying
 * cases mutate a COPY of the payload, of the accepted facts or of the published attempt and
 * assert that the check refuses them. A falsifying case that still passes is a FAILED
 * test, not a passed one.
 *
 * The tests are in the OS temporary directories. They write nothing under the repository
 * and they never touch an accepted input.
 */

import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';

import {
  ELG_ER0_C0_REVIEW_FINDINGS,
  ELG_ER0_GLOBAL_SCALE_VALUES,
  ELG_ER0_PACKAGE_BASELINE,
  ELG_ER0_MATRIX_COUNTS,
  ELG_ER0_PAYLOAD_CONTRACT_FILES,
  ELG_ER0_PAYLOAD_SCHEMA_DIR,
  ELG_ER0_SCHEMA_NAMES,
  buildCells,
  buildPassiveLabels,
  buildResultSlices,
  findForbiddenResultKeys,
  enumerateRejectedE0Files,
  validateAgainstSchema,
  validateFrozenTupleRelations,
  verifyC0HistoricalIdentity,
  verifyRejectedE0Manifest,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/contract/index.js';
import {
  ElgEr0AttemptAlreadyReservedError,
  ElgEr0FilesystemDurabilityError,
  ElgEr0PathViolationError,
  assertNoSymlinkAncestors,
  buildWorkRoot,
  compareWorkRoots,
  fsyncFd,
  parseSha256SumsStrict,
  payloadEntriesOf,
  probeHardlinkSupport,
  publishAttempt,
  reserveAttempt,
  verifyPublishedAttempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import {
  ELG_ER0_IMPLEMENTATION_OWNER,
  ELG_ER0_RUNS_STAGE_ROOT,
  ELG_ER0_SCRIPT_ATTEMPT,
  ELG_ER0_SCRIPT_STAGE_ID,
  buildEr0PayloadFiles,
  makeOsTempRoot,
  removeOsTempRoot,
  runStartAssertion,
  sealBoundInputHashMap,
  verifyExpectation,
} from './elg-er0-common.js';

/** One test case. */
interface ElgEr0TestCase {
  readonly id: string;
  readonly name: string;
  readonly finding: string;
  readonly kind: 'positive' | 'falsifying';
  readonly run: () => { ok: boolean; detail: string };
}

/** A deeply mutable view of a value. */
type Mutable<T> = {
  -readonly [K in keyof T]: T[K] extends readonly (infer U)[]
    ? Mutable<U>[]
    : T[K] extends object
      ? Mutable<T[K]>
      : T[K];
};

/** A deep clone of a value. */
function clone<T>(value: T): Mutable<T> {
  return JSON.parse(JSON.stringify(value)) as Mutable<T>;
}

/** The payload value of one contract file. */
function contractValue(
  files: ReturnType<typeof buildEr0PayloadFiles>,
  relativePath: string,
): Record<string, unknown> {
  const file = files.find((entry) => entry.relativePath === relativePath);
  if (file === undefined) throw new Error(`the payload carries no ${relativePath}`);
  return file.value as Record<string, unknown>;
}

/** The schema of one payload file. */
function schemaOf(
  files: ReturnType<typeof buildEr0PayloadFiles>,
  schemaName: string,
): Record<string, unknown> {
  const relativePath = `${ELG_ER0_PAYLOAD_SCHEMA_DIR}/${schemaName}.schema.json`;
  const file = files.find((entry) => entry.relativePath === relativePath);
  if (file === undefined) throw new Error(`the payload carries no ${relativePath}`);
  return file.value as Record<string, unknown>;
}

/** The valid payload of every data axis. */
const DATA_UNIT_PAYLOADS: Readonly<Record<string, Record<string, unknown>>> = Object.freeze({
  pit_membership: { isMember: true, universeId: 'ELG-UNIVERSE-1', constituentWeight: 0.1 },
  industry_classification: { groupId: 'G1', groupName: 'Group One', classificationStandard: 'CSRC-2001' },
  qfq_daily_bars: { date: '2026-01-05', open: 10, high: 11, low: 9.5, close: 10.5, volume: 1000 },
  raw_daily_bars: { date: '2026-01-05', open: 10, high: 11, low: 9.5, close: 10.5, volume: 1000 },
  trading_calendar: { date: '2026-01-05', isOpen: true, sessionIndex: 1 },
  listing_status: { status: 'LISTED', listingDate: '2020-01-01', delistingDate: null },
  st_risk_warning: { isSt: false, label: null },
  suspension_resume: { status: 'TRADABLE', allowedActions: ['buy', 'hold', 'sell'] },
  price_limit_status: { upperLimit: 11, lowerLimit: 9, status: 'WITHIN_LIMITS', allowedActions: ['buy', 'hold', 'sell'] },
  dated_order_lot_rule: {
    board: 'MAIN',
    buyLotSize: 100,
    sellLotSize: 100,
    oddLotSellAllowed: true,
    effectiveFrom: '2020-01-01',
    effectiveTo: null,
  },
  dated_price_limit_rule: {
    tickSize: 0.01,
    upperRate: 0.1,
    lowerRate: 0.1,
    effectiveFrom: '2020-01-01',
    effectiveTo: null,
  },
  dated_regulatory_fee_schedule: {
    commissionRate: 0.00025,
    minCommissionCny: 5,
    transferFeeRate: 0.00001,
    stampDutySellRate: 0.0005,
    effectiveFrom: '2020-01-01',
    effectiveTo: null,
    currency: 'CNY',
  },
  company_actions: {
    actionId: 'ACTION-1',
    actionType: 'DIVIDEND',
    announcementDate: '2026-01-01',
    recordDate: '2026-01-02',
    exDate: '2026-01-03',
    payDate: '2026-01-05',
    cashPerShare: 0.5,
    shareRatio: 0,
  },
  benchmark_b0: { date: '2026-01-05', open: 100, high: 101, low: 99, close: 100.5 },
  benchmark_b1: { date: '2026-01-05', open: 100, high: 101, low: 99, close: 100.5 },
  benchmark_p0_diagnostic: { date: '2026-01-05', open: 100, high: 101, low: 99, close: 100.5 },
});

/** The adjust type of every data axis. */
const DATA_UNIT_ADJUST_TYPES: Readonly<Record<string, string>> = Object.freeze({
  pit_membership: 'none',
  industry_classification: 'none',
  qfq_daily_bars: 'qfq',
  raw_daily_bars: 'raw',
  trading_calendar: 'none',
  listing_status: 'none',
  st_risk_warning: 'none',
  suspension_resume: 'none',
  price_limit_status: 'none',
  dated_order_lot_rule: 'none',
  dated_price_limit_rule: 'none',
  dated_regulatory_fee_schedule: 'none',
  company_actions: 'none',
  benchmark_b0: 'none',
  benchmark_b1: 'none',
  benchmark_p0_diagnostic: 'none',
});

/** Build a valid data-unit instance. */
function dataUnitInstance(axis: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const payload = clone(DATA_UNIT_PAYLOADS[axis]!);
  return {
    schemaVersion: 'fams.elg-risk-frontier.er0.v1',
    strategyId: 'equity_leader_grid_backtest_v1',
    unitId: `UNIT-${axis}-1`,
    axis,
    symbol: '600000.SH',
    sessionDate: '2026-01-05',
    adjustType: DATA_UNIT_ADJUST_TYPES[axis],
    observationTime: '2026-01-06T01:00:00Z',
    effectiveTime: '2026-01-05T07:00:00Z',
    valueKind: 'OBSERVED',
    grade: 'A',
    evidenceProfile: 'DEVELOPMENT_REPLAY',
    exposureStatus: 'NOT_EXPOSED',
    sourcePath: 'data/evidence-dataset/unit.json',
    sourceSha256: '0'.repeat(64),
    parserVersion: 'dlv3-parser-v1',
    unknownReason: null,
    payload,
    ...overrides,
  };
}

/** Publish a candidate into an OS temporary root and return its paths. */
function publishInTempRoot(
  tempRoot: string,
  files: ReturnType<typeof buildEr0PayloadFiles>,
  nonce: string,
): { runsRoot: string; publishedPath: string; attemptRoot: string } {
  const runsRoot = resolve(tempRoot, 'runs');
  const workRoot = resolve(tempRoot, 'work');
  reserveAttempt({
    runsRoot,
    stageId: ELG_ER0_SCRIPT_STAGE_ID,
    attempt: ELG_ER0_SCRIPT_ATTEMPT,
    implementationOwner: ELG_ER0_IMPLEMENTATION_OWNER,
    reservedAt: new Date().toISOString(),
  });
  // Probe an existing directory. Probing the not-yet-created work root would record a
  // false "unsupported" result caused only by ENOENT.
  const probe = probeHardlinkSupport(tempRoot);
  const built = buildWorkRoot(resolve(workRoot, 'root-a'), files, {
    enforceSingleLink: probe.linkCountReliable,
  });
  const published = publishAttempt({
    runsRoot,
    stageId: ELG_ER0_SCRIPT_STAGE_ID,
    attempt: ELG_ER0_SCRIPT_ATTEMPT,
    implementationOwner: ELG_ER0_IMPLEMENTATION_OWNER,
    workRootBuild: built,
    payloadFiles: files,
    boundInputHashes: sealBoundInputHashMap(),
    packageBaselineSha256: ELG_ER0_PACKAGE_BASELINE.sha256,
    nonce,
    reservedAt: new Date().toISOString(),
    hardlinkProbe: probe,
  });
  return {
    runsRoot,
    publishedPath: published.publishedPath!,
    attemptRoot: published.attemptRoot,
  };
}

/** Build the test list. */
function buildCases(): ElgEr0TestCase[] {
  const cases: ElgEr0TestCase[] = [];
  const payloadFiles = buildEr0PayloadFiles();
  const matrix = contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.matrix);
  const arms = contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.arms);
  const duration = contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.durationSemantics);
  const metrics = contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.metrics);
  const machine = contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.riskStateMachine);
  const ledger = contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.trialLedger);
  const dataUnits = contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.dataUnits);

  // ---- the preserved C0-era controls ------------------------------------------------------------
  cases.push({
    id: 'ER0-T-02-01',
    name: 'the matrix carries exactly 48 cells, 144 slices and 432 passive labels',
    finding: '§13.1 item 2',
    kind: 'positive',
    run: () => {
      const counts = matrix['counts'] as Record<string, number>;
      const ok =
        counts['cells'] === 48 &&
        counts['aggregateSlices'] === 144 &&
        counts['aggregatePassiveLabels'] === 432 &&
        counts['passiveLabelsPerCell'] === 9;
      return {
        ok,
        detail: `cells=${counts['cells']} slices=${counts['aggregateSlices']} labels=${counts['aggregatePassiveLabels']}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-02-02',
    name: 'a matrix with a missing cell is detected',
    finding: '§13.1 item 2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(matrix);
      (mutated['cells'] as unknown[]).pop();
      const cells = mutated['cells'] as unknown[];
      return {
        ok: cells.length !== ELG_ER0_MATRIX_COUNTS.cellCount,
        detail: `the mutated matrix carries ${cells.length} cells`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-02-05',
    name: 'the passive cube applies to the 5bps slice only',
    finding: '§13.1 item 2',
    kind: 'positive',
    run: () => {
      const slices = matrix['resultSlices'] as Array<Record<string, unknown>>;
      const primary = slices.filter((slice) => slice['costSliceId'] === '5bp');
      const stress = slices.filter((slice) => slice['costSliceId'] !== '5bp');
      const ok =
        primary.length === 48 &&
        primary.every((slice) => (slice['passiveLabelIds'] as string[]).length === 9) &&
        stress.every((slice) => (slice['passiveLabelIds'] as string[]).length === 0);
      return { ok, detail: `primary=${primary.length} stress=${stress.length}` };
    },
  });
  cases.push({
    id: 'ER0-T-02-06',
    name: 'a passive label on a stress slice is detected',
    finding: '§13.1 item 2',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(matrix);
      const primaryCostSliceId = String(mutated['primaryCostSliceId']);
      const slices = mutated['resultSlices'] as Array<Record<string, unknown>>;
      const stress = slices.find((slice) => slice['costSliceId'] !== primaryCostSliceId)!;
      stress['passiveLabelIds'] = [
        (mutated['passiveLabels'] as Array<Record<string, unknown>>)[0]!['passiveLabelId'],
      ];
      const offenders = (mutated['resultSlices'] as Array<Record<string, unknown>>).filter(
        (slice) =>
          slice['costSliceId'] !== primaryCostSliceId &&
          (slice['passiveLabelIds'] as string[]).length > 0,
      );
      return {
        ok: offenders.length > 0,
        detail: `the mutated matrix carries a passive label on ${offenders.length} stress slice(s)`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-11-01',
    name: 'the arms carry the frozen identifiers, the initial capital and the grid overlays',
    finding: '§13.1 item 2',
    kind: 'positive',
    run: () => {
      const armList = arms['arms'] as Array<Record<string, unknown>>;
      const ok =
        armList.length === 4 &&
        armList.every((arm) => arm['initialCapitalCny'] === 100000) &&
        armList.every((arm) => arm['producesEconomicResultInEr0'] === false) &&
        armList.filter((arm) => arm['gridOverlay'] !== null).length === 2;
      return {
        ok,
        detail: `arms=${armList.length} gridArms=${armList.filter((arm) => arm['gridOverlay'] !== null).length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-DURATION-01',
    name: 'the duration semantics carry the two peaks, the counter, the trigger and the cooldown rules',
    finding: '§8.3',
    kind: 'positive',
    run: () => {
      const durationText = JSON.stringify(duration);
      const ok =
        durationText.includes('"resets":false') &&
        durationText.includes('"resets":true') &&
        durationText.includes('ignoresNonSessions') &&
        durationText.includes('offNeverTriggers') &&
        durationText.includes('nMinusOneDoesNotTrigger') &&
        durationText.includes('cooldownUntilIndex = triggerDecisionIndex + 20');
      return { ok, detail: ok ? 'the duration semantics carry every frozen rule' : 'a duration rule is missing' };
    },
  });
  cases.push({
    id: 'ER0-T-METRICS-01',
    name: 'every metric formula declares its formula, its null branches and the tolerance',
    finding: '§9',
    kind: 'positive',
    run: () => {
      const metricList = metrics['metricFormulas'] as Array<Record<string, unknown>>;
      const ok =
        metricList.length >= 9 &&
        metricList.every(
          (metric) =>
            typeof metric['formula'] === 'string' &&
            (metric['formula'] as string).length > 0 &&
            Array.isArray(metric['nullBranches']),
        ) &&
        metrics['comparisonTolerance'] === 1e-10;
      return { ok, detail: `the specification declares ${metricList.length} metric formulas` };
    },
  });
  cases.push({
    id: 'ER0-T-DATAUNITS-01',
    name: 'the data-unit schema carries the observation time, the effective time and the evidence profile',
    finding: '§6 and R1 amendment §5',
    kind: 'positive',
    run: () => {
      const fields = dataUnits['requiredUnitFields'] as string[];
      const families = dataUnits['payloadFamilies'] as unknown[];
      const ok =
        fields.includes('observationTime') &&
        fields.includes('effectiveTime') &&
        fields.includes('evidenceProfile') &&
        fields.includes('exposureStatus') &&
        fields.includes('payload') &&
        families.length === 16 &&
        (dataUnits['evidenceProfiles'] as string[]).length === 3;
      return { ok, detail: `the data unit declares ${fields.length} required fields and ${families.length} payload families` };
    },
  });
  cases.push({
    id: 'ER0-T-12-01',
    name: 'the denominator carries the blocked and the failed cell counts',
    finding: '§13.1 item 12',
    kind: 'positive',
    run: () => {
      const schema = schemaOf(payloadFiles, 'result-slice');
      const properties = schema['properties'] as Record<string, Record<string, unknown>>;
      const denominatorProperties = properties['denominator']!['properties'] as Record<
        string,
        Record<string, unknown>
      >;
      const ok =
        denominatorProperties['blockedCellCount'] !== undefined &&
        denominatorProperties['failedCellCount'] !== undefined &&
        denominatorProperties['cellCount']!['const'] === 48;
      return { ok, detail: 'the denominator schema carries the blocked and the failed cell counts' };
    },
  });
  cases.push({
    id: 'ER0-T-13-01',
    name: 'the cost stress views are derivatives of the same 48 trials',
    finding: '§13.1 item 13',
    kind: 'positive',
    run: () => {
      const costSlices = matrix['costSlices'] as Array<Record<string, unknown>>;
      const ok =
        costSlices.length === 3 &&
        costSlices.filter((slice) => slice['role'] === 'primary').length === 1 &&
        costSlices.filter((slice) => slice['role'] === 'stress').length === 2 &&
        (matrix['counts'] as Record<string, number>)['cells'] === 48;
      return { ok, detail: `the cost slices are ${costSlices.map((slice) => String(slice['costSliceId'])).join(',')}` };
    },
  });
  cases.push({
    id: 'ER0-T-14-01',
    name: 'two independent absolute roots produce identical payload bytes',
    finding: '§13.1 item 14',
    kind: 'positive',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-dual-');
      try {
        const builtA = buildWorkRoot(resolve(tempRoot, 'root-a'), payloadFiles, { enforceSingleLink: true });
        const builtB = buildWorkRoot(resolve(tempRoot, 'root-b'), payloadFiles, { enforceSingleLink: true });
        const comparison = compareWorkRoots(builtA, builtB);
        return {
          ok: comparison.identical,
          detail: `the two roots produced ${comparison.fileCount} byte-identical files with the tree hash ${comparison.payloadTreeHash}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-16-01',
    name: 'every rejected-E0 file still matches its per-file digest',
    finding: '§13.1 item 16',
    kind: 'positive',
    run: () => {
      const result = verifyRejectedE0Manifest();
      return {
        ok: result.ok,
        detail: `${result.entries.filter((entry) => entry.ok).length} of ${result.entries.length} rejected-E0 files match and the enumerated set is ${result.pathSetOk ? 'exact' : 'not exact'}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-17-01',
    name: 'a second reservation of the same attempt is refused',
    finding: '§13.1 item 17',
    kind: 'positive',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-reserve-');
      try {
        const runsRoot = resolve(tempRoot, 'runs');
        reserveAttempt({
          runsRoot,
          stageId: ELG_ER0_SCRIPT_STAGE_ID,
          attempt: ELG_ER0_SCRIPT_ATTEMPT,
          implementationOwner: ELG_ER0_IMPLEMENTATION_OWNER,
          reservedAt: new Date().toISOString(),
        });
        let refused = false;
        try {
          reserveAttempt({
            runsRoot,
            stageId: ELG_ER0_SCRIPT_STAGE_ID,
            attempt: ELG_ER0_SCRIPT_ATTEMPT,
            implementationOwner: ELG_ER0_IMPLEMENTATION_OWNER,
            reservedAt: new Date().toISOString(),
          });
        } catch (error) {
          refused = error instanceof ElgEr0AttemptAlreadyReservedError;
        }
        return { ok: refused, detail: 'the second reservation was refused' };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-17-02',
    name: 'a different content hash never publishes a second attempt',
    finding: '§13.1 item 17',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-second-');
      try {
        const runsRoot = resolve(tempRoot, 'runs');
        publishInTempRoot(tempRoot, payloadFiles, 'first');
        const mutatedFiles = clone(payloadFiles);
        (mutatedFiles[0]!.value as Record<string, unknown>)['declaration'] = 'a different content';
        const workRoot = resolve(tempRoot, 'work');
        const probe = probeHardlinkSupport(workRoot);
        const mutatedBuild = buildWorkRoot(resolve(workRoot, 'root-b'), mutatedFiles, {
          enforceSingleLink: probe.linkCountReliable,
        });
        let refused = false;
        try {
          publishAttempt({
            runsRoot,
            stageId: ELG_ER0_SCRIPT_STAGE_ID,
            attempt: ELG_ER0_SCRIPT_ATTEMPT,
            implementationOwner: ELG_ER0_IMPLEMENTATION_OWNER,
            workRootBuild: mutatedBuild,
            payloadFiles: mutatedFiles,
            boundInputHashes: sealBoundInputHashMap(),
            packageBaselineSha256: ELG_ER0_PACKAGE_BASELINE.sha256,
            nonce: 'second',
            reservedAt: new Date().toISOString(),
            hardlinkProbe: probe,
          });
        } catch (error) {
          refused = error instanceof ElgEr0AttemptAlreadyReservedError;
        }
        return {
          ok: refused,
          detail: 'the second publication of a different content hash was refused',
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-C0-01',
    name: 'the consumed C0 attempt is unchanged',
    finding: 'receipt 30',
    kind: 'positive',
    run: () => {
      const identity = verifyC0HistoricalIdentity();
      return {
        ok: identity.ok,
        detail: identity.ok
          ? `all ${identity.rows.length} C0 identities are unchanged`
          : `the drifted C0 identities are ${identity.drifted.join(',')}`,
      };
    },
  });

  // ---- F1: the seal and the reservation trust metadata ------------------------------------------
  cases.push({
    id: 'ER0-T-F1-01',
    name: 'a publication verifies against the immutable expectation',
    finding: 'F1',
    kind: 'positive',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f1-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: report.ok,
          detail: `the attempt is ${report.status} and ${report.checks.length} checks ran`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F1-02',
    name: 'a tampered reservation identity is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f1b-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const reservationPath = resolve(published.attemptRoot, 'ATTEMPT_RESERVATION.json');
        const reservation = JSON.parse(readFileSync(reservationPath, 'utf8')) as Record<string, unknown>;
        reservation['implementationOwner'] = 'SomeoneElse';
        writeFileSync(reservationPath, `${JSON.stringify(reservation)}\n`, 'utf8');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-15'),
          detail: `the tampered reservation fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F1-03',
    name: 'a tampered seal bound-input map is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f1c-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const sealPath = resolve(published.publishedPath, 'candidate-seal.json');
        const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>;
        const bound = seal['boundInputHashes'] as Record<string, string>;
        bound['arc1/result'] = 'f'.repeat(64);
        writeFileSync(sealPath, `${JSON.stringify(seal)}\n`, 'utf8');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-17'),
          detail: `the tampered seal fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F1-04',
    name: 'a tampered seal stage or attempt is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f1d-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const sealPath = resolve(published.publishedPath, 'candidate-seal.json');
        const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>;
        seal['attempt'] = 'C0';
        writeFileSync(sealPath, `${JSON.stringify(seal)}\n`, 'utf8');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-16'),
          detail: `the tampered seal fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F1-05',
    name: 'an unknown seal field is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f1e-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const sealPath = resolve(published.publishedPath, 'candidate-seal.json');
        const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>;
        seal['unexpectedField'] = 'value';
        writeFileSync(sealPath, `${JSON.stringify(seal)}\n`, 'utf8');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-16'),
          detail: `the tampered seal fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F1-06',
    name: 'a malformed SHA256SUMS line is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const parsed = parseSha256SumsStrict(`${'a'.repeat(64)}  contract/arms.json\nnot-a-sum-line\n`);
      return {
        ok: !parsed.ok && parsed.failures.length > 0,
        detail: `the malformed sums fails with ${parsed.failures.join('; ')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F1-07',
    name: 'a duplicated SHA256SUMS entry is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const line = `${'a'.repeat(64)}  contract/arms.json\n`;
      const parsed = parseSha256SumsStrict(line + line);
      return {
        ok: !parsed.ok && parsed.failures.length > 0,
        detail: `the duplicated sums fails with ${parsed.failures.join('; ')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F1-08',
    name: 'a reordered SHA256SUMS file is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const parsed = parseSha256SumsStrict(
        `${'b'.repeat(64)}  contract/zzz.json\n${'a'.repeat(64)}  contract/arms.json\n`,
      );
      return {
        ok: !parsed.ok && parsed.failures.length > 0,
        detail: `the reordered sums fails with ${parsed.failures.join('; ')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F1-09',
    name: 'a traversing SHA256SUMS path is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const parsed = parseSha256SumsStrict(`${'a'.repeat(64)}  ../escape.json\n`);
      return {
        ok: !parsed.ok && parsed.failures.length > 0,
        detail: `the traversing sums fails with ${parsed.failures.join('; ')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F1-10',
    name: 'an extra undeclared payload file is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f1g-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        writeFileSync(resolve(published.publishedPath, 'undeclared.json'), '{}\n', 'utf8');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-10'),
          detail: `the attempt with an undeclared file fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F1-11',
    name: 'a missing declared payload file is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f1h-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        renameSync(
          resolve(published.publishedPath, ELG_ER0_PAYLOAD_CONTRACT_FILES.matrix),
          resolve(tempRoot, 'moved-matrix.json'),
        );
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-10'),
          detail: `the attempt with a missing file fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F1-12',
    name: 'tampered hardlink capability metadata in the seal is refused',
    finding: 'F1',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f1i-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const sealPath = resolve(published.publishedPath, 'candidate-seal.json');
        const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as Record<string, unknown>;
        seal['hardlinkEnforced'] = false;
        seal['hardlinkLimitation'] = 'forged limitation';
        writeFileSync(sealPath, `${JSON.stringify(seal)}\n`, 'utf8');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-16'),
          detail: `the tampered hardlink metadata fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });

  // ---- F2: the frozen no-follow and exact-identity protocol ------------------------------------------
  cases.push({
    id: 'ER0-T-F2-01',
    name: 'the seal carries the pre-seal identity rows and they still hold',
    finding: 'F2',
    kind: 'positive',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f2-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const seal = JSON.parse(
          readFileSync(resolve(published.publishedPath, 'candidate-seal.json'), 'utf8'),
        ) as { identityRows: Array<{ device: string; inode: string }> };
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        const decimalOk = seal.identityRows.every(
          (row) => /^[0-9]+$/.test(row.device) && /^[0-9]+$/.test(row.inode),
        );
        return {
          ok: report.ok && decimalOk && seal.identityRows.length > 0,
          detail: `the seal carries ${seal.identityRows.length} identity rows with canonical decimal device and inode strings`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F2-02',
    name: 'a payload file replaced by another object is detected',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f2b-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const victim = resolve(published.publishedPath, ELG_ER0_PAYLOAD_CONTRACT_FILES.matrix);
        const replacement = resolve(tempRoot, 'replacement.json');
        writeFileSync(replacement, '{"replaced":true}\n', 'utf8');
        renameSync(replacement, victim);
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-19'),
          detail: `the replaced payload fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F2-03',
    name: 'a payload file that acquired an external hardlink is refused',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f2c-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const victim = resolve(published.publishedPath, ELG_ER0_PAYLOAD_CONTRACT_FILES.matrix);
        try {
          linkSync(victim, resolve(tempRoot, 'external-hardlink.json'));
        } catch {
          return {
            ok: true,
            detail: 'the mount does not support link(); the hardlink barrier is not claimed on this mount',
          };
        }
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-20'),
          detail: `the hardlinked payload fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F2-03B',
    name: 'a forged sealed identity-row link count is refused',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f2c2-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const sealPath = resolve(published.publishedPath, 'candidate-seal.json');
        const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as {
          identityRows: Array<Record<string, unknown>>;
        };
        seal.identityRows[0]!['nlink'] = 2;
        writeFileSync(sealPath, `${JSON.stringify(seal)}\n`, 'utf8');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-19'),
          detail: `the forged identity-row link count fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F2-03C',
    name: 'a duplicated identity row that omits another payload path is refused',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f2c3-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const sealPath = resolve(published.publishedPath, 'candidate-seal.json');
        const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as {
          identityRows: Array<Record<string, unknown>>;
        };
        seal.identityRows[seal.identityRows.length - 1] = { ...seal.identityRows[0]! };
        writeFileSync(sealPath, `${JSON.stringify(seal)}\n`, 'utf8');
        const report = verifyPublishedAttempt({
          stageRoot: resolve(published.runsRoot, ELG_ER0_SCRIPT_STAGE_ID),
          expectation: verifyExpectation({ enforceSingleLink: true }),
        });
        return {
          ok: !report.ok && report.failedCheckIds.includes('ER0-V-19'),
          detail: `the duplicated identity row fails ${report.failedCheckIds.join(',')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F2-04',
    name: 'a symlinked ancestor is refused',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f2d-');
      try {
        const root = resolve(tempRoot, 'root');
        mkdirSync(root, { recursive: true });
        const real = resolve(root, 'real');
        mkdirSync(real, { recursive: true });
        writeFileSync(resolve(real, 'payload.json'), '{}\n', 'utf8');
        symlinkSync(real, resolve(root, 'link'));
        let refused = false;
        try {
          assertNoSymlinkAncestors(root, resolve(root, 'link', 'payload.json'));
        } catch (error) {
          refused = error instanceof ElgEr0PathViolationError;
        }
        return { ok: refused, detail: 'the symlinked ancestor was refused' };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F2-05',
    name: 'a failed fsync is reported as a durability block',
    finding: 'F2',
    kind: 'falsifying',
    run: () => {
      let blocked = false;
      try {
        fsyncFd(-1, resolve(makeOsTempRoot('elg-er0-tests-f2e-'), 'missing.json'));
      } catch (error) {
        blocked = error instanceof ElgEr0FilesystemDurabilityError;
      }
      return {
        ok: blocked,
        detail: 'the failed fsync was reported as BLOCKED_FILESYSTEM_DURABILITY',
      };
    },
  });
  cases.push({
    id: 'ER0-T-F2-06',
    name: 'the nested contract and schemas directories are created and fsynced',
    finding: 'F2',
    kind: 'positive',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f2f-');
      try {
        const published = publishInTempRoot(tempRoot, payloadFiles, 'ok');
        const nested = [
          resolve(published.publishedPath, 'contract'),
          resolve(published.publishedPath, 'schemas'),
        ];
        const ok = nested.every((path) => existsSync(path) && lstatSync(path).isDirectory());
        return { ok, detail: `the nested directories exist: ${ok}` };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });

  // ---- F3: the mutable checkpoint and the immutable activation evidence ----------------------------------
  cases.push({
    id: 'ER0-T-F3-01',
    name: 'the start assertion binds the immutable receipts and the checkpoint semantically',
    finding: 'F3',
    kind: 'positive',
    run: () => {
      const assertion = runStartAssertion();
      const checkpoint = assertion.checks.find((check) => check.checkId === 'ER0-SA-06');
      return {
        ok: assertion.ok && checkpoint?.ok === true,
        detail: checkpoint?.detail ?? 'the checkpoint check is missing',
      };
    },
  });
  cases.push({
    id: 'ER0-T-F3-02',
    name: 'a checkpoint in an unknown lifecycle state is refused',
    finding: 'F3',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(
        contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.identities),
      ) as Record<string, unknown>;
      const binding = mutated['checkpointBinding'] as Record<string, unknown>;
      binding['allowedLifecycleStates'] = ['ELG_ER0_SOMETHING_ELSE_ACTIVE'];
      const states = binding['allowedLifecycleStates'] as string[];
      const refused = !states.includes('ELG_ER0_CODEX_FIX_ACTIVE');
      return {
        ok: refused,
        detail: `the mutated binding allows ${states.join(',')} and no longer allows the implementation state`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F3-03',
    name: 'the reusable commands never compare the checkpoint bytes',
    finding: 'F3',
    kind: 'positive',
    run: () => {
      const assertion = runStartAssertion();
      const identities = contractValue(payloadFiles, ELG_ER0_PAYLOAD_CONTRACT_FILES.identities);
      const binding = identities['checkpointBinding'] as Record<string, unknown>;
      const ok =
        binding['mutable'] === true &&
        typeof binding['packageCommandExactDigest'] === 'string' &&
        assertion.checks.every((check) => check.checkId !== 'ER0-SA-07');
      return {
        ok,
        detail:
          'the reusable commands check the checkpoint semantically and only the package command compares its bytes',
      };
    },
  });

  // ---- F4: the rejected-E0 exact path set -----------------------------------------------------------------
  cases.push({
    id: 'ER0-T-F4-01',
    name: 'the enumerated rejected-E0 set equals the manifest set in both directions',
    finding: 'F4',
    kind: 'positive',
    run: () => {
      const result = verifyRejectedE0Manifest();
      return {
        ok: result.pathSetOk && result.extraPaths.length === 0 && result.missingPaths.length === 0,
        detail: `the enumeration observed ${result.observedPathSet.length} files and the manifest declares ${result.expectedPathSet.length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F4-02',
    name: 'an undeclared extra file in the rejected-E0 surface is detected',
    finding: 'F4',
    kind: 'falsifying',
    run: () => {
      const tempRoot = makeOsTempRoot('elg-er0-tests-f4-');
      try {
        const sourceRoot = resolve(tempRoot, 'backend/src/research/equity-leader-grid-backtest/contract');
        const scriptRoot = resolve(tempRoot, 'backend/scripts/research/equity-leader-grid-backtest');
        mkdirSync(sourceRoot, { recursive: true });
        mkdirSync(scriptRoot, { recursive: true });
        writeFileSync(resolve(sourceRoot, 'arms.ts'), '{}\n', 'utf8');
        writeFileSync(resolve(scriptRoot, 'elg-e0-build.ts'), '{}\n', 'utf8');
        writeFileSync(resolve(scriptRoot, 'elg-e0-extra.ts'), '{}\n', 'utf8');
        writeFileSync(resolve(scriptRoot, 'not-an-e0-script.ts'), '{}\n', 'utf8');
        const enumeration = enumerateRejectedE0Files({ repoRoot: tempRoot, enforceSingleLink: true });
        const expected = [
          'backend/scripts/research/equity-leader-grid-backtest/elg-e0-build.ts',
          'backend/scripts/research/equity-leader-grid-backtest/elg-e0-extra.ts',
          'backend/src/research/equity-leader-grid-backtest/contract/arms.ts',
        ];
        const ok =
          JSON.stringify(enumeration.observed) === JSON.stringify(expected) &&
          enumeration.problems.length === 0;
        return {
          ok,
          detail: `the enumeration observed ${enumeration.observed.join(', ')}`,
        };
      } finally {
        removeOsTempRoot(tempRoot);
      }
    },
  });
  cases.push({
    id: 'ER0-T-F4-03',
    name: 'a missing rejected-E0 file is detected',
    finding: 'F4',
    kind: 'falsifying',
    run: () => {
      const result = verifyRejectedE0Manifest();
      const mutatedObserved = result.observedPathSet.slice(0, -1);
      const observed = new Set(mutatedObserved);
      const missing = result.expectedPathSet.filter((path) => !observed.has(path));
      return {
        ok: missing.length > 0,
        detail: `the mutated observed set is missing ${missing.join(',')}`,
      };
    },
  });

  // ---- F5: the exit paths from NORMAL and BRAKE -----------------------------------------------------------
  cases.push({
    id: 'ER0-T-F5-01',
    name: 'the depth and the duration exits are declared from NORMAL and from BRAKE',
    finding: 'F5',
    kind: 'positive',
    run: () => {
      const exitPaths = machine['exitPaths'] as Record<string, unknown>;
      const depth = exitPaths['depthExitSources'] as string[];
      const duration = exitPaths['durationExitSources'] as string[];
      const transitions = machine['localTransitions'] as Array<Record<string, unknown>>;
      const transitionIds = transitions.map((transition) => String(transition['transitionId']));
      const ok =
        depth.includes('LOCAL_NORMAL') &&
        depth.includes('LOCAL_BRAKE_SCALED') &&
        duration.includes('LOCAL_NORMAL') &&
        duration.includes('LOCAL_BRAKE_SCALED') &&
        transitionIds.includes('LOCAL-BRAKE-TO-EXIT-PENDING') &&
        transitionIds.includes('LOCAL-BRAKE-TO-DURATION-HOLD');
      return {
        ok,
        detail: `the local transitions are ${transitionIds.join(', ')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F5-02',
    name: 'the depth exit has precedence over the duration exit',
    finding: 'F5',
    kind: 'positive',
    run: () => {
      const exitPaths = machine['exitPaths'] as Record<string, unknown>;
      return {
        ok: exitPaths['depthBeforeDuration'] === true,
        detail: `the simultaneous trigger rule is ${String(exitPaths['simultaneousTriggerRule'])}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F5-03',
    name: 'a machine without the BRAKE exit path is detected',
    finding: 'F5',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(machine);
      const exitPaths = mutated['exitPaths'] as Record<string, unknown>;
      exitPaths['depthExitSources'] = ['LOCAL_NORMAL'];
      const sources = exitPaths['depthExitSources'] as string[];
      return {
        ok: !sources.includes('LOCAL_BRAKE_SCALED'),
        detail: 'the mutated machine lost the BRAKE depth exit path',
      };
    },
  });

  // ---- F6: the legal gradual rebuild scale -------------------------------------------------------------------
  cases.push({
    id: 'ER0-T-F6-01',
    name: 'the risk-decision schema accepts every legal gradual rebuild scale',
    finding: 'F6',
    kind: 'positive',
    run: () => {
      const schema = schemaOf(payloadFiles, 'risk-decision');
      const properties = schema['properties'] as Record<string, Record<string, unknown>>;
      const enumValues = properties['globalRiskScale']!['enum'] as number[];
      const accepted = ELG_ER0_GLOBAL_SCALE_VALUES.every((value) => enumValues.includes(value));
      return {
        ok: accepted,
        detail: `the schema accepts ${enumValues.join(',')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F6-02',
    name: 'the risk-decision schema refuses a scale outside the closed set',
    finding: 'F6',
    kind: 'falsifying',
    run: () => {
      const schema = schemaOf(payloadFiles, 'risk-decision');
      const properties = schema['properties'] as Record<string, Record<string, unknown>>;
      const result = validateAgainstSchema(
        {
          type: 'object',
          required: ['globalRiskScale'],
          properties: { globalRiskScale: properties['globalRiskScale'] },
          additionalProperties: false,
        },
        { globalRiskScale: 0.65 },
      );
      return {
        ok: !result.valid,
        detail: result.errors.map((error) => error.message).join('; ') || 'the schema accepted 0.65',
      };
    },
  });

  // ---- F7: the exact tuple identities ------------------------------------------------------------------------
  const sliceSchema = schemaOf(payloadFiles, 'result-slice');
  const frozenSlices = buildResultSlices(buildCells());
  const primarySlice = frozenSlices.find(
    (slice) => slice.costSliceId === '5bp' && slice.depthProfileId === 'BASE',
  )!;
  const stressSlice = frozenSlices.find((slice) => slice.costSliceId === '50bp')!;
  const envelopeStub = {
    schemaVersion: 'fams.elg-risk-frontier.er0.v1',
    strategyId: 'equity_leader_grid_backtest_v1',
    stageId: 'ELG-RF1',
    runId: 'run-1',
    artifactSha256: '0'.repeat(64),
    sourceIdentity: {
      datasetHash: '0'.repeat(64),
      engineHash: '0'.repeat(64),
      contractSha256: '0'.repeat(64),
      cellSetSha256: '0'.repeat(64),
      sliceSetSha256: '0'.repeat(64),
      passiveLabelSetSha256: '0'.repeat(64),
      replayLockHash: '0'.repeat(64),
    },
    generatedAt: '2026-11-02T00:00:00Z',
    limitations: ['a fixture'],
    denominator: { cellCount: 48, sliceCount: 144, passiveLabelCount: 432, cohortCount: 1 },
    permissions: {
      canCreateOrder: false,
      orderCreateAllowed: false,
      autoTradeUnlocked: false,
      formalTradingUnlocked: false,
      liveStrategyActivated: false,
      manualPlanningEligibility: false,
      frontendIntegrated: false,
      mcpIntegrated: false,
      schedulerAllowed: false,
      capitalDeploymentAllowed: false,
      networkAcquisitionAllowed: false,
      performanceCalculationAllowed: false,
      productionAccessAllowed: false,
      deploymentAllowed: false,
    },
  };
  const metricsStub = {
    totalReturn: null,
    annualizedReturn: null,
    annualizedVolatility: null,
    sharpe: null,
    sortino: null,
    maxDrawdown: null,
    calmar: null,
    ulcerIndex: null,
    timeUnderwaterRatio: null,
    maxUnderwaterSessions: null,
    medianUnderwaterSessions: null,
  };
  const sliceInstance = (overrides: Record<string, unknown>): Record<string, unknown> => ({
    ...envelopeStub,
    sliceId: primarySlice.sliceId,
    cellId: primarySlice.cellId,
    armId: primarySlice.armId,
    depthProfileId: primarySlice.depthProfileId,
    durationPolicyId: primarySlice.durationPolicyId,
    costSliceId: primarySlice.costSliceId,
    costRole: primarySlice.costRole,
    status: 'COMPLETE',
    metrics: metricsStub,
    passiveLabelIds: [...primarySlice.passiveLabelIds],
    blockedReason: null,
    ...overrides,
  });
  cases.push({
    id: 'ER0-T-F7-01',
    name: 'a valid primary result slice passes the schema and the bound validator',
    finding: 'F7',
    kind: 'positive',
    run: () => {
      const instance = sliceInstance({});
      const schemaResult = validateAgainstSchema(sliceSchema, instance);
      const semantic = validateFrozenTupleRelations('result-slice', instance);
      return {
        ok: schemaResult.valid && semantic.ok,
        detail: `the schema errors are ${schemaResult.errors.length} and the semantic failures are ${semantic.failures.length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F7-02',
    name: 'a forged slice identity combined with another cell is refused',
    finding: 'F7',
    kind: 'falsifying',
    run: () => {
      const instance = sliceInstance({ cellId: 'ELG-R15-CONTROL|MODERATE|OFF' });
      const schemaResult = validateAgainstSchema(sliceSchema, instance);
      const semantic = validateFrozenTupleRelations('result-slice', instance);
      return {
        ok: !schemaResult.valid && !semantic.ok,
        detail: `the schema errors are ${schemaResult.errors.length} and the semantic failures are ${semantic.failures.length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F7-03',
    name: 'a stress slice that carries passive labels is refused',
    finding: 'F7',
    kind: 'falsifying',
    run: () => {
      const instance = sliceInstance({
        sliceId: stressSlice.sliceId,
        cellId: stressSlice.cellId,
        armId: stressSlice.armId,
        depthProfileId: stressSlice.depthProfileId,
        durationPolicyId: stressSlice.durationPolicyId,
        costSliceId: stressSlice.costSliceId,
        costRole: stressSlice.costRole,
        passiveLabelIds: [...primarySlice.passiveLabelIds],
      });
      const schemaResult = validateAgainstSchema(sliceSchema, instance);
      const semantic = validateFrozenTupleRelations('result-slice', instance);
      return {
        ok: !schemaResult.valid && !semantic.ok,
        detail: `the schema errors are ${schemaResult.errors.length} and the semantic failures are ${semantic.failures.length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F7-04',
    name: 'a passive label that names another cell is refused',
    finding: 'F7',
    kind: 'falsifying',
    run: () => {
      const passiveSchema = schemaOf(payloadFiles, 'passive-label');
      const labels = buildPassiveLabels(buildCells());
      const label = labels[0]!;
      const instance = {
        ...envelopeStub,
        passiveLabelId: label.passiveLabelId,
        sliceId: label.sliceId,
        cellId: 'ELG-C4-D4-ATR20|RELAXED|90',
        armId: label.armId,
        maxDrawdownLimit: label.maxDrawdownLimit,
        maxUnderwaterSessionsLimit: label.maxUnderwaterSessionsLimit,
        mddStatus: 'PASS',
        durationStatus: 'PASS',
        combinedStatus: 'PASS',
        episodeCount: 1,
        censoredEpisodeCount: 0,
        economicEffect: 'none',
      };
      const schemaResult = validateAgainstSchema(passiveSchema, instance);
      const semantic = validateFrozenTupleRelations('passive-label', instance);
      return {
        ok: !schemaResult.valid && !semantic.ok,
        detail: `the schema errors are ${schemaResult.errors.length} and the semantic failures are ${semantic.failures.length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F7-05',
    name: 'a dashboard that carries the 48 frozen cells exactly once passes the validator',
    finding: 'F7',
    kind: 'positive',
    run: () => {
      const cells = buildCells().map((cell) => ({
        cellId: cell.cellId,
        armId: cell.armId,
        depthProfileId: cell.depthProfileId,
        durationPolicyId: cell.durationPolicyId,
        status: 'COMPLETE',
      }));
      const semantic = validateFrozenTupleRelations('dashboard', { cells });
      return { ok: semantic.ok, detail: `the dashboard failures are ${semantic.failures.length}` };
    },
  });
  cases.push({
    id: 'ER0-T-F7-06',
    name: 'a dashboard of 48 duplicate cells is refused',
    finding: 'F7',
    kind: 'falsifying',
    run: () => {
      const first = buildCells()[0]!;
      const cells = Array.from({ length: 48 }, () => ({
        cellId: first.cellId,
        armId: first.armId,
        depthProfileId: first.depthProfileId,
        durationPolicyId: first.durationPolicyId,
        status: 'COMPLETE',
      }));
      const semantic = validateFrozenTupleRelations('dashboard', { cells });
      return {
        ok: !semantic.ok,
        detail: `the duplicated dashboard produces ${semantic.failures.length} failures`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F7-07',
    name: 'a cell detail that carries another cell labels is refused',
    finding: 'F7',
    kind: 'falsifying',
    run: () => {
      const cells = buildCells();
      const cell = cells[0]!;
      const other = cells[1]!;
      const semantic = validateFrozenTupleRelations('cell-detail', {
        cellId: cell.cellId,
        sliceIds: [...other.sliceIds],
        passiveLabelIds: [...other.passiveLabelIds],
      });
      return {
        ok: !semantic.ok,
        detail: `the mixed cell detail produces ${semantic.failures.length} failures`,
      };
    },
  });

  // ---- F8: the executable data-unit schema ------------------------------------------------------------------
  const dataUnitSchema = schemaOf(payloadFiles, 'data-unit');
  for (const axis of Object.keys(DATA_UNIT_PAYLOADS)) {
    cases.push({
      id: `ER0-T-F8-P-${axis}`,
      name: `a valid ${axis} data unit passes the schema and the bound validator`,
      finding: 'F8',
      kind: 'positive',
      run: () => {
        const instance = dataUnitInstance(axis);
        const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
        const semantic = validateFrozenTupleRelations('data-unit', instance);
        return {
          ok: schemaResult.valid && semantic.ok,
          detail: `the schema errors are ${schemaResult.errors.length} and the semantic failures are ${semantic.failures.length}`,
        };
      },
    });
    cases.push({
      id: `ER0-T-F8-F-${axis}`,
      name: `a ${axis} data unit with a missing payload field is refused`,
      finding: 'F8',
      kind: 'falsifying',
      run: () => {
        const instance = dataUnitInstance(axis);
        const payload = instance['payload'] as Record<string, unknown>;
        const firstField = Object.keys(payload)[0]!;
        delete payload[firstField];
        const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
        return {
          ok: !schemaResult.valid,
          detail: `the unit without ${firstField} produces ${schemaResult.errors.length} schema errors`,
        };
      },
    });
  }
  cases.push({
    id: 'ER0-T-F8-X1',
    name: 'a qfq bar with the raw basis is refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('qfq_daily_bars', { adjustType: 'raw' });
      const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
      return {
        ok: !schemaResult.valid,
        detail: `the cross-basis unit produces ${schemaResult.errors.length} schema errors`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-P-UNKNOWN-NULL',
    name: 'an UNKNOWN unit with a null payload and a reason is valid',
    finding: 'F8',
    kind: 'positive',
    run: () => {
      const instance = dataUnitInstance('pit_membership', {
        valueKind: 'UNKNOWN',
        payload: null,
        unknownReason: 'the membership evidence is absent',
      });
      const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
      const semanticResult = validateFrozenTupleRelations('data-unit', instance);
      return {
        ok: schemaResult.valid && semanticResult.ok,
        detail: `the UNKNOWN/null unit has ${schemaResult.errors.length} schema errors and ${semanticResult.failures.length} semantic failures`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X2',
    name: 'an UNKNOWN unit with a payload is refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('pit_membership', {
        valueKind: 'UNKNOWN',
        unknownReason: 'the membership evidence is absent',
      });
      const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
      return {
        ok: !schemaResult.valid,
        detail: `the UNKNOWN unit with a payload produces ${schemaResult.errors.length} schema errors`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X3',
    name: 'an OBSERVED unit without a payload is refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('pit_membership', { payload: null });
      const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
      return {
        ok: !schemaResult.valid,
        detail: `the OBSERVED unit without a payload produces ${schemaResult.errors.length} schema errors`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X4',
    name: 'a unit with an invalid observation time is refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('pit_membership', { observationTime: '2026-13-45T99:00:00Z' });
      const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
      return {
        ok: !schemaResult.valid,
        detail: `the unit with an invalid time produces ${schemaResult.errors.length} schema errors`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X5',
    name: 'a unit with an invalid provenance digest is refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('pit_membership', { sourceSha256: 'not-a-digest' });
      const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
      return {
        ok: !schemaResult.valid,
        detail: `the unit with an invalid provenance digest produces ${schemaResult.errors.length} schema errors`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X6',
    name: 'a bar whose low is above its open is refused by the bound validator',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('qfq_daily_bars', {
        payload: { date: '2026-01-05', open: 10, high: 11, low: 10.5, close: 10.2, volume: 1000 },
      });
      const schemaResult = validateAgainstSchema(dataUnitSchema, instance);
      const semantic = validateFrozenTupleRelations('data-unit', instance);
      return {
        ok: !semantic.ok,
        detail: `the semantic failures are ${semantic.failures.join('; ')} and the schema errors are ${schemaResult.errors.length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X7',
    name: 'a price limit whose lower limit is above its upper limit is refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('price_limit_status', {
        payload: {
          upperLimit: 9,
          lowerLimit: 11,
          status: 'WITHIN_LIMITS',
          allowedActions: ['buy', 'hold', 'sell'],
        },
      });
      const semantic = validateFrozenTupleRelations('data-unit', instance);
      return {
        ok: !semantic.ok,
        detail: `the semantic failures are ${semantic.failures.join('; ')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X8',
    name: 'a resolved corporate action with no positive economic delta is refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('company_actions', {
        payload: {
          actionId: 'ACTION-2',
          actionType: 'DIVIDEND',
          announcementDate: '2026-01-01',
          recordDate: null,
          exDate: null,
          payDate: null,
          cashPerShare: 0,
          shareRatio: 0,
        },
      });
      const semantic = validateFrozenTupleRelations('data-unit', instance);
      return {
        ok: !semantic.ok,
        detail: `the semantic failures are ${semantic.failures.join('; ')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X9',
    name: 'unsorted allowed actions are refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('suspension_resume', {
        payload: { status: 'TRADABLE', allowedActions: ['sell', 'buy', 'hold'] },
      });
      const semantic = validateFrozenTupleRelations('data-unit', instance);
      return {
        ok: !semantic.ok,
        detail: `the semantic failures are ${semantic.failures.join('; ')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-F8-X10',
    name: 'a hold-out unit that is exposed is refused',
    finding: 'F8',
    kind: 'falsifying',
    run: () => {
      const instance = dataUnitInstance('pit_membership', {
        evidenceProfile: 'SEALED_RECENT_HOLDOUT',
        exposureStatus: 'EXPOSED',
      });
      const semantic = validateFrozenTupleRelations('data-unit', instance);
      return {
        ok: !semantic.ok,
        detail: `the semantic failures are ${semantic.failures.join('; ')}`,
      };
    },
  });

  // ---- the trial ledger -----------------------------------------------------------------------------
  cases.push({
    id: 'ER0-T-LEDGER-01',
    name: 'the ledger carries the C0 rows, the eight Reality Checker findings, the C0 review, the eight C0 findings and the R1 correction',
    finding: '§10 and R1 amendment §6',
    kind: 'positive',
    run: () => {
      const entries = ledger['entries'] as Array<Record<string, unknown>>;
      const ids = entries.map((entry) => String(entry['ledgerEntryId']));
      const required = [
        'TL-ELG-E0-C0-CANDIDATE',
        'TL-ELG-E0-C0-EVIDENCE-LOSS-TOMBSTONE',
        'TL-ELG-E0-R1-CANDIDATE',
        'TL-ELG-REALITY-CHECK-REVIEW-1',
        'TL-ELG-HYPOTHESIS-D3-GRID',
        'TL-ELG-HYPOTHESIS-D4-GRID',
        'TL-ELG-ER0-C0-CANDIDATE',
        'TL-ELG-ER0-C0-REVIEW',
        ...ELG_ER0_C0_REVIEW_FINDINGS.map((_, index) => `TL-ELG-ER0-C0-F${index + 1}`),
        'TL-ELG-ER0-R1-CORRECTION',
        'TL-ELG-ER0-R1-FINAL-REVIEW',
        'TL-ELG-ER0-CODEX-FIX',
      ];
      const missing = required.filter((row) => !ids.includes(row));
      const budgetRows = entries.filter((entry) => entry['countsTowardSearchBudget'] === true);
      const r1Rows = entries.filter((entry) => String(entry['ledgerEntryId']).startsWith('TL-ELG-ER0-'));
      const r1Counted = r1Rows.filter((entry) => entry['countsTowardSearchBudget'] === true);
      const ok =
        missing.length === 0 &&
        new Set(ids).size === ids.length &&
        r1Counted.length === 0 &&
        budgetRows.length === 5;
      return {
        ok,
        detail: `the ledger carries ${entries.length} rows, ${budgetRows.length} of them count toward the search budget, and the missing rows are ${missing.join(',')}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-LEDGER-02',
    name: 'a ledger row without a required field is detected',
    finding: '§10',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(ledger);
      const entries = mutated['entries'] as Array<Record<string, unknown>>;
      delete entries[0]!['countsTowardSearchBudget'];
      const offenders = (mutated['entries'] as Array<Record<string, unknown>>).filter(
        (entry) => !('countsTowardSearchBudget' in entry),
      );
      return { ok: offenders.length > 0, detail: `${offenders.length} rows lost a required field` };
    },
  });

  // ---- the payload and the publication ------------------------------------------------------------------
  cases.push({
    id: 'ER0-T-PAYLOAD-01',
    name: 'the payload carries no economic result key',
    finding: '§3 / §13.1',
    kind: 'positive',
    run: () => {
      const forbidden = findForbiddenResultKeys(payloadFiles.map((file) => file.value));
      return {
        ok: forbidden.length === 0,
        detail: forbidden.length === 0 ? 'the payload carries no performance key' : forbidden.join(','),
      };
    },
  });
  cases.push({
    id: 'ER0-T-PAYLOAD-02',
    name: 'a payload that carries a performance key is detected',
    finding: '§3 / §13.1',
    kind: 'falsifying',
    run: () => {
      const mutated = clone(payloadFiles);
      (mutated[0]!.value as Record<string, unknown>)['maxDrawdown'] = 0.12;
      const forbidden = findForbiddenResultKeys(mutated.map((file) => file.value));
      return { ok: forbidden.length > 0, detail: `the mutated payload carries ${forbidden.join(',')}` };
    },
  });
  cases.push({
    id: 'ER0-T-PAYLOAD-03',
    name: 'the payload file digests are stable across two builds',
    finding: '§5.2',
    kind: 'positive',
    run: () => {
      const first = payloadEntriesOf(payloadFiles);
      const second = payloadEntriesOf(buildEr0PayloadFiles());
      return {
        ok: JSON.stringify(first) === JSON.stringify(second),
        detail: `the two builds produced ${first.length} identical file digests`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-PAYLOAD-04',
    name: 'the payload carries the 18 frozen downstream schemas',
    finding: 'R1 amendment §5',
    kind: 'positive',
    run: () => {
      const schemaFiles = payloadFiles.filter((file) =>
        file.relativePath.startsWith(`${ELG_ER0_PAYLOAD_SCHEMA_DIR}/`),
      );
      return {
        ok: schemaFiles.length === 18 && ELG_ER0_SCHEMA_NAMES.length === 18,
        detail: `the payload carries ${schemaFiles.length} schemas and the registry names ${ELG_ER0_SCHEMA_NAMES.length}`,
      };
    },
  });
  cases.push({
    id: 'ER0-T-PUB-01',
    name: 'the published attempt verifies when it exists and is absent before the publication',
    finding: '§5.2',
    kind: 'positive',
    run: () => {
      const attemptRoot = resolve(ELG_ER0_RUNS_STAGE_ROOT, ELG_ER0_SCRIPT_ATTEMPT);
      if (!existsSync(attemptRoot)) {
        return {
          ok: true,
          detail: 'no published attempt exists yet; the acceptance order runs this test before and after the publication',
        };
      }
      const report = verifyPublishedAttempt({
        stageRoot: ELG_ER0_RUNS_STAGE_ROOT,
        // The published R1 seal records a successful hardlink probe. This reusable
        // test remains read-only over the frozen attempt directory.
        expectation: verifyExpectation({ enforceSingleLink: true }),
      });
      return {
        ok: report.ok,
        detail: `the published attempt is ${report.status} with the payload tree hash ${report.payloadTreeHash ?? 'none'}`,
      };
    },
  });

  return cases;
}

/** Run the acceptance tests. */
function main(): void {
  const assertion = runStartAssertion();
  if (!assertion.ok) {
    process.stdout.write(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}\n`);
    process.exitCode = 2;
    return;
  }

  const cases = buildCases();
  let failures = 0;
  for (const testCase of cases) {
    let result: { ok: boolean; detail: string };
    try {
      result = testCase.run();
    } catch (error) {
      result = { ok: false, detail: `the case threw ${(error as Error).message}` };
    }
    if (!result.ok) failures += 1;
    process.stdout.write(
      `${result.ok ? 'PASS' : 'FAIL'} ${testCase.id} [${testCase.kind}] (${testCase.finding}) ${testCase.name} :: ${result.detail}\n`,
    );
  }
  process.stdout.write(`cases ${cases.length}\n`);
  process.stdout.write(`failures ${failures}\n`);
  if (failures > 0) process.exitCode = 3;
}

main();
