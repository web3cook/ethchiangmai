import type { components } from './api-types.js'

export type ErrorCode = components['schemas']['Error']['error']['code']

const STATUS: Record<ErrorCode, number> = {
  INVALID_INPUT: 400,
  NOT_LOGGED_IN: 401,
  NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  WRONG_STATUS: 409,
  OUTDATED_ROADMAP: 409,
  INVALID_SIGNATURE: 422,
  EVIDENCE_REQUIRED: 422,
  DEADLINE_PASSED: 409,
  REVIEW_OVER: 409,
  FILE_TOO_LARGE: 422,
  GITHUB_UNAVAILABLE: 409,
  CHAIN_UNAVAILABLE: 409, IPFS_UNAVAILABLE: 409,
  INTERNAL_ERROR: 500,
}

export class ApiError extends Error {
  readonly status: number
  constructor(readonly code: ErrorCode, message: string, readonly fields?: string[]) {
    super(message)
    this.status = STATUS[code]
  }
}

export const invalid = (fields: string[], message: string): ApiError => new ApiError('INVALID_INPUT', message, fields)
export const notFound = (what: string): ApiError => new ApiError('NOT_FOUND', `${what} was not found, or you do not have access to it.`)
