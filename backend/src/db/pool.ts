import pg from 'pg'
import { config } from '../config.js'
import { logger } from '../logger.js'

export const pool = new pg.Pool({ connectionString: config.databaseUrl })
pool.on('error', (err) => logger.error({ err }, 'idle database connection failed'))

export type Row = pg.QueryResultRow
export type Db = Pick<pg.PoolClient, 'query'>

export async function rows<T extends Row>(db: Db, text: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(text, params)).rows
}

export async function one<T extends Row>(db: Db, text: string, params: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(db, text, params))[0]
}

export async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let broken: Error | undefined
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch((e: Error) => { broken = e })
    throw err
  } finally {
    client.release(broken)
  }
}
