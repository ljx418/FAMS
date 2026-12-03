/**
 * DLV3 feature flags. Default OFF. CLI / verify scripts opt in explicitly.
 *
 * The v3 module MUST NOT register as a trade candidate or talk to the broker
 * gateway while these flags are false. P1+ runtime checks should fail closed
 * if the flags are not set.
 */

export interface Dlv3FeatureFlags {
  researchAllowed: boolean;
  dataProbeAllowed: boolean;
  backtestAllowed: boolean;
  reportingAllowed: boolean;
  strategyRegistrationAllowed: boolean;
  brokerWriteAllowed: boolean;
  autoTradeAllowed: boolean;
}

const DEFAULT_FLAGS: Dlv3FeatureFlags = {
  researchAllowed: false,
  dataProbeAllowed: false,
  backtestAllowed: false,
  reportingAllowed: false,
  strategyRegistrationAllowed: false,
  brokerWriteAllowed: false,
  autoTradeAllowed: false,
};

let activeFlags: Dlv3FeatureFlags = { ...DEFAULT_FLAGS };

export function getDlv3FeatureFlags(): Dlv3FeatureFlags {
  return { ...activeFlags };
}

export function setDlv3FeatureFlags(next: Partial<Dlv3FeatureFlags>): void {
  // Promotion gate: even if a caller asks, strategyRegistration / brokerWrite / autoTrade
  // MUST remain false until the user approves P7. Refuse any attempt to enable them here.
  const merged: Dlv3FeatureFlags = {
    ...activeFlags,
    ...next,
    strategyRegistrationAllowed: false,
    brokerWriteAllowed: false,
    autoTradeAllowed: false,
  };
  activeFlags = merged;
}

export function resetDlv3FeatureFlags(): void {
  activeFlags = { ...DEFAULT_FLAGS };
}

export function isDlv3BacktestEnabled(): boolean {
  return activeFlags.researchAllowed && activeFlags.backtestAllowed;
}