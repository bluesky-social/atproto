export function extractErrorCause<TError extends Error>(
  err: unknown,
  Ctor: new (...args: any[]) => TError,
): TError | undefined {
  if (err instanceof Ctor) return err
  for (let depth = 0; depth < 10 && err instanceof Error; depth++) {
    err = err.cause
    if (err instanceof Ctor) return err
  }
}
