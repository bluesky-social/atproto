import { expect } from 'vitest'

// Compact JWS builders for the colocated tests. Signatures are placeholders:
// these modules parse and validate tokens, keys verify them.

/**
 * A base64url segment: of the JSON of `value`, or of `value` itself when it is
 * a string (raw JSON text) or bytes.
 */
export function segment(value: unknown): string {
  if (value instanceof Uint8Array)
    return Buffer.from(value).toString('base64url')
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return Buffer.from(text, 'utf8').toString('base64url')
}

/** A 64-byte placeholder signature, base64url encoded */
export const SIGNATURE = Buffer.alloc(64, 0x5a).toString('base64url')

/** The error `fn` throws; fails the test if it returns. */
export function thrown(fn: () => unknown): unknown {
  try {
    fn()
  } catch (err) {
    return err
  }
  expect.unreachable('did not throw')
}

export function compactJws(
  header: unknown,
  payload: unknown,
  signature = SIGNATURE,
): string {
  return `${segment(header)}.${segment(payload)}.${signature}`
}
