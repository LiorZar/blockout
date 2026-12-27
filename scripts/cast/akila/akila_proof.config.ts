import { defineConfig } from '@playwright/test'

process.env.BLOCKOUT_MCP_PORT ??= '0'

export default defineConfig({
  testDir: '.',
  testMatch: /akila_proof\.spec\.ts/,
  timeout: 360_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' }
})
