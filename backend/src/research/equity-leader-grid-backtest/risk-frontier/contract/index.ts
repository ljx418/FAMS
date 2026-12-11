/**
 * ELG-ER0 — the public surface of the risk-frontier contract namespace.
 *
 * The namespace is INDEPENDENT of the rejected `ELG-BTUX-E0` tree: nothing here imports
 * that tree, and nothing here may modify it.
 */

export * from './canonical.js';
export * from './identity.js';
export * from './arms.js';
export * from './matrix.js';
export * from './duration.js';
export * from './metrics.js';
export * from './risk-state-machine.js';
export * from './trial-ledger.js';
export * from './data-units.js';
export * from './json-schema.js';
export * from './schemas.js';
export * from './validation.js';
export * from './payload.js';
