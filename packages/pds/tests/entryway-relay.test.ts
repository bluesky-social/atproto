import { createOp } from '@did-plc/lib'
import { describe, expect, test } from 'vitest'
import { type Keypair, Secp256k1Keypair, randomStr } from '@atproto/crypto'
import { TestPds, TestPlc } from '@atproto/dev-env'
import { createPublicKeyObject } from '../src/auth-verifier.js'
import {
  EntrywayRelayTokenError,
  verifyEntrywayRelayToken,
} from '../src/entryway-attribution.js'
import { com } from '../src/lexicons/index.js'

const ENTRYWAY_DID = 'did:example:entryway'
const GLOBAL_LIMIT = 3000

type Headers = Record<string, string>

type JwtOverrides = {
  header?: Record<string, unknown>
  payload?: Record<string, unknown>
  keypair?: Keypair
}

// Signs relay tokens and service JWTs as the entryway, with its key unless
// the overrides name another.
const createTokens = (jwtSigningKey: Keypair) => {
  const signJwt = async (
    header: Record<string, unknown>,
    payload: Record<string, unknown>,
    keypair: Keypair,
  ): Promise<string> => {
    const b64 = (obj: Record<string, unknown>) =>
      Buffer.from(JSON.stringify(obj)).toString('base64url')
    const toSign = `${b64(header)}.${b64(payload)}`
    const sig = await keypair.sign(Buffer.from(toSign, 'utf8'))
    return `${toSign}.${Buffer.from(sig).toString('base64url')}`
  }

  const relayToken = async (
    target: TestPds,
    clientIp: string,
    overrides: JwtOverrides = {},
  ): Promise<string> => {
    const iat = Math.floor(Date.now() / 1000)
    return signJwt(
      { alg: 'ES256K', typ: 'JWT', ...overrides.header },
      {
        iss: ENTRYWAY_DID,
        aud: target.ctx.cfg.service.did,
        client_ip: clientIp,
        iat,
        exp: iat + 60,
        ...overrides.payload,
      },
      overrides.keypair ?? jwtSigningKey,
    )
  }

  const relayHeaders = async (
    target: TestPds,
    clientIp: string,
    overrides?: JwtOverrides,
  ): Promise<Headers> => ({
    'x-entryway-relay': await relayToken(target, clientIp, overrides),
  })

  const serviceHeaders = async (
    target: TestPds,
    lxm: string,
    overrides: JwtOverrides = {},
  ): Promise<Headers> => {
    const iat = Math.floor(Date.now() / 1000)
    const token = await signJwt(
      { alg: 'ES256K', typ: 'JWT', ...overrides.header },
      {
        iss: ENTRYWAY_DID,
        aud: target.ctx.cfg.service.did,
        lxm,
        iat,
        exp: iat + 60,
        jti: randomStr(16, 'hex'),
        ...overrides.payload,
      },
      overrides.keypair ?? jwtSigningKey,
    )
    return { authorization: `Bearer ${token}` }
  }

  return { relayToken, relayHeaders, serviceHeaders }
}

type InvalidTokenContext = ReturnType<typeof createTokens> & {
  pds: TestPds
  bypassIpPds: TestPds
  otherKey: Keypair
}

const it = test
  .extend('jwtSigningKey', { scope: 'file' }, () =>
    Secp256k1Keypair.create({ exportable: true }),
  )
  .extend('otherKey', { scope: 'file' }, () => Secp256k1Keypair.create())
  .extend('plcRotationKey', { scope: 'file' }, () => Secp256k1Keypair.create())
  .extend('tokens', { scope: 'file' }, ({ jwtSigningKey }) =>
    createTokens(jwtSigningKey),
  )
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('plc', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plc = await TestPlc.create({})
    onCleanup(() => plc.close())
    return plc
  })
  .extend(
    'entrywayCfg',
    { scope: 'file' },
    ({ jwtSigningKey, plcRotationKey }) => ({
      entrywayUrl: 'https://entryway.invalid',
      entrywayDid: ENTRYWAY_DID,
      entrywayJwtVerifyKeyK256PublicKeyHex: jwtSigningKey.publicKeyStr('hex'),
      entrywayPlcRotationKey: plcRotationKey.did(),
    }),
  )
  .extend('commonCfg', { scope: 'file' }, ({ plc }) => ({
    bskyAppViewUrl: undefined,
    bskyAppViewDid: undefined,
    didPlcUrl: plc.url,
    rateLimitsEnabled: true,
  }))
  .extend(
    'pds',
    { scope: 'file' },
    async ({ commonCfg, entrywayCfg }, { onCleanup }) => {
      const pds = await TestPds.create({
        ...commonCfg,
        ...entrywayCfg,
        serviceDid: 'did:example:pds',
      })
      onCleanup(() => pds.close())
      return pds
    },
  )
  .extend(
    'bypassIpPds',
    { scope: 'file' },
    async ({ commonCfg, entrywayCfg }, { onCleanup }) => {
      const bypassIpPds = await TestPds.create({
        ...commonCfg,
        ...entrywayCfg,
        serviceDid: 'did:example:bypass-ip-pds',
        rateLimitBypassIps: ['127.0.0.1', '::ffff:127.0.0.1', '::1'],
      })
      onCleanup(() => bypassIpPds.close())
      return bypassIpPds
    },
  )
  .extend(
    'plainPds',
    { scope: 'file' },
    async ({ commonCfg }, { onCleanup }) => {
      const plainPds = await TestPds.create({
        ...commonCfg,
        serviceDid: 'did:example:plain-pds',
      })
      onCleanup(() => plainPds.close())
      return plainPds
    },
  )

describe('entryway relay attribution', () => {
  // Requests go to 127.0.0.1 so that unrelayed ones always share one bucket.
  const call = async (
    target: TestPds,
    nsid: string,
    headers: Headers,
    init: RequestInit = {},
  ) => {
    const url = new URL(`/xrpc/${nsid}`, `http://127.0.0.1:${target.port}`)
    const res = await fetch(url, { ...init, headers: { ...headers } })
    const remaining = res.headers.get('ratelimit-remaining')
    return {
      status: res.status,
      remaining: remaining === null ? null : Number(remaining),
    }
  }

  // describeServer has no limit of its own, so the headers report the global
  // per-IP bucket.
  const describeServer = (target: TestPds, headers: Headers = {}) =>
    call(target, com.atproto.server.describeServer.$lxm, headers)

  const reserveSigningKey = (target: TestPds, headers: Headers) =>
    call(
      target,
      com.atproto.server.reserveSigningKey.$lxm,
      { ...headers, 'content-type': 'application/json' },
      { method: 'POST', body: '{}' },
    )

  // Reports RateLimit-Limit rather than -Remaining: createAccount has a limit
  // of its own, which the header shows when it is the tighter one.
  const createAccount = async (
    target: TestPds,
    headers: Headers,
    body: Record<string, unknown>,
  ) => {
    const url = new URL(
      `/xrpc/${com.atproto.server.createAccount.$lxm}`,
      `http://127.0.0.1:${target.port}`,
    )
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: res.status, limit: res.headers.get('ratelimit-limit') }
  }

  describe('relay tokens', () => {
    it('key rate limits by the relayed client_ip.', async ({
      pds,
      tokens: { relayHeaders },
    }) => {
      const a = await relayHeaders(pds, '198.51.100.1')
      const b = await relayHeaders(pds, '198.51.100.2')

      await expect(describeServer(pds, a)).resolves.toEqual({
        status: 200,
        remaining: GLOBAL_LIMIT - 1,
      })
      // the entryway reuses a token for a client for a while
      await expect(describeServer(pds, a)).resolves.toEqual({
        status: 200,
        remaining: GLOBAL_LIMIT - 2,
      })
      // same client, fresh token
      await expect(
        describeServer(pds, await relayHeaders(pds, '198.51.100.1')),
      ).resolves.toEqual({ status: 200, remaining: GLOBAL_LIMIT - 3 })
      await expect(describeServer(pds, b)).resolves.toEqual({
        status: 200,
        remaining: GLOBAL_LIMIT - 1,
      })
      // unrelayed requests count against the caller's own address
      await describeServer(pds)
      await expect(describeServer(pds, a)).resolves.toEqual({
        status: 200,
        remaining: GLOBAL_LIMIT - 4,
      })
    })

    it('accept IPv6 client addresses.', async ({
      pds,
      tokens: { relayHeaders },
    }) => {
      const headers = await relayHeaders(pds, '2001:db8::1')
      await expect(describeServer(pds, headers)).resolves.toEqual({
        status: 200,
        remaining: GLOBAL_LIMIT - 1,
      })
    })

    it('share one bucket across spellings of an address.', async ({
      pds,
      tokens: { relayHeaders },
    }) => {
      const spellings = [
        ['2001:db8::a:1', '2001:DB8::A:1', '2001:db8:0:0:0:0:a:1'],
        ['fe80::b:1', 'fe80::b:1%eth0', 'FE80:0::B:1%1'],
        ['198.51.100.80', '::ffff:198.51.100.80', '::FFFF:c633:6450'],
      ]
      for (const group of spellings) {
        for (const [i, clientIp] of group.entries()) {
          await expect(
            describeServer(pds, await relayHeaders(pds, clientIp)),
          ).resolves.toEqual({ status: 200, remaining: GLOBAL_LIMIT - 1 - i })
        }
      }
    })

    it('accept a token at the maximum lifetime.', async ({
      pds,
      tokens: { relayHeaders },
    }) => {
      const iat = Math.floor(Date.now() / 1000)
      const headers = await relayHeaders(pds, '198.51.100.3', {
        payload: { iat, exp: iat + 120 },
      })
      await expect(describeServer(pds, headers)).resolves.toEqual({
        status: 200,
        remaining: GLOBAL_LIMIT - 1,
      })
    })

    it('apply to methods the PDS proxies.', async ({
      pds,
      tokens: { relayHeaders },
    }) => {
      const nsid = 'com.example.unknownMethod'
      const headers = await relayHeaders(pds, '198.51.100.4')
      const first = await call(pds, nsid, headers)
      const second = await call(pds, nsid, headers)
      expect(first.remaining).toBe(GLOBAL_LIMIT - 1)
      expect(second.remaining).toBe(GLOBAL_LIMIT - 2)
    })

    const invalid: {
      name: string
      token: (context: InvalidTokenContext) => Promise<string>
    }[] = [
      {
        name: 'a wrong iss',
        token: ({ pds, relayToken }) =>
          relayToken(pds, '198.51.100.10', {
            payload: { iss: 'did:example:not-entryway' },
          }),
      },
      {
        name: 'a wrong aud',
        token: ({ pds, bypassIpPds, relayToken }) =>
          relayToken(pds, '198.51.100.11', {
            payload: { aud: bypassIpPds.ctx.cfg.service.did },
          }),
      },
      {
        name: 'an expired token',
        token: ({ pds, relayToken }) => {
          const now = Math.floor(Date.now() / 1000)
          return relayToken(pds, '198.51.100.13', {
            payload: { iat: now - 120, exp: now - 60 },
          })
        },
      },
      {
        name: 'a token living longer than 120 seconds',
        token: ({ pds, relayToken }) => {
          const now = Math.floor(Date.now() / 1000)
          return relayToken(pds, '198.51.100.14', {
            payload: { iat: now, exp: now + 121 },
          })
        },
      },
      {
        name: 'a missing exp',
        token: ({ pds, relayToken }) =>
          relayToken(pds, '198.51.100.15', { payload: { exp: undefined } }),
      },
      {
        name: 'a missing iat',
        token: ({ pds, relayToken }) =>
          relayToken(pds, '198.51.100.16', { payload: { iat: undefined } }),
      },
      {
        name: 'a token issued in the future',
        token: ({ pds, relayToken }) => {
          const now = Math.floor(Date.now() / 1000)
          return relayToken(pds, '198.51.100.17', {
            payload: { iat: now + 3600, exp: now + 3660 },
          })
        },
      },
      {
        name: 'an lxm',
        token: ({ pds, relayToken }) =>
          relayToken(pds, '198.51.100.18', {
            payload: { lxm: com.atproto.server.describeServer.$lxm },
          }),
      },
      {
        name: 'typ at+jwt',
        token: ({ pds, relayToken }) =>
          relayToken(pds, '198.51.100.19', { header: { typ: 'at+jwt' } }),
      },
      {
        name: 'a missing typ',
        token: ({ pds, relayToken }) =>
          relayToken(pds, '198.51.100.20', { header: { typ: undefined } }),
      },
      {
        name: 'alg ES256',
        token: ({ pds, relayToken }) =>
          relayToken(pds, '198.51.100.21', { header: { alg: 'ES256' } }),
      },
      {
        name: 'a bad signature',
        token: ({ pds, otherKey, relayToken }) =>
          relayToken(pds, '198.51.100.22', { keypair: otherKey }),
      },
      {
        name: 'a client_ip that is not an IP address',
        token: ({ pds, relayToken }) => relayToken(pds, 'not-an-ip'),
      },
      {
        name: 'a malformed IPv4 client_ip',
        token: ({ pds, relayToken }) => relayToken(pds, '198.51.100.256'),
      },
      {
        name: 'an IPv4 client_ip with a zone ID',
        token: ({ pds, relayToken }) => relayToken(pds, '198.51.100.24%eth0'),
      },
      {
        name: 'a client_ip with a port',
        token: ({ pds, relayToken }) => relayToken(pds, '[2001:db8::24]:443'),
      },
      {
        name: 'a client_ip with surrounding space',
        token: ({ pds, relayToken }) => relayToken(pds, ' 198.51.100.25'),
      },
      {
        name: 'a missing client_ip',
        token: ({ pds, relayToken }) =>
          relayToken(pds, '198.51.100.23', {
            payload: { client_ip: undefined },
          }),
      },
      {
        name: 'a service JWT',
        token: async ({ pds, serviceHeaders }) =>
          (
            await serviceHeaders(pds, com.atproto.server.describeServer.$lxm)
          ).authorization.slice('Bearer '.length),
      },
      {
        name: 'a malformed token',
        token: async () => 'not.a.jwt',
      },
    ]

    it.for(invalid)(
      'ignore $name.',
      async ({ token }, { pds, bypassIpPds, otherKey, tokens }) => {
        const before = await describeServer(pds)
        const res = await describeServer(pds, {
          'x-entryway-relay': await token({
            pds,
            bypassIpPds,
            otherKey,
            ...tokens,
          }),
        })
        expect(res).toEqual({ status: 200, remaining: before.remaining! - 1 })
      },
    )

    it.for(invalid)(
      'refuse $name.',
      async (
        { token },
        { jwtSigningKey, pds, bypassIpPds, otherKey, tokens },
      ) => {
        await expect(
          verifyEntrywayRelayToken(
            await token({ pds, bypassIpPds, otherKey, ...tokens }),
            {
              entrywayDid: ENTRYWAY_DID,
              pdsDid: pds.ctx.cfg.service.did,
              key: createPublicKeyObject(jwtSigningKey.publicKeyStr('hex')),
            },
          ),
        ).rejects.toBeInstanceOf(EntrywayRelayTokenError)
      },
    )

    it('leave authorization to the route.', async ({
      pds,
      tokens: { relayHeaders, serviceHeaders },
    }) => {
      const relay = await relayHeaders(pds, '198.51.100.30')
      const service = await serviceHeaders(
        pds,
        com.atproto.server.reserveSigningKey.$lxm,
      )
      await expect(
        reserveSigningKey(pds, { ...relay, authorization: 'Bearer bad' }),
      ).resolves.toMatchObject({ status: 401 })
      await expect(
        reserveSigningKey(pds, { ...relay, ...service }),
      ).resolves.toEqual({ status: 200, remaining: null })
    })
  })

  describe('entryway service JWTs', () => {
    it('bypass rate limits.', async ({ pds, tokens: { serviceHeaders } }) => {
      const headers = await serviceHeaders(
        pds,
        com.atproto.server.reserveSigningKey.$lxm,
      )
      await expect(reserveSigningKey(pds, headers)).resolves.toEqual({
        status: 200,
        remaining: null,
      })
    })

    it('bypass the rate limit of createAccount.', async ({
      plcRotationKey,
      pds,
      tokens: { serviceHeaders },
    }) => {
      const agent = pds.getAgent()
      const {
        data: { signingKey },
      } = await agent.com.atproto.server.reserveSigningKey(
        {},
        {
          headers: await serviceHeaders(
            pds,
            com.atproto.server.reserveSigningKey.$lxm,
          ),
          encoding: 'application/json',
        },
      )
      const {
        data: { kemKey },
      } = await agent.com.atproto.server.reserveKemKey(
        {},
        {
          headers: await serviceHeaders(
            pds,
            com.atproto.server.reserveKemKey.$lxm,
          ),
          encoding: 'application/json',
        },
      )
      const handle = 'rate-limited.test'
      const plcCreate = await createOp({
        signingKey,
        kemKey,
        rotationKeys: [plcRotationKey.did()],
        handle,
        pds: pds.ctx.cfg.service.publicUrl,
        signer: plcRotationKey,
      })
      const headers = await serviceHeaders(
        pds,
        com.atproto.server.createAccount.$lxm,
      )
      await expect(
        createAccount(pds, headers, {
          did: plcCreate.did,
          handle,
          plcOp: plcCreate.op,
        }),
      ).resolves.toEqual({ status: 200, limit: null })
    })

    it('leave unauthenticated createAccount to its own rate limit.', async ({
      pds,
    }) => {
      // fails validation, after the rate limits apply
      await expect(
        createAccount(pds, {}, { handle: 'nobody.test' }),
      ).resolves.toEqual({ status: 400, limit: '100' })
    })

    it('do not bypass rate limits on routes that do not authenticate.', async ({
      pds,
      tokens: { serviceHeaders },
    }) => {
      const headers = await serviceHeaders(
        pds,
        com.atproto.server.describeServer.$lxm,
      )
      const res = await describeServer(pds, headers)
      expect(res.status).toBe(200)
      expect(res.remaining).toEqual(expect.any(Number))
    })
  })

  describe('with rate limit bypass IPs', () => {
    it('still bypasses rate limits for those IPs.', async ({ bypassIpPds }) => {
      await expect(describeServer(bypassIpPds)).resolves.toEqual({
        status: 200,
        remaining: null,
      })
    })

    it('limits relayed requests by their client_ip.', async ({
      bypassIpPds,
      tokens: { relayHeaders },
    }) => {
      const headers = await relayHeaders(bypassIpPds, '198.51.100.50')
      await expect(describeServer(bypassIpPds, headers)).resolves.toEqual({
        status: 200,
        remaining: GLOBAL_LIMIT - 1,
      })
    })
  })

  describe('without entryway configuration', () => {
    it('ignores relay tokens.', async ({
      plainPds,
      tokens: { relayHeaders },
    }) => {
      const before = await describeServer(plainPds)
      const res = await describeServer(
        plainPds,
        await relayHeaders(plainPds, '198.51.100.60'),
      )
      expect(res).toEqual({ status: 200, remaining: before.remaining! - 1 })
    })

    it('does not bypass rate limits for entryway service JWTs.', async ({
      plainPds,
      tokens: { serviceHeaders },
    }) => {
      const res = await describeServer(
        plainPds,
        await serviceHeaders(plainPds, com.atproto.server.describeServer.$lxm),
      )
      expect(res.status).toBe(200)
      expect(res.remaining).toEqual(expect.any(Number))
    })
  })
})
