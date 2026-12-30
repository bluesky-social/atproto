import assert from 'node:assert'
import { describe, expect } from 'vitest'
import { type AppBskyActorDefs, ids } from '@atproto/api'
import {
  type SeedClient,
  type TestNetwork,
  verificationsSeed,
} from '@atproto/dev-env'
import { networkTestWithSeed } from '../_fixtures.js'

type Dids = Record<string, string>

interface ProfileViewTestCase {
  description: string
  // The DIDs are only set during test setup, so data that depends on those DIDs
  // needs to be lazily evaluated by using a function.
  getDid: (dids: Dids) => string
  getExpected: (dids: Dids) => AppBskyActorDefs.VerificationState | undefined
  getExpectedUrisPrefixes?: (dids: Dids) => string[]
}

const it = networkTestWithSeed(async (sc) => {
  await verificationsSeed(sc)

  const { verifier1, verifier2, verifier3 } = sc.dids
  await sc.network.bsky.db.db
    .updateTable('actor')
    .set({ trustedVerifier: true })
    .where('did', 'in', [verifier1, verifier2, verifier3])
    .execute()
})

describe('verification views', () => {
  it.beforeEach(({ network }) => network.processAll())

  describe('profile views', () => {
    const testCases: ProfileViewTestCase[] = [
      {
        description: 'returns trusted verifier that has verifications',
        getDid: ({ verifier1 }) => verifier1,
        getExpected: ({ verifier2 }) => ({
          verifications: [
            {
              createdAt: expect.any(String),
              issuerDisplayName: 'display-verifier2',
              issuerHandle: 'verifier2.test',
              isValid: true,
              issuer: verifier2,
              uri: expect.any(String),
            },
          ],
          verifiedStatus: 'valid',
          trustedVerifierStatus: 'valid',
        }),
        getExpectedUrisPrefixes: ({ verifier2 }) => [
          `at://${verifier2}/app.bsky.graph.verification/`,
        ],
      },
      {
        description: 'returns trusted verifier that has no verifications',
        getDid: ({ verifier2 }) => verifier2,
        getExpected: () => ({
          verifications: [],
          verifiedStatus: 'none',
          trustedVerifierStatus: 'valid',
        }),
      },
      {
        description: 'returns trusted verifier with impersonation',
        getDid: ({ verifier3 }) => verifier3,
        getExpected: () => ({
          verifications: [],
          verifiedStatus: 'none',
          trustedVerifierStatus: 'invalid',
        }),
      },
      {
        description: 'returns verified with multiple verifications',
        getDid: ({ bob }) => bob,
        getExpected: ({ verifier1, verifier2 }) => ({
          verifications: [
            {
              createdAt: expect.any(String),
              issuerDisplayName: 'display-verifier1',
              issuerHandle: 'verifier1.test',
              isValid: true,
              issuer: verifier1,
              uri: expect.any(String),
            },
            {
              createdAt: expect.any(String),
              issuerDisplayName: 'display-verifier2',
              issuerHandle: 'verifier2.test',
              isValid: true,
              issuer: verifier2,
              uri: expect.any(String),
            },
          ],
          verifiedStatus: 'valid',
          trustedVerifierStatus: 'none',
        }),
        getExpectedUrisPrefixes: ({ verifier1, verifier2 }) => [
          `at://${verifier1}/app.bsky.graph.verification/`,
          `at://${verifier2}/app.bsky.graph.verification/`,
        ],
      },
      {
        description: 'returns verified with mixed valid/invalid verifications',
        getDid: ({ carol }) => carol,
        getExpected: ({ verifier1, verifier2 }) => ({
          verifications: [
            {
              createdAt: expect.any(String),
              issuerDisplayName: 'display-verifier1',
              issuerHandle: 'verifier1.test',
              isValid: true,
              issuer: verifier1,
              uri: expect.any(String),
            },
            {
              createdAt: expect.any(String),
              issuerDisplayName: 'display-verifier2',
              issuerHandle: 'verifier2.test',
              isValid: false,
              issuer: verifier2,
              uri: expect.any(String),
            },
          ],
          verifiedStatus: 'valid',
          trustedVerifierStatus: 'none',
        }),
        getExpectedUrisPrefixes: ({ verifier1, verifier2 }) => [
          `at://${verifier1}/app.bsky.graph.verification/`,
          `at://${verifier2}/app.bsky.graph.verification/`,
        ],
      },
      {
        description: 'returns verified excluding non-verifier verifications',
        getDid: ({ dan }) => dan,
        getExpected: ({ verifier1 }) => ({
          verifications: [
            {
              createdAt: expect.any(String),
              issuerDisplayName: 'display-verifier1',
              issuerHandle: 'verifier1.test',
              isValid: true,
              issuer: verifier1,
              uri: expect.any(String),
            },
            // It has a verification by a non-verifier, which is not included.
          ],
          verifiedStatus: 'valid',
          trustedVerifierStatus: 'none',
        }),
        getExpectedUrisPrefixes: ({ verifier1 }) => [
          `at://${verifier1}/app.bsky.graph.verification/`,
        ],
      },
      {
        description: 'returns undefined for user with no verifications at all',
        getDid: ({ eve }) => eve,
        getExpected: () => undefined,
      },
      {
        description:
          'returns unverified with only invalid verifications from verifiers',
        getDid: ({ frank }) => frank,
        getExpected: ({ verifier2 }) => ({
          verifications: [
            {
              createdAt: expect.any(String),
              issuerDisplayName: 'display-verifier2',
              issuerHandle: 'verifier2.test',
              isValid: false,
              issuer: verifier2,
              uri: expect.any(String),
            },
          ],
          verifiedStatus: 'invalid',
          trustedVerifierStatus: 'none',
        }),
        getExpectedUrisPrefixes: ({ verifier2 }) => [
          `at://${verifier2}/app.bsky.graph.verification/`,
        ],
      },
      {
        description:
          'returns unverified for user with only verifications by non-verifiers',
        getDid: ({ gus }) => gus,
        getExpected: () => undefined,
      },
      {
        description:
          'returns invalid verified for impersonator, but includes verifications',
        getDid: ({ impersonator }) => impersonator,
        getExpected: ({ verifier1 }) => ({
          verifications: [
            {
              createdAt: expect.any(String),
              issuerDisplayName: 'display-verifier1',
              issuerHandle: 'verifier1.test',
              isValid: true,
              issuer: verifier1,
              uri: expect.any(String),
            },
          ],
          verifiedStatus: 'invalid',
          trustedVerifierStatus: 'none',
        }),
        getExpectedUrisPrefixes: ({ verifier1 }) => [
          `at://${verifier1}/app.bsky.graph.verification/`,
        ],
      },
      {
        description:
          'returns undefined for user with invalid handle even if they have verifications',
        getDid: ({ handleinvalid }) => handleinvalid,
        getExpected: () => undefined,
      },
      {
        description:
          'returns undefined for user with empty handle even if they have verifications',
        getDid: ({ handleempty }) => handleempty,
        getExpected: () => undefined,
      },
    ]

    it.for(testCases)('$description', async (testCase, { network, sc }) => {
      // @NOTE Destructured here: vitest reads the fixtures a test uses from
      // its source, which a default value with parentheses throws off.
      const {
        getDid,
        getExpected,
        getExpectedUrisPrefixes = () => [],
      } = testCase
      const profile = await getProfile(network, sc, getDid(sc.dids))

      expect(profile.verification).toStrictEqual(getExpected(sc.dids))

      const urlPrefixes = getExpectedUrisPrefixes(sc.dids)

      expect(urlPrefixes.length).toBe(
        profile.verification?.verifications.length ?? 0,
      )
      urlPrefixes.forEach((prefix, i) => {
        assert(profile.verification)
        expect(
          profile.verification.verifications[i].uri.startsWith(prefix),
        ).toBe(true)
      })
    })
  })
})

const getProfile = async (
  network: TestNetwork,
  sc: SeedClient<TestNetwork>,
  actor: string,
) => {
  const agent = network.bsky.getAgent()
  const labelerDid = network.bsky.ctx.cfg.modServiceDid
  const { alice } = sc.dids
  const res = await agent.app.bsky.actor.getProfile(
    { actor },
    {
      headers: {
        ...(await network.serviceHeaders(alice, ids.AppBskyActorGetProfile)),
        'atproto-accept-labelers': `${labelerDid};redact`,
      },
    },
  )
  return res.data
}
