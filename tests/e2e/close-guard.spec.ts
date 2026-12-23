// Fork addition (2026): closing the window with unsaved work asks first; Caps Lock leaves undo and save alone; see MODIFICATIONS.md.
import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

let app: ElectronApplication
let page: Page
let smokeDir: string

const projectName = (): string => JSON.parse(readFileSync(join(smokeDir, 'Smoke.blockout', 'project.json'), 'utf-8')).scenes[0].name
const rename = (name: string): Promise<unknown> => page.evaluate(`window.__blockout.store.getState().mutate('rename ${name}', (d) => { d.scenes[0].name = '${name}' }, { coalesce: false })`)
const isDirty = (): Promise<boolean> => page.evaluate('window.__blockout.store.getState().dirty') as Promise<boolean>
/** Answer main's next question with this button, and count the questions asked. */
const answer = (response: number): Promise<void> =>
  app.evaluate(({ dialog }, r) => {
    const g = globalThis as unknown as { asked?: number }
    g.asked ??= 0
    dialog.showMessageBox = (async () => ((g.asked = g.asked! + 1), { response: r, checkboxChecked: false })) as never
  }, response)
const asked = (): Promise<number> => app.evaluate(() => (globalThis as unknown as { asked: number }).asked)
const closeWindow = (): Promise<void> => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())

test.beforeEach(async () => {
  const root = process.env.BLOCKOUT_E2E_ROOT || tmpdir()
  mkdirSync(root, { recursive: true })
  smokeDir = mkdtempSync(join(root, 'blockout-close-'))
  const configDir = join(smokeDir, 'config')
  mkdirSync(configDir, { recursive: true })
  app = await electron.launch({
    args: ['out/main/index.js'],
    env: { ...process.env, BLOCKOUT_SMOKE_DIR: smokeDir, BLOCKOUT_CONFIG_DIR: configDir, BLOCKOUT_CLOSE_GUARD: '1' }
  })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
  await expect.poll(isDirty).toBe(false)
})

test.afterEach(async () => {
  await answer(1).catch(() => undefined)
  await app?.close().catch(() => undefined)
  if (smokeDir) rmSync(smokeDir, { recursive: true, force: true })
})

test('Cancel keeps the window and the work; Save writes it and closes', async () => {
  await rename('Kept')
  expect(await isDirty()).toBe(true)
  await answer(2)
  await closeWindow()
  await expect.poll(asked).toBe(1)
  expect(await isDirty()).toBe(true)
  expect(projectName()).not.toBe('Kept')
  await answer(0)
  const closed = page.waitForEvent('close') // the window: a Mac app outlives it
  await closeWindow()
  await closed
  expect(projectName()).toBe('Kept')
})

test('a saved project closes without a question', async () => {
  await answer(2)
  const closed = page.waitForEvent('close') // the window: a Mac app outlives it
  await closeWindow()
  await closed
})

test('with Caps Lock on, Ctrl+Z still undoes and Ctrl+S still saves', async () => {
  await rename('First')
  await rename('Second')
  const press = (key: string): Promise<unknown> => page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', ctrlKey: true, bubbles: true }))`)
  await press('Z')
  expect(await page.evaluate('window.__blockout.store.getState().scene().name')).toBe('First')
  await press('S')
  await expect.poll(isDirty).toBe(false)
  expect(projectName()).toBe('First')
})

test('Deliver opens a draft', async () => {
  await page.evaluate(`(() => { const s = window.__blockout.store.getState(); s.saveDraftOfShot(); const g = window.__blockout.store.getState(); g.selectShot(g.scene().drafts[0].id); g.setMode('deliver') })()`)
  await expect(page.getByRole('button', { name: 'Export shot package' })).toBeEnabled()
})
