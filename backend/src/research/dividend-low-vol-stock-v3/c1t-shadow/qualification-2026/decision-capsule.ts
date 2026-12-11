import { createHash } from 'node:crypto';
import { DECISION_SOURCE_NAMES } from './first-decision.js';
import type { SealedDecisionBytes } from './decision-market-projection.js';

type DecisionName = typeof DECISION_SOURCE_NAMES[number];
type Pin = { path: string; sha256: string; bytes: number };
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** File names, order and byte limits are caller-independent after pin validation.
 * This transport has no source filesystem access.
 */
export async function receiveDecisionCapsule(input: AsyncIterable<Uint8Array>, pins: readonly Pin[]) {
  if (pins.length !== DECISION_SOURCE_NAMES.length ||
      pins.some((p, i) => p.path !== DECISION_SOURCE_NAMES[i] || !/^[0-9a-f]{64}$/u.test(p.sha256) ||
        !Number.isSafeInteger(p.bytes) || p.bytes <= 0 || p.bytes > 128 * 1024 * 1024) ||
      pins.reduce((sum, p) => sum + p.bytes, 0) > 192 * 1024 * 1024) throw new Error('C1T_DECISION_CAPSULE_PIN_SET');
  const sources: Partial<Record<DecisionName, SealedDecisionBytes>> = {};
  let index = 0, used = 0, current = Buffer.allocUnsafe(pins[0]!.bytes);
  for await (const chunk of input) {
    if (!(chunk instanceof Uint8Array)) throw new Error('C1T_DECISION_CAPSULE_BYTES');
    let offset = 0;
    while (offset < chunk.length) {
      const pin = pins[index], name = DECISION_SOURCE_NAMES[index];
      if (!pin || !name) throw new Error('C1T_DECISION_CAPSULE_TRAILING');
      const n = Math.min(chunk.length - offset, pin.bytes - used);
      current.set(chunk.subarray(offset, offset + n), used);
      offset += n;
      used += n;
      if (used !== pin.bytes) continue;
      if (hash(current) !== pin.sha256) throw new Error(`C1T_DECISION_CAPSULE_SOURCE_IDENTITY:${index}`);
      sources[name] = { bytes: current, byteLength: pin.bytes, sha256: pin.sha256 };
      index += 1; used = 0;
      if (pins[index]) current = Buffer.allocUnsafe(pins[index]!.bytes);
    }
  }
  if (index !== pins.length || used !== 0) throw new Error('C1T_DECISION_CAPSULE_TRUNCATED');
  return sources as Record<DecisionName, SealedDecisionBytes>;
}
