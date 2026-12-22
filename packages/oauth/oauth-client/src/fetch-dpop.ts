import { base64url } from 'multiformats/bases/base64'
import type { Key } from '@atproto/jwk'
import {
  type Fetch,
  type FetchContext,
  FetchResponseError,
  type GetSafeFetchOptions,
  cancelBody,
  getSafeFetch,
  peekJson,
} from '@atproto-labs/fetch'
import type { SimpleStore } from '@atproto-labs/simple-store'

// "undefined" in non https environments or environments without crypto
const subtle = globalThis.crypto?.subtle as SubtleCrypto | undefined

const ReadableStream = globalThis.ReadableStream as
  typeof globalThis.ReadableStream | undefined

export type DpopFetchWrapperOptions<C = FetchContext> =
  GetSafeFetchOptions<C> & {
    key: Key
    nonces: SimpleStore<string, string>
    supportedAlgs?: string[]
    sha256?: (input: string) => Promise<string>

    /**
     * Is the intended server an authorization server (true) or a resource server
     * (false)? Setting this may allow to avoid parsing the response body to
     * determine the dpop-nonce.
     *
     * @default undefined
     */
    isAuthServer?: boolean
  }

export function dpopFetchWrapper<C = FetchContext>(
  options: DpopFetchWrapperOptions<C>,
): Fetch<C> {
  const {
    key,
    // @TODO we should provide a default based on specs
    supportedAlgs,
    nonces,
    sha256 = typeof subtle !== 'undefined' ? subtleSha256 : undefined,
    isAuthServer,
  } = options

  if (!sha256) {
    throw new TypeError(
      `crypto.subtle is not available in this environment. Please provide a sha256 function.`,
    )
  }

  const safeFetch = getSafeFetch(options)

  // Throws if negotiation fails
  const alg = negotiateAlg(key, supportedAlgs)

  return async function (this: C, input, init) {
    const request: Request =
      init == null && input instanceof Request
        ? input
        : new Request(input, init)

    const authorizationHeader = request.headers.get('Authorization')
    const ath = authorizationHeader?.startsWith('DPoP ')
      ? await sha256(authorizationHeader.slice(5))
      : undefined

    const { origin } = new URL(request.url)

    const htm = request.method
    const htu = buildHtu(request.url)

    let initNonce: string | undefined
    try {
      initNonce = await nonces.get(origin)
    } catch {
      // Ignore get errors, we will just not send a nonce
    }

    const initProof = await buildProof(key, alg, htm, htu, initNonce, ath)
    request.headers.set('DPoP', initProof)

    // An explicit `redirect` keeps the caller's mode: from a lone Request, a
    // safe fetch that forbids implicit redirects can't tell it from the default.
    const initResponse = await safeFetch.call(this, request, {
      redirect: request.redirect,
    })

    // Make sure the response body is consumed. Either by the caller (when the
    // response is returned), of if an error is thrown (catch block).

    const nextNonce = initResponse.headers.get('DPoP-Nonce')
    if (!nextNonce || nextNonce === initNonce) {
      // No nonce was returned or it is the same as the one we sent. No need to
      // update the nonce store, or retry the request.
      return initResponse
    }

    // Store the fresh nonce for future requests
    try {
      await nonces.set(origin, nextNonce)
    } catch {
      // Ignore set errors
    }

    let shouldRetry: boolean
    try {
      shouldRetry = await isUseDpopNonceError(initResponse, isAuthServer)
    } catch (err) {
      await cancelBody(initResponse, 'log')
      throw err
    }

    if (!shouldRetry) {
      // Not a "use_dpop_nonce" error, so there is no need to retry
      return initResponse
    }

    // If the input stream was already consumed, we cannot retry the request. A
    // solution would be to clone() the request but that would bufferize the
    // entire stream in memory which can lead to memory starvation. Instead, we
    // will return the original response and let the calling code handle retries.

    if (input === request) {
      // The input request body was consumed. We cannot retry the request.
      return initResponse
    }

    if (ReadableStream && init?.body instanceof ReadableStream) {
      // The init body was consumed. We cannot retry the request.
      return initResponse
    }

    // We will now retry the request with the fresh nonce.

    // The initial response body must be consumed (see cancelBody's doc).
    await cancelBody(initResponse, 'log')

    const nextProof = await buildProof(key, alg, htm, htu, nextNonce, ath)
    const nextRequest = new Request(input, init)
    nextRequest.headers.set('DPoP', nextProof)

    const retryRequest = await safeFetch.call(this, nextRequest, {
      redirect: nextRequest.redirect,
    })
    const retryNonce = retryRequest.headers.get('DPoP-Nonce')
    if (!retryNonce || retryNonce === initNonce) {
      // No nonce was returned or it is the same as the one we sent. No need to
      // update the nonce store, or retry the request.
      return retryRequest
    }

    // Store the fresh nonce for future requests
    try {
      await nonces.set(origin, retryNonce)
    } catch {
      // Ignore set errors
    }

    return retryRequest
  }
}

/**
 * Strip query and fragment
 *
 * @see {@link https://www.rfc-editor.org/rfc/rfc9449.html#section-4.2-4.6}
 */
function buildHtu(url: string): string {
  const fragmentIndex = url.indexOf('#')
  const queryIndex = url.indexOf('?')

  const end =
    fragmentIndex === -1
      ? queryIndex
      : queryIndex === -1
        ? fragmentIndex
        : Math.min(fragmentIndex, queryIndex)

  return end === -1 ? url : url.slice(0, end)
}

async function buildProof(
  key: Key,
  alg: string,
  htm: string,
  htu: string,
  nonce?: string,
  ath?: string,
) {
  const jwk = key.bareJwk
  if (!jwk) {
    throw new Error('Only asymmetric keys can be used as DPoP proofs')
  }

  const now = Math.floor(Date.now() / 1e3)

  return key.createJwt(
    // https://datatracker.ietf.org/doc/html/rfc9449#section-4.2
    {
      alg,
      typ: 'dpop+jwt',
      jwk,
    },
    {
      iat: now,
      // Any collision will cause the request to be rejected by the server. no biggie.
      jti: Math.random().toString(36).slice(2),
      htm,
      htu,
      nonce,
      ath,
    },
  )
}

async function isUseDpopNonceError(
  response: Response,
  isAuthServer?: boolean,
): Promise<boolean> {
  // https://datatracker.ietf.org/doc/html/rfc6750#section-3
  // https://datatracker.ietf.org/doc/html/rfc9449#name-resource-server-provided-no
  if (isAuthServer === undefined || isAuthServer === false) {
    if (response.status === 401) {
      const wwwAuth = response.headers.get('WWW-Authenticate')
      if (wwwAuth?.startsWith('DPoP')) {
        return wwwAuth.includes('error="use_dpop_nonce"')
      }
    }
  }

  // https://datatracker.ietf.org/doc/html/rfc9449#name-authorization-server-provid
  if (isAuthServer === undefined || isAuthServer === true) {
    if (response.status === 400) {
      try {
        const json = await peekJson(response, 10 * 1024)
        return (json as any)?.['error'] === 'use_dpop_nonce'
      } catch (err) {
        // Response too big (to be "use_dpop_nonce" error) or invalid JSON
        if (err instanceof FetchResponseError) return false
        if (err instanceof SyntaxError) return false

        // Anything else (e.g. a broken fetch implementation) must not be
        // mistaken for "not a use_dpop_nonce error", which would silently
        // prevent the retry.
        throw err
      }
    }
  }

  return false
}

function negotiateAlg(key: Key, supportedAlgs: string[] | undefined): string {
  // The key may also support key agreement (e.g. ECDH-ES), but a DPoP proof is
  // signed with an asymmetric algorithm (RFC 9449, section 4.2), whatever the
  // server lists. The order of supportedAlgs is the order of preference.
  const alg = (supportedAlgs ?? key.algorithms).find(
    (a) => isAsymmetricSigningAlg(a) && key.algorithms.includes(a),
  )
  if (alg) return alg

  throw new Error('Key does not match any alg supported by the server')
}

// The JWS algorithms of RFC 7518 (section 3.1) and RFC 8037 that use a key pair
function isAsymmetricSigningAlg(alg: string): boolean {
  return /^(?:ES(?:256K?|384|512)|PS(?:256|384|512)|RS(?:256|384|512)|EdDSA)$/.test(
    alg,
  )
}

async function subtleSha256(input: string): Promise<string> {
  if (subtle == null) {
    throw new Error(
      `crypto.subtle is not available in this environment. Please provide a sha256 function.`,
    )
  }

  const bytes = new TextEncoder().encode(input)
  const digest = await subtle.digest('SHA-256', bytes)
  const digestBytes = new Uint8Array(digest)
  return base64url.baseEncode(digestBytes)
}
