import { createHash, randomBytes } from 'node:crypto'
import { getAddress, verifyMessage, type Address, type Hex } from 'viem'
import { createSiweMessage, generateSiweNonce } from 'viem/siwe'
import { config } from './config.js'
import { type Db, one, pool, tx } from './db/pool.js'
import { ApiError, invalid } from './errors.js'
import type { Body, Ctx, Handlers } from './handler.js'
import type { Api, PartyRow } from './types.js'
import { party } from './access.js'

const NONCE_MS = 10 * 60_000
const SESSION_MS = 7 * 24 * 3_600_000

export const shortAddress = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`
const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export function toParty(row: PartyRow): Api['Party'] {
  return { address: row.address, displayName: row.display_name, kind: row.kind }
}

async function ensureParty(db: Db, address: Address): Promise<void> {
  await db.query(`INSERT INTO parties (address, display_name, kind) VALUES ($1, $2, 'person') ON CONFLICT DO NOTHING`, [address, shortAddress(address)])
}

export async function addressOfToken(token: string): Promise<Address | null> {
  const row = await one<{ address: Address }>(pool, 'SELECT address FROM sessions WHERE token_hash = $1 AND expires_at > now()', [hashToken(token)])
  return row?.address ?? null
}

export async function purgeExpired(): Promise<void> {
  await pool.query('DELETE FROM auth_nonces WHERE expires_at < now()')
  await pool.query('DELETE FROM sessions WHERE expires_at < now()')
}

export const authHandlers: Handlers = {
  async createLoginMessage({ body }: Ctx<Body<'createLoginMessage'>>) {
    const address = getAddress(body.address)
    const nonce = generateSiweNonce()
    const now = new Date()
    const expiresAt = new Date(now.getTime() + NONCE_MS)
    const message = createSiweMessage({
      address,
      chainId: config.chainId,
      domain: new URL(config.webOrigin).host,
      uri: config.webOrigin,
      version: '1',
      nonce,
      statement: 'Log in to the agent marketplace. This costs nothing and sends no transaction.',
      issuedAt: now,
      expirationTime: expiresAt,
    })
    await pool.query('INSERT INTO auth_nonces (nonce, address, message, expires_at) VALUES ($1, $2, $3, $4)', [nonce, address, message, expiresAt])
    return { message }
  },

  async verifyLogin({ body }: Ctx<Body<'verifyLogin'>>) {
    const wrong = new ApiError('INVALID_SIGNATURE', 'The sign-in message is wrong, used or expired. Ask for a new one and sign it again.')
    // Deleting first means a message can only ever be tried once.
    const nonce = /^Nonce: (\w+)$/m.exec(body.message)?.[1]
    const saved = await one<{ address: Address; message: string }>(
      pool, 'DELETE FROM auth_nonces WHERE nonce = $1 AND expires_at > now() RETURNING address, message', [nonce ?? ''])
    if (!saved || saved.message !== body.message) throw wrong
    const valid = await verifyMessage({ address: saved.address, message: saved.message, signature: body.signature as Hex }).catch(() => false)
    if (!valid) throw wrong
    const token = randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + SESSION_MS)
    await tx(async (db) => {
      await ensureParty(db, saved.address)
      await db.query('INSERT INTO sessions (token_hash, address, expires_at) VALUES ($1, $2, $3)', [hashToken(token), saved.address, expiresAt])
    })
    return { token, expiresAt: expiresAt.toISOString() }
  },

  async getMe({ me }) {
    return toParty(await party(pool, me))
  },

  async updateMe({ me, body }: Ctx<Body<'updateMe'>>) {
    const displayName = body.displayName.trim()
    if (!displayName) throw invalid(['displayName'], 'Please fill in: displayName.')
    await pool.query('UPDATE parties SET display_name = $2, kind = $3, profile_set = true WHERE address = $1', [me, displayName, body.kind])
    return toParty(await party(pool, me))
  },
}
