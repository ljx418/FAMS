/**
 * ELG-PHASE41 — the strict JSON reader of the new model.
 *
 * `JSON.parse` silently accepts a DUPLICATE key and keeps the LAST occurrence. A manifest
 * whose `sha256` appears twice therefore reads as a different document than the bytes it
 * was written from, and a caller can hide a conflicting declaration behind the duplicate.
 *
 * This module is a strict recursive-descent JSON reader. It rejects:
 *
 *   - a duplicate key inside one object, with the path of the offending key;
 *   - a conflicting key (the same key twice, even with an identical value);
 *   - trailing content after the top level value;
 *   - the non-JSON extensions of `JSON.parse` (`NaN`, `Infinity`, comments, trailing commas);
 *   - a number that is not finite.
 *
 * It produces the same values as `JSON.parse` for every accepted document.
 */

/** The refusal of the strict reader. */
export class Phase41StrictJsonError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_STRICT_JSON_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41StrictJsonError';
  }
}

/** The result of one strict read. */
export interface Phase41StrictJsonResult {
  readonly value: unknown;
  /** the paths of the duplicate keys that were found; the reader refuses on any of them */
  readonly duplicatePaths: readonly string[];
}

const WHITESPACE = new Set([' ', '\t', '\n', '\r']);

/** The strict reader state. */
class StrictReader {
  private index = 0;

  constructor(private readonly text: string) {}

  /** Read the whole document. */
  read(): Phase41StrictJsonResult {
    this.skipWhitespace();
    const duplicates: string[] = [];
    const value = this.readValue('$', duplicates);
    this.skipWhitespace();
    if (this.index !== this.text.length) {
      throw new Phase41StrictJsonError(
        'trailing_content',
        `the document carries trailing content at offset ${this.index}`,
      );
    }
    return { value, duplicatePaths: duplicates };
  }

  /** Skip the whitespace. */
  private skipWhitespace(): void {
    while (this.index < this.text.length && WHITESPACE.has(this.text[this.index] as string)) {
      this.index += 1;
    }
  }

  /** The current character. */
  private peek(): string {
    if (this.index >= this.text.length) {
      throw new Phase41StrictJsonError('unexpected_end', 'the document ends inside a value');
    }
    return this.text[this.index] as string;
  }

  /** Expect one literal character. */
  private expect(character: string): void {
    if (this.peek() !== character) {
      throw new Phase41StrictJsonError(
        'unexpected_character',
        `the document carries ${this.peek()} instead of ${character} at offset ${this.index}`,
      );
    }
    this.index += 1;
  }

  /** Read one value. */
  private readValue(path: string, duplicates: string[]): unknown {
    const character = this.peek();
    if (character === '{') return this.readObject(path, duplicates);
    if (character === '[') return this.readArray(path, duplicates);
    if (character === '"') return this.readString();
    if (character === 't') {
      this.readLiteral('true');
      return true;
    }
    if (character === 'f') {
      this.readLiteral('false');
      return false;
    }
    if (character === 'n') {
      this.readLiteral('null');
      return null;
    }
    return this.readNumber();
  }

  /** Read one literal word. */
  private readLiteral(word: string): void {
    if (this.text.slice(this.index, this.index + word.length) !== word) {
      throw new Phase41StrictJsonError(
        'unexpected_character',
        `the document carries an unknown literal at offset ${this.index}`,
      );
    }
    this.index += word.length;
  }

  /** Read one object. */
  private readObject(path: string, duplicates: string[]): Record<string, unknown> {
    this.expect('{');
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    const seen = new Set<string>();
    this.skipWhitespace();
    if (this.peek() === '}') {
      this.index += 1;
      return result;
    }
    for (;;) {
      this.skipWhitespace();
      const key = this.readString();
      if (seen.has(key)) {
        duplicates.push(`${path}.${key}`);
        throw new Phase41StrictJsonError(
          'duplicate_key',
          `the key ${key} appears more than once in ${path}`,
        );
      }
      seen.add(key);
      this.skipWhitespace();
      this.expect(':');
      this.skipWhitespace();
      result[key] = this.readValue(`${path}.${key}`, duplicates);
      this.skipWhitespace();
      const character = this.peek();
      if (character === ',') {
        this.index += 1;
        this.skipWhitespace();
        if (this.peek() === '}') {
          throw new Phase41StrictJsonError('trailing_comma', `the object ${path} carries a trailing comma`);
        }
        continue;
      }
      if (character === '}') {
        this.index += 1;
        return result;
      }
      throw new Phase41StrictJsonError(
        'unexpected_character',
        `the object ${path} carries ${character} instead of a separator`,
      );
    }
  }

  /** Read one array. */
  private readArray(path: string, duplicates: string[]): unknown[] {
    this.expect('[');
    const result: unknown[] = [];
    this.skipWhitespace();
    if (this.peek() === ']') {
      this.index += 1;
      return result;
    }
    for (;;) {
      this.skipWhitespace();
      result.push(this.readValue(`${path}[${result.length}]`, duplicates));
      this.skipWhitespace();
      const character = this.peek();
      if (character === ',') {
        this.index += 1;
        this.skipWhitespace();
        if (this.peek() === ']') {
          throw new Phase41StrictJsonError('trailing_comma', `the array ${path} carries a trailing comma`);
        }
        continue;
      }
      if (character === ']') {
        this.index += 1;
        return result;
      }
      throw new Phase41StrictJsonError(
        'unexpected_character',
        `the array ${path} carries ${character} instead of a separator`,
      );
    }
  }

  /** Read one string. */
  private readString(): string {
    this.expect('"');
    let result = '';
    for (;;) {
      if (this.index >= this.text.length) {
        throw new Phase41StrictJsonError('unexpected_end', 'the document ends inside a string');
      }
      const character = this.text[this.index] as string;
      this.index += 1;
      if (character === '"') return result;
      if (character === '\\') {
        const escape = this.text[this.index] as string;
        this.index += 1;
        switch (escape) {
          case '"':
            result += '"';
            break;
          case '\\':
            result += '\\';
            break;
          case '/':
            result += '/';
            break;
          case 'b':
            result += '\b';
            break;
          case 'f':
            result += '\f';
            break;
          case 'n':
            result += '\n';
            break;
          case 'r':
            result += '\r';
            break;
          case 't':
            result += '\t';
            break;
          case 'u': {
            const hex = this.text.slice(this.index, this.index + 4);
            if (!/^[0-9a-fA-F]{4}$/u.test(hex)) {
              throw new Phase41StrictJsonError('escape', 'the document carries a broken unicode escape');
            }
            result += String.fromCharCode(parseInt(hex, 16));
            this.index += 4;
            break;
          }
          default:
            throw new Phase41StrictJsonError(
              'escape',
              `the document carries the unknown escape \\${escape}`,
            );
        }
        continue;
      }
      const code = character.charCodeAt(0);
      if (code < 0x20) {
        throw new Phase41StrictJsonError('control_character', 'the document carries a raw control character');
      }
      result += character;
    }
  }

  /** Read one number. */
  private readNumber(): number {
    const start = this.index;
    if (this.peek() === '-') this.index += 1;
    while (this.index < this.text.length && /[0-9]/u.test(this.text[this.index] as string)) {
      this.index += 1;
    }
    if (this.index < this.text.length && this.text[this.index] === '.') {
      this.index += 1;
      while (this.index < this.text.length && /[0-9]/u.test(this.text[this.index] as string)) {
        this.index += 1;
      }
    }
    if (this.index < this.text.length && /[eE]/u.test(this.text[this.index] as string)) {
      this.index += 1;
      if (this.index < this.text.length && /[+-]/u.test(this.text[this.index] as string)) this.index += 1;
      while (this.index < this.text.length && /[0-9]/u.test(this.text[this.index] as string)) {
        this.index += 1;
      }
    }
    const literal = this.text.slice(start, this.index);
    if (!/^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/u.test(literal)) {
      throw new Phase41StrictJsonError(
        'number',
        `the document carries the invalid number ${literal} at offset ${start}`,
      );
    }
    const value = Number(literal);
    if (!Number.isFinite(value)) {
      throw new Phase41StrictJsonError('number', `the number ${literal} is not finite`);
    }
    return value;
  }
}

/**
 * Read one strict JSON document.
 *
 * The function refuses a duplicate key, a conflicting key, trailing content and every
 * non-JSON extension of `JSON.parse`.
 */
export function readPhase41StrictJson(text: string): Phase41StrictJsonResult {
  return new StrictReader(text).read();
}
