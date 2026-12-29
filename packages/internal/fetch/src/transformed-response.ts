/**
 * @note Requires a global `Response` that accepts a `ReadableStream` body,
 * which react-native's whatwg-fetch polyfill does not. Code that may run there
 * (even if `fetch()` itself returns responses with a body stream, as Expo's
 * does) must check {@link TransformedResponse.canWrap} before constructing one.
 */
export class TransformedResponse extends Response {
  /**
   * Whether `response` can be wrapped: it has a body stream, and the `Response`
   * this class extends exposes a `body` (whatwg-fetch's has none, and can't be
   * built from a stream).
   */
  static canWrap(response: Response): boolean {
    return (
      response.body != null &&
      'body' in Object.getPrototypeOf(TransformedResponse.prototype)
    )
  }

  #response: Response

  constructor(response: Response, transform: TransformStream) {
    if (!response.body) {
      throw new TypeError('Response body is not available')
    }
    if (response.bodyUsed) {
      throw new TypeError('Response body is already used')
    }

    super(response.body.pipeThrough(transform), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })

    this.#response = response
  }

  /**
   * Some props can't be set through ResponseInit, so we need to proxy them
   */
  get url() {
    return this.#response.url
  }
  get redirected() {
    return this.#response.redirected
  }
  get type() {
    return this.#response.type
  }
  get statusText() {
    return this.#response.statusText
  }
}
