import { describe, expect, it, vi } from 'vitest'
import { AuthVerifier, Session } from './_auth-verifier.test.js'
import { extractPdsEndpoint } from './util.js'

describe('Session', () => {
  it('generates DID and handle from identifier', async () => {
    const session = new Session('alice')
    expect(session.did).toBe('did:example:alice')
    expect(session.handle).toBe('alice.example')
  })

  it('rotates tokens', async () => {
    const session = new Session('alice')
    const oldAccess = session.accessJwt
    const oldRefresh = session.refreshJwt
    session.rotate()
    expect(session.accessJwt).not.toBe(oldAccess)
    expect(session.refreshJwt).not.toBe(oldRefresh)
  })

  it('destroys session', async () => {
    const session = new Session('alice')
    expect(session.active).toBe(true)
    session.destroy()
    expect(session.active).toBe(false)
  })
})

describe('AuthVerifier', () => {
  it('creates session with valid credentials', async () => {
    const verifier = new AuthVerifier()
    const session = await verifier.create({
      identifier: 'alice',
      password: 'password123',
      authFactorToken: '2fa-token',
    })
    expect(session.identifier).toBe('alice')
  })

  it('rejects invalid credentials', async () => {
    const verifier = new AuthVerifier()
    await expect(
      verifier.create({
        identifier: 'alice',
        password: 'wrong-password',
      }),
    ).rejects.toMatchObject({
      error: 'AuthenticationRequired',
    })
  })

  it('rejects missing 2fa token', async () => {
    const verifier = new AuthVerifier()
    await expect(
      verifier.create({
        identifier: 'alice',
        password: 'password123',
      }),
    ).rejects.toMatchObject({
      error: 'AuthFactorTokenRequired',
    })
  })

  it('finds session by access token', async () => {
    const verifier = new AuthVerifier()
    const session = await verifier.create({
      identifier: 'alice',
      password: 'password123',
      authFactorToken: '2fa-token',
    })
    const found = await verifier.accessStrategy({
      request: new Request('http://example.com', {
        headers: { authorization: `Bearer ${session.accessJwt}` },
      }),
    })
    expect(found.session).toBe(session)
  })

  it('finds session by refresh token', async () => {
    const verifier = new AuthVerifier()
    const session = await verifier.create({
      identifier: 'alice',
      password: 'password123',
      authFactorToken: '2fa-token',
    })
    const found = await verifier.refreshStrategy({
      request: new Request('http://example.com', {
        headers: { authorization: `Bearer ${session.refreshJwt}` },
      }),
    })
    expect(found.session).toBe(session)
  })
})

describe(extractPdsEndpoint, () => {
  const validDidDoc = (serviceEndpoint: string) => ({
    service: [{ id: 'did:example:alice#atproto_pds', serviceEndpoint }],
  })

  it('returns the PDS endpoint from a valid DID document', () => {
    expect(extractPdsEndpoint(validDidDoc('https://pds.example.com'))).toBe(
      'https://pds.example.com',
    )
  })

  it('supports environments without URL.canParse', async () => {
    const LegacyURL = class extends URL {}
    Object.defineProperty(LegacyURL, 'canParse', { value: undefined })
    vi.stubGlobal('URL', LegacyURL)

    try {
      vi.resetModules()
      const legacyModule = await import('./util.js')

      expect(
        legacyModule.extractPdsEndpoint(validDidDoc('https://pds.example.com')),
      ).toBe('https://pds.example.com')
      expect(
        legacyModule.extractPdsEndpoint(validDidDoc('not-a-url')),
      ).toBeNull()
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('returns null when no service array is present', () => {
    expect(extractPdsEndpoint({})).toBeNull()
  })

  it('returns null when service does not include #atproto_pds', () => {
    expect(
      extractPdsEndpoint({
        service: [
          {
            id: 'did:example:alice#other',
            serviceEndpoint: 'https://other.example.com',
          },
        ],
      }),
    ).toBeNull()
  })

  it('returns null when serviceEndpoint is not a valid URL', () => {
    expect(extractPdsEndpoint(validDidDoc('not-a-url'))).toBeNull()
  })

  it('returns null when called with undefined', () => {
    expect(extractPdsEndpoint(undefined)).toBeNull()
  })

  it('returns null when serviceEndpoint is not a string', () => {
    expect(
      extractPdsEndpoint({
        service: [{ id: 'did:example:alice#atproto_pds', serviceEndpoint: 42 }],
      }),
    ).toBeNull()
  })
})
