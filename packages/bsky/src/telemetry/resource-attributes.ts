import type { Attributes } from '@opentelemetry/api'
import { ATTR_SERVICE_INSTANCE_ID } from '@opentelemetry/semantic-conventions'

/** Builds the resource attributes that distinguish clustered AppView workers. */
export function workerResourceAttributes(
  processInstanceId: string,
  workerId: number | undefined,
): Attributes {
  if (workerId === undefined) return {}

  return {
    [ATTR_SERVICE_INSTANCE_ID]: `${processInstanceId}-worker-${workerId}`,
  }
}
