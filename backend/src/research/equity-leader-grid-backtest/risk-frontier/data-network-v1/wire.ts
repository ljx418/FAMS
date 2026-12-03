/**
 * PHASE31B-PROVIDER-BOUNDARY — the INDEPENDENT reader of the provider wire bytes.
 *
 * This module is the THIRD read-back's own interpretation of the protocol. It does not
 * import the broker codec, it does not import a parser of the broker and it does not share
 * a normalizer with the producer or with the verifier. A fake server and an adapter that
 * are wrong together cannot make this reader agree with them.
 *
 * The frozen projection of the protocol:
 *
 * - the header is 21 ASCII characters: the version, U+0001, the two digit message type,
 *   U+0001 and the ten digit zero padded length;
 * - the length of a request and of an uncompressed response counts the CHARACTERS of the
 *   body, and the length of a compressed response counts the COMPRESSED BYTES;
 * - a request carries `header + body + U+0001 + str(crc32(UTF8(header + body))) + LF`;
 * - the response ends with the byte terminator `<![CDATA[]]>\n`;
 * - the compressed response is exactly one complete zlib stream of the declared length,
 *   followed by exactly the terminator.
 */

import { crc32 as zlibCrc32, inflateSync } from 'node:zlib';

import {
  PHASE31B_MAX_DECOMPRESSED_BYTES,
  PHASE31B_MAX_PAGE_BYTES,
  Phase31BError,
} from './contracts.js';

/** The message separator of the protocol. */
export const PHASE31B_MESSAGE_SPLIT = '\u0001';

/** The byte terminator of the protocol. */
export const PHASE31B_TERMINATOR = Buffer.from('<![CDATA[]]>\n', 'utf8');

/** The length of the ASCII header. */
export const PHASE31B_HEADER_LENGTH = 21;

/** The version of the client protocol. */
export const PHASE31B_CLIENT_VERSION = '00.9.10';

/** The message types whose body is compressed. */
export const PHASE31B_COMPRESSED_MESSAGE_TYPES: readonly string[] = Object.freeze(['96']);

/** One parsed header. */
export interface Phase31BHeader {
  readonly version: string;
  readonly messageType: string;
  /** the length field, as the decimal number that it carries */
  readonly length: number;
  /** the raw 21 header characters */
  readonly raw: string;
}

/** Parse the 21 character ASCII header of a frame. */
export function phase31bParseHeader(header: string): Phase31BHeader {
  if (header.length !== PHASE31B_HEADER_LENGTH) {
    throw new Phase31BError('wire', `the header carries ${header.length} characters instead of ${PHASE31B_HEADER_LENGTH}`);
  }
  const parts = header.split(PHASE31B_MESSAGE_SPLIT);
  if (parts.length !== 3) {
    throw new Phase31BError('wire', 'the header does not carry three segments');
  }
  const [version, messageType, length] = parts as [string, string, string];
  if (version !== PHASE31B_CLIENT_VERSION) {
    throw new Phase31BError('wire', `the header carries the version ${version}`);
  }
  if (!/^[0-9]{2}$/u.test(messageType)) {
    throw new Phase31BError('wire', `the header carries the message type ${messageType}`);
  }
  if (!/^[0-9]{10}$/u.test(length)) {
    throw new Phase31BError('wire', 'the header carries a malformed length');
  }
  return { version, messageType, length: Number(length), raw: header };
}

/** The header of a request, as the protocol builds it. */
export function phase31bBuildRequestHeader(messageType: string, bodyCharacterCount: number): string {
  if (!/^[0-9]{2}$/u.test(messageType)) {
    throw new Phase31BError('wire', `the message type ${messageType} is not a two digit type`);
  }
  if (!Number.isSafeInteger(bodyCharacterCount) || bodyCharacterCount < 0) {
    throw new Phase31BError('wire', 'the body length is not a character count');
  }
  const length = String(bodyCharacterCount).padStart(10, '0');
  if (length.length !== 10) {
    throw new Phase31BError('wire', 'the body length does not fit into ten digits');
  }
  return `${PHASE31B_CLIENT_VERSION}${PHASE31B_MESSAGE_SPLIT}${messageType}${PHASE31B_MESSAGE_SPLIT}${length}`;
}

/**
 * The request bytes of the protocol.
 *
 * The length of the body is the CHARACTER count of the body, the digest covers the UTF-8
 * bytes of the header and of the body, and the frame ends with a line feed.
 */
export function phase31bBuildRequest(messageType: string, body: string): Buffer {
  const header = phase31bBuildRequestHeader(messageType, [...body].length);
  const headBody = Buffer.from(`${header}${body}`, 'utf8');
  const digest = zlibCrc32(headBody);
  return Buffer.concat([
    headBody,
    Buffer.from(`${PHASE31B_MESSAGE_SPLIT}${digest}\n`, 'utf8'),
  ]);
}

/**
 * Verify the request CRC of a retained request frame.
 *
 * The digest covers the UTF-8 bytes of the header and of the body and it is the decimal
 * text of an unsigned 32 bit number. The frame must carry it between the separator and
 * the final line feed.
 */
export function phase31bVerifyRequestCrc(request: Buffer): {
  readonly header: Phase31BHeader;
  readonly body: string;
  readonly crc: number;
} {
  if (request.length < PHASE31B_HEADER_LENGTH + 2) {
    throw new Phase31BError('wire', 'the request frame is too short');
  }
  if (request[request.length - 1] !== 0x0a) {
    throw new Phase31BError('wire', 'the request frame does not end with a line feed');
  }
  const header = phase31bParseHeader(request.subarray(0, PHASE31B_HEADER_LENGTH).toString('latin1'));
  // The digest is the LAST segment of the frame: the body itself carries separators.
  const separator = request.lastIndexOf(0x01);
  if (separator < 0) {
    throw new Phase31BError('wire', 'the request frame carries no digest separator');
  }
  const headBody = request.subarray(0, separator);
  const digestText = request.subarray(separator + 1, request.length - 1).toString('latin1');
  if (!/^[0-9]{1,10}$/u.test(digestText)) {
    throw new Phase31BError('wire', 'the request frame carries a malformed digest');
  }
  const expected = zlibCrc32(headBody);
  if (Number(digestText) !== expected) {
    throw new Phase31BError(
      'wire',
      `the request frame carries the digest ${digestText} instead of ${expected}`,
    );
  }
  return { header, body: request.subarray(PHASE31B_HEADER_LENGTH, separator).toString('utf8'), crc: expected };
}

/**
 * Decompress exactly one complete zlib stream.
 *
 * The function refuses a truncated stream, a stream that grows beyond the bound and a
 * stream that is followed by trailing bytes inside the declared region. The exact end of
 * the stream is found by bisection over the prefixes of the payload, so a second
 * concatenated stream is a refusal and never a silent discard.
 */
export function phase31bDecompressStrict(payload: Buffer, maxBytes: number): Buffer {
  if (payload.length === 0) {
    throw new Phase31BError('wire', 'the compressed payload is empty');
  }
  if (payload.length > PHASE31B_MAX_PAGE_BYTES) {
    throw new Phase31BError('wire', 'the compressed payload is larger than the page bound');
  }
  let inflated: Buffer;
  try {
    inflated = inflateSync(payload, { maxOutputLength: maxBytes });
  } catch (error) {
    throw new Phase31BError('wire', `the compressed payload is not a complete zlib stream: ${String(error)}`);
  }
  let low = 1;
  let high = payload.length;
  let minimal = payload.length;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    let ok = false;
    try {
      inflateSync(payload.subarray(0, middle), { maxOutputLength: maxBytes });
      ok = true;
    } catch {
      ok = false;
    }
    if (ok) {
      minimal = middle;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  if (minimal !== payload.length) {
    throw new Phase31BError(
      'wire',
      `the compressed payload carries ${payload.length - minimal} trailing bytes after the zlib stream`,
    );
  }
  return inflated;
}

/**
 * The frame of one response: the header, the body and the terminator.
 */
export interface Phase31BResponseFrame {
  readonly header: Phase31BHeader;
  /** the body that the original SDK receives */
  readonly sdkBody: string;
  /** the complete physical frame, terminator included */
  readonly raw: Buffer;
  readonly compressed: boolean;
}

/**
 * Read one response frame with the frozen projection.
 *
 * The function returns the EXACT string that the original SDK receives: for a compressed
 * response it is the ASCII header followed by the UTF-8 body, and for an uncompressed
 * response it is the complete frame, terminator included.
 */
export function phase31bReadResponseFrame(frame: Buffer): Phase31BResponseFrame {
  if (frame.length < PHASE31B_HEADER_LENGTH + PHASE31B_TERMINATOR.length) {
    throw new Phase31BError('wire', 'the response frame is too short');
  }
  const headerText = frame.subarray(0, PHASE31B_HEADER_LENGTH).toString('latin1');
  const header = phase31bParseHeader(headerText);
  if (!['01','03','04','14','16','34','46','96'].includes(header.messageType)) throw new Phase31BError('wire','unknown response message type');
  const body = frame.subarray(PHASE31B_HEADER_LENGTH);
  if (!body.subarray(body.length - PHASE31B_TERMINATOR.length).equals(PHASE31B_TERMINATOR)) {
    throw new Phase31BError('wire', 'the response frame does not end with the byte terminator');
  }
  const compressed = PHASE31B_COMPRESSED_MESSAGE_TYPES.includes(header.messageType);
  if (compressed) {
    if (body.length !== header.length + PHASE31B_TERMINATOR.length) {
      throw new Phase31BError(
        'wire',
        `the compressed response carries ${body.length - PHASE31B_TERMINATOR.length} bytes instead of ${header.length}`,
      );
    }
    const payload = body.subarray(0, header.length);
    const inflated = phase31bDecompressStrict(payload, PHASE31B_MAX_DECOMPRESSED_BYTES);
    return {
      header,
      sdkBody: `${headerText}${inflated.toString('utf8')}`,
      raw: frame,
      compressed: true,
    };
  }
  const bodyText = body.subarray(0, body.length - PHASE31B_TERMINATOR.length).toString('utf8');
  const characterCount = [...bodyText].length;
  if (characterCount !== header.length) {
    throw new Phase31BError(
      'wire',
      `the response body carries ${characterCount} characters instead of ${header.length}`,
    );
  }
  // The original SDK receives the COMPLETE frame, terminator included: the terminator is
  // never stripped to make the projection look clean.
  return { header, sdkBody: frame.toString('utf8'), raw: frame, compressed: false };
}

/**
 * The fields and the rows of one SDK response string.
 *
 * The projection follows the original SDK: the body is the string between the header and
 * the final character, the segments are separated by U+0001 and the sixth segment is the
 * JSON document of the rows.
 */
export interface Phase31BSdkProjection {
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly method: string;
  readonly userId: string;
  readonly pageNumber: string;
  readonly perPageCount: string;
  readonly rowsJson: string;
  readonly fields: string;
  readonly segments: readonly string[];
}

/** The index of the field segment of every method of the frozen protocol. */
export const PHASE31B_FIELDS_SEGMENT_INDEX: Readonly<Record<string, number>> = Object.freeze({
  query_history_k_data_plus: 8,
  query_trade_dates: 9,
  query_stock_basic: 9,
  query_dividend_data: 10,
  query_adjust_factor: 10,
});

/**
 * Project one SDK response string into its segments.
 *
 * The method selects the segment of the field list: the field list is not always the last
 * segment of the body, so the projection never guesses its position.
 */
export function phase31bProjectSdkString(sdkBody: string, method?: string): Phase31BSdkProjection {
  if (sdkBody.length < PHASE31B_HEADER_LENGTH) {
    throw new Phase31BError('wire', 'the SDK string is too short');
  }
  phase31bParseHeader(sdkBody.slice(0, PHASE31B_HEADER_LENGTH));
  const body = sdkBody.slice(PHASE31B_HEADER_LENGTH, -1);
  const segments = body.split(PHASE31B_MESSAGE_SPLIT);
  if (segments.length < 6) {
    throw new Phase31BError('wire', `the response body carries ${segments.length} segments`);
  }
  if (method !== undefined && segments[0] === '0' && segments[2] !== method) throw new Phase31BError('wire','response method mismatch');
  const fieldsIndex = method === undefined ? 8 : (PHASE31B_FIELDS_SEGMENT_INDEX[method] ?? 8);
  return {
    errorCode: segments[0] as string,
    errorMessage: segments[1] as string,
    method: segments[2] as string,
    userId: segments[3] as string,
    pageNumber: segments[4] as string,
    perPageCount: segments[5] as string,
    rowsJson: segments[6] ?? '',
    fields: segments[fieldsIndex] ?? '',
    segments,
  };
}
