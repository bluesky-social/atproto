export function extractErrorCause<TError extends Error>(
  err: unknown,
  Ctor: new (...args: any[]) => TError,
): TError | undefined {
  // The whole chain, however deep, and no cause twice, as a chain may loop.
  const seen = new Set<Error>()
  while (err instanceof Error && !seen.has(err)) {
    if (err instanceof Ctor) return err
    seen.add(err)
    err = err.cause
  }
}
