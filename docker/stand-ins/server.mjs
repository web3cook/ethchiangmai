// Local stand-ins for services that cannot be used with a copy of Gnosis: IPFS uploads, a block explorer and the
// Kleros website. Everything stays on this computer, and every page says that it is simulated.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'

const { RPC_URL, KLEROS = '0x9C1dA9A04925bDfDedf0f6421bC7EEa8305F9002' } = process.env
const MAX_BYTES = 5_000_000
const STAGES = ['evidence', 'commit', 'vote', 'appeal', 'execution']

const fileOf = (id) => `/data/${id}`
const saveFixed = (id, text) => writeFileSync(fileOf(id), text)

// The question and policy that jurors would read. On Gnosis these are on IPFS.
saveFixed('localpolicy', readFileSync('/template/policy.md', 'utf8'))
saveFixed('localquestion', readFileSync('/template/meta-evidence.json', 'utf8').replaceAll('__POLICY_URI__', '/ipfs/localpolicy'))

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const page = (title, rows, note = '') => `<!doctype html><meta charset="utf-8"><title>${escape(title)}</title>
<style>body{font:16px/1.5 system-ui;max-width:46rem;margin:2rem auto;padding:0 1rem}b.note{display:block;background:#fff3cd;color:#533f03;padding:.75rem 1rem;border-radius:.5rem}td{padding:.25rem 1rem .25rem 0;vertical-align:top;overflow-wrap:anywhere}pre{background:#eee;color:#111;padding:.75rem;overflow:auto}</style>
<b class="note">Local copy of Gnosis. Nothing here is on the real network, and the money has no value.</b>
<h1>${escape(title)}</h1><table>${rows.map(([k, v]) => `<tr><td>${escape(k)}<td>${escape(v)}`).join('')}</table>${note}`

async function rpc(method, params) {
  const res = await fetch(RPC_URL, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const { result, error } = await res.json()
  if (error) throw new Error(error.message)
  return result
}

async function transaction(hash) {
  const receipt = await rpc('eth_getTransactionReceipt', [hash])
  if (!receipt) return [404, page('Transaction not found', [['Hash', hash]])]
  return [200, page('Transaction', [
    ['Hash', hash], ['Result', receipt.status === '0x1' ? 'Success' : 'Failed'], ['Block', BigInt(receipt.blockNumber)],
    ['From', receipt.from], ['To', receipt.to ?? 'New contract'], ['Events', receipt.logs.length],
  ])]
}

async function klerosCase(id) {
  const word = BigInt(id).toString(16).padStart(64, '0')
  const call = (selector) => rpc('eth_call', [{ to: KLEROS, data: selector + word }, 'latest'])
  let info
  // 0x564a565d is disputes(uint256).
  try { info = (await call('0x564a565d')).slice(2).match(/.{64}/g) } catch { return [404, page(`Kleros case ${id} not found`, [])] }
  const isDone = BigInt(`0x${info[7]}`) === 1n
  const command = `docker compose exec gnosis-fork fork ruling ${id} 1`
  return [200, page(`Kleros case ${id}`, [
    ['Opened by', `0x${info[1].slice(24)}`], ['Stage', STAGES[Number(BigInt(`0x${info[3]}`))]], ['Ruling carried out', isDone ? 'Yes, simulated' : 'No'],
  ], isDone ? '' : `<p>This case is in a copy of the real Kleros contract. No real juror will see it, so give a <strong>simulated</strong> ruling from the repository folder. 1 is the user's split, 2 is the agent's split and 0 is no vote.<pre>${command}</pre>`)]
}

/** Answers like Pinata's upload address, but keeps the file here. The ID starts with "local", so it cannot be taken for a real one. */
async function upload(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BYTES) return [413, { error: 'Too large' }]
    chunks.push(chunk)
  }
  const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData()
  const file = form.get('file')
  if (!file || typeof file === 'string') return [400, { error: 'No file' }]
  const content = Buffer.from(await file.arrayBuffer())
  const cid = `local${createHash('sha256').update(content).digest('hex')}`
  writeFileSync(fileOf(cid), content)
  return [200, { data: { cid } }]
}

async function answer(req) {
  const { pathname } = new URL(req.url, 'http://localhost')
  if (req.method === 'POST' && pathname === '/v3/files') return upload(req)
  if (req.method !== 'GET') return [405, { error: 'Not supported' }]
  if (pathname === '/health') return [200, { ok: true }]
  const [, kind, id] = /^\/(ipfs|tx|case)\/([a-zA-Z0-9]+)$/.exec(pathname) ?? []
  if (kind === 'ipfs' && existsSync(fileOf(id))) return [200, readFileSync(fileOf(id)), 'text/plain; charset=utf-8']
  if (kind === 'tx' && /^0x[0-9a-f]{64}$/i.test(id)) return transaction(id)
  if (kind === 'case' && /^\d{1,18}$/.test(id)) return klerosCase(id)
  return [404, page('Not found', [])]
}

const server = createServer((req, res) => {
  answer(req)
    .catch((err) => {
      console.error(err)
      return [502, page('The local copy of Gnosis did not answer', [])]
    })
    .then(([status, body, type]) => {
      const isText = typeof body === 'string' || Buffer.isBuffer(body)
      res.writeHead(status, { 'content-type': type ?? (isText ? 'text/html; charset=utf-8' : 'application/json'), 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' })
      res.end(isText ? body : JSON.stringify(body))
    })
})
server.listen(3002, () => console.log('Stand-ins for IPFS, the block explorer and the Kleros website are running'))
process.on('SIGTERM', () => server.close(() => process.exit(0)))
