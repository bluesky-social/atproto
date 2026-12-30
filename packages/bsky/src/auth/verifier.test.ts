import { randomBytes } from 'node:crypto'
import { SignJWT } from 'jose'
import { describe, expect, it, test, vi } from 'vitest'
import { Secp256k1Keypair } from '@atproto/crypto'
import { AuthRequiredError, createServiceJwt } from '@atproto/xrpc-server'
import type { DataPlaneClient } from '../data-plane/index.js'
import { GetIdentityByDidResponse } from '../proto/bsky_pb.js'
import { events } from '../telemetry/events.js'
import {
  AuthVerifier,
  getServiceJwtSigningKeyId,
  parseServiceJwtIssuer,
} from './verifier.js'

const serviceDid = 'did:web:bsky.localhost'
const userDid = 'did:plc:abcdefghijklmnopqrstuvwx'
const modServiceDid = 'did:example:moderation'
const method = 'app.bsky.feed.getTimeline'

function createVerifier(
  bsgJwtSecret: Uint8Array | undefined,
  internalServiceSecrets?: Record<string, Uint8Array>,
) {
  return new AuthVerifier({} as DataPlaneClient, {
    ownDid: serviceDid,
    alternateAudienceDids: [],
    modServiceDid,
    bsgJwtSecret,
    internalServiceSecrets,
  })
}

type TokenOpts = {
  secret: Uint8Array
  alg?: string
  typ?: string
  claims?: Record<string, unknown>
  expiresIn?: string | number | null
}

async function createToken({
  secret,
  alg = 'HS256',
  typ = 'bsg+jwt',
  claims = {},
  expiresIn = '1m',
}: TokenOpts) {
  const jwt = new SignJWT({
    iss: 'bsg',
    aud: 'bsky',
    lxm: method,
    scopes: ['read'],
    ...claims,
  }).setProtectedHeader({ alg, typ })
  if (expiresIn !== null) jwt.setExpirationTime(expiresIn)
  return jwt.sign(secret)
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

function anonymousReqCtx() {
  return {
    req: {
      url: `/xrpc/${method}`,
      originalUrl: `/xrpc/${method}`,
      headers: {},
    },
  } as never
}

function dataplaneWithKey(keyId: string, keypair: Secp256k1Keypair) {
  const keys = Buffer.from(
    JSON.stringify({
      [keyId]: {
        Type: 'Multikey',
        PublicKeyMultibase: keypair.did().slice('did:key:'.length),
      },
    }),
  )
  const dataplane: Pick<DataPlaneClient, 'getIdentityByDid'> = {
    getIdentityByDid: async () => new GetIdentityByDidResponse({ keys }),
  }
  return dataplane as DataPlaneClient
}

async function verifyAndCountPayloadParses<T>(
  token: string,
  verify: () => Promise<T>,
) {
  const payload = Buffer.from(token.split('.')[1], 'base64url').toString('utf8')
  using parse = vi.spyOn(JSON, 'parse')
  const result = await verify()
  const payloadParses = parse.mock.calls.filter(
    ([text]) => text === payload,
  ).length
  return { result, payloadParses }
}

describe(parseServiceJwtIssuer, () => {
  const did = 'did:example:issuer'

  test.each([
    { iss: did, issuer: { did }, keyId: 'atproto' },
    {
      iss: `${did}#atproto`,
      issuer: { did, fragment: 'atproto' },
      keyId: 'atproto',
    },
    {
      iss: `${did}#atproto_labeler`,
      issuer: { did, fragment: 'atproto_labeler' },
      keyId: 'atproto_label',
    },
  ])('$iss selects $keyId', ({ iss, issuer, keyId }) => {
    const parsed = parseServiceJwtIssuer(iss)
    expect(parsed).toEqual(issuer)
    expect(getServiceJwtSigningKeyId(parsed)).toBe(keyId)
  })

  test.each([
    'not-a-did#atproto',
    `${did}#`,
    `${did}#atproto#extra`,
    `${did}#atproto_label`,
  ])('rejects %s', (iss) => {
    expect(() => parseServiceJwtIssuer(iss)).toThrow(
      expect.objectContaining({ error: 'BadJwtIss' }),
    )
  })
})

describe('standard read or mod-service auth', () => {
  const alternateAudience = 'did:example:alternate'

  test.each([
    { keyId: 'atproto', iss: modServiceDid, aud: alternateAudience },
    {
      keyId: 'atproto_label',
      iss: `${modServiceDid}#atproto_labeler`,
      aud: serviceDid,
    },
  ])('$keyId service JWT', async ({ keyId, iss, aud }) => {
    const keypair = await Secp256k1Keypair.create()
    const auth = new AuthVerifier(dataplaneWithKey(keyId, keypair), {
      ownDid: serviceDid,
      modServiceDid,
      alternateAudienceDids: [alternateAudience],
    })
    const token = await createServiceJwt({ iss, aud, lxm: method, keypair })

    const { result, payloadParses } = await verifyAndCountPayloadParses(
      token,
      () => auth.standardReadOrModService()(reqCtx(token)),
    )
    expect(result.credentials).toEqual(
      keyId === 'atproto'
        ? { type: 'standard', iss: modServiceDid, aud, serviceJwt: token }
        : { type: 'mod_service', iss: modServiceDid, aud },
    )
    expect(payloadParses).toBe(1)

    if (keyId === 'atproto_label') {
      const wrongAudience = await createServiceJwt({
        iss,
        aud: alternateAudience,
        lxm: method,
        keypair,
      })
      await expect(
        auth.standardReadOrModServiceOptional()(reqCtx(wrongAudience)),
      ).rejects.toMatchObject({ error: 'BadJwtAudience' })
    }
  })

  it('parses the BSG payload only during verification', async () => {
    const secret = randomBytes(32)
    const auth = createVerifier(secret)
    const token = await createToken({ secret, claims: { sub: userDid } })
    const { result, payloadParses } = await verifyAndCountPayloadParses(
      token,
      () => auth.standardReadOrModServiceOptional()(reqCtx(token)),
    )
    expect(result.credentials).toMatchObject({ type: 'standard', iss: userDid })
    expect(payloadParses).toBe(1)
  })
})

describe('disabled auth', () => {
  it('rejects requests without authorization when anonymous auth is disabled', async () => {
    const enabled = createVerifier(undefined)
    const disabled = new AuthVerifier({} as DataPlaneClient, {
      ownDid: serviceDid,
      alternateAudienceDids: [],
      modServiceDid,
      disableAnonymous: true,
    })

    await expect(
      enabled.standardReadOptional()(anonymousReqCtx()),
    ).resolves.toEqual({ credentials: { type: 'none', iss: null } })
    await expect(
      disabled.standardReadOptional()(anonymousReqCtx()),
    ).rejects.toMatchObject({ error: 'AuthMissing' })
  })

  it('rejects service JWTs when service auth is disabled, but not from the mod service', async () => {
    const keypair = await Secp256k1Keypair.create()
    const disabled = (keyId: string) =>
      new AuthVerifier(dataplaneWithKey(keyId, keypair), {
        ownDid: serviceDid,
        alternateAudienceDids: [],
        modServiceDid,
        disableService: true,
      })

    const user = await createServiceJwt({
      iss: userDid,
      aud: serviceDid,
      lxm: method,
      keypair,
    })
    await expect(
      disabled('atproto').standardRead()(reqCtx(user)),
    ).rejects.toThrow('Service JWT auth is disabled')
    await expect(
      disabled('atproto').standardReadOrModService()(reqCtx(user)),
    ).rejects.toThrow('Service JWT auth is disabled')

    const modService = await createServiceJwt({
      iss: `${modServiceDid}#atproto_labeler`,
      aud: serviceDid,
      lxm: method,
      keypair,
    })
    await expect(
      disabled('atproto_label').standardReadOrModService()(reqCtx(modService)),
    ).resolves.toEqual({
      credentials: { type: 'mod_service', iss: modServiceDid, aud: serviceDid },
    })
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
  })

  it('answers AuthMissing to an anonymous token on a write method', async () => {
    const token = await createToken({ secret })
    await expect(
      verifier.standardWriteService()(reqCtx(token)),
    ).rejects.toMatchObject({ statusCode: 401, error: 'AuthMissing' })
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

  it('counts verified requests by issuer', async () => {
    const verified = vi.spyOn(events, 'internalAuthVerified')
    try {
      const token = await createToken({
        secret: chatSecret,
        typ: 'internal+jwt',
        claims,
      })
      await verifier.internal(reqCtx(token))
      expect(verified).toHaveBeenCalledExactlyOnceWith('chat')

      verified.mockClear()
      const unverified = [
        await createToken({
          secret: chatSecret,
          typ: 'internal+jwt',
          claims: { ...claims, iss: 'unknown' },
        }),
        await createToken({
          secret: otherSecret,
          typ: 'internal+jwt',
          claims,
        }),
        await createToken({
          secret: chatSecret,
          typ: 'internal+jwt',
          claims,
          expiresIn: -1,
        }),
      ]
      for (const token of unverified) {
        await expect(verifier.internal(reqCtx(token))).rejects.toThrow(
          AuthRequiredError,
        )
      }
      expect(verified).not.toHaveBeenCalled()
    } finally {
      verified.mockRestore()
    }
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

  it('includes takedowns and can perform them', async () => {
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

  it('rejects basic auth', async () => {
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

describe('parseCreds', () => {
  const verifier = createVerifier(undefined)

  it('gives the mod service takedowns and 3p blocks, with Ozone as the viewer', () => {
    expect(
      verifier.parseCreds({
        credentials: {
          type: 'mod_service',
          aud: serviceDid,
          iss: modServiceDid,
        },
      }),
    ).toEqual({
      viewer: modServiceDid,
      includeTakedowns: true,
      include3pBlocks: true,
      canPerformTakedown: true,
      isModService: true,
      skipViewerBlocks: true,
    })
  })

  it('treats Ozone with standard credentials as a user', () => {
    expect(
      verifier.parseCreds({
        credentials: { type: 'standard', aud: serviceDid, iss: modServiceDid },
      }),
    ).toEqual({
      viewer: modServiceDid,
      includeTakedowns: false,
      include3pBlocks: false,
      canPerformTakedown: false,
      isModService: false,
      skipViewerBlocks: false,
    })
  })
})
