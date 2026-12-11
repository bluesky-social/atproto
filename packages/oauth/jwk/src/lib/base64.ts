declare global {
  interface Uint8ArrayConstructor {
    /**
     * @see {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Uint8Array/fromBase64 Uint8Array.fromBase64()}
     */
    fromBase64?: (
      b64: string,
      options?: {
        /** @default 'base64' */
        alphabet?: 'base64' | 'base64url'
        lastChunkHandling?: 'loose' | 'strict' | 'stop-before-partial'
      },
    ) => Uint8Array<ArrayBuffer>
  }
}

export const decodeBase64Native:
  | ((
      b64: string,
      alphabet?: 'base64' | 'base64url',
    ) => Uint8Array<ArrayBuffer>)
  | null =
  typeof Uint8Array.fromBase64 === 'function'
    ? function fromBase64Native(b64, alphabet = 'base64') {
        return Uint8Array.fromBase64!(b64, {
          alphabet,
          lastChunkHandling: 'loose',
        })
      }
    : /* v8 ignore next -- @preserve */ null

export function decodeBase64Ponyfill(
  b64: string,
  alphabet: 'base64' | 'base64url' = 'base64',
): Uint8Array<ArrayBuffer> {
  if (alphabet === 'base64url') {
    // atob() only knows the base64 alphabet. Reject "+" and "/" before
    // translating, as Uint8Array.fromBase64() does with this alphabet.
    if (b64.includes('+') || b64.includes('/')) {
      throw new SyntaxError('Invalid base64url string')
    }
    b64 = b64.replaceAll('-', '+').replaceAll('_', '/')
  }
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

const decodeBase64Loose = decodeBase64Native ?? decodeBase64Ponyfill

// Both implementations skip ASCII whitespace ("forgiving" base64): only allow
// the alphabet's characters, and padding.
const BASE64_CHARS = /^[A-Za-z0-9+/]*={0,2}$/
const BASE64URL_CHARS = /^[A-Za-z0-9_-]*={0,2}$/

/**
 * Decodes a base64 or base64url string, padded or not. Unlike the underlying
 * implementations, rejects any character outside of the alphabet.
 */
export function decodeBase64(
  b64: string,
  alphabet: 'base64' | 'base64url' = 'base64',
): Uint8Array<ArrayBuffer> {
  const chars = alphabet === 'base64url' ? BASE64URL_CHARS : BASE64_CHARS
  if (!chars.test(b64)) throw new SyntaxError(`Invalid ${alphabet} string`)
  return decodeBase64Loose(b64, alphabet)
}
