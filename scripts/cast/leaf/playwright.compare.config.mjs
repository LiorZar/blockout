import { defineConfig } from '@playwright/test'

process.env.BLOCKOUT_MCP_PORT ??= '0'

export default defineConfig({
  testDir: '.',
  testMatch: ['compare-leaf-3d.spec.ts'],
  timeout: 360_000,
  retries: 0,
  workers: 1,
  reporter: [['list']]
})
