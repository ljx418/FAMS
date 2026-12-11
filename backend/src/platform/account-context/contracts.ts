import { createHash } from 'node:crypto';
import { z } from 'zod';

export function fail(code: string): never {
  throw new Error(code);
}

export function transitionCashInstant(value:string){
  const parsed=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/.exec(value)
  if(!parsed)fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
  const offset=parsed[3]==='Z'?'Z':parsed[3].replace(/^([+-]\d{2})(\d{2})$/,'$1:$2')
  const whole=Date.parse(parsed[1]+offset),fraction=parsed[2]??''
  if(!Number.isFinite(whole))fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
  return {milliseconds:whole+Number(fraction.slice(0,3).padEnd(3,'0')),
    subMillisecond:fraction.slice(3).replace(/0+$/,'')}
}
export function compareTransitionCashInstants(left:string,right:string){
  const a=transitionCashInstant(left),b=transitionCashInstant(right)
  if(a.milliseconds!==b.milliseconds)return a.milliseconds<b.milliseconds?-1:1
  const length=Math.max(a.subMillisecond.length,b.subMillisecond.length)
  const x=a.subMillisecond.padEnd(length,'0'),y=b.subMillisecond.padEnd(length,'0')
  return x===y?0:x<y?-1:1
}

const nonJsonUnicode = /[\uD800-\uDFFF]/u;
const controlCharacters = /[\p{Cc}\p{Cf}]/u;

export const idSchema = z.string().min(1).refine(
  (value) => Buffer.byteLength(value, 'utf8') <= 128
    && value.trim() === value && !controlCharacters.test(value)
    && !nonJsonUnicode.test(value) && !/[\/\\:*?"<>|%]/u.test(value)
    && value !== '.' && value !== '..',
  'INVALID_ID',
);
export const hashSchema = z.string().length(64).regex(/^[a-f0-9]{64}$/);
const decimalPattern = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{0,7}[1-9])?(?![\s\S])/;
export const decimalSchema = z.string().regex(decimalPattern, 'INVALID_DECIMAL');

function checkScale(scale: number): void {
  if (!Number.isSafeInteger(scale) || scale < 0 || scale > 8) fail('INVALID_SCALE');
}

export function units(value: string, scale = 8): bigint {
  checkScale(scale);
  if (typeof value !== 'string' || !decimalPattern.test(value)) fail('INVALID_DECIMAL');
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > scale) fail('DECIMAL_PRECISION_EXCEEDED');
  return BigInt(whole) * 10n ** BigInt(scale) + BigInt(fraction.padEnd(scale, '0') || '0');
}

export function decimal(value: bigint, scale = 8): string {
  checkScale(scale);
  if (typeof value !== 'bigint' || value < 0n) fail('INVALID_DECIMAL');
  if (scale === 0) return value.toString();
  const padded = value.toString().padStart(scale + 1, '0');
  const fraction = padded.slice(-scale).replace(/0+$/, '');
  return padded.slice(0, -scale) + (fraction ? `.${fraction}` : '');
}

function compareKeys(left: string, right: string): number {
  const a = Array.from(left, (character) => character.codePointAt(0)!);
  const b = Array.from(right, (character) => character.codePointAt(0)!);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return a.length - b.length;
}

export function canonical(value: unknown): string {
  const ancestors = new Set<object>();
  function encode(item: unknown): string {
    if (item === null) return 'null';
    if (typeof item === 'boolean') return item ? 'true' : 'false';
    if (typeof item === 'string') {
      if (nonJsonUnicode.test(item)) fail('CANONICAL_JSON_INVALID');
      return JSON.stringify(item);
    }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) fail('CANONICAL_JSON_INVALID');
      return JSON.stringify(item);
    }
    if (typeof item !== 'object' || ancestors.has(item)) fail('CANONICAL_JSON_INVALID');
    const array = Array.isArray(item);
    if (!array && Object.getPrototypeOf(item) !== Object.prototype
      && Object.getPrototypeOf(item) !== null) fail('CANONICAL_JSON_INVALID');
    if (Object.getOwnPropertySymbols(item).length) fail('CANONICAL_JSON_INVALID');
    const descriptors = Object.getOwnPropertyDescriptors(item);
    const keys = Object.keys(descriptors).filter((key) => !(array && key === 'length'));
    for (const key of keys) {
      if (nonJsonUnicode.test(key) || !descriptors[key].enumerable
        || !Object.hasOwn(descriptors[key], 'value')) fail('CANONICAL_JSON_INVALID');
    }
    ancestors.add(item);
    try {
      if (array) {
        if (keys.length !== item.length) fail('CANONICAL_JSON_INVALID');
        const elements: string[] = [];
        for (let index = 0; index < item.length; index += 1) {
          const descriptor = descriptors[String(index)];
          if (!descriptor) fail('CANONICAL_JSON_INVALID');
          elements.push(encode(descriptor.value));
        }
        return `[${elements.join(',')}]`;
      }
      return `{${keys.sort(compareKeys).map((key) =>
        `${JSON.stringify(key)}:${encode(descriptors[key].value)}`).join(',')}}`;
    } finally {
      ancestors.delete(item);
    }
  }
  return encode(value);
}

export function hash(value: unknown): string {
  return createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}

export function parseStrictJson(source: string): unknown {
  // Let the standard parser validate JSON grammar; retain key tokens only to
  // reject information that JSON.parse would otherwise silently discard.
  const value: unknown = JSON.parse(source);
  let index = 0;
  const whitespace = () => { while (index < source.length && /\s/.test(source[index])) index++; };
  const stringToken = (): string => {
    const start = index++;
    while (index < source.length) {
      const next = source[index++];
      if (next === '\\') index++;
      else if (next === '"') break;
    }
    return JSON.parse(source.slice(start, index));
  };
  const visit = (depth: number): void => {
    if (depth > 64) fail('JSON_DEPTH_LIMIT');
    whitespace();
    if (source[index] === '{') {
      index++; whitespace();
      const keys = new Set<string>();
      while (source[index] !== '}') {
        whitespace(); const key = stringToken();
        if (keys.has(key)) fail('DUPLICATE_JSON_KEY');
        keys.add(key); whitespace(); index++; visit(depth + 1); whitespace();
        if (source[index] !== ',') break;
        index++;
      }
      index++;
    } else if (source[index] === '[') {
      index++; whitespace();
      while (source[index] !== ']') { visit(depth + 1); whitespace(); if (source[index] !== ',') break; index++; }
      index++;
    } else if (source[index] === '"') stringToken();
    else while (index < source.length && !/[\s,}\]]/.test(source[index])) index++;
  };
  visit(0);
  return value;
}

export const executionBoundary = Object.freeze({
  formalTradingUnlocked: false,
  autoTradeUnlocked: false,
  canCreateOrder: false,
  orderCreateAllowed: false,
} as const);

const referenceSchema = z.string().min(1).max(4096).refine(
  (value) => value.trim() === value && !controlCharacters.test(value)
    && !nonJsonUnicode.test(value),
  'INVALID_REFERENCE',
);
export const dateTimeSchema = z.string().datetime({ offset: true }).refine((value) => {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]
    && Number(value.slice(11, 13)) <= 23 && Number(value.slice(14, 16)) <= 59
    && Number(value.slice(17, 19)) <= 59
    && (value.endsWith('Z') || (Number(value.slice(-5, -3)) <= 23
      && Number(value.slice(-2)) <= 59)) && Number.isFinite(Date.parse(value));
}, 'INVALID_DATETIME');
const versionSchema = z.number().int().safe().positive();
const expectedVersionSchema = z.number().int().safe().nonnegative().nullable();
const currencySchema = z.enum(['CNY', 'USD', 'HKD']);
const strategySchema = z.enum(['permanent_portfolio', 'industry_etf_rotation_cn']);

export const confirmationSchema = z.object({
  confirmed: z.literal(true),
  confirmationSource: z.enum(['ui_click', 'conversation_instruction', 'agent_reported']),
  userEvidenceRef: referenceSchema.nullable(),
}).strict();

const holdingSchema = z.object({
  holdingId: idSchema,
  version: versionSchema,
  assetId: idSchema,
  symbol: idSchema,
  market: idSchema,
  currency: currencySchema,
  quantity: decimalSchema,
  sellableQuantity: decimalSchema.nullable(),
  frozenQuantity: decimalSchema.nullable(),
  costAmount: decimalSchema.nullable(),
  sourceRef: referenceSchema,
  asOf: dateTimeSchema,
}).strict().superRefine((holding, context) => {
  if ([holding.quantity, holding.sellableQuantity, holding.frozenQuantity]
    .some((value) => value !== null && !decimalPattern.test(value))) return;
  const total = units(holding.quantity);
  const sellable = holding.sellableQuantity === null ? null : units(holding.sellableQuantity);
  const frozen = holding.frozenQuantity === null ? null : units(holding.frozenQuantity);
  if ((sellable !== null && sellable > total) || (frozen !== null && frozen > total)
    || (sellable !== null && frozen !== null && sellable + frozen > total)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'HOLDING_QUANTITY_INCONSISTENT' });
  }
});

export const snapshotSchema = z.object({
  schemaVersion: z.literal('fams.account-snapshot.v1'),
  snapshotId: idSchema,
  principalId: idSchema,
  accountId: idSchema,
  accountGroup: z.enum(['alipay', 'tonghuashun']),
  currency: currencySchema,
  asOf: dateTimeSchema,
  recordedAt: dateTimeSchema,
  sourceSetSha256: hashSchema,
  holdings: z.array(holdingSchema),
  cash: z.object({
    availableAmount: decimalSchema.nullable(),
    frozenAmount: decimalSchema.nullable(),
    inTransitAmount: decimalSchema.nullable(),
    asOf: dateTimeSchema,
    sourceRef: referenceSchema,
  }).strict(),
  pendingOrders: z.array(z.object({
    orderId: idSchema,
    holdingId: idSchema,
    direction: z.enum(['buy', 'sell']),
    quantity: decimalSchema.nullable(),
    amount: decimalSchema.nullable(),
    status: z.enum(['submitted', 'partial']),
  }).strict()),
  confirmedInputReceiptRef: referenceSchema.nullable(),
}).strict().superRefine((snapshot, context) => {
  const holdings = new Set<string>();
  const assets = new Set<string>();
  const orders = new Set<string>();
  snapshot.holdings.forEach((holding, index) => {
    if (holdings.has(holding.holdingId) || assets.has(holding.assetId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['holdings', index], message: 'DUPLICATE_HOLDING' });
    }
    holdings.add(holding.holdingId);
    assets.add(holding.assetId);
  });
  snapshot.pendingOrders.forEach((order, index) => {
    if (orders.has(order.orderId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['pendingOrders', index], message: 'DUPLICATE_ORDER' });
    }
    orders.add(order.orderId);
  });
});

export const assignmentSchema = z.object({
  sourceSnapshotId: idSchema,
  allocations: z.array(z.object({
    sliceId: idSchema,
    holdingId: idSchema,
    accountId: idSchema,
    basketId: idSchema,
    strategyKey: strategySchema,
    allocatedQuantity: decimalSchema,
    expectedHoldingVersion: versionSchema,
    sourceRef: referenceSchema,
  }).strict()),
  reason: referenceSchema,
}).strict().superRefine((assignment, context) => {
  const slices = new Set<string>();
  assignment.allocations.forEach((slice, index) => {
    if (slices.has(slice.sliceId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['allocations', index], message: 'DUPLICATE_SLICE' });
    }
    slices.add(slice.sliceId);
  });
});

const percentSchema = z.number().finite().min(0).max(100);

function sumIsHundred(values: number[]): boolean {
  if (values.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) return false;
  // Compare the decimal values exactly, without floating-point addition tolerance.
  const parts = values.map((value) => {
    const [mantissa, exponent = '0'] = value.toString().split('e');
    const [whole, fraction = ''] = mantissa.split('.');
    return { coefficient: BigInt(whole + fraction), scale: fraction.length - Number(exponent) };
  });
  const scale = Math.max(0, ...parts.map((part) => part.scale));
  return parts.reduce((sum, part) => sum + part.coefficient * 10n ** BigInt(scale - part.scale), 0n)
    === 100n * 10n ** BigInt(scale);
}

const weightsSchema = z.object({
  cash: percentSchema,
  gold: percentSchema,
  bond: percentSchema,
  equity: percentSchema,
}).strict().refine((weights) => sumIsHundred(Object.values(weights)), 'POLICY_WEIGHTS_MUST_SUM_TO_100');

export const policySchema = z.object({
  policyId: idSchema,
  policyVersion: versionSchema,
  policyHash: hashSchema,
  accountId: idSchema,
  basketId: idSchema,
  strategyKey: strategySchema,
  releaseId: idSchema,
  activeStageId: idSchema.nullable(),
  constraints: z.object({
    weights: weightsSchema.nullable(),
    terminalWeights: weightsSchema.nullable(),
    driftThresholdPercentagePoints: percentSchema,
    maxSingleAmount: decimalSchema,
    maxBatchAmount: decimalSchema,
    cashCapacity: decimalSchema,
    maxLossPercent: percentSchema,
    instrumentCaps: z.array(z.object({
      instrumentId: idSchema,
      maxWeightPercent: percentSchema,
    }).strict()),
    frequency: idSchema,
    ruleSha256: hashSchema,
    registrySha256: hashSchema.nullable(),
  }).strict(),
  activatedAt: dateTimeSchema.nullable(),
  humanReceiptRef: referenceSchema.nullable(),
}).strict().superRefine((policy, context) => {
  if (policy.strategyKey === 'industry_etf_rotation_cn' && policy.constraints.registrySha256 === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['constraints', 'registrySha256'], message: 'ETF_REGISTRY_REQUIRED' });
  }
  if (policy.strategyKey === 'permanent_portfolio'
    && (policy.constraints.weights === null || policy.constraints.terminalWeights === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['constraints'], message: 'POLICY_WEIGHTS_REQUIRED' });
  }
  if (policy.activatedAt !== null && policy.humanReceiptRef === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['humanReceiptRef'], message: 'POLICY_NOT_CONFIRMED' });
  }
  if (policy.activatedAt !== null && policy.strategyKey === 'permanent_portfolio' && policy.activeStageId === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['activeStageId'], message: 'ACTIVE_STAGE_REQUIRED' });
  }
  const instruments = new Set<string>();
  policy.constraints.instrumentCaps.forEach((cap, index) => {
    if (instruments.has(cap.instrumentId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['constraints', 'instrumentCaps', index], message: 'DUPLICATE_INSTRUMENT_CAP' });
    }
    instruments.add(cap.instrumentId);
  });
});

export const mutationSchema = z.object({
  accountId: idSchema,
  action: z.enum([
    'previewFacts', 'confirmFacts', 'previewPolicy', 'activatePolicy',
    'previewAssignment', 'confirmAssignment', 'startRun', 'cancelRun',
    'decidePlan', 'previewExecution', 'confirmExecution',
  ]),
  payload: z.unknown(),
  payloadSha256: hashSchema,
  idempotencyKey: idSchema,
  expectedSnapshotVersion: expectedVersionSchema,
  expectedPolicyVersion: expectedVersionSchema,
  expectedSliceVersion: expectedVersionSchema,
  confirmation: confirmationSchema.nullable(),
}).strict().superRefine((mutation, context) => {
  // z.unknown() otherwise also accepts an omitted property in Zod v3.
  if (!Object.hasOwn(mutation, 'payload') || mutation.payload === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['payload'], message: 'PAYLOAD_REQUIRED' });
  }
});

export type Snapshot = z.infer<typeof snapshotSchema>;
export type Policy = z.infer<typeof policySchema>;
export type Assignment = z.infer<typeof assignmentSchema>;
export type Mutation = z.infer<typeof mutationSchema>;

const v2Fields = {
  schemaVersion: z.literal('fams.account-command.v2'), accountId: idSchema,
  payload: z.unknown(), payloadSha256: hashSchema, idempotencyKey: idSchema,
  expectedSnapshotVersion: expectedVersionSchema, expectedSliceVersion: expectedVersionSchema,
  confirmation: confirmationSchema.nullable(),
};
export const explicitInstanceId = z.union([idSchema, z.string().regex(/^legacy:[a-f0-9]{24}$/)]);
export const mutationV2Schema = z.union([
  z.object({ ...v2Fields, action: z.enum(['previewFacts', 'confirmFacts', 'previewCandidates', 'confirmCandidates', 'previewValuation', 'confirmValuation', 'previewAssignment', 'confirmAssignment','expireReservations',
    'previewRoles','confirmRoles','previewPerformanceSeries','confirmPerformanceSeries','previewCoordinatedPlan','confirmCoordinatedPlan','previewExecution','confirmExecution',
    'previewTransitionPolicy','confirmTransitionPolicy','previewTransitionPlan','decideTransitionPlan',
    'previewTransitionReconciliation','confirmTransitionReconciliation']) }).strict(),
  z.object({ ...v2Fields, action: z.enum(['previewPolicy', 'activatePolicy', 'startRun', 'cancelRun', 'decidePlan', 'previewExecution', 'confirmExecution']),
    instanceId: explicitInstanceId, expectedInstancePolicyVersion: z.number().int().safe().nonnegative() }).strict(),
]).superRefine((mutation, context) => {
  if (!Object.hasOwn(mutation, 'payload') || mutation.payload === undefined)
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['payload'], message: 'PAYLOAD_REQUIRED' });
});
export type MutationV2 = z.infer<typeof mutationV2Schema>;
