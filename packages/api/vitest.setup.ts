import { expect } from 'vitest'
import type { ModerationCause, ModerationUI } from './src/index.js'
import type { ModerationTestSuiteResultFlag } from './src/moderation/_moderation-behavior.test.js'

declare module 'vitest' {
  interface Matchers<R> {
    toBeModerationResult(
      expected: ModerationTestSuiteResultFlag[] | undefined,
      context?: string,
      stringifiedResult?: string,
      ignoreCause?: boolean,
    ): R
  }
}

function isModerationCause(obj: unknown): obj is ModerationCause {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'type' in obj &&
    (
      [
        'blocking',
        'blocked-by',
        'block-other',
        'label',
        'muted',
        'mute-word',
        'hidden',
      ] as readonly unknown[]
    ).includes(obj.type)
  )
}

function isModerationUI(obj: unknown): obj is ModerationUI {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    //
    'noOverride' in obj &&
    typeof obj.noOverride === 'boolean' &&
    // arrays
    'filters' in obj &&
    Array.isArray(obj.filters) &&
    obj.filters.every(isModerationCause) &&
    'blurs' in obj &&
    Array.isArray(obj.blurs) &&
    obj.blurs.every(isModerationCause) &&
    'alerts' in obj &&
    Array.isArray(obj.alerts) &&
    obj.alerts.every(isModerationCause) &&
    'informs' in obj &&
    Array.isArray(obj.informs) &&
    obj.informs.every(isModerationCause) &&
    // getters
    'filter' in obj &&
    typeof obj.filter === 'boolean' &&
    'blur' in obj &&
    typeof obj.blur === 'boolean' &&
    'alert' in obj &&
    typeof obj.alert === 'boolean' &&
    'inform' in obj &&
    typeof obj.inform === 'boolean'
  )
}

expect.extend({
  toBeModerationResult(
    received: unknown,
    expected: ModerationTestSuiteResultFlag[] | undefined,
    context = '',
    stringifiedResult: string | undefined = undefined,
    _ignoreCause = false,
  ) {
    const fail = (msg: string) => ({
      pass: false,
      message: () =>
        `${msg}.${
          stringifiedResult ? ` Full result: ${stringifiedResult}` : ''
        }`,
    })

    if (!isModerationUI(received)) {
      return fail(`${context} expected a ModerationUI object`)
    }

    // let cause = actual.causes?.type as string
    // if (actual.cause?.type === 'label') {
    //   cause = `label:${actual.cause.labelDef.id}`
    // } else if (actual.cause?.type === 'muted') {
    //   if (actual.cause.source.type === 'list') {
    //     cause = 'muted-by-list'
    //   }
    // } else if (actual.cause?.type === 'blocking') {
    //   if (actual.cause.source.type === 'list') {
    //     cause = 'blocking-by-list'
    //   }
    // }
    if (!expected) {
      // if (!ignoreCause && actual.cause) {
      //   return fail(`${context} expected to be a no-op, got ${cause}`)
      // }
      if (received.inform) {
        return fail(`${context} expected to be a no-op, got inform=true`)
      }
      if (received.alert) {
        return fail(`${context} expected to be a no-op, got alert=true`)
      }
      if (received.blur) {
        return fail(`${context} expected to be a no-op, got blur=true`)
      }
      if (received.filter) {
        return fail(`${context} expected to be a no-op, got filter=true`)
      }
      if (received.noOverride) {
        return fail(`${context} expected to be a no-op, got noOverride=true`)
      }
    } else {
      // if (!ignoreCause && cause !== expected.cause) {
      //   return fail(`${context} expected to be ${expected.cause}, got ${cause}`)
      // }
      const expectedInform = expected.includes('inform')
      if (!!received.inform !== expectedInform) {
        return fail(
          `${context} expected to be inform=${expectedInform}, got ${
            received.inform || false
          }`,
        )
      }
      const expectedAlert = expected.includes('alert')
      if (!!received.alert !== expectedAlert) {
        return fail(
          `${context} expected to be alert=${expectedAlert}, got ${
            received.alert || false
          }`,
        )
      }
      const expectedBlur = expected.includes('blur')
      if (!!received.blur !== expectedBlur) {
        return fail(
          `${context} expected to be blur=${expectedBlur}, got ${
            received.blur || false
          }`,
        )
      }
      const expectedFilter = expected.includes('filter')
      if (!!received.filter !== expectedFilter) {
        return fail(
          `${context} expected to be filter=${expectedFilter}, got ${
            received.filter || false
          }`,
        )
      }
      const expectedNoOverride = expected.includes('noOverride')
      if (!!received.noOverride !== expectedNoOverride) {
        return fail(
          `${context} expected to be noOverride=${expectedNoOverride}, got ${
            received.noOverride || false
          }`,
        )
      }
    }
    return { pass: true, message: () => '' }
  },
})
