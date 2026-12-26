import { ClaudeModel } from './claude.js'
import type { Model } from './model.js'
import { OpenAiModel } from './openai.js'

/** AI_PROVIDER picks who does the thinking. Only that provider's key is needed. */
export function createModel(): Model {
  const provider = process.env['AI_PROVIDER']?.trim().toLowerCase() || 'openai'
  if (provider === 'openai') return new OpenAiModel()
  if (provider === 'claude') return new ClaudeModel()
  throw new Error('AI_PROVIDER must be openai or claude')
}
