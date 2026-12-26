import OpenAI from 'openai'
import { zodResponsesFunction, zodTextFormat } from 'openai/helpers/zod'
import { toResponseInputItems } from 'openai/lib/responses/ResponseInputItems'
import { ZodError, type z } from 'zod'
import { need } from './config.js'
import { errorText } from './log.js'
import { CannotDo, type Content, type Model, type Tool } from './model.js'

type Item = OpenAI.Responses.ResponseInputItem

const toPart = (c: Content) => c.type === 'text' ? { type: 'input_text' as const, text: c.text } : { type: 'input_image' as const, image_url: `data:${c.mediaType};base64,${c.data}`, detail: 'auto' as const }

/** OpenAI's Responses API. Nothing is stored there between calls, so each call carries what the model needs. */
export class OpenAiModel implements Model {
  private readonly client = new OpenAI({ apiKey: need('OPENAI_API_KEY'), timeout: 15 * 60_000 })
  private readonly shared = {
    model: process.env['OPENAI_MODEL_ID']?.trim() || 'gpt-6.2-sol',
    reasoning: { effort: 'medium' as const },
    store: false,
    include: ['reasoning.encrypted_content' as const],
  }

  private finished(response: OpenAI.Responses.Response): void {
    if (response.output.some((item) => item.type === 'message' && item.content.some((part) => part.type === 'refusal'))) throw new CannotDo('The AI model declined this request')
    if (response.incomplete_details?.reason === 'content_filter') throw new CannotDo('The AI model declined this request')
    if (response.status !== 'completed') throw new Error(`The AI model stopped early: ${response.incomplete_details?.reason ?? response.error?.message ?? response.status}`)
  }

  async json<T>(system: string, content: Content[], schema: z.ZodType<T>): Promise<T> {
    const response = await this.client.responses.parse({
      ...this.shared, max_output_tokens: 16_000, instructions: system, input: [{ role: 'user', content: content.map(toPart) }], text: { format: zodTextFormat(schema, 'answer') },
    })
    this.finished(response)
    if (response.output_parsed === null) throw new Error('The AI model gave no answer')
    return response.output_parsed as T
  }

  async text(system: string, content: Content[]): Promise<string> {
    const response = await this.client.responses.create({ ...this.shared, max_output_tokens: 16_000, instructions: system, input: [{ role: 'user', content: content.map(toPart) }] })
    this.finished(response)
    return response.output_text.trim()
  }

  async run(system: string, content: Content[], tools: Tool[], maxTurns: number): Promise<string> {
    const functions = tools.map((t) => zodResponsesFunction({ name: t.name, description: t.description, parameters: t.schema }))
    const input: Item[] = [{ role: 'user', content: content.map(toPart) }]
    let last = ''
    for (let turn = 0; turn < maxTurns; turn++) {
      const response = await this.client.responses.create({ ...this.shared, max_output_tokens: 64_000, instructions: system, input, tools: functions })
      this.finished(response)
      last = response.output_text.trim()
      const calls = response.output.filter((item) => item.type === 'function_call')
      if (!calls.length) return last
      // The reasoning goes back with the calls, or the model loses its thread.
      input.push(...toResponseInputItems(response.output))
      for (const call of calls) input.push({ type: 'function_call_output', call_id: call.call_id, output: (await runTool(tools, call.name, call.arguments)).map(toPart) })
    }
    // Running out of turns is fine: the caller checks the result itself.
    return last
  }
}

/** A tool that fails tells the model why, so that it can try something else. */
async function runTool(tools: Tool[], name: string, args: string): Promise<Content[]> {
  try {
    const found = tools.find((t) => t.name === name)
    if (!found) throw new Error('There is no such tool')
    return await found.run(JSON.parse(args))
  } catch (err) {
    return [{ type: 'text', text: `Error: ${err instanceof ZodError ? 'The input does not match the schema' : errorText(err)}` }]
  }
}
