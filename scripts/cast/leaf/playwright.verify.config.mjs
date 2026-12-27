import { defineConfig } from '@playwright/test'

process.env.BLOCKOUT_MCP_PORT ??= '0'

export default defineConfig({
  testDir: '.',
  testMatch: ['verify-leaf-blockout.spec.ts'],
  timeout: 300_000,
  retries: 0,
  workers: 1,
  reporter: [['list']]
})
