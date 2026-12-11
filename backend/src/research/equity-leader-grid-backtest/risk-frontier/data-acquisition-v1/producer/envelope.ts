/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the PRODUCER's bridge from the real provider bytes
 * to the parsed envelope of the accepted adapter.
 *
 * The bridge is the NEW boundary of this stage: it reads the raw protocol bytes that the
 * relay captured and it derives the fields, the rows and the terminal state of the
 * exchange. It owns no data semantics: the accepted pure parsers of the predecessor
 * consume the envelope that it produces.
 *
 * The bridge refuses a fixture of the predecessor, a source kind that is not the one of
 * the stage and a response that does not satisfy the frozen protocol.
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

const MESSAGE_SPLIT = '\u0001';
const MESSAGE_HEADER_LENGTH = 21;
const TERMINATOR = Buffer.from('<![CDATA[]]>\n', 'utf8');

/** The message types of the frozen protocol. */
export const PHASE31C_MESSAGE_TYPES = Object.freeze({
  login: '00',
  loginResponse: '01',
  logout: '02',
  logoutResponse: '03',
  exceptions: '04',
  dividendRequest: '13',
  dividendResponse: '14',
  adjustFactorRequest: '15',
  adjustFactorResponse: '16',
  tradeDatesRequest: '33',
  tradeDatesResponse: '34',
  stockBasicRequest: '45',
  stockBasicResponse: '46',
  kDataRequest: '95',
  kDataResponse: '96',
});

/** The compressed message types of the frozen protocol. */
const COMPRESSED_MESSAGE_TYPES: readonly string[] = [PHASE31C_MESSAGE_TYPES.kDataResponse];

/** The parsed envelope of one captured exchange. */
export interface Phase31cParsedExchange {
  readonly status: 'SUCCESS' | 'VERIFIED_EMPTY' | 'FAILED';
  readonly checksumAssurance: 'NOT_PRESENT'|'IEEE_CRC32_VERIFIED'|'OPAQUE_PROVIDER_TRAILER_UNVERIFIED';
  readonly messageType: string;
  readonly method: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly page: string;
  readonly perPage: string;
  readonly fields: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly code: string;
  readonly sourceKind: typeof PHASE31C_SOURCE_KIND_FIXTURE | typeof PHASE31C_SOURCE_KIND_PUBLIC;
  readonly packageVersion: string;
  readonly moduleVersion: string;
}

/**
 * The source kind of the stage.
 *
 * The fixture namespace and the public namespace are separated: the fixture data of the
 * boundary is never promoted to a real capture and a real capture is never demoted to a
 * fixture.
 */
export function phase31cSourceKindOf(namespace: string): typeof PHASE31C_SOURCE_KIND_FIXTURE | typeof PHASE31C_SOURCE_KIND_PUBLIC {
  if (namespace === 'public') return PHASE31C_SOURCE_KIND_PUBLIC;
  if (namespace === 'fixture') return PHASE31C_SOURCE_KIND_FIXTURE;
  throw new Phase31CError('source', `the unknown budget namespace ${namespace}`);
}

/**
 * Decode one raw provider response.
 *
 * The decode refuses a frame that is too large, a frame without a header, a frame whose
 * announced body length does not match the body, a compressed body that does not
 * decompress, a decompressed body that exceeds the limit, a frame without the
 * terminator and a frame that carries a second message behind the terminator.
 */
export function phase31cParseProviderResponse(
  raw: Buffer,
  namespace: string,
  sample?: {readonly profile:'SEALED_REAL_ENGINEERING'|'FULL_POOL_DIAGNOSTIC_V1_4';readonly expectedRawSha256:string},
): Phase31cParsedExchange {
  if(sample&&(!['SEALED_REAL_ENGINEERING','FULL_POOL_DIAGNOSTIC_V1_4'].includes(sample.profile)||createHash('sha256').update(raw).digest('hex')!==sample.expectedRawSha256))throw new Phase31CError('source','sealed sample SHA mismatch');
  if (raw.length > PHASE31C_MAX_WIRE_BYTES) {
    throw new Phase31CError('wire', 'the captured response exceeds the frozen wire limit');
  }
  if (raw.length < MESSAGE_HEADER_LENGTH) {
    throw new Phase31CError('wire', 'the captured response is shorter than a header');
  }
  if(raw.subarray(0,21).some(b=>b>127))throw new Phase31CError('wire','non ASCII header');
  const header = raw.subarray(0, MESSAGE_HEADER_LENGTH).toString('ascii');
  const parts = header.split(MESSAGE_SPLIT);
  if (parts.length !== 3) {
    throw new Phase31CError('wire', 'the captured header does not carry three fields');
  }
  if (parts[0] !== PHASE31C_MODULE_VERSION) {
    throw new Phase31CError('wire', 'the captured response carries an unknown server version');
  }
  const messageType = parts[1] as string;
  if (!/^[0-9]{2}$/u.test(messageType)) {
    throw new Phase31CError('wire', 'the captured response carries an unknown message type');
  }
  if (!/^[0-9]{10}$/u.test(parts[2] as string)) {
    throw new Phase31CError('wire', 'the captured header carries a non numeric body length');
  }
  const announced = Number(parts[2]);
  const decoded=producerBody(raw,announced,messageType,Boolean(sample));
  const bodyBytes=decoded.body;
  const segments = bodyBytes.toString('utf8').split(MESSAGE_SPLIT);
  if (segments.length < 2) {
    throw new Phase31CError('wire', 'the captured body carries no error code');
  }
  const errorCode = segments[0] as string;
  const errorMessage = segments[1] as string;
  const method = segments[2] ?? '';
  const page = segments[4] ?? '';
  const perPage = segments[5] ?? '';
  const recordText = (segments[6] ?? '').trim();
  let rows: string[][] = [];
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
    rows = record.map((row) => (Array.isArray(row) ? (row as string[]) : []));
  }
  const fields = phase31cFieldsOf(messageType, segments);
  const status: Phase31cParsedExchange['status'] =
    errorCode !== '0' ? 'FAILED' : rows.length === 0 ? 'VERIFIED_EMPTY' : 'SUCCESS';
  return {
    status,
    messageType,
    method,
    errorCode,
    errorMessage,
    page,
    perPage,
    fields,
    rows,
    code: phase31cCodeOf(messageType, segments),
    sourceKind: phase31cSourceKindOf(namespace),
    packageVersion: PHASE31C_PACKAGE_VERSION,
    moduleVersion: PHASE31C_MODULE_VERSION,
    checksumAssurance:decoded.checksumAssurance,
  };
}

/** The field list of one response, by the message type of the frozen protocol. */
function phase31cFieldsOf(messageType: string, segments: readonly string[]): string[] {
  const raw =
    messageType === PHASE31C_MESSAGE_TYPES.kDataResponse ? segments[8]
    : messageType === PHASE31C_MESSAGE_TYPES.tradeDatesResponse ? segments[9]
    : messageType === PHASE31C_MESSAGE_TYPES.stockBasicResponse ? segments[9]
    : messageType === PHASE31C_MESSAGE_TYPES.adjustFactorResponse ? segments[10]
    : messageType === PHASE31C_MESSAGE_TYPES.dividendResponse ? segments[10]
    : '';
  if (raw === undefined || raw === '') return [];
  return raw.split(',').map((field) => field.trim());
}

/** The provider code of one response, when the message type carries one. */
function phase31cCodeOf(messageType: string, segments: readonly string[]): string {
  if (messageType === PHASE31C_MESSAGE_TYPES.kDataResponse) return segments[7] ?? '';
  if (messageType === PHASE31C_MESSAGE_TYPES.stockBasicResponse) return segments[7] ?? '';
  if (messageType === PHASE31C_MESSAGE_TYPES.adjustFactorResponse) return segments[7] ?? '';
  if (messageType === PHASE31C_MESSAGE_TYPES.dividendResponse) return segments[7] ?? '';
  return '';
}

/** Closed v1.2 grammar; raw is never rewritten before the original SDK. */
function producerBody(raw:Buffer,n:number,type:string,sample=false):{body:Buffer;checksumAssurance:Phase31cParsedExchange['checksumAssurance']} {
 if(!['01','03','04','14','16','34','46','96'].includes(type)||n>16777216||!raw.subarray(-TERMINATOR.length).equals(TERMINATOR))throw new Phase31CError('wire','invalid response type/length/terminator');
 const payload=raw.subarray(21,-TERMINATOR.length);let wire:Buffer;
 if(COMPRESSED_MESSAGE_TYPES.includes(type)){if(n>payload.length)throw new Phase31CError('wire','compressed body length');wire=payload.subarray(0,n);}
 else {const text=new TextDecoder('utf-8',{fatal:true}).decode(payload);let chars=0,end=0;for(const c of text){if(chars===n)break;chars++;end+=c.length;}if(chars!==n)throw new Phase31CError('wire','response character length');wire=Buffer.from(text.slice(0,end));}
 const tail=payload.subarray(wire.length);
 const opaque=sample&&type==='96'&&/^\x01(?:0|[1-9][0-9]{0,9})\n$/.test(tail.toString('ascii'))&&!tail.some(b=>b>127)&&Number(tail.toString('ascii').slice(1,-1))<=4294967295;
 if(tail.length&&!opaque){if(tail.some(x=>x>127))throw new Phase31CError('wire','non ASCII CRC suffix');const value=tail.toString('ascii');if(!/^\x01(?:0|[1-9][0-9]{0,9})$/.test(value)||Number(value.slice(1))>4294967295)throw new Phase31CError('wire','unknown CRC32 suffix');let crc=0xffffffff;for(const byte of raw.subarray(0,21+wire.length)){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}if(((crc^0xffffffff)>>>0)!==Number(value.slice(1)))throw new Phase31CError('wire','CRC32 checksum mismatch');}
 let body=wire;
 if(COMPRESSED_MESSAGE_TYPES.includes(type)){const result=inflateSync(wire,{info:true,maxOutputLength:16777216}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};if(result.engine.bytesWritten!==wire.length)throw new Phase31CError('wire','extra zlib member');body=result.buffer;}
 if(body.length>PHASE31C_MAX_DECOMPRESSED_BYTES)throw new Phase31CError('wire','decompression limit');new TextDecoder('utf-8',{fatal:true}).decode(body);return {body,checksumAssurance:opaque?'OPAQUE_PROVIDER_TRAILER_UNVERIFIED':tail.length?'IEEE_CRC32_VERIFIED':'NOT_PRESENT'};
}
