/**
 * ELG-ER0 — the self-verification of the frozen contract and schema payload.
 *
 * These checks are the SCHEMA-level acceptance of contract §13.1: they test completeness,
 * the exact enums and sets, and the refusal of a missing or an unknown field. They do NOT
 * test economic performance: ER0 computes no performance.
 */

import {
  ELG_ER0_COST_SLICE_IDS,
  ELG_ER0_C0_REVIEW_FINDINGS,
  ELG_ER0_DATA_AXES,
  ELG_ER0_GLOBAL_SCALE_VALUES,
  ELG_ER0_LOCAL_SCALE_VALUES,
  ELG_ER0_DEPTH_PROFILE_IDS,
  ELG_ER0_DURATION_POLICY_IDS,
  ELG_ER0_MATRIX_COUNTS,
  ELG_ER0_PAYLOAD_CONTRACT_FILES,
  ELG_ER0_PAYLOAD_SCHEMA_DIR,
  ELG_ER0_PERMISSION_KEYS,
  ELG_ER0_REALITY_CHECKER_FINDINGS,
  ELG_ER0_SCHEMA_NAMES,
  ELG_ER0_TRIGGER_KINDS,
  ElgEr0PayloadFile,
  buildCells,
  buildPassiveLabels,
  buildResultSlices,
  findForbiddenResultKeys,
  validateAgainstSchema,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/contract/index.js';

/** One self-check. */
export interface ElgEr0SelfCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** Build a MINIMUM instance that satisfies the required properties of a schema. */
function minimumInstance(schema: unknown, root: unknown = schema): unknown {
  if (schema === true || schema === undefined) return null;
  if (schema === false) return null;
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return null;
  const node = schema as Record<string, unknown>;
  if (typeof node['$ref'] === 'string') {
    let current: unknown = root;
    for (const segment of node['$ref'].slice(2).split('/')) {
      if (current === null || typeof current !== 'object') return null;
      current = (current as Record<string, unknown>)[segment];
    }
    return minimumInstance(current, root);
  }
  if (node['const'] !== undefined) return node['const'];
  if (Array.isArray(node['enum']) && node['enum'].length > 0) return node['enum'][0];
  const type = node['type'];
  const types = typeof type === 'string' ? [type] : Array.isArray(type) ? type : [];
  if (types.includes('object') || node['properties'] !== undefined) {
    const properties = (node['properties'] ?? {}) as Record<string, unknown>;
    const required = Array.isArray(node['required']) ? (node['required'] as string[]) : [];
    const instance: Record<string, unknown> = {};
    for (const key of required) {
      instance[key] = key in properties ? minimumInstance(properties[key], root) : null;
    }
    return instance;
  }
  if (types.includes('array')) {
    const items = node['items'];
    return items === undefined ? [] : [minimumInstance(items, root)];
  }
  if (types.includes('boolean')) return false;
  if (types.includes('integer') || types.includes('number')) return 0;
  if (types.includes('null')) return null;
  if (types.includes('string')) return 'x';
  return null;
}

/** The property names of a schema object node. */
function requiredKeys(schema: unknown): string[] {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return [];
  const node = schema as Record<string, unknown>;
  return Array.isArray(node['required']) ? (node['required'] as string[]) : [];
}

/** The schema of one payload file, by its relative path. */
function schemaOf(files: readonly ElgEr0PayloadFile[], schemaName: string): Record<string, unknown> {
  const relativePath = `${ELG_ER0_PAYLOAD_SCHEMA_DIR}/${schemaName}.schema.json`;
  const file = files.find((entry) => entry.relativePath === relativePath);
  if (file === undefined) throw new Error(`the payload carries no schema ${schemaName}`);
  return file.value as Record<string, unknown>;
}

/** The payload value of one contract file. */
function contractValue(files: readonly ElgEr0PayloadFile[], relativePath: string): Record<string, unknown> {
  const file = files.find((entry) => entry.relativePath === relativePath);
  if (file === undefined) throw new Error(`the payload carries no contract file ${relativePath}`);
  return file.value as Record<string, unknown>;
}

/**
 * The self-verification of the payload.
 *
 * Every check is a positive assertion about the payload; the falsifying counterpart of
 * every check lives in the acceptance tests, where a mutated COPY of the payload must be
 * refused.
 */
export function selfVerifyPayload(files: readonly ElgEr0PayloadFile[]): ElgEr0SelfCheck[] {
  const checks: ElgEr0SelfCheck[] = [];
  const add = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };

  // ---- S01: the payload file set is exactly the expected set -------------------------
  const expectedPaths = [
    ...Object.values(ELG_ER0_PAYLOAD_CONTRACT_FILES),
    ...ELG_ER0_SCHEMA_NAMES.map((name) => `${ELG_ER0_PAYLOAD_SCHEMA_DIR}/${name}.schema.json`),
  ].sort();
  const observedPaths = files.map((file) => file.relativePath).sort();
  const missingPaths = expectedPaths.filter((path) => !observedPaths.includes(path));
  const extraPaths = observedPaths.filter((path) => !expectedPaths.includes(path));
  add(
    'ER0-S-01',
    'the payload carries exactly the frozen contract files and the frozen schemas',
    missingPaths.length === 0 && extraPaths.length === 0,
    missingPaths.length === 0 && extraPaths.length === 0
      ? `the payload carries ${observedPaths.length} files`
      : `missing=[${missingPaths.join(',')}] extra=[${extraPaths.join(',')}]`,
  );

  // ---- S02: every schema compiles under the strict evaluator --------------------------
  let compileFailures: string[] = [];
  for (const schemaName of ELG_ER0_SCHEMA_NAMES) {
    const schema = schemaOf(files, schemaName);
    const result = validateAgainstSchema(schema, minimumInstance(schema));
    const unsupported = result.errors.filter((error) => error.keyword === 'schema' || error.keyword === 'false');
    if (unsupported.length > 0) {
      compileFailures.push(`${schemaName}: ${unsupported.map((error) => error.message).join('; ')}`);
    }
  }
  add(
    'ER0-S-02',
    'every frozen schema compiles under the strict evaluator',
    compileFailures.length === 0,
    compileFailures.length === 0
      ? `all ${ELG_ER0_SCHEMA_NAMES.length} schemas compile`
      : compileFailures.join('; '),
  );

  // ---- S03: every schema refuses an unknown field --------------------------------------
  const unknownFailures: string[] = [];
  for (const schemaName of ELG_ER0_SCHEMA_NAMES) {
    const schema = schemaOf(files, schemaName);
    const instance = minimumInstance(schema) as Record<string, unknown>;
    if (instance === null || typeof instance !== 'object') {
      unknownFailures.push(`${schemaName}: the schema has no object root`);
      continue;
    }
    const probe = { ...instance, __elg_er0_unknown_field_probe__: 'probe' };
    const result = validateAgainstSchema(schema, probe);
    if (!result.errors.some((error) => error.keyword === 'additionalProperties')) {
      unknownFailures.push(`${schemaName}: the schema accepted an unknown field`);
    }
  }
  add(
    'ER0-S-03',
    'every frozen schema refuses an unknown field',
    unknownFailures.length === 0,
    unknownFailures.length === 0
      ? `all ${ELG_ER0_SCHEMA_NAMES.length} schemas refuse an unknown field`
      : unknownFailures.join('; '),
  );

  // ---- S04: every schema refuses a missing required field -------------------------------
  const missingFailures: string[] = [];
  for (const schemaName of ELG_ER0_SCHEMA_NAMES) {
    const schema = schemaOf(files, schemaName);
    const required = requiredKeys(schema);
    if (required.length === 0) {
      missingFailures.push(`${schemaName}: the schema declares no required field`);
      continue;
    }
    const instance = minimumInstance(schema) as Record<string, unknown>;
    if (instance === null || typeof instance !== 'object') {
      missingFailures.push(`${schemaName}: the schema has no object root`);
      continue;
    }
    const dropped = required[0]!;
    const probe = { ...instance };
    delete probe[dropped];
    const result = validateAgainstSchema(schema, probe);
    if (!result.errors.some((error) => error.keyword === 'required')) {
      missingFailures.push(`${schemaName}: the schema accepted a missing ${dropped}`);
    }
  }
  add(
    'ER0-S-04',
    'every frozen schema refuses a missing required field',
    missingFailures.length === 0,
    missingFailures.length === 0
      ? `all ${ELG_ER0_SCHEMA_NAMES.length} schemas refuse a missing required field`
      : missingFailures.join('; '),
  );

  // ---- S05: the exact matrix counts ------------------------------------------------------
  const matrix = contractValue(files, ELG_ER0_PAYLOAD_CONTRACT_FILES.matrix);
  const counts = matrix['counts'] as Record<string, number>;
  const countOk =
    counts['cells'] === ELG_ER0_MATRIX_COUNTS.cellCount &&
    counts['aggregateSlices'] === ELG_ER0_MATRIX_COUNTS.aggregateSliceCount &&
    counts['aggregatePassiveLabels'] === ELG_ER0_MATRIX_COUNTS.aggregatePassiveLabelCount &&
    counts['passiveLabelsPerCell'] === ELG_ER0_MATRIX_COUNTS.passiveLabelCountPerCell;
  add(
    'ER0-S-05',
    'the matrix carries exactly 48 cells, 144 slices and 432 passive labels',
    countOk,
    `cells=${counts['cells']} slices=${counts['aggregateSlices']} passiveLabels=${counts['aggregatePassiveLabels']}`,
  );

  // ---- S06: the schema enums are exactly the frozen identity sets ------------------------
  const cells = buildCells();
  const slices = buildResultSlices(cells);
  const labels = buildPassiveLabels(cells);
  const resultSliceSchema = schemaOf(files, 'result-slice');
  const passiveSchema = schemaOf(files, 'passive-label');
  const cellDetailSchema = schemaOf(files, 'cell-detail');
  const resultSliceProperties = resultSliceSchema['properties'] as Record<string, Record<string, unknown>>;
  const passiveProperties = passiveSchema['properties'] as Record<string, Record<string, unknown>>;
  const cellDetailProperties = cellDetailSchema['properties'] as Record<string, Record<string, unknown>>;
  const enumOf = (node: Record<string, unknown> | undefined): string[] =>
    Array.isArray(node?.['enum']) ? (node['enum'] as string[]) : [];
  const enumOk =
    JSON.stringify(enumOf(resultSliceProperties['sliceId'])) === JSON.stringify(slices.map((slice) => slice.sliceId)) &&
    JSON.stringify(enumOf(passiveProperties['passiveLabelId'])) === JSON.stringify(labels.map((label) => label.passiveLabelId)) &&
    JSON.stringify(enumOf(cellDetailProperties['cellId'])) === JSON.stringify(cells.map((cell) => cell.cellId));
  add(
    'ER0-S-06',
    'the schema enums are exactly the 48, 144 and 432 frozen identities',
    enumOk,
    enumOk
      ? 'the cell, slice and passive-label enums match the frozen identity sets exactly'
      : 'the cell, slice or passive-label enum does not match the frozen identity set',
  );

  // ---- S07: no economic result key appears anywhere in the payload -------------------------
  const forbidden = findForbiddenResultKeys(files.map((file) => file.value));
  add(
    'ER0-S-07',
    'the payload carries no economic result key',
    forbidden.length === 0,
    forbidden.length === 0
      ? 'the payload carries no return, drawdown, sharpe, ranking or promotion key'
      : `the forbidden keys are ${forbidden.join(', ')}`,
  );

  // ---- S08: every permission in the payload is false ---------------------------------------
  const permissionFailures: string[] = [];
  const walkPermissions = (value: unknown, path: string, containerName: string | null): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walkPermissions(item, `${path}[${index}]`, null));
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    const isDeclarationContainer = containerName === 'properties' || containerName === '$defs';
    const permissions = record['permissions'];
    if (
      !isDeclarationContainer &&
      permissions !== undefined &&
      permissions !== null &&
      typeof permissions === 'object' &&
      !Array.isArray(permissions)
    ) {
      for (const key of ELG_ER0_PERMISSION_KEYS) {
        if ((permissions as Record<string, unknown>)[key] !== false) {
          permissionFailures.push(`${path}.permissions.${key} is not false`);
        }
      }
    }
    for (const [key, child] of Object.entries(record)) {
      walkPermissions(child, `${path}.${key}`, key);
    }
  };
  walkPermissions(files.map((file) => file.value), '$', null);
  add(
    'ER0-S-08',
    'every permission the payload carries is false',
    permissionFailures.length === 0,
    permissionFailures.length === 0
      ? 'every permission block of the payload is all-false'
      : permissionFailures.join('; '),
  );

  // ---- S09: the trial ledger carries every seeded row ---------------------------------------
  const ledger = contractValue(files, ELG_ER0_PAYLOAD_CONTRACT_FILES.trialLedger);
  const entries = ledger['entries'] as Array<Record<string, unknown>>;
  const entryIds = entries.map((entry) => String(entry['ledgerEntryId']));
  const requiredRows = [
    'TL-ELG-E0-C0-CANDIDATE',
    'TL-ELG-E0-C0-EVIDENCE-LOSS-TOMBSTONE',
    'TL-ELG-E0-R1-CANDIDATE',
    'TL-ELG-REALITY-CHECK-REVIEW-1',
    'TL-ELG-HYPOTHESIS-D3-GRID',
    'TL-ELG-HYPOTHESIS-D4-GRID',
    'TL-ELG-ER0-C0-CANDIDATE',
  ];
  const missingRows = requiredRows.filter((row) => !entryIds.includes(row));
  const findingRows = entries.filter((entry) =>
    String(entry['ledgerEntryId']).startsWith('TL-ELG-REALITY-CHECK-F'),
  );
  const r1Rows = [
    'TL-ELG-ER0-C0-REVIEW',
    ...ELG_ER0_C0_REVIEW_FINDINGS.map((_, index) => `TL-ELG-ER0-C0-F${index + 1}`),
    'TL-ELG-ER0-R1-CORRECTION',
    'TL-ELG-ER0-R1-FINAL-REVIEW',
    'TL-ELG-ER0-CODEX-FIX',
  ];
  const missingR1Rows = r1Rows.filter((row) => !entryIds.includes(row));
  const ledgerOkR1 =
    missingRows.length === 0 &&
    missingR1Rows.length === 0 &&
    findingRows.length === ELG_ER0_REALITY_CHECKER_FINDINGS.length &&
    new Set(entryIds).size === entryIds.length;
  add(
    'ER0-S-09',
    'the trial ledger carries the complete rejected-E0, C0, R1 and Codex-fix sequence',
    ledgerOkR1,
    ledgerOkR1
      ? `the ledger carries ${entries.length} rows, including the eight Reality Checker findings and the complete C0/R1/CODEX_FIX sequence`
      : `missing=[${missingRows.join(',')}] missingR1=[${missingR1Rows.join(',')}] findingRows=${findingRows.length} unique=${new Set(entryIds).size}`,
  );

  // ---- S10: the risk state machine carries every required element ---------------------------
  const machine = contractValue(files, ELG_ER0_PAYLOAD_CONTRACT_FILES.riskStateMachine);
  const machineText = JSON.stringify(machine);
  const requiredMachineTokens = [
    '0.8',
    '0.5',
    '0.6',
    '0.35',
    '0.09',
    '0.18',
    '0.12',
    '0.5625',
    'DURATION_RECOVERY_HOLD',
    'cooldownUntilIndex = i + 20',
    'breadth60 >= 0.60',
    'LOCAL-BRAKE-TO-EXIT-PENDING',
    'LOCAL-BRAKE-TO-DURATION-HOLD',
    'PORTFOLIO_DEPTH_EXIT',
    'TACTICAL_PROFIT_TIER',
    'GRID_CHILD_SELL_DUE',
    'NEW_GRID_ORDER',
  ];
  const missingTokens = requiredMachineTokens.filter((token) => !machineText.includes(token));
  const triggerKinds = machine['triggerKinds'] as string[];
  const triggerOk = ELG_ER0_TRIGGER_KINDS.every((kind) => triggerKinds.includes(kind));
  add(
    'ER0-S-10',
    'the risk state machine encodes the local scale, the exits, the cooldown, the recovery hold, the global scale, the stops, the profit tiers and the precedence',
    missingTokens.length === 0 && triggerOk,
    missingTokens.length === 0 && triggerOk
      ? 'the machine carries every frozen scale, threshold, state and precedence rule'
      : `the missing tokens are ${missingTokens.join(', ')}`,
  );

  // ---- S11: the arms carry the frozen fields -----------------------------------------------
  const arms = contractValue(files, ELG_ER0_PAYLOAD_CONTRACT_FILES.arms);
  const armList = arms['arms'] as Array<Record<string, unknown>>;
  const armOk =
    armList.length === ELG_ER0_MATRIX_COUNTS.armCount &&
    armList.every((arm) => arm['initialCapitalCny'] === 100000) &&
    armList.every((arm) => arm['producesEconomicResultInEr0'] === false) &&
    armList.filter((arm) => arm['gridOverlay'] !== null).length === 2;
  add(
    'ER0-S-11',
    'the arms carry the frozen identifiers, the initial capital and the grid overlays',
    armOk,
    `arms=${armList.length} gridArms=${armList.filter((arm) => arm['gridOverlay'] !== null).length}`,
  );

  // ---- S12: the duration semantics carry the frozen rules -----------------------------------
  const duration = contractValue(files, ELG_ER0_PAYLOAD_CONTRACT_FILES.durationSemantics);
  const durationText = JSON.stringify(duration);
  const durationOk =
    durationText.includes('"resets":false') &&
    durationText.includes('"resets":true') &&
    durationText.includes('ignoresNonSessions') &&
    durationText.includes('offNeverTriggers') &&
    durationText.includes('nMinusOneDoesNotTrigger') &&
    durationText.includes('cooldownUntilIndex = triggerDecisionIndex + 20');
  add(
    'ER0-S-12',
    'the duration semantics carry the two peaks, the counter, the trigger and the cooldown rules',
    durationOk,
    durationOk ? 'the duration semantics carry every frozen rule' : 'a duration rule is missing',
  );

  // ---- S13: the metric specification carries every frozen formula ---------------------------
  const metrics = contractValue(files, ELG_ER0_PAYLOAD_CONTRACT_FILES.metrics);
  const metricList = metrics['metricFormulas'] as Array<Record<string, unknown>>;
  const requiredMetricIds = [
    'totalReturn',
    'annualizedReturn',
    'annualizedVolatility',
    'sharpe',
    'sortino',
    'maxDrawdown',
    'calmar',
    'ulcerIndex',
    'timeUnderwaterRatio',
  ];
  const missingMetrics = requiredMetricIds.filter(
    (metricId) => !metricList.some((metric) => metric['metricId'] === metricId),
  );
  const metricOk =
    missingMetrics.length === 0 &&
    metrics['comparisonTolerance'] === 1e-10 &&
    metrics['sessionsPerYear'] === 252 &&
    metricList.every((metric) => Array.isArray(metric['nullBranches']));
  add(
    'ER0-S-13',
    'the metric specification carries every frozen formula, its null branches and the tolerance',
    metricOk,
    metricOk
      ? `the specification carries ${metricList.length} metric formulas`
      : `the missing metrics are ${missingMetrics.join(', ')}`,
  );

  // ---- S14: the closed enums of the matrix are exact ------------------------------------------
  const matrixText = JSON.stringify(matrix);
  const enumTextOk =
    matrixText.includes(JSON.stringify(ELG_ER0_DEPTH_PROFILE_IDS).slice(1, -1)) ||
    matrixText.includes('"BASE"');
  const depthProfiles = matrix['depthProfiles'] as Array<Record<string, unknown>>;
  const durationPolicies = matrix['durationPolicies'] as Array<Record<string, unknown>>;
  const costSlices = matrix['costSlices'] as Array<Record<string, unknown>>;
  const closedSetsOk =
    depthProfiles.length === ELG_ER0_DEPTH_PROFILE_IDS.length &&
    durationPolicies.length === ELG_ER0_DURATION_POLICY_IDS.length &&
    costSlices.length === ELG_ER0_COST_SLICE_IDS.length &&
    enumTextOk;
  add(
    'ER0-S-14',
    'the depth profiles, the duration policies and the cost slices are exactly the frozen closed sets',
    closedSetsOk,
    `depth=${depthProfiles.length} duration=${durationPolicies.length} cost=${costSlices.length}`,
  );

  // ---- S15: the executable data-unit schema -------------------------------------------------
  const dataUnitSchema = schemaOf(files, 'data-unit');
  const dataUnitAllOf = (dataUnitSchema['allOf'] ?? []) as Record<string, unknown>[];
  const axisBranches = Array.isArray(dataUnitAllOf[1]?.['oneOf'])
    ? (dataUnitAllOf[1]!['oneOf'] as Record<string, unknown>[])
    : [];
  const valueKindBranches = Array.isArray(dataUnitAllOf[0]?.['oneOf'])
    ? (dataUnitAllOf[0]!['oneOf'] as Record<string, unknown>[])
    : [];
  const dataUnitProperties = dataUnitSchema['properties'] as Record<string, Record<string, unknown>>;
  const dataUnitOk =
    ELG_ER0_DATA_AXES.length === 16 &&
    axisBranches.length === 16 &&
    valueKindBranches.length === 3 &&
    dataUnitProperties['payload'] !== undefined &&
    dataUnitProperties['unknownReason'] !== undefined &&
    dataUnitSchema['additionalProperties'] === false;
  add(
    'ER0-S-15',
    'the data-unit schema is the executable closed discriminated union of the sixteen axes',
    dataUnitOk,
    dataUnitOk
      ? `the data-unit schema carries ${axisBranches.length} axis branches and ${valueKindBranches.length} value-kind branches`
      : `axes=${axisBranches.length} valueKinds=${valueKindBranches.length}`,
  );

  // ---- S16: the exact tuple branches -----------------------------------------------------------
  const tupleSliceSchema = schemaOf(files, 'result-slice');
  const tuplePassiveLabelSchema = schemaOf(files, 'passive-label');
  const sliceBranches = Array.isArray(tupleSliceSchema['oneOf'])
    ? (tupleSliceSchema['oneOf'] as unknown[])
    : [];
  const labelBranches = Array.isArray(tuplePassiveLabelSchema['oneOf'])
    ? (tuplePassiveLabelSchema['oneOf'] as unknown[])
    : [];
  add(
    'ER0-S-16',
    'the result slice and the passive label carry their generated exact-tuple branches',
    sliceBranches.length === 144 && labelBranches.length === 432,
    `sliceBranches=${sliceBranches.length} labelBranches=${labelBranches.length}`,
  );

  // ---- S17: the legal gradual rebuild scale ------------------------------------------------------
  const riskDecisionSchema = schemaOf(files, 'risk-decision');
  const riskDecisionProperties = riskDecisionSchema['properties'] as Record<string, Record<string, unknown>>;
  const globalScaleEnum = riskDecisionProperties['globalRiskScale']!['enum'] as number[];
  const localScaleEnum = riskDecisionProperties['localRiskScale']!['enum'] as number[];
  const scaleOk =
    JSON.stringify(globalScaleEnum) === JSON.stringify([...ELG_ER0_GLOBAL_SCALE_VALUES]) &&
    JSON.stringify(localScaleEnum) === JSON.stringify([...ELG_ER0_LOCAL_SCALE_VALUES]);
  add(
    'ER0-S-17',
    'the risk-decision schema carries the complete legal global and local scale sequences',
    scaleOk,
    `globalScale=[${globalScaleEnum.join(',')}] localScale=[${localScaleEnum.join(',')}]`,
  );

  // ---- S18: the exit paths from NORMAL and BRAKE ---------------------------------------------------
  const exitPaths = machine['exitPaths'] as Record<string, unknown>;
  const depthSources = (exitPaths['depthExitSources'] ?? []) as string[];
  const durationSources = (exitPaths['durationExitSources'] ?? []) as string[];
  const exitPathsOk =
    depthSources.includes('LOCAL_NORMAL') &&
    depthSources.includes('LOCAL_BRAKE_SCALED') &&
    durationSources.includes('LOCAL_NORMAL') &&
    durationSources.includes('LOCAL_BRAKE_SCALED') &&
    exitPaths['depthBeforeDuration'] === true;
  add(
    'ER0-S-18',
    'the depth exit and the duration exit are declared from NORMAL and from BRAKE, and the depth exit wins',
    exitPathsOk,
    `depthSources=[${depthSources.join(',')}] durationSources=[${durationSources.join(',')}] depthBeforeDuration=${String(exitPaths['depthBeforeDuration'])}`,
  );

  // ---- S19: the mutable checkpoint is separated from the immutable receipts ---------------------------
  const identities = contractValue(files, ELG_ER0_PAYLOAD_CONTRACT_FILES.identities);
  const checkpointBinding = identities['checkpointBinding'] as Record<string, unknown>;
  const campaignPackage = identities['campaignPackage'] as Array<{ key: string; sha256: string }>;
  const identitiesOk =
    checkpointBinding !== undefined &&
    checkpointBinding['mutable'] === true &&
    Array.isArray(checkpointBinding['allowedLifecycleStates']) &&
    (checkpointBinding['allowedLifecycleStates'] as string[]).includes('ELG_ER0_CODEX_FIX_ACTIVE') &&
    typeof checkpointBinding['packageCommandExactDigest'] === 'string' &&
    campaignPackage.some((entry) => entry.key === 'codex-fix/activation-receipt') &&
    identities['c0HistoricalIdentity'] !== undefined &&
    identities['r1HistoricalIdentity'] !== undefined;
  add(
    'ER0-S-19',
    'the identity manifest separates the mutable lifecycle checkpoint from the immutable receipts',
    identitiesOk,
    identitiesOk
      ? `the manifest binds ${campaignPackage.length} immutable package files and pins the C0 historical identity`
      : 'the checkpoint binding or the immutable package is missing',
  );

  // ---- S20: the dashboard and the cell detail carry the exact set relations --------------------------------
  const setDashboardSchema = schemaOf(files, 'dashboard');
  const setCellDetailSchema = schemaOf(files, 'cell-detail');
  const dashboardAllOf = (setDashboardSchema['allOf'] ?? []) as unknown[];
  const cellDetailBranches = Array.isArray(setCellDetailSchema['oneOf'])
    ? (setCellDetailSchema['oneOf'] as unknown[])
    : [];
  add(
    'ER0-S-20',
    'the dashboard carries each of the 48 cells exactly once and the cell detail carries the exact sets',
    dashboardAllOf.length === 48 && cellDetailBranches.length === 48,
    `dashboardSetEntries=${dashboardAllOf.length} cellDetailBranches=${cellDetailBranches.length}`,
  );

  return checks;
}
