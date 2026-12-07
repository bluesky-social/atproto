import type { LexValue } from '@atproto/lex-data'
import { type JsonToLexOptions, jsonToLex } from './json-to-lex.js'

/**
 * Options for {@link lexParse} and related functions.
 *
 * @see {@link JsonToLexOptions}
 */
export type LexParseOptions = Omit<JsonToLexOptions, 'copyMode'>

const DEFAULT_JSON_TO_LEX_OPTIONS: JsonToLexOptions = Object.freeze({
  // The value returned by JSON.parse() is not referenced anywhere else, so it
  // can safely be transformed in place instead of being (partially) copied.
  copyMode: 'mutate',
})

/**
 * Parses a JSON string into Lex values.
 *
 * This function parses JSON and automatically decodes AT Protocol special types:
 * - `{$link: string}` objects are decoded to `Cid` instances
 * - `{$bytes: string}` objects are decoded to `Uint8Array` instances
 * - `{$type: 'blob'}` objects are validated
 * - Objects with `$type` properties are validated for known types (e.g., 'blob') and rejected if invalid
 * - Non-integer numbers are rejected as invalid Lex values
 * - Deeply nested structures, excessively long arrays/objects, and excessively long object keys are rejected based on the provided options (or defaults in strict mode).
 *
 * @see {@link jsonToLex} for details and options
 * @typeParam T - Type cast for the resulting Lex value. Use when you want to specify the expected structure of the parsed data.
 * @param input - The JSON string to parse
 * @param options - Parsing options (e.g., strict mode)
 * @returns The parsed Lex value
 * @throws {SyntaxError} If the input is not valid JSON
 * @throws {TypeError} If strict mode is enabled and invalid Lex values are found
 *
 * @example
 * ```typescript
 * import { lexParse } from '@atproto/lex'
 *
 * // Parse JSON with $link and $bytes decoding
 * const parsed = lexParse<{
 *   ref: Cid
 *   data: Uint8Array
 * }>(`{
 *   "ref": { "$link": "bafyrei..." },
 *   "data": { "$bytes": "SGVsbG8sIHdvcmxkIQ==" }
 * }`)
 *
 * // Parse a single CID
 * const someCid = lexParse<Cid>('{"$link": "bafyrei..."}')
 *
 * // Parse binary data
 * const someBytes = lexParse<Uint8Array>('{"$bytes": "SGVsbG8sIHdvcmxkIQ=="}')
 * ```
 */
export function lexParse<T extends LexValue = LexValue>(
  input: string,
  options?: LexParseOptions,
): T {
  // @NOTE see ./lex-parse.bench.ts for performance comparison of implementation
  // that uses a reviver function in JSON.parse vs. the current implementation.

  return jsonToLex(
    JSON.parse(input),
    options ? { ...options, copyMode: 'mutate' } : DEFAULT_JSON_TO_LEX_OPTIONS,
  ) as T
}

// @NOTE Unlike utf8FromBytes(), these decoders skip a leading byte order mark
// ("ignoreBOM: false"), which JSON.parse() would reject (in strict mode,
// lexParseJsonBytes rejects it before decoding). Skipping it while decoding,
// rather than slicing it off, also avoids a two-byte string representation of
// otherwise one-byte JSON. Strict decoding is fatal, so that malformed UTF-8 is
// rejected instead of being replaced with U+FFFD.
const UTF8_STRICT_DECODER = /*#__PURE__*/ new TextDecoder('utf-8', {
  fatal: true,
  ignoreBOM: false,
})

const UTF8_DECODER = /*#__PURE__*/ new TextDecoder('utf-8', {
  fatal: false,
  ignoreBOM: false,
})

/**
 * Parses a JSON string from a byte array into Lex values.
 *
 * In strict mode, the input must be valid UTF-8 without a leading byte order
 * mark (which RFC 8259 forbids senders from adding). In non-strict mode, a
 * leading byte order mark is ignored and malformed sequences are replaced with
 * U+FFFD, like `Body#json()` does.
 *
 * @throws {TypeError} In strict mode, if the input is not valid UTF-8
 * @throws {SyntaxError} In strict mode, if the input starts with a byte order
 * mark
 * @see {@link jsonToLex} for details and options.
 */
export function lexParseJsonBytes<T extends LexValue = LexValue>(
  bytes: Uint8Array,
  options?: LexParseOptions,
): T {
  // @NOTE We explored here the option of using a streaming JSON parser that
  // operates directly on bytes, allowing to avoid creating an intermediary JSON
  // string representation. This was slightly faster in some benchmarks, but it
  // also added a significant amount of complexity and bundle size.

  // @NOTE Same "strict" default as lexParse
  if (options?.strict) {
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      throw new SyntaxError('Unexpected byte order mark')
    }
    return lexParse<T>(UTF8_STRICT_DECODER.decode(bytes), options)
  }

  return lexParse<T>(UTF8_DECODER.decode(bytes), options)
}
