/**
 * 10000-01-01T00:00:00Z, in seconds: every NumericDate (RFC 7519 §2) this
 * library accepts in a JWT claim is below it.
 */
export const NUMERIC_DATE_LIMIT = 253402300800

/**
 * Whether `value` is a NumericDate this library accepts in a JWT claim: any
 * JSON number, fractional ones included (RFC 7519 §2), with 0 ≤ value <
 * {@link NUMERIC_DATE_LIMIT}. The range is local policy (RFC 8259 §6, RFC 7523
 * §3): it keeps `Infinity` out of replay TTLs, `new Date(value * 1000)` valid
 * with a 4-digit year, and `value * 1000` exact.
 */
export function isNumericDate(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value < NUMERIC_DATE_LIMIT
}
