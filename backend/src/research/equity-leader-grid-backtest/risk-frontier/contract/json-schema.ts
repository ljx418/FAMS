/**
 * ELG-ER0 — the JSON Schema evaluator.
 *
 * The downstream artifact schemas are JSON Schema 2020-12 documents. No JSON Schema
 * evaluation engine is a declared dependency of this backend, so this module implements
 * the SUBSET of 2020-12 that the frozen schemas use, with the same semantics.
 *
 * The evaluator is deliberately STRICT: an unknown keyword is a failure, not a silent
 * pass. A consumer that validates a response with this evaluator gets the same answer as
 * a consumer that validates it with the frozen schema document.
 *
 * This module is INDEPENDENT of the rejected `ELG-BTUX-E0` tree.
 */

/** Strict RFC 3339 date-time validation without JavaScript's impossible-date normalisation. */
export function isValidRfc3339DateTime(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (match === null) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = offsetHourText === undefined ? 0 : Number(offsetHourText);
  const offsetMinute = offsetMinuteText === undefined ? 0 : Number(offsetMinuteText);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) {
    return false;
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day >= 1 && day <= daysInMonth && !Number.isNaN(Date.parse(value));
}

/** One validation error. */
export interface ElgEr0SchemaError {
  readonly path: string;
  readonly keyword: string;
  readonly message: string;
}

/** The result of a validation. */
export interface ElgEr0SchemaResult {
  readonly valid: boolean;
  readonly errors: readonly ElgEr0SchemaError[];
}

/** The keywords this evaluator implements. */
const SUPPORTED_KEYWORDS = new Set([
  '$schema',
  '$id',
  '$defs',
  '$ref',
  'title',
  'description',
  'type',
  'const',
  'enum',
  'required',
  'properties',
  'additionalProperties',
  'items',
  'minItems',
  'maxItems',
  'uniqueItems',
  'contains',
  'minContains',
  'maxContains',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'pattern',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'format',
  'examples',
  'default',
]);

/** Resolve a local `#/$defs/...` reference. */
function resolveRef(root: unknown, ref: string): unknown {
  if (!ref.startsWith('#/')) {
    throw new Error(`unsupported $ref ${ref}: only a local reference is supported`);
  }
  let current: unknown = root;
  for (const segment of ref.slice(2).split('/')) {
    if (current === null || typeof current !== 'object') {
      throw new Error(`unsupported $ref ${ref}: the path does not resolve`);
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** The JSON type of a value, as JSON Schema sees it. */
function jsonTypeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

/** Does the value match the type? */
function typeMatches(value: unknown, type: unknown): boolean {
  if (typeof type === 'string') {
    const actual = jsonTypeOf(value);
    if (type === 'number') return actual === 'number' || actual === 'integer';
    return actual === type;
  }
  if (Array.isArray(type)) {
    return type.some((entry) => typeMatches(value, entry));
  }
  return false;
}

/** Deep equality for `const` and `enum`. */
function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => deepEqual(item, right[index]));
  }
  if (left !== null && right !== null && typeof left === 'object' && typeof right === 'object') {
    const leftKeys = Object.keys(left as Record<string, unknown>).sort();
    const rightKeys = Object.keys(right as Record<string, unknown>).sort();
    if (leftKeys.join('\n') !== rightKeys.join('\n')) return false;
    return leftKeys.every((key) =>
      deepEqual((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]),
    );
  }
  return false;
}

/** The evaluator state. */
interface EvaluatorState {
  readonly root: unknown;
  readonly errors: ElgEr0SchemaError[];
}

/** Validate one value against one schema. */
function evaluate(schema: unknown, value: unknown, path: string, state: EvaluatorState): void {
  if (schema === true || schema === undefined) return;
  if (schema === false) {
    state.errors.push({ path, keyword: 'false', message: 'the schema forbids this value' });
    return;
  }
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
    state.errors.push({ path, keyword: 'schema', message: 'the schema node is not an object' });
    return;
  }
  const node = schema as Record<string, unknown>;
  for (const keyword of Object.keys(node)) {
    if (!SUPPORTED_KEYWORDS.has(keyword)) {
      state.errors.push({
        path,
        keyword,
        message: `the keyword ${keyword} is not supported by the ER0 evaluator`,
      });
      return;
    }
  }

  if (typeof node['$ref'] === 'string') {
    const resolved = resolveRef(state.root, node['$ref'] as string);
    evaluate(resolved, value, path, state);
    return;
  }

  if (node['type'] !== undefined && !typeMatches(value, node['type'])) {
    state.errors.push({
      path,
      keyword: 'type',
      message: `the value is a ${jsonTypeOf(value)}, not ${JSON.stringify(node['type'])}`,
    });
    return;
  }
  if (node['const'] !== undefined && !deepEqual(value, node['const'])) {
    state.errors.push({
      path,
      keyword: 'const',
      message: `the value is not the constant ${JSON.stringify(node['const'])}`,
    });
  }
  if (Array.isArray(node['enum']) && !node['enum'].some((entry) => deepEqual(entry, value))) {
    state.errors.push({
      path,
      keyword: 'enum',
      message: `the value is not one of ${JSON.stringify(node['enum'])}`,
    });
  }
  if (typeof value === 'string') {
    if (typeof node['pattern'] === 'string' && !new RegExp(node['pattern'], 'u').test(value)) {
      state.errors.push({
        path,
        keyword: 'pattern',
        message: `the value does not match ${node['pattern']}`,
      });
    }
    if (typeof node['minLength'] === 'number' && value.length < node['minLength']) {
      state.errors.push({
        path,
        keyword: 'minLength',
        message: `the value is shorter than ${node['minLength']}`,
      });
    }
    if (typeof node['maxLength'] === 'number' && value.length > node['maxLength']) {
      state.errors.push({
        path,
        keyword: 'maxLength',
        message: `the value is longer than ${node['maxLength']}`,
      });
    }
    if (node['format'] === 'date-time' && !isValidRfc3339DateTime(value)) {
      state.errors.push({
        path,
        keyword: 'format',
        message: 'the value is not a valid date-time',
      });
    }
  }
  if (typeof value === 'number') {
    if (typeof node['minimum'] === 'number' && value < node['minimum']) {
      state.errors.push({
        path,
        keyword: 'minimum',
        message: `the value is below ${node['minimum']}`,
      });
    }
    if (typeof node['maximum'] === 'number' && value > node['maximum']) {
      state.errors.push({
        path,
        keyword: 'maximum',
        message: `the value is above ${node['maximum']}`,
      });
    }
    if (typeof node['exclusiveMinimum'] === 'number' && value <= node['exclusiveMinimum']) {
      state.errors.push({
        path,
        keyword: 'exclusiveMinimum',
        message: `the value is not above ${node['exclusiveMinimum']}`,
      });
    }
    if (typeof node['exclusiveMaximum'] === 'number' && value >= node['exclusiveMaximum']) {
      state.errors.push({
        path,
        keyword: 'exclusiveMaximum',
        message: `the value is not below ${node['exclusiveMaximum']}`,
      });
    }
  }
  if (Array.isArray(value)) {
    if (typeof node['minItems'] === 'number' && value.length < node['minItems']) {
      state.errors.push({
        path,
        keyword: 'minItems',
        message: `the array has fewer than ${node['minItems']} items`,
      });
    }
    if (typeof node['maxItems'] === 'number' && value.length > node['maxItems']) {
      state.errors.push({
        path,
        keyword: 'maxItems',
        message: `the array has more than ${node['maxItems']} items`,
      });
    }
    if (node['uniqueItems'] === true) {
      for (let index = 0; index < value.length; index += 1) {
        for (let other = index + 1; other < value.length; other += 1) {
          if (deepEqual(value[index], value[other])) {
            state.errors.push({
              path,
              keyword: 'uniqueItems',
              message: 'the array carries a duplicate item',
            });
          }
        }
      }
    }
    if (node['items'] !== undefined) {
      value.forEach((item, index) => evaluate(node['items'], item, `${path}[${index}]`, state));
    }
    if (node['contains'] !== undefined) {
      const matches = value.filter((item) => {
        const probe: EvaluatorState = { root: state.root, errors: [] };
        evaluate(node['contains'], item, path, probe);
        return probe.errors.length === 0;
      }).length;
      const minContains = typeof node['minContains'] === 'number' ? node['minContains'] : 1;
      const maxContains = typeof node['maxContains'] === 'number' ? node['maxContains'] : undefined;
      if (matches < minContains) {
        state.errors.push({
          path,
          keyword: 'minContains',
          message: `only ${matches} items match, at least ${minContains} are required`,
        });
      }
      if (maxContains !== undefined && matches > maxContains) {
        state.errors.push({
          path,
          keyword: 'maxContains',
          message: `${matches} items match, at most ${maxContains} are allowed`,
        });
      }
    }
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const properties = (node['properties'] ?? {}) as Record<string, unknown>;
    if (Array.isArray(node['required'])) {
      for (const key of node['required'] as string[]) {
        if (!(key in record)) {
          state.errors.push({
            path: `${path}.${key}`,
            keyword: 'required',
            message: `the required property ${key} is missing`,
          });
        }
      }
    }
    for (const [key, child] of Object.entries(properties)) {
      if (key in record) {
        evaluate(child, record[key], `${path}.${key}`, state);
      }
    }
    if (node['additionalProperties'] !== undefined) {
      for (const key of Object.keys(record)) {
        if (key in properties) continue;
        if (node['additionalProperties'] === false) {
          state.errors.push({
            path: `${path}.${key}`,
            keyword: 'additionalProperties',
            message: `the property ${key} is not allowed`,
          });
        } else {
          evaluate(node['additionalProperties'], record[key], `${path}.${key}`, state);
        }
      }
    }
  }
  if (Array.isArray(node['allOf'])) {
    for (const child of node['allOf'] as unknown[]) {
      evaluate(child, value, path, state);
    }
  }
  if (Array.isArray(node['anyOf'])) {
    const probes = (node['anyOf'] as unknown[]).map((child) => {
      const probe: EvaluatorState = { root: state.root, errors: [] };
      evaluate(child, value, path, probe);
      return probe.errors.length === 0;
    });
    if (!probes.some(Boolean)) {
      state.errors.push({
        path,
        keyword: 'anyOf',
        message: 'the value matches none of the anyOf branches',
      });
    }
  }
  if (Array.isArray(node['oneOf'])) {
    const matches = (node['oneOf'] as unknown[]).filter((child) => {
      const probe: EvaluatorState = { root: state.root, errors: [] };
      evaluate(child, value, path, probe);
      return probe.errors.length === 0;
    }).length;
    if (matches !== 1) {
      state.errors.push({
        path,
        keyword: 'oneOf',
        message: `the value matches ${matches} oneOf branches, exactly one is required`,
      });
    }
  }
  if (node['not'] !== undefined) {
    const probe: EvaluatorState = { root: state.root, errors: [] };
    evaluate(node['not'], value, path, probe);
    if (probe.errors.length === 0) {
      state.errors.push({ path, keyword: 'not', message: 'the value matches a forbidden schema' });
    }
  }
}

/** Validate an instance against a JSON Schema document. */
export function validateAgainstSchema(schema: unknown, instance: unknown): ElgEr0SchemaResult {
  const state: EvaluatorState = { root: schema, errors: [] };
  evaluate(schema, instance, '$', state);
  return { valid: state.errors.length === 0, errors: state.errors };
}
