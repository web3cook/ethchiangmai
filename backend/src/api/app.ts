import express, { type ErrorRequestHandler, type Request, type RequestHandler } from 'express'
import multer from 'multer'
import type { Address } from 'viem'
import { addressOfToken, authHandlers } from '../auth.js'
import { config } from '../config.js'
import { disputeHandlers } from '../disputes.js'
import { ApiError, invalid, notFound } from '../errors.js'
import type { Ctx, Handlers } from '../handler.js'
import { logger } from '../logger.js'
import { marketplaceHandlers } from '../marketplace.js'
import { roadmapHandlers } from '../roadmaps.js'
import { trackerHandlers } from '../tracker.js'
import { inboxHandlers } from '../webhooks.js'
import { check, routes, type Route } from './spec.js'

const handlers: Handlers = { ...authHandlers, ...marketplaceHandlers, ...roadmapHandlers, ...trackerHandlers, ...disputeHandlers, ...inboxHandlers }

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } }).single('file')

/** PostgreSQL cannot store a zero character or half of a character pair. */
function storable(value: unknown): boolean {
  if (typeof value === 'string') return !value.includes('\0') && value.isWellFormed()
  if (typeof value !== 'object' || value === null) return true
  return Object.values(value).every(storable)
}

async function viewerOf(req: Request): Promise<Address | null> {
  const token = /^Bearer (\S+)$/i.exec(req.header('authorization') ?? '')?.[1]
  return token ? addressOfToken(token) : null
}

function handle(route: Route): RequestHandler {
  const handler = handlers[route.operationId]
  if (!handler) throw new Error(`openapi.yaml has ${route.operationId}, but the backend does not`)
  return async (req, res) => {
    const viewer = await viewerOf(req)
    if (!route.isPublic && !viewer) throw new ApiError('NOT_LOGGED_IN', 'Please log in with your wallet first.')

    const query: Ctx['query'] = { limit: 50 }
    for (const { param, validate } of route.parameters) {
      if (param.in === 'path') {
        // An ID in the wrong shape cannot belong to anything.
        if (!validate(req.params[param.name])) throw notFound('This page')
      } else if (param.in === 'query' && req.query[param.name] !== undefined) {
        const raw = req.query[param.name]
        const value = param.name === 'limit' && typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw
        check(validate, value, param.name)
        query[param.name] = value as string | number
      }
    }

    if (route.isUpload) await new Promise<void>((done, fail) => { upload(req, res, (e: unknown) => (e ? fail(e as Error) : done())) })
    if (route.body) check(route.body, req.body ?? {})
    if (!storable(req.body) || !storable(query)) throw invalid(['body'], 'The request has characters that cannot be stored.')

    const result = await handler({
      me: viewer as Address,
      viewer,
      params: req.params as Record<string, string>,
      query,
      body: req.body as unknown,
      // Browsers send UTF-8 file names, which multer reads as Latin-1.
      file: req.file ? { name: Buffer.from(req.file.originalname, 'latin1').toString('utf8'), data: req.file.buffer } : null,
    })
    if (route.status === 204) res.status(204).end()
    else res.status(route.status).json(result)
  }
}

const cors: RequestHandler = (req, res, next) => {
  res.vary('Origin')
  if (req.header('origin') === config.webOrigin) {
    res.set({
      'Access-Control-Allow-Origin': config.webOrigin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
      'Access-Control-Max-Age': '600',
    })
  }
  if (req.method === 'OPTIONS') res.status(204).end()
  else next()
}

const onError: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) return next(err)
  let known = err instanceof ApiError ? err : undefined
  if (!known && err instanceof multer.MulterError) {
    known = err.code === 'LIMIT_FILE_SIZE' ? new ApiError('FILE_TOO_LARGE', 'Files can be up to 10 MB. Choose a smaller one.') : invalid(['file'], 'Send one file, in the field named "file".')
  }
  const status = (err as { status?: unknown } | null)?.status
  if (!known && typeof status === 'number' && status >= 400 && status < 500) known = invalid(['body'], 'The request could not be read. Check that it is valid and not too large.')
  if (!known) {
    logger.error({ err, method: req.method, path: req.path }, 'request failed')
    known = new ApiError('INTERNAL_ERROR', 'Something went wrong on our side. Please try again.')
  }
  res.status(known.status).json({ error: { code: known.code, message: known.message, ...(known.fields && { fields: known.fields }) } })
}

export function createApp(): express.Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(cors)
  app.use(express.json({ limit: '1mb' }))
  const api = express.Router()
  for (const route of routes) api[route.method](route.path, handle(route))
  app.use('/api/v1', api)
  app.use(() => { throw notFound('This page') })
  app.use(onError)
  return app
}
