import { once } from 'node:events'
import * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, test } from 'vitest'
import { Secp256k1Keypair } from '@atproto/crypto'
import { TestPds, TestPlc } from '@atproto/dev-env'
import { com } from '../src/lexicons/index.js'

const ENTRYWAY_URL = 'https://entryway.invalid'

type RecordedRequest = {
  method?: string
  url?: string
  authorization?: string
}

const it = test
  // What the stand-in below received.
  .extend('received', { scope: 'file' }, () => [] as RecordedRequest[])
  // Stands in for a local proxy in front of the entryway: answers every
  // call with an empty success, which suits procedures without output.
  .extend('apiUrl', { scope: 'file' }, async ({ received }, { onCleanup }) => {
    const apiServer = http.createServer((req, res) => {
      received.push({
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
      })
      req.resume()
      req.on('end', () => res.writeHead(200).end())
    })
    apiServer.listen(0, '127.0.0.1')
    await once(apiServer, 'listening')
    onCleanup(async () => {
      apiServer.closeAllConnections()
      await apiServer[Symbol.asyncDispose]()
    })
    const { port } = apiServer.address() as AddressInfo
    return `http://127.0.0.1:${port}`
  })
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('plc', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plc = await TestPlc.create({})
    onCleanup(() => plc.close())
    return plc
  })
  .extend('pds', { scope: 'file' }, async ({ apiUrl, plc }, { onCleanup }) => {
    const jwtSigningKey = await Secp256k1Keypair.create()
    const plcRotationKey = await Secp256k1Keypair.create()
    const pds = await TestPds.create({
      entrywayUrl: ENTRYWAY_URL,
      entrywayApiUrl: apiUrl,
      entrywayDid: 'did:example:entryway',
      entrywayJwtVerifyKeyK256PublicKeyHex: jwtSigningKey.publicKeyStr('hex'),
      entrywayPlcRotationKey: plcRotationKey.did(),
      bskyAppViewUrl: undefined,
      bskyAppViewDid: undefined,
      didPlcUrl: plc.url,
      serviceDid: 'did:example:pds',
    })
    onCleanup(() => pds.close())
    return pds
  })

describe('entryway api url', () => {
  describe('clients', () => {
    it.beforeEach(({ received }) => {
      received.length = 0
    })

    it('call the entryway at the api url.', async ({ pds, received }) => {
      await pds
        .getAgent()
        .com.atproto.server.requestPasswordReset(
          { email: 'nobody@example.com' },
          { encoding: 'application/json' },
        )
      expect(received).toEqual([
        {
          method: 'POST',
          url: '/xrpc/com.atproto.server.requestPasswordReset',
          authorization: undefined,
        },
      ])
    })

    it('call the entryway as admin at the api url.', async ({
      pds,
      received,
    }) => {
      const { entrywayAdminClient } = pds.ctx
      expect(entrywayAdminClient).toBeDefined()
      await entrywayAdminClient!.xrpc(com.atproto.admin.updateAccountEmail, {
        body: { account: 'did:example:alice', email: 'alice@example.com' },
      })
      expect(received).toEqual([
        {
          method: 'POST',
          url: '/xrpc/com.atproto.admin.updateAccountEmail',
          authorization: expect.stringMatching(/^Basic /),
        },
      ])
    })

    it('advertise the public url as the authorization server.', async ({
      pds,
      received,
    }) => {
      const res = await fetch(
        new URL('/.well-known/oauth-protected-resource', pds.url),
      )
      const metadata = await res.json()
      expect(metadata.authorization_servers).toEqual([ENTRYWAY_URL])
      expect(received).toEqual([])
    })

    it('redirect password changes to the public url.', async ({
      pds,
      received,
    }) => {
      const res = await fetch(
        new URL('/.well-known/change-password', pds.url),
        {
          redirect: 'manual',
        },
      )
      expect(res.headers.get('location')).toBe(
        `${ENTRYWAY_URL}/.well-known/change-password`,
      )
      expect(received).toEqual([])
    })
  })
})
