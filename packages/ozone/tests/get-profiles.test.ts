import { describe, expect } from 'vitest'
import { usersTest } from '@atproto/dev-infra/fixtures'

const it = usersTest

describe('get profiles through ozone', () => {
  const repoSubject = (did: string) => ({
    $type: 'com.atproto.admin.defs#repoRef',
    did,
  })

  it('allows getting profiles by dids for takendown accounts.', async ({
    network,
    sc,
  }) => {
    const modClient = network.ozone.getModClient()
    const getProfiles = async (actors: string[]) => {
      const { data } = await modClient.agent.app.bsky.actor.getProfiles(
        { actors },
        {
          headers: await network.ozone.modHeaders(
            'app.bsky.actor.getProfiles',
            'admin',
          ),
        },
      )

      return data.profiles
    }
    const profilesBefore = await getProfiles([sc.dids.bob, sc.dids.carol])

    await modClient.performTakedown({
      subject: repoSubject(sc.dids.bob),
    })

    // ensure the takedown has been pushed out to the appview
    await network.processAll()

    const profilesAfterFromOzone = await getProfiles([
      sc.dids.bob,
      sc.dids.carol,
    ])

    const appviewAgent = network.bsky.getAgent()
    const {
      data: { profiles: profilesFromAppview },
    } = await appviewAgent.app.bsky.actor.getProfiles({
      actors: [sc.dids.bob, sc.dids.carol],
    })

    expect(profilesBefore.length).toEqual(profilesAfterFromOzone.length)
    expect(
      profilesAfterFromOzone.find((p) => p.did === sc.dids.bob),
    ).toBeTruthy()
    expect(profilesFromAppview.find((p) => p.did === sc.dids.bob)).toBeFalsy()
  })
})
