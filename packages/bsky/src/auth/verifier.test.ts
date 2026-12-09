import { randomBytes } from 'node:crypto'
import { assert, describe, expect, it, test, vi } from 'vitest'
import { Secp256k1Keypair } from '@atproto/crypto'
import {
  JwkError,
  JwkUnsupportedError,
  JwsInvalidError,
  type JwsKey,
  JwsUnsupportedError,
  JwtVerifyError,
} from '@atproto/jwk'
import { createSecp256k1PublicKey, importKey } from '@atproto/jwk-node'
import {
  AuthRequiredError,
  createServiceJwt,
  verifyJwt,
} from '@atproto/xrpc-server'
import type { DataPlaneClient } from '../data-plane/index.js'
import { AuthVerifier } from './verifier.js'

vi.mock(import('@atproto/jwk-node'), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createSecp256k1PublicKey: vi.fn(actual.createSecp256k1PublicKey),
  }
})

// Exposes the signature verifier that AuthVerifier hands to xrpc-server
vi.mock(import('@atproto/xrpc-server'), async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, verifyJwt: vi.fn(actual.verifyJwt) }
})

const serviceDid = 'did:web:bsky.localhost'
const userDid = 'did:plc:abcdefghijklmnopqrstuvwx'
const method = 'app.bsky.feed.getTimeline'

function createVerifier(
  bsgJwtSecret: Uint8Array | undefined,
  internalServiceSecrets?: Record<string, Uint8Array>,
) {
  return new AuthVerifier({} as DataPlaneClient, {
    ownDid: serviceDid,
    alternateAudienceDids: [],
    modServiceDid: 'did:example:moderation',
    adminPasses: ['admin-pass'],
    bsgJwtSecret,
    internalServiceSecrets,
  })
}

type TokenOpts = {
  secret: Uint8Array
  alg?: 'HS256' | 'HS384'
  typ?: string
  claims?: Record<string, unknown>
  /** In seconds from now, or `null` for no "exp" */
  expiresIn?: number | null
}

async function createToken({
  secret,
  alg = 'HS256',
  typ = 'bsg+jwt',
  claims = {},
  expiresIn = 60,
}: TokenOpts) {
  // The HS384 row signs with a 32-byte secret, below the HS384 minimum
  const key = importKey(
    { format: 'raw-secret', key: secret, alg },
    { allowShortSecret: true },
  )
  return key.createJwt(
    { alg, typ },
    {
      iss: 'bsg',
      aud: 'bsky',
      lxm: method,
      scopes: ['read'],
      exp: expiresIn === null ? undefined : nowSec() + expiresIn,
      ...claims,
    },
  )
}

function nowSec() {
  return Math.floor(Date.now() / 1000)
}

function reqCtx(token: string, nsid = method) {
  return {
    req: {
      url: `/xrpc/${nsid}`,
      originalUrl: `/xrpc/${nsid}`,
      headers: { authorization: `Bearer ${token}` },
    },
  } as never
}

function isAuthRequiredError(error: string, message?: string) {
  return (err: unknown) => {
    assert(err instanceof AuthRequiredError)
    expect(err.statusCode).toBe(401)
    expect(err.customErrorName).toBe(error)
    if (message !== undefined) expect(err.message).toBe(message)
    expect(err.cause).toBeInstanceOf(JwtVerifyError)
    return true
  }
}

const b64url = (data: string | Uint8Array) =>
  Buffer.from(data).toString('base64url')

describe('Bearer token peek', () => {
  const verifier = createVerifier(randomBytes(32))
  const header = b64url('{"alg":"ES256K"}')
  const claims = `"iss":"${userDid}","aud":"${serviceDid}","exp":9999999999`

  // xrpc-server's own parser answers a payload it cannot JSON.parse with a 500
  test.each([
    { note: 'not a JWT', token: 'garbage' },
    { note: 'padded header', token: `${header}==.${b64url('{}')}.AA` },
    { note: 'payload not JSON', token: `${header}.${b64url('x')}.AA` },
    {
      note: 'payload with a BOM',
      token: `${header}.${b64url(`\uFEFF{${claims}}`)}.AA`,
    },
    {
      note: 'payload not UTF-8',
      token: `${header}.${b64url(new Uint8Array([0xff, 0xfe]))}.AA`,
    },
    {
      note: 'payload with a duplicate member',
      token: `${header}.${b64url(`{${claims},"iss":"did:plc:other"}`)}.AA`,
    },
  ])('$note is a 401 Malformed token', async ({ token }) => {
    await expect(verifier.standardRead()(reqCtx(token))).rejects.toSatisfy(
      isAuthRequiredError('InvalidToken', 'Malformed token'),
    )
  })
})

describe('BSG token', () => {
  const secret = randomBytes(32)
  const verifier = createVerifier(secret)

  it('treats a token without sub as anonymous', async () => {
    const token = await createToken({ secret })
    await expect(
      verifier.standardReadOptional()(reqCtx(token)),
    ).resolves.toEqual({ credentials: { type: 'none', iss: null } })
    await expect(verifier.standardRead()(reqCtx(token))).rejects.toThrow()
    await expect(
      verifier.standardReadOrRoleOptional(reqCtx(token)),
    ).resolves.toEqual({ credentials: { type: 'none', iss: null } })
  })

  it('uses sub as the viewer', async () => {
    const token = await createToken({ secret, claims: { sub: userDid } })
    const output = await verifier.standardRead()(reqCtx(token))
    expect(output).toEqual({
      credentials: { type: 'standard', aud: serviceDid, iss: userDid },
    })
    expect(output.credentials.serviceJwt).toBeUndefined()
  })

  it('passes on the service JWT from service_auth', async () => {
    const serviceJwt = await createToken({ secret, typ: 'JWT' })
    const token = await createToken({
      secret,
      claims: { sub: userDid, service_auth: serviceJwt },
    })
    await expect(verifier.standardRead()(reqCtx(token))).resolves.toEqual({
      credentials: {
        type: 'standard',
        aud: serviceDid,
        iss: userDid,
        serviceJwt,
      },
    })
  })

  it('requires the scope in the name of the verifier', async () => {
    const read = await createToken({
      secret,
      claims: { sub: userDid, scopes: ['read'] },
    })
    const write = await createToken({
      secret,
      claims: { sub: userDid, scopes: ['read', 'write:service'] },
    })
    const writeOnly = await createToken({
      secret,
      claims: { sub: userDid, scopes: ['write:service'] },
    })
    await expect(verifier.standardWriteService()(reqCtx(read))).rejects.toThrow(
      'token lacks required scope',
    )
    await expect(
      verifier.standardWriteService()(reqCtx(write)),
    ).resolves.toMatchObject({ credentials: { iss: userDid } })
    await expect(verifier.standardRead()(reqCtx(writeOnly))).rejects.toThrow(
      'token lacks required scope',
    )
    await expect(
      verifier.standardReadOptional()(reqCtx(writeOnly)),
    ).rejects.toThrow('token lacks required scope')
  })

  it('rejects a token without scopes', async () => {
    const token = await createToken({
      secret,
      claims: { sub: userDid, scopes: undefined },
    })
    await expect(verifier.standardRead()(reqCtx(token))).rejects.toThrow()
  })

  it('rejects a token for another method', async () => {
    const token = await createToken({ secret })
    await expect(
      verifier.standardReadOptional()(
        reqCtx(token, 'app.bsky.actor.getProfile'),
      ),
    ).rejects.toThrow('bad jwt lexicon method')
  })

  it('rejects invalid tokens', async () => {
    const tokens = [
      await createToken({ secret: randomBytes(32) }),
      await createToken({ secret, alg: 'HS384' }),
      await createToken({ secret, expiresIn: null }),
      await createToken({ secret, expiresIn: -1 }),
      await createToken({ secret, claims: { iss: 'other' } }),
      await createToken({ secret, claims: { aud: 'chat' } }),
      await createToken({ secret, claims: { lxm: undefined } }),
      await createToken({ secret, claims: { sub: 'not-a-did' } }),
    ]
    for (const token of tokens) {
      await expect(
        verifier.standardReadOptional()(reqCtx(token)),
      ).rejects.toThrow()
    }
  })

  it('rejects BSG tokens when no secret is configured', async () => {
    const token = await createToken({ secret })
    await expect(
      createVerifier(undefined).standardReadOptional()(reqCtx(token)),
    ).rejects.toThrow()
  })

  it('lets a fault of the BSG key propagate', async () => {
    const verifier = createVerifier(secret)
    const key = verifier['bsgJwtKey']
    assert(key)
    const fault = new JwkError('Unable to verify the signature')
    using _ = vi.spyOn(key, 'verifyJwt').mockRejectedValue(fault)
    const token = await createToken({ secret, claims: { sub: userDid } })
    await expect(verifier.standardRead()(reqCtx(token))).rejects.toBe(fault)
  })
})

describe('internal service token', () => {
  const chatSecret = randomBytes(32)
  const otherSecret = randomBytes(32)
  const verifier = createVerifier(undefined, {
    chat: chatSecret,
    other: otherSecret,
  })
  const claims = { iss: 'chat', scopes: undefined }

  it('accepts a token signed with the secret of its issuer', async () => {
    const token = await createToken({
      secret: chatSecret,
      typ: 'internal+jwt',
      claims: { ...claims, sub: userDid },
    })
    await expect(verifier.internal(reqCtx(token))).resolves.toEqual({
      credentials: { type: 'internal', iss: 'chat', sub: userDid },
    })
  })

  it('accepts a token without sub', async () => {
    const token = await createToken({
      secret: chatSecret,
      typ: 'internal+jwt',
      claims,
    })
    await expect(verifier.internal(reqCtx(token))).resolves.toEqual({
      credentials: { type: 'internal', iss: 'chat', sub: null },
    })
  })

  it('gives the same access as the admin password', async () => {
    const token = await createToken({
      secret: chatSecret,
      typ: 'internal+jwt',
      claims: { ...claims, sub: userDid },
    })
    const creds = await verifier.internal(reqCtx(token))
    expect(verifier.parseCreds(creds)).toMatchObject({
      viewer: userDid,
      includeTakedowns: true,
      include3pBlocks: true,
      canPerformTakedown: true,
    })
    expect(
      verifier.parseCreds({
        credentials: { type: 'role' },
      }),
    ).toMatchObject({ viewer: null, includeTakedowns: true })
  })

  it('rejects invalid tokens', async () => {
    const tokens = [
      // signed with another service's secret
      await createToken({
        secret: otherSecret,
        typ: 'internal+jwt',
        claims,
      }),
      // unknown service
      await createToken({
        secret: chatSecret,
        typ: 'internal+jwt',
        claims: { ...claims, iss: 'unknown' },
      }),
      // wrong type
      await createToken({ secret: chatSecret, claims }),
      await createToken({
        secret: chatSecret,
        typ: 'internal+jwt',
        claims: { ...claims, aud: 'chat' },
      }),
      await createToken({
        secret: chatSecret,
        typ: 'internal+jwt',
        claims: { ...claims, lxm: 'app.bsky.actor.getProfile' },
      }),
      await createToken({
        secret: chatSecret,
        typ: 'internal+jwt',
        claims: { ...claims, sub: 'not-a-did' },
      }),
      await createToken({
        secret: chatSecret,
        typ: 'internal+jwt',
        claims,
        expiresIn: -1,
      }),
    ]
    for (const token of tokens) {
      await expect(verifier.internal(reqCtx(token))).rejects.toThrow()
    }
  })

  it('is not accepted by the standard verifiers', async () => {
    const token = await createToken({
      secret: chatSecret,
      typ: 'internal+jwt',
      claims: { ...claims, sub: userDid },
    })
    await expect(verifier.standardRead()(reqCtx(token))).rejects.toThrow()
  })

  it('rejects the admin password', async () => {
    const req = {
      req: {
        url: `/xrpc/${method}`,
        originalUrl: `/xrpc/${method}`,
        headers: {
          authorization: `Basic ${Buffer.from('admin:admin-pass').toString('base64')}`,
        },
      },
    } as never
    await expect(verifier.internal(req)).rejects.toThrow()
  })
})

describe('entryway session token', () => {
  async function createEntrywayKeys() {
    const keypair = await Secp256k1Keypair.create({ exportable: true })
    return {
      privateKey: importKey({
        format: 'secp256k1-private',
        key: await keypair.export(),
      }),
      publicKey: importKey({
        format: 'secp256k1-public',
        key: keypair.publicKeyStr('hex'),
      }),
    }
  }

  function createEntrywayVerifier(entrywayJwtPublicKey: JwsKey) {
    return new AuthVerifier({} as DataPlaneClient, {
      ownDid: serviceDid,
      alternateAudienceDids: [],
      modServiceDid: 'did:example:moderation',
      adminPasses: [],
      entrywayJwtPublicKey,
    })
  }

  function createSessionToken(key: JwsKey, exp = nowSec() + 3600) {
    return key.createJwt(
      { alg: 'ES256K', typ: 'at+jwt' },
      {
        scope: 'com.atproto.access',
        sub: userDid,
        aud: 'did:web:fake.server.bsky.network',
        iat: nowSec(),
        exp,
      },
    )
  }

  it('accepts a token signed with the entryway key', async () => {
    const { privateKey, publicKey } = await createEntrywayKeys()
    const verifier = createEntrywayVerifier(publicKey)
    const token = await createSessionToken(privateKey)
    await expect(verifier.standardRead()(reqCtx(token))).resolves.toEqual({
      credentials: { type: 'standard', aud: serviceDid, iss: userDid },
    })
  })

  it('rejects an expired token as ExpiredToken', async () => {
    const { privateKey, publicKey } = await createEntrywayKeys()
    const verifier = createEntrywayVerifier(publicKey)
    const token = await createSessionToken(privateKey, nowSec() - 300)
    await expect(verifier.standardRead()(reqCtx(token))).rejects.toSatisfy(
      isAuthRequiredError('ExpiredToken'),
    )
  })

  it('rejects a token signed with another key as InvalidToken', async () => {
    const { publicKey } = await createEntrywayKeys()
    const { privateKey: otherKey } = await createEntrywayKeys()
    const verifier = createEntrywayVerifier(publicKey)
    const token = await createSessionToken(otherKey)
    await expect(verifier.standardRead()(reqCtx(token))).rejects.toSatisfy(
      isAuthRequiredError('InvalidToken'),
    )
  })

  it('lets a fault of the entryway key propagate', async () => {
    const { privateKey, publicKey } = await createEntrywayKeys()
    const verifier = createEntrywayVerifier(publicKey)
    const token = await createSessionToken(privateKey)
    const fault = new JwkError('Unable to verify the signature')
    using _ = vi.spyOn(publicKey, 'verifyJwt').mockRejectedValue(fault)
    await expect(verifier.standardRead()(reqCtx(token))).rejects.toBe(fault)
  })
})

describe('service JWT', () => {
  async function setup() {
    const keypair = await Secp256k1Keypair.create()
    const keys = {
      atproto: {
        Type: 'Multikey',
        PublicKeyMultibase: keypair.did().slice('did:key:'.length),
      },
    }
    const dataplane = {
      getIdentityByDid: async () => ({
        keys: Buffer.from(JSON.stringify(keys)),
      }),
    } as unknown as DataPlaneClient
    const verifier = new AuthVerifier(dataplane, {
      ownDid: serviceDid,
      alternateAudienceDids: [],
      modServiceDid: 'did:example:moderation',
      adminPasses: [],
    })
    const jwt = await createServiceJwt({
      iss: userDid,
      aud: serviceDid,
      lxm: method,
      keypair,
    })
    return { keypair, verifier, jwt }
  }

  it('accepts an ES256K service JWT', async () => {
    const { verifier, jwt } = await setup()
    await expect(verifier.standardRead()(reqCtx(jwt))).resolves.toEqual({
      credentials: {
        type: 'standard',
        aud: serviceDid,
        iss: userDid,
        serviceJwt: jwt,
      },
    })
  })

  it('rejects a signed payload with a duplicate member', async () => {
    const { keypair, verifier } = await setup()
    const sign = async (payload: string) => {
      const signingInput = `${b64url(`{"typ":"JWT","alg":"${keypair.jwtAlg}"}`)}.${b64url(payload)}`
      const sig = await keypair.sign(Buffer.from(signingInput))
      return `${signingInput}.${b64url(sig)}`
    }
    const claims = `"aud":"${serviceDid}","lxm":"${method}","exp":${nowSec() + 60}`
    // xrpc-server's own parser keeps the last "iss"
    const valid = await sign(`{"iss":"${userDid}",${claims}}`)
    const duplicate = await sign(
      `{"iss":"did:plc:other","iss":"${userDid}",${claims}}`,
    )
    await expect(verifier.standardRead()(reqCtx(valid))).resolves.toMatchObject(
      { credentials: { iss: userDid } },
    )
    await expect(verifier.standardRead()(reqCtx(duplicate))).rejects.toSatisfy(
      isAuthRequiredError('InvalidToken', 'Malformed token'),
    )
  })

  test.each([
    {
      note: 'JwkError',
      error: new JwkError('Invalid secp256k1 public key'),
      expected: JwsInvalidError,
    },
    {
      note: 'JwkUnsupportedError',
      error: new JwkUnsupportedError(),
      expected: JwsUnsupportedError,
    },
  ])(
    'a $note from the DID key import is a 401, not a 500',
    async ({ error, expected }) => {
      const { keypair, verifier, jwt } = await setup()
      await vi.mocked(createSecp256k1PublicKey).withImplementation(
        () => {
          throw error
        },
        async () => {
          await expect(verifier.standardRead()(reqCtx(jwt))).rejects.toSatisfy(
            (err) => {
              assert(err instanceof AuthRequiredError)
              expect(err.statusCode).toBe(401)
              expect(err.customErrorName).toBe('BadJwtSignature')
              return true
            },
          )

          // The DID key is the peer's: its import error is the token's fault
          const verifySignatureWithKey = vi.mocked(verifyJwt).mock.lastCall?.[4]
          assert(verifySignatureWithKey)
          await expect(
            verifySignatureWithKey(
              keypair.did(),
              new Uint8Array(8),
              new Uint8Array(64),
              keypair.jwtAlg,
            ),
          ).rejects.toSatisfy((err) => {
            assert(err instanceof expected)
            expect(err.cause).toBe(error)
            return true
          })
        },
      )
    },
  )
})
