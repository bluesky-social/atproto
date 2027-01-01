import { type KeyObject, createPrivateKey } from 'node:crypto'
import { secp256k1 } from '@noble/curves/secp256k1'
import * as jose from 'jose'
import { describe, expect, test } from 'vitest'
import { MINUTE } from '@atproto/common'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import type { LexiconDoc } from '@atproto/lexicon'
import { XRPCError, XrpcClient } from '@atproto/xrpc'
import * as xrpcServer from '../src/index.js'
import { serveFixture } from './_fixtures.js'
import { basicAuthHeaders, createBasicAuth } from './_util.js'

const LEXICONS: LexiconDoc[] = [
  {
    lexicon: 1,
    id: 'io.example.authTest',
    defs: {
      main: {
        type: 'procedure',
        input: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            properties: {
              present: { type: 'boolean', const: true },
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            properties: {
              username: { type: 'string' },
              original: { type: 'string' },
            },
          },
        },
      },
    },
  },
]

const it = test
  .extend(
    'url',
    { scope: 'file' },
    serveFixture(() => {
      const server = xrpcServer.createServer(LEXICONS)
      server.method('io.example.authTest', {
        auth: createBasicAuth({ username: 'admin', password: 'password' }),
        handler: ({ auth }) => {
          return {
            encoding: 'application/json',
            body: {
              username: auth.credentials.username,
              original: auth.artifacts.original,
            },
          }
        },
      })
      return server
    }),
  )
  .extend(
    'client',
    { scope: 'file' },
    ({ url }) => new XrpcClient(url, LEXICONS),
  )

describe('Auth', () => {
  it('creates and validates service auth headers', async () => {
    const keypair = await Secp256k1Keypair.create()
    const iss = 'did:example:alice'
    const aud = 'did:example:bob'
    const token = await xrpcServer.createServiceJwt({
      iss,
      aud,
      keypair,
      lxm: null,
    })
    const validated = await xrpcServer.verifyJwt(token, null, null, async () =>
      keypair.did(),
    )
    expect(validated.iss).toEqual(iss)
    expect(validated.aud).toEqual(aud)
    // should expire within the minute when no exp is provided
    expect(validated.exp).toBeGreaterThan(Date.now() / 1000)
    expect(validated.exp).toBeLessThan(Date.now() / 1000 + 60)
    expect(typeof validated.jti).toBe('string')
    expect(validated.lxm).toBeUndefined()
  })

  it('creates and validates service auth headers bound to a particular method', async () => {
    const keypair = await Secp256k1Keypair.create()
    const iss = 'did:example:alice'
    const aud = 'did:example:bob'
    const lxm = 'com.atproto.repo.createRecord'
    const token = await xrpcServer.createServiceJwt({
      iss,
      aud,
      keypair,
      lxm,
    })
    const validated = await xrpcServer.verifyJwt(token, null, lxm, async () =>
      keypair.did(),
    )
    expect(validated.iss).toEqual(iss)
    expect(validated.aud).toEqual(aud)
    expect(validated.lxm).toEqual(lxm)
  })

  it('fails on bad auth before invalid request payload.', async ({
    client,
  }) => {
    try {
      await client.call(
        'io.example.authTest',
        {},
        { present: false },
        {
          headers: basicAuthHeaders({
            username: 'admin',
            password: 'wrong',
          }),
        },
      )
      throw new Error('Didnt throw')
    } catch (e: any) {
      expect(e).toBeInstanceOf(XRPCError)
      expect(e.success).toBeFalsy()
      expect(e.error).toBe('AuthenticationRequired')
      expect(e.message).toBe('Authentication Required')
      expect(e.status).toBe(401)
    }
  })

  it('fails on invalid request payload after good auth.', async ({
    client,
  }) => {
    try {
      await client.call(
        'io.example.authTest',
        {},
        { present: false },
        {
          headers: basicAuthHeaders({
            username: 'admin',
            password: 'password',
          }),
        },
      )
      throw new Error('Didnt throw')
    } catch (e: any) {
      expect(e).toBeInstanceOf(XRPCError)
      expect(e.success).toBeFalsy()
      expect(e.error).toBe('InvalidRequest')
      expect(e.message).toBe('Input/present must be true')
      expect(e.status).toBe(400)
    }
  })

  it('succeeds on good auth and payload.', async ({ client }) => {
    const res = await client.call(
      'io.example.authTest',
      {},
      { present: true },
      {
        headers: basicAuthHeaders({
          username: 'admin',
          password: 'password',
        }),
      },
    )
    expect(res.success).toBe(true)
    expect(res.data).toEqual({
      username: 'admin',
      original: 'YWRtaW46cGFzc3dvcmQ=',
    })
  })

  describe('verifyJwt()', () => {
    it('fails on expired jwt.', async () => {
      const keypair = await Secp256k1Keypair.create()
      const jwt = await xrpcServer.createServiceJwt({
        aud: 'did:example:aud',
        iss: 'did:example:iss',
        keypair,
        exp: Math.floor((Date.now() - MINUTE) / 1000),
        lxm: null,
      })
      const tryVerify = xrpcServer.verifyJwt(
        jwt,
        'did:example:aud',
        null,
        async () => {
          return keypair.did()
        },
      )
      await expect(tryVerify).rejects.toThrow('jwt expired')
    })

    it('fails on bad audience.', async () => {
      const keypair = await Secp256k1Keypair.create()
      const jwt = await xrpcServer.createServiceJwt({
        aud: 'did:example:aud1',
        iss: 'did:example:iss',
        keypair,
        lxm: null,
      })
      const tryVerify = xrpcServer.verifyJwt(
        jwt,
        'did:example:aud2',
        null,
        async () => {
          return keypair.did()
        },
      )
      await expect(tryVerify).rejects.toThrow(
        'jwt audience does not match service did',
      )
    })

    it('fails on bad lxm', async () => {
      const keypair = await Secp256k1Keypair.create()
      const jwt = await xrpcServer.createServiceJwt({
        aud: 'did:example:aud1',
        iss: 'did:example:iss',
        keypair,
        lxm: 'com.atproto.repo.createRecord',
      })
      const tryVerify = xrpcServer.verifyJwt(
        jwt,
        'did:example:aud1',
        'com.atproto.repo.putRecord',
        async () => {
          return keypair.did()
        },
      )
      await expect(tryVerify).rejects.toThrow(/bad jwt lexicon method/)
    })

    it('fails on null lxm when lxm is required', async () => {
      const keypair = await Secp256k1Keypair.create()
      const jwt = await xrpcServer.createServiceJwt({
        aud: 'did:example:aud1',
        iss: 'did:example:iss',
        keypair,
        lxm: null,
      })
      const tryVerify = xrpcServer.verifyJwt(
        jwt,
        'did:example:aud1',
        'com.atproto.repo.putRecord',
        async () => {
          return keypair.did()
        },
      )
      await expect(tryVerify).rejects.toThrow(/missing jwt lexicon method/)
    })

    it('refreshes key on verification failure.', async () => {
      const keypair1 = await Secp256k1Keypair.create()
      const keypair2 = await Secp256k1Keypair.create()
      const jwt = await xrpcServer.createServiceJwt({
        aud: 'did:example:aud',
        iss: 'did:example:iss',
        keypair: keypair2,
        lxm: null,
      })
      let usedKeypair1 = false
      let usedKeypair2 = false
      const tryVerify = xrpcServer.verifyJwt(
        jwt,
        'did:example:aud',
        null,
        async (_did, forceRefresh) => {
          if (forceRefresh) {
            usedKeypair2 = true
            return keypair2.did()
          } else {
            usedKeypair1 = true
            return keypair1.did()
          }
        },
      )
      await expect(tryVerify).resolves.toMatchObject({
        aud: 'did:example:aud',
        iss: 'did:example:iss',
      })
      expect(usedKeypair1).toBe(true)
      expect(usedKeypair2).toBe(true)
    })

    it('refreshes key when the cached key is of another type.', async () => {
      const staleKeypair = await P256Keypair.create()
      const rotatedKeypair = await Secp256k1Keypair.create()
      const jwt = await xrpcServer.createServiceJwt({
        aud: 'did:example:aud',
        iss: 'did:example:iss',
        keypair: rotatedKeypair,
        lxm: null,
      })
      const calls: [string, boolean][] = []
      const tryVerify = xrpcServer.verifyJwt(
        jwt,
        'did:example:aud',
        null,
        async (did, forceRefresh) => {
          calls.push([did, forceRefresh])
          return forceRefresh ? rotatedKeypair.did() : staleKeypair.did()
        },
      )
      await expect(tryVerify).resolves.toMatchObject({
        aud: 'did:example:aud',
        iss: 'did:example:iss',
      })
      expect(calls).toEqual([
        ['did:example:iss', false],
        ['did:example:iss', true],
      ])
    })

    it('fails on a key of another type, with the error as the cause.', async () => {
      const keypair = await Secp256k1Keypair.create()
      const otherTypeKeypair = await P256Keypair.create()
      const jwt = await xrpcServer.createServiceJwt({
        aud: 'did:example:aud',
        iss: 'did:example:iss',
        keypair,
        lxm: null,
      })
      const tryVerify = xrpcServer.verifyJwt(
        jwt,
        'did:example:aud',
        null,
        async () => otherTypeKeypair.did(),
      )
      await expect(tryVerify).rejects.toMatchObject({
        message: 'could not verify jwt signature',
        cause: { message: 'Expected key alg ES256K, got ES256' },
      })
    })

    it('interoperates with jwts signed by other libraries.', async () => {
      const keypair = await Secp256k1Keypair.create({ exportable: true })
      const signingKey = await createPrivateKeyObject(keypair)
      const payload = {
        aud: 'did:example:aud',
        iss: 'did:example:iss',
        exp: Math.floor((Date.now() + MINUTE) / 1000),
      }
      const jwt = await new jose.SignJWT(payload)
        .setProtectedHeader({ typ: 'JWT', alg: keypair.jwtAlg })
        .sign(signingKey)
      const tryVerify = xrpcServer.verifyJwt(
        jwt,
        'did:example:aud',
        null,
        async () => {
          return keypair.did()
        },
      )
      await expect(tryVerify).resolves.toEqual(payload)
    })
  })
})

const createPrivateKeyObject = async (
  privateKey: Secp256k1Keypair,
): Promise<KeyObject> => {
  const raw = await privateKey.export()
  const pub = secp256k1.getPublicKey(raw, false)
  return createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'secp256k1',
      d: Buffer.from(raw).toString('base64url'),
      x: Buffer.from(pub.subarray(1, 33)).toString('base64url'),
      y: Buffer.from(pub.subarray(33, 65)).toString('base64url'),
    },
  })
}
