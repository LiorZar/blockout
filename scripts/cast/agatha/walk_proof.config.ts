import { defineConfig } from '@playwright/test'

process.env.BLOCKOUT_MCP_PORT ??= '0'

export default defineConfig({
  testDir: '.',
  testMatch: /walk_proof\.spec\.ts/,
  timeout: 240_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' }
})
