import { createPrivateKey } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

function fail(why: string): never {
  console.error(why)
  process.exit(1)
}

// Puts the .pem file from GitHub into .env as one line. It never shows the key.
const [pem, envFile = '.env'] = process.argv.slice(2)
if (!pem || !existsSync(pem)) fail('Usage: npm run github:key -- <path to the .pem file>')
if (!existsSync(envFile)) fail(`${envFile} is missing. Copy .env.example to .env first`)

const key = readFileSync(pem, 'utf8').trim()
let type: string | undefined
try { type = createPrivateKey(key).asymmetricKeyType } catch { /* reported below */ }
if (type !== 'rsa') fail('This file is not an RSA private key. Download it again from the GitHub App page')

const kept = readFileSync(envFile, 'utf8').trimEnd().split('\n').filter((l) => !/^\s*(export\s+)?GITHUB_APP_PRIVATE_KEY(_FILE)?\s*=/.test(l))
writeFileSync(envFile, `${kept.join('\n')}\nGITHUB_APP_PRIVATE_KEY=${key.replaceAll(/\r?\n/g, '\\n')}\n`)
chmodSync(envFile, 0o600)
console.log(`Saved the key in ${envFile}. Next: npm run github:check`)
