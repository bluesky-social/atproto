import { describe, expect } from 'vitest'
import { isValidDidDoc } from '@atproto/common'
import { noAppViewTest } from '@atproto/dev-infra/fixtures'

const it = noAppViewTest
  .extend(
    'networkOptions',
    { scope: 'file' },
    {
      pds: { enableDidDocWithSession: true },
    },
  )
  .extend('createAccount', { scope: 'file' }, ({ network }) => {
    const agent = network.pds.getAgent()
    return async (name: string) => {
      const email = `${name}@test.com`
      const { data } = await agent.com.atproto.server.createAccount({
        handle: `${name}.test`,
        email,
        password: 'password',
      })
      return { ...data, email }
    }
  })

// @NOTE behaviors that @atproto/api's session and preference helpers rely on,
// and which its own tests can only stub
describe('session and preferences contract', () => {
  const authHeaders = (jwt: string) => ({ authorization: `Bearer ${jwt}` })

  describe('sessions', () => {
    it('returns the did document with every session when enableDidDocWithSession is set', async ({
      network,
      createAccount,
    }) => {
      const agent = network.pds.getAgent()
      const account = await createAccount('diddoc')
      const didDoc = {
        id: account.did,
        alsoKnownAs: [`at://${account.handle}`],
        service: expect.arrayContaining([
          expect.objectContaining({
            id: '#atproto_pds',
            type: 'AtprotoPersonalDataServer',
            serviceEndpoint: network.pds.url,
          }),
        ]),
      }

      // AtpAgent only routes to the session's PDS when isValidDidDoc accepts it
      const expectDidDoc = (doc: unknown) => {
        expect(isValidDidDoc(doc)).toBe(true)
        expect(doc).toMatchObject(didDoc)
      }

      expectDidDoc(account.didDoc)

      const { data: created } = await agent.com.atproto.server.createSession({
        identifier: account.handle,
        password: 'password',
      })
      expectDidDoc(created.didDoc)

      const { data: info } = await agent.com.atproto.server.getSession(
        {},
        { headers: authHeaders(created.accessJwt) },
      )
      expectDidDoc(info.didDoc)

      const { data: refreshed } = await agent.com.atproto.server.refreshSession(
        undefined,
        {
          headers: authHeaders(created.refreshJwt),
        },
      )
      expectDidDoc(refreshed.didDoc)
    })

    it('returns the email and its confirmation status on session creation and refresh', async ({
      network,
      createAccount,
    }) => {
      const agent = network.pds.getAgent()
      const account = await createAccount('emailinfo')

      const { data: created } = await agent.com.atproto.server.createSession({
        identifier: account.handle,
        password: 'password',
      })
      expect(created).toMatchObject({
        email: account.email,
        emailConfirmed: false,
      })

      const { data: refreshed } = await agent.com.atproto.server.refreshSession(
        undefined,
        {
          headers: authHeaders(created.refreshJwt),
        },
      )
      expect(refreshed).toMatchObject({
        email: account.email,
        emailConfirmed: false,
      })
    })

    it('rejects a malformed refresh token with InvalidToken', async ({
      network,
    }) => {
      const agent = network.pds.getAgent()
      await expect(
        agent.com.atproto.server.refreshSession(undefined, {
          headers: authHeaders('bad'),
        }),
      ).rejects.toMatchObject({ status: 400, error: 'InvalidToken' })
    })
  })

  describe('preferences', () => {
    it('computes a declaredAgePref with every flag unset for a minor', async ({
      network,
      createAccount,
    }) => {
      const agent = network.pds.getAgent()
      const account = await createAccount('minor')
      const birthDate = new Date()
      birthDate.setFullYear(birthDate.getFullYear() - 3)

      await agent.app.bsky.actor.putPreferences(
        {
          preferences: [
            {
              $type: 'app.bsky.actor.defs#personalDetailsPref',
              birthDate: birthDate.toISOString(),
            },
          ],
        },
        { headers: authHeaders(account.accessJwt) },
      )
      const { data } = await agent.app.bsky.actor.getPreferences(
        {},
        { headers: authHeaders(account.accessJwt) },
      )
      expect(data.preferences).toContainEqual({
        $type: 'app.bsky.actor.defs#declaredAgePref',
        isOverAge13: false,
        isOverAge16: false,
        isOverAge18: false,
      })
    })

    it('preserves fields that the lexicon does not define', async ({
      network,
      createAccount,
    }) => {
      const agent = network.pds.getAgent()
      const account = await createAccount('unspecced')
      const preferences = [
        {
          $type: 'app.bsky.actor.defs#bskyAppStatePref',
          activeProgressGuide: { guide: 'test-guide', numThings: 1 },
        },
      ]

      await agent.app.bsky.actor.putPreferences(
        { preferences },
        { headers: authHeaders(account.accessJwt) },
      )
      const { data } = await agent.app.bsky.actor.getPreferences(
        {},
        { headers: authHeaders(account.accessJwt) },
      )
      expect(data.preferences).toEqual(preferences)
    })
  })
})
