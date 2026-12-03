/** Preregistered account assumptions, never source facts or guaranteed return bounds. */
import { canonicalSha256 } from '../daily-control-v2/contracts.js';
export const REGISTERED_POLICY = {
  "version": "leader.modelled-account.v1",
  "classification": "MODEL_ASSUMPTION",
  "profiles": [
    {
      "id": "M0",
      "role": "REFERENCE",
      "fractionAllocation": "FLOOR_COMPONENTS",
      "unknownShareCharge": "ALL_NEW_SHARES_20_FEN",
      "unknownPayLagSessions": 1
    },
    {
      "id": "M1",
      "role": "FRACTION_SENSITIVITY",
      "fractionAllocation": "CEIL_COMPONENTS",
      "unknownShareCharge": "ALL_NEW_SHARES_20_FEN",
      "unknownPayLagSessions": 1
    },
    {
      "id": "M2",
      "role": "TAX_AND_DELAY_SENSITIVITY",
      "fractionAllocation": "FLOOR_COMPONENTS",
      "unknownShareCharge": "BONUS_ONLY_20_FEN",
      "unknownPayLagSessions": 5
    }
  ],
  "common": {
    "cashDividendTaxModel": "INHERITED_20PCT_DIAGNOSTIC",
    "cashAvailableSessionsAfterPay": 1,
    "shareChargeRecognition": "EX_OPEN",
    "unknownShareChargeDebit": "EX_OPEN",
    "sourceFactsTakePrecedence": true,
    "strictOutcomeBoundsClaimed": false,
    "performanceSelectsProfile": false,
    "underlyingStrategyChanged": false,
    "legacyBookingAllowed": false
  },
  "limits": {
    "conditionalEconomicProfiles": 3,
    "activeEconomicSlots": 0,
    "priorEconomicConsumed": 10,
    "oldStrictConditionalSlotDormant": 1,
    "newAlphaCandidates": 0,
    "networkRequestsAllowed": 0,
    "newIndexAllowed": 0
  }
} as const;
export type ModelPolicy = typeof REGISTERED_POLICY;
export type Profile = ModelPolicy['profiles'][number];
export function need(value: unknown, reason: string): asserts value { if (!value) throw new Error(reason); }
export function freezeTree<T>(value: T): T {
 if (value && typeof value === 'object') { for (const child of Object.values(value)) freezeTree(child); Object.freeze(value); }
 return value;
}
export function policyHash(): string { return canonicalSha256(REGISTERED_POLICY); }
export function loadPolicy(raw: unknown, externalHash: string): ModelPolicy {
 need(/^[a-f0-9]{64}$/.test(externalHash) && canonicalSha256(raw) === externalHash && externalHash === policyHash(), 'REGISTERED_POLICY_OR_EXTERNAL_HASH_MISMATCH');
 return freezeTree(structuredClone(REGISTERED_POLICY));
}
export function selectProfile(policy: ModelPolicy, id: string): Profile {
 need(canonicalSha256(policy) === policyHash(), 'UNREGISTERED_POLICY');
 const profile = policy.profiles.find(p => p.id === id); need(profile, 'UNREGISTERED_PROFILE'); return profile;
}
freezeTree(REGISTERED_POLICY);
