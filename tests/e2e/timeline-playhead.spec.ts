// Fork addition (2026): the playhead stands at its time on the ruler and the lanes; see MODIFICATIONS.md.
/**
 * The playhead, the ruler's ticks and the mark pills share one x per time, with
 * the lanes scrolled or not, and a click on the ruler seeks to the time under
 * it. All 180° crossings are one chip that steps through them, and many warning
 * chips don't push the transport out of the toolbar.
 */
import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const DURATION = 34

let app: ElectronApplication
let page: Page
let smokeDir: string

const left = (selector: string): Promise<number> =>
  page.evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().left`) as Promise<number>
const tick = (t: number): Promise<number> => left(`.ruler-tick:nth-child(${t + 1})`)
const seek = async (t: number): Promise<void> => {
  await page.evaluate(`window.__blockout.store.getState().setTime(${t})`)
  await expect(page.locator('.timeline-time')).toContainText(`t=${t.toFixed(1)}s`)
}

test.beforeAll(async () => {
  const root = process.env.BLOCKOUT_E2E_ROOT || tmpdir()
  mkdirSync(root, { recursive: true })
  smokeDir = mkdtempSync(join(root, 'blockout-playhead-'))
  const configDir = join(smokeDir, 'config')
  mkdirSync(configDir, { recursive: true })
  app = await electron.launch({
    args: ['out/main/index.js'],
    env: { ...process.env, BLOCKOUT_SMOKE_DIR: smokeDir, BLOCKOUT_CONFIG_DIR: configDir }
  })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
  await page.evaluate(`(() => {
    const s = window.__blockout.store.getState()
    s.setMode('shoot')
    const shotId = s.shot().id
    s.mutate('long shot', (doc) => {
      const scene = doc.scenes.find((sc) => sc.shots.some((sh) => sh.id === shotId))
      const shot = scene.shots.find((sh) => sh.id === shotId)
      shot.duration = ${DURATION}
      shot.camera.marks = [0, 10, 17, 34].map((time, i) => ({
        id: 'cam-' + i, time, hold: 0, easeIn: 0, easeOut: 0,
        position: { x: 0, y: 1.6, z: 5 + i }, pan: 0, tilt: 0, roll: 0, focalLength: 35
      }))
    })
  })()`)
  await expect(page.locator('.ruler-tick')).toHaveCount(DURATION + 1)
})

test.afterAll(async () => {
  await app?.close()
  if (smokeDir) rmSync(smokeDir, { recursive: true, force: true })
})

test('the playhead stands on its tick and on a mark at the same time', async () => {
  for (const [t, mark] of [[0, 1], [10, 2], [17, 3], [34, 4]] as const) {
    await seek(t)
    const x = await tick(t)
    expect(Math.abs((await left('.timeline-ruler .playhead')) - x)).toBeLessThan(1)
    expect(Math.abs((await left('.timeline-content > .playhead-lanes .playhead')) - x)).toBeLessThan(1)
    expect(Math.abs((await left(`.timeline-track-lane .mark-pill:nth-child(${mark})`)) - x)).toBeLessThan(1)
  }
  expect(await page.evaluate(`(() => { const b = document.querySelector('.timeline-body'); return b.scrollWidth - b.clientWidth })()`)).toBe(0)
})

test('a click on the ruler seeks to the time under it', async () => {
  const box = (await page.locator('.timeline-ruler').boundingBox())!
  await page.mouse.click((await tick(5)) + 0.5, box.y + box.height / 2)
  const time = (await page.evaluate('window.__blockout.store.getState().time')) as number
  expect(Math.abs(time - 5)).toBeLessThan(0.1)
})

test('the ruler and its playhead stay in view when the lanes scroll', async () => {
  await seek(10)
  const [scrolled, rulerOffset] = (await page.evaluate(`(() => {
    const spacer = document.createElement('div')
    spacer.style.height = '900px'
    document.querySelector('.timeline-content').append(spacer)
    const body = document.querySelector('.timeline-body')
    body.scrollTop = 400
    const result = [body.scrollTop, document.querySelector('.timeline-ruler').getBoundingClientRect().top - body.getBoundingClientRect().top]
    return result
  })()`)) as [number, number]
  expect(scrolled).toBe(400)
  expect(Math.abs(rulerOffset)).toBeLessThan(1)
  expect(Math.abs((await left('.timeline-ruler .playhead')) - (await left('.timeline-content > .playhead-lanes .playhead')))).toBeLessThan(1)
  const line = (await page.locator('.timeline-content > .playhead-lanes .playhead').boundingBox())!
  const body = (await page.locator('.timeline-body').boundingBox())!
  expect(line.y + line.height).toBeGreaterThanOrEqual(body.y + body.height - 1)
  await page.evaluate(`document.querySelector('.timeline-content').lastElementChild.remove()`)
})

test('the 180° crossings are one chip, and a click goes to the next one', async () => {
  await page.evaluate(`(() => {
    const s = window.__blockout.store.getState()
    s.addEntity('person.man', { x: -2, y: 0, z: 0 })
    s.addEntity('person.woman', { x: 2, y: 0, z: 0 })
    const shotId = s.shot().id
    s.mutate('cross the line', (doc) => {
      const shot = doc.scenes.flatMap((sc) => sc.shots).find((sh) => sh.id === shotId)
      shot.camera.marks.forEach((m, i) => { m.position = { x: 0, y: 1.6, z: i % 2 ? -5 : 5 } })
    })
  })()`)
  const chip = page.locator('.warning-chip', { hasText: '180° line crossed' })
  await expect(chip).toHaveCount(1)
  await expect(chip).toContainText('×3')
  await seek(0)
  for (const t of [10, 17, 34, 10]) {
    await chip.click()
    await expect(page.locator('.timeline-time')).toContainText(`t=${t.toFixed(1)}s`)
  }
  expect(await page.evaluate('window.__blockout.store.getState().selection')).toEqual({ kind: 'mark', entityId: 'camera', markId: 'cam-1' })
})

test('many warning chips leave the transport and the time in view', async () => {
  await page.evaluate(`(() => {
    const box = document.querySelector('.timeline-warnings')
    for (let i = 0; i < 40; ++i) {
      const chip = document.createElement('span')
      chip.className = 'warning-chip test-chip'
      chip.textContent = '180° line crossed: cam mark ' + i
      box.append(chip)
    }
  })()`)
  const bar = (await page.locator('.timeline-toolbar').boundingBox())!
  const time = (await page.locator('.timeline-time').boundingBox())!
  await page.screenshot({ path: process.env.BLOCKOUT_VISUAL_DIR ? join(process.env.BLOCKOUT_VISUAL_DIR, 'timeline-playhead.png') : test.info().outputPath('timeline-playhead.png') })
  await page.evaluate(`document.querySelectorAll('.test-chip').forEach((c) => c.remove())`)
  expect(time.y).toBeGreaterThanOrEqual(bar.y)
  expect(time.y + time.height).toBeLessThanOrEqual(bar.y + bar.height)
})
