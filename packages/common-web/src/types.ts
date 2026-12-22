import { z } from 'zod'
import { CID } from '@atproto/lex-data'
import type { Def } from './check.js'

const cidSchema = z.transform<unknown, CID>((input, ctx) => {
  const cid = CID.asCID(input)
  if (cid == null) {
    ctx.issues.push({
      code: 'custom',
      message: 'Not a valid CID',
      input,
    })
    return z.NEVER
  }
  return cid
})

const carHeader = z.object({
  version: z.literal(1),
  roots: z.array(cidSchema),
})
export type CarHeader = z.infer<typeof carHeader>

export const schema = {
  cid: cidSchema,
  carHeader,
  bytes: z.instanceof(Uint8Array<ArrayBufferLike>),
  string: z.string(),
  array: z.array(z.unknown()),
  map: z.record(z.string(), z.unknown()),
  unknown: z.unknown(),
}

export const def = {
  cid: {
    name: 'cid',
    schema: schema.cid,
  } as Def<CID>,
  carHeader: {
    name: 'CAR header',
    schema: schema.carHeader,
  } as Def<CarHeader>,
  bytes: {
    name: 'bytes',
    schema: schema.bytes,
  } as Def<Uint8Array>,
  string: {
    name: 'string',
    schema: schema.string,
  } as Def<string>,
  map: {
    name: 'map',
    schema: schema.map,
  } as Def<Record<string, unknown>>,
  unknown: {
    name: 'unknown',
    schema: schema.unknown,
  } as Def<unknown>,
}

export type ArrayEl<A> = A extends readonly (infer T)[] ? T : never

export type NotEmptyArray<T> = [T, ...T[]]
