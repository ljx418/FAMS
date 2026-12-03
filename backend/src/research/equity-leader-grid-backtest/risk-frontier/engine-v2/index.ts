/**
 * ELG-E2 — the producer's public surface.
 *
 * Everything exported here belongs to the PRODUCER closure. The verifier never imports this
 * module: it owns an independent implementation of the same frozen rules.
 */

export * from './canonical.js';
export * from './types.js';
export * from './economics.js';
export * from './engine.js';
export * from './decisions.js';
export * from './session.js';
export * from './runner.js';
export * from './fixture.js';
export * from './schemas.js';
export * from './event-schemas.js';
export * from './contract.js';
export * from './hand-vectors.js';
export * from './source-guard.js';
