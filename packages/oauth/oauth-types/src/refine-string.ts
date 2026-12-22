import { z } from 'zod'

export function refineString<Input extends string, Output extends Input>(
  schema: z.ZodType<Input, string>,
  check: (value: Input, ctx: z.RefinementCtx<Input>) => value is Output,
) {
  return schema.transform((value, ctx) => (check(value, ctx) ? value : z.NEVER))
}
