import { ATTR_SERVICE_INSTANCE_ID } from '@opentelemetry/semantic-conventions'
import { describe, expect, it } from 'vitest'
import { workerResourceAttributes } from './resource-attributes.js'

describe(workerResourceAttributes, () => {
  it('leaves the standalone service identity unchanged', () => {
    expect(workerResourceAttributes('appview-pod-1234', undefined)).toEqual({})
  })

  it('adds the cluster worker ID to the process identity', () => {
    expect(workerResourceAttributes('appview-pod-1234', 2)).toEqual({
      [ATTR_SERVICE_INSTANCE_ID]: 'appview-pod-1234-worker-2',
    })
  })
})
