import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { logger } from '../logger.js'
import { one, pool, tx } from './pool.js'

const dir = fileURLToPath(new URL('./migrations/', import.meta.url))

/** Runs each new file in `migrations` once, in name order. */
export async function migrate(): Promise<void> {
  await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(7001)')
    await db.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())')
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (await one(db, 'SELECT 1 FROM migrations WHERE name = $1', [name])) continue
      await db.query(readFileSync(dir + name, 'utf8'))
      await db.query('INSERT INTO migrations (name) VALUES ($1)', [name])
      logger.info({ name }, 'migration applied')
    }
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await migrate()
  await pool.end()
}
