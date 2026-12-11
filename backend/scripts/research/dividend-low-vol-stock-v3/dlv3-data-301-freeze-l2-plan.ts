#!/usr/bin/env node
/**
 * DLV3-DATA-301 — freeze the L2 plan.
 *
 * The L2 plan is produced by the SAME plan builder as L1, with the L2 scope.
 * Nothing is re-invented: the identity builder, the field registry and the
 * partition rules are shared, and only the window boundaries and the
 * level/gate labels differ.
 *
 * The plan is written BEFORE any L2 fact is read. The three identity sets and
 * every coverage denominator are materialised from the plan, so a missing
 * datum can only raise `missing`; it can never shrink a denominator.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CANON_V2, canonicalJson, dataQualificationDecisionDates, forbiddenHoldoutDates, L2_SCOPE, researchReadableDecisionDates, scopeYears  } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import { buildReadPolicy } from '../../../src/research/dividend-low-vol-stock-v3/data/l2-access-policy.js';
import {
  buildCorePitIdentities, buildScopedIdentities, decisionDatesFromCalendar, expectedTradingDates,
  membersOn, verifyMembershipClosure, type MembershipInterval,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-identities.js';
import { FIELD_REGISTRY } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-registry.js';
import { EXPECTED_V3_HASH } from '../../../src/research/dividend-low-vol-stock-v3/protocol/protocol-v3.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_ROOT = arg('root', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/l1-runs', RUN_ID ?? ''));
const SCOPE = L2_SCOPE;
const PROTOCOL_V1_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';
const PROTOCOL_V2_HASH = '7875b888b226e5ec837fda92544c08de07569f9ae5038f2cd0e258bab2f53c8d';

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const sha256Of = (v: string): string => createHash('sha256').update(v).digest('hex');

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  const planDir = join(RUN_ROOT, 'plan');
  mkdirSync(planDir, { recursive: true });
  const bronze = join(RUN_ROOT, 'bronze');

  // ------------------------------------------- membership intervals (frozen)
  const memDir = join(bronze, 'membership');
  const snapshotDates = existsSync(memDir)
    ? readdirSync(memDir).filter((d) => statSync(join(memDir, d)).isDirectory()).sort()
    : [];
  const membersAt = new Map<string, string[]>();
  for (const d of snapshotDates) {
    const p = join(memDir, d, 'payload.json');
    if (!existsSync(p)) continue;
    try {
      const j = JSON.parse(readFileSync(p, 'utf8')) as { rows: Array<{ code?: string }> };
      membersAt.set(d, j.rows.map((r) => String(r.code ?? '').split('.')[1] ?? '').filter(Boolean).sort());
    } catch { /* an unreadable snapshot is simply not a member source */ }
  }
  const intervals: MembershipInterval[] = [];
  for (let i = 0; i < snapshotDates.length; i += 1) {
    const from = snapshotDates[i]!;
    const next = snapshotDates[i + 1];
    intervals.push({
      effectiveFrom: from,
      effectiveTo: next ? new Date(Date.parse(`${next}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : null,
      memberCount: membersAt.get(from)?.length ?? 0,
      members: membersAt.get(from) ?? [],
    });
  }

  // ------------------------------------------------------ calendar + identities
  const benchPath = join(bronze, 'benchmark/sh.000300/payload.json');
  const bench = existsSync(benchPath)
    ? (JSON.parse(readFileSync(benchPath, 'utf8')) as { rows: Array<{ date: string }> })
    : { rows: [] as Array<{ date: string }> };
  const tradingDates = bench.rows.map((r) => r.date).filter(Boolean).sort();
  const allDecisionDates = decisionDatesFromCalendar(tradingDates, SCOPE);
  // G3-R1-01: DATA QUALIFICATION covers the COMPLETE formal window, hold-out
  // included. The research READ window is a separate, narrower contract and is
  // enforced by the access policy, not by shrinking a denominator.
  const decisionDates = dataQualificationDecisionDates(allDecisionDates, SCOPE);
  const researchReadableDates = researchReadableDecisionDates(allDecisionDates, SCOPE);
  const frozenHoldoutDates = forbiddenHoldoutDates(allDecisionDates, SCOPE);
  const expTrading = expectedTradingDates(tradingDates, SCOPE);   // COMPLETE formal window
  const closure = verifyMembershipClosure(intervals, decisionDates, SCOPE.membershipAnchor);

  const membersByDecisionDate = new Map<string, string[]>();
  for (const d of decisionDates) membersByDecisionDate.set(d, membersOn(intervals, d) ?? []);
  const universe = [...new Set(intervals.flatMap((iv) => iv.members))].sort();
  const years = scopeYears(SCOPE);

  const priceIds = buildScopedIdentities(intervals, decisionDates, 'decisionPrice');
  const stateIds = buildScopedIdentities(intervals, expTrading, 'tradeState');
  // The core PIT identity set comes from the SHARED builder, so the plan and
  // the normalizer can never disagree about its size.
  const periodsBySymbol = new Map<string, string[]>();
  for (const s of universe) periodsBySymbol.set(s, years.map((y) => String(y)));
  const sharedIds = buildCorePitIdentities(
    FIELD_REGISTRY as never,
    membersByDecisionDate,
    decisionDates,
    periodsBySymbol,
  );
  // The core PIT identity set comes from the SHARED builder, so the plan and
  // the normalizer can never disagree about its size.
  const fieldIdentities: Array<{ fieldId: string; scope: string; symbol: string; decisionAt: string | null; year: number | null; key: string }> =
    sharedIds.identities.map((key) => {
      const parts = key.split('|');
      const fieldId = parts[0]!;
      const symbol = parts[1]!;
      const third = parts[2];
      const isYear = third !== undefined && /^[0-9]{4}$/.test(third);
      return {
        fieldId, symbol, key,
        scope: third === undefined ? 'universeSymbol' : isYear ? 'symbolYear' : 'decisionDate',
        decisionAt: third !== undefined && !isYear ? third : null,
        year: isYear ? Number(third) : null,
      };
    });
  const perField: Record<string, number> = {};
  for (const i of fieldIdentities) perField[i.fieldId] = (perField[i.fieldId] ?? 0) + 1;

  // ------------------------------------------------------------- split bounds
  const trainValidation: Record<string, string> = {
    development: `${SCOPE.decisionWindow.from}..${SCOPE.holdoutFrom.slice(0, 4)}-09-30`,
    validation: `${SCOPE.holdoutFrom.slice(0, 4)}-01-01..${SCOPE.holdoutFrom}`,
    finalHoldout: `${SCOPE.holdoutFrom}..2026-09-30`,
  };

  const readPolicy = buildReadPolicy(SCOPE, allDecisionDates);

  // The counts below are DERIVED from the membership snapshots and the formal
  // calendar. They are compared against the values the Codex review expects,
  // but the expected values are an ASSERTION, never an input: a mismatch fails
  // the plan instead of silently adopting either side.
  const derivedCounts = {
    allDecisionDates: decisionDates.length,
    developmentDates: researchReadableDates.length,
    finalHoldoutDates: frozenHoldoutDates.length,
    decisionPrice: priceIds.identities.length,
    tradeState: stateIds.identities.length,
    corePit: fieldIdentities.length,
  };
  const expectedByReview = {
    allDecisionDates: 60, developmentDates: 48, finalHoldoutDates: 12,
    decisionPrice: 18000, tradeState: 363300, corePit: 274390,
    source: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/PHASE_3_GATE_3_FIRST_CANDIDATE_CODEX_REVIEW.md',
  };
  const countMismatches = Object.entries(expectedByReview)
    .filter(([k, v]) => typeof v === 'number' && derivedCounts[k as keyof typeof derivedCounts] !== v)
    .map(([k, v]) => `${k}: derived ${String(derivedCounts[k as keyof typeof derivedCounts])} != review ${String(v)}`);
  if (countMismatches.length > 0) {
    process.stderr.write(`FROZEN PLAN DENOMINATOR MISMATCH: ${countMismatches.join('; ')}\n`);
    return 1;
  }

  const plan = {
    id: 'L2_PLAN', runId: RUN_ID, dataLevel: 'L2', gateId: 'G3',
    derivedCounts, expectedByReview, countMismatches,
    protocolHash: EXPECTED_V3_HASH, protocolV1Hash: PROTOCOL_V1_HASH,
    protocolV2Hash: PROTOCOL_V2_HASH, protocolV3Hash: EXPECTED_V3_HASH,
    decisionWindow: SCOPE.decisionWindow,
    warmupWindow: SCOPE.warmupWindow,
    forbiddenHoldout: { from: SCOPE.holdoutFrom, to: '2026-09-30' },
    temporalScopeCeiling: SCOPE.scopeCeiling,
    membershipAnchorDate: SCOPE.membershipAnchor,
    observationYears: years,
    trainValidationBounds: trainValidation,
    evaluationEntryPointsClosed: true,
    identitySets: {
      decisionPrice: { count: priceIds.identities.length, source: 'active member x decisionDate' },
      tradeState: { count: stateIds.identities.length, source: 'active member x expectedTradingDate' },
      corePit: { count: fieldIdentities.length, source: 'per-field frozen identity shapes', perField },
    },
    canonicalizationVersion: CANON_V2,
    dataQualificationWindow: { from: SCOPE.decisionWindow.from, to: SCOPE.decisionWindow.to, decisionDates: decisionDates.length },
    researchReadPolicy: readPolicy,
    researchReadableDecisionDates: researchReadableDates.length,
    forbiddenHoldoutDecisionDates: frozenHoldoutDates.length,
    holdoutPolicy: 'the hold-out IS qualified as data (existence, PIT visibility, unit, lineage, conflict, hash) but is never readable for selection, tuning, performance or holdings; the guard code is IN_FINAL_HOLDOUT',
    universeSize: universe.length,
    membershipClosure: { anchorPresent: closure.anchorPresent, overlaps: closure.overlaps.length, gaps: closure.gaps.length, uniqueIdentity: closure.uniqueIdentity, ok: closure.ok, problems: closure.problems },
    denominators: {
      rule: 'produced by the frozen plan; a missing datum only raises `missing`',
      membership: priceIds.identities.length,
      decisionPrice: priceIds.identities.length,
      tradeState: stateIds.identities.length,
      corePit: fieldIdentities.length,
    },
    domainPlan: [
      { domain: 'historical_index_membership', identity: '(effectiveDate)', expected: snapshotDates.length },
      { domain: 'raw_daily_prices_and_trade_status', identity: '(symbol, tradeDate)', expected: 'every index trading day in [warmup.from, scopeCeiling]' },
      { domain: 'profit_and_cashflow_fundamentals', identity: '(symbol, statDate)', expected: 'every reporting year in the observation years' },
      { domain: 'corporate_actions_and_dividends', identity: '(symbol, announcementYear, actionIdentity)', expected: 'every symbol-year partition' },
      { domain: 'historical_industry_intervals', identity: '(symbol, effectiveFrom)', expected: 'the CNINFO authority set' },
      { domain: 'security_master_and_listing_history', identity: '(symbol)', expected: universe.length },
      { domain: 'total_return_benchmark', identity: '(tradeDate)', expected: 'every index trading day' },
      { domain: 'authority_cninfo', identity: '(domain, symbol)', expected: 'the authority manifest' },
    ],
  };
  writeFileSync(join(planDir, 'partition-plan-L2.json'), canonical(plan), 'utf8');
  writeFileSync(join(planDir, 'membership-intervals-L2.json'), canonical({
    id: 'L2_MEMBERSHIP_INTERVALS', runId: RUN_ID, snapshotDates, intervals, closure,
    currentConstituentBackfill: 'FORBIDDEN',
  }), 'utf8');
  writeFileSync(join(planDir, 'universe-L2.json'), canonical({
    id: 'L2_UNIVERSE', runId: RUN_ID, count: universe.length, symbols: universe,
    anchorPresent: closure.anchorPresent, universeHash: sha256Of(JSON.stringify(universe)),
  }), 'utf8');
  writeFileSync(join(planDir, 'decision-calendar-L2.json'), canonical({
    id: 'L2_DECISION_CALENDAR', runId: RUN_ID, decisionWindow: SCOPE.decisionWindow,
    warmupWindow: SCOPE.warmupWindow, forbiddenHoldout: { from: SCOPE.holdoutFrom, to: '2026-09-30' },
    temporalScopeCeiling: SCOPE.scopeCeiling, tradingDayCount: tradingDates.length,
    dataQualificationDecisionDateCount: decisionDates.length,
    researchReadableDecisionDateCount: researchReadableDates.length,
    forbiddenHoldoutDecisionDateCount: frozenHoldoutDates.length,
    expectedTradingDateCount: expTrading.length,
    readPolicy,
    decisionDates, researchReadableDates, frozenHoldoutDates, trainValidationBounds: trainValidation,
  }), 'utf8');
  writeFileSync(join(planDir, 'expected-identities-L2.json'), canonical({
    id: 'L2_EXPECTED_IDENTITIES', runId: RUN_ID,
    decisionPriceIdentities: priceIds.identities,
    tradeStateIdentities: stateIds.identities,
    corePitIdentities: fieldIdentities.map((i) => i.key),
    fieldIdentities,
    counts: { decisionPrice: priceIds.identities.length, tradeState: stateIds.identities.length, corePit: fieldIdentities.length, perField },
    construction: 'from the frozen plan; never from the files that happen to exist',
  }), 'utf8');
  writeFileSync(join(planDir, 'strategy-field-requirements-L2.json'), canonical({
    id: 'L2_STRATEGY_FIELD_REQUIREMENTS', runId: RUN_ID,
    protocolHash: EXPECTED_V3_HASH, protocolV1Hash: PROTOCOL_V1_HASH,
    protocolV2Hash: PROTOCOL_V2_HASH, protocolV3Hash: EXPECTED_V3_HASH,
    hardFilterCount: FIELD_REGISTRY.length, requirements: FIELD_REGISTRY,
    contentHash: sha256Of(canonical(FIELD_REGISTRY)),
    immutability: 'E01..E17 are fixed by the frozen protocol; the executor may not form a smaller core set',
  }), 'utf8');
  writeFileSync(join(planDir, 'plan-manifest-L2.json'), canonical({
    id: 'L2_PLAN_MANIFEST', runId: RUN_ID,
    planHash: sha256Of(canonical(plan)),
    artifacts: readdirSync(planDir).filter((f) => f !== 'plan-manifest-L2.json').sort(),
  }), 'utf8');

  process.stdout.write('DLV3-DATA-301 L2 plan frozen\n');
  process.stdout.write('==================================\n');
  process.stdout.write(`  runId=${RUN_ID} dataLevel=L2 gateId=G3\n`);
  process.stdout.write(`  decision window ${SCOPE.decisionWindow.from}..${SCOPE.decisionWindow.to}\n`);
  process.stdout.write(`  warmup ${SCOPE.warmupWindow.from}..${SCOPE.warmupWindow.to}  holdout from ${SCOPE.holdoutFrom}\n`);
  process.stdout.write(`  universe=${universe.length} dataQualificationDates=${decisionDates.length} (development=${researchReadableDates.length} holdout=${frozenHoldoutDates.length}) tradingDays=${tradingDates.length}\n`);
  process.stdout.write(`  readPolicy: data qualification ${SCOPE.decisionWindow.from}..${SCOPE.decisionWindow.to}; research reads forbidden from ${SCOPE.holdoutFrom} (IN_FINAL_HOLDOUT)\n`);
  process.stdout.write(`  identities: decisionPrice=${priceIds.identities.length} tradeState=${stateIds.identities.length} corePit=${fieldIdentities.length}\n`);
  process.stdout.write(`  membership closure ok=${closure.ok} anchor=${closure.anchorPresent} overlaps=${closure.overlaps.length} gaps=${closure.gaps.length}\n`);
  return 0;
}

process.exit(main());
