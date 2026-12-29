/**
 * Removes a global until disposed, to simulate environments that do not define
 * it (e.g. React Native and ReadableStream). Since Node's own fetch()
 * implementation depends on ReadableStream, Request and Response objects must
 * be created beforehand.
 */
export function withoutGlobal(name: string): Disposable {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
  delete (globalThis as Record<string, unknown>)[name]
  return {
    [Symbol.dispose]() {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    },
  }
}
