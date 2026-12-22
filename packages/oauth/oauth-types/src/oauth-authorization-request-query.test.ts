import { describe, expect, expectTypeOf, it, test } from 'vitest'
import type { z } from 'zod'
import type { OAuthAuthorizationRequestJar } from './oauth-authorization-request-jar.js'
import type { OAuthAuthorizationRequestParameters } from './oauth-authorization-request-parameters.js'
import {
  type OAuthAuthorizationRequestQuery,
  oauthAuthorizationRequestQuerySchema,
} from './oauth-authorization-request-query.js'
import type { OAuthAuthorizationRequestUri } from './oauth-authorization-request-uri.js'
import type { OAuthClientId } from './oauth-client-id.js'

const client_id = 'https://client.example/client-metadata.json'
const request_uri = 'urn:ietf:params:oauth:request_uri:req-0123456789abcdef'
const request = `eyJhbGciOiJFUzI1NiJ9.eyJpc3MiOiJ4In0.${'A'.repeat(86)}`
const parameters = {
  client_id,
  response_type: 'code',
  redirect_uri: 'https://client.example/callback',
  scope: 'atproto',
  state: 'state',
  code_challenge: 'A'.repeat(43),
  code_challenge_method: 'S256',
} as const

const parse = (input: unknown) =>
  oauthAuthorizationRequestQuerySchema.safeParse(input)

const messages = (issues: z.core.$ZodIssue[] = []): string[] =>
  issues.flatMap((issue) =>
    issue.code === 'invalid_union'
      ? issue.errors.flatMap(messages)
      : [issue.message],
  )

describe('oauthAuthorizationRequestQuerySchema', () => {
  describe('variants', () => {
    it('parses a pushed authorization request reference', () => {
      expect(parse({ client_id, request_uri }).data).toStrictEqual({
        client_id,
        request_uri,
      })
    })

    it('parses a request object', () => {
      expect(parse({ client_id, request }).data).toStrictEqual({
        client_id,
        request,
      })
    })

    it('parses plain authorization request parameters', () => {
      expect(parse(parameters).data).toStrictEqual(parameters)
    })

    it('strips unknown parameters', () => {
      // e.g. the "redirect-test" parameter added by the provider's iOS cookie
      // test redirect
      const extra = { 'redirect-test': '1' }

      expect(parse({ client_id, request_uri, ...extra }).data).toStrictEqual({
        client_id,
        request_uri,
      })
      expect(parse({ ...parameters, ...extra }).data).toStrictEqual(parameters)
    })

    it('requires a client_id', () => {
      const { client_id: _, ...rest } = parameters

      expect(parse({ request_uri }).success).toBe(false)
      expect(parse({ request }).success).toBe(false)
      expect(parse(rest).success).toBe(false)
    })
  })

  describe('discrimination', () => {
    it('treats any query carrying a request_uri as a pushed authorization request reference', () => {
      expect(parse({ ...parameters, request_uri }).data).toStrictEqual({
        client_id,
        request_uri,
      })
    })

    it('treats any query carrying a request (and no request_uri) as a request object', () => {
      expect(parse({ ...parameters, request }).data).toStrictEqual({
        client_id,
        request,
      })
    })

    test.each([
      { note: 'alone', input: { client_id, request_uri, request } },
      {
        note: 'along with other parameters',
        input: { ...parameters, request_uri, request },
      },
    ])(
      'rejects queries carrying both a request_uri and a request ($note)',
      ({ input }) => {
        const result = parse(input)
        expect(result.success).toBe(false)
        expect(messages(result.error?.issues)).toContain(
          '"request" and "request_uri" are mutually exclusive',
        )
      },
    )

    it('does not fall back to plain parameters when the request_uri is invalid', () => {
      expect(parse({ ...parameters, request_uri: '' }).success).toBe(false)
    })

    it('does not fall back to plain parameters when the request is invalid', () => {
      expect(parse({ ...parameters, request: 'not-a-jwt' }).success).toBe(false)
    })

    it('ignores, and removes, explicitly undefined request_uri and request', () => {
      const plain = parse({
        ...parameters,
        request_uri: undefined,
        request: undefined,
      })
      expect(plain.data).toStrictEqual(parameters)
      expect(plain.data && 'request_uri' in plain.data).toBe(false)
      expect(plain.data && 'request' in plain.data).toBe(false)

      const jar = parse({ client_id, request_uri: undefined, request })
      expect(jar.data).toStrictEqual({ client_id, request })
      expect(jar.data && 'request_uri' in jar.data).toBe(false)

      const par = parse({ client_id, request_uri, request: undefined })
      expect(par.data).toStrictEqual({ client_id, request_uri })
      expect(par.data && 'request' in par.data).toBe(false)
    })
  })

  describe('typing', () => {
    type Input = z.input<typeof oauthAuthorizationRequestQuerySchema>

    it('types the input variants as mutually exclusive', () => {
      expectTypeOf({ client_id, request_uri }).toExtend<Input>()
      expectTypeOf({ client_id, request }).toExtend<Input>()
      expectTypeOf(parameters).toExtend<Input>()

      // Other parameters are allowed (and ignored) along with either
      expectTypeOf({ ...parameters, request_uri }).toExtend<Input>()
      expectTypeOf({ ...parameters, request }).toExtend<Input>()

      expectTypeOf({ client_id, request_uri, request }).not.toExtend<Input>()
      expectTypeOf({
        ...parameters,
        request_uri,
        request,
      }).not.toExtend<Input>()
    })

    it('allows discriminating the output variants with the "in" operator', () => {
      type Base = { client_id: OAuthClientId }

      const query = {} as OAuthAuthorizationRequestQuery

      if ('request_uri' in query) {
        expectTypeOf(query).toEqualTypeOf<Base & OAuthAuthorizationRequestUri>()
      } else if ('request' in query) {
        expectTypeOf(query).toEqualTypeOf<Base & OAuthAuthorizationRequestJar>()
      } else {
        expectTypeOf(query).toEqualTypeOf<
          Base & OAuthAuthorizationRequestParameters
        >()
      }
    })
  })
})
