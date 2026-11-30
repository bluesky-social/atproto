import {
  LEXICON_RKEY_ANY,
  LEXICON_RKEY_LITERAL_PREFIX,
  LEXICON_RKEY_NSID,
  LEXICON_RKEY_TID,
  type LexiconRecordKey,
  type RecordKeyValue,
  type Schema,
  isNsidString,
  isRecordKeyString,
  isTidString,
} from '../core.js'
import { custom } from './custom.js'
import { literal } from './literal.js'
import { withDefault } from './with-default.js'

export type RecordKeySchema<Key extends LexiconRecordKey = LexiconRecordKey> =
  Key extends unknown ? Schema<RecordKeyValue<Key>> : never

// Cached schemas for common record key types

const keySchema: RecordKeySchema<'any'> = custom(
  isRecordKeyString,
  'Invalid record-key string format',
)
const tidSchema: RecordKeySchema<'tid'> = custom(
  isTidString,
  'Invalid TID string format',
)
const nsidSchema: RecordKeySchema<'nsid'> = custom(
  isNsidString,
  'Invalid NSID string format',
)

/**
 * Creates the schema of a key matching a {@link LexiconRecordKey}, as used by
 * records and spaces.
 *
 * @throws {TypeError} If `key` is not a supported record key type
 *
 * @example
 * ```ts
 * l.recordKey('tid').matches('3jzfcijpj2z2a') // true
 * l.recordKey('literal:self').matches('other') // false
 * ```
 */
/*@__NO_SIDE_EFFECTS__*/
export function recordKey<Key extends LexiconRecordKey>(
  key: Key,
): RecordKeySchema<Key>
export function recordKey(key: string): RecordKeySchema {
  // @NOTE Use cached instances for common schemas
  if (key === LEXICON_RKEY_ANY) return keySchema
  if (key === LEXICON_RKEY_TID) return tidSchema
  if (key === LEXICON_RKEY_NSID) return nsidSchema
  if (key.startsWith(LEXICON_RKEY_LITERAL_PREFIX)) {
    return recordKeyLiteral(key.slice(LEXICON_RKEY_LITERAL_PREFIX.length))
  }

  throw new TypeError(`Unsupported record key type: ${key}`)
}

// Cached schemas for common literal record keys

const SELF_LITERAL = 'self'
const selfLiteralSchema = createLiteralSchema(SELF_LITERAL)

/**
 * Creates a schema for a literal record key.
 *
 * @param rkey - The literal record key value
 * @returns A schema validating the literal record key
 * @throws {TypeError} If `rkey` is not a valid record key string
 */
export function recordKeyLiteral<T extends string>(
  rkey: T,
): RecordKeySchema<`literal:${T}`>
export function recordKeyLiteral(
  rkey: string,
): RecordKeySchema<`literal:${string}`> {
  if (rkey === SELF_LITERAL) return selfLiteralSchema
  if (!isRecordKeyString(rkey)) {
    throw new TypeError(`Invalid record key value: ${rkey}`)
  }
  return createLiteralSchema(rkey)
}

function createLiteralSchema<T extends string>(rkey: T) {
  return withDefault(literal(rkey), rkey)
}
