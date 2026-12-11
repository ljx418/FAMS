import { createHash } from 'node:crypto';

import {
  STAGE7B_BOOTSTRAP,
  type NullableStatistic,
  Stage7bError,
} from './contracts.js';

const SQRT_252 = Math.sqrt(252);
const EULER_GAMMA = 0.5772156649;

function finite(values: readonly number[]): void {
  if (values.some((value) => !Number.isFinite(value))) {
    throw new Stage7bError('STAGE7B_STATISTIC_NOT_COMPUTABLE', 'the series contains a non-finite value');
  }
}

export function mean(values: readonly number[]): number | null {
  finite(values);
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function sampleVariance(values: readonly number[]): number | null {
  finite(values);
  if (values.length < 2) return null;
  const average = mean(values)!;
  return values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
}

export function ordinarySharpe(returns: readonly number[]): NullableStatistic {
  if (returns.length < 252) return { value: null, reason: 'INSUFFICIENT_OBSERVATIONS' };
  if (returns.every((value) => value === returns[0])) return { value: null, reason: 'ZERO_VARIANCE' };
  const variance = sampleVariance(returns);
  if (variance === null || variance <= 0) return { value: null, reason: 'ZERO_VARIANCE' };
  return { value: mean(returns)! / Math.sqrt(variance) * SQRT_252, reason: null };
}

export function neweyWestSharpe(returns: readonly number[]): NullableStatistic & { lag: number; longRunVariance: number | null } {
  finite(returns);
  if (returns.length < 252) return { value: null, reason: 'INSUFFICIENT_OBSERVATIONS', lag: 0, longRunVariance: null };
  const n = returns.length;
  const average = mean(returns)!;
  const lag = Math.min(n - 1, Math.floor(4 * (n / 100) ** (2 / 9)));
  const gamma = (k: number): number => {
    let sum = 0;
    for (let t = k; t < n; t += 1) sum += (returns[t]! - average) * (returns[t - k]! - average);
    return sum / n;
  };
  let lrv = gamma(0);
  for (let k = 1; k <= lag; k += 1) lrv += 2 * (1 - k / (lag + 1)) * gamma(k);
  if (!Number.isFinite(lrv) || lrv <= 0) {
    return { value: null, reason: 'NON_POSITIVE_LONG_RUN_VARIANCE', lag, longRunVariance: lrv };
  }
  return { value: average / Math.sqrt(lrv) * SQRT_252, reason: null, lag, longRunVariance: lrv };
}

function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

/** Acklam inverse-normal approximation; deterministic and sufficient for the frozen DSR formula. */
export function inverseNormalCdf(p: number): number {
  if (!(p > 0 && p < 1)) throw new Stage7bError('STAGE7B_STATISTIC_NOT_COMPUTABLE', 'normal quantile probability must be inside (0,1)', { p });
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - low) return -inverseNormalCdf(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

export interface SharpeMoments {
  dailySharpe: number;
  skewness: number;
  pearsonKurtosis: number;
  observations: number;
}

export function sharpeMoments(returns: readonly number[]): SharpeMoments | null {
  finite(returns);
  if (returns.length < 2) return null;
  const average = mean(returns)!;
  const centered = returns.map((value) => value - average);
  const m2 = centered.reduce((sum, value) => sum + value ** 2, 0) / returns.length;
  if (!(m2 > 0)) return null;
  const m3 = centered.reduce((sum, value) => sum + value ** 3, 0) / returns.length;
  const m4 = centered.reduce((sum, value) => sum + value ** 4, 0) / returns.length;
  return { dailySharpe: average / Math.sqrt(m2), skewness: m3 / m2 ** 1.5, pearsonKurtosis: m4 / m2 ** 2, observations: returns.length };
}

export function probabilisticSharpeRatio(moments: SharpeMoments, benchmarkDailySharpe = 0): NullableStatistic {
  const denominatorSquared = 1 - moments.skewness * moments.dailySharpe + (moments.pearsonKurtosis - 1) * moments.dailySharpe ** 2 / 4;
  if (!Number.isFinite(denominatorSquared) || denominatorSquared <= 0) {
    return { value: null, reason: 'INVALID_SHARPE_MOMENT_DENOMINATOR' };
  }
  const z = (moments.dailySharpe - benchmarkDailySharpe) * Math.sqrt(moments.observations - 1) / Math.sqrt(denominatorSquared);
  return { value: normalCdf(z), reason: null };
}

export function deflatedSharpeRatio(input: {
  familyDailySharpes: readonly (number | null)[];
  candidateMoments: SharpeMoments;
  trials: number;
}): NullableStatistic & { benchmarkDailySharpe: number | null } {
  if (input.familyDailySharpes.length !== input.trials || input.familyDailySharpes.some((value) => value === null)) {
    return { value: null, reason: 'INCOMPLETE_TRIAL_FAMILY', benchmarkDailySharpe: null };
  }
  if (input.trials < 2) return { value: null, reason: 'INVALID_TRIAL_COUNT', benchmarkDailySharpe: null };
  const values = input.familyDailySharpes as number[];
  const variance = sampleVariance(values);
  if (variance === null || !Number.isFinite(variance) || variance < 0) {
    return { value: null, reason: 'INVALID_TRIAL_VARIANCE', benchmarkDailySharpe: null };
  }
  const benchmark = Math.sqrt(variance) * ((1 - EULER_GAMMA) * inverseNormalCdf(1 - 1 / input.trials)
    + EULER_GAMMA * inverseNormalCdf(1 - 1 / (input.trials * Math.E)));
  const result = probabilisticSharpeRatio(input.candidateMoments, benchmark);
  return { ...result, benchmarkDailySharpe: benchmark };
}

function splitmix64(seed: bigint): () => bigint {
  let state = BigInt.asUintN(64, seed);
  return () => {
    state = BigInt.asUintN(64, state + 0x9e3779b97f4a7c15n);
    let z = state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return BigInt.asUintN(64, z ^ (z >> 31n));
  };
}

function rotl(x: bigint, k: bigint): bigint {
  return BigInt.asUintN(64, (x << k) | (x >> (64n - k)));
}

export function xoshiro256StarStar(seed: number): () => number {
  const mix = splitmix64(BigInt(seed));
  const state = [mix(), mix(), mix(), mix()];
  return () => {
    const result = BigInt.asUintN(64, rotl(BigInt.asUintN(64, state[1]! * 5n), 7n) * 9n);
    const t = BigInt.asUintN(64, state[1]! << 17n);
    state[2] = BigInt.asUintN(64, state[2]! ^ state[0]!);
    state[3] = BigInt.asUintN(64, state[3]! ^ state[1]!);
    state[1] = BigInt.asUintN(64, state[1]! ^ state[2]!);
    state[0] = BigInt.asUintN(64, state[0]! ^ state[3]!);
    state[2] = BigInt.asUintN(64, state[2]! ^ t);
    state[3] = rotl(state[3]!, 45n);
    return Number(result >> 11n) / 9007199254740992;
  };
}

export function r7Quantile(sortedValues: readonly number[], p: number): number | null {
  finite(sortedValues);
  if (sortedValues.length === 0) return null;
  const h = (sortedValues.length - 1) * p + 1;
  const j = Math.floor(h);
  const g = h - j;
  const lower = sortedValues[Math.max(0, j - 1)]!;
  const upper = sortedValues[Math.min(sortedValues.length - 1, j)]!;
  return lower + g * (upper - lower);
}

export interface BootstrapResult {
  lower: number | null;
  upper: number | null;
  validReplicates: number;
  invalidReplicates: number;
  reason: string | null;
  indicesHash: string;
}

export function movingBlockBootstrap(input: {
  returns: readonly number[];
  statistic: (sample: readonly number[]) => number | null;
}): BootstrapResult {
  finite(input.returns);
  if (input.returns.length === 0) return { lower: null, upper: null, validReplicates: 0, invalidReplicates: STAGE7B_BOOTSTRAP.replicates, reason: 'BOOTSTRAP_INSUFFICIENT_VALID_REPLICATES', indicesHash: createHash('sha256').update('').digest('hex') };
  const random = xoshiro256StarStar(STAGE7B_BOOTSTRAP.seed);
  const values: number[] = [];
  const hash = createHash('sha256');
  for (let replicate = 0; replicate < STAGE7B_BOOTSTRAP.replicates; replicate += 1) {
    const sample: number[] = [];
    while (sample.length < input.returns.length) {
      const start = Math.floor(random() * input.returns.length);
      hash.update(`${start},`);
      for (let offset = 0; offset < STAGE7B_BOOTSTRAP.blockLength && sample.length < input.returns.length; offset += 1) {
        sample.push(input.returns[(start + offset) % input.returns.length]!);
      }
    }
    const value = sample.some((item) => !Number.isFinite(item) || item <= -1) ? null : input.statistic(sample);
    if (value !== null && Number.isFinite(value)) values.push(value);
  }
  const validReplicates = values.length;
  const invalidReplicates = STAGE7B_BOOTSTRAP.replicates - validReplicates;
  if (validReplicates < STAGE7B_BOOTSTRAP.minimumValidReplicates) {
    return { lower: null, upper: null, validReplicates, invalidReplicates, reason: 'BOOTSTRAP_INSUFFICIENT_VALID_REPLICATES', indicesHash: hash.digest('hex') };
  }
  values.sort((a, b) => a - b);
  return {
    lower: r7Quantile(values, STAGE7B_BOOTSTRAP.lowerPercentile),
    upper: r7Quantile(values, STAGE7B_BOOTSTRAP.upperPercentile),
    validReplicates,
    invalidReplicates,
    reason: null,
    indicesHash: hash.digest('hex'),
  };
}

/** Paired block bootstrap: both arms use the exact same sampled indices. */
export function movingBlockBootstrapPaired(input: {
  left: readonly number[];
  right: readonly number[];
  statistic: (sample: readonly number[]) => number | null;
}): BootstrapResult {
  finite(input.left); finite(input.right);
  if (input.left.length !== input.right.length || input.left.length === 0) {
    return { lower: null, upper: null, validReplicates: 0, invalidReplicates: STAGE7B_BOOTSTRAP.replicates, reason: 'BOOTSTRAP_INSUFFICIENT_VALID_REPLICATES', indicesHash: createHash('sha256').update('').digest('hex') };
  }
  const random = xoshiro256StarStar(STAGE7B_BOOTSTRAP.seed);
  const values: number[] = [];
  const hash = createHash('sha256');
  for (let replicate = 0; replicate < STAGE7B_BOOTSTRAP.replicates; replicate += 1) {
    const left: number[] = []; const right: number[] = [];
    while (left.length < input.left.length) {
      const start = Math.floor(random() * input.left.length); hash.update(`${start},`);
      for (let offset = 0; offset < STAGE7B_BOOTSTRAP.blockLength && left.length < input.left.length; offset += 1) {
        const index = (start + offset) % input.left.length; left.push(input.left[index]!); right.push(input.right[index]!);
      }
    }
    const leftValue = input.statistic(left); const rightValue = input.statistic(right);
    if (leftValue !== null && rightValue !== null && Number.isFinite(leftValue) && Number.isFinite(rightValue)) values.push(leftValue - rightValue);
  }
  const validReplicates = values.length; const invalidReplicates = STAGE7B_BOOTSTRAP.replicates - validReplicates;
  if (validReplicates < STAGE7B_BOOTSTRAP.minimumValidReplicates) return { lower: null, upper: null, validReplicates, invalidReplicates, reason: 'BOOTSTRAP_INSUFFICIENT_VALID_REPLICATES', indicesHash: hash.digest('hex') };
  values.sort((a, b) => a - b);
  return { lower: r7Quantile(values, STAGE7B_BOOTSTRAP.lowerPercentile), upper: r7Quantile(values, STAGE7B_BOOTSTRAP.upperPercentile), validReplicates, invalidReplicates, reason: null, indicesHash: hash.digest('hex') };
}

