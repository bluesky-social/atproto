import type { LexValue } from '@atproto/lex-data'
import { type DeepTransformOptions, deepTransform } from './deep-transform.js'
import type { JsonValue } from './json.js'
import { parseSpecialJsonObject } from './special-objects.js'

/**
 * Options for {@link jsonToLex} function
 *
 * @see {@link DeepTransformOptions}
 */
export type JsonToLexOptions = DeepTransformOptions

/**
 * Converts a parsed JSON representation of Lexicon value ({@link JsonValue})
 * into a {@link LexValue}. This is done by decoding AT Protocol special
 * objects, and enforcing AT protocol data model constraints:
 *
 * - `{$link: string}` objects are converted to `Cid` objects
 * - `{$bytes: string}` objects are converted to `Uint8Array` instances
 * - number should be safe integers (unless `allowNonSafeIntegers` option is
 *   enabled)
 * - nesting levels, container lengths, and object key lengths are limited to
 *   prevent excessively large structures (limits can be configured with
 *   options)
 *
 * @throws {TypeError} If the input contains invalid Lex values, or contains too
 * deeply nested structures
 *
 * @note For parsing JSON strings directly, or JSON string in buffer form, use
 * {@link lexParse} or {@link lexParseJsonBytes} instead.
 *
 * @note This function is typically used at the boundary of JSON parsing, where
 * we need to convert user data (e.g `com.atproto.repo.createRecord` API calls)
 * into {@link LexValue} for processing. Because "write paths" are a common
 * entry point for untrusted data, these should explicitly enforce strict
 * validation. Because "read" path are most common,
 * {@link JsonToLexOptions.strict strict-mode} is disabled (`false`) by default.
 *
 * @note `JSON.parse` will typically allow deep nesting levels. This can be
 * problematic when the parsed structures is re-serialized with
 * `JSON.stringify`, which has a call stack limit that can be exceeded with
 * deeply nested structures. To mitigate this, `jsonToLex` throws when the
 * input exceeds the `maxNestedLevels` option (`MAX_CBOR_NESTED_LEVELS` by
 * default in strict mode, unlimited otherwise). This, combined with the custom
 * {@link lexStringify} implementation that handles deep nesting, allows to:
 *
 * 1) Throw an error during parsing of excessively nested structures, which can
 *    be a sign of malformed input or potential attack.
 * 2) Ensure that any data that did not cause an error during parsing can be
 *    safely re-serialized without hitting call stack limits (see
 *    {@link lexToJson}).
 *
 * @example
 * ```typescript
 * import { jsonToLex } from '@atproto/lex'
 *
 * // Convert parsed JSON to Lex values
 * const lex = jsonToLex({
 *   ref: { $link: 'bafyrei...' },  // Converted to Cid
 *   data: { $bytes: 'SGVsbG8sIHdvcmxkIQ==' }  // Converted to Uint8Array
 * })
 * ```
 */
export function jsonToLex(
  input: JsonValue,
  options?: JsonToLexOptions,
): LexValue {
  // Run "pnpm exec vitest bench --run json-to-lex" for performance comparison
  // between recursive and iterative implementations of this function.
  return deepTransform(input, parseSpecialJsonObject, options) as LexValue
}
