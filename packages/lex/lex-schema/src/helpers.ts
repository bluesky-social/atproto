import type { LexErrorData } from '@atproto/lex-data'
import {
  type AtIdentifierString,
  type InferOutput,
  type NsidString,
  type RecordKeyValue,
  type Restricted,
  type Schema,
  assertAtIdentifierString,
  assertStringFormat,
} from './core.js'
import {
  type InferPayloadBodyInput,
  type InferPayloadBodyOutput,
  type InferPayloadEncoding,
  type InferPayloadInput,
  type InferPayloadOutput,
  type InferRecordKey,
  type Procedure,
  type Query,
  type RecordSchema,
  type Subscription,
  object,
  optional,
  regexp,
  string,
} from './schema.js'

export type Main<T> = T | { main: T }

export function getMain<T extends object>(ns: Main<T>): T {
  return 'main' in ns ? ns.main : ns
}

/**
 * Every XRPC implementation should translate `application/json` and `text/*`
 * payloads into their native equivalent ({@link LexValue} or string). Binary
 * data payloads, however, can be represented differently depending on the
 * environment and use case (e.g. `Uint8Array`, `Blob`, `Buffer`,
 * `ReadableStream`, etc.). This type is a placeholder to represent binary data
 * when not explicitly provided.
 */
export type BinaryData = Restricted<'Binary data'>

/**
 * The URL query parameters of a method, **post-parse**: as the handler
 * receives them, with defaults applied.
 */
export type InferMethodParams<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
> =
  M extends Procedure<any, infer TParams, any, any, any>
    ? InferOutput<TParams>
    : M extends Query<any, infer TParams, any, any>
      ? InferOutput<TParams>
      : M extends Subscription<any, infer TParams, any, any>
        ? InferOutput<TParams>
        : never

/**
 * The request payload (encoding and body) of a procedure, **pre-parse**: as
 * the client writes it. Fields with defaults are optional.
 *
 * @see {@link InferParsedMethodInput} for the post-parse type
 */
export type InferMethodInput<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
  B = BinaryData,
> =
  M extends Procedure<any, any, infer TInput, any, any>
    ? InferPayloadInput<TInput, B>
    : undefined

/**
 * The request payload (encoding and body) of a procedure, **post-parse**: as
 * the handler receives it, with defaults applied.
 *
 * @see {@link InferMethodInput} for the pre-parse type
 */
export type InferParsedMethodInput<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
  B = BinaryData,
> =
  M extends Procedure<any, any, infer TInput, any, any>
    ? InferPayloadOutput<TInput, B>
    : undefined

/**
 * The request body of a procedure, **pre-parse**: as the client writes it.
 * Fields with defaults are optional.
 *
 * @see {@link InferParsedMethodInputBody} for the post-parse type
 */
export type InferMethodInputBody<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
  B = BinaryData,
> =
  M extends Procedure<any, any, infer TInput, any, any>
    ? InferPayloadBodyInput<TInput, B>
    : undefined

/**
 * The request body of a procedure, **post-parse**: as the handler receives
 * it, with defaults applied.
 *
 * @see {@link InferMethodInputBody} for the pre-parse type
 */
export type InferParsedMethodInputBody<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
  B = BinaryData,
> =
  M extends Procedure<any, any, infer TInput, any, any>
    ? InferPayloadBodyOutput<TInput, B>
    : undefined

export type InferMethodInputEncoding<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
> =
  M extends Procedure<any, any, infer TInput, any, any>
    ? InferPayloadEncoding<TInput>
    : undefined

/**
 * The response payload (encoding and body) of a query or procedure,
 * **pre-parse**: as the handler writes it. Fields with defaults are optional.
 *
 * @see {@link InferParsedMethodOutput} for the post-parse type
 */
export type InferMethodOutput<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
  B = BinaryData,
> =
  M extends Procedure<any, any, any, infer TOutput, any>
    ? InferPayloadInput<TOutput, B>
    : M extends Query<any, any, infer TOutput, any>
      ? InferPayloadInput<TOutput, B>
      : undefined

/**
 * The response payload (encoding and body) of a query or procedure,
 * **post-parse**: as the client receives it after validating the response,
 * with defaults applied.
 *
 * @see {@link InferMethodOutput} for the pre-parse type
 */
export type InferParsedMethodOutput<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
  B = BinaryData,
> =
  M extends Procedure<any, any, any, infer TOutput, any>
    ? InferPayloadOutput<TOutput, B>
    : M extends Query<any, any, infer TOutput, any>
      ? InferPayloadOutput<TOutput, B>
      : undefined

/**
 * The response body of a query or procedure, **pre-parse**: as the handler
 * writes it. Fields with defaults are optional.
 *
 * @see {@link InferParsedMethodOutputBody} for the post-parse type
 */
export type InferMethodOutputBody<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
  B = BinaryData,
> =
  M extends Procedure<any, any, any, infer TOutput, any>
    ? InferPayloadBodyInput<TOutput, B>
    : M extends Query<any, any, infer TOutput, any>
      ? InferPayloadBodyInput<TOutput, B>
      : undefined

/**
 * The response body of a query or procedure, **post-parse**: as the client
 * receives it after validating the response, with defaults applied.
 *
 * @see {@link InferMethodOutputBody} for the pre-parse type
 */
export type InferParsedMethodOutputBody<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
  B = BinaryData,
> =
  M extends Procedure<any, any, any, infer TOutput, any>
    ? InferPayloadBodyOutput<TOutput, B>
    : M extends Query<any, any, infer TOutput, any>
      ? InferPayloadBodyOutput<TOutput, B>
      : undefined

export type InferMethodOutputEncoding<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
> =
  M extends Procedure<any, any, any, infer TOutput, any>
    ? InferPayloadEncoding<TOutput>
    : M extends Query<any, any, infer TOutput, any>
      ? InferPayloadEncoding<TOutput>
      : undefined

/**
 * A subscription message, **post-parse**: as the client receives it, with
 * defaults applied.
 */
export type InferMethodMessage<
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
> =
  M extends Subscription<any, any, infer TMessage, any>
    ? InferOutput<TMessage>
    : undefined

export type InferMethodError<
  //
  M extends Procedure | Query | Subscription = Procedure | Query | Subscription,
> = M extends { errors: readonly (infer E extends string)[] } ? E : never

/**
 * @see {@link https://atproto.com/specs/xrpc#error-responses}
 */
export const lexErrorDataSchema: Schema<LexErrorData> = object({
  // type name of the error (generic ASCII constant, no whitespace)
  error: regexp(/^[\w_-]+$/, 'Expected ASCII constant with no whitespace'),
  // description of the error, appropriate for display to humans
  message: optional(string()),
})

/**
 * Helper function to construct AT Protocol URIs with compile-time & runtime
 * validation of their components. This function supports different use cases,
 * including constructing URIs from raw strings or from RecordSchema instances,
 * ensuring that the resulting URI adheres to the expected format.
 *
 * @throws {TypeError} If the arguments do not match the interface
 * @throws {Error} If AT-URI components are invalid
 *
 * @example
 * ```typescript
 * import { atUri } from '@atproto/lex'
 * import { app } from '#/lexicons/index.js'
 *
 * // Constructing a URI from raw components
 * const uri1 = atUri('did:example:123', 'app.bsky.feed.post', 'my-post')
 *
 * // Constructing a URI from a RecordSchema instance
 * const uri2 = atUri('did:example:123', app.bsky.feed.post, 'my-post')
 *
 * // Literal rkey can be omitted
 * const uri3 = atUri('did:example:123', app.bsky.actor.profile) // rkey 'self' is implied
 *
 * // Invalid URIs will throw errors
 * atUri('invalid authority', 'app.bsky.feed.post', 'my-post') // throws
 * atUri('did:example:123', 'invalid collection', 'my-post') // throws
 * atUri('did:example:123', 'app.bsky.feed.post', '..') // throws
 * ```
 */
export function atUri<const TAuthority extends AtIdentifierString>(
  authority: TAuthority,
): `at://${TAuthority}`
export function atUri<
  const TAuthority extends AtIdentifierString,
  const TCollection extends NsidString,
  const TRecordKey extends RecordKeyValue,
>(
  authority: TAuthority,
  nsid: TCollection,
  rkey: TRecordKey extends '..' | '.' ? never : TRecordKey,
): `at://${TAuthority}/${TCollection}/${TRecordKey}`
export function atUri<
  const TAuthority extends AtIdentifierString,
  const TRecord extends RecordSchema,
>(
  authority: TAuthority,
  record: TRecord['key'] extends `literal:${string}` ? Main<TRecord> : never,
): `at://${TAuthority}/${TRecord['$type']}/${InferRecordKey<TRecord>}`
export function atUri<
  const TAuthority extends AtIdentifierString,
  const TRecord extends RecordSchema,
  const TRecordKey extends InferRecordKey<TRecord>,
>(
  authority: TAuthority,
  record: Main<TRecord>,
  rkey: TRecordKey extends '..' | '.' ? never : TRecordKey,
): `at://${TAuthority}/${TRecord['$type']}/${TRecordKey}`
export function atUri(
  authority: AtIdentifierString,
  record?: string | Main<RecordSchema>,
  rkey?: string,
) {
  /**
   * @NOTE because we are encoding potentially untrusted input into a URI, we
   * validate the input against the AT Protocol constraints, ensuring that no
   * invalid URIs can be generated.
   */
  switch (typeof record) {
    case 'undefined': {
      assertAtIdentifierString(authority)
      return `at://${authority}`
    }

    case 'string': {
      if (!rkey) {
        throw new TypeError('Record key is required when record is a string')
      }
      assertAtIdentifierString(authority)
      assertStringFormat(record, 'nsid')
      assertStringFormat(rkey, 'record-key')
      return `at://${authority}/${record}/${rkey}`
    }

    default: {
      // @NOTE The use of a schema assumes that the collection ($type) is a
      // valid NSID that can safely be included in the URI without additional
      // checks.
      assertAtIdentifierString(authority)
      const schema = getMain(record)
      // @NOTE parsing will apply defaults, so that literal keys will be
      // properly validated and included in the URI.
      return `at://${authority}/${schema.$type}/${schema.keySchema.parse(rkey)}`
    }
  }
}
