import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { GitHubError } from './github.js'
import { ApiError } from './platform.js'

const NETWORK = new Set(['AbortError', 'TimeoutError', 'HttpRequestError', 'WaitForTransactionReceiptTimeoutError'])

/**
 * True when something could not be reached, so the agent never got to do the work. An answer from the AI service that
 * says no is a failed try, and not this.
 */
export function isConnectionProblem(err: unknown): boolean {
  for (let e = err, depth = 0; e instanceof Error && depth < 6; e = e.cause, depth++) {
    if (e instanceof OpenAI.APIConnectionError || e instanceof Anthropic.APIConnectionError) return true
    if (e instanceof ApiError) return e.status >= 500 || e.status === 429 || e.code.endsWith('_UNAVAILABLE')
    if (e instanceof GitHubError) return e.status >= 500 || e.status === 429
    if (NETWORK.has(e.name) || (e instanceof TypeError && ['fetch failed', 'terminated'].includes(e.message))) return true
  }
  return false
}
