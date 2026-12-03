import { randomBytes } from 'node:crypto'
import * as ui8 from 'uint8arrays'
import { assert, describe, expect, test } from 'vitest'
import { Secp256k1Keypair } from '@atproto/crypto'
import { TestPds, TestPlc } from '@atproto/dev-env'
import {
  DEVICE_ID_BYTES_LENGTH,
  DEVICE_ID_PREFIX,
} from '@atproto/oauth-provider/constants'
import type { DidString } from '@atproto/syntax'

const it = test
  // The rotation key in the PDS's secrets, and the one that overrides it.
  .extend('keys', { scope: 'file' }, async () => ({
    secretsKey: await Secp256k1Keypair.create({ exportable: true }),
    overrideKey: await Secp256k1Keypair.create(),
  }))
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('plc', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plc = await TestPlc.create({})
    onCleanup(() => plc.close())
    return plc
  })
  .extend('pds', { scope: 'file' }, async ({ plc, keys }, { onCleanup }) => {
    const { secretsKey, overrideKey } = keys
    const pds = await TestPds.create(
      {
        didPlcUrl: plc.url,
        plcRotationKeyK256PrivateKeyHex: ui8.toString(
          await secretsKey.export(),
          'hex',
        ),
      },
      { plcRotationKey: overrideKey },
    )
    onCleanup(() => pds.close())
    return pds
  })
  .extend('expectOverrideKey', { scope: 'file' }, ({ pds, keys }) => {
    const { secretsKey, overrideKey } = keys
    return async (did: string) => {
      const { rotationKeys } = await pds.ctx.plcClient.getDocumentData(did)
      expect(rotationKeys).toContain(overrideKey.did())
      expect(rotationKeys).not.toContain(secretsKey.did())
    }
  })
  // The account the first test creates, for the tests after it.
  .extend('accounts', { scope: 'file' }, () => ({}) as { alice: DidString })

describe('plcRotationKey override', () => {
  it('uses the override for XRPC account creation', async ({
    pds,
    expectOverrideKey,
    accounts,
  }) => {
    const res = await pds.getAgent().com.atproto.server.createAccount({
      email: 'alice@test.com',
      handle: 'alice.test',
      password: 'hunter2',
    })
    accounts.alice = res.data.did as DidString
    await expectOverrideKey(accounts.alice)
  })

  it('uses the override for handle updates', async ({
    pds,
    accounts: { alice },
  }) => {
    // PLC rejects the update unless it is signed by one of the rotationKeys
    await pds.ctx.accountManager.updateHandle(alice, 'alice2.test')
    const data = await pds.ctx.plcClient.getDocumentData(alice)
    expect(data.alsoKnownAs).toEqual(['at://alice2.test'])
  })

  it('uses the override for OAuth account creation', async ({
    pds,
    expectOverrideKey,
  }) => {
    const provider = pds.ctx.oauthProvider
    assert(provider)

    const deviceId =
      `${DEVICE_ID_PREFIX}${randomBytes(DEVICE_ID_BYTES_LENGTH).toString('hex')}` as const

    const { account } = await provider.accountManager.createAccount(
      deviceId,
      { ipAddress: '127.0.0.1', port: 0 },
      {
        locale: 'en',
        handle: 'bob.test',
        email: 'bob@test.com',
        password: 'hunter2hunter2',
        // @NOTE We disable the remembering to prevent the account manager
        // to attempt creating a device-session association that would fail due
        // the device not existing (the device ID was forged just)
        remember: false,
      },
    )
    await expectOverrideKey(account.did)
  })
})
