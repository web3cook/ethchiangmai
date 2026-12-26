import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from 'vitest'
import { PinataClient } from '../src/ipfs.js'

test('evidence is uploaded to the given address, and a bad answer is refused', async () => {
  let answer: object = { data: { cid: 'bafyabc123' } }
  const seen: { auth?: string | undefined; body: string }[] = []
  const server = createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (part: Buffer) => parts.push(part))
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, body: Buffer.concat(parts).toString() })
      res.setHeader('content-type', 'application/json').end(JSON.stringify(answer))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    const ipfs = new PinataClient('made-up', `http://127.0.0.1:${(server.address() as AddressInfo).port}/v3/files`)
    expect(await ipfs.add('evidence.json', '{"name":"Evidence"}')).toBe('/ipfs/bafyabc123')
    expect(seen[0]!.auth).toBe('Bearer made-up')
    expect(seen[0]!.body).toContain('{"name":"Evidence"}')
    expect(seen[0]!.body).toContain('name="network"\r\n\r\npublic')

    answer = { data: { cid: '../elsewhere' } }
    await expect(ipfs.add('evidence.json', '{}')).rejects.toThrow('no usable file address')
  } finally { server.close() }
})
