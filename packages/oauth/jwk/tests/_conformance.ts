// The conformance suite of a platform backend (JwkPlatform). Each backend runs
// it from its own tests/conformance.test.ts, with the algorithms it supports
// on the running Node written out, never computed from its own probes:
//
//   import { describeJwsBackendConformance } from '../../jwk/tests/_conformance.js'
//
// It imports '@atproto/jwk' by its own name, never ../src, so that the
// backend's keys and this suite share one copy of JwsKey and of the error
// classes. It must not import jose.
import { assert, describe, expect, it, test } from 'vitest'
import {
  JWS_ALGORITHMS,
  JWS_ALGORITHM_INFO,
  type Jwk,
  JwkError,
  type JwkPlatform,
  JwkUnsupportedError,
  type Jwks,
  type JwsAlgorithm,
  JwsAlgorithmNotAllowedError,
  type JwsHashAlgorithm,
  JwsInvalidError,
  JwsKey,
  JwsSignatureError,
  JwsUnsupportedError,
  type ParsedCompactJws,
  base64urlDecode,
  base64urlEncode,
  decodeJwtHeaderUnverified,
  decodeJwtUnverified,
  isSymmetricJwsAlgorithm,
  jwsAlgorithmsForJwk,
  verifyJwtWithEmbeddedJwk,
  verifyJwtWithJwks,
} from '@atproto/jwk'
import rfc7515 from './vectors/rfc/rfc7515-appendix-a.json' with { type: 'json' }
import rfc8037 from './vectors/rfc/rfc8037-appendix-a.json' with { type: 'json' }
import rfc9964 from './vectors/rfc/rfc9964-appendix-a1.json' with { type: 'json' }
import wycheproof from './vectors/wycheproof/ecdsa_secp256k1_sha256_p1363_test.json' with { type: 'json' }

const VERIFY = { typ: null, audience: null } as const
const ISSUER = 'https://issuer.example'
const DPOP_TYP = 'dpop+jwt'

const nowS = () => Math.floor(Date.now() / 1e3)
const claims = () => ({ iss: ISSUER, exp: nowS() + 60 })
const dpopClaims = () => ({
  iat: nowS(),
  jti: 'jti',
  htm: 'POST',
  htu: `${ISSUER}/token`,
})

/** A known-answer vector: a compact JWS and the key that signed it */
type KnownAnswer = {
  note: string
  alg: JwsAlgorithm
  /** Private, or an HMAC secret */
  jwk: Jwk
  jws: string
  /** The JWS Payload is a JWT Claims Set with an "exp" */
  claims: boolean
  /** SHA-256 JWK Thumbprint (RFC 7638) */
  thumbprint?: string
}

const KNOWN_ANSWERS: readonly {
  name: string
  /** The algorithms each of which must have a vector */
  algs: readonly JwsAlgorithm[]
  rows: readonly KnownAnswer[]
}[] = [
  {
    name: 'RFC 7515 Appendix A',
    algs: ['HS256', 'RS256', 'ES256'],
    rows: rfc7515.map((v) => ({
      note: `${v.section} (${v.alg})`,
      alg: v.alg as JwsAlgorithm,
      jwk: v.jwk as Jwk,
      jws: v.jws,
      claims: true,
    })),
  },
  {
    name: 'RFC 8037 Appendix A',
    algs: ['EdDSA'],
    rows: rfc8037.map((v) => ({
      note: `${v.section} (${v.alg})`,
      alg: v.alg as JwsAlgorithm,
      jwk: v.jwk as Jwk,
      jws: v.jws,
      claims: false,
      thumbprint: v.jwk_thumbprint_sha256,
    })),
  },
  {
    name: 'RFC 9964 Appendix A.1',
    algs: ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
    rows: rfc9964.map((v) => ({
      note: v.jwk.alg,
      alg: v.jwk.alg as JwsAlgorithm,
      jwk: v.jwk as Jwk,
      jws: v.jws,
      claims: false,
      // RFC 9964 uses the thumbprint as "kid"
      thumbprint: v.jwk.kid,
    })),
  },
]

// The public key comes from the coordinates, as some groups have no
// "publicKeyJwk" (it matches the others').
const WYCHEPROOF_ROWS = wycheproof.testGroups.flatMap((group) => {
  const jwk = {
    kty: 'EC',
    crv: 'secp256k1',
    x: base64urlEncode(fixedSize(hex(group.publicKey.wx), 32)),
    y: base64urlEncode(fixedSize(hex(group.publicKey.wy), 32)),
  } as Jwk
  return group.tests.map((t) => ({
    note: `tcId ${t.tcId}: ${t.comment}`,
    jwk,
    msg: t.msg,
    sig: t.sig,
    result: t.result as 'valid' | 'invalid' | 'acceptable',
  }))
})

// FIPS 180-4 examples
const DIGESTS: readonly { hash: JwsHashAlgorithm; hex: string }[] = [
  {
    hash: 'sha256',
    hex: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  },
  {
    hash: 'sha384',
    hex: 'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7',
  },
  {
    hash: 'sha512',
    hex: 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
  },
]

const SECP256K1_N = BigInt(
  '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
)

/**
 * Runs the conformance suite on `platform`, which must support exactly the
 * `expected` algorithms on the running Node.
 */
export function describeJwsBackendConformance(
  name: string,
  platform: JwkPlatform,
  expected: readonly JwsAlgorithm[],
): void {
  const supported = new Set<string>(expected)
  const asymmetric = expected.filter((alg) => !isSymmetricJwsAlgorithm(alg))
  const symmetric = expected.filter((alg) => isSymmetricJwsAlgorithm(alg))
  const unsupported = JWS_ALGORITHMS.filter((alg) => !supported.has(alg))

  // One key per algorithm for the whole suite, generated on first use
  const keys = new Map<JwsAlgorithm, Promise<JwsKey>>()
  const keyFor = (alg: JwsAlgorithm): Promise<JwsKey> => {
    let key = keys.get(alg)
    if (!key) {
      key = platform.generateKey([alg], { kid: `conformance-${alg}` })
      keys.set(alg, key)
    }
    return key
  }

  describe(name, () => {
    it('supports exactly the expected algorithms', () => {
      const algs = platform.getSupportedAlgorithms()
      expect(new Set(algs)).toEqual(supported)
      expect(algs).toHaveLength(supported.size)
    })

    describe('known-answer vectors', () => {
      for (const group of KNOWN_ANSWERS) {
        const algs = group.algs.filter((alg) => supported.has(alg))
        const rows = group.rows.filter((row) => supported.has(row.alg))

        describe.skipIf(algs.length === 0)(group.name, () => {
          it('has a vector for each expected algorithm it covers', () => {
            for (const alg of algs) {
              expect(rows.map((row) => row.alg)).toContain(alg)
            }
          })

          test.each(rows)('$note', async (row) => {
            const key = await platform.importKey(row.jwk)
            assert(key instanceof JwsKey)
            expect(key.algorithms).toContain(row.alg)

            const jws = parseTrusted(row.jws)
            await expect(key.verifyJws(jws)).resolves.toBe(true)
            await expect(key.verifyJws(flipBit(jws))).resolves.toBe(false)

            if (!isSymmetricJwsAlgorithm(row.alg)) {
              const publicKey = await platform.importPublicJwk(key.bareJwk, {
                alg: row.alg,
              })
              await expect(publicKey.verifyJws(jws)).resolves.toBe(true)
            }

            if (row.claims) {
              const { payload } = decodeJwtUnverified(row.jws)
              const currentDate = new Date(((payload.exp as number) - 1) * 1e3)
              const result = await key.verifyJwt(row.jws, {
                ...VERIFY,
                currentDate,
              })
              expect(result.payload).toEqual(payload)
            }

            if (row.thumbprint !== undefined) {
              await expect(key.deriveJwkThumbprint()).resolves.toBe(
                row.thumbprint,
              )
            }
          })

          test.each(rows)(
            '$note, with "key_ops" verify: verifies, never signs',
            async (row) => {
              const key = await platform.importKey({
                ...row.jwk,
                key_ops: ['verify'],
              } as Jwk)
              await expect(key.verifyJws(parseTrusted(row.jws))).resolves.toBe(
                true,
              )
              await expect(
                key.createJwt({ alg: row.alg }, claims()),
              ).rejects.toBeInstanceOf(JwkError)
            },
          )
        })
      }

      describe.skipIf(!supported.has('ES256K'))(
        'Wycheproof ecdsa_secp256k1_sha256_p1363_test',
        () => {
          it('has every vector', () => {
            expect(WYCHEPROOF_ROWS).toHaveLength(wycheproof.numberOfTests)
          })

          test.each(WYCHEPROOF_ROWS)('$note', async (row) => {
            const key = await platform.importPublicJwk(row.jwk, {
              alg: 'ES256K',
            })
            const verified = await key.verifyJws(
              rawJws('ES256K', hex(row.msg), hex(row.sig)),
            )
            if (row.result !== 'acceptable') {
              expect(verified).toBe(row.result === 'valid')
            }
          })
        },
      )
    })

    describe('round trips', () => {
      test.each(expected)('%s', async (alg) => {
        const key = await keyFor(alg)
        assert(key instanceof JwsKey)
        expect(key.kid).toBe(`conformance-${alg}`)
        expect(key.isPrivate).toBe(true)
        expect(key.algorithms).toContain(alg)

        const payload = claims()
        const token = await key.createJwt({ alg, typ: 'JWT' }, payload)
        expect(decodeJwtHeaderUnverified(token)).toEqual({
          alg,
          typ: 'JWT',
          kid: key.kid,
        })
        expect(signatureOf(token)).toHaveLength(signatureLength(key, alg))
        await expect(key.verifyJwt(token, VERIFY)).resolves.toMatchObject({
          payload,
        })

        const tampered = signatureOf(token)
        tampered[0] ^= 1
        await expect(
          key.verifyJwt(withSignature(token, tampered), VERIFY),
        ).rejects.toBeInstanceOf(JwsSignatureError)

        // Not for keys that cannot be exported (WebCrypto)
        if (key.privateJwk !== undefined) {
          const copy = await platform.importKey(key.privateJwk)
          assert(copy instanceof JwsKey)
          await expect(copy.verifyJwt(token, VERIFY)).resolves.toBeDefined()
          const other = await copy.createJwt({ alg }, payload)
          await expect(key.verifyJwt(other, VERIFY)).resolves.toBeDefined()
        }
      })

      test.each(asymmetric)('%s, with the public key', async (alg) => {
        const key = await keyFor(alg)
        const token = await key.createJwt({ alg }, claims())

        const publicKey = await platform.importPublicJwk(key.publicJwk, {
          alg,
        })
        assert(publicKey instanceof JwsKey)
        expect(publicKey.isPrivate).toBe(false)
        expect(publicKey.privateJwk).toBeUndefined()
        await expect(publicKey.verifyJwt(token, VERIFY)).resolves.toBeDefined()
        await expect(
          publicKey.createJwt({ alg }, claims()),
        ).rejects.toBeInstanceOf(JwkError)

        const jkt = await key.deriveJwkThumbprint()
        await expect(publicKey.deriveJwkThumbprint()).resolves.toBe(jkt)
        for (const [hash, length] of [
          ['sha256', 43],
          ['sha384', 64],
          ['sha512', 86],
        ] as const) {
          const thumbprint = await key.deriveJwkThumbprint(hash)
          expect(thumbprint).toHaveLength(length)
          await expect(publicKey.deriveJwkThumbprint(hash)).resolves.toBe(
            thumbprint,
          )
        }

        const proof = await key.createJwt(
          { alg, typ: DPOP_TYP, jwk: key.bareJwk },
          dpopClaims(),
        )
        const embedded = await verifyJwtWithEmbeddedJwk(proof, {
          platform,
          algorithms: [alg],
          typ: DPOP_TYP,
          maxTokenAge: 60,
        })
        expect(embedded.jkt).toBe(jkt)

        const jwks = { keys: [key.publicJwk] } as Jwks
        const result = await verifyJwtWithJwks(token, jwks, {
          ...VERIFY,
          platform,
          algorithms: [alg],
        })
        expect(result.key.kid).toBe(key.kid)
      })

      test.skipIf(!supported.has('ES256K'))(
        'ES256K signatures are low-S',
        async () => {
          const key = await keyFor('ES256K')
          for (let i = 0; i < 16; i++) {
            const token = await key.createJwt({ alg: 'ES256K' }, claims())
            const s = toBigInt(signatureOf(token).subarray(32))
            expect(s <= SECP256K1_N >> BigInt(1)).toBe(true)
          }
        },
      )
    })

    describe('algorithm confusion', () => {
      test.each(expected)(
        'a %s key verifies no other algorithm',
        async (alg) => {
          const key = await keyFor(alg)
          const variants = [key]
          // The same key without "alg" (which AKP keys require)
          if (
            key.alg !== undefined &&
            key.privateJwk !== undefined &&
            key.jwk.kty !== 'AKP'
          ) {
            const { alg: _, ...jwk } = key.privateJwk
            variants.push(await platform.importKey(jwk as Jwk))
          }

          for (const variant of variants) {
            for (const other of [...JWS_ALGORITHMS, 'none']) {
              if ((variant.algorithms as readonly string[]).includes(other)) {
                continue
              }
              await expect(
                variant.verifyJwt(forgedToken(other), VERIFY),
                other,
              ).rejects.toBeInstanceOf(
                other === 'none'
                  ? JwsUnsupportedError
                  : JwsAlgorithmNotAllowedError,
              )
              await expect(
                variant.verifyJws(rawJws(other, ascii('input'), filled(other))),
                other,
              ).rejects.toBeInstanceOf(JwsAlgorithmNotAllowedError)
            }
          }
        },
      )

      test.each(asymmetric)(
        'a %s public key is never imported for another algorithm',
        async (alg) => {
          const { bareJwk } = await keyFor(alg)
          const allowed = jwsAlgorithmsForJwk(bareJwk!)
          for (const other of JWS_ALGORITHMS) {
            if (allowed.includes(other)) continue
            await expect(
              attempt(() => platform.importPublicJwk(bareJwk, { alg: other })),
              other,
            ).rejects.toBeInstanceOf(JwkError)
          }
        },
      )

      test.each(asymmetric)(
        'a %s public key is never imported with a private member',
        async (alg) => {
          const { bareJwk } = await keyFor(alg)
          for (const member of PRIVATE_MEMBERS) {
            const jwk = { ...bareJwk, [member]: base64urlEncode(filled(alg)) }
            await expect(
              attempt(() => platform.importPublicJwk(jwk, { alg })),
              member,
            ).rejects.toBeInstanceOf(JwkError)

            const proof = compactJws(
              { alg, typ: DPOP_TYP, jwk },
              dpopClaims(),
              filled(alg),
            )
            await expect(
              verifyJwtWithEmbeddedJwk(proof, {
                platform,
                algorithms: asymmetric,
                typ: DPOP_TYP,
                maxTokenAge: 60,
              }),
              member,
            ).rejects.toSatisfy((err) => {
              assert(err instanceof JwsInvalidError)
              expect(err.cause).toBeInstanceOf(JwkError)
              return true
            })
          }
        },
      )

      test.each(supported.has('HS256') ? asymmetric : [])(
        'an HS256 token keyed with a %s public key is rejected',
        async (alg) => {
          const key = await keyFor(alg)
          const secret = await platform.importKey({
            kty: 'oct',
            k: base64urlEncode(ascii(JSON.stringify(key.bareJwk))),
            alg: 'HS256',
          })

          const token = await secret.createJwt({ alg: 'HS256' }, claims())
          await expect(key.verifyJwt(token, VERIFY)).rejects.toBeInstanceOf(
            JwsAlgorithmNotAllowedError,
          )

          const proof = await secret.createJwt(
            { alg: 'HS256', typ: DPOP_TYP, jwk: key.bareJwk },
            dpopClaims(),
          )
          await expect(
            verifyJwtWithEmbeddedJwk(proof, {
              platform,
              algorithms: asymmetric,
              typ: DPOP_TYP,
              maxTokenAge: 60,
            }),
          ).rejects.toBeInstanceOf(JwsAlgorithmNotAllowedError)
        },
      )

      test.each([
        { note: 'Ed448', crv: 'Ed448', size: 57 },
        { note: 'X25519', crv: 'X25519', size: 32 },
        { note: 'X448', crv: 'X448', size: 56 },
      ])('an $note key is never imported', async ({ crv, size }) => {
        const jwk = { kty: 'OKP', crv, x: b64u(size) }
        for (const alg of [undefined, 'EdDSA', 'Ed25519'] as const) {
          await expect(
            attempt(() => platform.importPublicJwk(jwk, { alg })),
          ).rejects.toBeInstanceOf(JwkError)
          await expect(
            attempt(() =>
              platform.importKey({ ...jwk, d: b64u(size) } as Jwk, { alg }),
            ),
          ).rejects.toBeInstanceOf(JwkError)
        }
      })
    })

    describe('malformed signatures', () => {
      test.each(expected)('%s', async (alg) => {
        const key = await keyFor(alg)
        const token = await key.createJwt({ alg }, claims())
        const jws = parseTrusted(token)
        const { length } = jws.signature

        // An empty signature segment is a syntax error, before any key
        await expect(
          key.verifyJwt(withSignature(token, new Uint8Array(0)), VERIFY),
        ).rejects.toBeInstanceOf(JwsInvalidError)

        for (const [note, signature] of [
          ['empty', new Uint8Array(0)],
          ['one byte short', jws.signature.slice(1)],
          ['one byte long', concat(jws.signature, new Uint8Array(1))],
          ['zeros', new Uint8Array(length)],
          ['0xff bytes', new Uint8Array(length).fill(0xff)],
        ] as const) {
          await expect(
            key.verifyJws({ ...jws, signature }),
            note,
          ).resolves.toBe(false)
          if (signature.length > 0) {
            await expect(
              key.verifyJwt(withSignature(token, signature), VERIFY),
              note,
            ).rejects.toBeInstanceOf(JwsSignatureError)
          }
        }
      })
    })

    describe('errors', () => {
      test.each([
        { note: 'a string that is not JSON', input: '{' },
        { note: 'JSON that is not an object', input: '[]' },
        { note: 'null', input: null },
        { note: 'a number', input: 42 },
        { note: 'an unknown "kty"', input: { kty: 'XYZ', k: b64u(32) } },
        {
          note: 'a P-256 key with a short "x"',
          input: { ...syntheticJwk('ES256'), x: b64u(31) },
        },
        {
          note: 'a padded member',
          input: { ...syntheticJwk('ES256'), d: `${b64u(32)}=` },
        },
        {
          note: 'a P-256 key bound to ES384',
          input: { ...syntheticJwk('ES256'), alg: 'ES384' },
        },
        {
          note: 'an RSA key with e = 3',
          input: { ...syntheticJwk('RS256'), e: 'Aw' },
        },
        {
          note: 'an RSA key of 1024 bits',
          input: {
            ...syntheticJwk('RS256'),
            n: base64urlEncode(rsaModulus(1024)),
          },
        },
        {
          note: 'a public key for encryption',
          input: { ...publicPart(syntheticJwk('ES256')), use: 'enc' },
        },
        {
          note: 'a private key for encryption',
          input: { ...syntheticJwk('ES256'), key_ops: ['encrypt'] },
        },
      ])('importKey rejects $note with a JwkError', async ({ input }) => {
        await expect(
          attempt(() => platform.importKey(input as Jwk)),
        ).rejects.toBeInstanceOf(JwkError)
      })

      test.each([
        { note: 'null', input: null },
        { note: 'a string', input: '{}' },
        { note: 'an HMAC secret', input: { kty: 'oct', k: b64u(32) } },
        { note: 'a private key', input: syntheticJwk('ES256') },
        {
          note: 'a key with a null private member',
          input: { ...publicPart(syntheticJwk('ES256')), d: null },
        },
      ])('importPublicJwk rejects $note with a JwkError', async ({ input }) => {
        await expect(
          attempt(() => platform.importPublicJwk(input, { alg: 'ES256' })),
        ).rejects.toBeInstanceOf(JwkError)
      })

      test.each(symmetric)(
        'importKey rejects a %s secret shorter than the hash',
        async (alg) => {
          const min = JWS_ALGORITHM_INFO[alg].minSecretLength!
          const short = { kty: 'oct', k: b64u(min - 1) } as Jwk
          await expect(
            attempt(() => platform.importKey({ ...short, alg } as Jwk)),
          ).rejects.toBeInstanceOf(JwkError)
          await expect(
            attempt(() => platform.importKey(short, { alg })),
          ).rejects.toBeInstanceOf(JwkError)
          await expect(
            attempt(() =>
              platform.importKey({ kty: 'oct', k: b64u(min) }, { alg }),
            ),
          ).resolves.toBeInstanceOf(JwsKey)
        },
      )

      test.each(unsupported)(
        'an unsupported %s key gives JwkUnsupportedError',
        async (alg) => {
          const jwk = syntheticJwk(alg)
          await expect(
            attempt(() => platform.importKey(jwk, { alg })),
          ).rejects.toBeInstanceOf(JwkUnsupportedError)
          if (!isSymmetricJwsAlgorithm(alg)) {
            await expect(
              attempt(() => platform.importPublicJwk(publicPart(jwk), { alg })),
            ).rejects.toBeInstanceOf(JwkUnsupportedError)
          }
          await expect(platform.generateKey([alg])).rejects.toBeInstanceOf(
            JwkUnsupportedError,
          )
        },
      )

      test.each(
        asymmetric.filter((alg) => JWS_ALGORITHM_INFO[alg].family === 'ecdsa'),
      )('a %s public key off the curve verifies nothing', async (alg) => {
        const jwk = publicPart(syntheticJwk(alg))
        let key: JwsKey
        try {
          key = await platform.importPublicJwk(jwk, { alg })
        } catch (err) {
          // Not unsupported: the algorithm is
          expect(err).toBeInstanceOf(JwkError)
          expect(err).not.toBeInstanceOf(JwkUnsupportedError)
          return
        }
        const jws = rawJws(alg, ascii('input'), filled(alg))
        await attempt(() => key.verifyJws(jws)).then(
          (verified) => expect(verified).toBe(false),
          (err) => expect(err).toBeInstanceOf(JwkError),
        )
      })

      it('generateKey gives JwkUnsupportedError without a supported algorithm', async () => {
        for (const algs of [[], ['none'], ['XYZ', 'none'], unsupported]) {
          await expect(platform.generateKey(algs)).rejects.toBeInstanceOf(
            JwkUnsupportedError,
          )
        }
      })

      it('generateKey uses the first supported algorithm', async () => {
        const [alg] = expected
        const { kty } = JWS_ALGORITHM_INFO[alg]
        const others = expected.filter((a) => JWS_ALGORITHM_INFO[a].kty !== kty)
        const key = await platform.generateKey([
          'none',
          ...unsupported,
          alg,
          ...others,
        ])
        expect(key.jwk.kty).toBe(kty)
        expect(key.algorithms).toContain(alg)
      })

      test.each(DIGESTS)('digest $hash', async ({ hash, hex: digest }) => {
        const bytes = await platform.digest(hash, ascii('abc'))
        assert(bytes instanceof Uint8Array)
        expect(toHex(bytes)).toBe(digest)
      })
    })
  })
}

// Every IANA "Private" JWK parameter (RFC 7517 §9.2, RFC 7518 §6, RFC 9964)
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k', 'priv']

/** A private JWK for `alg` with canonical members of the exact lengths */
function syntheticJwk(alg: JwsAlgorithm): Jwk {
  const info = JWS_ALGORITHM_INFO[alg]
  const extra = { alg }
  switch (info.family) {
    case 'hmac':
      return { kty: 'oct', k: b64u(info.minSecretLength!), ...extra } as Jwk
    case 'rsa-pkcs1':
    case 'rsa-pss':
      return {
        kty: 'RSA',
        n: base64urlEncode(rsaModulus(2048)),
        e: 'AQAB',
        d: b64u(256),
        p: b64u(128),
        q: b64u(128),
        dp: b64u(128),
        dq: b64u(128),
        qi: b64u(128),
        ...extra,
      } as Jwk
    case 'ecdsa': {
      const size = alg === 'ES384' ? 48 : alg === 'ES512' ? 66 : 32
      return {
        kty: 'EC',
        crv: info.crv,
        x: b64u(size),
        y: b64u(size),
        d: b64u(size),
        ...extra,
      } as Jwk
    }
    case 'eddsa':
      return {
        kty: 'OKP',
        crv: 'Ed25519',
        x: b64u(32),
        d: b64u(32),
        ...extra,
      } as Jwk
    case 'ml-dsa':
      return {
        kty: 'AKP',
        pub: b64u(info.publicKeyLength!),
        priv: b64u(32),
        ...extra,
      } as Jwk
  }
}

function publicPart(jwk: Jwk): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(jwk).filter(([name]) => !PRIVATE_MEMBERS.includes(name)),
  )
}

/** A modulus of exactly `bits` bits (not a product of two primes) */
function rsaModulus(bits: number): Uint8Array {
  const bytes = new Uint8Array(bits / 8).fill(0x5a)
  bytes[0] = 0x80
  return bytes
}

/** Splits a compact JWS we trust (a vector, or one of our own tokens) */
function parseTrusted(token: string): ParsedCompactJws {
  const [header, payload, signature] = token.split('.')
  return {
    header: decodeJwtHeaderUnverified(token),
    payloadB64: payload,
    signingInput: ascii(`${header}.${payload}`),
    signature: base64urlDecode(signature)!,
  }
}

/** A parsed JWS over arbitrary bytes */
function rawJws(
  alg: string,
  signingInput: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
): ParsedCompactJws {
  return {
    header: Object.freeze({ alg }),
    payloadB64: '',
    signingInput,
    signature,
  }
}

function flipBit(jws: ParsedCompactJws): ParsedCompactJws {
  const signature = jws.signature.slice()
  signature[signature.length - 1] ^= 1
  return { ...jws, signature }
}

/** A token signed by no key, with a signature of the length `alg` has */
function forgedToken(alg: string): string {
  return compactJws({ alg }, claims(), filled(alg))
}

function compactJws(
  header: object,
  payload: object,
  signature: Uint8Array,
): string {
  const encode = (value: object) =>
    base64urlEncode(ascii(JSON.stringify(value)))
  return `${encode(header)}.${encode(payload)}.${base64urlEncode(signature)}`
}

/** Non-zero bytes of the signature length of `alg` (RSA: 2048 bits) */
function filled(alg: string): Uint8Array<ArrayBuffer> {
  const info = (
    JWS_ALGORITHM_INFO as Record<string, { signatureLength?: number }>
  )[alg]
  return new Uint8Array(info?.signatureLength ?? 256).fill(1)
}

function signatureLength(key: JwsKey, alg: JwsAlgorithm): number {
  const { n } = key.jwk as { n?: string }
  return JWS_ALGORITHM_INFO[alg].signatureLength ?? base64urlDecode(n!)!.length
}

function signatureOf(token: string): Uint8Array<ArrayBuffer> {
  return base64urlDecode(token.slice(token.lastIndexOf('.') + 1))!
}

function withSignature(token: string, signature: Uint8Array): string {
  return `${token.slice(0, token.lastIndexOf('.'))}.${base64urlEncode(signature)}`
}

/** Calls `fn`, turning a synchronous throw into a rejection */
async function attempt<T>(fn: () => T | PromiseLike<T>): Promise<T> {
  return fn()
}

function b64u(length: number): string {
  return base64urlEncode(new Uint8Array(length).fill(1))
}

function ascii(value: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(value) as Uint8Array<ArrayBuffer>
}

function hex(value: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(value.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(value.slice(2 * i, 2 * i + 2), 16)
  }
  return bytes
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** A big-endian integer, as exactly `size` bytes */
function fixedSize(bytes: Uint8Array, size: number): Uint8Array {
  const result = new Uint8Array(size)
  const value = bytes.subarray(Math.max(0, bytes.length - size))
  result.set(value, size - value.length)
  return result
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(a.length + b.length)
  result.set(a)
  result.set(b, a.length)
  return result
}

function toBigInt(bytes: Uint8Array): bigint {
  return BigInt(`0x${toHex(bytes) || '0'}`)
}
