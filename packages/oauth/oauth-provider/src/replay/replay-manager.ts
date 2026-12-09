import type { ClientId } from '../client/client-id.js'
import {
  CODE_CHALLENGE_REPLAY_TIMEFRAME,
  JAR_MAX_AGE,
} from '../oauth-constants.js'
import type { ReplayStore } from './replay-store.js'

const SECURITY_RATIO = 1.1 // 10% extra time for security
const asTimeFrame = (timeFrame: number) => Math.ceil(timeFrame * SECURITY_RATIO)

/**
 * The first epoch second accepted as a NumericDate bound would be the year
 * 10000 (RFC 7519 §2, as limited by `@atproto/jwk`).
 */
const NUMERIC_DATE_LIMIT = 253402300800

/**
 * The time frame (in milliseconds) during which a token must be remembered:
 * until the whole second at which its verifier stops accepting it, at least
 * 1 ms, and an integer that Redis' `PX` accepts.
 *
 * @param acceptableUntil - The first epoch second at which the token is no
 * longer accepted (e.g. a verify result's `acceptableUntil`).
 * @throws {Error} if `acceptableUntil` is not a finite number
 */
function untilTimeFrame(acceptableUntil: number): number {
  if (
    typeof acceptableUntil !== 'number' ||
    !Number.isFinite(acceptableUntil)
  ) {
    throw new Error('Replay protection requires a finite expiration time')
  }
  const until = Math.ceil(Math.min(acceptableUntil, NUMERIC_DATE_LIMIT))
  return Math.max(1, until * 1000 - Date.now())
}

export class ReplayManager {
  constructor(protected readonly replayStore: ReplayStore) {}

  /**
   * @param acceptableUntil - The first epoch second at which the client
   * assertion is no longer accepted.
   */
  async uniqueAuth(
    jti: string,
    clientId: ClientId,
    acceptableUntil: number,
  ): Promise<boolean> {
    const timeFrame = untilTimeFrame(acceptableUntil)
    return this.replayStore.unique(`Auth@${clientId}`, jti, timeFrame)
  }

  async uniqueJar(jti: string, clientId: ClientId): Promise<boolean> {
    return this.replayStore.unique(
      `JAR@${clientId}`,
      jti,
      asTimeFrame(JAR_MAX_AGE),
    )
  }

  /**
   * @param acceptableUntil - The first epoch second at which the DPoP proof is
   * no longer accepted.
   */
  async uniqueDpop(jti: string, acceptableUntil: number): Promise<boolean> {
    const timeFrame = untilTimeFrame(acceptableUntil)
    return this.replayStore.unique(`DPoP`, jti, timeFrame)
  }

  /**
   * @param acceptableUntil - The first epoch second at which the token is no
   * longer accepted. Any finite number: fractional or out-of-range values are
   * rounded up to a whole second and clamped.
   */
  async uniqueSpaceToken(
    kind: 'attestation' | 'delegation',
    issuer: string,
    jti: string,
    acceptableUntil: number,
  ): Promise<boolean> {
    const timeFrame = untilTimeFrame(acceptableUntil)
    return this.replayStore.unique(`Space:${kind}@${issuer}`, jti, timeFrame)
  }

  async uniqueCodeChallenge(challenge: string): Promise<boolean> {
    return this.replayStore.unique(
      'CodeChallenge',
      challenge,
      asTimeFrame(CODE_CHALLENGE_REPLAY_TIMEFRAME),
    )
  }
}
