// @NOTE String helpers for the code that runs on every request or record:
// they read characters in place (charCodeAt) rather than creating new strings.

/** Whether `value` has an ASCII uppercase letter between `start` and `end`. */
export function hasAsciiUpperCase(
  value: string,
  start = 0,
  end = value.length,
): boolean {
  for (let i = start; i < end; i++) {
    const c = value.charCodeAt(i)
    if (c >= 0x41 /* A */ && c <= 0x5a /* Z */) return true
  }
  return false
}
