import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { decode, validate, sha, publish } from './sina_normalize.mjs';
const good = { date: '2014-01-02T00:00:00.000Z', open: 100, high: 102, low: 99, close: 101, volume: 10 };
const checks = [];
const check = (name, fn) => { fn(); checks.push(name); };
check('valid_bar', () => assert.equal(validate([good])[0].close, 101));
for (const [name, row] of [
  ['nan', { ...good, open: NaN }], ['infinity', { ...good, volume: Infinity }], ['bool', { ...good, open: true }],
  ['bad_envelope', { ...good, open: 98 }], ['negative_volume', { ...good, volume: -1 }],
  ['invalid_date', { ...good, date: '2014-02-30T00:00:00.000Z' }], ['unexpected_field', { ...good, action: 'split' }],
]) check(name, () => assert.throws(() => validate([row])));
check('duplicate_date', () => assert.throws(() => validate([good, good]), /BAR_ORDER/));
check('empty', () => assert.throws(() => validate([])));
const raw = fs.readFileSync('/work/input/0.raw');
check('wrong_raw_hash', () => assert.throws(() => decode(raw, '0'.repeat(64)), /RAW_IDENTITY/));
for (const suffix of [';process.exit(0)', ';while(true){}', ';require("fs")', '/* safe */;throw 1']) {
  const injection = Buffer.from('var X="AAAA"' + suffix);
  check('wrapper_injection_' + suffix, () => assert.throws(() => decode(injection, sha(injection)), /ENCODED_WRAPPER/));
}
check('vm_timeout', () => assert.throws(() => new vm.Script('while(true){}').runInContext(vm.createContext({}), { timeout: 10 }), /timed out/));
check('vm_process_unavailable', () => assert.equal(new vm.Script('typeof process + ":" + typeof require + ":" + typeof fetch')
  .runInContext(vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })), 'undefined:undefined:undefined'));
check('vm_dynamic_code_disabled', () => assert.throws(() => new vm.Script('eval("1")')
  .runInContext(vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })), /Code generation/));
const rows = decode(raw, '5b493ac2af6d5656fbc2e02f752ed0e6368914510d77e34fba3605bd495f92b7');
check('actual_legacy_raw_with_inert_comment', () => assert.equal(rows.length, 4912));
const bad = fs.readFileSync('/work/input/static-spy.raw');
check('actual_static_spy_rejected', () => assert.throws(() => decode(bad, 'd6cf9700d92e783212a900749aaddeb8214dc3ca4d6b7a0467713a60d5c1e529'), /BAR_ENVELOPE/));
publish('/work/static-input', '/work/quarantine-publication', 'static-diagnostic');
check('publisher_quarantines_real_bad_symbol_only', () => {
  const m = JSON.parse(fs.readFileSync('/work/quarantine-publication/development/manifest.json'));
  assert.equal(m.symbols.SPY.state, 'QUARANTINED'); assert.equal(m.symbols.SPY.reason, 'BAR_ENVELOPE');
  assert.equal(m.symbols.QQQ.state, 'AVAILABLE_CANDIDATE');
  assert.equal(fs.existsSync('/work/quarantine-publication/development/SPY.daily.json'), false);
  assert.equal(fs.existsSync('/work/quarantine-publication/development/QQQ.daily.json'), true);
});
fs.writeFileSync('/work/decoder-controls.json', JSON.stringify({ status: 'PASS', checks, noNetwork: true, remoteWrapperExecuted: false }, null, 2) + '\n');
console.log(JSON.stringify({ status: 'PASS', checks: checks.length }));
