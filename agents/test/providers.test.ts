import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { openAiDraw } from '../src/images.js'
import { CannotDo, image, text, tool, type Tool } from '../src/model.js'
import { createModel } from '../src/provider.js'

// FAKE OpenAI and Anthropic servers. The real SDKs talk to them, so the requests are real and the answers are not.

type Json = Record<string, unknown>
let server: Server
let asked: { path: string; key: string; body: Json; raw: string }[] = []
/** What the fake model does for each request. */
let script: ('text' | 'json' | 'tool' | 'bad tool' | 'refuse' | 'cut')[] = []

const openai = (step: string): Json => {
  const message = (part: Json): Json => ({ type: 'message', id: 'msg', role: 'assistant', status: 'completed', content: [part] })
  const output = step === 'tool' || step === 'bad tool' ? [{ type: 'reasoning', id: 'rs', summary: [], encrypted_content: 'sealed' }, { type: 'function_call', id: 'fc', call_id: 'c1', name: 'add', arguments: step === 'tool' ? '{"a":2,"b":3}' : '{"a":"x"}', status: 'completed' }]
    : [step === 'refuse' ? message({ type: 'refusal', refusal: 'No' }) : message({ type: 'output_text', text: step === 'json' ? '{"n":7}' : 'done', annotations: [] })]
  return { id: 'r', object: 'response', created_at: 0, model: 'm', output, status: step === 'cut' ? 'incomplete' : 'completed', incomplete_details: step === 'cut' ? { reason: 'max_output_tokens' } : null, error: null }
}
const claude = (step: string): { stop: string; block: Json; delta: Json } => step === 'tool' || step === 'bad tool'
  ? { stop: 'tool_use', block: { type: 'tool_use', id: 't1', name: 'add', input: {} }, delta: { type: 'input_json_delta', partial_json: step === 'tool' ? '{"a":2,"b":3}' : '{"a":"x"}' } }
  : { stop: step === 'refuse' ? 'refusal' : step === 'cut' ? 'max_tokens' : 'end_turn', block: { type: 'text', text: '' }, delta: { type: 'text_delta', text: step === 'json' ? '{"n":7}' : 'done' } }

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = ''
    req.setEncoding('latin1').on('data', (d: string) => { raw += d }).on('end', () => {
      const isJson = req.headers['content-type']?.includes('json')
      const body = isJson ? JSON.parse(raw) as Json : {}
      asked.push({ path: req.url!, key: String(req.headers['x-api-key'] ?? req.headers.authorization), body, raw })
      const step = script.shift() ?? 'text'
      const send = (status: number, value: Json): void => { res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value)) }
      if (req.url!.includes('/images/edits')) return step === 'refuse' ? send(400, { error: { code: 'moderation_blocked', message: 'No' } }) : send(200, { created: 0, data: [{ b64_json: Buffer.from('png').toString('base64') }] })
      if (req.url!.includes('/responses')) return send(200, openai(step))
      const { stop, block, delta } = claude(step)
      const message = { id: 'm', type: 'message', role: 'assistant', model: 'm', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
      if (!body['stream']) return send(200, { ...message, stop_reason: stop, content: [{ ...block, text: delta['text'] }] })
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const event = (type: string, data: Json): void => { res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`) }
      event('message_start', { message: { ...message, content: [], stop_reason: null } })
      event('content_block_start', { index: 0, content_block: block })
      event('content_block_delta', { index: 0, delta })
      event('content_block_stop', { index: 0 })
      event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } })
      event('message_stop', {})
      res.end()
    })
  })
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r) })
})
afterAll(() => { server.close(); vi.unstubAllEnvs() })
beforeEach(() => {
  asked = []
  script = []
  vi.unstubAllEnvs()
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  vi.stubEnv('OPENAI_BASE_URL', `${url}/v1`)
  vi.stubEnv('ANTHROPIC_BASE_URL', url)
})

test('OpenAI is the default, and only the chosen provider\'s key is needed', () => {
  vi.stubEnv('OPENAI_API_KEY', '')
  vi.stubEnv('ANTHROPIC_API_KEY', '')
  vi.stubEnv('AI_PROVIDER', '')
  expect(() => createModel()).toThrow('OPENAI_API_KEY is not set')
  vi.stubEnv('OPENAI_API_KEY', 'openai-key')
  expect(createModel().constructor.name).toBe('OpenAiModel')
  vi.stubEnv('AI_PROVIDER', 'claude')
  expect(() => createModel()).toThrow('ANTHROPIC_API_KEY is not set')
  vi.stubEnv('OPENAI_API_KEY', '')
  vi.stubEnv('ANTHROPIC_API_KEY', 'claude-key')
  expect(createModel().constructor.name).toBe('ClaudeModel')
  vi.stubEnv('AI_PROVIDER', 'other')
  expect(() => createModel()).toThrow('must be openai or claude')
})

test.each([['openai', '/v1/responses', 'gpt-6.2-sol'], ['claude', '/v1/messages', 'claude-opus-5-6']])('%s: answers, tools and refusals work the same way', async (provider, path, name) => {
  vi.stubEnv('AI_PROVIDER', provider)
  vi.stubEnv('OPENAI_API_KEY', 'openai-key')
  vi.stubEnv('ANTHROPIC_API_KEY', 'claude-key')
  const model = createModel()
  script = ['json', 'text']
  expect(await model.json('Rules', [image(Buffer.from('jpg'), 'image/jpeg'), text('How many?')], z.object({ n: z.number().int() }))).toEqual({ n: 7 })
  expect(await model.text('Rules', [text('Hi')])).toBe('done')
  expect(asked.every((a) => a.path.startsWith(path) && a.key.includes(`${provider}-key`) && a.body['model'] === name && a.raw.includes('Rules'))).toBe(true)
  expect(asked[0]!.raw).toContain(Buffer.from('jpg').toString('base64'))

  const sums: number[] = []
  const add: Tool = tool('add', 'Adds two numbers', z.object({ a: z.number(), b: z.number() }), ({ a, b }) => { sums.push(a + b); return [text(`Sum ${a + b}`), image(Buffer.from('chart'), 'image/png')] })
  asked = []
  script = ['bad tool', 'tool', 'text']
  expect(await model.run('Rules', [text('Add')], [add], 9)).toBe('done')
  expect(sums).toEqual([5]) // a wrong input never reaches the tool
  expect(asked).toHaveLength(3)
  expect(asked[2]!.raw).toContain('Sum 5')
  expect(asked[2]!.raw).toContain(Buffer.from('chart').toString('base64'))
  if (provider === 'openai') {
    expect(asked[2]!.raw).toContain('sealed')
    expect(asked[2]!.body['store']).toBe(false)
  }

  asked = []
  script = Array<'tool'>(9).fill('tool')
  await model.run('Rules', [text('Add')], [add], 2) // stops at the limit
  expect(asked).toHaveLength(2)

  script = ['refuse', 'cut']
  await expect(model.text('Rules', [text('Hi')])).rejects.toThrow(CannotDo)
  await expect(model.text('Rules', [text('Hi')])).rejects.toThrow('stopped early')
})

test('drawing uses the OpenAI key with either provider', async () => {
  vi.stubEnv('AI_PROVIDER', 'claude')
  vi.stubEnv('OPENAI_API_KEY', 'openai-key')
  const draw = openAiDraw()
  expect((await draw(Buffer.from('jpg'), 'A cat')).toString()).toBe('png')
  expect(asked[0]).toMatchObject({ path: '/v1/images/edits', key: 'Bearer openai-key' })
  // JSON, because OpenAI refuses `store` in a form. Without `store: false` it keeps the customer's photo.
  expect(asked[0]!.body).toEqual({
    model: 'gpt-image-2.6-sunburst', prompt: 'A cat', images: [{ image_url: `data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}` }],
    background: 'transparent', output_format: 'png', size: '1024x1024', quality: 'medium', store: false,
  })
  script = ['refuse']
  await expect(draw(Buffer.from('jpg'), 'x')).rejects.toThrow(CannotDo)
})
