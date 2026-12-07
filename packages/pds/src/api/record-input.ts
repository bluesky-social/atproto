import { MAX_CBOR_NESTED_LEVELS } from '@atproto/lex-data'
import type { RouteOptions } from '@atproto/xrpc-server'

/**
 * Input processing options of the procedures that write records. Their input is
 * parsed in strict mode, and the record-level (CBOR) nesting limit is applied
 * to the records themselves. Other limits are derived from strict mode.
 *
 * @param recordDepth - The nesting level of the records in the request body
 * (`1` for `body.record`, `3` for `body.writes[i].value`).
 */
export function recordWriteInputOptions(
  recordDepth: number = 1,
): RouteOptions['inputProcessingOptions'] {
  return {
    strict: true,
    maxNestedLevels: MAX_CBOR_NESTED_LEVELS + recordDepth,
  }
}
