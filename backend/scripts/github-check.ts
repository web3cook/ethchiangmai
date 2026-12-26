import { createSign } from 'node:crypto'
import { config } from '../src/config.js'
import { fetchWithTimeout } from '../src/utils/fetchWithTimeout.js'

// Asks GitHub who the App is and what it may do. It only reads, and changes nothing.
const { org, appId, installationId, privateKey } = config.github
const missing = Object.entries({ GITHUB_APP_ID: appId, GITHUB_INSTALLATION_ID: installationId, GITHUB_APP_PRIVATE_KEY: privateKey }).filter(([, v]) => !v).map(([k]) => k)
if (missing.length || !privateKey) {
  console.error(`Still missing in .env: ${missing.join(', ')}`)
  process.exit(1)
}

const b64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
const now = Math.floor(Date.now() / 1000)
const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 300, iss: appId })}`
let signature = ''
try { signature = createSign('RSA-SHA256').update(unsigned).sign(privateKey, 'base64url') } catch {
  console.error('GITHUB_APP_PRIVATE_KEY cannot be read as a key. Run: npm run github:key -- <path to the .pem file>')
  process.exit(1)
}
const jwt = `${unsigned}.${signature}`

const res = await fetchWithTimeout(`https://api.github.com/app/installations/${installationId}`, {
  headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${jwt}`, 'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'agent-marketplace-backend' },
})
if (!res.ok) {
  const hint = res.status === 401 ? 'GITHUB_APP_ID and the private key do not belong together.' : res.status === 404 ? 'GITHUB_APP_ID or GITHUB_INSTALLATION_ID is wrong, or the App is not installed.' : ''
  console.error(`GitHub answered ${res.status}. ${hint}`)
  process.exit(1)
}
const found = await res.json() as { app_slug: string; account: { login: string }; repository_selection: string; permissions: Record<string, string>; suspended_at: string | null }

const checks: [boolean, string][] = [
  [found.account.login.toLowerCase() === org.toLowerCase(), `installed on ${org} (found: ${found.account.login})`],
  [found.repository_selection === 'all', `has access to all repositories (found: ${found.repository_selection})`],
  [found.suspended_at === null, 'not suspended'],
  ...['administration', 'contents', 'issues'].map((p): [boolean, string] => [found.permissions[p] === 'write', `${p}: read and write (found: ${found.permissions[p] ?? 'none'})`]),
  [['read', 'write'].includes(found.permissions['pull_requests'] ?? ''), `pull requests: read (found: ${found.permissions['pull_requests'] ?? 'none'})`],
]
console.log(`Signed in as the GitHub App "${found.app_slug}"`)
for (const [ok, text] of checks) console.log(`${ok ? 'OK     ' : 'PROBLEM'} ${text}`)
if (checks.some(([ok]) => !ok)) {
  console.error('Fix the problems on GitHub. After a permission change, the organisation must also accept it.')
  process.exit(1)
}
console.log('GitHub is ready. Restart the backend to use it.')
