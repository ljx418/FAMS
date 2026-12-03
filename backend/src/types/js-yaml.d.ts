/**
 * Minimal ambient declaration for `js-yaml`, which ships no type definitions
 * in this tree.
 *
 * The v3 P1 release tooling uses it to SERIALISE the checkpoint proposal and
 * to PARSE it strictly — js-yaml rejects duplicate mapping keys and invalid
 * indentation, which is exactly the class of defect the substring checks it
 * replaced could not detect.
 */
declare module 'js-yaml' {
  export function load(input: string, options?: { json?: boolean }): unknown;
  export function dump(input: unknown, options?: Record<string, unknown>): string;
  export class YAMLException extends Error {}
}
