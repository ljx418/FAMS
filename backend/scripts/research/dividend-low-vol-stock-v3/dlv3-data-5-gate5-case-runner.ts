#!/usr/bin/env node
/**
 * DLV3-310 — the Gate 5 falsification CASE RUNNER.
 *
 * Every counter-example of the Gate 5 acceptance matrix is one case of the
 * catalogue. A case is run in three modes:
 *
 *   control   — the production entry point with GOOD inputs: it must succeed
 *               and it produces the reference state;
 *   fault     — the SAME production entry point with EXACTLY ONE injected
 *               fault: it must hit the case's UNIQUE expected guard, and the
 *               state or the bytes must really differ from the control;
 *   recovery  — the production entry point with the good inputs again: it
 *               must succeed and it must reproduce the control's state.
 *
 * The runner prints ONE JSON line and exits 0 when the mode behaved as the
 * case declares, and 1 otherwise. "Any non-zero exit" is never a pass: the
 * guard has to be the expected one.
 */

import { createHash } from 'node:crypto';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { CASES, type CaseOutcome, type Mode } from './dlv3-data-5-gate5-cases.js';

export { CASES };
export type { CaseOutcome, Mode };

const digest = (v: unknown): string => createHash('sha256').update(canonicalJson(v)).digest('hex');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : dflt;
}
const caseId = arg('case');
const mode = (arg('mode', 'control') as Mode);

const definition = CASES.find((c) => c.id === caseId);
if (!definition) {
  process.stderr.write(`unknown case: ${caseId}\n`);
  process.exit(2);
}

let outcome: CaseOutcome;
try {
  outcome = definition.run(mode);
} catch (error) {
  const code = (error as { code?: string }).code;
  outcome = { outcome: 'guarded', guard: code ?? 'UNKNOWN', state: null, bytes: null };
}

const payload = {
  case: definition.id,
  matrix: definition.matrix,
  title: definition.title,
  mode,
  expectedGuard: definition.expectedGuard,
  expectUnchanged: definition.expectUnchanged === true,
  outcome: outcome.outcome,
  guard: outcome.guard,
  stateHash: digest(outcome.state),
  bytesHash: digest(outcome.bytes),
};

process.stdout.write(`${canonicalJson(payload)}\n`);

let ok = true;
if (mode === 'fault') {
  if (definition.expectUnchanged) {
    // the property must HOLD: the fault may not change the state
    ok = outcome.outcome === 'ok';
  } else {
    ok = outcome.outcome === 'guarded' && outcome.guard === definition.expectedGuard;
  }
} else {
  ok = outcome.outcome === 'ok';
}
process.exit(ok ? 0 : 1);
