/**
 * DLV3 C1-T operational shadow — the repository roots.
 *
 * They live in their own module so that the start-up binding and the provider
 * authorization chain can both use them without importing each other.
 */

import { resolve } from 'node:path';

/** The backend root, resolved from this module's own location. */
export const DLV3_BACKEND_ROOT = resolve(import.meta.dirname, '../../../../..');

/** The repository root. */
export const DLV3_REPO_ROOT = resolve(DLV3_BACKEND_ROOT, '..');
