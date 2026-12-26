import { readFileSync } from 'node:fs'
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { parse } from 'yaml'
import { invalid } from '../errors.js'

// openapi.yaml is the single definition of the API, so routes and input checks are read from it.

interface Media { schema: unknown }
export interface Parameter { name: string; in: 'path' | 'query' | 'header'; schema: unknown }
interface Operation {
  operationId: string
  security?: unknown[]
  parameters?: (Parameter | { $ref: string })[]
  requestBody?: { content: Record<string, Media> } | { $ref: string }
  responses: Record<string, unknown>
}
interface Spec {
  paths: Record<string, Record<string, unknown> & { parameters?: (Parameter | { $ref: string })[] }>
}

export const specText = readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8')
const spec = parse(specText) as Spec

const ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false })
addFormats.default(ajv)
ajv.addSchema(spec, 'api')

const escape = (part: string): string => encodeURIComponent(part.replaceAll('~', '~0').replaceAll('/', '~1'))
export const validatorAt = (...path: string[]): ValidateFunction =>
  ajv.compile({ $ref: `api#/${path.map(escape).join('/')}` })
export const schemaValidator = (name: string): ValidateFunction => validatorAt('components', 'schemas', name)

function deref<T extends object>(value: T | { $ref: string }): T {
  if (!('$ref' in value)) return value
  let node: unknown = spec
  for (const part of (value as { $ref: string }).$ref.slice(2).split('/')) node = (node as Record<string, unknown>)[part]
  return node as T
}

export interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete'
  path: string
  operationId: string
  isPublic: boolean
  parameters: { param: Parameter; validate: ValidateFunction }[]
  body: ValidateFunction | null
  isUpload: boolean
  status: number
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

export const routes: Route[] = Object.entries(spec.paths).flatMap(([path, item]) =>
  METHODS.flatMap((method) => {
    const op = item[method] as Operation | undefined
    if (!op) return []
    const body = op.requestBody ? deref<{ content: Record<string, Media> }>(op.requestBody) : undefined
    const bodySchema = body?.content['application/json']?.schema
    return [{
      method,
      path: path.replaceAll(/\{(\w+)\}/g, ':$1'),
      operationId: op.operationId,
      isPublic: op.security?.length === 0,
      parameters: [...(item.parameters ?? []), ...(op.parameters ?? [])].map((p) => {
        const param = deref<Parameter>(p)
        return { param, validate: compileInline(param.schema) }
      }),
      body: bodySchema ? compileInline(bodySchema) : null,
      isUpload: Boolean(body?.content['multipart/form-data']),
      status: Number(Object.keys(op.responses).find((s) => s.startsWith('2'))),
    }]
  }),
)

/** Local `#/...` references inside the schema have to point at the whole file. */
function compileInline(schema: unknown): ValidateFunction {
  return ajv.compile(JSON.parse(JSON.stringify(schema).replaceAll('"$ref":"#/', '"$ref":"api#/')) as object)
}

function fieldOf(error: ErrorObject): string {
  const params = error.params as { missingProperty?: string; additionalProperty?: string }
  const path = error.instancePath.slice(1).split('/').filter(Boolean)
  const extra = params.missingProperty ?? params.additionalProperty
  if (extra) path.push(extra)
  return path.join('.') || 'body'
}

export function check(validate: ValidateFunction, value: unknown, prefix?: string): void {
  if (validate(value)) return
  const errors = (validate.errors ?? []).filter((e) => e.keyword !== 'oneOf')
  const fields = prefix ? [prefix] : [...new Set(errors.map(fieldOf))]
  const missing = errors.length > 0 && errors.every((e) => e.keyword === 'required')
  throw invalid(fields.length ? fields : ['body'], `${missing ? 'Please fill in' : 'Please check'}: ${fields.join(', ') || 'the request'}.`)
}
