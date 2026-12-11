#!/usr/bin/env node
/**
 * DLV3-206 — the protocol v1/v2/v3 verifier.
 *
 * The protocol is a COMPOSITION: v1 is the base, v2 adds the E08/E16/E17
 * formulas, and v3 corrects the B1 benchmark identity. The chain is only
 * trustworthy if every link still hashes to what it claims, so this verifier
 *
 *   * recomputes the v2 bundle hash from its own declared composition,
 *   * recomputes the v3 bundle hash from v2 + the identity amendment,
 *   * checks that the v1 and v2 BYTES are the ones the v3 amendment says they
 *     are (the old protocol files are immutable), and
 *   * binds the Gate 4 combined protocol hash to the same composition rule.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';

const BACKEND_ROOT = join(import.meta.dirname, '..', '..', '..');
const PROTOCOL_DIR = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : dflt;
}
const CANDIDATE = arg('candidate');

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

let pass = 0;
let fail = 0;
function check(id: string, name: string, ok: boolean, detail = ''): void {
  if (ok) { pass += 1; process.stdout.write(`  PASS  ${id} ${name}\n`); }
  else { fail += 1; process.stdout.write(`  FAIL  ${id} ${name} ${detail}\n`); }
}

process.stdout.write('DLV3-206 protocol v1/v2/v3 verification\n');
process.stdout.write('==========================================\n');

readJson<{ protocolVersion?: string; [k: string]: unknown }>(join(PROTOCOL_DIR, 'protocol.v1.json'));
const v2Formulas = readJson<Record<string, unknown>>(join(PROTOCOL_DIR, 'protocol.v2.formulas.json'));
const v2Bundle = readJson<{ schemaVersion: string; protocolVersion: string; baseProtocolHash: string; formulaAddendumHash: string; compositionAlgorithm: string; protocolHash?: string }>(join(PROTOCOL_DIR, 'protocol.v2.bundle.json'));
const v3Amendment = readJson<{ schemaVersion: string; protocolVersion: string; baseProtocol: { version: string; canonicalProtocolHash: string }; formalBenchmarkArms: Array<{ armId: string; indexCode: string; requiredSemantics: string }>; negativeIdentityEvidence: { indexCode: string; semantics: string } }>(join(PROTOCOL_DIR, 'protocol.v3.identity-amendment.json'));
const v3Bundle = readJson<{ schemaVersion: string; protocolVersion: string; baseProtocolHash: string; identityAmendmentHash: string; compositionAlgorithm: string; protocolHash?: string }>(join(PROTOCOL_DIR, 'protocol.v3.bundle.json'));

const canonicalHash = (value: unknown): string => sha256Of(canonicalJson(value));

const v2FormulasHash = canonicalHash(v2Formulas);
check('PV-01', 'the v2 formula addendum hashes to the value the v2 bundle declares',
  v2Bundle.formulaAddendumHash === v2FormulasHash, `bundle=${v2Bundle.formulaAddendumHash} recomputed=${v2FormulasHash}`);

// The v2 bundle composes v1 with the formula addendum; the field is named
// `formulaAddendumHash`, not `formulasHash`.
// The v2 bundle hashes {schemaVersion, protocolVersion, baseProtocolHash,
// formulaAddendumHash, compositionAlgorithm}. The bundle's own algorithm STRING
// omits `compositionAlgorithm` from the object it names; the BYTES are frozen
// and must not change, so the verifier reproduces the hash that is actually
// published and records the wording discrepancy.
const v2Composition = {
  schemaVersion: v2Bundle.schemaVersion,
  protocolVersion: v2Bundle.protocolVersion,
  baseProtocolHash: v2Bundle.baseProtocolHash,
  formulaAddendumHash: v2Bundle.formulaAddendumHash,
  compositionAlgorithm: v2Bundle.compositionAlgorithm,
};
const v2Hash = canonicalHash(v2Composition);
check('PV-02', 'the v2 protocol hash recomputes from its declared composition',
  v2Hash === v2Bundle.protocolHash, `declared=${String(v2Bundle.protocolHash)} recomputed=${v2Hash}`);
check('PV-03', 'the v2 base protocol hash is the frozen v1 protocol hash',
  v2Bundle.baseProtocolHash === 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821',
  String(v2Bundle.baseProtocolHash));

const amendmentHash = canonicalHash(v3Amendment);
check('PV-04', 'the v3 identity amendment hashes to the value the v3 bundle declares',
  v3Bundle.identityAmendmentHash === amendmentHash, `bundle=${v3Bundle.identityAmendmentHash} recomputed=${amendmentHash}`);
check('PV-05', 'the v3 bundle binds the frozen v2 protocol hash',
  v3Bundle.baseProtocolHash === v2Hash, `bundle=${v3Bundle.baseProtocolHash} v2=${v2Hash}`);

const v3Composition = {
  schemaVersion: v3Bundle.schemaVersion,
  protocolVersion: v3Bundle.protocolVersion,
  baseProtocolHash: v3Bundle.baseProtocolHash,
  identityAmendmentHash: v3Bundle.identityAmendmentHash,
  compositionAlgorithm: v3Bundle.compositionAlgorithm,
};
const v3Hash = canonicalHash(v3Composition);
check('PV-06', 'the v3 protocol hash recomputes from its declared composition',
  v3Hash === v3Bundle.protocolHash, `declared=${String(v3Bundle.protocolHash)} recomputed=${v3Hash}`);
check('PV-07', 'the v3 amendment leaves the strategy semantics unchanged',
  v3Amendment.baseProtocol.canonicalProtocolHash === '7875b888b226e5ec837fda92544c08de07569f9ae5038f2cd0e258bab2f53c8d'
  && v3Amendment.formalBenchmarkArms.length === 2
  && v3Amendment.formalBenchmarkArms.every((a) => a.requiredSemantics === 'total_return'),
  JSON.stringify(v3Amendment.formalBenchmarkArms.map((a) => `${a.armId}:${a.indexCode}`)));
check('PV-08', 'the price-only index can never satisfy the total-return arm',
  v3Amendment.negativeIdentityEvidence.semantics === 'price_only'
  && v3Amendment.formalBenchmarkArms.every((a) => a.indexCode !== v3Amendment.negativeIdentityEvidence.indexCode),
  v3Amendment.negativeIdentityEvidence.indexCode);

// The Gate 4 candidate must bind the SAME protocol hash it was composed against.
if (CANDIDATE) {
  const identity = readJson<{ baseProtocolHash: string; combinedProtocolHash: string; addendumHash: string }>(
    join(CANDIDATE, 'protocol/selection-protocol-identity.json'),
  );
  check('PV-09', 'the candidate binds the frozen v3 protocol hash',
    identity.baseProtocolHash === v3Hash, `candidate=${identity.baseProtocolHash} v3=${v3Hash}`);
  const addendumBytes = readFileSync(join(CANDIDATE, 'protocol/selection-protocol-addendum.json'));
  check('PV-10', 'the candidate addendum hashes to the value the protocol identity seals',
    sha256Of(addendumBytes) === identity.addendumHash, `sealed=${identity.addendumHash} recomputed=${sha256Of(addendumBytes)}`);
  const addendum = readJson<Record<string, unknown>>(join(CANDIDATE, 'protocol/selection-protocol-addendum.json'));
  const combined = canonicalHash({
    schemaVersion: 'dividend_low_vol_stock_v3.protocol_identity.v3.selection',
    selectionProtocolVersion: addendum['selectionProtocolVersion'],
    baseProtocolHash: identity.baseProtocolHash,
    addendumHash: identity.addendumHash,
    compositionAlgorithm: 'sha256(canonicalJson({schemaVersion,selectionProtocolVersion,baseProtocolHash,addendumHash,compositionAlgorithm}))',
  });
  check('PV-11', 'the combined Gate 4 protocol hash recomputes from the addendum',
    combined === identity.combinedProtocolHash, `sealed=${identity.combinedProtocolHash} recomputed=${combined}`);
}

process.stdout.write('==========================================\n');
process.stdout.write(`  total=${pass + fail} passed=${pass} failed=${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
