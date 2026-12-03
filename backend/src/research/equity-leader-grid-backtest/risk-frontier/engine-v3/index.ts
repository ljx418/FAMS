/**
 * ELG-E3 — the producer's public surface.
 *
 * Everything exported here belongs to the PRODUCER closure. The verifier never imports this
 * module: it owns an independent implementation of the same frozen rules.
 */

export * from './economics.js';
export * from './projector.js';
export * from './resolution.js';
export * from './decision.js';
export * from './session.js';
export * from './runner.js';
export * from './source-guard.js';
