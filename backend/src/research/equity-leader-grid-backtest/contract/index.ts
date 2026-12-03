/**
 * ELG-BTUX-E0 — the contract barrel.
 *
 * The bounded context of the equity leader grid backtest. Every module here is pure: it
 * reads the accepted bytes, it derives frozen facts, and it never fetches, never writes to
 * a production system and never produces an economic result.
 */

export * from './canonical.js';
export * from './identity.js';
export * from './dataset.js';
export * from './arms.js';
export * from './denominators.js';
export * from './coverage.js';
export * from './execution.js';
export * from './provenance.js';
export * from './schemas.js';
export * from './json-schema.js';
export * from './package.js';
export * from './verifier.js';
