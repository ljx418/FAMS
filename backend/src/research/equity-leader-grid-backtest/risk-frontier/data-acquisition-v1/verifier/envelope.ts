/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the VERIFIER's bridge from the real provider bytes
 * to the parsed envelope of the accepted adapter.
 *
 * The verifier implements the bridge on its own: it never imports the producer's bridge
 * and it never imports the producer's loader. It locates the terminator of the frame by
 * a backward scan instead of a forward one, it decodes the body with a different
 * segment walk and it derives the terminal state with its own rule.
 *
 * A disagreement between the two bridges is a semantic failure of the capture, not a
 * rounding difference, so the verifier refuses to continue when the two sides differ.
 */

import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';

import {
  Phase31CError,
  PHASE31C_MAX_DECOMPRESSED_BYTES,
  PHASE31C_MAX_WIRE_BYTES,
  PHASE31C_MODULE_VERSION,
  PHASE31C_PACKAGE_VERSION,
  PHASE31C_SOURCE_KIND_FIXTURE,
  PHASE31C_SOURCE_KIND_PUBLIC,
} from '../contracts.js';

const SPLIT = '\u0001';
const HEADER_LENGTH = 21;
const TERMINATOR_TEXT = '<![CDATA[]]>\n';
const TERMINATOR_BYTES = Buffer.from(TERMINATOR_TEXT, 'utf8');

/** The parsed exchange of the verifier. */
export interface Phase31cVerifierParsedExchange {
  readonly status: 'SUCCESS' | 'VERIFIED_EMPTY' | 'FAILED';
  readonly checksumAssurance:'NOT_PRESENT'|'IEEE_CRC32_VERIFIED'|'OPAQUE_PROVIDER_TRAILER_UNVERIFIED';
  readonly method: string;
  readonly messageType: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly page: number;
  readonly rows: readonly (readonly string[])[];
  readonly columns: readonly string[];
  readonly providerCode: string;
  readonly sourceKind: typeof PHASE31C_SOURCE_KIND_FIXTURE | typeof PHASE31C_SOURCE_KIND_PUBLIC;
  readonly packageVersion: string;
  readonly moduleVersion: string;
  readonly byteLength: number;
}

/** The source kind of the stage, derived by the verifier on its own. */
export function phase31cVerifierSourceKind(namespace: string): typeof PHASE31C_SOURCE_KIND_FIXTURE | typeof PHASE31C_SOURCE_KIND_PUBLIC {
  if (namespace === 'public') return PHASE31C_SOURCE_KIND_PUBLIC;
  if (namespace === 'fixture') return PHASE31C_SOURCE_KIND_FIXTURE;
  throw new Phase31CError('source', `the unknown budget namespace ${namespace}`);
}

/**
 * Decode one captured response for the verifier.
 *
 * The frame is scanned backwards for the terminator, the header is read as three fields
 * and the body is walked with an explicit index. The compressed bodies are inflated with
 * the announced length, so a body that carries a second stream is refused.
 */
export function phase31cVerifierParseResponse(
  raw: Buffer,
  namespace: string,
  sample?: {readonly profile:'SEALED_REAL_ENGINEERING'|'FULL_POOL_DIAGNOSTIC_V1_4';readonly expectedRawSha256:string},
): Phase31cVerifierParsedExchange {
  if(sample&&(!['SEALED_REAL_ENGINEERING','FULL_POOL_DIAGNOSTIC_V1_4'].includes(sample.profile)||createHash('sha256').update(raw).digest('hex')!==sample.expectedRawSha256))throw new Phase31CError('source','verifier sealed SHA mismatch');
  if (raw.length > PHASE31C_MAX_WIRE_BYTES) {
    throw new Phase31CError('wire', 'the captured response exceeds the frozen wire limit');
  }
  if (raw.length < HEADER_LENGTH) {
    throw new Phase31CError('wire', 'the captured response is shorter than a header');
  }
  const headerFields = raw.subarray(0, HEADER_LENGTH).toString('utf8').split(SPLIT);
  if (headerFields.length !== 3) {
    throw new Phase31CError('wire', 'the captured header does not carry three fields');
  }
  if (headerFields[0] !== PHASE31C_MODULE_VERSION) {
    throw new Phase31CError('wire', 'the captured response carries an unknown server version');
  }
  const messageType = headerFields[1] as string;
  const announced = Number(headerFields[2]);
  if (!Number.isSafeInteger(announced) || announced < 0) {
    throw new Phase31CError('wire', 'the captured header carries a non numeric body length');
  }
  if(!/^[0-9]{2}$/.test(messageType)||!/^[0-9]{10}$/.test(headerFields[2]!)||raw.subarray(0,21).some(x=>x>127))throw new Phase31CError('wire','invalid canonical header');
  const decoded=verifierResponseBody(raw,announced,messageType,Boolean(sample));
  const bodyBytes=decoded.body;
  const segments = bodyBytes.toString('utf8').split(SPLIT);
  const errorCode = segments[0] ?? '';
  const errorMessage = segments[1] ?? '';
  const method = segments[2] ?? '';
  const page = ['login','logout'].includes(method)?0:Number(segments[4] ?? '0');
  if (!Number.isSafeInteger(page)) {
    throw new Phase31CError('wire', 'the captured response carries an unknown page number');
  }
  const recordText = (segments[6] ?? '').trim();
  const rows: string[][] = [];
  if (recordText.length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(recordText);
    } catch (error) {
      throw new Phase31CError('wire', 'the captured record is not valid JSON');
    }
    const record = (parsed as { record?: unknown }).record;
    if (!Array.isArray(record)) {
      throw new Phase31CError('wire', 'the captured record does not carry a record array');
    }
    for (const row of record) {
      if (!Array.isArray(row)) {
        throw new Phase31CError('wire', 'the captured record carries a row that is not an array');
      }
      rows.push((row as unknown[]).map((value) => (value === null ? '' : String(value))));
    }
  }
  const columns = phase31cVerifierColumns(messageType, segments);
  const providerCode = phase31cVerifierCode(messageType, segments);
  const status: Phase31cVerifierParsedExchange['status'] =
    errorCode === '0' ? (rows.length > 0 ? 'SUCCESS' : 'VERIFIED_EMPTY') : 'FAILED';
  return {
    status,
    method,
    messageType,
    errorCode,
    errorMessage,
    page,
    rows,
    columns,
    providerCode,
    sourceKind: phase31cVerifierSourceKind(namespace),
    packageVersion: PHASE31C_PACKAGE_VERSION,
    moduleVersion: PHASE31C_MODULE_VERSION,
    byteLength: raw.length,
    checksumAssurance:decoded.checksumAssurance,
  };
}

/** The columns of one response, derived by the verifier with its own index walk. */
function phase31cVerifierColumns(messageType: string, segments: readonly string[]): string[] {
  const index = phase31cVerifierColumnIndex(messageType);
  if (index < 0) return [];
  const raw = segments[index];
  if (raw === undefined || raw === '') return [];
  return raw.split(',').map((column) => column.trim());
}

function phase31cVerifierColumnIndex(messageType: string): number {
  switch (messageType) {
    case '96':
      return 8;
    case '34':
      return 9;
    case '46':
      return 9;
    case '16':
      return 10;
    case '14':
      return 10;
    default:
      return -1;
  }
}

function phase31cVerifierCode(messageType: string, segments: readonly string[]): string {
  switch (messageType) {
    case '96':
    case '46':
    case '16':
    case '14':
      return segments[7] ?? '';
    default:
      return '';
  }
}

const verifierCrcTable=Uint32Array.from({length:256},(_,index)=>{let c=index;for(let bit=0;bit<8;bit++)c=(c>>>1)^((c&1)?0xedb88320:0);return c>>>0;});
function verifierResponseBody(frame:Buffer,count:number,message:string,sample=false):{body:Buffer;checksumAssurance:Phase31cVerifierParsedExchange['checksumAssurance']} {
 if(!['01','03','04','14','16','34','46','96'].includes(message)||count>16777216||!frame.subarray(-13).equals(TERMINATOR_BYTES))throw new Phase31CError('wire','response envelope boundary');
 const encoded=frame.subarray(21,frame.length-13);let consumed:number;
 if(message==='96'){consumed=count;if(consumed>encoded.length)throw new Phase31CError('wire','compressed response length');}
 else {const text=new TextDecoder('utf-8',{fatal:true}).decode(encoded);let offset=0,seen=0;while(seen<count&&offset<text.length){const c=text.codePointAt(offset)!;offset+=c>65535?2:1;seen++;}if(seen!==count)throw new Phase31CError('wire','Unicode character count');consumed=Buffer.byteLength(text.slice(0,offset));}
 const suffix=encoded.subarray(consumed);
 const opaque=sample&&message==='96'&&suffix.every(b=>b<128)&&/^\x01(0|[1-9][0-9]{0,9})\n$/.test(suffix.toString())&&Number(suffix.toString().slice(1,-1))<=0xffffffff;
 if(suffix.length&&!opaque){const value=suffix.toString('utf8');if(!/^\x01(0|[1-9][0-9]{0,9})$/.test(value))throw new Phase31CError('wire','response CRC32 representation');const wanted=Number(value.slice(1));if(wanted>0xffffffff)throw new Phase31CError('wire','response CRC32 range');let crc=0xffffffff;for(let i=0;i<21+consumed;i++)crc=(crc>>>8)^verifierCrcTable[(crc^frame[i]!)&255]!;if(((~crc)>>>0)!==wanted)throw new Phase31CError('wire','response CRC32 checksum');}
 let result=encoded.subarray(0,consumed);
 if(message==='96'){const info=inflateSync(result,{info:true,maxOutputLength:PHASE31C_MAX_DECOMPRESSED_BYTES}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};if(info.engine.bytesWritten!==result.length)throw new Phase31CError('wire','unconsumed zlib input');result=info.buffer;}
 if(result.length>PHASE31C_MAX_DECOMPRESSED_BYTES)throw new Phase31CError('wire','decompressed response limit');new TextDecoder('utf-8',{fatal:true}).decode(result);return {body:result,checksumAssurance:opaque?'OPAQUE_PROVIDER_TRAILER_UNVERIFIED':suffix.length?'IEEE_CRC32_VERIFIED':'NOT_PRESENT'};
}
