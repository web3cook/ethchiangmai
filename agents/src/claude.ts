import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat, betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { z } from 'zod'
import { need } from './config.js'
import { CannotDo, type Content, type Model, type Tool } from './model.js'

const toBlock = (c: Content) => c.type === 'text' ? c : { type: 'image' as const, source: { type: 'base64' as const, media_type: c.mediaType, data: c.data } }

/** Anthropic's Messages API. */
export class ClaudeModel implements Model {
  private readonly client = new Anthropic({ apiKey: need('ANTHROPIC_API_KEY') })
  private readonly shared = {
    model: process.env['ANTHROPIC_MODEL_ID']?.trim() || 'claude-opus-5-6',
    betas: ['server-side-fallback-2026-07-01' as const],
    fallbacks: 'default' as const,
    output_config: { effort: 'medium' as const },
  }

  private finished(message: { stop_reason: string | null }): void {
    if (message.stop_reason === 'refusal') throw new CannotDo('The AI model declined this request')
    if (message.stop_reason !== 'end_turn') throw new Error(`The AI model stopped early: ${message.stop_reason}`)
  }

  async json<T>(system: string, content: Content[], schema: z.ZodType<T>): Promise<T> {
    const message = await this.client.beta.messages.parse({
      ...this.shared, max_tokens: 16_000, system, messages: [{ role: 'user', content: content.map(toBlock) }],
      output_config: { ...this.shared.output_config, format: betaZodOutputFormat(schema) },
    })
    this.finished(message)
    if (message.parsed_output === null) throw new Error('The AI model gave no answer')
    return message.parsed_output as T
  }

  async text(system: string, content: Content[]): Promise<string> {
    const message = await this.client.beta.messages.create({ ...this.shared, max_tokens: 16_000, system, messages: [{ role: 'user', content: content.map(toBlock) }] })
    this.finished(message)
    return lastText(message.content)
  }

  async run(system: string, content: Content[], tools: Tool[], maxTurns: number): Promise<string> {
    const message = await this.client.beta.messages.toolRunner({
      ...this.shared, max_tokens: 64_000, max_iterations: maxTurns, stream: true, thread: false, cache_control: { type: 'ephemeral' }, system, messages: [{ role: 'user', content: content.map(toBlock) }],
      tools: tools.map((t) => betaZodTool({ name: t.name, description: t.description, inputSchema: t.schema, eager_input_streaming: true, run: async (input) => (await t.run(input)).map(toBlock) })),
    })
    // Running out of turns is fine: the caller checks the result itself.
    if (message.stop_reason !== 'tool_use') this.finished(message)
    return lastText(message.content)
  }
}

const lastText = (blocks: { type: string; text?: string }[]): string => blocks.filter((b) => b.type === 'text').at(-1)?.text?.trim() ?? ''
