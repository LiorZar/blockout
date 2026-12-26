/**
 * E2E test for in-app Project Cast UI controls (Library Project Cast panel
 * + interactive MissingCastBanner "Pack Cast Now" button).
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import net from 'net'

let app: ElectronApplication
let page: Page
let workDir: string

async function freePort(): Promise<number> {
  const srv = net.createServer()
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const p = (srv.address() as net.AddressInfo).port
  await new Promise<void>((r) => srv.close(() => r()))
  return p
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'blockout-cast-ui-'))
  const configDir = join(workDir, 'config')
  mkdirSync(configDir, { recursive: true })
  const env = {
    ...process.env,
    BLOCKOUT_SMOKE_DIR: workDir,
    BLOCKOUT_CONFIG_DIR: configDir,
    BLOCKOUT_MCP_PORT: String(await freePort())
  } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['out/main/index.js'], env })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
})

test.afterAll(async () => {
  await app?.close()
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

test('Library shows Project Cast controls and MissingCastBanner exposes Pack Cast Now', async () => {
  await expect(page.getByText(/Project Cast \(0 chars · 0 props · 0 clips\)/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Import Cast Character/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Import Held Prop/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Import Animation Clip/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Pack Cast into Project/ })).toBeVisible()

  // Inject an unresolved custom cast entity into the open scene and verify the banner + action button appear.
  await page.evaluate(() => {
    const st = (window as any).__blockout.store.getState()
    st.mutate('test add missing cast', (doc: any) => {
      const sc = doc.scenes.find((s: any) => s.id === st.sceneId)
      sc.entities.push({
        id: 'ent_missing_hero',
        assetId: 'person.mocap.missing_hero',
        name: 'Missing Hero',
        transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale: 1 }
      })
    })
  })

  await expect(page.getByText(/Missing cast models:/)).toBeVisible()
  await expect(page.getByText('person.mocap.missing_hero')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pack Cast Now' })).toBeVisible()

  // Clicking Pack Cast Now reports unresolved gracefully via toast without crashing.
  await page.getByRole('button', { name: 'Pack Cast Now' }).click()
  await expect(page.getByText(/still missing: person\.mocap\.missing_hero/)).toBeVisible({ timeout: 10_000 })
})
