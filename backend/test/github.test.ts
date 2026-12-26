import { createVerify, generateKeyPairSync } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { GitHubClient, LABELS } from '../src/github/client.js'

// A small HTTP server stands in for GitHub. This checks what we send, not how the real GitHub behaves.

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const seen: { method: string; url: string; auth: string; body: Record<string, unknown> }[] = []
let writing = 0
let overlap = false
let server: Server
let client: GitHubClient

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d }).on('end', async () => {
      const key = `${req.method} ${req.url}`
      seen.push({ method: req.method!, url: req.url!, auth: req.headers.authorization ?? '', body: raw ? JSON.parse(raw) as Record<string, unknown> : {} })
      const answer = (status: number, body: unknown): void => { res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)) }
      if (key.endsWith('/access_tokens')) return answer(201, { token: 'installation-token', expires_at: new Date(Date.now() + 3_600_000).toISOString() })
      if (key === 'POST /orgs/Org/repos') return answer(422, { message: 'name already exists on this account' })
      if (key === 'GET /repos/Org/job-1') return answer(200, { html_url: 'https://github.com/Org/job-1' })
      if (key.endsWith('/labels')) return answer(422, { message: 'already_exists' })
      if (req.method === 'PUT') {
        overlap ||= ++writing > 1
        await new Promise((r) => setTimeout(r, 20))
        writing--
        return answer(201, { commit: { sha: 'c0ffee' } })
      }
      if (key.endsWith('/pulls/1')) return answer(200, { merged: true, merged_by: { login: 'person', type: 'User' } })
      if (key.endsWith('/pulls/2')) return answer(200, { merged: true, merged_by: { login: 'coder[bot]', type: 'Bot' } })
      if (key.endsWith('/pulls/3')) return answer(200, { merged: false, merged_by: null })
      return answer(500, { message: 'broken' })
    })
  }).listen(0)
  await new Promise((r) => server.once('listening', r))
  client = new GitHubClient({
    org: 'Org', appId: '42', installationId: '7', privateKey: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(), api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  })
})
afterAll(() => { server.close() })

test('logs in as the app once, and keeps a repository that already exists', async () => {
  expect(await client.createRepository('job-1')).toEqual({ url: 'https://github.com/Org/job-1' })
  const [login, create] = seen
  const [head, body, signature] = login!.auth.replace('Bearer ', '').split('.') as [string, string, string]
  expect(createVerify('RSA-SHA256').update(`${head}.${body}`).verify(publicKey, signature, 'base64url')).toBe(true)
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as { iss: string; iat: number; exp: number }
  expect(claims.iss).toBe('42')
  expect(claims.exp - claims.iat).toBeLessThanOrEqual(600)
  expect(create).toMatchObject({ auth: 'Bearer installation-token', body: { name: 'job-1', auto_init: true, private: false } })
  expect(seen.filter((s) => s.url.endsWith('/access_tokens'))).toHaveLength(1)
  expect(seen.filter((s) => s.url.endsWith('/labels')).map((s) => s.body['name'])).toEqual(LABELS)
})

test('files are written one at a time, and the link points to one exact commit', async () => {
  const [a] = await Promise.all(['a b.txt', 'c.txt', 'd.txt'].map((f) => client.putFile('job-1', `files/${f}`, Buffer.from('hi'), 'Add')))
  expect(a).toEqual({ url: 'https://github.com/Org/job-1/blob/c0ffee/files/a%20b.txt' })
  expect(overlap).toBe(false)
})

test('a merge by a bot does not count', async () => {
  expect(await client.mergedByPerson('job-1', 1)).toEqual({ login: 'person' })
  expect(await client.mergedByPerson('job-1', 2)).toBeNull()
  expect(await client.mergedByPerson('job-1', 3)).toBeNull()
  await expect(client.mergedByPerson('job-1', 4)).rejects.toThrow(/500/)
})
