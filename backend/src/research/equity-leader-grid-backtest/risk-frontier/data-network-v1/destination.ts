/**
 * PHASE31B-PROVIDER-BOUNDARY — the destination policy of the provider.
 *
 * The policy is a PURE function. It never resolves a name, it never opens a socket and it
 * never touches the network: it parses and normalizes an address, it classifies it and it
 * decides whether a destination that a caller proposes is the frozen live destination.
 *
 * The parser is a real one. It accepts the expanded and the compressed IPv6 forms, it
 * rejects the malformed ones, it resolves the IPv4 mapped addresses against the IPv4
 * classification and it refuses the loopback, the private, the link local, the multicast,
 * the unspecified, the reserved and the documentation ranges.
 *
 * This candidate has NO live mode, so the policy is only ever exercised with INJECTED
 * addresses. The number of real name resolutions and the number of public sockets of this
 * stage are zero.
 */

import { isIP } from 'node:net';
import { PHASE31B_LIVE_HOST, PHASE31B_LIVE_PORT, Phase31BError } from './contracts.js';

/** The verdict of the destination policy. */
export interface Phase31BDestinationVerdict {
  readonly allowed: boolean;
  readonly host: string;
  readonly port: number;
  /** the address that was verified, when the resolution was accepted */
  readonly verifiedAddress: string | null;
  readonly reason: string;
}

/** The input of the destination policy. */
export interface Phase31BDestinationInput {
  /** the host that the caller proposes; it must be the frozen hostname */
  readonly host: string;
  /** the port that the caller proposes; it must be the frozen port */
  readonly port: number;
  /** the path, the query and the fragment; they must be empty */
  readonly path?: string;
  /** the injected resolution; the policy never resolves a name itself */
  readonly resolvedAddresses: readonly string[];
}

/** The reason of a refusal. */
export type Phase31BDestinationReason =
  | 'accepted'
  | 'host-not-the-frozen-host'
  | 'host-is-a-numeric-address'
  | 'port-not-the-frozen-port'
  | 'path-not-allowed'
  | 'no-address'
  | 'address-malformed'
  | 'address-not-globally-routable'
  | 'mixed-resolution';

/** One parsed address. */
export interface Phase31BAddress {
  readonly family: 4 | 6;
  /** the normalized address */
  readonly normalized: string;
  /** the IPv4 address of a mapped address */
  readonly mappedIPv4: string | null;
  readonly globallyRoutable: boolean;
}

/** Is the value a numeric IPv4 address? */
export function phase31bIsIpv4(value: string): boolean {
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^[0-9]{1,3}$/u.test(part)) return false;
    if (part.length > 1 && part.startsWith('0')) return false;
    if (Number(part) > 255) return false;
  }
  return true;
}

/**
 * Parse an IPv6 address.
 *
 * The parser accepts the full form, the compressed form with one `::`, an embedded IPv4
 * suffix and the uppercase hexadecimal digits. It rejects the malformed forms, the zones
 * and the addresses with two compressions.
 */
export function phase31bParseIpv6(value: string): number[] | null {
  if (isIP(value) !== 6) return null;
  if (value.includes('%')) return null;
  let text = value;
  let tail: number[] = [];
  const lastColon = text.lastIndexOf(':');
  if (lastColon >= 0 && text.slice(lastColon + 1).includes('.')) {
    const embedded = text.slice(lastColon + 1);
    if (!phase31bIsIpv4(embedded)) return null;
    tail = embedded.split('.').map((part) => Number(part));
    text = text.slice(0, lastColon + 1) + ((tail[0] << 8) | tail[1]).toString(16) + ':' + ((tail[2] << 8) | tail[3]).toString(16);
  }
  const compression = text.indexOf('::');
  let head: string[];
  let rear: string[] = [];
  if (compression >= 0) {
    if (text.indexOf('::', compression + 1) >= 0) return null;
    const before = text.slice(0, compression);
    const after = text.slice(compression + 2);
    head = before.length === 0 ? [] : before.split(':');
    rear = after.length === 0 ? [] : after.split(':');
  } else {
    head = text.split(':');
  }
  const groups: number[] = [];
  const parseGroups = (segments: string[]): number[] | null => {
    const values: number[] = [];
    for (const segment of segments) {
      if (!/^[0-9A-Fa-f]{1,4}$/u.test(segment)) return null;
      values.push(parseInt(segment, 16));
    }
    return values;
  };
  const headValues = parseGroups(head);
  const rearValues = parseGroups(rear);
  if (headValues === null || rearValues === null) return null;
  groups.push(...headValues);
  if (compression >= 0) {
    const missing = 8 - groups.length - rearValues.length - (tail.length > 0 ? 0 : 0);
    if (missing < 1) return null;
    for (let index = 0; index < missing; index += 1) groups.push(0);
    groups.push(...rearValues);
  } else {
    groups.push(...rearValues);
  }
  if (groups.length !== 8) return null;
  return groups;
}

/** The normalized form of an IPv6 address. */
export function phase31bNormalizeIpv6(groups: readonly number[]): string {
  return groups.map((group) => group.toString(16)).join(':');
}

/** The IPv4 form of an IPv4 mapped IPv6 address. */
export function phase31bMappedIpv4(groups: readonly number[]): string | null {
  if (groups.length !== 8) return null;
  if (!groups.slice(0, 5).every((value) => value === 0) || groups[5] !== 0xffff) return null;
  return `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
}

/** Is the IPv4 address globally routable? */
export function phase31bIsGloballyRoutableIpv4(value: string): boolean {
  if (!phase31bIsIpv4(value)) return false;
  const octets = value.split('.').map((part) => Number(part));
  const a = octets[0] as number;
  const b = octets[1] as number;
  const c = octets[2] as number;
  if (a === 0) return false;                       // the unspecified range
  if (a === 10) return false;                      // the private range
  if (a === 127) return false;                     // the loopback
  if (a === 169 && b === 254) return false;         // the link local
  if (a === 172 && b >= 16 && b <= 31) return false; // the private range
  if (a === 192 && b === 168) return false;        // the private range
  if (a === 192 && b === 0 && c === 0) return false; // the protocol assignments
  if (a === 192 && b === 0 && c === 2) return false; // the documentation range
  if (a === 198 && (b === 18 || b === 19)) return false; // the benchmark range
  if (a === 198 && b === 51 && c === 100) return false; // the documentation range
  if (a === 203 && b === 0 && c === 113) return false; // the documentation range
  if (a === 100 && b >= 64 && b <= 127) return false; // the shared address space
  if (a >= 224) return false;                       // the multicast and the reserved ranges
  return true;
}

/** Is the IPv6 address globally routable? */
export function phase31bIsGloballyRoutableIpv6(groups: readonly number[]): boolean {
  const mapped = phase31bMappedIpv4(groups);
  if (mapped !== null) return phase31bIsGloballyRoutableIpv4(mapped);
  const first = groups[0] as number;
  const second = groups[1] as number;
  const third = groups[2] as number;
  const fourth = groups[3] as number;
  if (groups.every((group) => group === 0)) return false;      // the unspecified address
  if (groups.slice(0, 7).every((group) => group === 0) && (groups[7] as number) === 1) return false; // ::1
  if ((first & 0xfe00) === 0xfc00) return false;               // the unique local range
  if ((first & 0xffc0) === 0xfe80) return false;               // the link local range
  if ((first & 0xff00) === 0xff00) return false;               // the multicast range
  if (first === 0x2001 && second === 0x0db8) return false;     // the documentation range
  if (first === 0x2001 && second < 0x0200) return false; // special-purpose assignments, ORCHID and benchmarking
  if (first === 0x3fff && (second & 0xf000) === 0) return false; // documentation /20
  if (first === 0x2001 && second === 0x0000) return false;     // the teredo range
  if (first === 0x0100 && second === 0x0000) return false;     // the discard range
  if (first === 0x0064 && second === 0xff9b) return false;    // the discard range
  if (first === 0x2002) return false;                         // the 6to4 range
  if (first === 0x64 && second === 0xff9b) return false;       // the shared address space
  if (fourth === 0 && third === 0 && second === 0 && first === 0) return false;
  return (first & 0xe000) === 0x2000; // only allocated global-unicast space
}

/** Parse and classify one address. */
export function phase31bParseAddress(value: string): Phase31BAddress | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  if (phase31bIsIpv4(value)) {
    return {
      family: 4,
      normalized: value,
      mappedIPv4: null,
      globallyRoutable: phase31bIsGloballyRoutableIpv4(value),
    };
  }
  const groups = phase31bParseIpv6(value);
  if (groups === null) return null;
  const mapped = phase31bMappedIpv4(groups);
  return {
    family: 6,
    normalized: phase31bNormalizeIpv6(groups),
    mappedIPv4: mapped,
    globallyRoutable: phase31bIsGloballyRoutableIpv6(groups),
  };
}

/**
 * The destination policy.
 *
 * The policy refuses a host that is not the frozen hostname, a numeric address, another
 * port, a path, an empty resolution, a malformed address, a resolution with a non routable
 * address and a mixed resolution. It never returns a verdict for a partial input.
 */
export function phase31bEvaluateDestination(input: Phase31BDestinationInput): Phase31BDestinationVerdict {
  const refuse = (reason: Phase31BDestinationReason): Phase31BDestinationVerdict => ({
    allowed: false,
    host: input.host,
    port: input.port,
    verifiedAddress: null,
    reason,
  });
  if (phase31bIsIpv4(input.host) || input.host.includes(':')) {
    return refuse('host-is-a-numeric-address');
  }
  if (input.host !== PHASE31B_LIVE_HOST) return refuse('host-not-the-frozen-host');
  if (input.port !== PHASE31B_LIVE_PORT) return refuse('port-not-the-frozen-port');
  if ((input.path ?? '') !== '') return refuse('path-not-allowed');
  if (input.resolvedAddresses.length === 0) return refuse('no-address');
  const parsed: Phase31BAddress[] = [];
  for (const address of input.resolvedAddresses) {
    const value = phase31bParseAddress(address);
    if (value === null) return refuse('address-malformed');
    parsed.push(value);
  }
  const routable = parsed.filter((address) => address.globallyRoutable);
  if (routable.length === 0) return refuse('address-not-globally-routable');
  if (routable.length !== parsed.length) return refuse('mixed-resolution');
  return {
    allowed: true,
    host: input.host,
    port: input.port,
    verifiedAddress: routable[0]?.normalized ?? null,
    reason: 'accepted',
  };
}

/**
 * The refusal of the policy, as an exception.
 *
 * The exception is raised BEFORE a socket is created: the caller never gets the chance to
 * connect to a destination that the policy refused.
 */
export function phase31bRequireDestination(
  input: Phase31BDestinationInput,
): Phase31BDestinationVerdict {
  const verdict = phase31bEvaluateDestination(input);
  if (!verdict.allowed) {
    throw new Phase31BError('destination', `the destination is refused: ${verdict.reason}`);
  }
  return verdict;
}

/**
 * The fixture endpoint of the private network.
 *
 * The fixture endpoint is NOT the live destination: it is a private loopback address of
 * the isolated job. The function refuses anything that is not a loopback address, so a
 * fixture transport can never be pointed at the host or at the public network.
 */
export function phase31bRequireFixtureEndpoint(host: string, port: number): void {
  if (host !== '127.0.0.1') {
    throw new Phase31BError('destination', `the fixture endpoint ${host} is not the private loopback`);
  }
  if (!Number.isSafeInteger(port) || port <= 0 || port > 65535) {
    throw new Phase31BError('destination', `the fixture endpoint port ${port} is invalid`);
  }
}
