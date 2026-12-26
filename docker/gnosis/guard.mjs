// Runs before anything that holds a key on real Gnosis. Stops on a wrong network, or on a key that everybody knows.
import { createRequire } from 'node:module'

const need = createRequire('/app/')
const { privateKeyToAccount, mnemonicToAccount } = need('viem/accounts')
const { createPublicClient, formatEther, http } = need('viem')
const stop = (why) => { console.error(`Not started: ${why}`); process.exit(1) }

const key = process.env[process.argv[2]]?.trim()
if (!/^0x[0-9a-fA-F]{64}$/.test(key ?? '')) stop(`${process.argv[2]} is missing or not a private key`)
const { address } = privateKeyToAccount(key)

// The wallets that Foundry and Hardhat give to every developer. Bots empty them at once on a real network.
const TEST_WORDS = 'test test test test test test test test test test test junk'
for (let addressIndex = 0; addressIndex < 100; addressIndex++)
  if (mnemonicToAccount(TEST_WORDS, { addressIndex }).address === address) stop(`${address} is a public test wallet`)
if (/^0x0{60}/.test(key)) stop(`${address} has a key that is easy to guess`)

const chain = createPublicClient({ transport: http(process.env.RPC_URL) })
if (process.env.CHAIN_ID !== '100' || (await chain.getChainId()) !== 100) stop('this is not real Gnosis, chain 100')
console.log(`Real Gnosis. Wallet ${address} has ${formatEther(await chain.getBalance({ address }))} xDAI`)
