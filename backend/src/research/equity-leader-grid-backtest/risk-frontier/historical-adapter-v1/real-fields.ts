/** Parse the nine already accepted physical observations without promoting their scope.
 * No source path inside these artifacts is followed. Comparisons consume close only. */
import { createHash } from 'node:crypto';
import { readPhase41StrictJson } from './strict-json.js';

const names = ['window.json', 'dictionary.json', 'crosswalk.json', 'partial-roster-candidate.json',
  'comparison-inspection.json', 'CSI-B0-FULL-WINDOW.body', 'CSI-B0-FULL-WINDOW.envelope.json',
  'CSI-B1-FULL-WINDOW.body', 'CSI-B1-FULL-WINDOW.envelope.json'] as const;
type Obj = Record<string, unknown>;
function assert(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new Error(`PHASE41_REAL_FIELDS_REFUSED ${detail}`);
}
function object(value: unknown, at: string): Obj {
  assert(value !== null && typeof value === 'object' && !Array.isArray(value), `${at}: object required`);
  return value as Obj;
}
function rows(value: unknown, at: string): Obj[] {
  assert(Array.isArray(value), `${at}: array required`);
  return value.map((row, index) => object(row, `${at}[${index}]`));
}
const sha = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');
function dates(value: unknown, at: string): string[] {
  assert(Array.isArray(value), `${at}: dates required`);
  const list = value.map(date => {
    assert(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
      && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date, `${at}: invalid date`);
    return date;
  });
  assert(list.every((date, index) => index === 0 || list[index - 1]! < date), `${at}: duplicate/unsorted dates`);
  return list;
}

export interface Phase41RealFieldEvidence {
  signalSessionCount: number;
  requestSessionCount: number;
  dictionaryClassCount: number;
  crosswalkGroupCount: number;
  officialRosterRecordCount: number;
  unprovenHistoricalEpisodeCount: number;
  reverseInventoryCount: number;
  comparisonRows: { code: string; rowCount: number; historicalAvailabilityKnown: boolean; closeOnly: true }[];
  missing: string[];
}

export function inspectPhase41PromotedFields(files: ReadonlyMap<string, Buffer>): Phase41RealFieldEvidence {
  assert(files.size === names.length && names.every(name => files.has(name)), 'nine-file exact set required');
  const parsed = new Map(names.map(name => [name,
    object(readPhase41StrictJson(files.get(name)!.toString('utf8')).value, name)]));
  const get = (name: typeof names[number]): Obj => parsed.get(name)!;
  const window = get('window.json');
  assert(window.schemaVersion === 'elg.phase33.calendar-window.v1', 'window schema');
  const signal = dates(window.signalSessions, 'signal sessions');
  assert(signal.length === 160 && signal.at(-1) === window.decisionDate
    && window.decisionDate === '2026-10-27' && window.executionDate === '2026-10-28', 'fixed window endpoints');
  const request = [...signal, String(window.executionDate)];
  assert(window.signalSessionCount === signal.length && window.requestSessionCount === request.length
    && window.signalSessionsSha256 === sha(JSON.stringify(signal))
    && window.requestSessionsSha256 === sha(JSON.stringify(request)), 'window count/hash');

  const dictionary = get('dictionary.json');
  const crosswalk = get('crosswalk.json');
  assert(dictionary.schemaVersion === 'elg.phase33.original-official-dictionary.v1'
    && crosswalk.schemaVersion === 'elg.phase33.official-crosswalk.v1'
    && crosswalk.standard === 'JR/T0020-2024', 'dictionary/crosswalk identity');
  assert(crosswalk.dictionarySha256 === sha(files.get('dictionary.json')!), 'crosswalk physical dictionary binding');
  const entries = rows(dictionary.entries, 'dictionary entries');
  const mappings = rows(crosswalk.mappings, 'crosswalk mappings');
  const classes = new Map(entries.map(row => [String(row.industryClassCode), row]));
  const groups = new Set<string>();
  assert(entries.length === 91 && dictionary.entryCount === entries.length
    && classes.size === entries.length && mappings.length === entries.length, '91-class exact set');
  const mapped = new Set<string>();
  for (const row of mappings) {
    const code = String(row.industryClassCode);
    const original = classes.get(code);
    assert(original && !mapped.has(code) && row.officialName === original.officialName
      && row.groupId === original.groupId && row.groupName === original.groupName, `crosswalk mismatch ${code}`);
    mapped.add(code);
    groups.add(String(row.groupId));
  }
  assert(groups.size === 13, '13-group denominator');

  const roster = get('partial-roster-candidate.json');
  const rosterRows = rows(roster.records, 'roster records');
  const reverse = rows(roster.reverseInventory, 'reverse inventory');
  assert(JSON.stringify(dates(roster.sessions, 'roster sessions')) === JSON.stringify(request), 'roster calendar mismatch');
  assert(object(roster.summary, 'roster summary').sourceRowCount === rosterRows.length, 'roster record count');
  const keys = new Set<string>();
  let unproven = 0;
  for (const row of rosterRows) {
    const key = `${String(row.sourceId)}|${String(row.sourceRecordIndex)}`;
    assert(!keys.has(key) && typeof row.sourceSecurityCode === 'string'
      && row.sourceSecurityCode.length > 0 && row.sourceReference !== null, 'roster row identity/evidence');
    keys.add(key);
    if (row.historicalMembershipProven !== true || row.listingEpisodeProven !== true) unproven += 1;
  }
  assert(unproven > 0 && roster.formalDataAccepted === false && roster.historicalUniverseAccepted === false,
    'partial roster cannot silently become a formal denominator');
  const missing = [`real_parent:unproven_historical_episodes=${unproven}`];
  if (window.formalCalendarAccepted !== true) missing.push('real_calendar:formal_calendar_not_accepted');
  if (window.historicalAvailableAt === null) missing.push('real_calendar:historical_availability_unknown');
  const inspection = get('comparison-inspection.json');
  const coverage = rows(inspection.benchmarkCoverage, 'benchmark coverage');
  assert(coverage.length === 2, 'two comparison coverage entries');
  const comparisonRows: Phase41RealFieldEvidence['comparisonRows'] = [];
  for (const [arm, code] of [['B0', 'H00300'], ['B1', 'H00906']] as const) {
    const bodyName = `CSI-${arm}-FULL-WINDOW.body` as typeof names[number];
    const envelopeName = `CSI-${arm}-FULL-WINDOW.envelope.json` as typeof names[number];
    const body = get(bodyName), envelope = get(envelopeName);
    assert(body.success === true && String(body.code) === '200', `${arm} response status`);
    assert(envelope.complete === true && envelope.httpStatus === 200
      && envelope.bodySha256 === sha(files.get(bodyName)!)
      && envelope.bodyBytes === files.get(bodyName)!.length, `${arm} envelope/body binding`);
    const values = rows(body.data, `${arm} rows`);
    assert(values.length === request.length, `${arm} complete request denominator`);
    for (let index = 0; index < values.length; index += 1) {
      const row = values[index]!;
      assert(row.indexCode === code && row.tradeDate === request[index]!.replaceAll('-', '')
        && Number.isFinite(Number(row.close)) && Number(row.close) > 0, `${arm} close/date/index at ${index}`);
    }
    const summary = coverage.filter(row => row.code === code);
    assert(summary.length === 1 && summary[0]!.rowCount === values.length && summary[0]!.closeOnly === true
      && summary[0]!.rawSha256 === envelope.bodySha256, `${arm} inspection agrees with actual rows`);
    const known = typeof envelope.availableAt === 'string' && envelope.availableAt.length > 0;
    if (!known) missing.push(`${arm}:historical_availability_unknown`);
    comparisonRows.push({ code, rowCount: values.length, historicalAvailabilityKnown: known, closeOnly: true });
  }
  return { signalSessionCount: signal.length, requestSessionCount: request.length,
    dictionaryClassCount: entries.length, crosswalkGroupCount: groups.size,
    officialRosterRecordCount: rosterRows.length, unprovenHistoricalEpisodeCount: unproven,
    reverseInventoryCount: reverse.length, comparisonRows, missing };
}
