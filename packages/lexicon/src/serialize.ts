import { CID } from 'multiformats/cid'
import {
  type IpldValue,
  type LegacyJsonValue,
  check,
  ipldToJson,
  jsonToIpld,
} from '@atproto/common-web'
import type { LexValue } from '@atproto/lex-data'
import {
  type DeepTransformOptions,
  MAX_RECURSION_DEPTH_DEFAULT,
  deepTransform,
  lexParse,
  lexStringify,
} from '@atproto/lex-json'
import { BlobRef, typedJsonBlobRef, untypedJsonBlobRef } from './blob-refs.js'
import { parseCidString } from './util.js'

/**
 * @note this is equivalent to `unknown` because of {@link IpldValue}
 * historically being `unknown`.
 *
 * @deprecated Use {@link LexValue} from `@atproto/lex-data` instead.
 */
export type LegacyLexValue = IpldValue | BlobRef

export type { LegacyLexValue as LexValue }

/**
 * @deprecated Use {@link TypedLexMap} from `@atproto/lex-data` instead.
 */
export type RepoRecord = Record<string, LegacyLexValue>

/**
 * Lenient conversion defaults for {@link jsonToLex} and {@link lexToJson}.
 *
 * @internal
 */
const IPLD_TRANSFORM_OPTS: Required<DeepTransformOptions> = Object.freeze({
  strict: false,
  allowNonSafeIntegers: true,
  initialDepth: 0,
  maxContainerLength: Infinity,
  maxNestedLevels: Infinity,
  maxObjectKeyLen: Infinity,
  maxRecursionDepth: MAX_RECURSION_DEPTH_DEFAULT,
  copyMode: 'lazy',
})

/**
 * @deprecated Use `LexValue` from `@atproto/lex-data` instead (which doesn't need conversion to IPLD).
 */
export const lexToIpld = (input: LegacyLexValue): IpldValue => {
  // @NOTE Legacy behavior: a top-level undefined value is returned as-is
  if (input === undefined) return input
  return deepTransform(input, lexObjectToIpld, IPLD_TRANSFORM_OPTS)
}

/**
 * @internal
 */
function lexObjectToIpld(value: object): IpldValue | void {
  if (value instanceof BlobRef) {
    // convert blobs, leaving the original encoding so that we don't change CIDs on re-encode
    return value.original
  }

  if (CID.asCID(value) || value instanceof Uint8Array) {
    return value
  }
}

/**
 * @deprecated Use `LexValue` from `@atproto/lex-data` instead instead (which doesn't need conversion to IPLD).
 */
export const ipldToLex = (input: IpldValue): LegacyLexValue => {
  // @NOTE Legacy behavior: a top-level undefined value is returned as-is
  if (input === undefined) return input
  return deepTransform(input, ipldObjectToLex, IPLD_TRANSFORM_OPTS)
}

/** @internal */
function ipldObjectToLex(value: object): LegacyLexValue | void {
  // convert blobs, using hints to avoid expensive is() check
  if ('$type' in value && value.$type !== undefined) {
    if (value.$type === 'blob' && check.is(value, typedJsonBlobRef)) {
      return new BlobRef(value.ref, value.mimeType, value.size, value)
    }
  } else if ('cid' in value && 'mimeType' in value) {
    if (check.is(value, untypedJsonBlobRef)) {
      return new BlobRef(parseCidString(value.cid), value.mimeType, -1, value)
    }
  }

  if (CID.asCID(value) || value instanceof Uint8Array) {
    return value
  }
}

/**
 * @deprecated use {@link lexToJson} from `@atproto/lex-json` instead
 */
export const lexToJson = (val: LegacyLexValue): LegacyJsonValue => {
  return ipldToJson(lexToIpld(val))
}

/**
 * @deprecated use {@link lexStringify} from `@atproto/lex-json` instead
 */
export const stringifyLex = (val: LegacyLexValue): string => {
  // @NOTE Legacy behavior: like JSON.stringify(), return undefined for an
  // undefined value (despite the return type), which callers check for.
  if (val === undefined) return undefined as unknown as string
  return lexStringify(lexToIpld(val) as LexValue, { strict: false })
}

/**
 * @deprecated use {@link jsonToLex} from `@atproto/lex-json` instead
 */
const jsonToLexLegacy = (val: LegacyJsonValue): LegacyLexValue => {
  return ipldToLex(jsonToIpld(val))
}

// @NOTE we use a different name internally to avoid conflict with jsonToLex
// from `@atproto/lex-json`.
export { jsonToLexLegacy as jsonToLex }

/**
 * @deprecated use {@link lexParse} from `@atproto/lex-json` instead
 */
export const jsonStringToLex = (val: string): LegacyLexValue => {
  return ipldToLex(lexParse(val, { strict: false }))
}
