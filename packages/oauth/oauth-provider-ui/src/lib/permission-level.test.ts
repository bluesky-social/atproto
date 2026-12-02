import { describe, expect, it } from 'vitest'
import { hasDangerousPermissions } from './permission-level.ts'

const thirdParty = { clientTrusted: false, clientFirstParty: false }
const firstParty = { clientTrusted: true, clientFirstParty: true }

describe(hasDangerousPermissions, () => {
  it('flags full control over the identity', () => {
    expect(hasDangerousPermissions('atproto identity:*', thirdParty)).toBe(true)
  })

  it("trusts the provider's own app with the identity", () => {
    expect(hasDangerousPermissions('atproto identity:*', firstParty)).toBe(
      false,
    )
  })

  it('needs the app to be both trusted and first-party', () => {
    for (const trust of [
      { clientTrusted: true, clientFirstParty: false },
      { clientTrusted: false, clientFirstParty: true },
    ]) {
      expect(hasDangerousPermissions('atproto identity:*', trust)).toBe(true)
    }
  })

  it('leaves changing the handle alone', () => {
    expect(hasDangerousPermissions('atproto identity:handle', thirdParty)).toBe(
      false,
    )
  })

  it('flags every space on the network, whoever asks', () => {
    expect(hasDangerousPermissions('space:*?authority=*', thirdParty)).toBe(
      true,
    )
    expect(
      hasDangerousPermissions(
        'space:*?authority=*&action=read_self',
        firstParty,
      ),
    ).toBe(true)
  })

  it('leaves narrower space access to the row', () => {
    expect(
      hasDangerousPermissions(
        'space:com.example.forum?authority=*',
        thirdParty,
      ),
    ).toBe(false)
    expect(
      hasDangerousPermissions('space:*?authority=did:plc:abc123', thirdParty),
    ).toBe(false)
  })

  it('leaves ordinary requests alone', () => {
    expect(
      hasDangerousPermissions(
        'atproto transition:generic transition:chat.bsky',
        thirdParty,
      ),
    ).toBe(false)
  })
})
