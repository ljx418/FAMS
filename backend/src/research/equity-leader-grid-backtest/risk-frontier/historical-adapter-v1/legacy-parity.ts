/** Execute the thirteen pinned accepted diagnostic inputs; never alter their bytes. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { e3RunFixture } from '../engine-v3/runner.js';
import { phase41RunFixture } from './producer/runner.js';
import { buildPhase41FixtureRules } from './fixtures.js';
import { loadPhase41Authority } from './authority.js';
import { ELG_PHASE41_INPUT_MANIFEST_REPO_PATH } from './constants.js';
import { e3CanonicalDigest } from '../shared-v3/canonical.js';
import type { Phase41DateRule } from './date-rules.js';
import type { E3Event, E3Fixture } from '../shared-v3/types.js';
import { v3ReplayJournal } from './verifier/full-replay/replay.js';

export function phase41LegacyParity(): { ok: boolean; fixtures: { path: string; equal: boolean; independentlyVerified: boolean; oldState: string; newState: string; failures: readonly string[]; eventKinds: string[]; orderReasons: string[]; resolutionReasons: string[]; chainKinds: string[] }[] } {
  loadPhase41Authority();
  const manifest = JSON.parse(readFileSync(resolve('/repo', ELG_PHASE41_INPUT_MANIFEST_REPO_PATH), 'utf8')) as {
    entries: { path: string; byteLength: number; sha256: string }[] };
  const fixtures = manifest.entries.filter(row => row.path.includes('/snapshot/inputs/fixtures/') && row.path.endsWith('.json'));
  if (fixtures.length !== 13) throw new Error('PHASE41_LEGACY_EXACT_SET_REFUSED');
  const rows = fixtures.map(entry => {
    const bytes = readFileSync(resolve('/repo', entry.path));
    if (bytes.length !== entry.byteLength || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error('PHASE41_LEGACY_INPUT_DRIFT');
    const fixture = JSON.parse(bytes.toString('utf8')) as E3Fixture;
    if (fixture.schemaVersion !== 'fams.elg-e3.fixture.v1' || !Array.isArray(fixture.initialization.attemptResolutions)) throw new Error('PHASE41_LEGACY_SCHEMA_REFUSED');
    const rule = { ...buildPhase41FixtureRules()[0]!, minSellQty: 1, sellQtyStep: 1 };
    const symbols = new Set([...fixture.sessions.flatMap(session => session.symbolFacts.map(fact => fact.symbol)),
      ...fixture.initialization.orders.map(order => order.symbol), ...fixture.initialization.lots.map(lot => lot.symbol)]);
    const contexts = new Map(fixture.sessions.map(session => [session.sessionDate,
      new Map([...symbols].map(symbol => [symbol, rule])) as ReadonlyMap<string, Phase41DateRule>]));
    const old = e3RunFixture(fixture), candidate = phase41RunFixture(fixture, contexts);
    const replay = v3ReplayJournal(fixture, candidate.journal.events);
    const oldState = e3CanonicalDigest(old.finalState), newState = e3CanonicalDigest(candidate.finalState);
    return { path: entry.path, equal: oldState === newState && e3CanonicalDigest(old.journal.events) === e3CanonicalDigest(candidate.journal.events),
      independentlyVerified: replay.ok && e3CanonicalDigest(replay.state) === newState,
      oldState, newState, failures: replay.failedCheckIds,
      eventKinds: [...new Set(candidate.journal.events.map(event => event.kind))].sort(),
      orderReasons: [...new Set(candidate.journal.events.filter(event => event.kind === 'ORDER_CREATED')
        .map(event => String((event.payload.order as { reason: string }).reason)))].sort(),
      resolutionReasons: [...new Set(candidate.journal.events.filter(event => event.kind === 'ORDER_NO_FILL_TERMINATED' || event.kind === 'ORDER_FILL_COMMITTED')
        .map(event => String((event.payload.resolution as { reasonCode: string }).reasonCode)))].sort(),
      chainKinds: [...new Set(candidate.journal.events.filter(event => event.kind === 'CHAIN_CREATED')
        .map(event => String((event.payload.chain as { kind: string }).kind)))].sort() };
  });
  return { ok: rows.every(row => row.equal && row.independentlyVerified), fixtures: rows };
}

/** Two explicit component variants; never historical/forward evidence. */
export function phase41ControlledFundingAndNoIntent(): {
  fundingReason: string; fundingFillCount: number; fundingVerified: boolean;
  noIntentOrderCount: number; noIntentFillCount: number; noIntentVerified: boolean;
} {
  const accepted = phase41LegacyParity();
  if (!accepted.ok) throw new Error('PHASE41_CONTROL_REQUIRES_INHERITED_PARITY');
  const manifest = JSON.parse(readFileSync(resolve('/repo', ELG_PHASE41_INPUT_MANIFEST_REPO_PATH), 'utf8')) as { entries: { path: string }[] };
  const entry = manifest.entries.find(row => row.path.endsWith('/positive-proposal-allocation-failure.json'))!;
  const base = JSON.parse(readFileSync(resolve('/repo', entry.path), 'utf8')) as E3Fixture;
  const seed = base.initialization.orders[0]!;
  const rule = buildPhase41FixtureRules()[0]!;
  const contexts = new Map(base.sessions.map(session => [session.sessionDate,
    new Map(session.symbolFacts.map(fact => [fact.symbol, rule]))]));
  const funding: E3Fixture = { ...base, initialization: { ...base.initialization, initialCashFen: 1,
    orders: [{ ...seed, orderId: 'synthetic-funding-shortfall-order', side: 'buy', reason: 'REBALANCE_BUY',
      orderType: 'MARKETABLE_RAW_OPEN_BUY', state: 'SUBMITTED' }],
    reservations: [{ reservationId: 'synthetic-zero-reservation', orderId: 'synthetic-funding-shortfall-order',
      initialAmountFen: 0, remainingAmountFen: 0, state: 'ACTIVE' }], lots: [], positionPolicies: [] } };
  const cashOnly: E3Fixture = { ...base, initialization: { ...base.initialization, orders: [], lots: [], positionPolicies: [] } };
  const runFunding = phase41RunFixture(funding, contexts), runCash = phase41RunFixture(cashOnly, contexts);
  const resolution = runFunding.journal.events.find(event => event.kind === 'ORDER_NO_FILL_TERMINATED')?.payload.resolution as { reasonCode: string } | undefined;
  const verifyFunding = v3ReplayJournal(funding, runFunding.journal.events), verifyCash = v3ReplayJournal(cashOnly, runCash.journal.events);
  return { fundingReason: resolution?.reasonCode ?? 'MISSING',
    fundingFillCount: runFunding.finalState.fills.length, fundingVerified: verifyFunding.ok
      && e3CanonicalDigest(verifyFunding.state) === e3CanonicalDigest(runFunding.finalState),
    noIntentOrderCount: runCash.journal.events.filter(event => event.kind === 'ORDER_CREATED').length,
    noIntentFillCount: runCash.finalState.fills.length, noIntentVerified: verifyCash.ok
      && e3CanonicalDigest(verifyCash.state) === e3CanonicalDigest(runCash.finalState) };
}

/** Re-chain actual inherited action events: cryptographic consistency is not correctness. */
export function phase41ActionFalsification(): { name: string; refused: boolean }[] {
  const authority = loadPhase41Authority(); void authority;
  const manifest = JSON.parse(readFileSync(resolve('/repo', ELG_PHASE41_INPUT_MANIFEST_REPO_PATH), 'utf8')) as {
    entries: { path: string; sha256: string; byteLength: number }[] };
  const entry = manifest.entries.find(row => row.path.endsWith('/company-actions.json'))!;
  const bytes = readFileSync(resolve('/repo', entry.path));
  if (bytes.length !== entry.byteLength || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error('ACTION_FIXTURE_DRIFT');
  const acceptedFixture = JSON.parse(bytes.toString('utf8')) as E3Fixture;
  // The accepted split fixture intentionally conflicts and therefore never applies.
  // This separate, explicitly synthetic component variant removes that conflict so
  // a real stock transformation is executed. The accepted bytes stay untouched.
  const fixture: E3Fixture = { ...acceptedFixture, sessions: acceptedFixture.sessions.map(session => ({
    ...session, companyActionFacts: session.companyActionFacts.filter((row, index, rows) =>
      rows.findIndex(other => other.actionId === row.actionId) === index),
  })) };
  const rule = buildPhase41FixtureRules()[0]!;
  const contexts = new Map(fixture.sessions.map(session => [session.sessionDate,
    new Map(session.symbolFacts.map(fact => [fact.symbol, rule]))]));
  const run = phase41RunFixture(fixture, contexts);
  const pristine = run.journal.events;
  const verified = v3ReplayJournal(fixture, pristine);
  if (!verified.ok || e3CanonicalDigest(verified.state) !== e3CanonicalDigest(run.finalState)) {
    throw new Error('ACTION_COMPONENT_PRISTINE_NOT_VERIFIED:' + verified.failedCheckIds.join(','));
  }
  const controls: { name: string; mutate: (events: E3Event[]) => void }[] = [
    { name: 'cash-action payment date is derived from the actual source', mutate: events => {
      const row = events.find(event => event.kind === 'COMPANY_ACTION_APPLIED' && event.payload.createdReceivable !== null)!;
      const receivable = row.payload.createdReceivable as { paySessionIndex: number | null };
      receivable.paySessionIndex = (receivable.paySessionIndex ?? 0) + 1;
    } },
    { name: 'stock-action basis and exact transform set are independently replayed', mutate: events => {
      const row = events.find(event => event.kind === 'COMPANY_ACTION_APPLIED' && (event.payload.lotTransforms as unknown[]).length > 0)!;
      const transforms = row.payload.lotTransforms as { basisAfterFen: number }[];
      transforms[0]!.basisAfterFen += 1;
      transforms.push({ ...transforms[0]! });
    } },
  ];
  return controls.map(control => {
    const events = JSON.parse(JSON.stringify(pristine)) as E3Event[]; control.mutate(events);
    let previous = '0'.repeat(64);
    const rechained = events.map(event => {
      const { eventSha256: ignored, ...body } = event; void ignored;
      const value = { ...body, previousEventSha256: previous };
      const eventSha256 = e3CanonicalDigest(value); previous = eventSha256;
      return { ...value, eventSha256 };
    });
    const result = v3ReplayJournal(fixture, rechained);
    return { name: control.name, refused: !result.ok && result.failedCheckIds.includes('E3-VR-14') };
  });
}
