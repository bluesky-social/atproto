import { describe, expect, vi } from 'vitest'
import { com, tools } from '../src/lexicons/index.js'
import { ozoneTest } from './_fixtures.js'

type Role = 'admin' | 'moderator' | 'triage'

type ProxiedRoute = {
  lxm: string
  method: 'GET' | 'POST'
  query?: (did: string) => string
  body?: (did: string) => object
  requiredRole: 'admin' | 'moderator'
}

const routes: ProxiedRoute[] = [
  {
    lxm: com.atproto.admin.searchAccounts.$lxm,
    method: 'GET',
    query: () => '?email=someone%40example.com',
    requiredRole: 'moderator',
  },
  {
    lxm: com.atproto.temp.revokeAccountCredentials.$lxm,
    method: 'POST',
    body: (did) => ({ account: did }),
    requiredRole: 'admin',
  },
  {
    lxm: tools.ozone.hosting.getAccountHistory.$lxm,
    method: 'GET',
    query: (did) => `?did=${encodeURIComponent(did)}`,
    requiredRole: 'moderator',
  },
  {
    lxm: tools.ozone.signature.findRelatedAccounts.$lxm,
    method: 'GET',
    query: (did) => `?did=${encodeURIComponent(did)}`,
    requiredRole: 'moderator',
  },
  {
    lxm: tools.ozone.signature.searchAccounts.$lxm,
    method: 'GET',
    query: () => '?values=shared-ip',
    requiredRole: 'moderator',
  },
  {
    lxm: tools.ozone.signature.findCorrelation.$lxm,
    method: 'GET',
    query: (did) =>
      `?dids=${encodeURIComponent(did)}&dids=${encodeURIComponent(did)}`,
    requiredRole: 'moderator',
  },
]

// Calls `route` on Ozone as `role`, about the admin account
const it = ozoneTest.extend(
  'request',
  { scope: 'file' },
  ({ network }) =>
    async (route: ProxiedRoute, role: Role) => {
      const did = network.ozone.adminAccnt.did
      return fetch(
        `${network.ozone.url}/xrpc/${route.lxm}${route.query?.(did) ?? ''}`,
        {
          method: route.method,
          headers: {
            ...(await network.ozone.modHeaders(route.lxm, role)),
            'content-type': 'application/json',
          },
          body: route.body ? JSON.stringify(route.body(did)) : undefined,
        },
      )
    },
)

describe('account-data proxy authorization', () => {
  it('rejects triage and verifier calls before forwarding to the PDS', async ({
    network,
    request,
  }) => {
    using forwarded = vi.spyOn(network.ozone.ctx.pdsClient!, 'call')

    for (const route of routes) {
      const response = await request(route, 'triage')
      expect(response.status).toBe(401)
      expect(forwarded).not.toHaveBeenCalled()
    }

    await network.ozone.getClient().call(
      tools.ozone.team.updateMember,
      {
        did: network.ozone.triageAccnt.did,
        role: tools.ozone.team.defs.RoleVerifier,
      },
      {
        headers: await network.ozone.modHeaders(
          tools.ozone.team.updateMember.$lxm,
          'admin',
        ),
      },
    )
    try {
      for (const route of routes) {
        const response = await request(route, 'triage')
        expect(response.status).toBe(401)
        expect(forwarded).not.toHaveBeenCalled()
      }
    } finally {
      await network.ozone.getClient().call(
        tools.ozone.team.updateMember,
        {
          did: network.ozone.triageAccnt.did,
          role: tools.ozone.team.defs.RoleTriage,
        },
        {
          headers: await network.ozone.modHeaders(
            tools.ozone.team.updateMember.$lxm,
            'admin',
          ),
        },
      )
    }
  })

  it('requires admin access to revoke credentials', async ({
    network,
    request,
  }) => {
    using forwarded = vi.spyOn(network.ozone.ctx.pdsClient!, 'call')
    const route = routes.find(
      ({ lxm }) => lxm === com.atproto.temp.revokeAccountCredentials.$lxm,
    )!

    const response = await request(route, 'moderator')
    expect(response.status).toBe(401)
    expect(forwarded).not.toHaveBeenCalled()
  })

  it('forwards moderator reads and admin credential revocation', async ({
    network,
    request,
  }) => {
    using forwarded = vi
      .spyOn(network.ozone.ctx.pdsClient!, 'call')
      .mockResolvedValue({ accounts: [], events: [], details: [] })

    for (const route of routes) {
      const response = await request(route, route.requiredRole)
      expect(response.status).toBe(200)
      expect(forwarded).toHaveBeenCalledTimes(1)
      forwarded.mockClear()
    }
  })
})
