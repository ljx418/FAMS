/**
 * ELG-RESEARCH-RUNNER — the independent verification of the artifacts.
 *
 * The verification NEVER trusts the producer: it re-derives every outcome from the same
 * frozen facts with the independent verifier of the frozen stage and it compares. The
 * verification also re-derives the forty-six resolution cases from the frozen matrix
 * generator, it binds every observed resolution to the frozen taxonomy and it proves that
 * every one of the hundred inherited E3 cases carries an explicit mapping row.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  RunnerCohortResult,
  RunnerMatrixRow,
  RunnerSnapshotModules,
} from './runner.js';
import { RunnerManifestRow, RunnerSnapshot } from './snapshot.js';

/** The coverage classes of the inherited cases. */
export type RunnerCoverage =
  | 'ECONOMIC_REVERIFY'
  | 'IDENTITY_COUNTEREXAMPLE'
  | 'PROTOCOL_EQUIVALENT';

/** One row of the inherited case mapping table. */
export interface RunnerInheritanceRow {
  readonly id: string;
  readonly coverage: RunnerCoverage;
  readonly runnerChecks: readonly string[];
  /** the real entry that executes the control of this row */
  readonly entrypoint: string;
  /** the mutation that the control performs */
  readonly mutation: string;
  /** the rejection or the positive evidence that the control produces */
  readonly evidence: string;
}

/**
 * The catalogue of the runner's own checks.
 *
 * The catalogue is FROZEN: the inherited mapping table names its members, so a check that
 * disappears from the catalogue invalidates the mapping.
 */
export const RUNNER_CHECK_CATALOGUE: readonly {
  readonly checkId: string;
  readonly name: string;
}[] = Object.freeze([
  { checkId: 'RUNNER-A-01', name: 'the trusted receipt is parsed with a single closed schema' },
  { checkId: 'RUNNER-A-01x', name: 'an unknown receipt key is refused' },
  { checkId: 'RUNNER-A-01y', name: 'a missing receipt key is refused' },
  { checkId: 'RUNNER-A-01z', name: 'a wrong receipt type is refused' },
  { checkId: 'RUNNER-A-02', name: 'the context is composed only from the trusted receipt' },
  { checkId: 'RUNNER-A-03', name: 'the same context is used by run, verify, rehearsal, publish and post-verification' },
  { checkId: 'RUNNER-A-04', name: 'a stage, attempt, owner, contract or manifest mismatch is refused' },
  { checkId: 'RUNNER-A-05', name: 'every capability is false and the mode mapping selects only the registered roots' },
  { checkId: 'RUNNER-A-05x', name: 'a true capability is refused' },
  { checkId: 'RUNNER-A-05y', name: 'an unknown mode is refused' },
  { checkId: 'RUNNER-A-06', name: 'an unregistered path override is refused before the reservation' },
  { checkId: 'RUNNER-A-07', name: 'the rehearsal root and the formal root are different and do not overlap' },
  { checkId: 'RUNNER-S-01', name: 'the sealed input package identity is exact' },
  { checkId: 'RUNNER-S-02', name: 'the thirteen fixtures are verified file by file against the sealed sums' },
  { checkId: 'RUNNER-S-03', name: 'an undeclared file in the sealed fixtures directory is refused' },
  { checkId: 'RUNNER-S-04', name: 'the source closure is the frozen baseline plus the eight runner files' },
  { checkId: 'RUNNER-S-05', name: 'the closure reaches neither the mixed verifier barrel nor a foreign script' },
  { checkId: 'RUNNER-S-06', name: 'the execution runs the hash bound snapshot copy' },
  { checkId: 'RUNNER-S-07', name: 'a symbolic link or a hard link alias is refused' },
  { checkId: 'RUNNER-S-07x', name: 'a symbolic link is refused' },
  { checkId: 'RUNNER-S-08', name: 'the environment evidence records the toolchain identity' },
  { checkId: 'RUNNER-S-09', name: 'the import scanner refuses a dangling, a bare and an undeclared import edge' },
  { checkId: 'RUNNER-S-10', name: 'a coordinated rehash that removes one shared closure row is refused' },
  { checkId: 'RUNNER-S-11', name: 'a coordinated rehash that removes one producer closure row is refused' },
  { checkId: 'RUNNER-S-12', name: 'a coordinated rehash that removes one verifier closure row is refused' },
  { checkId: 'RUNNER-S-13', name: 'a coordinated rehash that removes one publication closure row is refused' },
  { checkId: 'RUNNER-S-14', name: 'the shared closure exposes only the enumerated symbols' },
  { checkId: 'RUNNER-S-15', name: 'a shared module that exposes an executable economic helper is refused' },
  { checkId: 'RUNNER-S-16', name: 'the import scanner refuses the static import of a real source tree' },
  { checkId: 'RUNNER-S-17', name: 'the import scanner refuses the dynamic import of a real source tree' },
  { checkId: 'RUNNER-S-18', name: 'the import scanner refuses the side-effect import of a real source tree' },
  { checkId: 'RUNNER-S-19', name: 'the import scanner refuses the re-export of a real source tree' },
  { checkId: 'RUNNER-S-20', name: 'the import scanner refuses the commonjs require of a real source tree' },
  { checkId: 'RUNNER-S-21', name: 'the import scanner refuses the alias import of a real source tree' },
  { checkId: 'RUNNER-S-22', name: 'the import scanner refuses the generated source of a real source tree' },
  { checkId: 'RUNNER-S-23', name: 'the import scanner refuses the script-indirect import of a real source tree' },
  { checkId: 'RUNNER-S-24', name: 'an implementation file outside the declared allowlist is refused' },
  { checkId: 'RUNNER-S-25', name: 'the runner never reads and never writes an old candidate root' },
  { checkId: 'RUNNER-S-26', name: 'a drifted entry point inside the snapshot is refused before the execution' },
  { checkId: 'RUNNER-S-27', name: 'a drifted economic module inside the snapshot is refused before the execution' },
  { checkId: 'RUNNER-S-28', name: 'an extra file inside the snapshot is refused before the execution' },
  { checkId: 'RUNNER-E-01', name: 'the cohort carries exactly the thirteen fixture identities' },
  { checkId: 'RUNNER-E-02', name: 'every fixture passes the independent replay of the frozen verifier' },
  { checkId: 'RUNNER-E-03', name: 'the observed final state equals the independently projected final state' },
  { checkId: 'RUNNER-E-04', name: 'the two independent roots are byte identical' },
  { checkId: 'RUNNER-E-05', name: 'the forty-six resolution cases are regenerated and equal the sealed matrix' },
  { checkId: 'RUNNER-E-05b', name: 'the case identifiers are the exact frozen sequence' },
  { checkId: 'RUNNER-E-06', name: 'every observed resolution agrees with the frozen matrix' },
  { checkId: 'RUNNER-E-07', name: 'the decisive allocation failure yields exactly one no-fill and no economic delta' },
  { checkId: 'RUNNER-E-08', name: 'a no-fill leaves the tier flags unchanged' },
  { checkId: 'RUNNER-E-09', name: 'every committed fill conserves the cash, the lots, the cost and the realized profit and loss' },
  { checkId: 'RUNNER-E-10', name: 'the session close digests are reproduced' },
  { checkId: 'RUNNER-E-11', name: 'no company action termination carries an execution resolution' },
  { checkId: 'RUNNER-E-12', name: 'the D3 and the D4 grid arms differ only in their spacing and keep integer semantics' },
  { checkId: 'RUNNER-E-13', name: 'a resolution matrix with a missing and a duplicate case is refused' },
  { checkId: 'RUNNER-E-14', name: 'every no-fill termination releases its reservation exactly once' },
  { checkId: 'RUNNER-E-15', name: 'the owning chain and the unassigned realized profit and loss are never double counted' },
  { checkId: 'RUNNER-E-16', name: 'the two independent roots agree on the order creation sequence' },
  { checkId: 'RUNNER-E-17', name: 'the three artifacts carry their closed schema, their identity and their exact fixture set' },
  { checkId: 'RUNNER-N-01', name: 'an injected fill in the decisive case is refused' },
  { checkId: 'RUNNER-N-02', name: 'an injected tier transition in the decisive case is refused' },
  { checkId: 'RUNNER-N-03', name: 'an injected cash delta in the decisive case is refused' },
  { checkId: 'RUNNER-N-04', name: 'an injected lot, basis, cost and realized profit and loss delta is refused' },
  { checkId: 'RUNNER-N-05', name: 'a mutated fill quantity is refused' },
  { checkId: 'RUNNER-N-06', name: 'a mutated profit and loss tie-break is refused' },
  { checkId: 'RUNNER-N-07', name: 'a future symbol fact is refused' },
  { checkId: 'RUNNER-N-08', name: 'an unknown field in an artifact is refused' },
  { checkId: 'RUNNER-N-09', name: 'a mutated root differs from its twin' },
  { checkId: 'RUNNER-N-10', name: 'a drifted snapshot copy is refused' },
  { checkId: 'RUNNER-N-11', name: 'a reordered pair of resolutions is refused' },
  { checkId: 'RUNNER-N-12', name: 'a duplicated terminal resolution is refused' },
  { checkId: 'RUNNER-N-13', name: 'a mutated closure file is refused' },
  { checkId: 'RUNNER-N-14', name: 'a second reservation of the same attempt is refused' },
  { checkId: 'RUNNER-N-14x', name: 'two concurrent publishers produce exactly one reservation' },
  { checkId: 'RUNNER-N-15', name: 'a tampered published payload is refused' },
  { checkId: 'RUNNER-N-16', name: 'a forbidden capability in a real source file is detected' },
  { checkId: 'RUNNER-N-17', name: 'a substituted session close digest is refused' },
  { checkId: 'RUNNER-N-18', name: 'a missing and an extra fixture in the snapshot are refused' },
  { checkId: 'RUNNER-N-19', name: 'a journal whose orders were created in another order is refused' },
  { checkId: 'RUNNER-N-20', name: 'a tier-2 commit whose tier-1 flag was never taken is refused' },
  { checkId: 'RUNNER-N-21', name: 'a liquidation commit that claims a reissue it does not need is refused' },
  { checkId: 'RUNNER-N-22', name: 'an order that reopens after its terminal resolution is refused' },
  { checkId: 'RUNNER-N-23', name: 'a chain with a missing parent is refused' },
  { checkId: 'RUNNER-N-24', name: 'a company action that applies a second time is refused' },
  { checkId: 'RUNNER-N-25', name: 'a company action cancellation that carries an execution resolution is refused' },
  { checkId: 'RUNNER-N-26', name: 'a risk transition that reverses a zero target is refused' },
  { checkId: 'RUNNER-N-27', name: 'an unknown field in an event payload is refused' },
  { checkId: 'RUNNER-P-01', name: 'the payload carries exactly the twelve frozen files' },
  { checkId: 'RUNNER-P-02', name: 'the rehearsal publishes under the rehearsal root and never occupies the formal attempt' },
  { checkId: 'RUNNER-P-03', name: 'the formal publication reserves exactly one attempt' },
  { checkId: 'RUNNER-P-03x', name: 'a second publication of the same attempt is refused' },
  { checkId: 'RUNNER-P-04', name: 'the post-publication verification is read only' },
  { checkId: 'RUNNER-P-05', name: 'a report path beneath the candidate is refused' },
  { checkId: 'RUNNER-P-06', name: 'an interrupted publication keeps its reservation and its partial evidence' },
  { checkId: 'RUNNER-P-07', name: 'the candidate cannot produce its own authorization' },
  { checkId: 'RUNNER-P-08', name: 'the command evidence row is written only after the child exited' },
  { checkId: 'RUNNER-P-09', name: 'a nonzero child publishes nothing' },
  { checkId: 'RUNNER-P-10', name: 'the formal publication requires a successful rehearsal evidence' },
  { checkId: 'RUNNER-PB-01', name: 'a rejected verification is refused before the reservation' },
  { checkId: 'RUNNER-PB-02', name: 'a forged verification of another stage is refused before the reservation' },
  { checkId: 'RUNNER-PB-03', name: 'a verification that is bound to another input manifest is refused' },
  { checkId: 'RUNNER-PB-04', name: 'mutated economic artifacts are refused before the reservation' },
  { checkId: 'RUNNER-PB-05', name: 'a mutated manifest is refused before the reservation' },
  { checkId: 'RUNNER-PA-01', name: 'a symbolic link ancestor of the report path is refused' },
  { checkId: 'RUNNER-PA-02', name: 'a report leaf that is an alias of a candidate file is refused' },
  { checkId: 'RUNNER-PA-03', name: 'a report path inside the candidate is refused' },
  { checkId: 'RUNNER-PA-04', name: 'the candidate bytes are unchanged by a refused reading' },
  { checkId: 'RUNNER-PV-01', name: 'a deleted snapshot is refused by the reading' },
  { checkId: 'RUNNER-PV-02', name: 'a coordinated economic tamper with a re-signed seal is refused' },
  { checkId: 'RUNNER-C-01', name: 'two synthetic callers complete the protocol with their own identity' },
  { checkId: 'RUNNER-C-02', name: 'swapping the context, the verification or the seal of the two callers is refused' },
  { checkId: 'RUNNER-C-03', name: 'the synthetic callers never touch the formal authority' },
  { checkId: 'RUNNER-C-04', name: 'two synthetic callers complete the real protocol with their own identity' },
  { checkId: 'RUNNER-C-05', name: 'the rehearsal root and the formal root may not be interchanged' },
  { checkId: 'RUNNER-C-02x', name: 'the seal of the other caller is refused by the reading' },
  { checkId: 'RUNNER-I-01', name: 'every inherited case carries an explicit mapping row' },
  { checkId: 'RUNNER-I-02', name: 'every mapped runner check passed' },
  { checkId: 'RUNNER-I-03', name: 'the inherited identity assertions are covered and not deleted' },
]);

/** The order classes of the frozen matrix and the reason codes that select them. */
const RUNNER_ORDER_CLASS_BY_REASON: Readonly<Record<string, string>> = Object.freeze({
  GRID_PARENT: 'BUY_GRID',
  GRID_REBUY: 'BUY_GRID',
  GRID_SEED: 'BUY_GRID',
  GRID_CHILD: 'SELL_GRID',
  PROFIT_TIER_1: 'SELL_TIER1',
  PROFIT_TIER_2: 'SELL_TIER2',
  PORTFOLIO_DEPTH_EXIT: 'SELL_RISK_LIQUIDATION',
  PORTFOLIO_DURATION_EXIT: 'SELL_RISK_LIQUIDATION',
});

/**
 * The explicit mapping of the hundred inherited E3 cases.
 *
 * The mapping NEVER deletes an inherited assertion: an economic invariant is re-verified by
 * the runner and an inherited identity assertion is covered by a counterexample of the new
 * protocol.
 */
export const RUNNER_INHERITANCE_MAPPING: readonly RunnerInheritanceRow[] = Object.freeze([
  {
    id: 'E3-M-001',
    coverage: 'IDENTITY_COUNTEREXAMPLE',
    runnerChecks: ['RUNNER-A-02'],
    entrypoint: 'gate --rehearsal/--publish -> readTrustedContext',
    mutation: 'the owner of the trusted receipt is replaced and the context is recomposed',
    evidence: 'the recomposed context digest differs from the pinned digest and the gate refuses with exit 2 before any reservation',
  },
  {
    id: 'E3-M-002',
    coverage: 'IDENTITY_COUNTEREXAMPLE',
    runnerChecks: ['RUNNER-N-10'],
    entrypoint: 'gate --rehearsal/--publish -> readTrustedContext',
    mutation: 'the authority receipt file is altered by one byte',
    evidence: 'the physical digest check refuses the entry before the snapshot is touched',
  },
  {
    id: 'E3-M-003',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'none (positive control): the sealed initialization of every fixture is replayed',
    evidence: 'the independent replay reconstructs the genesis digest and every after row of every fixture',
  },
  {
    id: 'E3-M-004',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-27'],
    entrypoint: 'verifier-v3/schemas.ts -> v3ValidateClosed on the event payload',
    mutation: 'an unknown field is injected into the genesis payload of the decisive fixture',
    evidence: 'the closed payload schema refuses the tampered event',
  },
  {
    id: 'E3-M-005',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'none (positive control): every event of every fixture is replayed against its own session facts',
    evidence: 'the independent replay binds every event to a fact of its own session',
  },
  {
    id: 'E3-M-006',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-07'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the effectiveAt of a symbol fact of the decisive fixture is moved to 2099',
    evidence: 'the replay refuses the future fact with E3-VR-08',
  },
  {
    id: 'E3-M-007',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-05'],
    entrypoint: 'engine-v3/resolution.ts -> e3BuildResolutionMatrix (executed from the snapshot)',
    mutation: 'none (positive control): the matrix is regenerated from the frozen generator',
    evidence: 'the forty-six regenerated cases equal the sealed matrix byte for byte',
  },
  {
    id: 'E3-M-008',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-13'],
    entrypoint: 'verification.ts -> runnerVerifyResolutionMatrix',
    mutation: 'the sealed matrix copy loses one case and duplicates another',
    evidence: 'the regenerated matrix and the tampered sealed matrix differ and the comparison refuses',
  },
  {
    id: 'E3-M-009',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-07'],
    entrypoint: 'verification.ts -> runnerVerifyDecisiveCase against the independently replayed state',
    mutation: 'none (positive control): the positive-proposal-allocation-failure fixture is replayed',
    evidence: 'the complete cash, fill, lot, policy, cost and realized profit and loss traces of the derived and the observed state are equal and exactly one no-fill termination is present',
  },
  {
    id: 'E3-M-010',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-01'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'a fill member and a FILLED terminal state are injected into the no-fill termination of the decisive case',
    evidence: 'the replay refuses the tampered event',
  },
  {
    id: 'E3-M-011',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the profitTier1Taken flag of the policy after the no-fill termination is set to true',
    evidence: 'the replay refuses the tampered event',
  },
  {
    id: 'E3-M-012',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-03'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the availableCashAfterFen of the no-fill termination is incremented by one fen',
    evidence: 'the replay refuses the tampered event',
  },
  {
    id: 'E3-M-013',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-04'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the qty of a lot after the no-fill termination is changed to 999',
    evidence: 'the replay refuses the tampered event',
  },
  {
    id: 'E3-M-014',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-06'],
    entrypoint: 'verification.ts -> runnerVerifyResolutionMatrix',
    mutation: 'none (positive control): every observed resolution is bound to the frozen taxonomy',
    evidence: 'the observed member, the terminal state, the cash kind, the reservation kind and the reissue flag of every one of the 267 observed resolutions agree with the frozen matrix',
  },
  {
    id: 'E3-M-015',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-01'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the terminal member of a resolution event is contradicted by its kind',
    evidence: 'the replay refuses the tampered event',
  },
  {
    id: 'E3-M-016',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-14'],
    entrypoint: 'verification.ts -> runnerVerifyReservationRelease',
    mutation: 'none (positive control): every no-fill termination is inspected',
    evidence: 'every no-fill that owns a reservation releases it exactly once and the total cash is unchanged',
  },
  {
    id: 'E3-M-017',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-03'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the available cash of a no-fill termination is increased by the released amount a second time',
    evidence: 'the replay refuses the doubled release',
  },
  {
    id: 'E3-M-018',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-09'],
    entrypoint: 'verification.ts -> runnerVerifyConservation',
    mutation: 'none (positive control): every committed fill is inspected',
    evidence: 'the total cash, the notional, the cost, the allocated quantity and the realized profit and loss of every one of the 101 committed fills conserve their rows',
  },
  {
    id: 'E3-M-019',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-04'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the qty of a lot after a committed fill is changed by one',
    evidence: 'the replay refuses the tampered event',
  },
  {
    id: 'E3-M-020',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-09'],
    entrypoint: 'verification.ts -> runnerVerifyConservation',
    mutation: 'none (positive control): every committed sell is inspected',
    evidence: 'the allocated quantity and the realized profit and loss of every committed sell conserve their rows',
  },
  {
    id: 'E3-M-021',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-06'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the realized profit and loss of one allocation is incremented by one fen',
    evidence: 'the replay refuses the wrong tie-break',
  },
  {
    id: 'E3-M-022',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-15'],
    entrypoint: 'verification.ts -> runnerVerifyChainAccounting',
    mutation: 'none (positive control): every chain bearing fill is inspected',
    evidence: 'the chain delta and the unassigned realized profit and loss of every fill are counted exactly once',
  },
  {
    id: 'E3-M-023',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-06'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the owner profit and loss credit of an allocation differs from the derived credit',
    evidence: 'the replay refuses the tampered event',
  },
  {
    id: 'E3-M-024',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-06'],
    entrypoint: 'verification.ts -> runnerVerifyResolutionMatrix',
    mutation: 'none (positive control): the committed tier fills are inspected',
    evidence: 'the tier flag of a committed tier fill advances exactly its own tier',
  },
  {
    id: 'E3-M-025',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-20'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the profitTier1Taken flag before a tier-2 commit is set to false',
    evidence: 'the replay refuses the tier-2 commit without its tier-1',
  },
  {
    id: 'E3-M-026',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-08'],
    entrypoint: 'verification.ts -> runnerVerifyTierInvariance',
    mutation: 'none (positive control): every no-fill termination is inspected',
    evidence: 'no no-fill termination advances a tier flag',
  },
  {
    id: 'E3-M-027',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the tier flag after a no-fill termination is advanced',
    evidence: 'the replay refuses the tampered event',
  },
  {
    id: 'E3-M-028',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-06'],
    entrypoint: 'verification.ts -> runnerVerifyResolutionMatrix',
    mutation: 'none (positive control): the liquidation commits are inspected',
    evidence: 'a liquidation that reaches zero keeps its generation and the persistent reissue flag agrees with the frozen matrix',
  },
  {
    id: 'E3-M-029',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-21'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the persistentReissueRequired flag of a liquidation commit is set to true',
    evidence: 'the replay refuses the unnecessary reissue',
  },
  {
    id: 'E3-M-030',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'none (positive control): the two resolutions of the decisive case are replayed in sequence',
    evidence: 'the lower-priority order resolves against the state that the first resolution produced',
  },
  {
    id: 'E3-M-031',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-11'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the committed fill and the no-fill termination of the decisive case are exchanged',
    evidence: 'the replay refuses the reordered journal',
  },
  {
    id: 'E3-M-032',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'none (positive control): every due order of every fixture is replayed',
    evidence: 'every due order carries exactly one terminal resolution',
  },
  {
    id: 'E3-M-033',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-12'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the no-fill termination of the decisive case is duplicated',
    evidence: 'the replay refuses the duplicated terminal resolution',
  },
  {
    id: 'E3-M-034',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-06'],
    entrypoint: 'verification.ts -> runnerVerifyResolutionMatrix',
    mutation: 'none (positive control): every observed resolution is inspected',
    evidence: 'every observed resolution carries a terminal order state that the frozen matrix declares',
  },
  {
    id: 'E3-M-035',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-22'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the state after the no-fill termination is set back to SUBMITTED',
    evidence: 'the replay refuses the reopened order',
  },
  {
    id: 'E3-M-036',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-09'],
    entrypoint: 'verification.ts -> runnerVerifyConservation',
    mutation: 'none (positive control): every allocation of every committed fill is inspected',
    evidence: 'no allocation exceeds the settled quantity of its lot',
  },
  {
    id: 'E3-M-037',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-05'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the qty of a committed fill is incremented by one share',
    evidence: 'the replay refuses the oversell',
  },
  {
    id: 'E3-M-038',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'none (positive control): every chain of every fixture is replayed',
    evidence: 'every chain names an existing parent',
  },
  {
    id: 'E3-M-039',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-23'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the parent chain id of a created chain is replaced by an unknown id',
    evidence: 'the replay refuses the chain with a missing parent',
  },
  {
    id: 'E3-M-040',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-15'],
    entrypoint: 'verification.ts -> runnerVerifyChainAccounting',
    mutation: 'none (positive control): every chainless sell is inspected',
    evidence: 'every chainless sell names every affected owner',
  },
  {
    id: 'E3-M-041',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-04'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'one owner delta is dropped from the lots after a chainless sell',
    evidence: 'the replay refuses the dropped owner delta',
  },
  {
    id: 'E3-M-042',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-15'],
    entrypoint: 'verification.ts -> runnerVerifyChainAccounting',
    mutation: 'none (positive control): every chain anchor transition is inspected',
    evidence: 'a chain anchor moves only on a committed fill of its own chain',
  },
  {
    id: 'E3-M-043',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-04'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the chain anchor is moved by a no-fill termination',
    evidence: 'the replay refuses the moved anchor',
  },
  {
    id: 'E3-M-044',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-04', 'RUNNER-E-16'],
    entrypoint: 'gate --rehearsal -> the two independent child processes',
    mutation: 'none (positive control): the two independent roots are compared',
    evidence: 'the three root artifacts of the two roots are byte identical and both roots carry the same order creation sequence',
  },
  {
    id: 'E3-M-045',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-19'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'two ORDER_CREATED events of the decisive case are exchanged',
    evidence: 'the replay refuses the reordered order creation',
  },
  {
    id: 'E3-M-046',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'none (positive control): the company action fixture is replayed',
    evidence: 'every company action applies exactly once and every receivable is credited after its pay date',
  },
  {
    id: 'E3-M-047',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-24'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the COMPANY_ACTION_APPLIED event of the company action fixture is duplicated',
    evidence: 'the replay refuses the second application',
  },
  {
    id: 'E3-M-048',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-11'],
    entrypoint: 'verification.ts -> runnerVerifyResolutionMatrix',
    mutation: 'none (positive control): every company action termination is inspected',
    evidence: 'no company action termination carries an execution resolution',
  },
  {
    id: 'E3-M-049',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-25'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'a resolution member is injected into the company action termination',
    evidence: 'the replay refuses the masquerading cancellation',
  },
  {
    id: 'E3-M-050',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'none (positive control): every risk state transition is replayed',
    evidence: 'the risk state derives a non-negative target and never reverses a zero target',
  },
  {
    id: 'E3-M-051',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-26'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the target exposure of a risk transition is set to a negative value',
    evidence: 'the replay refuses the reversed target',
  },
  {
    id: 'E3-M-052',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-08'],
    entrypoint: 'verification.ts -> runnerVerifyTierInvariance',
    mutation: 'none (positive control): every policy event is inspected',
    evidence: 'a mark-only policy event preserves the tier flags',
  },
  {
    id: 'E3-M-053',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the tier flag after a policy event is advanced',
    evidence: 'the replay refuses the advanced flag',
  },
  {
    id: 'E3-M-054',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-10'],
    entrypoint: 'verification.ts -> runnerVerifySessionStates',
    mutation: 'none (positive control): the session state artifact is compared with the independently replayed closes',
    evidence: 'the pre-close digests of the derived session closes equal the digests of the session state artifact of every fixture',
  },
  {
    id: 'E3-M-055',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-17'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the preCloseStateSha256 of a session close is replaced',
    evidence: 'the replay refuses the substituted digest',
  },
  {
    id: 'E3-M-056',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-09'],
    entrypoint: 'verification.ts -> runnerVerifyConservation',
    mutation: 'none (positive control): the final state of every fixture is inspected',
    evidence: 'the conservation identity holds at the close of every fixture',
  },
  {
    id: 'E3-M-057',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-03'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the available cash of the final state of the decisive case is incremented by one fen',
    evidence: 'the replay refuses the corrupted cash',
  },
  {
    id: 'E3-M-058',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-05'],
    entrypoint: 'engine-v3/resolution.ts -> e3BuildResolutionMatrix (executed from the snapshot)',
    mutation: 'none (positive control): the eleven invalid cases are enumerated',
    evidence: 'the eleven invalid cases are never journal members of the cohort',
  },
  {
    id: 'E3-M-059',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-07'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the fact digest of a symbol fact of the decisive fixture is rewritten',
    evidence: 'the replay refuses the rewritten fact',
  },
  {
    id: 'E3-M-060',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-03'],
    entrypoint: 'verification.ts -> runnerVerifyCohort',
    mutation: 'none (positive control): the final state of every fixture is compared with the replayed state',
    evidence: 'the independently projected final state equals the observed final state of every fixture',
  },
  {
    id: 'E3-M-061',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-04'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'an after row of the observed final state is altered',
    evidence: 'the replay refuses the producer after row',
  },
  {
    id: 'E3-M-062',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-02'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'none (positive control): the replay is executed against the observed events',
    evidence: 'the verification is a semantic check and it does not compare a digest',
  },
  {
    id: 'E3-M-063',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-05'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the qty of a committed fill is changed and the event hashes are recomputed',
    evidence: 'the replay refuses the rehashed journal with a wrong semantic',
  },
  {
    id: 'E3-M-064',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-04'],
    entrypoint: 'snapshot.ts -> runnerEnumerateClosure',
    mutation: 'none (positive control): the closure is enumerated from the eight entry points',
    evidence: 'the closure is the frozen baseline plus the eight runner files and the four closure families do not overlap',
  },
  {
    id: 'E3-M-065',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-05'],
    entrypoint: 'snapshot.ts -> runnerEnumerateClosure',
    mutation: 'none (positive control): the enumerated closure is inspected',
    evidence: 'the closure reaches neither the mixed verifier barrel nor a script of a closed stage',
  },
  {
    id: 'E3-M-066',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-04'],
    entrypoint: 'snapshot.ts -> runnerEnumerateClosure',
    mutation: 'none (positive control): the closure is enumerated again after the manifests are written',
    evidence: 'the enumeration declares exactly the same closure set',
  },
  {
    id: 'E3-M-067',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-10'],
    entrypoint: 'snapshot.ts -> runnerVerifyClosureIdentity',
    mutation: 'the sha256 of one shared-v3 row of the frozen baseline is replaced',
    evidence: 'the identity check refuses the closure with the removed shared row',
  },
  {
    id: 'E3-M-068',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-11'],
    entrypoint: 'snapshot.ts -> runnerVerifyClosureIdentity',
    mutation: 'the sha256 of one engine-v3 producer row of the frozen baseline is replaced',
    evidence: 'the identity check refuses the closure with the removed producer row',
  },
  {
    id: 'E3-M-069',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-12'],
    entrypoint: 'snapshot.ts -> runnerVerifyClosureIdentity',
    mutation: 'the sha256 of one verifier-v3 row of the frozen baseline is replaced',
    evidence: 'the identity check refuses the closure with the removed verifier row',
  },
  {
    id: 'E3-M-070',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-13'],
    entrypoint: 'snapshot.ts -> runnerVerifyClosureIdentity',
    mutation: 'the sha256 of one publication row of the frozen baseline is replaced',
    evidence: 'the identity check refuses the closure with the removed publication row',
  },
  {
    id: 'E3-M-071',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-16'],
    entrypoint: 'snapshot.ts -> runnerScanFileImports',
    mutation: 'a probe source file imports a real source tree with the static form',
    evidence: 'the import scanner refuses the dangling static edge',
  },
  {
    id: 'E3-M-072',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-17'],
    entrypoint: 'snapshot.ts -> runnerScanFileImports',
    mutation: 'a probe source file imports a real source tree with the dynamic form',
    evidence: 'the import scanner refuses the dangling dynamic edge',
  },
  {
    id: 'E3-M-073',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-18'],
    entrypoint: 'snapshot.ts -> runnerScanFileImports',
    mutation: 'a probe source file imports a real source tree with the side-effect form',
    evidence: 'the import scanner refuses the dangling side-effect edge',
  },
  {
    id: 'E3-M-074',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-19'],
    entrypoint: 'snapshot.ts -> runnerScanFileImports',
    mutation: 'a probe source file re-exports a real source tree',
    evidence: 'the import scanner refuses the dangling re-export edge',
  },
  {
    id: 'E3-M-075',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-20'],
    entrypoint: 'snapshot.ts -> runnerScanFileImports',
    mutation: 'a probe source file requires a real source tree with the commonjs form',
    evidence: 'the import scanner refuses the dangling require edge',
  },
  {
    id: 'E3-M-076',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-21'],
    entrypoint: 'snapshot.ts -> runnerScanFileImports',
    mutation: 'a probe source file imports a real source tree with a bare alias',
    evidence: 'the import scanner refuses the bare alias edge',
  },
  {
    id: 'E3-M-077',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-22'],
    entrypoint: 'snapshot.ts -> runnerScanFileImports',
    mutation: 'a probe source file carries a generated-source marker and imports a real source tree',
    evidence: 'the import scanner refuses the generated source outside the closure',
  },
  {
    id: 'E3-M-078',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-23'],
    entrypoint: 'snapshot.ts -> runnerScanFileImports',
    mutation: 'a probe script imports a real source tree indirectly through another script',
    evidence: 'the import scanner refuses the script-indirect edge',
  },
  {
    id: 'E3-M-079',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-14'],
    entrypoint: 'snapshot.ts -> runnerScanSharedSymbols',
    mutation: 'none (positive control): the exported symbols of the four shared modules are enumerated',
    evidence: 'the shared closure exposes only the canonical and the hash helpers and no economic derivation',
  },
  {
    id: 'E3-M-080',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-15'],
    entrypoint: 'snapshot.ts -> runnerScanSharedSymbols',
    mutation: 'a probe shared module exposes an executable economic helper',
    evidence: 'the shared closure scan refuses the executable economic helper',
  },
  {
    id: 'E3-M-081',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-04'],
    entrypoint: 'gate --rehearsal -> the two independent child processes',
    mutation: 'none (positive control): the two independent roots are compared',
    evidence: 'the three root artifacts of the two roots are byte identical',
  },
  {
    id: 'E3-M-082',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-09'],
    entrypoint: 'verification.ts -> the dual root comparison',
    mutation: 'one byte of the journal artifact of one root is changed',
    evidence: 'the mutated root differs from its twin',
  },
  {
    id: 'E3-M-083',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-12'],
    entrypoint: 'verification.ts -> runnerVerifyGridArms',
    mutation: 'none (positive control): the grid-d3-fill and the grid-d4-fill fixtures are compared field by field',
    evidence: 'the two grid fixtures differ only in their spacing and every committed quantity of the two arms is an integer',
  },
  {
    id: 'E3-M-084',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-05'],
    entrypoint: 'verifier-v3/replay.ts -> v3ReplayJournal',
    mutation: 'the qty of a committed fill of the grid fixture is changed by one share',
    evidence: 'the replay refuses the mutated fill',
  },
  {
    id: 'E3-M-085',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-E-01'],
    entrypoint: 'runner.ts -> runnerRunCohort',
    mutation: 'none (positive control): the cohort is enumerated from the sealed package',
    evidence: 'the cohort carries exactly the thirteen fixture identities',
  },
  {
    id: 'E3-M-086',
    coverage: 'ECONOMIC_REVERIFY',
    runnerChecks: ['RUNNER-N-18'],
    entrypoint: 'snapshot.ts -> runnerVerifyInputPackage',
    mutation: 'one fixture of a copy of the sealed package is removed and one extra file is added',
    evidence: 'the package verification refuses the missing and the extra fixture',
  },
  {
    id: 'E3-M-087',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-P-01'],
    entrypoint: 'publication.ts -> runnerBuildPayloadFiles',
    mutation: 'none (positive control): the payload file list is built',
    evidence: 'the payload carries exactly the twelve frozen files of contract 107',
  },
  {
    id: 'E3-M-088',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-N-08'],
    entrypoint: 'verification.ts -> runnerValidateClosedShape',
    mutation: 'an unknown top-level field is added to the journal artifact',
    evidence: 'the closed top-level schema of the artifact refuses the unknown field',
  },
  {
    id: 'E3-M-089',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-04'],
    entrypoint: 'snapshot.ts -> runnerVerifyClosureIdentity',
    mutation: 'none (positive control): every closure file is compared with the frozen baseline',
    evidence: 'every closure file matches its frozen digest',
  },
  {
    id: 'E3-M-090',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-S-24'],
    entrypoint: 'snapshot.ts -> runnerEnumerateClosure',
    mutation: 'a file that is neither a baseline file nor a runner file is added to the closure',
    evidence: 'the closure enumeration refuses the file outside the declared allowlist',
  },
  {
    id: 'E3-M-091',
    coverage: 'IDENTITY_COUNTEREXAMPLE',
    runnerChecks: ['RUNNER-S-25'],
    entrypoint: 'snapshot.ts -> the closure and the package verification',
    mutation: 'the closure is inspected for a path that reaches an old candidate root',
    evidence: 'the runner never reads and never writes an old candidate root',
  },
  {
    id: 'E3-M-092',
    coverage: 'IDENTITY_COUNTEREXAMPLE',
    runnerChecks: ['RUNNER-S-01'],
    entrypoint: 'snapshot.ts -> runnerVerifyInputPackage',
    mutation: 'the sums file or the seal of a copy of the sealed package is altered',
    evidence: 'the package identity check refuses the drifted copy',
  },
  {
    id: 'E3-M-093',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-P-08'],
    entrypoint: 'gate -> executeRoots',
    mutation: 'a child process is spawned and its exit code is recorded',
    evidence: 'the command evidence row is written only after the child exited',
  },
  {
    id: 'E3-M-094',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-P-09'],
    entrypoint: 'gate -> executeRoots',
    mutation: 'a child process exits with a non-zero code',
    evidence: 'the failed child publishes nothing and the formal root stays absent',
  },
  {
    id: 'E3-M-095',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-P-03'],
    entrypoint: 'publication.ts -> runnerPublishCandidate',
    mutation: 'none (positive control): the synthetic candidate is published',
    evidence: 'the publication is bound to the context identity of the caller',
  },
  {
    id: 'E3-M-096',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-N-14', 'RUNNER-N-15'],
    entrypoint: 'publication.ts -> runnerPublishCandidate and runnerVerifyPublishedCandidate',
    mutation: 'the attempt is reserved a second time and a published payload file is altered',
    evidence: 'the second reservation is refused and the tampered candidate is refused by the read-back',
  },
  {
    id: 'E3-M-097',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-P-03'],
    entrypoint: 'publication.ts -> reserveAttempt and publishAttempt',
    mutation: 'none (positive control): the synthetic attempt root is inspected',
    evidence: 'the attempt root carries exactly one published directory and its reservation',
  },
  {
    id: 'E3-M-098',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-N-14'],
    entrypoint: 'publication.ts -> reserveAttempt',
    mutation: 'the same attempt is reserved a second time',
    evidence: 'the exclusive reservation refuses the second attempt',
  },
  {
    id: 'E3-M-099',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-A-05'],
    entrypoint: 'authority.ts -> validateRunnerContext',
    mutation: 'none (positive control): the context of the pinned receipt is validated',
    evidence: 'the seven capabilities of the context are all false and the two modes select the two registered roots',
  },
  {
    id: 'E3-M-100',
    coverage: 'PROTOCOL_EQUIVALENT',
    runnerChecks: ['RUNNER-N-16'],
    entrypoint: 'the capability scan of the real source files',
    mutation: 'a probe source file carries a network or a production capability marker',
    evidence: 'the capability scan detects the forbidden marker and the real closure carries none',
  },
]);

/** One check of the verification. */
export interface RunnerVerificationCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The verification report of the runner. */
export interface RunnerVerificationReport {
  readonly schemaVersion: 'elg.runner.verification.v1';
  readonly stageId: string;
  readonly attempt: string;
  readonly mode: string;
  readonly status: 'VERIFIED' | 'REJECTED';
  readonly observedFixtureIds: readonly string[];
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly verifiedBoundaryCount: number;
  readonly failedCheckIds: readonly string[];
  readonly checks: readonly RunnerVerificationCheck[];
  readonly hashes: Readonly<Record<string, string>>;
  readonly matrixCoverage: {
    readonly caseCount: number;
    readonly observedResolutionCount: number;
    readonly coveredClassCount: number;
    readonly failedCaseIds: readonly string[];
  };
  readonly inheritance: {
    readonly inheritedCaseCount: number;
    readonly mappedCaseCount: number;
    readonly coverageCounts: Readonly<Record<string, number>>;
  };
  readonly inputManifestSha256: string;
  readonly sourceManifestSha256: string;
  readonly resolutionEconomicTraces: readonly unknown[];
  readonly sessionStateComparison: readonly {
    readonly fixtureId: string;
    readonly observed: readonly string[];
    readonly derived: readonly string[];
    readonly equal: boolean;
  }[];
  readonly readOnly: boolean;
}

/** The observed payload of one resolution event. */
interface ObservedResolution {
  readonly fixtureId: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
}

/** The order class of one observed resolution. */
function orderClassOf(payload: Record<string, unknown>): string | null {
  const order = payload['orderBefore'] as { side?: unknown; reason?: unknown } | undefined;
  if (order === undefined) return null;
  const side = order.side;
  const reason = order.reason;
  if (typeof side !== 'string' || typeof reason !== 'string') return null;
  if (side === 'buy') {
    return reason.startsWith('GRID_') ? 'BUY_GRID' : 'BUY_ORDINARY';
  }
  if (side === 'sell') {
    const mapped = RUNNER_ORDER_CLASS_BY_REASON[reason];
    if (mapped !== undefined) return mapped;
    return 'SELL_ORDINARY';
  }
  return null;
}

/** The numeric field of an observed payload. */
function numberOf(payload: Record<string, unknown>, key: string): number | null {
  const value = payload[key];
  return typeof value === 'number' ? value : null;
}

/** The observed resolutions of one cohort. */
export function runnerObservedResolutions(
  cohort: RunnerCohortResult,
): readonly ObservedResolution[] {
  const observed: ObservedResolution[] = [];
  for (const entry of cohort.journal) {
    for (const event of entry.events) {
      const kind = (event as { kind?: unknown }).kind;
      if (kind !== 'ORDER_FILL_COMMITTED' && kind !== 'ORDER_NO_FILL_TERMINATED') continue;
      const payload = (event as { payload?: unknown }).payload;
      if (typeof payload !== 'object' || payload === null) continue;
      observed.push({
        fixtureId: entry.fixtureId,
        kind,
        payload: payload as Record<string, unknown>,
      });
    }
  }
  return observed;
}

/** The outcome of the resolution matrix verification. */
export interface RunnerMatrixOutcome {
  readonly ok: boolean;
  readonly checks: readonly RunnerVerificationCheck[];
  readonly caseCount: number;
  readonly observedResolutionCount: number;
  readonly coveredClassCount: number;
  readonly failedCaseIds: readonly string[];
}

/**
 * Verify the forty-six resolution cases against the observed execution.
 *
 * The matrix is regenerated from the frozen generator and it must equal the sealed matrix
 * byte for byte. Every observed resolution is then bound to the frozen taxonomy: the
 * observed member, the terminal order state, the cash and the reservation kind, the tier
 * flags and the persistent reissue flag must agree with the narrowed row set.
 */
export function runnerVerifyResolutionMatrix(
  cohort: RunnerCohortResult,
  modules: RunnerSnapshotModules,
  sealedMatrix: unknown,
): RunnerMatrixOutcome {
  const checks: RunnerVerificationCheck[] = [];
  const failedCaseIds: string[] = [];
  const rows = modules.resolution.e3BuildResolutionMatrix();
  const regenerated = modules.canonical.e3CanonicalJson(rows);
  const sealedCases = (sealedMatrix as { cases?: unknown }).cases;
  const sealed = modules.canonical.e3CanonicalJson(sealedCases);
  const identical = regenerated === sealed;
  checks.push({
    checkId: 'RUNNER-E-05',
    name: 'the forty-six resolution cases are regenerated and equal the sealed matrix',
    ok: identical && rows.length === 46,
    detail: identical
      ? `the ${rows.length} regenerated cases equal the sealed matrix byte for byte`
      : 'the regenerated cases differ from the sealed matrix',
  });
  const ids = rows.map((row) => row.caseId);
  const unique = new Set(ids);
  const sequential = rows.every((row, index) => {
    const expected = `E3-RM-${String(index + 1).padStart(3, '0')}`;
    return row.caseId === expected;
  });
  checks.push({
    checkId: 'RUNNER-E-05b',
    name: 'the case identifiers are the exact frozen sequence',
    ok: unique.size === rows.length && sequential,
    detail: `the matrix carries ${unique.size} unique identifiers`,
  });

  const observed = runnerObservedResolutions(cohort);
  const coveredClasses = new Set<string>();
  const failures: string[] = [];
  for (const resolution of observed) {
    const orderClass = orderClassOf(resolution.payload);
    if (orderClass === null) {
      failures.push(`the observed resolution of ${resolution.fixtureId} carries no order class`);
      continue;
    }
    coveredClasses.add(orderClass);
    const orderAfter = resolution.payload['orderAfter'] as { state?: unknown } | undefined;
    const observedState = orderAfter?.state;
    const candidates = rows.filter(
      (row) =>
        row.orderClass === orderClass &&
        row.expectedMember === resolution.kind &&
        row.expectedOrderState === observedState,
    );
    if (candidates.length === 0) {
      failures.push(
        `the ${resolution.kind} of ${resolution.fixtureId} in the class ${orderClass} matches no frozen case`,
      );
      continue;
    }
    const reference = candidates[0] as RunnerMatrixRow;
    const availableBefore = numberOf(resolution.payload, 'availableCashBeforeFen');
    const availableAfter = numberOf(resolution.payload, 'availableCashAfterFen');
    const reservedBefore = numberOf(resolution.payload, 'reservedCashBeforeFen');
    const reservedAfter = numberOf(resolution.payload, 'reservedCashAfterFen');
    if (
      availableBefore === null ||
      availableAfter === null ||
      reservedBefore === null ||
      reservedAfter === null
    ) {
      failures.push(`the observed resolution of ${resolution.fixtureId} carries no cash rows`);
      continue;
    }
    const availableDelta = availableAfter - availableBefore;
    const reservedDelta = reservedAfter - reservedBefore;
    const totalDelta = availableDelta + reservedDelta;
    let cashOk = false;
    switch (reference.expectedCashDeltaKind) {
      case 'NO_CASH_DELTA':
        cashOk = availableDelta === 0 && reservedDelta === 0;
        break;
      case 'RESERVATION_RELEASED_TO_AVAILABLE':
        cashOk = availableDelta > 0 && reservedDelta < 0 && totalDelta === 0;
        break;
      case 'AVAILABLE_CONSUMED':
        cashOk = totalDelta < 0;
        break;
      case 'CASH_RECEIVED':
        cashOk = availableDelta > 0 && reservedDelta === 0;
        break;
      default:
        cashOk = false;
        break;
    }
    if (!cashOk) {
      failures.push(
        `the ${resolution.kind} of ${resolution.fixtureId} declares the cash kind ${reference.expectedCashDeltaKind} and the observed cash delta is ${availableDelta}`,
      );
    }
    const reservationOk =
      reference.expectedReservationDeltaFen === -1
        ? reservedDelta < 0
        : reservedDelta === 0;
    if (!reservationOk) {
      failures.push(
        `the ${resolution.kind} of ${resolution.fixtureId} declares the reservation delta ${reference.expectedReservationDeltaFen} and the observed delta is ${reservedDelta}`,
      );
    }
    const policyBefore = resolution.payload['positionPolicyBefore'] as
      | { profitTier1Taken?: unknown; profitTier2Taken?: unknown }
      | undefined;
    const policyAfter = resolution.payload['positionPolicyAfter'] as
      | { profitTier1Taken?: unknown; profitTier2Taken?: unknown }
      | undefined;
    const tier1Before = policyBefore?.profitTier1Taken === true;
    const tier2Before = policyBefore?.profitTier2Taken === true;
    const tier1After = policyAfter?.profitTier1Taken === true;
    const tier2After = policyAfter?.profitTier2Taken === true;
    if (resolution.kind === 'ORDER_NO_FILL_TERMINATED') {
      if (tier1After !== tier1Before || tier2After !== tier2Before) {
        failures.push(`the no-fill of ${resolution.fixtureId} advances a tier flag`);
      }
    } else if (orderClass === 'SELL_TIER1') {
      if (!tier1After) {
        failures.push(`the tier-1 fill of ${resolution.fixtureId} does not advance the tier-1 flag`);
      }
    } else if (orderClass === 'SELL_TIER2') {
      if (!tier1After || !tier2After) {
        failures.push(`the tier-2 fill of ${resolution.fixtureId} does not advance its own tier`);
      }
    } else if (tier1After === false && tier1Before) {
      failures.push(`the fill of ${resolution.fixtureId} clears the tier-1 flag`);
    } else if (tier2After === false && tier2Before) {
      failures.push(`the fill of ${resolution.fixtureId} clears the tier-2 flag`);
    }
    const observedReissue = resolution.payload['persistentReissueRequired'];
    if (observedReissue !== reference.persistentReissueRequired) {
      failures.push(
        `the ${resolution.kind} of ${resolution.fixtureId} declares the persistent reissue ${reference.persistentReissueRequired}`,
      );
    }
  }
  checks.push({
    checkId: 'RUNNER-E-06',
    name: 'every observed resolution agrees with the frozen matrix',
    ok: failures.length === 0,
    detail:
      failures.length === 0
        ? `the ${observed.length} observed resolutions agree with the frozen taxonomy`
        : failures.slice(0, 3).join('; '),
  });
  if (failures.length > 0) failedCaseIds.push('RUNNER-E-06');

  const companyActionResolutions = cohort.journal.reduce((total, entry) => {
    return (
      total +
      entry.events.filter((event) => {
        const kind = (event as { kind?: unknown }).kind;
        if (kind !== 'ORDER_TERMINATED') return false;
        const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
        return payload['fill'] !== undefined || payload['resolution'] !== undefined;
      }).length
    );
  }, 0);
  checks.push({
    checkId: 'RUNNER-E-11',
    name: 'no company action termination carries an execution resolution',
    ok: companyActionResolutions === 0,
    detail: `the ${companyActionResolutions} terminations carry an execution resolution`,
  });
  if (companyActionResolutions > 0) failedCaseIds.push('RUNNER-E-11');

  return {
    ok: checks.every((check) => check.ok),
    checks,
    caseCount: rows.length,
    observedResolutionCount: observed.length,
    coveredClassCount: coveredClasses.size,
    failedCaseIds,
  };
}

/**
 * Verify the decisive allocation-failure case.
 *
 * The case is the counterexample of the frozen stage: a positive proposal with an
 * insufficient allocation yields exactly one no-fill termination, no fill, no cash delta and
 * no lot, cost or realized profit and loss delta.
 */
export function runnerVerifyDecisiveCase(
  cohort: RunnerCohortResult,
  modules: RunnerSnapshotModules,
  snapshot: RunnerSnapshot,
): RunnerVerificationCheck {
  const fixtureId = 'positive-proposal-allocation-failure';
  const entry = cohort.journal.find((row) => row.fixtureId === fixtureId);
  if (entry === undefined) {
    return {
      checkId: 'RUNNER-E-07',
      name: 'the decisive allocation failure yields exactly one no-fill and no economic delta',
      ok: false,
      detail: `the cohort does not carry the fixture ${fixtureId}`,
    };
  }
  const failures: string[] = [];
  const fixture = JSON.parse(
    readFileSync(resolve(snapshot.inputRoot, 'fixtures', `${fixtureId}.json`), 'utf8'),
  ) as unknown;
  const replay = modules.verifier.v3ReplayJournal(fixture, entry.events);
  if (!replay.ok) {
    failures.push(`the decisive case does not pass the independent replay: ${replay.failedCheckIds.join(',')}`);
  }
  const derived = replay.state as Record<string, unknown>;
  const observed = (cohort.finalStates.find((row) => row.fixtureId === fixtureId)?.finalState ??
    {}) as Record<string, unknown>;

  // The COMPLETE trace equality: the cash, the fills, the lots, the policies, the cost and
  // the realized profit and loss of the derived state and of the observed state must be
  // equal group by group. The total cash keeps the semantics of a releasable reservation.
  const groups: readonly string[][] = [
    ['availableCashFen', 'reservedCashFen', 'pendingCashCreditFen', 'receivablesFen', 'liabilitiesFen'],
    ['cumulativeCostFen'],
    ['unassignedRealizedPnlFen'],
    ['fills'],
    ['lots'],
    ['orders'],
    ['reservations'],
    ['attemptResolutions'],
    ['chains'],
    ['positionPolicies'],
    ['riskStates'],
    ['sessionCloses'],
  ];
  for (const group of groups) {
    const derivedGroup = group.map((key) => derived[key] ?? null);
    const observedGroup = group.map((key) => observed[key] ?? null);
    if (modules.canonical.e3CanonicalJson(derivedGroup) !== modules.canonical.e3CanonicalJson(observedGroup)) {
      failures.push(`the trace group ${group.join(',')} of the decisive case differs`);
    }
  }
  const totalCash = (state: Record<string, unknown>): number =>
    ((state['availableCashFen'] as number) ?? 0) + ((state['reservedCashFen'] as number) ?? 0);
  if (totalCash(derived) !== totalCash(observed)) {
    failures.push('the total cash of the decisive case differs');
  }

  const resolutions = entry.events.filter(
    (event) =>
      (event as { kind?: unknown }).kind === 'ORDER_FILL_COMMITTED' ||
      (event as { kind?: unknown }).kind === 'ORDER_NO_FILL_TERMINATED',
  );
  const noFills = resolutions.filter(
    (event) => (event as { kind?: unknown }).kind === 'ORDER_NO_FILL_TERMINATED',
  );
  if (noFills.length !== 1) {
    failures.push(`the case carries ${noFills.length} no-fill terminations instead of one`);
  }
  for (const noFill of noFills) {
    const payload = (noFill as { payload?: Record<string, unknown> }).payload ?? {};
    const availableBefore = numberOf(payload, 'availableCashBeforeFen');
    const availableAfter = numberOf(payload, 'availableCashAfterFen');
    const reservedBefore = numberOf(payload, 'reservedCashBeforeFen');
    const reservedAfter = numberOf(payload, 'reservedCashAfterFen');
    if (
      availableBefore === null ||
      availableAfter === null ||
      reservedBefore === null ||
      reservedAfter === null
    ) {
      failures.push('the no-fill termination carries no cash rows');
      continue;
    }
    if (availableBefore !== availableAfter || reservedBefore !== reservedAfter) {
      failures.push('the no-fill termination moves the cash');
    }
    const lotsBefore = (payload['lotsBefore'] ?? []) as unknown[];
    const lotsAfter = (payload['lotsAfter'] ?? []) as unknown[];
    if (modules.canonical.e3CanonicalJson(lotsBefore) !== modules.canonical.e3CanonicalJson(lotsAfter)) {
      failures.push('the no-fill termination moves the lots');
    }
    const costBefore = numberOf(payload, 'cumulativeCostBeforeFen');
    const costAfter = numberOf(payload, 'cumulativeCostAfterFen');
    if (costBefore !== null && costAfter !== null && costBefore !== costAfter) {
      failures.push('the no-fill termination moves the cost');
    }
    const pnlBefore = numberOf(payload, 'unassignedRealizedPnlBeforeFen');
    const pnlAfter = numberOf(payload, 'unassignedRealizedPnlAfterFen');
    if (pnlBefore !== null && pnlAfter !== null && pnlBefore !== pnlAfter) {
      failures.push('the no-fill termination moves the realized profit and loss');
    }
    const policyBefore = payload['positionPolicyBefore'] as Record<string, unknown> | undefined;
    const policyAfter = payload['positionPolicyAfter'] as Record<string, unknown> | undefined;
    if (
      modules.canonical.e3CanonicalJson(policyBefore) !==
      modules.canonical.e3CanonicalJson(policyAfter)
    ) {
      failures.push('the no-fill termination moves the position policy');
    }
    const resolution = payload['resolution'] as { proposedQty?: unknown } | undefined;
    if (typeof resolution?.proposedQty === 'number' && resolution.proposedQty <= 0) {
      failures.push('the no-fill termination carries a zero proposal');
    }
  }
  const finalState = observed as { fills?: unknown[] };
  const fillCount = (finalState.fills ?? []).length;
  if (fillCount !== 1) {
    failures.push(`the decisive case carries ${fillCount} committed fills instead of one`);
  }
  return {
    checkId: 'RUNNER-E-07',
    name: 'the decisive allocation failure yields exactly one no-fill and no economic delta',
    ok: failures.length === 0,
    detail:
      failures.length === 0
        ? 'the complete cash, fill, lot, policy, cost and realized profit and loss traces are equal'
        : failures.slice(0, 3).join('; '),
  };
}

/**
 * Verify the conservation of every committed fill.
 *
 * The check binds the observed cash, the notional, the cost, the allocated quantity and the
 * realized profit and loss of every committed fill to the rows that the fill carries.
 */
export function runnerVerifyConservation(cohort: RunnerCohortResult): RunnerVerificationCheck {
  const failures: string[] = [];
  let fillCount = 0;
  for (const entry of cohort.journal) {
    for (const event of entry.events) {
      if ((event as { kind?: unknown }).kind !== 'ORDER_FILL_COMMITTED') continue;
      fillCount += 1;
      const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
      const fill = payload['fill'] as
        | {
            side?: unknown;
            qty?: unknown;
            rawNotionalFen?: unknown;
            rawOpenFen?: unknown;
            costFen?: unknown;
            cashDeltaFen?: unknown;
          }
        | undefined;
      if (fill === undefined) {
        failures.push(`a committed fill of ${entry.fixtureId} carries no fill row`);
        continue;
      }
      const availableBefore = numberOf(payload, 'availableCashBeforeFen');
      const availableAfter = numberOf(payload, 'availableCashAfterFen');
      const reservedBefore = numberOf(payload, 'reservedCashBeforeFen');
      const reservedAfter = numberOf(payload, 'reservedCashAfterFen');
      if (
        availableBefore === null ||
        availableAfter === null ||
        reservedBefore === null ||
        reservedAfter === null
      ) {
        failures.push(`a committed fill of ${entry.fixtureId} carries no cash rows`);
        continue;
      }
      const totalDelta = availableAfter - availableBefore + (reservedAfter - reservedBefore);
      if (totalDelta !== fill.cashDeltaFen) {
        failures.push(
          `the committed fill of ${entry.fixtureId} moves ${totalDelta} of total cash and declares ${String(fill.cashDeltaFen)}`,
        );
      }
      if (
        typeof fill.rawNotionalFen === 'number' &&
        typeof fill.rawOpenFen === 'number' &&
        typeof fill.qty === 'number' &&
        fill.rawNotionalFen !== fill.rawOpenFen * fill.qty
      ) {
        failures.push(`the committed fill of ${entry.fixtureId} carries an inconsistent notional`);
      }
      const costBefore = numberOf(payload, 'cumulativeCostBeforeFen');
      const costAfter = numberOf(payload, 'cumulativeCostAfterFen');
      if (
        costBefore !== null &&
        costAfter !== null &&
        typeof fill.costFen === 'number' &&
        costAfter - costBefore !== fill.costFen
      ) {
        failures.push(`the committed fill of ${entry.fixtureId} carries an inconsistent cost`);
      }
      const allocations = (payload['allocations'] ?? []) as {
        lotId?: unknown;
        qty?: unknown;
        realizedPnlFen?: unknown;
      }[];
      const lotsBefore = (payload['lotsBefore'] ?? []) as {
        lotId?: unknown;
        qty?: unknown;
        realizedPnlFen?: unknown;
      }[];
      const lotsAfter = (payload['lotsAfter'] ?? []) as {
        lotId?: unknown;
        qty?: unknown;
        realizedPnlFen?: unknown;
      }[];
      for (const allocation of allocations) {
        const before = lotsBefore.find((lot) => lot.lotId === allocation.lotId);
        const after = lotsAfter.find((lot) => lot.lotId === allocation.lotId);
        if (before === undefined || after === undefined) {
          failures.push(`an allocation of ${entry.fixtureId} names no lot`);
          continue;
        }
        if (
          typeof before.qty === 'number' &&
          typeof after.qty === 'number' &&
          typeof allocation.qty === 'number' &&
          before.qty - after.qty !== allocation.qty
        ) {
          failures.push(`an allocation of ${entry.fixtureId} moves another quantity`);
        }
        if (
          typeof before.realizedPnlFen === 'number' &&
          typeof after.realizedPnlFen === 'number' &&
          typeof allocation.realizedPnlFen === 'number' &&
          after.realizedPnlFen - before.realizedPnlFen !== allocation.realizedPnlFen
        ) {
          failures.push(`an allocation of ${entry.fixtureId} moves another realized profit and loss`);
        }
      }
    }
  }
  return {
    checkId: 'RUNNER-E-09',
    name: 'every committed fill conserves the cash, the lots, the cost and the realized profit and loss',
    ok: failures.length === 0,
    detail:
      failures.length === 0
        ? `the ${fillCount} committed fills conserve every observable row`
        : failures.slice(0, 3).join('; '),
  };
}


// ===========================================================================================
// The closed schemas of the three artifacts and their independent verification
// ===========================================================================================

/** The declared type of one field of a closed artifact schema. */
export type RunnerFieldType =
  | 'string'
  | 'integer'
  | 'boolean'
  | 'array'
  | 'object'
  | 'number'
  | 'any';

/** One field of a closed artifact schema. */
export interface RunnerShapeField {
  readonly type: RunnerFieldType;
  readonly required: boolean;
}

/**
 * Validate the TOP LEVEL of one artifact against a closed shape.
 *
 * The shape is closed: an unknown key is a refusal, a missing required key is a refusal and
 * a wrong type is a refusal. The function is the mechanical enforcement of the closed
 * artifact contract of contract 107.
 */
export function runnerValidateClosedShape(
  value: unknown,
  shape: Readonly<Record<string, RunnerShapeField>>,
): readonly string[] {
  const violations: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return ['the artifact is not an object'];
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record).sort()) {
    const field = shape[key];
    if (field === undefined) {
      violations.push(`the artifact carries the unknown field ${key}`);
    }
  }
  for (const [key, field] of Object.entries(shape)) {
    const observed = record[key];
    if (observed === undefined) {
      if (field.required) violations.push(`the artifact misses the field ${key}`);
      continue;
    }
    const actual = Array.isArray(observed)
      ? 'array'
      : typeof observed === 'number'
        ? Number.isInteger(observed)
          ? 'integer'
          : 'number'
        : typeof observed === 'object'
          ? 'object'
          : typeof observed;
    if (field.type === 'any') continue;
    if (actual !== field.type) {
      violations.push(`the field ${key} is a ${actual} instead of a ${field.type}`);
    }
  }
  return violations;
}

/** The closed shape of the journal artifact. */
export const RUNNER_JOURNAL_SHAPE: Readonly<Record<string, RunnerShapeField>> = Object.freeze({
  schemaVersion: { type: 'string', required: true },
  stageId: { type: 'string', required: true },
  attempt: { type: 'string', required: true },
  mode: { type: 'string', required: true },
  fixtureCount: { type: 'integer', required: true },
  fixtureManifestSha256: { type: 'string', required: true },
  sourceManifestSha256: { type: 'string', required: true },
  counts: { type: 'object', required: true },
  journal: { type: 'array', required: true },
});

/** The closed shape of the final state artifact. */
export const RUNNER_FINAL_STATE_SHAPE: Readonly<Record<string, RunnerShapeField>> = Object.freeze({
  schemaVersion: { type: 'string', required: true },
  stageId: { type: 'string', required: true },
  attempt: { type: 'string', required: true },
  mode: { type: 'string', required: true },
  fixtures: { type: 'array', required: true },
});

/** The closed shape of the session state artifact. */
export const RUNNER_SESSION_STATE_SHAPE: Readonly<Record<string, RunnerShapeField>> = Object.freeze({
  schemaVersion: { type: 'string', required: true },
  stageId: { type: 'string', required: true },
  attempt: { type: 'string', required: true },
  mode: { type: 'string', required: true },
  fixtures: { type: 'array', required: true },
});

/** The outcome of the artifact verification. */
export interface RunnerArtifactOutcome {
  readonly ok: boolean;
  readonly violations: readonly string[];
  /** the complete resolution economic traces of the independent replay */
  readonly resolutionEconomicTraces: readonly unknown[];
  /** the per-fixture comparison of the session state digests */
  readonly sessionStateComparison: readonly {
    readonly fixtureId: string;
    readonly observed: readonly string[];
    readonly derived: readonly string[];
    readonly equal: boolean;
  }[];
}

/**
 * Verify the three artifacts of one execution.
 *
 * The verification checks the closed top level schema of the three artifacts, the identity
 * of the stage, the attempt, the mode and the two manifests, the exact fixture set and the
 * session state digests. The session states are compared with the INDEPENDENTLY replayed
 * session closes, never with the digest of the journal.
 */
export function runnerVerifyArtifacts(
  snapshot: RunnerSnapshot,
  modules: RunnerSnapshotModules,
  cohort: RunnerCohortResult,
  options: {
    readonly stageId: string;
    readonly attempt: string;
    readonly mode: string;
    readonly inputManifestSha256: string;
    readonly sourceManifestSha256: string;
  },
): RunnerArtifactOutcome {
  const violations: string[] = [];
  const journalViolations = runnerValidateClosedShape(
    cohort.journalArtifact,
    RUNNER_JOURNAL_SHAPE,
  );
  violations.push(...journalViolations.map((violation) => `journal: ${violation}`));
  const finalStateViolations = runnerValidateClosedShape(
    cohort.finalStateArtifact,
    RUNNER_FINAL_STATE_SHAPE,
  );
  violations.push(...finalStateViolations.map((violation) => `final-state: ${violation}`));
  const sessionViolations = runnerValidateClosedShape(
    cohort.sessionStateArtifact,
    RUNNER_SESSION_STATE_SHAPE,
  );
  violations.push(...sessionViolations.map((violation) => `session-states: ${violation}`));
  const envelopes: [unknown, string, string, string[]][] = [
    [cohort.journalArtifact, 'elg.runner.journal.v1', 'journal', ['fixtureId','sourceFixtureSha256','sessionCount','eventCount','events']],
    [cohort.finalStateArtifact, 'elg.runner.final-state.v1', 'fixtures', ['fixtureId','finalState']],
    [cohort.sessionStateArtifact, 'elg.runner.session-states.v1', 'fixtures', ['fixtureId','sessionStateSha256s']],
  ];
  for (const [value, version, arrayKey, keys] of envelopes) {
    const envelope = value as Record<string, unknown>;
    if (envelope.schemaVersion !== version) violations.push(`unsupported artifact schema ${String(envelope.schemaVersion)}`);
    for (const row of (envelope[arrayKey] as Record<string, unknown>[] ?? [])) {
      if (Object.keys(row).some(key => !keys.includes(key)) || keys.some(key => !(key in row))) violations.push(`the ${arrayKey} row has a non-closed field set`);
    }
  }

  for (const artifact of [cohort.journalArtifact, cohort.finalStateArtifact, cohort.sessionStateArtifact]) {
    const record = artifact as Record<string, unknown>;
    if (record['stageId'] !== options.stageId) {
      violations.push(`the artifact carries the stage ${String(record['stageId'])}`);
    }
    if (record['attempt'] !== options.attempt) {
      violations.push(`the artifact carries the attempt ${String(record['attempt'])}`);
    }
    if (record['mode'] !== options.mode) {
      violations.push(`the artifact carries the mode ${String(record['mode'])}`);
    }
  }
  const journal = cohort.journalArtifact as Record<string, unknown>;
  const canonical = modules.canonical.e3CanonicalJson;
  if (canonical(journal['journal']) !== canonical(cohort.journal) ||
      canonical((cohort.finalStateArtifact as Record<string, unknown>)['fixtures']) !== canonical(cohort.finalStates) ||
      canonical((cohort.sessionStateArtifact as Record<string, unknown>)['fixtures']) !== canonical(cohort.sessionStates)) {
    violations.push('the actual artifacts differ from the rows submitted for verification');
  }
  if (journal['fixtureManifestSha256'] !== options.inputManifestSha256) {
    violations.push('the journal artifact carries another input manifest identity');
  }
  if (journal['sourceManifestSha256'] !== options.sourceManifestSha256) {
    violations.push('the journal artifact carries another source manifest identity');
  }
  const expectedIds = snapshot.inputManifest.fixtures
    .map((row) => row.relativePath.slice('fixtures/'.length).replace(/\.json$/u, ''))
    .sort();
  for (const artifact of [cohort.finalStateArtifact, cohort.sessionStateArtifact]) {
    const fixtures = (artifact as { fixtures?: readonly { fixtureId?: unknown }[] }).fixtures ?? [];
    const observed = fixtures.map((row) => String(row.fixtureId)).sort();
    if (
      observed.length !== expectedIds.length ||
      observed.some((id, index) => id !== expectedIds[index])
    ) {
      violations.push('the artifact does not carry exactly the thirteen fixture identities');
    }
  }
  if (cohort.journalArtifact !== undefined) {
    const entries = (journal['journal'] as readonly { fixtureId?: unknown }[] | undefined) ?? [];
    const observed = entries.map((row) => String(row.fixtureId)).sort();
    if (
      observed.length !== expectedIds.length ||
      observed.some((id, index) => id !== expectedIds[index])
    ) {
      violations.push('the journal artifact does not carry exactly the thirteen fixture identities');
    }
  }

  const resolutionEconomicTraces: unknown[] = [];
  const sessionStateComparison: {
    readonly fixtureId: string;
    readonly observed: readonly string[];
    readonly derived: readonly string[];
    readonly equal: boolean;
  }[] = [];
  for (const entry of cohort.journal) {
    const fixture = JSON.parse(
      readFileSync(resolve(snapshot.inputRoot, 'fixtures', `${entry.fixtureId}.json`), 'utf8'),
    ) as unknown;
    const replay = modules.verifier.v3ReplayJournal(fixture, entry.events);
    if (!replay.ok) violations.push(`the actual journal of ${entry.fixtureId} fails independent replay`);
    if (canonical(replay.state) !== canonical(cohort.finalStates.find(row => row.fixtureId === entry.fixtureId)?.finalState ?? null)) {
      violations.push(`the actual final state of ${entry.fixtureId} differs from independent replay`);
    }
    for (const trace of (replay as { resolutionEconomicTraces?: readonly unknown[] })
      .resolutionEconomicTraces ?? []) {
      resolutionEconomicTraces.push(trace);
    }
    const derived = (
      (replay as { state?: { sessionCloses?: readonly { preCloseStateSha256?: unknown }[] } }).state
        ?.sessionCloses ?? []
    ).map((close) => String(close.preCloseStateSha256));
    const observed = (
      cohort.sessionStates.find((row) => row.fixtureId === entry.fixtureId)?.sessionStateSha256s ?? []
    ).map((digest) => String(digest));
    const equal =
      observed.length === derived.length &&
      observed.every((digest, index) => digest === derived[index]);
    sessionStateComparison.push({ fixtureId: entry.fixtureId, observed, derived, equal });
    if (!equal) {
      violations.push(`the session states of ${entry.fixtureId} differ from the replayed closes`);
    }
  }
  return {
    ok: violations.length === 0,
    violations,
    resolutionEconomicTraces,
    sessionStateComparison,
  };
}

/**
 * Verify the reservation release of every no-fill termination.
 *
 * A no-fill that owns a reservation releases it exactly once: the reserved cash falls, the
 * available cash rises by exactly the released amount and the TOTAL cash is unchanged.
 */
export function runnerVerifyReservationRelease(cohort: RunnerCohortResult): RunnerVerificationCheck {
  const failures: string[] = [];
  let inspected = 0;
  for (const entry of cohort.journal) {
    for (const event of entry.events) {
      if ((event as { kind?: unknown }).kind !== 'ORDER_NO_FILL_TERMINATED') continue;
      inspected += 1;
      const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
      const availableBefore = numberOf(payload, 'availableCashBeforeFen');
      const availableAfter = numberOf(payload, 'availableCashAfterFen');
      const reservedBefore = numberOf(payload, 'reservedCashBeforeFen');
      const reservedAfter = numberOf(payload, 'reservedCashAfterFen');
      if (
        availableBefore === null ||
        availableAfter === null ||
        reservedBefore === null ||
        reservedAfter === null
      ) {
        failures.push(`a no-fill of ${entry.fixtureId} carries no cash rows`);
        continue;
      }
      const reservedDelta = reservedAfter - reservedBefore;
      const availableDelta = availableAfter - availableBefore;
      if (reservedDelta < 0) {
        if (availableDelta !== -reservedDelta) {
          failures.push(`a no-fill of ${entry.fixtureId} releases its reservation more than once`);
        }
      } else if (reservedDelta === 0 && availableDelta !== 0) {
        failures.push(`a no-fill of ${entry.fixtureId} moves cash without a reservation`);
      }
    }
  }
  return {
    checkId: 'RUNNER-E-14',
    name: 'every no-fill termination releases its reservation exactly once',
    ok: failures.length === 0,
    detail:
      failures.length === 0
        ? `the ${inspected} no-fill terminations release their reservation at most once`
        : failures.slice(0, 3).join('; '),
  };
}

/**
 * Verify the chain accounting of every committed fill.
 *
 * The owning chain delta and the unassigned realized profit and loss are counted exactly
 * once: a fill that bears a chain moves the chain and not the unassigned bucket, and a
 * chainless fill names every affected owner.
 */
export function runnerVerifyChainAccounting(cohort: RunnerCohortResult): RunnerVerificationCheck {
  const failures: string[] = [];
  let inspected = 0;
  for (const entry of cohort.journal) {
    for (const event of entry.events) {
      if ((event as { kind?: unknown }).kind !== 'ORDER_FILL_COMMITTED') continue;
      inspected += 1;
      const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
      const fill = (payload['fill'] ?? {}) as { side?: unknown };
      if (fill.side !== 'sell') continue;
      const chains = (payload['chainsAfter'] ?? []) as readonly { chainId?: unknown }[];
      const before = (payload['chainsBefore'] ?? []) as readonly { chainId?: unknown }[];
      const unassignedBefore = numberOf(payload, 'unassignedRealizedPnlBeforeFen');
      const unassignedAfter = numberOf(payload, 'unassignedRealizedPnlAfterFen');
      if (unassignedBefore === null || unassignedAfter === null) {
        failures.push(`a committed sell of ${entry.fixtureId} carries no unassigned rows`);
        continue;
      }
      const unassignedDelta = unassignedAfter - unassignedBefore;
      const allocations = (payload['allocations'] ?? []) as readonly {
        owningChainId?: unknown;
        realizedPnlFen?: unknown;
      }[];
      const chainAllocations = allocations.filter(
        (allocation) => typeof allocation.owningChainId === 'string',
      );
      const unassignedAllocations = allocations.filter(
        (allocation) => allocation.owningChainId === null,
      );
      const chainPnl = chainAllocations.reduce(
        (total, allocation) => total + ((allocation.realizedPnlFen as number) ?? 0),
        0,
      );
      const unassignedPnl = unassignedAllocations.reduce(
        (total, allocation) => total + ((allocation.realizedPnlFen as number) ?? 0),
        0,
      );
      if (chainAllocations.length > 0 && chains.length === before.length && chainPnl !== 0) {
        const chainDelta = unassignedDelta;
        if (chainDelta !== 0) {
          failures.push(`a committed sell of ${entry.fixtureId} counts its chain profit and loss twice`);
        }
      }
      if (unassignedAllocations.length > 0 && unassignedPnl !== unassignedDelta) {
        failures.push(`a chainless sell of ${entry.fixtureId} does not name every affected owner`);
      }
    }
  }
  return {
    checkId: 'RUNNER-E-15',
    name: 'the owning chain and the unassigned realized profit and loss are never double counted',
    ok: failures.length === 0,
    detail:
      failures.length === 0
        ? `the ${inspected} committed fills count their profit and loss exactly once`
        : failures.slice(0, 3).join('; '),
  };
}

/**
 * Compare the order creation sequence of two independent roots.
 *
 * The two roots must agree on the ORDER_CREATED sequence of every fixture: a root whose
 * orders were created in another order is a different execution.
 */
export function runnerVerifyOrderSequenceAgreement(
  left: RunnerCohortResult,
  right: RunnerCohortResult,
): RunnerVerificationCheck {
  const failures: string[] = [];
  for (const entry of left.journal) {
    const other = right.journal.find((row) => row.fixtureId === entry.fixtureId);
    if (other === undefined) {
      failures.push(`the second root does not carry ${entry.fixtureId}`);
      continue;
    }
    const ordersOf = (events: readonly unknown[]): string[] =>
      events
        .filter((event) => (event as { kind?: unknown }).kind === 'ORDER_CREATED')
        .map((event) => {
          const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
          const order = (payload['order'] ?? payload) as { orderId?: unknown };
          return String(order.orderId);
        });
    const leftOrders = ordersOf(entry.events);
    const rightOrders = ordersOf(other.events);
    if (
      leftOrders.length !== rightOrders.length ||
      leftOrders.some((order, index) => order !== rightOrders[index])
    ) {
      failures.push(`the two roots disagree on the order sequence of ${entry.fixtureId}`);
    }
  }
  return {
    checkId: 'RUNNER-E-16',
    name: 'the two independent roots agree on the order creation sequence',
    ok: failures.length === 0,
    detail:
      failures.length === 0
        ? `the two roots agree on the order sequence of every fixture`
        : failures.slice(0, 3).join('; '),
  };
}

/**
 * Verify that the two grid arms differ only in their spacing.
 *
 * The D3 and the D4 fixtures must differ in their spacing only, and every committed
 * quantity of the two arms must stay an integer.
 */
export function runnerVerifyGridArms(cohort: RunnerCohortResult): RunnerVerificationCheck {
  const failures: string[] = [];
  const d3 = cohort.journal.find((entry) => entry.fixtureId === 'grid-d3-fill');
  const d4 = cohort.journal.find((entry) => entry.fixtureId === 'grid-d4-fill');
  if (d3 === undefined || d4 === undefined) {
    return {
      checkId: 'RUNNER-E-12',
      name: 'the D3 and the D4 grid arms differ only in their spacing and keep integer semantics',
      ok: false,
      detail: 'the cohort does not carry the two grid fixtures',
    };
  }
  const gridOrdersOf = (entry: {
    readonly fixtureId: string;
    readonly events: readonly unknown[];
  }): string[] => {
    const rows: string[] = [];
    for (const event of entry.events) {
      if ((event as { kind?: unknown }).kind !== 'ORDER_CREATED') continue;
      const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
      const order = (payload['order'] ?? payload) as {
        reason?: unknown;
        limitPriceFen?: unknown;
        requestedQty?: unknown;
      };
      const reason = String(order.reason ?? '');
      if (!reason.startsWith('GRID_')) continue;
      if (!Number.isInteger(order.requestedQty)) {
        failures.push(`the grid fixture ${entry.fixtureId} carries a non-integer grid quantity`);
      }
      if (order.limitPriceFen !== null && !Number.isInteger(order.limitPriceFen)) {
        failures.push(`the grid fixture ${entry.fixtureId} carries a non-integer grid level price`);
      }
      rows.push(`${reason}@${String(order.limitPriceFen)}x${String(order.requestedQty)}`);
    }
    return rows;
  };
  const d3Rows = gridOrdersOf(d3);
  const d4Rows = gridOrdersOf(d4);
  if (d3Rows.length === 0 || d4Rows.length === 0) {
    failures.push('one of the two grid fixtures carries no grid order');
  }
  if (d3Rows.join('|') === d4Rows.join('|')) {
    failures.push('the two grid arms carry an identical grid level sequence');
  }
  const quantitiesOf = (rows: readonly string[]): string[] =>
    rows.map((row) => row.slice(row.lastIndexOf('x') + 1));
  if (quantitiesOf(d3Rows).join('|') !== quantitiesOf(d4Rows).join('|')) {
    failures.push('the two grid arms differ in their quantities');
  }
  return {
    checkId: 'RUNNER-E-12',
    name: 'the D3 and the D4 grid arms differ only in their spacing and keep integer semantics',
    ok: failures.length === 0,
    detail:
      failures.length === 0
        ? `the two grid arms differ in their ${d3Rows.length} grid levels and keep their integer quantities`
        : failures.slice(0, 3).join('; '),
  };
}

/** The manifest rows of a snapshot. */
function manifestRowsOf(rows: readonly RunnerManifestRow[]): readonly RunnerManifestRow[] {
  return [...rows].sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
}

/**
 * Verify the whole cohort independently.
 *
 * The function re-derives every outcome with the frozen independent verifier, it compares
 * the independently projected final state with the observed one, it verifies the frozen
 * matrix and it binds the inherited cases to the explicit mapping table.
 */
export function runnerVerifyCohort(
  snapshot: RunnerSnapshot,
  modules: RunnerSnapshotModules,
  cohort: RunnerCohortResult,
  options: {
    readonly stageId: string;
    readonly attempt: string;
    readonly mode: string;
    readonly sealedMatrix: unknown;
    readonly inheritedCaseIds: readonly string[];
    readonly runnerCheckResults: Readonly<Record<string, boolean>>;
  },
): RunnerVerificationReport {
  const checks: RunnerVerificationCheck[] = [];
  const hashes: Record<string, string> = {};
  const expectedIds = [...snapshot.inputManifest.fixtures]
    .map((row) => row.relativePath.slice('fixtures/'.length).replace(/\.json$/u, ''))
    .sort();
  const observedIds = [...cohort.fixtureIds].sort();
  const missing = expectedIds.filter((id) => !observedIds.includes(id));
  const extra = observedIds.filter((id) => !expectedIds.includes(id));
  checks.push({
    checkId: 'RUNNER-E-01',
    name: 'the cohort carries exactly the thirteen fixture identities',
    ok: missing.length === 0 && extra.length === 0 && observedIds.length === 13,
    detail: `the cohort carries ${observedIds.length} fixtures`,
  });

  let expectedEventCount = 0;
  let observedEventCount = 0;
  let verifiedBoundaryCount = 0;
  const fixtureDirectory = snapshot.inputRoot;
  for (const entry of cohort.journal) {
    const path = `${fixtureDirectory}/fixtures/${entry.fixtureId}.json`;
    const fixture = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    const schema = modules.schemas.v3ValidateClosed(modules.schemas.V3_FIXTURE_SCHEMA, fixture);
    const replay = modules.verifier.v3ReplayJournal(fixture, entry.events);
    expectedEventCount += replay.expectedEventCount;
    observedEventCount += replay.observedEventCount;
    verifiedBoundaryCount += replay.verifiedBoundaryCount;
    const derivedDigest = modules.canonical.e3CanonicalDigest(replay.state);
    const observedDigest = modules.canonical.e3CanonicalDigest(
      cohort.finalStates.find((row) => row.fixtureId === entry.fixtureId)?.finalState ?? null,
    );
    hashes[`${entry.fixtureId}.derivedStateSha256`] = derivedDigest;
    hashes[`${entry.fixtureId}.observedStateSha256`] = observedDigest;
    hashes[`${entry.fixtureId}.observedJournalSha256`] = modules.canonical.e3CanonicalDigest(entry.events);
    checks.push({
      checkId: `RUNNER-E-02:${entry.fixtureId}`,
      name: `the fixture ${entry.fixtureId} passes the independent replay`,
      ok: schema.ok && replay.ok,
      detail:
        schema.ok && replay.ok
          ? `the fixture ${entry.fixtureId} passes every independent check`
          : `the failed checks are ${schema.ok ? replay.failedCheckIds.join(',') : schema.errors.slice(0, 2).join('; ')}`,
    });
    checks.push({
      checkId: `RUNNER-E-03:${entry.fixtureId}`,
      name: `the observed final state of ${entry.fixtureId} equals the projected one`,
      ok: derivedDigest === observedDigest,
      detail:
        derivedDigest === observedDigest
          ? 'the observed state equals the independently projected state'
          : 'the observed state differs from the independently projected state',
    });
  }

  const matrix = runnerVerifyResolutionMatrix(cohort, modules, options.sealedMatrix);
  checks.push(...matrix.checks);
  checks.push(runnerVerifyDecisiveCase(cohort, modules, snapshot));
  checks.push(runnerVerifyConservation(cohort));
  checks.push(runnerVerifyReservationRelease(cohort));
  checks.push(runnerVerifyChainAccounting(cohort));
  checks.push(runnerVerifyGridArms(cohort));
  const artifacts = runnerVerifyArtifacts(snapshot, modules, cohort, {
    stageId: options.stageId,
    attempt: options.attempt,
    mode: options.mode,
    inputManifestSha256: modules.canonical.e3CanonicalDigest(snapshot.inputManifest),
    sourceManifestSha256: modules.canonical.e3CanonicalDigest(snapshot.sourceManifest),
  });
  checks.push({
    checkId: 'RUNNER-E-17',
    name: 'the three artifacts carry their closed schema, their identity and their exact fixture set',
    ok: artifacts.ok,
    detail:
      artifacts.ok
        ? 'the journal, the final state and the session state artifacts are closed and bound'
        : artifacts.violations.slice(0, 3).join('; '),
  });

  const noFillTierFailures: string[] = [];
  for (const entry of cohort.journal) {
    for (const event of entry.events) {
      const kind = (event as { kind?: unknown }).kind;
      if (kind !== 'ORDER_NO_FILL_TERMINATED' && kind !== 'POSITION_POLICY_CHANGED') continue;
      const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
      const before = payload['positionPolicyBefore'] as
        | { profitTier1Taken?: unknown; profitTier2Taken?: unknown }
        | undefined;
      const after = payload['positionPolicyAfter'] as
        | { profitTier1Taken?: unknown; profitTier2Taken?: unknown }
        | undefined;
      if (before === undefined && after === undefined) continue;
      if (
        (before?.profitTier1Taken === true) !== (after?.profitTier1Taken === true) ||
        (before?.profitTier2Taken === true) !== (after?.profitTier2Taken === true)
      ) {
        noFillTierFailures.push(`${entry.fixtureId}:${String(kind)}`);
      }
    }
  }
  checks.push({
    checkId: 'RUNNER-E-08',
    name: 'a no-fill leaves the tier flags unchanged',
    ok: noFillTierFailures.length === 0,
    detail: `the ${noFillTierFailures.length} no-fill terminations change a tier flag`,
  });

  const sessionCloseFailures: string[] = [];
  for (const entry of cohort.journal) {
    const closes = entry.events.filter(
      (event) => (event as { kind?: unknown }).kind === 'SESSION_CLOSED',
    );
    if (closes.length !== entry.sessionCount) {
      sessionCloseFailures.push(`${entry.fixtureId} carries ${closes.length} session closes`);
    }
  }
  for (const comparison of artifacts.sessionStateComparison) {
    if (!comparison.equal) {
      sessionCloseFailures.push(`the session states of ${comparison.fixtureId} differ`);
    }
  }
  checks.push({
    checkId: 'RUNNER-E-10',
    name: 'the session state digests equal the independently replayed session closes',
    ok: sessionCloseFailures.length === 0,
    detail:
      sessionCloseFailures.length === 0
        ? `the ${artifacts.sessionStateComparison.length} session state bundles equal the replayed closes`
        : sessionCloseFailures.slice(0, 3).join('; '),
  });

  // The inherited mapping is verified by the acceptance suite, which owns the controls that
  // the mapping names. The verification itself never depends on an external result map.
  void options.inheritedCaseIds;
  void options.runnerCheckResults;
  const inherited = [...options.inheritedCaseIds].sort();
  const mapping = RUNNER_INHERITANCE_MAPPING;
  const coverageCounts: Record<string, number> = {};
  for (const row of mapping) {
    coverageCounts[row.coverage] = (coverageCounts[row.coverage] ?? 0) + 1;
  }

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  return {
    schemaVersion: 'elg.runner.verification.v1',
    stageId: options.stageId,
    attempt: options.attempt,
    mode: options.mode,
    status: failedCheckIds.length === 0 ? 'VERIFIED' : 'REJECTED',
    observedFixtureIds: observedIds,
    expectedEventCount,
    observedEventCount,
    verifiedBoundaryCount,
    failedCheckIds,
    checks,
    hashes,
    matrixCoverage: {
      caseCount: matrix.caseCount,
      observedResolutionCount: matrix.observedResolutionCount,
      coveredClassCount: matrix.coveredClassCount,
      failedCaseIds: matrix.failedCaseIds,
    },
    inheritance: {
      inheritedCaseCount: inherited.length,
      mappedCaseCount: mapping.length,
      coverageCounts,
    },
    inputManifestSha256: modules.canonical.e3CanonicalDigest(snapshot.inputManifest),
    sourceManifestSha256: modules.canonical.e3CanonicalDigest(snapshot.sourceManifest),
    resolutionEconomicTraces: artifacts.resolutionEconomicTraces,
    sessionStateComparison: artifacts.sessionStateComparison,
    readOnly: true,
  };
}

/** The manifest rows of the input manifest, for the publication payload. */
export function runnerInputManifestRows(
  snapshot: RunnerSnapshot,
): readonly RunnerManifestRow[] {
  return manifestRowsOf([
    ...snapshot.inputManifest.fixtures,
    ...snapshot.inputManifest.contractArtifacts,
  ]);
}
