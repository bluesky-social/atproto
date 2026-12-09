import { createHmac } from 'node:crypto'
import { describe, expect, test, vi } from 'vitest'
import { Secp256k1Keypair } from '@atproto/crypto'
import type { IdResolver } from '@atproto/identity'
import { JwkError } from '@atproto/jwk'
import { importKey } from '@atproto/jwk-node'
import {
  type OAuthVerifier,
  ReplayManager,
} from '@atproto/oauth-provider/verifier'
import {
  CLOCK_SKEW_SEC,
  createDelegationToken,
  spaceHostAud,
} from '@atproto/space'
import { type DidString, SpaceRef } from '@atproto/syntax'
import type { AccountManager } from './account-manager/account-manager.js'
import {
  AuthVerifier,
  createEntrywayJwtPublicKey,
  createJwtSecretKey,
} from './auth-verifier.js'

const SPACE_DID = 'did:example:authority' as DidString
const SPACE = new SpaceRef(SPACE_DID, 'com.example.space', 'self').toString()

// An arbitrary whole second
const NOW = 1_800_000_000

/** Fakes `Date` (only) at `epochMs` until disposed. */
const fakeDate = (epochMs: number): Disposable => {
  vi.useFakeTimers({ toFake: ['Date'], now: epochMs })
  return { [Symbol.dispose]: () => vi.useRealTimers() }
}

const it = test.extend('user', { scope: 'file' }, async () => ({
  did: 'did:example:user' as DidString,
  keypair: await Secp256k1Keypair.create(),
}))

/**
 * An AuthVerifier resolving `user`'s DID document, whose replay store records
 * until when (epoch ms) it keeps each nonce.
 */
const verifierFor = (
  user: { did: DidString; keypair: Secp256k1Keypair },
  keptUntil: Map<string, number>,
) => {
  const didDoc = {
    id: user.did,
    verificationMethod: [
      {
        id: `${user.did}#atproto`,
        type: 'Multikey',
        controller: user.did,
        publicKeyMultibase: user.keypair.did().slice('did:key:'.length),
      },
    ],
  }
  const idResolver = {
    did: { resolve: async (did: string) => (did === user.did ? didDoc : null) },
  }
  const replayManager = new ReplayManager({
    unique: (namespace, nonce, timeFrame) => {
      const key = `${namespace}:${nonce}`
      if ((keptUntil.get(key) ?? -Infinity) > Date.now()) return false
      keptUntil.set(key, Date.now() + timeFrame)
      return true
    },
  })
  return new AuthVerifier(
    {} as AccountManager,
    idResolver as unknown as IdResolver,
    { replayManager } as unknown as OAuthVerifier,
    {
      publicUrl: 'https://pds.example.com',
      jwtKey: createJwtSecretKey('a-test-secret-of-at-least-32-bytes'),
      adminPass: 'admin-pass',
      dids: { pds: 'did:example:pds' },
    },
  )
}

describe('AuthVerifier.verifyDelegationToken', () => {
  it('keeps the jti of a token with a fractional "exp" until ceil(exp) + 5 s', async ({
    user,
  }) => {
    using _clock = fakeDate(NOW * 1000)
    const keptUntil = new Map<string, number>()
    const verifier = verifierFor(user, keptUntil)
    const token = await createDelegationToken({
      iss: user.did,
      sub: SPACE,
      aud: spaceHostAud(SPACE_DID),
      keypair: user.keypair,
      expiresInSec: 0.5, // exp = NOW + 0.5
    })

    await expect(verifier.verifyDelegationToken(token)).resolves.toEqual({
      repo: user.did,
      space: SPACE,
    })

    // The space stack accepts the token while floor(now) - 5 < exp
    const acceptableUntil = (Math.ceil(NOW + 0.5) + CLOCK_SKEW_SEC) * 1000
    expect([...keptUntil.values()]).toEqual([acceptableUntil])

    vi.setSystemTime(acceptableUntil - 1)
    await expect(verifier.verifyDelegationToken(token)).rejects.toMatchObject({
      error: 'InvalidDelegationToken',
      message: 'delegation token has already been used',
    })

    vi.setSystemTime(acceptableUntil)
    await expect(verifier.verifyDelegationToken(token)).rejects.toMatchObject({
      error: 'InvalidDelegationToken',
      message: 'token expired',
    })
  })
})

describe(createJwtSecretKey, () => {
  it('verifies tokens signed with the UTF-8 bytes of the secret', async () => {
    const secret = 'a-test-secret-of-at-least-32-bytes-é'
    const b64 = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url')
    const input = `${b64({ typ: 'at+jwt', alg: 'HS256' })}.${b64({ sub: 'did:example:user', exp: NOW + 60 })}`
    const sig = createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(input)
      .digest('base64url')

    await expect(
      createJwtSecretKey(secret).verifyJwt(`${input}.${sig}`, {
        typ: 'at+jwt',
        audience: null,
        currentDate: new Date(NOW * 1000),
      }),
    ).resolves.toMatchObject({ payload: { sub: 'did:example:user' } })
  })

  it('refuses a secret shorter than 32 bytes, unless allowed', async () => {
    expect(() => createJwtSecretKey('jwt-secret')).toThrow(JwkError)

    const key = createJwtSecretKey('jwt-secret', { allowShortSecret: true })
    const token = await key.createJwt(
      { alg: 'HS256', typ: 'at+jwt' },
      { sub: 'did:example:user', exp: NOW + 60 },
    )
    await expect(
      key.verifyJwt(token, {
        typ: 'at+jwt',
        audience: null,
        currentDate: new Date(NOW * 1000),
      }),
    ).resolves.toMatchObject({ payload: { sub: 'did:example:user' } })
  })
})

describe(createEntrywayJwtPublicKey, () => {
  it('verifies the tokens of the matching secp256k1 key', async () => {
    const keypair = await Secp256k1Keypair.create({ exportable: true })
    const privateKey = importKey({
      format: 'secp256k1-private',
      key: await keypair.export(),
    })
    const token = await privateKey.createJwt(
      { alg: 'ES256K', typ: 'JWT' },
      { exp: NOW + 60 },
    )
    const publicKey = createEntrywayJwtPublicKey(keypair.publicKeyStr('hex'))
    expect(publicKey.isPrivate).toBe(false)
    await expect(
      publicKey.verifyJwt(token, {
        typ: 'JWT',
        audience: null,
        algorithms: ['ES256K'],
        currentDate: new Date(NOW * 1000),
      }),
    ).resolves.toMatchObject({ payload: { exp: NOW + 60 } })
  })

  test.each([
    { note: 'not hex', hex: '02zz' },
    { note: 'too short', hex: `02${'11'.repeat(31)}` },
    { note: 'off the curve', hex: `04${'00'.repeat(64)}` },
  ])('refuses a point that is $note', ({ hex }) => {
    expect(() => createEntrywayJwtPublicKey(hex)).toThrow(JwkError)
  })
})
