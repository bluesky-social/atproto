import { timingSafeEqual } from 'node:crypto'

/**
 * Compares two strings in constant time with respect to their content.
 * Behaves like `input === secret`. The running time depends only on the length
 * of `input`, so it reveals neither the content nor the length of `secret`.
 */
export function timingSafeStringEqual(input: string, secret: string): boolean {
  // @NOTE `utf16le` (not the default utf8) keeps lone surrogates distinct: utf8
  // encodes every one of them as U+FFFD, which would make two strings that `===`
  // rejects compare as equal.
  const inputBytes = Buffer.from(input, 'utf16le')
  const secretBytes = Buffer.from(secret, 'utf16le')
  const sameLength = inputBytes.length === secretBytes.length
  // On a length mismatch, compare `input` against itself so the work done stays
  // proportional to the length of `input` alone.
  return (
    timingSafeEqual(inputBytes, sameLength ? secretBytes : inputBytes) &&
    sameLength
  )
}
