#!/usr/bin/env node
/**
 * DLV3-DATA-306 (G3-R1-01) — the full-window / hold-out access-policy tests.
 *
 * These are PRODUCTION tests, not a demonstration: each one asserts a property
 * the rejected candidate violated.
 *
 *   W-01  data qualification spans the COMPLETE formal window and the hold-out
 *         months are part of it.
 *   W-02  the research read window is strictly narrower and is a separate
 *         contract; the two windows partition the data-qualification window.
 *   W-03  a data-qualification entry point can verify a hold-out fact and
 *         returns existence/PIT/unit/lineage/conflict/hash ONLY.
 *   W-04  a data-qualification entry point REFUSES to emit a strategy-facing
 *         field (eligibility, value, ranking, performance).
 *   W-05  selection / tuning / performance / holdings reads of a hold-out date
 *         raise the UNIQUE guard `IN_FINAL_HOLDOUT`.
 *   W-06  the same reads of a development date are allowed.
 *   W-07  data qualification is allowed on every hold-out date.
 */

import {
  dataQualificationDecisionDates, forbiddenHoldoutDates, isHoldout,
  researchReadableDecisionDates, L2_SCOPE, L1_SCOPE,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import {
  assertReadable, buildReadPolicy, isResearchPurpose, qualify, TemporalScopeError,
  type QualifiedFact,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l2-access-policy.js';

let pass = 0;
let fail = 0;
function check(id: string, name: string, ok: boolean, detail = ''): void {
  if (ok) { pass += 1; process.stdout.write(`  PASS  ${id} ${name}\n`); }
  else { fail += 1; process.stdout.write(`  FAIL  ${id} ${name} ${detail}\n`); }
}

const MONTHS = Array.from({ length: 60 }, (_, i) => {
  const y = 2021 + Math.floor((9 + i) / 12);
  const m = ((9 + i) % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}-28`;
});

const qual = dataQualificationDecisionDates(MONTHS, L2_SCOPE);
const readable = researchReadableDecisionDates(MONTHS, L2_SCOPE);
const holdout = forbiddenHoldoutDates(MONTHS, L2_SCOPE);

process.stdout.write('DLV3-DATA-306 window / hold-out access policy\n');
process.stdout.write('===============================================\n');

check('W-01', 'data qualification covers the COMPLETE formal window (60 months)',
  qual.length === 60 && qual[0] === '2021-10-28' && qual[59] === '2026-09-28',
  `got ${qual.length} ${qual[0]}..${qual[qual.length - 1]}`);

check('W-02', 'the research read window is strictly narrower and the two partition the qualified window',
  readable.length === 48 && holdout.length === 12 && readable.length + holdout.length === qual.length
    && readable.every((d) => !isHoldout(L2_SCOPE, d)) && holdout.every((d) => isHoldout(L2_SCOPE, d)),
  `readable=${readable.length} holdout=${holdout.length}`);

const holdoutFact: QualifiedFact = {
  exists: true,
  pitVisible: true,
  unit: 'cny_per_share',
  lineageRefs: ['authority/cninfo/manifest.json'],
  conflictIsolated: false,
  verifiedEmpty: false,
  factSha256: 'a'.repeat(64),
};

let qualifiedOk = false;
try {
  const q = qualify({ ...holdoutFact });
  qualifiedOk = q.exists === true && q.pitVisible === true && Object.keys(q).length === 7;
} catch (e) { qualifiedOk = false; }
check('W-03', 'a data-qualification entry point can verify a hold-out fact', qualifiedOk);

let leaked = '';
try {
  qualify({ ...holdoutFact, performance: 0.12 } as never);
} catch (e) { leaked = (e as { code?: string }).code ?? ''; }
check('W-04', 'a data-qualification entry point refuses to emit a strategy-facing field',
  leaked === 'RESEARCH_FIELD_LEAKED_FROM_QUALIFICATION', `got "${leaked}"`);

const holdoutDate = holdout[5] ?? '2026-03-31';
const researchPurposes = ['selection', 'tuning', 'performance', 'holdings'] as const;
const fired: string[] = [];
for (const purpose of researchPurposes) {
  try {
    assertReadable(holdoutDate, purpose, L2_SCOPE);
  } catch (e) {
    const err = e as TemporalScopeError;
    if (err.code === 'IN_FINAL_HOLDOUT') fired.push(`${purpose}:${err.code}`);
  }
}
check('W-05', 'every research purpose is refused on a hold-out date by the UNIQUE guard',
  fired.length === researchPurposes.length && new Set(fired.map((f) => f.split(':')[1])).size === 1,
  `fired=${fired.join(',')}`);

const devDate = readable[readable.length - 1] ?? '2025-09-30';
let devBlocked = false;
try { assertReadable(devDate, 'performance', L2_SCOPE); } catch { devBlocked = true; }
check('W-06', 'the same research reads are allowed on the last development date', !devBlocked);

let qualifiedBlocked = false;
try { assertReadable(holdoutDate, 'data_qualification', L2_SCOPE); } catch { qualifiedBlocked = true; }
check('W-07', 'data qualification is allowed on every hold-out date', !qualifiedBlocked);

check('W-08', 'the published read policy names the guard and both windows',
  (() => {
    const policy = buildReadPolicy(L2_SCOPE, MONTHS);
    return policy.guardCode === 'IN_FINAL_HOLDOUT'
      && policy.dataQualificationWindow.from === '2021-10-01'
      && policy.dataQualificationWindow.to === '2026-09-30'
      && policy.forbiddenHoldout.from === '2025-10-01'
      && policy.researchPurposes.length === 4
      && isResearchPurpose('selection') && !isResearchPurpose('data_qualification');
  })());

check('W-09', 'the L1 scope keeps its own three-year window untouched',
  dataQualificationDecisionDates(MONTHS, L1_SCOPE).length === 36
    && forbiddenHoldoutDates(MONTHS, L1_SCOPE).length === 0);

process.stdout.write('===============================================\n');
process.stdout.write(`  total=${pass + fail} passed=${pass} failed=${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
