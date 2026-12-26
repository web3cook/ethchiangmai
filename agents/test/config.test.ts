import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { generatePrivateKey } from 'viem/accounts'
import { loadConfig } from '../src/config.js'

beforeEach(() => {
  vi.stubEnv('WALLET_PRIVATE_KEY', generatePrivateKey())
  vi.stubEnv('DEPLOYMENTS_FILE', '/none.json')
})
afterEach(() => vi.unstubAllEnvs())

test('uses real Gnosis when no chain is set', () => {
  vi.stubEnv('CHAIN_ID', '')
  expect(loadConfig().chainId).toBe(100)
})

test.each([100, 1000100, 31337])('accepts chain %i', (id) => {
  vi.stubEnv('CHAIN_ID', String(id))
  expect(loadConfig().chainId).toBe(id)
})

test.each(['1', '10200', '100100', 'gnosis'])('refuses chain %s', (id) => {
  vi.stubEnv('CHAIN_ID', id)
  expect(() => loadConfig()).toThrow('CHAIN_ID must be')
})
