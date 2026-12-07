import { type MockInstance, describe, expect, test, vi } from 'vitest'
import { CLOCK_SKEW_SEC, SPACE_CREDENTIAL_MAX_AGE_SEC } from '@atproto/space'
import type { SpaceRefString } from '@atproto/syntax'
import { accountDbFixture } from '../db/_fixtures.test.js'
import {
  addRevokedSpaceCredentials,
  deleteExpiredRevokedSpaceCredentials,
  isSpaceCredentialRevoked,
} from './revoked-space-credential.js'

const SPACE = 'at:space/did:plc:authority/com.example.group/a' as SpaceRefString

// A credential issued at the edge of the skew can be used until its maximum
// lifetime plus the skew at both ends.
const RETENTION_MS = (SPACE_CREDENTIAL_MAX_AGE_SEC + 2 * CLOCK_SKEW_SEC) * 1000

const it = test.extend('db', accountDbFixture)

describe('revoked space credentials', () => {
  const at = (clock: MockInstance<typeof Date.now>, ms: number) =>
    clock.mockReturnValue(ms)

  it('retains a revocation for the longest a credential can be used', async ({
    db,
  }) => {
    using clock = vi.spyOn(Date, 'now')
    const t0 = Date.UTC(2026, 0, 1)

    at(clock, t0)
    await addRevokedSpaceCredentials(db, SPACE, ['jti'])

    at(clock, t0 + RETENTION_MS - 1000)
    expect(await isSpaceCredentialRevoked(db, SPACE, 'jti')).toBe(true)
    at(clock, t0 + RETENTION_MS)
    expect(await isSpaceCredentialRevoked(db, SPACE, 'jti')).toBe(false)
  })

  it('renews the retention of a repeated revocation', async ({ db }) => {
    using clock = vi.spyOn(Date, 'now')
    const t0 = Date.UTC(2026, 0, 1)

    at(clock, t0)
    await addRevokedSpaceCredentials(db, SPACE, ['jti'])
    at(clock, t0 + 60_000)
    await addRevokedSpaceCredentials(db, SPACE, ['jti'])

    at(clock, t0 + RETENTION_MS)
    expect(await isSpaceCredentialRevoked(db, SPACE, 'jti')).toBe(true)
  })

  it('prunes only expired revocations', async ({ db }) => {
    using clock = vi.spyOn(Date, 'now')
    const t0 = Date.UTC(2026, 0, 1)

    at(clock, t0)
    await addRevokedSpaceCredentials(db, SPACE, ['old'])
    at(clock, t0 + RETENTION_MS)
    await addRevokedSpaceCredentials(db, SPACE, ['new'])
    await deleteExpiredRevokedSpaceCredentials(db)

    const rows = await db.db
      .selectFrom('revoked_space_credential')
      .select('jti')
      .execute()
    expect(rows).toEqual([{ jti: 'new' }])
  })
})
