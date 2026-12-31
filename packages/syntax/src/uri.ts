export type UriString = `${string}:${string}`

export function isValidUri<I>(input: I): input is I & UriString {
  return (
    typeof input === 'string' &&
    // Allows an empty authority after "scheme://" (e.g. file:///etc/hosts,
    // ni:///sha-256;...), while still requiring a non-empty path/remainder.
    /^[A-Za-z][A-Za-z0-9+.-]*:(?:\/\/)?\/?[^\s/][^\s]*$/.test(input)
  )
}
