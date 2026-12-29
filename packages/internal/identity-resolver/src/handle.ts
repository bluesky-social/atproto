import type {
  AtprotoIdentityDidMethods,
  DidDocument,
} from '@atproto-labs/did-resolver'

/**
 * Extract the raw, un-validated, Atproto handle from a DID document.
 */
export function extractAtprotoHandle(
  document: DidDocument<AtprotoIdentityDidMethods>,
): string | undefined {
  if (document.alsoKnownAs) {
    for (const h of document.alsoKnownAs) {
      if (h.startsWith('at://')) {
        // strip off "at://" prefix
        return h.slice(5)
      }
    }
  }
  return undefined
}

// @TODO move this in @atproto/syntax or @atproto-labs/handle-resolver ?

declare const kNormalizedHandle: unique symbol
declare const kValidatedHandle: unique symbol

type HandleString = `${string}.${string}`

type NormalizedHandleBrand<T extends string = string> = T & {
  [kNormalizedHandle]: true
}

type ValidatedHandleBrand<T extends string = string> = T &
  HandleString & {
    [kValidatedHandle]: true
  }

export type NormalizedHandle<T extends HandleString = HandleString> =
  NormalizedHandleBrand<ValidatedHandleBrand<T>>

export const HANDLE_INVALID =
  'handle.invalid' as NormalizedHandle<'handle.invalid'>

/**
 * Extracts a validated, normalized Atproto handle from a DID document.
 */
export function extractNormalizedHandle(
  document: DidDocument<AtprotoIdentityDidMethods>,
): NormalizedHandle | undefined {
  const handle = extractAtprotoHandle(document)
  if (!handle) return undefined
  return asNormalizedHandle(handle)
}

export function asNormalizedHandle(
  input: string,
): NormalizedHandle | undefined {
  return isValidHandle(input) ? normalizeHandle(input) : undefined
}

export function normalizeHandle<T extends string>(
  handle: T,
): NormalizedHandleBrand<T> {
  return handle.toLowerCase() as NormalizedHandleBrand<T>
}

export function isValidHandle<T extends string>(
  handle: T,
): handle is ValidatedHandleBrand<T> {
  return (
    handle.length > 0 &&
    handle.length < 254 &&
    /^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(
      handle,
    )
  )
}
