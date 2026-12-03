import { type Logger, symbols } from 'pino'
import { describe, expect, test, vi } from 'vitest'
import { subsystemLogger } from '@atproto/common'
import { type Keypair, Secp256k1Keypair } from '@atproto/crypto'
import { TestPds, TestPlc } from '@atproto/dev-env'
import * as pdsLoggers from '../dist/logger.js'

const ENTRYWAY_DID = 'did:example:entryway'

const isLogger = (value: unknown): value is Logger =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Logger).child === 'function'

// Every logger on the request path: the PDS's subsystem loggers (httpLogger,
// which pino-http and the per-request loggers derive from, among them) and
// xrpc-server's, which subsystemLogger() returns from its cache.
const loggers = [
  ...Object.values(pdsLoggers).filter(isLogger),
  subsystemLogger('xrpc-server'),
]

const it = test
  // The log lines written while the file runs.
  .extend(
    'written',
    { scope: 'file', auto: true },
    // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
    ({}, { onCleanup }) => {
      const levels = new Map<Logger, string>()
      const written: string[] = []
      // @NOTE The loggers read LOG_* when first imported, which may already
      // have happened in this worker, so logging is enabled at runtime instead.
      // Every logger writes to the root logger's stream.
      for (const logger of loggers) {
        levels.set(logger, logger.level)
        logger.level = 'debug'
      }
      const writeMock = vi
        .spyOn(pdsLoggers.httpLogger[symbols.streamSym], 'write')
        .mockImplementation((chunk: string) => {
          written.push(chunk)
          return true
        })
      onCleanup(() => {
        writeMock.mockRestore()
        for (const [logger, level] of levels) logger.level = level
      })
      return written
    },
  )
  .extend('jwtSigningKey', { scope: 'file' }, () =>
    Secp256k1Keypair.create({ exportable: true }),
  )
  .extend('otherKey', { scope: 'file' }, () => Secp256k1Keypair.create())
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
  .extend('plc', { scope: 'file' }, async ({}, { onCleanup }) => {
    const plc = await TestPlc.create({})
    onCleanup(() => plc.close())
    return plc
  })
  .extend(
    'pds',
    { scope: 'file' },
    async ({ jwtSigningKey, plc }, { onCleanup }) => {
      const plcRotationKey = await Secp256k1Keypair.create()
      const pds = await TestPds.create({
        didPlcUrl: plc.url,
        bskyAppViewUrl: undefined,
        bskyAppViewDid: undefined,
        serviceDid: 'did:example:pds',
        entrywayUrl: 'https://entryway.invalid',
        entrywayDid: ENTRYWAY_DID,
        entrywayJwtVerifyKeyK256PublicKeyHex: jwtSigningKey.publicKeyStr('hex'),
        entrywayPlcRotationKey: plcRotationKey.did(),
      })
      onCleanup(() => pds.close())
      return pds
    },
  )
  .extend('relay', { scope: 'file' }, ({ pds, written }) => {
    const relayToken = async (
      clientIp: string,
      keypair: Keypair,
    ): Promise<string> => {
      const b64 = (obj: Record<string, unknown>) =>
        Buffer.from(JSON.stringify(obj)).toString('base64url')
      const iat = Math.floor(Date.now() / 1000)
      const toSign = `${b64({ alg: 'ES256K', typ: 'JWT' })}.${b64({
        iss: ENTRYWAY_DID,
        aud: pds.ctx.cfg.service.did,
        client_ip: clientIp,
        iat,
        exp: iat + 60,
      })}`
      const sig = await keypair.sign(Buffer.from(toSign, 'utf8'))
      return `${toSign}.${Buffer.from(sig).toString('base64url')}`
    }

    const describeServer = (headers: Record<string, string>) =>
      fetch(
        new URL(
          '/xrpc/com.atproto.server.describeServer',
          `http://127.0.0.1:${pds.port}`,
        ),
        { headers },
      )

    // Log lines are written asynchronously, after the response.
    const readLogsUntil = async (predicate: (logs: string) => boolean) => {
      for (let i = 0; i < 50; i++) {
        const logs = written.join('')
        if (predicate(logs)) return logs
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      throw new Error('expected log lines were not written')
    }

    return { relayToken, describeServer, readLogsUntil }
  })

describe('entryway relay logging', () => {
  it('logs neither relay tokens nor client addresses.', async ({
    jwtSigningKey,
    otherKey,
    relay: { relayToken, describeServer, readLogsUntil },
  }) => {
    const valid = await relayToken('198.51.100.91', jwtSigningKey)
    const invalid = await relayToken('198.51.100.92', otherKey)

    expect((await describeServer({ 'x-entryway-relay': valid })).status).toBe(
      200,
    )
    expect((await describeServer({ 'x-entryway-relay': invalid })).status).toBe(
      200,
    )

    // one access log line per request
    const logs = await readLogsUntil(
      (logs) =>
        logs.split('/xrpc/com.atproto.server.describeServer').length > 2,
    )

    expect(logs.split('"x-entryway-relay":"***"')).toHaveLength(3)
    expect(logs).toContain('"reason":"ERR_JWS_SIGNATURE_VERIFICATION_FAILED"')
    for (const token of [valid, invalid]) {
      const [, payload, signature] = token.split('.')
      expect(logs).not.toContain(payload)
      expect(logs).not.toContain(signature)
    }
    expect(logs).not.toContain('198.51.100.91')
    expect(logs).not.toContain('198.51.100.92')
  })
})
