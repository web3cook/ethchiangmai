import type { Address } from 'viem'
import { invalid } from './errors.js'
import type { operations } from './api-types.js'

/** The JSON body of an operation, as defined in openapi.yaml. */
export type Body<K extends keyof operations> =
  operations[K] extends { requestBody: { content: { 'application/json': infer B } } } ? B : never

export interface Ctx<B = unknown> {
  /** The logged-in wallet. Only optional-login operations may see null, through `viewer`. */
  me: Address
  viewer: Address | null
  params: Record<string, string>
  query: { after?: string; limit: number } & Record<string, string | number | undefined>
  body: B
  file: { name: string; data: Buffer } | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each handler names its own body type, checked against openapi.yaml at runtime
export type Handlers = Record<string, (ctx: Ctx<any>) => Promise<unknown>>

export const iso = (date: Date | null): string | null => date?.toISOString() ?? null

/** `cursor` gives the position after an item. An empty page keeps the cursor it was asked with. */
export function page<R, T>(found: R[], after: string | undefined, cursor: (row: R) => string, item: (row: R) => T): { items: T[]; nextCursor: string | null } {
  const last = found.at(-1)
  return { items: found.map(item), nextCursor: last ? cursor(last) : after ?? null }
}

export function numberCursor(after: string | undefined): string {
  if (after === undefined) return '0'
  if (!/^\d{1,18}$/.test(after)) throw invalid(['after'], 'Please check: after. Send back the last nextCursor.')
  return after
}

export function httpUrl(value: string, field: string): string {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) throw invalid([field], `Please check: ${field}. It must be a link that starts with http:// or https://.`)
  return value
}

/** The contract counts whole seconds, so times are cut to whole seconds before anything is hashed. */
export const wholeSecond = (time: string): Date => new Date(Math.floor(Date.parse(time) / 1000) * 1000)
export const unix = (date: Date): number => Math.floor(date.getTime() / 1000)
