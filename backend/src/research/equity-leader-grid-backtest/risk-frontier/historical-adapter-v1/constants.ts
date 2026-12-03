/**
 * ELG-PHASE41 — the frozen literals of the 4.1 historical adapter.
 *
 * This module belongs to the SHARED closure of the new date-rule model. It carries literal
 * identifiers, literal path anchors and literal enumerations ONLY. It carries no defaulting,
 * no normalization, no qualification, no proposal, no allocation, no fee, no rounding, no
 * lifecycle and no decision function.
 *
 * The path anchors are FIXED. A caller may not choose the checkpoint path, the activation
 * path, the expected digest or the engineering mode: the entry point of the model reads the
 * literal paths below and re-derives every digest from the physical bytes.
 */

/** The model identifier of the date-rule historical adapter. */
export const ELG_PHASE41_MODEL_ID = 'elg.phase41.historical-adapter.v1';

/** The schema identifier of the dataset manifest of the new model. */
export const ELG_PHASE41_MANIFEST_SCHEMA_ID = 'fams.elg.phase41.dataset-manifest.v1';

/** The schema identifier of the authority record of the new model. */
export const ELG_PHASE41_AUTHORITY_SCHEMA_ID = 'fams.elg.phase41.authority.v1';

/** The stage identity of this attempt. */
export const ELG_PHASE41_STAGE_ID = 'PHASE41-HISTORICAL-ADAPTER';

/** The attempt identity of this candidate. */
export const ELG_PHASE41_ATTEMPT = 'CODEX_FIX';

/** The implementation owner of this stage. */
export const ELG_PHASE41_IMPLEMENTATION_OWNER = 'Codex';

/** The repository root inside the research sandbox. It is the ONLY root the entry accepts. */
export const ELG_PHASE41_REPO_ROOT = '/repo';

/** The audit directory of the campaign, relative to the repository root. */
export const ELG_PHASE41_AUDIT_DIR_REPO_PATH =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux';

/** The lifecycle checkpoint, relative to the repository root. It is FIXED. */
export const ELG_PHASE41_CHECKPOINT_REPO_PATH = `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/CURRENT_STAGE_CHECKPOINT.md`;

/**
 * The R1 activation receipt, relative to the repository root. It is FIXED.
 *
 * The C0 receipt 670 is HISTORY. The current attempt is R1 and the lifecycle checkpoint
 * binds the R1 receipt 704.
 */
export const ELG_PHASE41_ACTIVATION_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/721_PHASE_4_1_CODEX_EXECUTION_RECOVERY_ACTIVATION.json`;

/** The frozen contract, relative to the repository root. */
export const ELG_PHASE41_CONTRACT_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/666_PHASE_4_1_HISTORICAL_ADAPTER_CONTRACT.md`;

/** The input manifest, relative to the repository root. */
export const ELG_PHASE41_INPUT_MANIFEST_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/667_PHASE_4_1_HISTORICAL_ADAPTER_INPUT_MANIFEST.json`;

/** The unique R1 prompt, relative to the repository root. */
export const ELG_PHASE41_PROMPT_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/720_PHASE_4_1_CODEX_EXECUTION_RECOVERY_BUDGET.md`;

/**
 * The consolidated C0 review, relative to the repository root.
 *
 * The review is the PREFLIGHT of the R1 activation: the R1 exists because of it.
 */
export const ELG_PHASE41_REVIEW_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/702_PHASE_4_1_C0_CONSOLIDATED_REVIEW.md`;

/** The independent read-only review of the C0, relative to the repository root. */
export const ELG_PHASE41_INDEPENDENT_REVIEW_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/701_PHASE_4_1_C0_INDEPENDENT_READONLY_REVIEW.md`;

/** The targeted review evidence of the C0, relative to the repository root. */
export const ELG_PHASE41_TARGETED_EVIDENCE_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/700_PHASE_4_1_C0_TARGETED_REVIEW_EVIDENCE.json`;

/**
 * The shared offline dispatcher compatibility policy, relative to the repository root.
 *
 * The policy is the ONE-TIME contract-gap amendment of this stage. The lifecycle checkpoint
 * pins its physical digest; the policy supplies the route-projection grammar.
 */
export const ELG_PHASE41_COMPATIBILITY_POLICY_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/684_PHASE_4_1_SHARED_LAUNCHER_COMPATIBILITY.json`;

/** The shared offline dispatcher contract amendment, relative to the repository root. */
export const ELG_PHASE41_AMENDMENT_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/685_PHASE_4_1_SHARED_LAUNCHER_CONTRACT_AMENDMENT.md`;

/** The activation of the shared offline dispatcher amendment, relative to the repository root. */
export const ELG_PHASE41_AMENDMENT_ACTIVATION_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/686_PHASE_4_1_SHARED_LAUNCHER_AMENDMENT_ACTIVATION.json`;

/** The external blocker decision of the formal data goal, relative to the repository root. */
export const ELG_PHASE41_BLOCKER_DECISION_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/662_PHASE_3_3_FULL_GOAL_EXTERNAL_BLOCKER_DECISION.json`;

/** The accepted industry document decision, relative to the repository root. */
export const ELG_PHASE41_INDUSTRY_DECISION_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/647_PHASE_3_3_INDUSTRY_VERSION_DOCUMENT_ACCEPTANCE.json`;

/** The accepted partial official roster acceptance, relative to the repository root. */
export const ELG_PHASE41_ROSTER_ACCEPTANCE_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/634_PHASE_3_3_PARTIAL_OFFICIAL_ROSTER_WINDOW_ACCEPTANCE.json`;

/** The frozen formal definitions of the 3.3 goal, relative to the repository root. */
export const ELG_PHASE41_FORMAL_DEFINITIONS_REPO_PATH =
  `${ELG_PHASE41_AUDIT_DIR_REPO_PATH}/281_PHASE_3_3_FORMAL_DEFINITIONS.json`;

/** The promoted read-only REAL inputs, relative to the repository root. */
export const ELG_PHASE41_REAL_INPUT_DIR_REPO_PATH =
  'backend/data/research/equity-leader-grid-backtest/inputs/PHASE41-HISTORY-20261112';

/** The absolute path of the promoted read-only REAL inputs inside the sandbox. */
export const ELG_PHASE41_REAL_INPUT_DIR_ABS = `${ELG_PHASE41_REPO_ROOT}/${ELG_PHASE41_REAL_INPUT_DIR_REPO_PATH}`;

/**
 * The ONLY engineering mode the C0 activation allows.
 *
 * The list is a literal of the code, NOT a caller-supplied allow-list. The activation receipt
 * additionally declares its own mode list and the entry point refuses unless the two agree.
 */
export const ELG_PHASE41_ALLOWED_MODES = Object.freeze(['SYNTHETIC_ENGINEERING'] as const);

/** The mode of the fixture-driven engineering pipeline. */
export const ELG_PHASE41_MODE_SYNTHETIC = 'SYNTHETIC_ENGINEERING';

/** The four frozen research arms. There is no fifth arm. */
export const ELG_PHASE41_ARM_IDS = Object.freeze([
  'ELG-R15-CONTROL',
  'ELG-C4-CONTROL',
  'ELG-C4-D3-ATR15',
  'ELG-C4-D4-ATR20',
] as const);

/** The two CONTROL arms. A control arm never carries a grid overlay. */
export const ELG_PHASE41_CONTROL_ARM_IDS = Object.freeze([
  'ELG-R15-CONTROL',
  'ELG-C4-CONTROL',
] as const);

/** The two GRID arms. */
export const ELG_PHASE41_GRID_ARM_IDS = Object.freeze([
  'ELG-C4-D3-ATR15',
  'ELG-C4-D4-ATR20',
] as const);

/** The cost slices of the campaign: the 5bp main line and the 20bp/50bp stress slices. */
export const ELG_PHASE41_COST_SLICE_IDS = Object.freeze(['5bp', '20bp', '50bp'] as const);

/** The cost slice of the main line. */
export const ELG_PHASE41_MAIN_COST_SLICE_ID = '5bp';

/** The depth profile of the new model. */
export const ELG_PHASE41_DEPTH_PROFILE_ID = 'BASE';

/** The duration policy of the new model. */
export const ELG_PHASE41_DURATION_POLICY_ID = 'OFF';

/** The opening cash of every arm, in fen: 100000 CNY. */
export const ELG_PHASE41_INITIAL_CASH_FEN = 10_000_000;

/**
 * The required data axes of the new model.
 *
 * The list is DERIVED from the frozen definitions of contract 281 and from the consumption of
 * the adapter. It is never a caller-supplied shortlist: a caller may not remove an axis.
 */
export const ELG_PHASE41_REQUIRED_AXES = Object.freeze([
  'PIT_PARENT_SET',
  'INDUSTRY_CLASSIFICATION',
  'QFQ_CLOSE',
  'RAW_CLOSE',
  'CONFIRMED_CALENDAR',
  'LISTING_STATUS',
  'ST_FLAG',
  'HALT_FLAG',
  'PRICE_LIMIT',
  'DATE_RULES',
  'CORPORATE_ACTIONS',
  'P0_SIGNAL',
  'B0_COMPARISON',
  'B1_COMPARISON',
] as const);

/**
 * The financial consumption set of the frozen definitions.
 *
 * It is EMPTY. The adapter may not consume a financial field, and the manifest may not
 * declare one.
 */
export const ELG_PHASE41_FINANCIAL_CONSUMPTION_FIELDS = Object.freeze([] as readonly string[]);

/** The exposure level of a synthetic engineering fixture. */
export const ELG_PHASE41_EXPOSURE_SYNTHETIC = 'SYNTHETIC_ENGINEERING';

/** The exposure level of a real, formally qualified package. */
export const ELG_PHASE41_EXPOSURE_REAL = 'REAL_FORMAL';

/** The session-axis identifier of the calendar. */
export const ELG_PHASE41_AXIS_SESSION = 'SESSION';

/** The event-axis identifier of the corporate actions. */
export const ELG_PHASE41_AXIS_EVENT = 'EVENT';

/** The maximum number of TS files the allowlist of contract 666 permits. */
export const ELG_PHASE41_MAX_TS_FILES = 60;
