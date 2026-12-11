/**
 * ELG-ER0 — the data-unit schema.
 *
 * A data unit is ONE fact of one axis for one symbol and one session. ER0 freezes its
 * SCHEMA; the data Stage D1 fills it.
 *
 * Three rules govern every unit:
 *
 *   1. an unknown fact is COUNTED, never deleted, never projected and never replaced;
 *   2. every unit carries its observation time and its effective time separately, so a
 *      fact may never be read before it was true;
 *   3. every unit carries an EVIDENCE PROFILE, and a recent window is hold-out only when a
 *      zero-value pre-open exposure audit proves that no ELG decision used its values.
 *      Ambiguity is `EXPOSED`, never hold-out.
 */

import { canonicalDigest } from './canonical.js';

/** The closed enum of the data axes the campaign needs. */
export const ELG_ER0_DATA_AXES = Object.freeze([
  'pit_membership',
  'industry_classification',
  'qfq_daily_bars',
  'raw_daily_bars',
  'trading_calendar',
  'listing_status',
  'st_risk_warning',
  'suspension_resume',
  'price_limit_status',
  'dated_order_lot_rule',
  'dated_price_limit_rule',
  'dated_regulatory_fee_schedule',
  'company_actions',
  'benchmark_b0',
  'benchmark_b1',
  'benchmark_p0_diagnostic',
] as const);

/** The closed enum of the value kinds of a data unit. */
export const ELG_ER0_DATA_VALUE_KINDS = Object.freeze(['OBSERVED', 'DERIVED', 'UNKNOWN'] as const);

/** The closed enum of the exposure statuses of a data unit. */
export const ELG_ER0_DATA_EXPOSURE_STATUSES = Object.freeze([
  'NOT_EXPOSED',
  'EXPOSED',
  'UNKNOWN',
] as const);

/** The closed enum of the evidence profiles of the campaign. */
export const ELG_ER0_DATA_EVIDENCE_PROFILES = Object.freeze([
  'DEVELOPMENT_REPLAY',
  'SEALED_RECENT_HOLDOUT',
  'FORWARD_AFTER_PREDICTION',
] as const);

/** The closed enum of the adjust types of a data unit. */
export const ELG_ER0_DATA_ADJUST_TYPES = Object.freeze(['raw', 'qfq', 'none'] as const);

/** The closed enum of the grades of a data unit. */
export const ELG_ER0_DATA_GRADES = Object.freeze(['A', 'B', 'C', 'U'] as const);

/** One data unit. */
export interface ElgEr0DataUnit {
  readonly unitId: string;
  readonly axis: string;
  readonly symbol: string | null;
  readonly sessionDate: string | null;
  readonly adjustType: string;
  /** when the provider produced the fact */
  readonly observationTime: string;
  /** when the fact became true for the market */
  readonly effectiveTime: string;
  readonly valueKind: string;
  readonly grade: string;
  /** the classification of the evidence this unit belongs to */
  readonly evidenceProfile: string;
  /** whether an ELG decision could already have read this value */
  readonly exposureStatus: string;
  /** the raw response or the normalized file this unit was read from */
  readonly sourcePath: string;
  /** the digest of the raw response bytes */
  readonly sourceSha256: string;
  /** the parser version that produced the normalized value */
  readonly parserVersion: string;
  /** why an unknown unit is unknown; null for a resolved unit */
  readonly unknownReason: string | null;
  /** the fact value; null exactly when the value kind is UNKNOWN */
  readonly payload: Record<string, unknown> | null;
}

/** The data-unit schema manifest. */
export interface ElgEr0DataUnitSchema {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly axes: readonly string[];
  readonly valueKinds: readonly string[];
  readonly exposureStatuses: readonly string[];
  readonly evidenceProfiles: readonly string[];
  readonly adjustTypes: readonly string[];
  readonly grades: readonly string[];
  readonly executableSchema: string;
  readonly payloadFamilies: readonly {
    readonly axis: string;
    readonly adjustType: string;
    readonly requiredFields: readonly string[];
  }[];
  readonly requiredUnitFields: readonly string[];
  readonly unitFields: readonly {
    readonly field: string;
    readonly type: string;
    readonly nullable: boolean;
    readonly meaning: string;
  }[];
  readonly rules: readonly string[];
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** The fields of one data unit, in canonical order. */
export const ELG_ER0_DATA_UNIT_FIELDS: readonly {
  readonly field: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly meaning: string;
}[] = Object.freeze([
  {
    field: 'unitId',
    type: 'string',
    nullable: false,
    meaning: 'the stable identity of the fact unit',
  },
  {
    field: 'axis',
    type: 'string',
    nullable: false,
    meaning: 'the data axis of the unit; the axis is one of the closed data axes',
  },
  {
    field: 'symbol',
    type: 'string',
    nullable: true,
    meaning: 'the symbol of the unit; null for a market-wide axis',
  },
  {
    field: 'sessionDate',
    type: 'string',
    nullable: true,
    meaning: 'the canonical trading session of the unit; null for a non-session axis',
  },
  {
    field: 'adjustType',
    type: 'string',
    nullable: false,
    meaning: 'raw, qfq or none; a raw series may never be used as a qfq signal price and the two never share an identity',
  },
  {
    field: 'observationTime',
    type: 'string',
    nullable: false,
    meaning: 'when the provider produced the fact',
  },
  {
    field: 'effectiveTime',
    type: 'string',
    nullable: false,
    meaning: 'when the fact became true for the market; a fact may never be read before this time',
  },
  {
    field: 'valueKind',
    type: 'string',
    nullable: false,
    meaning: 'OBSERVED, DERIVED or UNKNOWN',
  },
  {
    field: 'grade',
    type: 'string',
    nullable: false,
    meaning: 'the accepted evidence grade of the unit',
  },
  {
    field: 'evidenceProfile',
    type: 'string',
    nullable: false,
    meaning: 'DEVELOPMENT_REPLAY, SEALED_RECENT_HOLDOUT or FORWARD_AFTER_PREDICTION',
  },
  {
    field: 'exposureStatus',
    type: 'string',
    nullable: false,
    meaning: 'whether an ELG decision could already have read this value; ambiguity is EXPOSED, never hold-out',
  },
  {
    field: 'sourcePath',
    type: 'string',
    nullable: false,
    meaning: 'the raw response or the normalized file the unit was read from',
  },
  {
    field: 'sourceSha256',
    type: 'string',
    nullable: false,
    meaning: 'the digest of the raw response bytes',
  },
  {
    field: 'parserVersion',
    type: 'string',
    nullable: false,
    meaning: 'the parser version that produced the normalized value',
  },
  {
    field: 'unknownReason',
    type: 'string',
    nullable: true,
    meaning: 'why an unknown unit is unknown; null for a resolved unit',
  },
  {
    field: 'payload',
    type: 'object',
    nullable: true,
    meaning:
      'the fact value; the closed discriminated union of the axis. It is null exactly when the value kind is UNKNOWN',
  },
]);

/** The payload families of the data unit, as the R1 amendment §5 freezes them. */
export const ELG_ER0_DATA_PAYLOAD_FAMILIES: readonly {
  readonly axis: string;
  readonly adjustType: string;
  readonly requiredFields: readonly string[];
}[] = Object.freeze([
  { axis: 'pit_membership', adjustType: 'none', requiredFields: ['isMember', 'universeId', 'constituentWeight'] },
  { axis: 'industry_classification', adjustType: 'none', requiredFields: ['groupId', 'groupName', 'classificationStandard'] },
  { axis: 'qfq_daily_bars', adjustType: 'qfq', requiredFields: ['date', 'open', 'high', 'low', 'close', 'volume'] },
  { axis: 'raw_daily_bars', adjustType: 'raw', requiredFields: ['date', 'open', 'high', 'low', 'close', 'volume'] },
  { axis: 'trading_calendar', adjustType: 'none', requiredFields: ['date', 'isOpen', 'sessionIndex'] },
  { axis: 'listing_status', adjustType: 'none', requiredFields: ['status', 'listingDate', 'delistingDate'] },
  { axis: 'st_risk_warning', adjustType: 'none', requiredFields: ['isSt', 'label'] },
  { axis: 'suspension_resume', adjustType: 'none', requiredFields: ['status', 'allowedActions'] },
  { axis: 'price_limit_status', adjustType: 'none', requiredFields: ['upperLimit', 'lowerLimit', 'status', 'allowedActions'] },
  { axis: 'dated_order_lot_rule', adjustType: 'none', requiredFields: ['board', 'buyLotSize', 'sellLotSize', 'oddLotSellAllowed', 'effectiveFrom', 'effectiveTo'] },
  { axis: 'dated_price_limit_rule', adjustType: 'none', requiredFields: ['tickSize', 'upperRate', 'lowerRate', 'effectiveFrom', 'effectiveTo'] },
  { axis: 'dated_regulatory_fee_schedule', adjustType: 'none', requiredFields: ['commissionRate', 'minCommissionCny', 'transferFeeRate', 'stampDutySellRate', 'effectiveFrom', 'effectiveTo', 'currency'] },
  { axis: 'company_actions', adjustType: 'none', requiredFields: ['actionId', 'actionType', 'announcementDate', 'recordDate', 'exDate', 'payDate', 'cashPerShare', 'shareRatio'] },
  { axis: 'benchmark_b0', adjustType: 'none', requiredFields: ['date', 'open', 'high', 'low', 'close'] },
  { axis: 'benchmark_b1', adjustType: 'none', requiredFields: ['date', 'open', 'high', 'low', 'close'] },
  { axis: 'benchmark_p0_diagnostic', adjustType: 'none', requiredFields: ['date', 'open', 'high', 'low', 'close'] },
]);

/** The rules of the data-unit schema. */
export const ELG_ER0_DATA_UNIT_RULES = Object.freeze([
  'an unknown fact is counted, hashed and carried; it is never deleted, projected or replaced',
  'a fact may never be read before its effective time',
  'a raw execution price and a qfq signal price never share a unit identity and are never mixed',
  'a current list may never be projected backwards into history',
  'a recent window is SEALED_RECENT_HOLDOUT only when a zero-value pre-open exposure audit and manifest prove that no ELG decision used its values; ambiguity is EXPOSED',
  'only a fact created after a persisted prediction is FORWARD_AFTER_PREDICTION evidence',
  'a provider failure is BLOCKED_EXTERNAL and never a reason to rewrite correct code',
  'a unit that cannot be resolved stays in the denominator with its unknownReason',
  'the value kind, the payload and the unknown reason are bound together: an UNKNOWN unit carries a null payload and a non-empty unknown reason, an OBSERVED or a DERIVED unit carries a non-null payload and a null unknown reason',
  'the axis and the adjust type are cross-bound: a qfq bar is a qfq bar and a raw bar is a raw bar, and every other axis carries the basis none',
  'the payload is the closed discriminated union of the axis; an unknown field inside a payload is refused',
  'a SEALED_RECENT_HOLDOUT unit is NOT_EXPOSED; the ambiguity is EXPOSED',
]);

/** Build the data-unit schema manifest. */
export function buildDataUnitSchema(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgEr0DataUnitSchema {
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    stageId: input.stageId,
    attempt: input.attempt,
    axes: ELG_ER0_DATA_AXES,
    valueKinds: ELG_ER0_DATA_VALUE_KINDS,
    exposureStatuses: ELG_ER0_DATA_EXPOSURE_STATUSES,
    evidenceProfiles: ELG_ER0_DATA_EVIDENCE_PROFILES,
    adjustTypes: ELG_ER0_DATA_ADJUST_TYPES,
    grades: ELG_ER0_DATA_GRADES,
    executableSchema: 'schemas/data-unit.schema.json',
    payloadFamilies: ELG_ER0_DATA_PAYLOAD_FAMILIES,
    requiredUnitFields: ELG_ER0_DATA_UNIT_FIELDS.map((entry) => entry.field),
    unitFields: ELG_ER0_DATA_UNIT_FIELDS,
    rules: ELG_ER0_DATA_UNIT_RULES,
    permissions: input.permissions,
    declaration:
      'ER0 freezes the data-unit schema. It acquires no data, performs no network request and produces no economic result.',
  };
}

/** The digest of the data-unit schema manifest. */
export function dataUnitSchemaDigest(manifest: ElgEr0DataUnitSchema): string {
  return canonicalDigest(manifest);
}
