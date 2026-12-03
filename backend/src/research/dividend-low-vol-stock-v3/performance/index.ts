/**
 * DLV3-401 — the public surface of the P4 performance layer.
 *
 * The barrel keeps the import graph of the scripts short and explicit. Every
 * module stays fs-free: the only reader of a file is the injected opener of
 * the fact adapter or of the metadata adapter.
 */

export * from './contracts.js';
export * from './fact-adapter.js';
export * from './fen.js';
export * from './identity.js';
export * from './policy.js';
export * from './p4-guards.js';
export * from './p4-registry.js';
export * from './run-config.js';
export * from './benchmark-binding.js';
export * from './metrics.js';
export * from './attribution.js';
export * from './status.js';
export * from './manifest.js';
export * from './window-access.js';
