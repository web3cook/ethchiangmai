import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { toEventSelector, toFunctionSelector, type Abi, type AbiEvent, type AbiFunction } from 'viem'
import { expect, test } from 'vitest'
import { escrowAbi } from '../src/chain/abi.js'

const path = process.env['ESCROW_ABI_FILE'] ?? fileURLToPath(new URL('../../contracts/abi/SprintEscrow.json', import.meta.url))

test.skipIf(!existsSync(path))('our ABI matches the one published by the contracts folder', () => {
  const describe = (abi: Abi): string[] => abi.flatMap((item) => {
    if (item.type === 'event') return [`${toEventSelector(item as AbiEvent)} ${item.inputs.map((i) => `${i.name}:${'indexed' in i && i.indexed ? 1 : 0}`).join()}`]
    if (item.type !== 'function') return []
    const types = (list: AbiFunction['outputs']): unknown[] => list.map((o) => ['components' in o ? (o.components as AbiFunction['outputs']).map((c) => [c.name, c.type]) : o.type])
    return [`${toFunctionSelector(item)} ${JSON.stringify(types(item.outputs))}`]
  })
  const published = describe(JSON.parse(readFileSync(path, 'utf8')) as Abi)
  for (const ours of describe(escrowAbi)) expect(published).toContain(ours)
})
