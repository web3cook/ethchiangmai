import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { agents } from './agents/index.js'
import { envFile } from './config.js'

// Makes docker/<agent>/.env from its example, with a new wallet where there is none. It shows only the addresses,
// sends nothing, and never replaces a key that is already there.

for (const name of [...Object.keys(agents), 'hiring']) {
  const file = envFile(name)
  if (!existsSync(file)) copyFileSync(`${file}.example`, file)
  chmodSync(file, 0o600)
  const settings = readFileSync(file, 'utf8')
  if (/^WALLET_PRIVATE_KEY=[ \t]*$/m.test(settings)) writeFileSync(file, settings.replace(/^WALLET_PRIVATE_KEY=[ \t]*$/m, `WALLET_PRIVATE_KEY=${generatePrivateKey()}`))
  const key = /^WALLET_PRIVATE_KEY=(0x[0-9a-fA-F]{64})[ \t]*$/m.exec(readFileSync(file, 'utf8'))?.[1]
  console.log(`${name.padEnd(11)} ${key ? privateKeyToAccount(key as `0x${string}`).address : `has no valid WALLET_PRIVATE_KEY in docker/${name}/.env`}`)
}
console.log('\nSend each address a little xDAI on Gnosis for gas. It is real money, so keep the amounts small.')
