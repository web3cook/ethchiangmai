import { readFileSync } from 'node:fs'
import { toFunctionSelector, type AbiFunction } from 'viem'
import { expect, test } from 'vitest'
import { escrowAbi, sprintTermsTypes, usdcAbi } from '../src/chain.js'

const load = (name: string): AbiFunction[] => JSON.parse(readFileSync(new URL(`../../contracts/abi/${name}.json`, import.meta.url), 'utf8')) as AbiFunction[]
const shape = (p: readonly { type: string; components?: readonly unknown[] }[]): unknown => p.map((x) => x.components ? [x.type, shape(x.components as never)] : x.type)

test.each([['SprintEscrow', escrowAbi], ['TestUSDC', usdcAbi]] as const)('the calls used here match the published %s contract', (name, abi) => {
  const published = load(name)
  for (const item of abi) {
    if (item.type !== 'function') continue
    const same = published.find((p) => p.type === 'function' && toFunctionSelector(p) === toFunctionSelector(item as AbiFunction))
    expect(same, item.name).toBeDefined()
    expect([item.name, shape(item.outputs), item.stateMutability]).toEqual([same!.name, shape(same!.outputs), same!.stateMutability])
  }
})

test('the signed terms have the fields of the contract, in the same order', () => {
  const terms = load('SprintEscrow').find((f) => f.name === 'fundSprint')!.inputs[0] as unknown as { components: { name: string; type: string }[] }
  expect(sprintTermsTypes.SprintTerms.map((f) => [f.name, f.type])).toEqual(terms.components.map((c) => [c.name, c.type]))
})
