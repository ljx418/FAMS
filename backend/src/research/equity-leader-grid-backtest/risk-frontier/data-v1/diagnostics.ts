/** Descriptive source-bound factor/raw/qfq diagnostics; no strategy, threshold or PIT claim. */
import { createHash } from 'node:crypto';
import { closeSync, constants, fsyncSync, mkdirSync, openSync, readdirSync, statSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { Phase31ContractError, phase31CanonicalBytes, phase31CanonicalDigest, phase31ValidateEnvelope, PHASE31_MAX_SYMBOL_CACHE_BYTES } from './contracts.js';
import { phase31ReadBoundedText, Phase31IoError } from './io.js';
import { phase31OrderResponseFiles } from './ledger.js';
import type { Phase31Envelope } from './transport.js';

const historyFields = 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST';
const numeric = (text: string | undefined): number | null => text === undefined || text.trim() === '' || !Number.isFinite(Number(text)) ? null : Number(text);
export function phase31WriteFactorDiagnostics(input: {
  readonly rawRoot: string; readonly outputRoot: string; readonly symbols: readonly string[];
  readonly physicalDenominator: { readonly path: string; readonly sha256: string }; readonly inputObservationTime: string;
}): { readonly path: string; readonly sha256: string; readonly rows: number } {
  mkdirSync(input.outputRoot, { recursive: true });
  const path = resolve(input.outputRoot, 'factor-continuity.jsonl');
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  const hash = createHash('sha256');
  let count = 0;
  const names = readdirSync(input.rawRoot);
  try {
    for (const symbol of [...input.symbols].sort()) {
      if (!/^[036][0-9]{5}$/u.test(symbol)) throw new Phase31ContractError('factor-diagnostic', 'invalid symbol');
      const code = `${symbol[0] === '6' ? 'sh' : 'sz'}.${symbol}`;
      const queries = [
        { kind: 'raw', method: 'query_history_k_data_plus', args: { code, fields: historyFields, start_date: '2005-11-01', end_date: '2026-10-28', frequency: 'd', adjustflag: '3' } },
        { kind: 'qfq', method: 'query_history_k_data_plus', args: { code, fields: historyFields, start_date: '2005-11-01', end_date: '2026-10-28', frequency: 'd', adjustflag: '2' } },
        { kind: 'factor', method: 'query_adjust_factor', args: { code, start_date: '2005-11-01', end_date: '2026-10-28' } },
      ];
      const files = queries.map((query) => {
        const id = phase31CanonicalDigest({ method: query.method, args: query.args });
        return { ...query, id, names: phase31OrderResponseFiles(input.rawRoot, names.filter((name) => name.startsWith(`${id}.a`) && name.endsWith('.json'))) };
      });
      const bytes = files.reduce((sum, query) => sum + query.names.reduce((total, name) => total + statSync(resolve(input.rawRoot, name)).size, 0), 0);
      if (bytes > PHASE31_MAX_SYMBOL_CACHE_BYTES) throw new Phase31IoError('read-limit', 'factor/raw/qfq cache exceeds 32MiB before reading');
      const sources: Record<string, unknown> = {};
      const data = new Map<string, Phase31Envelope>();
      for (const query of files) {
        let chosen: { envelope: Phase31Envelope; name: string; sha256: string } | null = null;
        for (const name of query.names) {
          const text = phase31ReadBoundedText(resolve(input.rawRoot, name), PHASE31_MAX_SYMBOL_CACHE_BYTES);
          const envelope = JSON.parse(text) as Phase31Envelope;
          if (phase31ValidateEnvelope(envelope).length !== 0 || envelope.logicalId !== query.id || phase31CanonicalDigest({ method: envelope.method, args: envelope.args }) !== query.id) throw new Phase31ContractError('factor-diagnostic', 'invalid diagnostic source request or schema');
          const entry = { envelope, name, sha256: createHash('sha256').update(text).digest('hex') };
          if (chosen === null) chosen = entry;
          if (envelope.status === 'SUCCESS' || envelope.status === 'VERIFIED_EMPTY') { chosen = entry; break; }
        }
        if (chosen === null) {
          sources[query.kind] = { status: 'MISSING', observationTime: input.inputObservationTime, sourcePath: input.physicalDenominator.path, sourceSha256: input.physicalDenominator.sha256 };
        } else {
          sources[query.kind] = { status: chosen.envelope.status, observationTime: chosen.envelope.observationTime, sourcePath: `raw-evidence/${chosen.name}`, sourceSha256: chosen.sha256 };
          data.set(query.kind, chosen.envelope);
        }
      }
      const prices = new Map<string, Map<string, number>>();
      for (const kind of ['raw', 'qfq']) {
        const rows = new Map<string, number>();
        const envelope = data.get(kind);
        if (envelope?.status === 'SUCCESS') {
          const dateIndex = envelope.fields.indexOf('date'), closeIndex = envelope.fields.indexOf('close');
          for (const row of envelope.rows) {
            const date = row[dateIndex], close = numeric(row[closeIndex]);
            if (date === undefined || close === null || rows.has(date)) throw new Phase31ContractError('factor-diagnostic', 'missing/duplicate close observation');
            rows.set(date, close);
          }
        }
        prices.set(kind, rows);
      }
      const raw = prices.get('raw')!, qfq = prices.get('qfq')!;
      const pairedSessions = [...raw.keys()].filter((date) => qfq.has(date)).sort().map((sessionDate) => {
        const rawClose = raw.get(sessionDate)!, qfqClose = qfq.get(sessionDate)!;
        const ratio = rawClose === 0 ? null : qfqClose / rawClose;
        return { sessionDate, rawClose, qfqClose, qfqToRawRatio: ratio !== null && Number.isFinite(ratio) ? ratio : null };
      });
      const factorRows: Record<string, unknown>[] = [];
      const factor = data.get('factor');
      if (factor?.status === 'SUCCESS') for (const [providerRowIndex, row] of factor.rows.entries()) {
        const get = (field: string) => row[factor.fields.indexOf(field)];
        factorRows.push({ providerRowIndex, effectiveDateRaw: get('dividOperateDate') ?? null, providerCodeRaw: get('code') ?? null,
          foreAdjustFactor: numeric(get('foreAdjustFactor')), backAdjustFactor: numeric(get('backAdjustFactor')), adjustFactor: numeric(get('adjustFactor')) });
      }
      const ratios = pairedSessions.map((row) => row.qfqToRawRatio).filter((value): value is number => value !== null);
      let exactRatioChanges = 0;
      for (let index = 1; index < pairedSessions.length; index += 1) {
        const previous = pairedSessions[index - 1]!.qfqToRawRatio, current = pairedSessions[index]!.qfqToRawRatio;
        if (previous !== null && current !== null && previous !== current) exactRatioChanges += 1;
      }
      const diagnostic = { schemaVersion: 'phase31.factor-continuity.v1', sourceKind: 'FIXTURE', symbol,
        assessment: 'DESCRIPTIVE_ONLY_NO_PIT_OR_FORMAL_ELIGIBILITY', sources, pairedSessions,
        rawOnlyDates: [...raw.keys()].filter((date) => !qfq.has(date)).sort(), qfqOnlyDates: [...qfq.keys()].filter((date) => !raw.has(date)).sort(),
        factorRows, ratioRange: { min: ratios.length === 0 ? null : ratios.reduce((a, b) => Math.min(a, b)), max: ratios.length === 0 ? null : ratios.reduce((a, b) => Math.max(a, b)) }, exactRatioChanges };
      const encoded = phase31CanonicalBytes(diagnostic);
      if (encoded.length > 1024 * 1024) throw new Phase31IoError('row-limit', 'factor diagnostic row exceeds 1MiB');
      let offset = 0;
      while (offset < encoded.length) { const written = writeSync(fd, encoded, offset, encoded.length - offset, null); if (written <= 0) throw new Error('short factor diagnostic write'); hash.update(encoded.subarray(offset, offset + written)); offset += written; }
      count += 1;
    }
  } finally { try { fsyncSync(fd); } finally { closeSync(fd); } }
  const directory = openSync(input.outputRoot, constants.O_RDONLY | constants.O_DIRECTORY);
  try { fsyncSync(directory); } finally { closeSync(directory); }
  return { path, sha256: hash.digest('hex'), rows: count };
}
