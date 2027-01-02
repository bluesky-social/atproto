export function noop() {}
export function identity<T>(value: T): T {
  return value
}

export function isDefined<T>(value: T): value is NonNullable<T> {
  return value != null
}

export function isFunction<T>(
  value: T,
): value is T & ((...args: any[]) => any) {
  return typeof value === 'function'
}

export type Version = [major: number, minor: number, patch: number]
export function parseVersion(version?: string): Version | undefined {
  const match = version?.match(/^(\d+)\.(\d+)\.(\d+)$/)
  if (!match) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] < b[i]) return -1
    if (a[i] > b[i]) return 1
  }
  return 0
}

export type AsDestroyable<T> = T & Destroyable

export interface Destroyable extends AsyncDisposable {
  destroy(): Promise<void>
}

export function asDestroyable<T extends object | ((...args: any[]) => any)>(
  resource: T,
  dispose: (this: T) => void | PromiseLike<void>,
): AsDestroyable<T> {
  const attributes: PropertyDescriptor & ThisType<T> = {
    // Resolves `undefined`, whatever `dispose` resolves (undici's
    // `Agent.destroy()` resolves `null`)
    value: async function destroy(this: T): Promise<void> {
      await dispose.call(this)
    },
    enumerable: false,
    configurable: true,
  }
  Object.defineProperty(resource, Symbol.asyncDispose, attributes)
  Object.defineProperty(resource, 'destroy', attributes)
  return resource as any
}
