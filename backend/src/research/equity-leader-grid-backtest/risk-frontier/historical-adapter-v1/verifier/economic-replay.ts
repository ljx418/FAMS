/** Independent complete ledger closure, retained from accepted verifier-v3.
 * Only the explicitly dated quantity context is new; producer resolvers are not used. */
import type { E3Event, E3Fixture } from '../../shared-v3/types.js';
import { e3CanonicalDigest } from '../../shared-v3/canonical.js';
import type { Phase41Dataset } from '../dataset.js';
import type { Phase41DateRule } from '../date-rules.js';
import { ELG_PHASE41_INITIAL_CASH_FEN, ELG_PHASE41_DEPTH_PROFILE_ID, ELG_PHASE41_DURATION_POLICY_ID } from '../constants.js';
import { v3ReplayJournal } from './full-replay/replay.js';
import { v3CanonicalJson } from './full-replay/projector.js';
import type { V3Fixture, V3QuantityRule } from './full-replay/types.js';
import type { V41SignalDerivation } from './signal.js';

export function v41RulesForDate(dataset: Phase41Dataset, date: string): ReadonlyMap<string, Phase41DateRule> {
  const rules = new Map<string, Phase41DateRule>();
  for (const fact of dataset.factsBySession.get(date) ?? []) {
    const matches = dataset.rules.filter(rule => rule.exchange === fact.exchange && rule.board === fact.board
      && rule.effectiveFrom <= date && (rule.effectiveTo === null || date < rule.effectiveTo));
    if (matches.length !== 1) throw new Error(`independent replay ambiguous/missing rule ${fact.memberKey} at ${date}`);
    rules.set(fact.memberKey, matches[0]!);
  }
  return rules;
}

export function verifyCompleteEconomicReplay(input: {
  dataset: Phase41Dataset;
  armId: string; cellId: string; costBps: number;
  fixture: E3Fixture;
  events: readonly E3Event[];
  finalState: unknown;
  expectedSignal: V41SignalDerivation;
}): { failures: string[]; checkedCount: number; independentEconomicDigest: string } {
  const failures: string[] = [];
  const expectedCell = `${input.armId}|${input.costBps}bp|${input.dataset.manifest.calendar.decisionDate}`;
  if (!['ELG-R15-CONTROL', 'ELG-C4-CONTROL', 'ELG-C4-D3-ATR15', 'ELG-C4-D4-ATR20'].includes(input.armId)
      || ![5, 20, 50].includes(input.costBps) || input.cellId !== expectedCell
      || input.fixture.schemaVersion !== 'fams.elg-e3.fixture.v1'
      || input.fixture.fixtureId !== `phase41|${expectedCell}` || input.fixture.cellId !== expectedCell
      || input.fixture.armId !== input.armId || input.fixture.costSliceId !== `${input.costBps}bp`
      || input.fixture.depthProfileId !== ELG_PHASE41_DEPTH_PROFILE_ID
      || input.fixture.durationPolicyId !== ELG_PHASE41_DURATION_POLICY_ID
      || input.fixture.sourceFixturePath !== `synthetic|${expectedCell}`
      || input.fixture.sourceFixtureSha256 !== e3CanonicalDigest({ cellId: expectedCell, manifest: input.dataset.manifest.shards })) {
    failures.push('execution fixture identity differs from trusted arm/cell/cost/BASE/OFF');
  }
  const initialization = input.fixture.initialization;
  if (initialization.initialCashFen !== ELG_PHASE41_INITIAL_CASH_FEN
      || Object.entries(initialization).some(([key, value]) => key !== 'initialCashFen'
        && (!Array.isArray(value) || value.length !== 0))) {
    failures.push('historical adapter requires its frozen empty-cash opening; inherited state is not admissible');
  }
  const sourceByDate = new Map([...input.dataset.factsBySession].map(([date, facts]) =>
    [date, new Map(facts.map(fact => [fact.memberKey, fact]))] as const));
  const calendar = input.dataset.manifest.calendar.sessions;
  const economicDates = calendar.slice(calendar.indexOf(input.dataset.manifest.calendar.decisionDate));
  if (JSON.stringify(input.fixture.sessions.map(row => row.sessionDate)) !== JSON.stringify(economicDates)) {
    failures.push('economic calendar differs from the admitted decision/execution boundary');
  }
  let factChecks = 0;
  const contexts: Record<number, Record<string, V3QuantityRule>> = Object.create(null);
  for (const [offset, session] of input.fixture.sessions.entries()) {
    const expectedDate = economicDates[offset];
    const expectedClose = `${expectedDate}T07:00:00Z`;
    if (session.sessionIndex !== offset || session.isCanonicalSession !== true || session.sessionCloseAt !== expectedClose
        || session.expectedVectorId !== e3CanonicalDigest({ cellId: expectedCell, sessionDate: expectedDate })
        || session.sessionFact.sessionIndex !== offset || session.sessionFact.sessionDate !== expectedDate
        || session.sessionFact.sessionCloseAt !== expectedClose || session.sessionFact.isCanonicalSession !== true
        || session.sessionFact.factId !== `fact|${expectedCell}|session|${offset}`
        || session.sessionFact.factSha256 !== e3CanonicalDigest({ cellId: expectedCell, sessionIndex: offset, sessionDate: expectedDate, regime: input.expectedSignal.regime })) {
      failures.push(`execution session metadata differs at ${expectedDate}`);
    }
    const target = session.sessionFact;
    const signal = input.expectedSignal;
    if (target.regime !== signal.regime || target.breadth20Ppm !== Math.round(signal.breadth20 * 1_000_000)
        || target.breadth60Ppm !== Math.round(signal.breadth60 * 1_000_000)
        || v3CanonicalJson(target.selectedSymbols) !== v3CanonicalJson(signal.selectedSymbols)
        || v3CanonicalJson(target.symbolWeights) !== v3CanonicalJson(signal.symbolWeights)) {
      failures.push(`execution target differs from the independent frozen signal at ${session.sessionDate}`);
    }
    const facts = input.dataset.factsBySession.get(session.sessionDate);
    if (facts === undefined) throw new Error(`independent replay missing session ${session.sessionDate}`);
    const expectedActions = input.dataset.actions.filter(action =>
      action.exDate === expectedDate
      && Date.parse(action.announcedAt) <= Date.parse(expectedClose));
    if (v3CanonicalJson([...session.companyActionFacts].sort((a, b) => a.actionId.localeCompare(b.actionId)))
        !== v3CanonicalJson([...expectedActions].sort((a, b) => a.actionId.localeCompare(b.actionId)))) {
      failures.push(`company-action source exact set differs at ${session.sessionDate}`);
    }
    const observed = new Map(session.symbolFacts.map(fact => [fact.symbol, fact]));
    if (observed.size !== session.symbolFacts.length || observed.size !== facts.length) {
      failures.push(`execution source exact set differs at ${session.sessionDate}`);
    }
    const fullIndex = calendar.indexOf(session.sessionDate);
    for (const source of facts) {
      factChecks += 1;
      const declared = observed.get(source.memberKey);
      if (!declared) { failures.push(`execution source missing ${source.memberKey}`); continue; }
      const expected = {
        factId: `fact|${expectedCell}|${source.memberKey}|${session.sessionDate}`, trendValid: true,
        rawOpenFen: source.rawOpenFen, rawHighFen: source.rawHighFen,
        rawLowFen: source.rawLowFen, rawCloseFen: source.rawCloseFen,
        rawVolume: source.volume, maxFillQty: source.volume,
        qfqOpenFen: source.qfqOpenFen, qfqHighFen: source.qfqHighFen,
        qfqLowFen: source.qfqLowFen, qfqCloseFen: source.qfqCloseFen,
        upperLimitFen: source.upperLimitFen, lowerLimitFen: source.lowerLimitFen,
        isSt: source.isSt, isSuspended: source.isSuspended, grade: source.quality,
        observedAt: source.availableAt, effectiveAt: source.availableAt,
        rawProvenanceId: source.sourceRefs.join('|'), qfqProvenanceId: source.sourceRefs.join('|'),
        factSha256: e3CanonicalDigest({ cellId: input.fixture.cellId, sourceFact: source }),
      };
      for (const [key, value] of Object.entries(expected)) {
        if ((declared as unknown as Record<string, unknown>)[key] !== value) {
          failures.push(`execution source mismatch ${source.memberKey}/${session.sessionDate}/${key}`);
        }
      }
      let trueRangeSum = 0;
      for (let index = fullIndex - 19; index <= fullIndex; index += 1) {
        const current = sourceByDate.get(calendar[index]!)?.get(source.memberKey);
        const previous = sourceByDate.get(calendar[index - 1]!)?.get(source.memberKey);
        if (!current || !previous) throw new Error(`independent ATR endpoint missing ${source.memberKey}/${index}`);
        trueRangeSum += Math.max(current.qfqHighFen - current.qfqLowFen,
          Math.abs(current.qfqHighFen - previous.qfqCloseFen), Math.abs(current.qfqLowFen - previous.qfqCloseFen));
      }
      if (declared.qfqAtr20Fen !== Math.round(trueRangeSum / 20)) {
        failures.push(`independent ATR differs at full-calendar endpoint ${source.memberKey}/${session.sessionDate}`);
      }
    }
    const rules: Record<string, V3QuantityRule> = Object.fromEntries(v41RulesForDate(input.dataset, session.sessionDate));
    contexts[session.sessionIndex] = rules;
  }
  const fixture: V3Fixture = { ...input.fixture, quantityRulesBySession: contexts };
  const replay = v3ReplayJournal(fixture, input.events);
  for (const check of replay.checks) {
    if (!check.ok) failures.push(`complete replay ${check.checkId}: ${check.detail}`);
  }
  if (v3CanonicalJson(replay.state) !== v3CanonicalJson(input.finalState)) {
    failures.push('complete replay final state differs (including lots, reservations, orders, chains, fills, pending credits, receivables and liabilities)');
  }
  return { failures, checkedCount: replay.checks.length + factChecks + 1, independentEconomicDigest: e3CanonicalDigest(replay.state) };
}
