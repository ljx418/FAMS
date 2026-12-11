#!/usr/bin/env node
/**
 * DLV3-DATA-107 — Deterministic stratified L0 sample.
 *
 * Replaces the rejected "first 50 of the persistent intersection"
 * algorithm (data-recovery-handoff/02 §4). The new algorithm:
 *
 *   1. Build the union of every symbol that ever appeared in any
 *      historical membership payload.
 *   2. Label each symbol's membership trajectory:
 *        persistent        present in every captured decision date
 *        entered           absent at the earliest date, present later
 *        exited            present at the earliest date, absent later
 *        entered_and_exited absent then present then absent again
 *   3. Add first membership year and trading board. Decision-time
 *      industry is NOT derivable from the captured payloads, so it is
 *      recorded as `unknown` together with an explicit blocker. It is
 *      never backfilled with a current label.
 *   4. Stable ordering key = sha256(protocolHash + '|' + symbol).
 *   5. Round-robin across every non-empty stratum until 50 are chosen.
 *   6. Emit l0-sample.json with per-symbol stratum, selection reason,
 *      ordering hash and evidence references.
 *
 * Selection never uses return, future survival, fame or strategy
 * selection. If entry/exit strata cannot be covered, the run FAILS
 * rather than silently falling back to the core intersection.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PROTOCOL_HASH } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const MEMBERSHIP_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks',
);
const PRICE_RAW_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots/prices/cs300/baostock_query_history_k_data_plus_raw',
);
const FUND_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots/fundamentals/cs300/baostock_query_profit_data',
);
const CORP_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots/corporate_actions/cs300/baostock_query_dividend_data',
);
const RUN_DIR = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P1-rework-20260716T000000Z');
const OUT_DIR = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample');

const SAMPLE_SIZE = 50;
const YEARS = ['2018', '2019', '2020', '2021'];

type Trajectory = 'persistent' | 'entered' | 'exited' | 'entered_and_exited';

function sha256(v: string): string {
  return createHash('sha256').update(v).digest('hex');
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((n) => join(dir, n)).filter((p) => statSync(p).isDirectory()).sort();
}

function boardOf(symbol: string): string {
  if (symbol.startsWith('688')) return 'star';
  if (symbol.startsWith('300') || symbol.startsWith('301')) return 'chinext';
  if (symbol.startsWith('6')) return 'main_shanghai';
  if (symbol.startsWith('0')) return 'main_shenzhen';
  if (symbol.startsWith('8') || symbol.startsWith('4')) return 'bse';
  return 'unknown';
}

interface SampleMember {
  symbol: string;
  trajectory: Trajectory;
  firstMembershipYear: string;
  lastMembershipYear: string;
  membershipDateCount: number;
  board: string;
  industry: 'unknown';
  orderingHash: string;
  selectionRound: number;
  selectionStratum: string;
  selectionReason: string;
  membershipEvidence: string[];
  hasRawPrices: boolean;
  hasFundamentals: boolean;
  hasCorporateActions: boolean;
}

function main(): number {
  console.log('DLV3-DATA-107 deterministic stratified L0 sample');
  console.log(`  membershipRoot=${relative(REPO_ROOT, MEMBERSHIP_ROOT)}`);
  console.log(`  protocolHash=${PROTOCOL_HASH}`);
  console.log(`  sampleSize=${SAMPLE_SIZE}`);

  // ---- 1. union of every symbol that ever appeared ----
  const decisionDates = listDirs(MEMBERSHIP_ROOT)
    .map((d) => d.split(/[\\/]/).pop()!)
    .sort();
  if (decisionDates.length === 0) {
    process.stderr.write('FAIL: no membership snapshots found\n');
    process.exit(1);
  }
  const membershipByDate = new Map<string, Set<string>>();
  const evidenceBySymbol = new Map<string, string[]>();

  for (const date of decisionDates) {
    const payloadPath = join(MEMBERSHIP_ROOT, date, 'payload.json');
    const payload = JSON.parse(readFileSync(payloadPath, 'utf8')) as { rows: string[][] };
    const set = new Set<string>();
    for (const row of payload.rows) {
      const bare = row[1].split('.', 2)[1]!;
      set.add(bare);
      const list = evidenceBySymbol.get(bare) ?? [];
      list.push(relative(REPO_ROOT, payloadPath));
      evidenceBySymbol.set(bare, list);
    }
    membershipByDate.set(date, set);
  }

  const union = Array.from(evidenceBySymbol.keys()).sort();
  console.log(`  decisionDates=${decisionDates.length} unionSymbols=${union.length}`);

  // ---- 2. trajectory label ----
  const candidates: SampleMember[] = [];
  for (const symbol of union) {
    const present: boolean[] = decisionDates.map((d) => membershipByDate.get(d)!.has(symbol));
    const firstIdx = present.findIndex(Boolean);
    const lastIdx = present.lastIndexOf(true);
    const everPresent = present.some(Boolean);
    const absentEarly = !present[0]!;
    const absentLate = !present[present.length - 1]!;
    const middleAbsent = present.slice(firstIdx, lastIdx + 1).some((v) => !v);

    let trajectory: Trajectory;
    if (!everPresent) continue;
    else if (present.every(Boolean)) trajectory = 'persistent';
    else if (absentEarly && absentLate) trajectory = 'entered_and_exited';
    else if (absentEarly) trajectory = 'entered';
    else trajectory = 'exited';

    const membershipYears = decisionDates.filter((_, i) => present[i]);
    candidates.push({
      symbol,
      trajectory,
      firstMembershipYear: membershipYears[0]!.slice(0, 4),
      lastMembershipYear: membershipYears[membershipYears.length - 1]!.slice(0, 4),
      membershipDateCount: membershipYears.length,
      board: boardOf(symbol),
      // Industry cannot be derived from captured payloads; never backfilled.
      industry: 'unknown',
      orderingHash: sha256(`${PROTOCOL_HASH}|${symbol}`),
      selectionRound: -1,
      selectionStratum: '',
      selectionReason: '',
      membershipEvidence: (evidenceBySymbol.get(symbol) ?? []).slice(0, 3),
      hasRawPrices: YEARS.every((y) => existsSync(join(PRICE_RAW_ROOT, symbol, y, 'payload.json'))),
      hasFundamentals: YEARS.every((y) => existsSync(join(FUND_ROOT, symbol, y, 'payload.json'))),
      hasCorporateActions: YEARS.every((y) => existsSync(join(CORP_ROOT, symbol, y, 'payload.json'))),
    });
  }

  const trajectoryCounts: Record<string, number> = {};
  for (const c of candidates) trajectoryCounts[c.trajectory] = (trajectoryCounts[c.trajectory] ?? 0) + 1;
  console.log(`  trajectories=${JSON.stringify(trajectoryCounts)}`);

  // ---- 3. strata ----
  const strata = new Map<string, SampleMember[]>();
  function pushStratum(name: string, m: SampleMember): void {
    if (!strata.has(name)) strata.set(name, []);
    strata.get(name)!.push(m);
  }
  for (const c of candidates) {
    pushStratum(`trajectory:${c.trajectory}`, c);
    pushStratum(`firstYear:${c.firstMembershipYear}`, c);
    pushStratum(`board:${c.board}`, c);
    // Industry stratum is intentionally empty and recorded as a blocker.
    pushStratum('industry:unknown', c);
  }
  // Deterministic ordering inside every stratum.
  for (const list of strata.values()) {
    list.sort((a, b) => (a.orderingHash < b.orderingHash ? -1 : a.orderingHash > b.orderingHash ? 1 : 0));
  }
  const stratumNames = Array.from(strata.keys()).sort();
  console.log(`  strata=${JSON.stringify(Object.fromEntries(stratumNames.map((s) => [s, strata.get(s)!.length])))}`);

  // ---- 4/5. round-robin across non-empty strata ----
  const cursors = new Map<string, number>();
  for (const s of stratumNames) cursors.set(s, 0);
  const chosen = new Map<string, SampleMember>();
  let round = 0;
  while (chosen.size < SAMPLE_SIZE && round < SAMPLE_SIZE * 4) {
    let progressed = false;
    for (const s of stratumNames) {
      if (chosen.size >= SAMPLE_SIZE) break;
      const list = strata.get(s)!;
      let cursor = cursors.get(s)!;
      while (cursor < list.length && chosen.has(list[cursor]!.symbol)) cursor += 1;
      if (cursor >= list.length) {
        cursors.set(s, cursor);
        continue;
      }
      const pick = list[cursor]!;
      cursors.set(s, cursor + 1);
      if (chosen.has(pick.symbol)) continue;
      pick.selectionRound = round;
      pick.selectionStratum = s;
      pick.selectionReason =
        `round=${round} stratum=${s} orderingHash=${pick.orderingHash} ` +
        `(sha256(protocolHash|symbol)); no return, survival or selection input used`;
      chosen.set(pick.symbol, pick);
      progressed = true;
    }
    if (!progressed) break;
    round += 1;
  }

  const sample = Array.from(chosen.values()).sort((a, b) =>
    a.orderingHash < b.orderingHash ? -1 : a.orderingHash > b.orderingHash ? 1 : 0,
  );

  // ---- 6. coverage of strata ----
  const sampleTrajectories: Record<string, number> = {};
  for (const s of sample) sampleTrajectories[s.trajectory] = (sampleTrajectories[s.trajectory] ?? 0) + 1;
  const hasEntered = (sampleTrajectories['entered'] ?? 0) > 0;
  const hasExited = (sampleTrajectories['exited'] ?? 0) > 0;
  const hasEnteredAndExited = (sampleTrajectories['entered_and_exited'] ?? 0) > 0;

  const missingData = {
    rawPrices: sample.filter((s) => !s.hasRawPrices).map((s) => s.symbol),
    fundamentals: sample.filter((s) => !s.hasFundamentals).map((s) => s.symbol),
    corporateActions: sample.filter((s) => !s.hasCorporateActions).map((s) => s.symbol),
  };

  const sampleHash = sha256(sample.map((s) => `${s.symbol}:${s.orderingHash}`).sort().join('\n'));

  const out = {
    schemaVersion: 'dividend-low-vol-stock-v3.l0-sample.v1',
    protocolHash: PROTOCOL_HASH,
    generatedAt: new Date().toISOString(),
    algorithm:
      'union of all captured historical constituents -> trajectory label -> strata ' +
      '(trajectory, firstMembershipYear, board, industry) -> stable sha256(protocolHash|symbol) ' +
      'ordering -> round-robin across every non-empty stratum until 50',
    supersedesAlgorithm:
      'first 50 of the persistent intersection (rejected: survivor bias, no entry/exit strata)',
    sampleSize: sample.length,
    sampleHash,
    determinism:
      'the same membership payloads always yield the same sampleHash; no network input',
    decisionDateCount: decisionDates.length,
    unionSymbolCount: union.length,
    trajectoryCounts,
    sampleTrajectoryCounts: sampleTrajectories,
    strataSizes: Object.fromEntries(stratumNames.map((s) => [s, strata.get(s)!.length])),
    selectionRounds: round,
    entryExitStrataCovered: { entered: hasEntered, exited: hasExited, enteredAndExited: hasEnteredAndExited },
    industryStrataCoverage: 'blocked',
    industryNote:
      'Decision-time industry is not derivable from the captured membership/price/fundamental ' +
      'payloads. It is recorded as `unknown` for every symbol and is NEVER backfilled with a ' +
      'current industry label. This remains a blocking data gap (see blocked-data-items.json).',
    missingDataForSelectedSymbols: missingData,
    symbols: sample,
  };

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, 'l0-sample.json'), `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  mkdirSync(RUN_DIR, { recursive: true });
  writeFileSync(join(RUN_DIR, 'l0-sample-hash.txt'), `${sampleHash}\n`, 'utf8');

  console.log('');
  console.log(`  sampleSize=${sample.length} sampleHash=${sampleHash}`);
  console.log(`  sampleTrajectories=${JSON.stringify(sampleTrajectories)}`);
  console.log(`  entryExitCovered entered=${hasEntered} exited=${hasExited} enteredAndExited=${hasEnteredAndExited}`);
  console.log(`  selectionRounds=${round}`);
  console.log(`  missing rawPrices=${missingData.rawPrices.length} fundamentals=${missingData.fundamentals.length} corporateActions=${missingData.corporateActions.length}`);
  if (missingData.rawPrices.length > 0) {
    console.log(`    rawPrice missing symbols: ${missingData.rawPrices.slice(0, 20).join(',')}`);
  }
  console.log(`  wrote ${relative(REPO_ROOT, join(OUT_DIR, 'l0-sample.json'))}`);

  // Falsifiable: the sample must not be the persistent-intersection prefix,
  // and it must actually include entry/exit trajectories.
  const corePrefix = candidates
    .filter((c) => c.trajectory === 'persistent')
    .sort((a, b) => (a.orderingHash < b.orderingHash ? -1 : 1))
    .slice(0, SAMPLE_SIZE)
    .map((c) => c.symbol);
  const isSameAsRejectedAlgorithm =
    sample.length === SAMPLE_SIZE &&
    sample.map((s) => s.symbol).join(',') === corePrefix.join(',');

  const ok =
    sample.length === SAMPLE_SIZE &&
    hasEntered &&
    hasExited &&
    !isSameAsRejectedAlgorithm;

  console.log('');
  console.log(`  sameAsRejectedAlgorithm=${isSameAsRejectedAlgorithm}`);
  console.log(
    ok
      ? 'PASS: DLV3-DATA-107 stratified sample covers entry AND exit strata'
      : 'FAIL: sample does not satisfy the stratification requirement',
  );
  return ok ? 0 : 1;
}

process.exit(main());
