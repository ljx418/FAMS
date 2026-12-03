/** Shared structural types for counterfactual selection and the accepted Gate 6 replay. */
export interface ResearchReplaySelectionRow {
  decisionAt: string;
  symbol: string;
  targetWeight: number;
  rank: number;
  industryCode: string;
  scoreVector: Record<string, unknown>;
}

export interface ResearchReplayClassificationRow {
  decisionAt: string;
  symbol: string;
  terminalState: string;
  availableAtMax: string;
  reasons: Array<{ fieldId: string; eligibility: string; evidenceState: string; reasonCode: string }>;
}
