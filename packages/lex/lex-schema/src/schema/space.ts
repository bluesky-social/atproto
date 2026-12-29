import { SpaceRef } from '@atproto/syntax'
import {
  type DidString,
  LEXICON_RKEY_LITERAL_PREFIX,
  type LexiconRecordKey,
  type NsidString,
  type RecordKeyValue,
  asLexiconRecordKey,
} from '../core.js'
import { lazyProperty } from '../util/lazy-property.js'
import { type RecordKeySchema, recordKey } from './record-key.js'
import type { RecordSchema } from './record.js'
import type { TypedRefSchema } from './typed-ref.js'

/**
 * Declares a space type in AT Protocol.
 *
 * A space declaration establishes an NSID for a kind of permissioned space,
 * and lists the recommended record collections for clients of this space type.
 *
 * The `collections` list does not constrain what may actually be written
 * into the space — it's a recommendation for clients.
 *
 * @template TKey - The recommended space key type
 * @template TSpaceType - The NSID identifying this space type
 * @template TRecord - The record schemas of the recommended collections
 *
 * @example
 * ```ts
 * const forum = new Space('any', 'com.atmoboards.forum', [thread, reply])
 * ```
 */
export class Space<
  const TKey extends LexiconRecordKey = LexiconRecordKey,
  const TSpaceType extends NsidString = NsidString,
  const TRecord extends RecordSchema = RecordSchema,
> {
  readonly type = 'space' as const

  readonly key: TKey
  readonly spaceType: TSpaceType

  readonly #collections: readonly (TRecord | TypedRefSchema<TRecord>)[]

  constructor(
    key: TKey,
    spaceType: TSpaceType,
    collections: readonly (TRecord | TypedRefSchema<TRecord>)[],
  ) {
    this.key = asLexiconRecordKey(key)
    this.spaceType = spaceType

    // @NOTE We don't build the resolved collection schemas here; they are
    // lazily resolved on first access via the `collections` getter.
    this.#collections = collections
  }

  /**
   * The record schemas of the recommended collections.
   *
   * @note Resolved on first access, allowing collections to be declared as
   * {@link TypedRefSchema} to schemas that are not yet defined (e.g. because
   * of circular imports).
   */
  get collections(): readonly TRecord[] {
    return lazyProperty(
      this,
      'collections',
      this.#collections.map(getCollectionSchema),
    )
  }

  // @NOTE Expose the space type as a property with a `$` prefix for convenience
  // and consistency with other `$`-prefixed helpers from lex-builder.
  get $spaceType(): TSpaceType {
    return this.spaceType
  }

  /**
   * Schema validating a space key against this space type's {@link key}.
   */
  get keySchema(): RecordKeySchema<TKey> {
    return lazyProperty(this, 'keySchema', recordKey(this.key))
  }

  /**
   * Whether `skey` is a valid key for a space of this type.
   */
  isKey(skey: unknown): skey is RecordKeyValue<TKey> {
    return this.keySchema.matches(skey)
  }

  /**
   * Whether `ref` designates a space of this type, with a valid key.
   *
   * @example
   * ```ts
   * if (forum.matchesRef(SpaceRef.parse(uri))) {
   *   // uri references a "com.atmoboards.forum" space
   * }
   * ```
   */
  matchesRef<R extends { spaceType: string; skey: string }>(
    ref: R,
  ): ref is R & { spaceType: TSpaceType; skey: RecordKeyValue<TKey> } {
    return ref.spaceType === this.spaceType && this.isKey(ref.skey)
  }

  spaceRefFor(
    spaceDid: TKey extends `literal:${string}` ? DidString : never,
    skey?: RecordKeyValue<TKey>,
  ): SpaceRef
  spaceRefFor(spaceDid: DidString, skey: RecordKeyValue<TKey>): SpaceRef
  spaceRefFor(spaceDid: DidString, skey?: RecordKeyValue<TKey>): SpaceRef {
    // @NOTE Default can only be computed for literal keys. We *could*
    // technically also default for "tid"/"any" values, but we don't know
    // whether this will be used to reference an existing space, or a new one
    // being created.
    if (this.key.startsWith(LEXICON_RKEY_LITERAL_PREFIX)) {
      if (skey == null) {
        skey = this.key.slice(
          LEXICON_RKEY_LITERAL_PREFIX.length,
        ) as RecordKeyValue<TKey>
      } else if (
        // @NOTE let's check the value (it's cheap since we don't create a new
        // string)
        skey.length !== this.key.length - LEXICON_RKEY_LITERAL_PREFIX.length ||
        !this.key.endsWith(skey)
      ) {
        throw new TypeError(
          'Cannot build SpaceRef: skey does not match literal key',
        )
      }
    } else if (!skey) {
      throw new TypeError(
        'Cannot build SpaceRef: skey is not provided and key is not a literal',
      )
    }

    return new SpaceRef(spaceDid, this.spaceType, skey)
  }
}

/**
 * A collection of a space type, as {@link space} takes it: a record schema,
 * or a (lazy) reference to one.
 */
export type SpaceCollectionInput = RecordSchema | TypedRefSchema<RecordSchema>

/**
 * The record schema a {@link SpaceCollectionInput} names.
 */
export type SpaceCollectionSchema<T extends SpaceCollectionInput> =
  T extends TypedRefSchema<infer R extends RecordSchema> ? R : T

/**
 * Creates a space declaration.
 *
 * @param key - Recommended space key type
 * @param spaceType - The NSID identifying this space type
 * @param collections - The record schemas (or references to them) of the
 *   collections recommended for clients of this space type.
 * @returns A new {@link Space} instance
 *
 * @example
 * ```ts
 * // Record schemas, or (lazy) references to them
 * const forum = l.space('any', 'com.atmoboards.forum', [thread, reply])
 * ```
 */
/*@__NO_SIDE_EFFECTS__*/
export function space<
  const TKey extends LexiconRecordKey,
  const TSpaceType extends NsidString,
  // The record schemas are inferred from the whole list: inferring them
  // from each element, as `(TRecord | TypedRefSchema<TRecord>)[]` would,
  // fixes them to one element's, and rejects collections of other types.
  const TCollections extends readonly SpaceCollectionInput[] = [],
>(
  key: TKey,
  spaceType: TSpaceType,
  collections: TCollections,
): Space<TKey, TSpaceType, SpaceCollectionSchema<TCollections[number]>> {
  return new Space(key, spaceType, collections) as Space<
    TKey,
    TSpaceType,
    SpaceCollectionSchema<TCollections[number]>
  >
}

function getCollectionSchema<T extends RecordSchema>(
  collection: T | TypedRefSchema<T>,
): T {
  return collection.type === 'typedRef' ? collection.validator : collection
}
