import { describe, expect } from 'vitest'
import { noAppViewTest, seedTest } from '@atproto/dev-infra/fixtures'
import type { Unknown$Type } from '@atproto/lex'
import { app } from '../src/lexicons/index.js'
import usersSeed from './seeds/users.js'

const it = seedTest(usersSeed, noAppViewTest).extend(
  'appPassHeaders',
  { scope: 'file' },
  async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const appPass = await network.pds.ctx.accountManager.createAppPassword(
      sc.dids.alice,
      'test app pass',
      false,
    )
    const res = await agent.com.atproto.server.createSession({
      identifier: sc.dids.alice,
      password: appPass.password,
    })
    return { authorization: `Bearer ${res.data.accessJwt}` }
  },
)

describe('user preferences', () => {
  it('requires auth to set or put preferences.', async ({ network }) => {
    const agent = network.pds.getAgent()
    const tryPut = agent.api.app.bsky.actor.putPreferences({
      preferences: [
        { $type: 'app.bsky.actor.defs#adultContentPref', enabled: false },
      ],
    })
    await expect(tryPut).rejects.toThrow('Authentication Required')
    const tryGet = agent.api.app.bsky.actor.getPreferences()
    await expect(tryGet).rejects.toThrow('Authentication Required')
  })

  it('gets preferences, before any are set.', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const { data } = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: sc.getHeaders(sc.dids.alice) },
    )
    expect(data).toEqual({
      preferences: [],
    })
  })

  it('only gets preferences in app.bsky namespace.', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    await network.pds.ctx.actorStore.transact(sc.dids.alice, (store) =>
      store.pref.putPreferences(
        [{ $type: 'com.atproto.server.defs#unknown' as Unknown$Type }],
        'com.atproto',
        {
          hasAccessFull: true,
        },
      ),
    )
    const { data } = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: sc.getHeaders(sc.dids.alice) },
    )
    expect(data).toEqual({ preferences: [] })
  })

  it('puts preferences, all creates.', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    await agent.api.app.bsky.actor.putPreferences(
      {
        preferences: [
          { $type: 'app.bsky.actor.defs#adultContentPref', enabled: false },
          {
            $type: 'app.bsky.actor.defs#contentLabelPref',
            label: 'dogs',
            visibility: 'show',
          },
          {
            $type: 'app.bsky.actor.defs#contentLabelPref',
            label: 'cats',
            visibility: 'warn',
          },
        ],
      },
      { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
    )
    const { data } = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: sc.getHeaders(sc.dids.alice) },
    )
    expect(data).toEqual({
      preferences: [
        { $type: 'app.bsky.actor.defs#adultContentPref', enabled: false },
        {
          $type: 'app.bsky.actor.defs#contentLabelPref',
          label: 'dogs',
          visibility: 'show',
        },
        {
          $type: 'app.bsky.actor.defs#contentLabelPref',
          label: 'cats',
          visibility: 'warn',
        },
      ],
    })
    // Ensure other prefs were not clobbered
    const otherPrefs = await network.pds.ctx.actorStore.read(
      sc.dids.alice,
      (store) =>
        store.pref.getPreferences('com.atproto', {
          hasAccessFull: true,
        }),
    )
    expect(otherPrefs).toEqual([{ $type: 'com.atproto.server.defs#unknown' }])
  })

  it('puts preferences, updates and removals.', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    await agent.api.app.bsky.actor.putPreferences(
      {
        preferences: [
          { $type: 'app.bsky.actor.defs#adultContentPref', enabled: true },
          {
            $type: 'app.bsky.actor.defs#contentLabelPref',
            label: 'dogs',
            visibility: 'warn',
          },
        ],
      },
      { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
    )
    const { data } = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: sc.getHeaders(sc.dids.alice) },
    )
    expect(data).toEqual({
      preferences: [
        { $type: 'app.bsky.actor.defs#adultContentPref', enabled: true },
        {
          $type: 'app.bsky.actor.defs#contentLabelPref',
          label: 'dogs',
          visibility: 'warn',
        },
      ],
    })
  })

  it('puts preferences, clearing them.', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    await agent.api.app.bsky.actor.putPreferences(
      { preferences: [] },
      { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
    )
    const { data } = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: sc.getHeaders(sc.dids.alice) },
    )
    expect(data).toEqual({ preferences: [] })
  })

  it('fails putting preferences outside namespace.', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const tryPut = agent.api.app.bsky.actor.putPreferences(
      {
        preferences: [
          { $type: 'app.bsky.actor.defs#adultContentPref', enabled: false },
          {
            $type: 'com.atproto.server.defs#unknown',
            // @ts-expect-error un-spec'ed prop
            hello: 'world',
          },
        ],
      },
      { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
    )
    await expect(tryPut).rejects.toThrow(
      'Some preferences are not in the app.bsky namespace',
    )
  })

  it('fails putting preferences without $type.', async ({ network, sc }) => {
    const agent = network.pds.getAgent()
    const tryPut = agent.api.app.bsky.actor.putPreferences(
      {
        preferences: [
          { $type: 'app.bsky.actor.defs#adultContentPref', enabled: false },
          // @ts-expect-error this is what we are testing !
          {
            label: 'dogs',
            visibility: 'warn',
          },
        ],
      },
      { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
    )
    await expect(tryPut).rejects.toMatchObject({
      error: 'InvalidRequest',
      message: expect.stringContaining(
        'object which includes the "$type" property',
      ),
    })
  })

  it('does not read permissioned preferences with an app password', async ({
    network,
    sc,
    appPassHeaders,
  }) => {
    const agent = network.pds.getAgent()
    await agent.api.app.bsky.actor.putPreferences(
      {
        preferences: [
          {
            $type: 'app.bsky.actor.defs#personalDetailsPref',
            birthDate: new Date().toISOString(),
          },
        ],
      },
      { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
    )
    const res = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: appPassHeaders },
    )
    expect(res.data.preferences).toEqual([
      {
        $type: 'app.bsky.actor.defs#declaredAgePref',
        isOverAge13: false,
        isOverAge16: false,
        isOverAge18: false,
      },
    ])
  })

  it('does not write permissioned preferences with an app password', async ({
    network,
    appPassHeaders,
  }) => {
    const agent = network.pds.getAgent()
    const tryPut = agent.api.app.bsky.actor.putPreferences(
      {
        preferences: [
          {
            $type: 'app.bsky.actor.defs#personalDetailsPref',
            birthDate: new Date().toISOString(),
          },
        ],
      },
      { headers: appPassHeaders, encoding: 'application/json' },
    )
    await expect(tryPut).rejects.toThrow(
      /Do not have authorization to set preferences/,
    )
  })

  it('does not remove permissioned preferences with an app password', async ({
    network,
    sc,
    appPassHeaders,
  }) => {
    const agent = network.pds.getAgent()
    await agent.api.app.bsky.actor.putPreferences(
      {
        preferences: [],
      },
      { headers: appPassHeaders, encoding: 'application/json' },
    )
    const res = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: sc.getHeaders(sc.dids.alice) },
    )
    const scopedPref = res.data.preferences.find(
      (pref) => pref.$type === 'app.bsky.actor.defs#personalDetailsPref',
    )
    expect(scopedPref).toBeDefined()
  })

  it('saves and retrieves preferences with a 300 KiB request body', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const preferences = [
      app.bsky.actor.defs.mutedWordsPref.$build({
        items: Array.from({ length: 2000 }, (_, i) => ({
          value: `muted-word-${i}`.repeat(3),
          targets: ['content', 'tag'],
          actorTarget: 'all',
        })),
      }),
    ]
    const body = JSON.stringify({ preferences })
    expect(Buffer.byteLength(body)).toBeGreaterThan(150 * 1024)
    expect(Buffer.byteLength(body)).toBeLessThan(300 * 1024)

    const res = await fetch(
      `${network.pds.url}/xrpc/${app.bsky.actor.putPreferences.$lxm}`,
      {
        method: 'POST',
        headers: {
          ...sc.getHeaders(sc.dids.alice),
          'Content-Type': 'application/json',
        },
        // @NOTE Trailing JSON whitespace makes the request exactly 300 KiB.
        body: body.padEnd(300 * 1024),
      },
    )
    expect(res.status).toEqual(200)

    const { data } = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: sc.getHeaders(sc.dids.alice) },
    )
    expect(data.preferences).toEqual(preferences)
  })

  it('rejects preferences over 300 KiB without changing stored preferences', async ({
    network,
    sc,
  }) => {
    const agent = network.pds.getAgent()
    const preferences = [
      app.bsky.actor.defs.adultContentPref.$build({ enabled: false }),
    ]
    await agent.api.app.bsky.actor.putPreferences(
      { preferences },
      { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
    )

    const res = await fetch(
      `${network.pds.url}/xrpc/${app.bsky.actor.putPreferences.$lxm}`,
      {
        method: 'POST',
        headers: {
          ...sc.getHeaders(sc.dids.alice),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ preferences: [] }).padEnd(300 * 1024 + 1),
      },
    )
    expect(res.status).toEqual(413)
    await expect(res.json()).resolves.toEqual({
      error: 'PayloadTooLargeError',
      message: 'request entity too large',
    })

    const { data } = await agent.api.app.bsky.actor.getPreferences(
      {},
      { headers: sc.getHeaders(sc.dids.alice) },
    )
    expect(data.preferences).toEqual(preferences)
  })

  describe('personalDetailsPref and declaredAgePref', () => {
    const birthDate = new Date(1970, 0, 1).toISOString()

    it('declaredAgePref is computed and returned for authed user', async ({
      network,
      sc,
    }) => {
      const agent = network.pds.getAgent()
      await agent.api.app.bsky.actor.putPreferences(
        {
          preferences: [
            {
              $type: 'app.bsky.actor.defs#personalDetailsPref',
              birthDate,
            },
          ],
        },
        { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
      )
      const res = await agent.api.app.bsky.actor.getPreferences(
        {},
        { headers: sc.getHeaders(sc.dids.alice) },
      )
      expect(res.data.preferences).toContainEqual({
        $type: 'app.bsky.actor.defs#declaredAgePref',
        isOverAge13: true,
        isOverAge16: true,
        isOverAge18: true,
      })
    })

    it('declaredAgePref is computed and returned for app password', async ({
      network,
      sc,
      appPassHeaders,
    }) => {
      const agent = network.pds.getAgent()
      await agent.api.app.bsky.actor.putPreferences(
        {
          preferences: [
            {
              $type: 'app.bsky.actor.defs#personalDetailsPref',
              birthDate,
            },
          ],
        },
        { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
      )
      const res = await agent.api.app.bsky.actor.getPreferences(
        {},
        { headers: appPassHeaders },
      )
      expect(res.data.preferences).toContainEqual({
        $type: 'app.bsky.actor.defs#declaredAgePref',
        isOverAge13: true,
        isOverAge16: true,
        isOverAge18: true,
      })
    })

    it('user cannot set declaredAgePref', async ({ network, sc }) => {
      const agent = network.pds.getAgent()
      await agent.api.app.bsky.actor.putPreferences(
        {
          preferences: [
            {
              $type: 'app.bsky.actor.defs#personalDetailsPref',
              birthDate,
            },
            {
              $type: 'app.bsky.actor.defs#declaredAgePref',
              isOverAge13: false,
              isOverAge16: false,
              isOverAge18: false,
            },
          ],
        },
        { headers: sc.getHeaders(sc.dids.alice), encoding: 'application/json' },
      )
      const res = await agent.api.app.bsky.actor.getPreferences(
        {},
        { headers: sc.getHeaders(sc.dids.alice) },
      )
      expect(res.data.preferences).toEqual([
        {
          $type: 'app.bsky.actor.defs#personalDetailsPref',
          birthDate,
        },
        {
          $type: 'app.bsky.actor.defs#declaredAgePref',
          isOverAge13: true,
          isOverAge16: true,
          isOverAge18: true,
        },
      ])
    })
  })
})
