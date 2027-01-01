import { parseOAuthLoopbackClientId } from '@atproto/oauth-types'
import { describe, expect, it } from 'vitest'
import { buildLoopbackClientId } from './util.js'

describe(buildLoopbackClientId, () => {
  it('builds a client ID for a page at the root', () => {
    const clientId = buildLoopbackClientId({
      hostname: 'localhost',
      port: '5173',
      pathname: '/',
    })

    expect(clientId).toBe(
      'http://localhost?redirect_uri=http%3A%2F%2F127.0.0.1%3A5173%2F',
    )
  })

  it('keeps the path of the page in the redirect URI only', () => {
    const clientId = buildLoopbackClientId({
      hostname: '127.0.0.1',
      port: '5173',
      pathname: '/login/',
    })

    expect(parseOAuthLoopbackClientId(clientId)).toEqual({
      redirect_uris: ['http://127.0.0.1:5173/login/'],
    })
  })
})
