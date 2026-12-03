export const C1T_CAPS = Object.freeze({ name: 0.05, industry: 0.25, totalEquity: 0.70 });
export const C1T_ARM_ID = 'C1-T' as const;
export const C1T_RELEASE_IDENTITY = 'fc643e0ce7bfc6914ee456f008bce61bac241cca54ad0c610529952e7721c079';
export const C1T_SELECTOR_IDENTITY = '987fa0fd9ec87535240eb8c15a675bb4699a685b81cc135439cad5a8043c5617';

export class C1TShadowError extends Error {
  constructor(public readonly code: string, message: string) { super(`${code}: ${message}`); }
}

export type C1TCandidate = Readonly<{ symbol: string; industryCode: string; score: number; proposedWeight: number }>;
export type C1TPosition = Readonly<{ symbol: string; weight: number; reconciled: boolean }>;
export type C1TIntent = Readonly<{ symbol: string; action: 'review_buy' | 'review_sell' | 'hold'; currentWeight: number; targetWeight: number }>;
export type C1TPlanInput = Readonly<{
  decisionAt: string;
  releaseIdentity: string;
  selectorIdentity: string;
  candidates: readonly C1TCandidate[];
  positions: readonly C1TPosition[];
  b1History: readonly { date: string; close: number }[];
  marketCloseComplete: boolean;
}>;
export type C1TPlan = Readonly<{
  schemaVersion: 'dlv3.c1t-shadow-plan.v1';
  arm: typeof C1T_ARM_ID;
  decisionAt: string;
  releaseIdentity: string;
  selectorIdentity: string;
  technicalState: 'GREEN' | 'AMBER' | 'RED';
  technicalMultiplier: number;
  targets: readonly { symbol: string; industryCode: string; score: number; weight: number }[];
  intents: readonly C1TIntent[];
  cashWeight: number;
  reason: 'TARGETS_AVAILABLE' | 'NO_ELIGIBLE_CANDIDATE';
  canCreateOrder: false;
  brokerWriteAllowed: false;
  capitalAuthority: false;
  productionDatabaseAllowed: false;
  planHash: string;
}>;
