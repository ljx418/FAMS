/**
 * ELG-PHASE41-INPUT-ADMISSION — the public surface of the input admission gate.
 *
 * The surface is THIN on purpose. It exports the closed contracts, the request surface
 * and the qualification of the gate, and nothing else. It exports no economic engine, no
 * runner, no fill kernel, no publication entry and no network or business capability.
 *
 * A later stage that wants to run a historical replay must first obtain a new contract
 * and a new authorisation. Importing this module never grants one.
 */

export * from './contracts.js';
export * from './request.js';
export * from './qualification.js';
