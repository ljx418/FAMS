export const U2_FORWARD_CONTRACT_SHA256 = '55389ec379d34fbbd46d8837a7a194ad6abab4d35a1c933dd52000a446925baa';
export const U2_RESULT_SHA256 = 'f0cca745f75f142b96c1582bd51079fa3edbbbf869110543c87f6fdd2724839c';
export const U2_RULES = Object.freeze({ totalEquityCap: .60, nameCap: .03, industryCap: .15 });
export const U2_FORWARD_TERMINAL_STATES = ['U2_FORWARD_PREP_CANDIDATE_AWAITING_CODEX', 'U2_FORWARD_PREP_BLOCKED_DATA', 'U2_FORWARD_PREP_FAILED_CORRECTNESS', 'U2_FORWARD_PREP_CANCELLED'] as const;

export class U2ForwardError extends Error {
  constructor(public readonly code: string, message: string) { super(`${code}: ${message}`); }
}

export type U2Allocation = { symbol: string; industryCode: string; score: number; weight: number };
export type U2Target = { date: string; allocations: U2Allocation[] };

