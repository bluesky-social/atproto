import { assert, describe, expect, it, test, vi } from 'vitest'
import { type Key, decodeJwtUnverified } from '@atproto/jwk'
import { SimpleStoreMemory } from '@atproto-labs/simple-store-memory'
import { StubKey, ecJwk, ed25519Jwk, mlDsa44Jwk } from './_stub-key.test.js'
import { DpopKeyUnsatisfiableError } from './errors/dpop-key-unsatisfiable-error.js'
import { dpopFetchWrapper } from './fetch-dpop.js'

const PAR_URL = 'https://as.example.com/oauth/par'

// Only the members used by dpopFetchWrapper. The "JWT" is the JSON payload, so
// the fake server can read the nonce back from the DPoP header.
const key = {
  algorithms: ['ES256'],
  bareJwk: { kty: 'EC' },
  createJwt: async (_header: unknown, payload: unknown) =>
    JSON.stringify(payload),
} as unknown as Key

function proofNonce(request: Request): string | undefined {
  return JSON.parse(request.headers.get('DPoP')!).nonce
}

// Like Expo's fetch: a stream body and no Content-Length
function streamedJsonResponse(
  status: number,
  json: unknown,
  headers: Record<string, string> = {},
): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify(json)))
      controller.close()
    },
  })
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function makeDpopFetch(fetch: (request: Request) => Promise<Response>) {
  const fetchMock = vi.fn(fetch)
  const dpopFetch = dpopFetchWrapper<void>({
    key,
    nonces: new SimpleStoreMemory({ max: 10 }),
    isAuthServer: true,
    fetch: (input, init) => fetchMock(new Request(input, init)),
  })
  const par = () =>
    dpopFetch(PAR_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'client_id=foo',
    })
  return { fetchMock, par }
}

describe(dpopFetchWrapper, () => {
  it('retries an authorization server request with the nonce from a use_dpop_nonce error', async () => {
    const { fetchMock, par } = makeDpopFetch(async (request) => {
      if (proofNonce(request) !== 'nonce-1') {
        return streamedJsonResponse(
          400,
          { error: 'use_dpop_nonce' },
          { 'DPoP-Nonce': 'nonce-1' },
        )
      }
      return streamedJsonResponse(201, { request_uri: 'urn:foo' })
    })

    const response = await par()

    expect(response.status).toBe(201)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(proofNonce(fetchMock.mock.calls[0][0])).toBeUndefined()
    expect(proofNonce(fetchMock.mock.calls[1][0])).toBe('nonce-1')
    await expect(fetchMock.mock.calls[1][0].text()).resolves.toBe(
      'client_id=foo',
    )
  })

  it('does not retry other errors', async () => {
    const { fetchMock, par } = makeDpopFetch(async () =>
      streamedJsonResponse(
        400,
        { error: 'invalid_request' },
        { 'DPoP-Nonce': 'nonce-1' },
      ),
    )

    const response = await par()

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'invalid_request',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not retry responses too large to be a use_dpop_nonce error', async () => {
    const { fetchMock, par } = makeDpopFetch(async () =>
      streamedJsonResponse(
        400,
        { error: 'use_dpop_nonce', padding: 'x'.repeat(20 * 1024) },
        { 'DPoP-Nonce': 'nonce-1' },
      ),
    )

    const response = await par()

    expect(response.status).toBe(400)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('surfaces unexpected errors instead of skipping the retry', async () => {
    const { par } = makeDpopFetch(async () => {
      const response = streamedJsonResponse(
        400,
        { error: 'use_dpop_nonce' },
        { 'DPoP-Nonce': 'nonce-1' },
      )
      // A response whose body can no longer be peeked at
      await response.text()
      return response
    })

    await expect(par()).rejects.toBeInstanceOf(TypeError)
  })
})

describe('the DPoP proof algorithm', () => {
  const sign = async (algorithms: string[], supportedAlgs?: string[]) => {
    const createJwt = vi.fn(async () => 'jwt')
    const dpopFetch = dpopFetchWrapper<void>({
      key: { algorithms, bareJwk: { kty: 'EC' }, createJwt } as unknown as Key,
      supportedAlgs,
      nonces: new SimpleStoreMemory({ max: 10 }),
      fetch: async () => Response.json({}),
    })
    await dpopFetch(PAR_URL, { method: 'POST' })
    const [[header]] = createJwt.mock.calls as unknown as [[{ alg: string }]]
    return header.alg
  }

  test.each([
    {
      // The client's session order wins over the server's list order
      note: 'the session order among the server algorithms the key supports',
      algorithms: ['ES256', 'ES384'],
      supported: ['ES384', 'ES256'],
      expected: 'ES256',
    },
    {
      note: 'a signing algorithm, even if the server lists another one',
      algorithms: ['ECDH-ES', 'ES256'],
      supported: ['ECDH-ES', 'ES256'],
      expected: 'ES256',
    },
    {
      note: 'asymmetric, even if the server lists a symmetric one first',
      algorithms: ['HS256', 'ES256'],
      supported: ['HS256', 'ES256'],
      expected: 'ES256',
    },
    {
      // As for an EC key without "alg", which also supports key agreement
      note: 'a signing algorithm of the key, when the server lists none',
      algorithms: ['ECDH-ES', 'ECDH-ES+A128KW', 'ES256'],
      supported: undefined,
      expected: 'ES256',
    },
    {
      note: 'ML-DSA, the key fixing the size',
      algorithms: ['ML-DSA-44'],
      supported: ['ES256', 'ML-DSA-44'],
      expected: 'ML-DSA-44',
    },
    {
      note: '"Ed25519" for an alg-less Ed25519 key, if the server lists it',
      algorithms: ['Ed25519', 'EdDSA'],
      supported: ['EdDSA', 'Ed25519'],
      expected: 'Ed25519',
    },
    {
      note: '"EdDSA" for an alg-less Ed25519 key, if the server lists only it',
      algorithms: ['Ed25519', 'EdDSA'],
      supported: ['ES256', 'EdDSA'],
      expected: 'EdDSA',
    },
    {
      note: '"EdDSA" for an alg-less Ed25519 key, when the server lists none',
      algorithms: ['Ed25519', 'EdDSA'],
      supported: undefined,
      expected: 'EdDSA',
    },
    {
      note: '"Ed25519" for a key bound to it, when the server lists none',
      algorithms: ['Ed25519'],
      supported: undefined,
      expected: 'Ed25519',
    },
  ])('is $note', async ({ algorithms, supported, expected }) => {
    await expect(sign(algorithms, supported)).resolves.toBe(expected)
  })

  test.each([
    {
      note: 'the server algorithms',
      algorithms: ['ES256'],
      supported: ['RS256'],
    },
    {
      note: 'an asymmetric algorithm',
      algorithms: ['ECDH-ES', 'HS256'],
      supported: undefined,
    },
    {
      note: 'an asymmetric algorithm the server lists',
      algorithms: ['HS256'],
      supported: ['HS256'],
    },
    {
      note: '"EdDSA", being bound to "Ed25519"',
      algorithms: ['Ed25519'],
      supported: ['EdDSA'],
    },
  ])('fails when the key lacks $note', async ({ algorithms, supported }) => {
    await expect(sign(algorithms, supported)).rejects.toBeInstanceOf(
      DpopKeyUnsatisfiableError,
    )
  })

  it('does not let the server list forge log lines when failing', async () => {
    await expect(
      sign(['ES256'], ['X\n2026-12-09 ERROR forged']),
    ).rejects.toSatisfy((err) => {
      assert(err instanceof DpopKeyUnsatisfiableError)
      expect(err.message).toContain('("X\\n2026-12-09 ERROR forged")')
      expect(err.message).not.toContain('\n')
      return true
    })
  })
})

describe('the DPoP proof', () => {
  async function proof(key: Key, supportedAlgs?: string[]) {
    let request: Request | undefined
    const dpopFetch = dpopFetchWrapper<void>({
      key,
      supportedAlgs,
      nonces: new SimpleStoreMemory({ max: 10 }),
      fetch: async (input, init) => {
        request = new Request(input, init)
        return Response.json({})
      },
    })
    await dpopFetch(`${PAR_URL}?foo=bar#baz`, { method: 'POST' })
    assert(request)
    return decodeJwtUnverified(request.headers.get('DPoP')!)
  }

  test.each([
    {
      note: 'EC',
      jwk: ecJwk('P-256', { alg: 'ES256' }),
      members: ['crv', 'kty', 'x', 'y'],
      alg: 'ES256',
    },
    {
      note: 'Ed25519',
      jwk: ed25519Jwk(),
      members: ['crv', 'kty', 'x'],
      alg: 'EdDSA',
    },
    {
      note: 'AKP',
      jwk: mlDsa44Jwk(),
      members: ['alg', 'kty', 'pub'],
      alg: 'ML-DSA-44',
    },
  ])('carries the bare public JWK of an $note key', async (row) => {
    const key = new StubKey(row.jwk)
    const { header, payload } = await proof(key)
    expect(header).toMatchObject({ alg: row.alg, typ: 'dpop+jwt' })
    expect(header.jwk).toEqual(key.bareJwk)
    expect(Object.keys(header.jwk!).sort()).toEqual(row.members)
    expect(payload).toMatchObject({ htm: 'POST', htu: PAR_URL })
  })
})
