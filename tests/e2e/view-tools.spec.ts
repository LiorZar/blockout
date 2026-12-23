// Fork addition (2026): the cutaway never reaches the shot or an export, the framings and takes open on demand, and recent projects open from the welcome screen; see MODIFICATIONS.md.
import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

let app: ElectronApplication
let page: Page
let smokeDir: string

const launch = async (): Promise<void> => {
  app = await electron.launch({ args: ['out/main/index.js'], env: { ...process.env, BLOCKOUT_SMOKE_DIR: smokeDir, BLOCKOUT_CONFIG_DIR: join(smokeDir, 'config') } })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
}
const inStore = <T>(body: string): Promise<T> => page.evaluate(`(() => { const s = window.__blockout.store.getState(); ${body} })()`) as Promise<T>

test.beforeAll(async () => {
  const root = process.env.BLOCKOUT_E2E_ROOT || tmpdir()
  mkdirSync(root, { recursive: true })
  smokeDir = mkdtempSync(join(root, 'blockout-view-'))
  mkdirSync(join(smokeDir, 'config'), { recursive: true })
  await launch()
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
})

test.afterAll(async () => {
  await app?.close()
  if (smokeDir) rmSync(smokeDir, { recursive: true, force: true })
})

test('a closed room is cut open in the free view only', async () => {
  // A 10 m room of walls and a roof round one person, filmed from inside.
  await inStore(`
    s.addEntity('person.man', { x: 0, y: 0, z: 0 })
    s.mutate('room', (d) => {
      const sc = d.scenes[0]
      const wall = (id, x, y, z, w, h, dep) => sc.entities.push({ id, name: id, assetId: 'set.block', transform: { position: { x, y, z }, rotationY: 0, scale: 1 }, params: { width: w, height: h, depth: dep } })
      wall('roof', 0, 3, 0, 10, 0.2, 10); wall('n', 0, 0, -5, 10, 3, 0.2); wall('s', 0, 0, 5, 10, 3, 0.2); wall('e', 5, 0, 0, 0.2, 3, 10); wall('w', -5, 0, 0, 0.2, 3, 10)
      sc.shots[0].camera.marks = [{ id: 'c', time: 0, hold: 0, easeIn: 0, easeOut: 0, position: { x: 0, y: 1.6, z: 4 }, pan: 0, tilt: 0.1, roll: 0, focalLength: 24 }]
    })
    s.setMode('shoot')`)
  await page.waitForTimeout(400)
  const open = (): Promise<boolean> => page.evaluate('window.__blockout_scene.cutaway.open') as Promise<boolean>
  const frame = (): Promise<number[]> => page.evaluate('window.__blockout.renderRawForTest(0, 320, 180)') as Promise<number[]>
  await expect.poll(open).toBe(true)
  const cut = await frame()
  // The screen shows the floor of the room, not its roof: a click there reaches the person.
  const hit = await page.evaluate(`(() => {
    const sm = window.__blockout_scene, c = document.querySelector('canvas').getBoundingClientRect()
    const v = sm.visuals.get(window.__blockout.store.getState().scene().entities[0].id).root.position.clone(); v.y = 1.2
    v.project(sm.freeCam)
    return { x: c.left + (v.x + 1) / 2 * c.width, y: c.top + (1 - v.y) / 2 * c.height }
  })()`) as { x: number; y: number }
  await inStore('s.setSelection(null)')
  await page.mouse.click(hit.x, hit.y)
  expect(await inStore('return s.selection?.entityId === s.scene().entities[0].id')).toBe(true)
  await inStore('s.setSelection(null)')
  await page.getByRole('button', { name: /INSIDE/ }).click()
  await expect.poll(open).toBe(false)
  expect(await frame()).toEqual(cut)
  await page.getByRole('button', { name: /INSIDE/ }).click()
})

test('the framings and the take loop open under their button, one at a time', async () => {
  const wide = page.getByRole('button', { name: 'WS', exact: true })
  const rehearse = page.getByRole('button', { name: /Rehearse/ })
  await expect(wide).toHaveCount(0)
  await page.getByRole('button', { name: /^Framing/ }).click()
  await expect(wide).toBeVisible()
  await expect(page.getByRole('button', { name: 'OTS', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /^Takes/ }).click()
  await expect(wide).toHaveCount(0)
  await expect(rehearse).toBeVisible()
  await page.getByRole('button', { name: /^Takes/ }).click()
  await expect(rehearse).toHaveCount(0)
  // One immediate recording button, no twin.
  await expect(page.getByRole('button', { name: /Record camera/ })).toHaveCount(1)
})

test('the project just saved is on the welcome screen and opens from it', async () => {
  await inStore("s.mutate('name', (d) => { d.scenes[0].name = 'Come back' })")
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => inStore('return s.dirty')).toBe(false)
  await app.close()
  await launch()
  const recent = page.locator('.recent-project')
  await expect(recent).toHaveCount(1)
  await expect(recent.locator('.recent-name')).toHaveText('Smoke')
  await recent.locator('button').first().click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
  expect(await inStore('return s.scene().name')).toBe('Come back')
})
