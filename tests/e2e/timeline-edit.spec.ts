// Fork addition (2026): zoom, snapping, box selection, group moves, copy and paste, and the step keys on the timeline; see MODIFICATIONS.md.
import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

let app: ElectronApplication
let page: Page
let smokeDir: string

type State = { time: number; selection: { kind: string; entityId?: string; markIds?: string[]; markId?: string } | null; undoStack: unknown[] }
const state = (): Promise<State> => page.evaluate('(() => { const s = window.__blockout.store.getState(); return { time: s.time, selection: s.selection, undoStack: s.undoStack.map(() => 0) } })()') as Promise<State>
/** Every mark's time by id, in the open shot. */
const times = (): Promise<Record<string, number>> =>
  page.evaluate(`(() => { const s = window.__blockout.store.getState(), sc = s.scene(), sh = s.shot(); const t = sc.blocking.find((b) => b.id === sh.blockingTakeId).tracks; return Object.fromEntries([...sh.camera.marks, ...t.flatMap((x) => x.marks)].map((m) => [m.id, m.time])) })()`) as Promise<Record<string, number>>
const lane = (n: number) => page.locator('.timeline-track[data-lane] .timeline-track-lane').nth(n)
/** The screen x of a time on the lanes. */
const xOf = async (t: number): Promise<number> => {
  const box = (await lane(0).boundingBox())!
  return box.x + (t / 10) * box.width
}
const pillAt = async (n: number, t: number): Promise<{ x: number; y: number }> => {
  const box = (await lane(n).boundingBox())!
  return { x: (await xOf(t)) + 8, y: box.y + box.height / 2 }
}
const press = (key: string): Promise<void> => page.keyboard.press(key)

test.beforeAll(async () => {
  const root = process.env.BLOCKOUT_E2E_ROOT || tmpdir()
  mkdirSync(root, { recursive: true })
  smokeDir = mkdtempSync(join(root, 'blockout-tledit-'))
  const configDir = join(smokeDir, 'config')
  mkdirSync(configDir, { recursive: true })
  app = await electron.launch({ args: ['out/main/index.js'], env: { ...process.env, BLOCKOUT_SMOKE_DIR: smokeDir, BLOCKOUT_CONFIG_DIR: configDir } })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
})

test.beforeEach(async () => {
  // A 10 s shot at 24 fps: the camera and two people with marks at 1, 4 and 6 s.
  await page.evaluate(`(() => {
    const g = () => window.__blockout.store.getState()
    g().setMode('shoot')
    if (g().scene().entities.length === 0) { g().addEntity('person.man', { x: -1, y: 0, z: 0 }); g().addEntity('person.woman', { x: 1, y: 0, z: 0 }) }
    g().mutate('stage', (doc) => {
      const sc = doc.scenes[0], sh = sc.shots[0]
      sh.duration = 10; sh.fps = 24
      sh.camera.marks = [1, 4, 6].map((time) => ({ id: 'c' + time, time, hold: 0, easeIn: 0, easeOut: 0, position: { x: 0, y: 1.6, z: 5 }, pan: 0, tilt: 0, roll: 0, focalLength: 35 }))
      sc.blocking[0].tracks = sc.entities.map((e, i) => ({ entityId: e.id, marks: [1, 4, 6].map((time) => ({ id: 'ab'[i] + time, time, hold: 0, easeIn: 0, easeOut: 0, gait: 'walk', position: { x: i ? 1 : -1, y: 0, z: time / 4 } })) }))
    }, { coalesce: false })
    g().setSelection(null)
    g().setTime(0)
  })()`)
  await expect(page.locator('.mark-pill')).toHaveCount(9)
  await page.getByRole('button', { name: 'Fit', exact: true }).evaluate((b) => (b as { click(): void }).click())
})

test.afterAll(async () => {
  await app?.close()
  if (smokeDir) rmSync(smokeDir, { recursive: true, force: true })
})

test('a dragged mark lands on a frame, on a mark of another lane, or anywhere with Alt', async () => {
  const drag = async (toX: number, alt = false): Promise<void> => {
    const from = await pillAt(1, 4)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    if (alt) await page.keyboard.down('Alt')
    await page.mouse.move(from.x + 20, from.y)
    await page.mouse.move(toX + 8, from.y)
    await page.mouse.up()
    if (alt) await page.keyboard.up('Alt')
  }
  await drag(await xOf(5.03))
  const frame = (await times()).a4! * 24
  expect(Math.abs(frame - Math.round(frame))).toBeLessThan(1e-3)
  expect(Math.abs((await times()).a4! - 5.03)).toBeLessThan(0.05)
  await page.evaluate('window.__blockout.store.getState().undo()')
  await drag((await xOf(6)) + 4)
  expect((await times()).a4).toBe(6)
  await page.evaluate('window.__blockout.store.getState().undo()')
  await drag((await xOf(6)) + 4, true)
  const free = (await times()).a4!
  expect(free).not.toBe(6)
  expect(Math.abs(free - 6)).toBeLessThan(0.1)
})

test('a box over the lanes selects across them; dragging one moves them all in one undo step', async () => {
  const from = { x: (await xOf(3.5)), y: (await lane(0).boundingBox())!.y + 2 }
  const to = await pillAt(2, 6.5)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 30, from.y + 10)
  await page.mouse.move(to.x + 20, to.y + 8)
  await expect(page.locator('.timeline-band')).toBeVisible()
  await page.mouse.up()
  await expect(page.locator('.timeline-band')).toHaveCount(0)
  const sel = (await state()).selection!
  expect(sel.entityId).toBe('*')
  expect([...sel.markIds!].sort()).toEqual(['a4', 'a6', 'b4', 'b6', 'c4', 'c6'])
  const steps = (await state()).undoStack.length
  const grab = await pillAt(1, 4)
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x + 20, grab.y)
  await page.mouse.move((await xOf(5)) + 8, grab.y)
  await page.mouse.up()
  const now = await times()
  const dt = now.a4! - 4
  expect(Math.abs(dt - 1)).toBeLessThan(0.05)
  for (const id of ['a4', 'b4', 'c4']) expect(now[id]).toBeCloseTo(4 + dt, 5)
  for (const id of ['a6', 'b6', 'c6']) expect(now[id]).toBeCloseTo(6 + dt, 5)
  for (const id of ['a1', 'b1', 'c1']) expect(now[id]).toBe(1)
  expect((await state()).undoStack).toHaveLength(steps + 1)
  // Shift-click takes one out; a click on an empty spot clears.
  const taken = await pillAt(2, now.b6!)
  await page.keyboard.down('Shift')
  await page.mouse.click(taken.x, taken.y)
  await page.keyboard.up('Shift')
  expect((await state()).selection!.markIds).not.toContain('b6')
  const empty = await pillAt(0, 9)
  await page.mouse.click(empty.x, empty.y)
  expect((await state()).selection).toBeNull()
})

test('Ctrl + wheel zooms round the pointer, the labels stay, and the view follows the playhead', async () => {
  const box = (await page.locator('.timeline-body').boundingBox())!
  const x = await xOf(6)
  await page.mouse.move(x, box.y + 40)
  await page.keyboard.down('Control')
  for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -300)
  await page.keyboard.up('Control')
  await expect.poll(async () => (await lane(0).boundingBox())!.width).toBeGreaterThan(box.width * 2)
  expect(Math.abs((await xOf(6)) - x)).toBeLessThan(3)
  await expect(page.locator('.ruler-tick', { hasText: '+' }).first()).toBeAttached()
  expect((await page.locator('.timeline-track-label').first().boundingBox())!.x).toBeCloseTo(box.x, 0)
  await page.evaluate('window.__blockout.store.getState().setTime(0.5)')
  await expect.poll(async () => (await xOf(0.5)) >= box.x + 140 && (await xOf(0.5)) <= box.x + box.width).toBe(true)
  await page.getByRole('button', { name: 'Fit', exact: true }).click()
  await expect.poll(async () => (await lane(0).boundingBox())!.width).toBeLessThan(box.width)
})

test('the step keys move by a frame, a second, a mark and to the ends', async () => {
  const time = async (): Promise<number> => (await state()).time
  await page.evaluate('document.activeElement?.blur?.()')
  await press('ArrowRight')
  expect(await time()).toBeCloseTo(1 / 24, 5)
  await press('Shift+ArrowRight')
  expect(await time()).toBeCloseTo(1 + 1 / 24, 5)
  await press('ArrowLeft')
  expect(await time()).toBeCloseTo(1, 5)
  await press('ArrowDown')
  expect(await time()).toBe(4)
  await press('ArrowUp')
  expect(await time()).toBe(1)
  await press('End')
  expect(await time()).toBe(10)
  await press('Home')
  expect(await time()).toBe(0)
})

test('copied marks land at the playhead with their spacing; a performer takes over another one’s', async () => {
  await page.evaluate(`window.__blockout.store.getState().selectMarks(['a1', 'a4'])`)
  await press('Control+c')
  await page.evaluate('window.__blockout.store.getState().setTime(7)')
  await press('Control+v')
  expect(Object.values(await times()).filter((t) => t === 7)).toHaveLength(1)
  expect(Object.values(await times()).filter((t) => t === 10)).toHaveLength(1)
  expect((await state()).selection!.markIds).toHaveLength(2)
  await page.evaluate(`(() => { const s = window.__blockout.store.getState(); s.setSelection({ kind: 'entity', entityId: s.scene().entities[1].id }); s.setTime(6.5) })()`)
  await press('Control+v')
  const b = (await page.evaluate(`(() => { const s = window.__blockout.store.getState(); return s.scene().blocking[0].tracks[1].marks.filter((m) => m.time === 6.5).map((m) => m.position.x) })()`)) as number[]
  expect(b).toEqual([1])
})
