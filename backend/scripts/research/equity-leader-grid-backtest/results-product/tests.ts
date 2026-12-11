/** Two-day fixture of the actual prepare kernel and falsifying read-only boundary controls. */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';
import Fastify from 'fastify';
import { registerResultsApi, RESULTS_API_PREFIX as P } from '../../../../src/research/equity-leader-grid-backtest/results-product/api.js';
import { prepareConditionalSlice, replayJournal, verifyPreparedSourceProof, acceptedStateWitnesses } from '../../../../src/research/equity-leader-grid-backtest/results-product/prepare.js';
import { readPacket, writePacket, assertPacketUnchanged, type PacketTrustContext } from '../../../../src/research/equity-leader-grid-backtest/results-product/packet.js';
import { readFileBytes, resolveJsonPointer, verifyPinnedSource, type PinnedSource } from '../../../../src/research/equity-leader-grid-backtest/results-product/source-reader.js';
import { startResultsServer, verifyBuild } from '../../../../src/research/equity-leader-grid-backtest/results-product/server.js';
export interface MinimalSliceReport { passed: boolean; controls: Array<{ id: string; name: string; passed: boolean; detail: string }>; failures: number; evidenceRoot: string }
const hash = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const bytes = (value: unknown): Buffer => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const schemaPath = '/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1018_RESULTS_PRODUCT_SHARED_SCHEMA.json';
const schemaSha = '89ee41ca3469ac835382197b94c8ed48077df69a533be2c84a339e83f79145bd';
export async function runMinimalSlice(workDirectory: string): Promise<MinimalSliceReport> {
  const parent = resolve(workDirectory);
  if (parent !== '/work' && !parent.startsWith('/work/')) throw new Error('the fixture parent must be under /work');
  for (let p = parent; p !== '/'; p = dirname(p)) if (lstatSync(p).isSymbolicLink()) throw new Error('fixture parent has symbolic ancestor');
  const root = mkdtempSync(join(parent, 'api-minimal-')); const controls: MinimalSliceReport['controls'] = [];
  const record = (id: string, name: string, pass: boolean, detail = ''): void => { controls.push({ id, name, passed: pass, detail }); };
  const refuses = (id: string, name: string, fn: () => unknown, expected?: RegExp): void => { try { fn(); record(id, name, false, 'accepted'); } catch (e) { const text = (e !== null && typeof e === 'object' && 'code' in e ? String(e.code) + ': ' : '') + String(e); record(id, name, expected === undefined || expected.test(text), text); } };
  const schema = readFileBytes(schemaPath); if (hash(schema) !== schemaSha) throw new Error('frozen schema drift');
  const sourceRoot = join(root, 'source'); mkdirSync(sourceRoot);
  const emptyCollections = Object.fromEntries(['orders', 'reservations', 'attemptResolutions', 'fills', 'lots', 'chains', 'receivables', 'appliedActions', 'positionPolicies', 'riskStates', 'liabilities'].map(k => [k, []]));
  const dates = ['2026-01-02', '2026-01-05'];
  const daily = dates.map((sessionDate, sessionIndex) => ({ sessionIndex, sessionDate, navFen: 1000000, availableCashFen: 1000000, reservedCashFen: 0, pendingCashFen: 0, receivablesFen: 0, heldValueFen: 0, heldCoreFen: 0, heldTacticalFen: 0, cumulativeTradingFeesFen: 0 }));
  const payloads: Record<string, unknown> = {
    'report.json': { grid: { initialCashFen: 1000000, finalNavFen: 1000000, netPnlFen: 0, daily, episodes: [], nineGrid: [], drawdown: { maxDrawdownDisplay: 0 }, underwater: { longestCompletedUnderwaterSessions: 0, currentUnfinishedLowerBound: 0 } } },
    'grid/fixture.json': { sessions: dates.map((sessionDate, sessionIndex) => ({ sessionDate, sessionIndex, symbolFacts: [{ symbol: 'sh.600000', rawCloseFen: 1000, qfqCloseFen: 1000, isSuspended: false }], sessionFact: { regime: 'SYNTHETIC', selectedSymbols: [], symbolWeights: [], breadth20Ppm: 0, breadth60Ppm: 0 } })) },
    'grid/final-state.json': emptyCollections,
  };
  const events = [{ fixtureId: 'synthetic-two-day', sequence: 0, eventId: 'init', eventSha256: hash('init'), previousEventSha256: '0'.repeat(64), kind: 'ENGINE_INITIALIZED', sessionIndex: -1, sessionDate: dates[0], payload: { initialCashFen: 1000000, armId: 'synthetic-arm', cellId: 'synthetic-cell', ...emptyCollections } }, ...dates.map((sessionDate, sessionIndex) => ({ fixtureId: 'synthetic-two-day', sequence: sessionIndex + 1, eventId: 'close-' + sessionIndex, eventSha256: hash('close-' + sessionIndex), previousEventSha256: sessionIndex === 0 ? hash('init') : hash('close-0'), kind: 'SESSION_CLOSED', sessionIndex, sessionDate, payload: { sessionIndex, sessionDate, navFen: 1000000, markedCoreFen: 0, markedTacticalFen: 0, preCloseStateSha256: hash('synthetic-state-' + sessionIndex), priorJournalPrefixSha256: sessionIndex === 0 ? hash('init') : hash('close-0') } }))];
  payloads['grid/journal.json'] = { events };
  const completeFinal = { ...emptyCollections, fixtureId: 'synthetic-two-day', armId: 'synthetic-arm', cellId: 'synthetic-cell', lastSequence: 2, lastEventSha256: hash('close-1'), lastClosedSessionIndex: 1, availableCashFen: 1000000, reservedCashFen: 0, pendingCashCreditFen: 0, receivablesFen: 0, liabilitiesFen: 0, cumulativeCostFen: 0, unassignedRealizedPnlFen: 0, marketFacts: [], sessionCloses: events.filter(e => e.kind === 'SESSION_CLOSED').map(e => ({ ...e.payload, closedByEventId: e.eventId })) };
  payloads['grid/final-state.json'] = completeFinal;
  const entries = Object.entries(payloads).map(([path, value]) => { const b = bytes(value); mkdirSync(dirname(join(sourceRoot, path)), { recursive: true }); writeFileSync(join(sourceRoot, path), b, { flag: 'wx' }); return { path, bytes: b.length, sha256: hash(b) }; }).sort((a, b) => a.path.localeCompare(b.path));
  const sourceManifest = bytes({ files: entries, payloadCount: entries.length }); const sums = Buffer.from(entries.map(f => f.sha256 + '  ' + f.path + '\n').join(''));
  writeFileSync(join(sourceRoot, 'manifest.json'), sourceManifest, { flag: 'wx' }); writeFileSync(join(sourceRoot, 'SHA256SUMS'), sums, { flag: 'wx' });
  const receipt = bytes({ engineeringFixtureOnly: true }); const receiptPath = join(root, 'receipt.json'); writeFileSync(receiptPath, receipt, { flag: 'wx' });
  const pinned: PinnedSource = { sourceId: '867', receiptPath, receiptSha256: hash(receipt), sealedRoot: sourceRoot, manifestSha256: hash(sourceManifest), sumsSha256: hash(sums), declaredPayloadCount: entries.length, consumedPayloads: entries, sourceVerificationScope: 'two-day synthetic slice only', qualification: 'ENGINEERING_FIXTURE' };
  const source = verifyPinnedSource(pinned, '/repo');
  const trust: PacketTrustContext = { contractSha256: hash('synthetic-contract'), schemaSha256: schemaSha, inputManifestSha256: hash('synthetic-inputs'), sources: [pinned] };
  const prepared = prepareConditionalSlice({ source, identity: { ...trust, preparedAt: '2026-01-06T00:00:00.000Z' } });
  record('P03', 'two-day source passes the real conditional preparation kernel', prepared.cases[0]?.data.arms[0]?.curve.length === 2);
  const badMetric = structuredClone(prepared); badMetric.cases[0]!.data.arms[0]!.summary[0]!.value = 1000001;
  refuses('P03', 'offline source proof rejects a numerically changed direct field', () => verifyPreparedSourceProof(badMetric, new Map([['867', source]])), /SOURCE_PROOF_METRIC_VALUE_MISMATCH/);
  const badDate = structuredClone(prepared); const curve = badDate.cases[0]!.data.arms[0]!.curve; curve[0]!.sourceRefs = [...curve[1]!.sourceRefs];
  refuses('P03', 'offline source proof rejects a same-valued point referenced to another date', () => verifyPreparedSourceProof(badDate, new Map([['867', source]])), /SOURCE_PROOF_DATE_MISMATCH/);

  const changedNav = structuredClone(prepared); changedNav.cases[0]!.data.arms[0]!.curve[0]!.navFen = 1000001;
  refuses('P03', 'non-Metric NAV must equal the exact pinned source projection', () => verifyPreparedSourceProof(changedNav, new Map([['867', source]])), /SOURCE_PROOF_FIELD_LINEAGE_MISMATCH/);
  const missingInputs = structuredClone(prepared); missingInputs.cases[0]!.data.arms[0]!.curve[0]!.derivations[0]!.sourceRefs = [...missingInputs.cases[0]!.data.arms[0]!.curve[1]!.sourceRefs];
  refuses('P03', 'drawdown cannot replace its anchor and full prefix by a single future input', () => verifyPreparedSourceProof(missingInputs, new Map([['867', source]])), /SOURCE_PROOF_FIELD_LINEAGE_MISMATCH|SOURCE_PROOF_DATE_MISMATCH/);

  const writeModel = (path: string, data = prepared): ReturnType<typeof writePacket> => writePacket({ packetRoot: path, catalog: data.catalog, cases: data.cases, schemaSnapshot: schema, identity: trust });
  const packetRoot = join(root, 'packet'); const written = writeModel(packetRoot);
  const load = (path = packetRoot, pin = written.manifestSha256): ReturnType<typeof readPacket> => readPacket({ packetRoot: path, expectedManifestSha256: pin, trust });
  const snapshot = load(); record('P02', 'actual frozen schema and semantic reader accept the prepared packet', snapshot.cases.size === 1);
  refuses('P01', 'wrong controller pin is refused', () => load(packetRoot, hash('wrong')), /PACKET_MANIFEST_IDENTITY_MISMATCH/);
  refuses('P05', 'create-only packet never overwrites existing evidence', () => writeModel(packetRoot), /PACKET_ROOT_EXISTS/);
  refuses('P03', 'invalid pointer escape is refused', () => resolveJsonPointer({ 'bad~2': 1 }, '/bad~2'), /POINTER_ESCAPE_MALFORMED/);
  const bad = structuredClone(prepared); bad.catalog.permissions.orders = true as false; const badRoot = join(root, 'orders-forged'); const badWrite = writeModel(badRoot, bad);
  refuses('P02', 'orders=true with its own correct packet pin is refused by semantics', () => load(badRoot, badWrite.manifestSha256), /PERMISSION_NOT_FALSE|SCHEMA_VIOLATION/);
  const units = structuredClone(prepared); units.cases[0]!.data.arms[0]!.summary[0]!.value = 1.5; const unitsRoot = join(root, 'fractional-fen'); const unitsWrite = writeModel(unitsRoot, units);
  refuses('P02', 'fractional fen under correct context and pin is refused', () => load(unitsRoot, unitsWrite.manifestSha256), /METRIC_UNIT_VIOLATION/);
  const unsafe = structuredClone(prepared); unsafe.cases[0]!.data.arms[0]!.summary[0]!.value = 9007199254740992; const unsafeRoot = join(root, 'unsafe-fen'); const unsafeWrite = writeModel(unsafeRoot, unsafe);
  refuses('P02', 'unsafe integer fen under correct pin is refused', () => load(unsafeRoot, unsafeWrite.manifestSha256), /METRIC_UNIT_VIOLATION/);
  const refs = structuredClone(prepared); refs.cases[0]!.data.evidence[0]!.fileSha256 = hash('not-pinned'); const refRoot = join(root, 'bad-source'); const refWrite = writeModel(refRoot, refs);
  refuses('P02', 'wrong source file hash under correct packet pin is refused', () => load(refRoot, refWrite.manifestSha256), /EVIDENCE_NOT_PINNED/);
  const gap = structuredClone(prepared); gap.cases[0]!.data.arms[0]!.curve[0]!.sourceRefs = ['missing']; const gapRoot = join(root, 'dangling'); const gapWrite = writeModel(gapRoot, gap);
  refuses('P02', 'dangling references under correct pin are refused', () => load(gapRoot, gapWrite.manifestSha256), /SOURCE_REF_UNKNOWN/);
  const check = await Fastify({ logger: false }); await registerResultsApi(check, { snapshot }); await check.ready();
  try {
    const apiChecks: Array<[string, string, number]> = [['health', P + '/health', 200], ['catalog', P + '/catalog', 200], ['single-case evidence may omit caseId', P + '/profiles/conditional-5bp/evidence?limit=1', 200], ['unknown health query', P + '/health?x=1', 400], ['unknown catalog query', P + '/catalog?x=1', 400], ['invalid real date', P + '/profiles/conditional-5bp/rows?armId=grid&kind=events&date=2026-02-31', 400], ['unknown arm symbol', P + '/profiles/conditional-5bp/grid?armId=grid&symbol=sz.999999', 404], ['unknown chain', P + '/profiles/conditional-5bp/grid?armId=grid&chainId=not-present', 404], ['duplicate query', P + '/profiles/conditional-5bp/evidence?limit=1&limit=2', 400]];
    for (const [name, url, expected] of apiChecks) { const r = await check.inject({ method: 'GET', url }); record('P06', name, r.statusCode === expected, String(r.statusCode)); }
    const noFill = await check.inject({ method: 'GET', url: P + '/profiles/conditional-5bp/rows?armId=grid&kind=fills&date=2026-01-02&symbol=sh.600000' }); record('P06', 'known-domain combination with no fills remains a legitimate empty result', noFill.statusCode === 200 && noFill.json().total === 0);
    const post = await check.inject({ method: 'POST', url: P + '/health' }); record('P06', 'API POST refused', post.statusCode === 405);
    const head = await check.inject({ method: 'HEAD', url: P + '/health' }); record('P06', 'API HEAD remains refused', head.statusCode === 405);
    writeFileSync(join(packetRoot, 'extra.json'), '{}', { flag: 'wx' }); const extra = await check.inject({ method: 'GET', url: P + '/health' }); record('P07', 'runtime extra packet file returns409', extra.statusCode === 409); unlinkSync(join(packetRoot, 'extra.json'));
    const moved = join(root, 'moved'); renameSync(packetRoot, moved); symlinkSync(moved, packetRoot); const link = await check.inject({ method: 'GET', url: P + '/health' }); record('P07', 'runtime root symlink returns409', link.statusCode === 409); unlinkSync(packetRoot); renameSync(moved, packetRoot);
  } finally { await check.close(); }
  // A loaded snapshot stays valid after our own negative controls have restored all paths.
  assertPacketUnchanged(snapshot);
  const buildRoot = join(root, 'build'); mkdirSync(buildRoot); const html = Buffer.from('<!doctype html><title>SYNTHETIC</title>'); writeFileSync(join(buildRoot, 'research-results.html'), html, { flag: 'wx' });
  const bm = bytes({ schemaVersion: 'leader.results-product.build.v1', entry: 'research-results.html', files: [{ path: 'research-results.html', bytes: html.length, sha256: hash(html) }] }); writeFileSync(join(buildRoot, 'build-manifest.json'), bm, { flag: 'wx' });
  verifyBuild(buildRoot, hash(bm)); record('P08', 'verified build accepted', true);
  const server = await startResultsServer({ packetRoot, expectedManifestSha256: written.manifestSha256, trust, socketPath: join(root, 'preview.sock'), buildRoot, expectedBuildManifestSha256: hash(bm) });
  const unix = (path: string, method = 'GET'): Promise<{ status: number; body: string }> => new Promise((done, fail) => { const req = request({ socketPath: server.socketPath, path, method, agent: false }, res => { const parts: Buffer[] = []; res.on('data', p => parts.push(p)); res.on('end', () => done({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString() })); }); req.on('error', fail); req.end(); });
  try {
    const head = await unix('/research-results.html', 'HEAD'); record('P08', 'static HEAD is allowed without a body', head.status === 200 && head.body === '');
    const page = await unix('/strategy-research/equity-grid'); record('P08', 'explicit research route serves the verified entry', page.status === 200 && page.body === html.toString());
    writeFileSync(join(buildRoot, 'research-results.html'), 'CHANGED'); const changed = await unix('/research-results.html'); record('P08', 'assets remain the originally verified bytes after mutation', changed.status === 200 && changed.body === html.toString());
    const missing = await unix(P + '/not-found'); const error = JSON.parse(missing.body); snapshot.frozenSchema.validate('ErrorResponse', error, 'unknown API'); record('P08', 'unknown API never falls back to HTML and retains wire identity', missing.status === 404);
    record('P08', 'Unix socket is private', (lstatSync(server.socketPath).mode & 0o777) === 0o600);
  } finally { await server.close(); }
  const wrongFinal = { ...completeFinal, orders: [{ orderId: 'unexpected' }] };
  refuses('P04', 'terminal collection is compared even when projected collection is empty', () => replayJournal(events, wrongFinal, daily), /FINAL_STATE_EXTRA_ROW/);
  const duplicate = structuredClone(events); duplicate[2]!.eventId = duplicate[1]!.eventId; refuses('P04', 'duplicate journal event id is rejected', () => replayJournal(duplicate, completeFinal, daily), /JOURNAL_EVENT_ID_DUPLICATE/);
  const missingDay = daily.slice(0, 1); refuses('P04', 'journal and daily session sets close in both directions', () => replayJournal(events, completeFinal, missingDay), /DAILY_RECONCILIATION_MISSING/);
  // The smallest representative accepted implicit transition, with a before-state falsifier.
  const order = { orderId: 'tiny-order', state: 'INTENT', requestedQty: 100, remainingQty: 100, filledQty: 0 };
  const reservation = { reservationId: 'tiny-reservation', orderId: 'tiny-order', initialAmountFen: 100, remainingAmountFen: 100, state: 'ACTIVE' };
  const tinyEvents: Parameters<typeof replayJournal>[0] = [structuredClone(events[0]!), { fixtureId: 'synthetic-two-day', sequence: 1, eventId: 'tiny-created', eventSha256: hash('tiny-created'), previousEventSha256: events[0]!.eventSha256, sessionIndex: 0, sessionDate: dates[0]!, kind: 'ORDER_CREATED', payload: { order } }, { fixtureId: 'synthetic-two-day', sequence: 2, eventId: 'tiny-reserved', eventSha256: hash('tiny-reserved'), previousEventSha256: hash('tiny-created'), sessionIndex: 0, sessionDate: dates[0]!, kind: 'RESERVATION_CREATED', payload: { reservation, availableCashDecreaseFen: 100 } }];
  const tinyFinal = { ...completeFinal, availableCashFen: 999900, reservedCashFen: 100, lastSequence: 2, lastEventSha256: hash('tiny-reserved'), lastClosedSessionIndex: -1, sessionCloses: [], orders: [{ ...order, state: 'RESERVED' }], reservations: [reservation] };
  const tiny = replayJournal(tinyEvents, tinyFinal, []);
  record('P04', 'reservation creation projects the accepted INTENT to RESERVED transition', tiny.state.orders.get('tiny-order')?.state === 'RESERVED');
  const badBefore = [...tinyEvents, { fixtureId: 'synthetic-two-day', sequence: 3, eventId: 'tiny-resolve', eventSha256: hash('tiny-resolve'), previousEventSha256: hash('tiny-reserved'), sessionIndex: 1, sessionDate: dates[1]!, kind: 'ORDER_NO_FILL_TERMINATED', payload: { availableCashBeforeFen: 999900, reservedCashBeforeFen: 100, orderBefore: { ...order, state: 'RESERVED', requestedQty: 101 }, orderAfter: { ...order, state: 'CANCELLED' }, reservationBefore: reservation, reservationAfter: null, executionChainBefore: null, executionChainAfter: null, positionPolicyBefore: {}, positionPolicyAfter: {} } }];
  refuses('P04', 'contradictory before row is refused even if proposed terminal rows remain plausible', () => replayJournal(badBefore, tinyFinal, []), /JOURNAL_BEFORE_STATE_MISMATCH/);
  for (const malformed of [undefined, null, false]) {
    const missingBefore = structuredClone(badBefore); const payload = missingBefore[missingBefore.length - 1]!.payload as Record<string, unknown>;
    if (malformed === undefined) delete payload['orderBefore']; else payload['orderBefore'] = malformed;
    refuses('P04', 'required orderBefore rejects ' + String(malformed), () => replayJournal(missingBefore, tinyFinal, []), /JOURNAL_BEFORE_STATE_INVALID/);
  }
  const absentReservation = structuredClone(badBefore);
  const nullablePayload = absentReservation[absentReservation.length - 1]!.payload as Record<string, unknown>;
  nullablePayload['orderBefore'] = { ...order, state: 'RESERVED' }; nullablePayload['reservationBefore'] = null;
  refuses('P04', 'explicit null cannot hide the current order active reservation', () => replayJournal(absentReservation, tinyFinal, []), /absent before state of the reservation/);
  const repeated: Parameters<typeof acceptedStateWitnesses>[0] = Array.from({ length: 100 }, (_, i) => ({ fixtureId: 'synthetic-two-day', eventId: 'snapshot-' + i, eventSha256: hash('snapshot-' + i), previousEventSha256: hash('snapshot-' + (i - 1)), sequence: i, kind: 'ORDER_FILL_COMMITTED', sessionIndex: 0, sessionDate: dates[0]!, payload: { lotsAfter: [{ lotId: 'lot-a', qty: i }] } }));
  repeated.push({ ...repeated[99]!, sequence: 100, kind: 'LOT_SETTLED', payload: { lotId: 'lot-a', settledQtyBefore: 0, settledQtyAfter: 99 } }, { ...repeated[99]!, sequence: 101, kind: 'SESSION_CLOSED', payload: {} }, { ...repeated[99]!, sequence: 102, payload: { lotsAfter: [{ lotId: 'lot-a', qty: 999 }] } });
  const witnesses = acceptedStateWitnesses(repeated, 101, { lots: new Set(['lot-a']), chains: new Set(), reservations: new Set() });
  record('P03', 'one hundred historical snapshots retain the latest full row plus every later delta, without truncating state', witnesses.length === 3 && witnesses.includes('/events/99/payload/lotsAfter/0') && witnesses.includes('/events/100/payload') && witnesses.includes('/events/101'));
  record('P03', 'causal source witnesses exclude future and superseded rows', !witnesses.some(p => p.startsWith('/events/102')) && !witnesses.some(p => p.startsWith('/events/98/')));
  refuses('P03', 'missing complete entity snapshot is refused rather than dropping the entity', () => acceptedStateWitnesses(repeated, 101, { lots: new Set(['missing']), chains: new Set(), reservations: new Set() }), /STATE_WITNESS_MISSING/);
  refuses('P04', 'terminal cash scalar cannot change while all entity rows still match', () => replayJournal(events, { ...completeFinal, availableCashFen: 999999 }, daily), /FINAL_STATE_GLOBAL_MISMATCH/);
  const wrongClose = structuredClone(completeFinal); (wrongClose.sessionCloses[0] as Record<string, unknown>)['closedByEventId'] = 'wrong';
  refuses('P04', 'terminal session metadata is compared completely', () => replayJournal(events, wrongClose, daily), /FINAL_STATE_COLLECTION_MISMATCH/);
  const independent = join(root, 'independent.mjs');
  const readerUrl = new URL('../../../../src/research/equity-leader-grid-backtest/results-product/packet.js', import.meta.url).href;
  writeFileSync(independent, `import {readPacket} from ${JSON.stringify(readerUrl)};const s=readPacket(${JSON.stringify({ packetRoot, expectedManifestSha256: written.manifestSha256, trust })});console.log(JSON.stringify({pid:process.pid,profiles:s.catalog.profiles.length}));`, { flag: 'wx' });
  const fresh = spawnSync(process.execPath, [independent], { encoding: 'utf8', timeout: 30000 }); writeFileSync(join(root, 'independent.stdout.log'), fresh.stdout); writeFileSync(join(root, 'independent.stderr.log'), fresh.stderr); record('P07', 'independent process reads the actual prepared packet', fresh.status === 0, fresh.stderr);
  const failures = controls.filter(c => !c.passed).length; const report = { passed: failures === 0, controls, failures, evidenceRoot: root }; writeFileSync(join(root, 'report.json'), bytes(report), { flag: 'wx' }); return report;
}
