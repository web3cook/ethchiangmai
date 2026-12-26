// Makes the agent's wallet once and tops it up with pretend xDAI. Works only on the local copy of Gnosis.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const { generatePrivateKey, privateKeyToAccount } = createRequire('/app/')('viem/accounts')
const { RPC_URL, CHAIN_ID } = process.env
const FILE = '/data/wallet.key'
const TOP_UP = 10n ** 20n // 100 xDAI

async function rpc(method, params = []) {
  const res = await fetch(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const { result, error } = await res.json()
  if (error) throw new Error(error.message)
  return result
}

const id = String(BigInt(await rpc('eth_chainId')))
if (id !== CHAIN_ID || id === '100') throw new Error(`This is not the local copy of Gnosis. It has chain ID ${id}`)

if (!existsSync(FILE)) writeFileSync(FILE, generatePrivateKey(), { mode: 0o600 })
const { address } = privateKeyToAccount(readFileSync(FILE, 'utf8').trim())
if (BigInt(await rpc('eth_getBalance', [address, 'latest'])) < TOP_UP / 10n) await rpc('anvil_setBalance', [address, `0x${TOP_UP.toString(16)}`])
console.log(`Throwaway wallet on the local copy of Gnosis: ${address}`)
