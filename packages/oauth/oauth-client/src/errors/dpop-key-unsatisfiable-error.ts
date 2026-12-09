/**
 * No DPoP algorithm satisfies both this client and the authorization server:
 * when creating a key, none of the client's `dpopAlgorithms` is both supported
 * by the runtime and accepted by the server; when using a stored key, the
 * server no longer accepts any of its algorithms (the session must then be
 * deleted).
 */
export class DpopKeyUnsatisfiableError extends Error {
  name = 'DpopKeyUnsatisfiableError'
}
