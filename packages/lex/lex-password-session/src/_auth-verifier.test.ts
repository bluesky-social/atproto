import type { DidString, HandleString } from '@atproto/lex-schema'
import { LexServerAuthError } from '@atproto/lex-server'

const randomString = () =>
  Math.random().toString(36).substring(2, 10) +
  Math.random().toString(36).substring(2, 10)

export class Session {
  active = true
  accessJwt = randomString()
  refreshJwt = randomString()
  constructor(readonly identifier: string) {}
  get did(): DidString {
    return `did:example:${this.identifier}`
  }
  get handle(): HandleString {
    return `${this.identifier}.example`
  }
  get email(): string {
    return `${this.identifier}@example.com`
  }
  rotate() {
    this.accessJwt = randomString()
    this.refreshJwt = randomString()
    return this
  }
  destroy() {
    this.active = false
  }
}

export class AuthVerifier {
  sessions: Session[] = []

  async create(credentials: {
    identifier: string
    password: string
    authFactorToken?: string
  }) {
    if (!credentials.identifier || credentials.password !== 'password123') {
      throw new LexServerAuthError(
        'AuthenticationRequired',
        'Invalid identifier',
      )
    }
    if (credentials.authFactorToken !== '2fa-token') {
      throw new LexServerAuthError(
        'AuthFactorTokenRequired',
        '2FA token is required',
      )
    }
    const session = new Session(credentials.identifier)
    this.sessions.push(session)
    return session
  }

  async findBy(predicate: (s: Session) => boolean) {
    return this.sessions.find((s) => s.active && predicate(s))
  }

  accessStrategy = async ({ request }: { request: Request }) => {
    const auth = request.headers.get('authorization')
    const token = auth?.startsWith('Bearer ') && auth.slice(7)
    const session = await this.findBy((s) => s.accessJwt === token)
    if (!session) {
      throw new LexServerAuthError('AuthenticationRequired', 'Invalid token', {
        Bearer: { realm: 'access token' },
      })
    }
    return { session }
  }

  refreshStrategy = async ({ request }: { request: Request }) => {
    const auth = request.headers.get('authorization')
    const token = auth?.startsWith('Bearer ') && auth.slice(7)
    const session = await this.findBy((s) => s.refreshJwt === token)
    if (!session) {
      throw new LexServerAuthError('ExpiredToken', 'Invalid token', {
        Bearer: { realm: 'refresh token' },
      })
    }
    return { session }
  }
}
