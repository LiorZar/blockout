import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: 'verify_cast_clip.spec.ts',
  timeout: 480_000,
  retries: 0,
  workers: 1,
  reporter: [['list']]
})
