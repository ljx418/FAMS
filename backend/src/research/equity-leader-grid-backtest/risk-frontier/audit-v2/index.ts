/**
 * ELG-E1V — the public surface of the session-boundary verifier.
 *
 * The barrel exports the E1V implementation only. It NEVER re-exports an engine module:
 * the import allowlist of contract 53 section 3.3 is a direct module-and-symbol
 * allowlist, and the engine barrel is explicitly forbidden.
 */

export * from './canonical.js';
export * from './contracts.js';
export * from './schemas.js';
export * from './observer.js';
export * from './session-verifier.js';
export * from './source-guard.js';
export * from './publication.js';
