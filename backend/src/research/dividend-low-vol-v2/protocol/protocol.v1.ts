/**
 * protocol.v1.json TS-side loader & validator.
 * Refuses illegal weights / fees / dates.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export interface ProtocolV1 {
  schemaVersion: string;
  frozenAt: string;
  frozenBy: string;
  coreSatellite: {
    coreRatios: Record<'H0' | 'H1' | 'H2' | 'H3', number[]>;
    satelliteRules: {
      type: 'bollingerPercentB';
      lookback: number;
      standardDeviations: number;
      buyThreshold: number;
      sellThreshold: number;
      executionTiming: 'next_open_after_signal_close';
      forbidSameBarExecution: true;
      forbidLookAheadRead: true;
      noExecutionOnHaltOrLimit: true;
      maxUnfilledDelayBars: number;
    };
  };
  costModel: {
    commission: { formula: string; feeRateBps: number; minCommissionCny: number; appliesTo: Array<'buy' | 'sell'> };
    stampDuty: {
      appliesTo: Array<'buy' | 'sell'>;
      assetClassSpecific: Record<string, { rateBps: number }>;
      fallbackRateBps: number;
    };
    rightsIssuePolicy: { stage2Behavior: 'fail_closed'; note: string };
    liquidationPolicy: { default: 'MTM_no_liquidation'; explicitFlag: string };
    slippageBps: { baseline: number; stressLevels: number[] };
  };
  lotConstraints: Record<string, { lotSize: number; rounding: 'down' | 'up' | 'nearest' }>;
  dataModeConstraints: Record<string, unknown>;
  dividendTaxPolicy: { stage1Status: string; defaultForSyntheticFixture: Record<string, { ratePct: number; holdingPeriodBucket: string }> };
  preRegisteredAcceptanceThresholds: unknown;
  forbiddenBehaviors: string[];
}

function fail(msg: string): never {
  throw new Error(`protocol.v1 invalid: ${msg}`);
}

export function validateProtocol(p: unknown): asserts p is ProtocolV1 {
  if (!p || typeof p !== 'object') fail('not an object');
  const pp = p as ProtocolV1;
  if (pp.schemaVersion !== 'dividend-low-vol-research-protocol.v1') fail(`schemaVersion mismatch: ${pp.schemaVersion}`);
  // coreRatios sanity
  for (const h of ['H0', 'H1', 'H2', 'H3'] as const) {
    const arr = pp.coreSatellite.coreRatios[h];
    if (!Array.isArray(arr) || arr.length !== 1) fail(`coreRatios.${h} must be a 1-element array`);
    const v = arr[0];
    if (typeof v !== 'number' || v <= 0 || v > 1) fail(`coreRatios.${h}[0] must be in (0,1]`);
  }
  // bollinger sanity
  const br = pp.coreSatellite.satelliteRules;
  if (br.lookback < 2) fail('lookback must be >= 2');
  if (br.standardDeviations <= 0) fail('standardDeviations must be > 0');
  if (br.buyThreshold < 0 || br.buyThreshold > 1) fail('buyThreshold out of [0,1]');
  if (br.sellThreshold < 0 || br.sellThreshold > 1) fail('sellThreshold out of [0,1]');
  if (br.buyThreshold >= br.sellThreshold) fail('buyThreshold must be < sellThreshold');
  if (br.maxUnfilledDelayBars < 0) fail('maxUnfilledDelayBars must be >= 0');
  // cost sanity
  if (pp.costModel.commission.feeRateBps < 0 || pp.costModel.commission.feeRateBps > 1000) fail('feeRateBps out of [0,1000]');
  if (pp.costModel.commission.minCommissionCny < 0) fail('minCommissionCny must be >= 0');
  // slippage baseline must be one of stress levels
  if (!pp.costModel.slippageBps.stressLevels.includes(pp.costModel.slippageBps.baseline)) {
    fail('slippageBps.baseline not in stressLevels');
  }
  if (pp.costModel.slippageBps.stressLevels.some((b) => b < 0)) fail('slippageBps.stressLevels must be non-negative');
  // rights issue policy: Stage 2 must be fail_closed
  if (!pp.costModel.rightsIssuePolicy) fail('rightsIssuePolicy required');
  if (pp.costModel.rightsIssuePolicy.stage2Behavior !== 'fail_closed') fail('rightsIssuePolicy.stage2Behavior must be fail_closed');
  // liquidation policy: default must be MTM_no_liquidation
  if (!pp.costModel.liquidationPolicy) fail('liquidationPolicy required');
  if (pp.costModel.liquidationPolicy.default !== 'MTM_no_liquidation') fail('liquidationPolicy.default must be MTM_no_liquidation');
  // tax policy gates
  if (pp.dividendTaxPolicy.stage1Status !== 'unverified_pending_primary_source') {
    fail('dividendTaxPolicy.stage1Status must be unverified_pending_primary_source');
  }
  // forbidden behaviors list present (empty allowed; spec mandates the list)
  if (!Array.isArray(pp.forbiddenBehaviors)) fail('forbiddenBehaviors must be array');
}

let cached: ProtocolV1 | null = null;

export function loadProtocolFromDisk(): ProtocolV1 {
  if (cached) return cached;
  // Resolve relative to the module location
  const here = dirname(fileURLToPath(import.meta.url));
  const path = join(here, 'protocol.v1.json');
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  validateProtocol(raw);
  cached = raw;
  return cached;
}

export function loadProtocolFromObject(p: unknown): ProtocolV1 {
  validateProtocol(p);
  return p;
}