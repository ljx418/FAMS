/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the public surface of the capture package.
 *
 * The module re-exports the contracts, the capacity gate, the writer and the phases of
 * the stage. The producer and the verifier never import each other: they share the
 * contracts and the capacity arithmetic only.
 */

export * from './contracts.js';
export * from './capacity.js';
export * from './writer.js';
export * from './producer/counting.js';
export * from './producer/envelope.js';
export * from './producer/loader.js';
export * from './producer/phase.js';
export * from './verifier/counting.js';
export * from './verifier/envelope.js';
export * from './verifier/loader.js';
export * from './verifier/rebuild.js';
export * from './verifier/phase.js';
export * from './publish.js';
export * from './readback.js';
