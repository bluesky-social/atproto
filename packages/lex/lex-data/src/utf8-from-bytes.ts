// @NOTE "ignoreBOM: true" keeps a leading byte order mark in the output, like
// Buffer#toString() does, so that decoding never drops content.
const UTF8_DECODER = /*#__PURE__*/ new TextDecoder('utf-8', {
  fatal: false,
  ignoreBOM: true,
})

/**
 * Converts a Uint8Array to a UTF-8 string.
 *
 * Malformed sequences are replaced with U+FFFD, and a leading byte order mark
 * is kept.
 *
 * @param bytes - The binary data to decode
 * @returns The decoded string (as UTF-16 JavaScript string)
 *
 * @example
 * ```typescript
 * import { utf8FromBytes } from '@atproto/lex-data'
 *
 * const bytes = new Uint8Array([72, 101, 108, 108, 111])
 * utf8FromBytes(bytes)  // 'Hello'
 * ```
 */
export function utf8FromBytes(bytes: Uint8Array): string {
  return UTF8_DECODER.decode(bytes)
}
