import type { Address, Hex } from 'viem'
import { pool, rows } from '../db/pool.js'
import { logger } from '../logger.js'

export type KeeperCall = 'endSprint' | 'release' | 'openCaseWithoutReply'
const CALLS = { active: 'endSprint', in_review: 'release', disputed: 'openCaseWithoutReply' } as const

export interface Settler {
  escrow: Address
  settle(call: KeeperCall, onchainId: bigint): Promise<Hex>
}

/** Calls `endSprint`, `release` and `openCaseWithoutReply` when they are due. Anyone else can make the same calls. */
export async function runKeeper(chain: Settler): Promise<void> {
  const due = await rows<{ onchain_id: string; status: keyof typeof CALLS }>(pool,
    `SELECT onchain_id, sprints.status FROM sprints LEFT JOIN disputes d ON d.sprint_id = sprints.id
     WHERE escrow_address = $1 AND ((sprints.status = 'active' AND deadline < now()) OR (sprints.status = 'in_review' AND review_ends_at < now())
       OR (sprints.status = 'disputed' AND d.dispute_id IS NULL AND d.answer_by < now()))
     ORDER BY deadline`, [chain.escrow])
  for (const { onchain_id, status } of due) {
    const call = CALLS[status]
    try {
      logger.info({ call, onchainId: onchain_id, tx: await chain.settle(call, BigInt(onchain_id)) }, 'keeper settled a sprint')
    } catch (err) {
      // Expected when the block time is a little behind, or when the event of an earlier call is not read yet.
      logger.info({ call, onchainId: onchain_id, reason: err instanceof Error ? err.message.split('\n').slice(0, 4).join(' ') : String(err) }, 'keeper call not possible now')
    }
  }
}
