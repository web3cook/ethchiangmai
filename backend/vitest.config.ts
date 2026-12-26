import { defineConfig } from 'vitest/config'

if (!process.env['TEST_DATABASE_URL']) throw new Error('Set TEST_DATABASE_URL. The tests delete everything in that database. See README.md')

export default defineConfig({
  test: {
    // All test files share one database, so they take turns.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      DATABASE_URL: process.env['TEST_DATABASE_URL'],
      DEMO_MODE: 'true',
      LOG_LEVEL: process.env['LOG_LEVEL'] ?? 'silent',
      DEPLOYMENTS_FILE: 'none',
      ESCROW_ADDRESS: '', USDC_ADDRESS: '', RPC_URL: '', KEEPER_PRIVATE_KEY: '', GITHUB_APP_ID: '', PINATA_JWT: '', PINATA_UPLOAD_URL: '',
      WEB_ORIGIN: 'http://localhost:3000',
      PUBLIC_API_URL: 'http://localhost:3001/api/v1',
    },
  },
})
