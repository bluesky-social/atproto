/**
 * Whether the code runs in a browser: in a window, or in a web worker
 * (dedicated, shared or service worker). Server runtimes (Node.js, Deno, Bun)
 * and jsdom are not browsers.
 *
 * @note Server runtimes are told apart by `process.versions.node` (which Bun
 * sets too) and the `Deno` global, not by a global `process`: browser apps
 * often define a `process` shim (e.g. `{ env: {} }`).
 *
 * @note Globals are read by name, so that bundlers don't polyfill them.
 */
/*@__NO_SIDE_EFFECTS__*/
export function detectBrowser(global: object): boolean {
  const scope = global as Record<string, unknown>

  const process = scope['process'] as
    { versions?: { node?: unknown } } | undefined
  if (typeof process?.versions?.node === 'string') return false
  if (scope['Deno'] != null) return false

  const navigator = scope['navigator'] as { userAgent?: unknown } | undefined
  const userAgent = navigator?.userAgent
  if (typeof userAgent !== 'string' || userAgent.includes('jsdom')) {
    return false
  }

  if (scope['window'] === global && scope['document'] != null) return true

  const WorkerGlobalScope = scope['WorkerGlobalScope']
  return (
    typeof WorkerGlobalScope === 'function' &&
    scope['self'] === global &&
    global instanceof WorkerGlobalScope
  )
}

/**
 * Whether the code runs in React Native (e.g. an Expo app): React Native sets
 * `navigator.product` to `"ReactNative"` during its startup.
 *
 * @note A runtime check rather than a `react-native` package condition: Metro
 * applies that condition only when configured to (as Expo does), and a bundler
 * that ignores package `imports` would fail to resolve the module at all.
 */
/*@__NO_SIDE_EFFECTS__*/
export function detectReactNative(global: object): boolean {
  const navigator = (global as Record<string, unknown>)['navigator'] as
    { product?: unknown } | undefined
  return navigator?.product === 'ReactNative'
}

export const isBrowser = detectBrowser(globalThis)
export const isExpo = detectReactNative(globalThis)

/**
 * Whether the code runs on the device of the end user (in a browser or a React
 * Native app), where requests can't reach the private network of a service.
 */
export const isEndUserDevice = isBrowser || isExpo
