import { one, pool, tx } from '../db/pool.js'
import { logger } from '../logger.js'
import { withRetry } from '../utils/retry.js'
import { applyEvent } from './apply.js'
import type { ChainEvent, ChainPort } from './client.js'

export interface EventSource extends ChainPort {
  blockNumber(): Promise<bigint>
  events(fromBlock: bigint, toBlock: bigint): Promise<ChainEvent[]>
}

/**
 * Reads contract events into the database.
 * - Each event and the note that it was applied are saved together, so reading it twice is harmless.
 * - If an event fails, reading stops there and tries again next time. It never moves past it.
 */
export class ChainReader {
  constructor(private readonly chain: EventSource, private readonly opts: { source: string; startBlock: bigint; confirmations: bigint; range: bigint }) {}

  async sync(): Promise<void> {
    const { source, confirmations, range } = this.opts
    const latest = await withRetry(() => this.chain.blockNumber(), { label: 'chain:blockNumber' }) - confirmations
    const saved = await one<{ last_block: string }>(pool, 'SELECT last_block FROM chain_cursor WHERE source = $1', [source])
    let from = saved ? BigInt(saved.last_block) + 1n : this.opts.startBlock
    while (from <= latest) {
      const to = from + range - 1n < latest ? from + range - 1n : latest
      const start = from
      const events = await withRetry(() => this.chain.events(start, to), { label: 'chain:events' })
      for (const event of events) await this.apply(event)
      await pool.query('INSERT INTO chain_cursor (source, last_block) VALUES ($1, $2) ON CONFLICT (source) DO UPDATE SET last_block = excluded.last_block', [source, to.toString()])
      from = to + 1n
    }
  }

  private async apply(event: ChainEvent): Promise<void> {
    await tx(async (db) => {
      const fresh = await db.query('INSERT INTO chain_logs (source, tx_hash, log_index) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [this.opts.source, event.txHash, event.logIndex])
      if (fresh.rowCount === 0) return
      await applyEvent(db, this.chain, event)
      logger.info({ event: event.name, tx: event.txHash }, 'contract event applied')
    })
  }
}
